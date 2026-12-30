/**
 * What a scene has composed once the program certainly registered it: in run
 * order, or by a function the reach walks out of run order (`bindAtRunTime`),
 * at whose call `ReachState.registered` tells nothing yet.
 *
 * The pin composes a material when its scene is registered, and reads the
 * options composition depends on (`setPbrAlphaCutoff`, `setShadowOnly`, a
 * bound texture) no more until something composes it again. After a
 * registration in run order such an option is refused. After such a function
 * it is only where the program certainly composed the material before:
 * anywhere else the order is not known.
 *
 * The walk notes what run order tells. What code out of run order may have
 * changed before the option is known once every function is walked, where the
 * options are settled (`settleComposedOptions`).
 */
import type ts from "typescript";
import type {
    AssetMeshWalk,
    CompileAsset,
    ObjectFacts,
} from "../compiler/types.js";
import { BENT_NORMALS_ORDER_REFUSAL } from "../engine-operations.js";
import {
    onEveryPath,
    type Reached,
    type ReachState,
    type SceneTopology,
    sceneValue,
    THIN_INSTANCE_OPERATIONS,
} from "./engine-reach-state.js";
import { engineCallName, unview } from "./engine.js";
import type { IrExpression, IrFunction, IrLocal } from "./model.js";
import {
    blockDoes,
    leavesBlock,
    ProgramRuns,
    promisedCall,
    type Sought,
    type Waiting,
    waitedFor,
} from "./program-runs.js";
import { refuse } from "./refusal.js";
import { materialWrites, REGISTERS } from "./scene-environments.js";
import { argumentAt } from "./walk.js";

/** A loaded container: its document, and which of the document's it is. */
interface Container {
    readonly asset: CompileAsset;
    readonly container: number;
}

/** What scenes draw: meshes, by index, and loaded containers. */
interface Draws {
    readonly meshes: Set<number>;
    readonly containers: Set<Container>;
}

/** What a scene composes where the program registers it. */
interface Composition {
    readonly scene: ObjectFacts;
    readonly topology: SceneTopology;
    readonly meshes: ReadonlyMap<number, ObjectFacts>;
    readonly containers: ReadonlySet<Container>;
}

/** An option composition reads, set in run order on what a registered scene composed. */
interface ComposedOption {
    readonly site: IrExpression;
    readonly message: string;
    /** The meshes composed with its material; none for a loaded container's materials. */
    readonly meshes: readonly number[];
}

/** What the walk notes of the scenes the program certainly registers. */
export interface BuiltMaterials {
    /** The meshes, by index, the materials and the scenes run order makes, each once. */
    readonly made: Set<number | ObjectFacts>;
    /** What run order adds to each scene. */
    readonly added: Map<SceneTopology, Draws>;
    /** What `scenes` composed, until run order removes it or gives a mesh another material: the material of each mesh, and containers. */
    readonly meshes: Map<number, ObjectFacts>;
    readonly containers: Set<Container>;
    /** The scenes certainly registered, each made once. */
    readonly scenes: Set<SceneTopology>;
    /** Whether a registration certainly ran, of a scene the walk knows or not. */
    registered: boolean;
    /** The `try` blocks the walk is in that a `throw` may leave for a handler. */
    leftByThrow: number;
    /** The registering calls whose promises run order does not wait for where it makes them, with what each composes. */
    readonly promised: Map<IrExpression, readonly (Composition | undefined)[]>;
    /** The changes of what a mesh draws with, or of what a scene draws, that `meshes` and `added` tell. */
    readonly followed: Set<ts.Node>;
    /** Those they do not, with the meshes each changes; undefined for any. */
    readonly changed: Map<ts.Node, Set<number> | undefined>;
    /** The operations after which a registered scene may compose a material again. */
    readonly recompositions: Set<IrExpression>;
    readonly options: ComposedOption[];
    /** The first `enableBentNormals`: the `scenes` before it, and whether a registration comes before it. */
    bentNormals?: {
        readonly site: IrExpression;
        readonly after: ReadonlySet<SceneTopology>;
        readonly late: boolean;
    };
}

export const newBuiltMaterials = (): BuiltMaterials => ({
    made: new Set(),
    added: new Map(),
    meshes: new Map(),
    containers: new Set(),
    scenes: new Set(),
    registered: false,
    leftByThrow: 0,
    promised: new Map(),
    followed: new Set(),
    changed: new Map(),
    recompositions: new Set(),
    options: [],
});

