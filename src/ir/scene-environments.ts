/**
 * What the registered scenes that load no environment can draw, so that
 * composition gives the variants without one to these draws alone
 * (`EnvironmentlessScenes`).
 *
 * The reach tells a registration's scene and its environment where run order
 * does. A scene the run makes again, or that a function no run order reaches
 * registers, has no identity there: its registration loads an environment
 * where every value its local takes is given one before it is registered
 * (`SceneEnvironments.loaded`), and what the others draw is read off every use
 * of the locals they may be in (`SceneEnvironments.draws`). A use this module
 * does not follow leaves the draws unknown, which composes every one.
 */
import type { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import type { CompileAsset, LightKind } from "../compiler/types.js";
import type { Reached, ReachState } from "./engine-reach-state.js";
import { engineCallName, unview } from "./engine.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrStatement,
} from "./model.js";
import { isNullishConstant } from "./model.js";
import { presentEngineHandleKind } from "./storage.js";
import {
    argumentAt,
    containsReturn,
    nestedBlocks,
    walker,
    walkFunction,
} from "./walk.js";

/** What the values one `addToScene` call adds are, over every walk of it. */
export interface SceneAddition {
    readonly meshes: Set<number>;
    readonly assets: Set<CompileAsset>;
    readonly lights: Set<LightKind>;
    /** It may add a mesh generation does not name. */
    anyMesh: boolean;
    /** It may add a light of a kind generation does not know. */
    anyLight: boolean;
}

/** Records what `call` adds: `added`, or a value of the engine object kinds `kinds` where the reach knows none. */
export function recordSceneAddition(
    state: ReachState,
    call: IrExpression,
    added: Reached | undefined,
    kinds: readonly (string | undefined)[],
): void {
    let addition = state.sceneAdditions.get(call);
    if (!addition)
        state.sceneAdditions.set(
            call,
            (addition = {
                meshes: new Set(),
                assets: new Set(),
                lights: new Set(),
                anyMesh: false,
                anyLight: false,
            }),
        );
    if (added?.kind === "mesh") addition.meshes.add(added.sceneMeshIndex);
    else if (added?.kind === "asset" && added.asset)
        addition.assets.add(added.asset);
    else if (added?.kind === "light" && added.value.lightKind)
        addition.lights.add(added.value.lightKind);
    else if (added?.kind !== "camera" && added?.kind !== "shadow-generator") {
        const only = (kind: string): boolean =>
            kinds.length > 0 && kinds.every((each) => each === kind);
        if (only("camera")) return;
        const light = added?.kind === "light" || only("light");
        const mesh = added?.kind === "runtime-mesh" || only("mesh");
        addition.anyMesh ||= !light;
        addition.anyLight ||= !mesh;
    }
}

/** The engine operations that take a scene and give it nothing to draw. */
const DRAWS_NOTHING: ReadonlySet<string> = new Set([
    "attachControl",
    "attachGeospatialControls",
    "createDefaultCamera",
    "createGpuPicker",
    "createOverlayScene",
    "disposeScene",
    "getFloatingOriginOffset",
    "interpolateArcRotateCamera",
    "onBeforeRender",
    "onSceneDispose",
    "pickWithRay",
    "pickWithRayPrecise",
    "removeFromScene",
    "setClipPlane",
    "setEnvironmentBlur",
    "setEnvironmentLightingRotation",
    "setEnvironmentRotation",
    "setEnvironmentSkyboxRotation",
    "setFog",
    "setSceneImageProcessing",
    "unregisterScene",
    "whenSceneBuildsComplete",
]);

/** The scene fields that hold nothing it draws. */
const HOLDS_NO_DRAW: ReadonlySet<string> = new Set([
    "camera",
    "clearColor",
    "clipPlane",
    "environmentPrimaryColor",
    "fixedDeltaMs",
    "fog",
    "imageProcessing",
    "name",
    "surface",
]);

/** One use of a local holding a scene. */
type SceneUse =
    /** A read, which one of the others accounts for where this module follows it. */
    | { readonly kind: "read" }
    /** It gives the scene nothing to draw. */
    | { readonly kind: "harmless" }
    | { readonly kind: "load" | "register" | "clusters" }
    | { readonly kind: "add"; readonly call: IrExpression }
    /** Another local takes the scene. */
    | { readonly kind: "alias"; readonly local: IrLocal };

