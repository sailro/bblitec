/**
 * Property stores, member reads, cameras, particle stores, asset roots,
 * material plugin stores, and list/map/entities container tracking for engine
 * reach (`src/ir/engine-reach.ts`).
 */
import ts from "typescript";
import {
    pngDimensions,
    readAssetBytesSync,
} from "../compiler/asset-bytes-sync.js";
import {
    FRAME_GRAPH_TRANSMISSION,
    LIGHT_VECTOR_COMPONENT_FEATURE,
    lightVectorAxis,
    materialColorArray,
    materialFieldHolds,
    materialRecordField,
    materialTypeFamily,
    materialValueFamily,
    meshRecordField,
    pbrTextureSlotProp,
    pbrTextureSlotTargetRefusal,
    recordDiffuseTextureStore,
    recordMaterialColorArrayStore,
    recordMaterialFieldStore,
    recordMeshMaterialStore,
    recordPbrTextureSlotWrite,
    recordReceiveShadowsStore,
    runsForEveryRenderable,
    standardDiffuseTexture,
} from "../compiler/assignments.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import { isDeterministicRandomRead } from "../compiler/deterministic-random.js";
import {
    demandMeshWalk,
    isRecursiveImportedMeshWalk,
    loaderFlattenedContainerRefusal,
    recursiveMeshFlattenFill,
    sourceMeshFlattenWalk,
} from "../compiler/handle-collections.js";
import {
    ENTITIES_LIST_REFUSALS,
    gltfEntitiesSoleRoot,
} from "../compiler/intrinsics/asset.js";
import {
    PARTICLE_2D_BRIDGE_REFUSALS,
    PARTICLE_SCALARS,
    type ParticleScalar,
    recordParticleScalar,
    recordParticleTexture,
} from "../compiler/intrinsics/particle.js";
import {
    SSAO_COMPUTED_KEY_STORE,
    SSAO_RECORD_FIELDS,
    ssaoNormalAttachmentConflict,
    ssaoWriteRefusal,
    writtenSsaoSetting,
} from "../compiler/intrinsics/ssao-options.js";
import { promoteLiveTextData } from "../compiler/intrinsics/text.js";
import {
    isLibraryNodeHandle,
    LIBRARY_NODE_PARENT,
} from "../compiler/lowered-record-surface.js";
import {
    NODE_INPUT_REFUSALS,
    NODE_INPUTS_FEATURE,
} from "../compiler/node-input-surface.js";
import { STATIC_NUMBER_REFUSAL } from "../compiler/option-helpers.js";
import {
    NATIVE_NODE_PARTICLES,
    observeFrozenParticleColumn,
    observeFrozenParticleCount,
    requireParticleBakeWritable,
} from "../compiler/particle-buffer.js";
import {
    frozenParticleSheetFields,
    PARTICLE_SHEET_INDICES,
    PARTICLE_SHEET_SIZES,
    recordFrozenParticleSheet,
} from "../compiler/particle-sheet.js";
import {
    enginePathRead,
    enginePropertyReadRule,
    helperHandleRead,
} from "../compiler/properties.js";
import { libraryName } from "../compiler/symbols.js";
import { unwrapExpression } from "../compiler/syntax.js";
import {
    arrayElementType,
    holdsOnly,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import type { AssetMeshWalk } from "../compiler/types.js";
import { writable } from "../compiler/writable.js";
import {
    FRAME_TASK_METHODS,
    engineOperation,
    FRAME_GRAPH_CONTEXT,
    GPU_ERROR_LISTENER,
    isSubtreeNodeKind,
    LIGHT_PARENT_FEATURE,
    MESH_DEFORMATIONS,
    PARENT_STORE,
    GPU_BUFFER_WRITE,
    PIXELS_TEXTURE_UPLOAD,
    SCREEN_SPACE_TASK,
    SET_PARENT,
    SPLAT_DATA_UPDATE,
    subtreeVisibleCpp,
    TYPED_ARRAY_ELEMENTS,
    VAT_HANDLE,
} from "../engine-operations.js";
import type { CompiledMeshWalk } from "../gltf-mesh-walks.js";
import {
    TEXTURE_UV_PROPERTIES,
    TEXTURE_UV_REFUSALS,
} from "../lowering/standard-uv-transform-lowerer.js";
import { PBR_TRACKED_LAYER_FIELDS } from "../pbr-layer-setters.js";
import {
    type NodeParticleCamera,
    type NodeParticleColumn,
    nodeParticleColumnWidths,
} from "../pinned-node-particle.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { postProcessParamSlot } from "../post-process-effects.js";
import { sceneNodeTransformDescriptor } from "../scene-node-transform-descriptor.js";
import {
    ENGINE_IN_TEST_DISPATCH,
    ENGINE_MEMBER_DISPATCH,
    ENGINE_METHOD_DISPATCH,
    isSceneNodeHandle,
    SHADER_MATERIAL_READS,
    STORE_SPELLING_KIND,
} from "./engine-dispatch.js";
import {
    compositeScalar,
    lightShadowGenerator,
    renderTargetTextureMember,
    ssaoGeometryInput,
} from "./engine-reach-materials.js";
import {
    argument,
    argumentChoices,
    type KeyedStore,
    leavesEarly,
    localReaders,
    makesOwnMeshes,
    MATERIAL_COMPOSITION_STORES,
    MATERIAL_FAMILY_NAMES,
    meshMaterial,
    preparedCall,
    preparedKey,
    type Reached,
    reachFeature,
    type ReachState,
    recordField,
    runsInPlace,
    sceneNodeKind,
    soleReturn,
    ssaoReachedRecord,
    ssrSettingField,
    volumetricFogSettingField,
    fogVolumeSettingField,
    storedThrough,
    noteSceneChange,
} from "./engine-reach-state.js";
import { joinedStoreKind } from "./engine-reach-ui.js";
import {
    noteComposedContainer,
    noteComposedOption,
    noteMaterialChange,
} from "./built-materials.js";
import {
    constructorField,
    containerLiteralEntity,
    ownContainers,
    heldValue,
    isOwnContainer,
    engineCallName,
    engineConstantName,
    generationValue,
    type GenerationValue,
    isGenerationRecord,
    localInitializer,
    objectFields,
    objectField,
    passedArguments,
    deviceQueueCall,
    namesDirectoryPicker,
    pixelsTextureUpload,
    possibleValues,
    programCallee,
    UNKNOWN_AT_GENERATION,
    unview,
} from "./engine.js";
import {
    appendedMaterialPlugins,
    appendedPluginMembers,
    appendedPlugins,
    type FoldedMaterialPlugins,
    foldExecutedMaterialPlugins,
    foldMaterialPluginElements,
    foldMaterialPluginList,
    MATERIAL_PLUGIN_FAMILY_REFUSAL,
    type MaterialPluginFamily,
    materialPluginFamily,
    materialPluginFold,
    recordMaterialPluginList,
    runTimePluginMembers,
} from "./material-plugins.js";
import {
    executeApplicationFunction,
    runApplicationModel,
    type ExecutedArgument,
} from "../compiler/executed-application-function.js";
import { ktx2Dimensions } from "../compressed-texture-package.js";
import { glbEmbeddedImages } from "../gltf-document.js";
import { closedRunContext } from "./shader-builders.js";
import type {
    IrClass,
    IrExpression,
    IrFunction,
    IrLocal,
    IrPlace,
} from "./model.js";
import { IrRefusal, refuse } from "./refusal.js";
import { libraryArguments } from "./literals.js";
import { readsOnlyAnsweredSceneNodes } from "./scene-node-reads.js";
import {
    engineHandleKind,
    helperReadHandle,
    presentEngineHandleKind,
} from "./storage.js";
import { returnedValues, walker, walkFunction } from "./walk.js";

/**
 * Whether an expression writes through a value typed as a camera: a store,
 * update or delete whose place's object chain holds one, or a method call
 * on one or on a member of one (`camera.target.set(...)`).
 */
export function writesCameraType(expression: IrExpression): boolean {
    let object =
        expression.kind === "assign" ||
        expression.kind === "update" ||
        expression.kind === "delete"
            ? expression.target.kind === "property" ||
              expression.target.kind === "element"
                ? expression.target.object
                : undefined
            : expression.kind === "call" && expression.callee.kind === "method"
              ? expression.callee.receiver
              : undefined;
    while (object) {
        if (engineHandleKind(object.type) === "camera") return true;
        const read = unview(object);
        object =
            read.kind === "property" || read.kind === "element"
                ? read.object
                : undefined;
    }
    return false;
}

/**
 * The field a class's getter `name` returns, its body only
 * `return this.<field>` (`get opaqueMaterial() { return this.matOpaque; }`),
 * the class's or its nearest base's; undefined for another member.
 */
function getterField(owner: IrClass, name: string): string | undefined {
    for (let cls: IrClass | undefined = owner; cls; cls = cls.base) {
        const accessor = cls.accessors.get(name);
        if (!accessor) continue;
        const [only, ...rest] = accessor.get?.body.statements ?? [];
        const returned =
            only?.kind === "return" && only.value && rest.length === 0
                ? unview(only.value)
                : undefined;
        return returned?.kind === "property" &&
            unview(returned.object).kind === "this"
            ? returned.name
            : undefined;
    }
    return undefined;
}

/** Marks a pure-2D binding's bridges as reached at run time: the registrar keeps them. */
function bridgesReached(state: ReachState, request: number): void {
    state.sceneManifest.reachedNodeParticles.sprite2d[request]!.bridges = true;
}

/**
 * `bridge.originPx[axis] = value` on a pure-2D binding's bridge, wherever
 * it runs: the mapping the generated registrar's per-frame sync reads
 * (`particleSprite2DOriginCpp`), its bridge read at generation alone.
 * Whether the store is one.
 */
export function particle2DOriginStore(
    state: ReachState,
    stored: IrExpression & { kind: "assign" },
    reachedOwner: (owner: IrExpression) => Reached | undefined,
): boolean {
    if (stored.target.kind !== "element") return false;
    const origin = unview(stored.target.object);
    if (origin.kind !== "property" || origin.name !== "originPx") return false;
    const bridge = reachedOwner(origin.object);
    if (bridge?.kind !== "particle-2d-bridge") return false;
    if (stored.operator !== undefined)
        refuse(stored.node, PARTICLE_2D_BRIDGE_REFUSALS.operator);
    const axis = generationValue(stored.target.index);
    if (axis !== 0 && axis !== 1)
        return refuse(
            stored.target.index.node,
            PARTICLE_2D_BRIDGE_REFUSALS.axis,
        );
    bridgesReached(state, bridge.request);
    state.runtimeConsumed.add(stored.target.object);
    state.storeSpellings.set(stored, {
        kind: STORE_SPELLING_KIND.particle2dOrigin,
        request: bridge.request,
        bridge: bridge.bridge,
        axis,
    });
    return true;
}

/**
 * A particle buffer's read the run performs, wherever it runs, read
 * whole off what generation alone holds: a frozen system's live count
 * or capacity (`observeFrozenParticleCount`) or a column's element
 * (`observeFrozenParticleColumn`), its index read at run time; or
 * `bridge.system.buffer.alive` on a pure-2D binding's bridge, the
 * simulated count the generated registrar keeps
 * (`particleSprite2DAliveCpp`). Whether the read is one.
 */
export function particleBufferRead(
    state: ReachState,
    read: IrExpression,
    reachedOwner: (owner: IrExpression) => Reached | undefined,
): boolean {
    const column = read.kind === "element" ? unview(read.object) : undefined;
    const columnBuffer =
        column?.kind === "property" &&
        Object.hasOwn(nodeParticleColumnWidths, column.name)
            ? reachedOwner(column.object)
            : undefined;
    if (
        read.kind === "element" &&
        column?.kind === "property" &&
        columnBuffer?.kind === "particle-buffer" &&
        !state.sceneManifest.reachedNodeParticles.sets[columnBuffer.set]?.native
    ) {
        const owner = {
            set: columnBuffer.set,
            system: columnBuffer.system,
        };
        observeFrozenParticleColumn(
            state.particleBake,
            owner,
            column.name as NodeParticleColumn,
            read.node,
        );
        reachedOwner(read.index);
        state.runtimeConsumed.add(read.object);
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.particleFrozenColumn,
            ...owner,
            column: column.name,
        });
        return true;
    }
    if (
        read.kind !== "property" ||
        (read.name !== "alive" && read.name !== "capacity")
    )
        return false;
    const counted = reachedOwner(read.object);
    if (
        counted?.kind === "particle-buffer" &&
        !state.sceneManifest.reachedNodeParticles.sets[counted.set]?.native
    ) {
        const owner = { set: counted.set, system: counted.system };
        observeFrozenParticleCount(
            state.particleBake,
            owner,
            read.name,
            read.node,
        );
        state.runtimeConsumed.add(read.object);
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.particleFrozenCount,
            ...owner,
            field: read.name,
        });
        return true;
    }
    if (read.name !== "alive") return false;
    const buffer = unview(read.object);
    if (buffer.kind !== "property" || buffer.name !== "buffer") return false;
    const system = unview(buffer.object);
    if (system.kind !== "property" || system.name !== "system") return false;
    const bridge = reachedOwner(system.object);
    if (bridge?.kind !== "particle-2d-bridge") return false;
    bridgesReached(state, bridge.request);
    state.runtimeConsumed.add(read.object);
    state.storeSpellings.set(read, {
        kind: STORE_SPELLING_KIND.particle2dAlive,
        request: bridge.request,
        bridge: bridge.bridge,
    });
    return true;
}

/**
 * A store by a computed key (`SSAO_COMPUTED_KEY_STORE`): one named store
 * per name, each recorded as the property store it is, which emission
 * selects by the key at run time (`keyedStores`). Undefined for another
 * store, which emission refuses.
 */
export function keyedStore(
    state: ReachState,
    value: IrExpression,
): readonly KeyedStore[] | undefined {
    if (state.keyedStores.has(value)) return state.keyedStores.get(value);
    if (
        value.kind !== "assign" ||
        value.operator !== undefined ||
        value.target.kind !== "element" ||
        (engineHandleKind(value.target.object.type) === undefined &&
            pinnedResourceValueKind(value.target.object.type) === undefined)
    )
        return undefined;
    const { object, index } = value.target;
    const receiver = unview(object);
    const store = SSAO_COMPUTED_KEY_STORE.names(
        {
            record: ssaoReachedRecord(state.walk.runtimeValue(object))?.record,
            byName: receiver.kind === "local",
        },
        () => {
            const known = generationValue(index);
            return {
                known: typeof known === "string" ? known : undefined,
                type: index.type,
            };
        },
        (message) => refuse(index.node, message),
    );
    let names = store?.names;
    if (!names) {
        const owner = state.walk.runtimeValue(object);
        if (owner?.kind === "post-process-task" && owner.composite) {
            const members = index.type.isUnion()
                ? index.type.types
                : [index.type];
            if (
                members.length > 0 &&
                members.every((member) => member.isStringLiteral())
            )
                names = members.map((member) => member.value);
        }
    }
    if (!names) return undefined;
    const stores = names.map((name): KeyedStore => ({
        ...value,
        target: { kind: "property", object, name },
    }));
    state.keyedStores.set(value, stores);
    return stores;
}

/**
 * `setSubtreeVisible` on a scene node other than a mesh: the subtree's
 * call, whose kind the node's pinned type settles; its visibility a
 * boolean the native call takes as it is.
 */
