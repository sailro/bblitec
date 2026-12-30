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
 * does not follow leaves the draws unknown, which composes every one. So does,
 * for what it may touch, a material, a child or a value the reach has no
 * record of (`propertyWrites`, `SceneEnvironments.guesses`).
 *
 * It also tells the changes of a scene that may come once it is registered
 * (`settleLateChanges`), which alone compose the variants they may need, and
 * the tone-mapping curves its groups compose (`recordToneMappingCurves`).
 */
import ts from "typescript";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import type { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import {
    arrayElementType,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import type {
    CompileAsset,
    LightKind,
    ObjectFacts,
} from "../compiler/types.js";
import { defaultToneMappingName } from "../pinned-tone-mapping.js";
import { pushCall } from "./engine-reach-members.js";
import {
    mayHoldScene,
    reachFeature,
    type Reached,
    type ReachState,
} from "./engine-reach-state.js";
import { definedProperties, libraryArguments } from "./defined-properties.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import { isSceneNodeHandle } from "./engine-dispatch.js";
import {
    engineCallName,
    generationValue,
    holdsPrimitives,
    localInitializer,
    objectFields,
    UNKNOWN_AT_GENERATION,
    unview,
} from "./engine.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrStatement,
} from "./model.js";
import { isNullishConstant, isUndefinedConstant } from "./model.js";
import { presentEngineHandleKind } from "./storage.js";
import {
    argumentAt,
    containsReturn,
    mayFallThrough,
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
    /** Another engine operation takes it, which registers nothing but may draw. */
    | { readonly kind: "given" }
    | { readonly kind: "add"; readonly call: IrExpression }
    /** Another local takes the scene, or a list of them. */
    | { readonly kind: "alias"; readonly local: IrLocal };

/** The properties of a node that change what adding it to a scene draws. */
const NODE_LINKS: ReadonlySet<string> = new Set([
    "children",
    "material",
    "parent",
]);

/** The library calls that write properties on the object they are given. */
const WRITES_PROPERTIES = /^(?:Object|Reflect)\.(?:assign|set|define\w+)$/;

/** The properties `value` writes on an object, `names` undefined where they may be any. */
interface PropertyWrites {
    readonly object: IrExpression;
    readonly names: readonly string[] | undefined;
}

/** What `value` writes, however it is written; undefined for an expression that writes no property. */
function propertyWrites(value: IrExpression): PropertyWrites | undefined {
    if (value.kind === "assign" || value.kind === "update") {
        const { target } = value;
        if (target.kind === "property")
            return { object: target.object, names: [target.name] };
        if (target.kind !== "element") return undefined;
        const key = generationValue(target.index);
        // An array's element, or a value that is neither node nor material.
        if (
            (key !== UNKNOWN_AT_GENERATION && typeof key !== "string") ||
            target.index.type.flags & ts.TypeFlags.NumberLike ||
            value.kind === "update" ||
            holdsPrimitives(value.value.type)
        )
            return undefined;
        return {
            object: target.object,
            names: typeof key === "string" ? [key] : undefined,
        };
    }
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        !WRITES_PROPERTIES.test(value.callee.name) ||
        !value.arguments[0]
    )
        return undefined;
    const object = value.arguments[0].value;
    const defined = definedProperties(value);
    if (defined) return { object, names: [...defined.descriptors.keys()] };
    const sources = libraryArguments(value, "Object.assign")
        ?.slice(1)
        .map(objectFields);
    return {
        object,
        names: sources?.every((fields) => fields !== undefined)
            ? sources.flatMap((fields) => [...fields.keys()])
            : undefined,
    };
}

const holdsScene = (local: IrLocal): boolean =>
    presentEngineHandleKind(local.type) === "scene";

/** The local holding a scene that `value` reads. */
function sceneLocal(value: IrExpression | undefined): IrLocal | undefined {
    const read = value && unview(value);
    return read?.kind === "local" && holdsScene(read.local)
        ? read.local
        : undefined;
}

/** The library operations that give each element of an array to a function, and keep none of them. */
const passesElements = (name: string): boolean => {
    const role = ELEMENT_CALLBACK_ROLES.get(name);
    return (
        role?.native === true &&
        role.second === undefined &&
        (role.returns === "void" ||
            role.returns === "element" ||
            role.returns === "list")
    );
};

/** The operations that register a scene. */
export const REGISTERS: ReadonlySet<string> = new Set([
    "registerScene",
    "registerSceneWithShadowSupport",
]);

/** The operations that make a scene. */
const MAKES_SCENE: ReadonlySet<string> = new Set([
    "createOverlayScene",
    "createSceneContext",
]);

/** Whether `value` makes a scene. */
const makesScene = (value: IrExpression): boolean =>
    MAKES_SCENE.has(engineCallName(unview(value)) ?? "");

const mayBeUndefined = (type: ts.Type): boolean =>
    unionMembers(type).some(
        ({ flags }) =>
            (flags &
                (ts.TypeFlags.Undefined |
                    ts.TypeFlags.Any |
                    ts.TypeFlags.Unknown)) !==
            0,
    );

/** The function a local always holds. */
function localFunction(local: IrLocal): IrFunction | undefined {
    const value = local.reassigned ? undefined : localInitializer(local);
    const held = value && unview(value);
    return held?.kind === "closure" ? held.function : undefined;
}

/** A function, or statements of one. */
type ProgramCode = IrFunction | { readonly statements: readonly IrStatement[] };

/** Visits every expression and statement of `code`, a function's parameters included. */
function walkCode(
    code: ProgramCode,
    visit: (value: IrExpression) => void,
    visitStatement: (statement: IrStatement) => void,
): void {
    if ("statements" in code)
        walker(visit, visitStatement).block({
            statements: [...code.statements],
        });
    else walkFunction(code, visit, visitStatement);
}

/** The list whose elements the library call `value` gives a program function, and that function. */
function elementCall(
    value: IrExpression,
): { readonly list: IrExpression; readonly function: IrFunction } | undefined {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        !value.callee.receiver ||
        !passesElements(value.callee.name)
    )
        return undefined;
    const given = argumentAt(value, 0);
    const callback = given && unview(given);
    // The third parameter is the list itself.
    return callback?.kind === "closure" &&
        callback.function.parameters.length < 3
        ? { list: value.callee.receiver, function: callback.function }
        : undefined;
}

