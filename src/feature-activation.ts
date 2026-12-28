// The per-scene activation inventory behind
// `generated/<scene>/upstream/feature-activation.json`.
//
// Generation activates native code through six distinct mechanisms: the
// scene's own runtime-feature list, the asset-specialized capability
// defines, the image codecs, the emit options handed to the upstream
// lowerer, variant composition, and the generation-time refusals. Each
// mechanism's authority already exists somewhere (`features.cmake`,
// `render_capabilities.hpp`, `UpstreamEmitOptions`, the composed
// variants, `specializeGltf`); this table is the one place a developer
// or a drift audit sees every unit at once: whether it is active for
// THIS scene, the concrete reason, which pinned module or predicate it
// mirrors, and what consumes it.
//
// Two disciplines keep the table honest rather than a parallel
// re-derivation:
//
// - Rows are built from the values generation actually used. A
//   capability an asset and a scene call can both turn on is recorded
//   from the activation plan, with the reasons the plan decided it from
//   (`asset-feature-join.ts`). A row that reads a second view of the
//   same output -- the composed variants against the emitted arms --
//   derives its reason from that view, and a disagreement with the
//   emitted value fails generation loudly, the same way the
//   generated-source table does.
// - `upstreamProvenance` is the drift detector's other half. Every unit
//   in the current inventory maps to a pinned module/predicate or to a
//   documented `native-architecture:` divergence; a row that resolves to
//   "none" (an unmapped unit) is asserted against by the test suite, so
//   a new activation unit cannot land without naming what it mirrors.
import type { AssetSpecializationFeatures } from "./asset-specializer.js";
import {
    backgroundFactories,
    imageSkyboxLoader,
} from "./pinned-background-factories.js";
import type { Activation, ActivationPlan } from "./asset-feature-join.js";
import type { Feature } from "./compiler/types.js";
import { nodeShadowInputs, shadowCapabilities } from "./shadow-capabilities.js";
import { composedMaterialCapabilities } from "./composed-material-capabilities.js";
import { featureMacrosOf } from "./feature-macros.js";
import { refuseGeneration } from "./generation-refusal.js";
import { imageCodecs } from "./image-codec-manifest.js";
import {
    nodeGeometryVariants,
    nodeVariantsUseMorphStorage,
} from "./pinned-node-material-cpp.js";
import type { UpstreamEmitOptions } from "./upstream-lower.js";

/** Where the inventory is written, beside the other upstream artifacts. */
export const featureActivationPath = "upstream/feature-activation.json";

type FeatureActivationMechanism =
    | "runtime-feature"
    | "capability"
    | "codec"
    | "emit-option"
    | "composition"
    | "generation-refusal";

/**
 * What reads an activation unit. The vocabulary is closed so consumers
 * stay greppable: `features.cmake` (BBLITE_RUNTIME_FEATURES and the
 * source lists), the `bblite/features/` macro headers (`feature-macros.ts`),
 * the two generated capability headers, the three family
 * headers that carry the code a capability define gates (the
 * post-process, Standard variant and render-plan headers), the
 * character-controller header the physics lowerer specializes, the
 * composed pinned variant set
 * ("variant table"), the generated loader's lowering flags, the renderer
 * plan/shader lowering options, the vcpkg codec manifest features, the
 * per-scene `fidelity.json` adaptations, the generation-time gates that
 * refuse instead of emitting, and "inventory" for a feature nothing
 * beyond the manifest and this table reads -- its code is emitted by the
 * compiler where it is reached, and no build rule tests the name.
 */
type FeatureActivationConsumer =
    | "features.cmake"
    | "feature macros"
    | "render_capabilities.hpp"
    | "material_texture_slots.hpp"
    | "frame_graph_post_process.hpp"
    | "standard_variants.hpp"
    | "renderer_plan.hpp"
    | "character_controller.hpp"
    | "variant table"
    | "deployed shaders"
    | "loader flag"
    | "renderer plan"
    | "vcpkg manifest"
    | "fidelity.json"
    | "generation gate"
    | "inventory";

export interface FeatureActivationRow {
    name: string;
    mechanism: FeatureActivationMechanism;
    active: boolean;
    /** The concrete reason for THIS scene, or why the unit stayed off. */
    activatedBy: string;
    /**
     * The pinned module/predicate the unit mirrors, or
     * `native-architecture: <reason>` for a documented deliberate
     * divergence. "none" marks an unmapped unit — the drift-detector
     * state the tests assert never ships.
     */
    upstreamProvenance: string;
    consumers: string[];
}

export interface FeatureActivationInputs {
    /** The final manifest feature list, after the asset join. */
    features: readonly string[];
    /**
     * feature -> "file:line" of the first scene-source call site that
     * reached it, from the manifest's `featureSites` record. Optional:
     * a caller without recorded sites keeps the generic scene-source
     * reason. Features the asset join added carry no entry and are
     * attributed to their asset instead.
     */
    featureSites?: Readonly<Record<string, string>>;
    /** feature -> asset output for every feature the asset join added. */
    assetJoinedFeatures: ReadonlyMap<string, string>;
    /** The asset specializer's per-scene summary. */
    specialization: AssetSpecializationFeatures;
    /** The capabilities a scene call and an asset can both turn on. */
    activation: ActivationPlan;
    /** The exact options handed to `emitUpstreamGenerated`. */
    emit: UpstreamEmitOptions;
    /** Codecs reached by packaged assets; capture is a build option. */
    imageCodecs: readonly string[];
    /** The glTF asset outputs the generation-time refusals checked. */
    gltfAssetNames: readonly string[];
    /**
     * The frozen pinned MAX_LIGHTS the max-lights refusal checked
     * against, read from the pin's own `src/light/types.ts` by the
     * upstream lowerer. Optional: a caller without the value keeps the
     * count-only wording.
     */
    pinnedMaxLights?: number;
    /**
     * The variant-key interleave inputs: for each scene-code mesh / PBR
     * material in creation order, how many glTF assets had loaded when it
     * was created, against the scene's glTF asset total. The runtime keys the
     * variant table by creation-order handle, so the compose layer uses these
     * counts to reproduce interleaving and the rows record which path ran.
     * Optional: the rows are emitted only when the caller records the
     * counts.
     */
    interleave?: {
        sceneMeshGltfAssetsBefore: readonly number[];
        scenePbrMaterialGltfAssetsBefore: readonly number[];
        gltfAssetCount: number;
    };
    composition: {
        /** The single-light kinds the composed scene arms cover. */
        lightKinds: readonly string[];
        /** The upstream loader/runtime tone-mapping states composed. */
        toneMappingStates: readonly boolean[];
        /** Whether scene code can assign the tone-mapping state at runtime. */
        mutableToneMappingEnabled: boolean;
    };
}

interface RuntimeFeatureEntry {
    provenance: string;
    consumers: readonly FeatureActivationConsumer[];
    /**
     * Reaching the feature needs an application realm (its scheduler, Window
     * host or owned engines): a strict-entry compile replays as one. An
     * implied reach from `except` does not.
     */
    applicationRealm?: true | { readonly except: Feature };
}

const CMAKE: readonly FeatureActivationConsumer[] = ["features.cmake"];
/**
 * A feature listed in `features.cmake` that no CMake rule, translation
 * unit, generated source, define or compose/emit option tests: the code it
 * reaches is emitted by the compiler at the reach site, and the name's only
 * reader past the manifest is this inventory.
 */
const INVENTORY: readonly FeatureActivationConsumer[] = ["inventory"];

/**
 * Every runtime feature the compiler can reach, in the order
 * `featureSources` declares them (compiler.ts), with the pinned module
 * each one mirrors. `Record<Feature, …>` makes completeness a compile
 * error: a new `Feature` union member cannot land without a row here.
 */
