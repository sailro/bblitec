import { lowerSceneBeforeRenderDispatch } from "./camera-control-attachment.js";
import {
    lowerHierarchyInstanceOperations,
    lowerHierarchyInstancePoolFactory,
} from "./hierarchy-instance-lowerer.js";
import { renderingContextKind } from "./rendering-context-kind.js";
import {
    assertOverlayComposition,
    lowerOverlayScenes,
} from "./overlay-scene-lowerer.js";
import ts from "typescript";
import { assetRootTransformSource } from "./asset-root-transform.js";
import { LoweredSource, LoweringContext } from "./context.js";
import { setParentHelpersCpp } from "./set-parent-lowerer.js";
import {
    sceneNodeTransformsSource,
    sceneNodeTraversalSource,
} from "./scene-node-transforms.js";
import { PinnedNumericLowerer } from "./pinned-numeric-lowerer.js";
import {
    lowerAssetSceneAttachment,
    lowerAssetSceneDetachment,
} from "./asset-scene-attachment.js";
import { lowerMeshMaterialSetter } from "./mesh-material-setter.js";
import { lowerMeshGpuDisposal } from "./mesh-gpu-disposal.js";
import { lowerPbrMaterialGroups } from "./pbr-material-groups.js";
import { recordAt } from "../compiler/record-access.js";
import { lowerMeshGeometryAccess } from "./mesh-geometry-access.js";
import {
    lowerCameraMembership,
    lowerSceneNodeRemoval,
} from "./scene-node-removal.js";
import {
    lowerAddMeshToScene,
    lowerAddTransformNodeToScene,
    lowerCollectMeshes,
    lowerRemoveMeshFromScene,
    lowerSceneNodeClones,
} from "./scene-graph-walks.js";
import { lowerSceneDisposalCallbacks } from "./scene-disposal.js";
import { shaderUniformPublication } from "./shader-uniforms.js";
import {
    lowerFrameGraphTaskBuild,
    lowerTaskExecutionCheck,
} from "./frame-graph-task-build.js";
import { lowerFrameTaskDisposal } from "./frame-graph-task-disposal.js";
import { lowerTaskRemoval } from "./frame-graph-task-removal.js";
import { lowerDeformedVertex } from "./deformed-vertex.js";
import { sameSource } from "../compiler/syntax.js";

const fogModulePath = "src/scene/scene-ubo-extras.ts";
const fogName = "setFog";
const clipPlaneModulePath = fogModulePath;
const clipPlaneName = "setClipPlane";

/** The arms of the scene core a scene reaches, each gating an emitted unit. */
interface SceneCoreOptions {
    fog?: boolean;
    /** The scene reaches `setClipPlane`. */
    clipPlane?: boolean;
    /** The scene reaches `enableMirroredMeshes`. */
    mirroredMeshes?: boolean;
    /** A mesh parent can be an IWorldMatrixProvider record. */
    worldMatrixProviders?: boolean;
    /** `light:hierarchy`: lights under nodes and meshes under lights, the
     *  invalidation registries between them and a mesh's light lane. */
    lightChildren?: boolean;
    /** The scene builds a light whose factory installs `_validateLighting`,
     *  which `buildScene` runs (`validate_scene_lighting`). */
    lightingValidation?: boolean;
    /** `enableRectAreaLights` is reached: every build re-runs the scene's
     *  half of it, as the group builders' `_lighting._prepare()` hooks do
     *  (`refresh_rect_area_lighting`). */
    rectAreaLighting?: boolean;
    parenting?: boolean;
    visibility?: boolean;
    geometryAccess?: boolean;
    animationManagers?: boolean;
    /** The scene baked a vertex animation texture (mesh:vat). */
    vat?: boolean;
    /** The scene reaches `createTransformNode`. */
    transformNodes?: boolean;
    /** A retained SceneNode union reaches a TRS read or write. */
    sceneNodeTransforms?: boolean;
    /** Retained text entities participate in scene disposal. */
    text?: boolean;
    /** Node materials capture texture slots in deferred scene groups. */
    nodeMaterials?: boolean;
    pbrSceneHooks?: boolean;
    /** `rebuildMaterial` may meet another environment than its PBR group's. */
    pbrRebuilds?: boolean;
    /** Composed PBR variants supply material feature metadata. */
    pbrMaterials?: boolean;
    gltfSceneHooks?: boolean;
    thinBindings?: boolean;
    /** The scene reaches `disposeMeshGpu`. */
    meshGpuDisposal?: boolean;
    /** The scene reaches `buildFrameGraphTask`. */
    taskBuild?: boolean;
    /** The scene reaches `createSsaoTask`. */
    ssaoTasks?: boolean;
    /** The scene reaches `createEffectRenderTask`. */
    effectTasks?: boolean;
    /** A task may be added to a registered scene. */
    liveTaskAdd?: boolean;
    /** A render target's state is read (`RENDER_TARGET_READS`). */
    renderTargetState?: boolean;
    /** Screen-space reflections are reached: their tasks check their inputs as they record. */
    ssrTasks?: boolean;
    /** A task may be removed from a graph (`removeTask`). */
    taskRemoval?: boolean;
    /** A render or effect task may be disposed. */
    taskDisposal?: boolean;
    /** Scene code replaces an effect task's `record` / `dispose`. */
    taskMethodSlots?: boolean;
    /** `disposeScene` disposes frame tasks (`lowerFrameTaskDisposal`). */
    frameGraphDisposal?: boolean;
    /** The program holds render tasks (`dispose_render_task`). */
    renderTasks?: boolean;
    /** The program reads a deformed vertex (`computeDeformedPositionToRef`). */
    deformedPosition?: boolean;
    /** A CSM generator keeps a static cache target (`enableCsmStaticCache`). */
    csmStaticCache?: boolean;
    /** The program reaches the automatic linear transmission retarget. */
    sceneTransmission?: boolean;
    /** The program builds an overlay scene (`scene:overlay`). */
    overlayScenes?: boolean;
    /** `setMeshOpacity`: its material validator joins the material setter. */
    meshOpacity?: boolean;
    /**
     * Registration runs each geometry task's preload, whose deformation
     * feature picks the Standard velocity arms (`geometry_velocity.hpp`).
     */
    geometryTaskPreload?: boolean;
}

export class SceneLowerer {
    public constructor(private readonly context: LoweringContext) {}

