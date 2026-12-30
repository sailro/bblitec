/**
 * Shared types and operand/argument/lane spelling helpers for engine emission
 * (`src/ir/emit-engine*.ts`).
 */
import ts from "typescript";
import { pinnedMatrix } from "../compiler/data-types.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import type { TaskTexture } from "../compiler/intrinsics/geometry-task-options.js";
import { helperDataRead } from "../compiler/properties.js";
import {
    lightKindFacts,
    lightKinds,
    type LightKind,
} from "../compiler/types.js";
import { holdsOnly, isNullable } from "../compiler/type-facts.js";
import { doubleCpp, doubleLiteral, floatLiteral } from "../cpp-literals.js";
import {
    GPU_ERROR_LISTENER,
    TYPED_ARRAY_ELEMENTS,
    typedArrayElementCpp,
    typedBagCpp,
    typedBagStoreCpp,
    VAT_HANDLE,
    type BagCallback,
    type EngineArgument,
    type EngineOperation,
    type SpelledField,
    type TypedArrayElement,
} from "../engine-operations.js";
import type { AuthoredSpelling } from "./emit-dom.js";
import type { MarkupQuerySpelling, StoreSpelling } from "./engine-dispatch.js";
import type {
    IrEngineCreation,
    PreparedCallEntry,
    PreparedSpellingEntry,
    TaskTarget,
} from "./engine-reach.js";
import {
    engineCallName,
    generationValue,
    heldValue,
    isGenerationRecord,
    numberLanes,
    objectFields,
    recordLanes,
    UNKNOWN_AT_GENERATION,
    unview,
    vectorLanes,
    type GenerationValue,
} from "./engine.js";
import type { EventProgram } from "./event-records.js";
import type { NativeCallbackSpec } from "./intrinsics.js";
import type {
    IrBinaryOperator,
    IrExpression,
    IrFunction,
    IrLogicalOperator,
} from "./model.js";
import { refuse } from "./refusal.js";

/**
 * Engine emission: how the IR's engine operations, engine object
 * properties and handles spell over the native runtime, through the
 * shared engine operations (`src/engine-operations.ts`) and the property
 * tables (`propertyRules`, the light assignments). The C++
 * emitter calls it through `EngineEmission` for an intrinsic of the
 * pinned package and for a property of a handle-held object.
 */
export interface EngineEmission {
    /** The native type of a handle representation (`bbl::MeshHandle`). */
    handleType(handle: EngineObjectKind): string;
    /**
     * A run-time store of a native node-particle set's program the engine
     * reach recorded: a system's scalar (`native-particle-scalar`), named
     * by its indices, or `Math.random`'s override (`random-override`);
     * undefined for another store.
     */
    nativeParticleStore(
        site: IrExpression,
        value: (operand?: IrExpression) => EngineOperand,
    ): string | undefined;
    /**
     * An engine operation's call, its operands spelled; undefined when
     * `name` (`createSphere`) is no engine operation the IR spells.
     */
    call(
        name: string,
        args: readonly EngineOperand[],
        node: ts.Node,
        expression: IrExpression,
        factoredInit?: string,
    ): EngineSpelled | undefined;
    /** Spells the shared post-creation statements of a factored prepared call (`target` the created handle variable). */
    factoredPostCreate(
        name: string,
        args: readonly EngineOperand[],
        node: ts.Node,
        expression: IrExpression,
        target: string,
    ): string | undefined;
    /**
     * `key in object` on a handle-held object, where the engine answers
     * it (a scene node's `thinInstances`); undefined for another key.
     */
    inTest(object: EngineOperand, key: string): string | undefined;
    /** A property read on a handle-held object, `site` the read. */
    read(
        object: EngineOperand,
        name: string,
        site: IrExpression,
    ): EngineSpelled;
    /**
     * A read the engine reach spelled whole (a live pure-2D bridge's
     * `system.buffer.alive`, a frozen buffer's count or column element,
     * `index` its element's index), its object never evaluated; undefined
     * for another read.
     */
    wholeRead(
        site: IrExpression,
        index?: () => EngineOperand,
    ): EngineSpelled | undefined;
    /**
     * A property store on a handle-held object (`site`, the store), as a
     * statement; a compound one (`+=`) applies `operator` to the property
     * first.
     */
    write(
        object: EngineOperand,
        name: string,
        value: EngineOperand,
        site: IrExpression,
        operator?: IrBinaryOperator | IrLogicalOperator,
    ): EngineSpelled;
    /**
     * `delete object.<name>` on a view of a handle-held object (a DOM
     * element's dataset entry), as a statement; undefined for another.
     */
    remove?(object: EngineOperand, name: string): string | undefined;
    /**
     * `object.<vector>.<component>` read on a handle-held object; undefined
     * where the vector is no lane of the object.
     */
    vectorComponentRead(
        object: EngineOperand,
        vector: string,
        component: string,
    ): EngineSpelled | undefined;
    /**
     * `object.<vector>.<component> = value` on a handle-held object
     * (`site`, the store), as statements; a compound one (`+=`) applies
     * `operator` to the component.
     */
    vectorComponentWrite(
        object: EngineOperand,
        vector: string,
        component: string,
        value: EngineOperand,
        site: IrExpression,
        operator?: IrBinaryOperator | IrLogicalOperator,
    ): readonly string[];
    /**
     * `object.<vector>.set(...)` on a handle-held object, as statements:
     * its arguments listed, or one array value spread (`set(...lanes)`),
     * read lane by lane.
     */
    vectorSet(
        object: EngineOperand,
        vector: string,
        args: readonly EngineOperand[] | { readonly spread: EngineOperand },
        node: ts.Node,
    ): readonly string[];
    /**
     * `object.<name>` on a handle-held object where it is a native colour
     * field of `kind` (`scene.clearColor`): its location; undefined for
     * another property.
     */
    colorField(
        object: EngineOperand,
        name: string,
        kind: "color3" | "color4",
    ): string | undefined;
    /**
     * The read `site` of a render texture the task `object` publishes
     * (`EngineReach.taskTextures`): its reference, for a slot taking it;
     * undefined for another read.
     */
    taskTexture(object: EngineOperand, site: IrExpression): string | undefined;
    /**
     * A render texture slot's value held in a dynamic place (`value`, a
     * record's field): its reference, a render target's own or a texture
     * a task publishes (`renderTextureValueCpp`).
     */
    heldTexture(value: string): string;
    /** The declarations the reach lowered for the call `setAttribute("style", known)`; undefined for another call. */
    styleAttribute(call: IrExpression): string | undefined;
    /** Whether the reach audited a style property call (`setProperty`). */
    auditedStyle?(call: IrExpression): boolean;
    /** The elements of known markup the query `call` finds (the reach's); undefined for another call. */
    markupQuery(call: IrExpression): MarkupQuerySpelling | undefined;
    /** The authored-markup alternatives for `insertAdjacentHTML`; undefined for another call. */
    authoredMarkup(call: IrExpression): AuthoredSpelling | undefined;
    selectorAlternatives(call: IrExpression): readonly string[] | undefined;
    /** The `fetch` call over the packaged files the reach registered, by the URL it selects with; undefined for another call. */
    packagedFetch(
        call: IrExpression,
    ): ((selected: string) => string) | undefined;
    /**
     * `object.<method>(...)` on a handle-held object yielding a value: a
     * GPU texture's whole view, a device's new sampler; undefined for
     * another method.
     */
    valueMethod(
        object: EngineOperand,
        method: string,
        args: readonly EngineOperand[],
        node: ts.Node,
    ): EngineSpelled | undefined;
    /** A `Texture2D` of GPU parts (`TEXTURE2D_PARTS`), each part by name. */
    partsTexture(
        part: (name: string) => EngineOperand,
        node: ts.Node,
    ): EngineSpelled;
    /** A `Texture2D` wrapping a `RenderTarget`'s color attachment (`retained_render_texture`). */
    renderTargetColorTexture(
        target: EngineOperand,
        node: ts.Node,
    ): EngineSpelled;
    /** `object.<method>(...)` on a handle-held object, as a statement. */
    method(
        object: EngineOperand,
        method: string,
        args: readonly EngineOperand[],
        node: ts.Node,
    ): string;
    /** `node.children.push(child)` on a mesh or a transform node's own list (`CHILD_PUSH`), as a statement. */
    childPush(node: EngineOperand, child: EngineOperand, site: ts.Node): string;
    /**
     * A frozen particle system's column the run writes (`site`, the store;
     * `particle-column`), as a statement; undefined for another store.
     */
    particleColumnWrite(
        site: IrExpression,
        value: () => EngineOperand,
    ): string | undefined;
}

