import { lowerSceneBeforeRenderDispatch } from "./camera-control-attachment.js";
import { lowerHierarchyInstanceOperations } from "./hierarchy-instance-lowerer.js";
import { renderingContextKind } from "./rendering-context-kind.js";
import {
    assertOverlayComposition,
    lowerOverlayScenes,
} from "./overlay-scene-lowerer.js";
import ts from "typescript";
import { assetRootTransformSource } from "./asset-root-transform.js";
import { LoweredSource, LoweringContext } from "./context.js";
import { lowerMat4InvertCpp } from "./pinned-function-lowerer.js";
import { lowerMat4DecomposeFull } from "./pinned-mat4-decompose.js";
import {
    sceneNodeTransformsSource,
    sceneNodeTraversalSource,
} from "./scene-node-transforms.js";
import { PinnedNumericLowerer } from "./pinned-numeric-lowerer.js";
import { lowerAssetSceneAttachment } from "./asset-scene-attachment.js";
import { lowerMeshMaterialSetter } from "./mesh-material-setter.js";
import { lowerMeshGpuDisposal } from "./mesh-gpu-disposal.js";
import { lowerPbrMaterialGroups } from "./pbr-material-groups.js";
import { recordAt } from "../compiler/record-access.js";
import { lowerMeshGeometryAccess } from "./mesh-geometry-access.js";
import { lowerSceneNodeRemoval } from "./scene-node-removal.js";
import { lowerSceneDisposalCallbacks } from "./scene-disposal.js";
import { shaderUniformPublication } from "./shader-uniforms.js";
import {
    lowerFrameGraphTaskBuild,
    lowerTaskExecutionCheck,
} from "./frame-graph-task-build.js";
import { lowerTaskRemoval } from "./frame-graph-task-removal.js";
import { lowerDeformedVertex } from "./deformed-vertex.js";
import { sameSource } from "../compiler/syntax.js";

const fogModulePath = "src/scene/scene-ubo-extras.ts";
const fogName = "setFog";
const clipPlaneModulePath = fogModulePath;
const clipPlaneName = "setClipPlane";

/**
 * cloneTransformNode's recursive copy over an import that carries its node
 * hierarchy: every node, the synthetic root included, is copied with its TRS
 * and raw matrix, linked and listed in the source's order, and each wrapper
 * copy hangs under its node's copy.
 */
