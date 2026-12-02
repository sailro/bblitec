import type { DataType, HandleKind } from "./model.js";

const handleCppTypes: Record<HandleKind, string> = {
    "custom-event": "bbl::PlatformCustomEvent",
    "dom-event": "bbl::OwnedDomEvent",
    "dom-event-identity": "std::shared_ptr<bbl::DomEventState>",
    engine: "bbl::StoredEngine",
    asset: "bbl::AssetHandle",
    "gpu-device": "bbl::GpuDeviceIdentity",
    "gpu-texture": "bbl::GpuTextureIdentity",
    "gpu-texture-view": "bbl::GpuTextureView",
    // A pooled sampler is its device and canonical descriptor: equal ones are
    // one object. A device-made one carries an ordinal of its own.
    "gpu-sampler": "bbl::GpuSampler",
    "device-recovery": "std::shared_ptr<bbl::DeviceRecoveryRegistration>",
    "gpu-environment": "bbl::EnvironmentIdentity",
    "procedural-sky-environment":
        "std::shared_ptr<bbl::ProceduralSkyEnvironment>",
    "gaussian-splat-stream": "std::shared_ptr<bbl::GaussianSplatStream>",
    navigation: "bbl::pal::NavigationHandle",
    "mesh-lod-asset": "std::shared_ptr<bbl::MeshLoDAsset>",
    "mesh-lod-instance": "std::shared_ptr<bbl::MeshLoDInstance>",
    "mesh-lod-metadata": "bbl::MeshLoDMetadata",
    "mesh-lod-diagnostics": "std::shared_ptr<bbl::MeshLoDDiagnostics>",
    "splat-stream-stats": "std::shared_ptr<bbl::GaussianSplatStreamStats>",
    "gaussian-point-splatting": "std::shared_ptr<bbl::GaussianPointSplatting>",
    "gaussian-point-splatting-progress":
        "std::shared_ptr<bbl::GaussianPointSplattingProgress>",
    "splat-voxel-collision": "std::shared_ptr<bbl::SplatVoxelCollision>",
    "node-input": "bbl::NodeInputHandle",
    "text-data": "std::shared_ptr<bbl::TextDataState>",
    "text-renderable": "std::shared_ptr<bbl::TextRenderableState>",
    "text-layer": "std::shared_ptr<bbl::TextLayerState>",
    "text-renderer": "std::shared_ptr<bbl::TextRendererState>",
    "text-run": "bbl::TextRun",
    "text-run-ref": "bbl::TextRunRef",
    "picking-info": "bbl::PickingInfo",
    "offscreen-canvas": "std::shared_ptr<bbl::pal::OffscreenCanvas>",
    "worker-media-query": "std::shared_ptr<bbl::pal::MediaQueryList>",
    "worker-mutation-observer": "std::shared_ptr<bbl::pal::MutationObserver>",
    "message-port": "std::shared_ptr<bbl::pal::MessagePort>",
    "message-channel": "std::shared_ptr<bbl::pal::MessageChannel>",
    // A transfer list's entry: a MessagePort, an OffscreenCanvas or an
    // ArrayBuffer (`bbl::js::BufferTransfer`).
    transferable: "std::shared_ptr<bbl::pal::Transferable>",
    mesh: "bbl::MeshHandle",
    "effect-wrapper": "bbl::EffectWrapperHandle",
    "animation-group": "bbl::AnimationGroupHandle",
    "vat-bake": "bbl::VatBake",
    "flow-graph": "bbl::FlowGraphHandle",
    "flow-graph-runtime": "std::shared_ptr<bbl::FlowGraphRuntime>",
    "audio-buffer": "bbl::pal::AudioBufferHandle",
    "audio-engine": "bbl::AudioEngineHandle",
    "audio-source": "std::shared_ptr<bbl::AudioInputSource>",
    "static-sound": "std::shared_ptr<bbl::StaticSound>",
    "audio-bus": "std::shared_ptr<bbl::AudioBus>",
    "sound-buffer": "std::shared_ptr<bbl::SoundBuffer>",
    "streaming-sound": "std::shared_ptr<bbl::StreamingSound>",
    "audio-element": "bbl::pal::AudioElement",
    "audio-context": "bbl::pal::AudioContextHandle",
    "audio-node": "bbl::pal::AudioNodeHandle",
    "audio-param": "bbl::pal::AudioParamHandle",
    "media-stream": "std::shared_ptr<bbl::pal::MediaStream>",
    "media-stream-track": "std::shared_ptr<bbl::pal::MediaStreamTrack>",
    camera: "bbl::CameraHandle",
    // A camera's live orthographic bounds: the camera's own record.
    "camera-ortho": "bbl::CameraHandle",
    "property-animation-group": "bbl::PropertyAnimationGroup",
    "morph-targets": "bbl::MorphTargets",
    "ui-element": "bbl::UiElementHandle",
    "utility-layer": "bbl::UtilityLayerHandle",
    "pointer-drag": "bbl::PointerDragHandle",
    gamepad: "bbl::GamepadHandle",
    "gamepad-button": "bbl::GamepadButtonHandle",
    touch: "bbl::DomTouch",
    scene: "bbl::Scene",
    "render-target": "bbl::RenderTargetHandle",
    "render-target-texture": "bbl::RenderTargetTexture",
    task: "bbl::TaskHandle",
    "transmission-grab": "bbl::TransmissionGrab",
    "scene-node": "bbl::SceneNodeHandle",
    light: "bbl::LightHandle",
    "clustered-light": "bbl::ClusteredLightHandle",
    "clustered-light-container": "bbl::ClusteredLightContainerHandle",
    "shadow-generator": "bbl::ShadowGeneratorHandle",
    // The generator's `_config` is the generator's own record.
    "shadow-generator-config": "bbl::ShadowGeneratorHandle",
    "hierarchy-instance-pool": "bbl::HierarchyInstancePoolHandle",
    "thin-instance-pool": "std::shared_ptr<bbl::ThinInstancePoolData>",
    "storage-buffer": "bbl::StorageBufferHandle",
    "compute-storage-texture": "std::shared_ptr<bbl::ComputeStorageTexture>",
    "compute-texture-resource": "std::shared_ptr<bbl::ComputeTextureResource>",
    "compute-sampler": "std::shared_ptr<bbl::ComputeSamplerResource>",
    video: "bbl::VideoHandle",
    "external-texture": "bbl::ExternalTextureHandle",
    "compute-binding-decl": "bbl::ComputeBindingDeclPtr",
    "compute-binding-set": "std::shared_ptr<bbl::ComputeBindingSet>",
    "compute-shader": "std::shared_ptr<bbl::ComputeShader>",
    "compute-dispatch": "std::shared_ptr<bbl::ComputeDispatch>",
    "compute-task": "std::shared_ptr<bbl::ComputeTask>",
    "compute-one-shot": "std::shared_ptr<bbl::ComputeOneShot>",
    "uniform-buffer": "std::shared_ptr<bbl::UniformBuffer>",
    "compute-uniform-arena": "std::shared_ptr<bbl::ComputeUniformArena>",
    "compute-uniform-writer": "std::shared_ptr<bbl::ComputeUniformWriter>",
    "compute-uniform-layout":
        "std::shared_ptr<const bbl::ComputeUniformLayout>",
    material: "bbl::MaterialHandle",
    "physics-world": "bbl::upstream::PhysicsWorldHandle",
    "physics-native-body": "bbl::upstream::PhysicsNativeBody",
    "physics-module": "bbl::upstream::PhysicsWorldHandle",
    "physics-thin-context": "bbl::upstream::PhysicsWorldHandle",
    "physics-body-list": "bbl::upstream::PhysicsWorldHandle",
    "physics-body": "bbl::upstream::PhysicsBody",
    "physics-constraint": "bbl::upstream::PhysicsConstraint",
    "physics-aggregate": "bbl::upstream::PhysicsAggregate",
    "physics-viewer": "bbl::upstream::PhysicsViewerHandle",
    "physics-character-controller":
        "std::shared_ptr<bbl::character::PhysicsCharacterController>",
    "physics-shape": "bbl::upstream::PhysicsShape",
    "billboard-sprite": "bbl::BillboardSpriteHandle",
    "billboard-system": "bbl::BillboardSystemHandle",
    "sprite-layer": "bbl::Sprite2DLayerHandle",
    "sprite-atlas": "bbl::SpriteAtlasHandle",
    // A custom Sprite2D or billboard shader descriptor, a value of its own.
    "sprite-custom-shader": "bbl::SpriteCustomShader",
    "billboard-custom-shader": "bbl::SpriteCustomShader",
    "splat-mesh": "bbl::SplatMeshHandle",
    texture: "bbl::StoredTexture",
    "transform-node": "bbl::TransformNodeHandle",
    skeleton: "bbl::SkeletonHandle",
    "scene-skeleton": "bbl::SceneSkeletonHandle",
    bone: "bbl::BoneHandle",
    "navigation-obstacle": "bbl::pal::NavObstacleHandle",
};

