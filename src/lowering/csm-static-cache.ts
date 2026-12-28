import ts from "typescript";
import { type LoweringContext, unwrapExpression } from "./context.js";
import { stringLiteral } from "../cpp-literals.js";
import { recordAt } from "../compiler/record-access.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { lowerCascadesLeavingCoverage } from "./pinned-csm.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";
import {
    type CallAdapter,
    type MemberSpec,
    PinnedRecordModel,
    type RecordSchema,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    arrayOf,
    functionOf,
    matrixValues,
    members,
    nativeObject,
    optionalOf,
    reads,
    recordOf,
    recordScalars,
    type RecordShape,
    spelled,
    typedF32,
} from "./record-shapes.js";
import { sameSource, soleBindingName } from "../compiler/syntax.js";

const gateModule = "src/shadow/csm-refit-gate.ts";
const cacheModule = "src/shadow/csm-shadow-cache.ts";
const hooksModule = "src/shadow/csm-shadow-task-hooks.ts";
const cameraModule = "src/camera/camera.ts";
const enableModule = "src/shadow/enable-csm-static-cache.ts";

/**
 * The gate's records: its caster is a native view of the mesh record
 * (`CsmRefitCaster`: the world-matrix version and the thin-instance pool's
 * version), every other record is emitted from the pin's declarations.
 */
const gateRecords: readonly RecordSpec[] = [
    {
        pinned: ["CsmRefitCaster", "Mesh"],
        cpp: "CsmRefitCasterView",
        reference: false,
        native: true,
        members: members([
            [
                "worldMatrixVersion",
                reads(
                    recordScalars.number,
                    (owner) => `${owner}.world_matrix_version()`,
                ),
            ],
            [
                "thinInstances",
                reads(
                    optionalOf(recordOf("CsmRefitThinView")),
                    (owner) => `${owner}.thin_instances()`,
                ),
            ],
            [
                "_visVersion",
                reads(
                    optionalOf(recordScalars.number),
                    (owner) => `${owner}.visibility_version()`,
                ),
            ],
        ]),
    },
    {
        pinned: ["CsmRefitThinView"],
        cpp: "CsmRefitThinView",
        reference: false,
        native: true,
        members: members([
            [
                "_version",
                reads(recordScalars.number, (owner) => `${owner}.version`),
            ],
        ]),
    },
    {
        pinned: ["CsmRefitGateOptions"],
        cpp: "CsmRefitGateOptions",
        reference: false,
    },
    { pinned: ["CsmRefitDecision"], cpp: "CsmRefitDecision", reference: false },
    { pinned: ["CasterSlot"], cpp: "CsmCasterSlot", reference: true },
    { pinned: ["CsmRefitGate"], cpp: "CsmRefitGate", reference: true },
    {
        pinned: ["CsmStaticRefitScheduler"],
        cpp: "CsmStaticRefitScheduler",
        reference: true,
    },
];

const { number, boolean, void: none } = recordScalars;

/** A member of the cached task state read and written through the frame. */
const stored = (shape: RecordShape, path: string): MemberSpec => ({
    shape,
    access: (owner) => `${owner}->${path}`,
    assign: (owner, value) => `${owner}->${path} = ${value}`,
});

/** The cached task state's gate: `CsmRefitGate<Mesh>`, as the model instantiates it. */
type GateShape = () => RecordShape;

/**
 * `renderCsmShadowMapCached`'s records. The pin reads the engine, the scene,
 * the generator, its configuration and its cached task state as objects of
 * their own; natively each is a view of the one frame (`CsmCacheFrame`)
 * whose members name the native owners. A render pass or a texture copy the
 * pin encodes becomes an entry of the plan the backend's task loop runs.
 */
