/**
 * Run-order and out-of-order walkers, loop unrolling, function following,
 * callbacks, runtime value inference, and erasure for engine reach
 * (`src/ir/engine-reach.ts`).
 */
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import {
    frameGraphTransmissionStore,
    pbrTextureSlotProp,
} from "../compiler/assignments.js";
import { readAssetBytesSync } from "../compiler/asset-bytes-sync.js";
import { gltfDocumentFromBytes } from "../gltf-document.js";
import {
    counterWrite,
    staticIndexLoopIterations,
    staticIndexLoopShape,
} from "../compiler/counted-loops.js";
import { texture2DParts } from "../compiler/data-sinks/resources.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import {
    isDeterministicRandomRead,
    recordDeterministicRandomArrow,
    recordDeterministicRandomRestore,
} from "../compiler/deterministic-random.js";
import { gltfEntitiesSoleRoot } from "../compiler/intrinsics/asset.js";
import { PARTICLE_2D_BRIDGE_REFUSALS } from "../compiler/intrinsics/particle.js";
import {
    enclosingWalk,
    iteratesSceneMeshes,
} from "../compiler/lightmap-mesh-walk.js";
import {
    PARTICLE_ALIVE_GUARD,
    particleAliveGuardApplies,
    recordParticleAliveGuard,
    recordParticleBufferWrite,
    recordParticleSystemPush,
} from "../compiler/particle-buffer.js";
import {
    constructAtRunTime,
    runtimeProfileConstructionIntrinsics,
} from "../compiler/runtime-construction.js";
import { shaderVariantsOf } from "../compiler/values/model.js";
import { MAX_STATIC_ITERATIONS } from "../compiler/static-expansion.js";
import { libraryName } from "../compiler/symbols.js";
import { unwrapExpression } from "../compiler/syntax.js";
import { unionMembers } from "../compiler/type-facts.js";
import type { CompileAsset } from "../compiler/types.js";
import {
    ANIMATION_GROUP_MASK_FEATURE,
    ENGINE_OPERATIONS,
    type EngineArgument,
    engineOperation,
    type EngineOperation,
} from "../engine-operations.js";
import { isScreenSpaceIntrinsic } from "../pinned-screen-space.js";
import {
    postProcessComposite,
    postProcessEffect,
} from "../post-process-effects.js";
import { selectsPerCallSite } from "./case-split.js";
import {
    ENGINE_MEMBER_DISPATCH,
    isSceneNodeHandle,
    STORE_SPELLING_KIND,
} from "./engine-dispatch.js";
import {
    compositeScalar,
    profiledCreationRuns,
    selectedMaterial,
    taskTargetRead,
    taskTexture,
} from "./engine-reach-materials.js";
import {
    assetRootWrite,
    assignedMaterial,
    cameraTouched,
    cameraWrite,
    chainCamera,
    classFieldOwner,
    containerOwners,
    elementOf,
    entitiesList,
    fieldMapSets,
    flattenedMeshes,
    frameGraphTransmission,
    isNodeInputStore,
    keyedStore,
    listReadsOnly,
    mapCall,
    mapMethodCall,
    mappedValueOf,
    materialPluginsStore,
    propertyMember,
    nativeRandomStore,
    nodeInputStore,
    particle2DOriginStore,
    particleBufferRead,
    particleSystemStore,
    passedValues,
    pushCall,
    pushedElementOf,
    pushSites,
    randomOverride,
    randomRead,
    restoresBuiltinRandom,
    reachMemberFeature,
    recordAssignedMaterial,
    recordedStore,
    recordMapSet,
    ssaoRead,
    ssrRead,
    volumetricFogRead,
    store,
    unorderedCameraWrite,
    walkFilledElementOf,
    wholeWalkElement,
    writesCameraType,
    mayBeOwnContainer,
} from "./engine-reach-members.js";
import { noteBuilt, noteMade, noteSettled } from "./built-materials.js";
import {
    engineOptions,
    recordsNothingPerCall,
} from "./engine-reach-ops-render.js";
import { operation } from "./engine-reach-ops-scene.js";
import {
    absorbedFunctions,
    argument,
    bindParameter,
    bound,
    calledOnce,
    type CountedLoop,
    filledRecord,
    heldByGeneration,
    holdsGeneration,
    holdsScene,
    inWalk,
    isRuntimeGltfSource,
    leavesEarly,
    LIST_READS,
    localReaders,
    NATIVE_PARTICLE_STEPS,
    type Reached,
    reachFeature,
    type ReachState,
    type ReachWalkers,
    RECORDED_STORES,
    recordEngineMsaaSamples,
    refuseUnknownOperation,
    returnedBy,
    runsInPlace,
    sameReached,
    sceneValue,
    SELF_WRITE,
    SITE_CONSTRUCTIONS,
    soleReturn,
    ssaoMember,
    ssaoReachedRecord,
    ssrMember,
    volumetricFogMember,
    ssrSettingField,
    storedThrough,
    THIN_INSTANCE_OPERATIONS,
    loadsContainers,
} from "./engine-reach-state.js";
import { generationUrl, joinedStore, selectedUrls } from "./engine-reach-ui.js";
import {
    assignedValueRead,
    callbackFunction,
    detachCall,
    engineCallName,
    generationValue,
    type GenerationValue,
    heldValue,
    hoistCalls,
    isOwnContainer,
    holdsPathValue,
    isDecodedDocument,
    isDocumentPart,
    isGenerationRecord,
    iteratedList,
    knownLoopElements,
    literalFieldValues,
    type StoredValues,
    localInitializer,
    loopIterable,
    objectField,
    objectFields,
    renderTargetColorWrap,
    passedArguments,
    programCallee,
    returnedLast,
    rewriteBlocks,
    settledNullish,
    settledTest,
    UNKNOWN_AT_GENERATION,
    unview,
    withoutPathValues,
    withPathValues,
} from "./engine.js";
import { hasEffects } from "./effects.js";
import { eventParameterUse, eventReaderRefusal } from "./event-records.js";
import {
    freshLocalId,
    type IrArgument,
    type IrBlock,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrPlace,
    type IrStatement,
    soleClassMethod,
} from "./model.js";
import { refusalUnit, refuse, statementUnit } from "./refusal.js";
import { engineHandleKind } from "./storage.js";
import {
    containsThrow,
    mayFallThrough,
    returnedValues,
    rewriter,
    walker,
    walkFunction,
} from "./walk.js";

/** Records any reached shader material variants on `value`. */
function recordMaterialExprVariants(
    state: ReachState,
    value: IrExpression,
    reached: Reached | undefined,
): void {
    if (reached?.kind !== "material") return;
    const variants = shaderVariantsOf(reached.value);
    if (!variants || variants.length === 0) return;
    let set = state.materialExprVariants.get(value);
    if (!set) {
        set = new Set();
        state.materialExprVariants.set(value, set);
    }
    for (const v of variants) set.add(v);
}

/**
 * One system of a built set, or one bridge of a pure-2D binding (the generated
 * registrar throws for an index it has no mapping for).
 */
function particleElement(
    owner: Reached | undefined,
    at: IrExpression,
): Reached | undefined {
    if (
        owner?.kind !== "particle-systems" &&
        owner?.kind !== "particle-2d-bridges"
    )
        return undefined;
    const index = generationValue(at);
    if (owner.kind === "particle-systems")
        return typeof index === "number"
            ? { kind: "particle-system", set: owner.set, system: index }
            : undefined;
    return typeof index === "number" && Number.isInteger(index) && index >= 0
        ? {
              kind: "particle-2d-bridge",
              request: owner.request,
              bridge: index,
          }
        : refuse(at.node, PARTICLE_2D_BRIDGE_REFUSALS.index);
}

/**
 * What a call evaluates before its arguments, in run order: its receiver, or
 * the value it calls.
 */
function calleeReached(
    state: ReachState,
    { callee }: IrExpression & { kind: "call" },
): void {
    const evaluated =
        callee.kind === "value"
            ? callee.value
            : callee.kind === "method" || callee.kind === "intrinsic"
              ? callee.receiver
              : undefined;
    if (evaluated) expression(state, evaluated);
}

/** Walks an argument expression and records any reached material shader variants on it. */
function reachedArgument(
    state: ReachState,
    value: IrExpression,
): Reached | undefined {
    const reachedArg = expression(state, value);
    recordMaterialExprVariants(state, value, reachedArg);
    return reachedArg;
}