/** An operand as emission holds it: its C++, its IR expression, its handle kind when it holds one. */
export interface EngineOperand {
    readonly cpp: string;
    readonly expression: IrExpression;
    readonly handle?: EngineObjectKind;
    /** Apply a shared stylesheet dispatcher to this local at the store site. */
    readonly applyStyleSheet?: (
        body: (element: string) => string,
        css: string,
    ) => string | undefined;
    /** An object literal operand's field, spelled when asked. */
    readonly field?: (name: string) => EngineOperand | undefined;
    /**
     * An object literal copying a value first (`{ ...run, defaultColor }`,
     * `copiedObjectFields`): the value it copies and its own fields, each
     * spelled when asked; never spelled whole.
     */
    readonly copied?: {
        readonly source: () => EngineOperand;
        readonly names: readonly string[];
        readonly field: (name: string) => EngineOperand | undefined;
    };
    /**
     * A record a local holds, no literal, every object of which literals of
     * one shape made (`recordShape`): its field names in that shape's order
     * and its fields read off it, which an options bag takes (`spelledField`).
     */
    readonly record?: {
        readonly names: readonly string[];
        readonly field: (name: string) => EngineOperand | undefined;
    };
    /**
     * A dictionary a local holds (`Record<string, T>`, no named property):
     * its value at a key, read at run time, which only a key the engine
     * reach knows set may ask (a node material's textures).
     */
    readonly entry?: (name: string) => EngineOperand | undefined;
    /** An array literal operand's elements, spelled when asked. */
    readonly elements?: () => readonly EngineOperand[];
    /** One non-spread element of an array literal operand (including arrays with spreads). */
    readonly elementAt?: (index: number) => EngineOperand | undefined;
    /**
     * The first `count` elements of an array-valued operand as native
     * doubles, the operand evaluated once; undefined when it is not
     * array-valued.
     */
    readonly lanes?: (
        count: number,
        check?: (size: string) => string,
    ) => readonly string[] | undefined;
    /** How many `lanes` an operand held as a native tuple has; undefined for another. */
    readonly tupleLength?: () => number | undefined;
    /** A native `bbl::js::Array<Handle>` matching `kind` (`SpelledField.handleList`), undefined otherwise. */
    readonly handleList?: (kind: EngineObjectKind) => string | undefined;
    /**
     * A typed-array operand as the native `js::TypedArray` of `element`
     * (`TYPED_ARRAY_ELEMENTS`), sharing the value's
     * buffer, checked at run time to be one (a TypeError naming `what`, the
     * operation); undefined when it is not held as a value.
     */
    readonly typedArray?: (
        element: TypedArrayElement,
        what: string,
    ) => string | undefined;
    /**
     * A typed-array operand the run may leave undefined, as storage holds
     * it natively: the `js::TypedArray` of `element`, or the optional one
     * whose none is undefined. Undefined for another form (a value, one
     * whose none is null, a union), which the run checks boxed.
     */
    readonly optionalTypedArray?: (
        element: TypedArrayElement,
    ) => string | undefined;
    /**
     * The operand's first `count` number lanes as a `bbl::js::Array<double>`,
     * the operand evaluated once; undefined when it is not held as a value.
     */
    readonly numberList?: (count: number) => string | undefined;
    /** The operand as a `bbl::ir::Value`, boxed from the form it is held in. */
    readonly boxed?: () => string;
    /**
     * An ArrayBuffer operand as the native `js::ArrayBuffer`, sharing its
     * bytes, checked at run time to be one (a TypeError naming `what`);
     * undefined when it is not held as a value.
     */
    readonly arrayBuffer?: (what: string) => string | undefined;
    /** The operand as a `std::string`, converted from the form it is held in (a string a value holds, checked). */
    readonly text?: () => string;
    /** The operand's ToString as a `std::string` (what a DOMString setter stores). */
    readonly stringified?: () => string;
    /** The operand as a `bool`, converted from the form it is held in (a boolean a value holds, checked). */
    readonly asBoolean?: () => string;
    /** A native colour field the operand reads (`scene.clearColor`), its location; undefined for another operand. */
    readonly color4?: () => string | undefined;
    /** A render texture the operand reads, its reference: one a task publishes (`EngineEmission.taskTexture`), or one a dynamic place holds (`EngineEmission.heldTexture`); undefined for another operand. */
    readonly renderTexture?: () => string | undefined;
    /** The operand as a `double`, converted from the form it is held in (a number a value holds, checked). */
    readonly asNumber?: () => string;
    /**
     * The operand as a `double` a spelling may read several times (an
     * option several fields default to): one whose read runs code is bound
     * once before the call; undefined where the call binds nothing.
     */
    readonly onceNumber?: () => string | undefined;
    /** A property read's engine object (`light.direction`'s light), spelled when asked; undefined for another operand. */
    readonly owner?: () => EngineOperand | undefined;
    /**
     * An options literal's conditional spread (`conditionalOptionLiteral`):
     * its test, and each arm, the literal with that arm's fields, read as a
     * record (`record`) or as a later spread's arms; never spelled whole.
     */
    readonly arms?: {
        readonly condition: EngineOperand;
        readonly then: EngineOperand;
        readonly otherwise: EngineOperand;
    };
    /**
     * An object's or an array's fields at run time (a name is a property,
     * a number an element), each ToNumber: an operand whose read runs code
     * (`hasEffects`) bound once before the call, or undefined where the
     * call binds nothing.
     */
    readonly numberFields?: (
        keys: readonly (string | number)[],
    ) => readonly string[] | undefined;
    /** `SpelledField.orAbsent`: a value its type admits undefined for. */
    readonly orAbsent?: SpelledField["orAbsent"];
    /** `SpelledField.readOnce`: a record held as a value. */
    readonly readOnce?: SpelledField["readOnce"];
    /**
     * The operand as the handle of `kind`, which the place it goes to
     * fixes: a value held dynamically unboxed, checked to be one (a
     * TypeError otherwise); refused where its form cannot hold one.
     */
    readonly asHandle?: (kind: EngineObjectKind) => string;
    /** A value held dynamically as the scene entity the run finds in it (`bbl::ir::SceneEntity`); none for another. */
    readonly asEntity?: () => string | undefined;
    /** As `asHandle`, undefined the handle that names none (`T | undefined`). */
    readonly asOptionalHandle?: (kind: EngineObjectKind) => string;
    /** Wraps a native closure operand (`heldClosure`) as a C++ callback without `bbl::ir::Function` boxing. */
    readonly nativeCallback?: (spec: NativeCallbackSpec) => string;
}

