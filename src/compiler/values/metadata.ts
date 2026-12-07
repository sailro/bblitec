import type { ValueFields, ValueKind } from "../types.js";

/** Metadata admitted by each value family; native data retains transported fields. */
const resourceMetadataFields = {
    "static-fetch-response": ["staticJson"],
    "environment-textures": ["environmentAsset"],
    "ui-element": ["msaaSamples"],
    record: ["recordProperties", "staticJson"],
    "axis-drag-gizmo": ["recordProperties"],
    "plane-drag-gizmo": ["recordProperties"],
    tuple: ["staticJson"],
    texture: ["textureStorage", "isDepthTexture"],
    "render-texture": [
        "isDepthTexture",
        "renderTextureSource",
        "geometryAttachment",
    ],
    "render-target-texture": [
        "isDepthTexture",
        "renderTextureSource",
        "renderTargetSignature",
    ],
    material: [
        "scenePbrMaterialIndex",
        "shaderVariant",
        "sceneShaderVariant",
        "possibleSceneShaderVariants",
        "assetPbrMaterial",
        "standardMaterial",
        "standardMaterialPluginIndex",
        "standardMaterialInput",
        "nodeMaterialIndex",
        "sceneMaterialSlot",
    ],
    mesh: [
        "scenePbrMaterialIndex",
        "shaderVariant",
        "sceneShaderVariant",
        "possibleSceneShaderVariants",
        "sceneMeshIndex",
        "possibleSceneMeshProfiles",
        "standardMaterial",
        "standardMaterialPluginIndex",
    ],
    "physics-viewer": ["shaderVariant"],
    "scene-node": ["sceneMeshIndex"],
    "transform-node": ["sceneMeshIndex"],
    light: ["lightIdentity", "lightKind"],
    "shadow-generator": ["shadowGeneratorIndex"],
    "shadow-generator-config": ["shadowGeneratorIndex"],
    asset: ["asset"],
    "asset-root": ["asset"],
    "asset-entity": ["asset"],
    "splat-mesh": ["asset"],
    "task-record": ["taskRecord"],
    "render-target": ["renderTargetSignature"],
    scene: ["sceneTopologyState", "msaaSamples"],
    "frame-graph-context": ["sceneTopologyState", "msaaSamples"],
    surface: ["msaaSamples"],
    engine: ["msaaSamples"],
    "offscreen-canvas": ["msaaSamples"],
    "json-null": ["staticJson"],
    string: ["staticJson"],
    number: ["staticJson"],
    boolean: ["staticJson"],
} as const satisfies Partial<Record<ValueKind, readonly (keyof ValueFields)[]>>;

const valueMetadataFields = {
    ...resourceMetadataFields,
    data: [...new Set(Object.values(resourceMetadataFields).flat())],
} as const satisfies Partial<Record<ValueKind, readonly (keyof ValueFields)[]>>;

export type ValueMetadataPayloads = {
    [K in keyof typeof valueMetadataFields]: Pick<
        ValueFields,
        (typeof valueMetadataFields)[K][number]
    >;
};

export type ValueMetadataKey = keyof ValueMetadataPayloads["data"];
