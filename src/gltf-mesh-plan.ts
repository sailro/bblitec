import ts from "typescript";
import {
    packageGltfSkeletons,
    readGltfSkeletons,
    type GltfSkeletonPlan,
} from "./gltf-skeleton-plan.js";
import { asIndex, areGltfIndices, GLTF_MESH_PLAN } from "./gltf-document.js";
import { asObject, asRecords, type JsonObject } from "./json-fields.js";
import { LoweringContext, sharedPinnedContext } from "./lowering/context.js";
import { gltfBaseMaterialConstruction } from "./lowering/gltf/material-construction.js";
import { featureMethod } from "./lowering/gltf/shared.js";
import { ensurePinnedLoaderExecution } from "./pinned-material-input.js";
import { pinnedGltfMaterialCore } from "./pinned-gltf-material-core.js";
import {
    importPinnedModule,
    pinnedModuleTextUrl,
} from "./pinned-shader-composer.js";
import { createRecordingDevice } from "./recording-device.js";
import { transpileForBrowser } from "./typescript-transpile.js";
import {
    GltfGeometryPacker,
    type GltfMeshGeometry,
    type GltfRecordedGeometry,
} from "./gltf-mesh-geometry.js";
import {
    packageMeshDeformation,
    readMeshDeformation,
    type GltfMeshDeformation,
    type RecordedMeshDeformation,
} from "./gltf-mesh-deformation.js";
import {
    packageMeshSetup,
    readMeshSetup,
    type GltfMeshSetup,
    type RecordedMeshSetup,
} from "./gltf-mesh-setup.js";
import {
    packageNodeHierarchy,
    readNodeHierarchy,
    type GltfNodeHierarchy,
} from "./gltf-node-hierarchy.js";
import { refuseGeneration } from "./generation-refusal.js";
import {
    packageGltfLight,
    packagedGltfLights,
    type GltfLightPlan,
} from "./gltf-light-plan.js";
import {
    packageGltfCamera,
    packagedGltfCameras,
    type GltfCameraPlan,
    type SourceCameraMatrices,
} from "./gltf-camera-plan.js";
import {
    gltfIblSourceUrls,
    GltfIblRecording,
    packagedGltfIbl,
    resolveRecordedIblImage,
    type GltfIblPlan,
    type SourceIblImageResolver,
} from "./gltf-ibl-plan.js";
import {
    gltfFlowGraphSourceUrl,
    GltfFlowGraphRecording,
    packagedFlowGraphPrograms,
    type FlowGraphProgram,
    type PathConverterModule,
} from "./pinned-flow-graph.js";
import {
    gltfAnimationBindingsSourceUrl,
    packSourceAnimationBindings,
    readAnimationBindings,
    type GltfAnimationBindings,
    type SourceAnimationBindings,
} from "./gltf-animation-bindings.js";
import {
    gltfControllerBindingsSourceUrl,
    gltfPointerBridgeUrl,
    gltfPointerSourceUrls,
    packageAnimationReceipt,
    readAnimationReceipt,
    type GltfAnimationReceipt,
    type PointerBridge,
    type SourceController,
    type SourceParse,
} from "./gltf-animation-pointers.js";

/** The pinned glTF feature modules whose run generation reads back. */
export const gltfFeatureModules = {
    skeleton: "src/loader-gltf/gltf-feature-skeleton.ts",
    morph: "src/loader-gltf/gltf-feature-morph.ts",
    animations: "src/loader-gltf/gltf-feature-animations.ts",
    animationPointer: "src/loader-gltf/gltf-feature-animation-pointer.ts",
    nodeVisibility: "src/loader-gltf/gltf-ext-node-visibility.ts",
    gpuInstancing: "src/loader-gltf/gltf-feature-gpu-instancing.ts",
} as const;

/**
 * The `id` of the `GltfFeature` a pinned module exports by default: the
 * identity a loader run reports for it.
 */
export function pinnedGltfFeatureId(
    context: LoweringContext,
    modulePath: string,
): string {
    const file = context.sourceFile(modulePath);
    const exported = file.statements.find(
        (statement): statement is ts.ExportAssignment =>
            ts.isExportAssignment(statement) && !statement.isExportEquals,
    );
    if (!exported || !ts.isIdentifier(exported.expression))
        context.contractError(
            file,
            `Expected ${modulePath} to export its glTF feature by name.`,
        );
    const feature = context.unwrapExpression(
        context.variableInitializer(file, exported.expression.text),
    );
    if (!ts.isObjectLiteralExpression(feature))
        context.contractError(
            feature,
            `Expected the glTF feature object of ${modulePath}.`,
        );
    const id = feature.properties.find(
        (property) =>
            ts.isPropertyAssignment(property) &&
            context.propertyName(property.name) === "id",
    );
    if (!id || !ts.isPropertyAssignment(id))
        context.contractError(
            feature,
            `Expected the glTF feature identity of ${modulePath}.`,
        );
    return context.stringValue(id.initializer, file);
}

export interface GltfMeshPlan extends GltfLightPlan, GltfCameraPlan {
    /**
     * The `id` of every feature the pinned loader ran for this document: the
     * registry rows its triggers selected (`loadGltfFeatures`) and the enabled
     * features appended after them, in the loader's order.
     */
    features: string[];
    eightInfluenceSkinning: boolean;
    animationBindings: GltfAnimationBindings | null;
    animation: GltfAnimationReceipt | null;
    ibl: GltfIblPlan;
    flowGraphs: FlowGraphProgram[];
    /** Source interactivity mesh ownership, indexed by the upload schedule. */
    flowGraphNodes: Array<number | null>;
    /** Source material indices in assembly order; -1 denotes the implicit default. */
    cores: number[];
    /** Core record indices in native material construction order. */
    materials: number[];
    /** Raw definition identities selected by the source animation base-color feature. */
    baseColorDefinitions: number[];
    baseColorModule: boolean;
    nodeVisibility: boolean[];
    /** Source scene registration indices, independent of upload order. */
    sceneMeshes: number[];
    meshes: Array<
        {
            node: number;
            primitive: number;
            material: number;
            geometry: number;
            name: string;
            flatNormal: boolean;
            setup: GltfMeshSetup;
            cpu?: Record<string, number>;
        } & GltfMeshDeformation
    >;
    geometries: GltfMeshGeometry[];
    /**
     * The pin's node hierarchy, for a scene that writes SceneNode transforms
     * or reads the loaded hierarchy (`GltfLoadFeatures.nodeTransforms`,
     * `nodeHierarchy`).
     */
    hierarchy?: GltfNodeHierarchy;
    /** `AssetContainer.skeletons`, when the scene enabled bone control. */
    skeletons?: GltfSkeletonPlan[];
}
/** Actual material/geometry construction available before final animation packaging. */
export type GltfConstructedMaterialPlan = Pick<
    GltfMeshPlan,
    | "cores"
    | "materials"
    | "meshes"
    | "geometries"
    | "features"
    | "baseColorDefinitions"
    | "animation"