/**
 * What an engine operation, read or store yields: its C++ and its handle kind, if
 * it yields a handle; `value` where it yields a dynamic value (a realm
 * engine's start, a promise).
 */
export interface EngineSpelled {
    readonly cpp: string;
    /** Header required by this expression, not by the shared declarations. */
    readonly bodyHeader?: string;
    readonly handle?: EngineObjectKind;
    readonly optionalHandle?: {
        readonly handle: EngineObjectKind;
        readonly absent: "null" | "undefined";
    };
    /** The `handle`'s sentinel is null (`handleHoldsNull`), not the absence of the place taking it. */
    readonly holdsNull?: true;
    readonly value?: true;
    /** The JavaScript primitive a native field read yields, which emission converts to the held form. */
    readonly primitive?: "number" | "boolean" | "string";
    /**
     * A proven recursive fill's loop over `entities` (`mesh-walk-fill`): given
     * the target dynamic list's C++, returns the statement pushing the
     * container's packaged walk onto it.
     */
    readonly meshWalkFill?: (list: string, nativeMeshArray?: boolean) => string;
}

/** A native function definition: its prototype, then its lines. */
interface NativeDefinition {
    readonly prototype: string;
    readonly lines: readonly string[];
}

/**
 * The native functions a program's engine operations reached (a lowered
 * pinned helper), each lowered once and defined once at namespace scope,
 * whichever engine spelling reached it.
 */
export class NativeDefinitions {
    private readonly definitions = new Map<string, NativeDefinition>();

    /** Defines `name` by `lower` once; returns `name`. */
    define(name: string, lower: (name: string) => NativeDefinition): string {
        if (!this.definitions.has(name))
            this.definitions.set(name, lower(name));
        return name;
    }

    /** Their named definitions, in insertion order. */
    entries(): readonly [string, NativeDefinition][] {
        return [...this.definitions.entries()];
    }

    /** Their prototypes. */
    prototypes(): string[] {
        return [...this.definitions.values()].map(
            (definition) => definition.prototype,
        );
    }

    /** Their definitions. */
    bodies(): string[] {
        return [...this.definitions.values()].flatMap(
            (definition) => definition.lines,
        );
    }

    /** Their prototypes, then their definitions. */
    cpp(): string[] {
        return [...this.prototypes(), ...this.bodies()];
    }
}

/** What engine emission knows of the program: its window and the engine its operations run on. */
export interface EngineEmissionOptions {
    /** The window title, as a C++ string literal. */
    readonly title: string;
    readonly width: number;
    readonly height: number;
    /**
     * The C++ naming the program's engine (the local its `createEngine` result
     * is held in), or `undefined` when the program reaches only engineless
     * operations without `createEngine`.
     */
    readonly engine: string | undefined;
    /**
     * The spellings the engine reach prepared for `prepared` arguments
     * (`src/ir/engine-reach.ts`), by argument.
     */
    readonly prepared: ReadonlyMap<IrExpression, PreparedSpellingEntry>;
    /** The calls whose whole spelling the engine reach prepared, by call. */
    readonly preparedCalls: ReadonlyMap<IrExpression, PreparedCallEntry>;
    /**
     * What prepared calls return where their row does not say it
     * (`EngineReach.heldResults`): an engine object, or a JavaScript value
     * (a run-time load's promise).
     */
    readonly heldResults: ReadonlyMap<IrExpression, EngineObjectKind | "value">;
    /** The meshes the engine reach constructed out of run order, by call: the runtime profile each draws through. */
    readonly runtimeMeshes: ReadonlyMap<IrExpression, number>;
    /** What the engine reach recorded for a store, by the store (`EngineReach.storeSpellings`). */
    readonly storeSpellings: ReadonlyMap<IrExpression, StoreSpelling>;
    /** The render textures tasks publish, by the read (`EngineReach.taskTextures`). */
    readonly taskTextures: ReadonlyMap<IrExpression, TaskTexture>;
    /** The render targets tasks publish, by the read (`EngineReach.taskTargets`). */
    readonly taskTargets: ReadonlyMap<IrExpression, TaskTarget>;
    /** What `createEngine`'s options set of the native engine's creation (`EngineReach.engineCreation`). */
    readonly engineCreation: IrEngineCreation;
    /** Whether the engine's surface is a canvas element of its host page (`EngineReach.pageSurface`). */
    readonly pageSurface: boolean;
    /** The functions the engine reach walked as callbacks the engine calls; no other spells as one. */
    readonly callbacks: ReadonlySet<IrFunction>;
    /** The program's functions and classes, which a callback's parameter may be read in (`eventParameterUse`). */
    readonly program: EventProgram;
    /**
     * Whether the program is a realm application (`EngineFacts.realm`): its
     * engine is created on the window's canvas and started as a promise.
     */
    readonly realm: boolean;
    /**
     * Whether the program belongs to a worker application (`ir_worker.hpp`):
     * a canvas it holds as a value may be an OffscreenCanvas.
     */
    readonly workers: boolean;
    /** The program's native definitions, which its operations add to. */
    readonly native: NativeDefinitions;
    /**
     * The page's location as links read it: the document's URL
     * (`documentUrlCpp`), and a link's navigation (`linkNavigationInstallCpp`).
     */
    readonly location: {
        readonly documentUrl: string;
        readonly linkNavigation: (engine: string) => string;
    };
}

