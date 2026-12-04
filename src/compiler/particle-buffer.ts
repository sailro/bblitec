import { writable } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
/**
 * Particle simulation and static initialization execute in the ordered bake.
 * Runtime inputs end that bake and continue initialization in native columns.
 * Buffer and column aliases retain the originating system identity. Native
 * reads expose its final snapshot, including Float64 ages and inactive slots;
 * writes after that boundary refuse instead of silently moving an earlier read.
 */
import ts from "typescript";
import { type PositiveIntegerContext } from "./option-helpers.js";
import type { Value } from "./types.js";
import {
    nodeParticleColumnWidths,
    type NodeParticleColumn,
    type NodeParticleFrozenBufferRequest,
} from "../pinned-node-particle.js";

interface ParticleBufferContext
    extends
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "sceneManifest"
            | "unwrap"
            | "libraryGlobal"
            | "isRuntimeResourceConstruction"
            | "compileNumber"
            | "emit"
        > {}

type BufferIdentity = { set: number; system: number };

/**
 * A native provider-backed set's run-time operations, by set and system
 * index (`node-particle-lowerer.ts` defines them): its build over the
 * provider callback, sampled at once; a system's start, stop, animation
 * and scalar writes; its buffer's live count and capacity.
 */
export const NATIVE_NODE_PARTICLES = {
    initializeCpp: (set: number, provider: string, snapshot: string): string =>
        `bbl::upstream::initialize_native_node_particle_set(${set}, ${provider}, ${snapshot})`,
    sampleCpp: (provider: string): string =>
        `bbl::upstream::sample_node_particle_emitter(${provider})`,
    lifecycleCpp: (set: number, system: number, start: boolean): string =>
        `bbl::upstream::${start ? "start" : "stop"}_native_node_particle_system(${set}, ${system})`,
    animateCpp: (set: number, system: number, ratio: string): string =>
        `bbl::upstream::animate_native_node_particle_system(${set}, ${system}, ${ratio})`,
    scalarCpp: (
        set: number,
        system: number,
        name: string,
        value: string,
    ): string =>
        `bbl::upstream::set_native_node_particle_scalar(${set}, ${system}, "${name}", ${value})`,
    /** A provider made in a recurring callback: its set has one native identity. */
    providerOrder:
        "A native emitter provider must be constructed before recurring frame callbacks; its set has one native identity.",
    /** A provider after a generation-only `Math.random` override. */
    providerAfterRandom:
        "A native emitter provider cannot follow a generation-only Math.random override.",
    /** A `Math.random` override in a program of both kinds of sets. */
    randomSpan:
        "A Math.random override cannot span native and generation-only particle systems.",
    /** `Math.random = fn` (or the built-in generator back, `undefined`), which a native set draws from. */
    randomOverrideCpp: (callback: string | undefined): string =>
        `bbl::js::set_random_override(${callback ?? "bbl::js::Callback<double()>{}"})`,
    /** A provider-backed build in a recurring callback. */
    buildOrder:
        "A provider-backed particle set must be built before recurring frame callbacks; each build needs its own native identity.",
    bufferCpp: (
        name: "alive" | "capacity",
        set: number,
        system: number,
    ): string =>
        `bbl::upstream::native_node_particle_${name}(${set}, ${system})`,
} as const;

/**
 * `set.systems.push(other)`: one built set's systems composed into
 * another's, so a single registration renders both.
 *
 * `NodeParticleSet.systems` is a mutable array behind a readonly
 * property upstream, and the corpus uses exactly that to render a
 * Multiply system beside a MultiplyAdd one. It records a step rather
 * than emitting: the bake replays the push and reports which systems
 * the registration then walked, because the set's own count is the
 * graph's answer. Refused where either set is provider-backed, or a
 * native frozen buffer read or sprite sheet already holds either set's
 * buffer identity. The entry compiler and the IR's engine reach record
 * it here.
 */
export function recordParticleSystemPush(
    sceneManifest: ParticleBufferContext["sceneManifest"],
    set: number,
    from: BufferIdentity,
    fail: (message: string) => never,
): void {
    const program = sceneManifest.reachedNodeParticles;
    if (program.sets[set]?.native || program.sets[from.set]?.native)
        fail(
            "System-list composition with a provider-backed particle set is not lowered; pushed systems must retain their original native identity.",
        );
    if (
        program.buffers.some(
            (buffer) =>
                (!buffer.runtime || buffer.observed || buffer.sheet) &&
                (buffer.set === set || buffer.set === from.set),
        )
    )
        fail(
            "System-list composition cannot follow native frozen particle buffer reads or sprite-sheet assignment; pushed systems share their original buffer identity.",
        );
    program.steps.push({
        op: "push-system",
        set,
        fromSet: from.set,
        fromSystem: from.system,
    });
}