function expression(
    state: ReachState,
    value: IrExpression,
    awaited = false,
): Reached | undefined {
    switch (value.kind) {
        case "view":
            return expression(state, value.value, awaited);
        // An await a realm program keeps: the function goes on, in
        // order, once what it awaits settles; the reactions its
        // operand registered (`then`) run first, in their order.
        case "await": {
            const outer = state.reactions;
            state.reactions = [];
            try {
                const settled = expression(state, value.value, true);
                for (const react of state.reactions) react();
                return settled;
            } finally {
                state.reactions = outer;
            }
        }
        case "local":
            noteSettled(state, value);
            return bound(state, value.local);
        case "this":
            return thisInstance(state, value);
        case "property": {
            if (particleBufferRead(state, value, state.walk.expression))
                return undefined;
            const owner = expression(state, value.object);
            recordEngineMsaaSamples(state, owner, value);
            ssaoRead(state, owner, value, value.name);
            ssrRead(state, owner, value, value.name);
            volumetricFogRead(state, owner, value, value.name);
            // Only an SSAO task publishes temporal settings, which
            // emission spells off any task (`ssaoTemporalCpp`).
            if (
                value.name === "temporal" &&
                engineHandleKind(value.object.type) === "task" &&
                owner?.kind !== "ssao-task"
            )
                refuse(
                    value.node,
                    "The temporal settings of a task the engine reach does not know as a createSsaoTask task are not reached.",
                );
            reachMemberFeature(state, value);
            taskTargetRead(state, owner, value);
            if (owner?.kind === "geometry-task") taskTexture(state, value);
            if (owner?.kind === "post-process-task" && owner.composite)
                compositeScalar(state, owner.composite, value.name, value);
            if (value.name === "entities")
                for (const each of owner?.kind === "asset"
                    ? [owner]
                    : owner
                      ? []
                      : containerOwners(
                            state,
                            value.object,
                            state.walk.boundValue,
                        ))
                    entitiesList(state, each, value);
            const m = propertyMember(state, owner, value);
            if (m) return m;
            const fetched = fetchedUrlOf(state, value);
            return fetched !== undefined
                ? { kind: "fetched-url", url: fetched }
                : undefined;
        }
        case "call": {
            // A method of a camera or of a member of one may write it.
            if (value.callee.kind === "method")
                cameraTouched(
                    state,
                    chainCamera(state, value.callee.receiver),
                    value.node,
                );
            const name = engineCallName(value);
            reachMemberFeature(state, value);
            assetRootWrite(state, value, true);
            // `set.systems.push(system)`: a step the bake replays
            // (`recordParticleSystemPush`), which the run spells none of.
            const listed =
                name === undefined &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Array.prototype.push" &&
                value.callee.receiver
                    ? unview(value.callee.receiver)
                    : undefined;
            const systems =
                listed?.kind === "property" && listed.name === "systems"
                    ? expression(state, listed)
                    : undefined;
            if (systems?.kind === "particle-systems") {
                const [pushedSystem] = value.arguments.map((each) =>
                    each.spread ? undefined : expression(state, each.value),
                );
                if (
                    value.arguments.length !== 1 ||
                    pushedSystem?.kind !== "particle-system"
                )
                    return refuse(
                        value.node,
                        "A pushed particle system comes from a built set.",
                    );
                recordParticleSystemPush(
                    state.sceneManifest,
                    systems.set,
                    pushedSystem,
                    (message) => refuse(value.node, message),
                );
                state.generated.add(value);
                return undefined;
            }
            // A push onto a local array: what it pushes, as this walk
            // reaches it (`pushedElementOf`).
            const pushed = name === undefined ? pushCall(value) : undefined;
            if (pushed) {
                const values = state.pushedValues.get(value) ?? [];
                const reached = expression(state, pushed.value);
                values.push(pushed.spread ? elementOf(reached) : reached);
                state.pushedValues.set(value, values);
                return undefined;
            }
            // A set-only map's set, get and has (`mappedValueOf`).
            const set = name === undefined && mapCall(value, "set");
            if (set && set.value) {
                expression(state, set.key);
                recordMapSet(state, value, expression(state, set.value));
                return undefined;
            }
            const read =
                name === undefined &&
                (mapCall(value, "get") ?? mapCall(value, "has"));
            if (read) {
                expression(state, read.key);
                return mappedValueOf(state, value);
            }
            if (name === undefined) {
                // \`Promise.all([...])\` a realm program keeps: its
                // elements run in order, once each, and it settles
                // their tuple.
                const listed =
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Promise.all" &&
                    value.callee.receiver === undefined &&
                    value.arguments.length === 1 &&
                    !value.arguments[0]!.spread
                        ? unview(value.arguments[0]!.value)
                        : undefined;
                if (listed?.kind === "array") return expression(state, listed);
                // \`promise.then(onFulfilled)\` an await settles: the
                // promise runs in order, and the function literal, called
                // once with what it settles, once the await's operand
                // has run (\`reactions\`).
                const queue = state.reactions;
                const reaction =
                    queue &&
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Promise.prototype.then" &&
                    value.arguments.length === 1 &&
                    !value.arguments[0]!.spread
                        ? unview(value.arguments[0]!.value)
                        : undefined;
                const promise =
                    value.callee.kind === "intrinsic"
                        ? value.callee.receiver
                        : undefined;
                if (queue && reaction?.kind === "closure" && promise) {
                    const settled = expression(state, promise, true);
                    queue.push(() =>
                        follow(
                            state,
                            reaction.function,
                            [promise],
                            [settled],
                            value.node,
                        ),
                    );
                    return undefined;
                }
                // The entry wrapper a realm program keeps asynchronous,
                // `main()`, `main().catch(handler)`, or `main().then(ok, err)`:
                // `main` runs in order, its parameters bound to its arguments,
                // any continuation/rejection handlers out of order.
                const uncaught =
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Promise.prototype.catch"
                        ? value.callee.receiver
                        : value;
                const unthenned =
                    uncaught?.kind === "call" &&
                    uncaught.callee.kind === "intrinsic" &&
                    uncaught.callee.name === "Promise.prototype.then" &&
                    (uncaught.arguments.length === 1 ||
                        uncaught.arguments.length === 2)
                        ? uncaught.callee.receiver
                        : uncaught;
                const wrapper = unthenned ?? value;
                if (
                    wrapper.kind === "call" &&
                    wrapper.callee.kind === "function" &&
                    wrapper.callee.function === state.facts.entryWrapper
                ) {
                    follow(
                        state,
                        wrapper.callee.function,
                        wrapper.arguments.map((argument) => argument.value),
                        wrapper.arguments.map((argument) =>
                            expression(state, argument.value),
                        ),
                        wrapper.node,
                    );
                    if (uncaught !== value) {
                        for (const argument of value.arguments)
                            reachUnordered(state, argument.value);
                    }
                    if (unthenned !== uncaught && uncaught?.kind === "call") {
                        for (const argument of uncaught.arguments)
                            reachUnordered(state, argument.value);
                    }
                    return undefined;
                }
                // A post-process pass's `updateUniforms`, which engine
                // emission spells.
                if (
                    value.callee.kind === "method" &&
                    value.callee.name === "updateUniforms" &&
                    pinnedHandleKind(value.callee.receiver.type) === "task"
                ) {
                    if (
                        expression(state, value.callee.receiver)?.kind !==
                        "post-process-task"
                    )
                        refuse(
                            value.node,
                            "updateUniforms is a post-process pass method.",
                        );
                    return undefined;
                }
                // An asynchronous function running engine operations
                // goes on after its first await kept; called without
                // awaiting it, its caller's operations interleave.
                const called = programCallee(value);
                const pending =
                    called && state.engineFunctions.pending.get(called);
                if (pending && !awaited)
                    refuse(
                        value.node,
                        "An asynchronous function running engine operations, called without awaiting it, is not reached yet.",
                    );
                // A program function running engine operations, called
                // here in the order the program runs: followed, its
                // parameters bound to what its arguments reached, when
                // this is its one call, or when its body runs an
                // operation that reaches no other way out of run order
                // (`needsRunOrder`) and each of its calls is one the
                // program runs in order (`followedCalls`): one walk per
                // call path. Walked out of run order with its other call
                // sites otherwise.
                // So is one passed what only generation holds, whatever
                // it does with it (a step's store, a read).
                const running =
                    called !== undefined &&
                    state.engineFunctions.running.has(called);
                if (!running) calleeReached(state, value);
                const args = value.arguments.map((argument) => {
                    if (running && argument.spread)
                        refuse(
                            argument.value.node,
                            "A spread argument of a function the engine reach follows.",
                        );
                    return reachedArgument(state, argument.value);
                });
                const held = args.some(heldByGeneration);
                if (called && (running || held)) {
                    const fn = called;
                    // A function literal called where it is written
                    // (a settled `then` reaction) is called once.
                    const literal =
                        value.callee.kind === "value" &&
                        unview(value.callee.value).kind === "closure";
                    // One returning an engine object it makes (a mesh
                    // helper's) is followed too: each call's object is
                    // one its caller may store on.
                    const makesObject =
                        !fn.async &&
                        !fn.returnType.isUnion() &&
                        engineHandleKind(fn.returnType) !== undefined;
                    if (
                        !literal &&
                        !calledOnce(state, fn) &&
                        (state.unorderedFunctions.has(fn) ||
                            (state.referenced.has(fn) &&
                                !state.calledDirectly.has(fn)) ||
                            (!makesObject &&
                                !held &&
                                !needsRunOrder(
                                    state,
                                    fn.body,
                                    parametersOf(fn),
                                )))
                    ) {
                        noteBuilt(state, value, fn, args, builtReads(state));
                        return bindAtRunTime(state, value, fn, args);
                    }
                    state.followedCalls.add(value);
                    return returnedBy(
                        state,
                        value,
                        follow(
                            state,
                            fn,
                            value.arguments.map((argument) => argument.value),
                            args,
                            value.node,
                        ),
                    );
                }
                // Its callee runs no engine operation the reach follows.
                // A program function's result is what its one `return`
                // reached at run time (`runtimeReturn`).
                const method = classMethodCallee(state, value);
                if (method)
                    noteBuilt(state, value, method, args, builtReads(state));
                recordAssignedMaterial(state, value, true);
                const fetched = fetchedUrlOf(state, value);
                if (fetched !== undefined)
                    return { kind: "fetched-url", url: fetched };
                return (
                    called &&
                    returnedBy(state, value, runtimeReturn(state, called))
                );
            }
            const args = value.arguments.map((argument) =>
                reachedArgument(state, argument.value),
            );
            // A material or a mesh made on several paths is one creation
            // site the run constructs at each: through its runtime
            // profile, as out of run order, rather than a scene slot per
            // walk.
            if (state.severalPaths > 0 && madeAtRunTimeOnPaths(name))
                return profiledCreationRuns(
                    state,
                    constructAt(state, name, value),
                    value,
                );
            const reached = operation(state, name, value, args);
            noteMade(state, reached);
            recordMaterialExprVariants(state, value, reached);
            returnedBy(state, value, reached);
            // Walked on several paths (`walkIterations`, a function
            // followed per call), what it made is each path's: a read
            // out of run order knows none.
            state.atRunTime.set(
                value,
                state.atRunTime.has(value) ? undefined : reached,
            );
            return reached;
        }
        // `void operand` runs its operand in order (`void main()`).
        case "unary":
            if (value.operator !== "void") {
                reachUnordered(state, value);
                return undefined;
            }
            expression(state, value.operand);
            return undefined;
        // A left operand generation settles decides, as the branch of
        // a conditional does: whether the right one runs, and which
        // is the value. One the run settles walks out of run order.
        case "logical": {
            // A local holding an object the reach knows (a followed
            // call's parameter bound to its argument's) is never null.
            const leftRead = unview(value.left);
            const leftHeld =
                leftRead.kind === "local" &&
                !leftRead.local.reassigned &&
                state.values.has(leftRead.local);
            const leftOnly =
                value.operator === "??"
                    ? leftHeld ||
                      settledNullish(value.left, state.accessorReads) === false
                    : settledTest(value.left, state.accessorReads) ===
                      (value.operator === "||");
            const rightToo =
                value.operator === "??"
                    ? settledNullish(value.left, state.accessorReads) === true
                    : settledTest(value.left, state.accessorReads) ===
                      (value.operator === "&&");
            if (leftOnly) return expression(state, value.left, awaited);
            if (rightToo) {
                expression(state, value.left);
                return expression(state, value.right, awaited);
            }
            reachUnordered(state, value);
            return undefined;
        }
        // The branch a test generation settles on this path takes (a
        // followed call's argument, `withPathValues`): the other does
        // not run here. A test the run settles walks out of run order.
        case "conditional": {
            const taken = settledTest(value.test, state.accessorReads);
            if (taken === undefined) {
                reachUnordered(state, value);
                return runtimeValue(state, value);
            }
            return expression(
                state,
                taken ? value.then : value.otherwise,
                awaited,
            );
        }
        // An array literal's elements run in order, once each.
        case "array":
            if (value.elements.some((element) => element.spread)) {
                reachUnordered(state, value);
                return undefined;
            }
            return {
                kind: "tuple",
                values: value.elements.map((element) => {
                    const reached = expression(state, element.value);
                    taskTexture(state, element.value);
                    return reached;
                }),
            };
        // So do an object literal's fields, in creation order; a
        // texture a task publishes is held there as an engine value
        // (`taskTextures`).
        case "object":
            return filledRecord(
                state,
                value.fields.map((field, index) => {
                    const reached = expression(state, field);
                    taskTexture(state, field);
                    return [value.layout.fields[index]!.name, reached];
                }),
            );
        // An object literal of data members and spreads of records the
        // reach knows: their fields in order, a later one setting a
        // name again; a name a spread may leave unset keeps what came
        // before it where it is the same, and a spread's open names
        // leave its own open (`recordEntries`).
        case "object-members": {
            if (
                value.members.some(
                    (member) =>
                        member.kind !== "field" && member.kind !== "spread",
                )
            ) {
                reachUnordered(state, value);
                return undefined;
            }
            const members = value.members.flatMap((member) =>
                member.kind === "field" || member.kind === "spread"
                    ? [{ member, reached: expression(state, member.value) }]
                    : [],
            );
            const fields = new Map<string, Reached | undefined>();
            const unset = new Set<string>();
            let open = false;
            for (const { member, reached: spread } of members) {
                if (member.kind === "field") {
                    const name = value.layout.fields[member.field]?.name;
                    if (name === undefined) return undefined;
                    fields.set(name, spread);
                    unset.delete(name);
                    continue;
                }
                if (spread?.kind !== "record") return undefined;
                const spreadEntries = state.recordEntries.get(spread.fields);
                if (spreadEntries?.open) open = true;
                const spreadUnset = spreadEntries?.unset;
                for (const [name, reached] of spread.fields) {
                    const maybe = spreadUnset?.has(name) ?? false;
                    if (!maybe || !fields.has(name)) {
                        fields.set(name, reached);
                        if (maybe) unset.add(name);
                        else unset.delete(name);
                    } else if (!sameReached(fields.get(name), reached))
                        fields.set(name, undefined);
                }
            }
            const record = filledRecord(state, [...fields], open);
            for (const name of unset)
                state.recordEntries.get(record.fields)?.unset.add(name);
            return record;
        }
        case "element": {
            if (particleBufferRead(state, value, state.walk.expression))
                return undefined;
            const owner = expression(state, value.object);
            const index = generationValue(value.index);
            if (typeof index !== "number") reachUnordered(state, value.index);
            const particle = particleElement(owner, value.index);
            if (particle) return particle;
            // An index past the literal's elements reads what the list
            // grew by after it (a push, a proven fill).
            return owner?.kind === "tuple" &&
                typeof index === "number" &&
                index < owner.values.length
                ? owner.values[index]
                : (elementOf(owner) ??
                      pushedElementOf(state, value.object) ??
                      walkFilledElementOf(state, value.object));
        }
        case "assign": {
            // Each name's store, its value reached once.
            const keyed = keyedStore(state, value);
            if (keyed) {
                let runs = false;
                walker((each) => {
                    const called = programCallee(each);
                    if (
                        engineCallName(each) !== undefined ||
                        (called && state.engineFunctions.running.has(called))
                    )
                        runs = true;
                }).expression(value.value);
                if (runs)
                    refuse(
                        value.node,
                        "A store by a key of several names whose value runs engine operations is not reached yet.",
                    );
                if (value.target.kind === "element")
                    expression(state, value.target.index);
                for (const store of keyed) expression(state, store);
                return undefined;
            }
            reachMemberFeature(state, value);
            assetRootWrite(state, value, true);
            if (
                ts.isBinaryExpression(value.node) &&
                frameGraphTransmissionStore(
                    {
                        unwrap: unwrapExpression,
                        importedName: (node) =>
                            state.moduleReferences.symbols.importedName(node),
                    },
                    value.node,
                )
            ) {
                frameGraphTransmission(state, value);
                return undefined;
            }
            // A pure-2D bridge's origin lane, spelled at run time.
            if (particle2DOriginStore(state, value, state.walk.expression)) {
                expression(state, value.value);
                return undefined;
            }
            // `system.buffer.<column>[<index>] = <value>`: a bake step.
            const column =
                value.target.kind === "element"
                    ? unview(value.target.object)
                    : undefined;
            const columnOwner =
                column?.kind === "property"
                    ? particleBufferOwner(state, column.object)
                    : undefined;
            if (
                value.target.kind === "element" &&
                column?.kind === "property" &&
                columnOwner
            ) {
                if (value.operator !== undefined)
                    return refuse(
                        value.node,
                        "A particle column takes a plain assignment.",
                    );
                const index = generationValue(value.target.index);
                const written = generationValue(value.value);
                const recorded = recordParticleBufferWrite(
                    state.particleBake,
                    columnOwner,
                    { name: column.name, node: column.node },
                    {
                        index: typeof index === "number" ? index : undefined,
                        node: value.target.index.node,
                    },
                    typeof written === "number" ? written : undefined,
                    value.node,
                );
                if (recorded !== "baked") {
                    // A value the run computes, or a column after one:
                    // the run writes it natively, in run order, by the
                    // set and system it names (not the system it reads).
                    expression(state, value.value);
                    state.runtimeConsumed.add(value.target.object);
                    state.storeSpellings.set(value, {
                        kind: STORE_SPELLING_KIND.particleColumn,
                        set: columnOwner.set,
                        system: columnOwner.system,
                        column: column.name,
                        index: recorded.runtime,
                    });
                    return undefined;
                }
                state.generated.add(value);
                return undefined;
            }
            // `Math.random = <arrow>`: a frozen bake's seed, which
            // generation runs before the steps after it; any other
            // store of it is emission's to refuse.
            if (
                state.sceneManifest.reachedNodeParticles.sets.length > 0 &&
                value.target.kind === "property" &&
                value.target.name === "random" &&
                unview(value.target.object).kind === "global" &&
                ts.isBinaryExpression(value.node) &&
                ts.isPropertyAccessExpression(value.node.left) &&
                isDeterministicRandomRead(state.randomContext, value.node.left)
            ) {
                // A native set draws at run time: the override is installed there.
                if (
                    state.sceneManifest.reachedNodeParticles.sets.some(
                        (set) => set.native,
                    )
                ) {
                    randomOverride(state, value);
                    return undefined;
                }
                // `Math.random = original`: the generator a local saved
                // before the seed, which generation restores; the local
                // holds nothing at run time.
                if (restoresBuiltinRandom(state, value)) {
                    recordDeterministicRandomRestore(state.randomContext);
                    state.generated.add(value);
                    return undefined;
                }
                recordDeterministicRandomArrow(
                    state.randomContext,
                    value.node,
                    state.checker,
                );
                state.generated.add(value);
                return undefined;
            }
            if (
                value.target.kind === "property" &&
                value.target.name === "plugins" &&
                engineHandleKind(value.target.object.type) === "material"
            ) {
                materialPluginsStore(
                    state,
                    value,
                    expression(state, value.target.object),
                    (expr) => fetchedGlbJsonOf(state, expr),
                );
                return undefined;
            }
            const stored = expression(state, value.value);
            if (value.target.kind === "local") state.followedAssigns.add(value);
            const owner =
                value.target.kind === "property"
                    ? expression(state, value.target.object)
                    : undefined;
            // A field the constructor run order follows stores on its
            // instance (`constructorField`).
            const target = value.target;
            const storedOn =
                target.kind === "property" && value.operator === undefined
                    ? state.thisOwners.get(unview(target.object))
                    : undefined;
            if (
                target.kind === "property" &&
                storedOn &&
                state.constructing.at(-1) === storedOn
            )
                state.instances.get(storedOn)?.set(target.name, stored);
            if (value.target.kind !== "local")
                cameraWrite(
                    state,
                    value.target,
                    value.operator === undefined ? value.value : undefined,
                    value.node,
                );
            // A glTF group's mask, folded at generation.
            if (
                value.target.kind === "property" &&
                value.target.name === "mask" &&
                stored?.kind === "animation-group-mask"
            ) {
                reachFeature(state, ANIMATION_GROUP_MASK_FEATURE, value.node);
                state.storeSpellings.set(value, stored);
            }
            // A rect area light's emission, a processed image (or a
            // case split's selection of them, `splitCreationCases`).
            const images = (image: IrExpression): IrExpression[] => {
                const at = unview(image);
                return at.kind === "await"
                    ? images(at.value)
                    : at.kind === "conditional"
                      ? [...images(at.then), ...images(at.otherwise)]
                      : [at];
            };
            if (
                value.target.kind === "property" &&
                value.target.name === "emissionTexture" &&
                stored?.kind === "area-light-image" &&
                images(value.value)
                    .map((image) => state.unstoredAreaLightImages.delete(image))
                    .includes(true)
            )
                state.storeSpellings.set(value, {
                    kind: STORE_SPELLING_KIND.areaLightEmission,
                });
            if (
                owner?.kind === "particle-system" &&
                value.target.kind === "property"
            ) {
                // Generation folds it into the bake; the statement goes.
                particleSystemStore(
                    state,
                    owner,
                    value.target.name,
                    stored,
                    value,
                );
                if (!state.nativeParticleStores.has(value))
                    state.generated.add(value);
            } else if (
                value.target.kind === "property" &&
                RECORDED_STORES.includes(value.target.name)
            )
                recordedStore(state, value, value.target, owner, stored, true);
            else if (
                value.target.kind === "property" &&
                isNodeInputStore(state, value.target)
            )
                nodeInputStore(
                    state,
                    value,
                    true,
                    nodeInputMaterial(state, value.target),
                );
            else if (value.target.kind === "property")
                store(
                    state,
                    owner,
                    value.target.name,
                    stored,
                    value,
                    value.value,
                    value.operator === undefined,
                );
            else if (value.target.kind === "local" && stored) {
                state.values.set(value.target.local, stored);
                // A value only generation holds, in a local written
                // later: generation's alone, as one declared with it
                // (`generationAssigns`).
                if (heldByGeneration(stored)) {
                    state.generationLocals.add(value.target.local);
                    state.generationAssigns.add(value);
                }
            } else if (
                value.target.kind === "element" &&
                value.operator === undefined
            )
                recordEntry(state, value.target, stored);
            return stored;
        }
        // A program class's constructor running engine operations, or
        // a class's whose methods do (their `this` the instance it
        // makes), at its one `new` in run order: followed as a call
        // is, its `this` the one instance (`instances`).
        case "new": {
            const fn = value.class.construct;
            const methodsRun = [
                ...value.class.methods.values(),
                ...[...value.class.accessors.values()].flatMap((accessor) => [
                    accessor.get,
                    accessor.set,
                ]),
            ].some(
                (method) => method && state.engineFunctions.running.has(method),
            );
            if (
                !fn ||
                !(state.engineFunctions.running.has(fn) || methodsRun) ||
                !calledOnce(state, fn) ||
                value.arguments.some((argument) => argument.spread)
            ) {
                reachUnordered(state, value);
                return undefined;
            }
            const args = value.arguments.map((argument) =>
                reachedArgument(state, argument.value),
            );
            if (state.instances.has(value.class))
                state.severalInstances.add(value.class);
            const fields = new Map<string, Reached | undefined>();
            state.instances.set(value.class, fields);
            state.followedCalls.add(value);
            state.constructing.push(value.class);
            try {
                follow(
                    state,
                    fn,
                    value.arguments.map((argument) => argument.value),
                    args,
                    value.node,
                );
            } finally {
                state.constructing.pop();
            }
            return state.severalInstances.has(value.class)
                ? undefined
                : { kind: "instance", owner: value.class, fields };
        }
        case "new-intrinsic": {
            reachUnordered(state, value);
            const fetched = fetchedUrlOf(state, value);
            return fetched !== undefined
                ? { kind: "fetched-url", url: fetched }
                : undefined;
        }
        default:
            reachUnordered(state, value);
            return undefined;
    }
}

/**
 * Traces a generation-known URL through `fetch(url, ...)`, `.arrayBuffer()`,
 * `new Blob([bytes])`, `URL.createObjectURL(blob)`, `Promise.all([...])` tuple
 * destructuring, object field returns (`{ data }`), and single-return fetch
 * helper functions (e.g. `fetchSponzaBytes`, `fetchForestGlb`).
 */
function fetchedUrlOf(
    state: ReachState,
    expression: IrExpression,
    bound: ReadonlyMap<IrLocal, IrExpression> = new Map(),
    depth = 0,
    field?: string,
): string | undefined {
    if (depth > 24) return undefined;
    const value = unview(expression);
    if (value.kind === "await")
        return fetchedUrlOf(state, value.value, bound, depth + 1, field);
    if (value.kind === "property" && field === undefined)
        return fetchedUrlOf(state, value.object, bound, depth + 1, value.name);
    if (value.kind === "element") {
        const idx = generationValue(value.index);
        if (typeof idx === "number" && Number.isInteger(idx) && idx >= 0) {
            const resolveElement = (
                target: IrExpression,
                d: number,
            ): IrExpression | undefined => {
                if (d > 6) return undefined;
                const u = unview(target);
                if (u.kind === "await") return resolveElement(u.value, d + 1);
                if (u.kind === "local" && !u.local.reassigned) {
                    const mapped = bound.get(u.local);
                    if (mapped) return resolveElement(mapped, d + 1);
                    const init = localInitializer(u.local);
                    if (init) return resolveElement(init, d + 1);
                }
                if (
                    u.kind === "call" &&
                    u.callee.kind === "intrinsic" &&
                    u.callee.name === "Promise.all" &&
                    u.arguments[0] &&
                    !u.arguments[0].spread
                ) {
                    return resolveElement(u.arguments[0].value, d + 1);
                }
                if (
                    u.kind === "array" &&
                    !u.elements.some((each) => each.spread) &&
                    idx < u.elements.length
                ) {
                    return u.elements[idx]!.value;
                }
                return undefined;
            };
            const elem = resolveElement(value.object, 0);
            if (elem) return fetchedUrlOf(state, elem, bound, depth + 1, field);
        }
        return undefined;
    }
    if (
        field !== undefined &&
        (value.kind === "object" || value.kind === "object-members")
    ) {
        const member = objectField(value, field);
        return member
            ? fetchedUrlOf(state, member, bound, depth + 1)
            : undefined;
    }
    if (value.kind === "local") {
        const mapped = bound.get(value.local);
        if (mapped) return fetchedUrlOf(state, mapped, bound, depth + 1, field);
        const reached = state.values.get(value.local);
        if (field === undefined && reached?.kind === "fetched-url")
            return reached.url;
        if (!value.local.reassigned) {
            const init = localInitializer(value.local);
            if (init) return fetchedUrlOf(state, init, bound, depth + 1, field);
        }
        return undefined;
    }
    if (
        field === undefined &&
        value.kind === "new-intrinsic" &&
        value.name === "Blob"
    ) {
        const partsArg = value.arguments[0];
        if (!partsArg || partsArg.spread) return undefined;
        const parts = unview(partsArg.value);
        if (
            parts.kind === "array" &&
            parts.elements.length === 1 &&
            !parts.elements[0]!.spread
        ) {
            return fetchedUrlOf(
                state,
                parts.elements[0]!.value,
                bound,
                depth + 1,
            );
        }
        return undefined;
    }
    if (
        field === undefined &&
        value.kind === "new-intrinsic" &&
        value.name === "Uint8Array"
    ) {
        const bufferArg = value.arguments[0];
        if (!bufferArg || bufferArg.spread) return undefined;
        return fetchedUrlOf(state, bufferArg.value, bound, depth + 1);
    }
    if (value.kind !== "call") return undefined;
    const resolveString = (
        expr: IrExpression,
        strBound: ReadonlyMap<IrLocal, IrExpression> = bound,
        strDepth = 0,
    ): string | undefined => {
        if (strDepth > 8) return undefined;
        const u = unview(expr);
        if (u.kind === "local") {
            const mapped = strBound.get(u.local);
            if (mapped) return resolveString(mapped, strBound, strDepth + 1);
            if (!u.local.reassigned) {
                const init = localInitializer(u.local);
                if (init) {
                    const s = resolveString(init, strBound, strDepth + 1);
                    if (s !== undefined) return s;
                }
            }
        }
        if (u.kind === "binary" && u.operator === "+") {
            const l = resolveString(u.left, strBound, strDepth + 1);
            const r = resolveString(u.right, strBound, strDepth + 1);
            if (l !== undefined && r !== undefined) return l + r;
        }
        if (u.kind === "template") {
            let out = u.strings[0] ?? "";
            let ok = true;
            for (let i = 0; i < u.values.length; i++) {
                const part = resolveString(
                    u.values[i]!,
                    strBound,
                    strDepth + 1,
                );
                if (part === undefined) {
                    ok = false;
                    break;
                }
                out += part + (u.strings[i + 1] ?? "");
            }
            if (ok) return out;
        }
        if (u.kind === "call") {
            const fn = programCallee(u);
            const ret = fn?.body.statements.at(-1);
            if (fn && ret?.kind === "return" && ret.value) {
                const next = new Map<IrLocal, IrExpression>(strBound);
                for (const [i, param] of fn.parameters.entries()) {
                    const arg = u.arguments[i];
                    if (!arg || arg.spread || param.rest) continue;
                    const raw = unview(arg.value);
                    next.set(
                        param.local,
                        raw.kind === "local"
                            ? (strBound.get(raw.local) ?? arg.value)
                            : arg.value,
                    );
                }
                const s = resolveString(ret.value, next, strDepth + 1);
                if (s !== undefined) return s;
            }
        }
        if (u.kind === "property") {
            const obj = unview(u.object);
            const targetObj =
                obj.kind === "local" ? (strBound.get(obj.local) ?? obj) : obj;
            const tu = unview(targetObj);
            if (tu.kind === "object-members") {
                for (let i = tu.members.length - 1; i >= 0; i--) {
                    const m = tu.members[i]!;
                    if (
                        m.kind === "field" &&
                        tu.layout.fields[m.field]?.name === u.name
                    ) {
                        return resolveString(m.value, strBound, strDepth + 1);
                    }
                    if (m.kind === "spread") {
                        const fld = objectField(m.value, u.name);
                        if (fld) {
                            const s = resolveString(
                                fld,
                                strBound,
                                strDepth + 1,
                            );
                            if (s !== undefined) return s;
                        }
                    }
                }
            }
            const fld = objectField(targetObj, u.name);
            if (fld) {
                const s = resolveString(fld, strBound, strDepth + 1);
                if (s !== undefined) return s;
            }
            const kv = generationValue(targetObj);
            if (isGenerationRecord(kv) && typeof kv[u.name] === "string") {
                return kv[u.name] as string;
            }
        }
        const known = generationUrl(state, u);
        return typeof known === "string" ? known : undefined;
    };
    if (value.callee.kind === "intrinsic") {
        if (field !== undefined) return undefined;
        if (value.callee.name === "URL.createObjectURL") {
            const arg = value.arguments[0];
            return arg && !arg.spread
                ? fetchedUrlOf(state, arg.value, bound, depth + 1)
                : undefined;
        }
        if (value.callee.name === "Body.prototype.arrayBuffer") {
            return value.callee.receiver
                ? fetchedUrlOf(state, value.callee.receiver, bound, depth + 1)
                : undefined;
        }
        if (
            value.callee.name === "JSON.parse" ||
            value.callee.name === "TextDecoder.prototype.decode"
        ) {
            const arg = value.arguments[0];
            return arg && !arg.spread
                ? fetchedUrlOf(state, arg.value, bound, depth + 1)
                : undefined;
        }
        if (value.callee.name === "fetch") {
            const arg = value.arguments[0];
            return arg && !arg.spread ? resolveString(arg.value) : undefined;
        }
        return undefined;
    }
    const callee = programCallee(value);
    if (!callee) return undefined;
    const last = callee.body.statements.at(-1);
    if (last?.kind !== "return" || !last.value) return undefined;
    const nextBound = new Map<IrLocal, IrExpression>(bound);
    for (const [i, param] of callee.parameters.entries()) {
        const arg = value.arguments[i];
        if (!arg || arg.spread || param.rest) continue;
        const raw = unview(arg.value);
        nextBound.set(
            param.local,
            raw.kind === "local"
                ? (bound.get(raw.local) ?? arg.value)
                : arg.value,
        );
    }
    return fetchedUrlOf(state, last.value, nextBound, depth + 1, field);
}