const holdsScene = (local: IrLocal): boolean =>
    presentEngineHandleKind(local.type) === "scene";

/** The local holding a scene that `value` reads. */
function sceneLocal(value: IrExpression | undefined): IrLocal | undefined {
    const read = value && unview(value);
    return read?.kind === "local" && holdsScene(read.local)
        ? read.local
        : undefined;
}

/** Whether a statement of a block may leave it before the next one. */
function leavesBlock(statement: IrStatement): boolean {
    const breaks = (each: IrStatement): boolean =>
        each.kind === "break" ||
        each.kind === "continue" ||
        nestedBlocks(each).some((block) => block.statements.some(breaks));
    return containsReturn(statement) || breaks(statement);
}

/** Whether `statement` waits, itself: a closure's awaits are its own. */
function waits(statement: IrStatement): boolean {
    let found = false;
    walker((value) => {
        if (value.kind === "await") found = true;
    }).block({ statements: [statement] });
    return found;
}

class SceneEnvironments {
    /** The program function each call calls. */
    private readonly callees = new Map<IrExpression, IrFunction>();
    private readonly uses = new Map<IrLocal, SceneUse[]>();
    /** Every value a declaration or an assignment gives a scene's local, and the function it is in. */
    private readonly writes = new Map<
        IrLocal,
        { readonly fn: IrFunction; readonly value: IrExpression }[]
    >();
    private readonly declared = new Set<IrLocal>();
    /** The function each call that takes a scene is in. */
    private readonly owners = new Map<IrExpression, IrFunction>();
    /** Whether the program puts a node under another, which an addition then adds too. */
    private parents = false;
    private readonly functionLoads = new Map<string, boolean>();

    public constructor(private readonly state: ReachState) {
        for (const [fn, sites] of state.callSites)
            for (const site of sites) this.callees.set(site, fn);
        for (const fn of state.program.functions) this.index(fn);
    }

    private index(fn: IrFunction): void {
        const visit = this.visitor((local, use) => {
            const uses = this.uses.get(local);
            if (uses) uses.push(use);
            else this.uses.set(local, [use]);
        });
        const write = (local: IrLocal, value: IrExpression): void => {
            if (!holdsScene(local)) return;
            const writes = this.writes.get(local);
            if (writes) writes.push({ fn, value });
            else this.writes.set(local, [{ fn, value }]);
        };
        walkFunction(
            fn,
            (value) => {
                visit.expression(value);
                if (value.kind === "assign") {
                    if (value.target.kind === "local")
                        write(value.target.local, value.value);
                    if (
                        value.target.kind === "property" &&
                        value.target.name === "parent"
                    )
                        this.parents = true;
                }
                if (
                    (value.kind === "property" && value.name === "children") ||
                    engineCallName(value) === "setParent"
                )
                    this.parents = true;
                if (
                    (value.kind === "call" || value.kind === "new") &&
                    value.arguments.some((each) => sceneLocal(each.value))
                )
                    this.owners.set(value, fn);
            },
            (statement) => {
                visit.statement(statement);
                if (statement.kind !== "declare") return;
                this.declared.add(statement.local);
                if (statement.initializer)
                    write(statement.local, statement.initializer);
            },
        );
    }

