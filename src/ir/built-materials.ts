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
 */
import ts from "typescript";
import type { CompileAsset, ObjectFacts } from "../compiler/types.js";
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
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrStatement,
} from "./model.js";
import { refuse } from "./refusal.js";
import { awaitedPromises, REGISTERS } from "./scene-environments.js";
import { argumentAt, nestedBlocks } from "./walk.js";

/** What the walk notes of the scenes the program certainly registers. */
export interface BuiltMaterials {
    /** The meshes, by index, the materials and the scenes run order makes, each once. */
    readonly made: Set<number | ObjectFacts>;
    /** The meshes of `scenes`, by index, each with the material composed for it, until run order gives it another or removes it. */
    readonly meshes: Map<number, ObjectFacts>;
    /** Those scenes and the ones registered in run order, each made once. */
    readonly scenes: Set<SceneTopology>;
    /** Whether a registration certainly ran, of a scene the walk knows or not. */
    registered: boolean;
    /** Whether run order removes from a scene something the walk knows no mesh of. */
    removed: boolean;
    /** The first `enableBentNormals`: the `scenes` before it, and where it stands when a registration comes before it. */
    bentNormals?: {
        readonly after: ReadonlySet<SceneTopology>;
        readonly late?: ts.Node;
    };
    /** Whether something may compose a material of a registered scene again. */
    recomposed: boolean;
}

export const newBuiltMaterials = (): BuiltMaterials => ({
    made: new Set(),
    meshes: new Map(),
    scenes: new Set(),
    registered: false,
    removed: false,
    recomposed: false,
});

/** The operations after which a scene draws a mesh no more. */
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

/** Notes that the walk came to the engine operation `name`. */
export function noteRecomposition(
    state: ReachState,
    name: string,
    args: readonly (Reached | undefined)[],
    atRunTime: boolean,
): void {
    if (RECOMPOSES.has(name) || THIN_INSTANCE_OPERATIONS.has(name))
        if (atRunTime || state.built.registered) state.built.recomposed = true;
    if (atRunTime || !REMOVES.has(name)) return;
    const removed = name === "removeFromScene" ? args[1] : undefined;
    if (removed?.kind === "mesh") {
        state.built.meshes.delete(removed.sceneMeshIndex);
        for (const meshes of state.addedMeshes.values())
            meshes.delete(removed.sceneMeshIndex);
    } else {
        state.built.meshes.clear();
        for (const meshes of state.addedMeshes.values()) meshes.clear();
        state.built.removed = true;
    }
}

/** Notes a change of what a mesh draws with, any one where `mesh` is not known; one in run order before every registration recomposes nothing. */
export function noteMaterialChange(
    state: ReachState,
    ordered: boolean,
    mesh?: number,
): void {
    if (!ordered || state.built.registered) state.built.recomposed = true;
    if (mesh !== undefined) state.built.meshes.delete(mesh);
    else if (ordered) state.built.meshes.clear();
}

/** Notes what an operation of run order made. */
export function noteMade(state: ReachState, made: Reached | undefined): void {
    if (!onEveryPath(state)) return;
    if (made?.kind === "mesh") state.built.made.add(made.sceneMeshIndex);
    if (made?.kind === "material" || made?.kind === "scene")
        state.built.made.add(made.value);
}

/** How the walk reads a value and the program function a call runs. */
interface Reads {
    readonly value: (value: IrExpression) => Reached | undefined;
    readonly callee: (value: IrExpression) => IrFunction | undefined;
}

/** Whether running `statement` may leave its function: by a `throw` too where one is `caught`. */
function mayLeave(statement: IrStatement, caught: boolean): boolean {
    return (
        statement.kind === "return" ||
        (caught && statement.kind === "throw") ||
        nestedBlocks(statement).some((block) =>
            block.statements.some((each) => mayLeave(each, caught)),
        )
    );
}

/**
 * Whether the program waits, where it stands, for the promise `node` gives:
 * the source tells, as generation drops an await nothing suspends at.
 */
function awaitedHere(node: ts.Node): boolean {
    const parent = node.parent as ts.Node | undefined;
    if (!parent) return false;
    if (ts.isParenthesizedExpression(parent)) return awaitedHere(parent);
    if (ts.isAwaitExpression(parent)) return true;
    const list = ts.isArrayLiteralExpression(parent) && parent.parent;
    return (
        list &&
        ts.isCallExpression(list) &&
        list.expression.getText() === "Promise.all" &&
        awaitedHere(list)
    );
}