export function isHandleKind(kind: string): kind is HandleKind {
    return Object.prototype.hasOwnProperty.call(handleCppTypes, kind);
}

export function handleCppType(kind: HandleKind): string {
    return handleCppTypes[kind];
}

const engineScopedHandleKinds = new Set<HandleKind>([
    "asset",
    "mesh",
    "effect-wrapper",
    "thin-instance-pool",
    "material",
    "camera",
    "camera-ortho",
    "light",
    "clustered-light",
    "clustered-light-container",
    "animation-group",
    "vat-bake",
    "transform-node",
    "scene-node",
    "hierarchy-instance-pool",
    "render-target",
    "render-target-texture",
    "transmission-grab",
    "sprite-atlas",
    "sprite-layer",
    "billboard-system",
    "billboard-sprite",
    "skeleton",
    "scene-skeleton",
    "bone",
    "splat-mesh",
    "shadow-generator",
    "shadow-generator-config",
    "utility-layer",
    "pointer-drag",
    "ui-element",
    "flow-graph",
]);

/** These native handles name slots inside one Engine, not process-wide identities. */
export function isEngineScopedHandleKind(kind: HandleKind): boolean {
    return engineScopedHandleKinds.has(kind);
}

/**
 * Whether a plain handle of this kind lives in the entry point's engine. A
 * picking result names its picker's engine, a UI element the Window
 * document's, and text runs and node inputs belong to no engine.
 */