export function subtreeVisible(state: ReachState, call: IrExpression): void {
    const node = argument(call, 0);
    const visible = argument(call, 1);
    if (!node || !visible) return;
    if (!holdsOnly(visible.type, ["boolean"]))
        refuse(
            visible.node,
            "setSubtreeVisible's visibility is reached as a boolean only.",
        );
    // A mesh, or a scene node: a union of them (`Mesh | SceneNode`)
    // is a scene node, whose subtree the pin's call takes as well.
    const kinds = unionMembers(state.checker.getNonNullableType(node.type)).map(
        pinnedHandleKind,
    );
    if (kinds.every((kind) => kind === "mesh")) return;
    if (
        !kinds.every(
            (kind) =>
                kind !== undefined &&
                (kind === "mesh" || isSubtreeNodeKind(kind)),
        )
    )
        refuse(
            node.node,
            "setSubtreeVisible takes a mesh or a scene node the engine reach knows.",
        );
    reachFeature(state, "scene:node-transforms", call.node);
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey("setSubtreeVisible", "node"),
            (engine, [target, flag]) =>
                subtreeVisibleCpp(
                    engine,
                    (target?.handle
                        ? target.cpp
                        : target?.asHandle?.("scene-node")) ??
                        refuse(
                            call.node,
                            "setSubtreeVisible takes a scene node here.",
                        ),
                    flag?.cpp ?? "",
                    true,
                ),
            { features: ["scene:node-transforms"] },
        ),
    );
}

/**
 * `getFrameGraph(scene)._tasks[i]._config.transmission = { copyCount: 1 }`:
 * the scene's transmission opt-in (`FRAME_GRAPH_TRANSMISSION`), which
 * the store becomes (`eraseGenerated`), its `getFrameGraph` call
 * spelling it whole.
 */
export function frameGraphTransmission(
    state: ReachState,
    store: IrExpression,
): void {
    if (store.kind !== "assign" || store.target.kind !== "property")
        return refuse(store.node, "A frame-graph transmission store.");
    let at = unview(store.target.object);
    while (at.kind === "property" || at.kind === "element")
        at = unview(at.object);
    const call = at;
    const [scene] = call.kind === "call" ? call.arguments : [];
    if (engineCallName(call) !== "getFrameGraph" || !scene)
        return refuse(
            store.node,
            "A frame-graph transmission store reads getFrameGraph's own task.",
        );
    if (unview(store.value).kind !== "object")
        refuse(store.value.node, FRAME_GRAPH_TRANSMISSION.options);
    const copyCount = objectField(store.value, "copyCount");
    if (!copyCount || generationValue(copyCount) !== 1)
        refuse(store.value.node, FRAME_GRAPH_TRANSMISSION.copyCount);
    if (state.walk.expression(scene.value)?.kind !== "scene")
        refuse(
            scene.value.node,
            "getFrameGraph takes a scene the engine reach knows.",
        );
    for (const feature of FRAME_GRAPH_TRANSMISSION.features)
        reachFeature(state, feature, store.node);
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey("getFrameGraph", "transmission"),
            (_engine, [owner]) =>
                FRAME_GRAPH_TRANSMISSION.cpp(
                    owner?.cpp ??
                        refuse(store.node, "getFrameGraph takes its scene."),
                ),
            { features: FRAME_GRAPH_TRANSMISSION.features },
        ),
    );
    state.transmissionStores.set(store, call);
}

/**
 * A read of an SSAO record's setting, or of a task's normal input,
 * which emission reads off the record (`storeSpellings`).
 */
export function ssaoRead(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression,
    name: string,
): void {
    const ssao = ssaoReachedRecord(owner);
    const field = ssao && SSAO_RECORD_FIELDS[ssao.record][name];
    if (ssao && field)
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.ssaoSetting,
            record: ssao.record,
            field,
        });
    else if (ssao?.record === "task" && name === "normalTexture")
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.ssaoNormal,
            input: "read",
        });
}

export function ssrRead(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression & { kind: "property" },
    name: string,
): void {
    const field = ssrSettingField(owner, read.object.type, name);
    if (field)
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.ssrSetting,
            field: field.field,
            value: field.value,
        });
}

export function volumetricFogRead(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression & { kind: "property" },
    name: string,
): void {
    const field = volumetricFogSettingField(owner, read.object.type, name);
    if (field) {
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.volumetricFogSetting,
            field: field.field,
            value: field.value,
        });
        return;
    }
    const volField = fogVolumeSettingField(owner, read.object.type, name);
    if (volField)
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.fogVolumeSetting,
            field: volField.field,
            value: volField.value,
        });
}

/**
 * The kinds of scene node `node` holds: its own (`sceneNodeKind`), a
 * program call's one `return`'s (`soleReturn`), a local's initializer's,
 * or each one the calls of its function pass a parameter
 * (`passedKnown`); undefined where one is not known.
 */
export function sceneNodeKinds(
    state: ReachState,
    node: IrExpression | IrLocal,
    seen: ReadonlySet<IrLocal> = new Set(),
): readonly ("mesh" | "transform-node")[] | undefined {
    let local: IrLocal;
    if ("kind" in node) {
        const typed = sceneNodeKind(node);
        if (typed) return [typed];
        const read = unview(node);
        if (read.kind === "call") {
            const fn = programCallee(read);
            const returned = fn && soleReturn(fn);
            return returned && sceneNodeKinds(state, returned, seen);
        }
        if (read.kind !== "local") return undefined;
        local = read.local;
    } else local = node;
    if (seen.has(local) || local.reassigned) return undefined;
    const walked = new Set(seen).add(local);
    const initializer = localInitializer(local);
    if (initializer) return sceneNodeKinds(state, initializer, walked);
    const passed = passedKnown(state, local, (argument) =>
        sceneNodeKinds(state, argument, walked),
    );
    const known = passed.filter(
        (each): each is readonly ("mesh" | "transform-node")[] =>
            each !== undefined,
    );
    return known.length > 0 && known.length === passed.length
        ? [...new Set(known.flat())]
        : undefined;
}

/** What a parameter read may hold, out of run order, as the reach knows it (`passedKnown`). */
export function passedValues(
    state: ReachState,
    value: IrExpression,
): (Reached | undefined)[] {
    return passedKnown(state, value, state.walk.runtimeValue);
}

/**
 * What `know` knows of a parameter read, out of run order: of the
 * argument each call of its function passes it (`callSites`, a
 * function the program takes as a value having none, unless only a
 * local's direct calls call it, `calledDirectly`), through the
 * parameters those arguments read, a recursive call's passing a
 * parameter on to itself adding nothing; none for another value.
 */
export function passedKnown<T>(
    state: ReachState,
    value: IrExpression | IrLocal,
    know: (argument: IrExpression) => T | undefined,
    seen = new Set<IrLocal>(),
): (T | undefined)[] {
    const read = "kind" in value ? unview(value) : undefined;
    const local = !("kind" in value)
        ? value
        : read?.kind === "local"
          ? read.local
          : undefined;
    if (!local || local.reassigned) return [];
    const fn = local.function;
    const index = fn.parameters.findIndex(
        (parameter) => parameter.local === local,
    );
    const sites =
        index < 0 ||
        fn.parameters[index]!.rest ||
        (state.referenced.has(fn) && !state.calledDirectly.has(fn))
            ? undefined
            : state.callSites.get(fn);
    if (!sites) return [];
    seen.add(local);
    return sites.flatMap((call) => {
        const argument =
            call.kind === "call" &&
            !call.arguments.slice(0, index + 1).some((each) => each.spread)
                ? call.arguments[index]?.value
                : undefined;
        if (!argument) return [undefined];
        return argumentChoices(argument).flatMap((choice) => {
            const each = unview(choice);
            if (each.kind === "local" && seen.has(each.local)) return [];
            const known = know(choice);
            if (known) return [known];
            const nested = passedKnown(state, choice, know, seen);
            return nested.length > 0 ? nested : [undefined];
        });
    });
}

function makesOtherTextures(state: ReachState): boolean {
    return (state.otherTextures ??= state.program.functions.some((fn) => {
        let makes = false;
        walkFunction(fn, (each) => {
            const made = engineCallName(each);
            const result = made && engineOperation(made)?.result;
            if (
                result === "texture" &&
                made !== "loadTexture2D" &&
                made !== "loadKtx2Texture2D" &&
                made !== "cloneTexture2D"
            )
                makes = true;
            if (
                result === "render-target" ||
                result === "render-target-texture"
            )
                makes = true;
        });
        return makes;
    }));
}

/**
 * A texture only the run knows (a load's promise settled): one of the
 * files and pixels the stored setter dispatches over, where the program
 * makes no solid or render texture.
 */
function runTimeTexture(
    state: ReachState,
    value: Reached | undefined,
    stored: IrExpression,
): boolean {
    return (
        value === undefined &&
        engineHandleKind(state.checker.getNonNullableType(stored.type)) ===
            "texture" &&
        (!makesOtherTextures(state) || state.facts.realm)
    );
}