const frameRecords = (gate: GateShape): readonly RecordSpec[] => [
    nativeObject(["EngineContext"], "CsmCacheFrameRef", [
        [
            "_currentEncoder",
            reads(recordOf("GPUCommandEncoder"), (owner) => owner),
        ],
    ]),
    nativeObject(["GPUCommandEncoder"], "CsmCacheFrameRef", []),
    nativeObject(["SceneContext"], "CsmCacheFrameRef", [
        [
            "camera",
            reads(
                optionalOf(recordOf("Camera")),
                (owner) => `${owner}->camera`,
            ),
        ],
        [
            "_renderableVersion",
            reads(
                number,
                (owner) =>
                    `static_cast<double>(${owner}->scene.state->renderable_version)`,
            ),
        ],
    ]),
    nativeObject(["ShadowGenerator"], "CsmCacheFrameRef", [
        ["_light", reads(recordOf("DirectionalLight"), (owner) => owner)],
    ]),
    nativeObject(["CsmConfig"], "CsmCacheFrameRef", [
        [
            "_numCascades",
            reads(
                number,
                (owner) =>
                    `static_cast<double>(${owner}->generator.csm_num_cascades)`,
            ),
        ],
        [
            "_forceRefreshEveryFrame",
            reads(
                boolean,
                (owner) => `${owner}->generator.force_refresh_every_frame`,
            ),
        ],
    ]),
    nativeObject(["DirectionalLight"], "CsmCacheFrameRef", [
        ["worldMatrix", reads(typedF32, (owner) => `${owner}->light_world()`)],
        ["direction", reads(recordOf("ObservableVec3"), (owner) => owner)],
    ]),
    nativeObject(
        ["ObservableVec3"],
        "CsmCacheFrameRef",
        ["x", "y", "z"].map((axis) => [
            axis,
            reads(number, (owner) => `${owner}->light.direction.${axis}`),
        ]),
    ),
    nativeObject(["Camera"], "CsmCameraRef", [
        [
            "worldMatrixVersion",
            reads(number, (owner) => `${owner}->world_matrix_version`),
        ],
        ["_projRev", reads(number, (owner) => `${owner}->projection_revision`)],
        // The engine's mode: a floating-origin camera's view-projection is
        // eye-relative, whichever camera it is.
        [
            "_useFloatingOrigin",
            reads(boolean, () => "(BBLITE_FLOATING_ORIGIN != 0)"),
        ],
    ]),
    nativeObject(["CsmCoverageState"], "CsmCoverageRef", [
        ["_radiusScale", stored(number, "radius_scale")],
        ["_projRev", stored(number, "projection_revision")],
        ["_poseVersion", stored(number, "pose_version")],
        ["_fitCamera", stored(optionalOf(recordOf("Camera")), "fit_camera")],
        ["_fitPose", stored(number, "fit_pose")],
        ["_notifiedCamVersion", stored(number, "notified_camera_version")],
        ["_merged", stored(arrayOf(number), "merged")],
    ]),
    nativeObject(["CsmCachedTaskState", "CsmTaskState"], "CsmCacheFrameRef", [
        ["_scene", reads(recordOf("SceneContext"), (owner) => owner)],
        ["_lastCamVersion", stored(number, "cache.last_camera_version")],
        [
            "_lastCamera",
            stored(optionalOf(recordOf("Camera")), "cache.last_camera"),
        ],
        ["_lastCamAspect", stored(number, "cache.last_camera_aspect")],
        [
            "_cachedContentVersion",
            stored(number, "cache.cached_content_version"),
        ],
        [
            "_coverage",
            reads(
                optionalOf(recordOf("CsmCoverageState")),
                (owner) => `${owner}->coverage()`,
            ),
        ],
        [
            "_casterMeshes",
            reads(
                arrayOf(recordOf("CsmRefitCaster")),
                (owner) => `${owner}->refit.casters`,
            ),
        ],
        [
            "_gate",
            {
                get shape() {
                    return gate();
                },
                access: (owner) => `${owner}->refit.gate`,
            },
        ],
        [
            "_staticScheduler",
            reads(
                recordOf("CsmStaticRefitScheduler"),
                (owner) => `${owner}->refit.scheduler`,
            ),
        ],
        [
            "_onPromote",
            reads(
                functionOf([recordOf("CsmRefitCaster")], none),
                (owner) => `${owner}->refit.on_move`,
            ),
        ],
        [
            "_onDemote",
            reads(
                functionOf([recordOf("CsmRefitCaster")], none),
                (owner) => `${owner}->refit.on_move`,
            ),
        ],
        // The fit scratch is the cache's own; what the state holds is which.
        [
            "_pendingCascades",
            stored(
                optionalOf(recordOf("CsmCascades")),
                "refit.pending_cascades",
            ),
        ],
        // Read by the adapters alone, off the frame.
        ["_cascadeScratch", reads(recordOf("CsmCascades"), (owner) => owner)],
        ["_uboData", reads(recordOf("CsmCascades"), (owner) => owner)],
        ["_cacheTexture", reads(recordOf("CsmCascades"), (owner) => owner)],
        [
            "_pendingTransfers",
            reads(
                { kind: "set", element: recordOf("RenderTask") },
                (owner) => `${owner}->refit.pending_transfers`,
            ),
        ],
        [
            "_staticTasks",
            reads(
                arrayOf(recordOf("RenderTask")),
                (owner) => `${owner}->refit.static_tasks`,
            ),
        ],
        [
            "_tasks",
            reads(
                arrayOf(recordOf("RenderTask")),
                (owner) => `${owner}->refit.tasks`,
            ),
        ],
    ]),
    {
        pinned: ["RenderTask"],
        cpp: "CsmCascadeTask",
        reference: false,
        native: true,
        members: members([
            [
                "execute",
                spelled(
                    functionOf([], number),
                    (owner) => `${owner}.execute()`,
                ),
            ],
            // A cascade's pass lists its casters by mesh: what it draws is
            // resolved from them, so none is ever left pending.
            [
                "_renderables",
                reads(recordOf("CascadeRenderables"), (owner) => owner),
            ],
            [
                "_pendingMeshes",
                reads(
                    optionalOf(recordOf("CascadePending")),
                    () => "js::Nullable<CsmNoPendingMeshes>()",
                ),
            ],
        ]),
    },
    {
        pinned: ["CascadeRenderables"],
        cpp: "CsmCascadeTask",
        reference: false,
        native: true,
        members: members([
            ["length", reads(number, (owner) => `${owner}.drawn()`)],
        ]),
    },
    {
        pinned: ["CascadePending"],
        cpp: "CsmNoPendingMeshes",
        reference: false,
        native: true,
        members: members([["length", reads(number, () => "0.0")]]),
    },
    nativeObject(["CsmCascades"], "CsmFittedCascadesRef", []),
];

/**
 * The calls of the cached frame that are another lowering's or the
 * platform's: the camera key and aspect the PAL keys every generator on, the
 * cascade fit and the coverage test (`pinned-csm.ts`), the publication into
 * the generator's record, and the GPU work, which becomes the frame's plan.
 */