>;
export interface GltfLoadFeatures {
    cameras?: boolean;
    boneControl?: boolean;
    cpuGeometry?: boolean;
    cpuTangents?: boolean;
    /** The `KHR_materials_variants` name scene code selected on the asset. */
    selectedVariant?: string;
    /**
     * Scene code writes SceneNode transforms, so the asset carries the
     * pin's node hierarchy for the loader to build.
     */
    nodeTransforms?: boolean;
    /**
     * Scene code reads the loaded node hierarchy and moves no node, so the
     * asset carries the pin's node hierarchy too.
     */
    nodeHierarchy?: boolean;
}
type CoreMaterial = object;
type Material = object;
interface MeshData {
    _nodeIndex: number;
    _primitive: JsonObject;
    _vertexCount: number;
}
const cpuStreamFields = [
    "positions",
    "normals",
    "uvs",
    "uvs2",
    "tangents",
    "colors",
    "indices",
] as const;
const cpuStreamSourceFields = [
    "_cpuPositions",
    "_cpuNormals",
    "_cpuUvs",
    "_cpuUv2s",
    "_cpuTangents",
    "_cpuColors",
    "_cpuIndices",
] as const;
interface Mesh
    extends
        RecordedMeshDeformation,
        RecordedMeshSetup,
        Partial<
            Record<
                (typeof cpuStreamSourceFields)[number],
                Float32Array | Uint32Array | null
            >
        > {
    material: Material;
    name: string;
    _gpu: GltfRecordedGeometry;
    _flatNormal?: boolean;
    _gltfNodeIndex?: number;
    _flowGraphAssetScope?: object;
}
interface SceneNode {
    visible?: boolean;
}
interface UploadContext {
    _engine: { _device: object };
    _json: JsonObject;
    _binChunk: DataView;
    _baseUrl: string;
    _matExts: unknown[];
    _wrapTex: unknown;
    recordMaterial(material: CoreMaterial): Promise<Material>;
    recordLightLimit(count: number): never;
    recordIblImage(
        json: JsonObject,
        bin: DataView,
        index: number,
        base: string,
    ): Promise<object>;
    recordFlowAccessor(pointer: string, context: unknown): unknown;
    recordRunFlowGraphs(
        scene: unknown,
        graphs: unknown,
        animations: unknown,
    ): Promise<never[]>;
    recordFlowRejection(message: unknown, error: unknown): never;
    _parentMap: Map<number, number>;
    _worldMatrixCache: Map<number, Float32Array>;
    _nodeMap?: readonly (SceneNode | undefined)[];
}
interface MeshFeature {
    id?: unknown;
    preParse?(json: JsonObject, bin: DataView): Promise<DataView | void>;
    applyMesh?(
        data: MeshData,
        mesh: Mesh,
        context: UploadContext,
    ): void | Promise<void>;
    applyAsset?(
        meshes: Mesh[],
        root: object,
        context: UploadContext,
    ): Promise<object>;
}
interface SourceLoader {
    __animationBindingsSource: SourceParse & SourceAnimationBindings;
    __animationPointerBridge: PointerBridge;
    __animationControllerSource: SourceController;
    __prepareAnimationPointers(
        json: JsonObject,
        bin: DataView,
        features: MeshFeature[],
    ): Promise<
        | {
              clearMaterialMap(this: void, meshes: object[]): void;
              baseColorDefinitions?: WeakMap<object, object[]> | null;
              prepareBaseColorMaterial(
                  this: void,
                  material: JsonObject,
              ): unknown;
          }
        | undefined
    >;
    __animationFeature: MeshFeature;
    __instanceFeature: MeshFeature;
    __visibilityFeature: MeshFeature;
    __lightFeature: MeshFeature;
    __iblFeature: MeshFeature;
    __flowGraphFeature: MeshFeature;
    __flowPathConverter: PathConverterModule;
    __resolveIblImage: SourceIblImageResolver;
    __iblShaders: { rgbdShader: string; brdfShader: string };
    __skeletonFeature: MeshFeature;
    __enableBoneControl?(): void;
    __cameraFeature?: MeshFeature;
    __enableGltfCameras?(): void;
    __enableGltfCpuTangents?(): void;
    __cameraMatrices?: SourceCameraMatrices;
    __getPunctualLight(json: JsonObject, index: number): object | undefined;
    __addToScene(scene: object, entity: object): void;
    __applyPreparedAssets(
        features: MeshFeature[],
        meshes: Mesh[],
        root: object,
        context: UploadContext,
    ): Promise<{
        entities: object[];
        cameras?: object[];
        skeletons?: object[];
        flowGraphs?: object[];
        flowGraphRuntimes?: unknown;
        _sceneSetup?: (scene: object) => void;
    }>;
    __prepareMeshes(json: JsonObject): Promise<{
        features: MeshFeature[];
        parentMap: Map<number, number>;
        worldMatrixCache: Map<number, Float32Array>;
    }>;
    buildNodeHierarchy(
        json: JsonObject,
        meshes: Mesh[],
        data: MeshData[],
    ): { root: object; nodeMap: readonly (SceneNode | undefined)[] };
    extractAllMeshes(
        json: JsonObject,
        bin: DataView,
        base: string,
        parents: Map<number, number>,
        world: Map<number, Float32Array>,
        decoded: Map<unknown, unknown>,
        recordCore: (
            json: JsonObject,
            bin: DataView,
            index: number,
            base: string,
            cache: unknown[],
        ) => Promise<CoreMaterial>,
    ): Promise<MeshData[]>;
    uploadMeshes(
        data: MeshData[],
        features: MeshFeature[],
        context: UploadContext,
    ): Promise<Mesh[]>;
}
const pinnedLoaders = new Map<string, Promise<SourceLoader>>();
let loaderIdentity = 0;

function materialIdentity(buildGroup?: () => never): object {
    return new Proxy(Object.freeze({}), {
        get(_target, key) {
            if (key === "then") return undefined;
            if (key === "_buildGroup" && buildGroup) return buildGroup;
            throw new Error(
                `glTF scheduling reads opaque material property '${String(key)}'.`,
            );
        },
    });
}