export function store(
    state: ReachState,
    owner: Reached | undefined,
    name: string,
    value: Reached | undefined,
    site: IrExpression,
    stored: IrExpression,
    plain: boolean,
): void {
    const node = site.node;
    // An SSAO record's setting (`writtenSsaoSetting`), or a task's
    // normal input: a setting that selects programs makes composition
    // build each of its modes.
    const ssao = ssaoReachedRecord(owner);
    if (ssao) {
        if (!plain)
            refuse(
                node,
                ssaoWriteRefusal(ssao.record, name, "it takes a plain store"),
            );
        if (ssao.record === "task" && name === "normalTexture") {
            const known = generationValue(stored);
            const input =
                known === undefined || known === null
                    ? undefined
                    : ssaoGeometryInput(
                          state,
                          stored,
                          "SSAO task normalTexture",
                          true,
                      );
            if (input) {
                const held = state.sceneManifest.ssaoNormalAttachment(
                    ssao.manifest,
                );
                if (held !== undefined && held !== input.attachment)
                    refuse(
                        node,
                        ssaoWriteRefusal(
                            "task",
                            name,
                            ssaoNormalAttachmentConflict(held),
                        ),
                    );
                state.sceneManifest.recordSsaoNormalAttachment(
                    input.attachment,
                    ssao.manifest,
                );
            }
            state.sceneManifest.recordSsaoLiveSetting("normal", ssao.manifest);
            state.storeSpellings.set(site, {
                kind: STORE_SPELLING_KIND.ssaoNormal,
                input: !input ? "none" : input.known ? "attachment" : "choice",
            });
            return;
        }
        const field = writtenSsaoSetting(ssao.record, name, (message) =>
            refuse(node, message),
        );
        if (field.live)
            state.sceneManifest.recordSsaoLiveSetting(
                field.live,
                ssao.manifest,
            );
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.ssaoSetting,
            record: ssao.record,
            field,
        });
        return;
    }
    // A plain effect's settable option, into its parameter slot
    // (`postProcessParamSlot`), which emission spells.
    if (owner?.kind === "post-process-task") {
        if (name === "executionEnabled") return;
        if (owner.composite) {
            if (!plain)
                refuse(
                    node,
                    "A composite post-process option takes a plain store.",
                );
            if (!compositeScalar(state, owner.composite, name, site)) {
                if (
                    state.facts.realm &&
                    owner.composite.intrinsic ===
                        "createBloomPostProcessTask" &&
                    name === "kernel"
                )
                    return;
                refuse(
                    node,
                    `'${name}' is a setter on a composite post-process task with no represented live accessor.`,
                );
            }
            return;
        }
        const slot =
            postProcessParamSlot(owner.intrinsic, name) ??
            refuse(
                node,
                `Post-process effect '${owner.intrinsic}' has no settable option '${name}'.`,
            );
        if (!plain) refuse(node, "A post-process option takes a plain store.");
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.postProcessParam,
            slot,
        });
        return;
    }
    // A screen-space task's enabled gate or scalar setting, a field of
    // its record the generated frame function reads.
    if (owner?.kind === "screen-space-task") {
        if (name === "executionEnabled") return;
        if (!plain && name !== "resetVersion")
            refuse(node, "A screen-space setting takes a plain store.");
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.screenSpaceSetting,
            ...SCREEN_SPACE_TASK.setting(
                owner.manifest.intrinsic,
                name,
                (message) => refuse(node, message),
            ),
        });
        return;
    }
    const ssrField =
        site.kind === "assign" && site.target.kind === "property"
            ? ssrSettingField(owner, site.target.object.type, name)
            : undefined;
    if (ssrField) {
        if (!plain) refuse(node, "An SSR setting takes a plain store.");
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.ssrSetting,
            field: ssrField.field,
            value: ssrField.value,
        });
        return;
    }
    const fogField =
        site.kind === "assign" && site.target.kind === "property"
            ? volumetricFogSettingField(owner, site.target.object.type, name)
            : undefined;
    if (fogField) {
        if (!plain)
            refuse(node, "A volumetric fog setting takes a plain store.");
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.volumetricFogSetting,
            field: fogField.field,
            value: fogField.value,
        });
        return;
    }
    const volField =
        site.kind === "assign" && site.target.kind === "property"
            ? fogVolumeSettingField(owner, site.target.object.type, name)
            : undefined;
    if (volField) {
        if (!plain) refuse(node, "A fog volume setting takes a plain store.");
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.fogVolumeSetting,
            field: volField.field,
            value: volField.value,
        });
        return;
    }
    // A material's colour array, which emission spells: what the store
    // changes of composition.
    if (owner?.kind === "material" && materialColorArray(name)) {
        recordMaterialColorArrayStore(state.sceneManifest, owner.value, name);
        return;
    }
    // A material's record field store: one family's member
    // (`materialRecordField`) on a material of that family, and what
    // the store changes of composition is recorded.
    if (
        owner?.kind === "material" &&
        (MATERIAL_COMPOSITION_STORES.includes(name) ||
            materialRecordField(name))
    ) {
        const field = materialRecordField(name);
        if (
            field &&
            !materialFieldHolds(field.family, materialValueFamily(owner.value))
        )
            refuse(
                node,
                `A store to '${name}' requires a ${MATERIAL_FAMILY_NAMES[field.family]} material the engine reach knows.`,
            );
        const known = plain ? generationValue(stored) : undefined;
        recordMaterialFieldStore(
            state.sceneManifest,
            owner.value,
            name,
            materialValueFamily(owner.value),
            typeof known === "number" || typeof known === "boolean"
                ? known
                : undefined,
            plain,
        );
        return;
    }
    // A morph or skeleton attachment on a scene mesh, which composition
    // reads (`recordSceneMeshDeformation`), before the engine starts.
    const deformation = MESH_DEFORMATIONS.find(
        (each) => each.property === name,
    );
    if (deformation) {
        if (owner?.kind !== "mesh" || value?.kind !== deformation.value)
            return refuse(
                node,
                `A mesh's ${name} other than ${deformation.creation}'s result on a scene mesh is not reached yet.`,
            );
        if (!plain || state.started)
            return refuse(
                node,
                `A mesh's ${name} takes a plain store before startEngine.`,
            );
        state.sceneManifest.recordSceneMeshDeformation(
            owner.sceneMeshIndex,
            deformation.deformation,
            node,
        );
        reachFeature(state, deformation.feature, node);
        return;
    }
    // A scene mesh's, or a mesh only the run knows (a loaded
    // container's), which composes the dynamic receivers.
    if (
        (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
        name === "receiveShadows"
    ) {
        if (!plain)
            refuse(node, "A mesh's receiveShadows takes a plain store.");
        const known = generationValue(stored);
        const sceneMeshIndex =
            owner.kind === "mesh" ? owner.sceneMeshIndex : undefined;
        recordReceiveShadowsStore(
            state.sceneManifest,
            sceneMeshIndex,
            typeof known === "boolean" ? known : undefined,
        );
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.receiveShadows,
            profiled: sceneMeshIndex !== undefined,
        });
        return;
    }
    // A texture's UV transform property, written on the texture before
    // a material slot takes its copy (`boundTextures`); its `invertY`
    // is composition input, which generation settles.
    const uv =
        owner?.kind === "texture" ? TEXTURE_UV_PROPERTIES[name] : undefined;
    if (uv && owner?.kind === "texture") {
        if (!plain) refuse(node, `A texture's ${name} takes a plain store.`);
        if (owner.storage !== "pixels" && owner.storage !== "file")
            refuse(node, TEXTURE_UV_REFUSALS.storage(name));
        if (state.boundTextures.has(owner))
            refuse(node, TEXTURE_UV_REFUSALS.bound(name));
        const known = generationValue(stored);
        if (uv.value === "boolean" && typeof known !== "boolean")
            refuse(node, TEXTURE_UV_REFUSALS.invertY);
        const facts = state.textureObjectFacts.get(owner) ?? {};
        if (typeof known === "boolean") facts.invertY = known;
        if (name === "uAng")
            facts.uAng = typeof known === "number" ? known : null;
        state.textureObjectFacts.set(owner, facts);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.textureUv,
            record: uv.record,
            ...(typeof known === "boolean" ? { known } : {}),
        });
        return;
    }
    // A Standard material's diffuse slot takes the texture through the
    // setter of its storage, which emission spells (`storeSpellings`):
    // on the material the reach knows, or one only the run knows
    // (`recordedStore`).
    if (
        (owner === undefined || owner.kind === "material") &&
        name === "diffuseTexture"
    ) {
        if (owner) recordDiffuseTextureStore(owner.value);
        if (runTimeTexture(state, value, stored)) {
            if (state.checker.getNonNullableType(stored.type) !== stored.type)
                refuse(
                    node,
                    "A diffuse texture that may be absent is not reached yet.",
                );
            const { features: reached } = standardDiffuseTexture("stored");
            for (const feature of reached) reachFeature(state, feature, node);
            state.storeSpellings.set(site, {
                kind: STORE_SPELLING_KIND.diffuseTexture,
                storage: "stored",
            });
            return;
        }
        if (value?.kind !== "texture")
            refuse(node, "A diffuse texture the engine reach does not know.");
        state.boundTextures.add(value);
        // The pin clears the slot for undefined, which the setter does not take.
        if (state.checker.getNonNullableType(stored.type) !== stored.type)
            refuse(
                node,
                "A diffuse texture that may be absent is not reached yet.",
            );
        // The IR holds a texture as a `bbl::StoredTexture`; a render
        // target's routes through the `"stored"` setter, which dispatches
        // across stored texture alternatives (`storedDiffuseOperand`).
        const storage = value.storage === "render" ? "stored" : value.storage;
        const { features: reached } = standardDiffuseTexture(storage);
        for (const feature of reached) reachFeature(state, feature, node);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.diffuseTexture,
            storage,
        });
        return;
    }
    // A PBR texture prop on a loaded material each mesh of a proven
    // walk holds, its loop in run order before registration (the pin
    // binds it when the material is first built); a bent normal
    // texture's presence is composition input (`recordPbrTextureSlotWrite`).
    const slotProp = pbrTextureSlotProp(name);
    if (
        slotProp &&
        plain &&
        generationValue(stored) === undefined &&
        (owner === undefined ||
            (owner.kind === "material" &&
                materialValueFamily(owner.value) === "pbr"))
    ) {
        reachFeature(state, "material:pbr", node);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.pbrTexture,
            slot: slotProp.slot,
            clear: true,
        });
        return;
    }
    // A PBR texture prop the pin binds at the next rebuildMaterial
    // (`rebuilt`), stored past the first build (`pastFirstBuild`), on the
    // material it names, else on every scene-code PBR material it can
    // be (`pbrTextureSlotTargetRefusal`).
    if (
        slotProp?.setup === "rebuilt" &&
        (owner === undefined || owner.kind === "material") &&
        (state.started || state.pastFirstBuild.has(site))
    ) {
        const refusal = pbrTextureSlotTargetRefusal(
            name,
            slotProp.slot,
            owner
                ? materialValueFamily(owner.value)
                : materialTypeFamily(
                      state.checker.getNonNullableType(
                          (site.kind === "assign" &&
                          site.target.kind === "property"
                              ? site.target.object
                              : site
                          ).type,
                      ),
                  ),
            owner?.value ?? {},
            state.sceneManifest.scenePbrMaterials,
        );
        if (refusal) return refuse(node, refusal);
        if (!plain) return refuse(node, `PBR ${name} takes a plain store.`);
        if (value?.kind === "texture") state.boundTextures.add(value);
        else if (!runTimeTexture(state, value, stored))
            return refuse(
                node,
                `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
            );
        reachFeature(state, "material:pbr", node);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.pbrTexture,
            slot: slotProp.slot,
        });
        return;
    }
    // A live slot's texture replaced where a test of it guards the
    // store (`presenceGuardedSlotStores`), on any material, through its
    // PBR view where the record may be Standard.
    if (
        slotProp?.setup === "live" &&
        (owner === undefined || owner.kind === "material") &&
        state.guardedSlotStores.has(node)
    ) {
        if (value?.kind === "texture") state.boundTextures.add(value);
        else if (!runTimeTexture(state, value, stored))
            return refuse(
                node,
                `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
            );
        reachFeature(state, "material:pbr", node);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.pbrTexture,
            slot: slotProp.slot,
            view: true,
        });
        return;
    }
    const order = `PBR ${name} requires a plain store before scene registration: the pin binds it when the material is first built.`;
    // A scene-code PBR material's ORM or base-colour slot written before
    // its first build (`PBR_TEXTURE_SLOT_PROPS`): the slot takes the texture whole,
    // whatever made it (`set_pbr_texture`); its presence composes nothing.
    if (
        owner?.kind === "material" &&
        (slotProp?.slot === "orm" || slotProp?.slot === "base_color") &&
        !owner.value.assetPbrMaterial &&
        !owner.value.assetWholeMeshList &&
        materialValueFamily(owner.value) === "pbr"
    ) {
        if (!plain || state.registered || state.started)
            return refuse(node, order);
        noteComposedOption(state, owner, site, order);
        if (value?.kind !== "texture")
            return refuse(
                node,
                `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
            );
        reachFeature(state, "material:pbr", node);
        state.boundTextures.add(value);
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.pbrTexture,
            slot: slotProp.slot,
        });
        return;
    }
    if (owner?.kind === "material" && slotProp) {
        const walk = owner.value.assetWholeMeshList;
        if (
            slotProp.slot !== "bent_normal" ||
            !walk?.definiteBody ||
            materialValueFamily(owner.value) !== "pbr"
        )
            return refuse(
                node,
                `A store to PBR ${name} is reached on the loaded material of each mesh a proven walk visits in run order; another is not reached yet.`,
            );
        if (!plain || state.registered || state.started)
            return refuse(node, order);
        noteComposedContainer(state, walk, site, order);
        if (value?.kind !== "texture" || value.storage !== "file")
            return refuse(
                node,
                `A PBR ${name} other than a loaded file texture is not reached yet.`,
            );
        reachFeature(state, "material:pbr", node);
        state.boundTextures.add(value);
        recordPbrTextureSlotWrite(
            state.sceneManifest,
            owner.value,
            slotProp.slot,
            ts.isBinaryExpression(node) && runsForEveryRenderable(node, walk),
        );
        state.storeSpellings.set(site, {
            kind: STORE_SPELLING_KIND.pbrTexture,
            slot: slotProp.slot,
        });
        return;
    }
    if (owner?.kind === "scene" && name === "camera") {
        if (value) owner.camera = value;
        return;
    }
    // The pin's `ShadowTask` walks `scene.lights` and its receiver
    // slots come from the same walk, so the generator is reachable from
    // the light, where a later `setShadowTaskCasterMeshes(light.
    // shadowGenerator, ...)` reads it back.
    if (owner?.kind === "light" && name === "shadowGenerator") {
        if (!plain)
            refuse(node, "A light's shadowGenerator takes a plain store.");
        if (value?.kind !== "shadow-generator" || !owner.value.lightIdentity)
            return refuse(
                node,
                "A light's shadow generator the engine reach does not know.",
            );
        writable(owner.value.lightIdentity).shadowGeneratorIndex = value.index;
        return;
    }
    // Composition keeps both tone-mapping states once a scene writes it.
    if (owner?.kind === "image-processing" && name === "toneMappingEnabled") {
        state.sceneManifest.recordToneMappingEnabledMutation();
        if (generationValue(stored) !== false)
            state.toneMappingEnables.add(site);
        noteSceneChange(state, state.lateToneMappings, site, owner.scene);
        return;
    }
    // The curve is one of the pin's `ToneMapping` records, whose WGSL
    // composition splices into the PBR fragment; engine emission
    // refuses any other value. (`exposure` and `contrast` writes
    // record nothing: their TAA admission matters only with TAA,
    // which the IR does not reach yet.)
    if (owner?.kind === "image-processing" && name === "toneMapping") {
        const curve = engineConstantName(stored);
        if (curve !== undefined && toneMappingExportNames().includes(curve)) {
            state.sceneManifest.selectToneMapping(curve);
            state.toneMappingCurves.add(site);
            noteSceneChange(state, state.lateToneMappings, site, owner.scene);
        }
        return;
    }
    if (
        (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
        name === "material"
    ) {
        // What run order knows, else the materials the run may hold
        // (`valueChoices`).
        const materials = value ? [value] : state.walk.valueChoices(stored);
        const targetProfile =
            owner.kind === "mesh" ? owner.sceneMeshIndex : undefined;
        let recordedAny = false;
        for (const material of materials) {
            if (material?.kind !== "material") {
                if (state.facts.realm) {
                    state.sceneManifest.recordUnknownSceneMaterialAssignment(
                        targetProfile,
                    );
                    recordedAny = true;
                    continue;
                }
                return refuse(
                    node,
                    "A mesh material the engine reach does not know.",
                );
            }
            recordMeshMaterialStore(
                { sceneManifest: state.sceneManifest },
                owner.kind === "mesh"
                    ? { sceneMeshIndex: owner.sceneMeshIndex }
                    : owner.meshes
                      ? { possibleSceneMeshProfiles: owner.meshes }
                      : {},
                material.value,
            );
            recordedAny = true;
        }
        if (!recordedAny) {
            if (state.facts.realm)
                state.sceneManifest.recordUnknownSceneMaterialAssignment(
                    targetProfile,
                );
            else
                refuse(node, "A mesh material the engine reach does not know.");
        }
    } else if (owner?.kind === "runtime-mesh" && name !== "name")
        refuse(
            node,
            `A store to the property ${name} of a scene's mesh at run time is not reached yet.`,
        );
}

/** `createArcRotateCamera`'s construction where generation knows every argument (a target's missing axis is 0). */
export function arcRotateProgram(
    call: IrExpression,
): NodeParticleCamera | undefined {
    const scalar = (index: number): number | undefined => {
        const value = argument(call, index);
        const known = value && generationValue(value);
        return typeof known === "number" ? known : undefined;
    };
    const [alpha, beta, radius] = [scalar(0), scalar(1), scalar(2)];
    const target = argument(call, 3);
    const known = target && generationValue(target);
    const axis = (name: "x" | "y" | "z"): number | undefined => {
        if (!isGenerationRecord(known)) return undefined;
        const lane = known[name];
        return lane === undefined
            ? 0
            : typeof lane === "number"
              ? lane
              : undefined;
    };
    const [x, y, z] = [axis("x"), axis("y"), axis("z")];
    return alpha === undefined ||
        beta === undefined ||
        radius === undefined ||
        x === undefined ||
        y === undefined ||
        z === undefined
        ? undefined
        : {
              kind: "arc-rotate",
              alpha,
              beta,
              radius,
              target: [x, y, z],
              properties: [],
          };
}

/** The camera an object chain reaches (`camera`, `camera.target`); undefined for another. */
export function chainCamera(
    state: ReachState,
    start: IrExpression | undefined,
): Reached | undefined {
    let object = start;
    while (object) {
        const reached = state.walk.boundValue(object);
        if (reached?.kind === "camera") return reached;
        const read = unview(object);
        object =
            read.kind === "property" || read.kind === "element"
                ? read.object
                : undefined;
    }
    return undefined;
}

/**
 * A write in run order through a camera: a plain store of a number
 * generation knows to the camera's own property joins its program; any
 * other drops it. One after a flow-map build replayed the camera
 * refuses: the bake saw the camera before it.
 */
export function cameraWrite(
    state: ReachState,
    target: IrPlace,
    plain: IrExpression | undefined,
    node: ts.Node,
): void {
    const camera = chainCamera(
        state,
        target.kind === "property" || target.kind === "element"
            ? target.object
            : undefined,
    );
    if (!camera) return;
    const program = state.cameraPrograms.get(camera);
    if (state.replayedCameras.has(camera) || !program)
        return cameraTouched(state, camera, node);
    const own =
        target.kind === "property" &&
        state.walk.boundValue(target.object) === camera;
    const known = own && plain ? generationValue(plain) : undefined;
    if (target.kind === "property" && typeof known === "number")
        program.properties.push([target.name, known]);
    else state.cameraPrograms.set(camera, null);
}

function cameraProgramSnapshot(
    state: ReachState,
    scene: Reached | undefined,
): { camera: Reached; program: NodeParticleCamera } | undefined {
    const camera = scene?.kind === "scene" ? scene.camera : undefined;
    const program = camera && state.cameraPrograms.get(camera);
    if (!camera || !program) return undefined;
    return {
        camera,
        program: { ...program, properties: [...program.properties] },
    };
}

/**
 * The scene's camera a flow-map build replays (its view-projection
 * derives from it during the build), as it stands at the build; one
 * the reach cannot replay refuses rather than baking another.
 */
export function flowMapCamera(
    state: ReachState,
    scene: Reached | undefined,
    node: ts.Node,
): NodeParticleCamera {
    const snapshot = cameraProgramSnapshot(state, scene);
    if (!snapshot)
        return refuse(
            node,
            "A flow-map node-particle build reads the scene's camera; this scene's camera is not a static arc-rotate construction.",
        );
    if (state.unorderedCameraWrites.length > 0)
        refuse(
            state.unorderedCameraWrites[0]!,
            "A camera written out of run order, in a program whose flow-map node-particle build replays the scene's camera, is not reached yet.",
        );
    state.replayedCameras.add(snapshot.camera);
    state.flowMapBuilds.push(node);
    return snapshot.program;
}

export function optionalFlowMapCamera(
    state: ReachState,
    scene: Reached | undefined,
): NodeParticleCamera | undefined {
    if (state.unorderedCameraWrites.length > 0) return undefined;
    return cameraProgramSnapshot(state, scene)?.program;
}

/** A write in run order through `camera` it cannot replay: its program goes; after a flow-map build replayed it, it refuses. */
export function cameraTouched(
    state: ReachState,
    camera: Reached | undefined,
    node: ts.Node,
): void {
    if (!camera) return;
    if (state.replayedCameras.has(camera))
        refuse(
            node,
            "A camera a flow-map node-particle build replayed, written after the build, is not reached yet.",
        );
    state.cameraPrograms.set(camera, null);
}

/**
 * A write the reach walks out of run order through a value typed as a
 * camera, or a method call on one or on a member of one: a flow-map
 * build cannot tell whether it ran before it.
 */
export function unorderedCameraWrite(state: ReachState, node: ts.Node): void {
    state.unorderedCameraWrites.push(node);
    if (state.flowMapBuilds.length > 0)
        refuse(
            node,
            "A camera written out of run order, in a program whose flow-map node-particle build replays the scene's camera, is not reached yet.",
        );
}

/**
 * Records a scene's camera stored as `camera`, none where it takes it away:
 * the run's where it stores it out of run order (`atRunTime`), on any scene
 * the program made where the reach knows none.
 */
export function storeSceneCamera(
    state: ReachState,
    scene: Reached | undefined,
    camera: Reached | undefined,
    atRunTime: boolean,
    node: ts.Node,
): void {
    if (atRunTime) unorderedCameraWrite(state, node);
    const known = scene?.kind === "scene" ? scene : undefined;
    if (known && camera && !atRunTime) {
        known.camera = camera;
        return;
    }
    for (const each of known ? [known] : state.scenes) delete each.camera;
}

/** Whether a store replaces `Math.random` in a program of native sets. */
export function nativeRandomStore(
    state: ReachState,
    value: IrExpression,
): boolean {
    return (
        value.kind === "assign" &&
        value.target.kind === "property" &&
        value.target.name === "random" &&
        unview(value.target.object).kind === "global" &&
        ts.isBinaryExpression(value.node) &&
        ts.isPropertyAccessExpression(value.node.left) &&
        isDeterministicRandomRead(state.randomContext, value.node.left) &&
        state.sceneManifest.reachedNodeParticles.sets.some((set) => set.native)
    );
}

/** Whether an expression reads `Math.random` as a value. */
export function randomRead(
    state: ReachState,
    value: IrExpression | undefined,
): boolean {
    return (
        value !== undefined &&
        ts.isPropertyAccessExpression(value.node) &&
        isDeterministicRandomRead(state.randomContext, value.node)
    );
}

/**
 * Whether a `Math.random` store puts back the built-in generator a local
 * saved, the local then read at generation only. Any other store is an
 * override from there on.
 */
export function restoresBuiltinRandom(
    state: ReachState,
    store: IrExpression & { kind: "assign" },
): boolean {
    const saved = unview(store.value);
    if (
        saved.kind !== "local" ||
        saved.local.reassigned ||
        !randomRead(state, localInitializer(saved.local))
    ) {
        state.randomOverridden = true;
        return false;
    }
    if (!state.builtinRandomLocals.has(saved.local))
        refuse(
            store.node,
            "A Math.random saved while another function replaces it is not restored yet.",
        );
    state.generationLocals.add(saved.local);
    // Out of run order, the override may still hold after it.
    if (state.unorderedDepth === 0) state.randomOverridden = false;
    return true;
}

/**
 * `Math.random = fn` in a program of native sets, which draw from it at
 * run time: the override installed there; `Math.random = original`,
 * the generator a local saved, the built-in one back, the local read at
 * generation only (`NATIVE_NODE_PARTICLES.randomOverrideCpp`).
 */
export function randomOverride(
    state: ReachState,
    store: IrExpression & { kind: "assign" },
): void {
    if (
        state.sceneManifest.reachedNodeParticles.sets.some((set) => !set.native)
    )
        refuse(store.node, NATIVE_NODE_PARTICLES.randomSpan);
    if (store.operator !== undefined)
        refuse(
            store.node,
            "Math.random is replaced by an arrow function or not at all.",
        );
    const restore = restoresBuiltinRandom(state, store);
    if (restore) state.runtimeConsumed.add(store.value);
    state.storeSpellings.set(store, {
        kind: STORE_SPELLING_KIND.randomOverride,
        restore,
    });
    state.nativeParticleStores.add(store);
}

/**
 * `system._spriteSheet = { cellWidth, cellHeight, cellIndex, update }`
 * (\`frozenParticleSheetFields\`): static cell sizes, and cell indices
 * the run shares with the frozen buffer, stored at run time.
 */
function particleSheetStore(
    state: ReachState,
    owner: { set: number; system: number },
    assign: IrExpression & { kind: "assign" },
): void {
    const node = assign.node;
    if (!ts.isBinaryExpression(node))
        return refuse(
            node,
            "A frozen particle sprite sheet takes a plain assignment.",
        );
    requireParticleBakeWritable(state.particleBake, owner, node);
    const fields = frozenParticleSheetFields(
        {
            unwrap: unwrapExpression,
            checker: state.checker,
            fail: refuse,
        },
        node,
    );
    const literal = unview(assign.value);
    const field = (name: string): IrExpression =>
        literal.kind === "object"
            ? (literal.fields[
                  literal.layout.fields.findIndex((each) => each.name === name)
              ] ??
              refuse(
                  node,
                  `A frozen particle sprite sheet requires '${name}'.`,
              ))
            : refuse(
                  node,
                  "A frozen particle sprite sheet is supplied as an object literal; replacing fields through a sheet-object alias is not lowered.",
              );
    const size = (
        name: keyof typeof PARTICLE_SHEET_SIZES,
        at: ts.Expression,
    ): number => {
        const value = generationValue(field(name));
        return typeof value === "number"
            ? value
            : refuse(at, STATIC_NUMBER_REFUSAL(PARTICLE_SHEET_SIZES[name]));
    };
    const width = size("cellWidth", fields.cellWidth);
    const height = size("cellHeight", fields.cellHeight);
    const indices = field("cellIndex");
    if (
        state.checker.getNonNullableType(indices.type).symbol?.name !==
        TYPED_ARRAY_ELEMENTS.i32.pinned
    )
        return refuse(fields.cellIndex, PARTICLE_SHEET_INDICES);
    recordFrozenParticleSheet(state.particleBake, owner, node);
    state.walk.expression(indices);
    state.storeSpellings.set(assign, {
        kind: STORE_SPELLING_KIND.particleSheet,
        ...owner,
        width,
        height,
        indices,
    });
    state.nativeParticleStores.add(assign);
    state.runtimeConsumed.add(
        assign.target.kind === "property" ? assign.target.object : assign.value,
    );
}

/**
 * A store to a node-particle system in run order: a scalar the bake
 * replays as a step (`recordParticleScalar`), or its texture
 * (`recordParticleTexture`).
 */
export function particleSystemStore(
    state: ReachState,
    owner: Reached & { kind: "particle-system" },
    name: string,
    stored: Reached | undefined,
    assign: IrExpression & { kind: "assign" },
): void {
    if (assign.operator !== undefined)
        refuse(
            assign.node,
            `A node-particle system's ${name} takes a plain store.`,
        );
    const target = { set: owner.set, system: owner.system };
    // A native set's scalar is written at run time, read off nothing
    // the program holds (`NATIVE_NODE_PARTICLES.scalarCpp`).
    if (
        state.sceneManifest.reachedNodeParticles.sets[owner.set]?.native &&
        (PARTICLE_SCALARS as readonly string[]).includes(name)
    ) {
        state.storeSpellings.set(assign, {
            kind: STORE_SPELLING_KIND.nativeParticleScalar,
            ...target,
            name,
        });
        state.nativeParticleStores.add(assign);
        if (assign.target.kind === "property")
            state.runtimeConsumed.add(assign.target.object);
        return;
    }
    if ((PARTICLE_SCALARS as readonly string[]).includes(name)) {
        const known = generationValue(assign.value);
        recordParticleScalar(
            state.particleBake,
            target,
            name as ParticleScalar,
            typeof known === "number" ? known : undefined,
            assign.node,
        );
    } else if (name === "texture")
        recordParticleTexture(
            state.particleBake,
            target,
            stored?.kind === "texture" ? stored.pixels : undefined,
            assign.node,
        );
    else if (name === "_spriteSheet") particleSheetStore(state, target, assign);
    else
        refuse(
            assign.node,
            `A store to a node-particle system's ${name} is not reached yet.`,
        );
}

/**
 * `material.inputs.name.texture = texture` or `.value = number`: a plain
 * store; a
 * texture's before scene registration and the engine's start, in run
 * order or where an in-place block stands (`runsInPlace`), which the
 * material's binding then holds, a scalar's wherever the run writes
 * its uniform.
 */
export function isNodeInputStore(
    state: ReachState,
    target: IrPlace & { kind: "property" },
): boolean {
    return (
        (target.name === "texture" || target.name === "value") &&
        engineHandleKind(
            state.checker.getNonNullableType(unview(target.object).type),
        ) === "node-input"
    );
}

export function nodeInputStore(
    state: ReachState,
    store: IrExpression & { kind: "assign" },
    ordered: boolean,
    material?: Reached,
): void {
    if (store.operator !== undefined)
        refuse(store.node, NODE_INPUT_REFUSALS.computed);
    if (
        store.target.kind === "property" &&
        store.target.name === "texture" &&
        ((!ordered && !runsInPlace(state, store)) ||
            state.registered ||
            state.started)
    )
        refuse(store.node, NODE_INPUT_REFUSALS.order);
    if (store.target.kind === "property" && store.target.name === "texture")
        noteComposedOption(state, material, store, NODE_INPUT_REFUSALS.order);
    reachFeature(state, NODE_INPUTS_FEATURE, store.node);
}

/**
 * Whether a store is the material assignment of a recursive walk over a
 * node's children that reaches it only for a mesh
 * (`isRecursiveImportedMeshWalk`): every scene node has
 * `children` and `rotationQuaternion`, so its arm runs exactly where
 * the node holds `_gpu`.
 */
function recursiveMeshWalkStore(node: ts.Node): boolean {
    let loop: ts.Node | undefined = node.parent;
    while (loop && !ts.isForOfStatement(loop) && !ts.isFunctionLike(loop))
        loop = loop.parent;
    const binding =
        loop &&
        ts.isForOfStatement(loop) &&
        ts.isVariableDeclarationList(loop.initializer) &&
        loop.initializer.declarations.length === 1
            ? loop.initializer.declarations[0]!.name
            : undefined;
    return (
        !!binding &&
        ts.isIdentifier(binding) &&
        loop !== undefined &&
        ts.isForOfStatement(loop) &&
        isRecursiveImportedMeshWalk(loop, binding) === node
    );
}

/**
 * The store of its material that `Object.assign(mesh, { material })` makes,
 * written out; undefined for another expression.
 */
export function assignedMaterial(
    value: IrExpression,
): Parameters<typeof recordedStore>[1] | undefined {
    if (value.kind !== "call") return undefined;
    const [object, source, ...rest] =
        libraryArguments(value, "Object.assign") ?? [];
    const material =
        source && rest.length === 0
            ? objectFields(source)?.get("material")
            : undefined;
    return object && material && presentEngineHandleKind(object.type) === "mesh"
        ? {
              node: value.node,
              type: material.type,
              kind: "assign",
              target: { kind: "property", object, name: "material" },
              value: material,
          }
        : undefined;
}

/**
 * Records the material `call` gives a mesh by `Object.assign`, as its store
 * would, where the reach knows both; the run gives it any other.
 */
export function recordAssignedMaterial(
    state: ReachState,
    call: IrExpression,
    ordered: boolean,
): void {
    const stored = assignedMaterial(call);
    if (stored?.target.kind !== "property") return;
    const { target } = stored;
    const owner = state.walk.runtimeValue(target.object);
    const material = state.walk.runtimeValue(stored.value);
    const known =
        (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
        material?.kind === "material";
    state.assignedMaterials.set(
        call,
        known && state.assignedMaterials.get(call) !== false,
    );
    if (known) recordedStore(state, stored, target, owner, material, ordered);
}

/**
 * A store the reach records (`RECORDED_STORES`), on what it reached of
 * its object (`owner`), in run order or out of it (`ordered`). On an
 * object the reach does not know: a store to a program object's own
 * property (a type no engine handle's) is not the engine's, and a record
 * field that composes nothing, on a material whose type view proves its
 * family (`materialTypeFamily`), is one store at
 * run time that records nothing; another refuses, as does a scene's
 * camera out of run order, which run order settles.
 */
export function recordedStore(
    state: ReachState,
    stored: IrExpression & { kind: "assign" },
    target: Extract<
        (IrExpression & { kind: "assign" })["target"],
        { kind: "property" }
    >,
    reachedOwner: Reached | undefined,
    value: Reached | undefined,
    ordered: boolean,
): void {
    const name = target.name;
    const object = state.checker.getNonNullableType(unview(target.object).type);
    // A mesh no scene record names, where the program makes no mesh of
    // its own (`makesOwnMeshes`): a loaded asset's, which takes its
    // material as a mesh generation does not know. Any mesh's
    // `receiveShadows` the run stores on its record, which the dynamic
    // receivers compose (`recordReceiveShadowsStore`).
    const loadedMesh: Reached = { kind: "runtime-mesh" };
    const walked = name === "material" && recursiveMeshWalkStore(stored.node);
    if (walked)
        state.storeSpellings.set(stored, {
            kind: STORE_SPELLING_KIND.walkedMeshMaterial,
        });
    // A scene's camera stored out of run order, on any scene the
    // program made where the reach knows none, is the run's: a
    // flow-map build cannot replay it (`unorderedCameraWrite`).
    if (
        !ordered &&
        name === "camera" &&
        (reachedOwner?.kind === "scene" ||
            (!reachedOwner && engineHandleKind(object) === "scene"))
    ) {
        storeSceneCamera(state, reachedOwner, undefined, true, stored.node);
        return;
    }
    const owner =
        reachedOwner ??
        (name === "material"
            ? state.walk.chosenMesh(target.object)
            : undefined) ??
        ((name === "material" &&
            (engineHandleKind(object) === "mesh" || walked) &&
            (!makesOwnMeshes(state) || state.facts.realm)) ||
        (name === "receiveShadows" && engineHandleKind(object) === "mesh")
            ? loadedMesh
            : undefined);
    if (!owner) {
        if (
            !(object.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) &&
            !engineHandleKind(object)
        )
            return;
        const field = materialRecordField(name);
        // A material field's name on another engine object (a camera's
        // `alpha`) is that object's own property: it records nothing.
        const kind = engineHandleKind(object);
        if (field && kind !== undefined && kind !== "material") return;
        if (
            field &&
            !MATERIAL_COMPOSITION_STORES.includes(name) &&
            materialFieldHolds(
                field.family,
                materialTypeFamily(
                    state.checker.getNonNullableType(target.object.type),
                ),
            )
        )
            return;
        // Standard composition already covers both backFaceCulling states for
        // scene-code and loaded `.babylon` Standard materials.
        const targetType = state.checker.getNonNullableType(target.object.type);
        if (
            name === "backFaceCulling" &&
            (targetType.aliasSymbol?.name === "StandardMaterialProps" ||
                targetType.getSymbol()?.name === "StandardMaterialProps")
        )
            return;
        if (
            name === "alpha" &&
            materialTypeFamily(targetType) === "pbr" &&
            generationValue(stored.value) === 1
        )
            return;
        // A material's diffuse slot, on one only the run knows.
        if (
            name === "diffuseTexture" &&
            engineHandleKind(object) === "material"
        )
            return store(
                state,
                undefined,
                name,
                value,
                stored,
                stored.value,
                stored.operator === undefined,
            );
        refuse(
            stored.node,
            ordered
                ? "A store the engine reach records, on an engine object it does not know, is not reached yet."
                : "A store the engine reach records, on an object it does not know or where run order settles it, is not reached yet out of run order.",
        );
    }
    // Out of run order the store is recorded once, on a mesh each path
    // may give another material.
    // Out of run order on several paths, a scene mesh run order made is
    // whichever path's; one constructed at run time is the profile
    // every path shares (`runtimeMeshes`).
    if (
        !ordered &&
        state.severalPaths > 0 &&
        name === "material" &&
        owner?.kind === "mesh" &&
        ![...state.runtimeMeshes.values()].includes(owner.sceneMeshIndex)
    )
        refuse(
            stored.node,
            "A mesh material stored out of run order, on one of several paths the reach walks, is not reached yet.",
        );

    if (!ordered && MESH_DEFORMATIONS.some((each) => each.property === name))
        refuse(
            stored.node,
            `A mesh's ${name} attached out of run order is not reached yet: composition reads the attachment.`,
        );
    // A mesh's id and a light's include set: the pin joins them when it
    // writes the mesh's block, at registration and after a move, and the
    // native renderer at each draw, so an id written after a set, or either
    // out of run order while the other is written, is not reached.
    const joined = joinedStoreKind(owner?.kind, name);
    if (joined === "mesh-id") {
        if (state.includeStores.length > 0)
            refuse(
                stored.node,
                "A mesh id written after a light's includedOnlyMeshIds, which the pin joins only when it writes the mesh's block, is not reached yet.",
            );
        state.idStores.push(ordered);
    }
    if (joined === "light-include") {
        const set = unview(stored.value);
        if (
            stored.operator !== undefined ||
            set.kind !== "new-intrinsic" ||
            set.name !== "Set" ||
            set.arguments.some((argument) => argument.spread)
        )
            refuse(
                stored.node,
                "A light's includedOnlyMeshIds is a `new Set(...)` made where it is stored.",
            );
        if (
            state.idStores.some((each) => !each) ||
            (!ordered && state.idStores.length > 0)
        )
            refuse(
                stored.node,
                "A light's includedOnlyMeshIds stored out of run order with mesh ids, which the pin joins only when it writes the mesh's block, is not reached yet.",
            );
        state.includeStores.push(ordered);
        reachFeature(state, "light:included-meshes", stored.node);
    }
    // A mesh's material stored in run order is the one a read sees
    // (`meshMaterial`); stored out of it, none run order knows, and
    // one run order read already refuses.
    if (name === "material")
        noteMaterialChange(
            state,
            stored.node,
            ordered,
            owner?.kind === "mesh" ? owner.sceneMeshIndex : undefined,
        );
    if (owner?.kind === "mesh" && name === "material") {
        if (ordered) {
            if (value?.kind === "material")
                state.meshMaterials.set(owner.sceneMeshIndex, value);
        } else {
            if (
                state.readMeshMaterials.has(owner.sceneMeshIndex) &&
                !state.facts.realm
            )
                refuse(
                    stored.node,
                    "A mesh's material, read in run order, stored out of run order too, is not reached yet.",
                );
            state.meshMaterials.delete(owner.sceneMeshIndex);
            state.unorderedMeshMaterials.add(owner.sceneMeshIndex);
        }
    }
    store(
        state,
        owner,
        name,
        value,
        stored,
        stored.value,
        stored.operator === undefined,
    );
}

/** A material's texture its property rule reads (`helperHandleRead`), of the rule's storage. */
function materialTexture(name: string): Reached | undefined {
    const read = helperHandleRead("material", name, "", "");
    return read?.handle === "texture" && read.textureStorage
        ? { kind: "texture", storage: read.textureStorage }
        : undefined;
}

/**
 * What the reach knows of a member of what it reached: a scene's
 * camera, its image processing, a container's entities, a material's
 * texture (`materialTexture`).
 */
function member(
    state: ReachState,
    owner: Reached | undefined,
    name: string,
): Reached | undefined {
    return owner?.kind === "record"
        ? recordField(state, owner, name)
        : owner?.kind === "instance"
          ? constructorField(state.program, owner.owner, name)
              ? owner.fields.get(name)
              : getterField(owner.owner, name) !== undefined
                ? member(state, owner, getterField(owner.owner, name)!)
                : undefined
          : owner?.kind === "ssao-task" && name === "temporal"
            ? { kind: "ssao-temporal", manifest: owner.manifest }
            : owner?.kind === "mesh" && name === "material"
              ? meshMaterial(state, owner.sceneMeshIndex)
              : owner?.kind === "surface" && name === "engine"
                ? owner.engine
                : owner?.kind === "physics-viewer" && name === "scene"
                  ? owner.scene
                  : owner?.kind === "asset" && name === "animationGroups"
                    ? { kind: "gltf-animation-groups" }
                    : owner?.kind === "asset" && name === "entities"
                      ? {
                            kind: "asset-entities",
                            ...(owner.asset ? { asset: owner.asset } : {}),
                            ...(owner.container === undefined
                                ? {}
                                : { container: owner.container }),
                        }
                      : owner?.kind === "particle-set" && name === "systems"
                        ? { kind: "particle-systems", set: owner.set }
                        : owner?.kind === "particle-system" && name === "buffer"
                          ? {
                                kind: "particle-buffer",
                                set: owner.set,
                                system: owner.system,
                            }
                          : owner?.kind === "particle-2d-binding" &&
                              name === "bridges"
                            ? {
                                  kind: "particle-2d-bridges",
                                  request: owner.request,
                              }
                            : owner?.kind === "light" &&
                                name === "shadowGenerator"
                              ? lightShadowGenerator(owner.value)
                              : owner?.kind === "runtime-mesh" &&
                                  name === "material"
                                ? {
                                      kind: "material",
                                      value: {
                                          assetPbrMaterial: true,
                                          ...(owner.whole && owner.walk
                                              ? {
                                                    assetWholeMeshList:
                                                        owner.walk,
                                                }
                                              : {}),
                                      },
                                  }
                                : owner?.kind === "render-target-texture"
                                  ? renderTargetTextureMember(owner, name)
                                  : owner?.kind === "material"
                                    ? materialTexture(name)
                                    : owner?.kind === "frame-graph-context"
                                      ? name === FRAME_GRAPH_CONTEXT.graph
                                          ? owner
                                          : undefined
                                      : owner?.kind === "hierarchy-pool"
                                        ? name === "meshes"
                                            ? { kind: "runtime-meshes" }
                                            : undefined
                                        : owner?.kind !== "scene"
                                          ? undefined
                                          : name === "camera"
                                            ? owner.camera
                                            : name === "imageProcessing"
                                              ? {
                                                    kind: "image-processing",
                                                    scene: owner,
                                                }
                                              : name === "meshes"
                                                ? { kind: "runtime-meshes" }
                                                : undefined;
}

/** What a property read holds, `owner` its object where the reach knows it (`member`): every scene has an image processing. */
export function propertyMember(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression & { kind: "property" },
): Reached | undefined {
    return owner === undefined &&
        read.name === "imageProcessing" &&
        engineHandleKind(state.checker.getNonNullableType(read.object.type)) ===
            "scene"
        ? { kind: "image-processing" }
        : member(state, owner, read.name);
}

function reparentsRoots(state: ReachState): boolean {
    return (state.rootReparenting ??= state.program.functions.some((fn) => {
        let moves = false;
        walkFunction(fn, (each) => {
            const child =
                engineCallName(each) === "setParent"
                    ? argument(each, 0)
                    : undefined;
            if (child && !sceneNodeKind(child)) moves = true;
        });
        return moves;
    }));
}

/** Records an imported root's move by `setParent` (`reparentedRoots`). */
export function reparentRoot(
    state: ReachState,
    child: Reached | undefined,
): void {
    if (child?.kind !== "asset-entity") {
        state.everyRootReparented = true;
        return;
    }
    state.reparentedRoots.set(
        child.asset,
        (state.reparentedRoots.get(child.asset) ?? new Set()).add(
            child.container,
        ),
    );
}

/**
 * A write of a scene node's transform lane through an imported root:
 * refused after `setParent` moved it in run order, and, out of run
 * order, in a program that moves one.
 */
export function assetRootWrite(
    state: ReachState,
    value: IrExpression,
    ordered: boolean,
): void {
    const lane = (place: IrExpression): IrExpression | undefined => {
        const read = unview(place);
        return read.kind === "property" &&
            sceneNodeTransformDescriptor(read.name)
            ? read.object
            : undefined;
    };
    const node =
        value.kind === "call" && value.callee.kind === "method"
            ? lane(value.callee.receiver)
            : (value.kind === "assign" || value.kind === "update") &&
                value.target.kind === "property"
              ? (lane(value.target.object) ??
                (sceneNodeTransformDescriptor(value.target.name)
                    ? value.target.object
                    : undefined))
              : undefined;
    const root = node && state.walk.boundValue(node);
    if (root?.kind !== "asset-entity") return;
    if (
        ordered
            ? state.everyRootReparented ||
              state.reparentedRoots.get(root.asset)?.has(root.container) ===
                  true
            : reparentsRoots(state)
    )
        refuse(value.node, SET_PARENT.staleRootRefusal);
}

/** The reads a fold of plugin WGSL took a value for, each with that value. */
type FoldedReads = ReadonlyMap<IrExpression, number>;

/** The number the program's one store of `fov` to the camera local `camera` gives it, if generation knows it. */
function onlyFovStored(
    state: ReachState,
    camera: IrExpression,
    assumed: Map<IrExpression, number>,
    depth: number,
): number | undefined {
    const holder = unview(camera);
    if (holder.kind !== "local") return undefined;
    const stores: (IrExpression & { kind: "assign" })[] = [];
    for (const fn of state.program.functions)
        walkFunction(fn, (each) => {
            if (
                each.kind !== "assign" ||
                each.target.kind !== "property" ||
                each.target.name !== "fov"
            )
                return;
            const target = unview(each.target.object);
            if (target.kind === "local" && target.local === holder.local)
                stores.push(each);
        });
    const [store] = stores;
    if (!store || stores.length > 1 || store.operator !== undefined)
        return undefined;
    const value = resolveExecutedPluginArg(state, store.value, assumed, depth);
    return typeof value === "number" ? value : undefined;
}

/**
 * Resolves a call argument for closed-realm `MaterialPlugin` folding
 * (`tryFoldExecutedMaterialPlugins`): static values, object/array literals,
 * un-reassigned locals, arithmetic over resolved numbers, and pure helper
 * calls (e.g. URL builders or vector alignment). A canvas's size is the
 * window's, a camera's `fov` the one value the program stores to it: each
 * joins `assumed`, which the run checks (`FoldedReads`).
 */
function resolveExecutedPluginArg(
    state: ReachState,
    expression: IrExpression,
    assumed: Map<IrExpression, number>,
    depth = 0,
): unknown {
    if (depth > 12) return UNKNOWN_AT_GENERATION;
    const known = generationValue(expression);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    const u = unview(expression);
    switch (u.kind) {
        case "local": {
            if (u.local.reassigned) return UNKNOWN_AT_GENERATION;
            const init = localInitializer(u.local);
            return init
                ? resolveExecutedPluginArg(state, init, assumed, depth + 1)
                : UNKNOWN_AT_GENERATION;
        }
        case "array": {
            const items: unknown[] = [];
            for (const elem of u.elements) {
                if (elem.spread) return UNKNOWN_AT_GENERATION;
                const val = resolveExecutedPluginArg(
                    state,
                    elem.value,
                    assumed,
                    depth + 1,
                );
                if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
                items.push(val);
            }
            return items;
        }
        case "object": {
            const obj: Record<string, unknown> = {};
            for (let i = 0; i < u.layout.fields.length; i++) {
                const name = u.layout.fields[i]!.name;
                const fieldExpr = u.fields[i]!;
                const val = resolveExecutedPluginArg(
                    state,
                    fieldExpr,
                    assumed,
                    depth + 1,
                );
                if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
                obj[name] = val;
            }
            return obj;
        }
        case "property": {
            const nonNullObjectType = state.checker.getNonNullableType(
                u.object.type,
            );
            const handle = engineHandleKind(nonNullObjectType);
            if (
                handle === "ui-element" ||
                libraryName(nonNullObjectType.getSymbol()) ===
                    "HTMLCanvasElement"
            ) {
                if (u.name === "width" || u.name === "height") {
                    const size = state.options[u.name];
                    assumed.set(u, size);
                    return size;
                }
            }
            if (handle === "camera" && u.name === "fov") {
                const fov = onlyFovStored(state, u.object, assumed, depth + 1);
                if (fov !== undefined) assumed.set(u, fov);
                return fov ?? UNKNOWN_AT_GENERATION;
            }
            const base = resolveExecutedPluginArg(
                state,
                u.object,
                assumed,
                depth + 1,
            );
            if (
                base !== UNKNOWN_AT_GENERATION &&
                typeof base === "object" &&
                base !== null &&
                u.name in base
            ) {
                return (base as Record<string, unknown>)[u.name];
            }
            return UNKNOWN_AT_GENERATION;
        }
        case "unary": {
            const operand = resolveExecutedPluginArg(
                state,
                u.operand,
                assumed,
                depth + 1,
            );
            if (typeof operand === "number") {
                if (u.operator === "-") return -operand;
                if (u.operator === "+") return +operand;
            }
            return UNKNOWN_AT_GENERATION;
        }
        case "binary": {
            const left = resolveExecutedPluginArg(
                state,
                u.left,
                assumed,
                depth + 1,
            );
            const right = resolveExecutedPluginArg(
                state,
                u.right,
                assumed,
                depth + 1,
            );
            if (typeof left === "number" && typeof right === "number") {
                switch (u.operator) {
                    case "+":
                        return left + right;
                    case "-":
                        return left - right;
                    case "*":
                        return left * right;
                    case "/":
                        return left / right;
                    default:
                        return UNKNOWN_AT_GENERATION;
                }
            }
            if (
                u.operator === "+" &&
                (typeof left === "string" || typeof right === "string") &&
                left !== UNKNOWN_AT_GENERATION &&
                right !== UNKNOWN_AT_GENERATION
            ) {
                return String(left) + String(right);
            }
            return UNKNOWN_AT_GENERATION;
        }
        case "call": {
            const fn = programCallee(u);
            if (!fn || fn.async || fn.generator) return UNKNOWN_AT_GENERATION;
            const decl = fn.declaration;
            if (
                !ts.isFunctionDeclaration(decl) &&
                !ts.isFunctionExpression(decl) &&
                !ts.isArrowFunction(decl) &&
                !ts.isMethodDeclaration(decl)
            )
                return UNKNOWN_AT_GENERATION;
            const callArgs: ExecutedArgument[] = [];
            for (const arg of u.arguments) {
                if (arg.spread) return UNKNOWN_AT_GENERATION;
                const val = resolveExecutedPluginArg(
                    state,
                    arg.value,
                    assumed,
                    depth + 1,
                );
                if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
                callArgs.push(val as ExecutedArgument);
            }
            try {
                return executeApplicationFunction(
                    closedRunContext(state.checker),
                    decl,
                    callArgs,
                    fn.name || "MaterialPlugin argument helper",
                );
            } catch {
                return UNKNOWN_AT_GENERATION;
            }
        }
        default:
            return UNKNOWN_AT_GENERATION;
    }
}

/**
 * Executes an enclosing MaterialPlugin installer function in a closed
 * generation realm when static AST folding refuses (e.g. a multi-statement
 * factory parameterized by packaged GLB JSON, `loadKtx2Texture2D`, or
 * `loadTexture2D` metadata).
 */
function tryFoldExecutedMaterialPlugins(
    state: ReachState,
    value: IrExpression & { kind: "assign" },
    family: MaterialPluginFamily,
    resolveGlbJson: (expr: IrExpression) =>
        | {
              readonly url: string;
              readonly bytes: Uint8Array;
              readonly value: unknown;
          }
        | undefined,
): (FoldedMaterialPlugins & { readonly reads: FoldedReads }) | undefined {
    const assumed = new Map<IrExpression, number>();
    // Find the innermost IrFunction containing this `material.plugins = ...` store.
    const targetFile = value.node.getSourceFile();
    let enclosing: IrFunction | undefined;
    for (const fn of state.program.functions) {
        const decl = fn.declaration;
        if (decl.getSourceFile() !== targetFile) continue;
        if (decl.pos <= value.node.pos && value.node.end <= decl.end) {
            if (
                !enclosing ||
                decl.end - decl.pos <
                    enclosing.declaration.end - enclosing.declaration.pos
            ) {
                enclosing = fn;
            }
        }
    }
    const targetDecl = enclosing?.declaration;
    if (
        !enclosing ||
        !targetDecl ||
        (!ts.isFunctionDeclaration(targetDecl) &&
            !ts.isFunctionExpression(targetDecl) &&
            !ts.isArrowFunction(targetDecl) &&
            !ts.isMethodDeclaration(targetDecl))
    )
        return undefined;
    // Locate call sites of `enclosing` across the program; require a single
    // definite call site so the folded WGSL describes every run.
    const calls: (IrExpression & { kind: "call" })[] = [];
    for (const fn of state.program.functions) {
        walkFunction(fn, (expr) => {
            if (expr.kind === "call" && programCallee(expr) === enclosing) {
                calls.push(expr);
            }
        });
    }
    if (calls.length !== 1) return undefined;
    const call = calls[0]!;
    const materialCollector: { plugins?: unknown[] } = { plugins: [] };
    let hasMaterialParam = false;
    let glbBytes: Uint8Array | undefined;
    const args: (ExecutedArgument | undefined)[] = [];
    const standIns = new Map<number, unknown>();
    for (let i = 0; i < enclosing.parameters.length; i++) {
        const param = enclosing.parameters[i]!;
        const arg = call.arguments[i];
        if (!arg) {
            if (param.initializer !== undefined) {
                args.push(undefined);
                continue;
            }
            return undefined;
        }
        if (arg.spread || param.rest) return undefined;
        const handle = engineHandleKind(param.local.type);
        if (handle === "engine") {
            standIns.set(i, {});
            args.push(undefined);
            continue;
        }
        if (handle === "material") {
            hasMaterialParam = true;
            standIns.set(i, materialCollector);
            args.push(undefined);
            continue;
        }
        if (
            state.checker.getSignaturesOfType(
                param.local.type,
                ts.SignatureKind.Call,
            ).length > 0
        ) {
            standIns.set(i, (name: string) => name);
            args.push(undefined);
            continue;
        }
        const glb = resolveGlbJson(arg.value);
        if (glb !== undefined) {
            glbBytes = glb.bytes;
            args.push(glb.value as ExecutedArgument);
            continue;
        }
        const resolved = resolveExecutedPluginArg(state, arg.value, assumed);
        if (resolved !== UNKNOWN_AT_GENERATION) {
            args.push(resolved as ExecutedArgument);
            continue;
        }
        return undefined;
    }
    if (!hasMaterialParam) return undefined;
    const imagesByName = new Map<string, Uint8Array>();
    if (glbBytes) {
        for (const image of glbEmbeddedImages(glbBytes)) {
            if (image.name !== undefined)
                imagesByName.set(image.name, image.bytes);
        }
    }
    const pinnedStandIns = new Map<string, unknown>([
        [
            "loadKtx2Texture2D",
            (_engine: unknown, name: string) => {
                const bytes = imagesByName.get(name);
                const dims = bytes ? ktx2Dimensions(bytes) : undefined;
                if (!dims) {
                    throw new Error(
                        `KTX2 image '${name}' is absent from the packaged GLB.`,
                    );
                }
                // Pinned `ktx2-loader.js` uploads KTX2 textures with `invertY: true`.
                // Return plain data synchronously so the VM realm's `Promise.allSettled`
                // settles it inside `microtaskMode: "afterEvaluate"`.
                return {
                    width: dims.width,
                    height: dims.height,
                    invertY: true,
                };
            },
        ],
        [
            "loadTexture2D",
            (
                _engine: unknown,
                url: unknown,
                options?: { invertY?: boolean },
            ) => {
                const resolvedUrl = String(url);
                const bytes = readAssetBytesSync(resolvedUrl, state.fileName);
                const dims = pngDimensions(bytes);
                if (!dims) {
                    throw new Error(
                        `Image '${resolvedUrl}' dimensions could not be read at generation.`,
                    );
                }
                return {
                    width: dims.width,
                    height: dims.height,
                    invertY: options?.invertY ?? true,
                };
            },
        ],
        ["markMaterialUboDirty", () => undefined],
        ["releaseTexture", () => undefined],
    ]);
    try {
        runApplicationModel(
            {
                ...closedRunContext(state.checker),
                model: true,
                pinnedStandIn: (name) => pinnedStandIns.get(name),
                standInArguments: standIns,
            },
            targetDecl,
            args,
            enclosing.name || "MaterialPlugin installer",
        );
    } catch {
        return undefined;
    }
    if (
        !Array.isArray(materialCollector.plugins) ||
        materialCollector.plugins.length === 0
    ) {
        return undefined;
    }
    const folded = foldExecutedMaterialPlugins(
        materialCollector.plugins,
        value.node,
        family,
    );
    return folded && { ...folded, reads: assumed };
}

/**
 * The reads a fold took a value for (`FoldedReads`), each recorded for the
 * run to compare, and the index the store checks them under; undefined
 * for a fold that took none.
 */
function recordFoldedReads(
    state: ReachState,
    store: IrExpression,
    reads: FoldedReads,
): number | undefined {
    if (reads.size === 0) return undefined;
    const { checkedFolds } = state;
    const fold = checkedFolds.get(store) ?? checkedFolds.size;
    checkedFolds.set(store, fold);
    for (const [read, value] of reads)
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.foldedRead,
            fold,
            value,
        });
    return fold;
}

/**
 * `material.plugins = [...]`: the list folded at generation
 * (`foldMaterialPluginList`, `materialPluginFold`), the records it
 * composes made (`recordMaterialPluginList`), and the store spelled as
 * the native attach. A list grown from the material's own refuses.
 */
export function materialPluginsStore(
    state: ReachState,
    value: IrExpression & { kind: "assign" },
    owner: Reached | undefined,
    resolveGlbJson?: (expr: IrExpression) =>
        | {
              readonly url: string;
              readonly bytes: Uint8Array;
              readonly value: unknown;
          }
        | undefined,
): void {
    const node = value.node;
    if (
        value.operator !== undefined ||
        !ts.isBinaryExpression(node) ||
        !ts.isPropertyAccessExpression(node.left)
    )
        return refuse(
            node,
            "A material's plugins other than stored whole is not reached yet.",
        );
    if (owner?.kind !== "material")
        return refuse(
            node,
            "A plugin list stored on a material the engine reach does not know is not reached yet.",
        );
    const family = materialPluginFamily(owner.value);
    if (!family) return refuse(node, MATERIAL_PLUGIN_FAMILY_REFUSAL);
    const fold = materialPluginFold(state.checker, state.program);
    const appended = appendedMaterialPlugins(
        fold,
        node.right,
        node.left.expression,
    );
    if (appended && !state.facts.realm)
        return refuse(
            node,
            "A plugin list grown from the material's own is not reached yet.",
        );
    if (appended) {
        const list = unview(value.value);
        const own = list.kind === "array" ? list.elements[0]?.value : undefined;
        if (own)
            walker((each) => {
                if (each.kind === "property" && each.name === "plugins")
                    state.storeSpellings.set(each, {
                        kind: STORE_SPELLING_KIND.appendedPlugins,
                    });
            }).expression(own);
    }
    let folded: FoldedMaterialPlugins;
    let checked: number | undefined;
    if (appended) {
        try {
            folded = foldMaterialPluginElements(fold, appended, family);
        } catch (error) {
            if (!(error instanceof IrRefusal)) throw error;
            const executed =
                resolveGlbJson &&
                tryFoldExecutedMaterialPlugins(
                    state,
                    value,
                    family,
                    resolveGlbJson,
                );
            if (!executed) {
                state.storeSpellings.set(value, {
                    kind: STORE_SPELLING_KIND.materialPlugins,
                    signature: -1,
                    members: [],
                    appended: true,
                });
                return;
            }
            folded = executed;
            checked = recordFoldedReads(state, value, executed.reads);
        }
    } else folded = foldMaterialPluginList(fold, node.right, family);
    // The plugins the material's own list held before the appended ones.
    const existing = appended ? owner.value.pluginList : undefined;
    const members = existing
        ? appendedPluginMembers(existing, folded)
        : runTimePluginMembers(folded);
    reachFeature(state, "material:plugin-index", node);
    // The plugins whose members the run calls take the list as it
    // runs; else generation read the list whole: it, and a constant
    // holding it or one of its plugins (which only plugin stores read,
    // `materialPluginFold`), are erased with what they reach.
    if (members.some((member) => member.samplers.length > 0))
        reachFeature(state, "material:plugin-textures", node);
    if (members.length === 0) {
        state.consumedOptions.add(value.value);
        const list = unview(value.value);
        const held = [
            list,
            ...(list.kind === "array"
                ? list.elements.map((each) => unview(each.value))
                : []),
        ].flatMap((each) => (each.kind === "local" ? [each.local] : []));
        for (const fn of state.program.functions)
            walkFunction(
                fn,
                () => undefined,
                (each) => {
                    if (
                        each.kind === "declare" &&
                        held.includes(each.local) &&
                        each.initializer
                    ) {
                        state.generationLocals.add(each.local);
                        state.consumedOptions.add(each.initializer);
                    }
                },
            );
    }
    state.storeSpellings.set(value, {
        kind: STORE_SPELLING_KIND.materialPlugins,
        signature: recordMaterialPluginList(
            state.sceneManifest,
            owner.value,
            existing ? appendedPlugins(existing, folded) : folded,
        ),
        members,
        appended: appended !== undefined,
        ...(checked === undefined ? {} : { checked }),
    });
}

export function reachMemberFeature(
    state: ReachState,
    value: IrExpression,
): void {
    // A lowered library node's parent store (`LIBRARY_NODE_PARENT`).
    if (
        value.kind === "assign" &&
        value.target.kind === "property" &&
        value.target.name === ENGINE_MEMBER_DISPATCH.parent
    ) {
        const holder = engineHandleKind(
            state.checker.getNonNullableType(unview(value.target.object).type),
        );
        if (holder && isLibraryNodeHandle(holder))
            reachFeature(state, LIBRARY_NODE_PARENT.feature, value.node);
    }
    // A field of a mesh's attach record (`bbl::ir::MeshAttachRecord`).
    if (value.kind === "property") {
        const record = unview(value.object);
        if (
            record.kind === "property" &&
            (record.name === "skeleton" || record.name === "vat") &&
            engineHandleKind(record.object.type) === "mesh" &&
            value.name !== "joints1Buffer" &&
            value.name !== "weights1Buffer"
        )
            return refuse(
                value.node,
                `A mesh's ${record.name} is tested for presence here; its ${value.name} is not read natively.`,
            );
    }
    // A frame task's own `record` or `dispose` (`FRAME_TASK_METHODS`).
    const taskMethod =
        value.kind === "call" && value.callee.kind === "method"
            ? ([value.callee.receiver, value.callee.name, "call"] as const)
            : value.kind === "assign" && value.target.kind === "property"
              ? ([value.target.object, value.target.name, "store"] as const)
              : value.kind === "property"
                ? ([value.object, value.name, "read"] as const)
                : undefined;
    if (taskMethod && engineHandleKind(taskMethod[0].type) === "task") {
        const [{ type }, name, use] = taskMethod;
        const owner = FRAME_TASK_METHODS.owner(type, name, use);
        if (owner === "refused")
            return refuse(value.node, FRAME_TASK_METHODS.refusal);
        if (owner)
            for (const feature of FRAME_TASK_METHODS.features[owner])
                reachFeature(state, feature, value.node);
    }
    // A pixels texture's upload (`PIXELS_TEXTURE_UPLOAD`).
    if (pixelsTextureUpload(value))
        for (const feature of PIXELS_TEXTURE_UPLOAD.features)
            reachFeature(state, feature, value.node);
    // A thin-instance pool's buffer the program writes (`GPU_BUFFER_WRITE`).
    if (deviceQueueCall(value, "writeBuffer"))
        for (const feature of GPU_BUFFER_WRITE.features)
            reachFeature(state, feature, value.node);
    if (
        value.kind === "property" &&
        engineHandleKind(
            state.checker.getNonNullableType(unview(value.object).type),
        ) === "material"
    )
        for (const feature of SHADER_MATERIAL_READS.get(value.name)?.features ??
            [])
            reachFeature(state, feature, value.node);
    if (namesDirectoryPicker(value))
        reachFeature(state, "browser:file-system", value.node);
    // A download anchor, a file input and its selection: the browser
    // file bridge (`browser:file`), its selection Blobs web objects.
    const member =
        value.kind === "property"
            ? value
            : value.kind === "assign" && value.target.kind === "property"
              ? value.target
              : undefined;
    if (
        member &&
        engineHandleKind(member.object.type) === "ui-element" &&
        (value.kind === "property"
            ? member.name === "files"
            : member.name === "download" ||
              member.name === "accept" ||
              (member.name === "type" &&
                  value.kind === "assign" &&
                  generationValue(value.value) === "file"))
    ) {
        reachFeature(state, "browser:file", value.node);
        if (member.name === "files")
            reachFeature(state, "platform:web-objects", value.node);
    }
    // A mesh's boolean record field (`meshRecordField`).
    const meshField =
        value.kind === "assign" &&
        value.target.kind === "property" &&
        engineHandleKind(value.target.object.type) === "mesh"
            ? meshRecordField(value.target.name)
            : undefined;
    const childKind =
        value.kind === "assign" && value.target.kind === "property"
            ? engineHandleKind(value.target.object.type)
            : undefined;
    if (value.kind === "property") {
        // The engine object a view names, or the one it views (a view
        // of a material the engine stage inlined), else the one its
        // present members name (`SpriteRenderer | null`).
        const owner =
            engineHandleKind(value.object.type) ??
            engineHandleKind(unview(value.object).type) ??
            presentEngineHandleKind(value.object.type);
        const readRule = owner
            ? enginePropertyReadRule(owner, value.name)
            : undefined;
        for (const feature of readRule?.features ?? [])
            reachFeature(state, feature, value.node);
        // A read through a link only the property table spells whole
        // (`engine._pbrFallbackTex.texture`).
        const link = unview(value.object);
        const linkOwner =
            link.kind === "property"
                ? engineHandleKind(link.object.type)
                : undefined;
        const path =
            linkOwner &&
            link.kind === "property" &&
            enginePathRead(linkOwner, link.name, value.name);
        if (path) reachFeature(state, path.feature, value.node);
        if (
            owner === "scene-node" &&
            value.name === ENGINE_MEMBER_DISPATCH.name
        )
            state.storeSpellings.set(value, {
                kind: STORE_SPELLING_KIND.sceneNodeName,
            });
        if (owner === "scene-node" && value.name === "material")
            state.storeSpellings.set(value, {
                kind: STORE_SPELLING_KIND.sceneNodeMaterial,
            });
        // A text data's runs are a live one's: every text data is live
        // where its runs are read.
        if (owner === "text-data" && value.name === ENGINE_MEMBER_DISPATCH.runs)
            promoteLiveTextData(state.textRecords);
    } else if (value.kind === "element") {
        // An engine object's member named by a key of known values
        // (`material[slot]`), which emission reads as each of them
        // (`namedEngineRead`): each one's feature.
        const owner = engineHandleKind(value.object.type);
        const names = owner ? possibleValues(value.index) : undefined;
        for (const name of names ?? []) {
            const readRule =
                typeof name === "string"
                    ? enginePropertyReadRule(owner!, name)
                    : undefined;
            for (const feature of readRule?.features ?? [])
                reachFeature(state, feature, value.node);
        }
    } else if (
        value.kind === "call" &&
        value.callee.kind === "method" &&
        value.callee.name === ENGINE_METHOD_DISPATCH.updateData &&
        engineHandleKind(value.callee.receiver.type) === "splat-mesh"
    )
        reachFeature(state, SPLAT_DATA_UPDATE.feature, value.node);
    // A scene node's lane set whole (`nodeTransformSetCpp`).
    else if (
        value.kind === "call" &&
        value.callee.kind === "method" &&
        value.callee.name === ENGINE_METHOD_DISPATCH.set &&
        (() => {
            const receiver = unview(value.callee.receiver);
            return (
                receiver.kind === "property" &&
                sceneNodeTransformDescriptor(receiver.name) !== undefined &&
                engineHandleKind(receiver.object.type) === "scene-node"
            );
        })()
    )
        reachFeature(state, "scene:node-transforms", value.node);
    // `"thinInstances" in node` on a scene node (`EngineEmission.inTest`).
    else if (
        value.kind === "binary" &&
        value.operator === "in" &&
        generationValue(value.left) ===
            ENGINE_IN_TEST_DISPATCH.thinInstances.key &&
        isSceneNodeHandle(engineHandleKind(value.right.type))
    )
        reachFeature(
            state,
            ENGINE_IN_TEST_DISPATCH.thinInstances.feature,
            value.node,
        );
    // A light's lane with a light setter, set whole: the light's
    // hierarchy composes it (\`nodeTransformSetCpp\`).
    else if (
        value.kind === "call" &&
        value.callee.kind === "method" &&
        value.callee.name === ENGINE_METHOD_DISPATCH.set &&
        value.callee.receiver.kind === "property" &&
        sceneNodeTransformDescriptor(value.callee.receiver.name)?.lightSetter &&
        engineHandleKind(value.callee.receiver.object.type) === "light"
    )
        reachFeature(state, LIGHT_PARENT_FEATURE, value.node);
    // A VatHandle's per-instance params (its receiver may be null).
    else if (
        value.kind === "call" &&
        value.callee.kind === "method" &&
        value.callee.name === ENGINE_METHOD_DISPATCH.setInstances &&
        presentMembers(value.callee.receiver.type).every(
            (member) => pinnedResourceValueKind(member) === "vat-handle",
        )
    )
        reachFeature(state, VAT_HANDLE.instancesFeature, value.node);
    else if (
        value.kind === "call" &&
        value.callee.kind === "method" &&
        (value.callee.name === ENGINE_METHOD_DISPATCH.addEventListener ||
            value.callee.name === ENGINE_METHOD_DISPATCH.removeEventListener) &&
        helperReadHandle(value.callee.receiver) === "gpu-device"
    )
        reachFeature(state, GPU_ERROR_LISTENER.feature, value.node);
    else if (
        value.kind === "assign" &&
        value.target.kind === "property" &&
        value.target.name === ENGINE_MEMBER_DISPATCH.parent &&
        engineHandleKind(value.target.object.type) === "light"
    )
        reachFeature(state, LIGHT_PARENT_FEATURE, value.node);
    else if (
        value.kind === "assign" &&
        value.target.kind === "property" &&
        value.target.name === ENGINE_MEMBER_DISPATCH.parent &&
        PARENT_STORE.isChild(childKind)
    ) {
        // A mesh's, transform node's, or scene node's parent (`PARENT_STORE`):
        // reach and emission read the same `(child, parent)` row table.
        const parent =
            generationValue(value.value) === null
                ? null
                : (engineHandleKind(value.value.type) ??
                  engineHandleKind(unview(value.value).type));
        const row = PARENT_STORE.row(childKind, parent);
        if (row)
            for (const feature of row.features)
                reachFeature(state, feature, value.node);
        else if (childKind === "mesh") {
            reachFeature(state, "mesh:parenting", value.node);
            reachFeature(state, "mesh:world-matrix-provider", value.node);
        }
    } else if (meshField?.feature)
        reachFeature(state, meshField.feature, value.node);
    else if (
        value.kind === "assign" &&
        value.target.kind === "property" &&
        lightVectorAxis(value.target.name) !== undefined &&
        value.target.object.kind === "property" &&
        engineHandleKind(value.target.object.object.type) === "light"
    )
        reachFeature(state, LIGHT_VECTOR_COMPONENT_FEATURE, value.node);
    else if (
        (value.kind === "assign" || value.kind === "update") &&
        value.target.kind === "property" &&
        value.target.object.kind === "property" &&
        sceneNodeTransformDescriptor(value.target.object.name) &&
        (engineHandleKind(value.target.object.object.type) === "scene-node" ||
            engineHandleKind(value.target.object.object.type) ===
                "transform-node")
    )
        reachFeature(state, "scene:node-transforms", value.node);
    else if (value.kind === "assign" && value.target.kind === "property") {
        // A PBR layer's field a tracked material re-uploads at once.
        const layer = unview(value.target.object);
        const tracked =
            layer.kind === "property" &&
            engineHandleKind(layer.object.type) === "material"
                ? PBR_TRACKED_LAYER_FIELDS[layer.name]
                : undefined;
        const field = tracked?.fields[value.target.name];
        if (!tracked || field === undefined || layer.kind !== "property")
            return;
        const material = state.walk.boundValue(layer.object);
        if (
            !material ||
            !state.trackedMaterials.get(material)?.has(tracked.setter)
        )
            refuse(
                value.node,
                "A PBR layer field written on a material without installPbrTracking after its layer's setter, whose UBO the pin re-uploads only at a later dirty mark, is not reached.",
            );
        state.storeSpellings.set(value, {
            kind: STORE_SPELLING_KIND.trackedLayerField,
            field,
        });
    }
}

/** `xs.push(v)` on a local, one value pushed: the local and the value. */
export function pushCall(value: IrExpression):
    | {
          readonly local: IrLocal;
          readonly value: IrExpression;
          /** Whether it pushes each element of `value` (`push(...list)`). */
          readonly spread: boolean;
      }
    | undefined {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        value.callee.name !== "Array.prototype.push" ||
        value.arguments.length !== 1
    )
        return undefined;
    const receiver = value.callee.receiver && unview(value.callee.receiver);
    const [pushed] = value.arguments;
    return receiver?.kind === "local" && pushed
        ? {
              local: receiver.local,
              value: pushed.value,
              spread: pushed.spread,
          }
        : undefined;
}

/**
 * Whether a local an empty array literal declares is only read where
 * `use` allows (each allowed expression reads it once), or where a
 * read leaves the list as it is (`listReadsOnly`): no other use (an
 * element store, a splice, an alias) may change it. A store through an
 * element (`xs[i].p = v`) changes the element, which `elements` that
 * hold engine objects allow; another refuses (`localsStoredThrough`).
 */
function readsOnlyAllow(
    state: ReachState,
    local: IrLocal,
    use: (each: IrExpression) => boolean,
    elements: "plain" | "engine" = "plain",
): boolean {
    const initializer = localInitializer(local);
    const array = initializer && unview(initializer);
    if (
        local.reassigned ||
        array?.kind !== "array" ||
        array.elements.length !== 0 ||
        (elements === "plain" && storedThrough(state).has(local))
    )
        return false;
    return listReadsOnly(state, local, use, new Set());
}

/**
 * Whether every read of a list a local holds is one `use` allows, or
 * reads an element or its length, walks it in a loop, spreads it into
 * an array literal, or hands it to an engine operation or to a program
 * function's parameter never reassigned whose own reads are those
 * (each such expression reading it once).
 */
export function listReadsOnly(
    state: ReachState,
    local: IrLocal,
    use: (each: IrExpression) => boolean,
    seen: Set<IrLocal>,
): boolean {
    seen.add(local);
    const isLocal = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "local" && read.local === local;
    };
    let reads = 0;
    let allowed = 0;
    for (const fn of localReaders(state, local))
        walkFunction(
            fn,
            (each) => {
                if (each.kind === "local" && each.local === local) reads++;
                if (
                    use(each) ||
                    (each.kind === "element" && isLocal(each.object)) ||
                    (each.kind === "property" &&
                        each.name === "length" &&
                        isLocal(each.object))
                )
                    allowed++;
                if (each.kind === "array")
                    for (const element of each.elements)
                        if (element.spread && isLocal(element.value)) allowed++;
                // A record field typed a readonly list hands out no
                // way to change it.
                if (each.kind === "object")
                    for (const field of each.fields)
                        if (
                            field &&
                            isLocal(field) &&
                            ts.isExpression(field.node) &&
                            state.checker
                                .getContextualType(field.node)
                                ?.getSymbol()?.name === "ReadonlyArray"
                        )
                            allowed++;
                if (each.kind !== "call") return;
                const engine = engineCallName(each) !== undefined;
                const callee = engine ? undefined : programCallee(each);
                for (const [index, argument] of each.arguments.entries()) {
                    if (argument.spread || !isLocal(argument.value)) continue;
                    const parameter = callee?.parameters[index];
                    if (
                        engine ||
                        (parameter &&
                            !parameter.rest &&
                            !parameter.local.reassigned &&
                            (seen.has(parameter.local) ||
                                listReadsOnly(
                                    state,
                                    parameter.local,
                                    () => false,
                                    seen,
                                )))
                    )
                        allowed++;
                }
            },
            (statement) => {
                // A loop over it reads its elements.
                if (
                    statement.kind === "for-of" &&
                    !statement.await &&
                    isLocal(statement.iterable)
                )
                    allowed++;
            },
        );
    return reads === allowed;
}