function frameAdapters(
    context: LoweringContext,
): ReadonlyMap<string, CallAdapter> {
    return new Map<string, CallAdapter>([
        [
            `${cameraModule}#_cameraChangeKey`,
            {
                cpp: (_argument, _call, local) =>
                    `${local("cached")}->camera_version`,
            },
        ],
        [
            `${hooksModule}#csmCameraAspect`,
            { cpp: (argument) => `${argument(0)}->camera_aspect` },
        ],
        [
            `${hooksModule}#_computeCsmCascades`,
            {
                cpp: (argument) =>
                    `${argument(0)}->fit_cascades(${argument(6)})`,
            },
        ],
        [
            `${cacheModule}#rebuildTransferTarget`,
            { cpp: (argument) => `${argument(0)}.refill()` },
        ],
        [
            `${cacheModule}#cascadesLeavingCoverage`,
            {
                cpp: (argument) =>
                    `${argument(0)}->cascades_leaving_coverage(${argument(1)}, ${argument(2)})`,
            },
        ],
        [
            `${cacheModule}#publishCsmCascades`,
            {
                cpp: (argument) =>
                    `${argument(2)}->publish_cascades(${argument(4)}, ${argument(5)})`,
            },
        ],
        [
            `${cacheModule}#notifyReceivers`,
            { cpp: (argument) => `${argument(0)}->notify_receivers()` },
        ],
        [
            "engine._currentEncoder.copyTextureToTexture",
            {
                cpp: (_argument, call, local) => {
                    const layer = copiedLayer(context, call);
                    return layer
                        ? `${local("engine")}->copy_layer(${local(layer)})`
                        : `${local("engine")}->copy_every_layer()`;
                },
            },
        ],
    ]);
}

/**
 * The layer a cache copy names, or nothing for the copy of every layer. Both
 * go from the cache texture to the generator's map at the same layer.
 */
function copiedLayer(
    context: LoweringContext,
    call: ts.CallExpression | ts.NewExpression,
): string | undefined {
    const [source, destination, extent] = call.arguments ?? [];
    const shapes = (layer: string, layers: string): readonly string[] => [
        `{ texture: cached._cacheTexture${layer} }`,
        `{ texture: sg._depthTexture${layer} }`,
        `{ width: cfg._mapSize, height: cfg._mapSize, depthOrArrayLayers: ${layers} }`,
    ];
    const matches = (expected: readonly string[]): boolean =>
        [source, destination, extent].every(
            (argument, index) =>
                argument !== undefined &&
                context.expressionMatchesShape(
                    argument,
                    `(${expected[index]!})`,
                ),
        );
    if (matches(shapes("", "cfg._numCascades"))) return undefined;
    if (matches(shapes(", origin: { x: 0, y: 0, z: cascade }", "1")))
        return "cascade";
    return context.contractError(
        call,
        "Expected a static-cache copy of every layer or of one cascade's.",
    );
}

/** The gate's and the cached frame's schema. */
function csmCacheSchema(
    context: LoweringContext,
    gate: GateShape,
): RecordSchema {
    return {
        records: [...gateRecords, ...frameRecords(gate)],
        values: new Map(matrixValues),
        adapters: frameAdapters(context),
        globals: new Map<string, CallAdapter>([
            [
                "performance.now",
                {
                    cpp: (_argument, _call, local) =>
                        `${local("cached")}->now_ms`,
                },
            ],
        ]),
    };
}

/** An interface as the model's own checked program declares it. */
function typedInterface(
    model: PinnedRecordModel,
    module: string,
    name: string,
): ts.InterfaceDeclaration {
    const file = model.typed.sourceFile(module);
    return (
        file.statements.find(
            (statement): statement is ts.InterfaceDeclaration =>
                ts.isInterfaceDeclaration(statement) &&
                statement.name.text === name,
        ) ?? model.fail(file, `Expected the pinned interface ${name}.`)
    );
}

/**
 * `createCsmRefitGate` (instantiated at its caster view, as the cache's
 * `createCsmRefitGate<Mesh>` is) and `createCsmStaticRefitScheduler`,
 * lowered whole from the pin, after the native caster view they read.
 * `includes` are the headers the lowered bodies use.
 */