async function recordingLoader(
    context: LoweringContext,
    options: GltfLoadFeatures,
): Promise<SourceLoader> {
    await ensurePinnedLoaderExecution();
    const sourceModule = (
        path: string,
        redirects: ReadonlyMap<string, string> = new Map(),
    ): string =>
        pinnedModuleTextUrl(
            path.replace(/^src\//, "").replace(/\.ts$/, ".js"),
            transpileForBrowser(context.sourceFile(path).text, path),
            [],
            redirects,
        );
    // Keep the pin's module-owned enable registry isolated between recordings
    // with different API reach and between doctored source contexts.
    const hooks =
        sourceModule("src/loader-gltf/gltf-feature-hooks.ts") +
        `#loader-${++loaderIdentity}`;
    let optInImports = "";
    const optInExports: string[] = [];
    if (options.cameras) {
        const cameraMatrices = sourceModule("src/scene/world-matrix-state.ts");
        const sceneNode = sourceModule(
            "src/scene/scene-node.ts",
            new Map([["./world-matrix-state.js", cameraMatrices]]),
        );
        const cameras = sourceModule(
            "src/loader-gltf/gltf-feature-camera.ts",
            new Map([
                ["./gltf-feature-hooks.js", hooks],
                [
                    "../camera/free-camera.js",
                    sourceModule("src/camera/free-camera.ts"),
                ],
                [
                    "../camera/orthographic.js",
                    sourceModule("src/camera/orthographic.ts"),
                ],
                [
                    "../scene/transform-node.js",
                    sourceModule(
                        "src/scene/transform-node.ts",
                        new Map([["./scene-node.js", sceneNode]]),
                    ),
                ],
                ["../scene/scene-node.js", sceneNode],
                [
                    "./gltf-parser.js",
                    sourceModule("src/loader-gltf/gltf-parser.ts"),
                ],
            ]),
        );
        optInImports = `import __cameraFeature, {enableGltfCameras as __enableGltfCameras} from ${JSON.stringify(cameras)};\nimport * as __cameraMatrices from ${JSON.stringify(cameraMatrices)};`;
        optInExports.push(
            "__cameraFeature",
            "__enableGltfCameras",
            "__cameraMatrices",
        );
    }
    if (options.cpuTangents) {
        const cpuTangents = sourceModule(
            "src/loader-gltf/gltf-feature-cpu-tangents.ts",
            new Map([["./gltf-feature-hooks.js", hooks]]),
        );
        optInImports += `\nimport {enableGltfCpuTangents as __enableGltfCpuTangents} from ${JSON.stringify(cpuTangents)};`;
        optInExports.push("__enableGltfCpuTangents");
    }
    const pointerBridge = gltfPointerBridgeUrl() + `#loader-${loaderIdentity}`;
    const animation = gltfAnimationBindingsSourceUrl(context, pointerBridge);
    const boneHooks =
        sourceModule("src/skeleton/bone-control-hooks.ts") +
        `#loader-${loaderIdentity}`;
    if (options.boneControl) {
        const boneControl = sourceModule(
            "src/skeleton/enable-bone-control.ts",
            new Map([
                ["./bone-control-hooks.js", boneHooks],
                [
                    "./bone-control.js",
                    sourceModule("src/skeleton/bone-control.ts"),
                ],
            ]),
        );
        optInImports += `\nimport {enableBoneControl as __enableBoneControl} from ${JSON.stringify(boneControl)};`;
        optInExports.push("__enableBoneControl");
    }
    const skeleton = sourceModule(
        gltfFeatureModules.skeleton,
        new Map([
            ["./gltf-animation.js", animation],
            ["../skeleton/bone-control-hooks.js", boneHooks],
            [
                "../skeleton/create-skeleton.js",
                sourceModule("src/skeleton/create-skeleton.ts"),
            ],
        ]),
    );
    const morph = sourceModule(
        gltfFeatureModules.morph,
        new Map([
            [
                "../morph/create-morph-targets.js",
                sourceModule("src/morph/create-morph-targets.ts"),
            ],
        ]),
    );
    const instances = sourceModule(
        gltfFeatureModules.gpuInstancing,
        new Map([
            [
                "../mesh/thin-instance.js",
                sourceModule("src/mesh/thin-instance.ts"),
            ],
            [
                "../mesh/enable-thin-instance-world-bounds.js",
                sourceModule("src/mesh/enable-thin-instance-world-bounds.ts"),
            ],
        ]),
    );
    const primitive = sourceModule(
        "src/loader-gltf/gltf-feature-primitive.ts",
        new Map([
            [
                "../material/pbr/pbr-primitive-topology.js",
                sourceModule("src/material/pbr/pbr-primitive-topology.ts"),
            ],
        ]),
    );
    const visibility = sourceModule(
        gltfFeatureModules.nodeVisibility,
        new Map([
            ["../scene/visibility.js", sourceModule("src/scene/visibility.ts")],
        ]),
    );
    const lightState = sourceModule(
        "src/loader-gltf/gltf-light-pointer-state.ts",
    );
    const pointers = gltfPointerSourceUrls(
        context,
        animation,
        lightState,
        pointerBridge,
    );
    const lightModule = "src/loader-gltf/gltf-feature-lights-punctual.ts";
    const lightFile = context.sourceFile(lightModule);
    const lightMethod = featureMethod(
        lightFile,
        "KHR_lights_punctual",
        "applyAsset",
    );
    const lightContext = lightMethod.parameters[2]?.name;
    const limitCalls = context.findNodes(
        lightMethod,
        (node): node is ts.CallExpression =>
            ts.isCallExpression(node) &&
            context.expressionMatchesShape(node.expression, "setMaxLights"),
    );
    if (
        !lightContext ||
        !ts.isIdentifier(lightContext) ||
        limitCalls.length !== 1 ||
        limitCalls[0]!.arguments.length !== 1
    )
        context.contractError(
            lightMethod,
            "Expected the glTF light-budget configuration boundary.",
        );
    const lightTransform = ts.transform(lightFile, [
        (visitorContext) => (root) => {
            const visit: ts.Visitor = (node) =>
                node === limitCalls[0]
                    ? ts.factory.updateCallExpression(
                          limitCalls[0],
                          ts.factory.createPropertyAccessExpression(
                              lightContext,
                              "recordLightLimit",
                          ),
                          undefined,
                          limitCalls[0].arguments,
                      )
                    : ts.visitEachChild(node, visit, visitorContext);
            return ts.visitNode(root, visit, ts.isSourceFile)!;
        },
    ]);
    const lightSource = transpileForBrowser(
        ts.createPrinter().printFile(lightTransform.transformed[0]!),
        lightModule,
    );
    lightTransform.dispose();
    const lights = pinnedModuleTextUrl(
        "loader-gltf/gltf-feature-lights-punctual.js",
        lightSource,
        [],
        new Map([
            ["./gltf-light-pointer-state.js", lightState],
            ["../light/types.js", sourceModule("src/light/types.ts")],
            ...["point", "directional", "spot"].map(
                (type) =>
                    [
                        `../light/${type}-light.js`,
                        sourceModule(`src/light/${type}-light.ts`),
                    ] as const,
            ),
        ]),
    );
    const ibl = gltfIblSourceUrls(context);
    const flowGraphs = gltfFlowGraphSourceUrl(context);
    const animations = sourceModule(
        gltfFeatureModules.animations,
        new Map([["./gltf-animation.js", animation]]),
    );
    const registry = sourceModule(
        "src/loader-gltf/gltf-feature-registry.ts",
        new Map([
            ["./gltf-feature-skeleton.js", skeleton],
            ["./gltf-feature-morph.js", morph],
            ["./gltf-feature-gpu-instancing.js", instances],
            ["./gltf-feature-primitive.js", primitive],
            ["./gltf-ext-node-visibility.js", visibility],
            ["./gltf-feature-lights-punctual.js", lights],
            ["./gltf-ext-lights-image-based.js", ibl.feature],
            ["./gltf-feature-interactivity.js", flowGraphs],
            ["./gltf-feature-animations.js", animations],
            ["./gltf-feature-animation-pointer.js", pointers.feature],
            ["./gltf-sampler-denorm.js", pointers.converter],
        ]),
    );
    const module = "src/loader-gltf/load-gltf.ts";
    const { file, call, material, uploadContext } =
        gltfBaseMaterialConstruction(context);
    const extraction = context.functionDeclaration(
        module,
        "extractAllMeshes",
    ).declaration;
    const assemblies = context.findNodes(
        extraction,
        (node): node is ts.CallExpression =>
            ts.isCallExpression(node) &&
            context.expressionMatchesShape(node.expression, "assembleMaterial"),
    );
    if (assemblies.length !== 1 || assemblies[0]!.arguments.length !== 5)
        context.contractError(
            extraction,
            "Expected glTF core material assembly arguments.",
        );
    const transformed = ts.transform(file, [
        (visitorContext) => (root) => {
            const visit: ts.Visitor = (node) => {
                if (node === call)
                    return ts.factory.createCallExpression(
                        ts.factory.createPropertyAccessExpression(
                            ts.factory.createIdentifier(uploadContext),
                            "recordMaterial",
                        ),
                        undefined,
                        [ts.factory.createIdentifier(material)],
                    );
                if (node === assemblies[0])
                    return ts.factory.updateCallExpression(
                        assemblies[0],
                        ts.factory.createIdentifier("__recordCore"),
                        undefined,
                        assemblies[0].arguments,
                    );
                const visited = ts.visitEachChild(node, visit, visitorContext);
                if (node === extraction && ts.isFunctionDeclaration(visited))
                    return ts.factory.updateFunctionDeclaration(
                        visited,
                        visited.modifiers,
                        visited.asteriskToken,
                        visited.name,
                        visited.typeParameters,
                        [
                            ...visited.parameters,
                            ts.factory.createParameterDeclaration(
                                undefined,
                                undefined,
                                "__recordCore",
                            ),
                        ],
                        visited.type,
                        visited.body,
                    );
                return visited;
            };
            return ts.visitNode(root, visit, ts.isSourceFile)!;
        },
    ]);
    const source = transpileForBrowser(
        ts.createPrinter().printFile(transformed.transformed[0]!),
        module,
    );
    transformed.dispose();
    // Execute the source's feature-discovery prefix, between fetched input and
    // the binary pre-parse phase already performed by asset packaging.
    const load = context.functionDeclaration(module, "loadGltf").declaration;
    const statements = load.body!.statements;
    const fetchStart = statements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (declaration) =>
                    ts.isObjectBindingPattern(declaration.name) &&
                    declaration.name.elements.some(
                        (element) =>
                            ts.isIdentifier(element.name) &&
                            element.name.text === "json",
                    ),
            ),
    );
    const binaryStart = statements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (declaration) =>
                    ts.isIdentifier(declaration.name) &&
                    declaration.name.text === "activeBin",
            ),
    );
    if (fetchStart < 0 || binaryStart <= fetchStart + 1)
        context.contractError(
            load,
            "Expected the glTF feature-discovery boundary between fetchGltfAsset and activeBin.",
        );
    const preparation = transpileForBrowser(
        `async function __prepareMeshes(json) {\n${statements
            .slice(fetchStart + 1, binaryStart)
            .map((statement) => statement.getText(file))
            .join("\n")}\nreturn {features, parentMap, worldMatrixCache};\n}`,
        module,
    );
    const binaryLoop = statements[binaryStart + 1];
    if (
        !binaryLoop ||
        !ts.isForOfStatement(binaryLoop) ||
        !context.expressionMatchesShape(binaryLoop.expression, "features")
    )
        context.contractError(
            load,
            "Expected the source sequential pre-parse feature loop.",
        );
    const pointerPreparation = transpileForBrowser(
        `async function __prepareAnimationPointers(json, binChunk, discovered) {
        const options = undefined;
        const features = discovered.filter(feature => feature.id === ${JSON.stringify(pinnedGltfFeatureId(context, gltfFeatureModules.animationPointer))});
        if (!features.length) return;
        const pointer = await import(${JSON.stringify(pointers.feature)});
        if (features.length !== 1 || features[0] !== pointer.default) throw new Error("Unrepresented source pointer feature identity.");
        ${[statements[binaryStart]!, binaryLoop].map((statement) => statement.getText(file)).join("\n")}
        if (activeBin !== binChunk) throw new Error("Animation pointer preparation changed binary storage.");
        return {clearMaterialMap: pointer.__clearPointerMaterialMap, baseColorDefinitions: pointer.__baseColorDefinitions(), prepareBaseColorMaterial: pointer.__prepareBaseColorMaterial};
    }`,
        module,
    );
    const assetStart = statements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (declaration) =>
                    ts.isIdentifier(declaration.name) &&
                    declaration.name.text === "assetFragments",
            ),
    );
    if (assetStart < 0)
        context.contractError(load, "Expected the glTF asset-feature phase.");
    const assetPhase = transpileForBrowser(
        `async function __applyPreparedAssets(features, meshes, root, ctx) {\n${statements
            .slice(assetStart)
            .map((statement) => statement.getText(file))
            .join("\n")}\n}`,
        module,
    );
    const scene = sourceModule(
        "src/scene/scene-core.ts",
        new Map([
            [
                "./mesh-scene-registry.js",
                sourceModule("src/scene/mesh-scene-registry.ts"),
            ],
            [
                "./scene-material-group.js",
                sourceModule("src/scene/scene-material-group.ts"),
            ],
        ]),
    );
    // Core material records are opaque to extraction. Their actual assembler
    // and the replaced PBR constructor both execute in the generated loader.
    const setupImports = `import __skeletonFeature from ${JSON.stringify(skeleton)};\nimport __instanceFeature from ${JSON.stringify(instances)};\nimport __visibilityFeature from ${JSON.stringify(visibility)};\nimport __lightFeature from ${JSON.stringify(lights)};\n${optInImports}\nimport {getGltfPunctualLight as __getPunctualLight} from ${JSON.stringify(lightState)};\nimport {addToScene as __addToScene} from ${JSON.stringify(scene)};`;
    const iblImports = `import __iblFeature from ${JSON.stringify(ibl.feature)};\nimport {resolveImage as __resolveIblImage} from ${JSON.stringify(ibl.assembly)};\nconst __iblShaders = ${JSON.stringify({ rgbdShader: ibl.rgbdShader, brdfShader: ibl.brdfShader })};\nimport __flowGraphFeature from ${JSON.stringify(flowGraphs)};\nimport * as __flowPathConverter from ${JSON.stringify(sourceModule("src/flow-graph/gltf/path-converter.ts"))};\nimport * as __animationBindingsSource from ${JSON.stringify(animation)};\nimport * as __animationPointerBridge from ${JSON.stringify(pointerBridge)};\nimport * as __animationControllerSource from ${JSON.stringify(gltfControllerBindingsSourceUrl(context))};\nimport __animationFeature from ${JSON.stringify(animations)};`;
    const loader = (await import(
        pinnedModuleTextUrl(
            "loader-gltf/load-gltf.js",
            source +
                "\n" +
                preparation +
                "\n" +
                pointerPreparation +
                "\n" +
                assetPhase +
                "\n" +
                setupImports +
                "\n" +
                iblImports,
            [
                "extractAllMeshes",
                "uploadMeshes",
                "buildNodeHierarchy",
                "__prepareMeshes",
                "__prepareAnimationPointers",
                "__applyPreparedAssets",
                "__addToScene",
                "__skeletonFeature",
                "__instanceFeature",
                "__visibilityFeature",
                "__lightFeature",
                "__iblFeature",
                "__resolveIblImage",
                "__iblShaders",
                "__flowGraphFeature",
                "__flowPathConverter",
                "__animationBindingsSource",
                "__animationPointerBridge",
                "__animationControllerSource",
                "__animationFeature",
                ...optInExports,
                "__getPunctualLight",
            ],
            new Map([
                ["./gltf-feature-registry.js", registry],
                ["./gltf-feature-hooks.js", hooks],
            ]),
        )
    )) as SourceLoader;
    if (options.cameras) {
        if (!loader.__enableGltfCameras)
            throw new Error("Missing glTF camera activation module.");
        loader.__enableGltfCameras();
    }
    if (options.cpuTangents) {
        if (!loader.__enableGltfCpuTangents)
            throw new Error("Missing glTF CPU tangent activation module.");
        loader.__enableGltfCpuTangents();
    }
    if (options.boneControl) {
        if (!loader.__enableBoneControl)
            throw new Error("Missing glTF bone control activation module.");
        loader.__enableBoneControl();
    }
    return loader;
}