function assetHierarchyCloneCpp(): string {
    return `
    const TransformNodeHandle source_root_node = source.root_node;
    const std::vector<TransformNodeHandle> source_nodes = source.nodes;
    if (source_root_node.value != invalid_handle) {
        std::unordered_map<std::uint32_t, TransformNodeHandle> copies;
        const auto copy_node = [&](const TransformNodeHandle& from) {
            // A copy, not a reference: the factory may grow the node table.
            const TransformNodeRecord original = ${recordAt("engine.transform_nodes", "from")};
            TransformNodeHandle made = create_transform_node(
                engine, original.name, original.position, original.rotation_quaternion,
                original.scaling);
            TransformNodeRecord& copy = ${recordAt("engine.transform_nodes", "made")};
            copy.rotation = original.rotation;
            copy.has_rotation_quaternion = original.has_rotation_quaternion;
            if (original.local_matrix)
                copy.local_matrix.emplace(original.local_matrix->begin(), original.local_matrix->end());
            copy.local_matrix_locked = original.local_matrix_locked;
            copies.emplace(from.value, made);
            return made;
        };
        const auto copied = [&](const TransformNodeHandle& from) {
            const auto found = copies.find(from.value);
            if (found == copies.end())
                throw std::runtime_error("Imported node hierarchy left its asset.");
            return found->second;
        };
        clone.root_node = copy_node(source_root_node);
        clone.nodes.resize(source_nodes.size());
        for (std::size_t index = 0; index < source_nodes.size(); ++index) {
            if (source_nodes[index].value != invalid_handle)
                clone.nodes[index] = copy_node(source_nodes[index]);
        }
        std::vector<TransformNodeHandle> originals{source_root_node};
        for (const TransformNodeHandle& node : source_nodes) {
            if (node.value != invalid_handle) originals.push_back(node);
        }
        for (const TransformNodeHandle& from : originals) {
            const TransformNodeRecord original = ${recordAt("engine.transform_nodes", "from")};
            const TransformNodeHandle made = copied(from);
            if (original.parent.value != invalid_handle)
                set_transform_node_parent(engine, made, copied(original.parent));
            for (const TransformNodeChild& child : original.children) {
                if (const auto* mesh = std::get_if<MeshHandle>(&child))
                    push_transform_node_child(engine, made, cloned_handle(*mesh));
                else
                    push_transform_node_child(
                        engine, made, copied(std::get<TransformNodeHandle>(child)));
            }
        }
        for (const MeshHandle cloned_mesh : clone.meshes) {
            const TransformNodeHandle node =
                ${recordAt("engine.meshes", "cloned_mesh")}.transform_parent;
            if (node.value != invalid_handle)
                set_mesh_transform_parent(engine, cloned_mesh, copied(node));
        }
    }`;
}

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
    /** A render target's `_colorView` presence is read. */
    colorViewState?: boolean;
    /** A task may be removed from a graph (`removeTask`). */
    taskRemoval?: boolean;
    /** A render or effect task may be disposed. */
    taskDisposal?: boolean;
    /** Scene code replaces an effect task's `record` / `dispose`. */
    taskMethodSlots?: boolean;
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
        const { declaration: addToScene } = this.context.functionDeclaration(
            modulePath,
            addName,
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(addToScene, "kids"),
            "(entity as unknown as SceneNode).children",
            "Pinned addToScene child traversal",
        );
        const addChildrenLoops = this.context.findNodes(
            addToScene,
            (node): node is ts.ForOfStatement =>
                ts.isForOfStatement(node) &&
                this.context.propertyPath(node.expression)?.join(".") ===
                    "kids",
        );
        if (addChildrenLoops.length !== 1) {
            this.context.contractError(
                addToScene,
                "Expected addToScene to walk its ordered children exactly once.",
            );
        }
        const addChildrenLoop = addChildrenLoops[0]!;
        const childParentWrites = this.context.findNodes(
            addChildrenLoop.statement,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                this.context.propertyPath(node.left)?.join(".") ===
                    "child.parent" &&
                this.context.propertyPath(node.right)?.join(".") === "entity",
        );
        const childRecursiveAdds = this.context.findNodes(
            addChildrenLoop.statement,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isIdentifier(node.expression) &&
                node.expression.text === addName &&
                node.arguments.length === 2 &&
                this.context.propertyPath(node.arguments[0]!)?.join(".") ===
                    "scene" &&
                this.context.propertyPath(node.arguments[1]!)?.join(".") ===
                    "child",
        );
        if (
            childParentWrites.length !== 1 ||
            childRecursiveAdds.length !== 1 ||
            childParentWrites[0]!.end >= childRecursiveAdds[0]!.pos
        ) {
            this.context.contractError(
                addChildrenLoop,
                "Expected addToScene to set each child parent before recursing.",
            );
        }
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
        const transformNodeModulePath = "src/scene/transform-node.ts";
        const { declaration: cloneTransformNode } =
            this.context.functionDeclaration(
                transformNodeModulePath,
                "cloneTransformNode",
            );
        if (
            !this.context.hasNode(
                cloneTransformNode,
                (node) =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
                    ts.isStringLiteral(node.left) &&
                    node.left.text === "_gpu" &&
                    ts.isIdentifier(node.right) &&
                    node.right.text === "src",
            ) ||
            !this.context.hasNode(
                cloneTransformNode,
                (node) =>
                    ts.isForOfStatement(node) &&
                    this.context.propertyPath(node.expression)?.join(".") ===
                        "src.children",
            ) ||
            !this.context.hasCall(cloneTransformNode, "cloneTransformNode")
        ) {
            this.context.contractError(
                cloneTransformNode,
                "Expected cloneTransformNode to route meshes and recursively clone children.",
            );
        }
        const cloneChildPushes = this.context.findNodes(
            cloneTransformNode,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                this.context.propertyPath(node.expression)?.join(".") ===
                    "clone.children.push",
        );
        if (cloneChildPushes.length !== 1) {
            this.context.contractError(
                cloneTransformNode,
                "Expected cloneTransformNode to append each cloned child to the traversal list.",
            );
        }
        const { declaration: cloneMeshNode } = this.context.functionDeclaration(
            transformNodeModulePath,
            "cloneMeshNode",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(cloneMeshNode, "meshClone"),
            `initMeshTransform({...mesh, name: mesh.name + "_clone", children: [], _gpu: mesh._gpu, _localMatrix: undefined, _localMatrixLocked: undefined, _trsMatrix: undefined},
        mesh.position.x, mesh.position.y, mesh.position.z, 0, 0, 0,
        mesh.scaling.x, mesh.scaling.y, mesh.scaling.z)`,
            "Mesh cloning starts a fresh transform state over shared geometry",
        );
        if (
            !this.context.hasNode(
                cloneMeshNode,
                (node) =>
                    ts.isPropertyAssignment(node) &&
                    this.context.propertyName(node.name) === "_gpu" &&
                    this.context.propertyPath(node.initializer)?.join(".") ===
                        "mesh._gpu",
            ) ||
            !this.context.hasCall(cloneMeshNode, "retain")
        ) {
            this.context.contractError(
                cloneMeshNode,
                "Expected mesh clones to retain and share their GPU-backed resources.",
            );
        }
        // The pinned clone naming: `mesh.name + "_clone"`. The suffix
        // flows into the emitted record copy so a scene searching by name
        // never matches a clone under the source's own name.
        const cloneSuffixes = this.context
            .findNodes(
                cloneMeshNode,
                (node): node is ts.BinaryExpression =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
                    this.context.propertyPath(node.left)?.join(".") ===
                        "mesh.name" &&
                    ts.isStringLiteral(
                        this.context.unwrapExpression(node.right),
                    ),
            )
            .map(
                (concat) =>
                    (
                        this.context.unwrapExpression(
                            concat.right,
                        ) as ts.StringLiteral
                    ).text,
            );
        if (cloneSuffixes.length !== 1) {
            this.context.contractError(
                cloneMeshNode,
                "Expected one pinned clone-name suffix.",
            );
        }
        const cloneSuffix = cloneSuffixes[0]!;
        // A scene that writes SceneNode transforms loads glTF assets with
        // their node hierarchy, which the root edit, setParent and cloning
        // then address.
        const nodeHierarchy =
            options.sceneNodeTransforms === true &&
            options.transformNodes === true;
        for (const property of ["entities", "_gpu", "material", "lightType"]) {
            if (
                !this.context.hasNode(
                    addToScene,
                    (node) =>
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
                        ts.isStringLiteral(node.left) &&
                        node.left.text === property &&
                        ts.isIdentifier(node.right) &&
                        node.right.text === "entity",
                )
            ) {
                this.context.contractError(
                    addToScene,
                    `Expected '${property}' entity routing.`,
                );
            }
        }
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
        const value = (input: number): string =>
            this.context.floatLiteral(input);
        const meshDirtySource = this.meshDirtySource(
            options.lightChildren === true,
        );
        const visibilitySource = this.visibilitySource(options);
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
        const mirroredSource = this.mirroredSource(options);
        const parentMatrixHelpers = options.parenting
            ? [
                  "using upstream::mat4_multiply_into;",
                  lowerMat4InvertCpp(this.context),
                  lowerMat4DecomposeFull(this.context),
              ].join("\n\n")
            : "";
        const parentingSource = this.parentingSource(
            options,
            parentMatrixHelpers,
        );
        const geometryAccessSource = this.geometryAccessSource(options);
        const fogSource = this.fogSource(options);
        const clipPlaneSource = this.clipPlaneSource(options);
        // The emitted removal is the pinned mesh arm — removeFromScene
        // dispatches a mesh to removeMeshFromScene, whose scene-list
        // splice plus mutation mark is what the native erase and
        // membership bump mirror. Anchored on the splice pair itself
        // rather than only on the dispatcher's existence, so a
        // restructured mesh arm refuses generation instead of leaving the
        // native erase mirroring a branch the pin no longer has.
        this.context.functionDeclaration(
            "src/scene/scene-remove.ts",
            "removeFromScene",
        );
        const { declaration: meshRemoval } = this.context.functionDeclaration(
            "src/scene/scene-remove.ts",
            "removeMeshFromScene",
        );
        this.context.expectShapeCount(
            meshRemoval,
            "o.splice(oi, 1)",
            "Retired material group output removal",
        );
        const meshSplices = this.context.findNodes(
            meshRemoval,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                this.context.propertyPath(node.expression)?.join(".") ===
                    "scene.meshes.splice",
        );
        if (meshSplices.length !== 1) {
            this.context.contractError(
                meshRemoval,
                "Pinned removeMeshFromScene no longer splices " +
                    "scene.meshes exactly once.",
            );
        }
        this.context.assertExpressionShape(
            this.context.variableInitializer(meshRemoval, "mi2"),
            "scene.meshes.indexOf(mesh)",
            "Pinned mesh-removal index",
        );
        // The task share: every task's \`_removeMesh\`, then every render
        // task's built-entry removal. Neither drops a queued request.
        this.context.expectShapeCount(
            meshRemoval,
            "task._removeMesh?.(mesh)",
            "scene task mesh-removal hooks",
        );
        this.context.expectShapeCount(
            meshRemoval,
            "_removeMeshFromRenderTask(task, mesh)",
            "scene render-task built-entry removal",
        );
        // The shared renderTaskRemovalHeader checks the delegated removal
        // and its removed-generation publication for both callers.
        if (
            this.context.hasNode(
                meshRemoval,
                (node) =>
                    ts.isPropertyAccessExpression(node) &&
                    node.name.text === "_pendingMeshes",
            )
        )
            this.context.contractError(
                meshRemoval,
                "Scene mesh removal now drops queued task requests.",
            );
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
        return {
            modulePath,
            symbolName: `${createName},${addName},cloneTransformNode,removeFromScene,${beforeName},${disposeName},${registerName}${options.fog ? `,${fogName}` : ""}${options.clipPlane ? `,${clipPlaneName}` : ""}`,
            header: "",
            source: `// ${this.context.provenance(modulePath, `${createName}, ${addName}, ${beforeName}, ${registerName}`, `${disposeModule}#${disposeName}, ${transformNodeModulePath}#cloneTransformNode, cloneMeshNode`)}
#include <bblite/runtime.hpp>
${options.geometryAccess ? "#include <bblite/mesh_cpu_streams.hpp>" : ""}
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
#include <algorithm>
#include <array>
#include <cmath>
#include <exception>
#include <optional>
#include <stdexcept>
#include <utility>

namespace bbl {
namespace {

void require_scene_engine(const Scene& scene) {
    if (!scene.engine) throw std::runtime_error("Scene is not associated with an engine.");
}

std::uint32_t material_family_bit(
    const Engine& engine,
    MeshHandle mesh) {
    if (mesh.value >= engine.meshes.size()) return 0;
    const MaterialHandle material = ${recordAt("engine.meshes", "mesh")}.material;
    if (material.value >= engine.materials.size()) return 0;
    const MaterialRecord& record = ${recordAt("engine.materials", "material")};
    return bbl::material_family_bit(record);
}

std::uint32_t scene_material_families(const Scene& scene) {
    std::uint32_t result = 0;
    if (scene.state->source_material_publication) {
        for (const auto& output : scene.state->material_outputs) result |= bbl::material_family_bit(${recordAt("scene.engine->materials", "output->material")});
        return result;
    }
    for (const MeshHandle mesh : scene.meshes) {
        result |= material_family_bit(*scene.engine, mesh);
    }
    return result;
}

} // namespace

${lowerMeshMaterialSetter(this.context, options.meshOpacity === true)}
${this.sceneCreationSource(callbackDelta, value, clear, options)}${options.pbrSceneHooks ? lowerPbrMaterialGroups(this.context, options.gltfSceneHooks ?? options.pbrSceneHooks, options.thinBindings, options.pbrMaterials) : ""}${this.meshMembershipSource(options)}${this.assetCloneSource(cloneSuffix, nodeHierarchy)}${this.assetRootSource(nodeHierarchy, options.lightChildren === true)}${this.assetMembershipSource(options)}${this.eventRegistrationSource()}${this.sceneLifecycleSource(managerSeek, vatSeek, options)}${options.overlayScenes ? lowerOverlayScenes(this.context) : ""}void enable_scene_transmission(Scene& scene) {
    require_scene_engine(scene);
${options.sceneTransmission ? this.rejectSharedTransmissionRetarget() : ""}    scene.transmission_enabled = true;
}
${fogSource}${clipPlaneSource}${meshDirtySource}${visibilitySource}${transformNodeSource}${mirroredSource}${parentingSource}${geometryAccessSource}
${options.sceneNodeTransforms ? sceneNodeTransformsSource(options.transformNodes === true) + sceneNodeTraversalSource(this.context, { transformNodes: options.transformNodes === true, parenting: options.parenting === true }) + lowerSceneNodeRemoval(this.context) : ""}
} // namespace bbl
`,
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
`;
    }

    private visibilitySource(options: SceneCoreOptions): string {
        return options.visibility
            ? `
// setSubtreeVisible (subtree_visibility.hpp) over the scene's node graphs.
void set_mesh_visible(
    Engine& engine,
    MeshHandle mesh,
    bool visible) {
    upstream::set_subtree_visible(upstream::MeshVisibilityGraph{engine}, mesh, visible);
}
${
    options.sceneNodeTransforms
        ? `
namespace {
// Any retained scene node: a mesh, a transform node or an asset root.
struct SceneNodeVisibilityGraph {
    using Node = SceneNodeHandle;
    Engine& engine;
    MeshVisibility& visible(const SceneNodeHandle& node) { return scene_node_visibility(engine, node); }
    SceneNodeChildrenView children(const SceneNodeHandle& node) { return scene_node_children(engine, node); }
};
} // namespace

void set_scene_node_visible(
    Engine& engine,
    const SceneNodeHandle& node,
    bool visible) {
    upstream::set_subtree_visible(SceneNodeVisibilityGraph{engine}, node, visible);
}
`
        : ""
}`
            : "";
    }

    private transformNodeSource(options: SceneCoreOptions): string {
        return options.transformNodes
            ? `
// ${this.context.provenance("src/scene/transform-node.ts", "createTransformNode")}
TransformNodeHandle create_transform_node(
    Engine& engine,
    std::string name,
    Vec3d position,
    Vec4 rotation_quaternion,
    Vec3 scaling) {
    TransformNodeRecord node;
    node.name = std::move(name);
    node.position = position;
    node.rotation_quaternion = rotation_quaternion;
    // The pin stores the quaternion unconditionally; the record's Euler
    // lane exists only so one composition serves nodes and meshes alike,
    // and a node never writes it.
    node.has_rotation_quaternion = true;
    node.scaling = scaling;
    // A node lives as long as a handle to it (\`TransformNodeLease\`); the
    // records of those whose last handle went take the next nodes.
    reclaim_transform_nodes(engine);
    std::uint32_t slot = 0;
    if (!engine.free_transform_node_slots.empty()) {
        slot = engine.free_transform_node_slots.back();
        engine.free_transform_node_slots.pop_back();
        node.generation = engine.transform_nodes[slot].generation + 1;
        engine.transform_nodes[slot] = std::move(node);
    } else {
        slot = static_cast<std::uint32_t>(engine.transform_nodes.size());
        engine.transform_nodes.push_back(std::move(node));
    }
    const std::uint32_t generation = engine.transform_nodes[slot].generation;
    return TransformNodeHandle{
        slot, generation, js::make_gc_shared<TransformNodeLease>(engine, slot, generation)};
}

namespace {
// scene-node.ts onWmDirty, which every TRS lane write runs: the write hands
// a raw local matrix back to the TRS lanes -- unless the node is locked, as
// a loaded glTF \`matrix\` node is until setParent releases it, when the
// write changes nothing the node composes.
void transform_node_trs_written(
    Engine& engine,
    TransformNodeHandle node) {
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    if (record.local_matrix_locked) return;
    record.local_matrix.reset();
    mark_transform_node_dirty(engine, node);
}
} // namespace

void set_transform_node_position(
    Engine& engine,
    TransformNodeHandle node,
    Vec3d position) {
    ${recordAt("engine.transform_nodes", "node")}.position = position;
    transform_node_trs_written(engine, node);
}

void set_transform_node_scaling(
    Engine& engine,
    TransformNodeHandle node,
    Vec3 scaling) {
    ${recordAt("engine.transform_nodes", "node")}.scaling = scaling;
    transform_node_trs_written(engine, node);
}

void set_transform_node_rotation(
    Engine& engine,
    TransformNodeHandle node,
    Vec3 rotation) {
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    record.rotation = rotation;
    // The pinned Euler proxy writes its quaternion source of truth. The
    // record expresses that same selection by composing the Euler lane when
    // this flag is false; pinnedTrsComposition performs eulerXYZToQuatTuple from the
    // upstream function before the matrix write.
    record.has_rotation_quaternion = false;
    transform_node_trs_written(engine, node);
}

void set_transform_node_rotation_quaternion(
    Engine& engine,
    TransformNodeHandle node,
    Vec4 rotation) {
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    record.rotation_quaternion = rotation;
    record.has_rotation_quaternion = true;
    transform_node_trs_written(engine, node);
}

// The parent SETTER is the pin's own _addChild trigger: it registers the
// child for invalidation, where the children array is only the traversal
// list. Registering here rather than at that array's push is what makes a
// scene which writes the link and never pushes still follow its parent.
void set_mesh_transform_parent(
    Engine& engine,
    MeshHandle mesh,
    TransformNodeHandle parent) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    if (parent.value != invalid_handle && parent.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node parent handle " + std::to_string(parent.value) +
            " for mesh " + std::to_string(mesh.value) + " (" + ${recordAt("engine.meshes", "mesh")}.name + ").");
    }
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    if (
        record.transform_parent.value == parent.value &&
        record.parent.value >= engine.meshes.size() &&
        !record.parent_world${options.worldMatrixProviders ? " &&\n        !record.provider_world" : ""}) {
        return;
    }
    unregister_from_parents(engine, record, mesh);${options.worldMatrixProviders ? "\n    clear_mesh_world_matrix_provider(record);" : ""}
    record.parent = MeshHandle{};
    record.transform_parent = parent;
    if (parent.value == invalid_handle) {
        record.parent_world.reset();
    }
    mark_mesh_dirty(engine, mesh);
    if (parent.value < engine.transform_nodes.size()) {
        std::vector<MeshHandle>& new_children =
            ${recordAt("engine.transform_nodes", "parent")}.parented_meshes;
        if (std::find(new_children.begin(), new_children.end(), mesh) ==
            new_children.end()) {
            new_children.push_back(mesh);
        }
    }
}

// The same trigger one level up. mark_transform_node_dirty already
// recurses into parented_nodes, and transform_node_world already
// composes record.parent; this is the write that links the two, so a
// node hung under another follows it exactly as a mesh does.
namespace {
void require_acyclic_transform_node_parent(
    const Engine& engine,
    TransformNodeHandle node,
    TransformNodeHandle parent) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node child handle.");
    }
    if (parent.value != invalid_handle && parent.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node parent handle " + std::to_string(parent.value) +
            " for node " + std::to_string(node.value) + " (" + ${recordAt("engine.transform_nodes", "node")}.name + ").");
    }
    TransformNodeHandle cursor = parent;
    std::size_t depth = 0;
    while (cursor.value < engine.transform_nodes.size()) {
        if (
            cursor.value == node.value ||
            depth++ >= engine.transform_nodes.size()) {
            throw std::runtime_error(
                "Transform-node parent cycle detected.");
        }
        cursor = ${recordAt("engine.transform_nodes", "cursor")}.parent;
    }
    if (cursor.value != invalid_handle) {
        throw std::runtime_error(
            "Invalid transform-node handle in parent chain.");
    }
}
} // namespace

void set_transform_node_parent(
    Engine& engine,
    TransformNodeHandle node,
    TransformNodeHandle parent) {
    require_acyclic_transform_node_parent(engine, node, parent);
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    if (record.parent.value == parent.value) return;
    if (record.parent.value < engine.transform_nodes.size()) {
        std::vector<TransformNodeHandle>& old_children =
            ${recordAt("engine.transform_nodes", "record.parent")}.parented_nodes;
        old_children.erase(
            std::remove(old_children.begin(), old_children.end(), node),
            old_children.end());
    }
    record.parent = parent;
    mark_transform_node_dirty(engine, node, false);
    if (parent.value < engine.transform_nodes.size()) {
        std::vector<TransformNodeHandle>& new_children =
            ${recordAt("engine.transform_nodes", "parent")}.parented_nodes;
        if (std::find(new_children.begin(), new_children.end(), node) ==
            new_children.end()) {
            new_children.push_back(node);
        }
    }
}

void push_transform_node_child(
    Engine& engine,
    TransformNodeHandle node,
    MeshHandle child) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (child.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    ${recordAt("engine.transform_nodes", "node")}.children.emplace_back(child);
}

void push_transform_node_child(
    Engine& engine,
    TransformNodeHandle node,
    TransformNodeHandle child) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (child.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node child handle.");
    }
    ${recordAt("engine.transform_nodes", "node")}.children.emplace_back(child);
}

namespace {
void validate_transform_node_traversal(
    const Engine& engine,
    TransformNodeHandle node,
    std::vector<bool>& active) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (active[node.value]) {
        throw std::runtime_error(
            "Transform-node traversal cycle detected.");
    }
    active[node.value] = true;
    const TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    for (const TransformNodeChild& entry : record.children) {
        if (const auto* mesh = std::get_if<MeshHandle>(&entry)) {
            if (mesh->value >= engine.meshes.size()) {
                throw std::runtime_error(
                    "Invalid mesh handle in transform-node traversal.");
            }
            continue;
        }
        validate_transform_node_traversal(
            engine,
            std::get<TransformNodeHandle>(entry),
            active);
    }
    active[node.value] = false;
}

void add_transform_node_children(
    Scene& scene,
    TransformNodeHandle node) {
    Engine& engine = *scene.engine;
    const TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    for (const TransformNodeChild& entry : record.children) {
        if (const auto* mesh = std::get_if<MeshHandle>(&entry)) {
            set_mesh_transform_parent(engine, *mesh, node);
            add_to_scene(scene, *mesh);
            continue;
        }
        const TransformNodeHandle child =
            std::get<TransformNodeHandle>(entry);
        set_transform_node_parent(engine, child, node);
        add_transform_node_children(scene, child);
    }
}
} // namespace

// ${this.context.provenance("src/scene/scene-core.ts", "addToScene")}
void add_to_scene(Scene& scene, TransformNodeHandle node) {
    require_scene_engine(scene);
    std::vector<bool> active(scene.engine->transform_nodes.size(), false);
    validate_transform_node_traversal(*scene.engine, node, active);
    add_transform_node_children(scene, node);
}
`
            : "";
    }

    private mirroredSource(options: SceneCoreOptions): string {
        return options.mirroredMeshes
            ? `
// ${this.context.provenance("src/mesh/enable-mirrored-meshes.ts", "enableMirroredMeshes")}
void enable_mirrored_meshes(Scene& scene) {
    require_scene_engine(scene);
    scene.mirrored_meshes = true;
    // installMirroredMeshSupport seeds every mesh present now -- the signs
    // their renderables are about to be built with, since registerScene
    // follows this call -- and then APPENDS its watcher to the scene's own
    // before-render list, so it observes the transforms this frame's
    // callbacks produced. Both halves are the pin's, and pushing the
    // watcher here rather than calling it from a frame loop is what keeps
    // the frame position the pin's rather than a comment's.
    Engine& engine = *scene.engine;
    static_cast<void>(
        upstream::refresh_mirrored_meshes(scene, engine));
    std::weak_ptr<SceneState> watched_state = scene.state;
    scene.before_render.push_back([watched_state](double) {
        std::shared_ptr<SceneState> retained = watched_state.lock();
        if (!retained) return;
        Scene watched = Scene::from_state(std::move(retained));
        Engine& owner = *watched.engine;
        if (upstream::refresh_mirrored_meshes(watched, owner)) {
            // frontFace is baked into the pipeline object, so a flip goes
            // through a rebuild. The pin raises enqueueMaterialSwap for
            // it; here the render plan is where a pipeline is
            // chosen, and its membership version is what rebuilds it.
            ++watched.render_topology_version;
        }
    });
}
`
            : "";
    }

    /**
     * set-parent.ts setParent over a transform-node child, the node's world
     * preserved exactly: the child's local becomes inverse(parentWorld) *
     * childWorld through applyLocal, which writes the decomposed TRS, keeps
     * the exact affine local as the node's raw matrix and releases a
     * loaded glTF \`matrix\` node's lock. A transform node hangs only under
     * another transform node here, so the parent is one or none.
     */
    private transformNodeReparentSource(): string {
        return `
namespace {
// set-parent.ts applyLocal.
void apply_transform_node_local(
    Engine& engine,
    TransformNodeHandle node,
    const std::array<float, 16>& local,
    bool preserve_matrix) {
    const PinnedParentDecomposed decomposed = pinned_parent_mat4_decompose(local);
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    record.local_matrix.reset();
    record.local_matrix_locked = false;
    record.position = Vec3d{
        decomposed.translation.x, decomposed.translation.y, decomposed.translation.z};
    record.rotation_quaternion = Vec4{
        static_cast<float>(decomposed.rotation.x),
        static_cast<float>(decomposed.rotation.y),
        static_cast<float>(decomposed.rotation.z),
        static_cast<float>(decomposed.rotation.w)};
    record.has_rotation_quaternion = true;
    record.scaling = Vec3{
        static_cast<float>(decomposed.scale.x),
        static_cast<float>(decomposed.scale.y),
        static_cast<float>(decomposed.scale.z)};
    if (preserve_matrix) record.local_matrix.emplace(local.begin(), local.end());
    mark_transform_node_dirty(engine, node);
}

bool is_transform_node_child(
    const TransformNodeChild& candidate,
    const TransformNodeHandle& child) {
    const auto* node = std::get_if<TransformNodeHandle>(&candidate);
    return node && *node == child;
}
} // namespace

// ${this.context.provenance("src/scene/set-parent.ts", "setParent")}
void reparent_transform_node(
    Engine& engine,
    TransformNodeHandle child,
    TransformNodeHandle parent) {
    // 1. The child's world, before either parent link moves.
    const std::array<float, 16> child_world =
        upstream::transform_node_world(engine, child);
    // 2. The link, and the traversal lists kept in step with it.
    const TransformNodeHandle old_parent =
        ${recordAt("engine.transform_nodes", "child")}.parent;
    if (!(old_parent == parent)) {
        if (old_parent.value < engine.transform_nodes.size()) {
            auto& old_children = ${recordAt("engine.transform_nodes", "old_parent")}.children;
            const auto found = std::find_if(
                old_children.begin(), old_children.end(),
                [&child](const TransformNodeChild& candidate) {
                    return is_transform_node_child(candidate, child);
                });
            if (found != old_children.end()) old_children.erase(found);
        }
        if (parent.value < engine.transform_nodes.size()) {
            auto& new_children = ${recordAt("engine.transform_nodes", "parent")}.children;
            if (std::none_of(
                    new_children.begin(), new_children.end(),
                    [&child](const TransformNodeChild& candidate) {
                        return is_transform_node_child(candidate, child);
                    })) {
                new_children.emplace_back(child);
            }
        }
    }
    // 3. No parent: the local is the old world.
    if (parent.value >= engine.transform_nodes.size()) {
        TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "child")};
        if (record.parent.value < engine.transform_nodes.size()) {
            auto& registered =
                ${recordAt("engine.transform_nodes", "record.parent")}.parented_nodes;
            registered.erase(
                std::remove(registered.begin(), registered.end(), child),
                registered.end());
        }
        record.parent = TransformNodeHandle{};
        apply_transform_node_local(engine, child, child_world, true);
        return;
    }
    set_transform_node_parent(engine, child, parent);
    // 4. inverse(parentWorld) * childWorld, or, under a singular parent,
    // the old world position over the TRS the node already had.
    const std::optional<std::array<float, 16>> inverse_parent =
        mat4_invert(upstream::transform_node_world(engine, parent));
    if (!inverse_parent) {
        const TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "child")};
        if (record.local_matrix) {
            std::array<float, 16> raw{};
            std::copy_n(record.local_matrix->begin(), 16, raw.begin());
            apply_transform_node_local(engine, child, raw, false);
        }
        set_transform_node_position(
            engine, child, Vec3d{child_world[12], child_world[13], child_world[14]});
        return;
    }
    // 5. The exact affine local.
    std::array<float, 16> local{};
    mat4_multiply_into(local, 0, *inverse_parent, 0, child_world, 0);
    apply_transform_node_local(engine, child, local, true);
}
`;
    }

    /**
     * world-matrix-state.ts's parent setter over an IWorldMatrixProvider: the
     * object is no node of either table, so the record keeps the program's
     * reads of its two properties and the frame polls the version
     * (`refresh_world_matrix_providers`), as the pin polls a foreign parent.
     */
    private worldMatrixProviderSource(): string {
        return `
// ${this.context.provenance("src/scene/world-matrix-state.ts", "createWorldMatrixState")}
void set_mesh_world_matrix_provider(
    Engine& engine,
    MeshHandle mesh,
    const void* identity,
    std::function<std::array<float, 16>()> world,
    std::function<double()> version) {
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    // The pin's setter returns on an unchanged parent before anything else.
    if (record.provider_world && record.provider_identity == identity) return;
    unregister_from_parents(engine, record, mesh);
    record.parent = MeshHandle{};
    record.transform_parent = TransformNodeHandle{};
    record.parent_world.reset();
    record.provider_world = std::move(world);
    record.provider_version = std::move(version);
    record.provider_identity = identity;
    record.provider_object.reset();
    record.provider_seen_version.reset();
    record.provider_world_snapshot.reset();
    mark_mesh_dirty(engine, mesh);
    if (std::find(engine.provider_meshes.begin(), engine.provider_meshes.end(), mesh) ==
        engine.provider_meshes.end()) {
        engine.provider_meshes.push_back(mesh);
    }
}
`;
    }

    private parentingSource(
        options: SceneCoreOptions,
        parentMatrixHelpers: string,
    ): string {
        return options.parenting
            ? `
namespace {

${parentMatrixHelpers}

void apply_parent_local(
    MeshRecord& record,
    const PinnedParentDecomposed& local) {
    // An imported record's root edit and loaded parent world stand for the
    // hierarchy it leaves. Once setParent writes a decomposed local TRS,
    // they have served the same purpose as the pin's raw local matrix and
    // must be cleared before the observable TRS becomes authoritative.
    record.parent_world.reset();
    record.outer_position = Vec3d{};
    record.outer_rotation = Vec3d{};
    record.outer_scaling = {1, 1, 1};
    record.outer_has_rotation_quaternion = false;
    record.position = Vec3d{
        local.translation.x,
        local.translation.y,
        local.translation.z};
    record.rotation = Vec3{};
    record.rotation_quaternion = Vec4{
        static_cast<float>(local.rotation.x),
        static_cast<float>(local.rotation.y),
        static_cast<float>(local.rotation.z),
        static_cast<float>(local.rotation.w)};
    record.has_rotation_quaternion = true;
    record.scaling = Vec3{
        static_cast<float>(local.scale.x),
        static_cast<float>(local.scale.y),
        static_cast<float>(local.scale.z)};
}

bool is_mesh_child(
    MeshHandle candidate,
    MeshHandle child) {
    return candidate == child;
}

bool is_mesh_child(
    const TransformNodeChild& candidate,
    MeshHandle child) {
    const auto* mesh = std::get_if<MeshHandle>(&candidate);
    return mesh && *mesh == child;
}

template <typename Children>
void unlink_child_links(
    Children& children,
    std::vector<MeshHandle>& registered,
    MeshHandle child) {
    const auto traversal = std::find_if(
        children.begin(),
        children.end(),
        [child](const auto& candidate) {
            return is_mesh_child(candidate, child);
        });
    if (traversal != children.end()) {
        // setParent removes the first public traversal entry. Explicit
        // duplicate pushes remain observable, exactly as Array.splice does.
        children.erase(traversal);
    }
    registered.erase(
        std::remove(registered.begin(), registered.end(), child),
        registered.end());
}

template <typename Children>
void link_child_links(
    Children& children,
    std::vector<MeshHandle>& registered,
    MeshHandle child) {
    if (
        std::find_if(
            children.begin(),
            children.end(),
            [child](const auto& candidate) {
                return is_mesh_child(candidate, child);
            }) == children.end()) {
        children.push_back(child);
    }
    if (std::find(registered.begin(), registered.end(), child) == registered.end()) {
        registered.push_back(child);
    }
}

void unlink_parent(
    Engine& engine,
    MeshHandle child,
    const MeshRecord& child_record) {
    if (child_record.transform_parent.value < engine.transform_nodes.size()) {
        TransformNodeRecord& old_parent =
            ${recordAt("engine.transform_nodes", "child_record.transform_parent")};
        unlink_child_links(
            old_parent.children, old_parent.parented_meshes, child);
    }
    if (child_record.parent.value < engine.meshes.size()) {
        MeshRecord& old_parent = ${recordAt("engine.meshes", "child_record.parent")};
        unlink_child_links(
            old_parent.children, old_parent.parented_meshes, child);
        offer_retired_mesh_slot(engine, child_record.parent);
    }
}

void link_parent(
    Engine& engine,
    MeshHandle child,
    MeshHandle parent) {
    if (parent.value >= engine.meshes.size()) return;
    MeshRecord& new_parent = ${recordAt("engine.meshes", "parent")};
    require_live_mesh_parent(new_parent);
    link_child_links(
        new_parent.children, new_parent.parented_meshes, child);
}

void link_parent(
    Engine& engine,
    MeshHandle child,
    TransformNodeHandle parent) {
    if (parent.value >= engine.transform_nodes.size()) return;
    TransformNodeRecord& new_parent = ${recordAt("engine.transform_nodes", "parent")};
    link_child_links(
        new_parent.children, new_parent.parented_meshes, child);
}

void apply_preserved_parent_local(
    Engine& engine,
    MeshHandle child,
    const std::array<float, 16>& child_world,
    const std::optional<std::array<float, 16>>& parent_world) {
    MeshRecord& child_record = ${recordAt("engine.meshes", "child")};
    if (!parent_world) {
        apply_parent_local(
            child_record,
            pinned_parent_mat4_decompose(child_world));
        mark_mesh_dirty(engine, child);
        return;
    }

    const std::optional<std::array<float, 16>> inverse_parent =
        mat4_invert(*parent_world);
    if (!inverse_parent) {
        // The pin cannot preserve a full transform beneath a singular
        // parent. It keeps the new link, clears a raw matrix override, copies
        // the old world position, and retains the existing rotation/scale.
        child_record.outer_position = Vec3d{};
        child_record.outer_rotation = Vec3d{};
        child_record.outer_scaling = {1, 1, 1};
        child_record.outer_has_rotation_quaternion = false;
        child_record.parent_world.reset();
        child_record.position = Vec3d{
            child_world[12], child_world[13], child_world[14]};
        mark_mesh_dirty(engine, child);
        return;
    }

    std::array<float, 16> local{};
    mat4_multiply_into(local, 0, *inverse_parent, 0, child_world, 0);
    apply_parent_local(
        child_record,
        pinned_parent_mat4_decompose(local));
    mark_mesh_dirty(engine, child);
}

void require_acyclic_mesh_parent(
    const Engine& engine,
    MeshHandle child,
    MeshHandle parent) {
    MeshHandle cursor = parent;
    std::size_t depth = 0;
    while (cursor.value < engine.meshes.size()) {
        if (
            cursor.value == child.value ||
            depth++ >= engine.meshes.size()) {
            throw std::runtime_error("Mesh parent cycle detected.");
        }
        cursor = ${recordAt("engine.meshes", "cursor")}.parent;
    }
}

} // namespace

// The bare \`child.parent = mesh\` write, for the parent lane a MESH holds.
// Its transform-node twin is \`set_mesh_transform_parent\` beside the
// transform-node factories, under that feature's own gate; the pin has one
// nullable \`parent\` field and this port has two handle tables, so the two
// entry points are what one field becomes. Like that twin this registers
// the child for invalidation and leaves \`children\` alone -- upstream the
// traversal list is filled by its own push -- and unlike \`set_mesh_parent\`
// below it does not preserve the child's world, because the field write
// upstream runs none of setParent's decomposition.
void set_mesh_transform_parent(
    Engine& engine,
    MeshHandle mesh,
    MeshHandle parent) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    if (parent.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh parent handle.");
    }
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    // The pin's setter returns on an unchanged parent before anything else.
    if (
        record.parent.value == parent.value &&
        record.transform_parent.value >= engine.transform_nodes.size()) {
        return;
    }
    require_acyclic_mesh_parent(engine, mesh, parent);
    require_live_mesh_parent(${recordAt("engine.meshes", "parent")});
    unregister_from_parents(engine, record, mesh);${options.worldMatrixProviders ? "\n    clear_mesh_world_matrix_provider(record);" : ""}
    record.transform_parent = TransformNodeHandle{};
    record.parent = parent;
    mark_mesh_dirty(engine, mesh);
    std::vector<MeshHandle>& new_children =
        ${recordAt("engine.meshes", "parent")}.parented_meshes;
    if (
        std::find(new_children.begin(), new_children.end(), mesh) ==
        new_children.end()) {
        new_children.push_back(mesh);
    }
}

// \`mesh.children.push(child)\`: the traversal half, the twin of
// \`push_transform_node_child\`. MeshRecord::children is the list the
// visibility cascade walks, and upstream a bare parent write never fills
// it, so a scene that wants both performs both.
void push_mesh_child(
    Engine& engine,
    MeshHandle mesh,
    MeshHandle child) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh handle.");
    }
    if (child.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    ${recordAt("engine.meshes", "mesh")}.children.emplace_back(child);
}
${options.worldMatrixProviders ? this.worldMatrixProviderSource() : ""}
// ${this.context.provenance("src/scene/set-parent.ts", "setParent")}
void set_mesh_parent(
    Engine& engine,
    MeshHandle child,
    MeshHandle parent) {
    MeshRecord& child_record = ${recordAt("engine.meshes", "child")};
    // setParent snapshots the old world before touching either parent link.
    // The local TRS written below therefore preserves the visible transform,
    // including a mirrored signed scale, across attach and detach.
    const std::array<float, 16> child_world =
        upstream::mesh_world_matrix(engine, child_record);
    const bool link_changed =
        child_record.parent != parent ||
        child_record.transform_parent.value < engine.transform_nodes.size()${options.worldMatrixProviders ? " ||\n        static_cast<bool>(child_record.provider_world)" : ""};
    if (link_changed) {
        unlink_parent(engine, child, child_record);${options.worldMatrixProviders ? "\n        clear_mesh_world_matrix_provider(child_record);" : ""}
        child_record.transform_parent = TransformNodeHandle{};
        child_record.parent = parent;
        link_parent(engine, child, parent);
    }

    if (parent.value >= engine.meshes.size()) {
        apply_preserved_parent_local(
            engine, child, child_world, std::nullopt);
        return;
    }

    const std::array<float, 16> parent_world =
        upstream::mesh_world_matrix(engine, ${recordAt("engine.meshes", "parent")});
    apply_preserved_parent_local(
        engine, child, child_world, parent_world);
}

void set_mesh_parent(
    Engine& engine,
    MeshHandle child,
    TransformNodeHandle parent) {
    MeshRecord& child_record = ${recordAt("engine.meshes", "child")};
    const std::array<float, 16> child_world =
        upstream::mesh_world_matrix(engine, child_record);
    const bool link_changed =
        child_record.transform_parent.value != parent.value ||
        child_record.parent.value < engine.meshes.size()${options.worldMatrixProviders ? " ||\n        static_cast<bool>(child_record.provider_world)" : ""};
    if (link_changed) {
        unlink_parent(engine, child, child_record);${options.worldMatrixProviders ? "\n        clear_mesh_world_matrix_provider(child_record);" : ""}
        child_record.parent = MeshHandle{};
        child_record.transform_parent = parent;
        link_parent(engine, child, parent);
    }

    const std::array<float, 16> parent_world =
        upstream::transform_node_world(engine, parent);
    apply_preserved_parent_local(
        engine, child, child_world, parent_world);
}
${options.transformNodes ? this.transformNodeReparentSource() : ""}
void set_asset_root_parent(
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
        asset.root_rotation_quaternion = Vec4d{
            root.rotation_quaternion.x, root.rotation_quaternion.y,
            root.rotation_quaternion.z, root.rotation_quaternion.w};
        asset.root_scaling = Vec3d{root.scaling.x, root.scaling.y, root.scaling.z};
        ++asset.root_quaternion_version;
        return;
    }`
            : ""
    }
    // The loader flattened the imported hierarchy nodes. Reparent every
    // rendered leaf as one operation; each leaf snapshots its own current
    // world, so their relative arrangement is preserved exactly.
    for (const MeshHandle mesh : ${recordAt("engine.assets", "child")}.meshes) {
        set_mesh_parent(engine, mesh, parent);
    }
}