export function belongsToEntryEngine(kind: HandleKind): boolean {
    return (
        !kind.startsWith("text-") &&
        kind !== "node-input" &&
        kind !== "picking-info" &&
        kind !== "ui-element"
    );
}

/** The DOM library interfaces whose values are platform objects, each held as its handle. */
export const DOM_PLATFORM_HANDLES: ReadonlyMap<string, HandleKind> = new Map([
    ["OffscreenCanvas", "offscreen-canvas"],
    ["MutationObserver", "worker-mutation-observer"],
    ["MediaQueryList", "worker-media-query"],
    ["MessagePort", "message-port"],
    ["MessageChannel", "message-channel"],
]);

/**
 * Window platform objects (`MediaQueryList`, `MutationObserver`): each is
 * one shared runtime object the Window realm owns, so a nullable binding
 * holds it in ordinary nullable storage.
 */
export function isWindowHandleKind(kind: HandleKind): boolean {
    return kind === "worker-media-query" || kind === "worker-mutation-observer";
}

/**
 * Messaging objects (`MessagePort`, `MessageChannel`): the worker runtime
 * declares them, as their messages are tasks of a realm's event loop, so
 * storage holding one needs the application realm.
 */
export function isWorkerHandleKind(kind: HandleKind): boolean {
    return kind === "message-port" || kind === "message-channel";
}

/**
 * Platform input state the native input model answers though the DOM
 * declares it (a gamepad, its buttons, a Touch): never browser-only, and a
 * function parameter keeps it as its handle.
 */