/**
 * Resolves a property-path expression rooted at the JSON chunk of a fetched
 * GLB (`fetchedUrlOf`) to the packaged GLB's bytes and the navigated JSON value.
 */
function fetchedGlbJsonOf(
    state: ReachState,
    expression: IrExpression,
):
    | {
          readonly url: string;
          readonly bytes: Uint8Array;
          readonly value: unknown;
      }
    | undefined {
    const path: string[] = [];
    let current: IrExpression | undefined = expression;
    let url: string | undefined;
    for (let depth = 0; depth < 16 && current; depth++) {
        const u = unview(current);
        const directUrl = fetchedUrlOf(state, u);
        if (directUrl) {
            url = directUrl;
            break;
        }
        if (u.kind === "optional-chain") {
            current = u.value;
            continue;
        }
        if (u.kind === "property") {
            path.push(u.name);
            current = u.object;
            continue;
        }
        if (u.kind === "local" && !u.local.reassigned) {
            const init = localInitializer(u.local);
            if (init) {
                current = init;
                continue;
            }
        }
        break;
    }
    if (!url) return undefined;
    let bytes: Uint8Array;
    try {
        bytes = readAssetBytesSync(url, state.fileName);
    } catch {
        return undefined;
    }
    const document = gltfDocumentFromBytes(bytes);
    if (!document) return undefined;
    let value: unknown = document;
    for (let i = path.length - 1; i >= 0; i--) {
        if (typeof value !== "object" || value === null || Array.isArray(value))
            return undefined;
        value = (value as Record<string, unknown>)[path[i]!];
        if (value === undefined) return undefined;
    }
    return { url, bytes, value };
}

/** Whether a loop's body steps a generation bake (`EngineOperation.generation`). */
function unrollable(loop: IrStatement & { kind: "loop" }): boolean {
    let steps = false;
    walker((value) => {
        const name = engineCallName(value);
        if (name !== undefined && engineOperation(name)?.generation)
            steps = true;
    }).block(loop.body);
    return steps;
}

/** Runs `run` as one of several paths (`severalPaths`) when `repeated`. */
function onPaths<T>(state: ReachState, repeated: boolean, run: () => T): T {
    if (repeated) state.severalPaths++;
    try {
        return run();
    } finally {
        if (repeated) state.severalPaths--;
    }
}

/**
 * A factory with a runtime profile (`runtimeProfileConstructionIntrinsics`)
 * of a material, or of a mesh whose data generation absorbs per walk
 * (`createMeshFromData`): one creation the run makes on each path.
 */
function madeAtRunTimeOnPaths(name: string): boolean {
    const made = engineOperation(name);
    return (
        runtimeProfileConstructionIntrinsics.has(name) &&
        (made?.result === "material" ||
            (made?.result === "mesh" &&
                made.parameters.some(
                    (parameter) => parameter.kind === "absorbed",
                )))
    );
}

function lengthKept(state: ReachState, local: IrLocal): boolean {
    if (!state.storeTargets) {
        state.storeTargets = new Set<object>();
        for (const fn of state.program.functions)
            walkFunction(fn, (each) => {
                if (
                    each.kind === "assign" ||
                    each.kind === "update" ||
                    each.kind === "delete"
                )
                    state.storeTargets!.add(each.target);
            });
    }
    const targets = state.storeTargets;
    let reads = 0;
    let kept = 0;
    // The local itself, or one branch of a choice of it.
    const holds = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "conditional"
            ? holds(read.then) || holds(read.otherwise)
            : read.kind === "local" && read.local === local;
    };
    for (const fn of localReaders(state, local))
        walkFunction(
            fn,
            (each) => {
                if (each.kind === "local" && each.local === local) reads++;
                if (
                    (each.kind === "element" ||
                        (each.kind === "property" && each.name === "length")) &&
                    !targets.has(each) &&
                    holds(each.object)
                )
                    kept++;
            },
            (statement) => {
                if (statement.kind === "for-of" && holds(statement.iterable))
                    kept++;
            },
        );
    return reads === kept;
}

/**
 * A counted loop's bound: the number generation knows, or the length
 * of an array literal run order bound unchanged (`boundValue`).
 */
function loopLimit(state: ReachState, value: IrExpression): number | undefined {
    const known = generationValue(value);
    if (typeof known === "number") return known;
    const read = unview(value);
    const list =
        read.kind === "property" && read.name === "length"
            ? boundValue(state, read.object)
            : undefined;
    if (list?.kind === "tuple") return list.values.length;
    // An array literal a local never reassigned holds, every read of
    // which keeps its length (`lengthKept`): its length.
    const holder =
        read.kind === "property" && read.name === "length"
            ? unview(read.object)
            : undefined;
    const literal =
        holder?.kind === "local" &&
        !holder.local.reassigned &&
        lengthKept(state, holder.local)
            ? localInitializer(holder.local)
            : undefined;
    const array = literal && unview(literal);
    return array?.kind === "array" &&
        !array.elements.some((element) => element.spread)
        ? array.elements.length
        : undefined;
}

/**
 * A counted loop's shape (`staticIndexLoopShape`) where generation
 * knows its count: a literal start up by one to a bound generation
 * knows, the counter written nowhere else.
 */
function countedLoop(
    state: ReachState,
    loop: IrStatement & { kind: "loop" },
): CountedLoop | undefined {
    const test = loop.test && unview(loop.test);
    const statement_ = loop.test?.node.parent;
    const shape =
        !loop.testAfter && statement_ && ts.isForStatement(statement_)
            ? staticIndexLoopShape(state.moduleReferences.symbols, statement_)
            : undefined;
    const counter = test?.kind === "binary" ? unview(test.left) : undefined;
    const limit =
        test?.kind === "binary" ? loopLimit(state, test.right) : undefined;
    const iterations =
        shape && limit !== undefined
            ? staticIndexLoopIterations(shape, limit)
            : undefined;
    const symbol =
        shape && state.moduleReferences.symbols.valueSymbol(shape.indexBinding);
    return shape &&
        statement_ &&
        ts.isForStatement(statement_) &&
        counter?.kind === "local" &&
        iterations !== undefined &&
        symbol &&
        !counterWrite(state.checker, symbol, statement_.statement)
        ? { counter: counter.local, start: shape.start, iterations }
        : undefined;
}

/**
 * A counted loop walked once per iteration, in run order, its counter
 * at the iteration's value, within the compilation's budget
 * (`MAX_STATIC_ITERATIONS`).
 */
function walkIterations(
    state: ReachState,
    loop: IrStatement & { kind: "loop" },
    counted: CountedLoop,
): void {
    walkPaths(
        state,
        loop.test?.node ?? state.sourceFile,
        loop.body,
        Array.from({ length: counted.iterations }, (_, index) => ({
            known: new Map([[counted.counter, counted.start + index]]),
        })),
    );
}

/**
 * A loop body walked once per iteration, in run order, within the
 * compilation's budget (`MAX_STATIC_ITERATIONS`): each path with the
 * locals its iteration holds at the values generation knows (`known`,
 * `withPathValues`) and the one bound to what the reach knows of its
 * element (`bound`).
 */
function walkPaths(
    state: ReachState,
    site: ts.Node,
    loopBody: IrBlock,
    paths: readonly {
        readonly known: ReadonlyMap<IrLocal, GenerationValue>;
        readonly bound?: readonly [IrLocal, Reached | undefined];
    }[],
): void {
    state.walkedIterations += paths.length;
    if (state.walkedIterations > MAX_STATIC_ITERATIONS)
        refuse(
            site,
            `The engine reach walks ${MAX_STATIC_ITERATIONS} static loop iterations at most.`,
        );
    onPaths(state, paths.length > 1, () => {
        for (const path of paths) {
            if (path.bound) {
                const [local, element] = path.bound;
                if (element) state.values.set(local, element);
                else state.values.delete(local);
            }
            const walk = () =>
                withPathValues(path.known, () => {
                    for (const inner of loopBody.statements)
                        statement(state, inner);
                });
            if (paths.length > 1) inWalk(state, walk);
            else walk();
        }
    });
}

function isGeneratedStatement(state: ReachState, inner: IrStatement): boolean {
    if (inner.kind === "expression") return state.generated.has(inner.value);
    if (inner.kind === "declare")
        return state.generationLocals.has(inner.local);
    if (inner.kind === "block")
        return inner.body.statements.every((each) =>
            isGeneratedStatement(state, each),
        );
    return false;
}

/**
 * A counted loop of generation steps, walked once per iteration
 * (`countedLoop`, `walkIterations`). Every statement of its body is
 * generation's, so the loop goes with them.
 */
function unroll(state: ReachState, loop: IrStatement & { kind: "loop" }): void {
    const site = loop.test?.node ?? state.sourceFile;
    const counted = countedLoop(state, loop);
    if (!counted)
        return refuse(
            site,
            "A loop of generation steps unrolls from a literal start up by one to a bound generation knows, its counter written nowhere else.",
        );
    walkIterations(state, loop, counted);
    if (
        !loop.body.statements.every((inner) =>
            isGeneratedStatement(state, inner),
        )
    )
        refuse(
            site,
            "A loop mixing generation steps and run-time code is not reached yet.",
        );
    state.unrolled.add(loop);
}

/**
 * Whether a loop's body runs an engine operation that reaches no other
 * way out of run order (`needsRunOrder`), no jump leaving an iteration
 * early: the reach walks it once per iteration, the loop kept, each
 * spelling the walk prepares the same on every iteration
 * (`PathSpellings`).
 */
function iterable(state: ReachState, body: IrBlock): boolean {
    return needsRunOrder(state, body) && !leavesEarly(body);
}

/**
 * A counted loop (`countedLoop`) the reach walks once per iteration:
 * one whose body needs run order (`iterable`), or gives a mesh a
 * material its counter chooses (`choosesMaterialBy`), left by no
 * jump; whether
 * it was. Any other loop is walked out of run order.
 */
function iterate(
    state: ReachState,
    loop: IrStatement & { kind: "loop" },
): boolean {
    const counted = countedLoop(state, loop);
    if (
        !counted ||
        !(
            iterable(state, loop.body) ||
            (!leavesEarly(loop.body) &&
                choosesMaterialBy(counted.counter, loop.body))
        )
    )
        return false;
    walkIterations(state, loop, counted);
    return true;
}

/**
 * A `for...of` left by no jump, walked once per element in run order,
 * the loop kept (`walkPaths`): one whose body gives a mesh a material
 * its element chooses (`choosesMaterialBy`), over values generation
 * knows (`knownElements`, a per-element specialization), the loop's
 * local at each; one whose body runs an
 * engine operation that reaches no other way out of run order
 * (`needsRunOrder`) or chooses a mesh's material over values
 * generation does not know, its iterable run once, in order, over a tuple the
 * reach knows unchanged (an array literal a local or a field holds,
 * `unchangedLocal`, `unchangedField`; what `Promise.all` settles), the
 * local bound to each element, or over values generation knows, the
 * local at each (at both where it knows both), its body out of run
 * order over anything else. Whether it was; any other is walked out of
 * run order.
 */
function iterateEach(
    state: ReachState,
    loop: IrStatement & { kind: "for-of" },
): boolean {
    if (loop.await || loop.local.reassigned || leavesEarly(loop.body))
        return false;
    const elements = knownElements(state, loop);
    // What generation knows of each element, the loop's local at it.
    const known = (index: number) =>
        new Map(
            elements && elements.length > index
                ? [[loop.local, elements[index]!] as const]
                : [],
        );
    const chooses = choosesMaterialBy(loop.local, loop.body);
    if (elements && chooses) {
        // Each element as the reach knows it too, where it knows the list.
        const list = expression(state, loop.iterable);
        const reached =
            list?.kind === "tuple" && list.values.length === elements.length
                ? list.values
                : undefined;
        walkPaths(
            state,
            loop.iterable.node,
            loop.body,
            elements.map((_, index) => ({
                known: known(index),
                ...(reached
                    ? { bound: [loop.local, reached[index]] as const }
                    : {}),
            })),
        );
        return true;
    }
    if (!chooses && !needsRunOrder(state, loop.body)) return false;
    const list = expression(state, loop.iterable);
    if (list?.kind === "tuple") {
        walkPaths(
            state,
            loop.iterable.node,
            loop.body,
            list.values.map((element, index) => ({
                known:
                    elements?.length === list.values.length
                        ? known(index)
                        : new Map(),
                bound: [loop.local, element] as const,
            })),
        );
        return true;
    }
    if (elements) {
        walkPaths(
            state,
            loop.iterable.node,
            loop.body,
            elements.map((_, index) => ({ known: known(index) })),
        );
        return true;
    }
    inPlace(state, loop.body, () => reachUnordered(state, loop.body));
    return true;
}

/**
 * Whether a loop body stores a mesh's material whose value, or sets a
 * map (`mappedValueOf`) at a key that, reads the loop's own local (a
 * `for...of`'s element, a counted loop's counter), or a local the
 * current path holds at a value, through the initializers of the
 * locals it reads.
 */
function choosesMaterialBy(own: IrLocal, body: IrBlock): boolean {
    const chosen = (local: IrLocal): boolean =>
        local === own || holdsPathValue(local);
    const reads = (value: IrExpression, seen: Set<IrLocal>): boolean => {
        let found = false;
        walker((each) => {
            if (found || each.kind !== "local") return;
            if (chosen(each.local)) found = true;
            else if (!seen.has(each.local)) {
                seen.add(each.local);
                const initializer = localInitializer(each.local);
                if (initializer && reads(initializer, seen)) found = true;
            }
        }).expression(value);
        return found;
    };
    let chooses = false;
    walker((value) => {
        const key = mapCall(value, "set")?.key;
        if (
            (value.kind === "assign" &&
                value.target.kind === "property" &&
                value.target.name === "material" &&
                pinnedHandleKind(value.target.object.type) === "mesh" &&
                reads(value.value, new Set())) ||
            (key && reads(key, new Set()))
        )
            chooses = true;
    }).block(body);
    return chooses;
}

/** The values a `for...of` takes where generation knows them (`knownLoopElements`). */
function knownElements(
    state: ReachState,
    loop: IrStatement & { kind: "for-of" },
) {
    return knownLoopElements(loop, storedThrough(state));
}

/**
 * The stores a `markMaterialUboDirty` of `material` makes again before
 * it: the pin keeps each array a store of the material holds, which a
 * mark re-reads. Each is the store's array read where the mark runs: a
 * local the mark's function sees that nothing reassigns, or a field of
 * `this`, in a method of the class whose method stored it, that no
 * other store replaces.
 */