/**
 * A local an empty array literal declares that only pushes grow: its
 * push sites, where every use of it is a push of one value or of a
 * list's elements, an element read or a length read
 * (`readsOnlyAllow`). Any other use (an argument among them) may
 * change it.
 */
export function pushSites(
    state: ReachState,
    local: IrLocal,
): readonly IrExpression[] | undefined {
    if (state.pushSiteMemo.has(local)) return state.pushSiteMemo.get(local);
    const found: IrExpression[] = [];
    // A store through an element of engine objects changes the object,
    // not the list.
    const element = arrayElementType(state.checker, local.type);
    const sites = readsOnlyAllow(
        state,
        local,
        (each) => {
            if (pushCall(each)?.local !== local) return false;
            found.push(each);
            return true;
        },
        element && engineHandleKind(element) ? "engine" : "plain",
    )
        ? found
        : undefined;
    state.pushSiteMemo.set(local, sites);
    return sites;
}

/**
 * A container's walk, where its `entities` read reached one container:
 * the asset and the container among its document's.
 */
export function containerWalk(
    owner: Reached & { kind: "asset" },
): AssetMeshWalk | undefined {
    return owner.asset?.kind === "gltf"
        ? {
              asset: owner.asset,
              ...(owner.container !== undefined
                  ? { container: owner.container }
                  : {}),
          }
        : undefined;
}

