import type ts from "typescript";
import { compileAdaptations } from "../compiler/adaptations.js";
import type { CompileAdaptation } from "../fidelity.js";
import { reachFeatureIn } from "../compiler/feature-reach.js";
import { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import type {
    CompileAsset,
    Feature,
    LightKind,
    Value,
} from "../compiler/types.js";
import { engineOperation } from "../engine-operations.js";
import { engineCallName, type EngineFacts } from "./engine.js";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import { refuse } from "./refusal.js";
import { walker } from "./walk.js";

/**
 * What an IR engine program reaches: its features (with their first sites)
 * and its scene composition, recorded through the entry compiler's owners
 * (`reachFeatureIn`, `SceneManifestRecorder`, `compileAdaptations`) as the
 * program runs its engine operations, in order. The operations' own
 * facts (features, scene mesh kinds, material slots, light kinds) are the
 * shared engine operations'.
 */
export interface EngineReach {
    readonly features: Set<Feature>;
    readonly featureSites: Map<Feature, string>;
    readonly sceneManifest: SceneManifestRecorder;
    /** The program's adaptations for its ordered features. */
    adaptations(features: readonly Feature[]): CompileAdaptation[];
}

/** What the reach knows of a value an engine operation made. */
type Reached =
    | { readonly kind: "engine" }
    | { readonly kind: "scene"; readonly value: Value; camera?: Reached }
    | { readonly kind: "camera" }
    | {
          readonly kind: "light";
          readonly value: Value;
          readonly lightKind: LightKind;
      }
    | { readonly kind: "mesh"; readonly sceneMeshIndex: number }
    | { readonly kind: "material"; readonly standardMaterial: boolean };

export function engineReach(
    program: IrProgram,
    facts: EngineFacts,
    sourceFile: ts.SourceFile,
    fileName: string,
): EngineReach {
    const features = new Set<Feature>(["core"]);
    const featureSites = new Map<Feature, string>();
    const assets = new Map<string, CompileAsset>();
    let registered = false;
    let started = false;
    const sceneManifest = new SceneManifestRecorder({
        fail: (node, message) => refuse(node, message),
        failAtFile: (message) => refuse(sourceFile, message),
        refuseLoweredSite: (site, message) => refuse(site, message),
        hasFeature: (feature) => features.has(feature),
        hasRegisteredScene: () => registered,
        isInFrameCallback: () => false,
        isRuntimeCallback: () => false,
        isInRuntimeControlFlow: () => false,
        sourceFile,
        admissions: { temporalRegisteredScenes: [] },
        assets,
        engineLifecycle: { engineHasStarted: () => started },
    });
    const reachFeature = (feature: Feature, site: ts.Node): void =>
        reachFeatureIn(
            { features, featureSites },
            {
                workers: false,
                entry: sourceFile,
                entryName: fileName,
                fail: (node, message) => refuse(node ?? sourceFile, message),
            },
            feature,
            site,
        );
    const values = new Map<IrLocal, Reached>();
    let scenes = 0;

    /** An engine operation, its arguments reached first. */
    const operation = (
        name: string,
        call: IrExpression,
        args: readonly (Reached | undefined)[],
    ): Reached | undefined => {
        const reached = engineOperation(name);
        if (!reached)
            return refuse(
                call.node,
                `The engine operation ${name} is not reached by the IR pipeline yet.`,
            );
        for (const feature of reached.features)
            reachFeature(feature, call.node);
        if (reached.sceneMesh !== undefined)
            return {
                kind: "mesh",
                sceneMeshIndex: sceneManifest.recordSceneMesh(
                    reached.sceneMesh,
                ),
            };
        if (reached.materialSlot) {
            sceneManifest.recordSceneMaterialSlot();
            return { kind: "material", standardMaterial: true };
        }
        if (reached.lightKind !== undefined)
            return {
                kind: "light",
                lightKind: reached.lightKind,
                value: {
                    kind: "light",
                    cpp: "",
                    lightKind: reached.lightKind,
                    lightIdentity: {},
                },
            };
        switch (name) {
            case "createEngine":
                return { kind: "engine" };
            case "createSceneContext":
                return {
                    kind: "scene",
                    value: {
                        kind: "scene",
                        cpp: `scene${scenes++}`,
                        sceneTopologyState: { lights: [] },
                    },
                };
            case "createArcRotateCamera":
                return { kind: "camera" };
            case "addToScene": {
                const [scene, resource] = args;
                // A light joins its scene's lights, in order (`scene.lights`).
                if (resource?.kind !== "light") return undefined;
                if (scene?.kind !== "scene")
                    return refuse(
                        call.node,
                        "A light added to a scene the engine reach does not know.",
                    );
                sceneManifest.addSceneLight(
                    scene.value,
                    resource.value,
                    resource.lightKind,
                );
                return undefined;
            }
            case "registerScene":
                registered = true;
                return undefined;
            case "startEngine":
                started = true;
                return undefined;
            default:
                return undefined;
        }
    };

    /** A store to an engine object's property. */
    const store = (
        owner: Reached | undefined,
        name: string,
        value: Reached | undefined,
        node: ts.Node,
    ): void => {
        if (owner?.kind === "scene" && name === "camera") {
            if (value) owner.camera = value;
            return;
        }
        if (
            owner?.kind === "mesh" &&
            name === "material" &&
            value?.kind === "material"
        )
            sceneManifest.recordSceneMeshMaterial(owner.sceneMeshIndex, {
                pbrMaterial: null,
                nodeMaterial: null,
                standardMaterial: value.standardMaterial,
            });
        else if (owner?.kind === "mesh" && name === "material")
            refuse(node, "A mesh material the engine reach does not know.");
    };

    const expression = (value: IrExpression): Reached | undefined => {
        switch (value.kind) {
            case "view":
                return expression(value.value);
            case "local":
                return values.get(value.local);
            case "property": {
                const owner = expression(value.object);
                return owner?.kind === "scene" && value.name === "camera"
                    ? owner.camera
                    : undefined;
            }
            case "call": {
                const name = engineCallName(value);
                if (name === undefined) {
                    if (
                        value.callee.kind === "function" &&
                        value.callee.function === facts.entryWrapper
                    ) {
                        body(value.callee.function);
                        return undefined;
                    }
                    refuseNestedEngine(value);
                    return undefined;
                }
                const args = value.arguments.map((argument) =>
                    expression(argument.value),
                );
                return operation(name, value, args);
            }
            case "assign": {
                const stored = expression(value.value);
                if (value.target.kind === "property")
                    store(
                        expression(value.target.object),
                        value.target.name,
                        stored,
                        value.node,
                    );
                else if (value.target.kind === "local" && stored)
                    values.set(value.target.local, stored);
                return stored;
            }
            default:
                refuseNestedEngine(value);
                return undefined;
        }
    };

    const statement = (each: IrStatement): void => {
        if (each.kind === "expression") expression(each.value);
        else if (each.kind === "declare") {
            const reached = each.initializer && expression(each.initializer);
            if (reached) values.set(each.local, reached);
        } else refuseNestedEngine(each);
    };
    const body = (fn: IrFunction): void => {
        for (const each of fn.body.statements) statement(each);
    };
    body(program.entry);
    // An engine operation anywhere else runs at a time and a count generation does not follow here.
    for (const fn of program.functions)
        if (fn !== program.entry && fn !== facts.entryWrapper)
            for (const each of fn.body.statements) refuseNestedEngine(each);

    sceneManifest.settle();

    const positions = (nodes: readonly ts.Node[]): Set<number> =>
        new Set(nodes.map((node) => node.pos));
    return {
        features,
        featureSites,
        sceneManifest,
        adaptations: (ordered) =>
            compileAdaptations(
                {
                    hasMainEntry: facts.entryWrapper !== undefined,
                    erasedBrowserExpressions: positions(facts.erasedBrowser),
                    erasedBrowserInstrumentation: new Set(),
                    unwrappedAwaitExpressions: positions(facts.settledAwaits),
                    jsDataReached: false,
                    fileReaderReached: false,
                    jsRandomReached: false,
                    browserTextureFunctions: new Set(),
                    executedVideoFunctions: new Set(),
                    canvasReadbackFunctions: new Set(),
                    defaultRenderTaskAdapted: false,
                    options: {},
                    assets,
                    sceneManifest,
                    ui: {
                        uiDegradedStyleProperties: new Set(),
                        uiScopedSheetSelectors: new Set(),
                    },
                },
                ordered,
            ),
    };
}

/** Refuses an engine operation in a place the reach does not follow in order (a loop, a callback, an operand). */
function refuseNestedEngine(at: IrExpression | IrStatement): void {
    const visit = (value: IrExpression): void => {
        if (engineCallName(value) !== undefined)
            refuse(
                value.node,
                "An engine operation where the engine reach does not follow the order it runs in is not reached yet.",
            );
    };
    if ("node" in at) walker(visit).expression(at);
    else walker(visit).block({ statements: [at] });
}