function materialArrayRestores(
    state: ReachState,
    mark: IrExpression,
    material: Reached | undefined,
): IrExpression[] {
    const fail = (message: string): never => refuse(mark.node, message);
    const markArgument = argument(mark, 0);
    if (!markArgument)
        return fail(
            "markMaterialUboDirty of a material the engine reach does not know, where a material field holds an array the program may change, is not reached yet.",
        );
    const enclosing = (value: IrExpression): IrFunction | undefined =>
        state.program.functions.find((fn) => {
            let found = false;
            walkFunction(fn, (each) => {
                if (each === value) found = true;
            });
            return found;
        });
    const markFn = enclosing(mark);
    const markOwner = markFn?.owner;
    const markMatExpr = unview(markArgument);
    const restores: IrExpression[] = [];
    for (const fn of state.program.functions)
        walkFunction(fn, (store) => {
            if (
                store.kind === "call" &&
                engineCallName(store) === "setPbrEmissive"
            ) {
                const colorArg = argument(store, 1);
                if (!colorArg || unview(colorArg).kind === "array") return;
                const matArg = argument(store, 0);
                const storeTarget = matArg
                    ? boundValue(state, matArg)
                    : undefined;
                const storeMatExpr = matArg ? unview(matArg) : undefined;
                const sameMaterial =
                    (material?.kind === "material" &&
                        storeTarget?.kind === "material" &&
                        storeTarget.value === material.value) ||
                    (storeMatExpr?.kind === "local" &&
                        markMatExpr.kind === "local" &&
                        storeMatExpr.local === markMatExpr.local &&
                        !storeMatExpr.local.reassigned);
                const localNeverEscapes = (
                    ownerFn: IrFunction,
                    local: IrLocal,
                ): boolean => {
                    if (local.reassigned || !ownerFn.locals.includes(local))
                        return false;
                    let escapes = false;
                    for (const f of state.program.functions) {
                        if (f !== ownerFn && !f.captures.includes(local))
                            continue;
                        walkFunction(f, (expr) => {
                            if (escapes) return;
                            if (
                                expr.kind === "call" &&
                                engineCallName(expr) === undefined &&
                                expr.arguments.some(
                                    (a) =>
                                        unview(a.value).kind === "local" &&
                                        (
                                            unview(a.value) as {
                                                kind: "local";
                                                local: IrLocal;
                                            }
                                        ).local === local,
                                )
                            ) {
                                escapes = true;
                            }
                            if (
                                expr.kind === "assign" &&
                                unview(expr.value).kind === "local" &&
                                (
                                    unview(expr.value) as {
                                        kind: "local";
                                        local: IrLocal;
                                    }
                                ).local === local
                            ) {
                                escapes = true;
                            }
                        });
                    }
                    return !escapes;
                };
                const disjointMaterial =
                    (material?.kind === "material" &&
                        storeTarget?.kind === "material" &&
                        storeTarget.value !== material.value) ||
                    (storeMatExpr?.kind === "local" &&
                        markFn !== undefined &&
                        fn !== markFn &&
                        !markFn.captures.includes(storeMatExpr.local) &&
                        localNeverEscapes(fn, storeMatExpr.local));
                if (disjointMaterial) return;
                const held = unview(colorArg);
                if (
                    sameMaterial &&
                    held.kind === "local" &&
                    !held.local.reassigned &&
                    markFn &&
                    (markFn === fn || markFn.captures.includes(held.local))
                ) {
                    restores.push({
                        ...store,
                        arguments: [
                            { value: { ...markArgument }, spread: false },
                            { value: { ...held }, spread: false },
                        ],
                    });
                    return;
                }
                fail(
                    "markMaterialUboDirty where setPbrEmissive's colour is an array the program may change is not reached yet.",
                );
            }
            if (
                store.kind !== "assign" ||
                store.target.kind !== "property" ||
                pinnedHandleKind(store.target.object.type) !== "material" ||
                !state.checker.isArrayLikeType(store.value.type) ||
                unview(store.value).kind === "array"
            )
                return;
            if (material?.kind !== "material")
                return fail(
                    "markMaterialUboDirty of a material the engine reach does not know, where a material field holds an array the program may change, is not reached yet.",
                );
            const target = boundValue(state, store.target.object);
            if (target?.kind !== "material")
                fail(
                    "markMaterialUboDirty where an array the program may change is stored on a material the engine reach does not know is not reached yet.",
                );
            if (target?.kind !== "material" || target.value !== material.value)
                return;
            const held = unview(store.value);
            // A local the mark's function sees, which nothing reassigns.
            if (
                held.kind === "local" &&
                !held.local.reassigned &&
                markFn &&
                (markFn === fn || markFn.captures.includes(held.local))
            ) {
                restores.push({
                    ...store,
                    target: {
                        ...store.target,
                        object: { ...markArgument },
                    },
                    value: { ...held },
                });
                return;
            }
            const field =
                held.kind === "property" && unview(held.object).kind === "this"
                    ? state.checker
                          .getNonNullableType(held.object.type)
                          .getProperty(held.name)
                    : undefined;
            let stores = 0;
            for (const each of state.program.functions)
                walkFunction(each, (other) => {
                    if (
                        field &&
                        (other.kind === "assign" || other.kind === "update") &&
                        other.target.kind === "property" &&
                        state.checker
                            .getNonNullableType(other.target.object.type)
                            .getProperty(other.target.name) === field &&
                        // A declared field's first, undefined value.
                        !(
                            other.kind === "assign" &&
                            unview(other.value).kind === "constant" &&
                            generationValue(other.value) === undefined
                        )
                    )
                        stores += 1;
                });
            if (
                held.kind !== "property" ||
                !field ||
                stores !== 1 ||
                !markOwner ||
                fn.owner !== markOwner
            )
                fail(
                    "markMaterialUboDirty where a material holds an array other than a local its mark sees or a field of the mark's own `this` its class stores once is not reached yet.",
                );
            if (held.kind !== "property") return;
            restores.push({
                ...store,
                target: { ...store.target, object: { ...markArgument } },
                value: {
                    ...held,
                    object: { ...unview(held.object) },
                },
            });
        });
    return restores;
}

/** The call an expression is, awaited or not. */
function calledOf(value: IrExpression): IrExpression {
    const read = unview(value);
    return read.kind === "await" ? unview(read.value) : read;
}

/** The program function an expression, awaited or not, calls for what only generation holds (`generationResults`). */
function generationCallee(
    state: ReachState,
    value: IrExpression,
): IrFunction | undefined {
    const call = calledOf(value);
    return state.generationResults.has(call) ? programCallee(call) : undefined;
}

/**
 * Adds to `into` each value `value` may be where the run only carries it:
 * a conditional's arms, a logical's operands, a sequence's last.
 */
function carriedValues(value: IrExpression, into: Set<IrExpression>): void {
    const read = unview(value);
    if (read.kind === "conditional") {
        carriedValues(read.then, into);
        carriedValues(read.otherwise, into);
    } else if (read.kind === "logical") {
        carriedValues(read.left, into);
        carriedValues(read.right, into);
    } else if (read.kind === "sequence" && read.expressions.length > 0)
        carriedValues(read.expressions.at(-1)!, into);
    else into.add(read).add(calledOf(read));
}

/** The arguments a library call keeps as they are, by position. */
const KEEPS_ARGUMENT: ReadonlySet<string> = new Set([
    "Array.prototype.push 0",
    "Map.prototype.set 1",
]);

/** Whether a call writes its arguments out as text, whatever they hold. */
function printsArguments({ callee }: IrExpression & { kind: "call" }): boolean {
    return (
        callee.kind === "intrinsic" &&
        /^(?:console\.|JSON\.stringify$)/.test(callee.name)
    );
}

/** What the run does with a value it does not look at (`carriedByRun`). */
interface CarriedByRun {
    /** Passes it to a program function or returns it from one, or stores it. */
    readonly carried: Set<IrExpression>;
    /** Of those, what it stores: a literal's element or field, a member. */
    readonly stored: Set<IrExpression>;
    /**
     * Drops it: a statement's value, what a local of generation's is given;
     * or hands it to a library call.
     */
    readonly dropped: Set<IrExpression>;
}

/**
 * The values of the program the run does not look at: it holds a stand-in
 * for one only generation holds (`heldStandIn`).
 */
function carriedByRun(state: ReachState): CarriedByRun {
    const by: CarriedByRun = {
        carried: new Set(),
        stored: new Set(),
        dropped: new Set(),
    };
    const carry = (value: IrExpression | undefined): void => {
        if (value) carriedValues(value, by.carried);
    };
    const store = (value: IrExpression): void => {
        carry(value);
        carriedValues(value, by.stored);
    };
    const drop = (value: IrExpression | undefined): void => {
        const read = value && unview(value);
        if (
            read?.kind === "conditional" ||
            read?.kind === "logical" ||
            read?.kind === "sequence"
        )
            carry(read);
        else if (read) by.dropped.add(read).add(calledOf(read));
    };
    const visit = (value: IrExpression): void => {
        if (value.kind === "new" || programCallee(value))
            for (const each of (value as IrExpression & { kind: "new" })
                .arguments)
                carry(each.value);
        else if (value.kind === "call" && value.callee.kind === "intrinsic") {
            const { name } = value.callee;
            if (!printsArguments(value))
                value.arguments.forEach((each, index) =>
                    KEEPS_ARGUMENT.has(`${name} ${index}`)
                        ? store(each.value)
                        : drop(each.value),
                );
        } else if (value.kind === "array")
            for (const each of value.elements) store(each.value);
        else if (value.kind === "object") value.fields.forEach(store);
        else if (value.kind === "object-members") {
            for (const member of value.members)
                if (member.kind === "field") store(member.value);
        } else if (value.kind === "sequence")
            value.expressions.slice(0, -1).forEach(drop);
        else if (value.kind === "unary" && value.operator === "void")
            drop(value.operand);
        else if (value.kind === "assign")
            if (state.generationAssigns.has(value)) drop(value.value);
            else if (value.target.kind !== "local") store(value.value);
    };
    for (const fn of state.program.functions) {
        for (const { initializer } of fn.parameters) carry(initializer);
        walkFunction(fn, visit, (each) => {
            if (each.kind === "return") carry(each.value);
            else if (each.kind === "expression") drop(each.value);
            else if (
                each.kind === "declare" &&
                state.generationLocals.has(each.local)
            )
                drop(each.initializer);
        });
    }
    return by;
}

/** What the run carries for a value only generation holds: as the value, an object equal to no other. */
function heldStandIn(state: ReachState, node: ts.Node): IrExpression {
    return {
        node,
        type: state.checker.getAnyType(),
        kind: "array",
        elements: [],
    };
}

/**
 * The outermost program calls in `value` returning what only generation
 * holds (`generationResults`), each with its `await`; a conditional or a
 * logical running one in an arm stays whole.
 */
function generationCalls(
    state: ReachState,
    value: IrExpression,
): IrExpression[] {
    const calls: IrExpression[] = [];
    const runs = (arm: IrExpression) => generationCalls(state, arm).length > 0;
    rewriter((each) => {
        if (
            !generationCallee(state, each) &&
            !(
                (each.kind === "conditional" &&
                    (runs(each.then) || runs(each.otherwise))) ||
                (each.kind === "logical" && runs(each.right))
            )
        )
            return undefined;
        calls.push(each);
        return each;
    }).expression(value);
    return calls;
}

/**
 * The program calls in what an engine operation takes, which its spelling
 * does not run, returning what only generation holds or an object with one.
 */
function callsForSpellings(state: ReachState): Set<IrExpression> {
    const calls = new Set<IrExpression>();
    const { generationResults, generationHolders } = state;
    if (generationResults.size + generationHolders.size === 0) return calls;
    const within = walker((value) => {
        if (
            (generationResults.has(value) || generationHolders.has(value)) &&
            programCallee(value)
        )
            calls.add(value);
    });
    for (const fn of state.program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "call" && state.preparedCalls.has(value))
                for (const each of value.arguments)
                    within.expression(each.value);
        });
    return calls;
}

/**
 * Declares each of those calls inside a statement by a local before it
 * (`hoistCalls`), generation's for what only it holds: its value is
 * erased with that local, what else the function does stays.
 */
function declareGenerationCalls(
    state: ReachState,
    carried: ReadonlySet<IrExpression>,
    carry: (from: IrExpression, to: IrExpression) => void,
): void {
    const calls = callsForSpellings(state);
    if (calls.size === 0) return;
    let nextId = freshLocalId(state.program);
    const reads = state.accessorReads;
    for (const fn of state.program.functions) {
        const own = fn.locals.length;
        hoistCalls(
            fn,
            (each) => calls.has(calledOf(each)) && !carried.has(each),
            () => nextId++,
            reads,
            carry,
        );
        const declared = new Set(fn.locals.slice(own));
        walkFunction(
            fn,
            () => undefined,
            (each) => {
                if (
                    each.kind === "declare" &&
                    declared.has(each.local) &&
                    generationCallee(state, each.initializer!)
                )
                    state.generationLocals.add(each.local);
            },
        );
    }
}

/**
 * Whether a value does nothing once erased: no effect, or a call for what
 * only generation holds of a function doing nothing else.
 */
function inertOnceErased(
    state: ReachState,
): (value: IrExpression | undefined) => boolean {
    const following = new Set<IrFunction>();
    const inert = (value: IrExpression | undefined): boolean => {
        if (!value || !hasEffects(value, true)) return true;
        const call = calledOf(value);
        const fn =
            state.generationResults.has(call) ||
            state.generationHolders.has(call)
                ? programCallee(call)
                : undefined;
        if (
            !fn ||
            call.kind !== "call" ||
            following.has(fn) ||
            !fn.parameters.every(({ initializer }) => inert(initializer)) ||
            !call.arguments.every(({ value: passed }) => inert(passed))
        )
            return false;
        following.add(fn);
        try {
            return emptied(fn.body);
        } finally {
            following.delete(fn);
        }
    };
    const emptied = (block: IrBlock): boolean =>
        block.statements.every((each) =>
            each.kind === "expression" || each.kind === "return"
                ? inert(each.value)
                : each.kind === "declare"
                  ? inert(each.initializer)
                  : each.kind === "block" && emptied(each.body),
        );
    return inert;
}

/** Drops each program call for what only generation holds that does nothing else (`inertOnceErased`). */
function dropEmptiedCalls(
    state: ReachState,
    carry: (from: IrExpression, to: IrExpression) => void,
): void {
    const inert = inertOnceErased(state);
    const dropped = (value: IrExpression): boolean =>
        generationCallee(state, value) !== undefined && inert(value);
    const dropping = rewriter(
        (value) =>
            dropped(value) ? heldStandIn(state, value.node) : undefined,
        carry,
    );
    for (const fn of state.program.functions) {
        rewriteBlocks(fn.body, (each) =>
            each.kind === "expression" && dropped(each.value)
                ? null
                : undefined,
        );
        dropping.rewriteOf(fn);
    }
}

/**
 * What only generation reads: a consumed option, what a native set's
 * run-time store reads so (`runtimeConsumed`), and `more`.
 */
function readAtGeneration(
    state: ReachState,
    more: Iterable<IrExpression> = [],
): Set<IrExpression> {
    const read = new Set<IrExpression>();
    const within = walker((each) => {
        read.add(each);
    });
    for (const each of [
        ...state.consumedOptions,
        ...state.runtimeConsumed,
        ...more,
    ])
        within.expression(each);
    return read;
}

/** Whether two reached values hold the same of what only generation holds. */
function sameGeneration(
    left: Reached | undefined,
    right: Reached | undefined,
): boolean {
    if (left?.kind === "record" && right?.kind === "record")
        return [...left.fields.keys(), ...right.fields.keys()].every((name) =>
            sameGeneration(left.fields.get(name), right.fields.get(name)),
        );
    if (left?.kind === "tuple" && right?.kind === "tuple")
        return [...left.values.keys(), ...right.values.keys()].every((index) =>
            sameGeneration(left.values[index], right.values[index]),
        );
    return (
        (!holdsGeneration(left) && !holdsGeneration(right)) ||
        isDeepStrictEqual(left, right)
    );
}

/**
 * Refuses what the run would read of a value only generation holds: a
 * local it erased, or more of the stand-in it carries than whether there
 * is a value (its type, its identity, its text).
 */
function refuseGenerationReads(
    state: ReachState,
    holding: ReadonlySet<IrLocal>,
): void {
    if (state.generationLocals.size + state.generationResults.size === 0)
        return;
    const atGeneration = readAtGeneration(state);
    const { carried, dropped } = carriedByRun(state);
    // What an engine operation's spelling names, or a member is read of.
    const named = new Set<IrExpression>();
    const nullish = (value: IrExpression) => generationValue(value) == null;
    const holds = (value: IrExpression): boolean => {
        const read = unview(value);
        if (read.kind === "array")
            return read.elements.some((each) => holds(each.value));
        if (read.kind === "object") return read.fields.some(holds);
        if (read.kind === "object-members")
            return read.members.some(
                (member) =>
                    (member.kind === "field" || member.kind === "spread") &&
                    holds(member.value),
            );
        const call = calledOf(read);
        return (
            state.generationResults.has(call) ||
            state.generationHolders.has(call) ||
            holdsGeneration(
                (read.kind === "local"
                    ? state.values.get(read.local)
                    : undefined) ?? runtimeValue(state, read),
            )
        );
    };
    const spelled = callsForSpellings(state);
    const inert = inertOnceErased(state);
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "conditional")
                    carriedValues(value.test, carried);
                else if (value.kind === "logical")
                    carriedValues(value.left, carried);
                else if (value.kind === "unary" && value.operator === "!")
                    carriedValues(value.operand, carried);
                else if (
                    value.kind === "binary" &&
                    /^[!=]==?$/.test(value.operator)
                ) {
                    if (nullish(value.right))
                        carriedValues(value.left, carried);
                    if (nullish(value.left))
                        carriedValues(value.right, carried);
                } else if (
                    value.kind === "property" ||
                    value.kind === "element"
                )
                    named.add(unview(value.object));
                else if (
                    value.kind === "call" &&
                    state.preparedCalls.has(value)
                )
                    for (const each of value.arguments)
                        named.add(unview(each.value));
            },
            (each) => {
                if ((each.kind === "if" || each.kind === "loop") && each.test)
                    carriedValues(each.test, carried);
            },
        );
    const reads = (value: IrExpression): boolean => {
        if (atGeneration.has(value)) return false;
        if (value.kind === "local")
            return (
                state.generationLocals.has(value.local) &&
                !(holding.has(value.local) && carried.has(value))
            );
        if (value.kind === "call" && !mapCall(value, "get"))
            return (
                (spelled.has(value)
                    ? !inert(value)
                    : generationCallee(state, value) !== undefined &&
                      !carried.has(value) &&
                      !dropped.has(value)) ||
                (printsArguments(value) &&
                    value.arguments.some((each) => holds(each.value)))
            );
        return (
            (value.kind === "property" ||
                value.kind === "element" ||
                value.kind === "call") &&
            !carried.has(value) &&
            !dropped.has(value) &&
            !named.has(value) &&
            heldByGeneration(runtimeValue(state, value))
        );
    };
    for (const fn of state.program.functions)
        walkFunction(fn, (value) => {
            if (reads(value))
                refuse(
                    value.node,
                    "A value generation consumed is read at run time.",
                );
        });
}

/**
 * Erases what generation consumed (`generated`): its statements, the
 * loops unrolled for it and the locals holding what it made; a call
 * whose spelling the reach prepared reads such a local as a constant
 * standing for it, the run carries another where the program passes,
 * returns or keeps it (`heldStandIn`), and any other read refuses. The
 * seed a bake ran leaves no run-time Math.random read behind.
 */