namespace {

HierarchyInstancePoolRecord& hierarchy_instance_pool(
    Engine& engine,
    HierarchyInstancePoolHandle handle) {
    if (handle.value >= engine.hierarchy_instance_pools.size()) {
        throw std::runtime_error("Invalid hierarchy instance pool handle.");
    }
    return ${recordAt("engine.hierarchy_instance_pools", "handle")};
}

std::array<float, 16> hierarchy_instance_matrix(
    const std::vector<float>& matrix) {
    if (matrix.size() < 16) {
        throw std::runtime_error(
            "Hierarchy instance matrix requires sixteen values.");
    }
    std::array<float, 16> result{};
    std::copy_n(matrix.data(), 16, result.data());
    return result;
}

${lowerHierarchyInstanceOperations(this.context)}

} // namespace

// src/mesh/hierarchy-instance-pool.ts, preserving its fixed-capacity
// per-descendant pools and meshWorld^-1 * rootMatrix * meshWorld expansion.
HierarchyInstancePoolHandle create_hierarchy_instance_pool(
    Engine& engine,
    AssetHandle root_handle,
    double capacity_value) {
    if (
        !std::isfinite(capacity_value) || capacity_value < 0.0 ||
        std::floor(capacity_value) != capacity_value ||
        capacity_value > static_cast<double>(
            std::numeric_limits<std::uint32_t>::max())) {
        throw std::runtime_error(
            "createHierarchyInstancePool capacity must be a non-negative integer");
    }
    if (root_handle.value >= engine.assets.size()) {
        throw std::runtime_error("Invalid imported root handle.");
    }
    HierarchyInstancePoolRecord pool;
    pool.root = root_handle;
    pool.capacity = capacity_value;
    pool.meshes = ${recordAt("engine.assets", "root_handle")}.meshes;
    if (pool.meshes.empty()) {
        throw std::runtime_error(
            "createHierarchyInstancePool requires at least one mesh in the source hierarchy");
    }
    pool.bindings.reserve(pool.meshes.size());
    for (const MeshHandle handle : pool.meshes) {
        MeshRecord& mesh = ${recordAt("engine.meshes", "handle")};
        if (mesh.thin_instances) {
            throw std::runtime_error(
                "createHierarchyInstancePool source mesh already has thin instances");
        }
        // The pin snapshots mesh.worldMatrix, including edits to the imported
        // root: the instance conjugation uses the same world as the draw.
        const std::array<float, 16> mesh_world =
            upstream::mesh_world_matrix(engine, mesh);
        const std::optional<std::array<float, 16>> inverse =
            mat4_invert(mesh_world);
        if (!inverse) {
            throw std::runtime_error(
                "createHierarchyInstancePool requires an invertible world matrix");
        }
        js::F32Array matrices = js::f32_array_sized(pool.capacity * 16.0);
        set_thin_instances(engine, handle, matrices, pool.capacity);
        set_thin_instance_count(engine, handle, 0.0);
        pool.bindings.push_back(HierarchyInstancePoolBinding{
            handle, matrices, mesh_world, *inverse});
    }
    const HierarchyInstancePoolHandle handle{
        static_cast<std::uint32_t>(engine.hierarchy_instance_pools.size())};
    engine.hierarchy_instance_pools.push_back(std::move(pool));
    return handle;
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
// src/mesh/mesh.ts retained CPU arrays. The native geometry record retains
// every lane the pin exposes, and these copies preserve typed-array value
// semantics for scene code that only reads them.
std::vector<float> mesh_cpu_positions(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = ${recordAt("engine.meshes", "mesh")};
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).positions.copy();
}

