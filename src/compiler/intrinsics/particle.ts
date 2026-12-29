import { writable } from "../writable.js";
import type { ReachServices } from "../reach-services.js";
// The node-particle family records graph builds and source lifecycle calls.
// Frozen systems execute the pin during generation, preserving V8-dependent
// random sequences. Live pure-2D bindings and provider-backed systems lower
// supported pinned evaluators into native simulation state. Providers also
// retain source callbacks and execute authored setup/step calls natively.
// Both paths share the pinned atlas, blend and particle-to-sprite bridges;
// unsupported combinations refuse where their source operation is reached.
// The node-particle family records graph builds and source lifecycle calls.
// Frozen systems execute the pin during generation, preserving V8-dependent
// random sequences. Live pure-2D bindings and provider-backed systems lower
// supported pinned evaluators into native simulation state. Providers also
// retain source callbacks and execute authored setup/step calls natively.
// Both paths share the pinned atlas, blend and particle-to-sprite bridges;
// unsupported combinations refuse where their source operation is reached.
import { createHash } from "node:crypto";
import ts from "typescript";
import { requireParticleBakeWritable } from "../particle-buffer.js";
import { type ExecutedModuleReferenceContext } from "../assets.js";
import {
    type ObjectValidationContext,
    type PositiveIntegerContext,
    type StaticBooleanContext,
} from "../option-helpers.js";
import type {
    CompiledNodeParticles,
    NodeParticleManifest,
    PixelsTextureSource,
} from "../types.js";
import {
    type NodeParticleSprite2DRequest,
    settledParticleSystems,
} from "../../pinned-node-particle.js";
// The pin's own bridge defaults, read from the one table
// `node-particle-lowerer.ts` asserts against the pinned declarations —
// so the values resolved here cannot drift from the pin unseen.
// The pin's own bridge defaults, read from the one table
// `node-particle-lowerer.ts` asserts against the pinned declarations —
// so the values resolved here cannot drift from the pin unseen.
import {
    pinnedDefaultFlag,
    pinnedDefaultNumber,
    pinnedDefaultVec2,
} from "../../lowering/pinned-material-defaults.js";
import type { IntrinsicCallContext } from "./context.js";

interface ParticleIntrinsicContext
    extends
        IntrinsicCallContext,
        ExecutedModuleReferenceContext,
        ObjectValidationContext,
        PositiveIntegerContext,
        StaticBooleanContext,
        Pick<ReachServices, "sceneManifest"> {}

/** The options a node-particle build takes. */
export const PARTICLE_BUILD_OPTIONS: readonly string[] = [
    "emitter",
    "textureBaseUrl",
];
export const PARTICLE_BUILD_OPTIONS_REFUSAL =
    "Reached node-particle builds take 'emitter' and 'textureBaseUrl'; an emitter world matrix is not lowered.";

/** What the node-particle bake's records read of a compilation. */
export type ParticleBakeContext = Pick<
    ParticleIntrinsicContext,
    "sceneManifest" | "fail" | "isRuntimeResourceConstruction"
>;

/** Whether a live pure-2D binding already took this set. */
function isLive(context: ParticleBakeContext, set: number): boolean {
    return context.sceneManifest.reachedNodeParticles.sprite2d.some(
        (binding) => binding.set === set && binding.live === true,
    );
}

/** A pure-2D binding's option names, its layer's. */
export const SPRITE2D_OPTIONS = {
    keys: ["autoStart", "pixelsPerUnit", "originPx", "invertY", "layer"],
    keysRefusal:
        "A pure-2D node-particle binding takes autoStart, pixelsPerUnit, " +
        "originPx, invertY and layer.",
    layerKeys: ["opacity", "visible", "order"],
    layerKeysRefusal:
        "A bridge-owned layer takes opacity, visible and order; its " +
        "view is not lowered.",
} as const;

/** A pure-2D binding's options the call leaves out: the pin's defaults. */
export function sprite2dDefaults(): Pick<
    ParticleSprite2DOptions,
    "autoStart" | "pixelsPerUnit" | "originPx" | "invertY"