/**
 * An element of a list a recursive visitor fills from a container's
 * entities (`recursiveMeshFlattenFill`, the proof that every push is a
 * mesh of the walk): a mesh of that container, where
 * the list is `Mesh[]`, read only as an element, its length, by a loop
 * over it or by the proven visit (`readsOnlyAllow`). A loop's element
 * is one of them, not every one (`wholeWalkElement`). Its walk is the
 * one glTF container's the `entities` read reached; another
 * container's mesh, or one of several, is a mesh of no known walk.
 */
export function walkFilledElementOf(
    state: ReachState,
    object: IrExpression,
): Reached | undefined {
    const read = unview(object);
    if (
        read.kind !== "local" ||
        !ts.isVariableDeclaration(read.local.declaration)
    )
        return undefined;
    const element = arrayElementType(state.checker, read.local.type);
    if (!element || pinnedHandleKind(element) !== "mesh") return undefined;
    const fill = recursiveMeshFlattenFill(
        read.local.declaration,
        state.checker,
        refuse,
    );
    const [owner, ...others] = fill
        ? (state.entitiesOwners.get(fill.entities) ?? [])
        : [];
    if (
        !fill ||
        !readsOnlyAllow(
            state,
            read.local,
            (each) => each.node === fill.visit,
            "engine",
        )
    )
        return undefined;
    const walk = owner && others.length === 0 && containerWalk(owner);
    return walk ? { kind: "runtime-mesh", walk } : { kind: "runtime-mesh" };
}