export function eraseGenerated(state: ReachState): void {
    // A pure-2D binding reports its state only through the canvas
    // dataset (`node-particle-2d-binding`): a local read off one
    // (`binding.bridges[0]`) is generation's, and a dataset write
    // reading either erases with the instrumentation around it.
    const bindingReads = new Set<IrLocal>();
    for (const fn of state.program.functions)
        for (const local of fn.locals)
            if (bound(state, local)?.kind === "particle-2d-binding")
                bindingReads.add(local);
    const readsBinding = (value: IrExpression): boolean => {
        let reads = false;
        walker((each) => {
            if (each.kind === "local" && bindingReads.has(each.local))
                reads = true;
        }).expression(value);
        return reads;
    };
    for (let grew = bindingReads.size > 0; grew;) {
        grew = false;
        for (const fn of state.program.functions)
            for (const local of fn.locals) {
                const initializer = localInitializer(local);
                if (
                    bindingReads.has(local) ||
                    local.reassigned ||
                    !initializer ||
                    !readsBinding(initializer)
                )
                    continue;
                bindingReads.add(local);
                state.generationLocals.add(local);
                grew = true;
            }
    }
    const bindingReport = (value: IrExpression): boolean =>
        value.kind === "assign" &&
        value.target.kind === "property" &&
        libraryName(value.target.object.type) === "DOMStringMap" &&
        readsBinding(value.value);
    /**
     * What stays of a value only generation holds (a declaration's
     * initializer, a later write's value, one a function returns): the
     * operation the run still performs (a native set's build), or the
     * program calls making it, for what else they do.
     */
    const performed = (value: IrExpression): readonly IrExpression[] => {
        const operation = value.kind === "await" ? value.value : value;
        return operation.kind === "call" &&
            state.preparedCalls.has(operation) &&
            !state.generated.has(operation)
            ? [value]
            : generationCalls(state, value);
    };
    const performedAlone = (value: IrExpression): IrStatement[] =>
        performed(value).map((each) => ({ kind: "expression", value: each }));
    const consumed = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "local" && state.generationLocals.has(read.local);
    };
    const parameters = new Set(
        state.program.functions.flatMap((fn) =>
            fn.parameters.map(({ local }) => local),
        ),
    );
    // A document or a saved `Math.random` is generation's too: no stand-in.
    const held = (value: IrExpression): boolean =>
        value.kind === "local" &&
        consumed(value) &&
        heldByGeneration(state.values.get(value.local));
    const { carried: carriedValuesOfRun, stored } = carriedByRun(state);
    // The run keeps a local it stores, one object wherever it is.
    const holding = new Set(parameters);
    const atGeneration = readAtGeneration(state, state.generated);
    // A program call in it runs still, with what it stores.
    const run = walker((each) => {
        atGeneration.delete(each);
    });
    for (const each of [...atGeneration])
        if (programCallee(each)) run.expression(each);
    for (const each of stored) {
        const initializer =
            each.kind === "local" &&
            !atGeneration.has(each) &&
            held(each) &&
            !each.local.reassigned &&
            localInitializer(each.local);
        if (!initializer || each.kind !== "local") continue;
        holding.add(each.local);
        carriedValues(initializer, carriedValuesOfRun);
    }
    // What the reach recorded on an expression, for emission, stays on the
    // one rebuilt for it.
    const carry = (from: IrExpression, to: IrExpression): void => {
        const carried = <Recorded>(table: {
            get(key: IrExpression): Recorded | undefined;
            set(key: IrExpression, value: Recorded): unknown;
        }): void => {
            const recorded = table.get(from);
            if (recorded !== undefined) table.set(to, recorded);
        };
        carried(state.prepared);
        carried(state.preparedCalls);
        carried(state.heldResults);
        carried(state.runtimeMeshes);
        carried(state.storeSpellings);
        carried(state.taskTextures);
        carried(state.taskTargets);
        carried(state.pickInputs);
        carried(state.keyedStores);
        carried(state.uboRestores);
        carried(state.transmissionStores);
        for (const marked of [
            carriedValuesOfRun,
            state.generated,
            state.generationAssigns,
            state.generationResults,
            state.generationHolders,
        ])
            if (marked.has(from)) marked.add(to);
    };
    declareGenerationCalls(state, carriedValuesOfRun, carry);
    // A prepared spelling names what a constant stands for.
    const spelled = (each: IrArgument): IrArgument =>
        consumed(each.value)
            ? {
                  ...each,
                  value: {
                      node: each.value.node,
                      type: state.checker.getNumberType(),
                      kind: "constant",
                      value: 0,
                  },
              }
            : each;
    /**
     * What the run carries in the place of `value`, one only generation
     * holds: a parameter holds the stand-in it was passed, if any, and a
     * local the run stores its own (`holding`).
     */
    const carriedStandIn = (value: IrExpression): IrExpression | undefined => {
        if (!carriedValuesOfRun.has(value)) return undefined;
        const standIn = heldStandIn(state, value.node);
        if (value.kind === "local")
            return held(value) &&
                (value.local.reassigned || !holding.has(value.local)) &&
                !stored.has(value)
                ? standIn
                : undefined;
        const made =
            state.generationResults.has(calledOf(value)) &&
            !generationCallee(state, value);
        if (
            !made &&
            !(
                (value.kind === "property" || value.kind === "element") &&
                readsHeld(value.object) &&
                heldByGeneration(runtimeValue(state, value))
            )
        )
            return undefined;
        const performs = performed(value).map((each) => {
            carriedValuesOfRun.delete(each);
            return erasing.expression(each);
        });
        return performs.length === 0
            ? standIn
            : {
                  ...standIn,
                  kind: "sequence",
                  expressions: [...performs, standIn],
              };
    };
    const readsHeld = (owner: IrExpression): boolean => {
        const read = unview(owner);
        return (
            consumed(read) ||
            state.generationResults.has(calledOf(read)) ||
            ((read.kind === "property" || read.kind === "element") &&
                readsHeld(read.object))
        );
    };
    const standIn = (value: IrExpression): IrExpression | undefined => {
        const carried = carriedStandIn(value);
        if (carried) return carried;
        if (value.kind !== "call" || !state.preparedCalls.has(value))
            return undefined;
        const args = value.arguments.map(spelled);
        if (args.every((each, index) => each === value.arguments[index]))
            return undefined;
        const rebuilt: IrExpression = { ...value, arguments: args };
        carry(value, rebuilt);
        return erasing.expression(rebuilt);
    };
    const erasing = rewriter(standIn, carry);
    for (const fn of state.program.functions)
        rewriteBlocks(fn.body, (each) => {
            if (each.kind === "expression") {
                if (state.generated.has(each.value))
                    return performedAlone(each.value);
                if (bindingReport(each.value)) return null;
                // A mark stores the arrays its material holds again
                // first (`materialArrayRestores`).
                const restores = state.uboRestores.get(each.value);
                if (restores && restores.length > 0) {
                    state.restoredMarks.add(each.value);
                    return [
                        ...restores.map((value): IrStatement => ({
                            kind: "expression",
                            value,
                        })),
                        each,
                    ];
                }
                if (
                    each.value.kind === "assign" &&
                    state.generationAssigns.has(each.value)
                )
                    return performedAlone(each.value.value);
                const transmission = state.transmissionStores.get(each.value);
                return transmission
                    ? { kind: "expression", value: transmission }
                    : undefined;
            }
            // What a function returns for generation alone runs before.
            if (
                each.kind === "return" &&
                each.value !== undefined &&
                state.generationResults.has(calledOf(each.value)) &&
                !generationCallee(state, each.value)
            )
                return [
                    ...performedAlone(each.value),
                    {
                        kind: "return",
                        value: heldStandIn(state, each.value.node),
                    },
                ];
            if (
                each.kind === "return" &&
                each.value !== undefined &&
                state.generated.has(each.value)
            )
                return state.checker.isTypeAssignableTo(
                    each.value.type,
                    state.checker.getBooleanType(),
                )
                    ? {
                          kind: "return",
                          value: {
                              kind: "constant",
                              value: false,
                              node: each.value.node,
                              type: each.value.type,
                          },
                      }
                    : { kind: "return" };
            if (each.kind === "loop" && state.unrolled.has(each)) return null;
            if (
                each.kind === "if" &&
                state.reachSettledTests.has(each) &&
                state.testOutcomes.get(each)?.size === 1
            ) {
                const branch = state.reachSettledTests.get(each)
                    ? each.then
                    : each.otherwise;
                return branch ? { kind: "block", body: branch } : null;
            }
            if (each.kind === "declare") {
                // A local only generation reads, its initializer an
                // operation the run performs still (a native set's
                // build): the operation stays, as a statement.
                if (holding.has(each.local))
                    return each.initializer &&
                        state.generationResults.has(
                            calledOf(each.initializer),
                        ) &&
                        !generationCallee(state, each.initializer)
                        ? [
                              ...performedAlone(each.initializer),
                              {
                                  ...each,
                                  initializer: heldStandIn(
                                      state,
                                      each.initializer.node,
                                  ),
                              },
                          ]
                        : undefined;
                if (state.generationLocals.has(each.local))
                    return each.initializer
                        ? performedAlone(each.initializer)
                        : null;
            }
            return undefined;
        });
    // A prepared call reading a consumed local, wherever it stands (a
    // statement, an initializer, an assignment's value, a case split's
    // arm), takes its stand-in.
    for (const fn of state.program.functions) erasing.rewriteOf(fn);
    // A mark other than a statement stores the arrays its material
    // holds again nowhere.
    for (const [mark, restores] of state.uboRestores)
        if (restores.length > 0 && !state.restoredMarks.has(mark))
            refuse(
                mark.node,
                "markMaterialUboDirty other than a statement, where its material holds an array the program may change, is not reached yet.",
            );
    // A closure captures an erased local no more.
    for (const fn of state.program.functions) {
        const kept = fn.captures.filter(
            (local) => holding.has(local) || !state.generationLocals.has(local),
        );
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
    refuseGenerationReads(state, holding);
    dropEmptiedCalls(state, carry);
    for (const fn of state.program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "assign" &&
                value.target.kind === "local" &&
                state.generationLocals.has(value.target.local) &&
                !state.generationAssigns.has(value)
            )
                refusalUnit(
                    value.node,
                    () =>
                        refuse(
                            value.node,
                            "A local only generation holds is written at run time.",
                        ),
                    () => undefined,
                );
            // An object literal cast to an engine object (a Texture2D of
            // GPU parts) is no engine object the run could unbox.
            if (
                value.kind === "view" &&
                engineHandleKind(value.type) !== undefined &&
                (unview(value).kind === "object" ||
                    unview(value).kind === "object-members") &&
                !(
                    engineHandleKind(value.type) === "texture" &&
                    (texture2DParts(objectFields(value) ?? new Map()) ||
                        renderTargetColorWrap(value) !== undefined)
                )
            )
                refusalUnit(
                    value.node,
                    () =>
                        refuse(
                            value.node,
                            `An object literal cast to a ${engineHandleKind(value.type)} is not reached yet: the IR does not build an engine object from its parts.`,
                        ),
                    () => undefined,
                );
        });
    if (
        !state.sceneManifest.reachedNodeParticles.steps.some(
            (step) => step.op === "random",
        )
    )
        return;
    const absorbed = absorbedFunctions(state.program, [
        ...state.prepared.keys(),
        ...state.consumedOptions,
    ]);
    for (const fn of state.program.functions)
        if (!absorbed.has(fn))
            walkFunction(fn, (value) => {
                if (
                    value.kind === "call" &&
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Math.random"
                )
                    refuse(
                        value.node,
                        "A Math.random read at run time, after a node-particle bake's seed replaced it at generation, is not reached.",
                    );
            });
}

/**
 * `record[key] = value` in run order, on a record a local never
 * reassigned holds, at a key generation knows: the record has the key
 * from there, unless the store is in a `try` with a handler, where a
 * throw may leave it unset. At any other key, its names are open.
 */
function recordEntry(
    state: ReachState,
    target: IrPlace & { kind: "element" },
    stored: Reached | undefined,
): void {
    const object = unview(target.object);
    const owner =
        object.kind === "local" && !object.local.reassigned
            ? state.values.get(object.local)
            : undefined;
    const entries =
        owner?.kind === "record"
            ? state.recordEntries.get(owner.fields)
            : undefined;
    if (!entries) return;
    const key = generationValue(target.index);
    if (typeof key !== "string") {
        entries.open = true;
        return;
    }
    if (state.handledTries > 0 && !entries.fields.has(key))
        entries.unset.add(key);
    else if (state.handledTries === 0) entries.unset.delete(key);
    entries.fields.set(
        key,
        state.handledTries > 0 &&
            entries.fields.has(key) &&
            !sameReached(entries.fields.get(key), stored)
            ? undefined
            : stored,
    );
}

/**
 * A local's truthiness the reach settles: one bound to a node-particle
 * set, its systems or one of them, which a build made, or to a record
 * an object literal made; one holding a CSG solid on this path, which
 * only generation writes (`generationLocals`) (`settledTest`).
 */
function madeTruthiness(
    state: ReachState,
    local: IrLocal,
): boolean | undefined {
    const solid = state.values.get(local)?.kind;
    if (solid === "csg-solid" || solid === "csg2-solid") return true;
    const reached = local.reassigned ? undefined : state.values.get(local);
    return reached?.kind === "particle-set" ||
        reached?.kind === "particle-systems" ||
        reached?.kind === "particle-system" ||
        reached?.kind === "record"
        ? true
        : undefined;
}

/** The frozen system a `<system>.buffer` read, or a local holding one, names. */
function particleBufferOwner(
    state: ReachState,
    buffer: IrExpression,
): { set: number; system: number } | undefined {
    const reached = boundValue(state, buffer);
    return reached?.kind === "particle-buffer"
        ? { set: reached.set, system: reached.system }
        : undefined;
}

/**
 * `if (system.buffer.alive <op> <n>) throw new Error(...)`: the bake's
 * live-count check (`recordParticleAliveGuard`); the statement runs
 * nothing at run time.
 */
function particleAliveGuard(
    state: ReachState,
    each: IrStatement & { kind: "if" },
): boolean {
    const test = unview(each.test);
    const alive = test.kind === "binary" ? unview(test.left) : undefined;
    const owner =
        alive?.kind === "property" && alive.name === "alive"
            ? particleBufferOwner(state, alive.object)
            : undefined;
    if (
        test.kind !== "binary" ||
        !owner ||
        !particleAliveGuardApplies(state.particleBake, owner)
    )
        return false;
    if (test.operator !== "===" && test.operator !== "!==")
        return refuse(each.test.node, PARTICLE_ALIVE_GUARD.operator);
    const value = generationValue(test.right);
    if (typeof value !== "number")
        return refuse(test.right.node, PARTICLE_ALIVE_GUARD.value);
    const [only, ...rest] = each.then.statements;
    const thrown = only?.kind === "throw" ? unview(only.value) : undefined;
    if (
        rest.length > 0 ||
        thrown?.kind !== "new-intrinsic" ||
        thrown.name !== "Error"
    )
        return refuse(each.test.node, PARTICLE_ALIVE_GUARD.throws);
    if (each.otherwise)
        return refuse(each.test.node, PARTICLE_ALIVE_GUARD.otherwise);
    recordParticleAliveGuard(state.particleBake, owner, test.operator, value);
    return true;
}

/**
 * The case a `switch` runs from where the current path settles it: its
 * discriminant and every case test generation knows (`withPathValues`),
 * and the only jumps in its cases an unlabeled `break` among a case's
 * own statements; the first case strictly equal, else `default`.
 * Undefined otherwise.
 */
function settledCase(
    each: IrStatement & { kind: "switch" },
): number | undefined {
    const known = generationValue(each.discriminant);
    if (known === UNKNOWN_AT_GENERATION) return undefined;
    let jumps = 0;
    let trailing = 0;
    for (const { body } of each.cases) {
        walker(
            () => undefined,
            (statement) => {
                if (statement.kind === "break" || statement.kind === "continue")
                    jumps++;
            },
        ).block(body);
        trailing += body.statements.filter(
            (inner) => inner.kind === "break" && !inner.label,
        ).length;
    }
    if (jumps !== trailing) return undefined;
    let fallback: number | undefined;
    for (const [index, { test }] of each.cases.entries()) {
        if (!test) {
            fallback = index;
            continue;
        }
        const value = generationValue(test);
        if (value === UNKNOWN_AT_GENERATION) return undefined;
        if (value === known) return index;
    }
    return fallback;
}

/** Records the branch a path takes at an `if`: one several take stays the run's. */
function testOutcome(
    state: ReachState,
    test: IrStatement,
    ...taken: readonly boolean[]
): void {
    const outcomes = state.testOutcomes.get(test) ?? new Set();
    for (const each of taken) outcomes.add(each);
    state.testOutcomes.set(test, outcomes);
}

/** A statement in run order; a `return`'s value is what it returns. */
function statement(
    state: ReachState,
    each: IrStatement,
): { returned: Reached | undefined } | undefined {
    if (each.kind === "if" && particleAliveGuard(state, each)) {
        state.reachSettledTests.set(each, false);
        testOutcome(state, each, false);
        return undefined;
    }
    const taken =
        each.kind === "if"
            ? settledTest(each.test, state.accessorReads, (local) =>
                  madeTruthiness(state, local),
              )
            : undefined;
    // A test only what the reach made settles: the run never takes the
    // other branch, which emission drops (`eraseGenerated`).
    if (
        each.kind === "if" &&
        taken !== undefined &&
        settledTest(each.test, state.accessorReads) === undefined
    )
        state.reachSettledTests.set(each, taken);
    if (taken !== undefined) testOutcome(state, each, taken);
    if (each.kind === "expression") expression(state, each.value);
    else if (each.kind === "declare") {
        const reached = each.initializer && expression(state, each.initializer);
        if (reached) state.values.set(each.local, reached);
        if (!state.randomOverridden && randomRead(state, each.initializer))
            state.builtinRandomLocals.add(each.local);
        if (
            (each.initializer &&
                (isDecodedDocument(each.initializer) ||
                    isDocumentPart(each.initializer))) ||
            heldByGeneration(reached)
        )
            state.generationLocals.add(each.local);
    } else if (each.kind === "block")
        // A block runs its statements once, in order.
        for (const inner of each.body.statements) {
            const result = statement(state, inner);
            if (result) return result;
        }
    else if (each.kind === "loop" && unrollable(each)) unroll(state, each);
    else if (each.kind === "return")
        return { returned: each.value && expression(state, each.value) };
    // A `try` runs its block in order, then its finalizer, a `return`
    // of the block included; its handler runs only when something
    // throws, which run order does not walk: out of run order, where
    // it stands.
    else if (each.kind === "try") {
        let result: { returned: Reached | undefined } | undefined;
        if (each.handler) state.handledTries++;
        const leftByThrow =
            each.handler !== undefined &&
            mayFallThrough(each.handler) &&
            each.body.statements.some(containsThrow);
        if (leftByThrow) state.built.leftByThrow++;
        try {
            for (const inner of each.body.statements) {
                result = statement(state, inner);
                if (result) break;
            }
        } finally {
            if (each.handler) state.handledTries--;
            if (leftByThrow) state.built.leftByThrow--;
        }
        const handler = each.handler;
        if (handler)
            inPlace(state, handler, () => reachUnordered(state, handler));
        if (handler) openReturns(state, handler);
        for (const inner of each.finalizer?.statements ?? []) {
            const finished = statement(state, inner);
            if (finished) return finished;
        }
        return result;
    } else if (each.kind === "switch" && settledCase(each) !== undefined) {
        // A switch the current path settles: the matched case's
        // statements and the ones it falls through to run in order, as
        // a block, to its `break`.
        for (const block of each.cases
            .slice(settledCase(each))
            .map((each) => each.body))
            for (const inner of block.statements) {
                if (inner.kind === "break") return undefined;
                const result = statement(state, inner);
                if (result) return result;
            }
    } else if (each.kind === "if" && taken !== undefined) {
        // A test the current path settles (a followed call's argument,
        // a loop's element, `withPathValues`): its branch runs in order,
        // as a block; the other does not run on this path.
        const branch = taken ? each.then : each.otherwise;
        for (const inner of branch?.statements ?? []) {
            const result = statement(state, inner);
            if (result) return result;
        }
    } else if (each.kind === "if" && state.workerDispatch) {
        // A worker's message listener dispatching on the message, which
        // only the run knows: each branch handles the messages it
        // tests for, in order, one message at a time.
        for (const branch of [each.then, each.otherwise])
            for (const inner of branch?.statements ?? []) {
                const result = statement(state, inner);
                if (result) break;
            }
    } else if (
        each.kind === "if" &&
        each.otherwise === undefined &&
        each.then.statements.at(-1)?.kind === "return" &&
        state.unorderedDepth === 0 &&
        needsRunOrder(state, each.then)
    ) {
        // An early-returning dispatch branch (e.g. selecting a scene mode from
        // URLSearchParams): the branch runs at most once in run order, mutually
        // exclusive with the fallthrough statements that follow it.
        expression(state, each.test);
        const savedValues = new Map(state.values);
        const savedRegistered = state.registered;
        const savedStarted = state.started;
        const savedScenes = state.scenes.map((scene) => ({
            scene,
            camera: scene.camera,
        }));
        onPaths(state, true, () => {
            for (const inner of each.then.statements) {
                const result = statement(state, inner);
                if (!result) continue;
                state.openReturns.push({ at: inner, ...result });
                break;
            }
        });
        state.values.clear();
        for (const [k, v] of savedValues) state.values.set(k, v);
        state.registered = savedRegistered;
        state.started = savedStarted;
        for (const saved of savedScenes) {
            if (saved.camera !== undefined) saved.scene.camera = saved.camera;
            else delete saved.scene.camera;
        }
    } else if (
        !(each.kind === "loop" && iterate(state, each)) &&
        !(each.kind === "for-of" && iterateEach(state, each))
    ) {
        // A loop run order reaches here runs here, once on this one path.
        if (each.kind === "for-of" && state.severalPaths === 0)
            state.definiteLoops.add(each.local);
        const block = { statements: [each] };
        inPlace(state, block, () => reachUnordered(state, block));
        openReturns(state, block);
    }
    return undefined;
}

/** Records what each `return` of a block returns that only the run knows it reaches. */
function openReturns(state: ReachState, block: IrBlock): void {
    walker(
        () => undefined,
        (at) => {
            if (at.kind === "return")
                state.openReturns.push({
                    at,
                    returned: runtimeValue(state, at.value),
                });
        },
    ).block(block);
}

