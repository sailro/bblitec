/**
 * Engine reach entry point and orchestrator: creates `ReachState`, wires
 * walkers, runs program-wide pre/post passes, and returns `EngineReach`.
 */
import ts from "typescript";
import { compileAdaptations } from "../compiler/adaptations.js";
import { gltfGroupFieldStore } from "../compiler/assignments.js";
import { decodedAudioCodecs } from "../compiler/audio-surface.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { packagedModuleUrl } from "../compiler/deployment.js";
import {
    RENDER_TARGET_READS,
    RENDER_TARGET_STATE_FEATURE,
} from "../compiler/properties.js";
import { settleComposedOptions } from "./built-materials.js";
import { READ_PACKAGED_ARRAY_BUFFER } from "./synthetic-intrinsics.js";
import {
    packagedFetchCandidate,
    packagedFetchCpp,
    packagedResponseEntries,
    packagedResponsesRegistrationCpp,
} from "../compiler/static-fetch.js";
import { unionMembers } from "../compiler/type-facts.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    CHILD_PUSH,
    DEFAULT_TASK_SCENE_REGISTRATION,
} from "../engine-operations.js";
import type { BakedTextureCalls } from "./browser-textures.js";
import type { BakedReadbacks } from "./canvas-readbacks.js";
import {
    type AuthoredAlternative,
    ENGINE_MEMBER_DISPATCH,
    type LoweredAlternative,
    type MarkupQuerySpelling,
    STORE_SPELLING_KIND,
    type StoreSpelling,
} from "./engine-dispatch.js";
import { passedKnown, sceneNodeKinds } from "./engine-reach-members.js";
import { executedUrlLocal } from "./engine-reach-ops-scene.js";
import {
    absorbedFunctions,
    calledOnce,
    type EngineReach,
    type IrEngineCreation,
    isWorkerGlobal,
    type KeyedStore,
    type PreparedCallEntry,
    type PreparedSpellingEntry,
    propertyReadLocals,
    reachFeature,
    ReachState,
    REALM_FEATURES,
    recordEngineMsaaSamples,
    runningFunctions,
    RUNTIME_KIND_CHILD_PUSH_REFUSAL,
    spellPrepared,
    type TaskTarget,
    type FogDensityChoice,
    type VolumetricFogReachBuilder,
} from "./engine-reach-state.js";
import {
    directoryUrls,
    fetchedBytesFiles,
    navigatesToAnotherQuery,
    patternUrls,
    reachUiPostPasses,
    urlStringsOf,
} from "./engine-reach-ui.js";
import { lowerShaderMaterialViews } from "./shader-material-views.js";
import { RuntimeSearchParamsRequired } from "../compiler/search-params.js";
import {
    body,
    createReachWalkers,
    eraseGenerated,
} from "./engine-reach-walk.js";
import {
    engineCallName,
    type EngineFacts,
    generationValue,
    type IrEntryOptions,
    localCalledFunctions,
    passedFieldCalledFunctions,
    unview,
    ownContainers,
} from "./engine.js";
import {
    INTRINSIC_FEATURES,
    intrinsicCallFeatures,
    structuralListenerName,
    offscreen2DCall,
} from "./intrinsics.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";
import {
    commitRefusals,
    refusalUnit,
    refuse,
    trialRefusals,
} from "./refusal.js";
import {
    recordEnvironmentlessScenes,
    recordToneMappingCurves,
    sceneEnvironments,
    settleLateChanges,
} from "./scene-environments.js";
import { childPush, childrenMutation } from "./scene-node-reads.js";
import { engineHandleKind, presentEngineHandleKind } from "./storage.js";
import { someExpression, walkFunction } from "./walk.js";

export type {
    AuthoredAlternative,
    EngineReach,
    IrEngineCreation,
    KeyedStore,
    LoweredAlternative,
    MarkupQuerySpelling,
    PreparedCallEntry,
    PreparedSpellingEntry,
    StoreSpelling,
    TaskTarget,
};
export { spellPrepared };

/**
 * What the engine reach records of a program. A function it follows per
 * call that the program also calls out of run order (`mixed`) is walked
 * out of run order at every call: the reach runs again with it
 * `unordered`, the refusals of the attempt dropped.
 */