/** Run complete pinned extraction and mesh upload with real bytes and recording GPU resources. */
export async function recordMeshPlan(
    document: JsonObject,
    bin: DataView,
    context: LoweringContext | undefined,
    options: GltfLoadFeatures,
): Promise<{ plan: GltfMeshPlan; packer: GltfGeometryPacker }> {
    // fetchGltfAsset gives each load a fresh document. Feature WeakMaps must
    // not leak bindings between recordings of the same caller-owned object.
    document = structuredClone(document);
    const enabled = `${options.cameras === true}:${options.cpuTangents === true}:${options.boneControl === true}`;
    if (!context && !pinnedLoaders.has(enabled))
        pinnedLoaders.set(
            enabled,
            recordingLoader(sharedPinnedContext(), options),
        );
    const loader = await (context
        ? recordingLoader(context, options)
        : pinnedLoaders.get(enabled)!);
    const { identityTexWrap } = await importPinnedModule<{
        identityTexWrap: unknown;
    }>("loader-gltf/gltf-pbr-builder.js");
    const { features, parentMap, worldMatrixCache } =
        await loader.__prepareMeshes(document);
    const featureIds = features.map((feature) => {
        if (typeof feature.id !== "string")
            throw new Error("A pinned glTF feature carries no string id.");
        return feature.id;
    });
    const pointerPreparation = await loader.__prepareAnimationPointers(
        document,
        bin,
        features,
    );
    const baseColorDefinitions = asRecords(document.materials).flatMap(
        (definition, index) =>
            pointerPreparation?.baseColorDefinitions?.has(definition)
                ? [index]
                : [],
    );
    const baseColorModule =
        pointerPreparation?.baseColorDefinitions !== undefined;
    const cores: number[] = [],
        coreRecords = new Map<CoreMaterial, number>();
    const sourceMaterials = asRecords(document.materials);
    let imageCache: unknown[] | undefined;
    const data = await loader.extractAllMeshes(
        document,
        bin,
        "",
        parentMap,
        worldMatrixCache,
        new Map(),
        async (json, bytes, index, base, cache) => {
            if (
                json !== document ||
                bytes !== bin ||
                base !== "" ||
                !Array.isArray(cache) ||
                (imageCache && imageCache !== cache)
            )
                throw new Error(
                    "glTF core material scheduling changed its resource ownership.",
                );
            imageCache = cache;
            if (
                index !== -1 &&
                (asIndex(index) === undefined || !sourceMaterials[index])
            )
                throw new Error(
                    "glTF mesh planning received an invalid source material.",
                );
            const record = materialIdentity();
            coreRecords.set(record, cores.length);
            cores.push(index);
            return record;
        },
    );
    const { device, recorder } = createRecordingDevice({
        producer: "gltf-mesh-plan",
        device: [
            "createBuffer",
            "createSampler",
            "createTexture",
            "createShaderModule",
            "createComputePipeline",
            "createBindGroup",
            "createCommandEncoder",
        ],
        queue: [
            "writeTexture",
            "writeBuffer",
            "copyExternalImageToTexture",
            "submit",
        ],
        encoder: ["beginComputePass", "copyTextureToTexture", "finish"],
        computePass: [
            "setPipeline",
            "setBindGroup",
            "dispatchWorkgroups",
            "end",
        ],
        order: "submitted",
    });
    try {
        const materials: number[] = [];
        const builtRecords = new Map<Material, number>();
        const associations = new Map<Mesh, MeshData>();
        let flowRecording: GltfFlowGraphRecording | undefined;
        const uploadContext: UploadContext = {
            _engine: { _device: device },
            _json: document,
            _binChunk: bin,
            _baseUrl: "",
            _matExts: [],
            _wrapTex: identityTexWrap,
            _parentMap: parentMap,
            _worldMatrixCache: worldMatrixCache,
            recordLightLimit(count) {
                throw new Error(
                    `glTF requested MAX_LIGHTS = ${count}; native light capacity is fixed at the pinned limit.`,
                );
            },
            recordIblImage: (json, bytes, index, base) =>
                resolveRecordedIblImage(
                    loader.__resolveIblImage,
                    json,
                    bytes,
                    index,
                    base,
                ),
            recordFlowAccessor(pointer, supplied) {
                if (!flowRecording)
                    throw new Error(
                        "Flow-graph accessors require the constructed hierarchy.",
                    );
                return flowRecording.resolve(pointer, supplied);
            },
            recordRunFlowGraphs(scene, graphs, animations) {
                if (!flowRecording)
                    throw new Error(
                        "Flow-graph setup requires the constructed hierarchy.",
                    );
                return flowRecording.run(scene, graphs, animations);
            },
            recordFlowRejection(message, error) {
                throw new Error(
                    `${String(message)} ${error instanceof Error ? error.message : String(error)}; the pinned parser rejected this graph.`,
                    { cause: error },
                );
            },
            async recordMaterial(material) {
                const core = coreRecords.get(material);
                if (core === undefined)
                    throw new Error(
                        "glTF mesh planning lost its assembled material identity.",
                    );
                // Source registration defers these GPU builders; the generated
                // native material constructor owns their eventual execution.
                const result = materialIdentity(() => {
                    throw new Error(
                        "glTF scene planning cannot execute a material GPU builder.",
                    );
                });
                builtRecords.set(result, materials.length);
                materials.push(core);
                return result;
            },
        };
        const inputs = new Set(data);
        const meshes = await loader.uploadMeshes(
            data,
            [
                ...features,
                {
                    applyMesh(input, mesh, suppliedContext) {
                        if (
                            !inputs.has(input) ||
                            suppliedContext !== uploadContext ||
                            associations.has(mesh)
                        )
                            throw new Error(
                                "glTF mesh planning changed its mesh data ownership.",
                            );
                        associations.set(mesh, input);
                    },
                },
            ],
            uploadContext,
        );
        const { root, nodeMap } = loader.buildNodeHierarchy(
            document,
            meshes,
            data,
        );
        uploadContext._nodeMap = nodeMap;
        flowRecording = new GltfFlowGraphRecording(
            loader.__flowPathConverter,
            document,
            new Map(
                nodeMap.flatMap((node, index) =>
                    node ? [[node, index] as const] : [],
                ),
            ),
            new Map(
                [...builtRecords].map(([material, index]) => [
                    material,
                    cores[materials[index]!]!,
                ]),
            ),
        );
        // Other per-asset hooks retain their native adapters until their bindings
        // are represented. The source phase owns hook scheduling and fragment merge.
        const prepared = features.filter(
            (feature) =>
                feature === loader.__skeletonFeature ||
                feature === loader.__instanceFeature ||
                feature === loader.__visibilityFeature ||
                feature === loader.__lightFeature ||
                feature === loader.__cameraFeature ||
                feature === loader.__iblFeature ||
                feature === loader.__flowGraphFeature,
        );
        const container = await loader.__applyPreparedAssets(
            prepared,
            meshes,
            root,
            uploadContext,
        );
        if (
            Object.keys(container).some(
                (key) =>
                    key !== "entities" &&
                    key !== "cameras" &&
                    key !== "skeletons" &&
                    key !== "_sceneSetup" &&
                    key !== "flowGraphs",
            ) ||
            !Array.isArray(container.entities) ||
            (container._sceneSetup !== undefined &&
                typeof container._sceneSetup !== "function") ||
            (container.cameras !== undefined &&
                (!Array.isArray(container.cameras) ||
                    container.cameras.some((camera) => !asObject(camera)))) ||
            container.entities[0] !== root ||
            container.entities
                .slice(1)
                .some((entity) => !asObject(entity) || !("lightType" in entity))
        )
            throw new Error("Unrepresented glTF mesh asset fragment.");
        const scene = {
            meshes: [] as Mesh[],
            lights: [] as object[],
            _groups: new Map<object, object>(),
            _deferredBuilders: [] as Array<() => Promise<unknown>>,
            _disposables: [] as Array<() => void>,
            _built: false,
            _meshMaterialChange: undefined,
        };
        const iblRecording = new GltfIblRecording(
            recorder,
            loader.__iblShaders,
        );
        Object.defineProperties(scene, iblRecording.properties);
        loader.__addToScene(
            new Proxy(Object.seal(scene), {
                get(target, key, receiver): unknown {
                    if (!Reflect.has(target, key))
                        throw new Error(
                            `Unrepresented glTF scene registration field '${String(key)}'.`,
                        );
                    return Reflect.get(target, key, receiver);
                },
            }),
            container,
        );
        const meshIndices = new Map(meshes.map((mesh, index) => [mesh, index]));
        const sceneMeshes = scene.meshes.map((mesh) => {
            const index = meshIndices.get(mesh);
            if (index === undefined)
                throw new Error(
                    "glTF scene registration returned an unknown loader mesh.",
                );
            return index;
        });
        const nodes = asRecords(document.nodes),
            definitions = asRecords(document.meshes);
        const primitiveIndices = definitions.map(
            (definition) =>
                new Map(
                    asRecords(definition.primitives).map((primitive, index) => [
                        primitive,
                        index,
                    ]),
                ),
        );
        if (meshes.length !== data.length)
            throw new Error(
                "glTF mesh planning changed its extraction cardinality.",
            );
        const geometries = new Map<object, number>();
        const packer = new GltfGeometryPacker(document, bin);
        const geometryRecords: GltfMeshGeometry[] = [];
        const plannedMeshes = meshes.map((mesh) => {
            const input = associations.get(mesh);
            if (!input || asIndex(input._nodeIndex) === undefined)
                throw new Error("glTF mesh planning lost its source node.");
            const node = nodes[input._nodeIndex];
            const meshIndex = asIndex(node?.mesh);
            const primitive =
                meshIndex === undefined
                    ? undefined
                    : primitiveIndices[meshIndex]?.get(input._primitive);
            if (primitive === undefined)
                throw new Error(
                    "glTF mesh planning lost its source primitive.",
                );
            const material = builtRecords.get(mesh.material);
            if (
                material === undefined ||
                !mesh._gpu ||
                typeof mesh.name !== "string" ||
                (mesh._flatNormal !== undefined &&
                    typeof mesh._flatNormal !== "boolean")
            )
                throw new Error(
                    "glTF mesh planning lost its constructed resource identity.",
                );
            let geometry = geometries.get(mesh._gpu);
            if (geometry === undefined) {
                geometry = geometries.size;
                geometries.set(mesh._gpu, geometry);
                geometryRecords.push(
                    packer.geometry(mesh._gpu, input._vertexCount),
                );
            }
            const cpu: Record<string, number> = {};
            if (options.cpuGeometry) {
                for (const [index, field] of cpuStreamSourceFields.entries()) {
                    const value = mesh[field];
                    if (value === undefined || value === null) continue;
                    if (
                        field === "_cpuIndices"
                            ? !(value instanceof Uint32Array)
                            : !(value instanceof Float32Array)
                    )
                        throw new Error(
                            `Invalid source glTF CPU stream ${field}.`,
                        );
                    cpu[cpuStreamFields[index]!] = packer.cpuArray(value);
                }
            }
            return {
                ...(options.cpuGeometry ? { cpu } : {}),
                node: input._nodeIndex,
                primitive,
                material,
                geometry,
                name: mesh.name,
                flatNormal: mesh._flatNormal === true,
                setup: packageMeshSetup(mesh, packer),
                ...packageMeshDeformation(
                    mesh,
                    input._vertexCount,
                    asIndex(node?.skin),
                    packer,
                ),
            };
        });
        if (nodeMap.length !== nodes.length)
            throw new Error(
                "glTF mesh planning changed its node-map cardinality.",
            );
        const nodeVisibility = Array.from(nodeMap, (node) => {
            if (
                node?.visible !== undefined &&
                typeof node.visible !== "boolean"
            )
                throw new Error("Invalid constructed glTF node visibility.");
            return node?.visible !== false;
        });
        const lightDefinitions = asObject(
            asObject(document.extensions)?.KHR_lights_punctual,
        )?.lights;
        const targets = Array.isArray(lightDefinitions)
            ? lightDefinitions.map((_, index) =>
                  loader.__getPunctualLight(document, index),
              )
            : [];
        const sourceLights = [
            ...new Set([
                ...scene.lights,
                ...targets.filter(
                    (light): light is object => light !== undefined,
                ),
            ]),
        ];
        const lightIndices = new Map(
            sourceLights.map((light, index) => [light, index]),
        );
        const sourceCameras = [...new Set(container.cameras ?? [])];
        const nodeIndices = new Map<object, number>(
            sourceLights.length || sourceCameras.length
                ? nodeMap.flatMap((node, index) =>
                      node ? [[node, index] as const] : [],
                  )
                : [],
        );
        const lights = sourceLights.map((light) =>
            packageGltfLight(light, nodeIndices, packer),
        );
        const sceneLights = scene.lights.map((light) =>
            lightIndices.get(light)!,
        );
        const lightTargets = targets.map((light) =>
            light === undefined ? null : lightIndices.get(light)!,
        );
        const cameraIndices = new Map(
            sourceCameras.map((camera, index) => [camera, index]),
        );
        if (sourceCameras.length && !loader.__cameraMatrices)
            throw new Error("Unrepresented glTF camera construction.");
        const cameras = sourceCameras.map((camera) =>
            packageGltfCamera(
                camera,
                nodeIndices,
                packer,
                loader.__cameraMatrices!,
            ),
        );
        const containerCameras = (container.cameras ?? []).map((camera) =>
            cameraIndices.get(camera)!,
        );
        const iblPlan = await iblRecording.package(packer);
        const flowGraphs = flowRecording.package(
            container.flowGraphs,
            container.flowGraphRuntimes,
        );
        const flowScope = asObject(container.flowGraphs?.[0])?._assetScope;
        const flowGraphNodes = meshes.map((mesh) => {
            if (!flowScope || mesh._flowGraphAssetScope !== flowScope)
                return null;
            const node = asIndex(mesh._gltfNodeIndex);
            if (node === undefined || node >= nodes.length)
                throw new Error("Invalid source flow-graph mesh node.");
            return node;
        });
        let animation: GltfAnimationReceipt | null = null,
            animationBindings: GltfAnimationBindings | null = null;
        if (features.includes(loader.__animationFeature)) {
            const materialSubjects = pointerPreparation
                ? await (
                      await import("./pinned-material-arms.js")
                  ).materialSubjects(
                      document,
                      {},
                      {
                          meshPlan: {
                              animation: null,
                              features: featureIds,
                              baseColorDefinitions,
                              cores,
                              materials,
                              meshes: plannedMeshes,
                              geometries: geometryRecords,
                          },
                          deferAnimationPointers: true,
                          ...(context ? { context } : {}),
                      },
                  )
                : [];
            const materialInputs = materialSubjects.map(
                (subject) => subject.input,
            );
            if (pointerPreparation) {
                loader.__animationPointerBridge.enableDocumentPointers(
                    document,
                );
                const assembleCore = pinnedGltfMaterialCore(context);
                materialSubjects.forEach(
                    ({ input, sourceIndex: definitionIndex }) => {
                        if (definitionIndex === -1) return;
                        const definition =
                            definitionIndex === undefined
                                ? undefined
                                : sourceMaterials[definitionIndex];
                        if (!definition)
                            throw new Error(
                                "Animation pointer lost its material definition.",
                            );
                        const core = assembleCore(definition, () => undefined);
                        pointerPreparation.prepareBaseColorMaterial(core);
                        const register = core._onMaterialCreated;
                        if (register !== undefined) {
                            if (typeof register !== "function")
                                throw new Error(
                                    "Invalid source material registration callback.",
                                );
                            Reflect.apply(register, undefined, [input]);
                        }
                    },
                );
            }
            const recording = packageAnimationReceipt(
                loader.__animationBindingsSource,
                loader.__animationPointerBridge,
                loader.__animationControllerSource,
                document,
                bin,
                meshes,
                parentMap,
                worldMatrixCache,
                nodeMap,
                materialInputs,
                plannedMeshes.map((mesh) => mesh.material),
                packer,
                pointerPreparation?.clearMaterialMap ?? (() => {}),
            );
            animation = recording.receipt;
            animationBindings = recording.terminal
                ? packSourceAnimationBindings(
                      recording.terminal,
                      meshes,
                      nodes.length,
                      packer,
                  )
                : null;
        }
        if (!animationBindings && container.skeletons) {
            animationBindings = packSourceAnimationBindings(
                loader.__animationBindingsSource.__animationBindings(
                    document,
                    bin,
                    meshes,
                    parentMap,
                    worldMatrixCache,
                    nodeMap,
                ),
                meshes,
                nodes.length,
                packer,
            );
        }
        // A scene that writes SceneNode transforms or reads the loaded
        // node hierarchy gets the pin's own hierarchy from the loader;
        // writes and animation move those nodes and everything beneath
        // them. What the native runtime places from its own copy of the
        // loaded nodes would not follow a move, and refuses where one can
        // happen: a write, or an animation of the asset.
        let hierarchy: GltfNodeHierarchy | undefined;
        if (options.nodeTransforms === true || options.nodeHierarchy === true) {
            const animated = asRecords(document.animations).length > 0;
            const refuse = (what: string): never =>
                refuseGeneration(
                    options.nodeTransforms === true
                        ? "scene:node-transforms"
                        : "scene:node-hierarchy",
                    (options.nodeTransforms === true
                        ? "A scene that writes SceneNode transforms loads a glTF asset"
                        : "A scene that reads a loaded node hierarchy loads an animated glTF asset") +
                        ` with ${what}, which the native runtime ` +
                        "places from its own loaded node worlds rather " +
                        "than from the scene's node records.",
                );
            if (options.nodeTransforms === true || animated) {
                if (sourceLights.length > 0) refuse("punctual lights");
                if (sourceCameras.length > 0) refuse("cameras");
            }
            hierarchy = packageNodeHierarchy(root, nodeMap, packer);
        }
        return {
            plan: {
                ...(hierarchy ? { hierarchy } : {}),
                ...(container.skeletons
                    ? {
                          skeletons: packageGltfSkeletons(
                              container.skeletons,
                              nodes.length,
                          ),
                      }
                    : {}),
                features: featureIds,
                eightInfluenceSkinning: meshes.some(
                    ({ skeleton }) =>
                        skeleton?.joints1Buffer && skeleton.weights1Buffer,
                ),
                cores,
                materials,
                baseColorDefinitions,
                baseColorModule,
                nodeVisibility,
                sceneMeshes,
                lights,
                sceneLights,
                lightTargets,
                cameras,
                containerCameras,
                ibl: iblPlan,
                flowGraphs,
                flowGraphNodes,
                animationBindings,
                animation,
                meshes: plannedMeshes,
                geometries: geometryRecords,
            },
            packer,
        };
    } finally {
        // The source IBL pipeline caches retain their last GPU device. Drop
        // completed payloads even on failure instead of retaining the asset.
        recorder.clear();
    }
}