/**
 * A call of an engine object's native callback of no argument its helper
 * answers (a compute task's `record()`, `dispose()`): the callback as it
 * is at the call; undefined for another method.
 */
export function nativeCallbackCall(
    object: {
        readonly cpp: string;
        readonly handle?: EngineObjectKind | undefined;
    },
    method: string,
    args: readonly unknown[],
): string | undefined {
    const callback =
        object.handle && helperDataRead(object.handle, method, object.cpp, "");
    return callback?.dataType.kind === "function" && args.length === 0
        ? `${callback.cpp}();`
        : undefined;
}

/**
 * A VatHandle's method (`VAT_HANDLE`): its receiver, then its operands,
 * bound in order, then the writer over the mesh's VAT record (the reach
 * reached `setInstances`' feature).
 */
export function vatHandleMethodCpp(
    engine: string,
    handle: EngineOperand,
    method: string,
    args: readonly EngineOperand[],
    node: ts.Node,
): string {
    const number = (operand: EngineOperand): string =>
        spellDouble(operand, method);
    // The receiver and the operands each bound once, in order, around
    // the call `write` spells over their names.
    const call = (
        operands: readonly (string | undefined)[],
        write: (operand: (index: number) => string | undefined) => string,
    ): string =>
        `{ const auto vat_handle = ${handle.cpp}; ${operands
            .flatMap((cpp, index) =>
                cpp === undefined ? [] : [`const auto vat_${index} = ${cpp};`],
            )
            .join(" ")} ${write((index) =>
            operands[index] === undefined ? undefined : `vat_${index}`,
        )} }`;
    const [first, second] = args;
    if (method === "play" && first && args.length <= 2) {
        const fields = second && objectFields(second.expression);
        if (second && !fields)
            refuse(
                second.expression.node,
                "VatHandle.play takes its playback options as an object literal.",
            );
        for (const name of fields?.keys() ?? [])
            if (!(VAT_HANDLE.playOptions as readonly string[]).includes(name))
                refuse(
                    second!.expression.node,
                    VAT_HANDLE.playOptionRefusal(name),
                );
        const option = (name: string): string | undefined => {
            const field = second?.field?.(name);
            return field && number(field);
        };
        return call(
            [
                first.text?.() ??
                    refuse(node, "VatHandle.play's clip is a string here."),
                option("offset"),
                option("fps"),
            ],
            (operand) =>
                VAT_HANDLE.play(
                    engine,
                    "vat_handle",
                    operand(0)!,
                    operand(1),
                    operand(2),
                ),
        );
    }
    if (method === "update" && first && args.length === 1)
        return call([number(first)], (operand) =>
            VAT_HANDLE.update(engine, "vat_handle", operand(0)!),
        );
    if (method === "setInstances" && first && args.length === 1)
        return call(
            [
                first.typedArray?.("f32", "VatHandle.setInstances") ??
                    refuse(
                        node,
                        "VatHandle.setInstances takes the per-instance Float32Array the pin uploads to the params texture.",
                    ),
            ],
            (operand) =>
                VAT_HANDLE.setInstances(engine, "vat_handle", operand(0)!),
        );
    return refuse(
        node,
        (VAT_HANDLE.methods as readonly string[]).includes(method)
            ? `VatHandle.${method} takes other arguments here.`
            : VAT_HANDLE.refusal(method),
    );
}

/**
 * A program function the runtime calls with each of its `record`s, of C++
 * `type`, as the program's `value` of it.
 */
export function recordListenerCpp(
    listener: EngineOperand,
    type: string,
    value: (record: string) => string,
): string {
    const [name, callback] = listener.nativeCallback
        ? [
              "native_event_callback",
              listener.nativeCallback({
                  params: [{ type: "bbl::ir::Value", name: "event" }],
                  args: [{ cpp: "event", held: "value" }],
              }),
          ]
        : ["event_callback", listener.boxed?.() ?? listener.cpp];
    return `bbl::ir::${name}<${type}>(${callback}, [](const ${type}& record) { return ${value("record")}; })`;
}

/** `SpelledField.typedArrayProvider` of the operand. */
function typedArrayProviderCpp(
    provider: EngineOperand,
    element: TypedArrayElement,
): string {
    const cpp = typedArrayElementCpp(element);
    return provider.nativeCallback
        ? `bbl::js::Callback<bbl::js::TypedArray<${cpp}>()>(${provider.nativeCallback({ params: [], args: [], result: { kind: "typed", elementType: cpp } })})`
        : `bbl::ir::typed_array_callback<${cpp}>(${provider.boxed?.() ?? provider.cpp})`;
}

/** The engine's GPU device's `uncapturederror` listener, added or removed (`GPU_ERROR_LISTENER`). */
export function gpuErrorListenerCpp(
    device: EngineOperand,
    args: readonly EngineOperand[],
    removing: boolean,
    node: ts.Node,
): string {
    const [event, listener, options] = args;
    if (
        (args.length !== 2 && args.length !== 3) ||
        !event ||
        !listener ||
        generationValue(event.expression) !== GPU_ERROR_LISTENER.event
    )
        return refuse(node, GPU_ERROR_LISTENER.refusal);
    const value = (operand: EngineOperand): string =>
        operand.boxed?.() ?? operand.cpp;
    // A removal's options name the capture phase, which a device has not.
    return removing
        ? `${GPU_ERROR_LISTENER.removeCpp(device.cpp, value(listener))};`
        : `${GPU_ERROR_LISTENER.addCpp(
              device.cpp,
              [listener, ...(options ? [options] : [])].map(value),
          )};`;
}

/** A compound store's arithmetic operator; refuses another. */
export function arithmetic(
    operator: IrBinaryOperator | IrLogicalOperator,
    node: ts.Node,
): string {
    return operator === "+" ||
        operator === "-" ||
        operator === "*" ||
        operator === "/"
        ? operator
        : refuse(
              node,
              `A compound ${operator}= store to an engine property is not spelled yet.`,
          );
}