    public lowerCore(options: SceneCoreOptions = {}): LoweredSource {
        const modulePath = "src/scene/scene-core.ts";
        const createName = "createSceneContext";
        const addName = "addToScene";
        const beforeName = "onBeforeRender";
        const disposeName = "onSceneDispose";
        const disposeModule =
            this.context.store.resolvePublicExport(disposeName).modulePath;
        const registerName = "registerScene";
        const { file, declaration } = this.context.functionDeclaration(
            modulePath,
            createName,
        );
        const scene = this.context.objectInitializer(declaration, "ctxLocal");
        const callbackDelta = new PinnedNumericLowerer(file, {
            bindings: new Map([
                [
                    "ctx.fixedDeltaMs",
                    { cpp: "scene.fixed_delta_ms", type: "scalar" },
                ],
                [
                    "eng._currentDelta",
                    { cpp: "engine_delta_ms", type: "scalar" },
                ],
            ]),
            calls: new Map(),
        }).expression(this.context.variableInitializer(declaration, "d"));
        this.context.assertExpressionShape(
            this.context.propertyInitializer(scene, "fog"),
            "null",
            "Pinned initial fog identity",
        );
        if (
            scene.properties.some(
                (property) =>
                    property.name &&
                    this.context.propertyName(property.name) === "_envTextures",
            )
        ) {
            this.context.contractError(
                scene,
                "Expected a new scene to have no environment texture object.",
            );
        }
        const clearExpression = this.context.propertyInitializer(
            scene,
            "clearColor",
        );
        if (!ts.isObjectLiteralExpression(clearExpression)) {
            throw new Error(
                "Upstream scene clearColor is not an object literal.",
            );
        }
        const clear = (name: string): number =>
            this.context.numericValue(
                this.context.propertyInitializer(clearExpression, name),
                file,
            );
        const { declaration: createSceneNodeCore } =
            this.context.functionDeclaration(
                "src/scene/scene-node.ts",
                "initSceneNodeTransform",
            );
        const parentSetters = this.context.findNodes(
            createSceneNodeCore,
            (node): node is ts.SetAccessorDeclaration =>
                ts.isSetAccessorDeclaration(node) &&
                this.context.propertyName(node.name) === "parent",
        );
        const parentSetter = parentSetters[0];
        if (
            parentSetters.length !== 1 ||
            !parentSetter?.body ||
            parentSetter.body.statements.length !== 1 ||
            !ts.isExpressionStatement(parentSetter.body.statements[0]!)
        ) {
            this.context.contractError(
                createSceneNodeCore,
                "Expected SceneNode.parent to be one direct world-state write.",
            );
        }
        this.context.assertExpressionShape(
            parentSetter.body.statements[0].expression,
            "wm.parent = v",
            "Pinned direct SceneNode parent write",
        );
        if (
            this.context.hasNode(
                parentSetter.body,
                (node) =>
                    ts.isPropertyAccessExpression(node) &&
                    node.name.text === "children",
            )
        ) {
            this.context.contractError(
                parentSetter,
                "A direct SceneNode.parent write must not mutate children.",
            );
        }
        // A scene that writes SceneNode transforms loads glTF assets with
        // their node hierarchy, which the root edit, setParent and cloning
        // then address.
        const nodeHierarchy =
            options.sceneNodeTransforms === true &&
            options.transformNodes === true;
        const { declaration: onBeforeRender } =
            this.context.functionDeclaration(modulePath, beforeName);
        if (
            !this.context.hasNode(
                onBeforeRender,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "unshift" &&
                    ts.isPropertyAccessExpression(node.expression.expression) &&
                    node.expression.expression.name.text === "_beforeRender" &&
                    node.arguments.length === 1 &&
                    ts.isIdentifier(node.arguments[0]!) &&
                    node.arguments[0].text === "cb",
            )
        ) {
            this.context.contractError(
                onBeforeRender,
                "Expected before-render callbacks to be prepended.",
            );
        }
        const { declaration: onSceneDispose } =
            this.context.functionDeclaration(disposeModule, disposeName);
        this.context.assertExpressionShape(
            this.context.variableInitializer(onSceneDispose, "disposables"),
            "scene._disposables",
            "Scene-disposal callback storage",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(onSceneDispose, "registered"),
            "(): void => callback()",
            "Scene-disposal callback wrapper",
        );
        this.context.expectShapeCount(
            onSceneDispose,
            "disposables.push(registered)",
            "Scene-disposal callback append",
        );
        const { declaration: registerScene } = this.context.functionDeclaration(
            modulePath,
            registerName,
        );
        if (
            !this.context.hasCall(registerScene, "isRenderingContextRegistered")
        ) {
            this.context.contractError(
                registerScene,
                "Expected idempotent rendering-context registration.",
            );
        }
        const registrationGuard = registerScene.body!.statements.find(
            ts.isIfStatement,
        );
        if (
            !registrationGuard ||
            !this.context.expressionMatchesShape(
                registrationGuard.expression,
                "isRenderingContextRegistered(surface, ctx)",
            )
        ) {
            this.context.contractError(
                registerScene,
                "Expected the scene identity guard before deferred construction.",
            );
        }
        const buildCall = this.context.findNodes(
            registerScene,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                sameSource(node.expression, "buildScene"),
        )[0];
        if (!buildCall || registrationGuard.end >= buildCall.pos) {
            this.context.contractError(
                registerScene,
                "Scene registration must guard identity before building or publishing.",
            );
        }
        const buildScene = this.context.functionDeclaration(
            modulePath,
            "buildScene",
        ).declaration;
        const drain = this.context.findNodes(
            buildScene,
            (node): node is ts.WhileStatement => ts.isWhileStatement(node),
        )[0];
        if (!drain || !ts.isBlock(drain.statement)) {
            this.context.contractError(
                buildScene,
                "Expected the repeated deferred scene drain.",
            );
        }
        this.context.assertExpressionShape(
            drain.expression,
            "ctx._deferredBuilders.length",
            "Deferred drain condition",
        );
        this.context.assertStatementInventory(
            drain,
            drain.statement.statements,
            "buildScene",
            "snapshot deferred drain",
            ["variable statement", "expression statement"],
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(drain, "builders"),
            "ctx._deferredBuilders.splice(0)",
            "Deferred drain snapshot",
        );
        this.context.expectShapeCount(
            drain,
            "Promise.all(builders.map((b) => b()))",
            "Ordered deferred builder invocation",
        );
        if (options.fog) {
            const { declaration: setFog } = this.context.functionDeclaration(
                fogModulePath,
                fogName,
            );
            if (
                !this.context.hasNode(
                    setFog,
                    (node) =>
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                        this.context.propertyPath(node.left)?.join(".") ===
                            "scene.fog" &&
                        ts.isIdentifier(node.right) &&
                        node.right.text === "config",
                )
            ) {
                this.context.contractError(
                    setFog,
                    "Expected setFog to store the fog config on the scene.",
                );
            }
            if (
                !this.context.hasCall(
                    setFog,
                    // 1.23 renamed this from `registerContributor`; the body
                    // is the same store-then-register pair.
                    "_registerSceneUboContributor",
                )
            ) {
                this.context.contractError(
                    setFog,
                    "Expected setFog to register the fog scene-uniform contributor.",
                );
            }
            // The fog UBO writer's field inventory, paired with the
            // emitted `set_scene_fog` stores: the generated Scene
            // carries exactly the fields the pinned writer consumes
            // (mode, start, end, density, color), so a pin that grows
            // the fog slice fails generation instead of rendering with a
            // silently missing term. The writer's float offsets (80-86
            // in the browser scene UBO) are deliberately NOT asserted:
            // nothing in the generated tree uses them — fog reaches the
            // native shaders through the pinned scene block the PALs
            // fill, and the WGSL component reads are the pin's own
            // WGSL_FOG inside every composed module, so they track the
            // pin without a copy here.
            const { declaration: writeFogUbo } =
                this.context.functionDeclaration(fogModulePath, "writeFogUbo");
            const fogReads = new Set<string>();
            for (const access of this.context.findNodes(
                writeFogUbo,
                (node): node is ts.PropertyAccessExpression =>
                    ts.isPropertyAccessExpression(node),
            )) {
                const path = this.context.propertyPath(access);
                if (path && path.length === 2 && path[0] === "fog") {
                    fogReads.add(path[1]!);
                }
            }
            const expectedFogFields = [
                "mode",
                "start",
                "end",
                "density",
                "color",
            ];
            if (
                fogReads.size !== expectedFogFields.length ||
                expectedFogFields.some((name) => !fogReads.has(name))
            ) {
                this.context.contractError(
                    writeFogUbo,
                    `Expected the fog UBO writer to consume exactly ` +
                        `{${expectedFogFields.join(", ")}}, found ` +
                        `{${[...fogReads].sort().join(", ")}}.`,
                );
            }
        }
        if (options.clipPlane) {
            // `setClipPlane`, the fog setter's sibling in the same module: store
            // the plane, then register the contributor that writes it. The store
            // is what the emitted record mirrors, and the registration is what
            // makes the lane reach the scene UBO at all.
            const { declaration: setClipPlane } =
                this.context.functionDeclaration(
                    clipPlaneModulePath,
                    clipPlaneName,
                );
            if (
                !this.context.hasNode(
                    setClipPlane,
                    (node) =>
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                        this.context.propertyPath(node.left)?.join(".") ===
                            "scene.clipPlane" &&
                        ts.isIdentifier(node.right) &&
                        node.right.text === "plane",
                )
            ) {
                this.context.contractError(
                    setClipPlane,
                    "Expected setClipPlane to store the plane on the scene.",
                );
            }
            if (
                !this.context.hasCall(
                    setClipPlane,
                    "_registerSceneUboContributor",
                )
            ) {
                this.context.contractError(
                    setClipPlane,
                    "Expected setClipPlane to register the clip-plane scene-uniform " +
                        "contributor.",
                );
            }
            // The writer's own lanes, asserted as the ORDER they are written in
            // rather than by their float offsets: the native block is the pin's
            // `SceneUniforms` mirrored from its WGSL declaration, so the offsets
            // are already the pin's and what this has to hold is that the four
            // components go in as `[0], [1], [2], [3]`. A pin that reordered or
            // grew them refuses here instead of clipping against a permuted
            // plane.
            const { declaration: writeClipPlaneUbo } =
                this.context.functionDeclaration(
                    clipPlaneModulePath,
                    "writeClipPlaneUbo",
                );
            const clipPlaneComponents: number[] = [];
            for (const access of this.context.findNodes(
                writeClipPlaneUbo,
                (node): node is ts.ElementAccessExpression =>
                    ts.isElementAccessExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    node.expression.text === "clipPlane",
            )) {
                const index = access.argumentExpression;
                if (ts.isNumericLiteral(index)) {
                    clipPlaneComponents.push(Number(index.text));
                }
            }
            if (
                clipPlaneComponents.length !== 4 ||
                clipPlaneComponents.some((component, at) => component !== at)
            ) {
                this.context.contractError(
                    writeClipPlaneUbo,
                    "Expected the clip-plane UBO writer to consume the plane's four " +
                        `components in order, found [${clipPlaneComponents.join(", ")}].`,
                );
            }
        }
        const meshDirtySource = this.meshDirtySource(
            options.lightChildren === true,
        );
        // src/scene/transform-node.ts createTransformNode and the
        // ObservableVec3/ObservableQuat setters a scene writes on the node
        // it made. Each setter is the field write plus the version bump a
        // child's world recomposes against, which is what `markLocalDirty` does
        // upstream; the world itself is composed lazily in the render plan,
        // as `createWorldMatrixState` composes it there.
        const transformNodeSource = this.transformNodeSource(options);
        // src/mesh/enable-mirrored-meshes.ts is one statement: it awaits
        // the support module and installs it on the scene. The
        // pipeline-side half of that install is a compile-time question
        // here -- a scene that never opts in composes no winding
        // resolution at all -- so what remains at run time is the flag the
        // per-frame watcher reads.
        const parentingSource = this.parentingSource(options);
        const geometryAccessSource = this.geometryAccessSource(options);
        // A manager created with this engine owns animation time for the
        // groups attached to it, and a scene it drives has no other way to
        // reach them: the measured seek walks the scene's seekers, so a
        // registering scene contributes one per manager. Not a pinned
        // step -- upstream seeks by calling goToFrame on the groups
        // themselves, which is what this reproduces.
        // A baked mesh has no animation group left to seek -- attachVat drops
        // the live skeleton and stops every clip -- so its deterministic pose
        // comes from the settings block instead. Registered here for the same
        // reason the manager seeker is: the seek walks the scene's seekers,
        // and register_scene is the first point that runs after every bake.
        const vatSeek = this.vatSeek(options);
        const managerSeek = this.managerSeek(options);
        assertOverlayComposition(this.context);
        // The bodies no program changes, by the feature that reaches them.
        const nativeBodies = [
            "scene_core",
            ...(options.transformNodes ? ["transform_nodes"] : []),
            ...(options.parenting ? ["mesh_parenting"] : []),
            ...(options.visibility ? ["scene_visibility"] : []),
            ...(options.visibility && options.sceneNodeTransforms
                ? ["scene_node_visibility"]
                : []),
            ...(options.mirroredMeshes ? ["mirrored_meshes"] : []),
            ...(options.parenting && options.worldMatrixProviders
                ? ["mesh_world_matrix_provider"]
                : []),
            ...(options.geometryAccess ? ["scene_geometry_access"] : []),
            ...(options.sceneNodeTransforms ? ["scene_node_views"] : []),
            ...(options.frameGraphDisposal ? ["frame_task_disposal"] : []),
        ];
        return {
            modulePath,
            symbolName: `${createName},${addName},cloneTransformNode,removeFromScene,${beforeName},${disposeName},${registerName}${options.fog ? `,${fogName}` : ""}${options.clipPlane ? `,${clipPlaneName}` : ""}`,
            header: "",
            source: `// ${this.context.provenance(modulePath, `${createName}, ${addName}, ${beforeName}, ${registerName}`, `${disposeModule}#${disposeName}, src/scene/transform-node.ts#cloneTransformNode, cloneMeshNode`)}
#include <bblite/runtime.hpp>
${options.geometryAccess ? "#include <bblite/mesh_cpu_streams.hpp>\n" : ""}${options.sceneNodeTransforms ? "#include <bblite/scene_node_clone.hpp>\n" : ""}\
#include <bblite/features/has_ui.hpp>
#if BBLITE_HAS_UI
#include <bblite/pal_ui.hpp>
#endif
#include <bblite/features/has_shadows.hpp>
#include <bblite/features/has_sprites.hpp>
#include <bblite/features/render_task_transmission.hpp>
${options.text ? "#include <bblite/upstream_text_records.hpp>" : ""}
${options.taskBuild && options.ssaoTasks ? "#include <bblite/upstream/frame_graph_ssao.hpp>" : ""}
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/render_task_removal.hpp>
${options.pbrSceneHooks ? "#include <bblite/upstream/pinned_mesh_features.hpp>" : ""}
${options.visibility ? "#include <bblite/upstream/subtree_visibility.hpp>" : ""}${options.geometryTaskPreload ? "\n#include <bblite/upstream/geometry_velocity.hpp>" : ""}
#include <bblite/upstream/thin_instance_sync.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/js_data.hpp>
${options.nodeMaterials ? "#include <bblite/node_material.hpp>" : ""}
${options.pbrRebuilds ? "#include <bblite/material_rebuild.hpp>" : ""}
${
    options.mirroredMeshes ||
    options.geometryAccess ||
    options.parenting ||
    options.pbrSceneHooks
        ? `// The mirrored-mesh watcher this scene installs calls the render
// plan's own determinant pass; a scene that never opts in includes
// neither. Geometry access and setParent also read the plan's emitted
// world matrix, and the PBR group widening its mesh light walk.
#include <bblite/upstream/renderer_plan.hpp>`
        : ""
}
${options.parenting ? "#include <bblite/units/mat4_decompose.hpp>\n#include <bblite/units/mesh_hierarchy.hpp>\n" : ""}\
${options.pbrSceneHooks ? "#include <bblite/units/pbr_material_groups.hpp>\n" : ""}\
#include <bblite/units/scene_core.hpp>
${options.sceneNodeTransforms ? "#include <bblite/units/scene_node_clones.hpp>\n" : ""}\
${options.parenting ? "#include <bblite/units/scene_node_parenting.hpp>\n" : ""}\
${options.transformNodes ? "#include <bblite/units/transform_node_hierarchy.hpp>\n" : ""}\

#include <algorithm>
#include <array>
#include <cmath>
#include <exception>
#include <optional>
#include <stdexcept>
#include <utility>

namespace bbl {
using namespace scene_detail;

${lowerMeshMaterialSetter(this.context, options.meshOpacity === true)}
${this.sceneCreationSource(callbackDelta, clear, options)}${options.pbrSceneHooks ? lowerPbrMaterialGroups(this.context, options.gltfSceneHooks ?? options.pbrSceneHooks, options.thinBindings, options.pbrMaterials, options.nodeMaterials, options.pbrRebuilds) : ""}${this.meshMembershipSource(options)}${this.assetRootSource(nodeHierarchy, options.lightChildren === true)}${this.assetMembershipSource(options)}${this.eventRegistrationSource()}${this.sceneLifecycleSource(managerSeek, vatSeek, options)}${options.overlayScenes ? lowerOverlayScenes(this.context) : ""}void enable_scene_transmission(Scene& scene) {
    require_scene_engine(scene);
${options.sceneTransmission ? this.rejectSharedTransmissionRetarget() : ""}    scene.transmission_enabled = true;
}
${meshDirtySource}${transformNodeSource}${parentingSource}${geometryAccessSource}
${options.sceneNodeTransforms ? sceneNodeTransformsSource(options.transformNodes === true) + sceneNodeTraversalSource(this.context, { transformNodes: options.transformNodes === true, parenting: options.parenting === true }) + lowerSceneNodeRemoval(this.context) + lowerSceneNodeClones(this.context) + lowerAssetSceneDetachment(this.context) : ""}
} // namespace bbl
${nativeBodies.map((name) => `#include <bblite/detail/${name}_impl.inl>\n`).join("")}`,
        };
    }

    private rejectSharedTransmissionRetarget(): string {
        const { file, declaration } = this.context.functionDeclaration(
            "src/frame-graph/transmission.ts",
            "retargetRenderTaskToLinearOffscreen",
        );
        const guard = declaration.body!.statements.find(
            (s): s is ts.IfStatement =>
                ts.isIfStatement(s) &&
                this.context.expressionMatchesShape(
                    s.expression,
                    "cfg.sharedRt",
                ),
        );
        if (!guard)
            return this.context.contractError(
                declaration,
                "Expected the borrowed colour retarget guard.",
            );
        const lowerer = new PinnedNumericLowerer(file, {
            bindings: new Map([
                [
                    "cfg.sharedRt",
                    { cpp: "task.render.shared_target", type: "bool" },
                ],
            ]),
            calls: new Map(),
        });
        return `    for (const TaskHandle handle : scene.frame_passes()) {
        const auto& task = ${recordAt("scene.engine->frame_tasks", "handle")};
        // enableTransmission returns before the retarget for an already wrapped task.
        if (task.kind != FrameTaskKind::render || task.transmission) continue;
${lowerer.statement(guard, "        ").join("\n")}
    }
`;
    }

    /**
     * `lightChildren`: a light can sit under a mesh or node and a mesh under
     * a light (`light:hierarchy`), so a node's invalidation also reaches the
     * meshes under each light registered beneath it.
     */
    private meshDirtySource(lightChildren: boolean): string {
        return `
void mark_mesh_dirty(Engine& engine, MeshHandle mesh) {
    if (mesh.value >= engine.meshes.size()) return;
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    ++record.transform_version;
    for (const MeshHandle child : record.parented_meshes) {
        mark_mesh_dirty(engine, child);
    }${lightChildren ? "\n    mark_parented_lights_dirty(engine, record.parented_lights);" : ""}
}

// The same one level up. A node reaches the record arena through a factory
// or through a physics body's pose write, so the marker is unconditional.
void mark_transform_node_dirty(
    Engine& engine,
    TransformNodeHandle node,
    bool local) {
    if (node.value >= engine.transform_nodes.size()) return;
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    ++record.transform_version;
    if (record.matrix_cache) {
        record.matrix_cache->world.reset();
        if (local) record.matrix_cache->local.reset();
    }
    for (const MeshHandle child : record.parented_meshes) {
        mark_mesh_dirty(engine, child);
    }
    for (const TransformNodeHandle& child : record.parented_nodes) {
        mark_transform_node_dirty(engine, child, false);
    }${lightChildren ? "\n    mark_parented_lights_dirty(engine, record.parented_lights);" : ""}
}

${(
    [
        ["MeshHandle", "meshes"],
        ["TransformNodeHandle", "transform_nodes"],
        ["SplatMeshHandle", "splat_meshes"],
        ["FogVolumeHandle", "fog_volumes"],
    ] as const
)
    .map(
        ([
            handle,
            records,
        ]) => `Vec3d node_rotation(const Engine& engine, ${handle} node) {
    return upstream::rotation_of(${recordAt(`engine.${records}`, "node")});
}
Vec4d node_rotation_quaternion(const Engine& engine, ${handle} node) {
    return upstream::rotation_quaternion_of(${recordAt(`engine.${records}`, "node")});
}`,
    )
    .join("\n")}
`;
    }

    private transformNodeSource(options: SceneCoreOptions): string {
        return options.transformNodes
            ? `
${lowerAddTransformNodeToScene(this.context)}
void add_to_scene(Scene& scene, TransformNodeHandle node) {
    require_scene_engine(scene);
    std::vector<bool> active(scene.engine->transform_nodes.size(), false);
    validate_transform_node_traversal(*scene.engine, node, active);
    add_scene_node(scene, node);
}
`
            : "";
    }

    private parentingSource(options: SceneCoreOptions): string {
        return options.parenting
            ? `
namespace {

${setParentHelpersCpp(this.context)}

} // namespace

${
    options.transformNodes
        ? `void reparent_transform_node(
    Engine& engine, TransformNodeHandle child, TransformNodeHandle parent) {
    set_scene_node_parent(engine, child, parent);
}
`
        : ""
}void set_asset_root_parent(
    Engine& engine,
    AssetHandle child,
    TransformNodeHandle parent) {
    if (child.value >= engine.assets.size()) {
        throw std::runtime_error("Invalid imported root handle.");
    }${
        options.transformNodes
            ? `
    AssetRecord& asset = ${recordAt("engine.assets", "child")};
    if (asset.root_node.value != invalid_handle) {
        // A node-carrying import: the synthetic root is the node setParent
        // moves, and the root edit reads its TRS back.
        reparent_transform_node(engine, asset.root_node, parent);
        const TransformNodeRecord& root =
            ${recordAt("engine.transform_nodes", "asset.root_node")};
        asset.root_position = root.position;
        asset.root_rotation_quaternion = upstream::rotation_quaternion_of(root);
        asset.root_scaling = Vec3d{root.scaling.x, root.scaling.y, root.scaling.z};
        ++asset.root_quaternion_version;
        return;
    }`
            : ""
    }
    // The loader flattened the imported hierarchy nodes. Reparent every
    // rendered leaf as one operation; each leaf snapshots its own current
    // world, so their relative arrangement is preserved exactly.
    // It is the root that moves: each keeps its place under it.
    for (const MeshHandle mesh : ${recordAt("engine.assets", "child")}.meshes) {
        const bool left = ${recordAt("engine.meshes", "mesh")}.left_import_root;
        set_mesh_parent(engine, mesh, parent);
        ${recordAt("engine.meshes", "mesh")}.left_import_root = left;
    }
}

namespace {

${lowerHierarchyInstanceOperations(this.context)}
${lowerCollectMeshes(this.context, { parenting: options.parenting === true, nodeHierarchy: options.sceneNodeTransforms === true && options.transformNodes === true })}
${lowerHierarchyInstancePoolFactory(this.context)}
} // namespace

HierarchyInstancePoolHandle create_hierarchy_instance_pool(
    Engine& engine,
    AssetHandle root,
    double capacity) {
    engine.hierarchy_instance_pools.push_back(
        build_hierarchy_instance_pool(engine, root, capacity));
    return HierarchyInstancePoolHandle{
        static_cast<std::uint32_t>(engine.hierarchy_instance_pools.size() - 1)};
}

void set_hierarchy_instance_count(Engine& engine, HierarchyInstancePoolHandle handle, double count) {
    set_hierarchy_pool_count(engine, hierarchy_instance_pool(engine, handle), count);
}

double add_hierarchy_instance(Engine& engine, HierarchyInstancePoolHandle handle, const std::vector<float>& matrix) {
    return add_hierarchy_pool_instance(engine, hierarchy_instance_pool(engine, handle), hierarchy_instance_matrix(matrix));
}

void set_hierarchy_instance_matrix(Engine& engine, HierarchyInstancePoolHandle handle, double index, const std::vector<float>& matrix) {
    set_hierarchy_pool_matrix(engine, hierarchy_instance_pool(engine, handle), index, hierarchy_instance_matrix(matrix));
}

void remove_hierarchy_instance(Engine& engine, HierarchyInstancePoolHandle handle, double index) {
    remove_hierarchy_pool_instance(engine, hierarchy_instance_pool(engine, handle), index);
}

`
            : "";
    }

    private geometryAccessSource(options: SceneCoreOptions): string {
        // A node-carrying import's tree is unparented until addToScene.
        const unlinkedImports =
            options.sceneNodeTransforms === true &&
            options.transformNodes === true;
        return options.geometryAccess
            ? `
${lowerMeshGeometryAccess(this.context)}
js::Array<double> mesh_world_matrix_array(
    const Engine& engine,
    MeshHandle mesh) {
    const MeshRecord& record = ${recordAt("engine.meshes", "mesh")};${
        unlinkedImports
            ? `
    if (imported_hierarchy_unlinked(engine, record.import_owner)) {
        const std::array<float, 16> local = upstream::mesh_local_matrix(record);
        return js::Array<double>(local.begin(), local.end());
    }`
            : ""
    }
    const std::array<float, 16> world = upstream::mesh_world_matrix(engine, record);
    return js::Array<double>(world.begin(), world.end());
}

js::F32Array transform_node_world_matrix_view(
    const Engine& engine,
    TransformNodeHandle node) {${
        unlinkedImports
            ? `
    const TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    if (imported_hierarchy_unlinked(engine, record.import_owner)) {
        if (!record.matrix_cache) record.matrix_cache = std::make_shared<TransformNodeMatrixCache>();
        return upstream::transform_node_local_view(record, *record.matrix_cache);
    }`
            : ""
    }
    return upstream::transform_node_world_view(engine, node);
}

`
            : "";
    }

    private vatSeek(options: SceneCoreOptions): string {
        return options.vat
            ? `
    if (!scene.seeks_vat) {
        scene.seeks_vat = true;
        Engine* engine = scene.engine;
        scene.animation_seekers.push_back(
            [engine](double time) { seek_vat(*engine, time); });
    }`
            : "";
    }

    private managerSeek(options: SceneCoreOptions): string {
        return options.animationManagers
            ? `
    if (!scene.seeks_animation_managers) {
        scene.seeks_animation_managers = true;
        Engine* engine = scene.engine;
        scene.animation_seekers.push_back(
            [engine](double time) {
                // Walked when the seek fires, not when it is attached:
                // a manager created after this scene registered still
                // owns animation time for the groups on it.
                for (
                    const PropertyAnimationManager& manager :
                    engine->animation_managers) {
                    seek_animation_manager(manager, *engine, time);
                }
            });
    }`
            : "";
    }

    private sceneCreationSource(
        callbackDelta: string,
        clear: (name: string) => number,
        options: SceneCoreOptions,
    ): string {
        if (options.frameGraphDisposal) {
            const graphDispose = this.context.propertyFunction(
                "src/frame-graph/frame-graph.ts",
                "createFrameGraph",
                "dispose",
                { unique: true },
            ).declaration;
            this.context.assertStatementShapes(
                graphDispose.body,
                graphDispose.body.statements,
                `for (const task of fg._tasks) { task.dispose(); }
                fg._tasks.length = 0;
                fg._currentProcessedTask = null;`,
                "Frame-graph method disposal",
            );
            this.context.expectShapeCount(
                this.context.functionDeclaration(
                    "src/scene/scene-core.ts",
                    "createSceneContext",
                ).declaration,
                "ctx._disposables.push(() => fg.dispose())",
                "Scene frame-graph disposal",
            );
        }
        return `${options.frameGraphDisposal ? lowerFrameTaskDisposal(this.context, { effect: options.effectTasks ?? false, render: options.renderTasks ?? false }) : ""}double scene_callback_delta(const Scene& scene, double engine_delta_ms) {
    return ${callbackDelta};
}

Scene create_scene_context(Engine& engine) {
    Scene scene;
    scene.engine = &engine;
${
    options.frameGraphDisposal
        ? `    // createSceneContext's first disposable is the frame graph.
    scene.disposables.emplace_back([owner = &engine, weak = std::weak_ptr<SceneState>(scene.state)] {
        const auto state = weak.lock();
        if (!state) return;
        for (std::size_t index = 0; index < state->tasks.size(); ++index) {
            const auto handle = state->tasks[index];
            dispose_frame_task(*owner, handle);
        }
        state->tasks.clear();
    });
`
        : ""
}\
${options.pbrSceneHooks ? "    scene.state->source_material_publication = true;\n" : ""}\
#if BBLITE_HAS_UI
    scene.surface_canvas = engine.surface_canvas;
#endif
    scene.clear_color = ClearColor{${["r", "g", "b", "a"].map((lane) => this.context.doubleLiteral(clear(lane))).join(", ")}};
    return scene;
}

Surface create_surface(Engine& engine, const UiElementRef& canvas) {
    Surface surface;
    surface.engine = &engine;
    surface.canvas = canvas;
    if (engine.attach_surface) {
        engine.attach_surface(canvas, surface.disposed);
        return surface;
    }
#if BBLITE_HAS_UI
    if (canvas.value < engine.ui_elements.size()) {
        ${recordAt("engine.ui_elements", "canvas")}.client_rect_requested = true;
    }
#endif
    return surface;
}

Scene create_scene_context(Surface& surface) {
    if (!surface.engine || !surface.disposed || *surface.disposed) {
        throw std::runtime_error(
            "Cannot create a scene from a disposed surface.");
    }
    Scene scene = create_scene_context(*surface.engine);
    scene.surface_canvas = surface.canvas;
    return scene;
}

`;
    }

    private meshMembershipSource(options: SceneCoreOptions): string {
        // `joinMaterialGroup` over the native groups. A mesh without a
        // material publishes no output: its membership is what moves the plan.
        const join = [
            `if (!scene.state->source_material_publication || ${recordAt("scene.engine->meshes", "node")}.material.value == invalid_handle)`,
            "    ++scene.render_topology_version;",
            "if (!scene.state->source_material_publication) scene.material_family_mask |= material_family_bit(*scene.engine, node);",
            ...(options.nodeMaterials
                ? ["queue_node_material_group(scene, node);"]
                : []),
            ...(options.pbrSceneHooks
                ? ["queue_pbr_material_group(scene, node);"]
                : []),
        ];
        return `${lowerAddMeshToScene(this.context, { parenting: options.parenting === true, join })}
namespace {
// \`mesh.parent = null\`, the pin's parent setter: the old parent's
// invalidation registry lets the mesh go (\`_removeChild\`); the parent's
// traversal \`children\` list keeps its entry.
void clear_mesh_parent(Engine& engine, MeshHandle mesh) {
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    if (record.parent.value == invalid_handle &&
        record.transform_parent.value == invalid_handle${options.lightChildren ? " &&\n        record.light_parent.value == invalid_handle" : ""}) {
        return;
    }
    unregister_from_parents(engine, record, mesh);
    record.parent = MeshHandle{};
    record.transform_parent = TransformNodeHandle{};
    mark_mesh_dirty(engine, mesh);
}
} // namespace

// Every scene render task runs \`_removeMeshFromRenderTask\`: a refreshed
// task drops the mesh from its tracked list and goes dirty
// (\`task._removeMesh\`), and a recorded task drops its built entries.
// Queued requests (\`_pendingMeshes\`) stay: only removeMeshFromTask drops
// them. A recorded explicit task already took the pin's \`autoMirror\`
// write, so emptying it draws nothing rather than the scene. A shadow
// generator's caster passes and the non-render tasks drop every entry of
// the mesh. Tables the pin leaves naming the mesh (a physics body, an
// animation target, a light's include list, a shadow caster array, a
// parent's traversal list) keep its handle, whose generation tells it
// apart from the slot's next occupant. The material-family mask stays
// monotonic: it gates which pipelines the backend created, and a removal
// never invalidates one.
${lowerRemoveMeshFromScene(this.context, { nodeMaterials: options.nodeMaterials === true, thinBindings: options.thinBindings === true })}
${options.meshGpuDisposal ? lowerMeshGpuDisposal(this.context, options.thinBindings ?? false) : ""}

// Light removal is a topology mutation rather than a light-record disposal:
// handles stay stable in the engine, while the scene list and receiver render
// plan are rebuilt from the surviving membership. An old shadow task stays
// scheduled until the replacement rebuild succeeds, matching the pin's
// failure-safe retirement order.
void remove_from_scene(Scene& scene, LightHandle light) {
    require_scene_engine(scene);
${options.lightChildren ? "    // detachParent, whether or not the scene held the light.\n    set_light_parent(*scene.engine, light, AssetHandle{});\n" : ""}\
    const auto found = std::find_if(
        scene.lights.begin(),
        scene.lights.end(),
        [light](const LightHandle candidate) {
            return candidate.value == light.value;
        });
    if (found == scene.lights.end()) return;
#if BBLITE_HAS_SHADOWS
    if (light.value < scene.engine->lights.size()) {
        const LightRecord& record = ${recordAt("scene.engine->lights", "light")};
        const ShadowGeneratorHandle generator = record.shadow_generator;
        if (
            generator.value < scene.engine->shadow_generators.size() &&
            std::none_of(
                scene.pending_shadow_retirements.begin(),
                scene.pending_shadow_retirements.end(),
                [generator](const ShadowGeneratorHandle candidate) {
                    return candidate.value == generator.value;
                })) {
            scene.pending_shadow_retirements.push_back(generator);
        }
    }
#endif
    scene.lights.erase(found);
    scene.topology_rebuild_pending = true;
    ++scene.render_topology_version;
}

void add_to_scene(Scene& scene, LightHandle light) {
    require_scene_engine(scene);
    if (light.value >= scene.engine->lights.size()) throw std::runtime_error("Invalid light handle.");
    scene.lights.push_back(light);
    ++scene.render_topology_version;
}

${lowerCameraMembership(this.context)}
`;
    }

    private assetRootSource(
        nodeHierarchy: boolean,
        lightChildren: boolean,
    ): string {
        return `${assetRootTransformSource(this.context, nodeHierarchy, lightChildren)}
${lowerAssetSceneAttachment(this.context)}

void add_container_entities(Scene& scene, const AssetRecord& record) {
    ${nodeHierarchy ? "if (record.root_node.value != invalid_handle) add_to_scene(scene, record.root_node);\n    else " : ""}for (const MeshHandle mesh : flattened_root_meshes(*scene.engine, record)) add_to_scene(scene, mesh);
    for (const LightHandle light : record.lights) add_to_scene(scene, light);
}

void add_to_scene(Scene& scene, AssetHandle asset) {
    require_scene_engine(scene);
    AssetRecord& record =
        asset_record(*scene.engine, asset.value);${
            nodeHierarchy
                ? `
    record.hierarchy_linked = true;`
                : ""
        }
    attach_container(scene, record, [&] { add_container_entities(scene, record); });
    if (record.animation_seek) {
        scene.animation_seekers.push_back(record.animation_seek);
    }
}

/**
 * A container's entities, which is what a scene iterating entities and
 * calling addToScene per entity adds: the pinned container arm's own entity
 * recursion and nothing else. Its animation groups, their per-frame
 * tick, its camera and its clear colour are container-level wiring the
 * pin performs for the container itself, and a scene iterating entities
 * is usually avoiding exactly that — it drives those groups from its own
 * AnimationManager instead.
 *
 * The pin seeds a glTF container with its root node and lets each loader
 * feature append its own entities, so adding them one by one adds the
 * loader's meshes and its lights — which is what this adds in one step.
 * Generation refuses any other container.
 *
 * The animation seeker is not part of the pinned walk: it is this port's
 * deterministic-pose entry point (BBLITE_ANIMATION_SEEK_SECONDS),
 * standing for the goToFrame the browser harness calls on the same
 * groups, so it follows the asset rather than the way it was added.
 */
`;
    }

    private assetMembershipSource(options: SceneCoreOptions): string {
        return `void add_asset_entities(Scene& scene, AssetHandle asset) {
    require_scene_engine(scene);${
        options.sceneNodeTransforms === true && options.transformNodes === true
            ? `
    asset_record(*scene.engine, asset.value).hierarchy_linked = true;`
            : ""
    }
    const AssetRecord& record =
        asset_record(*scene.engine, asset.value);
    add_container_entities(scene, record);
    if (record.animation_seek) {
        scene.animation_seekers.push_back(record.animation_seek);
    }
}

void add_to_scene(Scene& scene, const SceneNodeHandle& node) {
    std::visit(
        [&scene](const auto& concrete) {
            using Handle = std::decay_t<decltype(concrete)>;
            if constexpr (std::is_same_v<Handle, AssetHandle>) {
                add_asset_entities(scene, concrete);
            } else if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
                ${
                    options.transformNodes
                        ? "add_to_scene(scene, concrete);"
                        : 'throw std::runtime_error("No transform-node factory is reached by this scene.");'
                }
            } else if constexpr (std::is_same_v<Handle, LightHandle>) {
                throw std::runtime_error("Adding a light through SceneNodeHandle is not supported.");
            } else {
                add_to_scene(scene, concrete);
            }
        },
        node);
}

`;
    }

    private eventRegistrationSource(): string {
        return lowerSceneBeforeRenderDispatch(this.context);
    }

    /** A task added to a registered scene waits for its record. */
    /**
     * `removeTask` keeps a task's recorded passes, so a task added back
     * draws them at once; its draw lists rebuild with the graph's.
     */
    private liveTaskAddSource(taskRemoval: boolean): string {
        return `// ${this.context.provenance("src/scene/scene-core.ts", "registerScene", "src/frame-graph/frame-graph.ts#buildFrameGraphTask")}
void add_live_task(Scene& scene, TaskHandle task, bool at_start) {
    if (at_start)
        add_task_at_start(scene, task);
    else
        add_task(scene, task);
    auto& record = ${recordAt("scene.engine->frame_tasks", "task")};
    const auto& scenes = scene.engine->scenes();
    if (record.record_state == FrameTaskRecordState::queued &&
        std::any_of(scenes.begin(), scenes.end(), [&scene](const std::shared_ptr<Scene>& registered) {
            return registered && registered->shares_identity(scene);
        }))
        record.record_state = FrameTaskRecordState::pending_build;
${
    taskRemoval
        ? `    else if (record.record_state == FrameTaskRecordState::recorded)
        ++scene.engine->draw_list_epoch;
`
        : ""
}}

`;
    }

    /**
     * Registration's record of one queued explicit render task `task`:
     * resolvePendingTaskMeshes constructs each renderable, publishing a
     * shader material's uniforms and packet state for the task's scene.
     */
    private renderTaskRecordSource(options: SceneCoreOptions): string {
        return `        const auto task_scene = Scene::from_state(task.source_scene ? task.source_scene : scene.state);
        for (const auto& entry : task.render_meshes) {
            const auto material = render_task_mesh_material(*scene.engine, entry);
            if (material.value >= scene.engine->materials.size()) continue;
            const auto& record = ${recordAt("scene.engine->materials", "material")};
            ${shaderUniformPublication(this.context, "record", "task_scene")}
            if (record.shader_uniform_snapshot || record.shader_packet_initialize)
                entry.shader_packet = std::make_shared<std::shared_ptr<ShaderPacketSystemState>>();
${options.thinBindings ? "            entry.thin_binding = create_thin_material_binding(*scene.engine, entry.mesh, material);" : ""}
        }
${options.meshOpacity ? "        resolve_render_task_mesh_extras(*scene.engine, task);\n" : ""}\
        task.shader_packet_scene_version = static_cast<double>(task_scene.state->renderable_version);
        task.record_state = FrameTaskRecordState::recorded;
#if BBLITE_RENDER_TASK_TRANSMISSION
        sync_transmission_geometry_depth(*scene.engine, task);
#endif
`;
    }

    private sceneLifecycleSource(
        managerSeek: string,
        vatSeek: string,
        options: SceneCoreOptions,
    ): string {
        const { file, declaration: buildScene } =
            this.context.functionDeclaration(
                "src/scene/scene-core.ts",
                "buildScene",
            );
        const built = this.context.findNodes(
            buildScene,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                sameSource(node.left, "ctx._built"),
        );
        if (built.length !== 1)
            this.context.contractError(
                buildScene,
                "Expected one scene build completion flag.",
            );
        const builtValue = new PinnedNumericLowerer(file, {
            bindings: new Map(),
            calls: new Map(),
        }).expression(built[0]!.right);
        const pending = this.context.functionDeclaration(
            "src/frame-graph/render-task-transaction.ts",
            "resolvePendingTaskMeshes",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(pending.declaration, "renderable"),
            "rebuild(candidate.scene, mesh, material, resources)",
            "Explicit render-task material construction",
        );
        // The build publishes the deferred renderables with one
        // `_renderableVersion` bump, which the renderers follow.
        if (
            this.context.findNodes(
                buildScene,
                (node): node is ts.PostfixUnaryExpression =>
                    ts.isPostfixUnaryExpression(node) &&
                    node.operator === ts.SyntaxKind.PlusPlusToken &&
                    sameSource(node.operand, "ctx._renderableVersion"),
            ).length !== 1
        )
            this.context.contractError(
                buildScene,
                "Expected one renderable-version bump when the scene builds.",
            );
        return `void register_scene(Scene& scene) {
    require_scene_engine(scene);
    const auto found = std::find_if(
        scene.engine->scenes().begin(),
        scene.engine->scenes().end(),
        [&scene](const std::shared_ptr<Scene>& registered) {
            return registered && registered->shares_identity(scene);
        });
    if (found != scene.engine->scenes().end()) return;${managerSeek}${vatSeek}
${options.lightingValidation ? "    validate_scene_lighting(scene);\n" : ""}\
${options.rectAreaLighting ? "    refresh_rect_area_lighting(scene);\n" : ""}\
    // The first build composes the scene's pipelines.
    if (!scene.state->source_built) compose_scene_groups(*scene.state);
${options.pbrSceneHooks ? "    prepare_pbr_scene_build(scene);\n" : ""}\
    drain_scene_deferred_builders(scene);
${options.pbrSceneHooks ? "    finish_pbr_scene_build(scene);\n" : ""}\
    scene.state->source_built = ${builtValue};
    ++scene.state->renderable_version;
    // The source builders read public material arrays when registration
    // creates their UBOs; direct later array writes do not bump _uboVersion.
    for (const auto mesh : scene.meshes) {
        const auto material = ${recordAt("scene.engine->meshes", "mesh")}.material;
        if (material.value < scene.engine->materials.size()) {
            auto& record = ${recordAt("scene.engine->materials", "material")};
            ${shaderUniformPublication(this.context, "record")}
            if (!record.source_colors_registered) {
                project_material_source_colors(record);
                record.source_colors_registered = true;
            }
        }
    }
    scene.material_family_mask = scene_material_families(scene);
${
    options.geometryTaskPreload
        ? `    // Each geometry task's \`_preload\`, which registration awaits before it
    // builds the frame graph.
    for (const auto task_handle : scene.frame_passes()) {
        auto& task = ${recordAt("scene.engine->frame_tasks", "task_handle")};
        if (task.kind == FrameTaskKind::geometry)
            task.geometry_preloaded_families =
                upstream::preload_geometry_task(*scene.engine, scene, task.geometry);
    }
`
        : ""
}\
${
    options.liveTaskAdd
        ? `    // \`ctx._frameGraph.build()\` records every task, including those
    // added while the scene was registered before.
    for (const auto task_handle : scene.frame_passes()) {
        auto& task = ${recordAt("scene.engine->frame_tasks", "task_handle")};
        if (task.record_state == FrameTaskRecordState::pending_build)
            task.record_state = FrameTaskRecordState::queued;
    }
`
        : ""
}\
    // registerScene builds the frame graph after the scene's material groups.
    // resolvePendingTaskMeshes constructs the queued explicit task renderables there.
    for (const auto task_handle : scene.frame_passes()) {
        auto& task = ${recordAt("scene.engine->frame_tasks", "task_handle")};
${options.renderTargetState ? "        record_task_targets(*scene.engine, task);\n" : ""}\
${
    options.ssrTasks
        ? `        if (task.kind == FrameTaskKind::ssr || task.kind == FrameTaskKind::ssr_composite)
            record_ssr_inputs(*scene.engine, scene, task_handle);
`
        : ""
}\
${
    options.taskMethodSlots
        ? `        // The build records every task: one scene code wrapped runs its record.
        if (task.kind == FrameTaskKind::effect && task.record_override) {
            record_effect_task(*scene.engine, task_handle);
            continue;
        }
`
        : ""
}\
#if BBLITE_RENDER_TASK_TRANSMISSION
        if (task.kind == FrameTaskKind::geometry)
            task.record_state = FrameTaskRecordState::recorded;
#endif
        if (task.kind != FrameTaskKind::render || task.record_state == FrameTaskRecordState::recorded) continue;
${this.renderTaskRecordSource(options)}
    }
${
    options.text
        ? `    std::stable_sort(scene.state->text_renderables.begin(), scene.state->text_renderables.end(),
        [](const auto& a, const auto& b) { return a->order < b->order; });\n`
        : ""
}\
    scene.engine->rendering_contexts.push_back(${renderingContextKind(this.context, "src/scene/scene-core.ts")},
        std::make_shared<Scene>(scene));
${options.overlayScenes ? "    move_swapchain_overlays_after_base(scene);\n" : ""}\
}

#if BBLITE_HAS_SHADOWS
void retire_scene_shadow_states(Scene& scene) {
    for (const ShadowGeneratorHandle generator :
         scene.pending_shadow_retirements) {
        if (generator.value >= scene.engine->shadow_generators.size()) {
            continue;
        }
        const bool still_active = std::any_of(
            scene.lights.begin(),
            scene.lights.end(),
            [&](const LightHandle light) {
                return
                    light.value < scene.engine->lights.size() &&
                    ${recordAt("scene.engine->lights", "light")}
                            .shadow_generator.value == generator.value;
            });
        if (still_active) continue;
        ShadowGeneratorRecord& shadow =
            ${recordAt("scene.engine->shadow_generators", "generator")};
        // Every caster pass the generator built: one for a single-map
        // generator, one per cascade layer for a cascaded one.
        const std::vector<TaskHandle> retired = shadow.caster_tasks;
        std::erase_if(scene.state->internal_passes, [&retired](const SceneInternalPass& pass) {
            return std::any_of(retired.begin(), retired.end(), [&pass](const TaskHandle task) {
                return pass.task.value == task.value;
            });
        });
        for (const TaskHandle task : retired) {
            if (auto* record = bbl::handle_find(scene.engine->frame_tasks, task)) {
                *record = FrameTaskRecord{};
                record->execution_enabled = false;
            }
        }
        if (auto* target = bbl::handle_find(scene.engine->render_targets, shadow.map_target)) {
            *target = RenderTargetRecord{};
            target->retired = true;
            ++scene.engine->render_targets_version;
        }${
            options.csmStaticCache
                ? `
        // The cached state's \`csm-static-cache\` texture goes with its passes.
        if (shadow.csm_cache) {
            if (auto* cache_target = bbl::handle_find(scene.engine->render_targets,
                                                      shadow.csm_cache->cache_target)) {
                *cache_target = RenderTargetRecord{};
                cache_target->retired = true;
                ++scene.engine->render_targets_version;
            }
            shadow.csm_cache->cache_target = RenderTargetHandle{};
        }`
                : ""
        }
        shadow.caster_tasks = std::vector<TaskHandle>{};
        shadow.csm_cascades = std::vector<ShadowCascade>{};
        shadow.map_target = RenderTargetHandle{};
        for (LightRecord& light : scene.engine->lights) {
            if (light.shadow_generator.value == generator.value) {
                light.shadow_generator = ShadowGeneratorHandle{};
            }
        }
    }
    scene.pending_shadow_retirements.clear();
}
#endif

${lowerSceneDisposalCallbacks(this.context)}

void dispose_scene(Scene& scene) {
    if (scene.disposed) return;
    scene.disposed = true;
    unregister_scene(scene);
    dispose_scene_callbacks(scene, [&] {
    for (const auto mesh : scene.meshes) unregister_mesh_material_scene(scene, mesh);
    scene.meshes.clear();
    scene.lights.clear();
    scene.tasks.clear();
    scene.state->internal_passes.clear();
#if BBLITE_HAS_SHADOWS
    retire_scene_shadow_states(scene);
#endif
    scene.animation_groups.clear();
#if BBLITE_HAS_SPRITES
    scene.state->billboard_members.reset();
    scene.billboard_systems.clear();
    scene.state->billboard_renderables.clear();
    scene.state->depth_sprite_members.reset();
    scene.depth_hosted_sprite_layers.clear();
#endif
    // The published lists the renderers follow are empty now.
    ++scene.state->renderable_version;
    scene.splat_meshes.clear();
    scene.state->backgrounds.clear();
    scene.state->pbr_composition.environment.reset();
${options.text ? "    scene.state->text_members.reset();\n    scene.state->text_renderables.clear();\n" : ""}\
    scene.before_render.clear();
    scene.animation_seekers.clear();
    scene.deferred_builders.clear();
${options.nodeMaterials ? "    scene.state->node_material_groups.clear();\n" : ""}\
${
    options.pbrSceneHooks
        ? `    scene.state->pbr_material_group.reset();
    scene.state->source_material_groups.reset();
    scene.state->material_outputs.clear();
    scene.state->material_runtime_error = nullptr;
    scene.state->pbr_material_swap_queue.clear();
    scene.state->material_group_rebuild_pending = false;
    scene.state->process_material_groups = nullptr;
    scene.state->enqueue_material_group = nullptr;
    scene.state->complete_material_group = nullptr;
`
        : ""
}\
    scene.camera = {};
    });
}

${
    options.taskBuild
        ? `${lowerFrameGraphTaskBuild(this.context, this.renderTaskRecordSource(options), { effect: options.effectTasks, ssao: options.ssaoTasks }, options.taskMethodSlots ?? false, options.renderTargetState ?? false)}
`
        : ""
}${options.liveTaskAdd ? this.liveTaskAddSource(options.taskRemoval === true) : ""}${options.taskRemoval ? lowerTaskRemoval(this.context) : ""}${
            options.liveTaskAdd || options.taskDisposal
                ? lowerTaskExecutionCheck(this.context, {
                      disposal: options.taskDisposal ?? false,
                      pendingBuild: options.liveTaskAdd ?? false,
                  })
                : ""
        }${options.deformedPosition ? `${lowerDeformedVertex(this.context)}\n` : ""}void rebuild_scene_renderables(Scene& scene) {
    require_scene_engine(scene);
${options.rectAreaLighting ? "    refresh_rect_area_lighting(scene);\n" : ""}\
${options.pbrSceneHooks ? "    rebuild_pbr_material_group(scene, false, true);\n" : "    if (scene.state->source_built) compose_scene_groups(*scene.state);\n"}\
#if BBLITE_HAS_SHADOWS
    retire_scene_shadow_states(scene);
#endif
    scene.topology_rebuild_pending = false;
    ++scene.render_topology_version;
}

`;
    }
}
