import { emissionArray, journaled } from "./emission-transaction.js";
import ts from "typescript";
import { noteCameraRecordWrite } from "./intrinsics/camera.js";
import { NODE_INPUT_REFUSALS } from "./node-input-surface.js";
import type { Feature, Value } from "./types.js";
import type { PositiveIntegerContext } from "./option-helpers.js";
import type { EngineLifecycle } from "./engine-lifecycle.js";
import type { LoweringServices } from "./lowering-services.js";

/** What the admission recorder reads of the compiler. */
interface AdmissionContext
    extends
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "fail"
            | "isRuntimeResourceConstruction"
            | "isRuntimeCallback"
            | "refuseLoweredSite"
            | "sceneManifest"
            | "sourceFile"
        > {
    /** Where `startEngine` landed, once it has. */
    readonly engineLifecycle: Pick<EngineLifecycle, "engineStartMark">;
    readonly features: ReadonlySet<Feature>;
}

/**
 * Capability admissions: the text, node-input, node-geometry, material-color and TAA sites that
 * are refused only when the finished program reaches the capability, and the camera writes and
 * scene registrations those capabilities need to be tracked.
 */
export class AdmissionRecorder {
    constructor(private readonly context: AdmissionContext) {}

    private readonly untrackedTaaCameraWrites: Array<{
        node: ts.Node;
        reason: string;
        cameraVersionSafe?: true;
    }> = emissionArray([]);
    private readonly deferredAdmissionFailures: Array<{
        capability:
            | "taa"
            | "text"
            | "node-input"
            | "node-geometry"
            | "material-colors"
            | "diffuseColor";
        node: ts.Node;
        message: string;
    }> = emissionArray([]);
    /** Numeric material-color reads; `aliasFree` ones cannot write the color. */
    private readonly materialColorReads: Array<{
        property: "baseColorFactor" | "diffuseColor";
        aliasFree: boolean;
    }> = emissionArray([]);
    @journaled public accessor temporalSceneRegistration: ts.Node | undefined;
    public readonly temporalRegisteredScenes: Array<
        Value["sceneTopologyState"]
    > = emissionArray([]);

    /**
     * Refuses the deferred admission failures whose capability the finished
     * program reached: what a site noted before the program decided whether
     * it reaches the capability its failure concerns.
     */
    public enforceDeferredAdmissions(): void {
        if (
            this.context.sceneManifest.reachedNodeMaterials.length > 0 &&
            this.context.sceneManifest.geometryOutputTasks.length > 0 &&
            this.context.features.has("loader:gltf")
        ) {
            const boundary = this.deferredAdmissionFailures.find(
                (failure) => failure.capability === "node-geometry",
            );
            if (boundary) this.refuseAt(boundary.node, boundary.message);
            if (this.context.features.has("animation:property"))
                this.context.fail(
                    this.context.sourceFile,
                    "Node geometry views with glTF do not represent property-animation transform producers.",
                );
        }
        if (this.context.features.has("material:node")) {
            const admission = this.deferredAdmissionFailures.find(
                (failure) => failure.capability === "node-input",
            );
            if (admission) this.refuseAt(admission.node, admission.message);
            if (
                this.context.features.has("material:node-inputs") &&
                this.temporalRegisteredScenes.length > 1
            )
                this.context.fail(
                    this.context.sourceFile,
                    "Node input bindings support one registered scene until per-scene binding snapshots are represented.",
                );
        }
        const colorAdmission = this.materialColorReads.some(
            (read) => read.property === "diffuseColor",
        )
            ? this.deferredAdmissionFailures.find(
                  (failure) => failure.capability === "diffuseColor",
              )
            : undefined;
        if (colorAdmission)
            this.refuseAt(colorAdmission.node, colorAdmission.message);
        // A read that cannot write the array leaves every later group's
        // snapshot equal to the record's color.
        if (this.materialColorReads.some((read) => !read.aliasFree)) {
            const boundary = this.deferredAdmissionFailures.find(
                (failure) => failure.capability === "material-colors",
            );
            if (boundary) this.refuseAt(boundary.node, boundary.message);
            if (this.temporalRegisteredScenes.length > 1)
                this.context.fail(
                    this.context.sourceFile,
                    "Numeric material-color reads currently support one registered scene; independent material-group UBO snapshots are not represented.",
                );
        }
        if (this.context.features.has("scene:overlay")) this.enforceOverlays();
        if (this.context.features.has("text:renderable")) {
            const camera =
                this.textCameraMutation ??
                this.untrackedTaaCameraWrites[0]?.node;
            if (camera)
                this.refuseAt(
                    camera,
                    "Text currently requires a static camera; live camera writers and controls are not represented.",
                );
            if (this.temporalRegisteredScenes.length > 1)
                this.context.fail(
                    this.context.sourceFile,
                    "Text currently supports one registered scene; layered text update/draw ordering is not represented.",
                );
            const admission = this.deferredAdmissionFailures.find(
                (failure) => failure.capability === "text",
            );
            if (admission) this.refuseAt(admission.node, admission.message);
        }
        if (this.context.features.has("camera:world-matrix-version")) {
            const unsupported = this.untrackedTaaCameraWrites.find(
                (write) => !write.cameraVersionSafe,
            );
            if (unsupported)
                this.refuseAt(
                    unsupported.node,
                    `Camera worldMatrixVersion requires tracked mutations: ${unsupported.reason}.`,
                );
        }
        if (
            this.context.sceneManifest.postProcessComposites.some(
                (composite) =>
                    composite.intrinsic === "createTaaPostProcessTask",
            )
        ) {
            const unsupported = this.untrackedTaaCameraWrites[0];
            if (unsupported)
                this.refuseAt(
                    unsupported.node,
                    `TAA requires tracked camera mutations: ${unsupported.reason}.`,
                );
            const admission = this.deferredAdmissionFailures.find(
                (failure) => failure.capability === "taa",
            );
            if (admission) this.refuseAt(admission.node, admission.message);
        }
    }

