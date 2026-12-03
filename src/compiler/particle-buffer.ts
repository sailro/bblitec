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
import {
    staticNumberValue,
    type PositiveIntegerContext,
} from "./option-helpers.js";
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

export function readFrozenParticleElement(
    context: Pick<ParticleBufferContext, "sceneManifest" | "fail">,
    owner: Value,
    indexCpp: string,
    node: ts.Node,
): Value {
    const buffer = identity(owner)!;
    const column = owner.nodeParticleColumn!;
    observeFrozenParticleColumn(context, buffer, column, node);
    return {
        kind: "data",
        cpp: FROZEN_PARTICLE_READS.columnCpp(buffer, column, indexCpp),
        dataType: { kind: "optional", inner: { kind: "number" } },
    };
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

/** The system a `<local>.buffer` path names, or undefined. */
function bufferOwner(
    context: ParticleBufferContext,
    expression: ts.Expression,
): BufferIdentity | undefined {
    const unwrapped = context.unwrap(expression);
    if (ts.isIdentifier(unwrapped)) {
        const value = context.bindings.lookupOptional(unwrapped);
        return value?.kind === "node-particle-buffer"
            ? identity(value)
            : undefined;
    }
    if (
        !ts.isPropertyAccessExpression(unwrapped) ||
        unwrapped.name.text !== "buffer" ||
        !ts.isIdentifier(unwrapped.expression)
    ) {
        return undefined;
    }
    const owner = context.bindings.lookupOptional(unwrapped.expression);
    if (
        owner?.kind !== "node-particle-system" ||
        owner.nodeParticleSetIndex === undefined ||
        owner.nodeParticleSystemIndex === undefined
    ) {
        return undefined;
    }
    return identity(owner);
}

/**
 * `system.buffer.<column>[<index>] = <number>`, recorded as a bake step.
 * Returns false when the assignment is not one, so the ordinary paths keep
 * their own diagnostics.
 */
export function emitParticleBufferWrite(
    context: ParticleBufferContext,
    expression: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(expression.left);
    if (!ts.isElementAccessExpression(left)) return false;
    const column = context.unwrap(left.expression);
    const alias = ts.isIdentifier(column)
        ? context.bindings.lookupOptional(column)
        : undefined;
    const owner =
        alias?.kind === "node-particle-column"
            ? identity(alias)
            : ts.isPropertyAccessExpression(column)
              ? bufferOwner(context, column.expression)
              : undefined;
    if (!owner) return false;
    const name =
        alias?.nodeParticleColumn ??
        (column as ts.PropertyAccessExpression).name.text;
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
        requireParticleColumn(context, owner, name, column, expression);
        context.fail(
            expression.operatorToken,
            "A particle column takes a plain assignment.",
        );
    }
    const index = staticNumberValue(context, left.argumentExpression);
    const written = recordParticleBufferWrite(
        context,
        owner,
        { name, node: column },
        { index, node: left.argumentExpression },
        staticNumberValue(context, expression.right),
        expression,
    );
    if (written !== "baked")
        context.emit({
            kind: "expression",
            code: nodeParticleColumnWriteCpp(
                owner,
                name,
                written.runtime,
                context.compileNumber(expression.right, "double"),
            ),
        });
    return true;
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

/**
 * `if (system.buffer.alive <op> <n>) { throw new Error("...") }`, the
 * fixture guard both pure-2D corpus scenes write about their own frozen
 * state. It travels as the comparison it is, and the driver raises the
 * count it actually produced, so a bake that disagrees with the scene's
 * own expectation fails generation instead of rendering something else.
 */
export function emitParticleAliveGuard(
    context: ParticleBufferContext,
    statement: ts.IfStatement,
): boolean {
    const condition = context.unwrap(statement.expression);
    if (!ts.isBinaryExpression(condition)) return false;
    const left = context.unwrap(condition.left);
    if (!ts.isPropertyAccessExpression(left) || left.name.text !== "alive") {
        return false;
    }
    const owner = bufferOwner(context, left.expression);
    if (!owner || !particleAliveGuardApplies(context, owner)) return false;
    const operator =
        condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
            ? "==="
            : condition.operatorToken.kind ===
                ts.SyntaxKind.ExclamationEqualsEqualsToken
              ? "!=="
              : undefined;
    if (!operator)
        context.fail(condition.operatorToken, PARTICLE_ALIVE_GUARD.operator);
    const value = staticNumberValue(context, condition.right);
    if (value === undefined)
        context.fail(condition.right, PARTICLE_ALIVE_GUARD.value);
    if (!guardThrows(context, statement))
        context.fail(statement, PARTICLE_ALIVE_GUARD.throws);
    if (statement.elseStatement)
        context.fail(statement.elseStatement, PARTICLE_ALIVE_GUARD.otherwise);
    recordParticleAliveGuard(context, owner, operator, value);
    return true;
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

/**
 * Whether a guard body is a single throw of a new Error.
 *
 * The message itself does not travel: the corpus writes it as a template
 * over the very count the guard rejects, and the driver knows that count
 * exactly, so it reports the real one rather than replaying the scene's
 * text with an interpolation this compiler would have to evaluate.
 */
function guardThrows(
    context: ParticleBufferContext,
    statement: ts.IfStatement,
): boolean {
    const body = statement.thenStatement;
    const only = ts.isBlock(body)
        ? body.statements.length === 1
            ? body.statements[0]
            : undefined
        : body;
    if (!only || !ts.isThrowStatement(only) || !only.expression) {
        return false;
    }
    const thrown = context.unwrap(only.expression);
    return (
        ts.isNewExpression(thrown) &&
        context.libraryGlobal(thrown.expression) === "Error"
    );
}