/** A boolean a record field stores: one generation knows, else the operand held as a boolean. */
export function recordBoolean(
    value: EngineOperand,
    name: string,
    node: ts.Node,
): string {
    const known = generationValue(value.expression);
    return typeof known === "boolean"
        ? String(known)
        : (value.asBoolean?.() ??
              refuse(
                  node,
                  `A ${name} value not held as a boolean is not spelled yet.`,
              ));
}

/** The light kind a light's static type names (`DirectionalLight`). */
export function lightKind(expression: IrExpression): LightKind | undefined {
    const names = expression.type.isIntersection()
        ? expression.type.types.map((t) => t.getSymbol()?.getName())
        : [expression.type.getSymbol()?.getName()];
    return lightKinds.find((kind) =>
        names.includes(lightKindFacts[kind].interfaceName),
    );
}

/**
 * A store to an optional native field: none (undefined) where generation
 * knows the value is undefined; a refusal where the run may leave it so;
 * else the value `spell` spells.
 */
export function optionalStored(
    value: EngineOperand,
    owner: string,
    name: string,
    node: ts.Node,
    spell: () => string,
): string | undefined {
    if (generationValue(value.expression) === undefined) return undefined;
    if (isNullable(value.expression.type))
        return refuse(
            node,
            `A ${owner}'s ${name} the run may leave undefined is not spelled yet.`,
        );
    return spell();
}

/** A number argument as a double (`spellArgument`'s `number` parameter). */
export function spellDouble(operand: EngineOperand, operation: string): string {
    return spellArgument(
        { kind: "number", precision: "double" },
        operand,
        operation,
    );
}

/** An argument in its parameter's native form. */
export function spellArgument(
    parameter: EngineArgument,
    operand: EngineOperand,
    operation: string,
): string {
    const node = operand.expression.node;
    switch (parameter.kind) {
        case "surface":
            return parameter.proxied
                ? (operand.boxed?.() ??
                      refuse(
                          node,
                          `${operation}'s canvas is held as a value here.`,
                      ))
                : "";
        case "handle": {
            // The parameter fixes the handle's kind: one the program holds
            // boxed (a nullable engine object, a value typed `any`) is
            // unboxed to it, checked. A scene's operations take it by
            // reference: one a call returns here is a temporary, alive to
            // the end of the statement, as an lvalue (`as_lvalue`).
            if (operand.handle !== undefined)
                return parameter.handle === "scene" &&
                    unview(operand.expression).kind === "call"
                    ? `bbl::ir::as_lvalue(${operand.cpp})`
                    : operand.cpp;
            // A boxed engine unboxes to its stored engine, which an
            // operation takes as the engine it names.
            const unboxed =
                (parameter.entity ? operand.asEntity?.() : undefined) ??
                operand.asHandle?.(parameter.handle) ??
                refuse(
                    node,
                    `${operation}'s ${parameter.handle} is held as a dynamic value here, not as its handle.`,
                );
            return parameter.handle === "engine" ? `(*${unboxed})` : unboxed;
        }
        case "number": {
            const value = generationValue(operand.expression);
            // A value generation knows; NaN and the infinities spelled as
            // the limits they are.
            if (typeof value === "number")
                return parameter.precision === "double"
                    ? doubleCpp(value)
                    : Number.isFinite(value)
                      ? floatLiteral(value)
                      : `static_cast<float>(${doubleCpp(value)})`;
            const number = operand.asNumber?.() ?? operand.cpp;
            return parameter.precision === "float"
                ? `static_cast<float>(${number})`
                : number;
        }
        case "color4": {
            if (operand.arms) {
                const spellColor4Arm = (
                    arm: EngineOperand,
                ): string | undefined => {
                    if (arm.arms) {
                        const thenCpp = spellColor4Arm(arm.arms.then);
                        const elseCpp = spellColor4Arm(arm.arms.otherwise);
                        if (thenCpp && elseCpp)
                            return `(${arm.arms.condition.asBoolean?.() ?? arm.arms.condition.cpp} ? ${thenCpp} : ${elseCpp})`;
                        return undefined;
                    }
                    const armLanes = colorLanes(
                        generationValue(arm.expression),
                    );
                    if (armLanes)
                        return `bbl::Color4{${armLanes.map(floatLiteral).join(", ")}}`;
                    if (arm.record && arm.record.names.join() === "r,g,b,a") {
                        const fs = arm.record.names.map((n) =>
                            arm.record!.field(n),
                        );
                        if (fs.every((f) => f !== undefined))
                            return `bbl::Color4{${fs.map((f) => `static_cast<float>(${f.asNumber?.() ?? f.cpp})`).join(", ")}}`;
                    }
                    return undefined;
                };
                const armResult = spellColor4Arm(operand);
                if (armResult) return armResult;
            }
            const lanes = colorLanes(generationValue(operand.expression));
            if (lanes)
                return `bbl::Color4{${lanes.map(floatLiteral).join(", ")}}`;
            // An `{ r, g, b, a }` literal or native struct whose lanes the run computes,
            // each read once, in its source order; else a runtime colour object.
            const names = [...(objectFields(operand.expression)?.keys() ?? [])];
            const fields = names.map((name) => operand.field?.(name));
            if (names.join() === "r,g,b,a" && !fields.some((field) => !field))
                return `bbl::Color4{${fields
                    .map(
                        (field) =>
                            `static_cast<float>(${field!.asNumber?.() ?? field!.cpp})`,
                    )
                    .join(", ")}}`;
            if (operand.record) {
                const recordFields = ["r", "g", "b", "a"].map((name) =>
                    operand.record!.field(name),
                );
                if (recordFields.every((field) => field !== undefined))
                    return `bbl::Color4{${recordFields
                        .map(
                            (field) =>
                                `static_cast<float>(${field.asNumber?.() ?? field.cpp})`,
                        )
                        .join(", ")}}`;
            }
            if (operand.boxed) return `bbl::ir::color4_of(${operand.boxed()})`;
            return refuse(
                node,
                `${operation} takes an { r, g, b, a } colour generation knows, or a literal of those four in that order, here.`,
            );
        }
        case "vec2":
        case "vec3":
        case "color3": {
            const float =
                parameter.kind === "vec2" || parameter.precision !== "double";
            const type =
                parameter.kind === "color3"
                    ? float
                        ? "bbl::Color3"
                        : "bbl::Color3d"
                    : parameter.kind === "vec2"
                      ? "bbl::Vec2"
                      : float
                        ? "bbl::Vec3"
                        : "bbl::Vec3d";
            const count = parameter.kind === "vec2" ? 2 : 3;
            // The lanes generation knows, else the operand's at run time.
            const value = generationValue(operand.expression);
            const known =
                count === 2
                    ? value === UNKNOWN_AT_GENERATION
                        ? undefined
                        : vectorLanes2(value)
                    : vectorLanes(value);
            const lanes =
                known?.map((lane) =>
                    float ? floatLiteral(lane) : doubleLiteral(lane),
                ) ??
                runtimeLanes(
                    operand,
                    count,
                    ["x", "y", "z"].slice(0, count),
                    operation,
                )?.map((lane) =>
                    float ? `static_cast<float>(${lane})` : lane,
                );
            if (!lanes)
                return refuse(
                    node,
                    `${operation} takes a ${count === 2 ? "two" : "three"}-lane value: one generation knows, a literal, or one whose type proves its lanes.`,
                );
            return `${type}{${lanes.join(", ")}}`;
        }
        case "bag":
            return refuse(
                node,
                `${operation}'s options bag is spelled at its operation's call only.`,
            );
        case "typed-bag": {
            const fieldReader = operand.field ?? operand.record?.field;
            if (
                fieldReader &&
                parameter.fields.every(
                    (f) =>
                        typeof f.kind === "string" || f.kind.kind === "handle",
                )
            ) {
                const stores: string[] = [];
                let allNative = true;
                for (const field of parameter.fields) {
                    const f = fieldReader(field.ts);
                    if (!f || generationValue(f.expression) === undefined)
                        continue;
                    // One the run may leave undefined takes the pin's default there.
                    if (f.orAbsent && f.boxed) {
                        stores.push(
                            `{ const bbl::ir::Value given = ${f.boxed()}; ${typedBagStoreCpp(field, "given")} }`,
                        );
                        continue;
                    }
                    const target = `o.${field.cpp}`;
                    let assign: string | undefined;
                    if (field.kind === "bool")
                        assign = `${target} = ${f.asBoolean?.() ?? `bbl::ir::truthy(${f.cpp})`};`;
                    else if (field.kind === "number")
                        assign = `${target} = ${f.asNumber?.() ?? f.cpp};`;
                    else if (field.kind === "string")
                        assign = `${target} = ${f.text?.() ?? f.cpp};`;
                    else if (field.kind === "vec3")
                        assign = `${target} = ${spellArgument({ kind: "vec3", precision: "double" }, f, operation)};`;
                    else if (field.kind === "vec4") {
                        const lanes = runtimeLanes(
                            f,
                            4,
                            ["x", "y", "z", "w"],
                            operation,
                        );
                        if (lanes)
                            assign = `${target} = bbl::Vec4d{${lanes.join(", ")}};`;
                    } else if (
                        typeof field.kind === "object" &&
                        field.kind.kind === "handle"
                    ) {
                        const handleExpr =
                            f.handle === field.kind.handle
                                ? f.cpp
                                : f.asHandle?.(field.kind.handle);
                        if (handleExpr) assign = `${target} = ${handleExpr};`;
                    }
                    if (!assign) {
                        allNative = false;
                        break;
                    }
                    if (field.presentFlag)
                        assign = `${assign} o.${field.presentFlag} = true;`;
                    stores.push(assign);
                }
                if (allNative) {
                    const returnType = parameter.nullable
                        ? `bbl::js::Nullable<${parameter.struct}>`
                        : parameter.struct;
                    return `[&]() -> ${returnType} { ${parameter.struct} o{}; ${stores.join(" ")} return o; }()`;
                }
            }
            return typedBagCpp(
                operand.boxed?.() ??
                    refuse(
                        node,
                        `${parameter.struct} options are held as a value here.`,
                    ),
                parameter,
            );
        }
        case "typed-array":
            // A typed array of another class, or a list, which an
            // `ArrayLike` parameter of the pin also takes, is not spelled;
            // the pin's `Mat4` is its F32 storage (`pinnedMatrix`).
            if (
                operand.expression.type.symbol?.getName() !==
                    TYPED_ARRAY_ELEMENTS[parameter.element].pinned &&
                !(
                    parameter.element === "f32" &&
                    pinnedMatrix(operand.expression.type)
                )
            )
                return refuse(
                    node,
                    `${operation}'s argument is a ${TYPED_ARRAY_ELEMENTS[parameter.element].pinned} here.`,
                );
            return (
                operand.typedArray?.(parameter.element, operation) ??
                refuse(
                    node,
                    `${operation}'s typed array is not held as a value here.`,
                )
            );
        case "options":
            return parameter.options.spell(
                optionSpellings(parameter, operand, operation),
                parameter.precision,
            );
        case "unspelled":
            return refuse(node, `${operation}'s options are not spelled yet.`);
        case "prepared":
        case "pixels":
        case "absorbed":
        case "frame-callback":
        case "callback":
        case "event-callback":
        case "predicate-bag":
        case "callback-bag":
            return refuse(
                node,
                `${operation}'s argument is spelled by its call alone.`,
            );
    }
}