export function frozenParticleBuffer(
    context: Pick<ParticleBufferContext, "sceneManifest" | "fail">,
    owner: BufferIdentity,
    node: ts.Node,
): NodeParticleFrozenBufferRequest {
    if (
        context.sceneManifest.reachedNodeParticles.steps.some(
            (step) =>
                step.op === "push-system" &&
                (step.set === owner.set || step.fromSet === owner.set),
        )
    ) {
        context.fail(
            node,
            "Native frozen particle buffer reads and sprite sheets cannot be combined with system-list composition; pushed systems share their original buffer identity.",
        );
    }
    const previous = context.sceneManifest.reachedNodeParticles.buffers.find(
        (entry) => entry.set === owner.set && entry.system === owner.system,
    );
    if (previous) return previous;
    const request: NodeParticleFrozenBufferRequest = { ...owner, columns: [] };
    context.sceneManifest.reachedNodeParticles.buffers.push(request);
    return request;
}

/** A native read exposes the final snapshot; later simulation cannot move it. */
export function requireParticleBakeWritable(
    context: Pick<
        ParticleBufferContext,
        "sceneManifest" | "fail" | "isRuntimeResourceConstruction"
    >,
    owner: BufferIdentity,
    node: ts.Node,
): void {
    const program = context.sceneManifest.reachedNodeParticles;
    if (program.sets[owner.set]?.native) {
        context.fail(
            node,
            "Native provider-backed particle buffers cannot be written through a generation snapshot.",
        );
    }
    if (
        context.isRuntimeResourceConstruction() ||
        program.buffers.some(
            (entry) =>
                entry.set === owner.set &&
                entry.system === owner.system &&
                entry.observed,
        ) ||
        program.billboards.some(
            (entry) => entry.set === owner.set && entry.system === owner.system,
        ) ||
        program.registrations.some((entry) => entry.set === owner.set) ||
        program.sprite2d.some((entry) => entry.set === owner.set)
    ) {
        context.fail(
            node,
            "A frozen particle buffer can only change during definite initialization, before a native snapshot read or renderer registration.",
        );
    }
}

function identity(value: Value | undefined): BufferIdentity | undefined {
    return value &&
        !value.nodeParticleLive &&
        value.nodeParticleSetIndex !== undefined &&
        value.nodeParticleSystemIndex !== undefined
        ? {
              set: value.nodeParticleSetIndex,
              system: value.nodeParticleSystemIndex,
          }
        : undefined;
}

export function readFrozenParticleProperty(
    context: Pick<ParticleBufferContext, "sceneManifest" | "fail">,
    owner: Value,
    name: string,
    node: ts.Node,
): Value | undefined {
    const buffer = identity(owner);
    if (!buffer) return undefined;
    if (owner.kind === "node-particle-system" && name === "buffer") {
        return { ...owner, kind: "node-particle-buffer" };
    }
    if (
        owner.kind !== "node-particle-buffer" &&
        owner.kind !== "node-particle-column"
    )
        return undefined;
    if (context.sceneManifest.reachedNodeParticles.sets[buffer.set]?.native) {
        if (
            owner.kind === "node-particle-buffer" &&
            (name === "alive" || name === "capacity")
        ) {
            return {
                kind: "number",
                cpp: NATIVE_NODE_PARTICLES.bufferCpp(
                    name,
                    buffer.set,
                    buffer.system,
                ),
                dataType: { kind: "number" },
            };
        }
        context.fail(
            node,
            `Native provider-backed particle buffer property '${name}' is not lowered.`,
        );
    }
    if (
        owner.kind === "node-particle-buffer" &&
        Object.hasOwn(nodeParticleColumnWidths, name)
    ) {
        return {
            ...owner,
            kind: "node-particle-column",
            nodeParticleColumn: name as NodeParticleColumn,
        };
    }
    if (
        (owner.kind === "node-particle-buffer" &&
            (name === "alive" || name === "capacity")) ||
        (owner.kind === "node-particle-column" && name === "length")
    ) {
        const field = name === "alive" ? "alive" : "capacity";
        observeFrozenParticleCount(context, buffer, field, node);
        return {
            kind: "number",
            cpp: FROZEN_PARTICLE_READS.countCpp(field, buffer),
            dataType: { kind: "number" },
        };
    }
    context.fail(
        node,
        `Frozen particle ${owner.kind === "node-particle-buffer" ? "buffer" : "column"} property '${name}' is not lowered.`,
    );
}

/**
 * A frozen system's native reads after the bake: its live count or
 * capacity, and one column's element (absent past the column). The entry
 * compiler and the IR's engine reach spell them here.
 */
export const FROZEN_PARTICLE_READS = {
    countCpp: (field: "alive" | "capacity", owner: BufferIdentity): string =>
        `bbl::upstream::node_particle_frozen_${field}(${owner.set}, ${owner.system})`,
    columnCpp: (owner: BufferIdentity, column: string, index: string): string =>
        `bbl::upstream::node_particle_frozen_column(${owner.set}, ${owner.system}, "${column}", ${index})`,
} as const;