> {
    return {
        autoStart: pinnedDefaultFlag("sprite2dAutoStart"),
        pixelsPerUnit: pinnedDefaultNumber("sprite2dPixelsPerUnit"),
        originPx: pinnedDefaultVec2("sprite2dOriginPx"),
        invertY: pinnedDefaultFlag("sprite2dInvertY"),
    };
}

/** Whether a `createParticleBillboard` already froze this system. */
function isFrozen(
    context: ParticleBakeContext,
    set: number,
    system: number,
): boolean {
    return context.sceneManifest.reachedNodeParticles.billboards.some(
        (frozen) => frozen.set === set && frozen.system === system,
    );
}

/**
 * Refuse a step recorded after the system's state was already baked.
 *
 * `createParticleBillboard` folds the frozen state, so a scene that steps
 * the simulation again afterwards is asking for a second frame this port
 * does not carry -- and silently baking the earlier one would render the
 * wrong pose.
 */
function requireUnbaked(
    context: ParticleBakeContext,
    set: number,
    system: number,
    node: ts.Node,
): void {
    requireParticleBakeWritable(context, { set, system }, node);
    if (
        context.sceneManifest.reachedNodeParticles.buffers.some(
            (entry) =>
                entry.set === set && entry.system === system && entry.runtime,
        )
    ) {
        context.fail(
            node,
            "Generation-time particle simulation cannot follow runtime buffer initialization.",
        );
    }
    if (isFrozen(context, set, system)) {
        context.fail(
            node,
            "This particle system was already frozen by " +
                "createParticleBillboard; the bake carries one state.",
        );
    }
    if (isLive(context, set)) {
        context.fail(
            node,
            "This particle system is animated every frame by its pure-2D " +
                "binding; a scene step on a live system is not lowered.",
        );
    }
}

/**
 * Refuse a set whose kind differs from the program's others: native
 * provider-backed and generation-only sets must observe one Math.random
 * sequence.
 */
export function requireOneParticleKind(
    context: Pick<ParticleBakeContext, "sceneManifest" | "fail">,
    native: boolean,
    node: ts.Node,
): void {
    if (
        context.sceneManifest.reachedNodeParticles.sets.some(
            (set) => !!set.native !== native,
        )
    )
        context.fail(
            node,
            "Native provider-backed and generation-only particle sets cannot share one program; their simulations must observe one Math.random sequence.",
        );
}

/** A frozen system's lifecycle or animation step, which the bake replays in order. */
export function recordParticleStep(
    context: ParticleBakeContext,
    step:
        | { op: "start" | "stop"; set: number; system: number }
        | { op: "animate"; set: number; system: number; ratio: number },
    node: ts.Node,
): void {
    requireUnbaked(context, step.set, step.system, node);
    context.sceneManifest.reachedNodeParticles.steps.push(step);
}

/**
 * The scalars a scene writes on a node-particle system: inputs to
 * `animateParticleSystem` rather than properties of the state it produces,
 * so a write travels to the bake as one more step in the sequence.
 * `blendMode` and `texture` are not here: the first would move a composed
 * variant after the set is closed, and the second is a resource.
 */
export const PARTICLE_SCALARS = [
    "emitRate",
    "updateSpeed",
    "targetStopDuration",
] as const;
export type ParticleScalar = (typeof PARTICLE_SCALARS)[number];

/**
 * A generation-only system's scalar write (`PARTICLE_SCALARS`), recorded
 * where the scene made it: the bake replays the sequence, so `updateSpeed
 * = 0` after the last step is what freezes a system a scene registers.
 */
export function recordParticleScalar(
    context: ParticleBakeContext,
    target: { readonly set: number; readonly system: number },
    name: ParticleScalar,
    value: number | undefined,
    node: ts.Node,
): void {
    requireParticleBakeWritable(context, target, node);
    if (value === undefined)
        context.fail(
            node,
            `A node-particle system's ${name} is a static number: the simulation runs at generation.`,
        );
    context.sceneManifest.reachedNodeParticles.steps.push({
        op: "scalar",
        ...target,
        name,
        value,
    });
}