const runtimeFeatureTable: Record<Feature, RuntimeFeatureEntry> = {
    "text:data": {
        provenance: "src/text/default-text-data.ts#createDefaultTextData",
        consumers: CMAKE,
    },
    "text:layout": {
        provenance:
            "src/text/layout.ts#layoutText + src/text/default-text-data.ts#updateDefaultTextData",
        consumers: CMAKE,
    },
    "text:renderable": {
        provenance:
            "src/text/text-renderable.ts#createTextRenderable + addTextRenderableToScene",
        consumers: CMAKE,
    },
    "renderer:text": {
        provenance:
            "src/text/text-renderer.ts#createTextRenderer + registerTextRenderer",
        consumers: CMAKE,
    },
    "renderer:external-renderables": {
        provenance:
            "src/frame-graph/render-task-base.ts#_buildBindings + " +
            "#prepareRenderTaskPass + #executePassBody + " +
            "src/render/draw-update-batches.ts (a scene pass's lowered renderables)",
        consumers: CMAKE,
    },
    "text:weight": {
        provenance: "src/text/set-font-weight-offset.ts#setFontWeightOffset",
        consumers: CMAKE,
    },
    "animation:gltf-groups": {
        provenance:
            "src/animation/animation-group.ts (playAnimation, pauseAnimation, " +
            "stopAnimation, goToFrame) + src/loader-gltf/gltf-feature-animations.ts",
        consumers: CMAKE,
    },
    "animation:property": {
        provenance: "src/animation/property-animation.ts",
        consumers: CMAKE,
    },
    "animation:property-blending": {
        provenance:
            "src/animation/weighted-pointer-mixer.ts " +
            "(enablePropertyAnimationBlending installs the manager's " +
            "animation-group category handler) + " +
            "src/animation/animation-weight.ts (setAnimationWeight)",
        consumers: CMAKE,
    },
    "animation:weight-fades": {
        provenance:
            "src/animation/animation-weight-fade.ts " +
            "(crossFadeAnimationGroups schedules mixer-neutral weight " +
            "jobs in the manager's composable pre-update hook)",
        consumers: CMAKE,
    },
    "animation:managed-groups": {
        provenance:
            "src/animation/animation-group-task.ts (addAnimationGroups " +
            "attaches a loaded file's clips to a scene-owned manager) + " +
            "src/animation/animation-manager.ts (updateAnimationManager)",
        consumers: CMAKE,
    },
    "animation:gltf-blending": {
        provenance:
            "src/animation/weighted-gltf-mixer.ts " +
            "(enableAnimationBlending installs the weighted skeleton " +
            "mixer as the manager's animation-group category handler)",
        consumers: CMAKE,
    },
    "animation:gltf-additive": {
        provenance:
            "src/animation/weighted-gltf-mixer.ts " +
            "(setAnimationAdditive marks a group additive with its " +
            "reference time and enables blending on the owning manager; " +
            "accumulateAdditiveGroup adds each channel's weighted " +
            "difference from the reference-time sample, rotations as " +
            "reference^-1 * sample onto the base before the weighted " +
            "slerp)",
        consumers: CMAKE,
    },
    "animation:gltf-group-time": {
        provenance:
            "src/animation/animation-group.ts (AnimationGroup." +
            "currentTime is a public mutable field; the direct write " +
            "takes the loader's set_clip_time writer route, and whoever " +
            "drives the group applies the pose on its next tick)",
        consumers: CMAKE,
    },
    "animation:gltf-group-speed": {
        provenance:
            "src/animation/animation-group.ts (AnimationGroup." +
            "speedRatio is a public mutable field that " +
            "syncControllerFromGroup pushes onto the controller, whose " +
            "tick advances time += (deltaMs / 1000) * speedRatio)",
        consumers: CMAKE,
    },
    "animation:gltf-group-mask": {
        provenance:
            "src/animation/animation-group-mask.ts " +
            "(createAnimationGroupMask + animationGroupMaskRetainsTarget) " +
            "+ src/skeleton/skeleton-updater.ts (the controller skips a " +
            "masked node's channels, so it keeps its rest-pose TRS)",
        consumers: CMAKE,
    },
    core: {
        provenance:
            "src/engine/engine.ts + src/scene/scene-core.ts " +
            "(lowered engine and scene core; every scene reaches it)",
        consumers: CMAKE,
    },
    "backend:sdl": {
        provenance:
            "native-architecture: the SDL platform layer (pal_sdl.cpp); " +
            "upstream targets the browser and has no platform abstraction",
        consumers: CMAKE,
    },
    "engine:gpu-retirement": {
        provenance: "src/engine/gpu-resource-retirement.ts",
        consumers: CMAKE,
        applicationRealm: { except: "mesh:thin-instances" },
    },
    "engine:gpu-task-timing": {
        provenance:
            "src/engine/gpu-task-timing.ts + src/engine/gpu-task-timer.ts",
        consumers: CMAKE,
    },
    "engine:screenshot": {
        provenance:
            "src/engine/screenshot.ts#captureScreenshot + " +
            "src/engine/screenshot-readback.ts",
        consumers: CMAKE,
    },
    "engine:dispose": {
        provenance: "src/engine/engine-dispose.ts",
        consumers: CMAKE,
    },
    "compute:storage-texture": {
        provenance:
            "src/resource/compute-storage-texture.ts + src/resource/compute-storage-texture-view.ts",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "compute:texture-mipmaps": {
        provenance: "src/compute/compute-storage-texture-mipmaps.ts",
        consumers: CMAKE,
    },
    "compute:storage-buffer": {
        provenance: "src/resource/storage-buffer.ts",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "compute:storage-readback": {
        provenance: "src/resource/storage-buffer.ts#readStorageBuffer",
        consumers: CMAKE,
    },
    "compute:binding-decl": {
        provenance: "src/compute/compute-binding.ts",
        consumers: CMAKE,
    },
    "compute:shader": {
        provenance: "src/compute/compute-shader.ts",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "compute:dispatch": {
        provenance:
            "src/compute/compute-dispatch.ts + src/compute/compute-dynamic-offset.ts",
        consumers: CMAKE,
    },
    "compute:bindings": {
        provenance:
            "src/compute/compute-bindings.ts + src/compute/compute-buffer-binding.ts",
        consumers: CMAKE,
    },
    "compute:one-shot": {
        provenance: "src/compute/compute-one-shot.ts",
        consumers: CMAKE,
    },
    "engine:frame-post-submit": {
        provenance: "src/engine/frame-post-submit.ts",
        consumers: CMAKE,
    },
    "compute:task": {
        provenance: "src/compute/compute-task.ts",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "compute:task-execution": {
        provenance:
            "src/compute/compute-task.ts + src/frame-graph/compute-pass.ts",
        consumers: CMAKE,
    },
    "compute:frame-graph": {
        provenance:
            "src/frame-graph/frame-graph.ts + src/frame-graph/frame-graph-actions.ts",
        consumers: CMAKE,
    },
    "compute:uniform-buffer": {
        provenance: "src/compute/compute-uniform-buffer.ts",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "compute:uniform-arena": {
        provenance: "src/compute/compute-uniform-arena.ts",
        consumers: CMAKE,
    },
    "compute:uniform-writer": {
        provenance: "src/compute/compute-uniform-writer.ts",
        consumers: CMAKE,
    },
    "compute:uniform-layout": {
        provenance:
            "src/compute/compute-uniform-writer.ts#createComputeUniformLayout",
        consumers: INVENTORY,
    },
    "engine:webgpu-device": {
        provenance:
            "src/engine/engine.ts#createEngine (engine._device over the WebGPU subset)",
        consumers: CMAKE,
    },
    "engine:device-recovery": {
        provenance:
            "src/engine/device-lost-recovery.ts + src/engine/device-lost-scene-recovery.ts; native device and scene-resource reconstruction",
        consumers: CMAKE,
    },
    "input:dom": {
        provenance:
            "DOM event target/phase dispatch; native-architecture: owned input packets and realm-local listeners",
        consumers: CMAKE,
    },
    "input:gamepad": {
        provenance:
            "browser navigator.getGamepads + Gamepad standard mapping; " +
            "native-architecture: SDL3 gamepad device events and state in pal_sdl.cpp",
        consumers: CMAKE,
    },
    "camera:arc-rotate": {
        provenance:
            "src/camera/arc-rotate.ts + src/camera/arc-rotate-controls.ts",
        consumers: CMAKE,
    },
    "camera:default": {
        provenance: "src/scene/scene-camera.ts (default framing)",
        consumers: CMAKE,
    },
    "camera:configurable-free": {
        provenance: "src/camera/configurable-free-camera-controls.ts",
        consumers: CMAKE,
    },
    "camera:free": {
        provenance:
            "src/camera/free-camera.ts + src/camera/free-camera-controls.ts",
        consumers: CMAKE,
    },
    "camera:geospatial": {
        provenance:
            "src/camera/geospatial-camera.ts + src/camera/geospatial-limits.ts" +
            " + src/camera/geospatial-camera-controls.ts",
        consumers: CMAKE,
    },
    "camera:orthographic": {
        provenance: "src/camera/orthographic.ts",
        consumers: CMAKE,
    },
    "camera:world-matrix-version": {
        provenance:
            "src/scene/world-matrix-state.ts (camera worldMatrixVersion)",
        consumers: CMAKE,
    },
    "camera:view-projection": {
        provenance:
            "src/camera/camera.ts (getViewMatrix, getProjectionMatrix, getViewProjectionMatrix)",
        consumers: CMAKE,
    },
    "environment:ibl": {
        provenance:
            "src/material/pbr/fragments/ibl-fragment.ts (the scene " +
            "environment turns IBL on); asset-joined " +
            "via EXT_lights_image_based " +
            "(src/loader-gltf/gltf-ext-lights-image-based.ts)",
        consumers: ["features.cmake", "variant table"],
    },
    "environment:env": {
        provenance: "src/loader-env/load-env.ts + src/loader-env/env-parse.ts",
        consumers: CMAKE,
    },
    "environment:sky-atmosphere": {
        provenance:
            "src/loader-env/procedural-sky-environment.ts (atmosphere and irradiance)",
        consumers: CMAKE,
    },
    "light:parameters": {
        provenance:
            "src/light/set-light-intensity.ts + src/light/set-light-diffuse-color.ts",
        consumers: CMAKE,
    },
    "environment:procedural-sky": {
        provenance:
            "src/loader-env/procedural-sky-environment.ts (load and update)",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "environment:hdr": {
        provenance:
            "src/loader-hdr/load-hdr.ts (+ hdr-parser.ts, " +
            "hdr-ibl-pipeline.ts executed at generation)",
        consumers: CMAKE,
    },
    "environment:dds": {
        provenance: "src/loader-env/load-dds-env.ts",
        consumers: CMAKE,
    },
    "background:ground": {
        provenance: backgroundFactories.ground.modulePath,
        consumers: CMAKE,
    },
    "background:dds-environment": {
        provenance: "src/material/pbr/background-dds-environment.ts",
        consumers: CMAKE,
    },
    "background:skybox": {
        provenance: backgroundFactories.ddsSkybox.modulePath,
        consumers: CMAKE,
    },
    "background:image-skybox": {
        provenance:
            `${imageSkyboxLoader.modulePath} + ` +
            "src/loader-skybox/skybox-renderable.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "background:solid-skybox": {
        provenance: backgroundFactories.solidSkybox.modulePath,
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "light:hemispheric": {
        provenance: "src/light/hemispheric.ts",
        consumers: ["features.cmake", "variant table"],
    },
    "light:directional": {
        provenance:
            "src/light/directional-light.ts; asset-joined via " +
            "KHR_lights_punctual " +
            "(src/loader-gltf/gltf-feature-lights-punctual.ts)",
        consumers: ["features.cmake", "variant table"],
    },
    "light:point": {
        provenance:
            "src/light/point-light.ts; asset-joined via " +
            "KHR_lights_punctual " +
            "(src/loader-gltf/gltf-feature-lights-punctual.ts) or a " +
            ".babylon document's point lights " +
            "(src/loader-babylon/load-babylon.ts)",
        consumers: ["features.cmake", "variant table"],
    },
    "light:spot": {
        provenance:
            "src/light/spot-light.ts; asset-joined via " +
            "KHR_lights_punctual " +
            "(src/loader-gltf/gltf-feature-lights-punctual.ts)",
        consumers: ["features.cmake", "variant table"],
    },
    "light:included-meshes": {
        provenance:
            "src/light/types.ts LightBase.includedOnlyMeshIds, read by " +
            "src/render/mesh-light-selection.ts lightAffectsMesh; the id it joins on is " +
            "src/mesh/mesh.ts Mesh.id",
        consumers: ["features.cmake", "variant table"],
    },
    "light:clustered": {
        provenance:
            "src/light/clustered.ts, with the spot arm behind " +
            "src/light/clustered-spot-support.ts",
        consumers: ["features.cmake", "variant table"],
    },
    "light:rect-area": {
        provenance:
            "src/light/rect-area-light.ts#createRectAreaLight, its " +
            "_writeLightUbo and the _validateLighting buildScene runs",
        consumers: ["features.cmake", "variant table"],
    },
    "light:rect-area-lighting": {
        provenance:
            "src/light/enable-rect-area-lights.ts#enableRectAreaLights: " +
            "rectAreaPbrExt and rectAreaStdExt " +
            "(src/material/{pbr,standard}/fragments/rect-area-light-fragment.ts), " +
            "the area single/multi light sources and the LTC tables " +
            "(src/light/area-light-ltc.ts#decodeAreaLightLtc)",
        consumers: [
            "features.cmake",
            "render_capabilities.hpp",
            "variant table",
        ],
    },
    "light:hierarchy": {
        provenance:
            "src/light/light-base.ts#createLightBase: a light's SceneNode " +
            "parent and rotationQuaternion, and a node parented to a light " +
            "(src/scene/world-matrix-state.ts)",
        consumers: CMAKE,
    },
    "light:rect-area-emission": {
        provenance:
            "src/light/process-area-light-texture.ts#processAreaLightTexture " +
            "and the textured scene snapshot it installs " +
            "(src/light/area-light-emission.ts#prepareAreaLightEmission, " +
            "src/light/area-light-emission-setup.ts)",
        consumers: [
            "features.cmake",
            "render_capabilities.hpp",
            "variant table",
        ],
    },
    "export:gltf": {
        provenance: "src/export-gltf/export-gltf.ts",
        consumers: CMAKE,
    },
    "loader:babylon": {
        provenance: "src/loader-babylon/load-babylon.ts",
        consumers: CMAKE,
    },
    "loader:gltf": {
        provenance:
            "src/loader-gltf/load-gltf.ts + " +
            "src/loader-gltf/gltf-glb-parser.ts",
        consumers: CMAKE,
    },
    "loader:gltf-runtime": {
        provenance:
            "src/loader-gltf/load-gltf.ts#loadGltf (runtime Blob/ArrayBuffer)",
        consumers: CMAKE,
    },
    "loader:gltf-variants": {
        provenance:
            "src/loader-gltf/material-variants.ts#selectVariant + " +
            "src/loader-gltf/gltf-feature-variants.ts",
        // The selected variant reaches the loader flag and the variant
        // table through the asset record's `selectedVariant`, not through
        // this name.
        consumers: INVENTORY,
    },
    "loader:gltf-cameras": {
        provenance:
            "src/loader-gltf/gltf-feature-camera.ts#enableGltfCameras + " +
            "src/loader-gltf/gltf-feature-camera.ts#applyAsset",
        consumers: ["features.cmake", "loader flag"],
    },
    "loader:gltf-bone-control": {
        provenance:
            "src/skeleton/bone-control.ts#enableBoneControl + " +
            "src/skeleton/bone-control.ts#buildSkeletons + " +
            "src/skeleton/skeleton-pose.ts",
        consumers: ["features.cmake", "loader flag"],
    },
    "loader:gltf-cpu-tangents": {
        provenance:
            "src/loader-gltf/gltf-feature-cpu-tangents.ts#enableGltfCpuTangents",
        consumers: ["features.cmake", "loader flag"],
    },
    "loader:splat": {
        provenance:
            "src/loader-splat/load-splat.ts#loadSplat + " +
            "src/loader-splat/load-splat.ts#attachParsedSplat + " +
            "src/loader-gltf/gltf-feature-gaussian-splatting.ts + " +
            "src/loader-splat/splat-data.ts#buildSplatGeometry + " +
            "src/loader-splat/splat-sort-core.ts + " +
            "src/mesh/GaussianSplatting/gaussian-splatting-pipeline.ts",
        consumers: ["features.cmake", "deployed shaders"],
    },
    "loader:splat-bake": {
        provenance:
            "src/mesh/GaussianSplatting/gaussian-splatting-bake.ts" +
            "#bakeCurrentTransformIntoVertices",
        consumers: CMAKE,
    },
    "loader:splat-data": {
        provenance:
            "src/mesh/GaussianSplatting/gaussian-splatting-mesh.ts" +
            "#createGaussianSplattingMesh (splatsData getter + updateData)",
        consumers: CMAKE,
    },
    "loader:splat-sog": {
        provenance:
            "src/loader-splat/load-sog.ts#loadSOG + " +
            "src/loader-splat/zip-parser.ts#unzipBuffer",
        consumers: INVENTORY,
    },
    "loader:splat-spz": {
        provenance: "src/loader-splat/load-spz.ts#loadSPZ",
        consumers: INVENTORY,
    },
    "loader:splat-stream": {
        provenance:
            "src/loader-splat-stream/load-gaussian-splat-stream.ts" +
            "#loadGaussianSplatStream + #attachGaussianSplatStream + " +
            "src/loader-splat-stream/splat-stream-gpu.ts + " +
            "src/loader-splat-stream/splat-stream-material.ts + " +
            "src/collision/splat-voxel-collision.ts",
        consumers: ["features.cmake", "deployed shaders"],
        applicationRealm: true,
    },
    "loader:mesh-lod": {
        provenance:
            "src/mesh-lod/mesh-lod.ts#loadMeshLoD + src/mesh-lod/mesh-lod-runtime.ts + " +
            "src/mesh-lod/mesh-lod-range-source.ts + src/mesh-lod/mesh-lod-scheduler.ts + " +
            "the synchronous core (mesh-lod-records.ts)",
        consumers: ["features.cmake"],
        applicationRealm: true,
    },
    "loader:splat-sh": {
        provenance:
            "src/loader-splat/splat-ply-compressed.ts" +
            "#convertCompressedPlyToParsedSplat + " +
            "src/loader-splat/load-splat.ts#attachParsedSplat (the " +
            "parsed.shDegree arm) + " +
            "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts",
        consumers: [
            "features.cmake",
            "render_capabilities.hpp",
            "deployed shaders",
        ],
    },
    "material:pbr": {
        provenance: "src/material/pbr/pbr-material.ts",
        consumers: CMAKE,
    },
    "material:source-texture-read": {
        provenance:
            "src/material/pbr/pbr-material.ts#createPbrMaterial + " +
            "src/material/standard/standard-material.ts#diffuseTexture + src/loader-gltf/load-gltf.ts#uploadMeshes",
        consumers: ["loader flag", "generation gate"],
    },
    "material:clearcoat": {
        provenance: "src/material/pbr/set-clearcoat.ts",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:sheen": {
        provenance: "src/material/pbr/set-sheen.ts",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:sheen-albedo-scaling": {
        provenance:
            "src/material/pbr/set-sheen.ts (the albedo-scaling arm; the " +
            "two pinned sheen models compose distinct fragments)",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:clearcoat-f0-remap": {
        provenance:
            "src/material/pbr/set-clearcoat.ts (useF0Remap; " +
            "src/loader-gltf/gltf-ext-clearcoat.ts is the single pinned " +
            "caller passing false)",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:pbr-gamma-albedo": {
        provenance:
            "src/material/pbr/set-gamma-albedo.ts (the ext contributes one " +
            "feature bit and the base template's sRGB decode block; no " +
            "fragment slot, UBO field or binding of its own)",
        // The arm rides the composed variant through the material's own
        // stamp, not through this name.
        consumers: INVENTORY,
    },
    "material:pbr-alpha-cutoff": {
        provenance:
            "src/material/pbr/set-alpha-cutoff.ts (the stamp the alpha-test " +
            "extension's detect turns into PBR_HAS_ALPHA_TEST; the cutoff " +
            "itself is a UBO lane)",
        // The arm rides the composed variant through the material's own
        // stamp; the name selects the lowered setter in the PBR factory.
        consumers: ["generation gate"],
    },
    "material:iridescence": {
        provenance: "src/material/pbr/set-iridescence.ts",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:lightmap": {
        provenance:
            "src/material/pbr/enable-pbr-lightmap.ts (the opt-in that " +
            "imports and registers the fragment; the always-loaded PBR " +
            "core scans for no lightmapTexture at all)",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:bent-normal": {
        provenance:
            "src/material/pbr/fragments/bent-normal-fragment.ts " +
            "enableBentNormals (installs the bent-normal hooks on the IBL " +
            "extension)",
        // The arm and its texture slot are read off the composed variants;
        // composition refuses a bent normal texture written without it.
        consumers: ["generation gate"],
    },
    "material:local-cubemap": {
        provenance:
            "src/material/pbr/enable-pbr-local-cubemap.ts (executed validation, probe packing and setters)",
        consumers: [
            "features.cmake",
            "variant table",
            "render_capabilities.hpp",
            "fidelity.json",
        ],
    },
    "renderer:surface": {
        provenance:
            "src/engine/surface.ts createSurface; native-architecture: retained canvas presentation in one OS window",
        consumers: ["fidelity.json"],
    },
    "material:anisotropy": {
        provenance: "src/material/pbr/set-anisotropy.ts",
        // No capability define: the layer declares no binding and no texture
        // slot, so its whole arm rides the composed variant through the
        // material's own stamp.
        consumers: INVENTORY,
    },
    "material:metallic-reflectance": {
        provenance: "src/material/pbr/set-metallic-reflectance.ts",
        // The arm is read off the composed variants, never from this name.
        consumers: INVENTORY,
    },
    "material:tracking": {
        provenance: "src/material/tracking/pbr-tracking.ts",
        // Nothing is emitted for it, so the only consumer is the record of
        // what was dropped and why.
        consumers: CMAKE,
    },
    "material:emissive": {
        provenance: "src/material/pbr/set-emissive.ts",
        consumers: INVENTORY,
    },
    "material:no-color-view": {
        provenance: "src/material/pbr/no-color-view.ts",
        consumers: CMAKE,
    },
    "material:shader": {
        provenance: "src/material/shader/shader-material.ts",
        consumers: CMAKE,
    },
    "material:shader-uniform-ranges": {
        provenance: "src/material/shader/shader-uniform-range.ts",
        consumers: CMAKE,
    },
    "material:shader-declaration-lists": {
        provenance:
            "src/material/shader/shader-material.ts createShaderMaterial " +
            "(uniformDecls, samplerDecls, storageBufferDecls)",
        consumers: CMAKE,
    },
    "material:shader-uniform-creation-lanes": {
        provenance:
            "src/material/shader/shader-material.ts createShaderMaterial " +
            "(uniformDecls copies each declaration's defaultValue)",
        consumers: CMAKE,
    },
    "material:shader-slot-maps": {
        provenance:
            "src/material/shader/shader-material.ts createShaderMaterial " +
            "(_uniformValues, _textureSlots, _storageBufferSlots)",
        consumers: CMAKE,
    },
    // The composed fragments keep the alpha a blend state ignores: the
    // coverage mask reads it.
    "material:shader-alpha-to-coverage": {
        provenance: "src/render/alpha-to-coverage.ts#setAlphaToCoverage",
        consumers: CMAKE,
    },
    "material:shader-storage": {
        provenance:
            "src/material/shader/storage-buffer.ts + " +
            "src/material/shader/shader-material.ts storage bindings",
        // The storage bindings reach the renderer plan and the deployed
        // program through the compiled program record, not this name.
        consumers: INVENTORY,
    },
    "material:shader-external-texture": {
        provenance:
            "src/material/shader/shader-external-texture.ts + " +
            "src/texture/external-texture.ts",
        consumers: CMAKE,
    },
    "material:node": {
        provenance: "src/material/node/node-material.ts",
        consumers: ["features.cmake", "variant table"],
    },
    "material:node-inputs": {
        provenance:
            "src/material/node/node-material.ts inputs and texture slots",
        consumers: INVENTORY,
    },
    "material:standard": {
        provenance: "src/material/standard/create-standard-material.ts",
        consumers: CMAKE,
    },
    "material:standard-vertex-colors": {
        provenance:
            "src/material/standard/fragments/std-vertex-color-fragment.ts",
        consumers: CMAKE,
    },
    "material:standard-skeleton": {
        provenance:
            "src/material/standard/enable-standard-mesh-features.ts enableStandardSkeleton",
        consumers: ["variant table"],
    },
    "material:standard-uv-offset": {
        provenance:
            "src/material/standard/enable-standard-mesh-features.ts enableStandardUvOffset",
        consumers: ["variant table"],
    },
    "mesh:vertex-alpha": {
        provenance:
            "src/material/standard/standard-renderable.ts rebuildSingle",
        consumers: ["variant table", "renderer plan"],
    },
    "mesh:box": {
        provenance: "src/mesh/create-box.ts",
        consumers: CMAKE,
    },
    "mesh:csg": {
        provenance: "src/mesh/csg.ts",
        consumers: CMAKE,
    },
    "mesh:csg2": {
        provenance: "src/mesh/csg2.ts (pinned Manifold WASM)",
        consumers: CMAKE,
    },
    "mesh:from-data": {
        provenance: "src/mesh/mesh-factories.ts",
        consumers: CMAKE,
    },
    "mesh:resize-geometry": {
        provenance:
            "src/mesh/mesh-factories.ts (resizeMeshGeometry, resizeSharedMeshGeometry)",
        consumers: CMAKE,
    },
    "mesh:render-bundle-invalidation": {
        provenance: "src/mesh/mesh-factories.ts (invalidateRenderBundles)",
        consumers: CMAKE,
    },
    "mesh:update-attributes": {
        provenance:
            "src/mesh/mesh-factories.ts (updateMeshPositions, updateMeshUvs, updateMeshNormals, updateMeshColors, updateMeshTangents, updateMeshUv2)",
        consumers: CMAKE,
    },
    "mesh:dispose-gpu": {
        provenance: "src/mesh/mesh-dispose.ts disposeMeshGpu",
        consumers: CMAKE,
    },
    "mesh:update-geometry": {
        provenance:
            "src/mesh/mesh-factories.ts (updateMeshGeometry, updateMeshGeometryCapacity)",
        consumers: CMAKE,
    },
    "mesh:ground": {
        provenance: "src/mesh/create-ground.ts",
        consumers: CMAKE,
    },
    "mesh:ground-heightmap": {
        provenance: "src/mesh/create-ground.ts",
        consumers: CMAKE,
    },
    "mesh:lines": {
        provenance: "src/mesh/create-line-system.ts",
        consumers: CMAKE,
    },
    "mesh:morph-targets": {
        provenance: "src/morph/create-morph-targets.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:mirrored": {
        provenance: "src/mesh/enable-mirrored-meshes.ts",
        consumers: CMAKE,
    },
    "mesh:world-matrix-provider": {
        provenance: "src/scene/world-matrix-state.ts#pollForeignParent",
        consumers: CMAKE,
    },
    "mesh:transform-node": {
        provenance: "src/scene/transform-node.ts",
        consumers: CMAKE,
    },
    "mesh:plane": {
        provenance: "src/mesh/create-plane.ts",
        consumers: CMAKE,
    },
    "mesh:sphere": {
        provenance: "src/mesh/create-sphere.ts",
        consumers: CMAKE,
    },
    "mesh:thin-instances": {
        provenance: "src/mesh/thin-instance.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:thin-instance-colors": {
        provenance: "src/mesh/thin-instance.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:thin-instances-dynamic": {
        provenance: "src/mesh/thin-instance.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:thin-instance-gpu-culling": {
        provenance: "src/mesh/thin-instance.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:cylinder": {
        provenance: "src/mesh/create-cylinder.ts",
        consumers: CMAKE,
    },
    "mesh:capsule": {
        provenance: "src/mesh/create-capsule.ts",
        consumers: CMAKE,
    },
    "mesh:extrude": {
        provenance: "src/mesh/create-extrude.ts",
        consumers: CMAKE,
    },
    "mesh:polyhedron": {
        provenance: "src/mesh/create-polyhedron.ts",
        consumers: CMAKE,
    },
    "mesh:ribbon": {
        provenance: "src/mesh/create-ribbon.ts",
        consumers: CMAKE,
    },
    "mesh:disc": {
        provenance: "src/mesh/create-disc.ts",
        consumers: CMAKE,
    },
    "mesh:torus": {
        provenance: "src/mesh/create-torus.ts",
        consumers: CMAKE,
    },
    "mesh:torus-knot": {
        provenance: "src/mesh/create-torus-knot.ts",
        consumers: CMAKE,
    },
    "mesh:parenting": {
        provenance: "src/scene/set-parent.ts",
        consumers: CMAKE,
    },
    "mesh:clone": {
        provenance:
            "src/scene/transform-node.ts#cloneMeshNode; src/mesh/mesh.ts#initMeshTransform",
        consumers: INVENTORY,
    },
    "mesh:geometry-access": {
        provenance: "src/mesh/mesh.ts retained CPU geometry + worldMatrix",
        consumers: CMAKE,
    },
    "mesh:opacity": {
        provenance: "src/mesh/opacity/mesh-opacity.ts",
        consumers: ["features.cmake", "feature macros"],
    },
    "mesh:visible": {
        provenance: "src/scene/scene-node.ts",
        consumers: CMAKE,
    },
    "mesh:pickable": {
        provenance: "src/mesh/mesh.ts",
        consumers: INVENTORY,
    },
    "mesh:vat": {
        provenance: "src/vat/vat-baker.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:vat-instances": {
        provenance: "src/vat/vat-baker.ts (setInstances)",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "mesh:deformed-position": {
        provenance:
            "src/picking/deformed-vertex.ts computeDeformedPositionToRef",
        consumers: CMAKE,
    },
    "mesh:vat-time": {
        provenance: "src/vat/vat-baker.ts setVatTime",
        consumers: CMAKE,
    },
    "mesh:vat-instance-storage": {
        provenance: "src/vat/vat-baker.ts setVatInstanceStorage",
        consumers: CMAKE,
    },
    "mesh:vat-prepared": {
        provenance: "src/vat/vat-baker.ts createVatBakeResults",
        consumers: CMAKE,
    },
    "mesh:skeleton": {
        provenance:
            "src/skeleton/create-skeleton.ts and " +
            "src/skeleton/update-skeleton-bone-matrices.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "math:vec3": {
        provenance:
            "src/math/normalize-vec3-tuple-or-up.ts + src/math/{add,subtract,cross,scale,dot,length,normalize}-vec3.ts",
        consumers: CMAKE,
    },
    "math:quaternion": {
        provenance: "src/math/quat-euler.ts",
        consumers: CMAKE,
    },
    "math:mat4-invert": {
        provenance: "src/math/invert-mat4.ts",
        consumers: CMAKE,
    },
    "math:mat4-create": {
        provenance:
            "src/math/compose-mat4.ts + src/math/create-identity-mat4.ts + src/math/create-translation-mat4.ts",
        consumers: CMAKE,
    },
    "math:look-direction": {
        provenance:
            "src/math/create-quat-from-look-direction-rh.ts + " +
            "src/math/create-quat-from-rotation-mat4.ts",
        consumers: CMAKE,
    },
    "picking:ray": {
        provenance: "src/picking/ray.ts",
        consumers: CMAKE,
    },
    "picking:gpu": {
        provenance: "src/picking/gpu-picker.ts",
        consumers: CMAKE,
    },
    "picking:detailed": {
        provenance: "src/picking/picking-detailed-pipeline.ts",
        consumers: CMAKE,
    },
    // The billboard contributor is the pin's own pay-for-use seam: a
    // module the picker dynamic-imports on the first pick, reached
    // through the pick source `addBillboardSystemToScene` registered. Its
    // shader is composed by that module's own builder, so the row names
    // both the pipeline module and the WGSL it deploys.
    "picking:billboard": {
        provenance: "src/picking/billboard-pick-pipeline.ts",
        consumers: CMAKE,
    },
    "scene:remove": {
        provenance: "src/scene/scene-remove.ts",
        consumers: INVENTORY,
    },
    "scene:node-transforms": {
        provenance: "src/scene/scene-node.ts + src/scene/transform-node.ts",
        consumers: CMAKE,
    },
    "scene:node-hierarchy": {
        provenance: "src/scene/scene-node.ts + src/scene/transform-node.ts",
        consumers: CMAKE,
    },
    // Overlay scenes and the registration that keeps each after its base.
    "scene:overlay": {
        provenance: "src/scene/overlay-scene.ts",
        consumers: CMAKE,
    },
    // The display-gizmo family. The layer is an overlay scene of its main
    // scene, and each gizmo adds its own generated builder over it.
    "gizmo:utility-layer": {
        provenance: "src/gizmo/utility-layer.ts",
        consumers: CMAKE,
    },
    // Each display gizmo's factories, geometry and record vector, emitted
    // and compiled only for a scene that builds that gizmo.
    "gizmo:camera": {
        provenance: "src/gizmo/camera-gizmo.ts",
        consumers: CMAKE,
    },
    "gizmo:light": {
        provenance: "src/gizmo/light-gizmo.ts",
        consumers: CMAKE,
    },
    // The four editing widgets, one row per pinned module. Each builds
    // its own geometry over the same layer, follow and material builder,
    // and a scene reaching one reaches none of the others.
    "gizmo:axis-drag": {
        provenance: "src/gizmo/axis-drag-gizmo.ts",
        consumers: CMAKE,
    },
    "gizmo:axis-scale": {
        provenance: "src/gizmo/axis-scale-gizmo.ts",
        consumers: CMAKE,
    },
    "gizmo:plane-drag": {
        provenance: "src/gizmo/plane-drag-gizmo.ts",
        consumers: CMAKE,
    },
    "gizmo:plane-rotation": {
        provenance: "src/gizmo/plane-rotation-gizmo.ts",
        consumers: CMAKE,
    },
    // The three composites, one row per pinned factory in the one module
    // that declares all three. Each row gates only its own assembly: the
    // widgets it builds are the four rows above, reached where its pinned
    // body calls them.
    "gizmo:position": {
        provenance: "src/gizmo/composite-gizmos.ts",
        consumers: CMAKE,
    },
    "gizmo:pointer-drag": {
        provenance: "src/gizmo/pointer-drag.ts",
        consumers: CMAKE,
    },
    "gizmo:rotation": {
        provenance: "src/gizmo/composite-gizmos.ts",
        consumers: CMAKE,
    },
    "gizmo:scale": {
        provenance: "src/gizmo/composite-gizmos.ts",
        consumers: CMAKE,
    },
    // The bounding-box gizmo, its own pinned module. It shares the layer
    // and the material builder with the rest of the family and nothing
    // else: the cage is laid out from the attached subtree's world bounds
    // every frame, which no other widget reads.
    "gizmo:bounding-box": {
        provenance: "src/gizmo/bounding-box-gizmo.ts",
        consumers: CMAKE,
    },
    "shadow:esm": {
        provenance: "src/shadow/esm-directional-shadow-generator.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "shadow:pcf": {
        provenance: "src/shadow/pcf-spotlight-shadow-generator.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    // The directional PCF factory alone. It reaches `shadow:pcf` beside
    // this one, because every resource and every receiver arm is that
    // generator's; what differs is the volume its light matrix is fitted
    // with, so this row gates the emitted factory and nothing else.
    "shadow:pcf-directional": {
        provenance: "src/shadow/pcf-directional-shadow-generator.ts",
        consumers: CMAKE,
    },
    // The cascaded generator: a `depth32float` texture_2d_array with one
    // camera-fitted map per cascade, one caster pass per layer, and the
    // receiver's own 320-byte cascade block. It reaches `shadow:pcf` beside
    // this row -- the comparison sampler, the receiver bind path and the
    // standard-Z caster pass are that family's -- so what this row gates is
    // the emitted factory, the cascade fit, and the layered map.
    "shadow:csm": {
        provenance: "src/shadow/csm-directional-shadow-generator.ts",
        consumers: CMAKE,
    },
    "shadow:csm-static-cache": {
        provenance:
            "src/shadow/enable-csm-static-cache.ts enableCsmStaticCache " +
            "(src/shadow/csm-shadow-cache.ts, src/shadow/csm-refit-gate.ts)",
        consumers: CMAKE,
    },
    "shadow:task": {
        provenance: "src/frame-graph/shadow-task.ts",
        consumers: ["renderer plan"],
    },
    // `enableMorphTargetShadows`: the caster fit's morph-expanded bounds,
    // kept in its own pinned module upstream and compiled only for a scene
    // that registers the provider.
    "shadow:morph-bounds": {
        provenance: "src/shadow/enable-morph-target-shadows.ts",
        consumers: CMAKE,
    },
    // `enableSkeletonShadows`: the caster fit's live bone-box bounds, a
    // pinned module of its own, compiled only for a scene that registers it.
    "shadow:skeleton-bounds": {
        provenance: "src/shadow/enable-skeleton-shadows.ts",
        consumers: CMAKE,
    },
    "sprite:2d": {
        provenance:
            "src/sprite/sprite-2d.ts + " +
            "src/render/alpha-to-coverage.ts#setAlphaToCoverage",
        consumers: CMAKE,
    },
    "sprite:2d-depth-host": {
        provenance:
            "src/sprite/sprite-scene.ts#addDepthHostedSpriteLayerToScene + " +
            "src/sprite/sprite-renderable.ts#buildSpriteRenderable",
        consumers: CMAKE,
    },
    "sprite:uv-scroll": {
        provenance: "src/sprite/sprite-2d-uvscroll.ts",
        consumers: CMAKE,
    },
    "sprite:2d-y-sort": {
        provenance:
            "src/sprite/sprite-2d-y-sort.ts + " +
            "src/sprite/sprite-2d-handle-y-sort.ts",
        consumers: CMAKE,
    },
    "material:standard-diffuse-render-texture": {
        provenance:
            "src/material/standard/standard-material.ts diffuseTexture + " +
            "src/texture/rtt.ts",
        consumers: CMAKE,
    },
    "material:standard-emissive-render-texture": {
        provenance:
            "src/material/standard/set-std-emissive.ts + src/texture/rtt.ts",
        consumers: CMAKE,
    },
    "material:standard-emissive-file-texture": {
        provenance:
            "src/material/standard/set-std-emissive.ts + " +
            "src/texture/texture-2d.ts",
        consumers: CMAKE,
    },
    "material:standard-lightmap": {
        provenance:
            "src/material/standard/set-std-lightmap.ts + fragments/std-lightmap-fragment.ts",
        consumers: CMAKE,
    },
    "material:standard-bump": {
        provenance:
            "src/material/standard/set-std-bump.ts + fragments/normal-map-fragment.ts",
        consumers: CMAKE,
    },
    "material:standard-soft-transparent-shadow": {
        provenance:
            "src/material/standard/set-std-soft-transparent-shadow.ts + fragments/std-soft-transparent-shadow-fragment.ts",
        consumers: ["variant table"],
    },
    "material:ubo-dirty": {
        provenance: "src/material/material-dirty.ts markMaterialUboDirty",
        consumers: CMAKE,
    },
    "material:view-gpu-release": {
        provenance:
            "src/material/shader/shader-material-view-gpu.ts releaseMaterialViewGpu",
        consumers: CMAKE,
    },
    "material:shader-view": {
        provenance: "src/material/material-view.ts createMaterialView",
        consumers: CMAKE,
    },
    "material:runtime-rebuild": {
        provenance:
            "src/material/material-rebuild.ts rebuildMaterial after startEngine",
        consumers: CMAKE,
    },
    "material:parallax-occlusion": {
        provenance:
            "src/material/pbr/set-parallax-occlusion.ts + " +
            "src/material/standard/set-std-parallax-occlusion.ts + " +
            "src/material/parallax/parallax-occlusion.ts",
        consumers: CMAKE,
    },
    "material:standard-diffuse-file-texture": {
        provenance:
            "src/material/standard/standard-material.ts diffuseTexture + " +
            "src/texture/texture-2d.ts",
        consumers: CMAKE,
    },
    "material:standard-diffuse-pixels-texture": {
        provenance:
            "src/material/standard/standard-material.ts diffuseTexture + " +
            "src/texture/pixels-texture.ts",
        consumers: CMAKE,
    },
    "material:standard-diffuse-solid-texture": {
        provenance:
            "src/material/standard/standard-material.ts diffuseTexture + " +
            "src/texture/solid-texture.ts",
        consumers: CMAKE,
    },
    "material:standard-uv-transform": {
        provenance:
            "src/material/enable-material-uv-transform.ts + " +
            "src/material/standard/fragments/std-uv-transform-fragment.ts",
        consumers: CMAKE,
    },
    "material:plugins": {
        provenance:
            "src/material/plugin/enable-material-plugins.ts + " +
            "src/material/plugin/plugin-bridge-shared.ts",
        consumers: CMAKE,
    },
    "material:pbr-plugin-vertex-data": {
        provenance:
            "src/material/plugin/enable-pbr-material-plugin-vertex-data.ts + src/material/plugin/pbr-plugin-vertex-bridge.ts",
        consumers: CMAKE,
    },
    "material:plugin-index": {
        provenance:
            "src/material/material.ts plugins + " +
            "src/material/plugin/std-plugin-bridge.ts",
        consumers: CMAKE,
    },
    "material:plugin-textures": {
        provenance:
            "src/material/plugin/plugin-bridge-shared.ts " +
            "bindPluginTextures + src/texture/pixels-texture.ts + " +
            "src/texture/texture-2d.ts",
        consumers: CMAKE,
    },
    "texture:file": {
        provenance: "src/texture/texture-2d.ts + src/texture/solid-texture.ts",
        consumers: CMAKE,
    },
    "texture:compressed": {
        provenance:
            "src/texture/ktx-loader.ts + src/texture/compressed-formats.ts",
        consumers: CMAKE,
    },
    "texture:ktx2": {
        provenance: "src/texture/ktx2-loader.ts",
        consumers: CMAKE,
    },
    "texture:pixels": {
        provenance: "src/texture/pixels-texture.ts",
        consumers: CMAKE,
    },
    "texture:pixels-writes": {
        provenance:
            "src/texture/pixels-texture.ts (updateTexture2DFromPixels, queue.writeTexture)",
        consumers: CMAKE,
    },
    "texture:pixels-3d": {
        provenance: "src/texture/pixels-texture.ts (createTexture3DFromPixels)",
        consumers: CMAKE,
    },
    "sprite:custom-shader": {
        provenance:
            "src/sprite/sprite-custom-shader.ts + src/sprite/custom-shader-core.ts",
        consumers: CMAKE,
    },
    "sprite:billboard": {
        provenance:
            "src/sprite/billboard-sprite.ts + src/sprite/billboard-scene.ts",
        consumers: CMAKE,
    },
    "particle:node": {
        provenance:
            "src/particle/node/npe-build.ts + src/particle/particle-system.ts " +
            "+ src/particle/particle-billboard.ts",
        consumers: CMAKE,
    },
    "mesh:tube": {
        provenance:
            "src/mesh/create-tube.ts createTubeData + rodrigues, " +
            "src/mesh/path3d.ts computePath3D, " +
            "src/mesh/create-ribbon.ts createRibbonData, " +
            "src/mesh/compute-normals.ts computeNormals",
        consumers: CMAKE,
    },
    "navigation:recast": {
        provenance:
            "src/navigation/navigation.ts createNavigationPluginAsync + " +
            "the @recast-navigation/generators pipeline and the Detour " +
            "crowd its createNavCrowd builds (the wasm the pin loads is " +
            "the same recastnavigation sources the native library links)",
        consumers: CMAKE,
    },
    "sprite:animation": {
        provenance:
            "src/sprite/sprite-animation.ts createSpriteAnimationManager + " +
            "the frame stepper its updateSpriteAnimationManager runs, and " +
            "the two family adapters (sprite-2d-handle-animation.ts, " +
            "billboard-sprite-handle-animation.ts) that name a sprite for it",
        consumers: CMAKE,
    },
    "navigation:tile-cache": {
        provenance:
            "src/navigation/navigation.ts createNavMesh with " +
            "maxObstacles > 0 + the @recast-navigation/generators " +
            "generateTileCache pipeline and the addBoxObstacle / " +
            "addCylinderObstacle / removeObstacle / " +
            "updateNavMeshObstacles surface it is what makes possible",
        consumers: CMAKE,
    },
    "navigation:arm-dispatch": {
        provenance:
            "src/navigation/navigation.ts _createNavMeshFromMerged's " +
            "maxObstacles / tileSize dispatch, kept at run time where a " +
            "build's parameters are not known at generation",
        consumers: CMAKE,
    },
    "navigation:crowd": {
        provenance:
            "src/navigation/navigation.ts createNavCrowd reaches DetourCrowd",
        consumers: CMAKE,
    },
    "audio:engine": {
        provenance:
            "src/audio/audio-engine.ts createAudioEngineAsync + bus.ts " +
            "createMainOut/createMainBus (the Web Audio API the pinned " +
            "module reaches is the back end this port supplies from the " +
            "PAL, over LabSound with an SDL3 device)",
        consumers: CMAKE,
    },
    "audio:buffer-source": {
        provenance:
            "the reached Web Audio graph creates an AudioBuffer, writes its " +
            "channel data, and plays it through an AudioBufferSourceNode",
        consumers: CMAKE,
    },
    "audio:decoded-buffer": {
        provenance:
            "the reached Web Audio graph fetches an encoded packaged file " +
            "and decodes it through BaseAudioContext.decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-wav": {
        provenance:
            "WAVE container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-wv": {
        provenance:
            "WavPack container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-mpc": {
        provenance:
            "Musepack container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-flac": {
        provenance:
            "FLAC container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-mp3": {
        provenance:
            "MP3 container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-opus": {
        provenance:
            "Opus container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:decode-ogg": {
        provenance:
            "Vorbis container bytes or unproven encoded input reach decodeAudioData",
        consumers: CMAKE,
    },
    "audio:oscillator": {
        provenance:
            "the reached Web Audio graph calls AudioContext.createOscillator()",
        consumers: CMAKE,
    },
    "audio:biquad-filter": {
        provenance:
            "the reached Web Audio graph calls AudioContext.createBiquadFilter()",
        consumers: CMAKE,
    },
    "audio:media-element": {
        provenance:
            "new Audio(url) plays a packaged source through " +
            "AudioContext.createMediaElementSource",
        consumers: CMAKE,
    },
    "audio:pinned-engine": {
        provenance:
            "src/audio/audio-engine.ts createAudioEngineAsync/setMasterVolume/" +
            "getMasterVolume and src/audio/audio-bus.ts createAudioBusAsync/" +
            "setBusVolume/disposeAudioBus with the main output and bus, ramped " +
            "parameters and signals they reach, lowered from the pin over the " +
            "engine's native handle",
        consumers: CMAKE,
    },
    "audio:static-sound": {
        provenance:
            "src/audio/static-sound.ts createSoundAsync/playSound/stopSound/" +
            "setSoundVolume/disposeSound and src/audio/sound-buffer.ts " +
            "createSoundBufferAsync with the sound buffer, sub-graph, " +
            "ramped parameters, signals and fetch they reach, lowered whole",
        consumers: INVENTORY,
        applicationRealm: true,
    },
    "audio:streaming-sound": {
        provenance:
            "src/audio/streaming-sound.ts createStreamingSoundAsync and the " +
            "streaming-sound functions, lowered with the audio family over " +
            "packaged media elements",
        consumers: INVENTORY,
        applicationRealm: true,
    },
    "audio:media-stream": {
        provenance:
            "the reached Web Audio graph calls AudioContext.createMediaStreamDestination() or createMediaStreamSource()",
        consumers: CMAKE,
    },
    "audio:stereo-panner": {
        provenance:
            "the reached Web Audio graph calls AudioContext.createStereoPanner()",
        consumers: CMAKE,
    },
    "audio:analyser": {
        provenance:
            "the reached Web Audio graph constructs an AnalyserNode " +
            "(src/audio/analyzer.ts createAnalyzerSubNode)",
        consumers: CMAKE,
    },
    "audio:engine-media-stream": {
        provenance:
            "src/audio/media-stream-output.ts createAudioEngineMediaStream, " +
            "lowered with the static-sound family over the engine's main output",
        consumers: INVENTORY,
    },
    "audio:spatial-sound": {
        provenance:
            "src/audio/spatial.ts enableSpatial/setSpatialPosition/" +
            "setSpatialListenerPosition with the panner sub-node and " +
            "listener they reach, lowered with the static-sound family",
        consumers: INVENTORY,
    },
    "audio:panner": {
        provenance:
            "the reached Web Audio graph calls AudioContext.createPanner() or " +
            "constructs a PannerNode (src/audio/spatial.ts createSpatialSubNode)",
        consumers: CMAKE,
    },
    "physics:world": {
        provenance:
            "src/physics/havok.ts createHavokWorld + _stepWorld " +
            "(the pin's own `hknp` parameter is the back end this port " +
            "supplies from the PAL)",
        consumers: CMAKE,
    },
    "physics:aggregate": {
        provenance:
            "src/physics/havok.ts createPhysicsAggregate + " +
            "createPrimitivePhysicsShapeHandle",
        consumers: INVENTORY,
    },
    "physics:queries": {
        provenance: "src/physics/havok-queries.ts shapeProximity + shapeCast",
        consumers: CMAKE,
    },
    "physics:character-controller": {
        provenance:
            "src/physics/character-controller.ts PhysicsCharacterController over Havok query collectors",
        consumers: CMAKE,
    },
    "physics:container": {
        provenance:
            "src/physics/havok.ts createPhysicsShape + addPhysicsShapeChildFromParent",
        consumers: CMAKE,
    },
    "physics:viewer": {
        provenance:
            "src/physics/physics-viewer.ts body lifecycle + physics-debug-line-material.ts pipeline",
        consumers: CMAKE,
    },
    "physics:constraints": {
        provenance:
            "src/physics/havok.ts createPhysicsConstraint HINGE anchors and axis locks",
        consumers: CMAKE,
    },
    "physics:heightfield": {
        provenance:
            "src/physics/havok-heightfield.ts ground mesh bounds, sample grid and Havok constructor inputs",
        consumers: CMAKE,
    },
    "physics:trigger": {
        provenance:
            "src/physics/havok-trigger.ts setPhysicsShapeIsTrigger + " +
            "onPhysicsTrigger (upstream keeps the trigger path in its own " +
            "module so a scene that imports neither pays nothing for it)",
        consumers: CMAKE,
    },
    "physics:thin-instances": {
        provenance:
            "src/physics/havok-thin-instances.ts, enabled by enableHavokThinInstancePhysics",
        consumers: ["character_controller.hpp"],
    },
    "physics:floating-origin": {
        provenance:
            "src/physics/havok-floating-origin.ts " +
            "createHavokFloatingOriginContext, reached through " +
            "src/physics/havok.ts enableHavokFloatingOrigin (upstream " +
            "dynamic-imports the module from that call, so the call IS " +
            "the opt-in)",
        consumers: CMAKE,
    },
    "sprite:billboard-custom-shader": {
        provenance:
            "src/sprite/billboard-custom-shader.ts + src/sprite/custom-shader-core.ts",
        consumers: INVENTORY,
    },
    "sprite:billboard-axis-locked": {
        provenance:
            "src/sprite/billboard-sprite.ts#createAxisLockedBillboardSystem " +
            "+ src/sprite/billboard-pipeline.ts#makeBillboardBasisWgsl",
        consumers: CMAKE,
    },
    "sprite:billboard-cutout": {
        provenance:
            "src/sprite/billboard-blend.ts#billboardBlendCutout + " +
            "src/sprite/billboard-pipeline.ts#makeBillboardFragmentWgsl",
        consumers: CMAKE,
    },
    "renderer:sprite": {
        provenance: "src/sprite/sprite-pipeline.ts",
        consumers: CMAKE,
    },
    "renderer:canvas": {
        provenance: "Browser Canvas2D primary-surface presentation",
        consumers: CMAKE,
    },
    "renderer:effect": {
        provenance:
            "src/effect/effect-renderer.ts createEffectRenderer " +
            "(a RenderingContext on the engine, like a SpriteRenderer)",
        consumers: CMAKE,
    },
    "frame-graph:surface-target": {
        provenance:
            "src/texture/rtt-surface.ts createSurfaceRenderTargetTexture/onRenderTargetTextureResize",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "frame-graph:target-disposal": {
        provenance:
            "src/texture/rtt.ts disposeRenderTargetTexture " +
            "(src/engine/render-target.ts disposeRenderTarget)",
        consumers: CMAKE,
    },
    "frame-graph:color-view-state": {
        provenance:
            "src/engine/render-target.ts buildRenderTarget/disposeRenderTarget " +
            "(RenderTarget._colorView, read through a cast)",
        consumers: CMAKE,
    },
    "frame-graph:task-mesh-removal": {
        provenance:
            "src/frame-graph/render-task.ts removeMeshFromTask " +
            "(src/frame-graph/render-task-base.ts _removeMeshFromRenderTask)",
        consumers: CMAKE,
    },
    "frame-graph:task-mesh-refresh": {
        provenance:
            "src/frame-graph/render-task-mesh-refresh.ts enableRenderTaskMeshRefresh",
        consumers: CMAKE,
    },
    "frame-graph:render-task-transmission": {
        provenance:
            "src/frame-graph/transmission.ts enableRenderTaskTransmission " +
            "(executePassWithTransmission, transmission-depth-grab.ts)",
        consumers: CMAKE,
    },
    "frame-graph:multisampled-task-transmission": {
        provenance:
            "src/frame-graph/transmission.ts createBlitShader (multisampled) " +
            "(transmission-depth-grab.ts DEPTH_GRAB_MSAA_SHADER)",
        consumers: CMAKE,
    },
    "frame-graph:depth-resolve": {
        provenance:
            "src/frame-graph/depth-resolve-task.ts createDepthResolveTask",
        consumers: CMAKE,
    },
    "renderer:depth-pyramid": {
        provenance:
            "src/frame-graph/depth-pyramid.ts createDepthPyramid/createDepthPyramidTask",
        consumers: CMAKE,
    },
    "texture:prefilter-cube": {
        provenance:
            "src/texture/prefilter-cube-texture.ts prefilterCubeTexture",
        consumers: CMAKE,
    },
    "renderer:ssr": {
        provenance:
            "src/post-process/screen-space-reflections.ts createScreenSpaceReflectionTask",
        consumers: CMAKE,
    },
    "renderer:volumetric-fog": {
        provenance: "src/volumetric-fog/volumetric-fog.ts enableVolumetricFog",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "renderer:volumetric-fog-self-shadow": {
        provenance:
            "src/volumetric-fog/volumetric-fog-self-shadow.ts enableVolumetricFogSelfShadowing",
        consumers: INVENTORY,
    },
    "renderer:volumetric-fog-volumes": {
        provenance:
            "src/volumetric-fog/volumetric-fog-volumes.ts enableVolumetricFogVolumes",
        consumers: INVENTORY,
    },
    "renderer:volumetric-fog-lights": {
        provenance:
            "src/volumetric-fog/volumetric-fog-lights.ts enableVolumetricFogLights",
        consumers: INVENTORY,
    },
    "renderer:volumetric-fog-clustered": {
        provenance:
            "src/volumetric-fog/volumetric-fog-clustered.ts enableVolumetricFogClusteredLights",
        consumers: INVENTORY,
    },
    "renderer:volumetric-fog-transparency": {
        provenance:
            "src/volumetric-fog/volumetric-fog-transparent.ts enableVolumetricFogTransparency",
        consumers: INVENTORY,
    },
    "light:cookie": {
        provenance: "src/light/light-cookie.ts enableLightCookie",
        consumers: ["features.cmake", "variant table"],
    },
    "shadow:pcf-receiver-plane-bias": {
        provenance:
            "src/shadow/pcf-receiver-plane-bias.ts enablePcfReceiverPlaneBias",
        consumers: INVENTORY,
    },
    "material:standard-linear": {
        provenance:
            "src/material/standard/std-linear-output.ts enableLinearStandardMaterials",
        consumers: ["variant table"],
    },
    "frame-graph:color-texture-identity": {
        provenance:
            "src/engine/render-target.ts buildRenderTarget/disposeRenderTarget " +
            "(RenderTarget._colorTexture, read through a cast; " +
            "src/engine/surface.ts setSurfaceSize's _resize)",
        consumers: CMAKE,
    },
    "frame-graph:task-material-override": {
        provenance:
            "src/frame-graph/render-task.ts addMeshToTask (opts.material)",
        consumers: CMAKE,
    },
    "frame-graph:task-build": {
        provenance: "src/frame-graph/frame-graph.ts buildFrameGraphTask",
        consumers: CMAKE,
    },
    "frame-graph:live-task-add": {
        provenance:
            "src/frame-graph/frame-graph-actions.ts addTask on a built graph " +
            "(src/frame-graph/frame-graph.ts buildFrameGraphTask)",
        consumers: CMAKE,
    },
    "frame-graph:task-removal": {
        provenance: "src/frame-graph/frame-graph-actions.ts removeTask",
        consumers: CMAKE,
    },
    "frame-graph:task-method-slots": {
        provenance:
            "src/frame-graph/frame-graph.ts recordTask (task.record()) + " +
            "EffectRenderTask.dispose read and replaced by scene code",
        consumers: CMAKE,
    },
    "frame-graph:task-disposal": {
        provenance:
            "src/frame-graph/render-task-base.ts RenderTask.dispose + " +
            "src/effect/effect-renderer.ts EffectRenderTask.dispose",
        consumers: CMAKE,
    },
    "frame-graph:resources": {
        provenance:
            "src/engine/render-target.ts createRenderTarget + " +
            "src/texture/rtt.ts createRenderTargetTexture",
        consumers: CMAKE,
    },
    "renderer:frame-graph": {
        provenance:
            "src/frame-graph/frame-graph-context.ts " +
            "createFrameGraphContext/registerFrameGraphContext",
        consumers: CMAKE,
    },
    "effect:wrapper": {
        provenance:
            "src/effect/effect-renderer.ts createEffectWrapper " +
            "(DEFAULT_VERTEX_WGSL plus the caller's fragment)",
        consumers: CMAKE,
    },
    "effect:wrapper-disposal": {
        provenance: "src/effect/effect-renderer.ts disposeEffectWrapper",
        consumers: CMAKE,
    },
    "effect:task": {
        provenance:
            "src/effect/effect-renderer.ts createEffectRenderTask " +
            "(the frame-graph pass into a RenderTarget)",
        consumers: CMAKE,
    },
    "effect:task-scissor": {
        provenance:
            "src/effect/effect-renderer.ts createEffectRenderTask execute " +
            "(EffectRenderTask.scissor)",
        consumers: CMAKE,
    },
    "renderer:scene": {
        provenance:
            "src/material/pbr/pbr-template.ts (fragments composed by the " +
            "pin itself) + the pinned frame-graph renderer plan",
        consumers: CMAKE,
    },
    "renderer:transmission": {
        provenance: "src/frame-graph/transmission.ts (enableSceneTransmission)",
        consumers: [
            "features.cmake",
            "render_capabilities.hpp",
            "variant table",
        ],
    },
    "material:pbr-linear-image-processing": {
        provenance:
            "src/frame-graph/transmission.ts _t " +
            "(_linearImageProcessing on every reached PBR material)",
        consumers: ["variant table"],
    },
    "renderer:fog": {
        provenance: "src/shader/wgsl-fog.ts (scene fog state in scene-core.ts)",
        consumers: ["features.cmake", "variant table"],
    },
    "renderer:clip-plane": {
        provenance:
            "src/scene/scene-ubo-extras.ts (setClipPlane and its " +
            "writeClipPlaneUbo scene-UBO contributor)",
        consumers: CMAKE,
    },
    "renderer:geometry-output": {
        provenance: "src/frame-graph/geometry-renderer-task.ts",
        consumers: ["features.cmake", "variant table"],
    },
    "renderer:post-process": {
        provenance: "src/frame-graph/post-process-task.ts",
        consumers: CMAKE,
    },
    "renderer:screen-space": {
        provenance:
            "src/post-process/screen-space-contact-shadows.ts, " +
            "src/post-process/screen-space-global-illumination.ts and " +
            "src/post-process/screen-space-ambient-occlusion.ts",
        consumers: CMAKE,
    },
    "renderer:ssao": {
        provenance: "src/post-process/ssao.ts and src/post-process/ssao/*.ts",
        consumers: CMAKE,
    },
    "renderer:geometry-velocity": {
        provenance:
            "src/frame-graph/enable-geometry-velocity.ts, " +
            "src/material/pbr/pbr-geometry-velocity.ts and " +
            "src/material/geometry-deformation-velocity.ts",
        consumers: CMAKE,
    },
    "flow-graph:interactivity": {
        provenance:
            "src/loader-gltf/gltf-feature-registry.ts: " +
            "KHR_interactivity -> gltf-feature-interactivity.js, " +
            "src/flow-graph/scene-flow-graph.ts and " +
            "src/flow-graph/scene-flow-graph-pointer.ts",
        consumers: CMAKE,
    },
    "renderer:high-precision-matrix": {
        provenance: "src/math/_matrix-allocator.ts",
        consumers: CMAKE,
    },
    "renderer:floating-origin": {
        provenance: "src/large-world/floating-origin.ts",
        consumers: ["features.cmake", "render_capabilities.hpp"],
    },
    "browser:file": {
        provenance:
            "the ECMAScript Blob, URL object-URL, anchor download, and file-input objects -- host services with no pinned Babylon module",
        consumers: CMAKE,
    },
    "platform:workers": {
        provenance:
            "the HTML dedicated Worker, module graph, event loop and structured-clone host services",
        consumers: CMAKE,
    },
    "platform:http": {
        provenance:
            "runtime HTTP(S) requests and response data through native platform transport",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "platform:packaged-fetch": {
        provenance:
            "owned fetch responses from the closed packaged asset manifest, without network transport",
        consumers: INVENTORY,
    },
    "platform:web-objects": {
        provenance:
            "the web platform objects an IR program holds as dynamic values (DataView, TextDecoder, Blob, streams, Response, object URLs): the IR runtime's HostObject slot",
        consumers: CMAKE,
    },
    "platform:compression": {
        provenance:
            "the Compression Streams CompressionStream and DecompressionStream transforms through zlib",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "platform:meshopt": {
        provenance:
            "meshopt stream decoding at run time through meshoptimizer's decoder, at the version of the pinned meshopt_decoder.js",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "platform:web-platform": {
        provenance:
            "the web platform seam lowered libraries and runtime fetch requests call: fetch with streamed bodies, image decoding, timers and tasks over the native services",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "platform:media-stream": {
        provenance:
            "MediaStream and MediaStreamTrack objects, canvas capture streams and the encoder-less MediaRecorder",
        consumers: INVENTORY,
    },
    "platform:idle-callbacks": {
        provenance:
            "the HTML requestIdleCallback idle periods and IdleDeadline over the realm event loop",
        consumers: INVENTORY,
        applicationRealm: true,
    },
    "image:runtime-decode": {
        provenance:
            "runtime image decoding reaches the WebP codec (image-codecs.ts)",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "browser:image-bitmap": {
        provenance:
            "createImageBitmap or a dynamic img source with object URLs decodes Blob pixels, including PNG and JPEG",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "image:packaged-bytes": {
        provenance:
            "texture-2d.ts loadTexture2D of an object URL, whose bytes the program holds; generation links the codecs of the images its packaged files and their archive members hold (image-codecs.ts)",
        consumers: CMAKE,
    },
    "image:canvas-encode": {
        provenance:
            "HTMLCanvasElement.toDataURL and OffscreenCanvas.convertToBlob over the composed canvas pixels, encoded by the PNG and JPEG codecs it links",
        consumers: CMAKE,
    },
    "platform:window": {
        provenance:
            "the Window document, layout observers and native presentation host, independent of application and worker execution",
        consumers: CMAKE,
        applicationRealm: true,
    },
    "ui:rml": {
        provenance:
            "scene-created document elements lowered to the retained native UI IR",
        consumers: CMAKE,
    },
    "ui:inline-svg": {
        provenance:
            "generation-validated inline svg/path/rect markup projected through the pinned RmlUi SVG plugin, and SVG background images its LunaSVG rasterizes",
        consumers: CMAKE,
    },
    "ui:svg-image": {
        provenance:
            "generation-validated inline and retained SVG <image> elements over packaged PNG/JPEG assets",
        consumers: CMAKE,
    },
    "data:locale": {
        provenance:
            "ECMAScript string normalization and locale collation through the platform ICU C API",
        consumers: CMAKE,
    },
    "data:json": {
        provenance:
            "the ECMAScript JSON object -- no pinned module declares it, so the " +
            "bridge is the generic writer/parser plus the codecs generated " +
            "beside the records a scene's own stringify reaches",
        consumers: CMAKE,
    },
    "data:json-to-json": {
        provenance:
            "the ECMAScript SerializeJSONProperty's toJSON step, in the IR runtime's JSON.stringify",
        consumers: CMAKE,
    },
    "data:bigint": {
        provenance:
            "the ECMAScript BigInt values and BigInt64Array/BigUint64Array views",
        consumers: INVENTORY,
    },
    "data:symbol": {
        provenance: "the ECMAScript Symbol values",
        consumers: INVENTORY,
    },
    "data:crypto": {
        provenance: "the Web Crypto getRandomValues entropy source",
        consumers: ["fidelity.json"],
    },
    "data:tagged-template": {
        provenance: "the ECMAScript tagged template string arrays",
        consumers: INVENTORY,
    },
    "storage:local": {
        provenance:
            "the Web Storage localStorage object -- a host service like the " +
            "frame conductor's timers, owned by the PAL rather than lowered " +
            "from a Babylon declaration",
        consumers: CMAKE,
    },
    "storage:session": {
        provenance:
            "the Web Storage sessionStorage object -- process memory shared " +
            "by the realms one window recreates, never written to disk",
        consumers: ["fidelity.json"],
    },
    "storage:indexeddb": {
        provenance:
            "the IndexedDB indexedDB object -- a host service like Web " +
            "Storage, its object stores in one SQLite file per database " +
            "under the same per-user root; its requests settle as event " +
            "loop tasks",
        consumers: CMAKE,
        applicationRealm: true,
    },
};

/** The runtime features the inventory maps, in emission order. */
export const inventoriedRuntimeFeatures: readonly Feature[] = Object.keys(
    runtimeFeatureTable,
) as Feature[];

/**
 * Whether reaching `feature` (implied by `impliedBy`, when it is) needs an
 * application realm.
 */
export function featureRequiresApplicationRealm(
    feature: Feature,
    impliedBy?: Feature,
): boolean {
    const realm = runtimeFeatureTable[feature].applicationRealm;
    return (
        realm === true || (realm !== undefined && realm.except !== impliedBy)
    );
}

function runtimeEntry(name: string): RuntimeFeatureEntry | undefined {
    return Object.prototype.hasOwnProperty.call(runtimeFeatureTable, name)
        ? runtimeFeatureTable[name as Feature]
        : undefined;
}

/**
 * Derive `active`/`activatedBy` from the parts a row reads. Where the
 * parts are a second reading of what the emitter consumed, a disagreement
 * is a table that no longer mirrors its emitter -- which `checkedRow`
 * turns into a generation failure instead of a silently wrong inventory.
 */
function activation(
    parts: ReadonlyArray<readonly [boolean, string]>,
    inactive: string,
): { active: boolean; activatedBy: string } {
    const reasons = parts.filter(([on]) => on).map(([, reason]) => reason);
    return reasons.length > 0
        ? { active: true, activatedBy: reasons.join("; ") }
        : { active: false, activatedBy: inactive };
}

function checkedRow(
    name: string,
    mechanism: FeatureActivationMechanism,
    emitted: boolean,
    parts: ReadonlyArray<readonly [boolean, string]>,
    inactive: string,
    upstreamProvenance: string,
    consumers: readonly FeatureActivationConsumer[],
): FeatureActivationRow {
    const { active, activatedBy } = activation(parts, inactive);
    if (active !== emitted) {
        refuseGeneration(
            name,
            `feature-activation: row '${name}' derives ${active} from its ` +
                `recorded reasons but the emitted value is ${emitted}; the ` +
                `activation table no longer mirrors its emitter. Update ` +
                `src/feature-activation.ts beside the emitter's value.`,
        );
    }
    return {
        name,
        mechanism,
        active,
        activatedBy,
        upstreamProvenance,
        consumers: [...consumers],
    };
}

function row(
    name: string,
    mechanism: FeatureActivationMechanism,
    active: boolean,
    activatedBy: string,
    upstreamProvenance: string,
    consumers: readonly FeatureActivationConsumer[],
): FeatureActivationRow {
    return {
        name,
        mechanism,
        active,
        activatedBy,
        upstreamProvenance,
        consumers: [...consumers],
    };
}

/**
 * A row the activation plan decided, recorded with the plan's own reasons
 * rather than derived again here.
 */
function plannedRow(
    name: string,
    mechanism: FeatureActivationMechanism,
    decided: Activation,
    inactive: string,
    upstreamProvenance: string,
    consumers: readonly FeatureActivationConsumer[],
): FeatureActivationRow {
    return row(
        name,
        mechanism,
        decided.value,
        decided.value ? decided.reasons.join("; ") : inactive,
        upstreamProvenance,
        consumers,
    );
}

/**
 * What an asset carried that joined a runtime feature the scene source never
 * named.
 *
 * One arm per join the CLI performs, keyed by the feature rather than by the
 * asset's name: a join with no arm still reports the asset that carried it,
 * because a wrong reason reads worse than a bare one.
 */
function assetJoinReason(name: string, joinedBy: string): string {
    if (name === "environment:ibl") {
        return " carries EXT_lights_image_based";
    }
    if (name === "renderer:transmission") {
        return (
            " makes a material transmissive (KHR_materials_transmission), " +
            "whose setPbrTransmission scene hook enables scene transmission"
        );
    }
    if (name === "renderer:geometry-velocity") {
        return (
            " over Standard materials and a skinned or morphed mesh loads the " +
            "deformation velocity feature (preloadGeometryDeformationVelocity)"
        );
    }
    if (name === "loader:splat") {
        return (
            " carries KHR_gaussian_splatting clouds, converted to the " +
            "pin's own splat rows at packaging"
        );
    }
    if (name.startsWith("light:")) {
        const kind = name.slice("light:".length);
        // The CLI performs the light join from two loaders and records the
        // asset output either way; a `.babylon` document's own lights are
        // load-babylon.ts's, not a glTF extension's.
        return joinedBy.endsWith(".babylon")
            ? ` carries a .babylon ${kind} light ` +
                  "(src/loader-babylon/load-babylon.ts)"
            : ` carries KHR_lights_punctual kind "${kind}"`;
    }
    return "";
}

function runtimeFeatureRows(
    inputs: FeatureActivationInputs,
): FeatureActivationRow[] {
    const rows: FeatureActivationRow[] = [];
    const emit = (
        name: string,
        entry: RuntimeFeatureEntry | undefined,
    ): void => {
        const active = inputs.features.includes(name);
        const joinedBy = inputs.assetJoinedFeatures.get(name);
        // The first reaching scene-source call site, recorded by the
        // compiler (first-reach wins, document order breaks ties). The
        // seeded "core" has none, so it keeps the generic reason.
        const site = inputs.featureSites?.[name];
        const activatedBy = !active
            ? "not reached"
            : joinedBy !== undefined
              ? `asset-joined: ${joinedBy}${assetJoinReason(name, joinedBy)}`
              : site !== undefined
                ? `scene source: reached at ${site}`
                : "scene source: reached by the compiled scene TypeScript";
        rows.push(
            row(
                name,
                "runtime-feature",
                active,
                activatedBy,
                entry?.provenance ?? "none",
                [
                    ...(entry?.consumers ?? CMAKE),
                    ...(featureMacrosOf(name).length > 0
                        ? (["feature macros"] as const)
                        : []),
                ],
            ),
        );
    };
    for (const name of inventoriedRuntimeFeatures) {
        emit(name, runtimeFeatureTable[name]);
    }
    // A manifest feature outside the table is exactly the drift the
    // provenance column detects: it still gets a row, with "none".
    for (const name of inputs.features) {
        if (runtimeEntry(name) === undefined) {
            emit(name, undefined);
        }
    }
    return rows;
}

function capabilityRows(
    inputs: FeatureActivationInputs,
): FeatureActivationRow[] {
    const { emit, features } = inputs;
    const has = (feature: Feature): boolean => features.includes(feature);
    // The pin's background renderables, each drawn from pinned_backgrounds.hpp.
    const backgroundFeatures: readonly Feature[] = [
        "background:ground",
        "background:skybox",
        "background:solid-skybox",
        "background:image-skybox",
    ];
    const variantCount = (emit.pinnedVariants ?? []).length;
    const standardVariantCount = (emit.pinnedStandardVariants ?? []).length;
    // What the header will SAY, from the same record the emitter writes it
    // from. The rows below state their reasons from the reached features
    // directly -- `has("shadow:pcf") || has("shadow:esm")` rather than the
    // shared predicate -- so `checkedRow` compares two derivations and not
    // one expression against itself.
    const nodeVariantList = emit.nodeVariants ?? [];
    const {
        nodeShadowReceivers: nodeShadowReceiverCount,
        nodeEsmCasters: nodeEsmCasterCount,
        nodePcfCasters: nodePcfCasterCount = 0,
    } = nodeShadowInputs(nodeVariantList);
    const shadows = shadowCapabilities({
        features,
        standardVariants: standardVariantCount,
        pbrVariants: variantCount,
        nodeShadowReceivers: nodeShadowReceiverCount,
        nodeEsmCasters: nodeEsmCasterCount,
        nodePcfCasters: nodePcfCasterCount,
    });
    const nodeVariantCount = nodeVariantList.length;
    const nodeGeometryViewCount = nodeGeometryVariants(nodeVariantList).length;
    const nodeMorphStorage = nodeVariantsUseMorphStorage(nodeVariantList);
    const taa = emit.postProcessComposites.some(
        (composite) => composite.taa !== undefined,
    );
    // The same reading upstream-lower makes for the defines: what the
    // scene's composed variants spliced and bind. For the arms the emit
    // options carry (the union over every composed variant's own arms) this
    // is the inventory's second view of the same composed output -- the
    // deduplicated manifest's fragment keys and bindings -- so `checkedRow`
    // compares two readings of the pin's output rather than one against
    // itself.
    const composed = composedMaterialCapabilities(
        emit.pinnedVariants ?? [],
        emit.pinnedStandardVariants ?? [],
    );
    const pbrBindingNames = composed.pbrBindingNames;
    // A composed-arm reason names the composition and then the scene-source
    // reach that led to it where one was recorded: the arm is the pin's own
    // decision, the reach is the audit trail.
    const composedArm = (fragment: string, feature: Feature): string =>
        `a composed PBR variant carries the pin's ${fragment} fragment` +
        (has(feature) ? `; scene source reached ${feature}` : "");
    return [
        checkedRow(
            "BBLITE_LOCAL_CUBEMAP",
            "capability",
            has("material:local-cubemap"),
            [
                [
                    has("material:local-cubemap"),
                    "scene source reached material:local-cubemap",
                ],
            ],
            "no scene material enables local cubemap probes",
            "src/material/pbr/enable-pbr-local-cubemap.ts: enablePbrLocalCubemap installs the probe binding and packing state",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_RECT_AREA_LIGHTS",
            "capability",
            has("light:rect-area-lighting"),
            [
                [
                    has("light:rect-area-lighting"),
                    "scene source reached light:rect-area-lighting",
                ],
            ],
            "no scene enables rect-area lighting",
            "src/light/enable-rect-area-lights.ts installs the scene's area " +
                "lighting, whose rectAreaPbrExt and rectAreaStdExt fragments " +
                "bind the two LTC tables " +
                "(src/light/area-light-ltc.ts#bindAreaLightLtc); every " +
                "variant key carries the scene's area lighting",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_RECT_AREA_EMISSION",
            "capability",
            has("light:rect-area-lighting") && has("light:rect-area-emission"),
            [
                [
                    has("light:rect-area-lighting") &&
                        has("light:rect-area-emission"),
                    "scene source reached light:rect-area-lighting and " +
                        "light:rect-area-emission",
                ],
            ],
            "no area-lit scene can carry a processed emission image",
            "src/light/area-light-emission-setup.ts registers " +
                "rectAreaEmissionPbrExt and rectAreaEmissionStdExt, whose " +
                "fragments bind the scene's emission array, its sampler and " +
                "slot block (src/light/area-light-emission.ts#bindAreaLightEmission)",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        ...(
            [
                // Both follow the composed binding rather than the
                // transmission renderer: the translucency fragment binds
                // the thickness map without the scene-colour grab.
                [
                    "BBLITE_MATERIAL_TRANSMISSION_MAP",
                    "refractionMapTexture",
                    ["refraction-rtt"],
                ],
                [
                    "BBLITE_MATERIAL_THICKNESS_MAP",
                    "thicknessTexture_",
                    ["refraction-rtt", "subsurface"],
                ],
                [
                    "BBLITE_MATERIAL_ANISOTROPY_MAP",
                    "anisotropyTexture_",
                    ["anisotropy"],
                ],
                [
                    "BBLITE_MATERIAL_TRANSLUCENCY_COLOR_MAP",
                    "translucencyColorTexture_",
                    ["subsurface"],
                ],
                [
                    "BBLITE_MATERIAL_TRANSLUCENCY_INTENSITY_MAP",
                    "translucencyIntensityTexture_",
                    ["subsurface"],
                ],
            ] as const
        ).map(([name, binding, fragments]) =>
            checkedRow(
                name,
                "capability",
                pbrBindingNames.has(binding),
                [
                    [
                        pbrBindingNames.has(binding),
                        `a composed PBR variant binds ${binding}`,
                    ],
                ],
                `no composed PBR variant binds ${binding}`,
                `${fragments.map((fragment) => `src/material/pbr/fragments/${fragment}-fragment.ts`).join(", ")}; the pinned glTF extension mapper and feature detection select this texture arm`,
                [
                    "render_capabilities.hpp",
                    "material_texture_slots.hpp",
                    "variant table",
                ],
            ),
        ),
        plannedRow(
            "BBLITE_RENDERER_TRANSMISSION",
            "capability",
            inputs.activation.transmission,
            "no scene transmission and no composed refraction fragment",
            "src/frame-graph/transmission.ts enableSceneTransmission, which " +
                "src/material/pbr/pbr-transmission-ext.ts " +
                "registerPbrTransmission also reaches for a material " +
                "setPbrTransmission made transmissive (the glTF " +
                "KHR_materials_transmission handler calls the same setter); " +
                "the refraction fragment it registers is read off the " +
                "composed variants",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "renderer plan",
                "variant table",
            ],
        ),
        plannedRow(
            "BBLITE_GPU_DEFORMATION",
            "capability",
            inputs.activation.gpuDeformation,
            "no animated glTF assets, no scene-source morph targets and no " +
                "scene-authored skeleton",
            "native-architecture: upstream keys its skeleton module on " +
                "skins + JOINTS_0 (src/loader-gltf/gltf-feature-registry.ts) " +
                "and recomputes node worlds live; this port bakes static " +
                "node matrices, so ANY animated mesh needs the deformation " +
                "path's palette-as-world transport (docs/fidelity.md)",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_DEFORM_PICKING",
            "capability",
            (emit.pickingShaders?.deform?.length ?? 0) > 0,
            [
                [
                    (emit.pickingShaders?.deform?.length ?? 0) > 0,
                    "a GPU pick composes at least one live skeleton or morph projection",
                ],
            ],
            "no GPU pick reaches a transported skeleton or morph pose",
            "src/picking/deform-picking-projection.ts: the pin selects a regular " +
                "projection per candidate for both basic and detailed picking. " +
                "Skeleton arms require the composed palette transport; morph-only " +
                "arms declare the storage pair without a palette.",
            ["render_capabilities.hpp", "variant table", "deployed shaders"],
        ),
        checkedRow(
            "BBLITE_DEFORM_PICKING_MORPH",
            "capability",
            emit.pickingShaders?.deform?.some((variant) => variant.morph) ??
                false,
            [
                [
                    emit.pickingShaders?.deform?.some(
                        (variant) => variant.morph,
                    ) ?? false,
                    "a composed deformation projection reads morph storage",
                ],
            ],
            "no composed deformation projection reads morph storage",
            "src/picking/deform-picking-projection.ts: each projection declares " +
                "its own bone and morph bindings; picking_projection.hpp carries " +
                "that layout independently of the wider GPU_MORPH_STORAGE gate.",
            ["render_capabilities.hpp", "variant table"],
        ),
        checkedRow(
            "BBLITE_VAT_PICKING",
            "capability",
            (emit.pickingShaders?.vat?.length ?? 0) > 0,
            [
                [
                    (emit.pickingShaders?.vat?.length ?? 0) > 0,
                    "a GPU pick composes at least one VAT projection arm",
                ],
            ],
            "no GPU pick reaches a baked mesh",
            "src/picking/vat-picking-pipeline.ts: a VAT candidate takes the " +
                "advanced pipeline with the bake's projection; a thin one reads " +
                "its clip params from the instance storage or texture.",
            ["render_capabilities.hpp", "variant table", "deployed shaders"],
        ),
        checkedRow(
            "BBLITE_PICK_DISCARD",
            "capability",
            (emit.pickingShaders?.discard?.length ?? 0) > 0,
            [
                [
                    (emit.pickingShaders?.discard?.length ?? 0) > 0,
                    "a GPU pick reaches at least one discard rule",
                ],
            ],
            "no pickAsync names a discard rule",
            "src/picking/picking-pipeline.ts: getPickingPipelineSet keys a " +
                "rule's pipelines on its key and composes them from its WGSL " +
                "and storage layout; a mesh whose storage entry returns null " +
                "draws through the default pipeline.",
            ["render_capabilities.hpp", "variant table", "deployed shaders"],
        ),
        checkedRow(
            "BBLITE_VAT",
            "capability",
            has("mesh:vat"),
            [
                [
                    has("mesh:vat"),
                    "scene source reached mesh:vat (bakeVat is the pin's " +
                        "own dynamic-import trigger for the whole chunk)",
                ],
            ],
            "no scene baked a vertex animation texture",
            "src/vat/vat-baker.ts: upstream keeps the baker and the VAT " +
                "shader fragment behind bakeVat/attachVat, so a scene that " +
                "never bakes carries neither the bake nor the two per-mesh " +
                "GPU resources",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_VAT_INSTANCES",
            "capability",
            has("mesh:vat-instances"),
            [
                [
                    has("mesh:vat-instances"),
                    "scene source reached mesh:vat-instances " +
                        "(VatHandle.setInstances allocates the per-instance " +
                        "params texture)",
                ],
            ],
            "no baked mesh carries per-instance params",
            "src/vat/vat-baker.ts setInstances: the per-instance params " +
                "texture the instanced VAT vertex variant reads. The " +
                "variant itself is selected by MSH_HAS_THIN_INSTANCES, " +
                "which vat-fragment.ts tests -- this gate is the texture, " +
                "not the choice of shader",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_GPU_MORPH_STORAGE",
            "capability",
            emit.morphStorage || nodeMorphStorage,
            [
                ...inputs.activation.morphStorage.reasons.map(
                    (reason) => [true, reason] as const,
                ),
                [
                    nodeMorphStorage,
                    "a compiled node graph reaches MorphTargetsBlock and " +
                        "binds the pin's zero-target fallback when its mesh " +
                        "carries no targets",
                ],
            ],
            "no morph targets from the assets, scene source, or node graphs",
            "src/loader-gltf/gltf-feature-registry.ts morph row: " +
                "anyPrimitive(targets.length > 0) -> gltf-feature-morph.js; " +
                "src/material/node/node-renderable.ts binds each compiled " +
                "MorphTargetsBlock to mesh morph buffers or getEmptyMorph; " +
                "the pin has one uncapped storage-buffer morph mechanism",
            ["render_capabilities.hpp"],
        ),
        plannedRow(
            "BBLITE_GPU_INSTANCING",
            "capability",
            inputs.activation.gpuInstancing,
            "no instanced assets or thin instances",
            "src/loader-gltf/gltf-feature-registry.ts: " +
                "EXT_mesh_gpu_instancing -> gltf-feature-gpu-instancing.js; " +
                "scene half src/mesh/thin-instance.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_GPU_INSTANCE_COLORS",
            "capability",
            emit.gpuInstanceColors,
            [
                [
                    has("mesh:thin-instance-colors"),
                    "scene source reached mesh:thin-instance-colors " +
                        "(a per-instance RGBA stream widens the instance " +
                        "vertex layout)",
                ],
            ],
            "no thin-instance colour stream",
            "src/mesh/thin-instance.ts setThinInstanceColors: the pin " +
                "appends its own per-instance colour lane to the instance " +
                "layout when a material reads it",
            ["render_capabilities.hpp"],
        ),
        // The material arms: one trigger in the pin (`_registerPbrExt`,
        // reached from the glTF extension loaders and the scene setters
        // alike), so one derivation here -- what the composed variants
        // spliced -- rather than an extension name ORed with a reach.
        checkedRow(
            "BBLITE_MATERIAL_CLEARCOAT",
            "capability",
            emit.clearcoat,
            [
                [
                    composed.clearcoat,
                    composedArm("clearcoat", "material:clearcoat"),
                ],
            ],
            "no composed PBR variant carries the pin's clearcoat fragment",
            "src/material/pbr/fragments/clearcoat-fragment.ts, registered " +
                "through _registerPbrExt by src/loader-gltf/gltf-ext-clearcoat.ts " +
                "(registry row KHR_materials_clearcoat) and " +
                "src/material/pbr/set-clearcoat.ts alike; the define reads the " +
                "composed variants' own fragment keys",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_SHEEN",
            "capability",
            emit.sheen,
            [[composed.sheen, composedArm("sheen", "material:sheen")]],
            "no composed PBR variant carries the pin's sheen fragment",
            "src/material/pbr/fragments/sheen-fragment.ts, registered " +
                "through _registerPbrExt by src/loader-gltf/gltf-ext-sheen.ts " +
                "(registry row KHR_materials_sheen) and " +
                "src/material/pbr/set-sheen.ts alike; the define reads the " +
                "composed variants' own fragment keys",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_IRIDESCENCE",
            "capability",
            emit.iridescence,
            [
                [
                    composed.iridescence,
                    composedArm("iridescence", "material:iridescence"),
                ],
            ],
            "no composed PBR variant carries the pin's iridescence fragment",
            "src/material/pbr/fragments/iridescence-fragment.ts, registered " +
                "through _registerPbrExt by " +
                "src/loader-gltf/gltf-ext-iridescence.ts (registry row " +
                "KHR_materials_iridescence) and " +
                "src/material/pbr/set-iridescence.ts alike; the define reads " +
                "the composed variants' own fragment keys",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_LIGHTMAP",
            "capability",
            composed.lightmap,
            [
                [
                    has("material:lightmap") &&
                        pbrBindingNames.has("lmTexture"),
                    "scene source reached material:lightmap and a composed " +
                        "variant binds lmTexture",
                ],
                [
                    has("material:standard-lightmap") &&
                        composed.standardLightmap,
                    "scene source reached material:standard-lightmap and a composed variant binds lT",
                ],
            ],
            "no composed material binds a lightmap",
            "src/material/pbr/enable-pbr-lightmap.ts and src/material/standard/set-std-lightmap.ts register their lightmap fragments",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_BENT_NORMAL",
            "capability",
            composed.bentNormal,
            [
                [
                    has("material:bent-normal") && composed.bentNormal,
                    "scene source reached material:bent-normal and a " +
                        "composed variant binds bentNormalTexture_",
                ],
            ],
            "no composed PBR variant binds bentNormalTexture_",
            "src/material/pbr/fragments/bent-normal-fragment.ts: " +
                "enableBentNormals installs the IBL extension's bent-normal " +
                "hooks, whose detect selects the arm for a lit material " +
                "with bentNormalTexture and an occlusion texture",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_METALLIC_REFLECTANCE_MAP",
            "capability",
            composed.metallicReflectanceMap,
            [
                [
                    composed.metallicReflectanceMap,
                    "a composed PBR variant binds metallicReflectanceMap",
                ],
            ],
            "no composed PBR variant binds metallicReflectanceMap",
            "src/material/pbr/set-metallic-reflectance.ts; fragments/" +
                "metallic-reflectance-fragment.ts binds the optional " +
                "metallicReflectanceMap pair",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_REFLECTANCE_MAP",
            "capability",
            composed.reflectanceMap,
            [
                [
                    composed.reflectanceMap,
                    "a composed PBR variant binds reflectanceMap",
                ],
            ],
            "no composed PBR variant binds reflectanceMap",
            "src/material/pbr/set-metallic-reflectance.ts; fragments/" +
                "metallic-reflectance-fragment.ts binds the optional " +
                "reflectanceMap pair",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_SPEC_GLOSS",
            "capability",
            emit.specularGlossiness,
            [
                [
                    composed.specularGlossiness,
                    "a composed PBR variant binds the spec-gloss pair " +
                        "(specGlossTexture)",
                ],
            ],
            "no composed PBR variant binds the spec-gloss pair (a declared " +
                "KHR_materials_pbrSpecularGlossiness without a " +
                "specularGlossinessTexture composes the metallic-roughness " +
                "path)",
            "src/loader-gltf/gltf-ext-spec-gloss.ts (registry row " +
                "KHR_materials_pbrSpecularGlossiness) stamps " +
                "specGlossTexture; src/material/pbr/pbr-material.ts " +
                "_computePbrMaterialFeatures sets PBR_HAS_SPEC_GLOSS from it, " +
                "pbr-compose.ts _pbrLazyWgslNeeds supplies the spec-gloss " +
                "WGSL for that bit and pbr-template.ts binds the pair; the " +
                "workflow replacement has no scene half",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        checkedRow(
            "BBLITE_MATERIAL_OCCLUSION_UV2",
            "capability",
            emit.occlusionUv2,
            [
                [
                    composed.occlusionUv2,
                    "a composed PBR variant binds the dedicated uv2 " +
                        "occlusion pair (occlusionTexture)",
                ],
            ],
            "no composed PBR variant binds the dedicated uv2 occlusion pair",
            "src/material/pbr/pbr-template-ext.ts: a dedicated occlusion " +
                "texture pair sampled at uv2 when the uv2 mask carries " +
                "_hasOcclusionUv2 (occlusionTexture.texCoord === 1, " +
                "stamped by src/loader-gltf/gltf-material.ts " +
                "assemblePbrPropsExt)",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "variant table",
            ],
        ),
        row(
            "BBLITE_MATERIAL_STANDARD_BUMP",
            "capability",
            composed.standardBump,
            composed.standardBump
                ? "a composed Standard variant binds the pin's bump pair " +
                      "(bT/bS)"
                : "no composed Standard variant binds a bump texture",
            "src/material/standard/fragments/normal-map-fragment.ts: the " +
                "pinned Standard material composes its normal-map fragment " +
                "for a material with a bumpTexture " +
                "(src/loader-babylon/load-babylon.ts TEX_SLOTS); " +
                "upstream-lower derives the define, the slot row and the " +
                "generated loader's bump slot from the composed set through " +
                "the same variantBindings walk",
            [
                "render_capabilities.hpp",
                "material_texture_slots.hpp",
                "loader flag",
            ],
        ),
        row(
            "BBLITE_MATERIAL_PARALLAX_OCCLUSION",
            "capability",
            composed.parallaxOcclusion,
            composed.parallaxOcclusion
                ? "a composed PBR or Standard variant samples the parallax " +
                      "height texture"
                : "no composed variant composes parallax occlusion",
            "src/material/pbr/fragments/parallax-occlusion-fragment.ts " +
                "pbrParallaxOcclusionExt and src/material/standard/fragments/" +
                "std-parallax-occlusion-fragment.ts stdParallaxOcclusionExt " +
                "compose the marching for a material whose " +
                "src/material/parallax/parallax-occlusion.ts props name a " +
                "height texture; upstream-lower derives the define and the " +
                "height slot row from the composed set",
            ["render_capabilities.hpp", "material_texture_slots.hpp"],
        ),
        row(
            "BBLITE_MATERIAL_STANDARD_PARALLAX",
            "capability",
            composed.standardParallaxParams,
            composed.standardParallaxParams
                ? "a composed Standard variant binds the parallax " +
                      "parameter block"
                : "no composed Standard variant binds parallax parameters",
            "src/material/standard/fragments/std-parallax-occlusion-" +
                "fragment.ts: stdParallaxOcclusionExt binds its own " +
                "parameter block (_bind) beside the Standard material's " +
                "uniforms",
            ["render_capabilities.hpp", "standard_variants.hpp"],
        ),
        row(
            "BBLITE_MATERIAL_STANDARD_REFLECTION",
            "capability",
            composed.standardReflection,
            composed.standardReflection
                ? "a composed Standard variant binds the pin's 2D " +
                      "reflection pair (rT/rS)"
                : "no composed Standard variant binds a 2D reflection",
            "src/material/standard/fragments/std-reflection-fragment.ts: " +
                "the pinned Standard material composes its std-reflection " +
                "fragment for a non-cube reflectionTexture " +
                "(src/loader-babylon/load-babylon.ts TEX_SLOTS, skipIf " +
                "isCube); upstream-lower derives the define from the " +
                "composed set through the same variantBindings walk",
            ["render_capabilities.hpp", "material_texture_slots.hpp"],
        ),
        checkedRow(
            "BBLITE_SHADOWS_ESM",
            "capability",
            shadows.esm,
            [
                // A conjunction with the families that HAVE a caster
                // material view, which is what the define gates -- and all
                // three do: the Standard and PBR ones through their own
                // `esm-shadow-view.ts`, the node one as a second composed
                // module of the graph itself.
                [
                    has("shadow:esm") && standardVariantCount > 0,
                    "scene source reached shadow:esm and the scene " +
                        "composes Standard variants",
                ],
                [
                    has("shadow:esm") && variantCount > 0,
                    "scene source reached shadow:esm and the scene " +
                        "composes PBR variants",
                ],
                [
                    has("shadow:esm") &&
                        (nodeShadowReceiverCount > 0 ||
                            nodeEsmCasterCount > 0 ||
                            nodePcfCasterCount > 0),
                    "scene source reached shadow:esm and a composed node " +
                        "graph receives or casts",
                ],
            ],
            has("shadow:esm")
                ? "reached shadow:esm but composes no material family"
                : "not reached",
            "src/shadow/esm-directional-shadow-generator.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_STANDARD_SHADOWS",
            "capability",
            shadows.standard,
            [
                // One reason, because the define is a CONJUNCTION: the
                // receiver fragment this port composes is the Standard
                // family's, so a scene reaching a generator with no
                // Standard variant compiles no shadow code at all.
                [
                    (has("shadow:pcf") || has("shadow:esm")) &&
                        standardVariantCount > 0,
                    "scene source reached a shadow generator and the scene " +
                        "composes Standard variants",
                ],
            ],
            shadows.reached
                ? "reached a shadow generator but composes no Standard " +
                      "variant"
                : "not reached",
            "src/material/standard/fragments/std-shadow-fragment.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_PBR_SHADOWS",
            "capability",
            shadows.pbr,
            [
                // The same conjunction for the other receiver family:
                // `createPbrShadowFragment` wraps the same pinned core, so a
                // scene reaching a generator with no PBR variant compiles
                // none of the PBR receiver's bind path.
                [
                    (has("shadow:pcf") || has("shadow:esm")) &&
                        variantCount > 0,
                    "scene source reached a shadow generator and the scene " +
                        "composes PBR variants",
                ],
            ],
            shadows.reached
                ? "reached a shadow generator but composes no PBR variant"
                : "not reached",
            "src/material/pbr/fragments/pbr-shadow-fragment.ts",
            ["render_capabilities.hpp"],
        ),
        // The engine's own option. `createEngine` refuses it without
        // `useHighPrecisionMatrix`, which gates the width every composed
        // matrix is stored at -- the frame and the width are two flags and
        // two rows. A plain row rather than a checked one: there is one
        // derivation here, and `checkedRow` over it would compare an
        // expression against itself.
        row(
            "BBLITE_FLOATING_ORIGIN",
            "capability",
            has("renderer:floating-origin"),
            has("renderer:floating-origin")
                ? "scene source created its engine with useFloatingOrigin"
                : "not reached",
            "src/large-world/floating-origin.ts",
            ["render_capabilities.hpp", "renderer plan"],
        ),
        checkedRow(
            "BBLITE_NODE_SHADOWS",
            "capability",
            shadows.node,
            [
                // The node family's own half. Unlike the two composed
                // families this is not "a generator plus a variant": a node
                // graph's receiver is bindings appended to its OWN group 1
                // and its caster is a second module of that same graph, so
                // what reaches it is a composed graph that carries one or
                // the other.
                [
                    (has("shadow:pcf") || has("shadow:esm")) &&
                        (nodeShadowReceiverCount > 0 ||
                            nodeEsmCasterCount > 0 ||
                            nodePcfCasterCount > 0),
                    "scene source reached a shadow generator and a composed " +
                        "node graph receives or casts",
                ],
            ],
            shadows.reached
                ? "reached a shadow generator but no node graph receives " +
                      "or casts"
                : "not reached",
            "src/material/node/node-shadow.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_SHADOW_RECEIVERS",
            "capability",
            shadows.receivers,
            [
                // The generator half, which no material family owns: the
                // maps, samplers, receiver blocks and caster pass exist for
                // whichever family composed a receiver to sample them.
                [
                    (has("shadow:pcf") || has("shadow:esm")) &&
                        (standardVariantCount > 0 || variantCount > 0),
                    "scene source reached a shadow generator and the scene " +
                        "composes a receiver in some family",
                ],
                // The node family reaches the same generator half without
                // composing a variant of its own: its receiver appends to
                // the graph's group 1 and mixes by a per-mesh uniform, and
                // its caster is a second module of that graph.
                [
                    (has("shadow:pcf") || has("shadow:esm")) &&
                        (nodeShadowReceiverCount > 0 ||
                            nodeEsmCasterCount > 0 ||
                            nodePcfCasterCount > 0),
                    "scene source reached a shadow generator and a composed " +
                        "node graph receives or casts",
                ],
            ],
            shadows.reached
                ? "reached a shadow generator but composes no receiver"
                : "not reached",
            "src/shader/fragments/shadow-fragment-core.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_PINNED_BACKGROUNDS",
            "capability",
            backgroundFeatures.some(has),
            backgroundFeatures.map((feature): readonly [boolean, string] => [
                has(feature),
                `scene source reached ${feature}`,
            ]),
            "not reached",
            "src/loader-env/load-env.ts",
            ["render_capabilities.hpp"],
        ),
        checkedRow(
            "BBLITE_SPLAT_SH",
            "capability",
            has("loader:splat-sh"),
            [
                [
                    has("loader:splat-sh"),
                    "a packaged Gaussian cloud parsed to a non-zero " +
                        "spherical-harmonic degree",
                ],
            ],
            "no packaged cloud carries harmonics",
            "src/loader-splat/load-splat.ts#attachParsedSplat (the " +
                "parsed.sh && parsed.shDegree fork) + " +
                "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts",
            ["render_capabilities.hpp", "deployed shaders"],
        ),
        checkedRow(
            "BBLITE_SPLAT_SH_TEXTURES",
            "capability",
            has("loader:splat-sh"),
            [
                [
                    has("loader:splat-sh"),
                    "the rgba32uint payloads that degree's bind-group " +
                        "layout appends at binding 6",
                ],
            ],
            "no packaged cloud carries harmonics",
            "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts " +
                "SH_TEXTURE_COUNT, indexed by the parsed degree",
            ["render_capabilities.hpp", "deployed shaders"],
        ),
        row(
            "BBLITE_PBR_VARIANTS",
            "capability",
            variantCount > 0,
            variantCount > 0
                ? `${variantCount} variant(s) composed by the pin over ` +
                      "the scene's materials, mesh feature sets, and scene arms"
                : "no glTF or scene-code PBR materials compose variants",
            "the pin's own composed PBR stages " +
                "(src/material/pbr/pbr-template.ts and its fragments), one " +
                "file per distinct variant, replacing the transcribed " +
                "per-scene fragment",
            ["render_capabilities.hpp", "variant table"],
        ),
        row(
            "BBLITE_STANDARD_VARIANTS",
            "capability",
            standardVariantCount > 0,
            standardVariantCount > 0
                ? `${standardVariantCount} Standard variant(s) composed ` +
                      "by the pin over the scene's .babylon and scene-code " +
                      "Standard materials"
                : "no Standard materials compose variants",
            "the pin's own composed Standard stages " +
                "(src/material/standard/standard-template.ts and its " +
                "fragments), emitted as standard_variants.hpp beside the " +
                "composed stages",
            ["render_capabilities.hpp", "variant table"],
        ),
        row(
            "BBLITE_NODE_VARIANTS",
            "capability",
            nodeVariantCount > 0,
            nodeVariantCount > 0
                ? `${nodeVariantCount} node graph(s) compiled by the ` +
                      "pin's own node-material emitter for this scene"
                : "no node materials compile graphs",
            "the pin's own node-material emitter " +
                "(src/material/node/node-material.ts " +
                "parseNodeMaterialFromSnippet), one module per graph, " +
                "emitted as node_variants.hpp beside the two stages each " +
                "deploys",
            ["render_capabilities.hpp", "variant table"],
        ),
        checkedRow(
            "BBLITE_NODE_GEOMETRY_VARIANTS",
            "capability",
            nodeGeometryViewCount > 0,
            [
                // A conjunction, like the two receiver families' rows: a
                // geometry view is a THIRD module of a composed graph, and
                // what reaches it is a geometry-renderer task drawing that
                // graph. A scene with graphs and no task composes none, and
                // so does a scene with a task and no graph.
                [
                    nodeVariantCount > 0 && emit.geometryOutputTasks.length > 0,
                    `${nodeGeometryViewCount} geometry view(s) composed ` +
                        `from ${nodeVariantCount} node graph(s) over ` +
                        `${emit.geometryOutputTasks.length} ` +
                        "geometry-renderer task(s)",
                ],
            ],
            nodeVariantCount > 0
                ? "node graphs compose, but the scene registers no " +
                      "geometry-renderer task"
                : "no node materials compile graphs",
            "the pin's own node geometry view " +
                "(src/material/node/node-geometry-view.ts " +
                "createNodeGeometryMaterialView, and " +
                "node-geometry-renderable.ts ensureGeometryResources / " +
                "ensureGeometryCompile), one module per (graph, task), " +
                "emitted into node_variants.hpp beside the colour view",
            ["render_capabilities.hpp", "variant table", "renderer plan"],
        ),
        // The three derived defines. `render_capabilities.hpp` states each as
        // a preprocessor expression over the three counts above; the rows
        // derive the same disjunctions from the same emit options, so the
        // inventory names which family switched the shared machinery on.
        row(
            "BBLITE_PINNED_MATERIALS",
            "capability",
            variantCount > 0 ||
                standardVariantCount > 0 ||
                nodeVariantCount > 0,
            variantCount > 0 || standardVariantCount > 0 || nodeVariantCount > 0
                ? "derived: a composed family " +
                      `(${[
                          ...(variantCount > 0 ? ["PBR"] : []),
                          ...(standardVariantCount > 0 ? ["Standard"] : []),
                          ...(nodeVariantCount > 0 ? ["node"] : []),
                      ].join(", ")}) draws through the pin's own group scheme`
                : "no composed family reaches the pinned group scheme",
            "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 " +
                "|| BBLITE_NODE_VARIANTS > 0` gates the shared per-pass " +
                "scene/lights frame state the three composed families bind",
            ["render_capabilities.hpp"],
        ),
        row(
            "BBLITE_PINNED_MATERIAL_VARIANTS",
            "capability",
            variantCount > 0 || standardVariantCount > 0,
            variantCount > 0 || standardVariantCount > 0
                ? "derived: a material family " +
                      `(${[
                          ...(variantCount > 0 ? ["PBR"] : []),
                          ...(standardVariantCount > 0 ? ["Standard"] : []),
                      ].join(", ")}) reaches the thin-instance arm and the ` +
                      "geometry contract"
                : "no material family composes variants",
            "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0` " +
                "gates the two material families' thin-instance arm and " +
                "geometry contract, which a node graph does not reach",
            ["render_capabilities.hpp"],
        ),
        row(
            "BBLITE_GEOMETRY_TASK_FAMILIES",
            "capability",
            variantCount > 0 ||
                standardVariantCount > 0 ||
                nodeGeometryViewCount > 0,
            variantCount > 0 ||
                standardVariantCount > 0 ||
                nodeGeometryViewCount > 0
                ? "derived: a family with an MRT arm " +
                      `(${[
                          ...(variantCount > 0 ? ["PBR"] : []),
                          ...(standardVariantCount > 0 ? ["Standard"] : []),
                          ...(nodeGeometryViewCount > 0 ? ["node"] : []),
                      ].join(", ")}) can draw into a geometry-output task`
                : "no family composes a geometry-output arm",
            "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 " +
                "|| BBLITE_NODE_GEOMETRY_VARIANTS > 0` gates a geometry " +
                "task's own frame state -- its view-projection and the " +
                "gpUniforms block built from it -- which belongs to the " +
                "task rather than to any one family",
            ["render_capabilities.hpp"],
        ),
        // Three defines gating what other generated headers carry. Each is
        // written from the same reach the row states, so a plain row: there
        // is one derivation.
        row(
            "BBLITE_HAS_TAA",
            "capability",
            taa,
            taa
                ? "a composed post-process composite is the pin's TAA task"
                : has("renderer:post-process")
                  ? "reached post-process but no composite is the TAA task"
                  : "not reached",
            "src/frame-graph/taa-post-process.ts createTaaPostProcessTask: " +
                "the lowered post-process header carries the jitter, " +
                "history and scene-UBO blocks only for a scene composing " +
                "the TAA composite",
            ["render_capabilities.hpp", "frame_graph_post_process.hpp"],
        ),
        row(
            "BBLITE_STANDARD_PLUGIN_TEXTURES",
            "capability",
            emit.standardPluginBindings?.some((list) => list.length > 0) ??
                false,
            emit.standardPluginBindings?.some((list) => list.length > 0)
                ? "composed Standard plugins declare texture bindings"
                : "no Standard plugin texture bindings",
            "src/material/plugin/std-plugin-bridge.ts: composed plugin bindings",
            ["render_capabilities.hpp", "standard_variants.hpp"],
        ),
        row(
            "BBLITE_STANDARD_SKELETON",
            "capability",
            has("material:standard-skeleton") && standardVariantCount > 0,
            has("material:standard-skeleton") && standardVariantCount > 0
                ? "scene source reached enableStandardSkeleton and the " +
                      "scene composes Standard variants"
                : has("material:standard-skeleton")
                  ? "reached enableStandardSkeleton but composes no " +
                    "Standard variant"
                  : "not reached",
            "src/material/standard/fragments/std-skeleton-fragment.ts " +
                "stdSkeletonExt, registered by " +
                "src/material/standard/enable-standard-mesh-features.ts " +
                "enableStandardSkeleton",
            ["render_capabilities.hpp", "standard_variants.hpp"],
        ),
        row(
            "BBLITE_STANDARD_VERTEX_ALPHA",
            "capability",
            has("mesh:vertex-alpha") && has("renderer:scene"),
            has("mesh:vertex-alpha") && has("renderer:scene")
                ? "scene source reached mesh:vertex-alpha in a rendered scene"
                : "not reached",
            "src/material/standard/standard-renderable.ts " +
                "buildStandardMeshRenderables colour alpha: hasVertexAlpha " +
                "adds VERTEX_ALPHA | MATERIAL_ALPHA_BLEND to the feature " +
                "word",
            ["render_capabilities.hpp", "renderer_plan.hpp"],
        ),
    ];
}

const codecProvenance =
    "native-architecture: the pinned engine decodes images through the " +
    "browser; the native build links a codec per reached content type " +
    "and packaging ships its runtime (docs/features.md)";

function codecRows(inputs: FeatureActivationInputs): FeatureActivationRow[] {
    return imageCodecs.map(({ codec, mimeType }) => {
        const reached = inputs.imageCodecs.includes(codec);
        return row(
            codec,
            "codec",
            reached,
            reached
                ? `a materialized asset needs ${mimeType} decoding`
                : `no materialized asset needs ${mimeType} decoding`,
            codecProvenance,
            ["features.cmake", "vcpkg manifest"],
        );
    });
}

function emitOptionRows(
    inputs: FeatureActivationInputs,
): FeatureActivationRow[] {
    const { emit, features } = inputs;
    const customShaderFamilies = emit.spriteCustomShaders
        .map((shader) => shader.family)
        .join(", ");
    return [
        checkedRow(
            "nonTrianglePrimitives",
            "emit-option",
            emit.nonTrianglePrimitives,
            [
                [
                    inputs.specialization.nonTrianglePrimitives,
                    "a glTF primitive has mode !== 4",
                ],
            ],
            "every glTF primitive is a triangle list (or there are " +
                "no glTF assets)",
            "src/loader-gltf/gltf-feature-registry.ts primitive row, the " +
                "anyPrimitive(mode !== 4) half -> gltf-feature-primitive.js; " +
                "the hasNegDetNode half is unconditional inline code in the " +
                "generated loader (clockwise_front_face)",
            ["loader flag"],
        ),
        plannedRow(
            "nodeVisibility",
            "emit-option",
            inputs.activation.nodeVisibility,
            "no asset uses KHR_node_visibility and no scene code " +
                "writes mesh.visible",
            "src/scene/scene-node.ts visible?: boolean; " +
                "src/loader-gltf/gltf-feature-registry.ts: " +
                "KHR_node_visibility -> gltf-ext-node-visibility.js",
            ["loader flag", "renderer plan"],
        ),
        checkedRow(
            "animationPointer",
            "emit-option",
            emit.animationPointer,
            [
                [
                    inputs.specialization.animationPointer,
                    "an asset uses KHR_animation_pointer",
                ],
            ],
            "no asset uses KHR_animation_pointer",
            "src/loader-gltf/gltf-feature-registry.ts: " +
                "KHR_animation_pointer -> gltf-feature-animation-pointer.js",
            ["loader flag"],
        ),
        checkedRow(
            "gltfInteractivity",
            "emit-option",
            emit.gltfInteractivity ?? false,
            [
                [
                    inputs.specialization.interactivity,
                    "an asset carries the KHR_interactivity extension",
                ],
            ],
            "no asset carries the KHR_interactivity extension",
            "src/loader-gltf/gltf-feature-registry.ts: the " +
                "j.extensions?.KHR_interactivity predicate -> " +
                "gltf-feature-interactivity.js",
            ["loader flag"],
        ),
        checkedRow(
            "animationPointerMaterials",
            "emit-option",
            emit.animationPointerMaterials,
            [
                [
                    inputs.specialization.animationPointer &&
                        inputs.specialization.animationPointerMaterials,
                    "a KHR_animation_pointer channel targets /materials/...",
                ],
            ],
            "no animation-pointer channel targets materials",
            "the pinned animation-pointer split: material targets pull " +
                "their own writers (src/loader-gltf/animation-pointer-ext.ts) " +
                "while the base module resolves node targets, so a " +
                "node-only scene never carries the material half",
            ["loader flag"],
        ),
        checkedRow(
            "gaussianSplats",
            "emit-option",
            emit.gaussianSplats,
            [
                [
                    inputs.specialization.gaussianSplats,
                    "an asset uses KHR_gaussian_splatting (its GS primitives " +
                        "were converted to the pin's own splat rows at " +
                        "packaging, and the loader builds one cloud per row " +
                        "buffer and registers it through the container's scene " +
                        "hook)",
                ],
            ],
            "no asset uses KHR_gaussian_splatting",
            "src/loader-gltf/gltf-feature-registry.ts: " +
                "KHR_gaussian_splatting -> " +
                "gltf-feature-gaussian-splatting.js; its preParse strips " +
                "the GS primitives and its applyAsset packs the rows " +
                "src/loader-splat/load-splat.ts#attachParsedSplat consumes",
            ["loader flag"],
        ),
        row(
            "imageBasedLighting",
            "emit-option",
            emit.imageBasedLighting,
            emit.imageBasedLighting
                ? "an asset's executed IBL plan installs the " +
                      "asset's own environment, adds the pinned BRDF LUT " +
                      "asset, and joins environment:ibl"
                : "no asset's executed IBL plan installs an environment",
            "src/loader-gltf/gltf-ext-lights-image-based.ts",
            ["renderer plan"],
        ),
        checkedRow(
            "punctualLights",
            "emit-option",
            emit.punctualLights,
            [
                [
                    emit.assetLightNodes !== undefined,
                    "an asset's executed light plan registers punctual light nodes",
                ],
            ],
            "no asset registers a punctual light node",
            "src/loader-gltf/gltf-feature-lights-punctual.ts " +
                "(KHR_lights_punctual)",
            ["renderer plan"],
        ),
        row(
            "standardLightLists",
            "emit-option",
            emit.standardLightLists,
            emit.standardLightLists
                ? "a .babylon point light names included/excluded meshes"
                : "no .babylon light names the meshes it applies to",
            "src/loader-babylon/load-babylon.ts " +
                "includedOnlyMeshesIds/excludedMeshesIds; the pinned engine " +
                "keeps a per-mesh light set (src/render/lights-ubo.ts) the " +
                "Standard uniform block expresses only when an asset " +
                "declares one",
            ["loader flag", "renderer plan"],
        ),
        row(
            "dispersion",
            "emit-option",
            emit.dispersion,
            emit.dispersion
                ? "a composed PBR variant refracts with the pin's " +
                      "chromatic dispersion"
                : "no composed PBR variant carries a dispersion",
            "src/material/pbr/fragments/refraction-rtt-fragment.ts reads " +
                "_subsurface.refraction.dispersion off the material the " +
                "executed src/loader-gltf/gltf-ext-dielectric.ts stamped " +
                "(needsDispersion); the renderer lowering asserts the pin's " +
                "dispersion formulas only where a composed variant carries " +
                "the arm",
            ["renderer plan"],
        ),
        row(
            "idDiagnostics",
            "emit-option",
            emit.idDiagnostics,
            emit.idDiagnostics
                ? "--id-diagnostics passed on the command line"
                : "not requested",
            "native-architecture: a generation-time diagnostics option " +
                "with no upstream counterpart; adds ID outputs to the " +
                "composed shaders",
            ["renderer plan"],
        ),
        checkedRow(
            "gpuInstanceColors",
            "emit-option",
            emit.gpuInstanceColors,
            [
                [
                    features.includes("mesh:thin-instance-colors"),
                    "scene source reached mesh:thin-instance-colors, so " +
                        "the instance vertex layout widens by the pin's " +
                        "colour lane",
                ],
            ],
            "no thin-instance colour stream",
            "src/mesh/thin-instance.ts setThinInstanceColors: the pin " +
                "appends its own per-instance colour lane to the instance " +
                "layout when a material reads it",
            ["render_capabilities.hpp"],
        ),
        row(
            "pinnedSkeletonPalette",
            "emit-option",
            emit.pinnedSkeletonPalette ?? false,
            (emit.pinnedSkeletonPalette ?? false)
                ? "the composed variants carry the pin's own skeleton " +
                      "mesh bit, so the bone palette rides its per-bone " +
                      "texture (which caps no joint count)"
                : "no composed variant carries the skeleton bit; diagnostic " +
                      "captures upload an unbounded storage bone palette",
            "src/loader-gltf/gltf-feature-skeleton.ts: the pin uploads " +
                "its bone palette as a per-bone texture; which transport " +
                "a scene takes is decided by whether its composed " +
                "variants carry the pinned skeleton mesh bit " +
                "(pinnedFeaturesCarrySkeleton over the renderable " +
                "mesh-feature table, cli-generate.ts)",
            ["loader flag"],
        ),
        row(
            "spriteCustomShaders",
            "emit-option",
            emit.spriteCustomShaders.length > 0,
            emit.spriteCustomShaders.length > 0
                ? `${emit.spriteCustomShaders.length} scene-code custom ` +
                      "fragment(s) composed into the pin's own builder(s): " +
                      customShaderFamilies
                : "no scene-code sprite-family custom shaders",
            "src/sprite/sprite-custom-shader.ts makeCustomSpriteWgsl + " +
                "src/sprite/billboard-custom-shader.ts " +
                "makeCustomBillboardWgsl: the pin composes one custom " +
                "module per family from the same prologue with the " +
                "caller's fragment spliced in",
            ["deployed shaders"],
        ),
        row(
            "effects",
            "emit-option",
            emit.effects.length > 0,
            emit.effects.length > 0
                ? `${emit.effects.length} createEffectWrapper ` +
                      "descriptor(s), each composed as the pin's own " +
                      "fullscreen vertex stage plus the caller's fragment " +
                      "and deployed under both entry points"
                : "no effect wrappers",
            "src/effect/effect-renderer.ts createEffectWrapper " +
                "(DEFAULT_VERTEX_WGSL plus the caller's fragment); the " +
                "emitted effect_variants.hpp carries each descriptor's " +
                "uniform layout",
            ["deployed shaders"],
        ),
        row(
            "plainSpriteLayer",
            "emit-option",
            emit.plainSpriteLayer,
            emit.plainSpriteLayer
                ? "a scene-code layer draws the stock sprite program"
                : "every scene-code layer opts into a custom shader, so " +
                      "the stock program deploys only if a node-particle " +
                      "bridge needs it (the bridges answer for their own " +
                      "layers from the pin's pass table)",
            "src/sprite/sprite-pipeline.ts makeSpriteWgsl: the stock " +
                "program deploys only where a plain layer draws with it; " +
                "upstream-lower.ts ORs this option with the " +
                "node-particle-derived plain half",
            ["deployed shaders"],
        ),
        row(
            "plainBillboardSystem",
            "emit-option",
            emit.plainBillboardSystem,
            emit.plainBillboardSystem
                ? "a scene-code system draws the stock billboard program"
                : "every scene-code system opts into a custom shader, so " +
                      "the stock program deploys only if a node-particle " +
                      "system needs it (mode 4's second pass draws the " +
                      "stock program over the same instances)",
            "src/sprite/billboard-pipeline.ts makeBillboardWgsl: the " +
                "stock program deploys only where a plain system draws with " +
                "it; upstream-lower.ts ORs this option with the " +
                "node-particle-derived plain half",
            ["deployed shaders"],
        ),
    ];
}

function compositionRows(
    inputs: FeatureActivationInputs,
): FeatureActivationRow[] {
    const { composition, emit, features } = inputs;
    const variantCount = (emit.pinnedVariants ?? []).length;
    const standardVariantCount = (emit.pinnedStandardVariants ?? []).length;
    const nodeVariantCount = (emit.nodeVariants ?? []).length;
    const taskCount = emit.geometryOutputTasks.length;
    const passCount = emit.postProcessTasks.length;
    const kinds = composition.lightKinds;
    // The two sprite-family halves compose independently; the row names
    // whichever this scene reached.
    const spriteFamilies = [
        ...(features.includes("renderer:sprite") ? ["2D sprite"] : []),
        ...(features.includes("renderer:canvas") ? ["Canvas2D"] : []),
        ...(features.includes("sprite:billboard") ? ["billboard"] : []),
    ];
    return [
        row(
            "scene-arms:light-modes",
            "composition",
            variantCount > 0,
            variantCount > 0
                ? "composed over light modes: no-light" +
                      (kinds.length > 0
                          ? `, single-light [${kinds.join(", ")}], multi-light`
                          : "") +
                      "; the runtime selects the arm its own light walk produces"
                : "no composed PBR variants consume the scene arms",
            "src/material/pbr/fragments/multilight-wgsl.ts and the " +
                "single-light modules; generation cannot know how many " +
                "lights end up affecting a mesh, so every reachable mode " +
                "is composed",
            ["variant table"],
        ),
        checkedRow(
            "scene-arms:tone-mapping",
            "composition",
            composition.toneMappingStates.includes(true),
            [
                [
                    features.includes("environment:env"),
                    "the upstream .env loader enables tone mapping",
                ],
                [
                    emit.imageBasedLighting,
                    "an asset-carried EXT_lights_image_based environment " +
                        "enables tone mapping",
                ],
                [
                    composition.mutableToneMappingEnabled,
                    "scene code can assign toneMappingEnabled at runtime, " +
                        "so both states are composed",
                ],
            ],
            "the reached loaders leave tone mapping off",
            "src/material/pbr/tone-mapping.ts (StandardToneMapping) via " +
                "src/scene/scene-image-processing.ts",
            ["variant table"],
        ),
        plannedRow(
            "linear-image-processing",
            "composition",
            inputs.activation.linearImageProcessing,
            "no transmission, so materials keep gamma-space image " +
                "processing",
            "src/frame-graph/transmission.ts _t: " +
                "enableSceneTransmission marks every material " +
                "_linearImageProcessing, so each composed fragment wraps " +
                "its processing tail in if(scene.vImageInfos.w >= 0.0) and " +
                "the retargeted linear pass runs with w = -1",
            ["variant table"],
        ),
        row(
            "scene-arms:geometry-output",
            "composition",
            taskCount > 0,
            taskCount > 0
                ? `${taskCount} geometry-output task(s); a PBR mesh drawn ` +
                      "in one resolves the pin's own MRT arm for that task's " +
                      "attachment list"
                : "no geometry-output tasks",
            "src/material/pbr/pbr-geometry-output-shader.ts (attachmentExpr)",
            ["variant table"],
        ),
        row(
            "post-process:stages",
            "composition",
            passCount > 0,
            passCount > 0
                ? `${passCount} post-process pass(es), composed by running ` +
                      `each effect's own factory: ${[
                          ...new Set(
                              emit.postProcessTasks.map(
                                  (task) => task.intrinsic,
                              ),
                          ),
                      ].join(", ")}`
                : "no post-process passes",
            "src/frame-graph/post-process-task.ts getShaderModule, over " +
                "each effect module's own _shader record",
            ["deployed shaders"],
        ),
        row(
            "standard-variants:stages",
            "composition",
            standardVariantCount > 0,
            standardVariantCount > 0
                ? `${standardVariantCount} Standard variant(s) composed ` +
                      "by the pin over the scene's .babylon and scene-code " +
                      "Standard materials, deployed under the variant-std- " +
                      "stems beside standard_variants.hpp"
                : "no Standard materials compose variants",
            "src/material/standard/standard-template.ts and its " +
                "fragments, composed per (material, mesh bits, scene arm) " +
                "by the pin's own Standard composer",
            ["variant table", "deployed shaders"],
        ),
        row(
            "node-variants:stages",
            "composition",
            nodeVariantCount > 0,
            nodeVariantCount > 0
                ? `${nodeVariantCount} node graph(s) compiled by the ` +
                      "pin's own node-material emitter, one module per " +
                      "graph deployed under both entry points beside " +
                      "node_variants.hpp"
                : "no node materials compile graphs",
            "src/material/node/node-material.ts " +
                "parseNodeMaterialFromSnippet + the pin's own " +
                "node-material emitter; each module keeps the pin's own " +
                "group scheme under the node- stems",
            ["variant table", "deployed shaders"],
        ),
        row(
            "splat:stages",
            "composition",
            features.includes("loader:splat"),
            features.includes("loader:splat")
                ? "the pin's own Gaussian-splat module, deployed whole and " +
                      "compiled at its two entry points (splat.vert/splat.frag)"
                : "no splat assets",
            "src/mesh/GaussianSplatting/gaussian-splatting-pipeline.ts " +
                "WGSL: the pin ships the module text itself; nothing " +
                "composes",
            ["deployed shaders"],
        ),
        row(
            "splat:shader-fragments",
            "composition",
            emit.splatShaderModule !== undefined,
            emit.splatShaderModule !== undefined
                ? "the pin's own applyGsFragments spliced this scene's " +
                      "GsShaderFragment plugins into the splat module and " +
                      "ran its field-name mangler over the result"
                : "no loadSplat call passed shader fragments",
            "src/mesh/GaussianSplatting/gaussian-splatting-pipeline.ts " +
                "applyGsFragments: upstream inlines its mangling table so " +
                "a plugin-free scene tree-shakes it away, and the call " +
                "site passing the list is the opt-in",
            ["deployed shaders"],
        ),
        row(
            "shader-material:programs",
            "composition",
            emit.shaderPrograms.length > 0,
            emit.shaderPrograms.length > 0
                ? `${emit.shaderPrograms.length} shader-material ` +
                      `program(s) composed into deployed stages: ${emit.shaderPrograms
                          .map((program) => program.name)
                          .join(", ")}`
                : "no shader materials (the line family, a mesh plus a " +
                      "ShaderMaterial, rides this list too)",
            "src/material/shader/shader-material.ts: each program's WGSL " +
                "composes through the scene-local variant table, and the " +
                "line system's own stages travel as one of these programs",
            ["deployed shaders"],
        ),
        row(
            "sprite-billboard:stages",
            "composition",
            spriteFamilies.length > 0,
            spriteFamilies.length > 0
                ? "the pinned sprite-family builders' modules, deployed " +
                      `whole for the reached permutations (${spriteFamilies.join(
                          ", ",
                      )})`
                : "no sprite or billboard renderer",
            "src/sprite/sprite-pipeline.ts makeSpriteWgsl + " +
                "src/sprite/billboard-pipeline.ts makeBillboardWgsl: the " +
                "pin's own builders, evaluated per reached " +
                "permutation (stock, custom, uv-scroll, cutout, " +
                "axis-locked, particle Multiply) and deployed whole; " +
                "the compaction re-homes their groups for SDL_GPU",
            ["deployed shaders"],
        ),
        row(
            "effect-wrapper:stages",
            "composition",
            emit.effects.length > 0,
            emit.effects.length > 0
                ? `${emit.effects.length} composed effect module(s): the ` +
                      "pin's fullscreen vertex stage concatenated with each " +
                      "caller's fragment, one module per descriptor"
                : "no effect wrappers compose stages",
            "src/effect/effect-renderer.ts createEffectWrapper: " +
                "DEFAULT_VERTEX_WGSL plus the caller's fragment, in one " +
                "module carrying both entry points",
            ["deployed shaders"],
        ),
    ];
}

/**
 * One variant-key creation-order row. The counts are the per-creation
 * `gltfAssetsBefore` values the compose layer uses to place scene rows among
 * glTF rows. An interleaved input records the composition path; an ordered
 * input records that the former refusal condition was checked and absent.
 */
function interleaveRow(
    name: string,
    kind: "mesh" | "PBR material",
    counts: readonly number[],
    gltfAssetCount: number,
    upstreamProvenance: string,
): FeatureActivationRow {
    const interleaved = counts.some((before) => before !== gltfAssetCount);
    if (interleaved) {
        return row(
            name,
            "composition",
            true,
            `composed ${counts.length} scene-code ${kind} creation(s) ` +
                `through ${gltfAssetCount} glTF load(s) in their recorded ` +
                "handle order",
            upstreamProvenance,
            ["variant table"],
        );
    }
    return row(
        name,
        "generation-refusal",
        false,
        counts.length > 0
            ? `checked ${counts.length} scene-code ${kind} ` +
                  `creation(s) against ${gltfAssetCount} glTF load(s): ` +
                  `every one was created after the last load, so the ` +
                  `creation-order key does not interleave`
            : `no scene-code ${kind} creations to check`,
        upstreamProvenance,
        ["generation gate"],
    );
}

function refusalRows(inputs: FeatureActivationInputs): FeatureActivationRow[] {
    const { specialization: spec, emit, features, gltfAssetNames } = inputs;
    const checkedAssets =
        gltfAssetNames.length > 0
            ? `checked ${gltfAssetNames.length} glTF asset(s) ` +
              `(${gltfAssetNames.join(", ")})`
            : "no glTF assets to check";
    const gate: readonly FeatureActivationConsumer[] = ["generation gate"];
    // The frozen constant's own value, when the caller read it from the
    // pin. A checked count above it is the same drift `checkedRow`
    // refuses on: the gate would have thrown before rows were built.
    if (
        inputs.pinnedMaxLights !== undefined &&
        emit.assetLightNodes !== undefined &&
        emit.assetLightNodes.count > inputs.pinnedMaxLights
    ) {
        refuseGeneration(
            "refusal:max-lights",
            `feature-activation: row 'refusal:max-lights' records a ` +
                `light-node count of ${emit.assetLightNodes.count} ` +
                `above the pinned MAX_LIGHTS of ` +
                `${inputs.pinnedMaxLights}, but generation proceeded; ` +
                `the upstream-lower.ts gate no longer mirrors the ` +
                `activation table.`,
        );
    }
    const maxLightsSuffix =
        inputs.pinnedMaxLights !== undefined
            ? ` = ${inputs.pinnedMaxLights}`
            : "";
    return [
        row(
            "refusal:pin-implemented-extension",
            "generation-refusal",
            false,
            `${checkedAssets}: every declared extension is either lowered ` +
                "end to end or ignored identically by both sides",
            "src/loader-gltf/gltf-feature-registry.ts extension->module " +
                "rows, parsed from the pin's own AST, plus the named " +
                "pin-only loader extensions (spec-gloss, anisotropy, " +
                "diffuse-transmission, variants -- basisu left that list " +
                "when packaging began resolving it away); an extension the " +
                "pinned loader implements and this port does not would " +
                "silently render a different image, so it refuses at " +
                "generation",
            gate,
        ),
        row(
            "refusal:sparse-accessors",
            "generation-refusal",
            false,
            `${checkedAssets}: no accessor carries a sparse block`,
            "src/loader-gltf/gltf-feature-registry.ts sparse-accessor " +
                "predicate -> gltf-feature-sparse.js (the pinned loader " +
                "reads them; this port refuses at generation instead of " +
                "throwing at load)",
            gate,
        ),
        row(
            "refusal:orm-shapes",
            "generation-refusal",
            false,
            `${checkedAssets}: no un-lowered occlusion/metallic-roughness ` +
                "shape (occlusion on TEXCOORD_1 beside metallic-roughness, " +
                "occlusion past uv2, or distinct ORM images)",
            "src/loader-gltf/gltf-ext-orm.ts (needsOrmComposite in the " +
                "registry): upstream composites occlusion and " +
                "metallic-roughness images on a canvas; the shapes this " +
                "port does not lower refuse at generation",
            gate,
        ),
        row(
            "refusal:max-lights",
            "generation-refusal",
            false,
            emit.assetLightNodes !== undefined
                ? `checked: the largest per-asset KHR_lights_punctual ` +
                      `light-node count is ${emit.assetLightNodes.count} ` +
                      `(${emit.assetLightNodes.asset}), within the frozen ` +
                      `pinned MAX_LIGHTS${maxLightsSuffix}`
                : "no glTF asset carries KHR_lights_punctual light nodes" +
                      (inputs.pinnedMaxLights !== undefined
                          ? ` (frozen pinned MAX_LIGHTS${maxLightsSuffix})`
                          : ""),
            "src/loader-gltf/gltf-feature-lights-punctual.ts setMaxLights: " +
                "the pin grows MAX_LIGHTS (src/light/types.ts) at run time; " +
                "this port freezes the constant and the native writers stop " +
                "at it, so an asset exceeding it refuses at generation " +
                "instead of silently unlighting the excess",
            gate,
        ),
        ...(inputs.interleave === undefined
            ? []
            : [
                  interleaveRow(
                      "refusal:scene-mesh-interleave",
                      "mesh",
                      inputs.interleave.sceneMeshGltfAssetsBefore,
                      inputs.interleave.gltfAssetCount,
                      "native-architecture: the generated variant table " +
                          "keys renderables by creation-order mesh handle " +
                          "(each glTF load appends its renderables in the " +
                          "pinned loader's node-order walk while scene-code " +
                          "builders append where reached; recordSceneMesh in " +
                          "compiler.ts records gltfAssetsBefore per creation, " +
                          "and compose-pipeline.ts interleaves those rows); " +
                          "the pin composes shaders at run time and keys no " +
                          "static table",
                  ),
                  interleaveRow(
                      "refusal:scene-material-interleave",
                      "PBR material",
                      inputs.interleave.scenePbrMaterialGltfAssetsBefore,
                      inputs.interleave.gltfAssetCount,
                      "native-architecture: the generated variant table " +
                          "keys materials by creation-order handle (each " +
                          "glTF load and scene-code creation appends where " +
                          "reached; compilePbrMaterialOptions records " +
                          "gltfAssetsBefore per creation, and " +
                          "compose-pipeline.ts maps those rows to absolute " +
                          "handles); the pin composes per-material at run " +
                          "time and keys no static table",
                  ),
              ]),
        row(
            "refusal:physics-shapes",
            "generation-refusal",
            false,
            features.includes("physics:aggregate")
                ? "checked: every reached physics shape names one of the " +
                      "primitive shapes createPrimitivePhysicsShapeHandle " +
                      "builds, or one of the two createPhysicsShape derives " +
                      "from a mesh"
                : "no physics shapes to check",
            "src/physics/havok.ts createPhysicsShape: the reached slice is " +
                "the four mesh-free primitives plus the mesh-derived " +
                "CONVEX_HULL and MESH; CONTAINER and HEIGHTFIELD refuse at " +
                "the intrinsic (src/compiler/intrinsics/physics.ts) rather " +
                "than at the pin's own throw inside createPhysicsShape",
            gate,
        ),
        row(
            "refusal:ktx-format",
            "generation-refusal",
            false,
            features.includes("texture:compressed")
                ? "checked: every loadKtxTexture2D call lists a " +
                      "supported block-compression suffix; packaged BC/ASTC " +
                      "candidates retain source order for device selection"
                : "no compressed-texture loads to check",
            "src/texture/compressed-formats.ts: the pin keeps every " +
                "suffix whose device feature the adapter reports and falls " +
                "back to the base image; generation retains native BC/ASTC " +
                "candidates (src/compiler/compressed-texture.ts). Unsupported " +
                "families, missing assets, incompatible variant dimensions/" +
                "samplers and uncompressed fallback refuse explicitly",
            gate,
        ),
        row(
            "refusal:splat-format",
            "generation-refusal",
            false,
            features.includes("loader:splat")
                ? "checked: every splat asset parsed as plain PLY or the " +
                      ".splat row layout"
                : "no splat assets to check",
            "src/loader-splat/splat-data.ts: a compressed or " +
                "spherical-harmonic PLY needs the pin's second parser and " +
                "its own SH pipeline, and a .spz/.sog its own pinned " +
                "loader, run at generation. The packager refuses anything " +
                "else rather than emitting a row buffer the renderer would " +
                "draw wrong " +
                "(src/splat-packager.ts), and holds the same tripwire over " +
                "a KHR_gaussian_splatting cloud the pinned feature hands " +
                "back with SH coefficients — which its degree-0 conversion " +
                "cannot do today",
            gate,
        ),
        row(
            "refusal:node-particle-live-set",
            "generation-refusal",
            false,
            (emit.nodeParticles ?? []).length > 0
                ? `checked ${(emit.nodeParticles ?? []).length} frozen ` +
                      "node-particle system(s): every registered one holds " +
                      "updateSpeed 0 with a further step measured as the " +
                      "identity, and every one carries an unflipped texture"
                : "no frozen node-particle systems to check",
            "src/particle/particle-scene.ts registerNodeParticleSet " +
                "installs the pin's per-frame animate+sync callback, which " +
                "one frozen state answers only when a further step is the " +
                "identity; a live set (updateSpeed != 0 or a step that " +
                "moves particles), a texture-less system, or a " +
                "flipped-upload texture block refuses at generation " +
                "(src/lowering/node-particle-lowerer.ts assertBakeable)",
            gate,
        ),
        row(
            "refusal:eight-influence-skinning",
            "generation-refusal",
            spec.eightInfluenceSkinning,
            spec.eightInfluenceSkinning
                ? "the pinned skeleton created a second influence pair: JOINTS_1/WEIGHTS_1 travel in ModelVertex/GpuVertex, CPU deformation, diagnostic passes, and MSH_HAS_SKELETON_8 colour variants; records four-influence-skinning for GPU picking"
                : "no asset carries a second influence pair",
            "src/loader-gltf/gltf-feature-skeleton.ts reads JOINTS_1/WEIGHTS_1 " +
                "and skins eight influences (MSH_HAS_SKELETON_8); the generated " +
                "loader, ModelVertex/GpuVertex, CPU deformation, diagnostic " +
                "vertex stage, and composed colour variants skin all eight " +
                "influences while GPU picking uses four influences",
            ["fidelity.json"],
        ),
    ];
}

/**
 * The full activation inventory for one scene, in a deterministic order:
 * runtime features (table order, then any unmapped manifest feature),
 * capability defines (header order), codecs, emit options, composition
 * facts, and the generation-time refusals.
 */
export function featureActivationRows(
    inputs: FeatureActivationInputs,
): FeatureActivationRow[] {
    return [
        ...runtimeFeatureRows(inputs),
        ...capabilityRows(inputs),
        ...codecRows(inputs),
        ...emitOptionRows(inputs),
        ...compositionRows(inputs),
        ...refusalRows(inputs),
    ];
}