export function isInputSnapshotHandleKind(kind: HandleKind): boolean {
    return kind === "gamepad" || kind === "gamepad-button" || kind === "touch";
}

/**
 * A handle whose value is its runtime identity alone, nothing generation-
 * known: an input snapshot, a decoded audio buffer, or an owned DOM event. A
 * shared body takes one as a native parameter instead of specializing on its
 * value.
 */
export function isRuntimeIdentityHandleKind(kind: HandleKind): boolean {
    return (
        isInputSnapshotHandleKind(kind) ||
        kind === "audio-buffer" ||
        kind === "dom-event"
    );
}

/** Whether a data type lists input snapshots, as a TouchEvent's TouchList does. */
export function isInputSnapshotList(type: DataType | undefined): boolean {
    return (
        type?.kind === "vector" &&
        type.element.kind === "handle" &&
        isInputSnapshotHandleKind(type.element.handle)
    );
}

/**
 * Whether a stored handle of this kind is one native handle. A texture's
 * storage converts between its stored, file and solid forms.
 */
export function storesOneHandle(kind: HandleKind): boolean {
    return kind !== "texture";
}

/**
 * Whether a data type lists handles that wrap values of other kinds and
 * cannot give them back: a transfer list's entry (`Transferable`) holds a
 * MessagePort, an OffscreenCanvas or a fresh wrapper of an ArrayBuffer, which
 * neither compares with the buffer nor reads as it. A binding annotated so
 * keeps its initializer's own elements, as under an unrepresented annotation;
 * a transfer list sink converts them.
 */
export function listsWrappedValues(type: DataType | undefined): boolean {
    return (
        type?.kind === "vector" &&
        type.element.kind === "handle" &&
        type.element.handle === "transferable"
    );
}

/** The node value kinds a `scene-node` handle slot holds. */
export function convertsToSceneNode(kind: string): boolean {
    return (
        kind === "mesh" || kind === "transform-node" || kind === "asset-root"
    );
}

/**
 * Resource values outside the data model whose native value has exactly one
 * type: every intrinsic that produces the kind returns it
 * (`bbl::create_sprite_renderer`, `bbl::create_animation_manager`,
 * `bbl::create_surface`, `bbl::create_gpu_picker`, each gizmo factory and a
 * composite gizmo's parts), and an asset's root is its `bbl::AssetHandle`.
 * A local holding one declares that type, so a closure capturing it has a
 * concrete environment. Each names the pinned type its values are declared
 * as, where the package declares one.
 */