/**
 * A function's body in run order; what its last statement, a `return`,
 * returns. Where the run may return before it (`openReturns`), both hold
 * the same of what only generation holds, or it refuses.
 */
export function body(state: ReachState, fn: IrFunction): Reached | undefined {
    const outer = state.openReturns;
    state.openReturns = [];
    try {
        const last = lastReturned(state, fn);
        for (const { at, returned } of state.openReturns)
            if (holdsGeneration(last) && !sameGeneration(returned, last))
                refuse(
                    at.kind === "return" && at.value
                        ? at.value.node
                        : fn.declaration,
                    "A function returning one of several values only generation holds, which the run chooses, is not reached yet.",
                );
        return last;
    } finally {
        state.openReturns = outer;
    }
}

function lastReturned(state: ReachState, fn: IrFunction): Reached | undefined {
    const statements = fn.body.statements;
    for (const [index, each] of statements.entries()) {
        const result = refusalUnit(
            statementUnit(each),
            () => statement(state, each),
            () => undefined,
        );
        if (!result) continue;
        if (index !== statements.length - 1)
            reachUnordered(state, { statements: statements.slice(index + 1) });
        return result.returned;
    }
    return undefined;
}

/**
 * A function called once in run order, walked at its call: each
 * parameter bound to what its argument reached (`passed`, `args`). A
 * defaulted one whose argument is absent, or undefined at generation,
 * binds what its initializer reaches, walked there as JavaScript runs
 * it; where generation does not know whether the argument is undefined
 * (no engine object reached, which never is), the initializer runs at
 * a time it does not know. A rest parameter's list is the run's: its
 * arguments were reached at the call. A parameter the body never
 * reassigns, whose argument is a primitive generation knows, has that
 * value on this path (`withPathValues`).
 */
function follow(
    state: ReachState,
    fn: IrFunction,
    passed: readonly IrExpression[],
    args: readonly (Reached | undefined)[],
    site: ts.Node,
): Reached | undefined {
    if (state.following.has(fn))
        return refuse(
            site,
            "A recursive function running engine operations is not reached yet.",
        );
    const onPath = new Map<IrLocal, GenerationValue>();
    const literals = new Map<IrLocal, IrExpression>();
    for (const [index, parameter] of fn.parameters.entries()) {
        const argument = passed[index];
        let reached = parameter.rest ? undefined : args[index];
        const known = argument && generationValue(argument);
        if (parameter.initializer && !reached) {
            if (known === undefined)
                reached = expression(state, parameter.initializer);
            else if (known === UNKNOWN_AT_GENERATION)
                reachUnordered(state, parameter.initializer);
        }
        bindParameter(state, parameter.local, reached);
        // A defaulted parameter whose argument is absent or undefined
        // holds its initializer on this path; an absent argument's
        // other parameter is undefined.
        const initializer =
            parameter.initializer &&
            !parameter.local.reassigned &&
            (argument === undefined || known === undefined)
                ? parameter.initializer
                : undefined;
        const initial = initializer && generationValue(initializer);
        if (initializer)
            if (
                initial !== UNKNOWN_AT_GENERATION &&
                (initial === null || typeof initial !== "object")
            )
                onPath.set(parameter.local, initial);
            else literals.set(parameter.local, initializer);
        else if (
            !parameter.rest &&
            !parameter.initializer &&
            !parameter.local.reassigned &&
            known !== UNKNOWN_AT_GENERATION &&
            (known === null || typeof known !== "object")
        )
            onPath.set(parameter.local, known);
        // Any other argument is the literal generation reads the
        // parameter at where no read changes it (`literalOf`).
        else if (argument && !parameter.rest)
            literals.set(parameter.local, argument);
    }
    state.following.add(fn);
    state.followed.add(fn);
    const outer = state.workerDispatch;
    state.workerDispatch = fn === state.workerListener;
    try {
        const repeated = (state.callSites.get(fn)?.length ?? 0) > 1;
        const walk = () =>
            withPathValues(onPath, () => body(state, fn), literals);
        return onPaths(state, repeated, () =>
            repeated ? inWalk(state, walk) : walk(),
        );
    } finally {
        state.following.delete(fn);
        state.workerDispatch = outer;
    }
}

/**
 * An operation's callbacks, wherever the operation runs: each the
 * function its argument is (`callbackFunction`), which the engine calls
 * later (each frame, at a scene's disposal), walked out of order and
 * marked for emission.
 */
function reachCallbacks(
    state: ReachState,
    name: string,
    call: IrExpression,
    operation: EngineOperation,
): void {
    for (const [index, parameter] of operation.parameters.entries()) {
        if (
            parameter.kind === "predicate-bag" ||
            parameter.kind === "callback-bag" ||
            (parameter.kind === "bag" && parameter.callbacks)
        ) {
            const bag = argument(call, index);
            // An absent bag passes undefined (a function value's call
            // of the operation spells each parameter it leaves).
            if (bag && generationValue(bag) !== undefined)
                reachBag(state, name, bag, parameter);
            continue;
        }
        if (
            parameter.kind !== "frame-callback" &&
            parameter.kind !== "callback" &&
            parameter.kind !== "event-callback"
        )
            continue;
        const callback = argument(call, index);
        const fn = callback && callbackFunction(callback);
        // The detach function an engine operation returns, natively a callback.
        if (!fn && callback && detachCall(callback)) continue;
        if (!fn) {
            // In an application realm, every running function is walked by
            // engineReach and the native callback wrappers accept any
            // runtime bbl::ir::Value function.
            if (callback && state.facts.realm) continue;
            refuse(
                callback?.node ?? call.node,
                `${name}'s callback is reached as a function literal or a local declared with one only.`,
            );
        }
        state.callbacks.add(fn);
        reachUnorderedFunction(state, fn);
    }
}

/**
 * An options bag of callbacks: an object literal of its members, each
 * walked as `reachCallbacks` walks one. A predicate's (`predicate-bag`)
 * declares no parameter, or the pointer event one of its `eventMembers`
 * is called with, which it only reads (`eventParameterUse`); another's
 * (`callback-bag`) at most the one its member's `argument` spells. An
 * options bag's (`bag`) are its `callbacks` members, its others
 * spelled as they are.
 */
function reachBag(
    state: ReachState,
    name: string,
    bag: IrExpression,
    parameter: EngineArgument & {
        kind: "predicate-bag" | "callback-bag" | "bag";
    },
): void {
    const fields =
        objectFields(bag) ??
        refuse(
            bag.node,
            `${name}'s options are reached as an object literal only.`,
        );
    for (const [member, value] of fields) {
        const members =
            parameter.kind === "callback-bag"
                ? parameter.members
                : parameter.kind === "bag"
                  ? (parameter.callbacks ?? [])
                  : undefined;
        const callback = members?.find((each) => each.name === member);
        if (parameter.kind === "bag") {
            if (!callback) continue;
        } else if (
            parameter.kind === "predicate-bag" &&
            parameter.booleanMembers?.includes(member)
        ) {
            continue;
        } else if (
            parameter.kind === "predicate-bag"
                ? !parameter.members.includes(member)
                : !callback
        )
            refuse(value.node, parameter.refusal);
        const fn =
            callbackFunction(value) ??
            refuse(
                value.node,
                `${name}'s ${member} is reached as a function literal or a local declared with one only.`,
            );
        if (parameter.kind !== "predicate-bag") {
            if (fn.parameters.length > (callback?.argument ? 1 : 0))
                refuse(
                    value.node,
                    `${name}'s ${member} declares more parameters than the runtime passes it.`,
                );
            state.callbacks.add(fn);
            reachUnorderedFunction(state, fn);
            continue;
        }
        const reads =
            fn.parameters.length === 1 &&
            parameter.eventMembers.includes(member)
                ? eventParameterUse(fn, state.program)
                : undefined;
        if (fn.parameters.length > 0 && (!reads || reads.methods.length > 0))
            refuse(value.node, eventReaderRefusal(`${name}'s ${member}`));
        state.callbacks.add(fn);
        reachUnorderedFunction(state, fn);
    }
}

/**
 * A call out of run order of a program function: its arguments bind
 * its parameters (`reachUnorderedFunction`), and what it returns is
 * what its one `return` reached at run time (`runtimeValue`), the same
 * construction profile whichever call returns it.
 */
function bindAtRunTime(
    state: ReachState,
    call: IrExpression,
    fn: IrFunction,
    args: readonly (Reached | undefined)[],
): Reached | undefined {
    const sites = state.bindings.get(fn) ?? [];
    sites.push([...args]);
    state.bindings.set(fn, sites);
    return returnedBy(state, call, runtimeReturn(state, fn));
}

/**
 * The engine objects a value may be at run time: what the run holds
 * (`runtimeValue`: a method's return the walk does not follow), else
 * each arm of a conditional, each value the program gives a literal's
 * field a store may change (`literalFieldValues`), each value a program
 * function running no engine operation returns, each a local's initializer
 * may be, each value pushed on the array an element is read of, or a
 * parameter's (`passedValues`).
 */
function valueChoices(
    state: ReachState,
    value: IrExpression,
    seen = new Set<IrFunction | IrLocal | IrExpression | StoredValues>(),
): (Reached | undefined)[] {
    const known = runtimeValue(state, value);
    if (known) return [known];
    const read = unview(value);
    if (read.kind === "conditional")
        return [
            ...valueChoices(state, read.then, seen),
            ...valueChoices(state, read.otherwise, seen),
        ];
    if (read.kind === "property") {
        // A store of the field reading it adds nothing.
        if (seen.has(read)) return [];
        seen.add(read);
        const field = literalFieldValues(state.program, read.object, read.name);
        if (field && field.stored.values.length > 0) {
            // What the stores of a name give is one set, whoever reads it.
            const stored = seen.has(field.stored) ? [] : field.stored.values;
            seen.add(field.stored);
            return [field.made, ...stored].flatMap((each) =>
                each ? valueChoices(state, each, seen) : [undefined],
            );
        }
    }
    if (
        read.kind === "local" &&
        !read.local.reassigned &&
        !seen.has(read.local)
    ) {
        const initializer = localInitializer(read.local);
        if (initializer) {
            seen.add(read.local);
            return valueChoices(state, initializer, seen);
        }
        // A local taking each element of a list a `map` of a function
        // literal made, every read of the list reading it: each value
        // the function returns.
        const list = iteratedList(read.local);
        const held = list && unview(list);
        const listLocal =
            held?.kind === "local" && !held.local.reassigned
                ? held.local
                : undefined;
        const made = listLocal && localInitializer(listLocal);
        const mapped = made && unview(made);
        const [callback] =
            mapped?.kind === "call" &&
            mapped.callee.kind === "intrinsic" &&
            mapped.callee.name === "Array.prototype.map"
                ? mapped.arguments
                : [];
        const mapper =
            callback && !callback.spread ? unview(callback.value) : undefined;
        if (
            mapper?.kind === "closure" &&
            listLocal &&
            listReadsOnly(
                state,
                listLocal,
                (each) => {
                    const receiver =
                        each.kind === "call" &&
                        each.callee.kind === "intrinsic" &&
                        LIST_READS.has(each.callee.name) &&
                        each.callee.receiver
                            ? unview(each.callee.receiver)
                            : undefined;
                    return (
                        receiver?.kind === "local" &&
                        receiver.local === listLocal
                    );
                },
                new Set(),
            )
        ) {
            seen.add(read.local);
            return returnedValues(mapper.function).flatMap((each) =>
                valueChoices(state, each, seen),
            );
        }
    }
    // An element of a list only pushes grow: what each push pushed,
    // on every walk that reached it.
    const list = read.kind === "element" ? unview(read.object) : undefined;
    const sites =
        list?.kind === "local" ? pushSites(state, list.local) : undefined;
    if (sites && sites.length > 0)
        return sites.flatMap(
            (site) => state.pushedValues.get(site) ?? [undefined],
        );
    const called = programCallee(read);
    if (
        called &&
        !called.async &&
        !called.generator &&
        !seen.has(called) &&
        !state.engineFunctions.running.has(called)
    ) {
        seen.add(called);
        return returnedValues(called).flatMap((each) =>
            valueChoices(state, each, seen),
        );
    }
    return passedValues(state, value);
}

/**
 * A mesh the run chooses among scene meshes (`valueChoices`), each one
 * the reach knows; undefined otherwise.
 */
function chosenMesh(
    state: ReachState,
    value: IrExpression,
): Reached | undefined {
    const meshes = valueChoices(state, value).map((each) =>
        each?.kind === "mesh" ? each.sceneMeshIndex : undefined,
    );
    return meshes.length > 0 &&
        meshes.every((each): each is number => each !== undefined)
        ? { kind: "runtime-mesh", meshes: [...new Set(meshes)] }
        : undefined;
}

/** What a program function's one `return` reached at run time (`runtimeValue`). */
function runtimeReturn(state: ReachState, fn: IrFunction): Reached | undefined {
    if (state.returning.has(fn)) return undefined;
    const returned = soleReturn(fn);
    if (!returned) return undefined;
    state.returning.add(fn);
    const sites = state.bindings.get(fn);
    const saved: Array<[IrLocal, Reached | undefined]> = [];
    if (sites && sites.length > 0) {
        for (const [index, parameter] of fn.parameters.entries()) {
            const joined = parameter.rest
                ? undefined
                : joinedArgument(sites.map((site) => site[index]));
            if (joined) {
                saved.push([
                    parameter.local,
                    state.values.get(parameter.local),
                ]);
                state.values.set(parameter.local, joined);
            }
        }
    }
    try {
        return runtimeValue(state, returned);
    } finally {
        for (const [local, prev] of saved) {
            if (prev === undefined) state.values.delete(local);
            else state.values.set(local, prev);
        }
        state.returning.delete(fn);
    }
}

/**
 * What every call site passes a parameter, joined: the one value they
 * all pass, or a texture of the one storage they all pass one of, its
 * own source no longer known; undefined otherwise.
 */
function joinedArgument(
    passed: readonly (Reached | undefined)[],
): Reached | undefined {
    const [first] = passed;
    if (!first) return undefined;
    if (passed.every((each) => each === first)) return first;
    if (
        first.kind === "engine" &&
        passed.every(
            (each) =>
                each?.kind === "engine" &&
                (each.samples ?? 4) === (first.samples ?? 4),
        )
    )
        return { kind: "engine", samples: first.samples ?? 4 };
    return first.kind === "texture" &&
        passed.every(
            (each) =>
                each?.kind === "texture" && each.storage === first.storage,
        )
        ? { kind: "texture", storage: first.storage }
        : undefined;
}

/**
 * A function walked out of run order, once: each parameter but a rest
 * one bound to what every call site passes it, joined
 * (`joinedArgument`); its initializers run at a time generation does
 * not know.
 */
function reachUnorderedFunction(state: ReachState, fn: IrFunction): void {
    if (state.unordered.has(fn)) return;
    state.unordered.add(fn);
    state.walkedFunctions.push(fn);
    try {
        const sites = state.bindings.get(fn) ?? [];
        for (const [index, parameter] of fn.parameters.entries()) {
            const joined = parameter.rest
                ? undefined
                : joinedArgument(sites.map((site) => site[index]));
            bindParameter(state, parameter.local, joined);
            if (parameter.initializer)
                reachUnordered(state, parameter.initializer);
        }
        reachUnordered(state, fn.body);
    } finally {
        state.walkedFunctions.pop();
    }
}

/** The one instance a `this` is, its class's (`instances`). */
function thisInstance(
    state: ReachState,
    read: IrExpression,
): Reached | undefined {
    const owner = state.thisOwners.get(read);
    const fields = owner && state.instances.get(owner);
    return owner && fields && !state.severalInstances.has(owner)
        ? { kind: "instance", owner, fields }
        : undefined;
}

/**
 * What run order bound a value to, read without reaching anything: a
 * local's bound value, else its initializer's, else, for a `for...of`
 * binding, an element of its iterable's (`elementOf`); a member of those.
 */
function boundValue(
    state: ReachState,
    value: IrExpression,
): Reached | undefined {
    const read = unview(value);
    if (read.kind === "property")
        return propertyMember(state, boundValue(state, read.object), read);
    if (read.kind === "element")
        return elementOf(boundValue(state, read.object));
    if (read.kind === "this") return thisInstance(state, read);
    if (read.kind !== "local") return undefined;
    if (state.values.has(read.local) || read.local.reassigned)
        return bound(state, read.local);
    const initializer = localInitializer(read.local);
    if (initializer) return boundValue(state, initializer);
    const iterated = loopIterable(read.local);
    return iterated && elementOf(boundValue(state, iterated));
}

/** Whether a value is a native set (`withNodeParticleEmitterProvider`). */
function nativeParticleSet(
    state: ReachState,
    value: IrExpression | undefined,
): boolean {
    const set = value && boundValue(state, value);
    return (
        set?.kind === "particle-set" &&
        state.sceneManifest.reachedNodeParticles.sets[set.set]?.native === true
    );
}

/** Whether a call runs where an `if` the reach walks in place stands, in no loop: at most once. */
function runsOnceInPlace(state: ReachState, call: IrExpression): boolean {
    if (
        !runsInPlace(
            state,
            call,
            (block) =>
                block.statements.length === 1 &&
                block.statements[0]!.kind === "if",
        )
    )
        return false;
    if (!state.loopedCalls) {
        const looped = new Set<IrExpression>();
        const collect = walker((value) => {
            if (value.kind === "call") looped.add(value);
        });
        for (const fn of state.program.functions)
            walkFunction(
                fn,
                () => undefined,
                (statement) => {
                    if (
                        statement.kind === "loop" ||
                        statement.kind === "for-of" ||
                        statement.kind === "for-in"
                    )
                        collect.block({ statements: [statement] });
                },
            );
        state.loopedCalls = looped;
    }
    return !state.loopedCalls.has(call);
}

/** Whether a value is a system of a native set (`withNodeParticleEmitterProvider`). */
function nativeParticleSystem(
    state: ReachState,
    value: IrExpression | undefined,
): boolean {
    const system = value && boundValue(state, value);
    return (
        system?.kind === "particle-system" &&
        state.sceneManifest.reachedNodeParticles.sets[system.set]?.native ===
            true
    );
}

/** Names of the engine operations' table, each checked to be one. */
function operationNames(
    ...names: readonly (keyof typeof ENGINE_OPERATIONS)[]
): ReadonlySet<string> {
    return new Set(names);
}

/** The ordered operations on a volumetric fog, whose options a program function's call sites give. */
const VOLUMETRIC_FOG_MODIFIERS: ReadonlyMap<string, EngineOperation> = new Map(
    Object.entries<EngineOperation>(ENGINE_OPERATIONS).filter(
        ([, { ordered, parameters }]) => {
            const [first] = parameters;
            return (
                ordered &&
                first?.kind === "handle" &&
                first.handle === "volumetric-fog"
            );
        },
    ),
);

/** The setups of a scene, each reached once at its site: those of its volumetric fog are the modifiers but the tasks. */
const SCENE_SETUPS: ReadonlySet<string> = new Set([
    ...[...VOLUMETRIC_FOG_MODIFIERS].flatMap(([name, { result }]) =>
        result === "task" ? [] : [name],
    ),
    ...operationNames(
        "enableVolumetricFog",
        "createFogVolume",
        "enablePcfReceiverPlaneBias",
        "enableLinearStandardMaterials",
    ),
]);

/**
 * The frame-graph creations and attachments reached whole where they
 * run at most once in place (`runsOnceInPlace`), as the scene setups are.
 */