function readCpuStreams(
    value: unknown,
    accessorCount: number,
): Record<string, number> {
    const record = asObject(value);
    if (!record) throw new Error("Invalid packaged glTF CPU streams.");
    const result: Record<string, number> = {};
    for (const field of cpuStreamFields) {
        if (record[field] === undefined) continue;
        const accessor = asIndex(record[field]);
        if (accessor === undefined || accessor >= accessorCount)
            throw new Error("Invalid packaged glTF CPU stream accessor.");
        result[field] = accessor;
    }
    return result;
}

/** Read the validated source-owned schedule carried by a packaged asset. */
export function packagedGltfMeshPlan(document: JsonObject): GltfMeshPlan {
    const plan = asObject(document[GLTF_MESH_PLAN]);
    const nodes = asRecords(document.nodes);
    const sourceMaterialCount = asRecords(document.materials).length;
    if (
        !plan ||
        typeof plan.eightInfluenceSkinning !== "boolean" ||
        !Array.isArray(plan.features) ||
        !plan.features.every(
            (id: unknown): id is string => typeof id === "string",
        ) ||
        !Array.isArray(plan.cores) ||
        !plan.cores.every(
            (index: unknown): index is number =>
                index === -1 ||
                (typeof index === "number" &&
                    asIndex(index) !== undefined &&
                    index < sourceMaterialCount),
        ) ||
        !areGltfIndices(plan.materials, plan.cores.length) ||
        !Array.isArray(plan.meshes) ||
        !Array.isArray(plan.geometries) ||
        !areGltfIndices(plan.sceneMeshes, plan.meshes.length) ||
        !Array.isArray(plan.flowGraphNodes) ||
        plan.flowGraphNodes.length !== plan.meshes.length ||
        !plan.flowGraphNodes.every(
            (index: unknown): index is number | null =>
                index === null ||
                (typeof index === "number" &&
                    asIndex(index) !== undefined &&
                    index < nodes.length),
        ) ||
        !Array.isArray(plan.nodeVisibility) ||
        plan.nodeVisibility.length !== nodes.length ||
        !plan.nodeVisibility.every(
            (value): value is boolean => typeof value === "boolean",
        )
    )
        throw new Error("Invalid or missing packaged glTF mesh schedule.");
    const accessorCount = asRecords(document.accessors).length;
    const geometries = plan.geometries.map((value) => {
        const geometry = asObject(value),
            attributes = asObject(geometry?.attributes),
            indices = asIndex(geometry?.indices);
        if (
            !attributes ||
            indices === undefined ||
            indices >= accessorCount ||
            !areGltfIndices(Object.values(attributes), accessorCount) ||
            !["POSITION", "NORMAL", "TEXCOORD_0"].every(
                (key) => asIndex(attributes[key]) !== undefined,
            )
        )
            throw new Error("Invalid packaged glTF geometry.");
        const mapped: Record<string, number> = {};
        for (const [key, value] of Object.entries(attributes))
            mapped[key] = asIndex(value)!;
        return { attributes: mapped, indices };
    });
    const definitions = asRecords(document.meshes);
    const primitives = definitions.map((definition) =>
        asRecords(definition.primitives),
    );
    const skinCount = asRecords(document.skins).length;
    const materialIndices = plan.materials,
        meshRecords = plan.meshes;
    const meshes = meshRecords.map((value) => {
        const mesh = asObject(value);
        const node = asIndex(mesh?.node),
            primitive = asIndex(mesh?.primitive),
            material = asIndex(mesh?.material),
            geometry = asIndex(mesh?.geometry);
        const definition =
            node === undefined ? undefined : asIndex(nodes[node]?.mesh);
        if (
            !mesh ||
            node === undefined ||
            primitive === undefined ||
            material === undefined ||
            material >= materialIndices.length ||
            geometry === undefined ||
            geometry >= geometries.length ||
            typeof mesh.name !== "string" ||
            typeof mesh.flatNormal !== "boolean" ||
            definition === undefined ||
            !primitives[definition]?.[primitive]
        )
            throw new Error("Invalid packaged glTF mesh resource.");
        return {
            node,
            primitive,
            material,
            geometry,
            name: mesh.name,
            flatNormal: mesh.flatNormal,
            ...(mesh.cpu === undefined
                ? {}
                : { cpu: readCpuStreams(mesh.cpu, accessorCount) }),
            setup: readMeshSetup(mesh.setup, accessorCount),
            ...readMeshDeformation(mesh, accessorCount, skinCount),
        };
    });
    const animationBindings =
        plan.animationBindings === null
            ? null
            : readAnimationBindings(
                  plan.animationBindings,
                  meshes.length,
                  nodes.length,
                  accessorCount,
              );
    const animation =
        plan.animation === null
            ? null
            : readAnimationReceipt(plan.animation, {
                  nodes: nodes.length,
                  materials: materialIndices.length,
                  accessors: accessorCount,
                  skeletons: animationBindings?.skeletons.length ?? 0,
                  morphs: animationBindings?.morphs.length ?? 0,
              });
    if (animation?.accepted && !animationBindings)
        throw new Error(
            "Accepted glTF animation is missing source target bindings.",
        );
    if (
        !areGltfIndices(
            plan.baseColorDefinitions,
            asRecords(document.materials).length,
        ) ||
        typeof plan.baseColorModule !== "boolean"
    )
        throw new Error(
            "Missing source animation base-color definition identities.",
        );
    return {
        ...(plan.hierarchy === undefined
            ? {}
            : {
                  hierarchy: readNodeHierarchy(
                      plan.hierarchy,
                      nodes.length,
                      accessorCount,
                  ),
              }),
        ...(plan.skeletons === undefined
            ? {}
            : {
                  skeletons: readGltfSkeletons(plan.skeletons, nodes.length),
              }),
        features: plan.features,
        eightInfluenceSkinning: plan.eightInfluenceSkinning,
        cores: plan.cores,
        materials: plan.materials,
        baseColorDefinitions: plan.baseColorDefinitions,
        baseColorModule: plan.baseColorModule,
        nodeVisibility: plan.nodeVisibility,
        sceneMeshes: plan.sceneMeshes,
        ...packagedGltfLights(document),
        ...packagedGltfCameras(document),
        ibl: packagedGltfIbl(document),
        flowGraphs: packagedFlowGraphPrograms(document),
        flowGraphNodes: plan.flowGraphNodes,
        animationBindings,
        animation,
        meshes,
        geometries,
    };
}