const resourceValues = {
    // `attachVat`'s playback handle: it names the mesh whose VAT record its
    // methods write.
    "vat-handle": { cppType: "bbl::VatHandle", pinnedType: "VatHandle" },
    // An SSAO task's settings records (`task.temporal`, the enablers'),
    // each a reference naming its task.
    "ssao-temporal": {
        cppType: "bbl::SsaoTemporalRef",
        pinnedType: "SsaoTemporalSettings",
    },
    "ssao-half-resolution": {
        cppType: "bbl::SsaoHalfResolutionRef",
        pinnedType: "SsaoHalfResolutionSettings",
    },
    "ssao-motion-pruning": {
        cppType: "bbl::SsaoMotionPruningRef",
        pinnedType: "SsaoMotionPruningSettings",
    },
    "sprite-renderer": {
        cppType: "bbl::SpriteRendererHandle",
        pinnedType: "SpriteRenderer",
    },
    "animation-manager": {
        cppType: "bbl::PropertyAnimationManager",
        pinnedType: "AnimationManager",
    },
    "sprite-animation-manager": {
        cppType: "bbl::SpriteAnimationManagerHandle",
        pinnedType: "SpriteAnimationManager",
    },
    surface: { cppType: "bbl::Surface", pinnedType: "SurfaceContext" },
    "gpu-picker": { cppType: "bbl::GpuPickerHandle", pinnedType: "GpuPicker" },
    "navigation-crowd": {
        cppType: "bbl::pal::NavCrowdHandle",
        pinnedType: "NavCrowd",
    },
    "axis-drag-gizmo": {
        cppType: "bbl::EditGizmoHandle",
        pinnedType: "AxisDragGizmo",
    },
    "axis-scale-gizmo": {
        cppType: "bbl::EditGizmoHandle",
        pinnedType: "AxisScaleGizmo",
    },
    "plane-drag-gizmo": {
        cppType: "bbl::EditGizmoHandle",
        pinnedType: "PlaneDragGizmo",
    },
    "plane-rotation-gizmo": {
        cppType: "bbl::EditGizmoHandle",
        pinnedType: "PlaneRotationGizmo",
    },
    "position-gizmo": {
        cppType: "bbl::CompositeGizmoHandle",
        pinnedType: "PositionGizmo",
    },
    "rotation-gizmo": {
        cppType: "bbl::CompositeGizmoHandle",
        pinnedType: "RotationGizmo",
    },
    "scale-gizmo": {
        cppType: "bbl::CompositeGizmoHandle",
        pinnedType: "ScaleGizmo",
    },
    "bounding-box-gizmo": {
        cppType: "bbl::BoundingBoxGizmoHandle",
        pinnedType: "BoundingBoxGizmo",
    },
    "camera-gizmo": {
        cppType: "bbl::CameraGizmoHandle",
        pinnedType: "CameraGizmo",
    },
    "light-gizmo": {
        cppType: "bbl::LightGizmoHandle",
        pinnedType: "LightGizmo",
    },
    "effect-renderer": {
        cppType: "bbl::EffectRendererHandle",
        pinnedType: "EffectRenderer",
    },
    // A local-cubemap probe set: the packet its creation loaded.
    "pbr-local-probe-set": {
        cppType: "std::shared_ptr<bbl::LocalCubemapRecord>",
        pinnedType: "PbrLocalEnvironmentProbeSet",
    },
    // A frame-graph context as the IR holds it, which its engine owns
    // (`bbl::ir::held_frame_graph_context`): the program's locals end with
    // its main. The entry compiler's `frame-graph-context` value is the
    // context itself, in the scope its program runs in.
    "frame-graph-context-handle": {
        cppType: "std::shared_ptr<bbl::FrameGraphContext>",
        pinnedType: "FrameGraphContext",
    },
    "asset-root": { cppType: "bbl::AssetHandle" },
    "frame-graph": { cppType: "bbl::Scene", pinnedType: "FrameGraph" },
} as const satisfies Record<
    string,
    { readonly cppType: string; readonly pinnedType?: string }
>;

/** A resource value's kind (`resourceValues`). */
export type ResourceKind = keyof typeof resourceValues;

export function isResourceKind(kind: string): kind is ResourceKind {
    return Object.hasOwn(resourceValues, kind);
}

export function resourceValueCppType(kind: string): string | undefined {
    return isResourceKind(kind) ? resourceValues[kind].cppType : undefined;
}

/** An engine object a value holds natively: a handle or a resource value. */
export type EngineObjectKind = HandleKind | ResourceKind;

export function isEngineObjectKind(kind: string): kind is EngineObjectKind {
    return isHandleKind(kind) || isResourceKind(kind);
}

/** The handles a scene node's (`bbl::SceneNodeHandle`, runtime.hpp) unites. */
export const SCENE_NODE_HANDLES: readonly EngineObjectKind[] = [
    "mesh",
    "transform-node",
    "asset-root",
];

/** The native type a value of an engine object kind is held as. */
export function engineObjectCppType(kind: EngineObjectKind): string {
    return isResourceKind(kind)
        ? resourceValues[kind].cppType
        : handleCppType(kind);
}

/** The resource kind whose values the pinned type `name` declares, if any. */
export function pinnedResourceKind(name: string): ResourceKind | undefined {
    for (const [kind, value] of Object.entries(resourceValues))
        if (
            "pinnedType" in value &&
            value.pinnedType === name &&
            isResourceKind(kind)
        )
            return kind;
    return undefined;
}
