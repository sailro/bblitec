/**
 * Frozen particle simulation executes the pinned parser, graph builder and
 * simulation in Chromium. This preserves JavaScript random/math behavior.
 * The driver records billboard uploads and raw Sprite2D columns; live and
 * continued graphs lower through node-particle-live-lowerer.
 */
import {
    createSuiteSceneServer,
    pinnedBrowserEntryUrl,
} from "./capture-suite-reference.js";
import {
    pageBase64Script,
    runPageGlobal,
    screenshotCaptureBrowserArgs,
} from "./browser-harness.js";
import {
    cachedJsonBake,
    moduleClosureBytes,
    moduleIdentity,
} from "./bake-cache.js";
import {
    HOOK_NAMES,
    type LiveGraph,
    type LiveSystemFacts,
    type NodeParticleRenderSettings,
    type NodeParticleSnapshot,
    SLOT_NAMES,
} from "./lowering/node-particle-live-lowerer.js";
import { HOST_PRIMARY_CANVAS_ID } from "./host-primary-canvas.js";

/**
 * The graph a `parseNodeParticleSource` call reached.
 *
 * `normalized` records that the scene awaited `normalizeNodeParticleGraph`
 * between the parse and the build. The normalizer is graph plumbing: it
 * rewrites a reachable TeleportOut edge to its TeleportIn source and
 * compiles Elbow and Debug away as pass-throughs, so the five
 * Teleport-family class names the builders otherwise refuse become the
 * terminal sources they route to. It is the pin's own function, run in the
 * driver exactly where the scene ran it -- not restated here -- because the
 * graph it produces is read only by the executed build.
 */
export type NodeParticleGraphSource =
    | {
          kind: "literal";
          graph: Record<string, unknown>;
          normalized?: true;
      }
    | {
          kind: "module";
          module: string;
          exportName: string;
          /** Factory arguments; absent when the export itself is the document. */
          args?: readonly unknown[];
          /**
           * Arguments that are URLs a sibling module function produced
           * from a canvas it drew (`createNpeSprite2DGraph(flareUrl)`).
           * The driver runs that function in the same browser and passes
           * what it returned, in place of the JSON at that index.
           */
          urlArguments?: ReadonlyArray<{
              index: number;
              module: string;
              exportName: string;
          }>;
          normalized?: true;
      };

/** The pinned builders a scene reaches, by their own export names. */
export type NodeParticleBuilder =
    | "buildNodeParticleSet"
    | "buildNodeParticleSetWithBlendModes"
    | "buildNodeParticleSetWithFlowMaps"
    | "buildNodeParticleSetWithNoiseTextures";

/**
 * One recorded call on the system, in the order the scene made it.
 *
 * The simulation is a sequence, so what travels to generation is the
 * sequence rather than a step count: `startParticleSystem` before N
 * `animateParticleSystem(system, ratio)` calls is a different frame from
 * the same calls in any other order, and a scene that stops halfway is a
 * third.
 */
export type NodeParticleStep =
    | { op: "start"; set: number; system: number }
    | { op: "stop"; set: number; system: number }
    | { op: "animate"; set: number; system: number; ratio: number }
    /**
     * A scalar the scene writes on the system between steps. The three the
     * corpus reaches are all inputs to `animateParticleSystem`, so the write
     * is part of the sequence rather than a property of the result --
     * `updateSpeed = 0` is exactly what freezes a set the scene then
     * registers.
     */
    | {
          op: "scalar";
          set: number;
          system: number;
          name: "emitRate" | "updateSpeed" | "targetStopDuration";
          value: number;
      }
    /**
     * The deterministic `Math.random` the scene installs before stepping.
     * Its text is the scene's own arrow, moved into the driver rather than
     * restated: the driver runs in the same engine the golden does, so an
     * identical arrow draws an identical sequence by construction. The
     * compiler refuses an arrow that captures anything but statically
     * numeric locals, and refuses the assignment outright if the scene
     * reaches `Math.random` anywhere the native runtime would answer.
     */
    | { op: "random"; declarations: readonly string[]; arrow: string }
    /**
     * `Math.random = original`, the scene closing its seeded window. The
     * driver holds the generator it replaced, so what follows draws from
     * the browser's own sequence exactly as the scene does.
     */
    | { op: "random-restore" }
    /**
     * `set.systems.push(other)`: the corpus composes two independently
     * built systems into one set so a single registration renders both.
     * The push is a step because it must land before the registration that
     * walks the list.
     */
    | {
          op: "push-system";
          set: number;
          fromSet: number;
          fromSystem: number;
      }
    /**
     * A particle buffer is generation-time state: the simulation runs at
     * generation, so a scene that writes a column afterwards is editing the
     * state the bake will read, and a scene that checks `alive` is
     * asserting about it. Both move to the driver, where the buffer exists,
     * and neither emits native code.
     */
    | {
          op: "buffer-write";
          set: number;
          system: number;
          column: string;
          index: number;
          value: number;
      }
    | {
          op: "expect-alive";
          set: number;
          system: number;
          operator: "===" | "!==";
          value: number;
      };

/**
 * The scene camera the build reads.
 *
 * `UpdateFlowMapBlock` derives a view-projection from `scene.camera` while
 * the graph is built, and a missing camera leaves its update a no-op -- so
 * a driver whose scene has no camera silently simulates something else.
 * The camera is the scene's own construction, replayed.
 */