function csmRefitLibrary(context: LoweringContext): {
    includes: readonly string[];
    source: string;
} {
    const model: PinnedRecordModel = new PinnedRecordModel(
        context,
        context.store.program.modules([gateModule, cacheModule]),
        csmCacheSchema(context, () => {
            const state = typedInterface(
                model,
                cacheModule,
                "CsmCachedTaskState",
            );
            const member = state.members.find((candidate) =>
                sameSource(candidate.name, "_gate"),
            );
            if (!member)
                return context.contractError(
                    state,
                    "Expected the cached task state's gate.",
                );
            return model.shapeOf(
                model.checker.getTypeAtLocation(member),
                member,
            );
        }),
    );
    const gate = model.functionDeclaration(gateModule, "createCsmRefitGate");
    const caster = typedInterface(model, gateModule, "CsmRefitCaster");
    const parameter = gate.typeParameters?.[0];
    if (!parameter || gate.typeParameters?.length !== 1)
        return context.contractError(
            gate,
            "Expected createCsmRefitGate<M extends CsmRefitCaster>.",
        );
    model.lowered(gate, undefined, {
        key: "CsmRefitCaster",
        stem: "of_caster",
        bindings: [
            new Map([
                [
                    model.checker.getTypeAtLocation(parameter),
                    model.checker.getTypeAtLocation(caster),
                ],
            ]),
        ],
    });
    const { declarations, definitions } = model.lower([
        model.functionDeclaration(gateModule, "createCsmStaticRefitScheduler"),
        model.functionDeclaration(cacheModule, "renderCsmShadowMapCached"),
    ]);
    const records = gateRecords.map((spec) => spec.pinned[0]!);
    for (const name of records)
        if (!model.isGenericRecord(name)) model.record(name).members();
    const emitted = [
        ...records,
        ...model.instantiatedRecords(),
        ...model.literalRecords(),
    ].filter(
        (name, index, names) =>
            names.indexOf(name) === index &&
            !model.record(name).spec.native &&
            !model.isGenericRecord(name),
    );
    return {
        includes: ["bblite/pinned_records.hpp", ...model.includes],
        source: `namespace bbl {

/** A caster's thin-instance pool as the refit gate reads it. */
struct CsmRefitThinView {
    double version = 0.0;
};

/**
 * A cached generator's caster as the refit gate reads it (\`CsmRefitCaster\`):
 * the mesh by identity, the gate's Map key, and its two versions.
 */
struct CsmRefitCasterView {
    const Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] bool operator==(const CsmRefitCasterView& other) const { return mesh == other.mesh; }
    [[nodiscard]] std::size_t key_hash() const noexcept {
        return (static_cast<std::size_t>(mesh.generation) << 32u) ^ mesh.value;
    }
    [[nodiscard]] double world_matrix_version() const {
        return static_cast<double>(handle_at(engine->meshes, mesh).transform_version);
    }
    [[nodiscard]] js::Nullable<CsmRefitThinView> thin_instances() const {
        const MeshRecord& record = handle_at(engine->meshes, mesh);
        if (!record.thin_instances) return {};
        return CsmRefitThinView{record.thin_instances->version};
    }
    [[nodiscard]] js::Nullable<double> visibility_version() const {
        const double version = handle_at(engine->meshes, mesh).visible.version;
        if (version == 0.0) return {};
        return version;
    }
};

struct CsmCacheFrame;
struct CsmRefitRuntime;
/** The frame \`renderCsmShadowMapCached\` runs over (see the schema). */
using CsmCacheFrameRef = CsmCacheFrame*;
using CsmCameraRef = const CameraRecord*;
using CsmCoverageRef = CsmCoverageState*;
/** \`_pendingCascades\`: the cache's own fit, while cascades of it are due. */
using CsmFittedCascadesRef = const std::vector<ShadowCascade>*;

/** \`_pendingMeshes\`: a pass lists its casters whole, so none is pending. */
struct CsmNoPendingMeshes {};

/** One cascade's static or dynamic caster pass, as the cached frame schedules it. */
struct CsmCascadeTask {
    CsmRefitRuntime* refit = nullptr;
    std::uint32_t cascade = 0;
    bool is_static = false;
    [[nodiscard]] bool operator==(const CsmCascadeTask&) const = default;
    [[nodiscard]] std::size_t key_hash() const noexcept {
        return (static_cast<std::size_t>(cascade) << 1u) | (is_static ? 1u : 0u);
    }
    /** The pass runs this frame; the backend counts its draws. */
    double execute() const;
    /** How many meshes the pass draws. */
    [[nodiscard]] double drawn() const;
    /** \`rebuildTransferTarget\`: refill the passes whose casters the gate moved. */
    void refill() const;
};

${model.structs(emitted)}
${declarations}

/**
 * A cached task state's \`_gate\`, \`_staticScheduler\` and passes, the caster
 * array the gate adopts, and the promote/demote callback, which queues the
 * refill of the static and dynamic passes.
 */
struct CsmRefitRuntime {
    CsmCacheFrameRef frame = nullptr;
    decltype(create_csm_refit_gate_of_caster(CsmRefitGateOptions{})) gate;
    decltype(create_csm_static_refit_scheduler(0.0, 0.0)) scheduler;
    js::Array<CsmRefitCasterView> casters;
    std::uint64_t casters_list_version = 0;
    js::Callback<void(CsmRefitCasterView)> on_move;
    js::Array<CsmCascadeTask> static_tasks;
    js::Array<CsmCascadeTask> tasks;
    js::Set<CsmCascadeTask> pending_transfers;
    CsmFittedCascadesRef pending_cascades = nullptr;
    /** Tracks whether each active cascade layer may contain dynamic shadows or needs a static restore copy. */
    std::vector<bool> layer_has_dynamic;
};

/** What one frame of \`renderCsmShadowMapCached\` reads and leaves behind. */
struct CsmCacheFrame {
    Engine& engine;
    const Scene& scene;
    ShadowGeneratorHandle handle;
    ShadowGeneratorRecord& generator;
    CsmStaticCacheState& cache;
    CsmRefitRuntime& refit;
    const LightRecord& light;
    CsmCameraRef camera;
    double camera_version;
    double camera_aspect;
    double now_ms;
    /** Fills the casters the cascade fit reads. */
    std::function<const std::vector<upstream::ShadowCaster>&()> casters;
    /** The receivers are owed this frame's block. */
    bool notified = false;

    [[nodiscard]] CsmCoverageRef coverage() const { return cache.coverage ? &*cache.coverage : nullptr; }
    [[nodiscard]] js::F32Array light_world() const;
    [[nodiscard]] js::Nullable<js::Array<double>> cascades_leaving_coverage(
        CsmCameraRef tested, double aspect) const;
    CsmFittedCascadesRef fit_cascades(double radius_scale);
    void publish_cascades(CsmFittedCascadesRef fitted, const js::Array<double>& updated);
    void notify_receivers() { notified = true; }
    void copy_layer(double cascade);
    void copy_every_layer() {
        for (std::uint32_t cascade = 0; cascade < generator.csm_num_cascades; ++cascade) copy_layer(cascade);
    }
};

${definitions}

} // namespace bbl

namespace bbl::upstream {

inline CsmRefitRuntime* csm_refit_runtime(const CsmStaticCacheState& cache) {
    return static_cast<CsmRefitRuntime*>(cache.refit.get());
}

/** \`_casterMeshes\`: a replaced caster list is a new array, which the gate compares by identity. */
inline void csm_refit_casters(const Engine& engine, CsmRefitRuntime& runtime,
                              const ShadowGeneratorRecord& generator) {
    runtime.casters = js::Array<CsmRefitCasterView>{};
    for (const MeshHandle mesh : generator.caster_meshes)
        runtime.casters.push_back(CsmRefitCasterView{&engine, mesh});
    runtime.casters_list_version = generator.caster_list_version;
}

/**
 * \`ensureCsmShadowCacheState\`'s gate and scheduler for a new task state:
 * the gate over the cache's options, synced with the casters, and the
 * scheduler over the cascades.
 */
inline void csm_refit_start(const Engine& engine, CsmStaticCacheState& cache,
                            const ShadowGeneratorRecord& generator, std::uint32_t cascades) {
    auto runtime = std::make_shared<CsmRefitRuntime>();
    CsmRefitGateOptions options;
    options.refit_angle = cache.options.refit_angle;
    options.refit_max_interval_ms = cache.options.refit_max_interval_ms;
    csm_refit_casters(engine, *runtime, generator);
    runtime->gate = create_csm_refit_gate_of_caster(options);
    runtime->gate->sync_casters(runtime->casters);
    runtime->scheduler = create_csm_static_refit_scheduler(
        static_cast<double>(cascades), static_cast<double>(cache.options.static_cascades_per_frame));
    for (std::uint32_t cascade = 0; cascade < cascades; ++cascade) {
        runtime->static_tasks.push_back(CsmCascadeTask{runtime.get(), cascade, true});
        runtime->tasks.push_back(CsmCascadeTask{runtime.get(), cascade, false});
    }
    // One refill re-partitions every pass, so the first stands for all.
    runtime->on_move = js::Callback<void(CsmRefitCasterView)>(
        [moved = runtime.get()](CsmRefitCasterView) { moved->pending_transfers.add(moved->tasks[0]); });
    runtime->layer_has_dynamic.assign(cascades, true);
    cache.refit = std::move(runtime);
    // createCoverageState, for a padding the cache keeps.
    cache.coverage.reset();
    if (cache.options.cascade_coverage_padding != 0.0)
        cache.coverage = CsmCoverageState{.radius_scale = 1.0 + cache.options.cascade_coverage_padding};
}

/** Marks every cascade layer as requiring a fresh static-to-active copy (e.g. after target recreation). */
inline void csm_static_cache_invalidate_layers(CsmStaticCacheState& cache) {
    cache.cached_content_version = -1.0;
    if (CsmRefitRuntime* refit = csm_refit_runtime(cache))
        std::fill(refit->layer_has_dynamic.begin(), refit->layer_has_dynamic.end(), true);
}

/** \`isDynamic\`: a caster no gate has adopted is dynamic. */
inline bool csm_refit_is_dynamic(const Engine& engine, const CsmStaticCacheState& cache,
                                 MeshHandle mesh) {
    const CsmRefitRuntime* runtime = csm_refit_runtime(cache);
    return !runtime || runtime->gate->is_dynamic(CsmRefitCasterView{&engine, mesh});
}

} // namespace bbl::upstream
`,
    };
}

