import { writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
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
import { staticBooleanOf } from "../values/model.js";
import { argumentAt, notJson } from "../syntax.js";
import {
    NATIVE_NODE_PARTICLES,
    requireParticleBakeWritable,
} from "../particle-buffer.js";
import {
    staticGraphDocument,
    type ExecutedModuleReferenceContext,
} from "../assets.js";
import {
    compileOptionalStaticBoolean,
    compileStaticNumber,
    staticJsonValue,
    staticNumberPair,
    staticVec3Value,
    validateObjectProperties,
    type ObjectValidationContext,
    type PositiveIntegerContext,
    type StaticBooleanContext,
} from "../option-helpers.js";
import type {
    CompiledNodeParticles,
    NodeParticleManifest,
    PixelsTextureSource,
    Value,
} from "../types.js";
import type {
    NodeParticleBuilder,
    NodeParticleGraphSource,
    NodeParticleSprite2DRequest,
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

export interface ParticleIntrinsicContext
    extends
        IntrinsicCallContext,
        ExecutedModuleReferenceContext,
        ObjectValidationContext,
        PositiveIntegerContext,
        StaticBooleanContext,
        Pick<
            LoweringServices,
            | "sceneManifest"
            | "requireDefaultEngine"
            | "compileStaticString"
            | "bindings"
            | "reachJsRandom"
            | "expectObjectLiteral"
            | "objectProperty"
            | "emit"
            | "allocateTemporaryCppName"
            | "compileForDataSink"
            | "compileNumber"
        > {}

/** The four builders the corpus reaches, by their own export names. */
const builders: Readonly<Record<string, NodeParticleBuilder>> = {
    buildNodeParticleSet: "buildNodeParticleSet",
    buildNodeParticleSetWithBlendModes: "buildNodeParticleSetWithBlendModes",
    buildNodeParticleSetWithFlowMaps: "buildNodeParticleSetWithFlowMaps",
    buildNodeParticleSetWithNoiseTextures:
        "buildNodeParticleSetWithNoiseTextures",
};

/**
 * The graph a `parseNodeParticleSource` call reached.
 *
 * The two routes are the node-material family's, because the corpus writes a
 * particle graph both ways too: a module exporting the document outright is
 * read as data (the fold, and a literal cannot drift), while a module that
 * BUILDS its document at load -- `structuredClone`, `Math.max` over ids,
 * arrays it pushes into -- is evaluated by the driver through its exported
 * document or the authored factory call.
 */
function graphSource(
    context: ParticleIntrinsicContext,
    expression: ts.Expression,
): NodeParticleGraphSource {
    const document = staticGraphDocument(
        context,
        expression,
        "node-particle",
        // A module that BUILDS its document at load -- `structuredClone`,
        // `Math.max` over ids, arrays it pushes into -- is code this
        // compiler does not lower, so the driver evaluates its module export.
        "factory",
    );
    if (document.kind === "literal") {
        return { kind: "literal", graph: document.graph };
    }
    // The factory's own arguments travel as the static JSON they are: the
    // corpus passes a flags record assembled from browser-folded values, so
    // by the time it reaches here every field is a constant. A URL a
    // sibling module function drew at generation travels as that function,
    // which the driver runs in the same browser before the build.
    const urlArguments: Array<{
        index: number;
        module: string;
        exportName: string;
    }> = [];
    const args = (document.call?.arguments ?? []).map((argument, index) => {
        const unwrapped = context.unwrap(argument);
        const bound = ts.isIdentifier(unwrapped)
            ? context.bindings.lookupOptional(unwrapped)
            : undefined;
        if (bound?.kind === "executed-url" && bound.executedUrl) {
            urlArguments.push({ index, ...bound.executedUrl });
            return null;
        }
        return staticArgumentJson(context, argument);
    });
    return {
        kind: "module",
        module: document.module,
        exportName: document.exportName,
        ...(document.call ? { args } : {}),
        ...(urlArguments.length > 0 ? { urlArguments } : {}),
    };
}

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

/**
 * One argument a graph factory takes, as the static JSON it is.
 *
 * A literal reads straight through, and everything else the corpus writes
 * folds before it gets here: a flag derived from the URL is browser-erased
 * to a constant, and a conditional over one keeps only the branch that
 * survives. An explicit `undefined` is dropped rather than serialized,
 * which is what a factory reading `options.x ?? default` already sees.
 */
function staticArgumentJson(
    context: ParticleIntrinsicContext,
    expression: ts.Expression,
): unknown {
    const node = context.unwrap(expression);
    if (context.symbols.isGlobalUndefined(node)) {
        return undefined;
    }
    if (ts.isObjectLiteralExpression(node)) {
        const record: Record<string, unknown> = {};
        for (const property of node.properties) {
            const value = ts.isShorthandPropertyAssignment(property)
                ? property.name
                : ts.isPropertyAssignment(property)
                  ? property.initializer
                  : undefined;
            const name = value
                ? context.propertyName(property.name!)
                : undefined;
            if (!value || name === undefined) {
                context.fail(
                    property,
                    "A node-particle graph factory's options are named " +
                        "properties with static values.",
                );
            }
            const member = staticArgumentJson(context, value);
            if (member === undefined) continue;
            record[name] = member;
        }
        return record;
    }
    if (ts.isArrayLiteralExpression(node)) {
        return node.elements.map((element) =>
            staticArgumentJson(context, element),
        );
    }
    if (ts.isConditionalExpression(node)) {
        const condition = staticArgumentJson(context, node.condition);
        if (typeof condition !== "boolean") {
            context.fail(
                node.condition,
                "A node-particle graph factory's option condition must " +
                    "fold to a static boolean.",
            );
        }
        return staticArgumentJson(
            context,
            condition ? node.whenTrue : node.whenFalse,
        );
    }
    const literal = staticJsonValue(context, node);
    if (literal !== notJson) return literal;
    // Not a literal: the compiled value is, which is where a browser-derived
    // flag has already folded to the constant it is.
    const value = context.compileValue(node);
    if (value.staticNumber !== undefined) return value.staticNumber;
    if (value.staticString !== undefined) return value.staticString;
    if (value.browserValue) {
        if (
            value.browserValue.kind === "boolean" ||
            value.browserValue.kind === "number"
        ) {
            return value.browserValue.value;
        }
        if (value.browserValue.kind === "null") return null;
    }
    const known = value.kind === "boolean" ? staticBooleanOf(value) : undefined;
    if (known !== undefined) return known;
    context.fail(node, "A node-particle graph factory takes static arguments.");
}

/** A pure-2D binding's option names, its layer's, in either pipeline. */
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

/**
 * Registration options use pinned defaults; origin may be a runtime tuple.
 * Layer views remain outside the supported bridge-owned presentation fields.
 */
function sprite2dOptions(
    context: ParticleIntrinsicContext,
    expression: ts.Expression | undefined,
): {
    autoStart: boolean;
    pixelsPerUnit: number;
    originPx: readonly [number, number];
    originCpp?: string;
    invertY: boolean;
    opacity?: number;
    visible?: boolean;
    order?: number;
} {
    const resolved: {
        autoStart: boolean;
        pixelsPerUnit: number;
        originPx: readonly [number, number];
        invertY: boolean;
        originCpp?: string;
    } = sprite2dDefaults();
    if (!expression) return resolved;
    const options = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        options,
        SPRITE2D_OPTIONS.keys,
        SPRITE2D_OPTIONS.keysRefusal,
    );
    const flag = (name: "autoStart" | "invertY"): void => {
        resolved[name] = compileOptionalStaticBoolean(
            context,
            context.objectProperty(options, name),
            resolved[name],
            `A pure-2D node-particle binding's ${name}`,
        );
    };
    flag("autoStart");
    flag("invertY");
    const scale = context.objectProperty(options, "pixelsPerUnit");
    if (scale) {
        resolved.pixelsPerUnit = compileStaticNumber(
            context,
            scale,
            "pixelsPerUnit",
        );
    }
    const origin = context.objectProperty(options, "originPx");
    if (origin) {
        const pair = staticNumberPair(context, origin);
        if (pair) {
            resolved.originPx = pair;
        } else {
            const cpp = context.compileForDataSink(origin, {
                kind: "tuple",
                arity: 2,
            });
            resolved.originCpp =
                context.allocateTemporaryCppName("particle_origin");
            context.emit({
                kind: "declaration",
                type: "const auto&",
                name: resolved.originCpp,
                initializer: cpp,
            });
        }
    }
    const layer = context.objectProperty(options, "layer");
    if (!layer) return resolved;
    const layerOptions = context.expectObjectLiteral(layer);
    validateObjectProperties(
        context,
        layerOptions,
        SPRITE2D_OPTIONS.layerKeys,
        SPRITE2D_OPTIONS.layerKeysRefusal,
    );
    const numeric = (name: "opacity" | "order"): number | undefined => {
        const named = context.objectProperty(layerOptions, name);
        return named
            ? compileStaticNumber(context, named, `layer ${name}`)
            : undefined;
    };
    const visibleNamed = context.objectProperty(layerOptions, "visible");
    let visible: boolean | undefined;
    if (visibleNamed) {
        const value = context.compileValue(visibleNamed);
        if (staticBooleanOf(value) === undefined) {
            context.fail(
                visibleNamed,
                "A bridge-owned layer's visible must be a static boolean.",
            );
        }
        visible = staticBooleanOf(value) === true;
    }
    const opacity = numeric("opacity");
    const order = numeric("order");
    return {
        ...resolved,
        ...(opacity === undefined ? {} : { opacity }),
        ...(visible === undefined ? {} : { visible }),
        ...(order === undefined ? {} : { order }),
    };
}

/** `{ x, y, z }` as the three static numbers the pin's own option is. */
function emitterVector(
    context: ParticleIntrinsicContext,
    expression: ts.Expression | undefined,
): readonly [number, number, number] {
    if (!expression) return [0, 0, 0];
    const vector = staticVec3Value(context, expression);
    if (!vector) {
        context.fail(
            expression,
            "A node-particle emitter is a static { x, y, z } record.",
        );
    }
    return vector;
}

function buildOptions(
    context: ParticleIntrinsicContext,
    expression: ts.Expression | undefined,
): { emitter: readonly [number, number, number]; textureBaseUrl?: string } {
    if (!expression) return { emitter: [0, 0, 0] };
    const options = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        options,
        PARTICLE_BUILD_OPTIONS,
        PARTICLE_BUILD_OPTIONS_REFUSAL,
    );
    const emitter = emitterVector(
        context,
        context.objectProperty(options, "emitter"),
    );
    const base = context.objectProperty(options, "textureBaseUrl");
    return {
        emitter,
        ...(base ? { textureBaseUrl: context.compileStaticString(base) } : {}),
    };
}