/**
 * A program function as the native callback an options bag's member is:
 * called with the value its member's `argument` spells where it declares
 * a parameter, else with none.
 */
export function bagCallbackCpp(
    member: BagCallback,
    fn: string,
    declared: boolean,
    nativeCallback?: (spec: NativeCallbackSpec) => string,
): string {
    const names = member.natives.map((_, index) => `argument${index}`);
    const argument =
        declared && member.argument ? member.argument(names) : undefined;
    if (nativeCallback)
        return nativeCallback({
            params: member.natives.map((type, index) => ({
                type,
                name: names[index]!,
            })),
            args:
                argument === undefined
                    ? []
                    : [{ cpp: argument, held: "value" }],
        });
    const parameters = member.natives.map((type, index) =>
        argument === undefined ? type : `${type} ${names[index]}`,
    );
    return `[program = bbl::ir::ProgramCallback<${argument === undefined ? "" : "bbl::ir::Value"}>{${fn}}](${parameters.join(", ")}) { program(${argument ?? ""}); }`;
}

/** Whether a value is a node clone (`cloneTransformNode`'s), in place or through the local it initializes. */
export function clonedNode(expression: IrExpression): boolean {
    return engineCallName(heldValue(expression)) === "cloneTransformNode";
}

/** What an engine operation's call yields: its engine object's handle, or a plain value it builds. */
export function engineCallResult(
    operation: EngineOperation,
): Pick<EngineSpelled, "handle" | "value" | "primitive"> {
    return operation.result
        ? { handle: operation.result }
        : operation.value
          ? { value: true }
          : operation.primitive
            ? { primitive: operation.primitive }
            : {};
}