/**
 * Asserts the pinned task state creation and cascade publication the native
 * records below stand for: their shapes are the contract, so a changed pin
 * fails generation instead of drifting from this port.
 */
function assertCsmStaticCacheContracts(context: LoweringContext): void {
    const ensure = context.functionDeclaration(
        cacheModule,
        "ensureCsmShadowCacheState",
    ).declaration;
    for (const shape of [
        "_dropTaskMeshes(staticTask, dropped)",
        "existing._cachedContentVersion = -1",
        "createCsmRefitGate<Mesh>({ refitAngle: cache._refitAngle, refitMaxIntervalMs: cache._refitMaxIntervalMs })",
        "createCsmStaticRefitScheduler(cascadeCount, cache._staticCascadesPerFrame ?? 0)",
        "cache._cascadeCoveragePadding ? createCoverageState(cache._cascadeCoveragePadding) : null",
    ])
        context.expectShapeCount(ensure, shape, "CSM cached task state");
    const coverage = context.functionDeclaration(
        cacheModule,
        "createCoverageState",
    ).declaration;
    const state = coverage.body?.statements[0];
    const literal =
        state && ts.isReturnStatement(state) && state.expression
            ? unwrapLiteral(state.expression)
            : undefined;
    if (!literal)
        context.contractError(coverage, "Expected the coverage state literal.");
    context.assertExpressionShape(
        context.propertyInitializer(literal, "_radiusScale"),
        "1 + padding",
        "Coverage radius scale",
    );
    // What CsmCoverageState starts its revisions at.
    for (const name of [
        "_projRev",
        "_poseVersion",
        "_fitPose",
        "_notifiedCamVersion",
    ])
        context.assertExpressionShape(
            context.propertyInitializer(literal, name),
            "-1",
            "Coverage revision",
        );
    const publish = context.functionDeclaration(
        cacheModule,
        "publishCsmCascades",
    ).declaration;
    for (const shape of [
        "updatedCascades.length === cfg._numCascades",
        "_writeCsmUbo(state._uboData, cascades, cfg)",
        "state._uboData.set(cascades._transforms[cascade]!, cascade * 16)",
        "transform.set(cascades._transforms[cascade]!)",
        "view.set(cascades._views[cascade]!)",
        "_biasViewProjection(transform, clipBias)",
    ])
        context.expectShapeCount(publish, shape, "CSM cascade publication");
}