/** Whether `call` passes nothing at `index`, no spread argument standing there. */
function leavesOut(call: IrExpression, index: number): boolean {
    return (
        (call.kind === "call" || call.kind === "new") &&
        call.arguments.length <= index &&
        !call.arguments.some((each) => each.spread)
    );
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

/** The promises an await of `value` waits for: its own, or each one `Promise.all` takes. */
export function awaitedPromises(value: IrExpression): readonly IrExpression[] {
    const promise = unview(value);
    const all =
        promise.kind === "call" &&
        promise.callee.kind === "intrinsic" &&
        promise.callee.name === "Promise.all"
            ? argumentAt(promise, 0)
            : undefined;
    if (!all) return [promise];
    const list = unview(all);
    return list.kind === "array"
        ? list.elements.map((each) => unview(each.value))
        : [list];
}

/** Whether `statement` may run a function of the program, by a call or while it waits. */
function runsProgram(statement: IrStatement): boolean {
    let runs = waits(statement);
    walker((value) => {
        if (value.kind === "new") runs = true;
        if (value.kind === "call" && value.callee.kind !== "intrinsic")
            runs ||= engineCallName(value) === undefined;
    }).block({ statements: [statement] });
    return runs;
}

/** The scene an expression gives what a registration is asked for, undefined for one that gives none. */
type SceneGift = (
    state: ReachState,
    value: IrExpression,
) => IrExpression | undefined;

/** `loadEnvironment(scene, ...)` and the other loads of a scene's environment. */
const environmentGift: SceneGift = (state, value) =>
    state.environmentLoads.has(value) ? argumentAt(value, 0) : undefined;

/** The scene whose `imageProcessing` the store `value` writes. */
function processedScene(value: IrExpression): IrExpression | undefined {
    if (value.kind !== "assign" || value.target.kind !== "property")
        return undefined;
    const processing = unview(value.target.object);
    return processing.kind === "property" ? processing.object : undefined;
}

/** `scene.imageProcessing.toneMapping = curve`. */
const curveGift: SceneGift = (state, value) =>
    state.toneMappingCurves.has(value) ? processedScene(value) : undefined;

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
    /** What the program puts in each local list of scenes. */
    private readonly listed = new Map<IrLocal, IrExpression[]>();
    /** Whether a registration takes a scene from elsewhere than where the program makes it. */
    private readBack: boolean | undefined;
    /** The calls whose promises the program awaits where it makes them. */
    private readonly awaitedCalls = new Set<IrExpression>();
    /** The calls a function returns what they return of, its caller's to await. */
    private readonly returnedCalls = new Set<IrExpression>();
    /** The functions that hold or call each program function. */
    private readonly users = new Map<IrFunction, Set<IrFunction>>();
    /** How many times the program holds each function as a value, and the calls giving it each element of a list. */
    private readonly held = new Map<IrFunction, number>();
    private readonly elementCalls = new Map<IrFunction, IrExpression[]>();
    /** The function each call that takes a scene, and each store turning its tone mapping on, is in. */
    private readonly owners = new Map<IrExpression, IrFunction>();
    /** Whether the program puts a node under another, which an addition then adds too. */
    private readonly parents: boolean;
    /** Whether it gives a mesh a material the reach did not record. */
    private readonly reassigned: boolean;
    /** The type of a mesh, where the program has one. */
    private mesh: ts.Type | undefined;
    /** What each type assertion gives a type of its own. */
    private readonly views: (IrExpression & { kind: "view" })[] = [];
    /** The writes that may be a node's `parent`, `children` or `material`, by the expression making them. */
    private readonly nodeWrites = new Map<IrExpression, PropertyWrites>();
    private readonly functionLoads = new Map<string, boolean>();
    /** The functions that may give the scene a local holds to code that could draw it (`functionsRunning`). */
    private readonly exposing = new Map<
        IrLocal,
        ReadonlySet<IrFunction> | undefined
    >();
    /** How many values each local, and each field name, holding an engine object takes, and whether run order missed one of them. */
    private readonly values = new Map<
        IrLocal | string,
        { readonly scene: boolean; count: number; missed: boolean }
    >();

    public constructor(
        private readonly state: ReachState,
        private readonly gift: SceneGift,
    ) {
        for (const [fn, sites] of state.callSites)
            for (const site of sites) this.callees.set(site, fn);
        for (const fn of state.program.functions) {
            this.index(fn);
            this.functionUses(fn, (used) => {
                const users = this.users.get(used);
                if (users) users.add(fn);
                else this.users.set(used, new Set([fn]));
            });
        }
        const asserted = new Set<ts.Type>();
        for (const view of this.views)
            if (this.mayBeNode(unview(view).type, asserted))
                for (const member of presentMembers(view.type))
                    asserted.add(member);
        const nodes = [...this.nodeWrites].filter(
            ([, { object }]) =>
                this.mayBeNode(object.type, asserted) ||
                this.mayBeNode(unview(object).type, asserted),
        );
        const writes = (...sought: string[]) =>
            nodes.filter(
                ([, { names }]) =>
                    !names || sought.some((name) => names.includes(name)),
            );
        this.parents = writes("parent", "children").length > 0;
        this.reassigned = writes("material").some(
            ([value, { object }]) =>
                !(value.kind === "assign"
                    ? presentEngineHandleKind(unview(object).type) === "mesh"
                    : state.assignedMaterials.get(value)),
        );
    }

    /** Whether a value of type `type` may be a scene node or a light, `asserted` the types an assertion gives one. */
    private mayBeNode(type: ts.Type, asserted: ReadonlySet<ts.Type>): boolean {
        const { checker } = this.state;
        return presentMembers(type).some((member) => {
            const kind = pinnedHandleKind(member);
            if (kind !== undefined)
                return kind === "light" || isSceneNodeHandle(kind);
            if (
                asserted.has(member) ||
                member.flags &
                    (ts.TypeFlags.Any |
                        ts.TypeFlags.Unknown |
                        ts.TypeFlags.NonPrimitive |
                        ts.TypeFlags.TypeParameter)
            )
                return true;
            if (member.isIntersection())
                return member.types.some((part) =>
                    this.mayBeNode(part, asserted),
                );
            return (
                this.mesh !== undefined &&
                !holdsPrimitives(member) &&
                checker.isTypeAssignableTo(this.mesh, member)
            );
        });
    }

    private index(fn: IrFunction): void {
        fn.parameters.forEach(({ local, initializer }, index) => {
            if (local.reassigned)
                this.values.set(local, {
                    scene: holdsScene(local),
                    count: 1,
                    missed: false,
                });
            if (!initializer) return;
            // An argument that may be undefined leaves it either value.
            this.gives(local, initializer, true);
            for (const site of this.state.callSites.get(fn) ?? []) {
                const passed = argumentAt(site, index);
                if (
                    passed &&
                    !isUndefinedConstant(passed) &&
                    mayBeUndefined(unview(passed).type)
                )
                    this.gives(local, passed, true);
            }
        });
        const visit = this.visitor((local, use) => {
            const uses = this.uses.get(local);
            if (uses) uses.push(use);
            else this.uses.set(local, [use]);
        });
        for (const { local, initializer } of fn.parameters) {
            const scene = holdsScene(local) && sceneLocal(initializer);
            if (!scene) continue;
            const uses = this.uses.get(scene);
            const alias: SceneUse = { kind: "alias", local };
            if (uses) uses.push(alias);
            else this.uses.set(scene, [alias]);
        }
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
                if (value.kind === "assign" && value.target.kind === "local") {
                    write(value.target.local, value.value);
                    this.gives(
                        value.target.local,
                        value.value,
                        !this.state.followedAssigns.has(value),
                    );
                }
                // The reach reads a literal's field as the literal gives it.
                if (
                    value.kind === "assign" &&
                    value.target.kind === "property" &&
                    presentEngineHandleKind(value.target.object.type) ===
                        undefined
                )
                    this.gives(value.target.name, value.value, true);
                for (const [name, given] of objectFields(value) ?? [])
                    this.gives(name, given, false);
                if (value.kind === "view") this.views.push(value);
                if (pinnedHandleKind(value.type) === "mesh")
                    this.mesh ??= value.type;
                const child =
                    engineCallName(value) === "setParent"
                        ? argumentAt(value, 0)
                        : undefined;
                // A list of children read may be changed.
                const written = child
                    ? { object: child, names: ["parent"] }
                    : value.kind === "property" && value.name === "children"
                      ? { object: value.object, names: ["children"] }
                      : propertyWrites(value);
                if (
                    !written?.names ||
                    written.names.some((name) => NODE_LINKS.has(name))
                )
                    if (written) this.nodeWrites.set(value, written);
                if (
                    (value.kind === "call" || value.kind === "new") &&
                    value.arguments.some((each) => sceneLocal(each.value))
                )
                    this.owners.set(value, fn);
                if (this.state.toneMappingEnables.has(value))
                    this.owners.set(value, fn);
                if (value.kind === "await")
                    for (const call of awaitedPromises(value.value))
                        this.awaitedCalls.add(call);
                const pushed = pushCall(value);
                if (pushed) this.lists(pushed.local, pushed.value);
                const each = elementCall(value);
                if (each) {
                    const calls = this.elementCalls.get(each.function);
                    if (calls) calls.push(value);
                    else this.elementCalls.set(each.function, [value]);
                }
                if (value.kind === "closure")
                    this.held.set(
                        value.function,
                        (this.held.get(value.function) ?? 0) + 1,
                    );
            },
            (statement) => {
                visit.statement(statement);
                if (statement.kind === "return" && statement.value)
                    this.returnedCalls.add(unview(statement.value));
                if (statement.kind !== "declare") return;
                this.declared.add(statement.local);
                if (!statement.initializer) return;
                write(statement.local, statement.initializer);
                this.lists(statement.local, statement.initializer);
                this.gives(statement.local, statement.initializer, false);
            },
        );
    }

    /** Whether `local` holds a list of scenes. */
    private holdsScenes(local: IrLocal): boolean {
        const element = arrayElementType(this.state.checker, local.type);
        return (
            element !== undefined &&
            presentEngineHandleKind(element) === "scene"
        );
    }

    /** The local holding the scene, or the list of scenes, `value` reads: a scene's own, or its list's. */
    private holder(value: IrExpression | undefined): IrLocal | undefined {
        const read = value && unview(value);
        const list = read?.kind === "element" ? unview(read.object) : read;
        return list?.kind === "local" && this.holdsScenes(list.local)
            ? list.local
            : sceneLocal(read);
    }

    /** Notes that the list of scenes `list` is `value`, or takes it. */
    private lists(list: IrLocal, value: IrExpression): void {
        if (!this.holdsScenes(list)) return;
        const literal = unview(value);
        const values =
            literal.kind === "array"
                ? literal.elements.map((each) => each.value)
                : [value];
        const known = this.listed.get(list);
        if (known) known.push(...values);
        else this.listed.set(list, values);
    }

    /** Counts a value given to `holder`, a local or a program object's field by its name, `missed` where run order did not follow it. */
    private gives(
        holder: IrLocal | string,
        value: IrExpression,
        missed: boolean,
    ): void {
        const type = typeof holder === "string" ? value.type : holder.type;
        const kinds = presentMembers(type).map(pinnedHandleKind);
        if (
            isNullishConstant(value) ||
            kinds.every((kind) => kind === undefined)
        )
            return;
        const known = this.values.get(holder) ?? {
            scene: kinds.includes("scene"),
            count: 0,
            missed: false,
        };
        known.count++;
        known.missed ||= missed;
        this.values.set(holder, known);
    }

    /**
     * Whether a local or a field holding a scene, or with `scene` false
     * another engine object, may hold another value than the one run order
     * gave it: one a branch or a function gives it.
     */
    public guesses(scene: boolean): boolean {
        return [...this.values.values()].some(
            (each) => each.missed && each.count > 1 && each.scene === scene,
        );
    }

    /** The visits (`walker`) that report every use of the locals holding a scene. */
    private visitor(report: (local: IrLocal, use: SceneUse) => void): {
        readonly expression: (value: IrExpression) => void;
        readonly statement: (value: IrStatement) => void;
    } {
        const uses = (value: IrExpression | undefined, use: SceneUse): void => {
            const local = this.holder(value);
            if (local) report(local, use);
        };
        const harmless = (value: IrExpression | undefined): void =>
            uses(value, { kind: "harmless" });
        const takes = (local: IrLocal, value: IrExpression): void => {
            const alias: SceneUse = { kind: "alias", local };
            if (holdsScene(local)) uses(value, alias);
            if (!this.holdsScenes(local)) return;
            const list = unview(value);
            if (list.kind !== "array") uses(value, alias);
            else for (const each of list.elements) uses(each.value, alias);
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
            const pushed = pushCall(value);
            if (pushed && this.holdsScenes(pushed.local)) {
                report(pushed.local, { kind: "harmless" });
                takes(pushed.local, pushed.value);
            }
            const each = elementCall(value);
            if (each) {
                const [element] = each.function.parameters;
                if (element && !element.rest) takes(element.local, each.list);
                else harmless(each.list);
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
            else if (!REGISTERS.has(name))
                for (const { value: given } of value.arguments)
                    uses(given, {
                        kind: DRAWS_NOTHING.has(name) ? "harmless" : "given",
                    });
        };
        return {
            expression: (value) => {
                switch (value.kind) {
                    case "local":
                        if (this.holder(value))
                            report(value.local, { kind: "read" });
                        break;
                    case "property": {
                        if (
                            HOLDS_NO_DRAW.has(value.name) ||
                            value.name === "length"
                        )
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
                if (statement.kind === "for-of")
                    takes(statement.local, statement.iterable);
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

    /**
     * Whether every scene the registration `call` registers has its
     * environment: one the reach knows, where the program loads it and no
     * load may come later; another, where the program gives it one before it.
     * A scene is built with the environment it has then.
     */
    public loaded(call: IrExpression): boolean {
        const topologies = this.state.sceneRegistrationTopologies.get(call);
        if (
            !this.guesses(true) &&
            topologies?.every((topology) => this.given(topology))
        )
            return true;
        return this.givenBefore(call);
    }

    /** Whether the program gives every scene the registration `call` registers what the gift is before it. */
    public givenBefore(call: IrExpression): boolean {
        const local = sceneLocal(argumentAt(call, 0));
        return local !== undefined && this.loadedBefore(call, local, new Set());
    }

    /** Whether a scene has its environment before anything registers it. */
    public given(topology: ObjectFacts["sceneTopologyState"]): boolean {
        return (
            topology?.loadsEnvironment === true &&
            ![...this.state.lateEnvironments.values()].some(({ unlit }) =>
                unlit.has(topology),
            )
        );
    }

    /**
     * Whether the store `site` to a scene's `imageProcessing` stands beside
     * one that gives that scene what the gift is, nothing else taking the
     * scene between the two.
     */
    public paired(site: IrExpression): boolean {
        const local = sceneLocal(processedScene(site));
        const fn = this.owners.get(site);
        const [at, ...outer] = (fn && this.path(fn.body, site)) ?? [];
        if (!local || !at) return false;
        if (this.givenAbove([at, ...outer], local) === true) return true;
        const rest = at.block.statements.slice(at.index + 1);
        const gives = rest.findIndex((each) => this.loads(each, local));
        // What took the scene earlier may register it from a function it runs.
        const [given] = rest.slice(gives);
        const between = rest.slice(
            0,
            given?.kind === "expression" ? gives : gives + 1,
        );
        return (
            this.blockLoads({ statements: rest }, local, false) &&
            !(this.escapes(local) && between.some(runsProgram))
        );
    }

    /** Whether the last statement of `path` above its end that gives or stores `local` gives it; undefined where none does. */
    private givenAbove(
        path: readonly { readonly block: IrBlock; readonly index: number }[],
        local: IrLocal,
    ): boolean | undefined {
        for (const { block, index } of path)
            for (let before = index - 1; before >= 0; before--) {
                const statement = block.statements[before]!;
                if (this.loads(statement, local)) return true;
                if (this.stores(statement, local)) return false;
            }
        return undefined;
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
        const above = this.givenAbove(this.path(fn.body, site) ?? [], local);
        if (above !== undefined) return above && this.everyWriteLoads(local);
        const index = fn.parameters.findIndex((each) => each.local === local);
        // A call may leave a parameter its default value, another scene.
        return (
            index >= 0 &&
            !fn.parameters[index]!.initializer &&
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

    /**
     * Whether the scene `site` changes is one the program makes on its way
     * there, nothing registering it on that way: it is built with the change.
     */
    public changedBeforeRegistered(site: IrExpression): boolean {
        const local = this.holder(processedScene(site) ?? argumentAt(site, 0));
        return (
            local !== undefined &&
            this.unregistered(local, site, new Set(), false)
        );
    }

    /**
     * Whether what `local` holds at `site`, a scene or a list of them, is made
     * on the way there and registered by nothing on it, `followed` the locals
     * it was already followed from, which the call `site` may pass it to, and
     * `pending` whether what follows `site` in its function's caller may run
     * before what the call `site` does.
     */
    private unregistered(
        local: IrLocal,
        site: IrExpression,
        followed: ReadonlySet<IrLocal>,
        pending: boolean,
    ): boolean {
        const fn = local.function;
        const path = this.path(fn.body, site);
        if (!path || local.reassigned || followed.has(local)) return false;
        const running = this.functionsRunning(
            local,
            (each) => this.risks(each, local, site, followed) > 0,
        );
        if (!running) return false;
        const risks = (statements: readonly IrStatement[]): number =>
            this.risks({ statements }, local, site, followed) +
            this.mentions(statements, running);
        /** What `statement` does outside its blocks `inner`. */
        const outside = (
            statement: IrStatement,
            inner: readonly IrBlock[],
        ): number =>
            inner.reduce(
                (left, { statements }) => left - risks(statements),
                risks([statement]),
            );
        const passes = (statement: IrStatement): boolean => {
            // A branch that leaves the function does not lead to the site.
            const branches =
                statement.kind === "if" ? nestedBlocks(statement) : [];
            return (
                outside(statement, branches) === 0 &&
                branches.every(
                    (branch) =>
                        !mayFallThrough(branch) ||
                        branch.statements.every(passes),
                )
            );
        };
        /** What `around` may do before its block `inner` runs, beside it. */
        const ranBefore = (around: IrStatement, inner: IrBlock): number => {
            switch (around.kind) {
                case "if":
                    return outside(around, nestedBlocks(around));
                // An earlier turn runs all of it.
                case "loop":
                case "for-of":
                case "for-in":
                    return risks([around]);
                case "switch":
                    return outside(around, [inner]);
                case "try":
                    return inner === around.body ? 0 : outside(around, [inner]);
                default:
                    return 0;
            }
        };
        const from = new Set([...followed, local]);
        const at = path[0]!;
        if (risks([at.block.statements[at.index]!]) > 0) return false;
        for (const [level, { block, index }] of path.entries()) {
            const before = block.statements.slice(0, index);
            const made = before
                .map((each) => each.kind === "declare" && each.local === local)
                .lastIndexOf(true);
            if (!before.slice(made + 1).every(passes)) return false;
            const declared = before[made];
            if (declared?.kind === "declare")
                return this.madeUnregistered(
                    local,
                    declared.initializer,
                    site,
                    from,
                    pending,
                );
            const outer = path[level + 1];
            const around = outer?.block.statements[outer.index];
            if (!around) continue;
            if (around.kind === "for-of" && around.local === local) {
                const list = this.holder(around.iterable);
                return (
                    list !== undefined &&
                    this.unregistered(list, site, from, pending)
                );
            }
            if (ranBefore(around, block) > 0) return false;
        }
        const index = fn.parameters.findIndex((each) => each.local === local);
        const parameter = fn.parameters[index];
        if (!parameter || parameter.rest || parameter.initializer) return false;
        const elements = this.elementCalls.get(fn) ?? [];
        const calls =
            elements.length > 0 && this.held.get(fn) === elements.length
                ? (this.state.callSites.get(fn) ?? [])
                : this.sitesOf(fn);
        if (!calls || (index > 0 && elements.length > 0)) return false;
        // What follows an await runs after what follows a call left alone.
        const waited =
            pending ||
            (fn.async &&
                path.some(({ block, index }) =>
                    block.statements.slice(0, index + 1).some(waits),
                ));
        const to = new Set([local]);
        return [...calls, ...elements].every((call) => {
            const left = waited && !this.awaitedCalls.has(call);
            if (left && !this.returnedCalls.has(call)) return false;
            const passed = this.holder(
                elementCall(call)?.list ?? argumentAt(call, index),
            );
            return (
                passed !== undefined &&
                this.unregistered(passed, call, to, left)
            );
        });
    }

    /** Whether `made`, which declares `local`, makes its scenes, none registered on the way to `site` (`unregistered`). */
    private madeUnregistered(
        local: IrLocal,
        made: IrExpression | undefined,
        site: IrExpression,
        from: ReadonlySet<IrLocal>,
        pending: boolean,
    ): boolean {
        if (!made) return false;
        if (makesScene(made)) return true;
        const source = this.holder(made);
        if (source) return this.unregistered(source, site, from, pending);
        const listed = this.listed.get(local);
        if (unview(made).kind !== "array" || !listed) return false;
        const scenes = listed.map((each) => sceneLocal(each));
        return listed.every((value, index) => {
            if (makesScene(value)) return true;
            const scene = scenes[index];
            const [write, ...others] = (scene && this.writes.get(scene)) ?? [];
            // Listed once, beside where it is made: a scene of its own.
            const [at] = this.path(local.function.body, value) ?? [];
            const declared = at?.block.statements.findIndex(
                (each) => each.kind === "declare" && each.local === scene,
            );
            if (
                !scene ||
                !at ||
                !write ||
                others.length > 0 ||
                !makesScene(write.value) ||
                scenes.indexOf(scene) !== index ||
                declared === undefined ||
                declared < 0
            )
                return false;
            return this.path(local.function.body, site)?.some(
                ({ block }) => block === at.block,
            )
                ? this.unregistered(scene, site, from, pending)
                : !this.exposesAny(
                      at.block.statements.slice(declared + 1),
                      scene,
                      site,
                      from,
                  );
        });
    }

    /**
     * How many times `code` may register what `local` holds or give it
     * to code this module does not follow; the call `site` passing it to a
     * local of `followed` does neither, nor another statement taking it there.
     */
    private risks(
        code: ProgramCode,
        local: IrLocal,
        site: IrExpression,
        followed: ReadonlySet<IrLocal>,
    ): number {
        let risks = 0;
        let call: IrExpression | undefined;
        const visit = this.visitor((used, use) => {
            if (used !== local) return;
            if (use.kind === "read") risks++;
            else if (
                use.kind === "alias"
                    ? followed.has(use.local)
                        ? call === undefined || call === site
                        : !this.mayRegister(use.local)
                    : !this.registers(use)
            )
                risks--;
        });
        walkCode(
            code,
            (value) => {
                call =
                    (value.kind === "call" || value.kind === "new") &&
                    !pushCall(value)
                        ? value
                        : undefined;
                visit.expression(value);
            },
            (statement) => {
                call = undefined;
                visit.statement(statement);
            },
        );
        return risks;
    }

    /** Whether `statements`, or a function they run, may register what `local` holds (`risks`). */
    private exposesAny(
        statements: readonly IrStatement[],
        local: IrLocal,
        site: IrExpression,
        followed: ReadonlySet<IrLocal>,
    ): boolean {
        const running = this.functionsRunning(
            local,
            (each) => this.risks(each, local, site, followed) > 0,
        );
        return (
            !running ||
            this.risks({ statements }, local, site, followed) > 0 ||
            this.mentions(statements, running) > 0
        );
    }

    /**
     * The functions that do to what `local` holds what `test` looks for, the
     * enclosing ones' local, and those holding or calling one; undefined where
     * the program runs one this module does not see it call.
     */
    private functionsRunning(
        local: IrLocal,
        test: (fn: IrFunction) => boolean,
    ): ReadonlySet<IrFunction> | undefined {
        const running = new Set(
            this.state.program.functions.filter(
                (each) =>
                    each !== local.function &&
                    each.captures.includes(local) &&
                    test(each),
            ),
        );
        // A function the loop adds is visited too: a `Set` iterates it.
        for (const each of running) {
            const users = this.users.get(each);
            if (!users || each.owner) return undefined;
            for (const user of users)
                if (user !== local.function) running.add(user);
        }
        return running;
    }

    /** How many times `statements` hold or call one of `functions`. */
    private mentions(
        statements: readonly IrStatement[],
        functions: ReadonlySet<IrFunction>,
    ): number {
        if (functions.size === 0) return 0;
        let mentions = 0;
        this.functionUses({ statements }, (fn) => {
            if (functions.has(fn)) mentions++;
        });
        return mentions;
    }

    /** Reports each use `code` makes of a program function: a call, or a value that is not a local's own, which its reads are. */
    private functionUses(
        code: ProgramCode,
        report: (fn: IrFunction) => void,
    ): void {
        const declared = new Set<IrExpression>();
        walkCode(
            code,
            (value) => {
                const fn =
                    value.kind === "closure" && !declared.has(value)
                        ? value.function
                        : value.kind === "local"
                          ? localFunction(value.local)
                          : value.kind === "call" &&
                              value.callee.kind === "function"
                            ? value.callee.function
                            : value.kind === "new"
                              ? value.class.construct
                              : undefined;
                if (fn) report(fn);
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    localFunction(statement.local)
                )
                    declared.add(unview(statement.initializer));
            },
        );
    }

    /**
     * Whether `use` registers the scene, or gives it to an engine object the
     * program may read it back from where it registers one.
     */
    private registers(use: SceneUse): boolean {
        this.readBack ??= ![
            ...this.state.sceneRegistrationTopologies.keys(),
        ].every((call) => this.sources(argumentAt(call, 0), new Set()));
        return (
            use.kind === "register" || (use.kind === "given" && this.readBack)
        );
    }

    /** Whether other code than what names `local` may register what it holds. */
    private escapes(local: IrLocal): boolean {
        let unknown = 0;
        for (const use of this.uses.get(local) ?? []) {
            unknown += use.kind === "read" ? 1 : -1;
            if (
                use.kind === "alias"
                    ? this.mayRegister(use.local)
                    : use.kind !== "register" && this.registers(use)
            )
                return true;
        }
        return unknown > 0;
    }

    /** Whether the program may register what `local` holds, wherever it gives it. */
    private mayRegister(local: IrLocal): boolean {
        const locals = new Set([local]);
        for (const each of locals) {
            if (each.reassigned || this.listed.has(each)) return true;
            let unknown = 0;
            for (const use of this.uses.get(each) ?? []) {
                if (this.registers(use)) return true;
                unknown += use.kind === "read" ? 1 : -1;
                if (use.kind === "alias") locals.add(use.local);
            }
            if (unknown > 0) return true;
        }
        return false;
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
        if (!this.exposing.has(local))
            this.exposing.set(
                local,
                this.functionsRunning(local, (fn) =>
                    this.exposesHere(fn, local),
                ),
            );
        const running = this.exposing.get(local);
        return (
            !running ||
            this.exposesHere({ statements: [statement] }, local) ||
            this.mentions([statement], running) > 0
        );
    }

    /** Whether `code` itself does what `exposes` looks for. */
    private exposesHere(code: ProgramCode, local: IrLocal): boolean {
        let unknown = 0;
        let exposed = false;
        const visit = this.visitor((used, use) => {
            if (used !== local) return;
            if (use.kind === "read") unknown++;
            else if (use.kind !== "given") unknown--;
            if (use.kind === "register" || use.kind === "alias") exposed = true;
        });
        walkCode(code, visit.expression, visit.statement);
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
        const given = this.gift(this.state, value);
        if (given && !(value.kind === "call" && value.optional))
            return sceneLocal(given) === local;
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
        const guesses = this.guesses(false);
        let anyMesh = false;
        let anyLight = false;
        let clusteredLights = false;
        // A local the loop adds is visited too: a `Set` iterates it.
        for (const local of locals) {
            let unknown = 0;
            for (const use of this.uses.get(local) ?? []) {
                if (use.kind === "read") unknown++;
                else if (use.kind !== "given") unknown--;
                if (use.kind === "alias") {
                    // A list holds other scenes than the ones registered.
                    if (!holdsScene(use.local)) return undefined;
                    locals.add(use.local);
                }
                if (use.kind === "clusters") clusteredLights = true;
                if (use.kind !== "add") continue;
                const addition = this.state.sceneAdditions.get(use.call);
                // A child is added with the node it is under.
                const tree =
                    !addition ||
                    guesses ||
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
            anyMaterial: guesses || this.reassigned,
        };
    }

    /** Adds to `locals` every local the scene `value` reads comes from; false where the program does not tell them all. */
    private sources(
        value: IrExpression | undefined,
        locals: Set<IrLocal>,
    ): boolean {
        if (!value) return false;
        if (makesScene(value) || isNullishConstant(value)) return true;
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
        const { initializer } = local.function.parameters[index]!;
        return (
            writes &&
            (!initializer || this.sources(initializer, locals)) &&
            !!this.sitesOf(local.function)?.every((site) => {
                const passed = argumentAt(site, index);
                // Left out, it is the default value.
                return passed || !initializer
                    ? this.sources(passed, locals)
                    : leavesOut(site, index);
            })
        );
    }
}

/**
 * Leaves of the changes the walk noted (`noteSceneChange`) those that may
 * come once their scene is registered. Run order tells the others where it
 * walks every registration of the scene, each function's where it is called;
 * else the program does, where it makes the scene on the way to the change
 * (`SceneEnvironments.changedBeforeRegistered`).
 */
export function settleLateChanges(state: ReachState): void {
    const { lateEnvironments, lateFogs, lateToneMappings } = state;
    const changes = [lateEnvironments, lateFogs, lateToneMappings];
    for (const late of changes)
        for (const [site, { ordered, scenes }] of late)
            if (
                ordered &&
                ![...scenes].some((scene) =>
                    mayHoldScene(state.unorderedRegistrations, scene),
                )
            )
                late.delete(site);
    if (changes.every(({ size }) => size === 0)) return;
    const scenes = new SceneEnvironments(state, environmentGift);
    for (const late of changes)
        for (const site of late.keys())
            if (scenes.changedBeforeRegistered(site)) late.delete(site);
    // An added asset's environment is its document's to tell.
    const [environment] = [
        ...[...lateEnvironments.keys()].filter((site) =>
            state.environmentLoads.has(site),
        ),
        ...lateToneMappings.keys(),
    ];
    const [fog] = lateFogs.keys();
    if (environment)
        reachFeature(state, "scene:late-environment", environment.node);
    if (fog) reachFeature(state, "renderer:late-fog", fog.node);
}

/**
 * Records what the scenes a program registers without an environment draw:
 * those of a program that makes several, or one whose environment comes once
 * it is registered. An asset may bring the environment the program draws with.
 */
export function recordEnvironmentlessScenes(state: ReachState): void {
    const registrations = [...state.sceneRegistrationTopologies];
    const { registeredTopologies } = state;
    const several = state.scenes.length > 1;
    const late = [...state.lateEnvironments.values()].some(
        ({ unlit }) => unlit.size > 0,
    );
    if ((!several && !late) || registeredTopologies.length === 0) return;
    const scenes = new SceneEnvironments(state, environmentGift);
    const guessed = several && scenes.guesses(true);
    // The one scene registered may be any of them, whose lights differ.
    if (
        several &&
        (guessed || registeredTopologies.every((topology) => !topology))
    )
        registeredTopologies.push(undefined);
    if (
        (!late && registeredTopologies.length < 2) ||
        (!guessed &&
            registrations.every(([, topologies]) =>
                topologies.every((topology) => scenes.given(topology)),
            ))
    )
        return;
    const without = registrations
        .map(([call]) => call)
        .filter((call) => !scenes.loaded(call));
    if (!several && without.length === 0) return;
    state.sceneManifest.recordEnvironmentlessScenes(
        scenes.draws(without),
        without.flatMap((call) =>
            guessed
                ? [undefined]
                : (state.sceneRegistrationTopologies.get(call) ?? []),
        ),
    );
}

/**
 * Records the pin's default curve among those the program selects where a
 * scene may map its tones with none selected: its group composes with the
 * default one. An asset may turn tone mapping on too (EXT_lights_image_based),
 * which its packaged document tells.
 */
export function recordToneMappingCurves(state: ReachState): void {
    const { sceneManifest } = state;
    const { selectedToneMappings } = sceneManifest;
    if (
        [...selectedToneMappings].every(
            (name) => name === defaultToneMappingName,
        )
    )
        return;
    const scenes = new SceneEnvironments(state, curveGift);
    if ([...state.toneMappingEnables].some((store) => !scenes.paired(store)))
        sceneManifest.selectToneMapping(defaultToneMappingName);
    else if (state.features.has("loader:gltf")) {
        const unset = [...state.sceneRegistrationTopologies.keys()].filter(
            (call) => !scenes.givenBefore(call),
        );
        if (scenes.draws(unset)?.assets?.length !== 0)
            sceneManifest.recordUnsetAssetToneMapping();
    }
    const [store] = state.toneMappingCurves;
    if (selectedToneMappings.size > 1 && store)
        reachFeature(state, "renderer:tone-mapping-curves", store.node);
}
