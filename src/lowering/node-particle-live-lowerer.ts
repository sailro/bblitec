import type { PinnedCallSpelling } from "./pinned-numeric-lowerer.js";
import { particleRenderColumnsCpp } from "./particle-sprite-sync.js";
/**
 * A LIVE node-particle system, lowered from the pin's own block evaluators.
 *
 * The frozen bake (`src/pinned-node-particle.ts`) executes the pin because
 * the corpus scenes seed `Math.random` through `Math.sin`, which is not
 * bit-portable, and because the graph build is closures the compiler does
 * not lower. A live system -- one the renderer animates every frame from
 * `renderer._beforeUpdate` -- has neither excuse: the demo draws from the
 * harness's own mulberry32 stub, which `bbl::js::random_js` is bit for bit,
 * and the closures the build installs are functions of the graph's static
 * wiring. So this module PARTIALLY EVALUATES each evaluator's `build` at
 * generation, with the parsed graph as its static input, and RESIDUALISES
 * the `(i) => ...` closures it installs as C++ functions:
 *
 *   - Everything the build decides from the graph -- which input is
 *     connected, which literal it carries, a serialized lock mode, the
 *     contextual source a `switch` selects, the scratch records and `let`
 *     cells the closures capture -- is decided here, by evaluating the
 *     pinned build-time statements over plain data.
 *   - Everything a closure does per particle is translated by
 *     `PinnedNumericLowerer` from the closure's own body, with the captured
 *     environment bound: a column is its typed storage, a scratch record a
 *     struct member, a getter a call to the function its own closure
 *     lowered to, and every shape test (`typeof min === "number"`,
 *     `"r" in min`) an answer the graph already gave.
 *
 * Nothing about the arithmetic is restated: the simulation loop, the
 * creation-slot order, the per-component random draws and the death clamp
 * all come from the pinned declarations, and a construct this module does
 * not recognise fails generation by name. The executed pin still runs in
 * the bake driver, and what it reports about the built system -- its
 * installed slots, step count, scalar settings and traversal order -- is
 * checked against what the evaluation here derived, so a drift between the
 * pin's build and this port's is a generation failure rather than a
 * different set of particles.
 */