export function requireEngineCpp(
    engine: string | undefined,
    node: ts.Node,
): string {
    return engine ?? refuse(node, "An engine program without createEngine.");
}

/**
 * A texture operand or spelled field as a `bbl::StoredTexture`: wrapped if
 * already a texture handle, unboxed if held as a boxed `bbl::ir::Value`.
 */
export function storedTextureOperandCpp(
    operand: Pick<EngineOperand, "cpp" | "handle">,
): string {
    return operand.handle === "texture"
        ? `bbl::StoredTexture{${operand.cpp}}`
        : `bbl::ir::unbox_engine<bbl::StoredTexture>(${operand.cpp}, "a texture")`;
}

/**
 * An operand as an options bag spelled at run time sees it; a field the
 * program writes as `undefined` is unnamed. A field that is a walked
 * callback spells through `callback`.
 */
export function spelledField(
    operand: EngineOperand,
    operation: string,
    callback?: (value: EngineOperand, member: BagCallback) => string,
): SpelledField {
    const { elements, elementAt, lanes, tupleLength, entry } = operand;
    const field = operand.field ?? operand.record?.field;
    const fields = objectFields(operand.expression);
    const names = fields ? [...fields.keys()] : operand.record?.names;
    return {
        ...(names ? { names } : {}),
        properties: () =>
            operand.expression.type.getProperties().map((property) => ({
                name: property.name,
                optional: (property.flags & ts.SymbolFlags.Optional) !== 0,
            })),
        get cpp() {
            return operand.cpp;
        },
        ...(generationValue(operand.expression) === null
            ? { isNull: true as const }
            : {}),
        ...(() => {
            const known = generationValue(operand.expression);
            return typeof known === "string" || typeof known === "number"
                ? { knownPrimitive: known }
                : {};
        })(),
        ...(operand.handle ? { handle: operand.handle } : {}),
        ...(operand.asOptionalHandle
            ? { optionalHandle: operand.asOptionalHandle }
            : {}),
        ...(operand.asHandle ? { asHandle: operand.asHandle } : {}),
        ...(operand.asNumber ? { number: operand.asNumber } : {}),
        ...(operand.asBoolean ? { boolean: operand.asBoolean } : {}),
        ...(operand.text ? { text: operand.text } : {}),
        ...(operand.typedArray ? { typedArray: operand.typedArray } : {}),
        ...(operand.optionalTypedArray
            ? { optionalTypedArray: operand.optionalTypedArray }
            : {}),
        ...(operand.numberFields ? { numberFields: operand.numberFields } : {}),
        ...(operand.orAbsent ? { orAbsent: operand.orAbsent } : {}),
        ...(operand.readOnce ? { readOnce: operand.readOnce } : {}),
        ...(operand.color4 ? { color4: operand.color4 } : {}),
        ...(operand.renderTexture
            ? { renderTexture: operand.renderTexture }
            : {}),
        ...(operand.arms
            ? {
                  arms: {
                      condition: spelledField(
                          operand.arms.condition,
                          operation,
                      ),
                      then: spelledField(
                          operand.arms.then,
                          operation,
                          callback,
                      ),
                      otherwise: spelledField(
                          operand.arms.otherwise,
                          operation,
                          callback,
                      ),
                  },
              }
            : {}),
        ...(operand.owner
            ? {
                  owner: () => {
                      const owner = operand.owner!();
                      return owner && spelledField(owner, operation);
                  },
              }
            : {}),
        ...(elements
            ? {
                  elements: () =>
                      elements().map((element) =>
                          spelledField(element, operation),
                      ),
              }
            : {}),
        ...(elementAt
            ? {
                  elementAt: (index: number) => {
                      const element = elementAt(index);
                      return element && spelledField(element, operation);
                  },
              }
            : {}),
        ...(lanes ? { lanes } : {}),
        ...(tupleLength ? { tupleLength } : {}),
        ...(operand.numberList ? { numberList: operand.numberList } : {}),
        ...(operand.handleList ? { handleList: operand.handleList } : {}),
        ...(operand.boxed ? { boxed: operand.boxed } : {}),
        typedArrayProvider: (element: TypedArrayElement) =>
            typedArrayProviderCpp(operand, element),
        ...(callback
            ? { callback: (member: BagCallback) => callback(operand, member) }
            : {}),
        ...(field
            ? {
                  field: (name: string) => {
                      const named = field(name);
                      return named &&
                          generationValue(named.expression) !== undefined
                          ? spelledField(named, operation, callback)
                          : undefined;
                  },
              }
            : {}),
        ...(entry
            ? {
                  entry: (name: string) => {
                      const named = entry(name);
                      return named && spelledField(named, operation);
                  },
              }
            : {}),
        ...(operand.copied
            ? {
                  copied: {
                      source: () =>
                          spelledField(operand.copied!.source(), operation),
                      names: operand.copied.names,
                      field: (name: string) => {
                          const named = operand.copied!.field(name);
                          return named && spelledField(named, operation);
                      },
                  },
              }
            : {}),
        fail: (message) =>
            refuse(operand.expression.node, `${operation}: ${message}`),
    };
}

/**
 * The supplied options of a builder's options argument, spelled in their
 * native forms (a two-lane option by lane, `name.0`), or its scalar
 * dimension at run time; refuses options generation does not know or the
 * builder lacks.
 */