/** The operations after which a scene draws something no more. */
const REMOVES: ReadonlySet<string> = new Set([
    "disposeScene",
    "removeFromScene",
    "unregisterScene",
]);

/** The operations, those on thin instances apart, after which a registered scene may compose a material it has, or draw it no more. */
const RECOMPOSES: ReadonlySet<string> = new Set([
    ...REMOVES,
    "addToScene",
    "rebuildMaterial",
    "rebuildSceneRenderables",
]);

/** Whether the run always comes where the walk is. */
const certain = (state: ReachState): boolean =>
    onEveryPath(state) && state.built.leftByThrow === 0;

const containerOf = (value: Reached | undefined): Container | undefined =>
    value?.kind === "asset" && value.asset && value.container !== undefined
        ? { asset: value.asset, container: value.container }
        : undefined;

const sameContainer =
    (one: { asset: CompileAsset; container?: number | undefined }) =>
    (other: Container): boolean =>
        other.asset === one.asset && other.container === one.container;

/** Notes a change at `node`: `followed` in run order, or one of `mesh`, any where it is not known. */
function noteChange(
    { built }: ReachState,
    node: ts.Node,
    followed: boolean,
    mesh?: number,
): void {
    if (followed && !built.changed.has(node)) {
        built.followed.add(node);
        return;
    }
    built.followed.delete(node);
    const known = built.changed.get(node);
    built.changed.set(
        node,
        mesh === undefined || (built.changed.has(node) && !known)
            ? undefined
            : (known ?? new Set()).add(mesh),
    );
}

/** Notes what the engine operation `call`, `name`, does to what scenes draw and compose. */
export function noteRecomposition(
    state: ReachState,
    call: IrExpression,
    name: string,
    args: readonly (Reached | undefined)[],
    atRunTime: boolean,
): void {
    const { built } = state;
    if (RECOMPOSES.has(name) || THIN_INSTANCE_OPERATIONS.has(name))
        built.recompositions.add(call);
    const [scene, node] = args;
    const topology = sceneValue(scene)?.sceneTopologyState;
    const container = containerOf(node);
    const followed = !atRunTime && certain(state);
    if (name === "addToScene" && topology && followed) {
        const added = built.added.get(topology) ?? {
            meshes: new Set(),
            containers: new Set(),
        };
        if (node?.kind === "mesh") added.meshes.add(node.sceneMeshIndex);
        if (container) added.containers.add(container);
        built.added.set(topology, added);
    }
    if (!REMOVES.has(name)) return;
    if (name !== "removeFromScene") {
        noteChange(state, call.node, followed && topology !== undefined);
        const drawn = topology && built.added.get(topology);
        drawn?.meshes.forEach((mesh) => built.meshes.delete(mesh));
        drawn?.containers.forEach((each) => built.containers.delete(each));
        if (topology) built.added.delete(topology);
        return;
    }
    // Neither draws with a material.
    if (node?.kind === "light" || node?.kind === "camera") return;
    const mesh = node?.kind === "mesh" ? node.sceneMeshIndex : undefined;
    noteChange(
        state,
        call.node,
        followed && (mesh !== undefined || container !== undefined),
        mesh,
    );
    for (const { meshes, containers } of [built, ...built.added.values()]) {
        if (mesh !== undefined) meshes.delete(mesh);
        for (const each of containers)
            if (container && sameContainer(container)(each))
                containers.delete(each);
    }
}

/** Notes the store at `node`, in run order or not (`ordered`), of the material of `mesh`, any where it is not known. */
export function noteMaterialChange(
    state: ReachState,
    node: ts.Node,
    ordered: boolean,
    mesh?: number,
): void {
    noteChange(
        state,
        node,
        ordered && certain(state) && mesh !== undefined,
        mesh,
    );
    if (mesh !== undefined) state.built.meshes.delete(mesh);
}

/** Notes what an operation of run order made. */
export function noteMade(state: ReachState, made: Reached | undefined): void {
    if (!certain(state)) return;
    if (made?.kind === "mesh") state.built.made.add(made.sceneMeshIndex);
    if (made?.kind === "material" || made?.kind === "scene")
        state.built.made.add(made.value);
}

/** How the walk reads a value and the program function a call runs. */
interface Reads {
    readonly value: (value: IrExpression) => Reached | undefined;
    readonly callee: (value: IrExpression) => IrFunction | undefined;
}