std::vector<float> mesh_cpu_normals(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = ${recordAt("engine.meshes", "mesh")};
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).normals.copy();
}

std::vector<float> mesh_cpu_uvs(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = ${recordAt("engine.meshes", "mesh")};
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).uvs.copy();
}

std::vector<std::uint32_t> mesh_cpu_indices(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = ${recordAt("engine.meshes", "mesh")};
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).indices.copy();
}

js::Array<double> asset_root_world_matrix_array(Engine& engine, AssetHandle asset) {
    const auto world = asset_root_world_matrix(engine, asset);
    return js::Array<double>(world.begin(), world.end());
}

js::Array<double> mesh_world_matrix_array(
    const Engine& engine,
    MeshHandle mesh) {
    const MeshRecord& record = ${recordAt("engine.meshes", "mesh")};${
        unlinkedImports
            ? `
    if (imported_hierarchy_unlinked(engine, record.import_owner)) {
        const std::array<float, 16> local = upstream::trs_matrix(record);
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

// SceneNode is the public union of these concrete nodes. NumericArrayView
// retains the getter's container, including a transform node's lazy matrix owner.
js::NumericArrayView scene_node_world_matrix_view(Engine& engine, const SceneNodeHandle& node) {
    return std::visit([&engine](const auto& concrete) -> js::NumericArrayView {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) {
            return js::NumericArrayView(mesh_world_matrix_array(engine, concrete));
        } else if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
            return js::NumericArrayView(transform_node_world_matrix_view(engine, concrete));
        } else if constexpr (std::is_same_v<Handle, AssetHandle>) {
            return js::NumericArrayView(asset_root_world_matrix_array(engine, concrete));
        } else {
            throw std::runtime_error("Light SceneNode has no world matrix view.");
        }
    }, node);
}

js::Array<double> mesh_bound_min_array(
    const Engine& engine,
    MeshHandle mesh) {
    const MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    Vec3 bounds{};
    if (record.geometry < engine.geometries.size()) {
        bounds = engine.geometries[record.geometry].bounds_min;
    }
    Vec3 maximum{};
    apply_mesh_bound_overrides(record, bounds, maximum);
    return {bounds.x, bounds.y, bounds.z};
}

js::Array<double> mesh_bound_max_array(
    const Engine& engine,
    MeshHandle mesh) {
    const MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    Vec3 bounds{};
    if (record.geometry < engine.geometries.size()) {
        bounds = engine.geometries[record.geometry].bounds_max;
    }
    Vec3 minimum{};
    apply_mesh_bound_overrides(record, minimum, bounds);
    return {bounds.x, bounds.y, bounds.z};
}
`
            : "";
    }

    private fogSource(options: SceneCoreOptions): string {
        return options.fog
            ? `
// ${this.context.provenance(fogModulePath, `${fogName}, writeFogUbo`)}
void set_scene_fog(
    Scene& scene,
    float mode,
    float density,
    float start,
    float end,
    Color3 color) {
    require_scene_engine(scene);
    scene.state->fog_identity = next_scene_uniform_object_identity();
    scene.fog_mode = mode;
    scene.fog_density = density;
    scene.fog_start = start;
    scene.fog_end = end;
    scene.fog_color = color;
}
`
            : "";
    }

    private clipPlaneSource(options: SceneCoreOptions): string {
        return options.clipPlane
            ? `
// ${this.context.provenance(
                  clipPlaneModulePath,
                  `${clipPlaneName}, writeClipPlaneUbo`,
              )}
void set_scene_clip_plane(Scene& scene, Vec4 plane) {
    require_scene_engine(scene);
    scene.clip_plane = plane;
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
        value: (input: number) => string,
        clear: (name: string) => number,
        options: SceneCoreOptions,
    ): string {
        if (options.taskMethodSlots) {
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
        return `double scene_callback_delta(const Scene& scene, double engine_delta_ms) {
    return ${callbackDelta};
}

Scene create_scene_context(Engine& engine) {
    Scene scene;
    scene.engine = &engine;
${
    options.taskMethodSlots
        ? `    // createSceneContext's first disposable is the frame graph.
    scene.disposables.emplace_back([owner = &engine, weak = std::weak_ptr<SceneState>(scene.state)] {
        const auto state = weak.lock();
        if (!state) return;
        for (std::size_t index = 0; index < state->tasks.size(); ++index) {
            const auto handle = state->tasks[index];
            if (handle_at(owner->frame_tasks, handle).kind == FrameTaskKind::effect)
                dispose_effect_render_task(*owner, handle);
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
    scene.clear_color = Color4{
        ${value(clear("r"))},
        ${value(clear("g"))},
        ${value(clear("b"))},
        ${value(clear("a"))},
    };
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

void dispose_surface(Surface& surface) {
    if (surface.disposed) {
        *surface.disposed = true;
    }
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
        return `void add_to_scene(Scene& scene, MeshHandle mesh) {
    require_scene_engine(scene);
    if (mesh.value >= scene.engine->meshes.size()) {
        throw std::runtime_error(
            "Invalid mesh handle " + std::to_string(mesh.value) +
            " for " + std::to_string(scene.engine->meshes.size()) +
            " meshes.");
    }
    if (!mesh_handle_current(*scene.engine, mesh)) {
        throw std::runtime_error(
            "Mesh handle " + std::to_string(mesh.value) +
            " names a mesh that was removed from the scene and whose slot "
            "another mesh now holds; re-adding a removed mesh is outside the "
            "reached subset.");
    }
    if (${recordAt("scene.engine->meshes", "mesh")}.retired) {
        throw std::runtime_error(
            "Mesh '" + ${recordAt("scene.engine->meshes", "mesh")}.name +
            "' was removed from the scene and its geometry reclaimed; "
            "re-adding a removed mesh is outside the reached subset.");
    }
    register_mesh_material_scene(scene, mesh);
    scene.meshes.push_back(mesh);
    // A mesh without a material publishes no output: its membership is what moves the plan.
    if (!scene.state->source_material_publication || ${recordAt("scene.engine->meshes", "mesh")}.material.value == invalid_handle)
        ++scene.render_topology_version;
    if (!scene.state->source_material_publication) scene.material_family_mask |= material_family_bit(*scene.engine, mesh);
${options.nodeMaterials ? "    queue_node_material_group(scene, mesh);\n" : ""}\
${options.pbrSceneHooks ? "    queue_pbr_material_group(scene, mesh);\n" : ""}\
${
    options.parenting
        ? `    // addToScene descends into the node's children, each after the
    // pin's bare \`child.parent = entity\` write (a no-op for the parent
    // setParent already installed).
    for (std::size_t index = 0; index < ${recordAt("scene.engine->meshes", "mesh")}.children.size(); ++index) {
        const MeshHandle child = ${recordAt("scene.engine->meshes", "mesh")}.children[index];
        set_mesh_transform_parent(*scene.engine, child, mesh);
        add_to_scene(scene, child);
    }
`
        : ""
}\
}

// The observable quaternion's setter: the quaternion becomes the rotation
// source of truth, as the pin's ObservableQuat is, and the world-matrix
// state's \`markLocalDirty\` pushes through the registered subtree.
void set_mesh_rotation_quaternion(
    Engine& engine,
    MeshHandle mesh,
    Vec4 quaternion) {
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    record.rotation_quaternion = quaternion;
    record.has_rotation_quaternion = true;
    mark_mesh_dirty(engine, mesh);
}

namespace {
// \`list.splice(list.indexOf(mesh), 1)\`: the first entry only, as the pin
// removes it.
void erase_first_mesh(std::vector<MeshHandle>& list, MeshHandle mesh) {
    const auto found = std::find(list.begin(), list.end(), mesh);
    if (found != list.end()) list.erase(found);
}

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

// ${this.context.provenance("src/scene/scene-remove.ts", "removeFromScene")}
//
// removeMeshFromScene in the pin's order, then the mesh's own children.
// Every scene render task runs \`_removeMeshFromRenderTask\`: a refreshed
// task drops the mesh from its tracked list and goes dirty
// (\`task._removeMesh\`), and a recorded task drops its built entries.
// Queued requests (\`_pendingMeshes\`) stay: only removeMeshFromTask drops
// them. A recorded explicit task already took the pin's \`autoMirror\`
// write, so emptying it draws nothing rather than the scene. A shadow
// generator's caster passes and the non-render tasks drop every entry of
// the mesh. The scene list and its renderables drop it, every material
// group and the material swap queue drop it, and its parent link clears.
// Leaving its last scene -- or none, for a mesh never added -- disposes it
// (\`disposeMeshGpu\`), which \`retire_mesh_record\` stands for: the
// geometry goes with the last claim and the record's slot is offered to
// the next mesh. Tables the pin leaves naming the mesh (a
// physics body, an animation target, a light's include list, a shadow
// caster array, a parent's traversal list) keep its handle, whose
// generation tells it apart from the slot's next occupant. The
// material-family mask stays monotonic: it gates which pipelines the
// backend created, and a removal never invalidates one.
namespace {
/** Every scene task's share of removeMeshFromScene; whether a non-render entry went. */
bool remove_mesh_from_scene_tasks(Engine& engine, Scene& scene, MeshHandle mesh) {
    bool task_mesh_removed = false;
    for (const TaskHandle task_handle : scene.frame_passes()) {
        FrameTaskRecord& task = ${recordAt("engine.frame_tasks", "task_handle")};
        if (task.kind != FrameTaskKind::render || task.render.shadow_generator.value != invalid_handle) {
            task_mesh_removed |= std::erase_if(task.render_meshes, [mesh](const RenderTaskMesh& entry) {
                return entry.mesh == mesh;
            }) != 0;
            continue;
        }
        remove_mesh_from_render_task(engine, task, mesh);
    }
    return task_mesh_removed;
}
} // namespace

void remove_from_scene(Scene& scene, MeshHandle mesh) {
    require_scene_engine(scene);
    Engine& engine = *scene.engine;
    // A disposed mesh whose slot another mesh took: removing it again
    // changes nothing upstream.
    if (!mesh_handle_current(engine, mesh)) return;
    // Native rows also own explicit task meshes that were never scene members.
    if (remove_mesh_from_scene_tasks(engine, scene, mesh)) ++engine.draw_list_epoch;
    const auto listed = std::find(scene.meshes.begin(), scene.meshes.end(), mesh);
    if (listed != scene.meshes.end()) {
        scene.meshes.erase(listed);
        ++scene.render_topology_version;
    }
    std::erase_if(scene.state->material_outputs, [mesh](const auto& output) { return output->mesh == mesh; });
${options.nodeMaterials ? "    for (const auto& group : scene.state->node_material_groups) erase_first_mesh(group->meshes, mesh);\n" : ""}\
    if (scene.state->source_material_groups) {
        for (const auto& [builder, group] : *scene.state->source_material_groups) {
            if (group) {
                erase_first_mesh(group->meshes, mesh);
                std::erase_if(group->outputs, [mesh](const auto& output) { return output->mesh == mesh; });
            }
        }
    }
    erase_first_mesh(scene.state->pbr_material_swap_queue, mesh);
    clear_mesh_parent(engine, mesh);
    if (unregister_mesh_material_scene(scene, mesh)) retire_mesh_record(engine, mesh${options.thinBindings ? ", dispose_thin_instance_gpu" : ""});
    // removeChildren: a copy, since each removal may edit the list.
    const std::vector<MeshHandle> children = ${recordAt("engine.meshes", "mesh")}.children;
    for (const MeshHandle child : children) remove_from_scene(scene, child);
}
${options.meshGpuDisposal ? lowerMeshGpuDisposal(this.context, options.thinBindings ?? false) : ""}

// Light removal is a topology mutation rather than a light-record disposal:
// handles stay stable in the engine, while the scene list and receiver render
// plan are rebuilt from the surviving membership. An old shadow task stays
// scheduled until the replacement rebuild succeeds, matching the pin's
// failure-safe retirement order.
void remove_from_scene(Scene& scene, LightHandle light) {
    require_scene_engine(scene);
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

namespace {

`;
    }

    private assetCloneSource(
        cloneSuffix: string,
        nodeHierarchy: boolean,
    ): string {
        return `AssetRecord& asset_record(Engine& engine, std::uint32_t asset) {
    if (asset >= engine.assets.size()) {
        throw std::runtime_error("Invalid asset handle.");
    }
    return engine.assets[asset];
}

}  // namespace

/**
 * src/scene/transform-node.ts cloneTransformNode/cloneMeshNode over the
 * imported synthetic root. The clone is an AssetRecord of distinct mesh
 * wrappers sharing the source geometry/material state -- and, for an import
 * that carries its node hierarchy, copies of every node with each wrapper
 * under its node's copy -- without the container's animation groups, tick,
 * camera, lights or scene setup. The source runtime callback mirrors the
 * retained skeleton resource by registering each skinned wrapper against
 * the same pose evaluator.
 */
AssetHandle clone_asset_root(Engine& engine, AssetHandle asset) {
    const AssetRecord& source = asset_record(engine, asset.value);
    if (!source.lights.empty() || source.has_camera) {
        throw std::runtime_error(
            "Cloning an imported root with light or camera descendants is not supported.");
    }
    const std::vector<MeshHandle> source_meshes = source.meshes;
    const auto clone_animation = source.clone_mesh_animation;
    AssetRecord clone;
    clone.has_synthetic_root = source.has_synthetic_root;
    clone.source_mesh_walks = source.source_mesh_walks;
    clone.root_position = source.root_position;
    clone.root_rotation = source.root_rotation;
    clone.root_scaling = source.root_scaling;
    clone.root_rotation_quaternion = source.root_rotation_quaternion;
    clone.root_quaternion_version = source.root_quaternion_version;
    clone.root_synced_quaternion_version = source.root_synced_quaternion_version;
    clone.clone_mesh_animation = clone_animation;
    clone.meshes.reserve(source_meshes.size());
    for (const MeshHandle source_mesh : source_meshes) {
        if (source_mesh.value >= engine.meshes.size()) {
            throw std::runtime_error("Invalid mesh handle in imported root.");
        }
        MeshRecord record = ${recordAt("engine.meshes", "source_mesh")};
        if (record.retired) {
            throw std::runtime_error(
                "Mesh '" + record.name +
                "' cannot be cloned: it was disposed when it left its last "
                "scene.");
        }
        if (record.geometry < engine.geometries.size()) {
            ++engine.geometries[record.geometry].owners;
        }
        if (record.thin_instances) retain_thin_instance_pool(record.thin_instances);
        record.name += "${cloneSuffix}";
        const MeshHandle cloned_mesh =
            store_mesh_record(engine, std::move(record));
        clone.meshes.push_back(cloned_mesh);
        if (clone_animation) {
            clone_animation(source_mesh, cloned_mesh);
        }
    }
    // Mesh links among the source's records map to the clone's copies.
    const auto cloned_handle = [&](MeshHandle source_mesh) {
        const auto found = std::find(source_meshes.begin(), source_meshes.end(), source_mesh);
        return found == source_meshes.end()
            ? source_mesh
            : clone.meshes[static_cast<std::size_t>(found - source_meshes.begin())];
    };
    for (const MeshHandle cloned_mesh : clone.meshes) {
        MeshRecord& record = ${recordAt("engine.meshes", "cloned_mesh")};
        record.parent = cloned_handle(record.parent);
        for (MeshHandle& child : record.children) child = cloned_handle(child);
        for (MeshHandle& child : record.parented_meshes) child = cloned_handle(child);
    }${nodeHierarchy ? assetHierarchyCloneCpp() : ""}
    const AssetHandle cloned_asset{
        static_cast<std::uint32_t>(engine.assets.size())};
    engine.assets.push_back(std::move(clone));
    return cloned_asset;
}

/**
 * src/scene/transform-node.ts cloneMeshNode, reached through
 * cloneTransformNode's own \`"_gpu" in src\` arm when the cloned node is a
 * mesh rather than an imported root. The record copy is the pin's
 * \`{ ...mesh }\` spread: position, rotation quaternion, scaling, material
 * and every GPU-backed reference travel with it, and the geometry owner
 * count is the native form of the pin's \`retain\`. The clone starts with
 * no children of its own, exactly as the pin's \`children: []\` does.
 */
MeshHandle clone_mesh_node(Engine& engine, MeshHandle mesh) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh handle.");
    }
    if (!mesh_handle_current(engine, mesh)) {
        throw std::runtime_error(
            "Mesh handle " + std::to_string(mesh.value) +
            " cannot be cloned: its mesh was disposed when it left its last "
            "scene and another mesh now holds its slot.");
    }
    if (${recordAt("engine.meshes", "mesh")}.retired) {
        throw std::runtime_error(
            "Mesh '" + ${recordAt("engine.meshes", "mesh")}.name +
            "' cannot be cloned: it was disposed when it left its last "
            "scene.");
    }
    if (!${recordAt("engine.meshes", "mesh")}.children.empty()) {
        throw std::runtime_error(
            "Mesh '" + ${recordAt("engine.meshes", "mesh")}.name +
            "' has children; the pin clones a node's children recursively "
            "and no reached scene clones a parented mesh.");
    }
    MeshRecord record = ${recordAt("engine.meshes", "mesh")};
    // The pin's clone starts a fresh world state with no parent: it keeps
    // the imported mesh's local lanes, its own TRS and its spread fields
    // (the winding mark, the authored sign) but leaves the node hierarchy,
    // root mirror included.
    record.parent_world.reset();
    if (record.geometry < engine.geometries.size()) {
        ++engine.geometries[record.geometry].owners;
    }
    if (record.thin_instances) retain_thin_instance_pool(record.thin_instances);
    record.name += "${cloneSuffix}";
    record.parent = {};
    record.transform_parent = {};
    record.outer_position = {};
    record.outer_rotation = {};
    record.outer_scaling = {1, 1, 1};
    record.outer_has_rotation_quaternion = false;
    record.parented_meshes.clear();
    return store_mesh_record(engine, std::move(record));
}

`;
    }

    private assetRootSource(
        nodeHierarchy: boolean,
        lightChildren: boolean,
    ): string {
        return `${assetRootTransformSource(this.context, nodeHierarchy, lightChildren)}
void add_asset_meshes(Scene& scene, const AssetRecord& record) {
    if (record.source_mesh_walks && record.source_mesh_walks->scene) {
        for (const auto index : *record.source_mesh_walks->scene) {
            add_to_scene(scene, record.meshes.at(index));
        }
    } else {
        for (const MeshHandle mesh : record.meshes) add_to_scene(scene, mesh);
    }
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
${lowerAssetSceneAttachment(this.context)}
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
    add_asset_meshes(scene, record);
    for (const LightHandle light : record.lights) add_to_scene(scene, light);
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
        return `${lowerSceneBeforeRenderDispatch(this.context)}
void on_before_render(
    Scene& scene,
    js::Callback<void(double)> callback) {
    scene.before_render.insert(
        scene.before_render.begin(),
        std::move(callback));
}

void on_scene_dispose(
    Scene& scene,
    js::Callback<void()> callback) {
    scene.disposables.push_back(std::move(callback));
}

void on_key_down(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformKeyboardEvent&)> callback,
    bool once) {
    engine.key_down_callbacks.add(identity, std::move(callback), once);
}
void off_key_down(Engine& engine, std::size_t identity) {
    engine.key_down_callbacks.remove(identity);
}

void on_key_up(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformKeyboardEvent&)> callback,
    bool once) {
    engine.key_up_callbacks.add(identity, std::move(callback), once);
}
void off_key_up(Engine& engine, std::size_t identity) {
    engine.key_up_callbacks.remove(identity);
}

void on_pointer_down(
    Engine& engine,
    std::size_t identity,
    js::Callback<void()> callback,
    bool once) {
    engine.pointer_down_callbacks.add(identity, std::move(callback), once);
}
void off_pointer_down(Engine& engine, std::size_t identity) {
    engine.pointer_down_callbacks.remove(identity);
}

void on_canvas_click(
    Engine& engine,
    std::size_t identity,
    js::Callback<void()> callback,
    bool once) {
    engine.canvas_click_callbacks.add(identity, std::move(callback), once);
}
void off_canvas_click(Engine& engine, std::size_t identity) {
    engine.canvas_click_callbacks.remove(identity);
}

void on_mouse_down(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformMouseEvent&)> callback,
    bool once) {
    engine.mouse_down_callbacks.add(identity, std::move(callback), once);
}
void off_mouse_down(Engine& engine, std::size_t identity) {
    engine.mouse_down_callbacks.remove(identity);
}

void on_mouse_up(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformMouseEvent&)> callback,
    bool once) {
    engine.mouse_up_callbacks.add(identity, std::move(callback), once);
}
void off_mouse_up(Engine& engine, std::size_t identity) {
    engine.mouse_up_callbacks.remove(identity);
}

void on_mouse_move(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformMouseEvent&)> callback,
    bool once) {
    engine.mouse_move_callbacks.add(identity, std::move(callback), once);
}
void off_mouse_move(Engine& engine, std::size_t identity) {
    engine.mouse_move_callbacks.remove(identity);
}

void on_mouse_wheel(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformMouseEvent&)> callback,
    bool once) {
    engine.mouse_wheel_callbacks.add(identity, std::move(callback), once);
}
void off_mouse_wheel(Engine& engine, std::size_t identity) {
    engine.mouse_wheel_callbacks.remove(identity);
}

void on_mouse_cancel(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(const PlatformMouseEvent&)> callback,
    bool once) {
    engine.mouse_cancel_callbacks.add(identity, std::move(callback), once);
}
void off_mouse_cancel(Engine& engine, std::size_t identity) {
    engine.mouse_cancel_callbacks.remove(identity);
}

void on_window_resize(
    Engine& engine,
    std::size_t identity,
    js::Callback<void()> callback,
    bool once) {
    engine.window_resize_callbacks.add(identity, std::move(callback), once);
}
void off_window_resize(Engine& engine, std::size_t identity) {
    engine.window_resize_callbacks.remove(identity);
}

void on_pointer_lock_change(
    Engine& engine,
    std::size_t identity,
    js::Callback<void()> callback,
    bool once) {
    engine.pointer_lock_change_callbacks.add(identity, std::move(callback), once);
}
void off_pointer_lock_change(Engine& engine, std::size_t identity) {
    engine.pointer_lock_change_callbacks.remove(identity);
}

void set_canvas_cursor(Engine& engine, std::string cursor) {
    engine.canvas_cursor = std::move(cursor);
}

void focus_canvas(Engine& engine) {
#if BBLITE_HAS_UI
    if (!ui_clear_focus(engine)) return;
#endif
    engine.canvas_focused = true;
}

void request_pointer_lock(Engine& engine) {
    engine.pointer_lock_requested = true;
    if (engine.request_platform_pointer_lock) engine.request_platform_pointer_lock(true);
}

void exit_pointer_lock(Engine& engine) {
    engine.pointer_lock_requested = false;
    if (engine.request_platform_pointer_lock) engine.request_platform_pointer_lock(false);
}

void on_visibility_change(
    Engine& engine,
    std::size_t identity,
    js::Callback<void(bool)> callback,
    bool once) {
    engine.visibility_change_callbacks.add(identity, std::move(callback), once);
}
void off_visibility_change(Engine& engine, std::size_t identity) {
    engine.visibility_change_callbacks.remove(identity);
}

`;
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
        return `void drain_scene_deferred_builders(Scene& scene) {
    while (!scene.deferred_builders.empty()) {
        auto builders = std::move(scene.deferred_builders);
        scene.deferred_builders.clear();
        // Array.map stops on a synchronous throw. Async wrappers instead
        // reject, allowing every callback in this batch to run first.
        std::exception_ptr failure;
        for (const auto& builder : builders) {
            try {
                builder();
            } catch (...) {
                if (builder.failure_mode == SceneDeferredFailure::synchronous_throw) throw;
                if (!failure) failure = std::current_exception();
            }
        }
        if (failure) std::rethrow_exception(failure);
    }
}

void register_scene(Scene& scene) {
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
${options.colorViewState ? "        record_task_color_views(*scene.engine, task);\n" : ""}\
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

void unregister_scene(Scene& scene) {
    require_scene_engine(scene);
    scene.engine->rendering_contexts.erase_if<std::shared_ptr<Scene>>(
        [&scene](const std::shared_ptr<Scene>& registered) {
            return registered && registered->shares_identity(scene);
        });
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
        ? `${lowerFrameGraphTaskBuild(this.context, this.renderTaskRecordSource(options), { effect: options.effectTasks, ssao: options.ssaoTasks }, options.taskMethodSlots ?? false, options.colorViewState ?? false)}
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
${options.pbrSceneHooks ? "    rebuild_pbr_material_group(scene, false, true);\n" : ""}\
#if BBLITE_HAS_SHADOWS
    retire_scene_shadow_states(scene);
#endif
    scene.topology_rebuild_pending = false;
    ++scene.render_topology_version;
}

`;
    }
}