export interface NodeParticleCamera {
    readonly kind: "arc-rotate";
    readonly alpha: number;
    readonly beta: number;
    readonly radius: number;
    readonly target: readonly [number, number, number];
    /** The scalar properties written after creation, in write order. */
    readonly properties: Array<readonly [string, number]>;
}

/** One `buildNodeParticleSet*` call: the graph and the options it passed. */
export interface NodeParticleSetRequest {
    readonly graph: NodeParticleGraphSource;
    readonly builder: NodeParticleBuilder;
    readonly emitter: readonly [number, number, number];
    readonly textureBaseUrl?: string;
    /** Provider-backed systems execute source steps and frame updates natively. */
    readonly native?: true;
    /** The scene's camera when the build ran, when it had one. */
    readonly camera?: NodeParticleCamera;
    /**
     * `enableNodeParticleBlendModes(set)`, applied after the build.
     *
     * The blend-mode builder is that call over `buildNodeParticleSet`, so a
     * scene reaching either route ends with the same set; this records the
     * second spelling so the driver runs the chain the scene wrote.
     */
    readonly enableBlendModes?: boolean;
}

/**
 * One `registerNodeParticleSet2D*` call: the pure-2D bridge's mapping, its
 * layer presentation options and whether it takes the exact blend modes.
 *
 * The layer's capacity, depth, blend and pivot are bridge-owned upstream, so
 * only the four presentation fields travel; `view` is unreached and refuses.
 */
export interface NodeParticleSprite2DRequest {
    set: number;
    exact: boolean;
    autoStart: boolean;
    pixelsPerUnit: number;
    originPx: readonly [number, number];
    invertY: boolean;
    opacity?: number;
    visible?: boolean;
    order?: number;
    /**
     * The set holds a system the scene never stepped or froze: the
     * renderer's own hook animates it every frame, so the bake reports its
     * built graph and build facts for the live lowering instead of a frozen
     * state.
     */
    live?: true;
    /** Scene code reaches the binding's bridges at run time: their origin, their live count. */
    bridges?: true;
    /** Retain the frozen bridge so shared sprite-sheet indices sync each frame. */
    retainFrozen?: true;
}

/** Typed buffer columns carried through the frozen-state boundary. */
export const nodeParticleColumnWidths = {
    posX: "f32",
    posY: "f32",
    posZ: "f32",
    dirX: "f32",
    dirY: "f32",
    dirZ: "f32",
    size: "f32",
    angle: "f32",
    scaleX: "f32",
    scaleY: "f32",
    colorR: "f32",
    colorG: "f32",
    colorB: "f32",
    colorA: "f32",
    colorStepR: "f32",
    colorStepG: "f32",
    colorStepB: "f32",
    colorStepA: "f32",
    age: "f64",
    lifeTime: "f64",
    id: "u32",
} as const;
export type NodeParticleColumn = keyof typeof nodeParticleColumnWidths;

export interface NodeParticleFrozenBufferRequest {
    readonly set: number;
    readonly system: number;
    readonly columns: readonly NodeParticleColumn[];
    /** A native value has read the final state, so subsequent bake writes refuse. */
    readonly observed?: true;
    /** A scene supplied shared native sprite-sheet metadata. */
    readonly sheet?: true;
    /** Source initialization continues natively after the deterministic warm-up. */
    readonly runtime?: true;
}

/**
 * One live system, as the bake reports it for the live lowering
 * (`src/lowering/node-particle-live-lowerer.ts`): the parsed graph, the
 * facts read off the system the pin built, and the texture its block
 * loaded -- with the bytes when the URL was a browser object URL that dies
 * with the page.
 */
export interface NodeParticleLiveBake {
    snapshot?: NodeParticleSnapshot;
    /** Provider-backed systems execute source initialization and frame steps natively. */
    provider?: true;
    set: number;
    system: number;
    graph: LiveGraph;
    facts: LiveSystemFacts;
    texture: NodeParticleTexture;
}

/**
 * One `registerNodeParticleSet` call, which the scene makes on a whole set
 * rather than on a system it named.
 *
 * How many systems the set has is the graph's answer, so the expansion
 * happens in the driver — the one place that has the built set.
 */
export interface NodeParticleRegistration {
    set: number;
    autoStart: boolean;
}

/**
 * One `system.texture = createTexture2DFromPixels(...)` the scene wrote.
 *
 * A graph whose texture block carries no URL leaves the system untextured,
 * and both `createParticleBillboard` and the Sprite2D bridge throw there —
 * so the assignment is part of the program, and the driver replays it by
 * calling the same module the native asset bakes from.
 */
interface NodeParticleTextureRequest {
    set: number;
    system: number;
    /** `generated:pixels:<module>#<export>`, the executed-module source. */
    source: string;
    width: number;
    height: number;
    /** The sampler literals the call named, in the pin's own spelling. */
    options: Record<string, string>;
}

/**
 * What the scene's whole node-particle program asks generation to run.
 *
 * One request per SCENE rather than per set, because the deterministic seed
 * is global: a scene that seeds `Math.random` once and then steps two sets
 * draws one sequence across both, and replaying each set in its own run
 * would restart it.
 */
export interface NodeParticleBakeRequest {
    sets: readonly NodeParticleSetRequest[];
    steps: readonly NodeParticleStep[];
    /** Which (set, system) pairs a `createParticleBillboard` froze. */
    billboards: readonly { set: number; system: number }[];
    /** Which sets `registerNodeParticleSet` registered on the scene. */
    registrations?: readonly NodeParticleRegistration[];
    /** The textures scene code assigned onto systems, in reach order. */
    textures?: readonly NodeParticleTextureRequest[];
    /** The pure-2D bridges a scene registered on a SpriteRenderer. */
    sprite2d?: readonly NodeParticleSprite2DRequest[];
    buffers?: readonly NodeParticleFrozenBufferRequest[];
}