    /** The visits (`walker`) that report every use of the locals holding a scene. */
    private visitor(report: (local: IrLocal, use: SceneUse) => void): {
        readonly expression: (value: IrExpression) => void;
        readonly statement: (value: IrStatement) => void;
    } {
        const uses = (value: IrExpression | undefined, use: SceneUse): void => {
            const local = sceneLocal(value);
            if (local) report(local, use);
        };
        const harmless = (value: IrExpression | undefined): void =>
            uses(value, { kind: "harmless" });
        const takes = (local: IrLocal, value: IrExpression): void => {
            if (holdsScene(local)) uses(value, { kind: "alias", local });
        };
        const call = (value: IrExpression & { kind: "call" | "new" }): void => {
            const fn = this.callees.get(value);
            if (fn) {
                fn.parameters.forEach(({ local, rest }, index) => {
                    const passed = argumentAt(value, index);
                    if (passed && !rest) takes(local, passed);
                });
                return;
            }
            const name = engineCallName(value);
            if (name === undefined) return;
            const scene = argumentAt(value, 0);
            if (this.state.environmentLoads.has(value))
                uses(scene, { kind: "load" });
            else if (this.state.sceneRegistrationTopologies.has(value))
                uses(scene, { kind: "register" });
            else if (name === "addToScene")
                uses(scene, { kind: "add", call: value });
            else if (name === "addClusteredLightContainer")
                uses(scene, { kind: "clusters" });
            else if (DRAWS_NOTHING.has(name))
                for (const each of value.arguments) harmless(each.value);
        };
        return {
            expression: (value) => {
                switch (value.kind) {
                    case "local":
                        if (holdsScene(value.local))
                            report(value.local, { kind: "read" });
                        break;
                    case "property": {
                        if (HOLDS_NO_DRAW.has(value.name))
                            harmless(value.object);
                        // Its attachments, which another scene draws into too.
                        const task = unview(value.object);
                        if (
                            value.name === "config" &&
                            task.kind === "property" &&
                            task.name === "defaultRenderTask"
                        )
                            harmless(task.object);
                        break;
                    }
                    case "assign":
                        if (
                            value.target.kind === "property" &&
                            HOLDS_NO_DRAW.has(value.target.name)
                        )
                            harmless(value.target.object);
                        break;
                    case "unary":
                        if (value.operator === "!") harmless(value.operand);
                        break;
                    case "binary":
                        harmless(value.left);
                        harmless(value.right);
                        break;
                    case "logical":
                        if (value.operator === "&&") harmless(value.left);
                        break;
                    case "conditional":
                        harmless(value.test);
                        break;
                    case "call":
                    case "new":
                        call(value);
                        break;
                }
            },
            statement: (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    takes(statement.local, statement.initializer);
                if (statement.kind === "if" || statement.kind === "loop")
                    harmless(statement.test);
                if (statement.kind !== "expression") return;
                harmless(statement.value);
                const value = unview(statement.value);
                if (value.kind === "assign" && value.target.kind === "local")
                    takes(value.target.local, value.value);
            },
        };
    }

    /** Whether every scene the registration `call` registers was given its environment before it. */
    public loaded(call: IrExpression): boolean {
        const topologies = this.state.sceneRegistrationTopologies.get(call);
        if (topologies?.every((topology) => topology?.loadsEnvironment))
            return true;
        const local = sceneLocal(argumentAt(call, 0));
        return local !== undefined && this.loadedBefore(call, local, new Set());
    }

    /** Whether the scene `local` holds where `site` reads it has its environment. */
    private loadedBefore(
        site: IrExpression,
        local: IrLocal,
        seen: Set<IrLocal>,
    ): boolean {
        const fn = this.owners.get(site);
        if (!fn || seen.has(local)) return false;
        seen.add(local);
        for (const { block, index } of this.path(fn.body, site) ?? [])
            for (let before = index - 1; before >= 0; before--) {
                const statement = block.statements[before]!;
                if (this.loads(statement, local))
                    return this.everyWriteLoads(local);
                if (this.stores(statement, local)) return false;
            }
        const index = fn.parameters.findIndex((each) => each.local === local);
        return (
            index >= 0 &&
            !local.reassigned &&
            !!this.sitesOf(fn)?.every((each) => {
                const passed = sceneLocal(argumentAt(each, index));
                return (
                    passed !== undefined &&
                    this.loadedBefore(each, passed, new Set(seen))
                );
            })
        );
    }

    /** Whether each scene stored in `local` is given its environment before anything else can take it. */
    private everyWriteLoads(local: IrLocal): boolean {
        const parameter = local.function.parameters.some(
            (each) => each.local === local,
        );
        if (parameter ? local.reassigned : !this.declared.has(local))
            return false;
        return (this.writes.get(local) ?? []).every(({ fn, value }) => {
            if (isNullishConstant(value)) return true;
            const [at] = this.path(fn.body, value) ?? [];
            return (
                at !== undefined &&
                this.blockLoads(
                    { statements: at.block.statements.slice(at.index + 1) },
                    local,
                    false,
                )
            );
        });
    }

    /** The calls of `fn`, where the program only calls it; undefined for one it also holds as a value or never calls. */
    private sitesOf(fn: IrFunction): readonly IrExpression[] | undefined {
        const sites = this.state.callSites.get(fn);
        return sites?.length &&
            (!this.state.referenced.has(fn) ||
                this.state.calledDirectly.has(fn))
            ? sites
            : undefined;
    }