/**
 * `system.texture = <texture>`: the image a system renders with. A graph
 * whose `ParticleTextureSourceBlock` carries no URL leaves the system
 * untextured, so the scene assigns it, and the write is part of the program
 * the bake replays: folded rather than emitted, read by the atlas the
 * generated billboard builder makes. It comes from
 * `createTexture2DFromPixels` with a static size (`pixels`); one written
 * after the system's billboard was built, or a second one, refuses.
 */
export function recordParticleTexture(
    context: ParticleBakeContext,
    target: { readonly set: number; readonly system: number },
    pixels: PixelsTextureSource | undefined,
    node: ts.Node,
): void {
    const { set, system } = target;
    const program = context.sceneManifest.reachedNodeParticles;
    if (program.sets[set]?.native && context.isRuntimeResourceConstruction())
        context.fail(
            node,
            "A provider-backed particle texture must be assigned before recurring frame callbacks; its native atlas is built once.",
        );
    if (!pixels)
        return context.fail(
            node,
            "A node-particle system's texture comes from createTexture2DFromPixels with a static size: the bake partitions its atlas by that size, and the graph's own texture block loads every other kind.",
        );
    if (
        program.billboards.some(
            (frozen) => frozen.set === set && frozen.system === system,
        ) ||
        program.registrations.some((entry) => entry.set === set)
    )
        context.fail(
            node,
            "This particle system's billboard was already built; its texture is read there.",
        );
    if (
        program.textures.some(
            (entry) => entry.set === set && entry.system === system,
        )
    )
        context.fail(
            node,
            "This particle system's texture is already assigned; the bake carries one.",
        );
    program.textures.push({ set, system, ...pixels });
}

/**
 * `enableNodeParticleBlendModes`: the pin's enabler installs one
 * `_registerBillboard` per system and returns the same set, so what is
 * recorded is that the chain ran.
 */
export function recordParticleBlendModes(
    context: ParticleBakeContext,
    set: number,
    node: ts.Node,
): void {
    const program = context.sceneManifest.reachedNodeParticles;
    const request = program.sets[set]!;
    if (
        request.native &&
        (context.isRuntimeResourceConstruction() ||
            program.registrations.some((entry) => entry.set === set))
    )
        context.fail(
            node,
            "Native particle blend modes must be enabled before registration and recurring frame callbacks; the enabler affects future billboards.",
        );
    writable(request).enableBlendModes = true;
}

/** What a set's registration reaches: a billboard system is a scene renderable, so a scene of nothing but particles still compiles the scene renderer. */
export const PARTICLE_REGISTRATION_FEATURES = [
    "sprite:billboard",
    "particle:node",
    "renderer:scene",
] as const;

/**
 * `registerNodeParticleSet`: one registration per set, the bake carrying
 * one state per system; its request index, which the native registration
 * names (`particleRegistrationCpp`). A native set's registration in an
 * arm of an `if` whose other arm registers it too (`alternative`) is a
 * request of its own: the two never run together.
 */
export function recordParticleRegistration(
    context: ParticleBakeContext,
    set: number,
    autoStart: boolean,
    node: ts.Node,
    alternative = false,
): number {
    const program = context.sceneManifest.reachedNodeParticles;
    if (program.sets[set]?.native && context.isRuntimeResourceConstruction())
        context.fail(
            node,
            "A provider-backed particle set must be registered before recurring frame callbacks; repeated registration creates additional billboards and callbacks.",
        );
    if (
        !(alternative && program.sets[set]?.native) &&
        program.registrations.some((entry) => entry.set === set)
    )
        context.fail(
            node,
            "This node-particle set is already registered; the bake carries one state per system.",
        );
    program.registrations.push({ set, autoStart });
    return program.registrations.length - 1;
}