/** The systems scene code stepped, wrote or froze before the frame loop. */
export function settledParticleSystems(
    program: Pick<NodeParticleBakeRequest, "steps" | "billboards">,
): readonly { readonly set: number; readonly system: number }[] {
    return [
        ...program.steps.flatMap((step) => ("system" in step ? [step] : [])),
        ...program.billboards,
    ];
}

/** The pinned `loadTexture2D` call the graph's texture block made. */
interface NodeParticleTexture {
    /** The URL the graph's own block loaded, or "" for a scene texture. */
    url: string;
    /** `loadTexture2D`'s own `invertY`, as the block passed it. */
    invertY: boolean;
    /**
     * Whether scene code assigned this texture. Its bytes are already a
     * generated asset and its sampler is the pixels loader's, so nothing
     * about it is packaged from a URL.
     */
    sceneAssigned: boolean;
    width: number;
    height: number;
    /** Browser object URLs die with the bake page; their bytes travel with it. */
    bytes?: string;
    mediaType?: string;
}

/**
 * One frozen system: the columns `syncParticleBillboard` reads, one entry
 * per live particle, plus what `createParticleBillboard` reads off the
 * system to build its atlas and its blend.
 */
export interface NodeParticleSystemBake extends NodeParticleRenderSettings {
    /** Which set, and which of its systems, as the scene indexed them. */
    set: number;
    system: number;
    capacity: number;
    /** The pin's numeric `system.blendMode`; `blendForMode` maps it. */
    blendMode: number;
    /**
     * `system.updateSpeed` after the scene's own steps, and whether one more
     * `animateParticleSystem(system, 1)` left every column it reads
     * untouched.
     *
     * `registerNodeParticleSet` appends a callback that animates and
     * re-synchronizes every frame, which one frozen state cannot answer in
     * general. It CAN answer it for a system the scene froze, and that is a
     * measurement rather than an argument about the graph's blocks: the
     * driver takes the state, steps once more, and compares. Generation
     * refuses a registration where either half fails.
     */
    updateSpeed: number;
    stepIsIdentity: boolean;
    texture: NodeParticleTexture | null;
    spriteSheet: { cellWidth: number; cellHeight: number } | null;
    /** `buffer.alive` — the length of every column below. */
    alive: number;
    positions: number[];
    /** Raw Float32 inputs retained for source-derived sprite synchronization. */
    sizeColumns?: { size: number[]; scaleX: number[]; scaleY: number[] };
    colors: number[];
    rotations: number[];
    /** `_spriteSheet.cellIndex` per particle, or null without a sheet. */
    frames: number[] | null;
    /** Requested columns retain their full capacity, including inactive slots. */
    bufferColumns?: Partial<Record<NodeParticleColumn, readonly number[]>>;
}

/**
 * Which systems one registration walked, in the pin's own order.
 *
 * A set's system count is the graph's answer and `systems.push` can add one
 * from another set, so the list is observed rather than predicted: the
 * driver reads `set.systems` at the point the scene registered it.
 */
interface NodeParticleExpansion {
    /** Index into the request's `registrations` or `sprite2d` list. */
    request: number;
    /** The request's own `autoStart`, which the identity probe replays. */
    autoStart: boolean;
    systems: Array<{ set: number; system: number }>;
}

interface NodeParticleBake {
    systems: NodeParticleSystemBake[];
    /** `registerNodeParticleSet` expansions, in request order. */
    registrations: NodeParticleExpansion[];
    /** `registerNodeParticleSet2D*` expansions, in request order. */
    sprite2d: NodeParticleExpansion[];
    /** The systems the pure-2D bindings animate, with their build facts. */
    live: NodeParticleLiveBake[];
}

/** The pinned package path the served driver imports. */
const pinnedPackage = pinnedBrowserEntryUrl;

function nodeParticleGraphExpression(
    graph: NodeParticleGraphSource,
    setIndex: number,
): string {
    if (graph.kind === "literal") {
        return JSON.stringify(graph.graph);
    }
    if (graph.args === undefined) return graph.exportName;
    const args = graph.args
        .map((value, index) => {
            const url = graph.urlArguments?.find(
                (entry) => entry.index === index,
            );
            return url ? `url_${setIndex}_${index}` : JSON.stringify(value);
        })
        .join(", ");
    return `${graph.exportName}(${args})`;
}

/**
 * The URL arguments a factory takes, produced ahead of the build by the
 * same module functions the scene awaited, in the same browser.
 */
function urlArgumentLines(
    graph: NodeParticleGraphSource,
    setIndex: number,
): string[] {
    if (graph.kind !== "module") return [];
    return (graph.urlArguments ?? []).map(
        (entry) =>
            `    const url_${setIndex}_${entry.index} = await ${entry.exportName}();`,
    );
}

/**
 * The scene modules the driver imports, one line each, deduplicated: the
 * graph factories and the pixel-buffer factories a texture assignment names.
 *
 * The corpus writes `../shared/sceneNNN-npe.js`; the suite server transpiles
 * the `.ts` sibling on demand, which is the same resolution the reference
 * capture performs for the scene's own imports.
 */