    /** The blocks of `block` holding `sought`, the innermost first, each with the index of its statement. */
    private path(
        block: IrBlock,
        sought: IrExpression,
    ): { readonly block: IrBlock; readonly index: number }[] | undefined {
        const index = block.statements.findIndex((statement) => {
            let found = false;
            walker((value) => {
                if (value === sought) found = true;
            }).block({ statements: [statement] });
            return found;
        });
        if (index < 0) return undefined;
        for (const nested of nestedBlocks(block.statements[index]!)) {
            const inner = this.path(nested, sought);
            if (inner) return [...inner, { block, index }];
        }
        return [{ block, index }];
    }

    private stores(statement: IrStatement, local: IrLocal): boolean {
        let found = false;
        walker(
            (value) => {
                if (
                    value.kind === "assign" &&
                    value.target.kind === "local" &&
                    value.target.local === local
                )
                    found = true;
            },
            (each) => {
                if (each.kind === "declare" && each.local === local)
                    found = true;
            },
        ).block({ statements: [statement] });
        return found;
    }

    /** Whether `statement` may give the scene `local` holds to code that could draw it. */
    private exposes(statement: IrStatement, local: IrLocal): boolean {
        let unknown = 0;
        let exposed = false;
        const visit = this.visitor((used, use) => {
            if (used !== local) return;
            if (use.kind === "read") unknown++;
            else unknown--;
            if (use.kind === "register" || use.kind === "alias") exposed = true;
        });
        walker(visit.expression, visit.statement).block({
            statements: [statement],
        });
        return exposed || unknown > 0;
    }

    /**
     * Whether running `block` always gives the scene `local` holds its
     * environment before anything else can take it; with `running`, before
     * the block first waits, its caller going on from there.
     */
    private blockLoads(
        block: IrBlock,
        local: IrLocal,
        running: boolean,
    ): boolean {
        for (const statement of block.statements) {
            if (this.loads(statement, local)) return true;
            if (
                leavesBlock(statement) ||
                this.stores(statement, local) ||
                this.exposes(statement, local) ||
                (running && waits(statement))
            )
                return false;
        }
        return false;
    }

    /** Whether running `statement` always gives the scene `local` holds its environment. */
    private loads(statement: IrStatement, local: IrLocal): boolean {
        const value = (each: IrExpression | undefined): boolean =>
            each !== undefined && this.evaluates(each, local, false);
        const block = (each: IrBlock | undefined): boolean =>
            each !== undefined && this.blockLoads(each, local, false);
        switch (statement.kind) {
            case "expression":
            case "throw":
            case "return":
                return value(statement.value);
            case "declare":
                return value(statement.initializer);
            case "block":
            case "labeled":
                return block(statement.body);
            case "if":
                return (
                    value(statement.test) ||
                    (block(statement.then) && block(statement.otherwise))
                );
            case "try":
                return (
                    block(statement.finalizer) ||
                    (!statement.handler && block(statement.body))
                );
            case "for-of":
                return value(statement.iterable);
            case "for-in":
                return value(statement.object);
            case "switch":
                return value(statement.discriminant);
            default:
                return false;
        }
    }

    /** Whether evaluating `value` always gives the scene `local` holds its environment, `awaited` where its promise is. */
    private evaluates(
        value: IrExpression,
        local: IrLocal,
        awaited: boolean,
    ): boolean {
        const each = (inner: IrExpression): boolean =>
            this.evaluates(inner, local, false);
        switch (value.kind) {
            case "await":
                return this.evaluates(value.value, local, true);
            case "view":
                return this.evaluates(value.value, local, awaited);
            case "assign":
                return value.operator === undefined && each(value.value);
            case "sequence":
                return value.expressions.some(each);
            case "array":
                return value.elements.some((element) => each(element.value));
            case "logical":
                return each(value.left);
            case "conditional":
                return (
                    each(value.test) ||
                    (each(value.then) && each(value.otherwise))
                );
            case "call":
                if (value.optional) return false;
                if (value.arguments.some((argument) => each(argument.value)))
                    return true;
                if (this.state.environmentLoads.has(value))
                    return sceneLocal(argumentAt(value, 0)) === local;
                return this.callLoads(value, local, awaited);
            default:
                return false;
        }
    }