/** The program functions a proven container flatten is (`sourceMeshFlattenWalk`), by function. */
function flattenWalkOf(
    fn: IrFunction | undefined,
): CompiledMeshWalk | undefined {
    return fn && ts.isFunctionDeclaration(fn.declaration)
        ? sourceMeshFlattenWalk(fn.declaration)
        : undefined;
}

/**
 * `<walk>(container)`, a proven flatten's call on one glTF container:
 * the list of the container's meshes. Where an element is every mesh in
 * turn (`whole`), packaging proves the walk visits each mesh once
 * (`demandMeshWalk`, `evaluateMeshWalks`).
 */
export function flattenedMeshes(
    state: ReachState,
    value: IrExpression,
    whole: boolean,
): (Reached & { kind: "runtime-meshes" }) | undefined {
    const call = unview(value);
    if (
        call.kind !== "call" ||
        call.arguments.length !== 1 ||
        call.arguments[0]!.spread
    )
        return undefined;
    const source = flattenWalkOf(programCallee(call));
    const owner = source && state.walk.runtimeValue(call.arguments[0]!.value);
    const walk = owner?.kind === "asset" ? containerWalk(owner) : undefined;
    if (!source || !walk) return undefined;
    if (whole) demandMeshWalk(state.sceneManifest, walk.asset, source);
    return { kind: "runtime-meshes", walk };
}