export function engineReach(
    program: IrProgram,
    facts: EngineFacts,
    sourceFile: ts.SourceFile,
    options: IrEntryOptions,
    checker: ts.TypeChecker,
    compilerProgram: ts.Program,
    bakedTextures: BakedTextureCalls,
    bakedReadbacks: BakedReadbacks,
): EngineReach {
    const unorderedFunctions = new Set<IrFunction>();
    for (;;) {
        const mixed: IrFunction[] = [];
        const trial = trialRefusals(() =>
            reachOnce(
                program,
                facts,
                sourceFile,
                options,
                checker,
                compilerProgram,
                unorderedFunctions,
                mixed,
                bakedTextures,
                bakedReadbacks,
            ),
        );
        if (mixed.length === 0) {
            const reach = commitRefusals(trial);
            if (!reach) throw new Error("The engine reach stopped unrefused.");
            return reach;
        }
        for (const fn of mixed) unorderedFunctions.add(fn);
    }
}

function reachOnce(
    program: IrProgram,
    facts: EngineFacts,
    sourceFile: ts.SourceFile,
    options: IrEntryOptions,
    checker: ts.TypeChecker,
    compilerProgram: ts.Program,
    unorderedFunctions: ReadonlySet<IrFunction>,
    mixed: IrFunction[],
    bakedTextures: BakedTextureCalls,
    bakedReadbacks: BakedReadbacks,
): EngineReach | undefined {
    const state = new ReachState(
        {
            program,
            facts,
            sourceFile,
            options,
            checker,
            compilerProgram,
            unorderedFunctions,
            mixed,
            bakedTextures,
            bakedReadbacks,
        },
        createReachWalkers,
    );
    if (navigatesToAnotherQuery(state))
        throw new RuntimeSearchParamsRequired(true);
    for (const fn of state.program.functions)
        if (fn.owner) {
            const owner = fn.owner;
            walkFunction(fn, (each) => {
                if (each.kind === "this") state.thisOwners.set(each, owner);
            });
        }
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    engineCallName(expression) ===
                    "createPropertyAnimationGroup"
                )
                    state.propertyGroups = true;
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    gltfGroupFieldStore(expression.target.name) &&
                    pinnedHandleKind(expression.target.object.type) ===
                        "animation-group"
                )
                    state.groupFieldStores.push(expression);
                if (
                    expression.kind === "call" ||
                    expression.kind === "assign" ||
                    expression.kind === "update"
                )
                    state.childrenWrites.push(expression);
                if (expression.kind === "closure")
                    state.referenced.add(expression.function);
                // A `new` calls its class's constructor.
                const callee =
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                        ? expression.callee.function
                        : expression.kind === "new"
                          ? expression.class.construct
                          : undefined;
                if (callee) {
                    let calling = state.callers.get(callee);
                    if (!calling) state.callers.set(callee, (calling = []));
                    calling.push(fn);
                    let sites = state.callSites.get(callee);
                    if (!sites) state.callSites.set(callee, (sites = []));
                    sites.push(expression);
                }
                // An engine object passed to a parameter whose object type
                // names none, a property of which the program reads:
                // A library operation called or constructed, or a global read.
                const name =
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic"
                        ? expression.callee.name
                        : expression.kind === "new-intrinsic" ||
                            expression.kind === "global"
                          ? expression.name
                          : structuralListenerName(expression, state.facts);
                // A produced URL's revocation is generation's: the bake
                // driver's page held the URL (`executedUrlLocal`).
                const [revoked] =
                    name === "URL.revokeObjectURL" && expression.kind === "call"
                        ? expression.arguments
                        : [];
                if (
                    revoked &&
                    !revoked.spread &&
                    executedUrlLocal(state, revoked.value)
                ) {
                    state.generated.add(expression);
                    return;
                }
                // A run-time fetch selects among the packaged files of the
                // URLs it may fetch (`packagedFetchCandidate`), a missing
                // one rejecting.
                if (name === "fetch" && expression.kind === "call")
                    refusalUnit(
                        expression.node,
                        () => {
                            const [url] = expression.arguments;
                            const urls =
                                url && !url.spread
                                    ? (urlStringsOf(state, url.value) ??
                                      directoryUrls(
                                          state,
                                          url.value,
                                          expression.node,
                                      ) ??
                                      patternUrls(state, url.value) ??
                                      state.mirrorPublicDirUrls("fetch"))
                                    : undefined;
                            if (!urls)
                                return refuse(
                                    expression.node,
                                    "A fetch of a URL other than one generation knows or chooses among is not reached yet.",
                                );
                            // A URL the module's own names is the package's
                            // file (`packagedModuleUrl`), selected by the URL
                            // the run computes.
                            const candidates = urls.map((each) => ({
                                ...packagedFetchCandidate(
                                    state,
                                    packagedModuleUrl(each),
                                ),
                                key: each,
                            }));
                            state.fetchedFiles.set(
                                expression,
                                candidates.flatMap((candidate) =>
                                    candidate.output ? [candidate.file] : [],
                                ),
                            );
                            reachFeature(
                                state,
                                "platform:packaged-fetch",
                                expression.node,
                            );
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.packagedFetch,
                                cpp: (selected) =>
                                    packagedFetchCpp(
                                        {
                                            cppString: stringLiteral,
                                            options: state.options,
                                        },
                                        selected,
                                        candidates,
                                    ),
                            });
                        },
                        () => undefined,
                    );
                if (
                    name === READ_PACKAGED_ARRAY_BUFFER &&
                    expression.kind === "call"
                )
                    refusalUnit(
                        expression.node,
                        () => {
                            const [urlArg] = expression.arguments;
                            const url =
                                urlArg && !urlArg.spread
                                    ? generationValue(urlArg.value)
                                    : undefined;
                            if (typeof url !== "string")
                                return refuse(
                                    expression.node,
                                    "A synchronous packaged ArrayBuffer read requires a known URL.",
                                );
                            const candidate = packagedFetchCandidate(
                                state,
                                packagedModuleUrl(url),
                            );
                            if (!candidate.output)
                                return refuse(
                                    expression.node,
                                    `Packaged file for '${url}' was not found.`,
                                );
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.packagedFetch,
                                cpp: () =>
                                    `bbl::asset_path(${stringLiteral(candidate.output)})`,
                            });
                        },
                        () => undefined,
                    );
                // Reached once absorption is known (`intrinsicDemands`).
                state.intrinsicDemands.push({ fn, expression, name });
            },
            (statement) => {
                if (statement.kind === "expression") {
                    const value = unview(statement.value);
                    state.discardedCalls.add(
                        value.kind === "await" ? unview(value.value) : value,
                    );
                }
                const initializer =
                    statement.kind === "declare" && statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                if (
                    statement.kind === "declare" &&
                    initializer?.kind === "property" &&
                    initializer.name === "children" &&
                    engineHandleKind(unview(initializer.object).type)
                )
                    state.childrenAliases.set(
                        statement.local,
                        unview(initializer.object),
                    );
            },
        );
    for (const [fn, sites] of [
        ...localCalledFunctions(state.program),
        ...passedFieldCalledFunctions(state.program),
    ]) {
        state.calledDirectly.add(fn);
        state.callSites.set(fn, sites);
    }
    for (const fn of state.program.functions)
        for (const { local } of fn.parameters) {
            if (engineHandleKind(local.type) !== "scene-node") continue;
            const kinds = sceneNodeKinds(state, local);
            if (kinds?.length === 1)
                state.nodeParameterKinds.set(local, kinds[0]!);
        }
    for (const fn of state.program.functions)
        for (const { local } of fn.parameters) {
            const declared = state.checker.getNonNullableType(local.type);
            if (
                local.type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ||
                unionMembers(declared).some(
                    (each) => engineHandleKind(each) !== undefined,
                ) ||
                !propertyReadLocals(state).has(local)
            )
                continue;
            const passedHandleKind = (
                argument: IrExpression,
            ): ReturnType<typeof engineHandleKind> => {
                const direct = engineHandleKind(
                    state.checker.getNonNullableType(argument.type),
                );
                if (direct) return direct;
                const read = unview(argument);
                if (read.kind !== "element") return undefined;
                const elements = passedKnown(state, read.object, (list) => {
                    const element = state.checker.getIndexTypeOfType(
                        state.checker.getNonNullableType(list.type),
                        ts.IndexKind.Number,
                    );
                    return element
                        ? engineHandleKind(
                              state.checker.getNonNullableType(element),
                          )
                        : undefined;
                });
                const [elementKind, ...otherElements] = new Set(elements);
                return elementKind !== undefined && otherElements.length === 0
                    ? elementKind
                    : undefined;
            };
            const passed = passedKnown(state, local, passedHandleKind);
            if (passed.every((each) => each === undefined)) continue;
            const [kind, ...others] = new Set(passed);
            if (kind !== undefined && others.length === 0 && !local.reassigned)
                state.passedHandleParameters.set(local, kind);
            else
                refusalUnit(
                    local.declaration,
                    () =>
                        refuse(
                            local.declaration,
                            "An engine object passed to a parameter whose type names no engine object, a property of which is read, is not spelled yet where its calls pass other values too: emission spells an engine object's properties by its type.",
                        ),
                    () => undefined,
                );
        }
    // A scene node's `children` read is a copy of its list (the IR
    // runtime's `scene_node_children_value`): the list changes only by a
    // push of one child, as a statement, onto a mesh's or a transform
    // node's own list (`CHILD_PUSH`); any other change of such a list
    // refuses, never a copy changed in its place.
    for (const value of state.childrenWrites)
        refusalUnit(
            value.node,
            () => {
                const owner = childrenMutation(value, state.childrenAliases);
                if (!owner) return;
                // A union holding an engine object (`Mesh | SceneNode`)
                // reads its list as a copy too, its kind the run's.
                if (!engineHandleKind(owner.type)) {
                    if (
                        owner.type.isUnion() &&
                        owner.type.types.some((each) => engineHandleKind(each))
                    )
                        refuse(value.node, RUNTIME_KIND_CHILD_PUSH_REFUSAL);
                    return;
                }
                // A parameter typed as any scene node, of the one kind
                // every call passes (`nodeParameterKinds`).
                const kinds = sceneNodeKinds(state, owner);
                const kind = kinds?.length === 1 ? kinds[0] : undefined;
                const pushed =
                    childPush(value) && state.discardedCalls.has(value);
                if (pushed && !kind)
                    refuse(value.node, RUNTIME_KIND_CHILD_PUSH_REFUSAL);
                if (pushed && kind) {
                    for (const feature of CHILD_PUSH.features(kind))
                        reachFeature(state, feature, value.node);
                    return;
                }
                refuse(
                    value.node,
                    "A scene node's children list changed other than by a push of one child, as a statement, onto a mesh's or a transform node's own list is not reached yet: the program reads the list as a copy.",
                );
            },
            () => undefined,
        );
    // A realm program runs as a window application:
    // its event loop and workers, the window its engine renders into, and
    // the RmlUi document that window hosts.
    if (state.facts.realm) {
        state.realmFrame = true;
        for (const feature of REALM_FEATURES)
            reachFeature(
                state,
                feature,
                state.facts.entryWrapper?.declaration ?? state.sourceFile,
            );
        state.realmFrame = false;
    }
    // The engine goes over the entities of a container the program makes.
    for (const { node } of ownContainers(state.program))
        reachFeature(state, "scene:node-transforms", node);
    body(state, state.program.entry);
    // A worker module's message listeners on its global (`self` or bare
    // `addEventListener("message", ...)` / `self.onmessage = ...`), each a
    // function literal: the worker's run once its parent posts, followed
    // in order after the module's own code.
    for (const fn of state.program.functions)
        walkFunction(fn, (value) => {
            let listenerExpr: IrExpression | undefined;
            if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                ((value.callee.name ===
                    "EventTarget.prototype.addEventListener" &&
                    value.callee.receiver !== undefined &&
                    isWorkerGlobal(value.callee.receiver)) ||
                    (value.callee.name === "addEventListener" &&
                        !value.callee.receiver &&
                        state.facts.realm)) &&
                generationValue(value.arguments[0]?.value ?? value) ===
                    "message" &&
                value.arguments[1] &&
                !value.arguments[1].spread
            ) {
                listenerExpr = value.arguments[1].value;
            } else if (
                value.kind === "assign" &&
                value.operator === undefined &&
                value.target.kind === "property" &&
                value.target.name === "onmessage" &&
                isWorkerGlobal(value.target.object)
            ) {
                listenerExpr = value.value;
            }
            if (!listenerExpr) return;
            const listener = unview(listenerExpr);
            if (listener.kind !== "closure") return;
            state.workerListener = listener.function;
            try {
                state.walk.follow(listener.function, [], [], value.node);
            } finally {
                state.workerListener = undefined;
            }
        });
    // A function followed per call path ran in order at each call it
    // followed; one also called out of run order is walked out of run
    // order at every call (`engineReach` runs again).
    for (const fn of state.followed)
        if (
            !calledOnce(state, fn) &&
            (state.callSites.get(fn) ?? []).some(
                (call) => !state.followedCalls.has(call),
            )
        )
            state.mixed.push(fn);
    // `engineReach` is about to retry with these functions unordered, dropping
    // this attempt's results: skip deferred functions, UI passes, and manifest build.
    if (state.mixed.length > 0) return undefined;
    // The functions run order did not follow, each after the callers
    // whose call sites bind its parameters. A function no run reaches
    // (`runningFunctions`: a module's export the program does not use)
    // never runs.
    const runs = runningFunctions(state.program);
    const deferred = new Set(
        state.program.functions.filter(
            (fn) =>
                fn !== state.program.entry &&
                fn !== state.facts.entryWrapper &&
                !state.followed.has(fn) &&
                runs.has(fn),
        ),
    );
    // Topological walk over `deferred` in O(V + E) via Kahn's algorithm,
    // breaking cycles by picking the first remaining deferred function.
    const inDegree = new Map<IrFunction, number>();
    const dependents = new Map<IrFunction, IrFunction[]>();
    for (const fn of deferred) {
        const seenCallers = new Set<IrFunction>();
        for (const caller of state.callers.get(fn) ?? []) {
            if (!deferred.has(caller) || seenCallers.has(caller)) continue;
            seenCallers.add(caller);
            let list = dependents.get(caller);
            if (!list) dependents.set(caller, (list = []));
            list.push(fn);
        }
        inDegree.set(fn, seenCallers.size);
    }
    const ready: IrFunction[] = [];
    let readyHead = 0;
    for (const fn of deferred) {
        if (inDegree.get(fn) === 0) ready.push(fn);
    }
    while (deferred.size > 0) {
        let next: IrFunction | undefined;
        while (readyHead < ready.length) {
            const candidate = ready[readyHead++]!;
            if (deferred.has(candidate)) {
                next = candidate;
                break;
            }
        }
        next ??= deferred.values().next().value;
        if (!next) break;
        deferred.delete(next);
        state.walk.reachUnorderedFunction(next);
        for (const dep of dependents.get(next) ?? []) {
            if (!deferred.has(dep)) continue;
            const remaining = (inDegree.get(dep) ?? 1) - 1;
            inDegree.set(dep, remaining);
            if (remaining === 0) ready.push(dep);
        }
    }
    // A glTF group's field, wherever it is stored (the writer runs at run
    // time). A group run order bound to a property one is its manager's,
    // which emission spells; another the reach does not tell apart from a
    // property group by its pinned type, where the program has those.
    for (const stored of state.groupFieldStores)
        refusalUnit(
            undefined,
            () => {
                if (stored.target.kind !== "property") return;
                const { name, object } = stored.target;
                if (
                    state.walk.boundValue(object)?.kind ===
                    "property-animation-group"
                )
                    return;
                if (stored.operator !== undefined)
                    refuse(
                        stored.node,
                        `Compound assignment is not supported for ${name}.`,
                    );
                if (state.propertyGroups)
                    refuse(
                        stored.node,
                        `${name} in a program with property animation groups is not reached yet.`,
                    );
                for (const feature of gltfGroupFieldStore(name)?.features ?? [])
                    reachFeature(state, feature, stored.node);
            },
            () => undefined,
        );
    // A list literal holding lights, data the run may add them from: each
    // light's slot its index in it (`recordDataLightSlot`); one only an unread local holds is none.
    const readLocals = new Set<IrLocal>();
    const unreadHeld = new Set<IrExpression>();
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "local")
                    readLocals.add(expression.local);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    unreadHeld.add(unview(statement.initializer));
            },
        );
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    readLocals.has(statement.local)
                )
                    unreadHeld.delete(unview(statement.initializer));
            },
        );
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "array" || unreadHeld.has(expression))
                return;
            expression.elements.forEach((element, index) => {
                if (element.spread) return;
                refusalUnit(
                    undefined,
                    () => {
                        const light = state.walk.runtimeValue(element.value);
                        if (light?.kind === "light")
                            state.sceneManifest.recordDataLightSlot(
                                light.value,
                                index,
                            );
                    },
                    () => undefined,
                );
            });
        });
    const hostPageMarkup = reachUiPostPasses(state);
    for (const call of state.unstoredAreaLightImages)
        refusalUnit(
            call.node,
            () =>
                refuse(
                    call.node,
                    "A processed area-light image other than stored to a light's emissionTexture is not spelled yet.",
                ),
            () => undefined,
        );
    const absorbed = absorbedFunctions(state.program, [
        ...state.prepared.keys(),
        ...state.consumedOptions,
    ]);
    const runtimeImages = [...hostPageMarkup.dynamicImageStores].some(
        (fn) => !absorbed.has(fn),
    );
    for (const { fn, expression, name } of state.intrinsicDemands)
        if (name !== undefined && !absorbed.has(fn))
            // A refusal of one call's features is that call's.
            refusalUnit(
                expression.node,
                () => {
                    // A method of the engine's surface canvas outside a
                    // realm runs on the engine, no document's
                    // (`eraseSurfaceCanvases`).
                    const receiver =
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver
                            ? unview(expression.callee.receiver)
                            : undefined;
                    const surface =
                        !state.facts.realm &&
                        !hostPageMarkup.surface &&
                        receiver?.kind === "local" &&
                        state.facts.surfaceCanvases.has(receiver.local);
                    const offscreen =
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        offscreen2DCall(name, expression.callee.receiver);
                    for (const feature of INTRINSIC_FEATURES.get(name) ?? [])
                        if (!(surface || offscreen) || feature !== "ui:rml")
                            reachFeature(state, feature, expression.node);
                    if (expression.kind === "call")
                        for (const feature of intrinsicCallFeatures(
                            name,
                            expression.callee.kind === "intrinsic"
                                ? expression.callee.receiver
                                : undefined,
                            expression.arguments,
                            state.checker,
                        ))
                            reachFeature(state, feature, expression.node);
                    // An object URL can supply an img's pixels without a
                    // packaged file. Downloads alone need no raster codecs.
                    if (runtimeImages && name === "URL.createObjectURL")
                        reachFeature(
                            state,
                            "browser:image-bitmap",
                            expression.node,
                        );
                    // A decode's decoders, those of the files its bytes may
                    // be (`decodedAudioCodecs`); an Audio element's source is
                    // any packaged one.
                    const decodes =
                        name === "BaseAudioContext.prototype.decodeAudioData" &&
                        expression.kind === "call";
                    if (decodes || name === "Audio")
                        for (const codec of decodedAudioCodecs(
                            decodes
                                ? fetchedBytesFiles(
                                      state,
                                      expression.arguments[0]?.value,
                                  )
                                : undefined,
                            state.options.fileName,
                        ))
                            reachFeature(
                                state,
                                `audio:decode-${codec}`,
                                expression.node,
                            );
                },
                () => undefined,
            );
    // An ungated realm program run as a plain engine program (no operation of its own needs an application realm) would
    // capture the window's first frame, before its entry draws.
    if (state.facts.ungatedAwait && !state.operationRealm)
        refusalUnit(
            state.facts.ungatedAwait,
            () =>
                refuse(
                    state.facts.ungatedAwait!,
                    "An engine program kept asynchronous past an await the IR does not settle, without a canvas ready gate, is not reached yet: its window realm's capture would precede its first drawn frame.",
                ),
            () => undefined,
        );
    // `disposeScene` disposes the scene's frame graph, each task its targets.
    if (
        state.features.has("scene:disposal") &&
        state.features.has("frame-graph:resources")
    )
        reachFeature(state, "frame-graph:disposal");
    // The GPU task timer brackets the scene's frame graph tasks
    // (`gpuTaskTimerExecute`): a program timing them, wherever it reaches
    // the timing, registers each scene through its default render task.
    if (state.features.has("engine:gpu-task-timing"))
        for (const registration of state.sceneRegistrations) {
            for (const feature of DEFAULT_TASK_SCENE_REGISTRATION.features)
                reachFeature(state, feature, registration.node);
            state.storeSpellings.set(registration, {
                kind: STORE_SPELLING_KIND.defaultTaskSceneRegistration,
            });
        }
    // A render target read through a value whose type does not name it.
    if (state.features.has("frame-graph:resources"))
        for (const fn of state.program.functions)
            walkFunction(fn, (value) => {
                if (
                    value.kind === "property" &&
                    Object.hasOwn(RENDER_TARGET_READS, value.name) &&
                    presentEngineHandleKind(value.object.type) === undefined
                )
                    reachFeature(
                        state,
                        RENDER_TARGET_STATE_FEATURE,
                        value.node,
                    );
            });
    // A trial `engineReach` runs again leaves the program as it found it.
    if (state.mixed.length === 0) {
        settleComposedOptions(state);
        eraseGenerated(state);
    }
    const environments = sceneEnvironments(state);
    settleLateChanges(state, environments);
    recordEnvironmentlessScenes(state, environments);
    recordToneMappingCurves(state);
    state.sceneManifest.settle();
    // The KTX2 images the program's packaged bytes hold, where a load
    // selects one by content (`demandContentImages`), packaged once the
    // walk is done.
    state.assetRegistry.registerContentImages();
    const positions = (nodes: readonly ts.Node[]): Set<number> =>
        new Set(nodes.map((node) => node.pos));
    // A program drawing from `Math.random` draws from the seeded JS
    // generator (`random_js`), as a live pure-2D binding does.
    for (const fn of state.program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Math.random"
            )
                state.jsRandomReached = true;
            if (
                value.kind === "property" &&
                value.name === ENGINE_MEMBER_DISPATCH.msaaSamples &&
                !state.storeSpellings.has(value)
            )
                refusalUnit(
                    undefined,
                    () =>
                        recordEngineMsaaSamples(
                            state,
                            state.walk.runtimeValue(value.object),
                            value,
                        ),
                    () => undefined,
                );
        });
    for (const builder of state.volumetricFogs) {
        if (builder.sunUnknown) {
            const recorded = state.sceneManifest.shadowFiltersForLight();
            if (recorded.length > 0)
                builder.sunShadowChoices = ["none", ...recorded];
        }
        if (builder.sunShadowType === "none" && builder.sunIdentity) {
            const recorded = state.sceneManifest.shadowFiltersForLight(
                builder.sunIdentity,
            );
            if (recorded.length > 0) {
                builder.sunShadowType = recorded[0]!;
                if (recorded.length > 1)
                    builder.sunShadowChoices = ["none", ...recorded];
            } else if (builder.sunIdentity.shadowGeneratorIndex !== undefined) {
                builder.sunShadowType =
                    state.sceneManifest.shadowGeneratorFilter(
                        builder.sunIdentity.shadowGeneratorIndex,
                    );
            }
        }
        const lightCookies =
            builder.sceneValue !== undefined
                ? state.lightCookieScenes.has(builder.sceneValue)
                : state.lightCookieScenes.size > 0 ||
                  state.hasUnknownLightCookieScene;
        const dust = builder.dust === true;
        const recordVariant = (
            rayDistanceSampling: boolean,
            temporalReprojection: boolean,
            sunShadowType: "none" | "esm" | "pcf" | "csm",
            density: FogDensityChoice,
            volumes: VolumetricFogReachBuilder["volumes"],
        ): number => {
            const key = JSON.stringify({
                depthMapping: builder.depthMapping,
                rayDistanceSampling,
                temporalReprojection,
                densityShader: density.shader,
                densityUniformFloatCount: density.uniformFloatCount,
                densitySampleExpression: density.sampleExpression,
                sunShadowType,
                selfShadow: builder.selfShadow,
                farField: builder.farField,
                shadowControls: builder.shadowControls,
                lightCookies,
                dust,
                mediumTerms: builder.mediumTerms,
                volumes,
                selectedLights: builder.selectedLights,
                clusteredLights: builder.clusteredLights,
                samples: builder.samples,
            });
            return state.sceneManifest.recordVolumetricFogProgram({
                key,
                depthMapping: builder.depthMapping,
                rayDistanceSampling,
                temporalReprojection,
                densityShader: density.shader,
                densityUniformFloatCount: density.uniformFloatCount,
                densitySampleExpression: density.sampleExpression,
                sunShadowType,
                selfShadow: builder.selfShadow,
                farField: builder.farField,
                ...(builder.shadowControls ? { shadowControls: true } : {}),
                ...(lightCookies ? { lightCookies: true } : {}),
                ...(dust ? { dust: true } : {}),
                mediumTerms: builder.mediumTerms,
                volumes,
                selectedLights: builder.selectedLights,
                clusteredLights: builder.clusteredLights,
                samples: builder.samples,
            });
        };

        const rayChoices = builder.rayDistanceChoices ?? [
            builder.rayDistanceSampling,
        ];
        const temporalChoices = builder.temporalChoices ?? [
            builder.temporalReprojection,
        ];
        const shadowChoices = builder.sunShadowChoices ?? [
            builder.sunShadowType,
        ];
        const densityChoices = builder.densityChoices ?? [builder.density];
        const isMatrix =
            rayChoices.length > 1 ||
            temporalChoices.length > 1 ||
            shadowChoices.length > 1 ||
            densityChoices.length > 1;
        if (!isMatrix) {
            builder.programId = recordVariant(
                builder.rayDistanceSampling,
                builder.temporalReprojection,
                builder.sunShadowType,
                builder.density,
                builder.volumes,
            );
        } else {
            const variants: NonNullable<
                VolumetricFogReachBuilder["variantPrograms"]
            > = [];
            for (const ray of rayChoices) {
                for (const temporal of temporalChoices) {
                    for (const shadow of shadowChoices) {
                        for (
                            let dIdx = 0;
                            dIdx < densityChoices.length;
                            ++dIdx
                        ) {
                            const d = densityChoices[dIdx]!;
                            const pid = recordVariant(
                                ray,
                                temporal,
                                shadow,
                                d,
                                null,
                            );
                            variants.push({
                                ray,
                                temporal,
                                shadow,
                                densityIndex: d.shader === null ? -1 : dIdx,
                                hasVolumes: false,
                                programId: pid,
                            });
                            if (d.shader === null && builder.volumes !== null) {
                                const vpid = recordVariant(
                                    ray,
                                    temporal,
                                    shadow,
                                    d,
                                    builder.volumes,
                                );
                                variants.push({
                                    ray,
                                    temporal,
                                    shadow,
                                    densityIndex: -1,
                                    hasVolumes: true,
                                    programId: vpid,
                                });
                            }
                        }
                    }
                }
            }
            builder.variantPrograms = variants;
            builder.programId = variants[0]?.programId ?? 0;
        }
    }
    // Intrinsic calls can reach the document after the host markup pass.
    const hostUiLines =
        state.options.hostPage?.hostUi?.languageOnly &&
        !state.features.has("ui:rml")
            ? []
            : [...hostPageMarkup.lines];
    if (state.features.has("browser:file-system"))
        hostUiLines.push("bbl::ir::install_directory_picker();");
    if (
        state.facts.realm &&
        state.options.mirrorPublicDir &&
        state.options.publicDir &&
        (state.features.has("platform:http") ||
            state.features.has("audio:static-sound") ||
            state.features.has("audio:streaming-sound") ||
            state.features.has("audio:media-element"))
    ) {
        const urls = state.mirrorPublicDirUrls("fetch");
        if (urls && urls.length > 0) {
            const candidates = urls
                .map((requested) => ({
                    logicalSource: requested,
                    output: packagedFetchCandidate(
                        state,
                        packagedModuleUrl(requested),
                    ).output,
                }))
                .filter((candidate) => candidate.output !== "");
            if (candidates.length > 0) {
                state.features.add("platform:packaged-fetch");
                const site =
                    state.featureSites.get("audio:static-sound") ??
                    state.featureSites.get("audio:streaming-sound") ??
                    state.featureSites.get("audio:media-element") ??
                    state.featureSites.get("platform:http");
                if (site && !state.featureSites.has("platform:packaged-fetch"))
                    state.featureSites.set("platform:packaged-fetch", site);
                const context = {
                    cppString: stringLiteral,
                    options: state.options,
                };
                const entries = packagedResponseEntries(context, candidates);
                hostUiLines.push(
                    `        { static const std::array<bbl::pal::PackagedFetchEntry, ${entries.length}> packaged_responses_table{{${entries.join(", ")}}}; static_cast<void>(${packagedResponsesRegistrationCpp(context, "packaged_responses_table")}); }`,
                );
            }
        }
    }
    lowerShaderMaterialViews(state);
    return {
        features: state.features,
        featureSites: state.featureSites,
        sceneManifest: state.sceneManifest,
        assets: state.assets,
        assetPayloads: state.assetPayloads,
        prepared: state.prepared,
        callbacks: state.callbacks,
        preparedCalls: state.preparedCalls,
        heldResults: state.heldResults,
        runtimeMeshes: state.runtimeMeshes,
        storeSpellings: state.storeSpellings,
        taskTextures: state.taskTextures,
        taskTargets: state.taskTargets,
        engineMsaaSamples: state.engineMsaaSamples,
        engineCreation: state.engineCreation,
        hostUi: hostUiLines,
        pageSurface: hostPageMarkup.surface,
        absorbed: absorbedFunctions(state.program, [
            ...state.prepared.keys(),
            ...state.consumedOptions,
        ]),
        nodeParameterKinds: state.nodeParameterKinds,
        passedHandleParameters: state.passedHandleParameters,
        pickInputs: state.pickInputs,
        keyedStores: state.keyedStores,
        shaderViewDerivations: state.shaderViewDerivations,
        heldViewDefinitions: state.heldViewDefinitions,
        jsRandomReached: state.jsRandomReached,
        adaptations: (ordered) =>
            compileAdaptations(
                {
                    hasMainEntry: state.facts.entryWrapper !== undefined,
                    erasedBrowserExpressions: positions(
                        state.facts.erasedBrowser,
                    ),
                    unwrappedAwaitExpressions: positions(
                        state.facts.settledAwaits,
                    ),
                    fileReaderReached: someExpression(
                        state.program,
                        (expression) =>
                            expression.kind === "new-intrinsic" &&
                            expression.name === "FileReader",
                    ),
                    jsRandomReached: state.jsRandomReached,
                    browserTextureFunctions: new Set(
                        state.bakedTextures.producers,
                    ),
                    executedVideoFunctions: state.bakedVideoProducers,
                    canvasReadbackFunctions: new Set(
                        state.bakedReadbacks.producers,
                    ),
                    assets: state.assets,
                    sceneManifest: state.sceneManifest,
                    ui: { styles: state.uiStyles },
                },
                ordered,
            ),
    };
}