const RUN_ONCE_IN_PLACE: ReadonlySet<string> = new Set([
    ...SCENE_SETUPS,
    ...operationNames(
        "createGeometryRendererTask",
        "createSsaoTask",
        "createDepthPyramidTask",
        "createScreenSpaceReflectionTask",
        "createScreenSpaceReflectionCompositeTask",
        "createGenerateMipMapsTask",
        "createRenderTarget",
        "createRenderTargetTexture",
        "createSurfaceRenderTargetTexture",
        "createMipMappedRenderTarget",
        "enableScreenSpaceReflectionReducedResolution",
        "enablePbrSsao",
        "createCopyToTextureTask",
        "addTask",
        "addTaskAtStart",
    ),
]);

/** The operations a realm program's function reaches once at its site. */
const REALM_SITES = operationNames(
    "createEngine",
    "loadGltf",
    "setPbrSkybox",
    "setPbrUnlit",
    "setPbrEmissive",
    "createTexture2DFromPixels",
    "createTexture3DFromPixels",
    "createFogVolumeDensityTexture",
    "createFogVolumeNoiseData",
    "loadKtx2Texture2D",
    "loadTexture2D",
    "createRenderTarget",
    "createRenderTargetTexture",
    "createSurfaceRenderTargetTexture",
    "createMipMappedRenderTarget",
    "createRenderTask",
    "createGeometryRendererTask",
    "createEffectWrapper",
    "createUniformEffectWrapper",
    "createEffectRenderer",
    "getOrCreateSampler",
    "createCopyToTextureTask",
    "createDepthResolveTask",
    "createDepthPyramidTask",
    "createGenerateMipMapsTask",
    "createEffectRenderTask",
    "addTaskAfter",
    "addTaskBefore",
    "addMeshToTask",
    "splitLinearSceneTasks",
    "createMsaaResolveTask",
    "createVolumetricFogDustTask",
    "enableLightCookie",
    "enableThinInstanceGpuCulling",
    "enableCsmStaticCache",
    "loadEnvironment",
    "createVatBakeResults",
);

/**
 * How an engine operation reaches out of run order: `whole`, as in run
 * order, where it records nothing per call (`recordsNothingPerCall`, a
 * mesh's `addToScene`) or the same at every call (a caster list the
 * run builds); `profile` where a factory with a runtime
 * profile constructs (`constructAtRunTime`); undefined where it does
 * not reach there.
 */
function outOfOrderReach(
    state: ReachState,
    name: string,
    call: IrExpression,
    operation: EngineOperation,
): "whole" | "site" | "profile" | undefined {
    // A mesh added to a scene or removed from it records nothing, nor
    // does an entity of a glTF container whose entities are its root
    // alone (`gltfEntitiesSoleRoot`), or such a container, each one a
    // run-time choice may be (`containerOwners`), nor a node added or
    // removed (a scene node handle, a clone's, holds no light); a light joins or leaves the
    // scene's lights, which run order counts. A caster list the run
    // builds (a list, or a literal spreading one) makes its generator's
    // casters dynamic, at every call alike (`recordShadowTaskCasters`).
    const added = argument(call, 1);
    const runBuiltList = (list: IrExpression): boolean => {
        const read = unview(list);
        return (
            read.kind !== "array" ||
            read.elements.some((element) => element.spread)
        );
    };
    const entity = added && boundValue(state, added);
    // A mesh or a scene node handle, or a union of them (a scene node
    // handle, a clone's, holds no light).
    const addedKinds = added
        ? unionMembers(state.checker.getNonNullableType(added.type)).map(
              pinnedHandleKind,
          )
        : [];
    const addedNode =
        addedKinds.length > 0 && addedKinds.every(isSceneNodeHandle);
    const soleRoot = (asset: CompileAsset | undefined): boolean =>
        asset?.kind === "gltf" &&
        gltfEntitiesSoleRoot(state.gltf, call.node, asset) === true;
    // A container the program makes, whose entities only the run goes over,
    // or a loaded one of its root alone, or a choice of them.
    const wholeContainers = (value: IrExpression): boolean => {
        if (
            isOwnContainer(heldValue(value)) ||
            (!loadsContainers(state) &&
                mayBeOwnContainer(state, value, boundValue(state, value)))
        )
            return true;
        const kinds = unionMembers(value.type).map(engineHandleKind);
        if (
            !kinds.includes("asset") ||
            !kinds.every((kind) => kind === "asset" || kind === undefined)
        )
            return false;
        const owners = containerOwners(state, value, state.walk.boundValue);
        return (
            owners.length > 0 &&
            owners.every((each) => each.made || soleRoot(each.asset))
        );
    };
    // A lightmap a `scene.meshes` walk's every visit stamps records the
    // walk's selection, the same at every call (`foldedLightmapMeshWalk`).
    const walk =
        name === "setPbrLightmap" ? enclosingWalk(call.node) : undefined;
    // A scene the reach knows, registered at a time the run decides:
    // its topology, the same at every call; whether run order
    // registered a scene stays run order's (`registered`).
    const scene =
        name === "registerScene"
            ? sceneValue(boundValue(state, argument(call, 0) ?? call))
            : undefined;
    const first = argument(call, 0);
    const firstNonNull =
        first !== undefined
            ? state.checker.getNonNullableType(first.type)
            : undefined;
    const sceneTypedArgument =
        firstNonNull !== undefined &&
        (engineHandleKind(firstNonNull) === "scene" ||
            pinnedResourceValueKind(firstNonNull) === "frame-graph");
    // A sprite renderer retaining no clear colour records nothing a
    // call of its own adds (`recordPureSpriteVertex`).
    const options = argument(call, 1);
    if (
        scene !== undefined ||
        (name === "createSpriteRenderer" &&
            options !== undefined &&
            objectField(options, "clearValue") === undefined) ||
        recordsNothingPerCall(operation) ||
        name === "setMorphTargetWeights" ||
        // A runtime glTF load (from a Blob / ArrayBuffer) records no static asset per call.
        (name === "loadGltf" &&
            isRuntimeGltfSource(state.checker, argument(call, 1))) ||
        // A texture load the run selects among packaged files records
        // the same candidates at every call (`selectedUrls`).
        (name === "loadTexture2D" &&
            selectedUrls(state, argument(call, 1)) !== undefined) ||
        // An environment load prepares its URL's and options' load,
        // which generation knows, the same at every call.
        name === "loadHdrEnvironment" ||
        name === "loadDdsEnvironment" ||
        // A mesh a task draws with its own material records nothing:
        // only a material override does (`addMeshToTask`).
        (name === "addMeshToTask" && argument(call, 2) === undefined) ||
        // A native set's system runs at run time, recording nothing.
        (NATIVE_PARTICLE_STEPS.includes(name) &&
            nativeParticleSystem(state, argument(call, 0))) ||
        // A native set's registration where an `if` the reach walks
        // in place stands, outside any loop: it runs at most once, its
        // request one of the `if`'s alternatives.
        (name === "registerNodeParticleSet" &&
            nativeParticleSet(state, argument(call, 1)) &&
            runsOnceInPlace(state, call)) ||
        // In a realm application, startEngine launches or restarts the async
        // frame loop without recording per-call state.
        (name === "startEngine" && state.facts.realm) ||
        // Adding a task to a scene records nothing per call: the run adds it live.
        ((name === "addTask" || name === "addTaskAtStart") &&
            sceneTypedArgument) ||
        // Frame-graph task creation and attachment under an in-place `if`
        // outside any loop runs at most once, recording that branch's task.
        ((RUN_ONCE_IN_PLACE.has(name) ||
            name === "createCustomPostProcessTask" ||
            postProcessEffect(name) !== undefined ||
            postProcessComposite(name) !== undefined) &&
            runsOnceInPlace(state, call)) ||
        (walk !== undefined &&
            iteratesSceneMeshes(walk, (identifier) =>
                holdsScene(state, identifier),
            )) ||
        (name === "setShadowTaskCasterMeshes" &&
            added !== undefined &&
            runBuiltList(added)) ||
        ((name === "addToScene" || name === "removeFromScene") &&
            added !== undefined &&
            (addedNode ||
                (entity?.kind === "asset-entity" && soleRoot(entity.asset)) ||
                wholeContainers(added) ||
                (state.facts.realm && addedKinds.includes("asset")))) ||
        // What removing a container, a camera or a node undoes is the run's:
        // a loaded one's lights are dynamic wherever one is loaded.
        (name === "removeFromScene" &&
            addedKinds.length > 0 &&
            addedKinds.every(
                (kind) =>
                    kind === "asset" ||
                    kind === "camera" ||
                    isSceneNodeHandle(kind),
            ))
    )
        return "whole";
    // A scene, a camera, a light, a shadow generator or a utility layer
    // a function out of run order makes (a game mode's), reached once
    // at its site; a
    // light it adds joins the scene's dynamic lights. Run order, where
    // it walks the site, records each one's identity.
    if (
        SITE_CONSTRUCTIONS.has(name) ||
        operation.lightKind !== undefined ||
        // A scene such a function registers, whichever the run gives
        // it: its topology where the reach knows the scene, else none
        // (`registerSceneTopology`); a generation step on it (a
        // material plugin opt-in) composes as in run order.
        ((REALM_SITES.has(name) ||
            isScreenSpaceIntrinsic(name) ||
            postProcessEffect(name) !== undefined ||
            postProcessComposite(name) !== undefined) &&
            state.facts.realm) ||
        name === "setDracoBaseUrl" ||
        name === "setMeshoptBaseUrl" ||
        ((name === "registerScene" ||
            name === "registerSceneWithShadowSupport" ||
            name === "enableMaterialPlugins") &&
            sceneTypedArgument) ||
        name === "enableSceneTransmission" ||
        SCENE_SETUPS.has(name) ||
        (name === "addToScene" &&
            (entity?.kind === "light" ||
                (entity === undefined &&
                    addedKinds.length > 0 &&
                    addedKinds.every((kind) => kind === "light"))))
    )
        return "site";
    return runtimeProfileConstructionIntrinsics.has(name)
        ? "profile"
        : undefined;
}

/**
 * Whether a block runs, itself or through the program functions it
 * calls, an engine operation that does not reach out of run order
 * (`outOfOrderReach`): walked there, it would refuse. So does a
 * mesh's material store of a value reading one of the `parameters` of
 * the function the block is the body of (the parameter itself, or a
 * creation a case split selects by it, `splitCreationCases`): a
 * material each call names, which only the walk of that call knows
 * (the call inlined). So does an engine call passing
 * such a parameter where its reach reads the value generation knows (a
 * `color3` parameter `known`, `setPbrUnlit`'s tint).
 */
function needsRunOrder(
    state: ReachState,
    block: IrBlock,
    parameters: ReadonlySet<IrLocal> = new Set(),
    seen = new Set<IrFunction>(),
): boolean {
    let needs = false;
    walker((value) => {
        if (
            value.kind === "assign" &&
            value.operator === undefined &&
            value.target.kind === "property" &&
            value.target.name === "material" &&
            pinnedHandleKind(value.target.object.type) === "mesh"
        )
            if (readsAny(value.value, parameters)) needs = true;
        if (runOrderOnly(state, value)) needs = true;
        const name = engineCallName(value);
        // A thin-instance pool is attached in run order only.
        if (name === "setThinInstances") needs = true;
        const reached = name !== undefined && engineOperation(name);
        // A thin-instance operation takes a mesh the reach knows: one a
        // parameter passes, only the walk of each call knows.
        const pooled =
            name !== undefined && THIN_INSTANCE_OPERATIONS.has(name)
                ? argument(value, 0)
                : undefined;
        if (pooled && readsAny(pooled, parameters)) needs = true;
        // An argument whose generation value the reach reads, passed a
        // parameter: what each call passes, which only its walk knows.
        if (reached && value.kind === "call")
            reached.parameters.forEach((parameter, index) => {
                const passed = value.arguments[index]?.value;
                if (
                    parameter.kind === "color3" &&
                    parameter.known &&
                    passed &&
                    readsAny(passed, parameters)
                )
                    needs = true;
            });
        if (joinedStore(value)) needs = true;
        // One creation per call site, selected by the site's index
        // (`splitCallSites`): which one each call makes.
        if (
            value.kind === "conditional" &&
            selectsPerCallSite(value) &&
            readsAny(value.test, parameters)
        )
            needs = true;
        const fn = name === undefined ? programCallee(value) : undefined;
        if (fn && state.engineFunctions.running.has(fn) && !seen.has(fn)) {
            seen.add(fn);
            if (needsRunOrder(state, fn.body, parametersOf(fn), seen))
                needs = true;
        }
    }).block(block);
    return needs;
}

/**
 * Whether a value is an engine operation to walk in run order
 * (`outOfOrderReach`): out of it, one refuses, and one reached once at
 * its site loses what run order records of each call.
 */
function runOrderOnly(state: ReachState, value: IrExpression): boolean {
    const name = engineCallName(value);
    const reached = name === undefined ? undefined : engineOperation(name);
    if (name === undefined || reached === undefined) return false;
    const how = outOfOrderReach(state, name, value, reached);
    return how === undefined || how === "site";
}

/** Whether an expression reads one of `locals`. */
function readsAny(
    expression: IrExpression,
    locals: ReadonlySet<IrLocal>,
): boolean {
    let reads = false;
    walker((read) => {
        if (read.kind === "local" && locals.has(read.local)) reads = true;
    }).expression(expression);
    return reads;
}

/** The locals a function's parameters bind. */
function parametersOf(fn: IrFunction): ReadonlySet<IrLocal> {
    return new Set(fn.parameters.map((parameter) => parameter.local));
}

function reachUnorderedVolumetricFogHelper(
    state: ReachState,
    fn: IrFunction,
    argExprs: readonly IrExpression[],
    argVals: readonly (Reached | undefined)[],
): void {
    if (state.walkedFunctions.includes(fn)) return;
    state.unordered.add(fn);
    state.walkedFunctions.push(fn);
    const savedValues: Array<[IrLocal, Reached | undefined]> = [];
    const savedExprs = state.callSiteArgExprs;
    const nextExprs = new Map(savedExprs);
    for (const [index, parameter] of fn.parameters.entries()) {
        savedValues.push([parameter.local, state.values.get(parameter.local)]);
        const val = parameter.rest ? undefined : argVals[index];
        if (val !== undefined) state.values.set(parameter.local, val);
        else state.values.delete(parameter.local);
        const expr = parameter.rest ? undefined : argExprs[index];
        if (expr !== undefined) nextExprs.set(parameter.local, expr);
        else nextExprs.delete(parameter.local);
    }
    state.callSiteArgExprs = nextExprs;
    try {
        for (const parameter of fn.parameters) {
            if (parameter.initializer)
                reachUnordered(state, parameter.initializer);
        }
        reachUnordered(state, fn.body);
    } finally {
        state.callSiteArgExprs = savedExprs;
        for (const [local, prev] of savedValues) {
            if (prev === undefined) state.values.delete(local);
            else state.values.set(local, prev);
        }
        state.walkedFunctions.pop();
    }
}

/**
 * An engine operation out of run order (`outOfOrderReach`): one that
 * records nothing per call as in run order; a construction by a
 * factory with a runtime profile through the run-time consequences
 * (`constructAtRunTime`), a mesh drawing through
 * its profile (`runtimeMeshes`); any other refuses.
 */
function constructAt(
    state: ReachState,
    name: string,
    call: IrExpression,
): Reached | undefined {
    const perCallSiteFogModifier =
        state.callSiteArgExprs.size > 0 && VOLUMETRIC_FOG_MODIFIERS.has(name);
    if (!perCallSiteFogModifier && state.atRunTime.has(call))
        return state.atRunTime.get(call);
    if (!perCallSiteFogModifier) state.atRunTime.set(call, undefined);
    const reached = engineOperation(name);
    if (!reached) return refuseUnknownOperation(name, call);
    // Once for every path: no path's values (`withoutPathValues`).
    const reach = () =>
        withoutPathValues(() =>
            operation(
                state,
                name,
                call,
                call.kind === "call"
                    ? call.arguments.map((argument) =>
                          runtimeValue(state, argument.value),
                      )
                    : [],
                true,
            ),
        );
    const how = outOfOrderReach(state, name, call, reached);
    let value: Reached | undefined;
    if (how === "whole" || how === "site") value = reach();
    else if (how === "profile") {
        value = constructAtRunTime(state.sceneManifest, reach, (made) =>
            made?.kind === "mesh" ? made.sceneMeshIndex : undefined,
        );
        if (value?.kind === "mesh")
            state.runtimeMeshes.set(call, value.sceneMeshIndex);
        if (
            value?.kind === "material" &&
            value.value.scenePbrMaterialIndex !== undefined
        )
            state.profiledPbrMaterials.set(
                value.value.scenePbrMaterialIndex,
                new Set(),
            );
    } else
        refuse(
            call.node,
            "An engine operation that records per call, where the engine reach does not walk it once in run order, is not reached yet: only a factory with a runtime profile constructs there.",
        );
    state.atRunTime.set(call, value);
    recordMaterialExprVariants(state, call, value);
    return value;
}

/**
 * The method a call on a class instance runs (`cache.get(key)`): the
 * class its receiver's type declares, its sole method of the name
 * (`soleClassMethod`); undefined otherwise.
 */
function classMethodCallee(
    state: ReachState,
    call: IrExpression,
): IrFunction | undefined {
    if (
        call.kind !== "call" ||
        call.callee.kind !== "method" ||
        call.callee.optional
    )
        return undefined;
    const symbol = state.checker
        .getNonNullableType(call.callee.receiver.type)
        .getSymbol();
    const owner = state.program.classes.find((each) =>
        symbol?.declarations?.includes(each.declaration),
    );
    return owner
        ? soleClassMethod(owner, call.callee.name, state.program.classes)
        : undefined;
}

/**
 * What a reassigned local holds at run time where no one write reaches
 * a read (`assignedValueRead`): what all its writes -- its declaration's
 * initializer and its plain assignments -- hold, joined (`joinedWrites`).
 * A write reading the local itself adds nothing, and the `get` of a
 * class field's set-only Map (`fieldMapSets`) holds what its sets store.
 * Undefined where a write is not plain or one is unknown.
 */
function writtenValue(state: ReachState, local: IrLocal): Reached | undefined {
    if (local.captured || state.joiningLocals.has(local)) return undefined;
    const writes: IrExpression[] = [];
    let plain = true;
    walkFunction(
        local.function,
        (each) => {
            if (
                (each.kind === "assign" || each.kind === "update") &&
                each.target.kind === "local" &&
                each.target.local === local
            ) {
                if (each.kind === "assign" && each.operator === undefined)
                    writes.push(each.value);
                else plain = false;
            }
        },
        (statement) => {
            if (
                statement.kind === "declare" &&
                statement.local === local &&
                statement.initializer
            )
                writes.push(statement.initializer);
        },
    );
    if (!plain || writes.length === 0) return undefined;
    state.joiningLocals.add(local);
    try {
        return joinedWrites(
            writes.map((each) => writeValue(state, each, local)),
        );
    } finally {
        state.joiningLocals.delete(local);
    }
}

/** What a write of `local` holds (`writtenValue`), or `SELF_WRITE` where it reads the local itself. */
function writeValue(
    state: ReachState,
    written: IrExpression,
    local: IrLocal,
): Reached | undefined | typeof SELF_WRITE {
    const read = unview(written);
    if (read.kind === "local" && read.local === local) return SELF_WRITE;
    const get = mapMethodCall(read, "get");
    const owner =
        get?.receiver.kind === "property"
            ? classFieldOwner(state, get.receiver.object)
            : undefined;
    if (get?.receiver.kind === "property" && owner) {
        const sets = fieldMapSets(state, owner, get.receiver.name);
        if (!sets) return undefined;
        const stored = sets.map((set) => {
            const value = mapMethodCall(set, "set")?.value;
            return value ? writeValue(state, value, local) : undefined;
        });
        // A map storing only the local itself holds what the local does.
        return stored.every((each) => each === SELF_WRITE)
            ? SELF_WRITE
            : joinedWrites(stored);
    }
    // A write running an engine operation only run order reaches
    // (`runOrderOnly`) holds nothing known out of it.
    let runOrder = false;
    walker((value) => {
        if (runOrderOnly(state, value)) runOrder = true;
    }).expression(written);
    return runOrder ? undefined : runtimeValue(state, written);
}