/** A count read joins its system's frozen buffer request; reading `alive` observes the bake. */
export function observeFrozenParticleCount(
    context: Pick<ParticleBufferContext, "sceneManifest" | "fail">,
    owner: BufferIdentity,
    field: "alive" | "capacity",
    node: ts.Node,
): void {
    const request = frozenParticleBuffer(context, owner, node);
    if (field === "alive") writable(request).observed = true;
}

/** A column element read joins its system's frozen buffer request with its column, observing the bake. */
export function observeFrozenParticleColumn(
    context: Pick<ParticleBufferContext, "sceneManifest" | "fail">,
    owner: BufferIdentity,
    column: NodeParticleColumn,
    node: ts.Node,
): void {
    const request = frozenParticleBuffer(context, owner, node);
    if (!request.columns.includes(column))
        writable(request.columns).push(column);
    writable(request).observed = true;
}

/**
 * A column write the run makes (`recordParticleBufferWrite`'s `runtime`):
 * the frozen system's column at `index` takes `value`, natively.
 */
export function nodeParticleColumnWriteCpp(
    owner: { readonly set: number; readonly system: number },
    column: string,
    index: number,
    value: string,
): string {
    return `bbl::upstream::write_node_particle_column(${owner.set}, ${owner.system}, "${column}", ${index}, ${value});`;
}

/** A column write's column and system, checked: one the bake carries, written while the bake runs. */
function requireParticleColumn(
    context: Pick<
        ParticleBufferContext,
        "sceneManifest" | "fail" | "isRuntimeResourceConstruction"
    >,
    owner: BufferIdentity,
    name: string,
    column: ts.Node,
    node: ts.Node,
): void {
    if (!Object.hasOwn(nodeParticleColumnWidths, name)) {
        context.fail(
            column,
            `Particle buffer column '${name}' is not lowered.`,
        );
    }
    requireParticleBakeWritable(context, owner, node);
}

/**
 * `system.buffer.<column>[<index>] = <value>` in either pipeline: a bake
 * step where the value is a number generation knows and the system's
 * columns have not gone to run time; otherwise the slot the caller writes
 * natively (`runtime`), the column's request marked.
 */
export function recordParticleBufferWrite(
    context: Pick<
        ParticleBufferContext,
        "sceneManifest" | "fail" | "isRuntimeResourceConstruction"
    >,
    owner: BufferIdentity,
    column: { readonly name: string; readonly node: ts.Node },
    slot: { readonly index: number | undefined; readonly node: ts.Node },
    value: number | undefined,
    node: ts.Node,
): "baked" | { readonly runtime: number } {
    requireParticleColumn(context, owner, column.name, column.node, node);
    const index = slot.index;
    if (index === undefined || !Number.isInteger(index) || index < 0) {
        return context.fail(
            slot.node,
            "A particle column is written at a static slot: the write " +
                "happens while the simulation is still running.",
        );
    }
    const program = context.sceneManifest.reachedNodeParticles;
    const runtime = program.buffers.some(
        (entry) =>
            entry.set === owner.set &&
            entry.system === owner.system &&
            entry.runtime,
    );
    if (value === undefined || runtime) {
        const request = frozenParticleBuffer(context, owner, node);
        writable(request).runtime = true;
        return { runtime: index };
    }
    program.steps.push({
        op: "buffer-write",
        set: owner.set,
        system: owner.system,
        column: column.name,
        index,
        value,
    });
    return "baked";
}

/** A live-count guard's refusals, in either pipeline. */
export const PARTICLE_ALIVE_GUARD = {
    operator: "A particle buffer's live count is compared with === or !==.",
    value:
        "A particle buffer's live count is compared against a static " +
        "number.",
    throws:
        "A particle buffer's live count is checked by a guard that " +
        "throws; nothing else about it reaches native code.",
    otherwise: "A particle live-count guard carries no else branch.",
} as const;

/**
 * Whether a frozen system's live count is still the bake's to check: not a
 * provider-backed set's, nor once a binding or a native read observed it.
 */
export function particleAliveGuardApplies(
    context: Pick<
        ParticleBufferContext,
        "sceneManifest" | "isRuntimeResourceConstruction"
    >,
    owner: BufferIdentity,
): boolean {
    const program = context.sceneManifest.reachedNodeParticles;
    return (
        !program.sets[owner.set]?.native &&
        !context.isRuntimeResourceConstruction() &&
        !program.sprite2d.some((entry) => entry.set === owner.set) &&
        !program.buffers.some(
            (entry) =>
                entry.set === owner.set &&
                entry.system === owner.system &&
                entry.observed,
        )
    );
}

/** The guard as a bake step: the driver raises the count it produced when the comparison fails. */
export function recordParticleAliveGuard(
    context: Pick<ParticleBufferContext, "sceneManifest">,
    owner: BufferIdentity,
    operator: "===" | "!==",
    value: number,
): void {
    context.sceneManifest.reachedNodeParticles.steps.push({
        op: "expect-alive",
        set: owner.set,
        system: owner.system,
        operator,
        value,
    });
}