/** Which set and system a call's first argument names, with its value. */
function systemOf(
    context: ParticleIntrinsicContext,
    call: ts.CallExpression,
): { value: Value; set: number; system: number } {
    const argument = call.arguments[0];
    if (!argument) {
        context.fail(call, "A particle-system call needs its system.");
    }
    const value = context.compileValue(argument);
    context.expectKind(value, "node-particle-system", argument);
    if (
        value.nodeParticleSetIndex === undefined ||
        value.nodeParticleSystemIndex === undefined
    ) {
        context.fail(
            argument,
            "This particle system did not come from a built node-particle set.",
        );
    }
    return {
        value,
        set: value.nodeParticleSetIndex,
        system: value.nodeParticleSystemIndex,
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
 * per set. A set the scene never stepped or froze is live: the pin's
 * registrar animates it every frame from the renderer's hook, and the
 * lowering simulates it natively from the graph
 * (`src/lowering/node-particle-live-lowerer.ts`), its random draws the
 * pinned generator's. Its request index, which the native binding names
 * (`particleSprite2DCpp`).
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
    const live =
        !program.steps.some((step) => "set" in step && step.set === set) &&
        !program.billboards.some((frozen) => frozen.set === set);
    const sheet = program.buffers.some(
        (buffer) => buffer.set === set && buffer.sheet,
    );
    if (live && sheet)
        context.fail(
            node,
            "A scene-supplied particle sprite sheet requires a frozen system; live sprite-sheet simulation is not lowered.",
        );
    if (live && program.buffers.some((buffer) => buffer.set === set))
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

export function compileParticleIntrinsic(
    context: ParticleIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "withNodeParticleEmitterProvider": {
            context.expectArgumentCount(call, 1, 2);
            context.sceneManifest.reachedNodeParticles.nativeProvider = true;
            if (context.isRuntimeResourceConstruction()) {
                context.fail(call, NATIVE_NODE_PARTICLES.providerOrder);
            }
            if (
                context.sceneManifest.reachedNodeParticles.steps.some(
                    (step) => step.op === "random",
                )
            ) {
                context.fail(call, NATIVE_NODE_PARTICLES.providerAfterRandom);
            }
            const callback = context.compileForDataSink(argumentAt(call, 0), {
                kind: "function",
                parameters: [],
                result: { kind: "f32array" },
            });
            const callbackCpp =
                context.allocateTemporaryCppName("particle_provider");
            context.emit({
                kind: "declaration",
                type: "auto",
                name: callbackCpp,
                initializer: `bbl::js::snapshot_callback(${callback})`,
            });
            const initialMatrixCpp = context.allocateTemporaryCppName(
                "particle_emitter_initial",
            );
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: initialMatrixCpp,
                initializer: NATIVE_NODE_PARTICLES.sampleCpp(callbackCpp),
            });
            context.reachFeature("particle:node", call);
            const options = buildOptions(context, call.arguments[1]);
            return {
                kind: "record",
                cpp: "",
                recordProperties: {},
                nodeParticleProvider: {
                    callbackCpp,
                    initialMatrixCpp,
                    ...options,
                },
            };
        }
        case "parseNodeParticleSource": {
            context.expectArgumentCount(call, 1, 1);
            return {
                kind: "node-particle-graph",
                cpp: "",
                nodeParticleGraph: graphSource(context, argumentAt(call, 0)),
            };
        }

        case "normalizeNodeParticleGraph": {
            // Graph plumbing, and nothing else: the normalizer rewrites a
            // reachable TeleportOut edge to its TeleportIn source and
            // compiles Elbow and Debug away, so the builders' five
            // otherwise-refused class names resolve to the terminal sources
            // they route to. Nothing about it is folded here. The graph it
            // returns is read only by the executed build, so what travels is
            // the marker, and the driver runs the pin's own normalizer in
            // the same place the scene ran it. Marking twice is harmless for
            // the pin's own reason: a normalized graph carries an internal
            // marker and a second call returns it unchanged.
            context.expectArgumentCount(call, 1, 1);
            const graph = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                graph,
                "node-particle-graph",
                argumentAt(call, 0),
            );
            return {
                kind: "node-particle-graph",
                cpp: "",
                nodeParticleGraph: {
                    ...graph.nodeParticleGraph!,
                    normalized: true,
                },
            };
        }

        case "buildNodeParticleSet":
        case "buildNodeParticleSetWithBlendModes":
        case "buildNodeParticleSetWithFlowMaps":
        case "buildNodeParticleSetWithNoiseTextures": {
            context.expectArgumentCount(call, 3, 4);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            const scene = context.compileValue(argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 1));
            const graph = context.compileValue(argumentAt(call, 2));
            context.expectKind(
                graph,
                "node-particle-graph",
                argumentAt(call, 2),
            );
            let emitter: readonly [number, number, number] = [0, 0, 0];
            let textureBaseUrl: string | undefined;
            let provider: Value["nodeParticleProvider"];
            const optionsArgument = call.arguments[3];
            if (optionsArgument) {
                const providerCall = context.unwrap(optionsArgument);
                const providerOptions =
                    ts.isCallExpression(providerCall) &&
                    ts.isIdentifier(providerCall.expression) &&
                    context.symbols.importedName(providerCall.expression) ===
                        "withNodeParticleEmitterProvider"
                        ? context.compileValue(optionsArgument)
                        : ts.isIdentifier(providerCall)
                          ? context.bindings.lookupOptional(providerCall)
                          : undefined;
                provider = providerOptions?.nodeParticleProvider;
                const options =
                    provider ?? buildOptions(context, optionsArgument);
                emitter = options.emitter;
                textureBaseUrl = options.textureBaseUrl;
            }
            if (provider && context.isRuntimeResourceConstruction()) {
                context.fail(call, NATIVE_NODE_PARTICLES.buildOrder);
            }
            requireOneParticleKind(context, !!provider, call);
            // A flow-map graph derives its view-projection from the
            // scene's camera during the build, so the driver replays that
            // camera; a builder that reaches the arm without a recordable
            // one refuses rather than simulating with the update disabled.
            const camera = scene.sceneCamera?.cameraProgram;
            if (
                importedName === "buildNodeParticleSetWithFlowMaps" &&
                !camera
            ) {
                context.fail(
                    argumentAt(call, 1),
                    "A flow-map node-particle build reads the scene's " +
                        "camera; this scene's camera is not a static " +
                        "arc-rotate construction.",
                );
            }
            context.sceneManifest.reachedNodeParticles.sets.push({
                graph: graph.nodeParticleGraph!,
                builder: builders[importedName]!,
                emitter,
                ...(textureBaseUrl === undefined ? {} : { textureBaseUrl }),
                ...(camera ? { camera } : {}),
                ...(provider ? { native: true as const } : {}),
            });
            if (provider) {
                context.reachJsRandom();
                context.emit({
                    kind: "expression",
                    code: `${NATIVE_NODE_PARTICLES.initializeCpp(context.sceneManifest.reachedNodeParticles.sets.length - 1, provider.callbackCpp, provider.initialMatrixCpp)};`,
                });
            }
            return {
                kind: "node-particle-set",
                cpp: "",
                nodeParticleSetIndex:
                    context.sceneManifest.reachedNodeParticles.sets.length - 1,
                engineCpp: engine.engineCpp ?? engine.cpp,
            };
        }

        case "startParticleSystem":
        case "stopParticleSystem": {
            context.expectArgumentCount(call, 1, 1);
            const { set, system } = systemOf(context, call);
            if (context.sceneManifest.reachedNodeParticles.sets[set]?.native) {
                return {
                    kind: "void",
                    cpp: NATIVE_NODE_PARTICLES.lifecycleCpp(
                        set,
                        system,
                        importedName === "startParticleSystem",
                    ),
                };
            }
            recordParticleStep(
                context,
                {
                    op:
                        importedName === "startParticleSystem"
                            ? "start"
                            : "stop",
                    set,
                    system,
                },
                call,
            );
            return { kind: "void", cpp: "" };
        }

        case "animateParticleSystem": {
            // The pin also takes a camera and a target size, which only its
            // billboard-free render paths read; no reached scene passes one.
            context.expectArgumentCount(call, 2, 2);
            const { set, system } = systemOf(context, call);
            if (context.sceneManifest.reachedNodeParticles.sets[set]?.native) {
                return {
                    kind: "void",
                    cpp: NATIVE_NODE_PARTICLES.animateCpp(
                        set,
                        system,
                        context.compileNumber(argumentAt(call, 1), "double"),
                    ),
                };
            }
            const ratio = compileStaticNumber(
                context,
                argumentAt(call, 1),
                "animateParticleSystem's scaled ratio",
            );
            recordParticleStep(
                context,
                { op: "animate", set, system, ratio },
                call,
            );
            return { kind: "void", cpp: "" };
        }

        case "createParticleBillboard": {
            context.expectArgumentCount(call, 1, 1);
            const { value, set, system } = systemOf(context, call);
            recordParticleBillboard(context, set, system, call);
            const engineCpp =
                value.engineCpp ?? context.requireDefaultEngine(call);
            context.reachFeature("sprite:billboard", call);
            context.reachFeature("particle:node", call);
            // Which program this system draws is the BAKE's answer: the
            // blend mode lives in the graph's own SystemBlock, and the exact
            // chain turns modes 3 and 4 into the pin's private Multiply
            // module. `cli.ts` records the plain and multiply programs from
            // the baked mode rather than from this call site.
            return {
                kind: "billboard-system",
                cpp: particleBillboardCpp(engineCpp, set, system),
                engineCpp,
            };
        }

        case "syncParticleBillboard": {
            context.expectArgumentCount(call, 2, 2);
            const { set, system } = systemOf(context, call);
            const billboard = context.compileValue(argumentAt(call, 1));
            context.expectKind(
                billboard,
                "billboard-system",
                argumentAt(call, 1),
            );
            recordParticleBillboardSync(context, set, system, call);
            const engineCpp =
                billboard.engineCpp ?? context.requireDefaultEngine(call);
            context.emit({
                kind: "expression",
                code: `${particleBillboardSyncCpp(engineCpp, set, system, billboard.cpp)};`,
            });
            return { kind: "void", cpp: "" };
        }

        case "parseNodeParticleSetFromSnippet": {
            context.fail(
                call,
                "A node-particle snippet id fetches the graph from the " +
                    "snippet server at load; pass the graph to " +
                    "parseNodeParticleSource instead.",
            );
            break;
        }

        case "enableNodeParticleBlendModes": {
            // The pin's own enabler installs one `_registerBillboard` per
            // system and returns the same set, so the value passes straight
            // through and what is recorded is that the chain ran.
            context.expectArgumentCount(call, 1, 1);
            const set = context.compileValue(argumentAt(call, 0));
            context.expectKind(set, "node-particle-set", argumentAt(call, 0));
            recordParticleBlendModes(context, set.nodeParticleSetIndex!, call);
            return set;
        }

        case "registerNodeParticleSet": {
            context.expectArgumentCount(call, 2, 3);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            const set = context.compileValue(argumentAt(call, 1));
            context.expectKind(set, "node-particle-set", argumentAt(call, 1));
            let autoStart = pinnedDefaultFlag("nodeParticleAutoStart");
            const optionsArgument = call.arguments[2];
            if (optionsArgument) {
                const options = context.expectObjectLiteral(optionsArgument);
                validateObjectProperties(
                    context,
                    options,
                    ["autoStart"],
                    "registerNodeParticleSet takes 'autoStart'.",
                );
                autoStart = compileOptionalStaticBoolean(
                    context,
                    context.objectProperty(options, "autoStart"),
                    autoStart,
                    "registerNodeParticleSet's autoStart",
                );
            }
            const registration = recordParticleRegistration(
                context,
                set.nodeParticleSetIndex!,
                autoStart,
                call,
            );
            const engineCpp =
                set.engineCpp ?? context.requireDefaultEngine(call);
            for (const feature of PARTICLE_REGISTRATION_FEATURES)
                context.reachFeature(feature, call);
            context.emit({
                kind: "expression",
                code: `${particleRegistrationCpp(engineCpp, scene.cpp, registration)};`,
            });
            return { kind: "void", cpp: "" };
        }

        case "registerNodeParticleSet2D":
        case "registerNodeParticleSet2DWithBlendModes": {
            context.expectArgumentCount(call, 2, 3);
            const renderer = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                renderer,
                "sprite-renderer",
                argumentAt(call, 0),
            );
            const set = context.compileValue(argumentAt(call, 1));
            context.expectKind(set, "node-particle-set", argumentAt(call, 1));
            const index = set.nodeParticleSetIndex!;
            const { originCpp, ...options } = sprite2dOptions(
                context,
                call.arguments[2],
            );
            const { request, live } = recordParticleSprite2D(
                context,
                index,
                importedName === "registerNodeParticleSet2DWithBlendModes",
                options,
                call,
            );
            if (live) context.reachJsRandom();
            for (const feature of PARTICLE_SPRITE2D_FEATURES)
                context.reachFeature(feature, call);
            context.emit({
                kind: "expression",
                code: `${particleSprite2DCpp(
                    renderer.engineCpp ?? context.requireDefaultEngine(call),
                    renderer.cpp,
                    request,
                    originCpp
                        ? [`${originCpp}[0]`, `${originCpp}[1]`]
                        : undefined,
                )};`,
            });
            // The binding upstream owns the hook and the layers it attached,
            // and every operation on it -- disposal above all -- refuses at
            // its own intrinsic. What the corpus does with a FROZEN one is
            // report its state through the canvas dataset, so it binds as a
            // value the erasure carries: a read that reaches instrumentation
            // disappears with it, and a read that reaches anything else
            // fails as an undeterminable browser value rather than
            // compiling to something this port does not have. A live one
            // is marked, so `binding.bridges[k]` names the mapping the
            // generated registrar keeps for its request.
            return {
                kind: "node-particle-2d-binding",
                cpp: "",
                nodeParticleRequestIndex: request,
                nodeParticleSetIndex: index,
                ...(live ? { nodeParticleLive: true as const } : {}),
            };
        }

        case "buildNodeParticleSetWithTextureUpdates":
        case "createParticleSprite2DBridge":
        case "createParticleSprite2DBridgeWithBlendModes":
        case "syncParticleSprite2DBridge":
        case "syncParticleSprite2DBridgeWithBlendModes": {
            context.fail(
                call,
                `'${importedName}' is not in the reached node-particle ` +
                    "slice: the frozen bake covers a stepped system drawn " +
                    "through createParticleBillboard.",
            );
            break;
        }

        default:
            return undefined;
    }
    return undefined;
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