/**
 * What the pinned loader's own run decided for a packaged document: the
 * features it ran and the primitive topology it gave each planned mesh.
 */
interface PackagedGltfLoaderFacts {
    features: ReadonlySet<string>;
    topologies: readonly string[];
    eightInfluenceSkinning: boolean;
}

export function packagedGltfLoaderFacts(
    document: JsonObject,
): PackagedGltfLoaderFacts {
    const plan = packagedGltfMeshPlan(document);
    return {
        features: new Set(plan.features),
        topologies: plan.meshes.map((mesh) => mesh.setup.topology),
        eightInfluenceSkinning: plan.eightInfluenceSkinning,
    };
}

export async function packageGltfMeshPlan(
    document: JsonObject,
    bin: DataView,
    context?: LoweringContext,
    options: GltfLoadFeatures = {},
): Promise<Buffer> {
    if (GLTF_MESH_PLAN in document)
        throw new Error(
            "glTF source already carries compiler mesh scheduling metadata.",
        );
    const { plan, packer } = await recordMeshPlan(
        document,
        bin,
        context,
        options,
    );
    const binary = packer.build();
    document.accessors = packer.accessors;
    document.bufferViews = packer.bufferViews;
    document.buffers = [{ byteLength: binary.length }];
    document[GLTF_MESH_PLAN] = plan;
    return binary;
}