    /** Whether the program function `call` calls always gives the scene it passes from `local` its environment. */
    private callLoads(
        call: IrExpression,
        local: IrLocal,
        awaited: boolean,
    ): boolean {
        const fn = this.callees.get(call);
        if (!fn || fn.generator) return false;
        const running = fn.async && !awaited;
        return fn.parameters.some((parameter, index) => {
            if (
                parameter.rest ||
                parameter.local.reassigned ||
                sceneLocal(argumentAt(call, index)) !== local
            )
                return false;
            const key = `${fn.id}:${index}:${running}`;
            const known = this.functionLoads.get(key);
            if (known !== undefined) return known;
            // A function that calls itself loads nothing by that call.
            this.functionLoads.set(key, false);
            const loads = this.blockLoads(fn.body, parameter.local, running);
            this.functionLoads.set(key, loads);
            return loads;
        });
    }

    /** What the scenes the registrations `calls` register can draw; undefined where the program does not tell. */
    public draws(
        calls: readonly IrExpression[],
    ): Parameters<SceneManifestRecorder["recordEnvironmentlessScenes"]>[0] {
        const locals = new Set<IrLocal>();
        if (!calls.every((call) => this.sources(argumentAt(call, 0), locals)))
            return undefined;
        const meshes = new Set<number>();
        const assets = new Set<CompileAsset>();
        const lightKinds = new Set<LightKind>();
        let anyMesh = false;
        let anyLight = false;
        let clusteredLights = false;
        // A local the loop adds is visited too: a `Set` iterates it.
        for (const local of locals) {
            let unknown = 0;
            for (const use of this.uses.get(local) ?? []) {
                if (use.kind === "read") unknown++;
                else unknown--;
                if (use.kind === "alias") locals.add(use.local);
                if (use.kind === "clusters") clusteredLights = true;
                if (use.kind !== "add") continue;
                const addition = this.state.sceneAdditions.get(use.call);
                // A child is added with the node it is under.
                const tree =
                    !addition ||
                    (this.parents &&
                        (addition.anyMesh ||
                            addition.meshes.size > 0 ||
                            addition.assets.size > 0));
                anyMesh ||= tree || addition.anyMesh;
                anyLight ||= tree || addition.anyLight;
                addition?.meshes.forEach((mesh) => meshes.add(mesh));
                addition?.assets.forEach((asset) => assets.add(asset));
                addition?.lights.forEach((kind) => lightKinds.add(kind));
            }
            if (unknown > 0) return undefined;
        }
        return {
            meshes: anyMesh ? null : [...meshes],
            assets: anyMesh ? null : [...assets],
            lightKinds: anyLight ? null : [...lightKinds],
            clusteredLights,
        };
    }

    /** Adds to `locals` every local the scene `value` reads comes from; false where the program does not tell them all. */
    private sources(
        value: IrExpression | undefined,
        locals: Set<IrLocal>,
    ): boolean {
        if (!value) return false;
        const name = engineCallName(unview(value));
        if (
            name === "createSceneContext" ||
            name === "createOverlayScene" ||
            isNullishConstant(value)
        )
            return true;
        const local = sceneLocal(value);
        if (!local) return false;
        if (locals.has(local)) return true;
        locals.add(local);
        const writes = (this.writes.get(local) ?? []).every((write) =>
            this.sources(write.value, locals),
        );
        const index = local.function.parameters.findIndex(
            (each) => each.local === local,
        );
        if (index < 0) return writes && this.declared.has(local);
        return (
            writes &&
            !!this.sitesOf(local.function)?.every((site) =>
                this.sources(argumentAt(site, index), locals),
            )
        );
    }
}

/**
 * Records what the registered scenes without an environment draw, in a
 * program that registers several scenes, one of which at least the reach does
 * not see load one. An asset may bring the environment the program draws with.
 */
export function recordEnvironmentlessScenes(state: ReachState): void {
    const registrations = [...state.sceneRegistrationTopologies];
    if (
        state.registeredTopologies.length < 2 ||
        registrations.every(([, topologies]) =>
            topologies.every((topology) => topology?.loadsEnvironment),
        )
    )
        return;
    const scenes = new SceneEnvironments(state);
    const without = registrations
        .map(([call]) => call)
        .filter((call) => !scenes.loaded(call));
    state.sceneManifest.recordEnvironmentlessScenes(
        scenes.draws(without),
        without.flatMap(
            (call) => state.sceneRegistrationTopologies.get(call) ?? [],
        ),
    );
}