/** What a pure-2D binding reaches. */
export const PARTICLE_SPRITE2D_FEATURES = [
    "sprite:2d",
    "particle:node",
] as const;

/** A pure-2D binding's options, its origin static (`sprite2dOptions`). */
export type ParticleSprite2DOptions = Omit<
    NodeParticleSprite2DRequest,
    "set" | "exact" | "live" | "retainFrozen"
>;

/**
 * `registerNodeParticleSet2D` (`exact`: `...WithBlendModes`): one binding
 * per set. A system the scene never stepped or froze is live: the pin's
 * registrar animates it every frame from the renderer's hook, and the
 * lowering simulates it natively from the graph
 * (`src/lowering/node-particle-live-lowerer.ts`), its random draws the
 * pinned generator's. The set is `live` when it, or a system pushed into
 * it, is one; the bake tells its systems apart. Its request index, which
 * the native binding names (`particleSprite2DCpp`).
 */
export function recordParticleSprite2D(
    context: ParticleBakeContext,
    set: number,
    exact: boolean,
    options: ParticleSprite2DOptions,
    node: ts.Node,
): { readonly request: number; readonly live: boolean } {
    const program = context.sceneManifest.reachedNodeParticles;
    if (program.sets[set]?.native)
        context.fail(
            node,
            "Provider-backed particle systems draw through registerNodeParticleSet; the pure-2D provider bridge is not lowered.",
        );
    if (program.sprite2d.some((entry) => entry.set === set))
        context.fail(
            node,
            "This node-particle set already has a pure-2D " +
                "binding; the bake carries one state per system.",
        );
    const settled = settledParticleSystems(program);
    const untouched = !settled.some((entry) => entry.set === set);
    const live =
        untouched ||
        program.steps.some(
            (step) =>
                step.op === "push-system" &&
                step.set === set &&
                !settled.some(
                    (entry) =>
                        entry.set === step.fromSet &&
                        entry.system === step.fromSystem,
                ),
        );
    const sheet = program.buffers.some(
        (buffer) => buffer.set === set && buffer.sheet,
    );
    if (untouched && sheet)
        context.fail(
            node,
            "A scene-supplied particle sprite sheet requires a frozen system; live sprite-sheet simulation is not lowered.",
        );
    if (untouched && program.buffers.some((buffer) => buffer.set === set))
        context.fail(
            node,
            "A frozen particle buffer read cannot be combined with live particle simulation.",
        );
    program.sprite2d.push({
        set,
        exact,
        ...options,
        ...(live ? { live: true as const } : {}),
        ...(sheet ? { retainFrozen: true as const } : {}),
    });
    return { request: program.sprite2d.length - 1, live };
}

/** The native pure-2D binding of request `request` (`recordParticleSprite2D`), its origin the run's two lanes where `origin` spells them. */
export function particleSprite2DCpp(
    engine: string,
    renderer: string,
    request: number,
    origin?: readonly [string, string],
): string {
    return `bbl::upstream::register_node_particle_set_2d(${engine}, ${renderer}, ${request}${
        origin ? `, std::array<double, 2>{${origin[0]}, ${origin[1]}}` : ""
    })`;
}

/**
 * `bridge.originPx[axis] = value` on bridge `bridge` of a live pure-2D
 * binding's request: the mapping the generated registrar's per-frame sync
 * reads, which upstream keeps as a mutable pair on the bridge record.
 */
export function particleSprite2DOriginCpp(
    request: number,
    bridge: number,
    axis: 0 | 1,
    value: string,
): string {
    return `bbl::upstream::set_node_particle_2d_origin(${request}, ${bridge}, ${axis}, ${value})`;
}

/** Why a live binding's bridge read, or its origin store (`particleSprite2DOriginCpp`), refuses. */
export const PARTICLE_2D_BRIDGE_REFUSALS = {
    index: "A pure-2D binding's bridges are indexed by a static non-negative integer.",
    operator: "A bridge origin takes a plain assignment.",
    axis: "A bridge origin has two components, indexed 0 and 1.",
} as const;