/** A shared value keeps its identity; otherwise only shader alternatives join. */
function joinedWrites(
    values: readonly (Reached | undefined | typeof SELF_WRITE)[],
): Reached | undefined {
    const known = values.filter(
        (each): each is Reached | undefined => each !== SELF_WRITE,
    );
    return known.every((each) => each === known[0])
        ? known[0]
        : selectedMaterial(known);
}

/**
 * An element of the list a local never reassigned holds from a
 * `list.map(callback)`: what the callback's one returned value holds
 * at run time.
 */
function mappedElementOf(
    state: ReachState,
    list: IrExpression,
): Reached | undefined {
    const holder = unview(list);
    const initializer =
        holder.kind === "local" && !holder.local.reassigned
            ? localInitializer(holder.local)
            : undefined;
    const mapped = initializer && unview(initializer);
    const [callback] =
        mapped?.kind === "call" &&
        mapped.callee.kind === "intrinsic" &&
        mapped.callee.name === "Array.prototype.map"
            ? mapped.arguments
            : [];
    const fn =
        callback && !callback.spread
            ? callbackFunction(callback.value, state.program)
            : undefined;
    const last =
        fn && !fn.async && !fn.generator ? returnedLast(fn) : undefined;
    return last && runtimeValue(state, last.returned);
}

/** The material of an input a store names through it (`material.inputs.name.texture`). */
function nodeInputMaterial(
    state: ReachState,
    target: IrPlace & { kind: "property" },
): Reached | undefined {
    const input = unview(target.object);
    const inputs =
        input.kind === "property" || input.kind === "element"
            ? unview(input.object)
            : undefined;
    return inputs?.kind === "property" && inputs.name === "inputs"
        ? runtimeValue(state, inputs.object)
        : undefined;
}

/** How `noteBuilt` reads the program out of run order. */
const builtReads = (state: ReachState): Parameters<typeof noteBuilt>[4] => ({
    value: (value) => runtimeValue(state, value),
    callee: (value) => programCallee(value) ?? classMethodCallee(state, value),
});

/** Guard recursive calls and callbacks while following out-of-order values. */
const activeRuntimeValues = new Set<IrExpression>();

/**
 * A case split can create a long tree of conditional material choices.
 * Collect its leaves in evaluation order and sort their variants once.
 * Other reads (locals, calls, etc.) still resolve their own value.
 */
function runtimeValue(
    state: ReachState,
    value: IrExpression | undefined,
    choices?: (Reached | undefined)[],
): Reached | undefined {
    const read = value && unview(value);
    if (!read || activeRuntimeValues.has(read)) {
        choices?.push(undefined);
        return undefined;
    }
    activeRuntimeValues.add(read);
    try {
        if (read.kind === "conditional") {
            const leaves = choices ?? [];
            runtimeValue(state, read.then, leaves);
            runtimeValue(state, read.otherwise, leaves);
            return choices ? undefined : selectedMaterial(leaves);
        }
        const reached = runtimeValueInner(state, read);
        choices?.push(reached);
        return reached;
    } finally {
        activeRuntimeValues.delete(read);
        if (activeRuntimeValues.size === 0) storedFieldValues.clear();
    }
}

/**
 * What the stores of each field's name give it, during one read of a value
 * (`runtimeValue`): fields stored from one another are each read once, not
 * once per path between them, and one read again while its stores are being
 * read is unknown.
 */
const storedFieldValues = new Map<StoredValues, Reached | undefined>();

/** The one value the literal making a field and the stores that may change it all give (`joinedArgument`). */
function literalFieldValue(
    state: ReachState,
    object: IrExpression,
    name: string,
): Reached | undefined {
    const field = literalFieldValues(state.program, object, name);
    if (!field || field.stored.mixed) return undefined;
    const made = runtimeValue(state, field.made);
    if (!made || field.stored.values.length === 0) return made;
    const { stored } = field;
    if (!storedFieldValues.has(stored)) {
        storedFieldValues.set(stored, undefined);
        storedFieldValues.set(stored, joinedStores(state, stored));
    }
    return joinedArgument([made, storedFieldValues.get(stored)]);
}

/** What the stores all give, read no further than two that differ. */
function joinedStores(
    state: ReachState,
    { values: [first, ...others] }: StoredValues,
): Reached | undefined {
    let joined = runtimeValue(state, first);
    for (const each of others) {
        if (!joined) return undefined;
        joined = joinedArgument([joined, runtimeValue(state, each)]);
    }
    return joined;
}

function runtimeValueInner(
    state: ReachState,
    read: IrExpression,
): Reached | undefined {
    if (read.kind === "await") return runtimeValue(state, read.value);
    // A method's \`this\`: its class's one instance run order built.
    if (read.kind === "this") return thisInstance(state, read);
    if (read.kind === "local") {
        if (read.local.reassigned) {
            const assigned = assignedValueRead(read);
            return assigned
                ? runtimeValue(state, assigned)
                : writtenValue(state, read.local);
        }
        const iterable = loopIterable(read.local);
        return iterable
            ? (wholeWalkElement(state, read.local, iterable) ??
                  elementOf(runtimeValue(state, iterable)) ??
                  pushedElementOf(state, iterable) ??
                  walkFilledElementOf(state, iterable))
            : (bound(state, read.local) ??
                  runtimeValue(state, localInitializer(read.local)));
    }
    if (read.kind === "property") {
        const field = propertyMember(
            state,
            runtimeValue(state, read.object),
            read,
        );
        if (field) return field;
        const held = literalFieldValue(state, read.object, read.name);
        if (held) return held;
        const fetched = fetchedUrlOf(state, read);
        return fetched !== undefined
            ? { kind: "fetched-url", url: fetched }
            : undefined;
    }
    if (read.kind === "element")
        return (
            particleElement(runtimeValue(state, read.object), read.index) ??
            elementOf(runtimeValue(state, read.object)) ??
            pushedElementOf(state, read.object) ??
            walkFilledElementOf(state, read.object) ??
            mappedElementOf(state, read.object)
        );
    // `list ?? []`: the list's elements, or none.
    if (read.kind === "logical" && read.operator === "??") {
        const fallback = unview(read.right);
        if (fallback.kind === "array" && fallback.elements.length === 0)
            return runtimeValue(state, read.left);
    }
    if (mapCall(read, "get")) return mappedValueOf(state, read);
    const flattened = flattenedMeshes(state, read, false);
    if (flattened) return flattened;
    const called = programCallee(read) ?? classMethodCallee(state, read);
    if (called && state.engineFunctions.running.has(called))
        return runtimeReturn(state, called);
    // A call of a callback (`matFor(c)`) running no engine operation:
    // what its one returned value holds, the one the path binds, else
    // each one a call site passes the parameter holding it, joined.
    if (read.kind === "call" && read.callee.kind === "value") {
        const returnOf = (callback: IrFunction | undefined) => {
            const last =
                callback &&
                !callback.async &&
                !callback.generator &&
                !state.engineFunctions.running.has(callback)
                    ? returnedLast(callback)
                    : undefined;
            return last && runtimeValue(state, last.returned);
        };
        const bound = callbackFunction(read.callee.value, state.program);
        if (bound) return returnOf(bound);
        const holder = unview(read.callee.value);
        const passed =
            holder.kind === "local" && !holder.local.reassigned
                ? passedArguments(holder.local)
                : undefined;
        const each = passed?.map((argument) =>
            returnOf(callbackFunction(argument, state.program)),
        );
        if (each && each.length > 0 && each.every((value) => value))
            return joinedWrites(each);
    }
    const name = engineCallName(read);
    // The program's one engine, which run order created: the engine a
    // function out of run order gets back from its creation (an async
    // helper's return).
    if (name === "createEngine" && state.engineCreation !== undefined) {
        const recorded = state.atRunTime.get(read);
        if (recorded?.kind === "engine") return recorded;
        const opts = argument(read, 1);
        const samples = opts
            ? engineOptions(opts, state.facts.realm).samples
            : undefined;
        return {
            kind: "engine",
            ...(samples !== undefined ? { samples } : {}),
        };
    }
    return name === undefined ? undefined : constructAt(state, name, read);
}

function inPlace(state: ReachState, block: IrBlock, walk: () => void): void {
    state.inPlaceBlocks.push(block);
    try {
        walk();
    } finally {
        state.inPlaceBlocks.pop();
    }
}

/** Out of run order, once for every path: no path's values (`withoutPathValues`). */
function reachUnordered(state: ReachState, at: IrExpression | IrBlock): void {
    state.unorderedDepth++;
    try {
        withoutPathValues(() =>
            inWalk(
                state,
                () => reachUnorderedOnce(state, at),
                "node" in at
                    ? { statements: [{ kind: "expression", value: at }] }
                    : at,
            ),
        );
    } finally {
        state.unorderedDepth--;
    }
}

/** Whether a call out of run order passes a value only generation holds (`heldByGeneration`). */
function passesGenerationValue(state: ReachState, call: IrExpression): boolean {
    return (
        state.generationLocals.size > 0 &&
        call.kind === "call" &&
        call.arguments.some(
            (argument) =>
                !argument.spread &&
                heldByGeneration(runtimeValue(state, argument.value)),
        )
    );
}

function reachUnorderedOnce(
    state: ReachState,
    at: IrExpression | IrBlock,
): void {
    const calls: { name?: string; call: IrExpression; fn?: IrFunction }[] = [];
    const materialArgCalls: Array<IrExpression & { kind: "call" }> = [];
    const hasMaterialType = (expr: IrExpression): boolean =>
        unionMembers(state.checker.getNonNullableType(expr.type)).some(
            (memberType) => engineHandleKind(memberType) === "material",
        );
    const stores: IrExpression[] = [];
    const assigns: IrExpression[] = [];
    const pushes: IrExpression[] = [];
    const visit = (value: IrExpression): void =>
        refusalUnit(
            undefined,
            () => {
                if (writesCameraType(value))
                    unorderedCameraWrite(state, value.node);
                if (value.kind === "assign")
                    particle2DOriginStore(
                        state,
                        value,
                        state.walk.runtimeValue,
                    );
                particleBufferRead(state, value, state.walk.runtimeValue);
                reachMemberFeature(state, value);
                assetRootWrite(state, value, false);
                if (value.kind === "property" && value.name === "entities") {
                    const owners = containerOwners(state, value.object);
                    if (owners.length > 0) {
                        for (const owner of owners)
                            entitiesList(state, owner, value);
                    } else if (
                        state.facts.realm &&
                        pinnedHandleKind(value.object.type) === "asset"
                    ) {
                        reachFeature(state, "scene:node-hierarchy", value.node);
                        state.storeSpellings.set(value, {
                            kind: STORE_SPELLING_KIND.assetEntities,
                        });
                    }
                }
                if (pushCall(value) || mapCall(value, "set"))
                    pushes.push(value);
                // An engine's sample count read wherever it runs.
                if (
                    value.kind === "property" &&
                    value.name === ENGINE_MEMBER_DISPATCH.msaaSamples
                )
                    recordEngineMsaaSamples(
                        state,
                        runtimeValue(state, value.object),
                        value,
                    );
                // An SSAO or SSR record's setting read wherever it runs.
                if (value.kind === "property" && ssaoMember(value))
                    ssaoRead(
                        state,
                        runtimeValue(state, value.object),
                        value,
                        value.name,
                    );
                if (value.kind === "property" && ssrMember(value))
                    ssrRead(
                        state,
                        runtimeValue(state, value.object),
                        value,
                        value.name,
                    );
                if (value.kind === "property" && volumetricFogMember(value))
                    volumetricFogRead(
                        state,
                        runtimeValue(state, value.object),
                        value,
                        value.name,
                    );
                // A task's published output target, geometry texture, or composite scalar read wherever it runs.
                const composite =
                    value.kind === "property" &&
                    engineHandleKind(value.object.type) === "task"
                        ? runtimeValue(state, value.object)
                        : undefined;
                if (value.kind === "property" && composite) {
                    taskTargetRead(state, composite, value);
                    if (composite.kind === "geometry-task")
                        taskTexture(state, value);
                    if (
                        composite.kind === "post-process-task" &&
                        composite.composite
                    )
                        compositeScalar(
                            state,
                            composite.composite,
                            value.name,
                            value,
                        );
                }
                const name = engineCallName(value);
                const fn = programCallee(value);
                const keyed = keyedStore(state, value);
                if (
                    value.kind === "call" &&
                    value.arguments.some(
                        (arg) => !arg.spread && hasMaterialType(arg.value),
                    )
                )
                    materialArgCalls.push(value);
                if (name !== undefined) calls.push({ name, call: value });
                else if (
                    fn &&
                    (state.engineFunctions.running.has(fn) ||
                        passesGenerationValue(state, value))
                )
                    calls.push({ call: value, fn });
                else if (keyed) stores.push(...keyed);
                else if (assignedMaterial(value)) assigns.push(value);
                else if (
                    value.kind === "assign" &&
                    value.target.kind === "property" &&
                    (RECORDED_STORES.includes(value.target.name) ||
                        ssaoMember(value.target) ||
                        ssrMember(value.target) ||
                        volumetricFogMember(value.target) ||
                        isNodeInputStore(state, value.target) ||
                        state.guardedSlotStores.has(value.node) ||
                        pbrTextureSlotProp(value.target.name)?.setup ===
                            "rebuilt" ||
                        (pbrTextureSlotProp(value.target.name) !== undefined &&
                            generationValue(value.value) === undefined) ||
                        nativeParticleSystem(state, value.target.object) ||
                        nativeRandomStore(state, value) ||
                        (engineHandleKind(value.target.object.type) ===
                            "material" &&
                            value.target.name === "plugins") ||
                        (engineHandleKind(value.target.object.type) ===
                            "task" &&
                            runtimeValue(state, value.target.object)?.kind ===
                                "post-process-task"))
                )
                    stores.push(value);
            },
            () => undefined,
        );
    if ("node" in at) walker(visit).expression(at);
    else
        walker(visit, (each) => {
            if (each.kind === "if") testOutcome(state, each, true, false);
        }).block(at);
    // Each call and store refuses once, in collect mode the others still reached.
    const refused = new Set<IrExpression>();
    const reach = (site: IrExpression, run: () => void): void =>
        refusalUnit(undefined, run, () => {
            refused.add(site);
        });
    for (const { name, call } of calls)
        if (name !== undefined && !engineOperation(name))
            reach(call, () => refuseUnknownOperation(name, call));
    // An asynchronous function's continuation runs later, which out of
    // run order changes nothing: each operation is reached once, at a
    // time generation does not know.
    for (const { name, call, fn } of calls) {
        if (refused.has(call)) continue;
        reach(call, () => {
            if (fn && call.kind === "call") {
                const argVals = call.arguments.map((argument) =>
                    runtimeValue(state, argument.value),
                );
                if (argVals.some((v) => v?.kind === "volumetric-fog")) {
                    reachUnorderedVolumetricFogHelper(
                        state,
                        fn,
                        call.arguments.map((argument) => argument.value),
                        argVals,
                    );
                } else {
                    bindAtRunTime(state, call, fn, argVals);
                }
            } else if (name !== undefined)
                profiledCreationRuns(
                    state,
                    constructAt(state, name, call),
                    call,
                );
        });
    }
    for (const call of materialArgCalls) {
        if (refused.has(call)) continue;
        reach(call, () => {
            for (const arg of call.arguments) {
                if (arg.spread || !hasMaterialType(arg.value)) continue;
                recordMaterialExprVariants(
                    state,
                    arg.value,
                    runtimeValue(state, arg.value),
                );
            }
        });
    }
    // A push or a map's set records what the run gives it
    // (`pushedElementOf`, `mappedValueOf`).
    for (const push of pushes)
        reach(push, () => {
            const set = mapCall(push, "set");
            if (set) {
                recordMapSet(state, push, runtimeValue(state, set.value));
                return;
            }
            const pushed = pushCall(push);
            const values = state.pushedValues.get(push) ?? [];
            const reached = pushed && runtimeValue(state, pushed.value);
            values.push(pushed?.spread ? elementOf(reached) : reached);
            state.pushedValues.set(push, values);
        });
    for (const assign of assigns)
        reach(assign, () => recordAssignedMaterial(state, assign, false));
    // A store records as in run order, on what the reach knows of its
    // object and value (`recordedStore`); an SSAO setting's
    // (`ssaoMember`) only on an SSAO record the reach knows, another
    // task's member being emission's.
    for (const stored of stores)
        reach(stored, () => {
            if (stored.kind !== "assign" || stored.target.kind !== "property")
                return;
            if (isNodeInputStore(state, stored.target))
                return nodeInputStore(state, stored, false);
            if (nativeRandomStore(state, stored))
                return randomOverride(state, stored);
            const owner = runtimeValue(state, stored.target.object);
            if (
                stored.target.name === "plugins" &&
                engineHandleKind(stored.target.object.type) === "material"
            )
                return materialPluginsStore(state, stored, owner, (expr) =>
                    fetchedGlbJsonOf(state, expr),
                );
            // A native set's system scalar, written at run time wherever.
            if (
                owner?.kind === "particle-system" &&
                nativeParticleSystem(state, stored.target.object)
            )
                return particleSystemStore(
                    state,
                    owner,
                    stored.target.name,
                    runtimeValue(state, stored.value),
                    stored,
                );
            // A live slot's guarded store records the same wherever it
            // runs (`presenceGuardedSlotStores`), as does a screen-space
            // task's setting: a field of its record.
            if (!runsInPlace(state, stored)) state.pastFirstBuild.add(stored);
            if (
                state.guardedSlotStores.has(stored.node) ||
                owner?.kind === "screen-space-task" ||
                owner?.kind === "post-process-task" ||
                ssrSettingField(
                    owner,
                    stored.target.object.type,
                    stored.target.name,
                ) !== undefined ||
                pbrTextureSlotProp(stored.target.name)?.setup === "rebuilt" ||
                (pbrTextureSlotProp(stored.target.name) !== undefined &&
                    generationValue(stored.value) === undefined)
            )
                return store(
                    state,
                    owner,
                    stored.target.name,
                    runtimeValue(state, stored.value),
                    stored,
                    stored.value,
                    stored.operator === undefined,
                );
            if (
                !RECORDED_STORES.includes(stored.target.name) &&
                !ssaoReachedRecord(owner)
            )
                return;
            recordedStore(
                state,
                stored,
                stored.target,
                owner,
                runtimeValue(state, stored.value),
                false,
            );
        });
}

/** Wires the mutually recursive walker callbacks for `ReachState.walk`. */
export function createReachWalkers(state: ReachState): ReachWalkers {
    return {
        expression: (value, awaited) => expression(state, value, awaited),
        follow: (fn, argumentNodes, args, site) =>
            follow(state, fn, argumentNodes, args, site),
        reachCallbacks: (name, call, reached) =>
            reachCallbacks(state, name, call, reached),
        reachBag: (name, bag, parameter) =>
            reachBag(state, name, bag, parameter),
        reachUnorderedFunction: (fn) => reachUnorderedFunction(state, fn),
        boundValue: (value) => boundValue(state, value),
        runtimeValue: (value) => runtimeValue(state, value),
        valueChoices: (value) => valueChoices(state, value),
        chosenMesh: (value) => chosenMesh(state, value),
        materialArrayRestores: (mark, material) =>
            materialArrayRestores(state, mark, material),
    };
}