/**
 * `enableCsmStaticCache`'s runtime, as a header both backends' shadow
 * refresh includes: the refit gate (`createCsmRefitGate`), the static refit
 * scheduler (`createCsmStaticRefitScheduler`) and
 * `renderCsmShadowMapCached`, whose GPU work becomes a plan -- the static
 * passes due, the cache layers to copy, the dynamic passes due -- each
 * backend's task loop executes in the pin's order.
 *
 * The pin moves a promoted or demoted caster between the cascade's static
 * and dynamic task; here the gate's classification (`isDynamic`) is the
 * membership, and the passes are refilled from it before the frame's
 * dynamic tests read them. A caster set the generator is handed again is
 * the pin's `syncCasters` identity test, which `caster_list_version`
 * carries.
 */
export function csmStaticCacheHeader(context: LoweringContext): string {
    assertCsmStaticCacheContracts(context);
    context.functionDeclaration(enableModule, "enableCsmStaticCache");
    const library = csmRefitLibrary(context);
    return `// ${context.provenance(gateModule, "createCsmRefitGate", `${gateModule}#createCsmStaticRefitScheduler and ${cacheModule}#renderCsmShadowMapCached`)}
#pragma once
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_shadow.hpp>
#include <bblite/upstream/csm_shadow.hpp>
#include <bblite/upstream/render_capabilities.hpp>
${library.includes.map((header) => `#include <${header}>`).join("\n")}

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdint>
#include <functional>
#include <vector>

${library.source}
namespace bbl::upstream {

/**
 * \`publishCsmCascades\`: a full update publishes every cascade's block
 * (\`_writeCsmUbo\`); a spread one only the updated cascades' transforms,
 * the splits staying at the last full write. Each updated cascade's caster
 * camera takes its view and its biased transform.
 */
inline void csm_publish_cascades(ShadowGeneratorRecord& generator, const std::vector<ShadowCascade>& pending,
                                 const js::Array<double>& updated) {
    const bool full = updated.size() == generator.csm_num_cascades;
    for (const double index : updated) {
        const auto cascade = static_cast<std::size_t>(index);
        ShadowCascade& published = generator.csm_cascades[cascade];
        const ShadowCascade& fitted = pending[cascade];
        published.transform = fitted.transform;
        published.view = fitted.view;
        published.caster_view_projection = fitted.caster_view_projection;
        if (full) {
            published.view_frustum_z = fitted.view_frustum_z;
            published.frustum_length = fitted.frustum_length;
        }
    }
}

${lowerCascadesLeavingCoverage(context)}

/**
 * One frame of \`renderCsmShadowMapCached\`: returns whether the receivers
 * are notified, and leaves the frame's plan on the cache state. \`fit\` fills
 * the casters the cascade fit reads.
 */
template <typename Fit>
inline bool csm_static_cache_frame(Engine& engine, const Scene& scene, ShadowGeneratorHandle handle,
                                   const LightRecord& light, const CameraRecord* camera, double camera_version,
                                   double camera_aspect, double now_ms, Fit&& fit) {
    ShadowGeneratorRecord& generator = handle_at(engine.shadow_generators, handle);
    CsmStaticCacheState& cache = *generator.csm_cache;
    const std::uint32_t count = generator.csm_num_cascades;
    cache.static_due.assign(count, false);
    cache.dynamic_due.assign(count, false);
    cache.copy_layers.clear();
    CsmRefitRuntime* const refit = csm_refit_runtime(cache);
    if (!refit) return false;
    if (refit->casters_list_version != generator.caster_list_version)
        csm_refit_casters(engine, *refit, generator);
    if (cache.membership_dirty) refit->pending_transfers.add(refit->tasks[0]);
    generator.csm_cascades.resize(count);
    CsmCacheFrame frame{engine, scene, handle, generator, cache, *refit, light, camera,
                        camera_version, camera_aspect, now_ms, std::ref(fit)};
    refit->frame = &frame;
    render_csm_shadow_map_cached(&frame, &frame, &frame, &frame);
    refit->frame = nullptr;
    return frame.notified;
}

} // namespace bbl::upstream

namespace bbl {

inline double CsmCascadeTask::execute() const {
    CsmStaticCacheState& cache = refit->frame->cache;
    (is_static ? cache.static_due : cache.dynamic_due)[cascade] = true;
    return 0.0;
}

inline double CsmCascadeTask::drawn() const {
    const CsmCacheFrame& frame = *refit->frame;
    const TaskHandle task = frame.generator.caster_tasks.at(
        cascade + (is_static ? 0 : frame.generator.csm_num_cascades));
    return static_cast<double>(handle_at(frame.engine.frame_tasks, task).render_meshes.size());
}

inline void CsmCascadeTask::refill() const {
    CsmCacheFrame& frame = *refit->frame;
    // The refill re-partitions the same casters between this generator's
    // own passes: no GPU row changes, and the backend rebuilds those
    // passes' draw lists alone (\`refilled\`), so the draw-list epoch
    // every task rebuilds on stays where it was.
    const std::uint64_t epoch = frame.engine.draw_list_epoch;
    refresh_shadow_task_meshes(frame.engine, frame.handle);
    frame.engine.draw_list_epoch = epoch;
    frame.cache.membership_dirty = false;
    frame.cache.refilled = true;
}

inline js::F32Array CsmCacheFrame::light_world() const {
    const std::array<float, 16> world = upstream::light_world_matrix(light);
    js::F32Array lanes(world.size());
    std::copy(world.begin(), world.end(), lanes.data());
    return lanes;
}

inline js::Nullable<js::Array<double>> CsmCacheFrame::cascades_leaving_coverage(
    CsmCameraRef tested, double aspect) const {
    return upstream::csm_cascades_leaving_coverage(
        std::bit_cast<std::array<float, 80>>(upstream::csm_info_block(generator)),
        upstream::CsmCascadeColumn<&ShadowCascade::view>{generator.csm_cascades}, *tested, aspect,
        [](const CameraRecord& fitted, double fitted_aspect) {
            return upstream::build_view_projection(fitted, fitted_aspect);
        });
}

inline CsmFittedCascadesRef CsmCacheFrame::fit_cascades(double radius_scale) {
    upstream::csm_fit_cascades(cache.pending, generator, light, *camera, camera_aspect, casters(), radius_scale);
    return &cache.pending;
}

inline void CsmCacheFrame::publish_cascades(CsmFittedCascadesRef fitted, const js::Array<double>& updated) {
    upstream::csm_publish_cascades(generator, *fitted, updated);
    notify_receivers();
}

/**
 * Copies one cache layer over the live map, unless the layer already holds
 * its static depth alone: nothing re-rendered it and no dynamic pass drew
 * over it since its last copy.
 */
inline void CsmCacheFrame::copy_layer(double layer) {
    const auto cascade = static_cast<std::uint32_t>(layer);
    const bool drawn = refit.tasks[cascade].drawn() != 0.0;
    if (cache.static_due[cascade] || drawn || refit.layer_has_dynamic[cascade])
        cache.copy_layers.push_back(cascade);
    refit.layer_has_dynamic[cascade] = drawn;
}

} // namespace bbl
`;
}

/**
 * `enableCsmStaticCache`, lowered from the pin: its rejections in its order
 * with the messages its own `Promise.reject` calls carry, then the cache
 * options it keeps. `sg._shadowTaskState` is the caster passes registration
 * builds, `sg._csmReceiverTexture` the generator's record of a
 * `getCsmReceiverTexture` call and a loaded cache `sg._csmCache`. The rest is
 * the platform's: the native cache loads synchronously (no promise in
 * flight), its texture is the cache target the task state builds, and its
 * hooks are the cached frame.
 */
export function lowerCsmStaticCacheEnable(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        enableModule,
        "enableCsmStaticCache",
    );
    context.assertParameterNames(
        declaration,
        ["engine", "sg", "options"],
        "enableCsmStaticCache",
    );
    const optional = (name: string): PinnedBinding => ({
        cpp: `(*${name})`,
        type: "scalar",
        nullish: `!${name}.has_value()`,
    });
    const bindings = new Map<string, PinnedBinding>([
        ["options.refitAngle", { cpp: "refit_angle", type: "scalar" }],
        ["options.refitMaxIntervalMs", optional("refit_max_interval_ms")],
        [
            "options.cascadeCoveragePadding",
            optional("cascade_coverage_padding"),
        ],
        [
            "sg._config._stabilizeCascades",
            {
                cpp: "upstream::csm_config(generator)._stabilizeCascades",
                type: "bool",
            },
        ],
        ["sg._config._mapSize", { cpp: "generator.map_size", type: "scalar" }],
        [
            "options.staticCascadesPerFrame",
            optional("static_cascades_per_frame"),
        ],
        [
            "sg._shadowTaskState",
            { cpp: "!generator.caster_tasks.empty()", type: "bool" },
        ],
        [
            "sg._csmReceiverTexture",
            { cpp: "generator.csm_receiver_texture_read", type: "bool" },
        ],
        [
            "sg._csmCache._loaded",
            { cpp: "(generator.csm_cache != nullptr)", type: "bool" },
        ],
    ]);
    // The platform's statements, each asserted at its pinned shape.
    const platformShapes = new Map([
        ["active", "const active = enabling?.get(sg);"],
        ["oldTexture", "const oldTexture = sg._depthTexture;"],
        ["mapSize", "const mapSize = sg._config._mapSize;"],
        ["if active", "if (active) { return active; }"],
        ["destroy", "oldTexture.destroy();"],
        ["enabling", "(enabling ??= new WeakMap()).set(sg, promise);"],
    ]);
    const platformKey = (statement: ts.Statement): string | undefined => {
        if (ts.isVariableStatement(statement)) {
            const name = soleBindingName(
                statement.declarationList.declarations[0]?.name,
            );
            return name && (platformShapes.has(name) || name === "promise")
                ? name
                : undefined;
        }
        if (
            ts.isIfStatement(statement) &&
            ts.isIdentifier(statement.expression)
        )
            return statement.expression.text === "active"
                ? "if active"
                : undefined;
        if (!ts.isExpressionStatement(statement)) return undefined;
        const expression = unwrapExpression(statement.expression);
        if (ts.isVoidExpression(expression)) return "void";
        if (context.expressionMatchesShape(expression, "oldTexture.destroy()"))
            return "destroy";
        if (
            context.expressionMatchesShape(
                expression,
                "(enabling ??= new WeakMap()).set(sg, promise)",
            )
        )
            return "enabling";
        return undefined;
    };
    const reached = new Set<string>();
    const rejected: string[] = [];
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings,
        calls: new Map([
            [
                "Number.isInteger",
                (args: readonly string[]) =>
                    `bbl::js::number_is_integer(static_cast<double>(${args[0]}))`,
            ],
        ]),
        callShapes: new Map([
            [
                "engine.surfaces.some((surface) => surface._renderingContexts.length > 0)",
                "bool",
            ],
        ]),
        expression(node) {
            if (
                context.expressionMatchesShape(node, 'sg._shadowType !== "csm"')
            )
                return "(generator.filter != ShadowFilter::csm_directional)";
            if (
                context.expressionMatchesShape(
                    node,
                    "engine.surfaces.some((surface) => surface._renderingContexts.length > 0)",
                )
            )
                return "!engine.rendering_contexts.empty()";
            return undefined;
        },
        statement(statement, lowerer, indent) {
            const key = platformKey(statement);
            if (key !== undefined) {
                const shape = platformShapes.get(key);
                if (shape)
                    context.assertStatementShapes(
                        statement,
                        [statement],
                        shape,
                        "enableCsmStaticCache platform statement",
                    );
                reached.add(key);
                return [];
            }
            if (
                !ts.isExpressionStatement(statement) &&
                !ts.isVariableStatement(statement)
            )
                return undefined;
            const expression = ts.isExpressionStatement(statement)
                ? statement.expression
                : statement.declarationList.declarations[0]?.initializer;
            if (!expression) return undefined;
            const assigned =
                ts.isBinaryExpression(expression) &&
                expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
                    ? context.propertyPath(expression.left)?.join(".")
                    : undefined;
            // The swapped texture is the cache target the task state builds.
            if (assigned === "sg._depthTexture") {
                reached.add(assigned);
                return [];
            }
            // The options the cache keeps.
            if (assigned === "sg._csmCache") {
                const literal = unwrapLiteral(
                    (expression as ts.BinaryExpression).right,
                );
                const members = literal?.properties.map((property) =>
                    ts.isPropertyAssignment(property)
                        ? ([
                              context.propertyName(property.name),
                              property.initializer,
                          ] as const)
                        : undefined,
                );
                const names = members?.map((member) => member?.[0]).join();
                if (
                    !members ||
                    names !==
                        "_refitAngle,_refitMaxIntervalMs,_staticCascadesPerFrame,_cascadeCoveragePadding"
                )
                    return context.contractError(
                        expression,
                        "Expected the cache's four options.",
                    );
                const [angle, interval, perFrame, padding] = members.map(
                    (member) => lowerer.expression(member![1]),
                );
                reached.add(assigned);
                return [
                    `${indent}auto cache = std::make_shared<CsmStaticCacheState>();`,
                    `${indent}cache->options = {${angle}, ${interval}, static_cast<std::uint32_t>(${perFrame}), ${padding}};`,
                    `${indent}generator.csm_cache = std::move(cache);`,
                ];
            }
            return undefined;
        },
        returnValue(expression) {
            const node = expression && unwrapExpression(expression);
            if (node && ts.isIdentifier(node) && node.text === "promise")
                return "std::nullopt";
            if (
                node &&
                ts.isCallExpression(node) &&
                context.expressionMatchesShape(node, "Promise.resolve()")
            )
                return "std::nullopt";
            const error =
                node && ts.isCallExpression(node) && node.arguments.length === 1
                    ? unwrapExpression(node.arguments[0]!)
                    : undefined;
            if (
                node &&
                ts.isCallExpression(node) &&
                context.propertyPath(node.expression)?.join(".") ===
                    "Promise.reject" &&
                error &&
                ts.isNewExpression(error) &&
                ts.isIdentifier(error.expression) &&
                error.arguments?.length === 1 &&
                ts.isStringLiteral(error.arguments[0]!)
            ) {
                rejected.push(error.expression.text);
                return `js::make_error(${stringLiteral(error.expression.text)}, ${stringLiteral(error.arguments[0].text)})`;
            }
            return context.contractError(
                expression ?? declaration,
                "Expected enableCsmStaticCache to reject, resolve or return its promise.",
            );
        },
    });
    for (const shape of [
        ...platformShapes.keys(),
        "sg._depthTexture",
        "sg._csmCache",
        "promise",
        "void",
    ])
        if (!reached.has(shape))
            context.contractError(
                declaration,
                `enableCsmStaticCache no longer has '${shape}'.`,
            );
    if (
        rejected.join() !==
        "Error,RangeError,RangeError,RangeError,Error,RangeError,Error"
    )
        context.contractError(
            declaration,
            "Expected the seven enableCsmStaticCache rejections.",
        );
    return `
// ${context.provenance(enableModule, "enableCsmStaticCache")}
std::optional<js::Error> enable_csm_static_cache(
    Engine& engine, ShadowGeneratorHandle handle, double refit_angle,
    std::optional<double> refit_max_interval_ms,
    std::optional<double> static_cascades_per_frame,
    std::optional<double> cascade_coverage_padding) {
    ShadowGeneratorRecord& generator = ${recordAt("engine.shadow_generators", "handle")};
${body}
}
`;
}

function unwrapLiteral(
    expression: ts.Expression,
): ts.ObjectLiteralExpression | undefined {
    const node = unwrapExpression(expression);
    return ts.isObjectLiteralExpression(node) ? node : undefined;
}