/** `bridge.system.buffer.alive` on a live pure-2D binding's bridge: the simulated count the generated registrar keeps. */
export function particleSprite2DAliveCpp(
    request: number,
    bridge: number,
): string {
    return `bbl::upstream::node_particle_2d_alive(${request}, ${bridge})`;
}

/** The native registration of request `registration` (`recordParticleRegistration`): which systems it walks is what the bake observed. */
export function particleRegistrationCpp(
    engine: string,
    scene: string,
    registration: number,
): string {
    return `bbl::upstream::register_node_particle_set(${engine}, ${scene}, ${registration})`;
}

/** A frozen system's billboard: the bake's state, once per system. */
export function recordParticleBillboard(
    context: ParticleBakeContext,
    set: number,
    system: number,
    node: ts.Node,
): void {
    if (context.sceneManifest.reachedNodeParticles.sets[set]?.native)
        context.fail(
            node,
            "Provider-backed particle systems draw through registerNodeParticleSet; the explicit billboard bridge only carries frozen state.",
        );
    if (!isFrozen(context, set, system))
        context.sceneManifest.reachedNodeParticles.billboards.push({
            set,
            system,
        });
}

/** The billboard a frozen system's bake draws through. */
export function particleBillboardCpp(
    engine: string,
    set: number,
    system: number,
): string {
    return `bbl::upstream::create_node_particle_billboard(${engine}, ${set}, ${system})`;
}

/**
 * A billboard's one write of its system's frozen state: the generated sync
 * appends to a system the generated create just made, so the pin's own
 * clearBillboardSprites is the identity there and a second call would
 * double every particle.
 */
export function recordParticleBillboardSync(
    context: Pick<ParticleBakeContext, "sceneManifest" | "fail">,
    set: number,
    system: number,
    node: ts.Node,
): void {
    const frozen = context.sceneManifest.reachedNodeParticles.billboards.find(
        (candidate) => candidate.set === set && candidate.system === system,
    );
    if (!frozen)
        return context.fail(
            node,
            "syncParticleBillboard writes the billboard " +
                "createParticleBillboard made for this system.",
        );
    if (frozen.synced)
        context.fail(
            node,
            "This particle system was already synced; the bake " +
                "carries one state.",
        );
    writable(frozen).synced = true;
}

/** `syncParticleBillboard`'s write of a frozen system into its billboard. */
export function particleBillboardSyncCpp(
    engine: string,
    set: number,
    system: number,
    billboard: string,
): string {
    return `bbl::upstream::sync_node_particle_billboard(${engine}, ${set}, ${system}, ${billboard})`;
}

/**
 * The summary `manifest.json` carries for a node-particle program.
 *
 * The program itself is the bake request -- the whole graph document and one
 * record per simulation step -- which generation consumes in process. What a
 * reader of the generated tree wants is what the scene asked for, and the
 * document's identity rather than its bytes: those live in the corpus module
 * the scene imported, and any change to them moves the baked state in
 * `upstream/src/node_particles.cpp`, which is what the neutrality proof
 * compares.
 */
export function nodeParticleManifest(
    program: CompiledNodeParticles,
): NodeParticleManifest {
    return {
        sets: program.sets.map((set) => ({
            builder: set.builder,
            graph:
                set.graph.kind === "module"
                    ? `${set.graph.module}#${set.graph.exportName}`
                    : createHash("sha256")
                          .update(JSON.stringify(set.graph.graph))
                          .digest("hex"),
            emitter: set.emitter,
            ...(set.textureBaseUrl === undefined
                ? {}
                : { textureBaseUrl: set.textureBaseUrl }),
            ...(set.native ? { native: true as const } : {}),
        })),
        steps: program.steps.filter((step) => step.op === "animate").length,
        seeded: program.steps.some((step) => step.op === "random"),
        billboards: program.billboards.map(({ set, system }) => ({
            set,
            system,
        })),
    };
}