function optionSpellings(
    parameter: Extract<EngineArgument, { kind: "options" }>,
    operand: EngineOperand,
    operation: string,
): (name: string) => string | undefined {
    const node = operand.expression.node;
    const value = generationValue(operand.expression);
    const options = parameter.options;
    // A scalar dimension generation does not know (a `number` form, which
    // no geometry count reads) is the run's number, the builder's options
    // otherwise its defaults.
    const scalar = options.scalar;
    if (
        value === UNKNOWN_AT_GENERATION &&
        scalar !== undefined &&
        options.forms[scalar] === "number" &&
        holdsOnly(operand.expression.type, ["number"]) &&
        (options.required ?? []).every((name) => name === scalar)
    ) {
        const number =
            operand.onceNumber?.() ??
            refuse(
                node,
                `${operation}'s ${scalar}, which runs code, is not spelled here.`,
            );
        const cpp =
            parameter.precision === "float"
                ? `static_cast<float>(${number})`
                : number;
        return (name) => (name === scalar ? cpp : undefined);
    }
    // An object literal some of whose number options only the run knows
    // (a size a function's parameter gives): those read at run time, one
    // that runs code bound once before the call (`onceNumber`), as the
    // builder may read it for several fields; any other generation knows.
    const fields =
        value === UNKNOWN_AT_GENERATION
            ? objectFields(operand.expression)
            : undefined;
    const spelled = new Map<string, string>();
    const known: Record<string, GenerationValue> = {};
    for (const [name, field] of fields ?? []) {
        const fieldValue = generationValue(field);
        if (fieldValue !== UNKNOWN_AT_GENERATION) {
            known[name] = fieldValue;
            continue;
        }
        const form = options.forms[name];
        const read = operand.field?.(name);
        if (read?.orAbsent)
            return refuse(
                node,
                `${operation}'s ${name} may be undefined; it is present here.`,
            );
        const number =
            form === "number" || form === "float" || form === "double"
                ? read?.onceNumber?.()
                : undefined;
        if (number === undefined)
            return refuse(
                node,
                `${operation}'s ${name} takes a number generation knows here.`,
            );
        const precision = form === "number" ? parameter.precision : form;
        spelled.set(
            name,
            precision === "float" ? `static_cast<float>(${number})` : number,
        );
    }
    const supplied = fields
        ? known
        : typeof value === "number" && options.scalar !== undefined
          ? { [options.scalar]: value }
          : isGenerationRecord(value)
            ? value
            : refuse(
                  node,
                  `${operation}'s options are not an object generation knows here.`,
              );
    for (const [name, field] of Object.entries(supplied)) {
        const form = options.forms[name];
        if (!form) refuse(node, `${operation} has no option ${name}.`);
        if (form === "color3") {
            const color = vectorLanes(field);
            if (!color)
                refuse(
                    node,
                    `${operation}'s ${name} takes three numbers generation knows.`,
                );
            spelled.set(
                name,
                `bbl::Color3{${color.map(floatLiteral).join(", ")}}`,
            );
            continue;
        }
        const lanes = form === "float2" ? vectorLanes2(field) : undefined;
        if (form === "float2") {
            if (!lanes)
                refuse(
                    node,
                    `${operation}'s ${name} takes two numbers generation knows.`,
                );
            lanes.forEach((lane, index) =>
                spelled.set(`${name}.${index}`, floatLiteral(lane)),
            );
            continue;
        }
        if (typeof field !== "number")
            refuse(
                node,
                `${operation}'s ${name} takes a number generation knows.`,
            );
        const choices = options.choices?.[name];
        if (choices && !choices.includes(field))
            refuse(
                node,
                `${operation}'s ${name} takes one of ${choices.join(", ")}.`,
            );
        if (form === "count") {
            if (!Number.isInteger(field) || field <= 0 || field > 0xffff_ffff)
                refuse(
                    node,
                    `${operation}'s ${name} takes a positive 32-bit count.`,
                );
            spelled.set(name, `${field}u`);
            continue;
        }
        const precision = form === "number" ? parameter.precision : form;
        spelled.set(
            name,
            precision === "float" ? floatLiteral(field) : doubleLiteral(field),
        );
    }
    for (const name of options.required ?? [])
        if (!spelled.has(name))
            refuse(node, `${operation} requires a '${name}' option.`);
    return (name) => spelled.get(name);
}

/** An `{ r, g, b, a }` colour's lanes, or a four-number list's. */
function colorLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): readonly number[] | undefined {
    return numberLanes(value, 4) ?? recordLanes(value, ["r", "g", "b", "a"]);
}

/**
 * A lane value's `count` lanes at run time, as doubles: an array
 * literal's elements, an object literal's fields `names`, or the fields
 * its type proves (`numberFields`): `names`, else a tuple's elements;
 * undefined for another operand.
 */
function runtimeLanes(
    operand: EngineOperand,
    count: number,
    names: readonly string[] | undefined,
    operation: string,
): readonly string[] | undefined {
    const number = (lane: EngineOperand): string =>
        spellDouble(lane, operation);
    const elements = operand.elements?.();
    if (elements)
        return elements.length === count ? elements.map(number) : undefined;
    // A copy of a value naming no field of its own (`{ ...position }`):
    // the value's lanes, read as the copy reads them.
    if (operand.copied && operand.copied.names.length === 0)
        return runtimeLanes(operand.copied.source(), count, names, operation);
    const type = operand.expression.type;
    if (names && operand.field) {
        const fields = names.map((name) => operand.field!(name));
        return fields.every((field) => field !== undefined)
            ? fields.map(number)
            : undefined;
    }
    const keys = names?.every((name) => type.getProperty(name))
        ? names
        : tupleLanes(type, count);
    return keys && operand.numberFields?.(keys);
}

/** The lanes `0` to `count - 1` a value's type proves (a tuple's), or undefined. */
function tupleLanes(type: ts.Type, count: number): number[] | undefined {
    const indices = Array.from({ length: count }, (_, index) => index);
    return indices.every((index) => type.getProperty(String(index)))
        ? indices
        : undefined;
}

/**
 * A number list as a `bbl::js::Array<double>`: its lanes
 * (`numberListLanes`), else the value read once (`numberList`).
 */
export function numberListArray(
    operand: EngineOperand,
    count: number,
    property: string,
): string {
    const lanes = knownOrRuntimeLanes(operand, count, property);
    if (lanes) return `bbl::js::Array<double>{${lanes.join(", ")}}`;
    // A value whose type proves its lanes (a tuple), read once.
    return (
        (tupleLanes(operand.expression.type, count)
            ? operand.numberList?.(count)
            : undefined) ?? numberListRefusal(operand, count, property)
    );
}

/**
 * A number list's `count` lanes (a colour array, a record field pair):
 * the numbers generation knows, else the value's at run time
 * (`runtimeLanes`); refuses another value.
 */
export function numberListLanes(
    operand: EngineOperand,
    count: number,
    property: string,
): readonly string[] {
    return (
        knownOrRuntimeLanes(operand, count, property) ??
        numberListRefusal(operand, count, property)
    );
}

function numberListRefusal(
    operand: EngineOperand,
    count: number,
    property: string,
): never {
    return refuse(
        operand.expression.node,
        `${property} takes a list of ${count} numbers: one generation knows, an array literal, or a tuple.`,
    );
}

/** A number list's lanes generation knows, else its lanes at run time (`runtimeLanes`); undefined for another value. */
function knownOrRuntimeLanes(
    operand: EngineOperand,
    count: number,
    property: string,
): readonly string[] | undefined {
    return (
        numberLanes(generationValue(operand.expression), count)?.map(
            doubleLiteral,
        ) ?? runtimeLanes(operand, count, undefined, property)
    );
}

/** A two-lane value's lanes. */
function vectorLanes2(
    value: GenerationValue,
): readonly [number, number] | undefined {
    const lanes = numberLanes(value, 2);
    return lanes && [lanes[0]!, lanes[1]!];
}