import ts from "typescript";
import {
    cppArrayDeclaration,
    doubleLiteral,
    floatLiteral,
    lazyStaticAccessor,
    snakeCase,
} from "../cpp-literals.js";
import { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { CPP_ELEMENT, cppVector } from "./cpp-types.js";
import {
    lowerPinnedFunction,
    lowerPinnedFunctionParts,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import {
    absentBinding,
    callShapeOf,
    isRecordType,
    type PinnedBinding,
    PinnedNumericLowerer,
    type PinnedNumericScope,
    RECORD_SHAPES,
    recordLiteralCpp,
    type RecordShapeType,
    recordTypeOfAnnotation,
    recordTypeOfMembers,
} from "./pinned-numeric-lowerer.js";

import {
    type Callable,
    type Classified,
    type Completion,
    Env,
    type Frame,
    frame,
    type FunctionCallable,
    PartialEvaluator,
    type PinnedDeclaration,
    type RecordEntry,
    type ValueModel,
} from "./pinned-partial-evaluator.js";
import {
    lowerNodeParticleProviderShared,
    lowerNodeParticleProviderState,
} from "./node-particle-provider-lowerer.js";
import {
    variableKind,
    sameSource,
    soleBindingName,
    declaredKey,
    propertyPath,
    sourceEntry,
    isOneOfSources,
} from "../compiler/syntax.js";

const buildModule = "src/particle/node/npe-build.ts";
const systemModule = "src/particle/particle-system.ts";
const bufferModule = "src/particle/particle-buffer.ts";
const manifestModule = "src/particle/node/npe-manifest.ts";
const extraManifestModule = "src/particle/node/npe-manifest-extra.ts";

/** One parsed input, as the pin's `ParsedParticleInput` serializes. */
interface LiveGraphInput {
    name: string;
    targetBlockId: number | null;
    targetConnectionName: string | null;
    value?: unknown;
}

/** One parsed block, as the pin's `ParsedParticleBlock` serializes. */
interface LiveGraphBlock {
    id: number;
    className: string;
    name: string;
    inputs: LiveGraphInput[];
    serialized: Record<string, unknown>;
}

/** The pin's `ParticleGraph`, with its block map flattened for transport. */
export interface LiveGraph {
    blocks: LiveGraphBlock[];
    systemBlockIds: number[];
}

/**
 * The eight creation slots, in the pin's own order -- asserted against
 * `createParticleSystem`'s returned literal, whose `create*` members are
 * these and no others.
 */
export const SLOT_NAMES = [
    "createLifeTime",
    "createPosition",
    "createDirection",
    "createEmitPower",
    "createSize",
    "createAngle",
    "createColor",
    "createColorDead",
] as const;
type SlotName = (typeof SLOT_NAMES)[number];

/**
 * The optional hooks a feature installs on a system -- asserted against the `ParticleSystem`
 * interface's optional members.
 */
export const HOOK_NAMES = [
    "_emitRateGetter",
    "_prepareFrame",
    "_spriteSheet",
    "_resetParticle",
    "_writeColorDead",
    "_suppressInitialDirectionCapture",
    "_seedLocalPosition",
    "_registerBillboard",
] as const;
type HookName = (typeof HOOK_NAMES)[number];

/**
 * The optional data a system carries for discovery only: its NPE SystemBlock's
 * `name`. No pinned particle body reads it, and a lowered read of a member
 * outside the system's fields and hooks refuses.
 */
const DISCOVERY_NAMES = ["name"] as const;

/**
 * Optional render-time matrix carried on `ParticleSystem` for local
 * non-billboard systems (`isBillboardBased: false`).
 */
const OPTIONAL_RENDER_NAMES = ["_localRenderMatrix"] as const;

/**
 * Optional mutable boolean fields carried on `ParticleSystem` outside
 * `createParticleSystem`'s literal.
 */
const OPTIONAL_STATE_NAMES = ["_disposed"] as const;

/**
 * What the executed pin reported about one live system, read off the
 * `ParticleSystem` its own build produced. Every field is a cross-check on
 * the evaluation this module performs, not an input to it.
 */
export interface LiveSystemFacts {
    set: number;
    system: number;
    systemBlockId: number;
    capacity: number;
    emitRate: number;
    updateSpeed: number;
    blendMode: number;
    targetStopDuration: number;
    billboardMode?: number;
    isBillboardBased?: boolean;
    renderingGroupId?: number;
    translationPivot?: readonly [number, number];
    textureMask?: readonly [number, number, number, number];
    updateSteps: number;
    slots: Record<SlotName, boolean>;
    hooks: Record<HookName, boolean>;
    emitter: readonly [number, number, number];
    emitterWorldMatrix: readonly number[];
    /**
     * Every block lookup the pin's `buildNodeParticleSet` made for the
     * whole SET, in order: each root once from the set loop, then the
     * lookups of that root's `buildBlock` walk.
     */
    visitOrder: readonly number[];
}

export interface LoweredLiveSystem {
    /** The C++ namespace holding this system's state and functions. */
    namespace: string;
    source: string;
}

/** State at the boundary between an executed warm-up and native initialization. */
export interface NodeParticleSnapshot {
    columns: Record<string, readonly number[]>;
    scalars: Record<string, number | boolean>;
    alive: number;
    nextId: number;
}

// ── Static values ────────────────────────────────────────────────────────────

/** One buffer column: its pinned name, its storage and its C++ member. */
interface ColumnSpec {
    name: string;
    element: "f32" | "f64" | "u32" | "u8";
    cpp: string;
}

/** Each column width's native storage, binding type and zero. */
const COLUMN_STORAGE: Record<
    ColumnSpec["element"],
    { vector: string; binding: PinnedBinding["type"]; zero: string }
> = {
    f32: { vector: cppVector("f32"), binding: "f32", zero: "0.0f" },
    f64: { vector: cppVector("f64"), binding: "f64-buffer", zero: "0.0" },
    u32: { vector: cppVector("u32"), binding: "u32", zero: "0u" },
    u8: { vector: cppVector("u8"), binding: "u8", zero: "0u" },
};

const COLUMN_CONSTRUCTORS = new Map<string, ColumnSpec["element"]>([
    ["Float32Array", "f32"],
    ["Float64Array", "f64"],
    ["Uint32Array", "u32"],
    ["Uint8Array", "u8"],
]);

/** A `let` the build declares and a closure may capture and mutate. */
interface Cell {
    name: string;
    value: StaticValue;
    member?: string;
    type?: PinnedBinding["type"];
}

/** An object literal the build evaluated: a scratch record once a closure reaches it. */
interface RecordValue {
    type: RecordShapeType;
    initial: number[];
    member?: string;
}

/** A pinned arrow the build installed, with the environment it closed over. */
interface Closure {
    arrow: ts.ArrowFunction | ts.FunctionExpression;
    env: NpEnv;
    file: ts.SourceFile;
    module: string;
    blockId: number;
    /** The C++ name, given where the closure is installed or first reached. */
    cpp?: string;
    /** The shape the lowered body returns, once lowered. */
    shape?: PinnedBinding["type"] | "void";
}

/** A pinned module function, reachable by import or in its own module. */
type PinnedFunction = PinnedDeclaration;

type StaticValue =
    | { k: "number"; value: number }
    | { k: "boolean"; value: boolean }
    | { k: "string"; value: string }
    | { k: "undefined" }
    | { k: "null" }
    | { k: "json"; value: unknown }
    | { k: "block"; block: LiveGraphBlock }
    | { k: "ctx" }
    | { k: "ctx-method"; name: string }
    | { k: "state" }
    | { k: "system" }
    | { k: "buffer" }
    | { k: "matrix" }
    | { k: "emitter" }
    | { k: "step-list" }
    | { k: "column"; column: ColumnSpec }
    | { k: "column-constructor"; element: ColumnSpec["element"] }
    | { k: "record"; record: RecordValue }
    | { k: "cell"; cell: Cell }
    | { k: "closure"; closure: Closure }
    | { k: "function"; fn: PinnedFunction }
    | { k: "module"; module: string }
    | { k: "evaluator"; module: string; exportName: string }
    | { k: "constant-getter"; value: number | RecordValue | null }
    | { k: "array-builtin"; name: string };

type NpEnv = Env<StaticValue>;

/** The calls every residual body may make: the Math table and the pinned generator. */
function pinnedCalls(): Map<string, (args: readonly string[]) => string> {
    const calls = new Map<string, PinnedCallSpelling>();

    return calls;
}

/** `steps[s]!(i)` over the emitted step table, which takes the state first. */
const indexedCall: NonNullable<PinnedNumericScope["indexedCall"]> = (
    list,
    index,
    args,
) =>
    `${list.cpp}[static_cast<std::size_t>(${index})](state, ${args.join(", ")})`;

function recordDeclaration(
    cpp: string,
    type: RecordShapeType,
    initial: readonly number[],
): string {
    return `${RECORD_SHAPES.get(type)!.storage} ${cpp}{${initial
        .map((value) => doubleLiteral(value))
        .join(", ")}};`;
}

/** A plain JSON value as the static value it is, one level at a time. */
function fromJson(value: unknown): StaticValue {
    if (value === undefined) return { k: "undefined" };
    if (value === null) return { k: "null" };
    if (typeof value === "number") return { k: "number", value };
    if (typeof value === "boolean") return { k: "boolean", value };
    if (typeof value === "string") return { k: "string", value };
    return { k: "json", value };
}

// ── The lowerer ──────────────────────────────────────────────────────────────

/**
 * One live system's lowering: the partial evaluation of its graph's
 * evaluators -- this class is the value model the shared evaluator runs
 * over -- and the emission of the state, getters, steps, slots and
 * simulation loop that result.
 */
class SystemLowering implements ValueModel<StaticValue, StaticValue> {
    private readonly outputs = new Map<string, StaticValue>();
    private readonly intOutputs = new Set<string>();
    private readonly slots = new Map<SlotName, Closure>();
    private readonly hooks = new Map<HookName, Closure>();
    private readonly dynamicColumns = new Map<string, ColumnSpec>();
    private readonly steps: Closure[] = [];
    private readonly systemInit = new Map<string, number | boolean>();
    private readonly systemRecordInit = new Map<string, number[]>();
    /** Struct members by C++ name, in declaration order. */
    private readonly members = new Map<string, string>();
    private readonly functions: string[] = [];
    private readonly prototypes: string[] = [];
    private readonly blocks: Map<number, LiveGraphBlock>;
    private readonly evaluator: PartialEvaluator<StaticValue, StaticValue>;
    private capacity = 0;
    private currentBlockId = -1;
    private instanceCounter = 0;

    public constructor(
        private readonly context: LoweringContext,
        private readonly owner: NodeParticleLiveLowerer,
        private readonly graph: LiveGraph,
        private readonly facts: LiveSystemFacts,
        private readonly columns: ColumnSpec[],
        private readonly systemFields: ReadonlyMap<string, number | boolean>,
        private readonly systemRecords: ReadonlyMap<
            string,
            { type: RecordShapeType; initial: number[] }
        >,
        public readonly namespace: string,
        private readonly provider: boolean,
        private readonly snapshot?: NodeParticleSnapshot,
    ) {
        this.blocks = new Map(graph.blocks.map((block) => [block.id, block]));
        this.evaluator = new PartialEvaluator(context, this);
    }

    // ── Traversal ─────────────────────────────────────────────────────────

    public lower(): string {
        this.capacity = this.pinnedCapacity();
        this.traverse(this.facts.systemBlockId, (block) =>
            this.evaluateBlock(block),
        );
        this.assertFacts();
        for (const closure of this.steps) this.lowerClosure(closure, "void");
        if (!this.snapshot) {
            for (const closure of this.slots.values())
                this.lowerClosure(closure, "void");
        } else if (this.snapshot.scalars.updateSpeed !== 0) {
            throw new Error(
                "A native particle continuation requires updateSpeed = 0 after its warm-up.",
            );
        }
        for (const closure of this.hooks.values())
            this.lowerClosure(closure, "void");
        if (this.provider)
            this.functions.push(lowerNodeParticleProviderState(this.context));
        const simulation = this.lowerSimulation();
        return this.emit(simulation);
    }

    /**
     * The pin's own `buildBlock` walk, restated over the parsed graph and
     * asserted against its source by `assertBuildWalk`: mark, recurse the
     * `particle` inputs, recurse the others, then build. `onBlock` runs at
     * the point the pin runs the evaluator, and `lookups` records every
     * block the pin would have looked up -- before the existence check,
     * as the pin does -- which `assertFacts` compares against the driver.
     */
    private traverse(
        root: number,
        onBlock: (block: LiveGraphBlock) => void,
        lookups: number[] = [],
    ): void {
        const built = new Set<number>();
        const visit = (blockId: number): void => {
            if (built.has(blockId)) return;
            built.add(blockId);
            lookups.push(blockId);
            const block = this.blocks.get(blockId);
            if (!block) return;
            for (const input of block.inputs) {
                if (input.name === "particle" && this.connected(input)) {
                    visit(input.targetBlockId!);
                }
            }
            for (const input of block.inputs) {
                if (input.name !== "particle" && this.connected(input)) {
                    visit(input.targetBlockId!);
                }
            }
            onBlock(block);
        };
        visit(root);
    }

    /**
     * Every lookup the pin's build makes: `loadReachableBlocks` first, then
     * each root once from the set loop (a missing root is skipped there), then
     * its `buildBlock` walk.
     */
    private visitLog(): number[] {
        const log: number[] = [];
        const visited = new Set<number>();
        const pending = [...this.graph.systemBlockIds];
        for (
            let blockId = pending.pop();
            blockId !== undefined;
            blockId = pending.pop()
        ) {
            log.push(blockId);
            const block = this.blocks.get(blockId);
            if (!block || visited.has(blockId)) continue;
            visited.add(blockId);
            for (const input of block.inputs) {
                if (this.connected(input)) {
                    pending.push(input.targetBlockId!);
                }
            }
        }
        for (const root of this.graph.systemBlockIds) {
            log.push(root);
            if (!this.blocks.has(root)) continue;
            this.traverse(root, () => undefined, log);
        }
        return log;
    }

    /** The pin's own `isInputConnected`, executed over the parsed input. */
    private connected(input: LiveGraphInput): boolean {
        const fn = this.owner.pinnedFunction(buildModule, "isInputConnected");
        const truth = this.evaluator.truthiness(
            this.callFunction(
                fn,
                [{ k: "json", value: input }],
                fn.declaration,
            ),
            fn.declaration,
        );
        return truth.k === "static" && truth.value;
    }

    /**
     * `buildNodeParticleSet`'s own capacity rule, evaluated over the root
     * block: `typeof systemBlock.serialized.capacity === "number" ? ... : 1000`.
     */
    private pinnedCapacity(): number {
        const { file, declaration } = this.context.functionDeclaration(
            buildModule,
            "buildNodeParticleSet",
        );
        const env: NpEnv = new Env(this.evaluator.moduleEnv(buildModule));
        env.declare("systemBlock", { k: "block", block: this.systemBlock() });
        const value = this.evaluator.expression(
            this.context.variableInitializer(declaration, "capacity"),
            frame(env, file, buildModule),
        );
        if (value.k !== "number") {
            this.context.contractError(
                declaration,
                "buildNodeParticleSet capacity",
            );
        }
        return value.value;
    }

    private systemBlock(): LiveGraphBlock {
        const block = this.blocks.get(this.facts.systemBlockId);
        if (!block) {
            throw new Error(
                `The live graph has no block ${this.facts.systemBlockId} for its system.`,
            );
        }
        return block;
    }

    /** Run one block's pinned `build(block, ctx)` at generation. */
    private evaluateBlock(block: LiveGraphBlock): void {
        // The texture block's whole effect is the asynchronous
        // `loadTexture2D` onto `system.texture`, which the executed pin
        // performed and the bake packaged; nothing of it is per particle.
        if (block.className === "ParticleTextureSourceBlock") return;
        const { module, exportName } = this.owner.evaluatorFor(block);
        this.evaluateEvaluator(module, exportName, block);
    }

    private evaluateEvaluator(
        module: string,
        exportName: string,
        block: LiveGraphBlock,
    ): void {
        const file = this.context.sourceFile(module);
        const initializer = this.context.moduleScopeConstant(file, exportName);
        if (!initializer || !ts.isObjectLiteralExpression(initializer)) {
            this.context.contractError(
                file,
                `Expected '${exportName}' to be an evaluator object literal.`,
            );
        }
        const build = initializer.properties.find(
            (property): property is ts.MethodDeclaration =>
                ts.isMethodDeclaration(property) &&
                ts.isIdentifier(property.name) &&
                property.name.text === "build",
        );
        if (!build?.body || build.parameters.length !== 2) {
            this.context.contractError(
                initializer,
                `Expected '${exportName}.build(block, ctx)'.`,
            );
        }
        const env: NpEnv = new Env(this.evaluator.moduleEnv(module));
        const [blockParameter, ctxParameter] = build.parameters;
        env.declare(soleBindingName(blockParameter!.name), {
            k: "block",
            block,
        });
        env.declare(soleBindingName(ctxParameter!.name), { k: "ctx" });
        this.currentBlockId = block.id;
        const completion = this.evaluator.statements(
            build.body.statements,
            frame(env, file, module),
        );
        if (completion.kind === "break") {
            this.context.contractError(
                build,
                "A build body broke out of nothing.",
            );
        }
    }

    /** A pinned module function evaluated at build time over static args. */
    private callFunction(
        fn: PinnedFunction,
        args: readonly StaticValue[],
        site: ts.Node,
    ): StaticValue {
        return this.evaluator.callFunction(
            { k: "function", ...fn },
            [...args],
            site,
        );
    }

    // ── The value model ───────────────────────────────────────────────────

    public raw(value: unknown): StaticValue {
        return fromJson(value);
    }

    public classify(value: StaticValue): Classified {
        switch (value.k) {
            case "number":
            case "boolean":
            case "string":
            case "json":
                return { k: "value", raw: value.value };
            case "undefined":
                return { k: "value", raw: undefined };
            case "null":
                return { k: "value", raw: null };
            case "closure":
            case "function":
            case "constant-getter":
            case "array-builtin":
            case "ctx-method":
                return { k: "function" };
            default:
                return { k: "object" };
        }
    }

    /** A `let` is a cell a closure may capture and mutate; a `const` is its value. */
    public declared(
        name: string,
        value: StaticValue,
        mutable: boolean,
    ): StaticValue {
        return mutable ? { k: "cell", cell: { name, value } } : value;
    }

    public parameter(value: StaticValue): StaticValue {
        return value;
    }

    public valueOf(binding: StaticValue): StaticValue {
        return binding.k === "cell" ? binding.cell.value : binding;
    }

    public assign(
        binding: StaticValue | undefined,
        value: StaticValue,
        target: ts.Identifier,
    ): void {
        if (binding?.k !== "cell") {
            this.context.contractError(
                target,
                "assignment to a non-let binding",
            );
        }
        binding.cell.value = value;
    }

    public builtin(name: string): StaticValue | undefined {
        if (name === "undefined") return { k: "undefined" };
        if (name === "Array") return { k: "array-builtin", name };
        const columnElement = COLUMN_CONSTRUCTORS.get(name);
        if (columnElement)
            return { k: "column-constructor", element: columnElement };
        return undefined;
    }

    public functionValue(fn: PinnedDeclaration): StaticValue {
        return { k: "function", fn };
    }

    public closure(
        node: ts.ArrowFunction | ts.FunctionExpression,
        at: Frame<StaticValue, StaticValue>,
    ): StaticValue {
        return {
            k: "closure",
            closure: {
                arrow: node,
                env: at.env,
                file: at.file,
                module: at.module,
                blockId: this.currentBlockId,
            },
        };
    }

    public callable(
        value: StaticValue,
    ): Callable<StaticValue, StaticValue> | undefined {
        if (value.k === "closure") {
            const { arrow, env, file, module } = value.closure;
            return { k: "closure", node: arrow, env, file, module };
        }
        if (value.k === "function") return { k: "function", ...value.fn };
        return undefined;
    }

    public refuse(node: ts.Node, what: string): never {
        return this.context.contractError(
            node,
            `The live node-particle lowering does not evaluate this build-time ${what}.`,
        );
    }

    /** Resolve build-time dynamic imports (`await import("./...")`) to their pinned modules. */
    public expression(
        node: ts.Expression,
        at: Frame<StaticValue, StaticValue>,
    ): StaticValue | undefined {
        if (!ts.isAwaitExpression(node)) return undefined;
        const specifier = this.context.dynamicImportSpecifier(node.expression);
        if (specifier) {
            return {
                k: "module",
                module: this.context.resolveImport(at.module, specifier),
            };
        }
        return undefined;
    }

    /** A pinned throw reached at build time is the pin's own refusal, with its message. */
    public statement(
        node: ts.Statement,
        at: Frame<StaticValue, StaticValue>,
    ): Completion<StaticValue> | undefined {
        if (!ts.isThrowStatement(node)) return undefined;
        const thrown = this.context.unwrapExpression(node.expression);
        const message =
            ts.isNewExpression(thrown) && thrown.arguments?.[0]
                ? this.evaluator.expression(thrown.arguments[0], at)
                : undefined;
        throw new Error(
            "The pin's node-particle build threw while lowering block " +
                `${this.currentBlockId}: ${
                    message?.k === "string"
                        ? message.value
                        : thrown.getText(at.file)
                }`,
        );
    }

    /** `system.<field> = value` at build time: a setting, or an installed slot. */
    public assignTarget(
        target: ts.Expression,
        value: StaticValue,
        at: Frame<StaticValue, StaticValue>,
        evaluator: PartialEvaluator<StaticValue, StaticValue>,
    ): StaticValue | undefined {
        if (!ts.isPropertyAccessExpression(target)) return undefined;
        const owner = evaluator.expression(target.expression, at);
        this.assignMember(owner, target.name.text, value, target);
        return value;
    }

    private assignMember(
        owner: StaticValue,
        name: string,
        value: StaticValue,
        site: ts.Node,
    ): void {
        if (owner.k !== "system") {
            this.context.contractError(site, `member assignment on ${owner.k}`);
        }
        if ((SLOT_NAMES as readonly string[]).includes(name)) {
            if (value.k !== "closure") {
                this.context.contractError(
                    site,
                    `slot '${name}' takes a closure`,
                );
            }
            if (this.slots.has(name as SlotName)) {
                this.context.contractError(
                    site,
                    `The graph installs '${name}' twice; the live lowering has no wrapper for that.`,
                );
            }
            value.closure.cpp ??= snakeCase(name);
            this.slots.set(name as SlotName, value.closure);
            return;
        }
        if (
            this.systemFields.has(name) &&
            (value.k === "number" || value.k === "boolean")
        ) {
            if (
                name === "_startDelay" &&
                value.k === "number" &&
                value.value !== 0
            ) {
                this.context.contractError(
                    site,
                    "The live node-particle lowering does not support non-zero startDelay.",
                );
            }
            if (
                name === "_isBillboardBased" &&
                value.k === "boolean" &&
                !value.value
            ) {
                this.context.contractError(
                    site,
                    "The live node-particle lowering does not support non-billboard systems ('isBillboardBased: false' / 'system._localRenderMatrix').",
                );
            }
            this.systemInit.set(name, value.value);
            return;
        }
        const systemRecord = this.systemRecords.get(name);
        if (
            systemRecord &&
            value.k === "record" &&
            value.record.type === systemRecord.type
        ) {
            this.systemRecordInit.set(name, [...value.record.initial]);
            return;
        }
        if (name === "_localRenderMatrix") {
            this.context.contractError(
                site,
                "The live node-particle lowering does not support non-billboard systems ('isBillboardBased: false' / 'system._localRenderMatrix').",
            );
        }
        if (name === "_seedLocalPosition" && value.k === "closure") {
            value.closure.cpp ??= snakeCase(name);
            this.hooks.set(name, value.closure);
            return;
        }
        this.context.contractError(
            site,
            `The live node-particle lowering does not install 'system.${name}'.`,
        );
    }

    /** `{ x: 0, y: 0, z: 0 }` -- a positional record the build allocates. */
    public record(
        entries: readonly RecordEntry<StaticValue>[],
        node: ts.ObjectLiteralExpression,
    ): StaticValue {
        const names: string[] = [];
        const initial: number[] = [];
        for (const { name, value, property } of entries) {
            if (value.k !== "number") {
                this.context.contractError(
                    property,
                    "A build-time record literal carries numbers.",
                );
            }
            names.push(name);
            initial.push(value.value);
        }
        const type = recordTypeOfMembers(names);
        if (!type) {
            this.context.contractError(
                node,
                `record literal shape {${names.join(", ")}}`,
            );
        }
        return { k: "record", record: { type, initial } };
    }

    /** `"r" in min` over a scratch record: the shape names its members. */
    public hasMember(owner: StaticValue, key: string): boolean | undefined {
        if (owner.k !== "record") return undefined;
        return RECORD_SHAPES.get(owner.record.type)!.members.includes(key);
    }

    /** One member read off a static value. */
    public member(
        owner: StaticValue,
        name: string,
        site: ts.Node,
    ): StaticValue {
        switch (owner.k) {
            case "json": {
                const value = owner.value;
                if (typeof value !== "object" || value === null) {
                    return { k: "undefined" };
                }
                return fromJson((value as Record<string, unknown>)[name]);
            }
            case "block": {
                const block = owner.block;
                if (name === "serialized")
                    return { k: "json", value: block.serialized };
                if (name === "id") return { k: "number", value: block.id };
                if (name === "className")
                    return { k: "string", value: block.className };
                if (name === "name") return { k: "string", value: block.name };
                if (name === "inputs")
                    return { k: "json", value: block.inputs };
                break;
            }
            case "ctx":
                if (name === "state") return { k: "state" };
                return { k: "ctx-method", name };
            case "state":
                if (name === "system") return { k: "system" };
                if (name === "buffer") return { k: "buffer" };
                if (name === "emitter") return { k: "emitter" };
                if (name === "emitterWorldMatrix") return { k: "matrix" };
                if (name === "isLocal") {
                    return {
                        k: "boolean",
                        value: this.systemBlock().serialized.isLocal === true,
                    };
                }
                if (name === "capacity")
                    return { k: "number", value: this.capacity };
                if (name === "textureBaseUrl") return { k: "undefined" };
                if (name === "scene") {
                    this.context.contractError(
                        site,
                        "The live node-particle lowering does not support scene-dependent blocks (AlignAngleBlock, UpdateFlowMapBlock, SYS_CAMERA_POSITION / getNpeSceneSource) that read 'ctx.state.scene'.",
                    );
                }
                break;
            case "system":
                if (name === "buffer") return { k: "buffer" };
                if (name === "updateSteps") return { k: "step-list" };
                if (this.systemFields.has(name)) {
                    const value =
                        this.systemInit.get(name) ??
                        this.systemFields.get(name)!;
                    return typeof value === "number"
                        ? { k: "number", value }
                        : { k: "boolean", value };
                }
                if (this.systemRecords.has(name)) {
                    const spec = this.systemRecords.get(name)!;
                    return {
                        k: "record",
                        record: {
                            type: spec.type,
                            initial: [
                                ...(this.systemRecordInit.get(name) ??
                                    spec.initial),
                            ],
                        },
                    };
                }
                if ((HOOK_NAMES as readonly string[]).includes(name)) {
                    const closure = this.hooks.get(name as HookName);
                    if (closure) return { k: "closure", closure };
                    return { k: "undefined" };
                }
                break;
            case "buffer": {
                const column = this.columns.find(
                    (candidate) => candidate.name === name,
                );
                if (column) return { k: "column", column };
                if (name === "capacity")
                    return { k: "number", value: this.capacity };
                break;
            }
            case "record": {
                const index = RECORD_SHAPES.get(
                    owner.record.type,
                )!.members.indexOf(name);
                if (index >= 0) {
                    return { k: "number", value: owner.record.initial[index]! };
                }
                break;
            }
            case "module": {
                const file = this.context.sourceFile(owner.module);
                const constant = this.context.moduleScopeConstant(file, name);
                if (constant && ts.isObjectLiteralExpression(constant)) {
                    return {
                        k: "evaluator",
                        module: owner.module,
                        exportName: name,
                    };
                }
                const fn = file.statements.find(
                    (statement): statement is ts.FunctionDeclaration =>
                        ts.isFunctionDeclaration(statement) &&
                        statement.name?.text === name &&
                        statement.body !== undefined,
                );
                if (fn) {
                    return {
                        k: "function",
                        fn: { declaration: fn, file, module: owner.module },
                    };
                }
                break;
            }
            case "array-builtin":
                if (name === "isArray")
                    return { k: "array-builtin", name: "isArray" };
                break;
            default:
                break;
        }
        return this.context.contractError(
            site,
            `The live node-particle lowering does not read '${name}' off a ${owner.k} at build time.`,
        );
    }

    public element(
        owner: StaticValue,
        index: StaticValue,
        node: ts.Node,
    ): StaticValue {
        if (
            owner.k === "json" &&
            Array.isArray(owner.value) &&
            index.k === "number"
        ) {
            return fromJson(owner.value[index.value]);
        }
        return this.context.contractError(node, "build-time element access");
    }

    /**
     * `system.updateSteps.push(step)`: the one method the build calls on
     * the system, appending a per-particle step in graph order.
     */
    public methodCall(
        owner: StaticValue,
        method: string,
        args: () => StaticValue[],
        node: ts.CallExpression,
    ): StaticValue | undefined {
        if (owner.k === "evaluator" && method === "build") {
            const [block, ctx, ...rest] = args();
            if (rest.length > 0 || block?.k !== "block" || ctx?.k !== "ctx") {
                this.context.contractError(
                    node,
                    "evaluator.build takes (block, ctx)",
                );
            }
            this.evaluateEvaluator(owner.module, owner.exportName, block.block);
            return { k: "undefined" };
        }
        if (method !== "push" || owner.k !== "step-list") return undefined;
        const [step, ...rest] = args();
        if (rest.length > 0 || step?.k !== "closure") {
            this.context.contractError(
                node,
                "updateSteps.push takes one closure",
            );
        }
        step.closure.cpp ??= `update_step_${this.currentBlockId}`;
        this.steps.push(step.closure);
        return { k: "number", value: this.steps.length };
    }

    public invoke(
        target: StaticValue,
        args: StaticValue[],
        site: ts.Node,
    ): StaticValue | undefined {
        switch (target.k) {
            case "ctx-method":
                return this.ctxCall(target.name, args, site);
            case "array-builtin":
                if (target.name === "isArray") {
                    const [value] = args;
                    return {
                        k: "boolean",
                        value:
                            value?.k === "json" && Array.isArray(value.value),
                    };
                }
                return undefined;
            case "constant-getter":
                // `ctx.input(block, "emitRate", () => 10)(0)`: the pin reads
                // a constant input once at build by calling its getter.
                if (target.value === null) return { k: "null" };
                return typeof target.value === "number"
                    ? { k: "number", value: target.value }
                    : { k: "record", record: target.value };
            default:
                return undefined;
        }
    }

    /**
     * `column(buffer, name, ctor)` allocates a typed column on the buffer;
     * here it registers the column the state declares, after asserting the
     * pin's allocation and reuse rule.
     */
    public intercept(
        fn: FunctionCallable<StaticValue>,
        args: StaticValue[],
        site: ts.Node,
    ): StaticValue | undefined {
        const declaration = fn.declaration;
        if (
            fn.module !== bufferModule ||
            !ts.isFunctionDeclaration(declaration) ||
            declaration.name?.text !== "column"
        ) {
            return undefined;
        }
        const [buffer, name, ctor] = args;
        if (
            buffer?.k !== "buffer" ||
            name?.k !== "string" ||
            ctor?.k !== "column-constructor"
        ) {
            return this.context.contractError(
                site,
                "column requires a buffer, static name and typed-array constructor",
            );
        }
        this.context.expectShapeCount(
            declaration,
            "buffer._columns.get(name)",
            "column lookup",
        );
        this.context.expectShapeCount(
            declaration,
            "new ctor(buffer.capacity)",
            "column allocation",
        );
        this.context.expectShapeCount(
            declaration,
            "buffer._columns.set(name, created)",
            "column identity",
        );
        this.context.expectShapeCount(
            declaration,
            "buffer._all.push(created)",
            "column swap-remove membership",
        );
        this.context.assertStatementInventory(
            declaration,
            declaration.body!.statements,
            "column",
            "optional columns preserve allocation and insertion order",
            [
                "variable statement",
                "if statement",
                "variable statement",
                "expression statement",
                "expression statement",
                "return statement",
            ],
        );
        const reuse = declaration.body!.statements.find(ts.isIfStatement)!;
        this.context.assertExpressionShape(
            reuse.expression,
            "existing",
            "column reuse guard",
        );
        const returned = this.context.findNodes(
            reuse.thenStatement,
            ts.isReturnStatement,
        );
        if (
            reuse.elseStatement ||
            returned.length !== 1 ||
            !returned[0]!.expression
        ) {
            this.context.contractError(
                reuse,
                "column must return existing storage before allocation",
            );
        }
        this.context.assertExpressionShape(
            returned[0]!.expression,
            "existing as T",
            "column reused storage",
        );
        let column = this.dynamicColumns.get(name.value);
        if (!column) {
            column = {
                name: name.value,
                element: ctor.element,
                cpp: `column_${snakeCase(name.value.replace(/[^a-zA-Z0-9_]/g, "_"))}`,
            };
            if (this.columns.some((existing) => existing.cpp === column!.cpp)) {
                return this.context.contractError(
                    site,
                    `column '${name.value}' has a colliding native name`,
                );
            }
            this.dynamicColumns.set(name.value, column);
            this.columns.push(column);
        }
        return { k: "column", column };
    }

    /**
     * The build context's own methods, as the pin's `buildNodeParticleSet`
     * defines them and `assertBuildContext` checks: a connected input is
     * the getter its source published, an unconnected one its parsed
     * literal, and otherwise the fallback the block supplied.
     */
    private ctxCall(
        method: string,
        args: readonly StaticValue[],
        site: ts.Node,
    ): StaticValue {
        const block = args[0]?.k === "block" ? args[0].block : undefined;
        switch (method) {
            case "isConnected": {
                const name = args[1];
                if (!block || name?.k !== "string") break;
                const input = block.inputs.find(
                    (candidate) => candidate.name === name.value,
                );
                return {
                    k: "boolean",
                    value: input !== undefined && this.connected(input),
                };
            }
            case "input": {
                const name = args[1];
                if (!block || name?.k !== "string") break;
                const input = block.inputs.find(
                    (candidate) => candidate.name === name.value,
                );
                if (input && this.connected(input)) {
                    const getter = this.outputs.get(
                        `${input.targetBlockId}:${input.targetConnectionName}`,
                    );
                    if (getter) return getter;
                    throw new Error(
                        `NodeParticle: unresolved connection ${block.className}.${name.value}`,
                    );
                }
                if (input) {
                    const literal = this.parseInputLiteral(input);
                    if (literal !== undefined) return literal;
                }
                const fallback = args[2];
                if (fallback === undefined || fallback.k === "undefined") {
                    return { k: "constant-getter", value: null };
                }
                return this.constantGetter(fallback, site);
            }
            case "isInt": {
                const name = args[1];
                if (!block || name?.k !== "string") break;
                const input = block.inputs.find(
                    (candidate) => candidate.name === name.value,
                );
                return {
                    k: "boolean",
                    value:
                        input !== undefined &&
                        this.connected(input) &&
                        this.intOutputs.has(
                            `${input.targetBlockId}:${input.targetConnectionName}`,
                        ),
                };
            }
            case "texture": {
                const name = args[1];
                if (!block || name?.k !== "string") break;
                return { k: "null" };
            }
            case "setOutput": {
                const [id, name, getter, isInt] = args;
                if (id?.k !== "number" || name?.k !== "string" || !getter)
                    break;
                if (getter.k === "closure") {
                    getter.closure.cpp ??= `getter_${id.value}_${snakeCase(name.value)}`;
                }
                this.outputs.set(`${id.value}:${name.value}`, getter);
                if (isInt?.k === "boolean" && isInt.value) {
                    this.intOutputs.add(`${id.value}:${name.value}`);
                }
                return { k: "undefined" };
            }
            default:
                break;
        }
        return this.context.contractError(
            site,
            `The live node-particle lowering does not evaluate 'ctx.${method}' with these arguments.`,
        );
    }

    /**
     * `parseInputLiteral`, the pin's own, evaluated over the parsed input:
     * a number, or a Vector2/Vector3/Color4 array with the pin's own
     * missing-component defaults, as a constant getter.
     */
    private parseInputLiteral(input: LiveGraphInput): StaticValue | undefined {
        const fn = this.owner.pinnedFunction(buildModule, "parseInputLiteral");
        const result = this.callFunction(
            fn,
            [{ k: "json", value: input }],
            fn.declaration,
        );
        if (result.k === "undefined") return undefined;
        return this.constantGetter(result, fn.declaration);
    }

    /** A static value or a zero-parameter closure over one, as a getter. */
    private constantGetter(value: StaticValue, site: ts.Node): StaticValue {
        if (value.k === "closure") {
            const { arrow, env, file, module } = value.closure;
            if (arrow.parameters.length !== 0 || ts.isBlock(arrow.body)) {
                return value;
            }
            return this.constantGetter(
                this.evaluator.expression(arrow.body, frame(env, file, module)),
                site,
            );
        }
        if (value.k === "number")
            return { k: "constant-getter", value: value.value };
        if (value.k === "record")
            return { k: "constant-getter", value: value.record };
        if (value.k === "null") return { k: "constant-getter", value: null };
        return this.context.contractError(
            site,
            `a ${value.k} is not a constant getter`,
        );
    }

    // ── Cross-checks against the executed pin ─────────────────────────────

    private assertFacts(): void {
        const facts = this.facts;
        const mismatch = (
            what: string,
            expected: unknown,
            actual: unknown,
        ): never => {
            throw new Error(
                `The live node-particle lowering of set ${facts.set} system ` +
                    `${facts.system} derived ${what} = ${JSON.stringify(actual)}, but ` +
                    `the executed pin reports ${JSON.stringify(expected)}.`,
            );
        };
        const log = this.visitLog();
        if (
            facts.visitOrder.length !== log.length ||
            facts.visitOrder.some((id, index) => id !== log[index])
        ) {
            mismatch("the build order", facts.visitOrder, log);
        }
        if (this.capacity !== facts.capacity) {
            mismatch("the capacity", facts.capacity, this.capacity);
        }
        if (this.steps.length !== facts.updateSteps) {
            mismatch(
                "the update step count",
                facts.updateSteps,
                this.steps.length,
            );
        }
        for (const slot of SLOT_NAMES) {
            if (this.slots.has(slot) !== facts.slots[slot]) {
                mismatch(
                    `slot ${slot}`,
                    facts.slots[slot],
                    this.slots.has(slot),
                );
            }
        }
        for (const hook of HOOK_NAMES) {
            const installed =
                this.hooks.has(hook) ||
                (this.provider && hook === "_prepareFrame");
            if (facts.hooks[hook] !== installed)
                mismatch(`hook ${hook}`, facts.hooks[hook], installed);
        }
        const scalar = (name: string, expected: number): void => {
            const actual =
                this.systemInit.get(name) ?? this.systemFields.get(name);
            if (actual !== expected)
                mismatch(`system.${name}`, expected, actual);
        };
        const flag = (name: string, expected: boolean): void => {
            const actual =
                this.systemInit.get(name) ?? this.systemFields.get(name);
            if (actual !== expected)
                mismatch(`system.${name}`, expected, actual);
        };
        const record = (name: string, expected: readonly number[]): void => {
            const actual =
                this.systemRecordInit.get(name) ??
                this.systemRecords.get(name)?.initial;
            if (
                !actual ||
                actual.length !== expected.length ||
                actual.some((value, index) => value !== expected[index])
            ) {
                mismatch(`system.${name}`, expected, actual);
            }
        };
        scalar("emitRate", facts.emitRate);
        scalar("updateSpeed", facts.updateSpeed);
        scalar("blendMode", facts.blendMode);
        scalar("targetStopDuration", facts.targetStopDuration);
        if (facts.billboardMode !== undefined) {
            scalar("_billboardMode", facts.billboardMode);
        }
        if (facts.isBillboardBased !== undefined) {
            flag("_isBillboardBased", facts.isBillboardBased);
        }
        if (facts.renderingGroupId !== undefined) {
            scalar("_renderingGroupId", facts.renderingGroupId);
        }
        if (facts.translationPivot !== undefined) {
            record("_translationPivot", facts.translationPivot);
        }
        if (facts.textureMask !== undefined) {
            record("_textureMask", facts.textureMask);
        }
    }

    // ── Residual lowering ─────────────────────────────────────────────────

    private memberFor(cpp: string, declaration: string): string {
        if (this.members.has(cpp)) {
            throw new Error(
                `The live node-particle state already has a member '${cpp}'.`,
            );
        }
        this.members.set(cpp, declaration);
        return cpp;
    }

    private recordMember(
        record: RecordValue,
        blockId: number,
        name: string,
    ): string {
        record.member ??= this.memberFor(
            `b${blockId}_${snakeCase(name)}`,
            recordDeclaration(
                `b${blockId}_${snakeCase(name)}`,
                record.type,
                record.initial,
            ),
        );
        return record.member;
    }

    /**
     * The struct member a captured `let` lands on. Its storage is the shape
     * the body assigns to it where the body assigns one (`let stored = 0`
     * then `stored = draw(i)` holds whatever the draw returns, and the pin
     * reads it only after that draw), else its initial value's.
     */
    private cellMember(
        cell: Cell,
        blockId: number,
        assigned: PinnedBinding["type"] | undefined,
    ): { member: string; type: PinnedBinding["type"] } {
        if (this.snapshot) {
            throw new Error(
                "A particle warm-up with captured mutable graph variables cannot resume natively.",
            );
        }
        if (!cell.member) {
            const cpp = `b${blockId}_${snakeCase(cell.name)}`;
            const value = cell.value;
            if (assigned && isRecordType(assigned)) {
                cell.type = assigned;
                cell.member = this.memberFor(
                    cpp,
                    `${RECORD_SHAPES.get(assigned)!.storage} ${cpp}{};`,
                );
            } else if (value.k === "number") {
                cell.type = "scalar";
                cell.member = this.memberFor(
                    cpp,
                    `double ${cpp} = ${doubleLiteral(value.value)};`,
                );
            } else if (value.k === "boolean") {
                cell.type = "bool";
                cell.member = this.memberFor(
                    cpp,
                    `bool ${cpp} = ${value.value ? "true" : "false"};`,
                );
            } else if (value.k === "record") {
                cell.type = value.record.type;
                cell.member = this.memberFor(
                    cpp,
                    recordDeclaration(
                        cpp,
                        value.record.type,
                        value.record.initial,
                    ),
                );
            } else {
                throw new Error(
                    `The live node-particle lowering cannot store a ${value.k} in the ` +
                        `captured variable '${cell.name}'.`,
                );
            }
        }
        return { member: cell.member, type: cell.type! };
    }

    private columnBinding(column: ColumnSpec): PinnedBinding {
        return {
            cpp: `state.${column.cpp}`,
            type: COLUMN_STORAGE[column.element].binding,
        };
    }

    /** The text-keyed bindings a `system` or `buffer` local exposes. */
    private recordBindings(
        bindings: Map<string, PinnedBinding>,
        calls: Map<string, (args: readonly string[]) => string>,
        local: string,
        kind: "system" | "buffer",
    ): void {
        bindings.set(local, { cpp: "state", type: "opaque" });
        const buffer = kind === "buffer" ? local : `${local}.buffer`;
        if (kind === "system")
            bindings.set(buffer, { cpp: "state", type: "opaque" });
        for (const column of this.columns) {
            bindings.set(
                `${buffer}.${column.name}`,
                this.columnBinding(column),
            );
        }
        bindings.set(`${buffer}.alive`, { cpp: "state.alive", type: "scalar" });
        bindings.set(`${buffer}.capacity`, {
            cpp: "state.capacity",
            type: "scalar",
        });
        bindings.set(`${buffer}._nextId`, {
            cpp: "state.next_id",
            type: "scalar",
        });
        if (kind !== "system") return;
        for (const [field, value] of this.systemFields) {
            const initial = this.systemInit.get(field) ?? value;
            bindings.set(`${local}.${field}`, {
                cpp: `state.${snakeCase(field)}`,
                type: typeof value === "boolean" ? "bool" : "scalar",
                ...(field === "_startDelay" && initial === 0
                    ? { staticNumber: 0 }
                    : {}),
            });
        }
        for (const field of OPTIONAL_STATE_NAMES) {
            bindings.set(`${local}.${field}`, {
                cpp: `state.${snakeCase(field)}`,
                type: "bool",
            });
        }
        bindings.set(`${local}.updateSteps`, {
            cpp: "update_steps",
            type: "function-list",
        });
        for (const slot of SLOT_NAMES) {
            const closure = this.snapshot ? undefined : this.slots.get(slot);
            if (closure) {
                const cpp = closure.cpp!;
                bindings.set(`${local}.${slot}`, {
                    cpp,
                    type: "bool",
                    staticBoolean: true,
                });
                calls.set(
                    `${local}.${slot}`,
                    (args) => `${cpp}(state, ${args.join(", ")})`,
                );
            } else {
                bindings.set(`${local}.${slot}`, absentBinding());
            }
        }
        for (const hook of [...HOOK_NAMES, "texture"]) {
            if (hook === "_prepareFrame" && this.provider) {
                bindings.set(`${local}.${hook}`, {
                    cpp: "prepare_frame",
                    type: "bool",
                    staticBoolean: true,
                });
                calls.set(`${local}.${hook}`, () => "prepare_frame(state)");
                continue;
            }
            const closure = this.hooks.get(hook as HookName);
            if (closure) {
                const cpp = closure.cpp!;
                bindings.set(`${local}.${hook}`, {
                    cpp,
                    type: "bool",
                    staticBoolean: true,
                });
                calls.set(
                    `${local}.${hook}`,
                    (args) => `${cpp}(state, ${args.join(", ")})`,
                );
            } else {
                bindings.set(`${local}.${hook}`, absentBinding());
            }
        }
    }

    /**
     * The translator scope a closure's body runs under: every captured
     * name the body spells bound to what it is natively, plus the calls the
     * body may make.
     */
    private residualScope(
        env: NpEnv,
        blockId: number,
        file: ts.SourceFile,
        module: string,
        body: ts.Node,
    ): PinnedNumericScope {
        const bindings = new Map<string, PinnedBinding>();
        const calls = pinnedCalls();
        const callShapes = new Map<string, PinnedBinding["type"]>();
        // One walk of the body: the names it spells, the calls it makes and
        // the cells it assigns.
        const referenced = new Set<string>();
        const callSites: ts.CallExpression[] = [];
        const assigned = new Map<string, ts.Expression>();
        const visit = (node: ts.Node): void => {
            if (ts.isIdentifier(node)) referenced.add(node.text);
            if (ts.isCallExpression(node)) callSites.push(node);
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isIdentifier(node.left)
            ) {
                assigned.set(
                    node.left.text,
                    this.context.unwrapExpression(node.right),
                );
            }
            ts.forEachChild(node, visit);
        };
        visit(body);
        // Cells last: their storage is what the body assigns to them, which
        // for a stored draw is the shape of a getter bound in this pass.
        const cells: Array<[string, Cell]> = [];
        for (const name of referenced) {
            const value = env.lookup(name);
            if (!value) continue;
            if (value.k === "cell") {
                if (value.cell.value.k === "closure") {
                    this.bindValue(
                        name,
                        value.cell.value,
                        blockId,
                        bindings,
                        calls,
                        callShapes,
                    );
                } else {
                    cells.push([name, value.cell]);
                }
                continue;
            }
            this.bindValue(name, value, blockId, bindings, calls, callShapes);
        }
        // Pinned functions the body reaches: a numeric one lowers once for
        // every system; one over getters and scratch instantiates per call.
        for (const call of callSites) {
            const callee = this.context.unwrapExpression(call.expression);
            if (!ts.isIdentifier(callee)) continue;
            const value =
                env.lookup(callee.text) ??
                this.evaluator.findFree(callee, module);
            if (value?.k === "function") {
                this.bindFunctionCall(
                    callee.text,
                    value.fn,
                    call,
                    env,
                    blockId,
                    calls,
                    callShapes,
                    file,
                );
            }
        }
        for (const [name, cell] of cells) {
            const value = assigned.get(name);
            const shape = value
                ? ts.isCallExpression(value)
                    ? callShapeOf(callShapes, value)
                    : ts.isIdentifier(value)
                      ? bindings.get(value.text)?.type
                      : undefined
                : undefined;
            const { member, type } = this.cellMember(
                cell,
                blockId,
                shape === "opaque" ? undefined : shape,
            );
            bindings.set(name, { cpp: `state.${member}`, type });
        }
        return {
            bindings,
            calls,
            callShapes,

            recordLiteral: recordLiteralCpp,
            indexedCall,
        };
    }

    private bindValue(
        name: string,
        value: StaticValue,
        blockId: number,
        bindings: Map<string, PinnedBinding>,
        calls: Map<string, (args: readonly string[]) => string>,
        callShapes: Map<string, PinnedBinding["type"]>,
    ): void {
        switch (value.k) {
            case "number":
                bindings.set(name, {
                    cpp: doubleLiteral(value.value),
                    type: "scalar",
                    staticNumber: value.value,
                });
                return;
            case "boolean":
                bindings.set(name, {
                    cpp: value.value ? "true" : "false",
                    type: "bool",
                    staticBoolean: value.value,
                });
                return;
            case "column":
                bindings.set(name, this.columnBinding(value.column));
                return;
            case "record": {
                const member = this.recordMember(value.record, blockId, name);
                bindings.set(name, {
                    cpp: `state.${member}`,
                    type: value.record.type,
                });
                return;
            }
            case "closure": {
                const closure = value.closure;
                closure.cpp ??= `${snakeCase(name)}_b${blockId}`;
                const shape = this.lowerClosure(closure);
                const cpp = closure.cpp;
                calls.set(name, (args) => `${cpp}(state, ${args[0] ?? "0.0"})`);
                if (shape !== "void") callShapes.set(name, shape);
                bindings.set(name, { cpp, type: "opaque" });
                return;
            }
            case "constant-getter": {
                const constant = value.value;
                if (constant === null) {
                    bindings.set(name, absentBinding("null"));
                    calls.set(name, () => {
                        throw new Error(
                            `The live node-particle lowering reached the unconnected ` +
                                `input '${name}' of block ${blockId} at run time.`,
                        );
                    });
                    return;
                }
                if (typeof constant === "number") {
                    calls.set(name, () => doubleLiteral(constant));
                } else {
                    const literal = recordLiteralCpp(
                        constant.type,
                        constant.initial.map((component) =>
                            doubleLiteral(component),
                        ),
                    );
                    calls.set(name, () => literal);
                    callShapes.set(name, constant.type);
                }
                bindings.set(name, { cpp: `/* ${name} */`, type: "opaque" });
                return;
            }
            case "matrix":
                bindings.set(name, {
                    cpp: this.provider
                        ? "state.emitter_world_matrix"
                        : "emitter_world_matrix",
                    type: "f32",
                });
                return;
            case "emitter":
                bindings.set(name, { cpp: "state.emitter", type: "vec3" });
                return;
            case "system":
                this.recordBindings(bindings, calls, name, "system");
                return;
            case "buffer":
                this.recordBindings(bindings, calls, name, "buffer");
                return;
            default:
                // Build-time-only values (the block, the context, JSON) are
                // not bound; a body that reads one fails by name.
                return;
        }
    }

    /**
     * A pinned function a closure calls. Over numbers, matrices and
     * out-records it is one shared C++ function; over getters, or returning
     * a record, it is an instance specialized to the call site, spelled by
     * the call's text over the pin's numeric arguments.
     */
    private bindFunctionCall(
        name: string,
        fn: PinnedFunction,
        call: ts.CallExpression,
        env: NpEnv,
        blockId: number,
        calls: Map<string, (args: readonly string[]) => string>,
        callShapes: Map<string, PinnedBinding["type"]>,
        file: ts.SourceFile,
    ): void {
        if (fn.module === "src/lite-error.ts" && name === "ThrowLiteError")
            return;
        if (sourceEntry(calls, call) !== undefined) return;
        // The call site's own source is its shape key in both tables.
        const text = call.getText(file);
        // What `sharedFunction` cannot take: a getter parameter, or a
        // record result.
        const perCallSite =
            fn.declaration.parameters.some((parameter) =>
                isOneOfSources(parameter.type, [
                    "NpeGetter",
                    "ParticleSystem",
                    "ParticleBuffer",
                ]),
            ) || !isOneOfSources(fn.declaration.type, ["void", "number"]);
        if (!perCallSite) {
            const shared = this.owner.sharedFunction(fn);
            calls.set(name, (args) => `${shared}(${args.join(", ")})`);
            return;
        }
        const instance = `${snakeCase(name)}_b${blockId}_${this.instanceCounter++}`;
        const scope: NpEnv = new Env(this.evaluator.moduleEnv(fn.module));
        const numeric: string[] = [];
        const positions: number[] = [];
        fn.declaration.parameters.forEach((parameter, index) => {
            if (!ts.isIdentifier(parameter.name)) {
                this.context.contractError(parameter, "parameter name");
            }
            const argument = call.arguments[index];
            if (!argument) {
                this.context.contractError(
                    call,
                    `argument ${index} of '${name}'`,
                );
            }
            if (sameSource(fn.declaration.parameters[index]?.type, "number")) {
                numeric.push(parameter.name.text);
                positions.push(index);
                return;
            }
            const unwrapped = this.context.unwrapExpression(argument);
            const value = ts.isIdentifier(unwrapped)
                ? env.lookup(unwrapped.text)
                : undefined;
            if (!value) {
                this.context.contractError(
                    argument,
                    `argument ${index} of '${name}' must name a captured getter or record`,
                );
            }
            scope.declare(parameter.name.text, value);
        });
        const shape = this.lowerBody(
            fn.declaration.body!,
            scope,
            blockId,
            fn.file,
            fn.module,
            instance,
            numeric,
            sameSource(fn.declaration.type, "void") ? "void" : undefined,
            `${fn.module}#${fn.declaration.name!.text}`,
        );
        calls.set(
            text,
            (args) =>
                `${instance}(state${positions.map((index) => `, ${args[index]}`).join("")})`,
        );
        if (shape !== "void") callShapes.set(text, shape);
    }

    /** Lower a closure once; returns the shape its body returns. */
    private lowerClosure(
        closure: Closure,
        expected?: "void",
    ): PinnedBinding["type"] | "void" {
        if (closure.shape) return closure.shape;
        if (!closure.cpp) {
            this.context.contractError(
                closure.arrow,
                "a closure reached before it was installed",
            );
        }
        const params = closure.arrow.parameters.map((parameter) =>
            soleBindingName(parameter.name),
        );
        closure.shape = this.lowerBody(
            closure.arrow.body,
            new Env(closure.env),
            closure.blockId,
            closure.file,
            closure.module,
            closure.cpp,
            params,
            expected,
            `${closure.module} block ${closure.blockId}`,
        );
        return closure.shape;
    }

    /**
     * The residual lowering of one body: the translator runs over it with
     * the captured environment bound, every `return` reports the shape of
     * what it returns, and the function is emitted with that shape once
     * the body agrees on one.
     */
    private lowerBody(
        body: ts.ConciseBody,
        env: NpEnv,
        blockId: number,
        file: ts.SourceFile,
        module: string,
        cpp: string,
        numericParams: readonly string[],
        expected: "void" | undefined,
        provenance: string,
    ): PinnedBinding["type"] | "void" {
        const scope = this.residualScope(env, blockId, file, module, body);
        // The pin's `(i)` is a particle index; every closure takes it, and a
        // constant one that ignores it still has the parameter.
        const paramNames = numericParams.length > 0 ? numericParams : ["i"];
        for (const name of paramNames) {
            scope.bindings.set(name, { cpp: name, type: "scalar" });
        }
        const shapes = new Set<PinnedBinding["type"]>();
        let bareReturn = false;
        const shapeOf = (expression: ts.Expression): PinnedBinding["type"] => {
            const node = this.context.unwrapExpression(expression);
            const named = lowerer.binding(node);
            if (named && named.type !== "opaque") return named.type;
            return (
                (ts.isCallExpression(node)
                    ? callShapeOf(scope.callShapes, node)
                    : undefined) ?? "scalar"
            );
        };
        const lowerer = new PinnedNumericLowerer(file, scope);
        scope.returnValue = (expression) => {
            if (!expression) {
                bareReturn = true;
                return "";
            }
            shapes.add(shapeOf(expression));
            return lowerer.expression(expression);
        };
        const lines = ts.isBlock(body)
            ? lowerer.statements(body.statements, "    ")
            : [`    return ${scope.returnValue(body)};`];
        if (bareReturn && shapes.size > 0) {
            throw new Error(
                `The live node-particle lowering of ${provenance} returns a value on ` +
                    "one path and nothing on another.",
            );
        }
        if (shapes.size > 1) {
            throw new Error(
                `The live node-particle lowering of ${provenance} returns ` +
                    `${[...shapes].join(" and ")} on different paths.`,
            );
        }
        const shape: PinnedBinding["type"] | "void" =
            expected === "void" || shapes.size === 0 ? "void" : [...shapes][0]!;
        const returnType =
            shape === "void"
                ? "void"
                : isRecordType(shape)
                  ? RECORD_SHAPES.get(shape)!.storage
                  : "double";
        // A constant getter reads neither the state nor the index; the
        // signature is every closure's, so both are marked.
        const signature = `${returnType} ${cpp}([[maybe_unused]] State& state${paramNames
            .map((name) => `, [[maybe_unused]] double ${name}`)
            .join("")})`;
        this.prototypes.push(`${signature};`);
        this.functions.push(
            `// ${provenance}\n${signature} {\n${lines.join("\n")}\n}`,
        );
        return shape;
    }

    // ── The simulation loop ───────────────────────────────────────────────

    /**
     * `animateParticleSystem` and the four functions it reaches, translated
     * from `particle-system.ts` and `particle-buffer.ts` with the system and
     * buffer parameters bound to the state: absent hooks fold away, the
     * installed slots are the graph's, and the step list is the one the
     * evaluation collected.
     */
    private lowerSimulation(): string {
        const lowered: string[] = [];
        const lowerPinned = (
            module: string,
            name: string,
            cpp: string,
            extra: ReadonlyArray<readonly [pinned: string, cpp: string]>,
            returns: "void" | "double",
        ): void => {
            const { declaration } = this.context.functionDeclaration(
                module,
                name,
            );
            const first = declaration.parameters[0];
            const annotation = (
                ["ParticleSystem", "ParticleBuffer"] as const
            ).find((shape) => sameSource(first?.type, shape));
            if (
                !first ||
                !ts.isIdentifier(first.name) ||
                annotation === undefined
            ) {
                this.context.contractError(
                    declaration,
                    `Expected ${name}'s first parameter to be a ParticleSystem or ParticleBuffer.`,
                );
            }
            const memberBindings = new Map<string, PinnedBinding>();
            const calls = pinnedCalls();
            this.recordBindings(
                memberBindings,
                calls,
                first.name.text,
                annotation === "ParticleSystem" ? "system" : "buffer",
            );
            for (const callee of [
                "beginParticleSystem",
                "animateParticleSystem",
                "updateExisting",
                "createNew",
                "stopParticleSystem",
                "killParticle",
                "spawnParticle",
            ]) {
                calls.set(
                    callee,
                    (args) => `${snakeCase(callee)}(${args.join(", ")})`,
                );
            }
            const parameters: PinnedFunctionParameter[] = [
                {
                    pinned: first.name.text,
                    kind: "record",
                    cpp: "state",
                    annotation,
                    specialized: true,
                    binding: memberBindings.get(first.name.text)!,
                },
                ...extra.map(([pinned, spelled]): PinnedFunctionParameter => ({
                    pinned,
                    kind: "number",
                    cpp: spelled,
                })),
            ];
            memberBindings.delete(first.name.text);
            const parts = lowerPinnedFunctionParts(
                this.context,
                module,
                name,
                parameters,
                {
                    cppName: cpp,
                    returns,
                    calls,

                    memberBindings,
                    leadingParameters: ["State& state"],
                    indexedCall,
                },
            );
            this.prototypes.push(`${parts.declaration};`);
            lowered.push(
                `// ${parts.provenance}\n${parts.declaration} {\n${parts.body}\n}`,
            );
        };
        if (!this.snapshot)
            lowerPinned(
                bufferModule,
                "spawnParticle",
                "spawn_particle",
                [],
                "double",
            );
        lowered.push(this.killParticleCpp());
        this.prototypes.push("void kill_particle(State& state, double i);");
        lowerPinned(
            systemModule,
            "beginParticleSystem",
            "begin_particle_system",
            [],
            "void",
        );
        lowerPinned(
            systemModule,
            "startParticleSystem",
            "start_particle_system",
            [],
            "void",
        );
        lowerPinned(
            systemModule,
            "stopParticleSystem",
            "stop_particle_system",
            [],
            "void",
        );
        lowerPinned(
            systemModule,
            "updateExisting",
            "update_existing",
            [["scaledUpdateSpeed", "scaled_update_speed"]],
            "void",
        );
        if (this.snapshot) {
            this.prototypes.push("void create_new(State&, double count);");
            lowered.push(`void create_new(State&, double count) {
    if (count > 0) throw std::runtime_error("A particle warm-up continuation cannot resume emission.");
}`);
        } else {
            lowerPinned(
                systemModule,
                "createNew",
                "create_new",
                [["count", "count"]],
                "void",
            );
        }
        lowerPinned(
            systemModule,
            "animateParticleSystem",
            "animate_particle_system",
            [["scaledRatio", "scaled_ratio"]],
            "void",
        );
        return lowered.join("\n\n");
    }

    /**
     * `killParticle`: swap-remove across every column. The pin loops over
     * `buffer._all`, a list of typed arrays of three element widths, which
     * has no single native storage; the loop is unrolled over the columns
     * `createParticleBuffer` lists in `_all`. Each iteration's body and the
     * surrounding lifetime/control flow use the ordinary numeric lowerer.
     */
    private killParticleCpp(): string {
        const { file, declaration } = this.context.functionDeclaration(
            bufferModule,
            "killParticle",
        );
        const bindings = new Map<string, PinnedBinding>([
            ["i", { cpp: "i", type: "scalar" }],
        ]);
        const calls = pinnedCalls();
        this.recordBindings(bindings, calls, "buffer", "buffer");
        let column: ColumnSpec | undefined;
        const body = lowerPinnedBody(file, declaration.body!.statements, {
            bindings,
            calls,
            statement: (statement, lowerer, indent) => {
                if (ts.isVariableStatement(statement)) {
                    const [local] = statement.declarationList.declarations;
                    if (
                        statement.declarationList.declarations.length === 1 &&
                        local?.initializer &&
                        ts.isIdentifier(local.name)
                    ) {
                        if (
                            this.context.expressionMatchesShape(
                                local.initializer,
                                "buffer._all",
                            )
                        ) {
                            this.context.assertStatementShapes(
                                declaration,
                                [statement],
                                "const all = buffer._all;",
                                "Particle column list",
                            );
                            return [];
                        }
                        if (
                            column &&
                            this.context.expressionMatchesShape(
                                local.initializer,
                                "all[c]",
                            )
                        ) {
                            lowerer.bindLocal(
                                local.name,
                                this.columnBinding(column),
                            );
                            return [];
                        }
                    }
                }
                if (!ts.isForStatement(statement)) return undefined;
                if (
                    !statement.initializer ||
                    !ts.isVariableDeclarationList(statement.initializer) ||
                    !statement.condition ||
                    !statement.incrementor
                )
                    this.context.contractError(
                        statement,
                        "Expected a particle column loop.",
                    );
                const [cursor] = statement.initializer.declarations;
                if (
                    statement.initializer.declarations.length !== 1 ||
                    !cursor ||
                    !ts.isIdentifier(cursor.name) ||
                    cursor.name.text !== "c" ||
                    !cursor.initializer ||
                    variableKind(statement.initializer) !== "let"
                )
                    this.context.contractError(
                        statement,
                        "Expected one mutable particle column cursor.",
                    );
                this.context.assertExpressionShape(
                    cursor.initializer,
                    "0",
                    "Particle column cursor",
                );
                this.context.assertExpressionShape(
                    statement.condition,
                    "c < all.length",
                    "Particle column bound",
                );
                this.context.assertExpressionShape(
                    statement.incrementor,
                    "c++",
                    "Particle column step",
                );
                if (
                    this.context.hasNode(
                        statement.statement,
                        (node) =>
                            ts.isBreakStatement(node) ||
                            ts.isContinueStatement(node),
                    )
                )
                    this.context.contractError(
                        statement,
                        "Particle column expansion cannot transfer loop control.",
                    );
                return this.columns.flatMap((current, index) => {
                    column = current;
                    lowerer.bindPorts(
                        [
                            [
                                "c",
                                {
                                    cpp: String(index),
                                    type: "scalar",
                                    staticNumber: index,
                                },
                            ],
                        ],
                        statement.statement,
                    );
                    try {
                        return lowerer.statement(statement.statement, indent);
                    } finally {
                        column = undefined;
                    }
                });
            },
        });
        return (
            `// ${this.context.provenance(bufferModule, "killParticle")}\n` +
            "void kill_particle(State& state, double i) {\n" +
            `${body}\n` +
            "}"
        );
    }

    // ── Emission ──────────────────────────────────────────────────────────

    private emit(simulation: string): string {
        const facts = this.facts;
        const scalarMembers: string[] = [];
        for (const [field, value] of this.systemFields) {
            const initial = this.systemInit.get(field) ?? value;
            scalarMembers.push(
                typeof initial === "boolean"
                    ? `    bool ${snakeCase(field)} = ${initial ? "true" : "false"};`
                    : `    double ${snakeCase(field)} = ${doubleLiteral(initial)};`,
            );
        }
        for (const field of OPTIONAL_STATE_NAMES) {
            scalarMembers.push(`    bool ${snakeCase(field)} = false;`);
        }
        const steps = this.steps.map((closure) => `&${closure.cpp!}`);
        // A scratch record or cell declared in an evaluator's build reaches
        // the state only when a residual body reads or writes it: the
        // arms a shape test pruned still named theirs, and the translator
        // never emitted them.
        const emitted = `${this.functions.join("\n")}\n${simulation}`;
        const members = [...this.members].filter(([cpp]) =>
            emitted.includes(`state.${cpp}`),
        );
        const emitterUsed = emitted.includes("state.emitter");
        return `namespace ${this.namespace} {

/**
 * createParticleBuffer + createParticleSystem for one live system: the
 * pin's columns at the pin's widths, its scalar settings as the graph's
 * SystemBlock left them, and the scratch and lock state its block closures
 * captured.
 */
struct State {
${this.columns
    .map(
        (column) =>
            `    ${COLUMN_STORAGE[column.element].vector} ${column.cpp};`,
    )
    .join("\n")}
    double capacity;
    double alive = 0.0;
    double next_id = 0.0;
${scalarMembers.join("\n")}${
            emitterUsed
                ? `\n    Vec3d emitter{${facts.emitter
                      .map((component) => doubleLiteral(component))
                      .join(", ")}};`
                : ""
        }
${
    this.provider
        ? `    std::array<float, 16> emitter_world_matrix{};
    std::array<float, 16> next_emitter_matrix{};
    bbl::js::Callback<std::array<float, 16>()> emitter_provider;`
        : ""
}
${members.map(([, declaration]) => `    ${declaration}`).join("\n")}

    explicit State(std::size_t capacity_)
        : ${this.columns
            .map(
                (column) =>
                    `${column.cpp}(capacity_, ${COLUMN_STORAGE[column.element].zero})`,
            )
            .join(",\n          ")},
          capacity(static_cast<double>(capacity_)) {}
};

${
    this.provider || !emitted.includes("emitter_world_matrix")
        ? ""
        : `// The emitter world matrix the build composed (createTranslationMat4 of the
// emitter option), as the executed pin reported it.
const std::array<float, 16> emitter_world_matrix = {
    ${facts.emitterWorldMatrix.map((value) => floatLiteral(value)).join(", ")}};`
}

${this.prototypes.join("\n")}

// The update steps in graph order, which is the order the evaluators
// pushed them.
const std::array<void (*)(State&, double), ${steps.length}> update_steps = {${
            steps.length === 0 ? "" : `\n    ${steps.join(",\n    ")}`
        }};

${this.functions.join("\n\n")}

${simulation}

${
    this.snapshot
        ? this.snapshotState(this.snapshot)
        : lazyStaticAccessor({
              name: "state",
              type: "State",
              initializer: `State(${this.capacity}u)`,
              storage: "static",
          })
}

} // namespace ${this.namespace}`;
    }

    private snapshotState(snapshot: NodeParticleSnapshot): string {
        const assignments = this.columns.map((column) => {
            const values = snapshot.columns[column.name];
            if (!values || values.length !== this.capacity) {
                throw new Error(
                    `Particle warm-up is missing column '${column.name}'.`,
                );
            }
            const literal =
                column.element === "f32" ? floatLiteral : doubleLiteral;
            const table = cppArrayDeclaration(
                `initial_${column.cpp}`,
                CPP_ELEMENT[column.element],
                values,
                (value) =>
                    column.element === "u32" || column.element === "u8"
                        ? `${value}u`
                        : literal(value),
            );
            return [
                ...table.lines.map((line) => `    ${line}`),
                `    value.${column.cpp} = ${table.expression};`,
            ].join("\n");
        });
        for (const [name, initial] of this.systemFields) {
            const value = snapshot.scalars[name];
            if (typeof value !== typeof initial) {
                throw new Error(
                    `Particle warm-up is missing scalar '${name}'.`,
                );
            }
            assignments.push(
                `    value.${snakeCase(name)} = ${typeof value === "boolean" ? value : doubleLiteral(value!)};`,
            );
        }
        for (const field of OPTIONAL_STATE_NAMES) {
            if (typeof snapshot.scalars[field] === "boolean") {
                assignments.push(
                    `    value.${snakeCase(field)} = ${snapshot.scalars[field]};`,
                );
            }
        }
        const accessors = this.columns.map((column) => {
            const cast = `bbl::js::numeric_store_value<${CPP_ELEMENT[column.element]}>(value)`;
            return {
                read: `    if (name == "${column.name}") return static_cast<double>(state.${column.cpp}[index]);`,
                write: `    if (name == "${column.name}") { state.${column.cpp}[index] = ${cast}; return; }`,
            };
        });
        return `State& snapshot_state() {
    static State state = [] {
    State value(${this.capacity}u);
    value.alive = ${doubleLiteral(snapshot.alive)};
    value.next_id = ${doubleLiteral(snapshot.nextId)};
${assignments.join("\n")}
    return value;
    }();
    return state;
}

double read_column(std::string_view name, std::size_t index) {
    const State& state = snapshot_state();
${accessors.map((entry) => entry.read).join("\n")}
    throw std::runtime_error("Unknown particle column.");
}
void write_column(std::string_view name, std::size_t index, double value) {
    State& state = snapshot_state();
${accessors.map((entry) => entry.write).join("\n")}
    throw std::runtime_error("Unknown particle column.");
}
double alive() { return snapshot_state().alive; }
void animate(double ratio) { animate_particle_system(snapshot_state(), ratio); }
void start() { start_particle_system(snapshot_state()); }
ParticleRenderColumns render_columns() {
    const State& state = snapshot_state();
    return ${particleRenderColumnsCpp("state")};
}`;
    }
}

/**
 * The live lowering's entry point: one system at a time, plus the pinned
 * shapes and shared functions every lowered system reads.
 */
export class NodeParticleLiveLowerer {
    private readonly shared = new Map<string, string>();
    private readonly functions = new Map<string, PinnedFunction>();
    private readonly registries = new Map<
        string,
        Map<string, { module: string; exportName: string }>
    >();
    private columns?: ColumnSpec[];
    private systemFields?: Map<string, number | boolean>;
    private systemRecords?: Map<
        string,
        { type: RecordShapeType; initial: number[] }
    >;
    private walkAsserted = false;

    public constructor(private readonly context: LoweringContext) {}

    public lowerSystem(
        graph: LiveGraph,
        facts: LiveSystemFacts,
        provider = false,
        snapshot?: NodeParticleSnapshot,
    ): LoweredLiveSystem {
        if (!this.walkAsserted) {
            this.assertBuildWalk();
            this.walkAsserted = true;
        }
        const namespace = `npe_${facts.set}_${facts.system}`;
        if (provider && !this.shared.has("emitter_provider")) {
            this.shared.set(
                "emitter_provider",
                lowerNodeParticleProviderShared(this.context),
            );
        }
        const defaults = this.systemDefaults();
        const lowering = new SystemLowering(
            this.context,
            this,
            graph,
            facts,
            [...this.bufferColumns()],
            defaults.fields,
            defaults.records,
            namespace,
            provider,
            snapshot,
        );
        return { namespace, source: lowering.lower() };
    }

    /**
     * The shared pinned functions the lowered systems reached, plus the two
     * positional records the runtime does not declare, emitted once ahead
     * of every system.
     */
    public sharedSource(): string {
        return [...this.shared.values()].join("\n\n");
    }

    /** A pinned function declaration, resolved once per module and name. */
    public pinnedFunction(module: string, name: string): PinnedFunction {
        const key = `${module}#${name}`;
        let fn = this.functions.get(key);
        if (!fn) {
            const { declaration, file } = this.context.functionDeclaration(
                module,
                name,
            );
            fn = { declaration, file, module };
            this.functions.set(key, fn);
        }
        return fn;
    }

    /**
     * Which evaluator the pin selects for a block, read off the manifest
     * tables (`NPE_BLOCKS` and `NPE_EXTRA_BLOCKS`) once. Every manifest entry
     * loads a module exporting `npeBlock`.
     */
    public evaluatorFor(block: LiveGraphBlock): {
        module: string;
        exportName: string;
    } {
        const evaluator =
            this.manifestEntries(manifestModule, "NPE_BLOCKS").get(
                block.className,
            ) ??
            this.manifestEntries(extraManifestModule, "NPE_EXTRA_BLOCKS").get(
                block.className,
            );
        if (!evaluator) {
            throw new Error(
                `The live node-particle lowering does not cover the block class ` +
                    `'${block.className}' (block ${block.id}).`,
            );
        }
        return evaluator;
    }

    private manifestEntries(
        module: string,
        tableName: string,
    ): Map<string, { module: string; exportName: string }> {
        const key = `${module}#${tableName}`;
        const cached = this.registries.get(key);
        if (cached) return cached;
        const file = this.context.sourceFile(module);
        const table = this.context.moduleScopeConstant(file, tableName);
        if (!table || !ts.isObjectLiteralExpression(table)) {
            this.context.contractError(
                file,
                `Expected '${tableName}' to be an object literal table.`,
            );
        }
        const entries = new Map<
            string,
            { module: string; exportName: string }
        >();
        for (const property of table.properties) {
            if (!ts.isPropertyAssignment(property)) {
                this.context.contractError(
                    property,
                    `Expected '${tableName}' property assignment.`,
                );
            }
            const name = declaredKey(property.name);
            if (name === "__proto__") continue;
            const value = this.context.unwrapExpression(property.initializer);
            const specifier =
                ts.isArrowFunction(value) && !ts.isBlock(value.body)
                    ? this.context.dynamicImportSpecifier(value.body)
                    : undefined;
            if (!specifier) {
                this.context.contractError(
                    property,
                    `Manifest entry '${name}' is not a dynamic import.`,
                );
            }
            entries.set(name, {
                module: this.context.resolveImport(module, specifier),
                exportName: "npeBlock",
            });
        }
        this.registries.set(key, entries);
        return entries;
    }

    /**
     * The pin's `buildNodeParticleSet` and `loadNpeBlock` as this module
     * restates them: the reachability preload, the walk (particle inputs
     * first, then the rest), the manifest lookup, and the build context's
     * `input`, `isConnected`, `isInt` and `setOutput`.
     */
    private assertBuildWalk(): void {
        const { declaration: loader } = this.context.functionDeclaration(
            manifestModule,
            "loadNpeBlock",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(loader, "load"),
            'NPE_BLOCKS[className] ?? (await import("./npe-manifest-extra.js")).NPE_EXTRA_BLOCKS[className]',
            "loadNpeBlock manifest dispatch",
        );
        this.context.expectShapeCount(
            loader,
            "(await load()).npeBlock",
            "loadNpeBlock export name",
        );
        const { declaration: preload } = this.context.functionDeclaration(
            buildModule,
            "loadReachableBlocks",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(preload, "pending"),
            "[...graph.systemBlockIds]",
            "loadReachableBlocks initial queue",
        );
        this.context.expectShapeCount(
            preload,
            "graph.blocks.get(blockId)",
            "loadReachableBlocks block lookup",
        );
        this.context.expectShapeCount(
            preload,
            "pending.push(input.targetBlockId)",
            "loadReachableBlocks input enqueue",
        );
        const { declaration } = this.context.functionDeclaration(
            buildModule,
            "buildNodeParticleSet",
        );
        const guards = this.context
            .findNodes(declaration, ts.isForOfStatement)
            .map((loop) => {
                const body = ts.isBlock(loop.statement)
                    ? loop.statement.statements.length === 1
                        ? loop.statement.statements[0]
                        : undefined
                    : loop.statement;
                return body && ts.isIfStatement(body)
                    ? body.expression
                    : undefined;
            });
        const expected = [
            'input.name === "particle" && isInputConnected(input)',
            'input.name !== "particle" && isInputConnected(input)',
        ];
        if (
            !expected.every((shape) =>
                guards.some(
                    (guard) =>
                        guard !== undefined &&
                        this.context.expressionMatchesShape(guard, shape),
                ),
            )
        ) {
            this.context.contractError(
                declaration,
                "buildNodeParticleSet no longer recurses the particle " +
                    "inputs first and the other connected inputs second.",
            );
        }
        const ctx = this.context.variableInitializer(declaration, "ctx");
        if (!ts.isObjectLiteralExpression(ctx)) {
            this.context.contractError(ctx, "buildNodeParticleSet ctx");
        }
        const method = (name: string): ts.MethodDeclaration => {
            const found = ctx.properties.find(
                (property): property is ts.MethodDeclaration =>
                    ts.isMethodDeclaration(property) &&
                    ts.isIdentifier(property.name) &&
                    property.name.text === name,
            );
            if (!found?.body) this.context.contractError(ctx, `ctx.${name}`);
            return found;
        };
        const input = method("input");
        this.context.assertStatementInventory(
            input,
            input.body!.statements,
            "ctx.input",
            "the live lowering restates a body",
            [
                "variable statement",
                "if statement",
                "if statement",
                "return statement",
            ],
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(input, "input"),
            "block.inputs.find((i) => i.name === name)",
            "ctx.input lookup",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(input, "source"),
            "`${input.targetBlockId}:${input.targetConnectionName}`",
            "ctx.input connection key",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(input, "getter"),
            "outputs.get(source)",
            "ctx.input getter lookup",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(input, "literal"),
            "parseInputLiteral(input)",
            "ctx.input literal",
        );
        const returned =
            input.body!.statements[input.body!.statements.length - 1];
        if (
            !returned ||
            !ts.isReturnStatement(returned) ||
            !returned.expression ||
            !this.context.expressionMatchesShape(
                returned.expression,
                "fallback ?? (() => null as unknown as NpeValue)",
            )
        ) {
            this.context.contractError(input, "ctx.input fallback");
        }
        this.context.expectShapeCount(
            method("setOutput"),
            "outputs.set(`${blockId}:${name}`, getter)",
            "ctx.setOutput key",
        );
        this.context.expectShapeCount(
            method("isInt"),
            "intOutputs.has(`${input.targetBlockId}:${input.targetConnectionName}`)",
            "ctx.isInt key",
        );
    }

    /**
     * One pinned function over numbers, matrices and out-records, lowered
     * whole through `lowerPinnedFunction` the first time any system reaches
     * it. Returns the C++ name.
     */
    public sharedFunction(fn: PinnedFunction): string {
        const name = fn.declaration.name!.text;
        const cpp = `npe_${snakeCase(name)}`;
        if (this.shared.has(cpp)) return cpp;
        const parameters: PinnedFunctionParameter[] =
            fn.declaration.parameters.map((parameter) => {
                const pinned = soleBindingName(parameter.name);
                const annotation = parameter.type;
                if (sameSource(annotation, "number")) {
                    return { pinned, kind: "number", cpp: snakeCase(pinned) };
                }
                if (
                    sameSource(annotation, "Mat4") ||
                    sameSource(annotation, "Mat4 | Float32Array | Float64Array")
                ) {
                    return {
                        pinned,
                        kind: "mat4Const",
                        cpp: snakeCase(pinned),
                        annotation: sameSource(annotation, "Mat4")
                            ? "Mat4"
                            : "Mat4 | Float32Array | Float64Array",
                    };
                }
                const record = annotation && recordTypeOfAnnotation(annotation);
                if (record) {
                    return {
                        pinned,
                        kind: "record",
                        cpp: snakeCase(pinned),
                        annotation: RECORD_SHAPES.get(record)!.annotation,
                        cppType: RECORD_SHAPES.get(record)!.storage,
                        mutableRecord: true,
                        binding: { cpp: snakeCase(pinned), type: record },
                    };
                }
                return this.context.contractError(
                    parameter,
                    `The live node-particle lowering has no binding for a '${annotation?.getText(fn.file) ?? "untyped"}' parameter.`,
                );
            });
        this.shared.set(
            cpp,
            lowerPinnedFunction(this.context, fn.module, name, parameters, {
                cppName: cpp,
                returns: sameSource(fn.declaration.type, "void")
                    ? "void"
                    : "double",
                calls: pinnedCalls(),
            }),
        );
        return cpp;
    }

    /**
     * The buffer's columns, read off `createParticleBuffer`: one typed
     * array per `const <name> = new <Ctor>(capacity)`, in the order the
     * returned `_all` list names them, which is the order swap-remove copies.
     */
    private bufferColumns(): ColumnSpec[] {
        if (this.columns) return this.columns;
        const { declaration } = this.context.functionDeclaration(
            bufferModule,
            "createParticleBuffer",
        );
        const declared = new Map<string, ColumnSpec["element"]>();
        for (const statement of declaration.body!.statements) {
            if (!ts.isVariableStatement(statement)) continue;
            for (const column of statement.declarationList.declarations) {
                const initializer = column.initializer
                    ? this.context.unwrapExpression(column.initializer)
                    : undefined;
                if (
                    !ts.isIdentifier(column.name) ||
                    !initializer ||
                    !ts.isNewExpression(initializer) ||
                    !ts.isIdentifier(initializer.expression) ||
                    initializer.arguments?.length !== 1 ||
                    !sameSource(initializer.arguments[0], "capacity")
                ) {
                    this.context.contractError(
                        column,
                        "createParticleBuffer column",
                    );
                }
                const element = COLUMN_CONSTRUCTORS.get(
                    initializer.expression.text,
                );
                if (!element) {
                    this.context.contractError(
                        initializer,
                        `createParticleBuffer column '${column.name.text}' has a width this port does not store.`,
                    );
                }
                declared.set(column.name.text, element);
            }
        }
        const returned = this.context.returnObject(declaration);
        const all = this.context.propertyInitializer(returned, "_all");
        if (!ts.isArrayLiteralExpression(all)) {
            this.context.contractError(all, "createParticleBuffer _all");
        }
        this.columns = all.elements.map((element) => {
            const name = propertyPath(element)?.join(".") ?? "";
            const width = declared.get(name);
            if (!width) {
                this.context.contractError(
                    element,
                    `_all names an undeclared column '${name}'.`,
                );
            }
            return { name, element: width, cpp: snakeCase(name) };
        });
        if (this.columns.length !== declared.size) {
            this.context.contractError(
                all,
                "createParticleBuffer _all omits a declared column.",
            );
        }
        return this.columns;
    }

    /**
     * `createParticleSystem`'s scalar and boolean defaults, off its own
     * returned literal. The buffer, the step list and the eight slots are
     * the structure the lowering itself emits -- the slots are asserted to
     * be exactly `SLOT_NAMES`, and the `ParticleSystem` interface's
     * optional members exactly `DISCOVERY_NAMES` then `HOOK_NAMES` --
     * everything else is a field.
     */
    private systemDefaults(): {
        fields: Map<string, number | boolean>;
        records: Map<string, { type: RecordShapeType; initial: number[] }>;
    } {
        if (this.systemFields && this.systemRecords) {
            return { fields: this.systemFields, records: this.systemRecords };
        }
        const { file, declaration } = this.context.functionDeclaration(
            systemModule,
            "createParticleSystem",
        );
        const returned = this.context.returnObject(declaration);
        const fields = new Map<string, number | boolean>();
        const records = new Map<
            string,
            { type: RecordShapeType; initial: number[] }
        >();
        const slots: string[] = [];
        for (const property of returned.properties) {
            if (
                !ts.isPropertyAssignment(property) ||
                !ts.isIdentifier(property.name)
            ) {
                this.context.contractError(
                    property,
                    "createParticleSystem field",
                );
            }
            const name = property.name.text;
            const initializer = this.context.unwrapExpression(
                property.initializer,
            );
            if (name === "buffer") continue;
            if (name === "updateSteps") {
                if (
                    !ts.isArrayLiteralExpression(initializer) ||
                    initializer.elements.length !== 0
                ) {
                    this.context.contractError(
                        initializer,
                        "createParticleSystem updateSteps",
                    );
                }
                continue;
            }
            if (name === "_creationOrder") {
                this.context.assertExpressionShape(
                    initializer,
                    "_systemsCreated++",
                    "createParticleSystem _creationOrder",
                );
                continue;
            }
            if (initializer.kind === ts.SyntaxKind.NullKeyword) {
                if (name !== "texture") slots.push(name);
                continue;
            }
            if (ts.isObjectLiteralExpression(initializer)) {
                const names: string[] = [];
                const initial: number[] = [];
                for (const entry of initializer.properties) {
                    if (
                        !ts.isPropertyAssignment(entry) ||
                        !ts.isIdentifier(entry.name)
                    ) {
                        this.context.contractError(
                            entry,
                            `createParticleSystem record field '${name}'`,
                        );
                    }
                    names.push(entry.name.text);
                    initial.push(
                        this.context.numericValue(entry.initializer, file),
                    );
                }
                const type = recordTypeOfMembers(names);
                if (!type) {
                    this.context.contractError(
                        initializer,
                        `createParticleSystem record '${name}' has unsupported shape {${names.join(", ")}}.`,
                    );
                }
                records.set(name, { type, initial });
                continue;
            }
            if (initializer.kind === ts.SyntaxKind.TrueKeyword)
                fields.set(name, true);
            else if (initializer.kind === ts.SyntaxKind.FalseKeyword)
                fields.set(name, false);
            else fields.set(name, this.context.numericValue(initializer, file));
        }
        if (slots.join(",") !== SLOT_NAMES.join(",")) {
            this.context.contractError(
                returned,
                `createParticleSystem's null slots are [${slots.join(", ")}]; the live ` +
                    `lowering fills [${SLOT_NAMES.join(", ")}].`,
            );
        }
        const optional = this.context
            .interfaceDeclaration(systemModule, "ParticleSystem")
            .declaration.members.filter(
                (member): member is ts.PropertySignature =>
                    ts.isPropertySignature(member) &&
                    member.questionToken !== undefined,
            )
            .map((member) => declaredKey(member.name));
        const known = [
            ...DISCOVERY_NAMES,
            ...HOOK_NAMES,
            ...OPTIONAL_RENDER_NAMES,
            ...OPTIONAL_STATE_NAMES,
        ];
        if (optional.join(",") !== known.join(",")) {
            this.context.contractError(
                declaration,
                `ParticleSystem's optional members are [${optional.join(", ")}]; the ` +
                    `live lowering knows [${known.join(", ")}].`,
            );
        }
        this.systemFields = fields;
        this.systemRecords = records;
        return { fields, records };
    }
}