/**
 * The element a `for...of` over a proven flatten's call itself binds,
 * where the body leaves no element early: every mesh of the container
 * in turn, whose material's container a setter stamps
 * (`assetWholeMeshList`); its body definite where run order walks the
 * loop once (`runsForEveryRenderable`).
 */
export function wholeWalkElement(
    state: ReachState,
    local: IrLocal,
    iterable: IrExpression,
): Reached | undefined {
    state.forOfLoops ??= new Map();
    if (state.forOfLoops.size === 0)
        for (const fn of state.program.functions)
            walkFunction(
                fn,
                () => undefined,
                (each) => {
                    if (each.kind === "for-of")
                        state.forOfLoops!.set(each.local, each);
                },
            );
    const loop = state.forOfLoops.get(local);
    if (!loop || loop.await || leavesEarly(loop.body)) return undefined;
    const list = flattenedMeshes(state, iterable, true);
    const statement = local.declaration.parent?.parent;
    if (!list?.walk) return undefined;
    return {
        kind: "runtime-mesh",
        walk: {
            ...list.walk,
            ...(state.definiteLoops.has(local) &&
            statement &&
            ts.isForOfStatement(statement)
                ? { definiteBody: statement.statement }
                : {}),
        },
        whole: true,
    };
}

/**
 * An element of a push-only array (`pushSites`) at a run-time index:
 * the one value every push site gave, on every walk that reached it,
 * once every site was reached; undefined otherwise.
 */
export function pushedElementOf(
    state: ReachState,
    object: IrExpression,
): Reached | undefined {
    const read = unview(object);
    const sites =
        read.kind === "local" ? pushSites(state, read.local) : undefined;
    if (!sites || sites.length === 0) return undefined;
    const values = sites.map((site) => state.pushedValues.get(site));
    if (values.some((each) => !each || each.length === 0)) return undefined;
    const all = values.flatMap((each) => each ?? []);
    const [first] = all;
    if (first && all.every((value) => value === first)) return first;
    // Meshes only the run knows: one of no walk, or of the one walk
    // every push gave.
    if (!all.every((value) => value?.kind === "runtime-mesh")) return undefined;
    const walks = new Set(
        all.map((value) =>
            value?.kind === "runtime-mesh" && value.walk
                ? `${value.walk.asset.output}#${value.walk.container ?? ""}`
                : "",
        ),
    );
    return walks.size === 1 && first?.kind === "runtime-mesh" && first.walk
        ? { kind: "runtime-mesh", walk: first.walk }
        : { kind: "runtime-mesh" };
}

/** A Map's `method` call: its receiver, key and (a set's) stored value; undefined for another value. */
export function mapMethodCall(
    value: IrExpression,
    method: "set" | "get" | "has",
):
    | {
          readonly receiver: IrExpression;
          readonly key: IrExpression;
          readonly value?: IrExpression;
      }
    | undefined {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        value.callee.name !== `Map.prototype.${method}` ||
        value.arguments.length !== (method === "set" ? 2 : 1) ||
        value.arguments.some((each) => each.spread)
    )
        return undefined;
    const receiver = value.callee.receiver && unview(value.callee.receiver);
    const [key, stored] = value.arguments;
    return receiver && key
        ? {
              receiver,
              key: key.value,
              ...(stored ? { value: stored.value } : {}),
          }
        : undefined;
}

/** A Map's `method` call on a local (`mapMethodCall`): the local, key and stored value. */
export function mapCall(
    value: IrExpression,
    method: "set" | "get" | "has",
):
    | {
          readonly local: IrLocal;
          readonly key: IrExpression;
          readonly value?: IrExpression;
      }
    | undefined {
    const call = mapMethodCall(value, method);
    return call?.receiver.kind === "local"
        ? {
              local: call.receiver.local,
              key: call.key,
              ...(call.value ? { value: call.value } : {}),
          }
        : undefined;
}

/** The class field `object.name` names (`this.cache`): its owner class's symbol, or undefined. */
export function classFieldOwner(
    state: ReachState,
    object: IrExpression,
): ts.Symbol | undefined {
    const owner = state.checker.getNonNullableType(object.type).getSymbol();
    return owner?.declarations?.some((each) => ts.isClassLike(each))
        ? owner
        : undefined;
}