/** What registers `scene`, any where it is undefined, in a function whose parameters are `given`, called from those `running`. */
function registration(
    scene: SceneTopology | undefined,
    reads: Reads,
    given: ReadonlyMap<IrLocal, Reached | undefined>,
    running: ReadonlySet<IrFunction>,
): Sought {
    const valueOf = (value: IrExpression | undefined): Reached | undefined => {
        const read = value && unview(value);
        return read?.kind === "local" && given.has(read.local)
            ? given.get(read.local)
            : read && reads.value(read);
    };
    return {
        does: (value, waiting) =>
            REGISTERS.has(engineCallName(value) ?? "")
                ? waiting !== undefined &&
                  (!scene ||
                      sceneValue(valueOf(argumentAt(value, 0)))
                          ?.sceneTopologyState === scene)
                : undefined,
        called: (call, waiting) => {
            const fn = waiting && reads.callee(call);
            return (
                fn !== undefined &&
                call.kind === "call" &&
                !running.has(fn) &&
                registers(
                    scene,
                    fn,
                    call.arguments.map((each) => valueOf(each.value)),
                    reads,
                    waiting?.handled === true,
                    new Set([...running, fn]),
                )
            );
        },
        stops: leavesBlock,
        handles: true,
    };
}

/** Whether every run of `fn` has registered `scene` once what it returns settles, its failure being `handled`. */
function registers(
    scene: SceneTopology | undefined,
    fn: IrFunction,
    args: readonly (Reached | undefined)[],
    reads: Reads,
    handled: boolean,
    running: ReadonlySet<IrFunction> = new Set([fn]),
): boolean {
    if (fn.generator) return false;
    const given = new Map(
        fn.parameters.map(({ local, initializer, rest }, index) => [
            local,
            rest || local.reassigned
                ? undefined
                : (args[index] ?? (initializer && reads.value(initializer))),
        ]),
    );
    return blockDoes(
        fn.body,
        registration(scene, reads, given, running),
        handled,
    );
}

/** How run order waits for the promise `value` gives, where the walk is: by the functions it follows, where they return it. */
function waitedInOrder(
    state: ReachState,
    value: IrExpression,
): Waiting | undefined {
    let waiting = waitedFor(value);
    for (const fn of [...state.following].reverse()) {
        if (!waiting?.returned) break;
        const call = state.callSites.get(fn)?.[0];
        const outer = call && waitedFor(call);
        waiting = outer && {
            returned: outer.returned,
            handled: outer.handled || waiting.handled,
        };
    }
    return waiting?.returned ? undefined : waiting;
}

/** What `scene`, which run order makes once, composes where the walk is; undefined for another. */
function composition(
    { built, meshMaterials }: ReachState,
    scene: ObjectFacts | undefined,
): Composition | undefined {
    const topology = scene?.sceneTopologyState;
    if (!topology || !built.made.has(scene)) return undefined;
    const added = built.added.get(topology);
    const meshes = new Map<number, ObjectFacts>();
    for (const mesh of added?.meshes ?? []) {
        const material = meshMaterials.get(mesh);
        if (
            material?.kind === "material" &&
            built.made.has(mesh) &&
            built.made.has(material.value)
        )
            meshes.set(mesh, material.value);
    }
    return {
        scene,
        topology,
        meshes,
        containers: added?.containers ?? new Set(),
    };
}

/** Notes that a registration ran, which had the program compose `compositions`. */
function compose(
    { built }: ReachState,
    compositions: readonly (Composition | undefined)[],
): void {
    built.registered = true;
    for (const each of compositions) {
        if (!each) continue;
        built.scenes.add(each.topology);
        each.meshes.forEach((material, mesh) =>
            built.meshes.set(mesh, material),
        );
        each.containers.forEach((container) => built.containers.add(container));
    }
}

/** Notes what `call`, of `fn` and not followed, certainly has its scenes compose. */
export function noteBuilt(
    state: ReachState,
    call: IrExpression,
    fn: IrFunction,
    args: readonly (Reached | undefined)[],
    reads: Reads,
): void {
    if (!certain(state)) return;
    const waiting = waitedInOrder(state, call);
    const handled = !waiting || waiting.handled || state.handledTries > 0;
    const does = (scene?: SceneTopology): boolean =>
        registers(scene, fn, args, reads, handled);
    if (!does()) return;
    const compositions = state.scenes
        .filter(
            ({ value: { sceneTopologyState } }) =>
                sceneTopologyState && does(sceneTopologyState),
        )
        .map(({ value }) => composition(state, value));
    if (waiting) compose(state, compositions);
    else state.built.promised.set(call, compositions);
}