function graphImports(request: NodeParticleBakeRequest): string {
    const lines = new Set<string>();
    const moduleImport = (module: string, exportName: string): void => {
        const specifier = `/${module.replace(/\.ts$/, ".js")}`;
        lines.add(
            `import { ${exportName} } from ` + `${JSON.stringify(specifier)};`,
        );
    };
    for (const set of request.sets) {
        if (set.graph.kind !== "module") continue;
        moduleImport(set.graph.module, set.graph.exportName);
        for (const url of set.graph.urlArguments ?? []) {
            moduleImport(url.module, url.exportName);
        }
    }
    for (const texture of request.textures ?? []) {
        const { module, exportName } = pixelsModule(texture.source);
        moduleImport(module, exportName);
    }
    return [...lines].join("\n");
}

/** The module and export a `generated:pixels:` source names. */
function pixelsModule(source: string): {
    module: string;
    exportName: string;
} {
    const prefix = "generated:pixels:";
    const separator = source.lastIndexOf("#");
    if (!source.startsWith(prefix) || separator < 0) {
        throw new Error(
            `A node-particle texture names '${source}', which is not an ` +
                "executed pixel-buffer module.",
        );
    }
    return {
        module: source.slice(prefix.length, separator),
        exportName: source.slice(separator + 1),
    };
}

/**
 * The scene's own texture assignments, replayed before anything reads a
 * system's texture. The options travel as the pin's own literals, so the
 * driver's call is the scene's call.
 */
function textureAssignments(
    textures: readonly NodeParticleTextureRequest[],
): string {
    return textures
        .map((texture) => {
            const { exportName } = pixelsModule(texture.source);
            const options = Object.entries(texture.options)
                .map(([name, value]) => `${name}: ${JSON.stringify(value)}`)
                .join(", ");
            return (
                `    systemAt(${texture.set}, ${texture.system}).texture = ` +
                `createTexture2DFromPixels(engine, ${exportName}(), ` +
                `${texture.width}, ${texture.height}` +
                `${options ? `, { ${options} }` : ""});`
            );
        })
        .join("\n");
}

function stepProgram(steps: readonly NodeParticleStep[]): string {
    const lines: string[] = [];
    for (const step of steps) {
        if (step.op === "push-system") {
            lines.push(
                `    sets[${step.set}].systems.push(` +
                    `systemAt(${step.fromSet}, ${step.fromSystem}));`,
            );
            continue;
        }
        if (step.op === "random-restore") {
            lines.push("    Math.random = originalRandom;");
            continue;
        }
        if (step.op === "random") {
            // The captures and the arrow go into a scope of their own. They
            // are the scene's own names, and the driver's top level already
            // holds the engine, the scene, the sets and every pinned import
            // -- a seed named `scene` would otherwise redeclare one of them
            // and throw from code the scene's author never wrote.
            lines.push(
                "    Math.random = (() => {",
                ...step.declarations.map(
                    (declaration) => `        ${declaration}`,
                ),
                `        return ${step.arrow};`,
                "    })();",
            );
            continue;
        }
        const system = `systemAt(${step.set}, ${step.system})`;
        if (step.op === "buffer-write") {
            lines.push(
                `    ${system}.buffer.${step.column}[${step.index}] = ` +
                    `${Object.is(step.value, -0) ? "-0" : step.value};`,
            );
        } else if (step.op === "expect-alive") {
            // The scene's own message is a template over the very count it
            // rejects; the driver knows that count, so it reports the real
            // one rather than replaying text with an interpolation.
            const label =
                `node-particle bake: set ${step.set} system ` +
                `${step.system} has `;
            const tail =
                ` live particles, which the scene's own guard rejects ` +
                `(${step.operator} ${step.value}).`;
            lines.push(
                `    if (${system}.buffer.alive ${step.operator} ` +
                    `${step.value}) {`,
                `        throw new Error(${JSON.stringify(label)} + ` +
                    `${system}.buffer.alive + ${JSON.stringify(tail)});`,
                "    }",
            );
        } else if (step.op === "start") {
            lines.push(`    startParticleSystem(${system});`);
        } else if (step.op === "stop") {
            lines.push(`    stopParticleSystem(${system});`);
        } else if (step.op === "scalar") {
            lines.push(`    ${system}.${step.name} = ${step.value};`);
        } else {
            lines.push(`    animateParticleSystem(${system}, ${step.ratio});`);
        }
    }
    return lines.join("\n");
}

function cameraLines(set: NodeParticleSetRequest): string[] {
    if (!set.camera) return ["    scene.camera = null;"];
    const { alpha, beta, radius, target } = set.camera;
    return [
        `    scene.camera = createArcRotateCamera(${alpha}, ${beta}, ` +
            `${radius}, { x: ${target[0]}, y: ${target[1]}, ` +
            `z: ${target[2]} });`,
        ...set.camera.properties.map(
            ([name, value]) => `    scene.camera.${name} = ${value};`,
        ),
    ];
}

/**
 * The graph argument a build reads: the parse, wrapped in the pin's own
 * normalizer when the scene wrapped it. The composition is the pin's
 * documented one -- `normalizeNodeParticleGraph(parseNodeParticleSource(x))`
 * -- and it stays async because the normalizer fetches its heavy runtime
 * lazily, only for a graph that actually carries a Teleport-family block.
 */
function graphArgument(
    graph: NodeParticleGraphSource,
    setIndex: number,
): string {
    const parsed = `parseNodeParticleSource(${nodeParticleGraphExpression(graph, setIndex)})`;
    return graph.normalized
        ? `await normalizeNodeParticleGraph(${parsed})`
        : parsed;
}