/**
 * A class field one `new Map()` store gives, that no access but its
 * own set, get and has reads (`mapSites`, for a field): its set calls;
 * undefined where anything else writes, reads or aliases it.
 */
export function fieldMapSets(
    state: ReachState,
    owner: ts.Symbol,
    name: string,
): readonly IrExpression[] | undefined {
    const memo =
        state.fieldMapMemo.get(owner) ??
        new Map<string, readonly IrExpression[] | undefined>();
    state.fieldMapMemo.set(owner, memo);
    if (memo.has(name)) return memo.get(name);
    const names = (object: IrExpression, named: string): boolean =>
        named === name && classFieldOwner(state, object) === owner;
    const sets: IrExpression[] = [];
    let writes = 0;
    let created = 0;
    let reads = 0;
    let allowed = 0;
    for (const fn of state.program.functions)
        walkFunction(fn, (each) => {
            if (each.kind === "property" && names(each.object, each.name))
                reads++;
            if (
                each.kind === "assign" &&
                each.target.kind === "property" &&
                names(each.target.object, each.target.name)
            ) {
                writes++;
                const stored = unview(each.value);
                if (
                    each.operator === undefined &&
                    stored.kind === "new-intrinsic" &&
                    stored.name === "Map" &&
                    stored.arguments.length === 0
                )
                    created++;
            }
            for (const method of ["set", "get", "has"] as const) {
                const call = mapMethodCall(each, method);
                if (
                    call?.receiver.kind === "property" &&
                    names(call.receiver.object, call.receiver.name)
                ) {
                    allowed++;
                    if (method === "set") sets.push(each);
                }
            }
        });
    const found =
        writes === 1 && created === 1 && reads === allowed ? sets : undefined;
    memo.set(name, found);
    return found;
}

/**
 * A local a `new Map()` declares that only sets change: its set sites,
 * where every use of it is a set, a get or a has, and nothing stores
 * through it. Any other use (an alias, an argument, a delete, a clear,
 * an iteration) may change or read it otherwise.
 */
function mapSites(
    state: ReachState,
    local: IrLocal,
): readonly IrExpression[] | undefined {
    if (state.mapSiteMemo.has(local)) return state.mapSiteMemo.get(local);
    const initializer = localInitializer(local);
    const created = initializer && unview(initializer);
    let sites: IrExpression[] | undefined;
    if (
        !local.reassigned &&
        created?.kind === "new-intrinsic" &&
        created.name === "Map" &&
        created.arguments.length === 0
    ) {
        const found: IrExpression[] = [];
        let reads = 0;
        let allowed = 0;
        for (const fn of localReaders(state, local))
            walkFunction(fn, (each) => {
                if (each.kind === "local" && each.local === local) reads++;
                if (mapCall(each, "set")?.local === local) {
                    found.push(each);
                    allowed++;
                } else if (
                    mapCall(each, "get")?.local === local ||
                    mapCall(each, "has")?.local === local
                )
                    allowed++;
            });
        if (!storedThrough(state).has(local) && reads === allowed)
            sites = found;
    }
    state.mapSiteMemo.set(local, sites);
    return sites;
}

/**
 * `map.get(key)` on a set-only map (`mapSites`), its key one generation
 * knows: the one value the sets of that key gave, once every set site
 * was reached, each under a key generation knew; undefined otherwise.
 */
export function mappedValueOf(
    state: ReachState,
    call: IrExpression,
): Reached | undefined {
    const get = mapCall(call, "get");
    const sites = get && mapSites(state, get.local);
    const key = get && generationValue(get.key);
    if (!sites || !mapKey(key)) return undefined;
    const sets = sites.map((site) => state.mapSetValues.get(site));
    if (sets.some((each) => !each || each.length === 0)) return undefined;
    const all = sets.flatMap((each) => each!);
    if (all.some((each) => !mapKey(each.key))) return undefined;
    const values = all.flatMap((each) =>
        each.key === key ? [each.value] : [],
    );
    const [first] = values;
    return first && values.every((value) => value === first)
        ? first
        : undefined;
}

/** A key generation knows that `===` compares as a Map does (SameValueZero): a primitive, not NaN. */
function mapKey(
    key: GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined,
): boolean {
    return (
        key !== UNKNOWN_AT_GENERATION &&
        (key === null ||
            key === undefined ||
            typeof key === "string" ||
            typeof key === "boolean" ||
            (typeof key === "number" && !Number.isNaN(key)))
    );
}

/** Records what a set stored, under the key generation knows on this walk. */
export function recordMapSet(
    state: ReachState,
    call: IrExpression,
    value: Reached | undefined,
): void {
    const set = mapCall(call, "set");
    if (!set) return;
    const values = state.mapSetValues.get(call) ?? [];
    values.push({ key: generationValue(set.key), value });
    state.mapSetValues.set(call, values);
}

/**
 * A container's `entities` read as a list: a glTF container's, its
 * synthetic root, then each punctual light its loader appended, which
 * the program reaches only through what the IR runtime answers of a
 * light (`followedEntitiesRead`); the program reads the loaded node
 * hierarchy (`scene:node-hierarchy`), which a write of a node's
 * transform reaches beside it.
 */
export function entitiesList(
    state: ReachState,
    owner: Reached & { kind: "asset" },
    read: IrExpression & { kind: "property" },
): void {
    // Read off the program's own object, not off a container's handle.
    if (owner.made && engineHandleKind(read.object.type) !== "asset") return;
    const owners = state.entitiesOwners.get(read.node) ?? [];
    if (!owners.includes(owner)) owners.push(owner);
    state.entitiesOwners.set(read.node, owners);
    // A proven recursive fill of an empty mesh list: the packaged
    // preorder walk of each container it reads; emission fills
    // the list from the walk in the loop's place.
    if (fillOfEntities(state, read)) {
        if (!owner.asset)
            return refuse(read.node, ENTITIES_LIST_REFUSALS.container);
        const refusal = loaderFlattenedContainerRefusal(owner.asset);
        if (refusal) return refuse(read.node, refusal);
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.meshWalkFill,
            walk: demandMeshWalk(state.sceneManifest, owner.asset, {
                kind: "preorder",
            }),
        });
        return;
    }
    if (
        !owner.made &&
        owner.asset?.kind !== "gltf" &&
        owner.asset?.kind !== "babylon"
    )
        refuse(read.node, ENTITIES_LIST_REFUSALS.container);
    const lights =
        owner.asset?.kind !== "gltf" ||
        gltfEntitiesSoleRoot(state.gltf, read.node, owner.asset) !== true;
    if (!owner.made && !followedEntitiesRead(state, read, lights))
        refuse(
            read.node,
            "A container's entities read where the program may ask its scene nodes what the IR runtime does not answer (it answers children, _gpu, material and name) is not reached yet.",
        );
    if (!owner.made) reachFeature(state, "scene:node-hierarchy", read.node);
    state.storeSpellings.set(read, { kind: STORE_SPELLING_KIND.assetEntities });
}

/** Whether this container's `entities` read is the loop of a proven recursive fill (`recursiveMeshFlattenFill`). */
function fillOfEntities(state: ReachState, read: IrExpression): boolean {
    const loop = ts.findAncestor(read.node, ts.isForOfStatement);
    const siblings =
        loop && (ts.isBlock(loop.parent) || ts.isSourceFile(loop.parent))
            ? loop.parent.statements
            : undefined;
    const declared = siblings?.[siblings.indexOf(loop!) - 1];
    const list =
        declared &&
        ts.isVariableStatement(declared) &&
        declared.declarationList.declarations.length === 1
            ? declared.declarationList.declarations[0]!
            : undefined;
    return (
        list !== undefined &&
        recursiveMeshFlattenFill(list, state.checker, refuse)?.entities ===
            read.node
    );
}

/**
 * Whether a container's scene nodes read from this `entities` reach
 * only reads the IR runtime answers (`ir_engine.hpp`: a node's
 * children, `_gpu`, material and name): in a proven flatten's body
 * (`sourceMeshFlattenWalk`), where every use the program makes of
 * them is one it answers (`readsOnlyAnsweredSceneNodes`), as an entity
 * held as an engine handle type (emission spells it through the
 * engine), or as each entity a loop only adds to a scene. Where the
 * loader appended `lights`, which are no scene node handle, only the
 * proven flattens and the uses the runtime answers of a light.
 */
function followedEntitiesRead(
    state: ReachState,
    read: IrExpression,
    lights: boolean,
): boolean {
    const enclosing = ts.findAncestor(read.node, ts.isFunctionDeclaration);
    if (enclosing && sourceMeshFlattenWalk(enclosing)) return true;
    if (
        ts.isExpression(read.node) &&
        readsOnlyAnsweredSceneNodes(read.node, state.checker, lights)
    )
        return true;
    if (lights) return false;
    if (!state.heldEntities) {
        const held = new Set<IrExpression>();
        // `entities[i]`, or `entities.find(test)`, read in place or
        // through the local it initializes.
        const entitiesOf = (value: IrExpression): IrExpression | undefined => {
            const entity = heldValue(value);
            const list =
                entity.kind === "element"
                    ? unview(entity.object)
                    : entity.kind === "call" &&
                        entity.callee.kind === "intrinsic" &&
                        entity.callee.name === "Array.prototype.find" &&
                        entity.callee.receiver
                      ? unview(entity.callee.receiver)
                      : undefined;
            return list?.kind === "property" && list.name === "entities"
                ? list
                : undefined;
        };
        const decided = new Set<IrExpression>();
        const addsOnly = (local: IrLocal): boolean => {
            let reads = 0;
            let added = 0;
            for (const fn of localReaders(state, local))
                walkFunction(fn, (each) => {
                    if (each.kind === "local" && each.local === local) reads++;
                    const entity = argument(each, 1);
                    const read = entity && unview(entity);
                    if (
                        engineCallName(each) === "addToScene" &&
                        read?.kind === "local" &&
                        read.local === local
                    )
                        added++;
                });
            return reads > 0 && reads === added;
        };
        for (const fn of state.program.functions)
            walkFunction(
                fn,
                (each) => {
                    if (decided.has(each)) return;
                    // The outermost view decides the type it is held as.
                    let inner = each;
                    while (inner.kind === "view") {
                        inner = inner.value;
                        decided.add(inner);
                    }
                    const list = entitiesOf(inner);
                    if (list && pinnedHandleKind(each.type) !== undefined)
                        held.add(list);
                },
                (each) => {
                    const list =
                        each.kind === "for-of"
                            ? unview(each.iterable)
                            : undefined;
                    if (
                        each.kind === "for-of" &&
                        list?.kind === "property" &&
                        list.name === "entities" &&
                        addsOnly(each.local)
                    )
                        held.add(list);
                },
            );
        state.heldEntities = held;
    }
    return state.heldEntities.has(read);
}

/**
 * Each value a run-time choice may give, as the reach knows it out of
 * run order: the one it knows; a conditional's arms; a field of each
 * record its object may be; a local's initializer, or what every call
 * site passes a parameter (`passedArguments`); what a program function
 * returns; the pin's container of
 * a clone (`containerLiteralEntity`), the clone's source container,
 * whose facts it shares. Undefined where one is unknown. `know` is
 * what the reach knows of one value: `runtimeValue` while it walks, or
 * `boundValue`, which constructs nothing, for a question it asks
 * before (`outOfOrderReach`).
 */
function runtimeChoices(
    state: ReachState,
    value: IrExpression,
    know: (value: IrExpression) => Reached | undefined,
    seen: ReadonlySet<IrLocal | IrFunction> = new Set(),
): readonly Reached[] | undefined {
    const read = unview(value);
    const made: readonly Reached[] = [{ kind: "asset", made: true }];
    const clone = containerLiteralEntity(read);
    if (!clone && isOwnContainer(read)) return made;
    const known = know(value);
    // A record where a container is typed is one the program makes.
    if (known)
        return known.kind === "record" &&
            presentEngineHandleKind(value.type) === "asset"
            ? made
            : [known];
    const each = (
        values: readonly IrExpression[],
        within = seen,
    ): readonly Reached[] | undefined => {
        const choices = values.map((one) =>
            runtimeChoices(state, one, know, within),
        );
        return values.length > 0 && choices.every((one) => one !== undefined)
            ? [...new Set(choices.flatMap((one) => one ?? []))]
            : undefined;
    };
    if (read.kind === "conditional") return each([read.then, read.otherwise]);
    const callee = programCallee(read);
    if (callee)
        return callee.async || callee.generator || seen.has(callee)
            ? undefined
            : each(returnedValues(callee), new Set(seen).add(callee));
    if (read.kind === "property") {
        const fields = runtimeChoices(state, read.object, know, seen)?.map(
            (owner) => propertyMember(state, owner, read),
        );
        return fields?.every((field) => field !== undefined)
            ? fields.flatMap((field) => field ?? [])
            : undefined;
    }
    if (clone) {
        const cloned = argument(unview(clone), 0);
        const sources = cloned && runtimeChoices(state, cloned, know, seen);
        return sources?.every((source) => source.kind === "asset-entity")
            ? sources.flatMap((source): Reached[] =>
                  source.kind === "asset-entity"
                      ? [
                            {
                                kind: "asset",
                                ...(source.asset
                                    ? { asset: source.asset }
                                    : {}),
                                ...(source.container !== undefined
                                    ? { container: source.container }
                                    : {}),
                            },
                        ]
                      : [],
              )
            : made;
    }
    if (read.kind !== "local" || read.local.reassigned || seen.has(read.local))
        return undefined;
    const initializer = localInitializer(read.local);
    // A cycle is one path's: a sibling branch may read the local again.
    return each(
        passedArguments(read.local) ?? (initializer ? [initializer] : []),
        new Set(seen).add(read.local),
    );
}

/** The containers a value may be at run time (`runtimeChoices`); none where one is not a container. */
export function containerOwners(
    state: ReachState,
    value: IrExpression,
    know: (value: IrExpression) => Reached | undefined = state.walk
        .runtimeValue,
): (Reached & { kind: "asset" })[] {
    const choices = runtimeChoices(state, value, know) ?? [];
    return choices.every((choice) => choice.kind === "asset")
        ? choices.filter(
              (choice): choice is Reached & { kind: "asset" } =>
                  choice.kind === "asset",
          )
        : [];
}

/**
 * Whether a value may be a container the program makes (`isOwnContainer`):
 * by the literal it is, or by its type, unless the reach knows it for a loaded one.
 */
export function mayBeOwnContainer(
    state: ReachState,
    value: IrExpression,
    reached: Reached | undefined,
): boolean {
    if (ownContainers(state.program).length === 0) return false;
    if (reached?.kind === "asset") return reached.made === true;
    return (
        isOwnContainer(heldValue(value)) ||
        ((reached === undefined || reached.kind === "record") &&
            unionMembers(state.checker.getNonNullableType(value.type)).some(
                (member) => engineHandleKind(member) === "asset",
            ))
    );
}

/** What the reach knows of an element of what it reached, at a run-time index. */
export function elementOf(owner: Reached | undefined): Reached | undefined {
    if (owner?.kind === "tuple" && owner.values.length > 0) {
        const first = owner.values[0];
        if (
            first?.kind === "texture" &&
            owner.values.every(
                (each) =>
                    each?.kind === "texture" && each.storage === first.storage,
            )
        )
            return { kind: "texture", storage: first.storage };
    }
    return owner?.kind === "runtime-meshes"
        ? {
              kind: "runtime-mesh",
              ...(owner.walk ? { walk: owner.walk } : {}),
          }
        : owner?.kind === "asset-entities"
          ? { ...owner, kind: "asset-entity" }
          : owner?.kind === "gltf-animation-groups"
            ? { kind: "gltf-animation-group" }
            : // A record of property groups at a run-time key: one of
              // them, which their manager drives.
              owner?.kind === "record" &&
                owner.fields.size > 0 &&
                [...owner.fields.values()].every(
                    (field) => field?.kind === "property-animation-group",
                )
              ? { kind: "property-animation-group" }
              : undefined;
}