/** Notes the wait, where run order comes to it, for the promise `value` reads a local for: what the program changed since its call may be composed or not. */
export function noteSettled(
    state: ReachState,
    value: IrExpression & { kind: "local" },
): void {
    const { promised } = state.built;
    const call = promised.size > 0 ? promisedCall(value.local) : undefined;
    const compositions = call && promised.get(call);
    if (!compositions || !certain(state) || !waitedInOrder(state, value))
        return;
    compose(
        state,
        compositions.map((each) => {
            const now = composition(state, each?.scene);
            return (
                each &&
                now && {
                    ...each,
                    meshes: new Map(
                        [...each.meshes].filter(
                            ([mesh, material]) =>
                                now.meshes.get(mesh) === material,
                        ),
                    ),
                    containers: new Set(
                        [...each.containers].filter((container) =>
                            now.containers.has(container),
                        ),
                    ),
                }
            );
        }),
    );
}

/** Notes what the registration `call` has `scene` compose, where run order walks it. */
export function noteRegistered(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    if (certain(state) && waitedInOrder(state, call))
        compose(state, [composition(state, sceneValue(scene))]);
}

/** Notes, in run order, an option composition reads, set at `site` on a `material` a registered scene composed. */
export function noteComposedOption(
    state: ReachState,
    material: Reached | undefined,
    site: IrExpression,
    message: string,
): void {
    if (state.unorderedDepth > 0 || material?.kind !== "material") return;
    const meshes = [...state.built.meshes].flatMap(([mesh, composed]) =>
        composed === material.value ? [mesh] : [],
    );
    if (meshes.length > 0) state.built.options.push({ site, message, meshes });
}

/** Notes an option composition reads, set at `site` on the materials of a loaded container a registered scene composed, by a walk of it run order runs (`definiteBody`). */
export function noteComposedContainer(
    state: ReachState,
    walk: AssetMeshWalk,
    site: IrExpression,
    message: string,
): void {
    if ([...state.built.containers].some(sameContainer(walk)))
        state.built.options.push({ site, message, meshes: [] });
}

/** Whether `built` holds every scene the walk has made. */
export function everySceneBuilt(
    { scenes }: ReachState,
    built: ReadonlySet<SceneTopology>,
): boolean {
    return (
        scenes.length > 0 &&
        scenes.every(
            ({ value: { sceneTopologyState } }) =>
                sceneTopologyState && built.has(sceneTopologyState),
        )
    );
}

/** Notes `enableBentNormals` in run order: the first one installs the hooks. */
export function noteBentNormals(state: ReachState, site: IrExpression): void {
    state.built.bentNormals ??= {
        site,
        after: new Set(state.built.scenes),
        late: state.registered || state.started || state.built.registered,
    };
}

/**
 * Refuses the options the walk noted, but one no mesh certainly composed
 * before it: what the walk does not follow may have given each another
 * material, or removed it, before the option.
 *
 * Bent normals enabled once the program composed every material reach none,
 * as in the pin: generation then composes without them. Enabled after a
 * registration and before another material composes, they reach some and not
 * others, which generation does not represent.
 */
export function settleComposedOptions(state: ReachState): void {
    const { options, bentNormals, changed, followed, recompositions } =
        state.built;
    if (options.length === 0 && !bentNormals) return;
    const runs = new ProgramRuns(state);
    const stores = materialWrites(state);
    const unknown = [
        ...stores,
        ...[...recompositions].filter(({ node }) => changed.has(node)),
    ].filter(({ node }) => !followed.has(node));
    for (const { site, message, meshes } of options) {
        const before = unknown.filter((each) => runs.mayRunBefore(each, site));
        const kept = (mesh?: number): boolean =>
            before.every(({ node }) => {
                const known = changed.get(node);
                return known && (mesh === undefined || !known.has(mesh));
            });
        if (meshes.length > 0 ? meshes.some(kept) : kept())
            refuse(site.node, message);
    }
    if (!bentNormals) return;
    if (
        everySceneBuilt(state, bentNormals.after) &&
        ![...stores, ...recompositions].some((each) =>
            runs.mayRunAfter(each, bentNormals.site),
        )
    ) {
        state.features.delete("material:bent-normal");
        state.featureSites.delete("material:bent-normal");
    } else if (bentNormals.late)
        refuse(bentNormals.site.node, BENT_NORMALS_ORDER_REFUSAL);
}