    /**
     * A deferred admission's refusal at the site that noted it, decided
     * once the program is lowered: a survey records it against that site's
     * statement and goes on; a compile refuses.
     */
    private refuseAt(node: ts.Node, message: string): void {
        this.context.refuseLoweredSite(node, message, node);
    }

    public noteNodeGeometryMutation(node: ts.Node, message?: string): void {
        this.deferredAdmissionFailures.push({
            capability: "node-geometry",
            node,
            message:
                message ??
                "Node geometry views require static imported mesh transforms; mutation, cloning and unproven transform aliases are not represented.",
        });
    }

    public assertNodeInputMutable(node: ts.Node): void {
        if (
            this.context.isRuntimeCallback() ||
            this.context.engineLifecycle.engineStartMark !== undefined ||
            this.temporalSceneRegistration
        ) {
            this.context.fail(node, NODE_INPUT_REFUSALS.order);
        }
    }

    public noteNodeInputAdmissionFailure(node: ts.Node, message: string): void {
        if (this.context.features.has("material:node"))
            this.context.fail(node, message);
        this.deferredAdmissionFailures.push({
            capability: "node-input",
            node,
            message,
        });
    }

    @journaled private accessor textAttachmentReached = false;
    @journaled private accessor textCameraMutation: ts.Node | undefined;

    public noteTextCameraMutation(node: ts.Node): void {
        this.textCameraMutation ??= node;
    }

    public noteUntrackedCameraWrite(write: {
        node: ts.Node;
        reason: string;
        cameraVersionSafe?: true;
    }): void {
        this.untrackedTaaCameraWrites.push(write);
    }

    public noteTextCameraControl(
        node: ts.Node,
        camera: Value,
        arcRotate: boolean,
    ): void {
        if (
            !arcRotate ||
            (camera.cameraKind !== undefined &&
                camera.cameraKind !== "arc-rotate")
        )
            this.textCameraMutation ??= node;
    }

    public noteTextSceneLifecycle(
        node: ts.Node,
        message = "Text scene disposal, removal and explicit rebuilding require retained binding topology that is not represented.",
    ): void {
        this.deferredAdmissionFailures.push({
            capability: "text",
            node,
            message,
        });
    }

    public noteTextSceneCameraAssignment(node: ts.Node): void {
        if (
            this.context.isRuntimeResourceConstruction() ||
            this.context.engineLifecycle.engineStartMark !== undefined
        )
            this.textCameraMutation ??= node;
    }

    public assertTextPipelineMutable(node: ts.Node): void {
        if (
            this.context.isRuntimeResourceConstruction() ||
            this.textAttachmentReached ||
            this.context.engineLifecycle.engineStartMark !== undefined
        ) {
            this.context.fail(
                node,
                "Text pipeline/order changes require definite initialization before text attachment; live pipeline rebinding and list rebuilding are not represented.",
            );
        }
    }

    public recordTextAttachment(node: ts.Node): void {
        if (
            this.context.isRuntimeResourceConstruction() ||
            this.context.engineLifecycle.engineStartMark !== undefined
        )
            this.context.fail(
                node,
                "Text attachment requires definite initialization; live text list rebuilding is not represented.",
            );
        this.textAttachmentReached = true;
    }

    public assertTextDisposal(node: ts.Node): void {
        if (
            this.textAttachmentReached ||
            this.context.isRuntimeResourceConstruction() ||
            this.context.engineLifecycle.engineStartMark !== undefined
        ) {
            this.context.fail(
                node,
                "Text disposal requires setup before text attachment; destroying retained draw bindings is not represented.",
            );
        }
    }