/** The scenes every run of `fn` has registered once what it returns settles, undefined for one `reads` does not know. */
function scenesRegistered(
    state: ReachState,
    fn: IrFunction,
    args: readonly (Reached | undefined)[],
    reads: Reads,
    running: ReadonlySet<IrFunction> = new Set(),
): (Reached | undefined)[] {
    if (fn.generator || running.has(fn)) return [];
    const given = new Map<IrLocal, Reached | undefined>(
        fn.parameters.map(({ local, initializer, rest }, index) => [
            local,
            rest || local.reassigned
                ? undefined
                : (args[index] ?? (initializer && reads.value(initializer))),
        ]),
    );
    const valueOf = (value: IrExpression | undefined): Reached | undefined => {
        const read = value && unview(value);
        return read?.kind === "local" && given.has(read.local)
            ? given.get(read.local)
            : read && reads.value(read);
    };
    const found: (Reached | undefined)[] = [];
    /** Whether the run always comes to the end of `statements`. */
    const run = (statements: readonly IrStatement[]): boolean =>
        statements.every((statement) => {
            if (statement.kind === "block")
                return run(statement.body.statements);
            const evaluated =
                statement.kind === "expression" || statement.kind === "return"
                    ? statement.value
                    : statement.kind === "declare"
                      ? statement.initializer
                      : undefined;
            const value = evaluated && unview(evaluated);
            for (const call of value
                ? awaitedPromises(value.kind === "await" ? value.value : value)
                : []) {
                if (statement.kind !== "return" && !awaitedHere(call.node))
                    continue;
                if (REGISTERS.has(engineCallName(call) ?? "")) {
                    found.push(valueOf(argumentAt(call, 0)));
                    continue;
                }
                const called = reads.callee(call);
                if (called && call.kind === "call")
                    found.push(
                        ...scenesRegistered(
                            state,
                            called,
                            call.arguments.map((each) => valueOf(each.value)),
                            reads,
                            new Set([...running, fn]),
                        ),
                    );
            }
            return !mayLeave(statement, state.handledTries > 0);
        });
    run(fn.body.statements);
    return found;
}

/** Notes what `call`, of `fn` and not followed, certainly has its scenes compose. */
export function noteBuilt(
    state: ReachState,
    call: IrExpression,
    fn: IrFunction,
    args: readonly (Reached | undefined)[],
    reads: Reads,
): void {
    if (!onEveryPath(state) || !awaitedHere(call.node)) return;
    for (const scene of scenesRegistered(state, fn, args, reads))
        noteBuiltScene(state, scene);
}

/** Notes what the registration `call` has `scene` compose, where run order walks it. */
export function noteRegistered(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    if (onEveryPath(state) && awaitedHere(call.node))
        noteBuiltScene(state, scene);
}

function noteBuiltScene(state: ReachState, scene: Reached | undefined): void {
    const { built } = state;
    built.registered = true;
    const value = sceneValue(scene);
    const topology = value?.sceneTopologyState;
    if (!topology || !built.made.has(value)) return;
    built.scenes.add(topology);
    for (const mesh of state.addedMeshes.get(topology) ?? []) {
        const material = state.meshMaterials.get(mesh);
        if (
            material?.kind === "material" &&
            built.made.has(mesh) &&
            built.made.has(material.value)
        )
            built.meshes.set(mesh, material.value);
    }
}

/** Refuses, in run order, an option composition reads, set on a `material` a registered scene composed. */
export function refuseComposedOption(
    state: ReachState,
    material: Reached | undefined,
    node: ts.Node,
    message: string,
): void {
    if (
        state.unorderedDepth === 0 &&
        material?.kind === "material" &&
        [...state.built.meshes.values()].includes(material.value)
    )
        refuse(node, message);
}

/** Refuses, in run order, an option composition reads, set on the materials of an `asset` a registered scene composed. */
export function refuseComposedAsset(
    state: ReachState,
    asset: CompileAsset,
    node: ts.Node,
    message: string,
): void {
    if (
        !state.built.removed &&
        everySceneBuilt(state, state.built.scenes) &&
        [...state.sceneAdditions.values()].some(({ assets }) =>
            assets.has(asset),
        )
    )
        refuse(node, message);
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
export function noteBentNormals(state: ReachState, call: IrExpression): void {
    state.built.bentNormals ??= {
        after: new Set(state.built.scenes),
        ...(state.registered || state.started || state.built.registered
            ? { late: call.node }
            : {}),
    };
}

/**
 * Bent normals enabled once the program composed every material reach none,
 * as in the pin: generation then composes without them. Enabled after a
 * registration and before another material composes, they reach some and not
 * others, which generation does not represent.
 */
export function settleBentNormals(state: ReachState): void {
    const { bentNormals, recomposed } = state.built;
    if (!bentNormals) return;
    if (!recomposed && everySceneBuilt(state, bentNormals.after)) {
        state.features.delete("material:bent-normal");
        state.featureSites.delete("material:bent-normal");
    } else if (bentNormals.late)
        refuse(bentNormals.late, BENT_NORMALS_ORDER_REFUSAL);
}