/**
 * The build calls, one per set. Each parsed graph's block map is wrapped
 * to record the order the pin's `buildBlock` looks blocks up, which is the
 * traversal the live lowering restates and checks itself against; a
 * frozen set pays one array push per lookup and reads none of it.
 */
function buildCalls(sets: readonly NodeParticleSetRequest[]): string {
    return sets
        .map((set, index) =>
            [
                ...cameraLines(set),
                ...urlArgumentLines(set.graph, index),
                `    graphs[${index}] = ${graphArgument(set.graph, index)};`,
                ...(set.camera
                    ? []
                    : [
                          `    if ([...graphs[${index}].blocks.values()].some((b) => b.className === "UpdateFlowMapBlock" || b.className === "AlignAngleBlock" || (b.className === "ParticleInputBlock" && b.serialized?.systemSource === 4))) { throw new Error("A camera-dependent node-particle build (UpdateFlowMapBlock, AlignAngleBlock, or SYS_CAMERA_POSITION) reads the scene's camera through getNpeSceneSource; this scene's camera is not a static arc-rotate construction."); }`,
                      ]),
                `    visits[${index}] = [];`,
                `    graphs[${index}].blocks = recordVisits(graphs[${index}].blocks, visits[${index}]);`,
                `    sets[${index}] = await ${set.builder}(engine, scene,`,
                `        graphs[${index}], ${set.native ? `withNodeParticleEmitterProvider(() => createTranslationMat4(${set.emitter.join(", ")}), ` : ""}{`,
                `        emitter: { x: ${set.emitter[0]}, ` +
                    `y: ${set.emitter[1]}, z: ${set.emitter[2]} },`,
                ...(set.textureBaseUrl === undefined
                    ? []
                    : [
                          "        textureBaseUrl: " +
                              `${JSON.stringify(set.textureBaseUrl)},`,
                      ]),
                set.native ? "    }));" : "    });",
                ...(set.enableBlendModes
                    ? [
                          `    sets[${index}] = ` +
                              `enableNodeParticleBlendModes(sets[${index}]);`,
                      ]
                    : []),
            ].join("\n"),
        )
        .join("\n");
}

/**
 * The pinned entry points the driver imports beyond the fixed set: the
 * builders the scene reached, and the enabler when one of them applied it.
 */
function driverImports(sets: readonly NodeParticleSetRequest[]): string[] {
    const names = new Set<string>(sets.map((set) => set.builder));
    if (sets.some((set) => set.enableBlendModes)) {
        names.add("enableNodeParticleBlendModes");
    }
    if (sets.some((set) => set.graph.normalized)) {
        names.add("normalizeNodeParticleGraph");
    }
    if (sets.some((set) => set.native))
        names.add("withNodeParticleEmitterProvider");
    return [...names];
}

/**
 * The driver: the pinned chain, in the order the scene wrote it.
 *
 * It is a module the compiler assembles rather than the scene's own source
 * -- the compiler already lowered that source, so it knows the sequence --
 * which keeps generation out of the business of running arbitrary scene
 * code. What crosses from the scene is data (each graph, each emitter, each
 * ratio) plus the one function a deterministic seed has to be.
 */
function driverModule(request: NodeParticleBakeRequest): string {
    const builders = driverImports(request.sets).join(`,\n         `);
    return `import { createEngine, createSceneContext, enableDeviceLostSceneRecovery,
         createArcRotateCamera, parseNodeParticleSource, startParticleSystem, createTranslationMat4,
         stopParticleSystem, animateParticleSystem, createParticleBillboard,
         syncParticleBillboard, createTexture2DFromPixels,
         ${builders} } from ${JSON.stringify(pinnedPackage)};
${graphImports(request)}
${pageBase64Script}
window.__bakeNodeParticles = async () => {
    const canvas = document.getElementById(${JSON.stringify(HOST_PRIMARY_CANVAS_ID)});
    const engine = await createEngine(canvas);
    // The pin's own recovery capture records every loadTexture2D against the
    // texture it produced, so a graph's texture URL and its options are read
    // back from the pin rather than re-resolved here.
    enableDeviceLostSceneRecovery(engine);
    const scene = createSceneContext(engine);
    // Held so a scene that closes its seeded window puts back the same
    // generator the page started with.
    const originalRandom = Math.random;
    const sets = [];
    const graphs = [];
    const visits = [];
    // The pin's buildBlock looks each block up once, after marking it, so
    // the lookups ARE its traversal order; a map that records them is what
    // the live lowering compares its own restated walk against.
    const recordVisits = (blocks, log) => {
        const recording = new Map(blocks);
        const plain = Map.prototype.get.bind(recording);
        recording.get = (key) => {
            log.push(key);
            return plain(key);
        };
        return recording;
    };
${buildCalls(request.sets)}
    const systemAt = (setIndex, index) => {
        const system = sets[setIndex].systems[index];
        if (!system) {
            throw new Error("node-particle bake: set " + setIndex + " built " +
                sets[setIndex].systems.length +
                " system(s); the scene names index " + index);
        }
        return system;
    };
    // The (set, system) pair a system was BUILT as, stamped before any
    // systems.push can move it into another set's list.
    const origins = new Map();
    for (let setIndex = 0; setIndex < sets.length; setIndex++) {
        sets[setIndex].systems.forEach((system, index) => {
            if (!origins.has(system)) {
                origins.set(system, { set: setIndex, system: index });
            }
        });
    }
    const originOf = (system) => {
        const origin = origins.get(system);
        if (!origin) {
            throw new Error("node-particle bake: a registered system was not built by any set");
        }
        return origin;
    };
${textureAssignments(request.textures ?? [])}
    const scalarState = (system) => Object.fromEntries(Object.entries(system).filter(
        ([, value]) => typeof value === "number" || typeof value === "boolean"));
    const builtScalars = new Map([...origins.keys()].map((system) => [system, scalarState(system)]));
${stepProgram(request.steps)}
    // A registration names a SET; how many systems it has is the graph's
    // answer, and systems.push can add one built elsewhere, so the
    // expansion happens here, in the pin's own order. Each system carries
    // the (set, system) pair it was BUILT as, which is the key the baked
    // table is looked up by.
    const frozen = ${JSON.stringify([
        ...request.billboards,
        ...(request.buffers ?? [])
            .filter(
                (buffer) =>
                    !request.billboards.some(
                        (entry) =>
                            entry.set === buffer.set &&
                            entry.system === buffer.system,
                    ),
            )
            .map(({ set, system }) => ({ set, system })),
    ])};
    const bufferRequests = ${JSON.stringify(request.buffers ?? [])};
    // A system the scene neither stepped nor froze is live in a pure-2D
    // binding: the renderer animates it every frame, and the live lowering
    // takes the built graph instead. \`set.systems\` can hold both kinds.
    const settled = new Set(${JSON.stringify([
        ...new Set(
            [
                ...settledParticleSystems(request),
                ...(request.buffers ?? []),
            ].map(({ set, system }) => `${set}:${system}`),
        ),
    ])});
    const live2d = new Map();
    const nativeSets = ${JSON.stringify(request.sets.flatMap((set, index) => (set.native ? [index] : [])))};
    const expand = (requests, sprite2d) =>
        requests.map(({ set: setIndex, autoStart }, request) => ({
            request,
            autoStart: autoStart ?? true,
            systems: sets[setIndex].systems.map((system) => {
                const origin = originOf(system);
                const key = origin.set + ":" + origin.system;
                if (sprite2d && !settled.has(key)) {
                    live2d.set(key, origin);
                } else if (!nativeSets.includes(origin.set) && !frozen.some((entry) =>
                    entry.set === origin.set && entry.system === origin.system)) {
                    frozen.push({ set: origin.set, system: origin.system });
                }
                return origin;
            }),
        }));
    const registrationExpansions = expand(${JSON.stringify([
        ...(request.registrations ?? []),
    ])}, false);
    const sprite2dExpansions = expand(${JSON.stringify([
        ...(request.sprite2d ?? []),
    ])}, true);
    const sceneTextures = ${JSON.stringify(
        (request.textures ?? []).map(({ set, system }) => ({ set, system })),
    )};
    const textureBytes = async (source) => {
        if (!source?.url.startsWith("blob:")) return {};
        const blob = await (await fetch(source.url)).blob();
        return {
            bytes: bblBase64(new Uint8Array(await blob.arrayBuffer())),
            mediaType: blob.type,
        };
    };
    const hooked = new Map();
    for (const expansion of registrationExpansions.concat(sprite2dExpansions)) {
        for (const entry of expansion.systems) {
            const key = entry.set + ":" + entry.system;
            hooked.set(key, (hooked.get(key) ?? false) || expansion.autoStart);
        }
    }
    const systems = [];
    const billboardSnapshots = new Map();
    for (const { set: setIndex, system: index } of frozen) {
        const system = systemAt(setIndex, index);
        // The billboard is built and synced so the atlas the pin derives and
        // the count it writes are observed rather than predicted; the bake
        // itself is the buffer that sync reads.
        const billboard = createParticleBillboard(system);
        syncParticleBillboard(system, billboard);
        if (hooked.has(setIndex + ":" + index)) {
            billboardSnapshots.set(system, { billboard, data: billboard._instanceData.slice(0, billboard.count * billboard._instanceFloatsPerSprite) });
        }
        const buffer = system.buffer;
        const alive = buffer.alive;
        if (alive !== billboard.count) {
            throw new Error("node-particle bake: sync wrote " + billboard.count +
                " of " + alive + " live particles");
        }
        const sheet = system._spriteSheet;
        // A texture the SCENE assigned came from createTexture2DFromPixels,
        // whose bytes are already a generated asset; only a texture the
        // graph's own block loaded carries a URL to package.
        const sceneTextured = sceneTextures.some(
            (entry) => entry.set === setIndex && entry.system === index);
        const source = system.texture && !sceneTextured
            ? system.texture._recoverySource
            : null;
        if (system.texture && !sceneTextured && (!source || source.kind !== "url")) {
            throw new Error("node-particle bake: the system's texture is not a loaded image");
        }
        const positions = [];
        const colors = [];
        const rotations = [];
        const frames = sheet ? [] : null;
        const bufferRequest = bufferRequests.find((entry) =>
            entry.set === setIndex && entry.system === index);
        const bufferColumns = bufferRequest ? {} : undefined;
        for (const column of bufferRequest?.columns ?? []) {
            const expected = ${JSON.stringify(nodeParticleColumnWidths)}[column];
            const values = buffer[column];
            const constructor = expected === "f32" ? Float32Array
                : expected === "f64" ? Float64Array : Uint32Array;
            if (!(values instanceof constructor) || values.length !== buffer.capacity ||
                !values.every((value) => Number.isFinite(value) && !Object.is(value, -0))) {
                throw new Error("node-particle bake: unsupported frozen buffer column " + column);
            }
            bufferColumns[column] = Array.from(values);
        }
        for (let i = 0; i < alive; i++) {
            positions.push(buffer.posX[i], buffer.posY[i], buffer.posZ[i]);
            colors.push(buffer.colorR[i], buffer.colorG[i], buffer.colorB[i], buffer.colorA[i]);
            rotations.push(buffer.angle[i]);
            if (frames) frames.push(sheet.cellIndex[i]);
        }
        systems.push({
            set: setIndex,
            system: index,
            capacity: buffer.capacity,
            blendMode: system.blendMode,
            billboardMode: system._billboardMode,
            isBillboardBased: system._isBillboardBased,
            renderingGroupId: system._renderingGroupId,
            creationOrder: system._creationOrder,
            translationPivot: [system._translationPivot.x, system._translationPivot.y],
            textureMask: [system._textureMask.r, system._textureMask.g, system._textureMask.b, system._textureMask.a],
            updateSpeed: system.updateSpeed,
            stepIsIdentity: false,
            texture: system.texture
                ? {
                      url: source ? source.url : "",
                      invertY: source ? source.opts.invertY === true : false,
                      sceneAssigned: sceneTextured,
                      width: system.texture.width,
                      height: system.texture.height,
                      ...await textureBytes(source),
                  }
                : null,
            spriteSheet: sheet
                ? { cellWidth: sheet.cellWidth, cellHeight: sheet.cellHeight }
                : null,
            alive,
            positions,
            sizeColumns: {
                size: Array.from(buffer.size.subarray(0, alive)),
                scaleX: Array.from(buffer.scaleX.subarray(0, alive)),
                scaleY: Array.from(buffer.scaleY.subarray(0, alive)),
            },
            colors,
            rotations,
            frames,
            ...(bufferColumns ? { bufferColumns } : {}),
        });
    }
    // The live systems: the parsed graph the pin built, and what its build
    // installed, read off the system itself so the live lowering's own
    // evaluation of the same graph has something to be checked against.
    const live = [];
    const emitters = ${JSON.stringify(request.sets.map((set) => set.emitter))};
    const liveExpansions = [{ systems: [...live2d.values()] }];
    for (const set of nativeSets) {
        liveExpansions.push({ provider: true, systems: sets[set].systems.map(originOf) });
    }
    for (const entry of bufferRequests.filter((entry) => entry.runtime)) {
        liveExpansions.push({ snapshot: true, systems: [entry] });
    }
    for (const expansion of liveExpansions) {
        for (const entry of expansion.systems) {
            const system = systemAt(entry.set, entry.system);
            const graph = graphs[entry.set];
            const systemBlockId = graph.systemBlockIds[entry.system];
            if (systemBlockId === undefined) {
                throw new Error("node-particle bake: a live system has no SystemBlock root");
            }
            const sceneTextured = sceneTextures.some((texture) =>
                texture.set === entry.set && texture.system === entry.system);
            const source = system.texture && !sceneTextured ? system.texture._recoverySource : null;
            if (!system.texture || (!sceneTextured && (!source || source.kind !== "url"))) {
                throw new Error("node-particle bake: a live system's texture is not a loaded image");
            }
            const slots = {};
            for (const slot of ${JSON.stringify(SLOT_NAMES)}) {
                slots[slot] = system[slot] !== null;
            }
            const hooks = {};
            for (const hook of ${JSON.stringify(HOOK_NAMES)}) {
                hooks[hook] = system[hook] !== undefined;
            }
            const emitter = emitters[entry.set];
            const scalars = expansion.snapshot ? builtScalars.get(system) : system;
            live.push({
                ...(expansion.snapshot ? { snapshot: {
                    columns: Object.fromEntries([
                        ...Object.keys(${JSON.stringify(nodeParticleColumnWidths)}).map((name) => [name, Array.from(system.buffer[name])]),
                        ...[...system.buffer._columns].map(([name, values]) => [name, Array.from(values)]),
                    ]),
                    scalars: scalarState(system),
                    alive: system.buffer.alive,
                    nextId: system.buffer._nextId,
                } } : {}),
                ...(expansion.provider ? { provider: true } : {}),
                set: entry.set,
                system: entry.system,
                graph: {
                    blocks: [...graph.blocks.values()].map((block) => ({
                        id: block.id,
                        className: block.className,
                        name: block.name,
                        inputs: block.inputs,
                        serialized: block.serialized,
                    })),
                    systemBlockIds: graph.systemBlockIds,
                },
                facts: {
                    set: entry.set,
                    system: entry.system,
                    systemBlockId,
                    capacity: system.buffer.capacity,
                    emitRate: scalars.emitRate,
                    updateSpeed: scalars.updateSpeed,
                    blendMode: scalars.blendMode,
                    targetStopDuration: scalars.targetStopDuration,
                    billboardMode: scalars._billboardMode,
                    isBillboardBased: scalars._isBillboardBased,
                    renderingGroupId: scalars._renderingGroupId,
                    creationOrder: system._creationOrder,
                    translationPivot: [system._translationPivot.x, system._translationPivot.y],
                    textureMask: [system._textureMask.r, system._textureMask.g, system._textureMask.b, system._textureMask.a],
                    updateSteps: system.updateSteps.length,
                    slots,
                    hooks,
                    emitter,
                    emitterWorldMatrix: Array.from(createTranslationMat4(emitter[0], emitter[1], emitter[2])),
                    visitOrder: visits[entry.set],
                },
                texture: {
                    url: source ? source.url : "",
                    invertY: source ? source.opts.invertY === true : false,
                    sceneAssigned: sceneTextured,
                    width: system.texture.width,
                    height: system.texture.height,
                    ...(expansion.snapshot ? {} : await textureBytes(source)),
                },
            });
        }
    }
    // Every state is read before any probe runs: a probe step consumes the
    // seeded sequence, and a later system's extraction must not see it.
    // Only a REGISTERED system needs the probe -- it is the per-frame step
    // that has to be the identity -- and the step is a full simulation
    // frame, so a scene that registers nothing pays nothing.
    // A registration with autoStart starts its systems BEFORE the hook
    // runs, and an unstarted system leaves animateParticleSystem at its
    // first line -- so the probe replays the start it would have had.
    for (const baked of systems) {
        if (!hooked.has(baked.set + ":" + baked.system)) continue;
        const system = systemAt(baked.set, baked.system);
        if (hooked.get(baked.set + ":" + baked.system)) {
            startParticleSystem(system);
        }
        animateParticleSystem(system, 1);
        const buffer = system.buffer;
        const sheet = system._spriteSheet;
        let same = buffer.alive === baked.alive;
        for (let i = 0; same && i < buffer.alive; i++) {
            same =
                buffer.posX[i] === baked.positions[i * 3] &&
                buffer.posY[i] === baked.positions[i * 3 + 1] &&
                buffer.posZ[i] === baked.positions[i * 3 + 2] &&
                buffer.size[i] === baked.sizeColumns.size[i] &&
                buffer.scaleX[i] === baked.sizeColumns.scaleX[i] &&
                buffer.scaleY[i] === baked.sizeColumns.scaleY[i] &&
                buffer.colorR[i] === baked.colors[i * 4] &&
                buffer.colorG[i] === baked.colors[i * 4 + 1] &&
                buffer.colorB[i] === baked.colors[i * 4 + 2] &&
                buffer.colorA[i] === baked.colors[i * 4 + 3] &&
                buffer.angle[i] === baked.rotations[i] &&
                (!sheet || sheet.cellIndex[i] === baked.frames[i]);
        }
        for (const [column, values] of Object.entries(baked.bufferColumns ?? {})) {
            same = same && values.length === buffer[column].length &&
                values.every((value, index) => Object.is(value, buffer[column][index]));
        }
        const snapshot = billboardSnapshots.get(system);
        syncParticleBillboard(system, snapshot.billboard);
        same = same && snapshot.billboard.count === baked.alive && snapshot.data.every(
            (value, index) => Object.is(value, snapshot.billboard._instanceData[index]));
        baked.stepIsIdentity = same;
    }
    return {
        systems,
        registrations: registrationExpansions,
        sprite2d: sprite2dExpansions,
        live,
    };
};
`;
}

function assertBake(value: unknown): NodeParticleBake {
    if (
        typeof value !== "object" ||
        value === null ||
        !Array.isArray((value as { systems?: unknown }).systems) ||
        !Array.isArray((value as { sprite2d?: unknown }).sprite2d) ||
        !Array.isArray((value as { live?: unknown }).live)
    ) {
        throw new Error("The node-particle bake returned no systems.");
    }
    return value as NodeParticleBake;
}

/**
 * Run one reached node-particle set through the pin in headless Chromium and
 * return the frozen state it produced.
 *
 * The simulation is deterministic in its declared inputs — the driver
 * text (which carries every graph literal, step and seeded-random
 * arrow), the scene-adjacent modules the driver imports (graph
 * factories and pixel-buffer factories, with their sibling imports),
 * the pin, and the Chrome that runs it — so a repeat compile replays
 * the frozen state from the bake cache. The cached payload is exactly
 * the JSON that crossed the page boundary, and a request whose module
 * closure cannot be resolved is baked uncached rather than guessed at.
 */
export async function bakeNodeParticles(
    request: NodeParticleBakeRequest,
): Promise<NodeParticleBake> {
    const driver = driverModule(request);
    const bake = async (): Promise<NodeParticleBake> => {
        const server = createSuiteSceneServer(driver);
        const result = await runPageGlobal(server, "__bakeNodeParticles", {
            serverName: "node-particle bake server",
            shared: true,
            browserRequirement:
                "Baking a node-particle simulation requires Chrome or Edge.",
            browserArgs: screenshotCaptureBrowserArgs,
            viewport: { width: 1280, height: 720 },
            pageErrorPrefix: "Node particle",
            consoleErrorPrefix: "Node particle module",
        });
        return assertBake(result);
    };
    const modules = new Set<string>();
    for (const set of request.sets) {
        if (set.graph.kind === "module") modules.add(set.graph.module);
    }
    for (const texture of request.textures ?? []) {
        modules.add(pixelsModule(texture.source).module);
    }
    const closure = moduleClosureBytes([...modules]);
    if (closure === undefined) return bake();
    return assertBake(
        await cachedJsonBake<NodeParticleBake>(
            {
                kind: "node-particle",
                // 3: the bake carries SystemBlock render settings and creationOrder.
                version: "3",
                module: moduleIdentity(import.meta.url),
                browser: true,
                buildConditions: true,
                parameters: {},
                inputs: [Buffer.from(driver, "utf8"), ...closure],
            },
            bake,
        ),
    );
}