    public noteCameraVectorSet(
        vector: NonNullable<Value["cameraVector"]>,
        site: ts.Node,
    ): void {
        this.textCameraMutation ??= site;
        noteCameraRecordWrite(
            this.context,
            vector.owner,
            vector.field,
            undefined,
            false,
        );
        if (vector.field !== "target")
            this.untrackedTaaCameraWrites.push({
                node: site,
                reason: `camera.${vector.field} is not the arc camera's observable target`,
                ...(vector.owner.cameraKind === "free"
                    ? { cameraVersionSafe: true as const }
                    : {}),
            });
    }

    public noteCameraVectorCopy(value: Value, site: ts.Node): void {
        if (value.cameraVector)
            this.untrackedTaaCameraWrites.push({
                node: site,
                reason: "an observable camera vector cannot be copied into a plain data aggregate",
            });
    }

    /**
     * An overlay loads the caller's target after its base's frame graph.
     * The renderers queue every temporal pass until each scene's
     * frame graph has recorded, so a root's TAA pass would draw over an
     * overlay the pin records after it.
     */
    private enforceOverlays(): void {
        if (
            this.context.sceneManifest.postProcessComposites.some(
                (composite) =>
                    composite.intrinsic === "createTaaPostProcessTask",
            )
        )
            this.context.fail(
                this.context.sourceFile,
                "Overlay scenes are not supported with TAA: its temporal passes are encoded after every scene's frame graph, so the root's would draw over an overlay the pin records after it.",
            );
    }

    public noteTemporalAdmissionFailure(node: ts.Node, message: string): void {
        this.deferredAdmissionFailures.push({
            capability: "taa",
            node,
            message,
        });
    }

    public noteMaterialColorRead(
        property: "baseColorFactor" | "diffuseColor",
        aliasFree = false,
    ): void {
        this.materialColorReads.push({ property, aliasFree });
    }

    public noteLegacyDiffuseColorWrite(node: ts.Node): void {
        this.deferredAdmissionFailures.push({
            capability: "diffuseColor",
            node,
            message:
                "Reading material.diffuseColor requires retained numeric-array producers; the legacy color producer cannot preserve its source shape.",
        });
    }

    public noteMaterialColorRenderBoundary(
        node: ts.Node,
        reason: string,
        always = false,
    ): void {
        if (
            always ||
            this.context.isRuntimeCallback() ||
            this.context.engineLifecycle.engineStartMark !== undefined ||
            this.temporalSceneRegistration
        ) {
            this.deferredAdmissionFailures.push({
                capability: "material-colors",
                node,
                message: `Numeric material-color reads do not yet represent per-group UBO snapshots for ${reason}.`,
            });
        }
    }

    public noteTemporalRecordBoundary(
        node: ts.Node,
        reason: string,
        mode: "runtime" | "registration" | "always" = "runtime",
        scene?: Value,
    ): void {
        const runtime =
            this.context.isRuntimeCallback() ||
            this.context.engineLifecycle.engineStartMark !== undefined;
        if (
            mode === "always" ||
            runtime ||
            (mode !== "registration" && this.temporalSceneRegistration)
        ) {
            this.noteTemporalAdmissionFailure(
                node,
                `TAA task record epochs are not represented for ${runtime ? `runtime ${reason}` : reason}.`,
            );
        }
        if (
            runtime ||
            (mode !== "registration" && this.temporalSceneRegistration) ||
            reason === "rebuildSceneRenderables"
        ) {
            this.deferredAdmissionFailures.push({
                capability: "node-input",
                node,
                message: `Node material binding snapshots do not cover ${runtime ? `runtime ${reason}` : reason}.`,
            });
        }
        if (mode === "registration") {
            this.temporalSceneRegistration ??= node;
            const before = this.temporalRegisteredScenes.length;
            if (
                registerSceneTopology(this.temporalRegisteredScenes, scene) &&
                (!scene?.sceneTopologyState || before > 0)
            )
                this.noteTemporalAdmissionFailure(
                    node,
                    "TAA task record epochs are not represented for TAA supports one proven registered scene until per-scene update/record ordering is represented.",
                );
        }
    }
}

/**
 * A scene's registration in the registered scenes' light topologies, in
 * registration order (`registeredSceneLightKinds`): its topology once, or
 * none where generation knows none of its lights. Whether it was added.
 */
export function registerSceneTopology(
    registered: Array<Value["sceneTopologyState"]>,
    scene: Value | undefined,
): boolean {
    const identity = scene?.sceneTopologyState;
    if (identity && registered.includes(identity)) return false;
    registered.push(identity);
    return true;
}
