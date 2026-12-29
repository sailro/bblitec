/**
 * C++ emission of the IR:
 * one C++20 translation unit over the `bbl::ir` runtime
 * (`native/include/bblite/ir_runtime.hpp`). Emission spells what
 * `IrStorage` decided and decides no storage itself. Objects are dynamic
 * first: a property is read and written through the object's runtime shape
 * with an inline cache at each site (`propertyRead`, `propertyWrite`, the
 * one owner of property access). A value whose representation is a
 * number, a string, a boolean or a BigInt is held unboxed; every other is
 * a `bbl::ir::Value`, boxed and unboxed at the boundary. A construct
 * emission cannot spell is refused at the source its IR node lowers.
 */
import { foldBinary, foldUnary } from "./fold.js";
import { memo } from "./memo.js";
import { site as irSite } from "./site.js";
import { createHash } from "node:crypto";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import {
    commonSourceDirectory,
    packUnitParts,
    scanCode,
    type CodeScan,
    sourceUnitStem,
    type SourceUnit,
} from "../compiler/source-units.js";
import {
    admitsUndefined,
    nullability,
    presentMembers,
    stringLiteralValues,
    undefinedOnly,
    unionMembers,
    valueKindOf,
    absentOf,
} from "../compiler/type-facts.js";
import {
    engineOperation,
    GPU_BUFFER_WRITE,
    PIXELS_TEXTURE_UPLOAD,
    SCENE_BEFORE_RENDER_LIST,
    type SpelledField,
    TYPED_ARRAY_ELEMENTS,
    typedArrayElementCpp,
} from "../engine-operations.js";
import {
    declarationOrigin,
    isTopLevelWindow,
    libraryName,
} from "../compiler/symbols.js";
import {
    equalityOperator,
    keyIndex,
    outermostWrapper,
} from "../compiler/syntax.js";
import {
    doubleCpp,
    sanitizeCppIdentifier,
    stringLiteral,
    stringViewLiteral,
} from "../cpp-literals.js";
import { cppWithoutPayloads } from "../compiler/cpp-identifiers.js";
import { sourceLocation } from "../source-location.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import type { WorkerCompilation } from "../compiler/types.js";
import {
    domInstanceOfCpp,
    windowInterfaceTypeof,
} from "../compiler/dom-targets.js";
import { namedFields } from "./literals.js";
import {
    canvasSizeAxis,
    canvasSizeCpp,
    IR_CANVAS_HEADER,
    offscreenCanvasSizeCpp,
    offscreenCanvasSizeStoreCpp,
} from "../compiler/canvas.js";
import {
    offscreen2DReadCpp,
    offscreen2DStoreCpp,
} from "../compiler/canvas-2d.js";
import {
    jsConcat,
    jsNumberPart,
    jsOptionalPart,
    jsStringLength,
} from "../compiler/js-cpp-spelling.js";
import {
    engineObjectCppType,
    NATIVE_HANDLE_ARRAY_KINDS,
    SCENE_NODE_HANDLES,
    type EngineObjectKind,
} from "../compiler/data-types/handles.js";
import {
    exponentiationCall,
    jsBitwiseCall,
    jsBitwiseNotCall,
    pinnedRemainderCall,
} from "../lowering/pinned-operators.js";
import {
    IR_ERROR_CLASSES,
    IR_GLOBAL_CLASSES,
    IR_GLOBAL_FUNCTIONS,
    DOCUMENT_TITLE_CPP,
    IR_GLOBAL_VALUES,
    IR_INTRINSICS,
    NATIVE_ARRAY_INTRINSICS,
    appendItems,
    NATIVE_MAP_INTRINSICS,
    NATIVE_SET_INTRINSICS,
    NATIVE_SPREAD_INTRINSICS,
    optionalOf,
    NATIVE_TYPED_INTRINSICS,
    nativeContainerProperty,
    typedArrayMethod,
    dynamicTypedConstruction,
    nativeArrayConstruction,
    IR_INTRINSIC_HEADERS,
    abortListenerCall,
    WEB_HEADER,
    IR_BODY_HEADERS,
    offscreen2DCall,
    intrinsicInterface,
    structuralListenerName,
    regexpLiteralCpp,
    closureOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    entryOf,
    formatHeld,
    functionRefOf,
    handleOf,
    heldArray,
    heldClosure,
    heldDictionary,
    heldEntry,
    heldEquals,
    heldFunctionRef,
    heldHandle,
    heldMap,
    heldOptional,
    orUndefined,
    heldPromise,
    heldSet,
    heldStruct,
    heldTyped,
    heldVariant,
    indexedElements,
    joinHeld,
    isPrimitiveVariant,
    membersOf,
    promiseOf,
    structOf,
    typedOf,
    variantNumbers,
    variantOf,
    type Held,
    type IntrinsicConstant,
    type IntrinsicOperand,
    type IntrinsicSpelling,
    type NativeCallbackSpec,
} from "./intrinsics.js";
import {
    onlyTestsParameter,
    eventParameterUse,
    type EventParameterUse,
} from "./event-records.js";
import type {
    IrAccessor,
    IrArgument,
    IrBinaryOperator,
    IrBlock,
    IrCallee,
    IrClass,
    IrClosedMethodTarget,
    IrExpression,
    IrField,
    IrFunction,
    IrLayout,
    IrLocal,
    IrLogicalOperator,
    IrNativeStruct,
    IrParameter,
    IrPlace,
    IrPrivateName,
    IrProgram,
    IrRepresentation,
    IrStatement,
    IrStorage,
    IrStored,
    IrUnaryOperator,
    IrCopy,
} from "./model.js";
import {
    assertedPresent,
    EQUALITY_OPERATORS,
    classMethod,
    fieldsSetAfter,
    getterField,
    getterProperty,
    PROXIED_FIELD,
    isHiddenField,
    localInitializer,
    isCopy,
    leavesOut,
    isNullishConstant,
} from "./model.js";
import { type EngineReach, type KeyedStore } from "./engine-reach.js";
import { type ShaderViewDerivation } from "./engine-reach-state.js";
import { spellShaderViewDerivationCpp } from "./shader-material-views.js";
import { SSAO_COMPUTED_KEY_STORE } from "../compiler/intrinsics/ssao-options.js";
import {
    IrRefusal,
    refuse,
    refuseEngine,
    refusalUnit,
    statementUnit,
} from "./refusal.js";
import {
    callbackFunctions,
    containerLiteralEntity,
    engineCallName,
    generationValue,
    nativeTypeof,
    pinnedWgslTemplate,
    deviceQueueCall,
    pixelsTextureUpload,
    possibleValues,
    UNKNOWN_AT_GENERATION,
    isDecodedDocument,
    isEngineStartStatement,
    isFrameYieldStatement,
    conditionalOptionLiteral,
    copiedObjectFields,
    objectFields,
    renderTargetColorWrap,
    unview,
    engineCanvasRead,
    type EngineFacts,
    type GenerationValue,
    type OptionLiteral,
} from "./engine.js";
import { CONDITIONAL_OPTIONS } from "../conditional-options.js";
import { hostAccessorCpp } from "../compiler/host-globals.js";
import { windowLocationStoreCpp } from "../compiler/window-events.js";
import { texture2DParts } from "../compiler/data-sinks/resources.js";
import { answersSceneNodeIn, childPush } from "./scene-node-reads.js";
import {
    CANCELS,
    SCHEDULERS,
    engineAnimationFrameCpp,
    engineCancelAnimationFrameCpp,
    engineCancelCpp,
    engineIntervalCpp,
    engineTimeout,
    engineTimeoutCpp,
} from "../compiler/schedulers.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { startContinuationHead } from "../compiler/engine-lifecycle.js";
import { renderTaskTargetsCpp } from "../engine-operations.js";
import {
    type EngineEmission,
    type EngineOperand,
    type EngineSpelled,
    type NativeDefinitions,
} from "./emit-engine.js";
import {
    evaluatedOnceCpp,
    functionCppName,
    STORED_ENGINE_CPP,
    STORED_ENGINE_HANDLE_CPP,
    type StoreSpelling,
} from "./engine-dispatch.js";
import { childCollectionKeys, domViewOf } from "./emit-dom.js";
import {
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import {
    accessorNames,
    hasEffects,
    keyMayRunAccessor,
    primitiveType,
    primitiveValue,
    readsNoState,
    readsRunAccessor,
    statelessFunction,
} from "./effects.js";
import {
    uiSetInnerHtmlCpp,
    uiSetInnerRmlCpp,
    uiSetAttributeCpp,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "../compiler/ui-operations.js";
import {
    leavesFunction,
    mayFallThrough,
    walker,
    walkFunction,
} from "./walk.js";
import {
    cppPrecedence as CPP_PRECEDENCE,
    type CppPrecedence,
} from "../lowering/pinned-numeric-expression.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import { findStackStructs, type StackStructs } from "./stack-structs.js";
import {
    calledFunction,
    constantIndex,
    directCallback,
    dynamicArrayCallback,
    isLengthOnlyObject,
    isNoOpSpreadSource,
    mapEntryPairs,
    mapIteration,
    nativeMapMethod,
    nativeWeakMapMethod,
    objectEntriesOf,
    localClosure,
    engineHandleKind,
    functionIndex,
    presentEngineHandleKind,
} from "./storage.js";
import {
    classesByDeclaration,
    enclosingClassOfArrow,
    isStaticNumberType,
    surelyPresent,
} from "./storage-types.js";
import {
    enginePathRead,
    handleHoldsNull,
    helperDataRead,
    helperHandleRead,
    optionalRetagRead,
} from "../compiler/properties.js";

/**
 * Spell a `bbl::ir::LiteralValues` argument list: brace-initialized variadic
 * forwarding up to 256 items (move-only, static-analyzer transparent), and an
 * explicit reserved vector above that to stay below Clang's template-pack limit.
 */
function literalValuesCpp(items: readonly string[]): string {
    if (items.length <= 256) return `{${items.join(", ")}}`;
    return `[&]() { bbl::ir::ObjectSlots values; values.reserve(${items.length}); ${items.map((item) => `values.emplace_back(${item});`).join(" ")} return bbl::ir::LiteralValues::from_slots(std::move(values)); }()`;
}

/**
 * What emission takes of an engine program: the engine stage's facts, the
 * engine spelling over the C++ naming the program's engine, and the frame
 * the program runs in (its includes and `main()`).
 */
export interface EngineProgram {
    readonly facts: EngineFacts;
    /** The functions only generation runs (`absorbedFunctions`): not spelled. */
    readonly absorbed: ReadonlySet<IrFunction>;
    /** The parameters every call passes one kind of engine object (`EngineReach.passedHandleParameters`): read as that object. */
    readonly passedHandleParameters: EngineReach["passedHandleParameters"];
    /** The scene-node parameters every call passes one kind of node (`EngineReach.nodeParameterKinds`): read as that node's handle. */
    readonly nodeParameterKinds: ReadonlyMap<
        IrLocal,
        "mesh" | "transform-node"
    >;
    /** The stores by a key of several names, each name's (`EngineReach.keyedStores`). */
    readonly keyedStores: ReadonlyMap<IrExpression, readonly KeyedStore[]>;
    /** Engine calls whose lowered expression already yields a specific handle or JS value (`EngineReach.heldResults`). */
    readonly heldResults?: EngineReach["heldResults"];
    /** ShaderMaterial view derivations lowered to `bbl::derive_shader_material_view`. */
    readonly shaderViewDerivations?: ReadonlyMap<
        IrFunction,
        ShaderViewDerivation
    >;
    /** An `innerHTML` or `cssText` store of a flat string the reach lowered (its `lowered-flat` spelling). */
    readonly flatMarkup: (
        store: IrExpression,
    ) => Extract<StoreSpelling, { kind: "lowered-flat" }> | undefined;
    /** The value generation composed a plugin's WGSL with for this read (its `folded-read` spelling). */
    readonly foldedRead: (
        read: IrExpression,
    ) => Extract<StoreSpelling, { kind: "folded-read" }> | undefined;
    /** Factoring key for prepared calls whose post-creation writes can be hoisted across arms. */
    readonly factoredCallKey?: (call: IrExpression) => string | undefined;
    /** Whether an expression has site-specific engine lowering that must not be merged across arms. */
    readonly hasSiteSpecificLowering?: (expr: IrExpression) => boolean;
    /** The native functions its operations reached, defined at namespace scope. */
    readonly native: NativeDefinitions;
    readonly emission: (engine: string | undefined) => EngineEmission;
    /** What runs once the engine is created (`EngineReach.engineCreated`): its host page's markup, its surface bound. */
    readonly engineCreated: readonly string[];
    /** Whether the engine's surface is a canvas element of its host page (`EngineReach.pageSurface`). */
    readonly pageSurface: boolean;
    /** In a worker application, its workers (`WorkerCompilation`). */
    readonly workers?: WorkerCompilation;
    /**
     * Where the program navigates (`runtimeLocationSearch`), its page's
     * `location.search` and `location.href` read at run time.
     */
    readonly runtimeLocation?: {
        readonly search: string;
        readonly href: string;
    };
    /** The document's URL (`documentUrlCpp`), which a navigation resolves against. */
    readonly documentUrl: string;
    readonly frame: {
        /** What precedes the IR runtime: the includes. */
        readonly head: string;
        /** The program's code before its own: the scene registration wrapper. */
        readonly scene: string;
        /** Forward declaration for `bblscene::bbl_register_scene` when an engine scene is registered. */
        readonly sceneRegistrationPrototype?: string;
        /** Inline material-plugin helper functions shared across translation units. */
        readonly materialFunctions?: string;
        /**
         * The namespace a worker module's whole code is in
         * (`WorkerCompilation.namespace`), its `main` its `initialize`.
         */
        readonly namespace?: string;
        /** The native `main()` running `entry` (a statement). */
        readonly main: (entry: string) => string;
    };
}

/** Emitted C++ files for a compiled IR program: single `main.cpp`, or one unit per source module. */
export interface EmittedProgram {
    /** What emission needs that storage did not decide (`undecidedDynamic`, `narrowedAbsence`): each may throw where the program runs. */
    readonly undecided: readonly string[];
    readonly cpp: string;
    readonly files: ReadonlyMap<string, string>;
    readonly sourceUnits: readonly SourceUnit[];
}

/**
 * Emits the program as a single `main.cpp` when it has one source module
 * within `unitMaximumWeight`, or splits it by source module under
 * `sources/<stem>.cpp` (with `packUnitParts` splitting oversized modules into
 * `.partN.cpp`, a minimal `sources/application.hpp` header, and per-unit
 * transitively selected declarations) so C++ compilation runs in parallel and
 * unchanged modules keep content-addressed cache hits.
 */
export function emitProgramUnits(
    program: IrProgram,
    storage: IrStorage,
    engine?: EngineProgram,
    entrySource?: string,
): EmittedProgram {
    const emitter = new ProgramEmitter(program, storage, engine);
    const emitted = emitter.emitUnits(entrySource);
    return {
        ...emitted,
        undecided: [
            ...[...emitter.undecidedDynamic].map(
                ([fn, way]) => `dynamic\t${fn}\t${way}`,
            ),
            ...[...emitter.narrowedAbsence].map(
                ([at, how]) => `absent\t${at}\t${how}`,
            ),
        ],
    };
}

const unboxedTypes: ReadonlyMap<Held, string> = new Map([
    ["number", "double"],
    ["string", "std::string"],
    ["boolean", "bool"],
    ["bigint", "bbl::js::BigInt"],
]);

function isArrayOrTupleType(type: ts.Type): boolean {
    const check = (t: ts.Type): boolean => {
        if (t.symbol?.name === "Array" || t.symbol?.name === "ReadonlyArray")
            return true;
        if ((t.flags & ts.TypeFlags.Object) !== 0) {
            const obj = t as ts.ObjectType;
            if ((obj.objectFlags & ts.ObjectFlags.Tuple) !== 0) return true;
            if ((obj.objectFlags & ts.ObjectFlags.Reference) !== 0) {
                const target = (obj as ts.TypeReference).target;
                if (
                    (target.objectFlags & ts.ObjectFlags.Tuple) !== 0 ||
                    target.symbol?.name === "Array" ||
                    target.symbol?.name === "ReadonlyArray"
                )
                    return true;
            }
        }
        return false;
    };
    return type.isUnion() ? type.types.every(check) : check(type);
}

function selectorReadKey(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    const segments: string[] = [site.name];
    let current = unview(site.object);
    while (current.kind === "property" || current.kind === "optional-chain") {
        if (current.kind === "optional-chain") {
            current = unview(current.value);
            continue;
        }
        segments.push(current.name);
        current = unview(current.object);
    }
    if (current.kind !== "local") return undefined;
    return `local:${current.local.id}:${segments.reverse().join(".")}`;
}

/** Root local, receiver chain, and key for a direct non-optional property chain rooted at a local. */
function directSelectorReadInfo(site: {
    readonly object: IrExpression;
    readonly name: string;
}):
    | {
          readonly key: string;
          readonly root: IrLocal;
          readonly receivers: readonly IrExpression[];
      }
    | undefined {
    const segments: string[] = [site.name];
    const receivers: IrExpression[] = [site.object];
    let current = unview(site.object);
    while (current.kind === "property") {
        if (current.optional) return undefined;
        segments.push(current.name);
        receivers.push(current.object);
        current = unview(current.object);
    }
    if (current.kind !== "local") return undefined;
    return {
        key: `local:${current.local.id}:${segments.reverse().join(".")}`,
        root: current.local,
        receivers,
    };
}

/** Like `selectorReadKey`, but only for direct non-optional property chains rooted at a local. */
function directSelectorReadKey(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    return directSelectorReadInfo(site)?.key;
}

function sameClosedTargets(
    a: readonly IrClosedMethodTarget[] | undefined,
    b: readonly IrClosedMethodTarget[] | undefined,
): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    return a.every(
        (target, index) =>
            target.kind === b[index]!.kind && target.fn === b[index]!.fn,
    );
}

function sameIrExpr(
    a: IrExpression,
    b: IrExpression,
    depth = 0,
    extra?: (a: IrExpression, b: IrExpression) => boolean,
): boolean {
    if (a === b) return true;
    if (depth > 32) return false;
    if (extra && !extra(a, b)) return false;
    const x = unview(a);
    const y = unview(b);
    if (x === y) return true;
    if (x.kind !== y.kind) return false;
    if (extra && (x !== a || y !== b) && !extra(x, y)) return false;
    const next = depth + 1;
    switch (x.kind) {
        case "constant":
            return Object.is(x.value, (y as typeof x).value);
        case "local":
            return x.local === (y as typeof x).local;
        case "global":
        case "unbound":
            return x.name === (y as typeof x).name;
        case "this":
            return true;
        case "property": {
            const py = y as typeof x;
            return (
                x.name === py.name &&
                x.optional === py.optional &&
                sameIrExpr(x.object, py.object, next, extra)
            );
        }
        case "element": {
            const ey = y as typeof x;
            return (
                x.optional === ey.optional &&
                sameIrExpr(x.object, ey.object, next, extra) &&
                sameIrExpr(x.index, ey.index, next, extra)
            );
        }
        case "optional-chain":
            return sameIrExpr(x.value, (y as typeof x).value, next, extra);
        case "unary": {
            const uy = y as typeof x;
            return (
                x.operator === uy.operator &&
                sameIrExpr(x.operand, uy.operand, next, extra)
            );
        }
        case "binary": {
            const by = y as typeof x;
            return (
                x.operator === by.operator &&
                sameIrExpr(x.left, by.left, next, extra) &&
                sameIrExpr(x.right, by.right, next, extra)
            );
        }
        case "logical": {
            const ly = y as typeof x;
            return (
                x.operator === ly.operator &&
                sameIrExpr(x.left, ly.left, next, extra) &&
                sameIrExpr(x.right, ly.right, next, extra)
            );
        }
        case "conditional": {
            const cy = y as typeof x;
            return (
                sameIrExpr(x.test, cy.test, next, extra) &&
                sameIrExpr(x.then, cy.then, next, extra) &&
                sameIrExpr(x.otherwise, cy.otherwise, next, extra)
            );
        }
        case "array": {
            const ay = y as typeof x;
            return (
                x.elements.length === ay.elements.length &&
                x.elements.every(
                    (el, i) =>
                        el.spread === ay.elements[i]!.spread &&
                        sameIrExpr(
                            el.value,
                            ay.elements[i]!.value,
                            next,
                            extra,
                        ),
                )
            );
        }
        case "object": {
            const oy = y as typeof x;
            return (
                x.layout.fields.length === oy.layout.fields.length &&
                x.layout.fields.every(
                    (f, i) => f.name === oy.layout.fields[i]!.name,
                ) &&
                x.fields.length === oy.fields.length &&
                x.fields.every((f, i) =>
                    sameIrExpr(f, oy.fields[i]!, next, extra),
                )
            );
        }
        case "object-members": {
            const my = y as typeof x;
            return (
                x.members.length === my.members.length &&
                x.members.every((m, i) => {
                    const bm = my.members[i]!;
                    if (m.kind !== bm.kind) return false;
                    if (m.kind === "field" && bm.kind === "field")
                        return (
                            x.layout.fields[m.field]!.name ===
                                my.layout.fields[bm.field]!.name &&
                            sameIrExpr(m.value, bm.value, next, extra)
                        );
                    if (m.kind === "spread" && bm.kind === "spread")
                        return sameIrExpr(m.value, bm.value, next, extra);
                    return false;
                })
            );
        }
        case "call": {
            const cy = y as typeof x;
            if (x.callee.kind !== cy.callee.kind || x.optional !== cy.optional)
                return false;
            let sameCallee = false;
            if (x.callee.kind === "intrinsic" && cy.callee.kind === "intrinsic")
                sameCallee =
                    x.callee.name === cy.callee.name &&
                    x.callee.optional === cy.callee.optional &&
                    ((x.callee.receiver === undefined &&
                        cy.callee.receiver === undefined) ||
                        (x.callee.receiver !== undefined &&
                            cy.callee.receiver !== undefined &&
                            sameIrExpr(
                                x.callee.receiver,
                                cy.callee.receiver,
                                next,
                                extra,
                            )));
            else if (
                x.callee.kind === "function" &&
                cy.callee.kind === "function"
            )
                sameCallee = x.callee.function === cy.callee.function;
            else if (x.callee.kind === "value" && cy.callee.kind === "value")
                sameCallee = sameIrExpr(
                    x.callee.value,
                    cy.callee.value,
                    next,
                    extra,
                );
            else if (x.callee.kind === "method" && cy.callee.kind === "method")
                sameCallee =
                    x.callee.name === cy.callee.name &&
                    x.callee.optional === cy.callee.optional &&
                    sameIrExpr(
                        x.callee.receiver,
                        cy.callee.receiver,
                        next,
                        extra,
                    );
            return (
                sameCallee &&
                x.arguments.length === cy.arguments.length &&
                x.arguments.every(
                    (arg, i) =>
                        arg.spread === cy.arguments[i]!.spread &&
                        sameIrExpr(
                            arg.value,
                            cy.arguments[i]!.value,
                            next,
                            extra,
                        ),
                )
            );
        }
        default:
            return false;
    }
}

function isSceneNodeBridge(
    a: EngineObjectKind | undefined,
    b: EngineObjectKind | undefined,
): boolean {
    const united = (kind: EngineObjectKind | undefined): boolean =>
        kind !== undefined && SCENE_NODE_HANDLES.includes(kind);
    return (
        (a === "scene-node" && united(b)) || (b === "scene-node" && united(a))
    );
}

function held(representation: IrRepresentation): Held {
    switch (representation.kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
        case "void":
            return representation.kind;
        // Lightweight copyable/comparable engine handles with a single absent
        // kind (`T | null` or `T | undefined`) are held as `std::optional<Handle>`;
        // other absent engine objects remain dynamic (`bbl::ir::EngineObject`).
        // So does a render target that may be absent: its type also names a
        // texture a task publishes (a `bbl::RenderTextureRef`), which no
        // `bbl::RenderTargetHandle` holds and a texture slot takes boxed.
        case "handle":
            return representation.absent === "none"
                ? heldHandle(representation.handle)
                : representation.absent !== "both" &&
                    representation.handle !== "render-target" &&
                    NATIVE_HANDLE_ARRAY_KINDS.has(representation.handle)
                  ? heldOptional(
                        representation.absent,
                        heldHandle(representation.handle),
                    )
                  : "value";
        case "resource":
            return representation.absent === "none"
                ? heldHandle(representation.resource)
                : "value";
        case "struct":
            return heldStruct(representation.id);
        case "typed-array":
            return heldArray(held(representation.element));
        case "typed-map":
            return heldMap(
                held(representation.key),
                held(representation.value),
                representation.weak,
            );
        case "map-entry":
            return heldEntry(
                held(representation.key),
                held(representation.value),
            );
        case "typed-set":
            return heldSet(held(representation.key));
        case "typed-dictionary":
            return heldDictionary(held(representation.value));
        case "typed-numbers":
            return heldTyped(representation.type);
        case "closure":
            return heldClosure(representation.function);
        case "function-ref":
            return heldFunctionRef(
                representation.id,
                representation.parameters.map(held),
                held(representation.result),
            );
        case "data-view":
            return "dataview";
        case "json":
            return "json";
        case "promise":
            return heldPromise(held(representation.value));
        case "variant":
            return heldVariant(
                representation.members.map(held),
                representation.absent,
            );
        case "optional": {
            const value = held(representation.value);
            if (value === "value" || value === "void")
                throw new Error(`Storage holds no ${value} as optional.`);
            return heldOptional(representation.absent, value);
        }
        default:
            return "value";
    }
}

/** The invoker of a function value (`bbl::js::make_closure`) running `body` over its environment and arguments. */
function dynamicInvoker(body: string): string {
    return `[]([[maybe_unused]] auto& environment, [[maybe_unused]] bbl::ir::Value self_, [[maybe_unused]] bbl::ir::Args arguments) -> bbl::ir::Value { ${body} }`;
}

/** A read's source location, for a refusal at run time. */
function siteLiteral(node: ts.Node): string {
    const { file, line } = sourceLocation(node);
    return stringLiteral(`${file.fileName.split("/").at(-1)!}:${line}`);
}

/** A native struct's member for field `name`, its `index` keeping it unique. */
/** Adds `key` to the own keys `object` keeps (`IrNativeStruct.keyed`). */
function addKeyCpp(object: string, key: string): string {
    return `bbl::ir::add_key(${object}->keys_, ${stringLiteral(key)});`;
}

/** Whether `object` has `key` among the own keys it keeps. */
function hasKeyCpp(object: string, key: string): string {
    return `${object}->keys_->find(${stringLiteral(key)}).has_value()`;
}

function nativeFieldName(name: string, index: number): string {
    return `f${index}_${identifier(name)}`;
}

/** Whether a native struct field has no C++ member slot: never written, dynamic, and in a literal-only struct group. */
function isElidedNeverSetField(
    struct: IrNativeStruct,
    field: IrNativeStruct["fields"][number],
): boolean {
    return (
        struct.literalOnly === true &&
        field.neverSet === true &&
        field.representation.kind === "dynamic"
    );
}

/** Whether a read of a native struct's field gives `undefined` always: no literal of its group has it, or none sets it. */
function isNeverSet(
    struct: IrNativeStruct,
    field: IrNativeStruct["fields"][number] | undefined,
): boolean {
    return field
        ? isElidedNeverSetField(struct, field)
        : struct.literalOnly === true;
}

/** Own property keys as JavaScript orders them: array indices ascending, then the rest in order. */
function ownKeyOrder(names: readonly string[]): string[] {
    return [
        ...names
            .filter((key) => keyIndex(key) !== undefined)
            .sort((a, b) => keyIndex(a)! - keyIndex(b)!),
        ...names.filter((key) => keyIndex(key) === undefined),
    ];
}

/** Whether a value is a native container: an array, a map, a set, a dictionary, a typed array, whose copies share its storage. */
function containerOf(kind: Held): boolean {
    return (
        elementsOf(kind) !== undefined ||
        entriesOf(kind) !== undefined ||
        membersOf(kind) !== undefined ||
        dictionaryOf(kind) !== undefined ||
        typedOf(kind) !== undefined
    );
}

/** Whether a block awaits or yields: its coroutine suspends inside it (a closure it makes is another function). */
function suspends(block: IrBlock): boolean {
    let found = false;
    walker(
        (expression) => {
            if (expression.kind === "await" || expression.kind === "yield")
                found = true;
        },
        (statement) => {
            if (statement.kind === "for-of" && statement.await) found = true;
        },
    ).block(block);
    return found;
}

/** A declared lane selects a guarded fast path, never a reinterpretation. */
function typedLaneHint(type: ts.Type | undefined): string {
    const lane = type && typedArrayClassElementCpp(libraryName(type) ?? "");
    return lane ? `<${lane}>` : "";
}

/** Whether C++ holds a kind as a trivially copyable value (a number or a boolean, present or not), which `std::move` does not move. */
function copiesTrivially(kind: Held): boolean {
    const value = optionalOf(kind)?.value ?? kind;
    return value === "number" || value === "boolean";
}

/** The one absent value a type admits (`T | null`, `T | undefined`), if one. */
function structAbsent(
    type: ts.Type | undefined,
): "null" | "undefined" | undefined {
    if (!type) return undefined;
    const absent = nullability(type);
    return absent.null === absent.undefined
        ? undefined
        : absent.null
          ? "null"
          : "undefined";
}

/** Whether a value is held natively: a struct reference, a typed array or map, a closure. */
function nativeHeld(kind: Held): boolean {
    return (
        structOf(kind) !== undefined ||
        containerOf(kind) ||
        closureOf(kind) !== undefined ||
        functionRefOf(kind) !== undefined ||
        promiseOf(kind) !== undefined ||
        (variantOf(kind) !== undefined && !isPrimitiveVariant(kind)) ||
        kind === "dataview"
    );
}

/** Whether a value held as `kind` is never null or undefined: a plain primitive or native container. */
function neverNullish(kind: Held): boolean {
    return (
        kind !== "value" &&
        kind !== "json" &&
        kind !== "void" &&
        optionalOf(kind) === undefined &&
        structOf(kind) === undefined &&
        variantOf(kind) === undefined &&
        !holdsNull(kind)
    );
}

/** Whether a value held as `kind` is a native handle whose sentinel is null (`handleHoldsNull`). */
function holdsNull(kind: Held): boolean {
    const handle = handleOf(kind);
    return handle !== undefined && handleHoldsNull(handle);
}

/**
 * Whether a function's code is strict: a module's, a class body's, or under
 * a "use strict" directive of its own or of an enclosing function's or the
 * file's (JavaScript's rule).
 */
function strictCode(declaration: ts.Node): boolean {
    const directive = (statements: ts.NodeArray<ts.Statement>): boolean => {
        for (const statement of statements) {
            if (
                !ts.isExpressionStatement(statement) ||
                !ts.isStringLiteral(statement.expression)
            )
                return false;
            if (statement.expression.text === "use strict") return true;
        }
        return false;
    };
    for (let at: ts.Node | undefined = declaration; at; at = at.parent) {
        if (ts.isClassLike(at)) return true;
        if (ts.isSourceFile(at))
            return ts.isExternalModule(at) || directive(at.statements);
        if (
            ts.isFunctionLike(at) &&
            "body" in at &&
            at.body !== undefined &&
            ts.isBlock(at.body) &&
            directive(at.body.statements)
        )
            return true;
    }
    return false;
}

/** Whether a link of an optional chain, or one before it, is `?.`: where the chain may stop. */
function chainStops(link: IrExpression): boolean {
    switch (link.kind) {
        case "view":
            return chainStops(link.value);
        case "property":
        case "element":
        case "private":
            return link.optional || chainStops(link.object);
        case "call":
            return (
                link.optional ||
                ((link.callee.kind === "method" ||
                    link.callee.kind === "private" ||
                    link.callee.kind === "keyed-method" ||
                    link.callee.kind === "intrinsic") &&
                    (link.callee.optional ||
                        (link.callee.receiver !== undefined &&
                            chainStops(link.callee.receiver))))
            );
        default:
            return false;
    }
}

/** A C++ identifier fragment of a source name. */
function identifier(name: string): string {
    return sanitizeCppIdentifier(name) || "anonymous";
}

/** A coroutine's input, passed on by its function: moved, the receiver copied. */
function movedInput(input: string): string {
    return input === "self" ? input : `bbl::js::take_temporary(${input})`;
}

/** A double as C++ (`doubleCpp`), a negative one parenthesized as an operand. */
function numberLiteral(value: number): string {
    const spelled = doubleCpp(value);
    return value < 0 || Object.is(value, -0) ? `(${spelled})` : spelled;
}

/** An omitted precedence means primary. */
function precedenceOf(spelled: {
    readonly precedence?: CppPrecedence;
}): CppPrecedence {
    return spelled.precedence ?? CPP_PRECEDENCE.primary;
}

/**
 * Renders `spelled` as an operand of a C++ context requiring at least
 * `minimum` precedence, wrapping in `(...)` only when strictly lower.
 */
function asOperand(
    spelled: { readonly cpp: string; readonly precedence?: CppPrecedence },
    minimum: CppPrecedence,
): string {
    return precedenceOf(spelled) < minimum ? `(${spelled.cpp})` : spelled.cpp;
}

function absentOfConstant(
    constant: { readonly value: IntrinsicConstant } | undefined,
): "null" | "undefined" | undefined {
    if (constant === undefined) return undefined;
    if (constant.value === null) return "null";
    if (constant.value === undefined) return "undefined";
    return undefined;
}

/** A spelled value and how it is held. */
interface Spelled {
    readonly cpp: string;
    readonly held: Held;
    /** C++ operator precedence of `cpp` when not already primary (omitted = primary). */
    readonly precedence?: CppPrecedence;
    /** Whether `cpp` is a plain C++ identifier (a local, temporary, static field, or `self`). */
    readonly identifier?: true;
    /** Whether evaluating `cpp` is a pure literal constant that writes no state. */
    readonly simple?: true;
    /** Whether the value is only ever null or undefined where it is read (`IrStorage.holdsNothing`), as run time checks. */
    readonly nothing?: true;
    /** Whether `cpp` is a literal `null` or `undefined` constant (or empty optional standing for one). */
    readonly absent?: "null" | "undefined";
    /**
     * A proven recursive fill's loop over `entities` (`mesh-walk-fill`): given
     * the target dynamic list's C++, returns the statement pushing the
     * container's packaged walk onto it.
     */
    readonly meshWalkFill?: (list: string, nativeMeshArray?: boolean) => string;
    /** A concatenation's operands (`bbl::js::concat`'s), which an enclosing one joins into its own. */
    readonly parts?: readonly string[];
    /**
     * A read's spelling as a `const bbl::ir::Value&` its consumer reads at
     * once in the same full expression (the receiver of another read),
     * borrowed where the runtime can (`get_in`, `element_in`).
     */
    readonly borrowed?: string;
    /** A read's spelling as a double, its undefined NaN (`IrStorage.lenient`). */
    readonly numeric?: string;
    /** A read's spelling as a double, checked to be one as `bbl::ir::unbox<double>` checks it. */
    readonly checked?: string;
    /** A read's spelling as a value, where `held` does not tell its undefined from its null: spelled only where taken, as a box is recorded. */
    readonly asValue?: () => string;
    /** The runtime arguments of the read of a native array's element that may be absent `cpp` is, up to its site (`presentCpp`). */
    readonly element?: string;
    /** A native element read unboxed directly as `held` without constructing a `Value`, throwing `Unsupported` out of range. */
    readonly directUnbox?: { readonly held: Held; readonly cpp: string };
    /** Whether `cpp` is a promise (`bbl::js::Promise`) of what `held` holds: an awaited call's, awaiting it gives that. */
    readonly promise?: true;
    /** The source node of an IR `await` emitted while spelling this value, if any. */
    readonly awaitNode?: ts.Node;
    /** Whether spelling this value emitted a narrowing conversion that may throw (`present_optional`, `unbox`). */
    readonly throws?: true;
    /** Whether `cpp` is the native struct `held` names itself (`native_N`), new and by value, where `held` is a reference to one (`StackStructs`). */
    readonly stack?: true;
}

/** A spelled value where a variable or an operation of its own, `cpp`, took it: what its first spelling told of it is gone. */
function rebound(spelled: Spelled, cpp: string): Spelled {
    if (cpp === spelled.cpp) return spelled;
    const { held, absent, nothing, promise } = spelled;
    return {
        cpp,
        held,
        ...(absent ? { absent } : {}),
        ...(nothing ? { nothing } : {}),
        ...(promise ? { promise } : {}),
    };
}

/** An operand of an operation whose operands JavaScript evaluates left to right. */
interface Operand extends Spelled {
    readonly node: ts.Node;
    /** Whether evaluating it may write what another operand reads, or throw. */
    readonly effects: boolean;
    /** Whether its effect is a throw alone: it writes nothing. */
    readonly onlyThrows?: boolean;
    /** Whether it reads nothing a write could change. */
    readonly constant: boolean;
    /** The local it reads, where it is a local's read. */
    readonly local?: IrLocal;
    /** The locals its evaluation assigns. */
    readonly assigns?: ReadonlySet<IrLocal>;
}

/** A native struct's field (`structField`). */
interface StructField {
    readonly field: IrNativeStruct["fields"][number];
    readonly index: number;
    readonly cpp: string;
}

/** A value a call is given (`givenArguments`). */
interface GivenArgument {
    /** The argument giving it, and its place among the call's. */
    readonly argument: IrArgument;
    readonly from: number;
    /** Where the argument is spread, the value read off the C++ of what it spreads. */
    readonly lane?: (object: string) => Spelled;
}

/** How a call gives a defaulted parameter an argument (`defaultedArgument`). */
interface DefaultedArgument {
    /** What the argument is converted to before `spell`. */
    readonly as: Held;
    /** Whether its representation holds no undefined: the default is never taken. */
    readonly present: boolean;
    /** The parameter's `std::optional`, from the argument held as `as`. */
    readonly spell: (cpp: string) => string;
}

/** A call dispatched over the targets its callee may be. */
interface Dispatch {
    readonly args: readonly IrArgument[];
    /** The arguments as the site holds them, and their C++ where a target is called. */
    readonly operands: readonly Operand[];
    readonly values: readonly string[];
    /** What the site gives, which each branch returns. */
    readonly result: Held;
    /** Whether its targets give their settled results (their `_async` bodies). */
    readonly settled: boolean;
    readonly node: ts.Node;
}

interface JumpTarget {
    readonly kind: "loop" | "switch" | "labeled";
    readonly label: string | undefined;
    readonly breakName: string;
    readonly continueName: string;
    breakUsed: boolean;
    continueUsed: boolean;
    /** The finally frames around the target: a jump leaves those pushed after it through their blocks. */
    readonly finallyDepth: number;
}

/**
 * A `try` with a `finally` block whose guarded part is being spelled: as a
 * JavaScript completion record, it holds how the guarded part ended. A return,
 * a break or a continue that leaves it sets `completion` (0 normal, 1 return,
 * 2 + the index of a jump in `jumps`) and jumps to `label`, before the block;
 * after the block, the completion goes on to its target.
 */
interface FinallyFrame {
    readonly label: string;
    readonly completion: string;
    /** The `std::optional` that holds the pending return's value. */
    readonly returned: string;
    returns: boolean;
    readonly jumps: {
        readonly target: JumpTarget;
        readonly kind: "break" | "continue";
    }[];
}

/** A tuple an engine operation reads lane by lane: bound once, before the call. */
interface EngineBinding {
    readonly expression: IrExpression;
    readonly statements: readonly string[];
}

/** A lazily cached pure property read hoisted to the top of a selector lambda. */
interface SelectorCachedRead {
    readonly valueName: string;
    readonly getterName: string;
    readonly receiver: string;
    readonly key: string;
    readonly cache: string;
}

/** Per-selector-chain map of lazily hoisted pure property reads. */
interface SelectorValueCache {
    readonly entries: Map<string, SelectorCachedRead>;
    readonly localIndex: boolean;
    /** When present, only keys in this set are hoisted into the cache. */
    readonly allowedKeys?: ReadonlySet<string>;
}

/** The function whose body is being spelled. */
interface Scope {
    readonly function: IrFunction;
    /** Helpers declared after the parameter prologue, keyed by their complete definition. */
    dispatchers?: Map<string, string>;
    /** Each selector read cache serves just one fixed property of one receiver. */
    selectorReads?: Map<string, string>;
    /** Lazily cached pure property reads hoisted to the top of the current selector lambda. */
    readonly selectorValues?: SelectorValueCache | undefined;
    readonly selecting?: true;
    /** Factored prepared engine calls mapped to their shared post-creation helper lambda name. */
    readonly factoredCalls?: ReadonlyMap<IrExpression, string>;
    readonly result: Held;
    /** Whether the body returns the native struct `result` names by value (`StackStructs.functions`). */
    readonly stackResult?: true;
    /** Whether `self`, the receiver, is in scope. */
    readonly self: boolean;
    /** The locals the body may name: its own, its parameters' and its captures. */
    readonly visible: ReadonlySet<IrLocal>;
    readonly targets: JumpTarget[];
    /** The finally frames around the statement being spelled, innermost last. */
    readonly finallies: FinallyFrame[];
    /** Whether the body is an async function's coroutine: it returns with `co_return`. */
    readonly async: boolean;
    /** Whether the body is a generator's coroutine: it yields with `co_yield` and returns with `co_return;`. */
    readonly generator: boolean;
    /**
     * The trailing argument a write or a delete takes: none in strict code
     * (the runtime's default), `Strictness::sloppy` in sloppy code, where a
     * failed one is ignored.
     */
    readonly strictness: string;
}

/** A place an assignment stores to: its operands evaluated once, then a read and a write. */
interface SpelledPlace {
    readonly prelude: readonly string[];
    readonly read: string;
    readonly write: (value: string) => string;
    /** Optional unboxed `double` store, skipping Value boxing on numeric writes. */
    readonly writeNumber?: (value: string) => string;
    readonly held: Held;
    /** `read` of a place the program may never have written: absent there, where `read` refuses. */
    readonly absentRead?: Spelled;
    /** Target held kind for writes when different from `held` (e.g. dictionary reads return optional, writes take value). */
    readonly writeHeld?: Held;
    /** Whether `read` is the C++ lvalue `write` assigns. */
    readonly lvalue: boolean;
    /** The source node of an IR `await` emitted while spelling this place's prelude, if any. */
    readonly awaitNode?: ts.Node;
}

const indentUnit = "    ";

/** The library lookups that read their receiver and run no program code. */
const BORROWING_LOOKUPS: ReadonlySet<string> = new Set([
    "Map.prototype.get",
    "Map.prototype.has",
    "Set.prototype.has",
]);

/**
 * The library operations that read every property of their arguments (a
 * dynamic access): an engine object, whose properties are the engine's, is
 * refused as their argument (`dynamicReceiver`).
 */
const PROPERTY_READING_INTRINSICS: ReadonlySet<string> = new Set([
    "console.log",
    "console.error",
    "console.warn",
    "console.info",
    "JSON.stringify",
    "Object.keys",
    "Object.values",
    "Object.entries",
    "Object.assign",
    "structuredClone",
]);

/** The absent constants, as dynamic values. */
const NULL_VALUE_CPP = "bbl::ir::Value(bbl::js::Null{})";
const UNDEFINED_VALUE_CPP = "bbl::ir::Value()";

function indent(lines: readonly string[]): string[] {
    return lines.map((line) => (line === "" ? line : `${indentUnit}${line}`));
}

/** The end of a C++ `try` that leaves in `into` whatever its body throws. */
function catchInto(into: string): string[] {
    return [
        "} catch (...) {",
        `${indentUnit}${into} = std::current_exception();`,
        "}",
    ];
}

/** `catchInto` for what a `finally` or an iterator close completes: a terminated realm runs neither. */
function catchCompletion(into: string): string[] {
    return [
        "} catch (const bbl::pal::WorkerTerminated&) {",
        `${indentUnit}throw;`,
        ...catchInto(into),
    ];
}

/** An engine object kind as an unbox's TypeError names it ("a mesh", "an asset"). */
function engineObjectLabel(kind: EngineObjectKind): string {
    return `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}`;
}

/** Whether `statement` names `local` (`namedLocals`). */
function readsLocal(statement: IrStatement, local: IrLocal): boolean {
    let reads = false;
    walker((expression) => {
        reads ||= namedLocals(expression).includes(local);
    }).block({ statements: [statement] });
    return reads;
}

/** The locals an expression names itself: read, stored, or reached by the function it makes or calls. */
function namedLocals(expression: IrExpression): readonly IrLocal[] {
    switch (expression.kind) {
        case "local":
            return [expression.local];
        case "assign":
        case "update":
            return expression.target.kind === "local"
                ? [expression.target.local]
                : [];
        case "closure":
            return expression.function.captures;
        case "call":
            return expression.callee.kind === "function"
                ? expression.callee.function.captures
                : [];
        default:
            return [];
    }
}

/**
 * The locals a clause of a `switch` in `fn` declares that its other
 * clauses name: every clause shares one scope.
 */
function clauseSharedLocals(fn: IrFunction): readonly IrLocal[] {
    const shared: IrLocal[] = [];
    walkFunction(
        fn,
        () => undefined,
        (statement) => {
            if (statement.kind !== "switch") return;
            const clauses = statement.cases.map(({ test, body }) => {
                const named = new Set<IrLocal>();
                const walk = walker((expression) => {
                    for (const local of namedLocals(expression))
                        named.add(local);
                });
                if (test) walk.expression(test);
                walk.block(body);
                return { body, named };
            });
            for (const clause of clauses)
                for (const each of clause.body.statements)
                    if (
                        each.kind === "declare" &&
                        clauses.some(
                            (other) =>
                                other !== clause && other.named.has(each.local),
                        )
                    )
                        shared.push(each.local);
        },
    );
    return shared;
}

/** The constant an expression is, seen through views. */
function constantOf(
    expression: IrExpression,
): { readonly value: IntrinsicConstant } | undefined {
    if (expression.kind === "constant") return { value: expression.value };
    return expression.kind === "view"
        ? constantOf(expression.value)
        : undefined;
}

/**
 * Whether a top-level initializer computes its value from constants and
 * the plain globals `plain` alone, throwing nothing: arithmetic of numbers.
 */
function plainInitializer(
    expression: IrExpression,
    plain: ReadonlySet<IrLocal>,
): boolean {
    if (constantOf(expression) !== undefined) return true;
    const number = (value: IrExpression) =>
        unionMembers(value.type).every(
            (member) => valueKindOf(member) === "number",
        );
    switch (expression.kind) {
        case "view":
            return plainInitializer(expression.value, plain);
        case "local":
            return plain.has(expression.local);
        case "unary":
            return (
                ["-", "+", "~", "!"].includes(expression.operator) &&
                number(expression.operand) &&
                plainInitializer(expression.operand, plain)
            );
        case "binary":
            return (
                expression.operator !== "in" &&
                expression.operator !== "instanceof" &&
                number(expression.left) &&
                number(expression.right) &&
                plainInitializer(expression.left, plain) &&
                plainInitializer(expression.right, plain)
            );
        default:
            return false;
    }
}

/**
 * The value a top-level initializer of constants has at generation
 * (`plainInitializer`'s numbers and booleans, through the operators whose
 * result the language fixes bit for bit): `known` holds the earlier
 * constants'. Undefined where it is not a finite number or a boolean, or
 * an operator's result is the platform's (`**`).
 */
function foldedConstant(
    expression: IrExpression,
    known: ReadonlyMap<IrLocal, number | boolean>,
): number | boolean | undefined {
    const settled = (value: unknown): number | boolean | undefined =>
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
            ? value
            : undefined;
    switch (expression.kind) {
        case "constant":
            return typeof expression.value === "number" ||
                typeof expression.value === "boolean"
                ? settled(expression.value)
                : undefined;
        case "view":
            return foldedConstant(expression.value, known);
        case "local":
            return known.get(expression.local);
        case "unary": {
            const operand = foldedConstant(expression.operand, known);
            return operand === undefined
                ? undefined
                : settled(foldUnary(expression.operator, operand));
        }
        case "binary": {
            const left = foldedConstant(expression.left, known);
            const right = foldedConstant(expression.right, known);
            return typeof left === "number" &&
                typeof right === "number" &&
                expression.operator !== "**"
                ? settled(foldBinary(expression.operator, left, right))
                : undefined;
        }
        default:
            return undefined;
    }
}

/**
 * What a function's own code, or one top-level statement, does that decides
 * which code may have run by a point of the program (`initializedConstants`).
 */
interface RunSummary {
    readonly reads: ReadonlySet<IrLocal>;
    /** The program functions it runs by name: called or constructed. */
    readonly runs: ReadonlySet<IrFunction>;
    /** The function values it makes: a call of a value may run one later. */
    readonly makes: ReadonlySet<IrFunction>;
    /** The classes it makes an instance of, or reads as a value: their members become callable. */
    readonly classes: ReadonlySet<IrClass>;
    /**
     * Whether it may run a function value it does not name: a call of a
     * method or a value, an accessor's read or store, an iteration, a
     * conversion of an object, a library call handed one.
     */
    readonly opaque: boolean;
}

/** The `RunSummary` of the code `walk` visits. */
function runSummary(
    walk: (
        visit: (expression: IrExpression) => void,
        visitStatement: (statement: IrStatement) => void,
    ) => void,
    accessors: ReadonlySet<string>,
): RunSummary {
    const reads = new Set<IrLocal>();
    const runs = new Set<IrFunction>();
    const makes = new Set<IrFunction>();
    const classes = new Set<IrClass>();
    // A class named to test an instance against: its constructor goes nowhere.
    const named = new Set<IrExpression>();
    let opaque = false;
    const constructs = (cls: IrClass | undefined): void => {
        for (let current = cls; current; current = current.base)
            if (current.construct) runs.add(current.construct);
    };
    const stores = (target: IrPlace): void => {
        if (
            (target.kind === "property" && accessors.has(target.name)) ||
            (target.kind === "element" &&
                keyMayRunAccessor(target.index, accessors)) ||
            (target.kind === "private" &&
                target.name.member.kind === "accessor")
        )
            opaque = true;
    };
    // Whether the value a compound store converts first is a primitive:
    // only a local's type says what its place holds.
    const holdsPrimitive = (target: IrPlace): boolean =>
        (target.kind === "local" || target.kind === "static") &&
        primitiveType(target.local.type);
    const iterates = (value: IrExpression): void => {
        if (!isArrayOrTupleType(value.type)) opaque = true;
    };
    const spreads = (values: readonly IrArgument[]): void => {
        for (const value of values) if (value.spread) iterates(value.value);
    };
    const visit = (expression: IrExpression): void => {
        switch (expression.kind) {
            case "local":
                reads.add(expression.local);
                return;
            case "closure":
                makes.add(expression.function);
                return;
            case "class":
                if (!named.has(expression)) classes.add(expression.class);
                return;
            case "new":
                classes.add(expression.class);
                constructs(expression.class);
                spreads(expression.arguments);
                return;
            case "new-intrinsic":
                if (
                    expression.arguments.some(
                        (argument) =>
                            argument.spread || !primitiveValue(argument.value),
                    )
                )
                    opaque = true;
                return;
            case "call": {
                const callee = expression.callee;
                spreads(expression.arguments);
                if (callee.kind === "function") runs.add(callee.function);
                else if (callee.kind === "super") constructs(callee.class);
                else if (callee.kind === "super-method") {
                    const method = classMethod(callee.class, callee.name);
                    if (method) runs.add(method);
                    else opaque = true;
                } else if (callee.kind === "intrinsic") {
                    // A library operation calls what it is handed (a
                    // callback, an object's conversion), nothing else.
                    const receiver = callee.receiver;
                    if (
                        (receiver !== undefined &&
                            !primitiveValue(receiver) &&
                            unview(receiver).kind !== "global") ||
                        expression.arguments.some(
                            (argument) => !primitiveValue(argument.value),
                        )
                    )
                        opaque = true;
                } else opaque = true;
                return;
            }
            case "construct":
            case "await":
            case "yield":
            case "tagged-template":
            case "dynamic-import":
            case "super-property":
            case "iterated":
                opaque = true;
                return;
            case "property":
                if (accessors.has(expression.name)) opaque = true;
                return;
            case "element":
                if (keyMayRunAccessor(expression.index, accessors))
                    opaque = true;
                return;
            case "private": {
                const member = expression.name.member;
                if (member.kind === "accessor") opaque = true;
                else if (member.kind === "method") makes.add(member.function);
                return;
            }
            case "assign": {
                const operator = expression.operator;
                stores(expression.target);
                // A logical operator tests the place's value, no more.
                if (
                    operator !== undefined &&
                    operator !== "&&" &&
                    operator !== "||" &&
                    operator !== "??" &&
                    !(
                        primitiveValue(expression.value) &&
                        holdsPrimitive(expression.target)
                    )
                )
                    opaque = true;
                return;
            }
            case "update":
                stores(expression.target);
                if (!holdsPrimitive(expression.target)) opaque = true;
                return;
            case "delete":
                stores(expression.target);
                return;
            case "binary": {
                const operator = expression.operator;
                if (operator === "instanceof") {
                    const right = unview(expression.right);
                    if (right.kind === "class") named.add(right);
                } else if (operator === "in") {
                    if (!primitiveValue(expression.left)) opaque = true;
                } else if (
                    operator !== "===" &&
                    operator !== "!==" &&
                    !(
                        primitiveValue(expression.left) &&
                        primitiveValue(expression.right)
                    )
                )
                    opaque = true;
                return;
            }
            case "unary":
                if (
                    (expression.operator === "-" ||
                        expression.operator === "+" ||
                        expression.operator === "~") &&
                    !primitiveValue(expression.operand)
                )
                    opaque = true;
                return;
            case "template":
                if (!expression.values.every(primitiveValue)) opaque = true;
                return;
            case "array":
                spreads(expression.elements);
                return;
            case "object-members":
                for (const member of expression.members) {
                    if (isCopy(member)) opaque = true;
                    else if (member.kind === "accessor") {
                        if (member.get) makes.add(member.get);
                        if (member.set) makes.add(member.set);
                    } else if (
                        member.kind === "keyed" &&
                        !primitiveValue(member.key)
                    )
                        opaque = true;
                }
                return;
        }
    };
    walk(visit, (statement) => {
        if (statement.kind === "for-of") {
            if (statement.await) opaque = true;
            else iterates(statement.iterable);
        }
    });
    return { reads, runs, makes, classes, opaque };
}

/** A class's accessors and private members, which its tables name whatever holds its instances. */
function listedMembers(cls: IrClass): IrFunction[] {
    return [
        ...[...cls.accessors.values()].flatMap(({ get, set }) => [get, set]),
        ...cls.privates.flatMap(({ member }) =>
            member.kind === "method"
                ? [member.function]
                : member.kind === "accessor"
                  ? [member.get, member.set]
                  : [],
        ),
    ].filter((fn) => fn !== undefined);
}

/**
 * The top-level constants (nothing reassigns them) no code reads before
 * their declaration ran: `initialized`, of an initializer of constants and
 * earlier such constants (`plainInitializer`), each with its value where
 * generation knows it (`foldedConstant`); `settled`, of another.
 *
 * The top level runs in order, and each of its statements, like each
 * function it runs, is taken whole (`RunSummary`). A function runs once the
 * top level calls it by name, directly or through a function that ran; a
 * function value runs once code that may call any (`opaque`) follows its
 * making. The value of a function a top-level binding nothing reassigns
 * holds is made where the binding is read, and a class's members where the
 * class is constructed or read as a value: code that ran before a module
 * was reached names none of its functions, so what it calls reads none of
 * that module's constants, while a module of an import cycle, or a function
 * declaration called ahead of the statements it reads, still reaches them.
 *
 * An initializer other than a plain one runs code, which may read the
 * constant it initializes, and may throw: the top level stops there, its
 * constant never initialized, while the function values made by then still
 * run (a queued job, a listener). A settled constant is one that neither
 * the code that ran by the end of its declaration nor any of those
 * function values, through what they run and make, reads (`later`).
 */
function initializedConstants(program: IrProgram): {
    readonly initialized: readonly IrLocal[];
    readonly settled: readonly IrLocal[];
    readonly values: ReadonlyMap<IrLocal, number | boolean>;
} {
    const accessors = accessorNames(program);
    const members = new Map<IrClass, Set<IrFunction>>();
    const member = (cls: IrClass, fn: IrFunction | undefined): void => {
        if (!fn) return;
        const known = members.get(cls);
        if (known) known.add(fn);
        else members.set(cls, new Set([fn]));
    };
    for (const fn of program.functions) if (fn.owner) member(fn.owner, fn);
    for (const cls of program.classes) {
        member(cls, cls.construct);
        for (const method of cls.methods.values()) member(cls, method);
        for (const method of cls.keyedMethods) member(cls, method.function);
        for (const fn of listedMembers(cls)) member(cls, fn);
    }
    const summaries = new Map<IrFunction, RunSummary>();
    const summaryOf = (fn: IrFunction): RunSummary => {
        let summary = summaries.get(fn);
        if (!summary) {
            summary = runSummary(
                (visit, visitStatement) =>
                    walkFunction(fn, visit, visitStatement),
                accessors,
            );
            summaries.set(fn, summary);
        }
        return summary;
    };
    // Whether a call of the function may run a function value: it, or a
    // function it runs by name, is opaque.
    const reaches = new Map<IrFunction, boolean>();
    const reachesOpaque = (fn: IrFunction): boolean => {
        const known = reaches.get(fn);
        if (known !== undefined) return known;
        const seen = new Set([fn]);
        const open = [fn];
        for (let at = open.pop(); at; at = open.pop()) {
            if (reaches.get(at) === true || summaryOf(at).opaque) {
                reaches.set(fn, true);
                return true;
            }
            if (reaches.get(at) === false) continue;
            for (const next of summaryOf(at).runs)
                if (!seen.has(next)) {
                    seen.add(next);
                    open.push(next);
                }
        }
        for (const closed of seen) reaches.set(closed, false);
        return false;
    };

    const read = new Set<IrLocal>();
    const ran = new Set<IrFunction>();
    const made = new Set<IrFunction>();
    const reached = new Set<IrClass>();
    /** The function values made and not run. */
    const waiting = new Set<IrFunction>();
    /** The function each top-level binding nothing reassigns holds. */
    const bound = new Map<IrLocal, IrFunction>();
    /** `bound` once every declaration ran. */
    const everBound = new Map<IrLocal, IrFunction>();
    for (const statement of program.entry.body.statements)
        if (
            statement.kind === "declare" &&
            statement.initializer &&
            !statement.local.reassigned
        ) {
            const initializer = unview(statement.initializer);
            if (initializer.kind === "closure")
                everBound.set(statement.local, initializer.function);
        }
    /**
     * What the function values made so far may read whenever they run: their
     * own reads, and those of every function they run by name or make, the
     * members of the classes they reach, the functions the bindings they
     * read ever hold.
     */
    const later = new Set<IrLocal>();
    const followed = new Set<IrFunction>();
    const followedClasses = new Set<IrClass>();
    const follow = (made: IrFunction): void => {
        const open = [made];
        const followClass = (cls: IrClass | undefined): void => {
            for (
                let current = cls;
                current && !followedClasses.has(current);
                current = current.base
            ) {
                followedClasses.add(current);
                for (const fn of members.get(current) ?? []) open.push(fn);
            }
        };
        for (let fn = open.pop(); fn; fn = open.pop()) {
            if (followed.has(fn)) continue;
            followed.add(fn);
            const summary = summaryOf(fn);
            for (const local of summary.reads) {
                later.add(local);
                const held = everBound.get(local);
                if (held) open.push(held);
            }
            for (const next of summary.makes) open.push(next);
            for (const next of summary.runs) open.push(next);
            for (const cls of summary.classes) followClass(cls);
            followClass(fn.owner);
        }
    };
    const make = (fn: IrFunction): void => {
        if (made.has(fn) || ran.has(fn)) return;
        made.add(fn);
        waiting.add(fn);
        follow(fn);
    };
    const reach = (cls: IrClass | undefined): void => {
        for (let current = cls; current; current = current.base) {
            if (reached.has(current)) return;
            reached.add(current);
            for (const fn of members.get(current) ?? []) make(fn);
        }
    };
    /**
     * Runs one top-level statement: what it does, then every function that
     * runs by name; where any of it is opaque, every function value made
     * by then, and what those run and make in turn.
     */
    const runStatement = (statement: RunSummary): void => {
        const open: IrFunction[] = [];
        let callsAny = false;
        const absorb = (summary: RunSummary): void => {
            for (const local of summary.reads) {
                read.add(local);
                const held = bound.get(local);
                if (held) make(held);
            }
            for (const fn of summary.makes) make(fn);
            for (const cls of summary.classes) reach(cls);
            for (const fn of summary.runs) open.push(fn);
            if (summary.opaque) callsAny = true;
        };
        absorb(statement);
        for (;;) {
            const fn = open.pop();
            if (fn) {
                waiting.delete(fn);
                if (ran.has(fn)) callsAny ||= reachesOpaque(fn);
                else {
                    ran.add(fn);
                    // A member runs on its class or an instance: `this`
                    // reaches the class's other members.
                    reach(fn.owner);
                    absorb(summaryOf(fn));
                }
            } else if (callsAny && waiting.size > 0) {
                for (const made of waiting) open.push(made);
                waiting.clear();
            } else return;
        }
    };

    const initialized = new Set<IrLocal>();
    const settled: IrLocal[] = [];
    const values = new Map<IrLocal, number | boolean>();
    for (const statement of program.entry.body.statements) {
        const constant =
            statement.kind === "declare" &&
            statement.initializer &&
            !statement.local.reassigned
                ? {
                      local: statement.local,
                      initializer: statement.initializer,
                  }
                : undefined;
        const closure = constant && unview(constant.initializer);
        if (constant && closure?.kind === "closure") {
            bound.set(constant.local, closure.function);
            // A function that ran read the binding ahead of it, and
            // holds this value when it runs again.
            if (read.has(constant.local)) make(closure.function);
            continue;
        }
        runStatement(
            runSummary(
                (visit, visitStatement) =>
                    walker(visit, visitStatement).block({
                        statements: [statement],
                    }),
                accessors,
            ),
        );
        if (!constant || read.has(constant.local)) continue;
        if (plainInitializer(constant.initializer, initialized)) {
            initialized.add(constant.local);
            const value = foldedConstant(constant.initializer, values);
            if (value !== undefined) values.set(constant.local, value);
        } else if (!later.has(constant.local)) settled.push(constant.local);
    }
    return { initialized: [...initialized], settled, values };
}

function isConstant(expression: IrExpression): boolean {
    return (
        constantOf(expression) !== undefined || expression.kind === "closure"
    );
}

const bitwiseKinds: ReadonlyMap<IrBinaryOperator, ts.SyntaxKind> = new Map([
    ["<<", ts.SyntaxKind.LessThanLessThanToken],
    [">>", ts.SyntaxKind.GreaterThanGreaterThanToken],
    [">>>", ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken],
    ["&", ts.SyntaxKind.AmpersandToken],
    ["|", ts.SyntaxKind.BarToken],
    ["^", ts.SyntaxKind.CaretToken],
]);

const relationalHelpers: ReadonlyMap<IrBinaryOperator, string> = new Map([
    ["<", "less"],
    [">", "greater"],
    ["<=", "less_equal"],
    [">=", "greater_equal"],
]);

/**
 * Whether a spread may set `name`: the record generation knows it is has
 * it, or generation does not know it.
 */
function generationValueHas(value: IrExpression, name: string): boolean {
    const known = generationValue(value);
    return (
        known === UNKNOWN_AT_GENERATION ||
        (typeof known === "object" && known !== null && name in known)
    );
}

function offscreenMember(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    const type = intrinsicInterface(site.object);
    return type === "OffscreenCanvas" ||
        type === "ImageBitmap" ||
        type === "OffscreenCanvasRenderingContext2D"
        ? type
        : undefined;
}

/**
 * The shared web platform headers a program's rows and loaders reach,
 * in the functions a run reaches (not `absorbed`).
 */
function webHeaders(
    program: IrProgram,
    absorbed: ReadonlySet<IrFunction> | undefined,
): string[] {
    const headers = new Set<string>();
    const add = (name: string): void => {
        const header = IR_INTRINSIC_HEADERS.get(name);
        if (header) headers.add(header);
    };
    for (const fn of program.functions)
        if (!absorbed?.has(fn))
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic"
                ) {
                    const { name, receiver } = expression.callee;
                    add(name);
                    if (abortListenerCall(name, receiver))
                        headers.add(WEB_HEADER);
                    const op = engineCallName(expression);
                    if (op === "exportSceneAsGlb") {
                        headers.add("ir_web_streams.hpp");
                    } else if (op === "loadGltf") {
                        const sourceType =
                            expression.arguments[1]?.value.type.symbol?.getName();
                        if (
                            sourceType === "Blob" ||
                            sourceType === "ArrayBuffer" ||
                            sourceType === "Uint8Array" ||
                            sourceType === "ArrayBufferLike"
                        )
                            headers.add("ir_web_streams.hpp");
                    }
                } else if (expression.kind === "new-intrinsic")
                    add(expression.name);
                // A web global read as a value (`fetch`).
                else if (expression.kind === "global") add(expression.name);
                // An `instanceof` of a web class reads its table.
                else if (
                    expression.kind === "binary" &&
                    expression.operator === "instanceof" &&
                    expression.right.kind === "global"
                )
                    add(expression.right.name);
            });
    return [...headers];
}

/** The longest C++ `convert` keeps the origin of. */
const REVERSIBLE_CHARACTERS = 2000;

/** The longest argument a speculative call of a function value spells in each target's branch and in its fallback; a longer one is evaluated once (`speculativeValueCall`). */
const SPECULATIVE_ARGUMENT_CHARACTERS = 96;

/** The most statements a function every unit defines inline holds, those its loops and branches nest counted (`inlineLeaf`). */
const INLINE_LEAF_STATEMENTS = 20;

/** The most native kinds a read of a dynamic object tests it for (`boxedNativeRead`). */
const MAX_BOXED_KINDS = 4;

/** How much a unit defining what boxed natives answer holds (`dynamicForms`). */
const DYNAMIC_FORMS_UNIT_BYTES = 250_000;

/** Where a unit's declarations hold the closure environments, and the native structs. */
const STRUCT_PHASES = { environment: 1, struct: 1.5 } as const;

/** A generated struct: a native object's, or the environment of a closure. */
interface StructPiece {
    readonly name: string;
    readonly forward: string;
    readonly body: string;
    readonly gcTrace?: string;
    readonly fields: readonly StructPieceField[];
}

interface StructPieceField {
    readonly name: string;
    readonly type: string;
    /** Whether it is the shared cell of a captured variable. */
    readonly cell: boolean;
    /** Whether it is a native object, or none: a list or a map of them needs their struct to be made. */
    readonly direct: boolean;
    /** Whether it may hold a traced edge: neither a number, a boolean nor a string. */
    readonly traced: boolean;
    /**
     * Whether it is value-initialized: a native container takes no
     * initializer, which would need the structs it holds complete there.
     */
    readonly initialized: boolean;
}

/** A reference to a native struct, which a declared type is enough for. */
const DIRECT_REFERENCE = /bbl::js::Ref<native_\d+>/g;

/** The generated structs code makes, and those it reads whole from a dynamic value or a document. */
const CONSTRUCTED = /\b((?:native|env)_\d+)\{|\bmake_ref<(native_\d+)>/g;
const READ_WHOLE = /\bread_(?:native|document|elements)<([^()]*?)>\(/g;
/** The struct whose field a document fills, which makes the structs the field refers to. */
const FIELD_FILLED = /\bread_member<&(native_\d+)::/g;

/** An access site's inline cache: its accessor's name and the cache's kind. */
interface CacheSite {
    readonly name: string;
    readonly kind: "PropertyCache" | "MethodCache";
}

/** The name of the inline caches of the translation unit at `path` (`siteCacheDeclarations`). */
function siteCachesName(path: string): string {
    return `caches_${createHash("sha256").update(path).digest("hex").slice(0, 12)}`;
}

/**
 * The declarations of the access sites sharing one block of their thread
 * (`bbl::ir::SiteCaches`), named `name`: the block, which thread storage
 * holds by one pointer, then each site's accessor, the sites of a kind
 * numbered from zero. No site, no declaration.
 */
function siteCacheDeclarations(
    name: string,
    sites: readonly CacheSite[],
): { readonly block: string; readonly accessors: readonly string[] } {
    const counts = { PropertyCache: 0, MethodCache: 0 };
    const accessors = sites.map(
        (site) =>
            `inline bbl::ir::${site.kind}& ${site.name}() { return ${name}::${site.kind === "PropertyCache" ? "property" : "method"}(${counts[site.kind]++}); }`,
    );
    return {
        block:
            sites.length > 0
                ? `struct ${name}_sites;\nusing ${name} = bbl::ir::SiteCaches<${name}_sites, ${counts.PropertyCache}, ${counts.MethodCache}>;`
                : "",
        accessors,
    };
}

function headerIncludes(headers: readonly string[]): string[] {
    return [...new Set(headers)]
        .sort()
        .map((header) => `#include <bblite/${header}>`);
}

class ProgramEmitter {
    // Collected while spelling, so an inlined operation belongs to its caller's unit.
    private readonly bodyHeaders: string[] = [];
    private readonly shapesByKeys = new Map<string, string>();
    /** The native structs storage holds object literals in, by id. */
    private readonly nativeStructs: ReadonlyMap<number, IrNativeStruct>;
    /** Their fields by name (`structField`). */
    private readonly structFields = new Map<
        number,
        ReadonlyMap<string, StructField>
    >();
    /** The readers of the native records read by index (`recordRead`), by struct. */
    private readonly recordReaders = new Map<number, string>();
    private readonly shapeDefinitions: {
        readonly name: string;
        readonly proto: string;
        readonly body: string;
    }[] = [];
    /** The shapes direct field access checks a class's instances against (`fieldSlot`). */
    private readonly classShapes = new Map<IrClass, string>();
    /**
     * The C++ names whose value nothing changes once declared: the
     * receiver, the temporaries, the plain locals nothing reassigns.
     */
    private readonly unchanging = new Set<string>(["self"]);

    /** The C++ variable identifiers emitted by this emitter, for `evaluatedOnceCpp`. */
    private readonly variableNames = new Set<string>([
        "self",
        STORED_ENGINE_HANDLE_CPP,
    ]);
    /** Each function parameter's answer (`onlyCalled`). */
    private readonly onlyCalledLocals = new Map<IrLocal, boolean>();
    /** Each native container parameter's answer (`readOnlyContainer`). */
    private readonly readOnlyContainers = new Map<IrLocal, boolean>();
    private readonly classNames = new Map<IrClass, string>();
    private readonly functionNames = new Map<IrFunction, string>();
    private readonly constructorNames = new Map<IrClass, string>();
    private readonly constructors = new Set<IrFunction>();
    /** The top level's own locals and the classes' statics, at namespace scope. */
    private readonly globals = new Set<IrLocal>();
    /** The classes' statics: globals no declaration initializes. */
    private readonly statics = new Set<IrLocal>();
    /**
     * The top-level constants of an initializer that runs code which no
     * code reads before their declaration ran (`initializedConstants`),
     * held as a number, a boolean, a native array, typed array or struct:
     * each a `bbl::js::InitializedBinding`, a binding no read checks.
     */
    private readonly settled = new Set<IrLocal>();
    /**
     * The checked top-level constants the C++ scope emission is in read
     * already, each with the reference that read gave and its function
     * (`checkedBinding`), in the order they joined: a block's leave with it.
     */
    private readonly checkedBindings = new Map<
        IrLocal,
        { readonly name: string; readonly function: IrFunction }
    >();
    /**
     * The top-level constants generation knows the value of, each with its
     * C++ value: an `inline constexpr` every unit reads, with no storage,
     * no initialization and nothing to reset (`initializedConstants`).
     */
    private readonly constants = new Map<IrLocal, string>();
    /** The functions taking a receiver: methods, functions reading `this`, and those passing it on. */
    private readonly withSelf = new Set<IrFunction>();
    /** Each function's answer to `inlineLeaf`: false while it is asked, so one that calls itself is none. */
    private readonly inlineLeaves = new Map<IrFunction, boolean>();
    private readonly capturedValues = new Map<IrLocal, boolean>();
    private readonly capturingFunctions = new Map<IrLocal, IrFunction[]>();
    /** The locals several clauses of a `switch` name (`clauseSharedLocals`). */
    private readonly clauseShared = new Set<IrLocal>();
    /** The string locals each function reads through their code units (`findStringIndexes`). */
    private readonly stringIndexes = new Map<IrFunction, Set<IrLocal>>();
    /** The typed-array locals held as values whose elements a native handle reads and writes, each with its C++ element type (`findTypedHandles`). */
    private readonly typedHandles = new Map<IrLocal, string>();
    /** The inline caches of the property and method access sites. */
    private readonly caches: CacheSite[] = [];
    /** The library globals read as values, each one namespace-scope function. */
    private readonly globalValues = new Map<string, string>();
    /** The classes' private names, each a `bbl::ir::PrivateName`; a method read as a value has a `bbl::ir::Method` too. */
    private readonly privateNames = new Map<IrPrivateName, string>();
    private readonly privateMethodValues = new Set<IrPrivateName>();
    /** The stores that define a private field: its class's constructor's (a static one's declaration's) first. */
    private readonly privateDefinitions = new Set<IrPlace>();
    private readonly globalDefinitions: {
        readonly name: string;
        readonly decl: string;
    }[] = [];
    /** Closure function indices whose nominal environment struct `env_N` is referenced. */
    private readonly usedClosureEnvs = new Set<number>();
    /** The names the program's accessors run for (`accessorNames`). */
    private readonly accessorNames: ReadonlySet<string>;
    /** In multi-module programs a body edit must not renumber the next module. */
    private readonly bindingIds = new Map<IrLocal, string>();
    private scopePrefix = "";
    private firstCache = 0;
    private temporaries = 0;
    private labels = 0;
    /** Active scopes tracking whether an IR `await` was emitted within them. */
    private readonly awaitStack: (ts.Node | undefined)[] = [];
    /** The native structs held on the stack, which no reference holds. */
    private readonly stackStructs: StackStructs;

    /** In collect mode, the functions, classes and globals a refusal skipped. */
    private readonly refused = new Set<IrFunction | IrClass | IrLocal>();

    /** The engine spelling of an engine program, over its engine's local. */
    private readonly engineSpellings = new Map<
        string | undefined,
        EngineEmission
    >();
    /** Whether the engine's local is declared at the point emission spells. */
    private engineDeclared = false;
    /** The blocks emission is inside, innermost last (`block`). */
    private readonly openBlocks: IrBlock[] = [];
    /**
     * The block declaring the engine's local while emission is inside it;
     * "closed" once it ended, past which the local is out of C++ scope.
     */
    private engineBlock: IrBlock | "closed" | undefined;

    public constructor(
        private readonly program: IrProgram,
        private readonly storage: IrStorage,
        private readonly engineProgram: EngineProgram | undefined,
    ) {
        this.nativeStructs = new Map(
            storage.nativeStructs().map((struct) => [struct.id, struct]),
        );
        for (const cls of program.classes) {
            this.classNames.set(cls, `class_${cls.id}_${identifier(cls.name)}`);
            this.constructorNames.set(
                cls,
                `construct_${cls.id}_${identifier(cls.name)}`,
            );
            if (cls.construct) this.constructors.add(cls.construct);
            if (cls.keyedMethods.length > 0)
                this.lines(cls, () =>
                    refuse(
                        cls.declaration,
                        "A method of a computed key is not spelled yet.",
                    ),
                );
            for (const local of cls.statics.values()) {
                this.globals.add(local);
                this.statics.add(local);
            }
        }
        for (const fn of program.functions) {
            if (program.modules.length > 1) {
                // Captures keep the declaring function’s prefix, even in another body.
                let slot = 0;
                for (const { local } of fn.parameters)
                    this.bindingIds.set(local, `${fn.id}_${slot++}`);
                for (const local of fn.locals)
                    this.bindingIds.set(local, `${fn.id}_${slot++}`);
            }
            this.functionNames.set(fn, functionCppName(fn));
            for (const local of clauseSharedLocals(fn))
                this.clauseShared.add(local);
            for (const captured of fn.captures) {
                let list = this.capturingFunctions.get(captured);
                if (!list) this.capturingFunctions.set(captured, (list = []));
                list.push(fn);
            }
        }
        for (const statement of program.entry.body.statements)
            if (
                statement.kind === "declare" &&
                !engineProgram?.facts.engineLocals.has(statement.local)
            )
                this.globals.add(statement.local);
        // A global no code can read before its declaration runs needs no
        // binding to check: a plain global, or, where generation knows its
        // value and storage holds it as that number or boolean, no global.
        const constants = initializedConstants(program);
        for (const local of constants.initialized) {
            if (!this.globals.has(local)) continue;
            this.statics.add(local);
            const value = constants.values.get(local);
            const kind = this.heldOf(local);
            if (typeof value === "number" && kind === "number")
                this.constants.set(local, doubleCpp(value));
            else if (typeof value === "boolean" && kind === "boolean")
                this.constants.set(local, String(value));
        }
        for (const local of constants.settled) {
            if (!this.globals.has(local)) continue;
            const kind = this.heldOf(local);
            if (
                kind === "number" ||
                kind === "boolean" ||
                typedOf(kind) !== undefined ||
                elementsOf(kind) !== undefined ||
                structOf(kind) !== undefined
            )
                this.settled.add(local);
        }
        this.findReceivers();
        this.findPrivateNames();
        this.accessorNames = accessorNames(program);
        const spelled = (fn: IrFunction): boolean =>
            !engineProgram?.absorbed.has(fn);
        this.stackStructs = findStackStructs(program, storage, {
            defined: (fn) =>
                fn !== program.entry &&
                !this.constructors.has(fn) &&
                spelled(fn),
            spelled,
            exits: (fn) => !mayFallThrough(fn.body),
            variable: (local) =>
                !this.globals.has(local) && !this.isEngineLocal(local),
            fieldOwner: (object) =>
                this.engineTypeOf(object, true) === undefined &&
                presentEngineHandleKind(unview(object).type) === undefined,
        });
    }

    public emitUnits(entrySource?: string): Omit<EmittedProgram, "undecided"> {
        const entry = this.program.entry;
        if (entry.parameters.length > 0)
            refuse(entry.declaration, "The entry takes no parameters.");
        const spelled = this.program.functions.filter(
            (fn) =>
                fn !== entry &&
                !this.constructors.has(fn) &&
                !this.engineProgram?.absorbed.has(fn),
        );
        const classes = this.classOrder();
        const dynamicClasses = classes.filter(
            (cls) => this.nativeClass(cls) === undefined,
        );
        const listed = new Set([
            ...dynamicClasses.flatMap((cls) => [...cls.methods.values()]),
            ...classes.flatMap(listedMembers),
        ]);
        const functions = spelled.filter(
            (fn) => this.storage.reachable(fn) || listed.has(fn),
        );
        for (const fn of [entry, ...functions, ...this.constructors])
            this.lines(fn, () => {
                // A synchronous engine frame runs no event loop
                // (`standaloneMainCpp`); a realm application's does.
                if (
                    fn.async &&
                    this.engineProgram &&
                    !this.engineProgram.facts.realm
                )
                    refuseEngine(
                        fn.declaration,
                        "An async function in an engine program is not spelled yet.",
                    );
                return [];
            });
        interface UnitPiece {
            readonly source: string;
            readonly headers: readonly string[];
            readonly lines: readonly string[];
            readonly cacheStart: number;
            readonly cacheEnd: number;
        }
        const captureUnit = (
            source: string,
            spell: () => string[],
        ): UnitPiece => {
            const cacheStart = this.caches.length;
            const headerStart = this.bodyHeaders.length;
            const lines = spell();
            const cacheEnd = this.caches.length;
            const headers = this.bodyHeaders.slice(headerStart);
            return { source, lines, headers, cacheStart, cacheEnd };
        };
        const fnUnits = functions.map((fn) =>
            captureUnit(fn.declaration.getSourceFile().fileName, () =>
                this.lines(fn, () => this.functionDefinition(fn)),
            ),
        );
        const clsUnits = classes.map((cls) =>
            captureUnit(cls.declaration.getSourceFile().fileName, () =>
                this.lines(cls, () => this.constructorDefinition(cls)),
            ),
        );
        const thunkUnits = dynamicClasses.map((cls) =>
            captureUnit(cls.declaration.getSourceFile().fileName, () =>
                this.lines(cls, () => this.constructionThunk(cls)),
            ),
        );
        // The leaves every unit defines with the shared declarations
        // (`inlineLeaf`), each with its definition; one whose spelling took
        // a cache or a header stays in its unit.
        const leafDefinitions = new Map<IrFunction, readonly string[]>();
        for (const [index, fn] of functions.entries()) {
            const unit = fnUnits[index]!;
            if (
                unit.lines.length > 0 &&
                unit.cacheStart === unit.cacheEnd &&
                unit.headers.length === 0 &&
                this.inlineLeaf(fn)
            )
                leafDefinitions.set(fn, unit.lines);
        }
        const allUnits = [
            ...fnUnits.filter(
                (_, index) => !leafDefinitions.has(functions[index]!),
            ),
            ...clsUnits,
            ...thunkUnits,
        ];
        const totalDefBytes = allUnits.reduce(
            (sum, u) => sum + u.lines.reduce((s, l) => s + l.length + 1, 0),
            0,
        );
        const frame = this.engineProgram?.frame;
        const realm = frame?.namespace;
        const entryFile = entry.declaration.getSourceFile().fileName;
        const manifestSource = entrySource ?? entryFile;
        const entryKey = resolve(entryFile);

        // Group emitted definitions by their owning TypeScript/JS source file.
        const moduleGroups = new Map<
            string,
            { readonly source: string; readonly pieces: UnitPiece[] }
        >();
        for (const unit of allUnits) {
            if (unit.lines.length === 0) continue;
            const key = resolve(unit.source);
            let group = moduleGroups.get(key);
            if (!group) {
                group = { source: unit.source, pieces: [] };
                moduleGroups.set(key, group);
            }
            group.pieces.push(unit);
        }

        const emptyTemplates = (): ReadonlySet<string> => new Set();
        const zeroTemplateWeight = (): number => 0;
        const scans = new Map<UnitPiece, CodeScan>();
        const scanOf = (piece: UnitPiece): CodeScan => {
            let scan = scans.get(piece);
            if (!scan) {
                scan = scanCode(piece.lines.join("\n"));
                scans.set(piece, scan);
            }
            return scan;
        };
        const moduleParts = [...moduleGroups].map(
            ([key, { source, pieces }]) => ({
                key,
                source,
                parts: packUnitParts(
                    pieces.map((piece) => ({ piece, scan: scanOf(piece) })),
                    emptyTemplates,
                    zeroTemplateWeight,
                    false,
                ).map((part) => part.map(({ piece }) => piece)),
            }),
        );

        const canSplit =
            moduleParts.length > 1 ||
            (moduleParts.length === 1 &&
                (moduleParts[0]!.key !== entryKey ||
                    moduleParts[0]!.parts.length > 1));

        const sharedIncludes = [
            ...(frame
                ? [frame.head]
                : [
                      "// Generated by bblitec's IR pipeline (src/ir/emit-cpp.ts).",
                  ]),
            "#include <bblite/ir_runtime.hpp>",
            // The web platform objects the program reaches (`WEB_HEADERS`).
            ...headerIncludes(
                webHeaders(this.program, this.engineProgram?.absorbed),
            ),
        ];
        const forwardDeclEntries: {
            readonly names: readonly string[];
            readonly text: string;
        }[] = [];
        // A leaf's definition follows every function's declaration, so one
        // leaf calls another whatever their order.
        const leafDefinitionEntries: typeof forwardDeclEntries = [];
        const tagLine = (fn: IrFunction): string =>
            `inline char ${this.functionNames.get(fn)!}_tag = 0;`;
        // The functions no call reaches, which a stored value's call or a
        // dispatch may still name: each inline, for the code that does, its
        // closure's tag apart.
        const defined = new Set(functions);
        const uncalledEntries: typeof forwardDeclEntries = [];
        for (const fn of spelled) {
            if (defined.has(fn)) continue;
            const name = this.functionNames.get(fn)!;
            if (this.isTaggedClosure(fn))
                forwardDeclEntries.push({
                    names: [`${name}_tag`],
                    text: tagLine(fn),
                });
            const stack = this.stackStructs.functions.has(fn);
            const lines = this.lines(fn, () => {
                const heads = new Set([
                    `${this.functionHead(fn)} {`,
                    ...(stack ? [`${this.stackResultHead(fn)} {`] : []),
                    ...(this.boundDefaults(fn)
                        ? [`${this.defaultsHead(fn)} {`]
                        : []),
                ]);
                return this.functionDefinition(fn).map((line) =>
                    heads.has(line) ? `inline ${line}` : line,
                );
            });
            if (lines.length > 0)
                uncalledEntries.push({
                    names: [name, ...(stack ? [this.stackResultName(fn)] : [])],
                    text: lines.join("\n").trimEnd(),
                });
        }
        for (const fn of functions) {
            const settled = this.storage.settled(fn);
            const tagged = this.isTaggedClosure(fn);
            const fnName = this.functionNames.get(fn)!;
            const leaf = leafDefinitions.get(fn);
            // The overload binding a leaf's defaults (`defaultsOverload`).
            const overload = this.lines(fn, () =>
                !settled && this.boundDefaults(fn)
                    ? [this.defaultsHead(fn)]
                    : [],
            )[0];
            const stack = this.stackStructs.functions.has(fn);
            const lines = this.lines(fn, () => [
                `${leaf ? "inline " : ""}${settled ? this.coroutineHead(fn) : this.functionHead(fn)};`,
                ...(overload ? [`${leaf ? "inline " : ""}${overload};`] : []),
                ...(tagged ? [tagLine(fn)] : []),
                ...(stack ? [`${this.stackResultHead(fn)};`] : []),
            ]);
            if (lines.length > 0) {
                forwardDeclEntries.push({
                    names: [
                        settled ? `${fnName}_async` : fnName,
                        ...(tagged ? [`${fnName}_tag`] : []),
                        ...(stack ? [this.stackResultName(fn)] : []),
                    ],
                    text: lines.join("\n"),
                });
                if (leaf)
                    leafDefinitionEntries.push({
                        names: [fnName],
                        // Each of its definitions' heads: its first line,
                        // and its overload's.
                        text: leaf
                            .map((line, index) =>
                                index === 0 || line === `${overload} {`
                                    ? `inline ${line}`
                                    : line,
                            )
                            .join("\n")
                            .trimEnd(),
                    });
            }
        }
        for (const cls of classes) {
            const ctorName = this.constructorNames.get(cls)!;
            const lines = this.lines(cls, () => [
                `${this.constructorHead(cls)};`,
            ]);
            if (lines.length > 0) {
                forwardDeclEntries.push({
                    names: [ctorName],
                    text: lines.join("\n"),
                });
                if (this.nativeClass(cls) === undefined) {
                    forwardDeclEntries.push({
                        names: [`${ctorName}_new`],
                        text: `bbl::ir::Value ${ctorName}_new(bbl::ir::Args arguments);`,
                    });
                }
            }
        }
        const globalEntries = (): {
            readonly name: string;
            readonly externDecl: string;
            readonly sharedDef: string;
            readonly standaloneDef: string;
        }[] => {
            const entries: {
                readonly name: string;
                readonly externDecl: string;
                readonly sharedDef: string;
                readonly standaloneDef: string;
            }[] = [];
            for (const local of this.globals) {
                this.lines(local, () => {
                    const stored = this.storedType(
                        this.storage.representation(local),
                    );
                    const type = this.statics.has(local)
                        ? stored
                        : this.settled.has(local)
                          ? `bbl::js::InitializedBinding<${stored}>`
                          : `bbl::ir::Binding<${stored}>`;
                    const name = this.localBaseName(local);
                    const constant = this.constants.get(local);
                    if (constant !== undefined) {
                        const decl = `inline constexpr ${stored} ${name} = ${constant};`;
                        entries.push({
                            name,
                            externDecl: decl,
                            sharedDef: "",
                            standaloneDef: decl,
                        });
                    } else if (this.lazyGlobal(local)) {
                        const body = `${type}& ${name}() { struct Slot { ${type} value{}; }; return bbl::js::realm_scratch<Slot>().value; }`;
                        entries.push({
                            name,
                            externDecl: `${type}& ${name}();`,
                            sharedDef: body,
                            standaloneDef: `inline ${body}`,
                        });
                    } else {
                        const def = this.statics.has(local)
                            ? `thread_local ${type} ${name}{};`
                            : `thread_local ${type} ${name};`;
                        entries.push({
                            name,
                            externDecl: `extern thread_local ${type} ${name};`,
                            sharedDef: def,
                            standaloneDef: def,
                        });
                    }
                    return [];
                });
            }
            return entries;
        };
        const classDefs = [
            // A native class has no table: its methods are called directly.
            ...dynamicClasses.flatMap((cls) =>
                this.lines(cls, () => this.classDefinition(cls)),
            ),
            ...classes.flatMap((cls) =>
                this.lines(cls, () => this.privateDefinitionsOf(cls)),
            ),
        ];

        const unitCacheLines = (
            name: string,
            sites: readonly CacheSite[],
        ): string[] => {
            const { block, accessors } = siteCacheDeclarations(name, sites);
            return block ? [block, ...accessors] : [];
        };
        const buildStandalone = (entryLines: readonly string[]): string => {
            const bodyHead = [
                ...this.recordReaders.values(),
                ...globalEntries().map((g) => g.standaloneDef),
                ...(this.engineProgram?.facts.engineLocal
                    ? [
                          `thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`,
                      ]
                    : []),
                ...unitCacheLines(siteCachesName("main.cpp"), this.caches),
                ...this.globalDefinitions.map((g) => g.decl),
                ...(this.engineProgram?.native.cpp() ?? []),
                "",
                ...forwardDeclEntries.map((entry) => entry.text),
            ];
            const bodyTail = [
                ...leafDefinitionEntries.map((entry) => entry.text),
                "",
                ...classDefs,
                // The entry's own reads name some too.
                ...this.classShapes.values(),
                ...allUnits.flatMap((u) => u.lines),
                ...entryLines,
            ];
            const named = scanCode(
                [...bodyHead, ...bodyTail].join("\n"),
            ).identifiers;
            const bodySections = [
                ...bodyHead,
                ...uncalledEntries
                    .filter(({ names }) =>
                        names.some((name) => named.has(name)),
                    )
                    .map((entry) => entry.text),
                ...bodyTail,
            ];
            const structs = this.nativeStructDefinitions(bodySections);
            return [
                ...sharedIncludes,
                ...headerIncludes(this.bodyHeaders),
                "",
                ...(realm ? [`namespace ${realm} {`, ""] : []),
                ...(frame?.scene ? [frame.scene] : []),
                ...(frame?.materialFunctions
                    ? [frame.materialFunctions, ""]
                    : []),
                "namespace bbl_program {",
                "",
                ...this.shapeDefinitions.map((s) => `inline ${s.body}`),
                ...structs.before,
                ...bodySections,
                ...structs.after,
                "} // namespace bbl_program",
                frame
                    ? frame.main(
                          this.engineProgram?.facts.realm
                              ? "        bbl::ir::start_entry(&bbl_program::entry);"
                              : "        bbl_program::entry();",
                      )
                    : "\nint main() { return bbl::ir::run(&bbl_program::entry); }\n",
                ...(realm ? [`}  // namespace ${realm}`] : []),
            ].join("\n");
        };

        if (!canSplit) {
            const entryUnit = captureUnit(entryFile, () =>
                this.lines(entry, () => this.entryDefinition()),
            );
            const output = buildStandalone(entryUnit.lines);
            return {
                cpp: output,
                files: new Map([["main.cpp", output]]),
                sourceUnits: [
                    {
                        source: manifestSource,
                        path: "main.cpp",
                        ...(realm ? { realm } : {}),
                    },
                ],
            };
        }

        // Source-module multi-TU layout:
        // - `sources/application.hpp` (or `sources/worker_application.hpp` for a worker realm):
        //   minimal shared includes (and inline material helpers), enabling content-addressed
        //   per-module caching in `native/native-header-cache.cmake`.
        // - `sources/_shared.cpp`: shapes, globals, engine native helpers, `reset_shared_caches()`.
        // - `sources/<stem>[.partN].cpp`: one unit per source module (split only when > budget),
        //   receiving only the declarations it transitively references.
        // - `main.cpp`: `entry`, `frame.scene`, and `main()`.
        const headerPath = realm
            ? "sources/worker_application.hpp"
            : "sources/application.hpp";
        const sharedPath = "sources/_shared.cpp";
        const root = commonSourceDirectory(
            entryFile,
            moduleParts.map(({ key }) => key),
        );
        const usedPaths = new Set<string>(["main.cpp", headerPath, sharedPath]);
        const uniquePath = (stem: string, partIndex: number): string => {
            const suffix = partIndex === 0 ? "" : `.part${partIndex}`;
            let candidate = `${stem}${suffix}.cpp`;
            let n = 1;
            while (usedPaths.has(candidate)) {
                candidate = `${stem}_${n}${suffix}.cpp`;
                n++;
            }
            usedPaths.add(candidate);
            return candidate;
        };

        const sharedCacheNames = new Set<string>();
        const collectCaches = (lines: readonly string[]): void => {
            for (const line of lines) {
                for (const m of cppWithoutPayloads(line).matchAll(
                    /\bcache_\d+(?:_\d+)?\b/g,
                ))
                    sharedCacheNames.add(m[0]);
            }
        };
        collectCaches(this.globalDefinitions.map((g) => g.decl));
        collectCaches(classDefs);
        collectCaches(this.engineProgram?.native.bodies() ?? []);

        /**
         * The caches of the unit at `path` no shared definition reaches:
         * their declarations, and the statement forgetting what they hold.
         */
        const unitLocalCaches = (
            path: string,
            units: readonly {
                readonly cacheStart: number;
                readonly cacheEnd: number;
            }[],
        ): UnitCaches => {
            const sites = units.flatMap((u) =>
                this.caches
                    .slice(u.cacheStart, u.cacheEnd)
                    .filter((site) => !sharedCacheNames.has(site.name)),
            );
            const name = siteCachesName(path);
            return {
                decls: unitCacheLines(name, sites),
                reset: sites.length > 0 ? `${name}::reset();` : undefined,
            };
        };

        interface UnitCaches {
            readonly decls: readonly string[];
            readonly reset: string | undefined;
        }
        /** The function forgetting a unit's caches, which the entry calls on realm teardown. */
        const resetNameFor = (
            path: string,
            localCaches: UnitCaches,
        ): string | undefined =>
            localCaches.reset ? `reset_${siteCachesName(path)}` : undefined;

        interface PlannedUnit {
            readonly source: string;
            readonly path: string;
            readonly pieces: readonly UnitPiece[];
            readonly localCaches: UnitCaches;
            readonly resetName: string | undefined;
        }
        const plannedUnits: PlannedUnit[] = [];
        for (const { source, parts } of moduleParts) {
            const stem = `sources/${sourceUnitStem(root, source)}`;
            for (const [partIndex, pieces] of parts.entries()) {
                const path = uniquePath(stem, partIndex);
                const localCaches = unitLocalCaches(path, pieces);
                plannedUnits.push({
                    source,
                    path,
                    pieces,
                    localCaches,
                    resetName: resetNameFor(path, localCaches),
                });
            }
        }

        const entryCacheStart = this.caches.length;
        const entryHeaderStart = this.bodyHeaders.length;
        const hasControlExit = (block: IrBlock): boolean => {
            for (const stmt of block.statements) {
                if (
                    stmt.kind === "return" ||
                    stmt.kind === "break" ||
                    stmt.kind === "continue"
                )
                    return true;
                if (stmt.kind === "block" && hasControlExit(stmt.body))
                    return true;
                if (
                    stmt.kind === "if" &&
                    (hasControlExit(stmt.then) ||
                        (stmt.otherwise && hasControlExit(stmt.otherwise)))
                )
                    return true;
                if (
                    stmt.kind === "try" &&
                    (hasControlExit(stmt.body) ||
                        (stmt.handler && hasControlExit(stmt.handler)) ||
                        (stmt.finalizer && hasControlExit(stmt.finalizer)))
                )
                    return true;
            }
            return false;
        };
        const canOutlineEntry =
            !entry.async &&
            (!this.engineProgram?.facts.engineLocal ||
                Boolean(this.engineProgram.facts.realm)) &&
            entry.body.statements.every(
                (stmt) =>
                    stmt.kind !== "declare" ||
                    (this.globals.has(stmt.local) && !this.celled(stmt.local)),
            ) &&
            !hasControlExit(entry.body);

        let entryBody: string[];
        const entryStepNames: string[] = [];
        let entryOutlined = false;
        if (canOutlineEntry) {
            const entryScope = this.enteredScope(entry, "void");
            this.findStringIndexes(entry);
            const stmtPieces: UnitPiece[] = [];
            this.openBlocks.push(entry.body);
            try {
                for (const stmt of entry.body.statements) {
                    stmtPieces.push(
                        captureUnit(entryFile, () =>
                            refusalUnit(
                                statementUnit(stmt),
                                () => this.statement(stmt, entryScope),
                                () => [],
                            ),
                        ),
                    );
                }
            } finally {
                this.openBlocks.pop();
                if (this.engineBlock === entry.body)
                    this.engineBlock = "closed";
            }
            entryBody = stmtPieces.flatMap((p) => p.lines);
            const entryBytes = entryBody.reduce(
                (sum, l) => sum + l.length + 1,
                0,
            );
            if (entryBytes > 120_000) {
                entryOutlined = true;
                const chunks: UnitPiece[][] = [];
                let current: UnitPiece[] = [];
                let currentBytes = 0;
                const flushChunk = (): void => {
                    if (current.length === 0) return;
                    chunks.push(current);
                    current = [];
                    currentBytes = 0;
                };
                for (const piece of stmtPieces) {
                    if (piece.lines.length === 0) continue;
                    const pieceBytes = piece.lines.reduce(
                        (s, l) => s + l.length + 1,
                        0,
                    );
                    if (
                        current.length > 0 &&
                        currentBytes + pieceBytes > 80_000
                    )
                        flushChunk();
                    current.push(piece);
                    currentBytes += pieceBytes;
                    if (currentBytes >= 40_000) flushChunk();
                }
                flushChunk();
                // Re-scan caches that entry statements may have emitted inside shared definitions.
                collectCaches(this.globalDefinitions.map((g) => g.decl));
                collectCaches(this.engineProgram?.native.bodies() ?? []);
                for (let k = 0; k < chunks.length; k++) {
                    const chunk = chunks[k]!;
                    const stepName = `entry_step_${k}`;
                    entryStepNames.push(stepName);
                    const path = uniquePath("sources/_entry", k);
                    const localCaches = unitLocalCaches(path, chunk);
                    const wrappedPiece: UnitPiece = {
                        source: entryFile,
                        headers: chunk.flatMap((p) => p.headers),
                        lines: [
                            `void ${stepName}() {`,
                            ...indent(chunk.flatMap((p) => p.lines)),
                            "}",
                            "",
                        ],
                        cacheStart: chunk[0]!.cacheStart,
                        cacheEnd: chunk[chunk.length - 1]!.cacheEnd,
                    };
                    plannedUnits.push({
                        source: entryFile,
                        path,
                        pieces: [wrappedPiece],
                        localCaches,
                        resetName: resetNameFor(path, localCaches),
                    });
                }
            }
        } else {
            entryBody = this.lines(entry, () =>
                this.functionBody(
                    entry,
                    this.enteredScope(entry, entry.async ? "value" : "void"),
                ),
            );
        }

        const unitResetNames = plannedUnits
            .map((u) => u.resetName)
            .filter((name): name is string => name !== undefined);
        // Re-scan caches that the entry may have emitted inside shared definitions.
        collectCaches(this.globalDefinitions.map((g) => g.decl));
        const entryLocalCaches = unitLocalCaches("main.cpp", [
            {
                cacheStart: entryOutlined
                    ? this.caches.length
                    : entryCacheStart,
                cacheEnd: this.caches.length,
            },
        ]);
        const entryLines = this.wrapEntry(
            entryOutlined
                ? entryStepNames.map((name) => `${name}();`)
                : entryBody,
            [
                ...(entryLocalCaches.reset ? [entryLocalCaches.reset] : []),
                "reset_shared_globals();",
                "reset_shared_caches();",
                ...unitResetNames.map((name) => `${name}();`),
            ],
        );
        const sharedCachesName = "caches_shared";
        const sharedSites = this.caches.filter((site) =>
            sharedCacheNames.has(site.name),
        );
        const sharedCaches = siteCacheDeclarations(
            sharedCachesName,
            sharedSites,
        );

        // Index every shared declaration by its declared identifier(s) and phase
        // so each translation unit receives only what it transitively reaches.
        interface DeclEntry {
            readonly phase: number;
            readonly names: readonly string[];
            readonly text: string;
            readonly always?: boolean;
            readonly struct?: StructPiece;
        }
        const declEntries: DeclEntry[] = [];
        const addDecl = (
            phase: number,
            names: readonly string[],
            text: string,
            facts: Pick<DeclEntry, "always" | "struct"> = {},
        ): void => {
            if (!text) return;
            declEntries.push({ phase, names, text, ...facts });
        };

        // Phases 0, 1, 1.5, 2: closure environments and native structs (forward decl, body, gc_trace).
        const { memberPieces, structPieces, functionPieces, envPieces } =
            this.nativePieces();
        for (const name of this.callableKinds.values())
            addDecl(0, [name], `struct ${name};`);
        for (const piece of functionPieces) {
            addDecl(2, [piece.name], piece.prototypes);
        }
        for (const [phase, pieces] of [
            [STRUCT_PHASES.environment, envPieces],
            [STRUCT_PHASES.struct, structPieces],
        ] as const)
            for (const piece of pieces) {
                addDecl(0, [piece.name], piece.forward);
                addDecl(phase, [piece.name], piece.body, { struct: piece });
            }
        // What traces a struct, and what boxed structs and functions answer,
        // is defined once, in units of its own (`dynamicForms`).
        for (const piece of memberPieces)
            addDecl(
                2,
                [piece.name, piece.name.replace("native_", "native_class_")],
                piece.prototypes,
            );
        const dynamicForms = [
            ...[...functionPieces, ...memberPieces].map((piece) => piece.body),
            ...[...envPieces, ...structPieces].flatMap(({ gcTrace }) =>
                gcTrace ? [gcTrace.replace(/^inline /, "")] : [],
            ),
        ];

        // Phase 3: shape prototypes (bodies in `sources/_shared.cpp`).
        const shapeBodies: string[] = [];
        for (const shape of this.shapeDefinitions) {
            addDecl(3, [shape.name], shape.proto);
            shapeBodies.push(shape.body);
        }

        // Phase 4: record readers.
        for (const [structId, reader] of this.recordReaders.entries()) {
            addDecl(4, [`native_${structId}_at`], reader);
        }

        // Phase 5: globals (definitions in `sources/_shared.cpp`).
        const globalBodies: string[] = [];
        for (const g of globalEntries()) {
            addDecl(5, [g.name], g.externDecl);
            if (g.sharedDef) globalBodies.push(g.sharedDef);
        }
        if (this.engineProgram?.facts.engineLocal) {
            addDecl(
                5,
                [STORED_ENGINE_HANDLE_CPP],
                `extern thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`,
            );
        }

        // Phase 6: shared inline caches, their block first.
        addDecl(6, [sharedCachesName], sharedCaches.block);
        for (const [index, site] of sharedSites.entries()) {
            addDecl(6, [site.name], sharedCaches.accessors[index]!);
        }

        // Phase 7: engine native helper prototypes (bodies in `sources/_shared.cpp`).
        for (const [name, def] of this.engineProgram?.native.entries() ?? []) {
            addDecl(7, [name], def.prototype);
        }

        // Phase 8: function, constructor, and dynamic-thunk forward declarations.
        for (const entry of forwardDeclEntries) {
            addDecl(8, entry.names, entry.text);
        }

        // Phase 8.5: the inline definitions, the uncalled functions' first.
        for (const entry of [...uncalledEntries, ...leafDefinitionEntries]) {
            addDecl(8.5, entry.names, entry.text);
        }

        // Phase 9: inline library-global helpers (`firstUseGlobal`).
        for (const global of this.globalDefinitions) {
            addDecl(9, [global.name], global.decl);
        }

        // Phase 10: dynamic class tables (in base-before-derived order), private names, class shapes.
        for (const cls of dynamicClasses) {
            const lines = this.lines(cls, () => this.classDefinition(cls));
            if (lines.length === 0) continue;
            const thunkNames: string[] = [];
            for (const method of cls.methods.values())
                thunkNames.push(`${this.functionNames.get(method)!}_thunk`);
            for (const accessor of cls.accessors.values()) {
                if (accessor.get)
                    thunkNames.push(
                        `${this.functionNames.get(accessor.get)!}_thunk`,
                    );
                if (accessor.set)
                    thunkNames.push(
                        `${this.functionNames.get(accessor.set)!}_thunk`,
                    );
            }
            addDecl(
                10,
                [this.classNames.get(cls)!, ...thunkNames],
                lines.join("\n"),
            );
        }
        for (const cls of classes) {
            const lines = this.lines(cls, () => this.privateDefinitionsOf(cls));
            if (lines.length === 0) continue;
            const names: string[] = [];
            for (const priv of cls.privates) {
                const spelled = this.privateNames.get(priv)!;
                names.push(spelled, `${spelled}_method`);
                if (
                    priv.member.kind === "method" &&
                    this.privateMethodValues.has(priv)
                ) {
                    names.push(
                        `${this.functionNames.get(priv.member.function)!}_thunk`,
                    );
                }
            }
            addDecl(10, names, lines.join("\n"));
        }
        for (const [cls, line] of this.classShapes) {
            addDecl(10, [`class_shape_${cls.id}`], line);
        }

        const byName = new Map<string, number[]>();
        const alwaysSelected: number[] = [];
        for (let i = 0; i < declEntries.length; i++) {
            const entryDecl = declEntries[i]!;
            if (entryDecl.always) alwaysSelected.push(i);
            for (const name of entryDecl.names) {
                const list = byName.get(name);
                if (list) list.push(i);
                else byName.set(name, [i]);
            }
        }
        /**
         * What a declaration reaches: `whole` where it names a type, and,
         * of a struct's field holding a reference, the forward declaration
         * alone (`named`: the type itself, where the unit names the field,
         * which it must to read through it).
         */
        interface DeclReach {
            readonly whole: readonly number[];
            readonly named: readonly (readonly [string, readonly number[]])[];
            /** The names code in it may read through. */
            readonly identifiers: readonly string[];
            /**
             * What a struct's lists and maps refer to, which making one
             * needs whole, and all its fields do, which reading one does.
             */
            readonly contained: readonly number[];
            readonly referenced: readonly number[];
            readonly makes: readonly string[];
            readonly reads: readonly string[];
            readonly fills: readonly string[];
        }
        type Made = Pick<DeclReach, "makes" | "reads" | "fills">;
        const madeIn = (cpp: string): Made => {
            const text = cppWithoutPayloads(cpp);
            return {
                fills: [
                    ...new Set(
                        [...text.matchAll(FIELD_FILLED)].map(
                            ([, struct]) => struct!,
                        ),
                    ),
                ],
                makes: [
                    ...new Set(
                        [...text.matchAll(CONSTRUCTED)].map(
                            ([, literal, made]) => (literal ?? made)!,
                        ),
                    ),
                ],
                reads: [
                    ...new Set(
                        [...text.matchAll(READ_WHOLE)].flatMap(
                            ([, type]) => type!.match(/\bnative_\d+\b/g) ?? [],
                        ),
                    ),
                ],
            };
        };
        const nothing = {
            contained: [],
            referenced: [],
            makes: [],
            reads: [],
            fills: [],
        };
        const declaring = (identifiers: readonly string[]): number[] =>
            identifiers.flatMap((ident) => byName.get(ident) ?? []);
        const declReach = declEntries.map((entryDecl): DeclReach => {
            const targetsOf = (text: string): number[] =>
                declaring([...scanCode(text).identifiers]);
            const { struct } = entryDecl;
            // A forward declaration names its type alone.
            if (entryDecl.phase === 0)
                return { whole: [], named: [], identifiers: [], ...nothing };
            if (!struct) {
                const identifiers = [...scanCode(entryDecl.text).identifiers];
                return {
                    ...nothing,
                    whole: [...new Set(declaring(identifiers))],
                    named: [],
                    identifiers,
                    ...madeIn(entryDecl.text),
                };
            }
            const whole = new Set(declaring(entryDecl.names));
            const contained = new Set<number>();
            const allReferenced = new Set<number>();
            const named: [string, number[]][] = [];
            for (const { name, type, direct } of struct.fields) {
                const targets = targetsOf(type);
                const rest = type.replaceAll(DIRECT_REFERENCE, "");
                const held = new Set(rest === type ? targets : targetsOf(rest));
                const referenced: number[] = [];
                for (const target of targets)
                    if (held.has(target) || declEntries[target]!.phase === 0)
                        whole.add(target);
                    else referenced.push(target);
                if (referenced.length === 0) continue;
                // A captured reference is read by the closure's function,
                // whose prototype names its type; making the closure needs
                // what a captured list refers to.
                if (entryDecl.phase === STRUCT_PHASES.environment) {
                    if (!direct) for (const each of referenced) whole.add(each);
                    continue;
                }
                named.push([name, referenced]);
                for (const each of referenced) {
                    allReferenced.add(each);
                    if (!direct) contained.add(each);
                }
            }
            return {
                whole: [...whole],
                named,
                identifiers: [],
                contained: [...contained],
                referenced: [...allReferenced],
                makes: [],
                reads: [],
                fills: [],
            };
        });
        const selectDecls = (
            lines: readonly string[],
            scans: readonly CodeScan[],
        ): string[] => {
            const selected = new Set<number>(alwaysSelected);
            const queue: number[] = [...alwaysSelected];
            const select = (targets: readonly number[]): void => {
                for (const target of targets)
                    if (!selected.has(target)) {
                        selected.add(target);
                        queue.push(target);
                    }
            };
            // The names read through, and the references waiting for one.
            const names = new Set<string>();
            const waiting = new Map<string, (readonly number[])[]>();
            const name = (ident: string): void => {
                if (names.has(ident)) return;
                names.add(ident);
                for (const targets of waiting.get(ident) ?? []) select(targets);
                waiting.delete(ident);
            };
            const structNamed = (ident: string): number | undefined =>
                byName.get(ident)?.find((each) => declEntries[each]!.struct);
            const made = new Set<string>();
            const read = new Set<number>();
            const readWhole = (struct: number | undefined): void => {
                if (struct === undefined || read.has(struct)) return;
                read.add(struct);
                select([struct]);
                for (const each of declReach[struct]!.referenced)
                    if (declEntries[each]!.struct) readWhole(each);
                    else select([each]);
            };
            const filled = new Set<string>();
            const makes = (code: Made): void => {
                for (const ident of code.makes) {
                    if (made.has(ident)) continue;
                    made.add(ident);
                    const struct = structNamed(ident);
                    if (struct !== undefined)
                        select(declReach[struct]!.contained);
                }
                for (const ident of code.fills) {
                    if (filled.has(ident)) continue;
                    filled.add(ident);
                    const struct = structNamed(ident);
                    if (struct === undefined) continue;
                    for (const each of declReach[struct]!.referenced) {
                        select([each]);
                        select(declReach[each]!.contained);
                    }
                }
                for (const ident of code.reads) readWhole(structNamed(ident));
            };
            for (const { identifiers } of scans)
                for (const ident of identifiers) {
                    name(ident);
                    select(byName.get(ident) ?? []);
                }
            makes(madeIn(lines.join("\n")));
            while (queue.length > 0) {
                const reach = declReach[queue.pop()!]!;
                reach.identifiers.forEach(name);
                select(reach.whole);
                makes(reach);
                for (const [field, targets] of reach.named) {
                    if (names.has(field)) select(targets);
                    else {
                        const list = waiting.get(field);
                        if (list) list.push(targets);
                        else waiting.set(field, [targets]);
                    }
                }
            }
            const ordered = [...selected].sort(
                (a, b) =>
                    declEntries[a]!.phase - declEntries[b]!.phase || a - b,
            );
            return ordered.map((i) => declEntries[i]!.text);
        };

        const wrapRealm = (lines: readonly string[]): string[] =>
            realm
                ? [
                      `namespace ${realm} {`,
                      "",
                      ...lines,
                      `}  // namespace ${realm}`,
                  ]
                : [...lines];

        const applicationHpp = [
            "#pragma once",
            ...sharedIncludes,
            "",
            ...(frame?.sceneRegistrationPrototype
                ? [
                      "namespace bblscene {",
                      frame.sceneRegistrationPrototype,
                      "}  // namespace bblscene",
                      "",
                  ]
                : []),
            ...(frame?.materialFunctions ? [frame.materialFunctions, ""] : []),
        ].join("\n");

        const files = new Map<string, string>();
        const sourceUnits: SourceUnit[] = [
            {
                source: manifestSource,
                path: "main.cpp",
                ...(realm ? { realm } : {}),
            },
            {
                source: manifestSource,
                path: sharedPath,
                ...(realm ? { realm } : {}),
            },
        ];
        files.set(headerPath, applicationHpp);

        const chunkedResetHelper = (
            fnName: string,
            stmts: readonly string[],
        ): string[] => {
            if (stmts.length <= 250) {
                return [`void ${fnName}() { ${stmts.join(" ")} }`];
            }
            const helpers: string[] = [];
            const calls: string[] = [];
            for (let i = 0; i < stmts.length; i += 250) {
                const sub = `${fnName}_${helpers.length}`;
                helpers.push(
                    `static void ${sub}() { ${stmts.slice(i, i + 250).join(" ")} }`,
                );
                calls.push(`${sub}();`);
            }
            return [...helpers, `void ${fnName}() { ${calls.join(" ")} }`];
        };
        const sharedBodyLines = [
            ...shapeBodies,
            ...globalBodies,
            ...(this.engineProgram?.facts.engineLocal
                ? [
                      `thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`,
                  ]
                : []),
            ...(this.engineProgram?.native.bodies() ?? []),
            ...chunkedResetHelper("reset_shared_globals", this.globalResets()),
            `void reset_shared_caches() { ${sharedSites.length > 0 ? `${sharedCachesName}::reset(); ` : ""}}`,
        ];
        // `own`: the unit's lines before its pieces'.
        const unitCpp = (
            path: string,
            own: readonly string[],
            pieces: readonly UnitPiece[] = [],
        ): string => {
            const lines = [...own, ...pieces.flatMap((piece) => piece.lines)];
            return [
                "// Generated by bblitec's IR pipeline. Do not edit.",
                `#include "${relative(dirname(path), headerPath).replaceAll("\\", "/")}"`,
                ...headerIncludes(pieces.flatMap((piece) => piece.headers)),
                "",
                ...wrapRealm([
                    "namespace bbl_program {",
                    "",
                    ...selectDecls(lines, [
                        scanCode(own.join("\n")),
                        ...pieces.map(scanOf),
                    ]),
                    "",
                    ...lines,
                    "",
                    "} // namespace bbl_program",
                ]),
                "",
            ].join("\n");
        };
        files.set(sharedPath, unitCpp(sharedPath, sharedBodyLines));

        let forms: string[] = [];
        let formsBytes = 0;
        let formsUnits = 0;
        const flushForms = (): void => {
            if (forms.length === 0) return;
            const path = uniquePath("sources/_dynamic", formsUnits++);
            files.set(path, unitCpp(path, forms));
            sourceUnits.push({
                source: manifestSource,
                path,
                ...(realm ? { realm } : {}),
            });
            forms = [];
            formsBytes = 0;
        };
        for (const form of dynamicForms) {
            if (formsBytes + form.length > DYNAMIC_FORMS_UNIT_BYTES)
                flushForms();
            forms.push(form);
            formsBytes += form.length;
        }
        flushForms();

        for (const unit of plannedUnits) {
            files.set(
                unit.path,
                unitCpp(
                    unit.path,
                    [
                        ...unit.localCaches.decls,
                        ...(unit.resetName
                            ? [
                                  `void ${unit.resetName}() { ${unit.localCaches.reset} }`,
                              ]
                            : []),
                    ],
                    unit.pieces,
                ),
            );
            sourceUnits.push({
                source: unit.source,
                path: unit.path,
                ...(realm ? { realm } : {}),
            });
        }

        const entryBodyLines = [...entryLocalCaches.decls, ...entryLines];
        const mainText = frame
            ? frame.main(
                  this.engineProgram?.facts.realm
                      ? "        bbl::ir::start_entry(&bbl_program::entry);"
                      : "        bbl_program::entry();",
              )
            : "\nint main() { return bbl::ir::run(&bbl_program::entry); }\n";
        const mainLines = [...entryBodyLines, mainText];
        const mainCpp = [
            "// Generated by bblitec's IR pipeline. Do not edit.",
            `#include "${headerPath}"`,
            ...(entryOutlined
                ? []
                : headerIncludes(this.bodyHeaders.slice(entryHeaderStart))),
            "",
            ...wrapRealm([
                ...(frame?.scene ? [frame.scene] : []),
                "namespace bbl_program {",
                "",
                ...selectDecls(mainLines, [scanCode(mainLines.join("\n"))]),
                "void reset_shared_globals();",
                "void reset_shared_caches();",
                ...unitResetNames.map((name) => `void ${name}();`),
                ...entryStepNames.map((name) => `void ${name}();`),
                "",
                ...entryBodyLines,
                "} // namespace bbl_program",
                mainText,
            ]),
            "",
        ].join("\n");
        files.set("main.cpp", mainCpp);

        // Keep standalone `cpp` projection for small programs and unit-test
        // inspections without doubling memory on very large applications.
        const standaloneCpp =
            totalDefBytes <= 2_000_000
                ? buildStandalone(this.wrapEntry(entryBody))
                : mainCpp;
        return { cpp: standaloneCpp, files, sourceUnits };
    }

    // ── classes ───────────────────────────────────────────────────────

    /**
     * The lines `spell` spells for a function, class or global; in collect
     * mode, none once one of its spellings refused (`refusalUnit`).
     */
    private lines(
        owner: IrFunction | IrClass | IrLocal,
        spell: () => string[],
    ): string[] {
        if (this.refused.has(owner)) return [];
        return refusalUnit(owner.declaration, spell, () => {
            this.refused.add(owner);
            return [];
        });
    }

    /** The classes, each after its base: a class table names its base's. */
    private classOrder(): IrClass[] {
        const ordered: IrClass[] = [];
        const visit = (cls: IrClass): void => {
            if (ordered.includes(cls)) return;
            if (cls.base) visit(cls.base);
            ordered.push(cls);
        };
        this.program.classes.forEach(visit);
        return ordered;
    }

    /** Whether a `Held` value can cross the dynamic `bbl::ir::Value` boundary. */
    private isDynamicBoxable(kind: Held): boolean {
        if (typeof kind === "string") return kind !== "dataview";
        if (kind.kind === "handle") return true;
        const inner = optionalOf(kind)?.value;
        if (inner) return this.isDynamicBoxable(inner);
        const closure = closureOf(kind);
        if (closure !== undefined)
            return this.storage.boxedFunction(this.closureFunction(closure));
        const reference = functionRefOf(kind);
        if (reference)
            return (
                this.isDynamicBoxable(reference.result) &&
                reference.parameters.every((each) =>
                    this.isDynamicBoxable(each),
                )
            );
        const variant = variantOf(kind);
        if (variant)
            return variant.members.every(
                (member) => member !== "json" && this.isDynamicBoxable(member),
            );
        return structOf(kind) !== undefined || containerOf(kind);
    }

    /** The native structs a dynamic place holds: each answers a dynamic access of its members (`nativeMemberPieces`). */
    private readonly boxedStructs = new Set<number>();

    /** The native functions a dynamic place holds, by their environment's name: each has a dynamic form (`boxedFunctionPieces`). */
    private readonly boxedFunctions = new Map<string, Held>();

    /**
     * The functions a dynamic place reaches which the analysis gave no dynamic
     * form, each with the way it is reached: the analysis alone decides what
     * is dynamic, so each is a place it does not know of.
     */
    readonly undecidedDynamic = new Map<string, string>();

    /**
     * Whether the dynamic forms are being spelled: what one's members reach
     * is recorded with it, as reached where a dynamic place holds it alone.
     */
    private spellingForms = false;

    /** The structs and functions a value put in a dynamic place reaches: dynamic code may ask them anything. */
    private readonly reachedBoxed = new Set<number | string>();

    /**
     * Records the structs and functions a value held as `kind` reaches from a
     * dynamic place; `way` says how, from the operation that holds it there.
     * One only `read` back from such a place is asked nothing dynamically.
     */
    private reachesDynamic(kind: Held, way: string, read = false): void {
        if (typeof kind === "string") return;
        const known = (id: number | string, recorded: boolean): boolean => {
            if (recorded && (read || this.reachedBoxed.has(id))) return true;
            if (!read) this.reachedBoxed.add(id);
            return false;
        };
        const closure = closureOf(kind);
        const reference = functionRefOf(kind);
        if (closure !== undefined || reference) {
            if (!this.isDynamicBoxable(kind)) {
                if (read) return;
                const { declaration, name } = reference
                    ? { declaration: undefined, name: formatHeld(kind) }
                    : this.closureFunction(closure!);
                this.undecidedDynamic.set(
                    `${name}${declaration ? ` at ${irSite(declaration)}` : ""}`,
                    way,
                );
                return;
            }
            const name = reference
                ? this.callableKind(reference)
                : this.heldType(kind);
            if (known(name, this.boxedFunctions.has(name))) return;
            this.boxedFunctions.set(name, kind);
            const parameters = reference
                ? reference.parameters
                : this.closureFunction(closure!).parameters.map((parameter) =>
                      this.localHeld(parameter.local),
                  );
            for (const each of [this.calledResult(kind), ...parameters])
                this.reachesDynamic(each, `${way} > ${name}()`, read);
            return;
        }
        const struct = structOf(kind);
        if (struct !== undefined) {
            if (known(struct, this.boxedStructs.has(struct))) return;
            this.boxedStructs.add(struct);
            for (const field of this.nativeStruct(struct).fields) {
                const kind = this.storedHeld(field.representation);
                this.reachesDynamic(
                    getterProperty(field.name) === undefined
                        ? kind
                        : this.calledResult(kind),
                    `${way} > native_${struct}.${field.name}`,
                    read,
                );
            }
            const cls = this.structClass(struct);
            for (const member of [
                ...(cls?.methods.values() ?? []),
                ...[...(cls?.accessors.values() ?? [])].flatMap(
                    (accessor) => accessor.get ?? [],
                ),
            ])
                this.reachesDynamic(
                    held(this.resultRepresentation(member)),
                    `${way} > native_${struct}.${member.name}`,
                    read,
                );
            return;
        }
        for (const inner of [
            optionalOf(kind)?.value,
            elementsOf(kind),
            entriesOf(kind)?.key,
            entriesOf(kind)?.value,
            dictionaryOf(kind),
            membersOf(kind),
            ...(variantOf(kind)?.members ?? []),
        ])
            if (inner) this.reachesDynamic(inner, way, read);
    }

    /** How a call of the function held as `kind` holds its result. */
    private calledResult(kind: Held): Held {
        const callee = optionalOf(kind)?.value ?? kind;
        const closure = closureOf(callee);
        return closure === undefined
            ? (functionRefOf(callee)?.result ?? "value")
            : held(this.resultRepresentation(this.closureFunction(closure)));
    }

    /** A native value in a dynamic place (`bbl::ir::box_native`). */
    private boxNative(cpp: string, from: Held, node: ts.Node): string {
        if (!this.isDynamicBoxable(from))
            return refuse(
                node,
                `A native ${formatHeld(from)} is used as a value; storage holds no conversion.`,
            );
        this.reachesDynamic(
            from,
            `boxed at ${irSite(node)}`,
            this.spellingForms,
        );
        return `bbl::ir::box_native(${cpp}${optionalOf(from)?.absent === "null" ? ", true" : ""})`;
    }

    /** The native value a dynamic place holds (`bbl::ir::unbox_native`, `bbl::ir::read_native`). */
    private unboxNative(cpp: string, to: Held, node: ts.Node): string {
        if (!this.isDynamicBoxable(to))
            return refuse(
                node,
                `A value is used as a native ${formatHeld(to)}; storage holds no conversion.`,
            );
        this.reachesDynamic(to, `read back at ${irSite(node)}`, true);
        // Plain data may be a value the analysis does not follow, read as
        // what its place's type says.
        const data = !unboxedTypes.has(to) && this.isData(to);
        if (data) this.readsData(to);
        return `bbl::ir::${data ? "read" : "unbox"}_native<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
    }

    /** Each signature a group of functions is held as, by its spelling: the name of its type. */
    private readonly callableKinds = new Map<string, string>();

    /** The type naming a `FunctionRef`'s signature, which its dynamic form is found by. */
    private callableKind(
        reference: NonNullable<ReturnType<typeof functionRefOf>>,
    ): string {
        const signature = [reference.result, ...reference.parameters]
            .map(formatHeld)
            .join();
        const known = this.callableKinds.get(signature);
        if (known) return known;
        const name = `callable_${this.callableKinds.size}`;
        this.callableKinds.set(signature, name);
        return name;
    }

    /**
     * The dynamic form of a boxed native function (`bbl::ir::box_native`):
     * a function value of its identity that calls it with the arguments it
     * unboxes, tagged for `native_if` to read the native one back.
     */
    private boxedFunctionPieces(): {
        readonly name: string;
        readonly prototypes: string;
        readonly body: string;
    }[] {
        const { declaration: node } = this.program.entry;
        // Spelling one may reach others: a function it takes or returns.
        const pieces: ReturnType<typeof this.boxedFunctionPieces> = [];
        for (const [name, kind] of this.boxedFunctions) {
            const type = this.heldType(kind);
            const boxed = `bbl::ir::Value boxed_function([[maybe_unused]] const ${type}& function)`;
            const tag = `const void* function_tag(std::type_identity<${type}>)`;
            const reference = functionRefOf(kind);
            const closure = closureOf(kind);
            const fn =
                closure === undefined
                    ? undefined
                    : this.closureFunction(closure);
            const call = fn
                ? this.dynamicCallBody(fn, fn.declaration)
                : this.returnedValue(
                      `environment(${reference!.parameters
                          .map((parameter, index) =>
                              unboxedTypes.has(parameter)
                                  ? `bbl::ir::shared_argument<${this.heldType(parameter)}>(arguments, ${index})`
                                  : this.convert(
                                        `bbl::ir::argument(arguments, ${index})`,
                                        "value",
                                        parameter,
                                        node,
                                    ),
                          )
                          .join(", ")})`,
                      reference!.result,
                      node,
                  );
            pieces.push({
                name,
                prototypes: `${boxed};\n${tag};`,
                body: [
                    `${tag} {`,
                    ...(fn
                        ? [`    return &${this.functionNames.get(fn)!}_tag;`]
                        : ["    static char tag = 0;", "    return &tag;"]),
                    "}",
                    `${boxed} {`,
                    `    return bbl::ir::Value(bbl::ir::Function(function.identity(), bbl::js::make_tagged_closure(function_tag(std::type_identity<${type}>{}), function, ${dynamicInvoker(call)})));`,
                    "}",
                ].join("\n"),
            });
        }
        return pieces;
    }

    /**
     * What a boxed native struct answers a dynamic access with: a read, a
     * store and an `in` test by key (`native_get`, `native_set`,
     * `native_has`), found through its namespace.
     */
    private nativeMemberPieces(): {
        readonly name: string;
        readonly prototypes: string;
        readonly body: string;
    }[] {
        return [...this.boxedStructs].map((id) => {
            const struct = this.nativeStruct(id);
            const name = `native_${id}`;
            const reference = `const bbl::js::Ref<${name}>& object`;
            const get = `std::optional<bbl::ir::Value> native_get([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
            const set = `bool native_set([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key, [[maybe_unused]] const bbl::ir::Value& value)`;
            const has = `std::optional<bool> native_has([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
            const remove = `bool native_remove([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
            const list = `void native_keys([[maybe_unused]] ${reference}, [[maybe_unused]] std::vector<std::string_view>& keys)`;
            const reads: string[] = [];
            const stores: string[] = [];
            const tests: string[] = [];
            /** The tests of fields the keys the object keeps leave out. */
            const hiddenTests: string[] = [];
            const removals: string[] = [];
            // The tests telling whether the object has each key: a field's
            // own, a getter's of the same name.
            const keys = new Map<string, string[]>();
            const own = (key: string, present: string): void => {
                const tests = keys.get(key);
                if (tests) tests.push(present);
                else keys.set(key, [present]);
            };
            const at = (key: string, answer: string): string =>
                `    if (key == ${stringLiteral(key)}) ${answer}`;
            const accessors = this.structClass(id)?.accessors;
            const node = this.program.entry.declaration;
            for (const [key, accessor] of accessors ?? []) {
                if (
                    accessor.get &&
                    this.isDynamicBoxable(
                        held(this.resultRepresentation(accessor.get)),
                    )
                )
                    reads.push(
                        at(
                            key,
                            `return ${this.convert(`${this.functionNames.get(accessor.get)!}(bbl::js::Ref<${name}>(object))`, held(this.resultRepresentation(accessor.get)), "value", node)};`,
                        ),
                    );
            }
            if (struct.length !== undefined)
                reads.push(
                    at(
                        "length",
                        `return bbl::ir::Value(${struct.length.toFixed(1)});`,
                    ),
                );
            const cls = this.structClass(id);
            for (const key of [
                ...(accessors?.keys() ?? []),
                ...(cls?.methods.keys() ?? []),
                ...(struct.length === undefined ? [] : ["length"]),
            ])
                tests.push(at(key, "return true;"));
            for (const field of struct.fields) {
                const property = getterProperty(field.name);
                if (property === undefined) continue;
                const given = this.nativeGetterRead(
                    id,
                    "object",
                    field.name,
                    node,
                );
                const { present } = given;
                own(property, present);
                if (given.held === "void" || this.isDynamicBoxable(given.held))
                    reads.push(
                        at(
                            property,
                            `{ if (${present}) return ${this.convertSpelled(given, "value", node)}; }`,
                        ),
                    );
                tests.push(at(property, `{ if (${present}) return true; }`));
            }
            for (const [index, field] of struct.fields.entries()) {
                if (
                    accessors?.has(field.name) ||
                    getterProperty(field.name) !== undefined
                )
                    continue;
                const kind = this.storedHeld(field.representation);
                if (isElidedNeverSetField(struct, field)) {
                    if (!field.unset) {
                        own(field.name, "true");
                        tests.push(at(field.name, "return true;"));
                    }
                    reads.push(
                        at(
                            field.name,
                            struct.keyed
                                ? "return bbl::ir::unnamed_member(object->keys_, key).value_or(bbl::ir::Value());"
                                : "return bbl::ir::Value();",
                        ),
                    );
                    continue;
                }
                const cpp = `object->${nativeFieldName(field.name, index)}`;
                const isSet = this.fieldPresent(cpp, kind, field);
                own(field.name, isSet);
                tests.push(at(field.name, `return ${isSet};`));
                if (field.name === PROXIED_FIELD)
                    hiddenTests.push(tests.at(-1)!);
                removals.push(
                    at(
                        field.name,
                        `{ ${this.fieldRemoval(id, field.name, "object")} return true; }`,
                    ),
                );
                // A clone reads a view of bytes as the native one it is.
                if (kind !== "dataview" && !this.isDynamicBoxable(kind)) {
                    const refusal = `throw bbl::ir::Unsupported(${stringLiteral(`The property ${field.name}, a native ${formatHeld(kind)}, has no dynamic form.`)});`;
                    reads.push(at(field.name, refusal));
                    stores.push(at(field.name, refusal));
                    continue;
                }
                reads.push(
                    at(
                        field.name,
                        `return ${kind === "dataview" ? `bbl::ir::box_native(${cpp})` : this.convert(cpp, kind, "value", node)};`,
                    ),
                );
                stores.push(
                    at(
                        field.name,
                        `{ ${struct.keyed && field.unset ? addKeyCpp("object", field.name) : ""}${cpp} = ${kind === "dataview" ? `bbl::ir::read_native<${this.heldType(kind)}>(value, ${stringLiteral(irSite(node))})` : this.convert("value", "value", kind, node)}; return true; }`,
                    ),
                );
            }
            return {
                name,
                prototypes: `${get};\n${set};\n${has};\n${remove};\n${list};${cls ? `\nextern const bbl::ir::Class native_class_${id};\nconst bbl::ir::Class* native_class(${reference});` : ""}`,
                body: [
                    `${get} {`,
                    ...reads,
                    struct.keyed
                        ? "    return bbl::ir::unnamed_member(object->keys_, key);"
                        : "    return std::nullopt;",
                    "}",
                    `${set} {`,
                    ...(struct.frozen
                        ? [
                              `    if (object->frozen_) throw bbl::js::NamedError("TypeError", "Cannot assign to read only property '" + std::string(key) + "' of object '#<Object>'");`,
                          ]
                        : []),
                    ...stores,
                    struct.keyed
                        ? "    return bbl::ir::set_unnamed_member(object->keys_, key, value);"
                        : "    return false;",
                    "}",
                    `${has} {`,
                    ...(struct.keyed
                        ? [
                              "    if (object->keys_->find(key)) return true;",
                              ...hiddenTests,
                          ]
                        : tests),
                    "    return bbl::js::object_prototype_has_property(key);",
                    "}",
                    `${remove} {`,
                    ...removals,
                    ...(struct.keyed
                        ? ["    bbl::ir::remove_key(object->keys_, key);"]
                        : []),
                    "    return true;",
                    "}",
                    `${list} {`,
                    ...(struct.keyed
                        ? [
                              "    for (const auto& property : object->keys_->properties()) keys.push_back(property.key);",
                          ]
                        : ownKeyOrder([
                              ...new Set(
                                  struct.fields.map(
                                      ({ name }) =>
                                          getterProperty(name) ?? name,
                                  ),
                              ),
                          ]).flatMap((key) => {
                              const tests = isHiddenField(key)
                                  ? undefined
                                  : keys.get(key);
                              return tests
                                  ? [
                                        `    ${tests.includes("true") ? "" : `if (${tests.join(" || ")}) `}keys.push_back(${stringViewLiteral(key)});`,
                                    ]
                                  : [];
                          })),
                    "}",
                    ...(cls
                        ? [
                              ...this.nativeClassTable(id, cls),
                              `const bbl::ir::Class* native_class(const bbl::js::Ref<${name}>&) { return &native_class_${id}; }`,
                          ]
                        : []),
                ].join("\n"),
            };
        });
    }

    /** What the getter field `name` of the native struct `id` at `object` gives, and whether the object has it. */
    private nativeGetterRead(
        id: number,
        object: string,
        name: string,
        node: ts.Node,
    ): Spelled & { readonly present: string } {
        const { field, cpp: member } = this.structField(id, name)!;
        const kind = this.storedHeld(field.representation);
        const cpp = `${object}->${member}`;
        return {
            ...this.valueCall(
                { cpp, held: kind, node, effects: true, constant: false },
                [],
                this.scopeOf(this.program.entry, "value"),
                node,
            ),
            present: this.fieldPresent(cpp, kind, field),
        };
    }

    /** Whether a native struct's field at `cpp`, held as `kind`, is set: one some literal lacks may not be. */
    private fieldPresent(
        cpp: string,
        kind: Held,
        field: IrNativeStruct["fields"][number],
    ): string {
        return field.unset
            ? this.negateTest(this.nullish({ cpp, held: kind }, "undefined"))
                  .cpp
            : "true";
    }

    /** The statements deleting property `name` of a native literal's `object`: none where it never has it. */
    private fieldRemoval(id: number, name: string, object: string): string {
        const struct = this.nativeStruct(id);
        const own = this.heldField(id, name);
        const removal = !own
            ? struct.keyed
                ? `bbl::ir::remove_key(${object}->keys_, ${stringLiteral(name)});`
                : ""
            : own.field.unset
              ? `${struct.keyed ? `bbl::ir::remove_key(${object}->keys_, ${stringLiteral(name)}); ` : ""}${object}->${own.cpp} = {};`
              : `throw bbl::ir::Unsupported(${stringLiteral(`A delete of the property ${name}, which its type says every object has.`)});`;
        return struct.frozen && removal !== ""
            ? `if (${object}->frozen_) throw bbl::js::NamedError("TypeError", ${stringLiteral(`Cannot delete property '${name}' of #<Object>`)}); ${removal}`
            : removal;
    }

    /** Whether the native object `object` has the property `key`, its prototype's included. */
    private structHasKey(id: number, object: string, key: string): string {
        const struct = this.nativeStruct(id);
        const cls = this.structClass(id);
        if (cls?.methods.has(key) || cls?.accessors.has(key)) return "true";
        const index = struct.fields.findIndex(
            ({ name }) => name === key || getterProperty(name) === key,
        );
        const field = struct.fields[index];
        if (
            struct.keyed &&
            !isHiddenField(key) &&
            (field
                ? field.unset && field.name === key
                : !(key in Object.prototype))
        )
            return hasKeyCpp(object, key);
        if (!field || (field.unset && isElidedNeverSetField(struct, field)))
            return key in Object.prototype ? "true" : "false";
        return this.fieldPresent(
            `${object}->${nativeFieldName(field.name, index)}`,
            this.storedHeld(field.representation),
            field,
        );
    }

    /** Whether `fn` takes or returns a native allocation that cannot cross `bbl::ir::Value`. */
    private hasUnboxableNativeSignature(fn: IrFunction): boolean {
        return (
            fn.parameters.some((parameter) => {
                const paramHeld = this.localHeld(parameter.local);
                if (parameter.rest)
                    return (
                        paramHeld !== "value" &&
                        elementsOf(paramHeld) !== "value"
                    );
                return !this.isDynamicBoxable(paramHeld);
            }) || !this.isDynamicBoxable(held(this.resultRepresentation(fn)))
        );
    }

    /**
     * The method's entry in its class's table: arguments unboxed, the result
     * boxed; `struct`, the native one its class's instances are.
     */
    private methodThunk(method: IrFunction, struct?: number): string[] {
        const name = `${this.functionNames.get(method)!}_thunk`;
        const unboxable =
            this.hasUnboxableNativeSignature(method) ||
            this.storage.settled(method) !== undefined;
        if (
            unboxable &&
            (this.storage.closedMethodOnly(method) || struct !== undefined)
        ) {
            return [
                `inline bbl::ir::Value ${name}(const bbl::ir::Value&, [[maybe_unused]] bbl::ir::Args) {`,
                '    throw bbl::ir::Unsupported("Closed-set interface method called dynamically.");',
                "}",
            ];
        }
        const call = `${this.functionNames.get(method)!}(${[
            struct === undefined
                ? "self"
                : this.convert(
                      "self",
                      "value",
                      heldStruct(struct),
                      method.declaration,
                  ),
            ...this.dynamicArguments(method.parameters, "arguments"),
        ].join(", ")})`;
        const result = held(this.resultRepresentation(method));
        return [
            `inline bbl::ir::Value ${name}(const bbl::ir::Value& self, [[maybe_unused]] bbl::ir::Args arguments) {`,
            `    return ${this.convert(call, result, "value", method.declaration)};`,
            "}",
        ];
    }

    /**
     * A class's base in its table: a program class's, or the library error
     * class it extends (its instances are errors too).
     */
    private baseClass(cls: IrClass): string {
        if (cls.base) return `&${this.classNames.get(cls.base)!}`;
        if (cls.libraryBase === undefined) return "nullptr";
        const error = IR_ERROR_CLASSES.get(cls.libraryBase);
        if (!error)
            return refuse(
                cls.declaration,
                `A class extending the library's ${cls.libraryBase} is not spelled yet.`,
            );
        return `&${error}`;
    }

    /**
     * `new C(...)` through a value holding the class (`construct`): an
     * instance, its constructor run with the arguments unboxed.
     */
    private constructionThunk(cls: IrClass): string[] {
        const name = this.constructorNames.get(cls)!;
        if (cls.construct && this.cellCaptures(cls.construct).length > 0)
            return [
                `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
                '    throw bbl::ir::Unsupported("A capturing class constructor called dynamically is not represented.");',
                "}",
                "",
            ];
        if (
            cls.construct &&
            this.storage.closedMethodOnly(cls.construct) &&
            this.hasUnboxableNativeSignature(cls.construct)
        )
            return [
                `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
                '    throw bbl::ir::Unsupported("Closed class constructor called dynamically.");',
                "}",
                "",
            ];
        return [
            `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
            `    auto self = bbl::ir::make_instance(${this.classNames.get(cls)!});`,
            `    ${name}(${["self", ...this.dynamicArguments(this.constructorParameters(cls), "arguments")].join(", ")});`,
            "    return self;",
            "}",
            "",
        ];
    }

    /** The table of a native class's boxed instances: its name and its methods. */
    private nativeClassTable(struct: number, cls: IrClass): string[] {
        const methods = [...cls.methods].filter(([, method]) =>
            this.storage.reachable(method),
        );
        return [
            ...methods.flatMap(([, method]) =>
                this.methodThunk(method, struct),
            ),
            `const bbl::ir::Class native_class_${struct}{${stringLiteral(cls.name)}, nullptr, {${methods
                .map(
                    ([name, method]) =>
                        `{${stringLiteral(name)}, &${this.functionNames.get(method)!}_thunk}`,
                )
                .join(", ")}}, {}, nullptr, {}};`,
        ];
    }

    /** The table naming a class where a value's is asked (`instanceof`). */
    private classTable(cls: IrClass): string {
        const instances = this.storage.instances(cls);
        if (instances.kind !== "struct") return this.classNames.get(cls)!;
        this.reachesDynamic(
            heldStruct(instances.id),
            `the class ${cls.name} asked of a value`,
        );
        return `native_class_${instances.id}`;
    }

    /** A class's table: its name, its base, its methods. */
    private classDefinition(cls: IrClass): string[] {
        const methods = [...cls.methods];
        const accessors = [...cls.accessors];
        const functions = [
            ...methods.map(([, method]) => method),
            ...accessors.flatMap(([, accessor]) =>
                [accessor.get, accessor.set].filter(
                    (fn): fn is IrFunction => fn !== undefined,
                ),
            ),
        ];
        for (const fn of functions)
            if (this.cellCaptures(fn).length > 0)
                refuse(
                    fn.declaration,
                    "A method or an accessor capturing a local is not spelled yet.",
                );
        const thunk = (fn: IrFunction | undefined): string =>
            fn ? `&${this.functionNames.get(fn)!}_thunk` : "nullptr";
        return [
            ...functions.flatMap((fn) => this.methodThunk(fn)),
            `inline const bbl::ir::Class ${this.classNames.get(cls)!}{${stringLiteral(cls.name)}, ${this.baseClass(cls)}, {${methods
                .map(
                    ([name, method]) =>
                        `{${stringLiteral(name)}, ${thunk(method)}}`,
                )
                .join(", ")}}, {${accessors
                .map(
                    ([name, accessor]) =>
                        `{${stringLiteral(name)}, ${thunk(accessor.get)}, ${thunk(accessor.set)}}`,
                )
                .join(", ")}}, &${this.constructorNames.get(cls)!}_new, {${[
                // The program reaches them by name; a dynamic use of one refuses.
                ...cls.statics.keys(),
            ]
                .map((name) => `{${stringLiteral(name)}, nullptr}`)
                .join(", ")}}};`,
            "",
        ];
    }

    /** The parameters a class's construction takes: its constructor's or, implicitly, its base's. */
    private constructorParameters(cls: IrClass): readonly IrParameter[] {
        if (cls.construct) return cls.construct.parameters;
        return cls.base ? this.constructorParameters(cls.base) : [];
    }

    private constructorHead(cls: IrClass): string {
        const name = this.constructorNames.get(cls)!;
        const construct = cls.construct;
        if (construct) {
            return `void ${name}(${this.parameterList(construct)})`;
        }
        const parameters = this.constructorParameters(cls).map(
            (parameter, index) => `${this.parameterType(parameter)} a${index}`,
        );
        return `void ${name}(${[`[[maybe_unused]] const ${this.heldType(held(this.storage.instances(cls)))}& self`, ...parameters].join(", ")})`;
    }

    /** A class's constructor; an implicit one passes its arguments to the base's. */
    private constructorDefinition(cls: IrClass): string[] {
        const construct = cls.construct;
        if (construct) {
            const scope = this.enteredScope(construct, "void");
            return [
                `${this.constructorHead(cls)} {`,
                ...indent(this.functionBody(construct, scope)),
                "}",
                "",
            ];
        }
        const forwarded = this.constructorParameters(cls).map(
            (_, index) => `std::move(a${index})`,
        );
        return [
            `${this.constructorHead(cls)} {`,
            ...(cls.base
                ? [
                      `    ${this.constructorNames.get(cls.base)!}(${["self", ...forwarded].join(", ")});`,
                  ]
                : []),
            "}",
            "",
        ];
    }

    // ── engine ────────────────────────────────────────────────────────

    /**
     * The engine spelling in `scope`, over the engine's C++ there
     * (`engineReference`); without a scope, over the stored engine, for
     * what names no engine (handle types). A program the engine stage
     * found no engine in has none.
     */
    private engine(node: ts.Node, scope?: Scope): EngineEmission {
        const program = this.engineProgram;
        // A realm program without an engine (a page): its engine objects are
        // its document's, the window's.
        if (program?.facts.realm && !program.facts.engine)
            return this.engineSpelling(program, WINDOW_DOCUMENT_ENGINE_CPP);
        if (!program?.facts.engine)
            return refuseEngine(
                node,
                "An engine object in a program that reaches no engine operation is not spelled.",
            );
        const local = program.facts.engineLocal;
        if (!local)
            return this.engineSpelling(
                program,
                program.facts.realm && !program.workers?.namespace
                    ? WINDOW_DOCUMENT_ENGINE_CPP
                    : undefined,
            );
        return this.engineSpelling(program, this.engineReference(local, scope));
    }

    /** The engine spelling over `engine`, the C++ naming the engine there (or `undefined` when engineless), made once. */
    private engineSpelling(
        program: EngineProgram,
        engine: string | undefined,
    ): EngineEmission {
        let spelling = this.engineSpellings.get(engine);
        if (!spelling) {
            spelling = program.emission(engine);
            this.engineSpellings.set(engine, spelling);
        }
        return spelling;
    }

    /**
     * The program's one engine (`EngineFacts.engineLocal`) is a `bbl::Engine`
     * local of the function creating it, which owns it unless the engine
     * outlives it (`outlivesCreation`); any other function (a closure, a
     * frame callback) reaches it through the program's
     * `bbl::StoredEngine`, which throws once the engine is gone.
     */
    private isEngineLocal(local: IrLocal): boolean {
        return this.engineProgram?.facts.engineLocals.has(local) === true;
    }

    /**
     * Whether the engine `local` holds is used past the function creating it,
     * which another function starts: the program's `bbl::StoredEngine` owns
     * it then, until the entry ends. A realm's always does.
     */
    private outlivesCreation(local: IrLocal): boolean {
        if (this.engineProgram?.facts.realm) return false;
        let starts = false;
        walkFunction(
            local.function,
            () => undefined,
            (statement) => {
                starts ||= isEngineStartStatement(statement);
            },
        );
        return !starts;
    }

    private scopedEngineLocal(scope: Scope | undefined): IrLocal | undefined {
        const locals = this.engineProgram?.facts.engineLocals;
        if (!locals || !scope) return undefined;
        for (const candidate of locals) {
            if (scope.function.locals.includes(candidate)) return candidate;
        }
        return undefined;
    }

    private engineReference(engine: IrLocal, scope: Scope | undefined): string {
        const local = this.scopedEngineLocal(scope) ?? engine;
        if (
            !scope?.function.locals.includes(local) ||
            this.engineBlock === "closed"
        )
            return `(*${STORED_ENGINE_HANDLE_CPP})`;
        // A realm application's engine is owned (`std::shared_ptr<bbl::Engine>`).
        return this.engineProgram?.facts.realm
            ? `(*${this.localName(local)})`
            : this.localName(local);
    }

    /**
     * A realm program's engine where its animation frames are requested:
     * null while the stored engine does not exist yet (or no longer does),
     * where a frame is the window's (`bbl::ir::request_animation_frame`).
     */
    private realmFrameEngine(
        engine: IrLocal,
        scope: Scope | undefined,
        node: ts.Node,
    ): string {
        const local = this.scopedEngineLocal(scope) ?? engine;
        return scope?.function.locals.includes(local)
            ? `&${this.hostEngineReference(local, scope, node)}`
            : `(${STORED_ENGINE_HANDLE_CPP}.weak_key().expired() ? nullptr : &*${STORED_ENGINE_HANDLE_CPP})`;
    }

    /**
     * The engine a host operation runs on (its document, its timers), which
     * the function creating it holds only once its createEngine runs.
     */
    private hostEngineReference(
        engine: IrLocal,
        scope: Scope | undefined,
        node: ts.Node,
    ): string {
        const local = this.scopedEngineLocal(scope) ?? engine;
        if (scope?.function.locals.includes(local) && !this.engineDeclared)
            return refuseEngine(
                node,
                "A host operation before the program's createEngine runs is not spelled.",
            );
        return this.engineReference(local, scope);
    }

    /**
     * A size read of a canvas that is the engine's surface
     * (`EngineFacts.surfaceCanvases`): the engine's dimension
     * (`canvasSizeCpp`); undefined for
     * another read.
     */
    private surfaceCanvasRead(
        expression: Extract<IrExpression, { kind: "property" }>,
        scope: Scope,
    ): Spelled | undefined {
        const facts = this.engineProgram?.facts;
        const owner = unview(expression.object);
        const property = canvasSizeAxis(expression.name);
        // The engine's own canvas (`engine.canvas.height`): its surface.
        if (facts?.engineLocal && property && engineCanvasRead(owner))
            return {
                cpp: canvasSizeCpp(
                    this.hostEngineReference(
                        facts.engineLocal,
                        scope,
                        expression.node,
                    ),
                    property,
                ),
                held: "number",
            };
        if (owner.kind !== "local" || !facts) return undefined;
        // A realm's or a presentation host's engine canvas is a retained UI
        // canvas whose client box is the engine surface's; other document
        // canvases (e.g. 2D charts) keep their own layout box.
        if (
            facts.documentCanvases.has(owner.local) &&
            facts.engineCanvases.has(owner.local)
        ) {
            if (!property?.client || !facts.engineLocal) return undefined;
            return {
                cpp: canvasSizeCpp(
                    this.hostEngineReference(
                        facts.engineLocal,
                        scope,
                        expression.node,
                    ),
                    property,
                ),
                held: "number",
            };
        }
        if (!facts.surfaceCanvases.has(owner.local)) return undefined;
        if (this.engineProgram?.pageSurface)
            return refuseEngine(
                expression.node,
                `The ${expression.name} of a host page canvas that is the engine's surface is not spelled yet.`,
            );
        if (!property || !facts.engineLocal)
            return refuseEngine(
                expression.node,
                `The surface canvas's ${expression.name} is not spelled.`,
            );
        return {
            cpp: canvasSizeCpp(
                this.hostEngineReference(
                    facts.engineLocal,
                    scope,
                    expression.node,
                ),
                property,
            ),
            held: "number",
        };
    }

    /**
     * The fields of a record `value` holds, where every object it can be
     * is a literal's and every such literal has the same fields in the same
     * order (`IrStorage.layouts`), never absent: undefined otherwise.
     */
    private recordShape(value: IrExpression): readonly IrField[] | undefined {
        const held = this.storage.representation(value);
        // A native one this use holds boxed is still of its literals' shape.
        const present =
            held.kind === "object" || held.kind === "struct"
                ? held.absent === "none"
                : held.kind === "dynamic" && absentOf(value.type) === "none";
        if (!present) return undefined;
        const [first, ...others] = this.storage.layouts(value);
        if (
            !first ||
            [first, ...others].some((layout) => layout.kind !== "literal") ||
            others.some(
                (layout) =>
                    layout.fields.length !== first.fields.length ||
                    layout.fields.some(
                        (field, index) =>
                            field.name !== first.fields[index]!.name,
                    ),
            )
        )
            return undefined;
        return first.fields;
    }

    /**
     * An operand of an engine operation: its C++ as held, its IR, its
     * handle. An object or array literal's (an options bag, a tuple) is
     * spelled whole, field by field or element by element, when engine
     * emission asks.
     */
    private engineOperand(
        expression: IrExpression,
        scope: Scope,
        bindings?: EngineBinding[],
        bindEffects = false,
        propertyObject = false,
    ): EngineOperand {
        const object = unview(expression);
        const spell = () => this.spell(expression, scope).cpp;
        const boxed = () =>
            this.boxed(this.spell(expression, scope), expression.node);
        const handleList =
            (getSpelled: () => Spelled) => (kind: EngineObjectKind) => {
                const spelled = this.presentNativeSpelled(
                    getSpelled(),
                    expression.node,
                );
                const elem = elementsOf(spelled.held);
                const elemHandle = elem && handleOf(elem);
                if (
                    elemHandle !== undefined &&
                    (elemHandle === kind ||
                        (kind === "scene-node" &&
                            SCENE_NODE_HANDLES.includes(elemHandle)))
                )
                    return spelled.cpp;
                return undefined;
            };
        const arrayElementAt =
            object.kind === "array"
                ? (index: number) => {
                      const element = object.elements[index];
                      return element
                          ? this.engineOperand(
                                element.value,
                                scope,
                                bindings,
                                bindEffects,
                            )
                          : undefined;
                  }
                : undefined;
        if (object.kind === "array" && !object.elements.some((e) => e.spread))
            return {
                get cpp() {
                    return spell();
                },
                expression,
                boxed,
                handleList: handleList(() => this.spell(expression, scope)),
                elements: () =>
                    object.elements.map((element) =>
                        this.engineOperand(
                            element.value,
                            scope,
                            bindings,
                            bindEffects,
                        ),
                    ),
                ...(arrayElementAt ? { elementAt: arrayElementAt } : {}),
            };
        // An options literal's conditional spread: its test and its arms.
        // The outermost operand still spells the whole JS object literal when
        // a bag parameter passes it directly to a dynamic runtime helper.
        const conditional = conditionalOptionLiteral(object);
        if (conditional) {
            const arm = (
                literal: OptionLiteral,
                root: boolean,
            ): EngineOperand =>
                "fields" in literal
                    ? {
                          get cpp(): string {
                              return root
                                  ? spell()
                                  : refuse(
                                        expression.node,
                                        CONDITIONAL_OPTIONS.plainValues,
                                    );
                          },
                          expression,
                          ...(root ? { boxed } : {}),
                          record: {
                              names: [...literal.fields.keys()],
                              field: (name: string) => {
                                  const value = literal.fields.get(name);
                                  return (
                                      value &&
                                      this.engineOperand(
                                          value,
                                          scope,
                                          bindings,
                                          bindEffects,
                                      )
                                  );
                              },
                          },
                      }
                    : {
                          get cpp(): string {
                              return root
                                  ? spell()
                                  : refuse(
                                        expression.node,
                                        CONDITIONAL_OPTIONS.plainValues,
                                    );
                          },
                          expression,
                          ...(root ? { boxed } : {}),
                          arms: {
                              condition: this.engineOperand(
                                  literal.condition,
                                  scope,
                              ),
                              then: arm(literal.then, false),
                              otherwise: arm(literal.otherwise, false),
                          },
                      };
            return arm(conditional, true);
        }
        const fields = objectFields(object);
        if (fields) {
            return {
                get cpp() {
                    return spell();
                },
                expression,
                boxed,
                field: (name: string) => {
                    const value = fields.get(name);
                    return (
                        value &&
                        this.engineOperand(value, scope, bindings, bindEffects)
                    );
                },
            };
        }
        // An object literal with spreads (`{ srgb, ...REPEAT }`): the field
        // of the last member that has it, read alone.
        if (
            object.kind === "object-members" &&
            object.members[0]?.kind !== "spread" &&
            object.members.every(
                (member) => member.kind === "field" || member.kind === "spread",
            )
        )
            return {
                get cpp() {
                    return spell();
                },
                expression,
                boxed,
                field: (name: string) => {
                    const operand = (value: IrExpression): EngineOperand =>
                        this.engineOperand(value, scope, bindings, bindEffects);
                    for (const member of [...object.members].reverse()) {
                        if (member.kind === "field") {
                            if (
                                object.layout.fields[member.field]!.name ===
                                name
                            )
                                return operand(member.value);
                            continue;
                        }
                        if (member.kind !== "spread") return undefined;
                        const given = member.value.type.getProperty(name);
                        if (!given || !generationValueHas(member.value, name))
                            continue;
                        const source =
                            !(given.flags & ts.SymbolFlags.Optional) &&
                            !this.expressionHasEffects(member.value)
                                ? operand(member.value)
                                : undefined;
                        const read = (source?.field ?? source?.record?.field)?.(
                            name,
                        );
                        return (
                            read ??
                            refuse(
                                member.value.node,
                                `The option '${name}' of a value a spread copies after others is not read here.`,
                            )
                        );
                    }
                    return undefined;
                },
            };
        const copied = copiedObjectFields(object);
        if (copied)
            return {
                get cpp() {
                    return spell();
                },
                expression,
                boxed,
                copied: {
                    source: () =>
                        this.engineOperand(
                            copied.source,
                            scope,
                            bindings,
                            bindEffects,
                        ),
                    names: [...copied.fields.keys()],
                    field: (name: string) => {
                        const value = copied.fields.get(name);
                        return (
                            value &&
                            this.engineOperand(
                                value,
                                scope,
                                bindings,
                                bindEffects,
                            )
                        );
                    },
                },
            };
        // An engine object's vector (`camera.target`), each lane read where
        // it is: an operation taking its lanes copies them. Its owner is
        // read once per lane, so one whose read runs no code.
        if (
            object.kind === "property" &&
            ["x", "y", "z"].every((lane) =>
                expression.type.getProperty(lane),
            ) &&
            this.engineTypeOf(object.object, true) &&
            !this.expressionHasEffects(object.object)
        ) {
            const owner = object.object;
            const lane = (name: string) =>
                this.engine(expression.node, scope).vectorComponentRead(
                    this.propertyObjectOperand(owner, scope),
                    object.name,
                    name,
                );
            if (lane("x"))
                return {
                    get cpp() {
                        return spell();
                    },
                    expression,
                    boxed,
                    owner: () => this.engineOperand(owner, scope),
                    numberFields: (keys) => {
                        const reads = keys.map((key) =>
                            typeof key === "string" ? lane(key) : undefined,
                        );
                        return reads.every((read) => read !== undefined)
                            ? reads.map((read) => read.cpp)
                            : undefined;
                    },
                };
        }
        // A record a local holds (options a parameter takes), every object
        // of which literals of one shape made: an options bag reads its
        // fields off it.
        const shape =
            object.kind === "local" ? this.recordShape(expression) : undefined;
        const record: EngineOperand["record"] = shape && {
            names: shape.map((field) => field.name),
            field: (name: string) => {
                const field = shape.find((each) => each.name === name);
                return (
                    field &&
                    this.engineOperand(
                        {
                            kind: "property",
                            object: expression,
                            name,
                            optional: false,
                            node: expression.node,
                            type: field.type,
                        },
                        scope,
                        bindings,
                    )
                );
            },
        };
        // Spelled once, where engine emission spells the operand: one it reads
        // only at generation (a pinned constant's name) refuses nothing. With
        // `bindEffects`, one that runs code is bound before the call, in
        // source order with the tuples read lane by lane (`engineCall`).
        let spelledOnce: Spelled | undefined;
        const bindIfEffects = (
            target: IrExpression,
            spelled: Spelled,
        ): Spelled => {
            if (!bindEffects || !bindings || !this.expressionHasEffects(target))
                return spelled;
            const held = this.temporary();
            bindings.push({
                expression: target,
                statements: [
                    this.evaluatedOnce("auto", held, spelled.cpp, {
                        isConst: true,
                    }),
                ],
            });
            return rebound(spelled, held);
        };
        const spelledValue = (targetHeld?: Held): Spelled => {
            if (spelledOnce) return spelledOnce;
            const raw = this.unboxedSource(this.spell(expression, scope));
            const spelled =
                targetHeld && raw.held !== targetHeld
                    ? {
                          cpp: this.convertSpelled(
                              raw,
                              targetHeld,
                              expression.node,
                          ),
                          held: targetHeld,
                      }
                    : raw;
            return (spelledOnce = bindIfEffects(expression, spelled));
        };
        const handle = this.engineTypeOf(expression, propertyObject);
        // A render texture a task publishes, read where a slot takes it.
        const renderTexture = (): string | undefined => {
            const read = unview(expression);
            return read.kind === "property" && this.engineTypeOf(read.object)
                ? this.engine(expression.node, scope).taskTexture(
                      this.engineOperand(read.object, scope),
                      read,
                  )
                : undefined;
        };
        // A dictionary a local holds: its value at a key, read off it.
        const entryType =
            object.kind === "local" &&
            expression.type.getProperties().length === 0
                ? expression.type.getStringIndexType()
                : undefined;
        const entry: EngineOperand["entry"] =
            entryType &&
            ((name: string) =>
                this.engineOperand(
                    {
                        kind: "property",
                        object: expression,
                        name,
                        optional: false,
                        node: expression.node,
                        type: entryType,
                    },
                    scope,
                    bindings,
                ));
        if (!handle)
            return {
                get cpp() {
                    return spelledValue().cpp;
                },
                expression,
                ...(record ? { record } : {}),
                ...(entry ? { entry } : {}),
                ...(arrayElementAt ? { elementAt: arrayElementAt } : {}),
                // A dynamic value checked to be the typed array, or a native
                // typed array of its elements (unwrapped if optional).
                typedArray: (element, what) => {
                    const raw = spelledValue();
                    const cpp = typedArrayElementCpp(element);
                    if (
                        raw.held !== "value" &&
                        typedOf(this.unwrapNativeHeld(raw.held)) !== cpp
                    )
                        return undefined;
                    const spelled =
                        raw.held === "value"
                            ? raw
                            : this.presentNative(raw, expression.node);
                    const row = TYPED_ARRAY_ELEMENTS[element];
                    return "engineView" in row
                        ? `${row.engineView}(${spelled.cpp}, ${stringLiteral(what)})`
                        : spelled.held === "value"
                          ? `bbl::ir::typed_array<${cpp}>(${spelled.cpp}, ${stringLiteral(what)})`
                          : spelled.cpp;
                },
                optionalTypedArray: (element) => {
                    const raw = spelledValue();
                    const optional = optionalOf(raw.held);
                    const present =
                        optional === undefined
                            ? raw.held
                            : optional.absent === "undefined"
                              ? optional.value
                              : undefined;
                    return present !== undefined &&
                        typedOf(present) === typedArrayElementCpp(element)
                        ? raw.cpp
                        : undefined;
                },
                arrayBuffer: (what) => {
                    const spelled = spelledValue();
                    return spelled.held === "value"
                        ? `bbl::ir::array_buffer_of(${spelled.cpp}, ${stringLiteral(what)})`
                        : undefined;
                },
                text: () => {
                    const spelled = spelledValue();
                    return this.convertSpelled(
                        spelled,
                        "string",
                        expression.node,
                    );
                },
                stringified: () =>
                    this.stringOf(spelledValue(), expression.node),
                asNumber: () => {
                    const spelled = spelledValue();
                    return this.convertSpelled(
                        spelled,
                        "number",
                        expression.node,
                    );
                },
                // A number the spelling may read several times: an operand
                // whose read runs code bound once, before the call, where
                // the call binds.
                onceNumber: () => {
                    const spelled = spelledValue();
                    const number = this.convertSpelled(
                        spelled,
                        "number",
                        expression.node,
                    );
                    if (
                        !this.expressionHasEffects(expression) ||
                        bindings?.some(
                            (binding) => binding.expression === expression,
                        )
                    )
                        return number;
                    if (!bindings) return undefined;
                    const bound = this.temporary();
                    bindings.push({
                        expression,
                        statements: [`const double ${bound} = ${number};`],
                    });
                    return bound;
                },
                color4: () => {
                    const read = unview(expression);
                    return read.kind === "property" &&
                        this.engineTypeOf(read.object)
                        ? this.engine(expression.node, scope).colorField(
                              this.engineOperand(read.object, scope),
                              read.name,
                              "color4",
                          )
                        : undefined;
                },
                renderTexture,
                owner: () => {
                    const read = unview(expression);
                    return read.kind === "property" &&
                        this.engineTypeOf(read.object)
                        ? this.engineOperand(read.object, scope)
                        : undefined;
                },
                boxed: () => this.boxed(spelledValue(), expression.node),
                handleList: handleList(spelledValue),
                numberList: (count) => {
                    const rawExpr = unview(expression);
                    const singleSpread =
                        rawExpr.kind === "array" &&
                        rawExpr.elements.length === 1 &&
                        rawExpr.elements[0]!.spread
                            ? rawExpr.elements[0]!.value
                            : undefined;
                    const spreadHeld = singleSpread
                        ? this.heldOf(singleSpread)
                        : undefined;
                    const spreadUnwrapped =
                        spreadHeld !== undefined
                            ? this.unwrapNativeHeld(spreadHeld)
                            : undefined;
                    const spreadTupleId =
                        spreadUnwrapped !== undefined
                            ? structOf(spreadUnwrapped)
                            : undefined;
                    const canUnwrapSpread =
                        singleSpread !== undefined &&
                        optionalOf(spreadHeld!) === undefined &&
                        (elementsOf(spreadUnwrapped!) !== undefined ||
                            typedOf(spreadUnwrapped!) !== undefined ||
                            (spreadTupleId !== undefined &&
                                this.nativeStruct(spreadTupleId).length !==
                                    undefined) ||
                            isArrayOrTupleType(singleSpread.type));
                    const targetExpr = canUnwrapSpread
                        ? singleSpread
                        : expression;
                    const spelled = canUnwrapSpread
                        ? bindIfEffects(
                              targetExpr,
                              this.operand(targetExpr, scope),
                          )
                        : spelledValue();
                    const present = this.presentNativeSpelled(
                        spelled,
                        targetExpr.node,
                    );
                    if (elementsOf(present.held) === "number") {
                        const arr = this.temporary();
                        return `[&](const bbl::js::Array<double>& ${arr}) { bbl::js::Array<double> out; out.reserve(${count}); for (std::size_t i = 0; i < ${count}; ++i) out.push_back(i < ${arr}.size() ? ${arr}[i] : 0.0); return out; }(${present.cpp})`;
                    }
                    const typedElem = typedOf(present.held);
                    if (typedElem !== undefined) {
                        const arr = this.temporary();
                        return `[&](const bbl::js::TypedArray<${typedElem}>& ${arr}) { bbl::js::Array<double> out; out.reserve(${count}); for (std::size_t i = 0; i < ${count}; ++i) out.push_back(i < ${arr}.size() ? static_cast<double>(${arr}.load(i)) : 0.0); return out; }(${present.cpp})`;
                    }
                    const tupleId = structOf(present.held);
                    if (
                        tupleId !== undefined &&
                        this.nativeStruct(tupleId).length === count
                    ) {
                        const struct = this.nativeStruct(tupleId);
                        const tup = this.temporary();
                        return `[&](const auto& ${tup}) { return bbl::js::Array<double>{${struct.fields.map((f, i) => this.numeric({ cpp: `${tup}->${nativeFieldName(f.name, i)}`, held: held(f.representation) }, targetExpr.node)).join(", ")}}; }(${present.cpp})`;
                    }
                    return `bbl::ir::tuple_numbers(${this.boxed(spelled, targetExpr.node)}, ${count})`;
                },
                // Read once per field; an operand whose read runs code is
                // bound once, before the call, where the call binds, and
                // read in place elsewhere where no accessor runs for it
                // (`readsRunAccessor`).
                numberFields: (keys) => {
                    const spelled = spelledValue();
                    const bindIfEffects = (
                        cpp: string,
                        type: string,
                    ): string | undefined => {
                        if (
                            !this.expressionHasEffects(expression) ||
                            (!bindings &&
                                !hasEffects(expression, false) &&
                                !readsRunAccessor(
                                    expression,
                                    this.accessorNames,
                                ))
                        )
                            return cpp;
                        if (!bindings) return undefined;
                        const bound = this.temporary();
                        bindings.push({
                            expression,
                            statements: [
                                this.evaluatedOnce(type, bound, cpp, {
                                    isConst: true,
                                }),
                            ],
                        });
                        return bound;
                    };
                    const unwrapped = this.unwrapNativeHeld(spelled.held);
                    const structId = structOf(unwrapped);
                    if (structId !== undefined) {
                        const struct = this.nativeStruct(structId);
                        const matched = keys.map((key) =>
                            this.structField(structId, String(key)),
                        );
                        if (matched.every((f) => f !== undefined)) {
                            const present = this.presentNative(
                                spelled,
                                expression.node,
                            );
                            const ref = bindIfEffects(
                                present.cpp,
                                this.heldType(present.held),
                            );
                            if (ref === undefined) return undefined;
                            return matched.map((entry) =>
                                isElidedNeverSetField(struct, entry.field)
                                    ? this.numeric(
                                          {
                                              cpp: UNDEFINED_VALUE_CPP,
                                              held: "value",
                                          },
                                          expression.node,
                                      )
                                    : this.numeric(
                                          {
                                              cpp: `${ref}->${entry.cpp}`,
                                              held: held(
                                                  entry.field.representation,
                                              ),
                                          },
                                          expression.node,
                                      ),
                            );
                        }
                    }
                    const arrayElem = indexedElements(unwrapped);
                    if (
                        arrayElem === "number" &&
                        keys.every((key) => typeof key === "number")
                    ) {
                        const present = this.presentNative(
                            spelled,
                            expression.node,
                        );
                        const ref = bindIfEffects(
                            present.cpp,
                            this.heldType(present.held),
                        );
                        if (ref === undefined) return undefined;
                        return keys.map(
                            (key) =>
                                this.nativeElement(
                                    ref,
                                    `${key}.0`,
                                    arrayElem,
                                    "number",
                                    expression.node,
                                ).cpp,
                        );
                    }
                    const object = bindIfEffects(
                        this.boxed(spelled, expression.node),
                        "bbl::ir::Value",
                    );
                    if (object === undefined) return undefined;
                    return keys.map(
                        (key) =>
                            `bbl::ir::to_number(${typeof key === "number" ? `bbl::ir::element(${object}, ${numberLiteral(key)})` : `bbl::ir::get(${object}, ${stringLiteral(key)}, ${this.cache("PropertyCache")})`})`,
                    );
                },
                // A value its type admits undefined for, read once: absent
                // where it is nullish (the pin's `??`), else its lanes.
                ...(admitsUndefined(expression.type)
                    ? {
                          orAbsent: (present, absent, keys) =>
                              this.orAbsent(
                                  this.boxed(spelledValue(), expression.node),
                                  present,
                                  absent,
                                  keys,
                              ),
                      }
                    : {}),
                // A record held as a value, bound once, its properties read
                // off it at run time, each absent where it is nullish.
                readOnce: (spell) => {
                    const spelled = spelledValue();
                    const structId = structOf(
                        this.unwrapNativeHeld(spelled.held),
                    );
                    if (structId !== undefined) {
                        const struct = this.nativeStruct(structId);
                        const present = this.presentNative(
                            spelled,
                            expression.node,
                        );
                        const record = this.temporary();
                        const property = (name: string): SpelledField => {
                            const own = this.structField(structId, name);
                            if (
                                !own ||
                                isElidedNeverSetField(struct, own.field)
                            )
                                return {
                                    cpp: UNDEFINED_VALUE_CPP,
                                    orAbsent: (_p, absent) => absent,
                                    fail: (message) =>
                                        refuse(expression.node, message),
                                };
                            const read = `${record}->${own.cpp}`;
                            const fieldHeld = held(own.field.representation);
                            return {
                                cpp: read,
                                ...(fieldHeld === "number"
                                    ? { number: () => read }
                                    : {}),
                                ...(fieldHeld === "boolean"
                                    ? { boolean: () => read }
                                    : {}),
                                ...(fieldHeld === "string"
                                    ? { text: () => read }
                                    : {}),
                                ...(handleOf(fieldHeld)
                                    ? { handle: handleOf(fieldHeld)! }
                                    : {}),
                                orAbsent: (presentFn, absent, keys) => {
                                    const opt = optionalOf(fieldHeld);
                                    if (opt && !keys) {
                                        const v = this.temporary();
                                        return `[&](const auto& ${v}) { return ${v}.has_value() ? ${presentFn([this.convert(`*${v}`, opt.value, "number", expression.node)], this.boxed({ cpp: `*${v}`, held: opt.value }, expression.node))} : ${absent}; }(${read})`;
                                    }
                                    if (!opt && !keys && fieldHeld === "number")
                                        return presentFn(
                                            [read],
                                            this.boxed(
                                                { cpp: read, held: fieldHeld },
                                                expression.node,
                                            ),
                                        );
                                    return this.orAbsent(
                                        this.boxed(
                                            { cpp: read, held: fieldHeld },
                                            expression.node,
                                        ),
                                        presentFn,
                                        absent,
                                        keys,
                                    );
                                },
                                fail: (message) =>
                                    refuse(expression.node, message),
                            };
                        };
                        return `[&](const auto& ${record}) { return ${spell(property)}; }(${present.cpp})`;
                    }
                    const record = this.temporary();
                    const property = (name: string): SpelledField => {
                        const read = `bbl::ir::get(${record}, ${stringLiteral(name)}, ${this.cache("PropertyCache")})`;
                        return {
                            cpp: read,
                            orAbsent: (present, absent, keys) =>
                                this.orAbsent(read, present, absent, keys),
                            fail: (message) => refuse(expression.node, message),
                        };
                    };
                    return `[&](const bbl::ir::Value& ${record}) { return ${spell(property)}; }(${this.boxed(spelled, expression.node)})`;
                },
                asBoolean: () => {
                    const spelled = spelledValue();
                    return this.convertSpelled(
                        spelled,
                        "boolean",
                        expression.node,
                    );
                },
                asHandle: (kind) => {
                    const spelled = spelledValue();
                    return this.convertSpelled(
                        spelled,
                        heldHandle(kind),
                        expression.node,
                    );
                },
                asOptionalHandle: (kind) => {
                    const spelled = spelledValue();
                    if (spelled.held === "value")
                        return `bbl::ir::unbox_engine_or_none<${this.heldType(heldHandle(kind))}>(${spelled.cpp}, ${stringLiteral(engineObjectLabel(kind))})`;
                    const opt = optionalOf(spelled.held);
                    if (opt && opt.absent === "undefined") {
                        if (heldEquals(opt.value, heldHandle(kind)))
                            return `(${spelled.cpp}).value_or(${this.heldType(heldHandle(kind))}{})`;
                        if (isSceneNodeBridge(handleOf(opt.value), kind))
                            return `bbl::ir::unbox_engine_or_none<${this.heldType(heldHandle(kind))}>(${this.convertSpelled(spelled, "value", expression.node)}, ${stringLiteral(engineObjectLabel(kind))})`;
                    }
                    return this.convertSpelled(
                        spelled,
                        heldHandle(kind),
                        expression.node,
                    );
                },
                ...(this.isNativeCallable(this.heldOf(expression))
                    ? {
                          nativeCallback: (spec: NativeCallbackSpec) =>
                              this.nativeCallbackOf(
                                  { ...spelledValue(), value: expression },
                                  spec,
                                  expression.node,
                              ),
                      }
                    : {}),
                // An array value read lane by lane: bound once, before the call.
                ...(bindings
                    ? {
                          tupleLength: () => {
                              const id = structOf(
                                  this.unwrapNativeHeld(spelledValue().held),
                              );
                              return id === undefined
                                  ? undefined
                                  : this.nativeStruct(id).length;
                          },
                          lanes: (
                              count: number,
                              check?: (size: string) => string,
                          ) => {
                              const spelled = this.presentNativeSpelled(
                                  spelledValue(),
                                  expression.node,
                              );
                              const record = structOf(spelled.held);
                              if (
                                  record !== undefined &&
                                  this.nativeStruct(record).length === count
                              ) {
                                  const tuple = this.temporary();
                                  bindings.push({
                                      expression,
                                      statements: [
                                          this.evaluatedOnce(
                                              this.heldType(spelled.held),
                                              tuple,
                                              spelled.cpp,
                                              { isConst: true },
                                          ),
                                          ...(check
                                              ? [
                                                    check(
                                                        `static_cast<std::size_t>(${count})`,
                                                    ),
                                                ]
                                              : []),
                                      ],
                                  });
                                  return Array.from(
                                      { length: count },
                                      (_, index) => {
                                          const field = this.nativeField(
                                              record,
                                              String(index),
                                              expression.node,
                                          );
                                          return this.convert(
                                              `${tuple}->${field.cpp}`,
                                              field.held,
                                              "number",
                                              expression.node,
                                          );
                                      },
                                  );
                              }
                              if (elementsOf(spelled.held) === "number") {
                                  const tuple = this.temporary();
                                  bindings.push({
                                      expression,
                                      statements: [
                                          this.evaluatedOnce(
                                              this.heldType(spelled.held),
                                              tuple,
                                              spelled.cpp,
                                              { isConst: true },
                                          ),
                                          ...(check
                                              ? [check(`${tuple}.size()`)]
                                              : []),
                                      ],
                                  });
                                  return Array.from(
                                      { length: count },
                                      (_, index) =>
                                          `(${tuple}.size() > ${index}u ? ${tuple}[${index}u] : std::numeric_limits<double>::quiet_NaN())`,
                                  );
                              }
                              if (spelled.held !== "value") return undefined;
                              const tuple = this.temporary();
                              bindings.push({
                                  expression,
                                  statements: [
                                      this.evaluatedOnce(
                                          "bbl::ir::Value",
                                          tuple,
                                          spelled.cpp,
                                          { isConst: true },
                                      ),
                                      ...(check
                                          ? [
                                                check(
                                                    `bbl::ir::tuple_size(${tuple})`,
                                                ),
                                            ]
                                          : []),
                                  ],
                              });
                              return Array.from(
                                  { length: count },
                                  (_, index) =>
                                      `bbl::ir::tuple_number(${tuple}, ${index})`,
                              );
                          },
                      }
                    : {}),
            };
        // The program's engine itself: its local where it is created, else its stored engine.
        const read = unview(expression);
        const engineLocal = this.engineProgram?.facts.engineLocal;
        if (read.kind === "local" && engineLocal && read.local === engineLocal)
            return {
                cpp: this.engineReference(engineLocal, scope),
                expression,
                handle,
            };
        // A texture a task publishes has no handle of its own: only a slot
        // taking it spells it (`renderTexture`).
        const texture = renderTexture();
        if (texture !== undefined)
            return {
                get cpp(): string {
                    return refuse(
                        expression.node,
                        "A texture a task publishes is spelled only where a texture slot takes it.",
                    );
                },
                expression,
                handle,
                renderTexture: () => texture,
            };
        // A render target a dynamic place holds (a record's field) may be a
        // texture a task publishes: a texture slot takes either, from the
        // value as it is held (`heldTexture`).
        // So may one read off a dynamic container (an array's element),
        // which is read as the value it holds.
        const read_ = unview(expression);
        const fromDynamic =
            handle === "render-target" &&
            (read_.kind === "element" || read_.kind === "property") &&
            this.heldOf(read_.object) === "value";
        const spelled = fromDynamic
            ? this.natural(read_, "value", scope)
            : handle === "render-target"
              ? this.unconverted(expression, scope)
              : spelledValue(
                    handle === "ui-element" ? undefined : heldHandle(handle),
                );
        const cpp = this.convertSpelled(
            spelled,
            heldHandle(handle),
            expression.node,
        );
        const published =
            spelled.held === "value" && handle === "render-target"
                ? this.engine(expression.node, scope).heldTexture(spelled.cpp)
                : undefined;
        // A scene-node parameter every call passes one kind of node: that
        // node's handle, which the union holds.
        const narrowed =
            handle === "scene-node" && read.kind === "local"
                ? this.engineProgram?.nodeParameterKinds.get(read.local)
                : undefined;
        if (narrowed)
            return {
                cpp: `std::get<${this.heldType(heldHandle(narrowed))}>(${cpp})`,
                expression,
                handle: narrowed,
            };
        // An engine value is a `bbl::StoredEngine`; an operation takes the engine.
        return {
            cpp: handle === "engine" ? `(*${cpp})` : cpp,
            expression,
            handle,
            // As the program holds it: a canvas proxy object typed as the
            // canvas it stands for, too (`bbl::ir::pointer_dispatcher`),
            // read off a dynamic place as it is there.
            boxed: () =>
                (read_.kind === "element" || read_.kind === "property") &&
                this.heldOf(read_.object) === "value"
                    ? this.boxed(
                          this.natural(read_, "value", scope),
                          expression.node,
                      )
                    : this.boxed(spelled, expression.node),
            ...(published === undefined
                ? {}
                : { renderTexture: () => published }),
        };
    }

    private applyStyleSheet(
        scope: Scope,
        read: IrExpression & { kind: "local" },
        receiver: string,
        body: (element: string) => string,
        css: string,
    ): string | undefined {
        // Only a plain local binds by reference without evaluating a receiver.
        // Leave checked unboxing inside the dispatch, after the text expression.
        const { node } = read;
        const local = this.readLocal(read.local, scope, node);
        const handle = heldHandle("ui-element");
        const localInner = optionalOf(local.held)?.value ?? local.held;
        if (
            !local.identifier ||
            (local.held !== "value" && !heldEquals(localInner, handle)) ||
            this.convertSpelled(local, handle, node) !== receiver
        )
            return undefined;
        return this.dispatchStyleSheet(scope, local, node, body, css);
    }

    private dispatchStyleSheet(
        scope: Scope,
        receiver: Spelled,
        node: ts.Node,
        body: (element: string) => string,
        css: string,
    ): string {
        const opt = optionalOf(receiver.held);
        if (opt && heldEquals(opt.value, heldHandle("ui-element"))) {
            const definition = `[](const ${this.heldType(receiver.held)}& bbl_target, const std::string& bbl_css, const char* bbl_site) { ${body("bbl::ir::present_optional(bbl_target, bbl_site)")} }`;
            return `${this.dispatcher(scope, "sheet", definition)}(${receiver.cpp}, ${css}, ${siteLiteral(node)});`;
        }
        const target = this.convert(
            "bbl_target",
            receiver.held,
            heldHandle("ui-element"),
            node,
        );
        const definition = `[](const ${this.heldType(receiver.held)}& bbl_target, const std::string& bbl_css) { ${body(target)} }`;
        return `${this.dispatcher(scope, "sheet", definition)}(${receiver.cpp}, ${css});`;
    }

    private dispatcher(
        scope: Scope,
        kind: "sheet" | "select",
        definition: string,
    ): string {
        const helpers = (scope.dispatchers ??= new Map<string, string>());
        let name = helpers.get(definition);
        if (!name) {
            name = `bbl_${kind}_${helpers.size}`;
            helpers.set(definition, name);
        }
        return name;
    }

    /** The object whose property an engine read or store takes (`engineOperand`'s `propertyObject`). */
    private propertyObjectOperand(
        expression: IrExpression,
        scope: Scope,
    ): EngineOperand {
        const object = this.engineOperand(
            expression,
            scope,
            undefined,
            false,
            true,
        );
        // A realm's document engine needs no capture. Entry statements can
        // be outlined into separate units, unlike a function body.
        const read = unview(expression);
        if (
            object.handle !== "ui-element" ||
            read.kind !== "local" ||
            !this.engineProgram?.facts.realm ||
            scope.function === this.program.entry ||
            !this.openBlocks.includes(scope.function.body)
        )
            return object;
        return {
            ...object,
            applyStyleSheet: (body, css) =>
                this.applyStyleSheet(scope, read, object.cpp, body, css),
        };
    }

    /**
     * The engine object an expression is: its handle as storage holds it,
     * or, held in a dynamic place, the one its type names (storage's
     * `engineHandleKind`), which a read unboxes checked: a type assertion's
     * (`scene.camera as FreeCamera`, where the read's own type is a union),
     * else the type under it. A view of another type (`mesh as { material?:
     * unknown }`) keeps the engine object its operand holds.
     */
    private engineTypeOf(
        expression: IrExpression,
        propertyObject = false,
    ): EngineObjectKind | undefined {
        const read = unview(expression);
        // A local typed as an engine object that storage holds dynamic holds
        // other engine objects too (`node as unknown as Mesh`): its type
        // names none of them, but a sprite atlas, which a program may build
        // as a plain object.
        const typed = engineHandleKind(read.type);
        if (
            read.kind === "local" &&
            this.storage.representation(read).kind === "dynamic" &&
            typed &&
            typed !== "sprite-atlas"
        )
            return undefined;
        // An engine object's property a helper reads as another engine
        // object (`engine._device`, the GPU device).
        const owner =
            read.kind === "property"
                ? this.engineTypeOf(read.object, true)
                : undefined;
        // Where a property of it is read or stored (`propertyObject`), a
        // DOM element that may be absent, unboxed checked (a TypeError for
        // null, as JavaScript's), or an element's view.
        const element = (value: IrExpression): EngineObjectKind | undefined => {
            if (!propertyObject) return undefined;
            const representation = this.storage.representation(value);
            return representation.kind === "handle" &&
                representation.handle === "ui-element"
                ? "ui-element"
                : undefined;
        };
        return (
            handleOf(this.heldOf(expression)) ??
            handleOf(this.heldOf(read)) ??
            element(expression) ??
            // A parameter every call passes one kind of engine object.
            (read.kind === "local"
                ? this.engineProgram?.passedHandleParameters.get(read.local)
                : undefined) ??
            engineHandleKind(expression.type) ??
            typed ??
            // An element's view: its class list, style or dataset.
            (propertyObject &&
            owner === "ui-element" &&
            read.kind === "property" &&
            ["classList", "style", "dataset"].includes(read.name)
                ? "ui-element"
                : undefined) ??
            (owner && read.kind === "property"
                ? helperHandleRead(owner, read.name, "", "")?.handle
                : undefined)
        );
    }

    /**
     * `document.pointerLockElement === canvas` (or `!==`), `canvas` the
     * one the program's engine was created on (`EngineFacts.engineCanvases`):
     * whether the engine holds the pointer lock; undefined for another
     * expression.
     */
    private pointerLockComparison(
        expression: Extract<IrExpression, { kind: "binary" }>,
        scope: Scope,
    ): Spelled | undefined {
        const facts = this.engineProgram?.facts;
        if (
            !facts?.engineLocal ||
            (expression.operator !== "===" && expression.operator !== "!==")
        )
            return undefined;
        const isLockElement = (value: IrExpression): boolean => {
            const read = unview(value);
            return (
                read.kind === "global" &&
                read.name === "document.pointerLockElement"
            );
        };
        const isEngineCanvas = (value: IrExpression): boolean => {
            const read = unview(value);
            return (
                read.kind === "local" && facts.engineCanvases.has(read.local)
            );
        };
        if (!(
            (isLockElement(expression.left) &&
                isEngineCanvas(expression.right)) ||
            (isEngineCanvas(expression.left) && isLockElement(expression.right))
        ))
            return undefined;
        const locked = `${this.hostEngineReference(facts.engineLocal, scope, expression.node)}.pointer_locked`;
        return {
            cpp: expression.operator === "===" ? locked : `!${locked}`,
            held: "boolean",
            ...(expression.operator === "!=="
                ? { precedence: CPP_PRECEDENCE.unary }
                : {}),
        };
    }

    /**
     * `owner.link.name` the property table spells through both links
     * (`engine._pbrFallbackTex.texture`, `enginePathRead`), `link` never
     * read on its own; undefined for any other read.
     */
    private enginePathRead(
        expression: IrExpression & { kind: "property" },
        scope: Scope,
    ): Spelled | undefined {
        const link = unview(expression.object);
        if (link.kind !== "property" || link.optional) return undefined;
        const owner = this.engineTypeOf(link.object, true);
        const read = owner && enginePathRead(owner, link.name, expression.name);
        if (!read) return undefined;
        const cpp = read.cpp(
            this.propertyObjectOperand(link.object, scope).cpp,
        );
        return this.engineResult(
            read.value === "number"
                ? { cpp, primitive: "number" }
                : { cpp, handle: read.value },
            this.heldOf(expression),
            expression.node,
        );
    }

    /**
     * `owner.property?.name` where `owner` is an engine object and its
     * `property` a retag of it that may find nothing (a pick's
     * `pickedMesh`, `optionalRetagRead`): the owner spelled once, the test
     * that it found one, and `name` read through the retagged kind's data
     * helper; undefined for any other link.
     */
    private optionalRetagLink(
        object: IrExpression,
        name: string,
        scope: Scope,
        node: ts.Node,
        statements: string[],
    ): { cpp: string; held: Held; found: string } | undefined {
        const read = unview(object);
        if (read.kind !== "property" || read.optional) return undefined;
        const owner = this.engineTypeOf(read.object);
        const retag = owner && optionalRetagRead(owner, read.name);
        if (!retag) return undefined;
        const engineLocal = this.engineProgram?.facts.engineLocal;
        const engine = engineLocal
            ? this.engineReference(engineLocal, scope)
            : refuseEngine(
                  node,
                  "A pick's node read in a program without its engine is not spelled.",
              );
        const ownerCpp = this.temporary();
        statements.push(
            `const auto ${ownerCpp} = ${this.engineOperand(read.object, scope).cpp};`,
        );
        const data = helperDataRead(retag.kind, name, ownerCpp, engine);
        const primitive =
            data?.dataType.kind === "string"
                ? "string"
                : data?.dataType.kind === "number"
                  ? "number"
                  : data?.dataType.kind === "boolean"
                    ? "boolean"
                    : undefined;
        if (!data || !primitive)
            return refuseEngine(
                node,
                `The property ${name} of a ${retag.kind} read through an optional chain is not spelled yet.`,
            );
        return {
            cpp: data.cpp,
            held: primitive,
            found: retag.found(ownerCpp, engine),
        };
    }

    /**
     * An element read of an engine object whose key generation knows the
     * possible names of (`possibleValues`, `material[field]` over a list of
     * field names): the property read the key names, each spelled as the
     * program's property read is; undefined for another.
     */
    private namedEngineRead(
        expression: IrExpression & { kind: "element" },
        scope: Scope,
    ): Spelled | undefined {
        const handle = this.engineTypeOf(expression.object);
        if (!handle || this.expressionHasEffects(expression.object))
            return undefined;
        let names = possibleValues(expression.index);
        // An indexed list can supply a bounded collection key without a single
        // known index. Test the actual key, including a missing array entry.
        if (!names && handle === "ui-element")
            names = childCollectionKeys(expression.index.type);
        if (
            !names ||
            names.length === 0 ||
            !names.every((name) => typeof name === "string")
        )
            return undefined;
        const node = expression.node;
        const key = this.temporary();
        const arms = [...new Set(names)].map((name) => {
            const read = this.spell(
                {
                    kind: "property",
                    object: expression.object,
                    name,
                    optional: false,
                    node,
                    type: expression.type,
                },
                scope,
            );
            return `if (${key} == bbl::ir::box(std::string(${stringLiteral(name)}))) return ${this.boxed(read, node)};`;
        });
        return {
            cpp: `[&](const bbl::ir::Value& ${key}) -> bbl::ir::Value { ${arms.join(" ")} return bbl::ir::Value(); }(${this.boxed(this.spell(expression.index, scope), node)})`,
            held: "value",
        };
    }

    /**
     * A read off a value whose type's present members name one engine
     * object the engine reads the property of, which no other read spelled
     * (`const mesh = body.node as Mesh`, then `mesh.worldMatrix`; a
     * `SpriteRenderer | null`'s `layers`): the engine's read where the
     * value holds that object at run time (`engine_handle_if`), else the
     * dynamic read.
     */
    private engineKindRead(
        expression: IrExpression & { kind: "property" },
        scope: Scope,
    ): Spelled | undefined {
        const object = unview(expression.object);
        const kind =
            presentEngineHandleKind(object.type) ??
            (this.engineProgram &&
            (expression.name === "_cpuPositions" ||
                expression.name === "_cpuNormals" ||
                expression.name === "_cpuUvs" ||
                expression.name === "_cpuIndices")
                ? "mesh"
                : undefined);
        if (!kind) return undefined;
        const node = expression.node;
        const value = this.temporary();
        const handle = this.temporary();
        // A property the engine does not spell stays the dynamic read.
        const spelled = this.spellable(() =>
            this.engine(node, scope).read(
                {
                    cpp: `(*${handle})`,
                    expression: expression.object,
                    handle: kind,
                },
                expression.name,
                expression,
            ),
        );
        if (!spelled) return undefined;
        const read = this.engineResult(spelled, this.heldOf(expression), node);
        const dynamic = this.propertyRead(
            { cpp: value, held: "value" },
            expression.name,
            node,
        );
        return {
            cpp: `[&](const bbl::ir::Value& ${value}) -> bbl::ir::Value { if (const auto ${handle} = bbl::ir::engine_handle_if<${engineObjectCppType(kind)}>(${value})) return ${this.boxed(read, node)}; return ${dynamic.cpp}; }(${this.boxed(this.spell(expression.object, scope), node)})`,
            held: "value",
        };
    }

    /**
     * A dynamic access of `receiver` (an element, a delete, a spread, a
     * method call): an engine object's properties are the engine's, which
     * emission spells through the engine, so one statically known refuses
     * here. One known only at run time is the runtime's `Unsupported`.
     */
    private dynamicReceiver(
        receiver: IrExpression,
        access: string,
        node: ts.Node,
    ): void {
        const handle =
            this.engineTypeOf(receiver) ?? this.presentEngineTypeOf(receiver);
        if (handle)
            refuseEngine(
                node,
                `${access} on an engine object (${handle}) is not spelled: its properties are the engine's.`,
            );
    }

    /**
     * The engine object a value that may be absent is where present (a
     * pick's `PickingInfo | null`): the one kind its present members name;
     * undefined for a local storage holds dynamic whose type names one,
     * which holds other engine objects too (`engineTypeOf`).
     */
    private presentEngineTypeOf(
        expression: IrExpression,
    ): EngineObjectKind | undefined {
        const read = unview(expression);
        if (
            read.kind === "local" &&
            this.storage.representation(read).kind === "dynamic" &&
            engineHandleKind(read.type)
        )
            return undefined;
        const kinds = new Set(
            presentMembers(expression.type).map((member) =>
                engineHandleKind(member),
            ),
        );
        const [kind] = kinds;
        if (kinds.size === 1 && kind) return kind;
        // An engine object's property a helper reads as another engine
        // object that may be absent (`scene._envTextures`).
        const owner =
            read.kind === "property"
                ? this.engineTypeOf(read.object, true)
                : undefined;
        return owner && read.kind === "property"
            ? helperHandleRead(owner, read.name, "", "")?.handle
            : undefined;
    }

    private engineCpp(spelled: EngineSpelled): string {
        if (spelled.bodyHeader) this.bodyHeaders.push(spelled.bodyHeader);
        return spelled.cpp;
    }

    /**
     * What an engine operation or read yields: its handle, a native field's
     * primitive converted to the form storage holds `expression` in, or a
     * native value held as storage holds it; an operation yielding no handle
     * is a statement.
     */
    private engineResult(
        spelled: EngineSpelled,
        held: Held,
        node: ts.Node,
    ): Spelled {
        const cpp = this.engineCpp(spelled);
        const fill = spelled.meshWalkFill
            ? { meshWalkFill: spelled.meshWalkFill }
            : {};
        if (spelled.primitive)
            return {
                cpp: this.convert(cpp, spelled.primitive, held, node),
                held,
            };
        if (spelled.optionalHandle)
            return {
                cpp,
                held: heldOptional(
                    spelled.optionalHandle.absent,
                    heldHandle(spelled.optionalHandle.handle),
                ),
                ...fill,
            };
        // A bare handle read whose expected type is an optional handle
        // (`scene.camera`, `mesh.material`, etc.) may carry an invalid
        // sentinel: map sentinels to `std::nullopt` via `optional_engine_handle`.
        const opt = optionalOf(held);
        if (
            spelled.handle &&
            !spelled.holdsNull &&
            opt &&
            heldEquals(opt.value, heldHandle(spelled.handle))
        )
            return {
                cpp: `bbl::ir::optional_engine_handle<${this.heldType(opt.value)}>(${cpp})`,
                held,
                ...fill,
            };
        // No engine spelling yields a primitive that may be absent: a value
        // it yields there is a dynamic one.
        if (!spelled.handle && opt) return { cpp, held: "value", ...fill };
        return {
            cpp,
            held: spelled.handle
                ? heldHandle(spelled.handle)
                : spelled.value
                  ? "value"
                  : held,
            ...fill,
        };
    }

    /**
     * Expands an engine call's or engine method's arguments, reading any
     * fixed-length tuple spread lane by lane through `EngineOperand.lanes`.
     */
    private expandEngineArguments(
        args: readonly IrArgument[],
        scope: Scope,
        bindings: EngineBinding[],
        bindEffects: boolean,
        refusal: string,
    ): EngineOperand[] {
        return args.flatMap((argument) => {
            if (!argument.spread) {
                return [
                    this.engineOperand(
                        argument.value,
                        scope,
                        bindings,
                        bindEffects,
                    ),
                ];
            }
            const spreadType = argument.value.type;
            if (
                (spreadType.flags & ts.TypeFlags.Object) !== 0 &&
                ((spreadType as ts.ObjectType).objectFlags &
                    ts.ObjectFlags.Reference) !==
                    0 &&
                ((spreadType as ts.TypeReference).target.objectFlags &
                    ts.ObjectFlags.Tuple) !==
                    0
            ) {
                const elementFlags = (
                    (spreadType as ts.TypeReference).target as ts.TupleType
                ).elementFlags;
                if (
                    elementFlags.length > 0 &&
                    elementFlags.every(
                        (flag) => (flag & ts.ElementFlags.Required) !== 0,
                    )
                ) {
                    const tuple = this.engineOperand(
                        argument.value,
                        scope,
                        bindings,
                        bindEffects,
                    );
                    const lanes = tuple.lanes?.(elementFlags.length);
                    if (lanes) {
                        return lanes.map((lane) => ({
                            cpp: lane,
                            expression: argument.value,
                            asNumber: () => lane,
                        }));
                    }
                }
            }
            refuseEngine(argument.value.node, refusal);
        });
    }

    /** A call of an engine operation (`babylon-lite#createSphere`), through the engine spelling. */
    private engineCall(
        name: string,
        expression: IrExpression & { kind: "call" },
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const factoredInit = scope.factoredCalls?.get(expression);
        if (factoredInit !== undefined) {
            const call = this.engine(node, scope).call(
                name,
                [],
                node,
                expression,
                factoredInit,
            );
            if (call)
                return this.engineResult(
                    call,
                    call.primitive ? this.heldOf(expression) : "void",
                    node,
                );
        }
        // The arguments spelled; with `bindEffects`, the parts that run code
        // bound beside the tuples read lane by lane.
        const spelledCall = (bindEffects: boolean) => {
            const bindings: EngineBinding[] = [];
            const args = this.expandEngineArguments(
                expression.arguments,
                scope,
                bindings,
                bindEffects,
                "A spread argument of an engine operation is not spelled.",
            );
            const call = this.engine(node, scope).call(
                name,
                args,
                node,
                expression,
            );
            if (!call)
                return refuseEngine(
                    node,
                    `The engine operation ${name} is not spelled yet.`,
                );
            return { call, bindings };
        };
        // What the first spelling allocates, dropped where the call is spelled again.
        const caches = this.caches.length;
        const temporaries = this.temporaries;
        let { call, bindings } = spelledCall(false);
        // A native primitive result (`addSprite2DIndex`'s index) is held as
        // the call's storage holds it; another result is its own.
        const resultHeld = (spelled: EngineSpelled): Held =>
            spelled.primitive ? this.heldOf(expression) : "void";
        if (bindings.length === 0)
            return this.engineResult(call, resultHeld(call), node);
        // The tuples read lane by lane run first, in source order: any other
        // argument part that runs code is bound with them, in source order,
        // where the spelling allows (`bindEffects`); else it would run
        // after them.
        const outside = (current: readonly EngineBinding[]) => {
            const bound = new Set(current.map((binding) => binding.expression));
            const runsCodeOutside = (value: IrExpression): boolean => {
                if (bound.has(value)) return false;
                // A primitive generation knows is spelled as it, read
                // through nothing that runs.
                const known = generationValue(value);
                if (
                    known !== UNKNOWN_AT_GENERATION &&
                    (known === null || typeof known !== "object")
                )
                    return false;
                const read = unview(value);
                if (read.kind === "object")
                    return read.fields.some(runsCodeOutside);
                if (read.kind === "array")
                    return read.elements.some((element) =>
                        runsCodeOutside(element.value),
                    );
                const copied = copiedObjectFields(read);
                if (copied)
                    return (
                        runsCodeOutside(copied.source) ||
                        [...copied.fields.values()].some(runsCodeOutside)
                    );
                return this.expressionHasEffects(value);
            };
            return expression.arguments.some((argument) =>
                runsCodeOutside(argument.value),
            );
        };
        if (outside(bindings)) {
            this.caches.length = caches;
            this.temporaries = temporaries;
            ({ call, bindings } = spelledCall(true));
        }
        if (outside(bindings))
            refuseEngine(
                node,
                "An engine operation reading a tuple lane by lane beside arguments that run code is not spelled yet.",
            );
        const statements = [...bindings]
            .sort(
                (left, right) =>
                    left.expression.node.getStart() -
                    right.expression.node.getStart(),
            )
            .flatMap((binding) => binding.statements);
        return this.engineResult(
            {
                ...call,
                cpp: `[&]() { ${statements.join(" ")} return ${call.cpp}; }()`,
            },
            resultHeld(call),
            node,
        );
    }

    /** Evaluate the DOM receiver before an RHS that can reassign it.
     * The captured handle must not use a dispatcher closing over the old local.
     */
    private storeReceiver(
        receiver: IrExpression,
        rhs: IrExpression,
        scope: Scope,
        bindings: EngineBinding[],
    ): EngineOperand {
        const object = this.propertyObjectOperand(receiver, scope);
        if (object.handle !== "ui-element" || !this.expressionHasEffects(rhs))
            return object;
        const cpp = this.temporary();
        bindings.push({
            expression: receiver,
            statements: [
                this.evaluatedOnce("auto", cpp, object.cpp, { isConst: true }),
            ],
        });
        return {
            cpp,
            expression: receiver,
            handle: object.handle,
            ...(object.applyStyleSheet && {
                applyStyleSheet: (body, css) =>
                    this.dispatchStyleSheet(
                        scope,
                        { cpp, held: heldHandle("ui-element") },
                        receiver.node,
                        body,
                        css,
                    ),
            }),
        };
    }

    /** A store to a handle-held object's property, as a statement; undefined for another store. */
    private engineStore(value: IrExpression, scope: Scope): string | undefined {
        // A native node-particle system's scalar, named by its indices.
        const particle =
            value.kind === "assign" &&
            this.engineProgram &&
            this.engine(value.node, scope).nativeParticleStore(
                value,
                (operand) => this.engineOperand(operand ?? value.value, scope),
            );
        if (particle) return particle;
        // Flat markup (`lowered-flat`): the element, then each operand's
        // text in order, escaped into the lowering's holes; a style
        // template's joined in as it is, the element's style attribute.
        const flat = this.engineProgram?.flatMarkup(value);
        if (
            flat &&
            value.kind === "assign" &&
            value.target.kind === "property"
        ) {
            const element = this.propertyObjectOperand(
                value.target.object,
                scope,
            );
            const texts = flat.substitutions.map((each, index) => ({
                name: `markup_text_${index}`,
                cpp: this.stringOf(this.spell(each, scope), each.node),
            }));
            const engine = this.engineProgram!.facts.realm
                ? WINDOW_DOCUMENT_ENGINE_CPP
                : this.hostEngineReference(
                      this.engineProgram!.facts.engineLocal ??
                          refuse(
                              value.node,
                              "Markup without its engine is not spelled.",
                          ),
                      scope,
                      value.node,
                  );
            const rml = jsConcat(
                flat.chunks.map((chunk) =>
                    typeof chunk === "string"
                        ? stringLiteral(chunk)
                        : flat.style
                          ? texts[chunk]!.name
                          : `bbl::ui_escape_rml(${texts[chunk]!.name})`,
                ),
            );
            const store = flat.style
                ? uiSetAttributeCpp(
                      engine,
                      "markup_element",
                      stringLiteral("style"),
                      rml,
                  )
                : uiSetInnerRmlCpp(engine, "markup_element", rml);
            const parsed = flat.parsed;
            const stored = parsed
                ? `if (${parsed.operands
                      .map(
                          (operand) =>
                              `bbl::ui_holds_markup(${texts[operand]!.name})`,
                      )
                      .join(
                          " || ",
                      )}) ${uiSetInnerHtmlCpp(engine, "markup_element", jsConcat(parsed.chunks.map((chunk) => (typeof chunk === "string" ? stringLiteral(chunk) : texts[chunk]!.name))))}; else ${store};`
                : `${store};`;
            return `{ ${this.evaluatedOnce("auto", "markup_element", element.cpp, { isConst: true })} ${texts.map((text) => this.evaluatedOnce("std::string", text.name, text.cpp, { isConst: true })).join(" ")} ${stored} }`;
        }
        // A store by a computed key (`SSAO_COMPUTED_KEY_STORE`): the key
        // once, then the store its name makes (`EngineReach.keyedStores`).
        const keyed = this.engineProgram?.keyedStores.get(value);
        if (
            keyed &&
            value.kind === "assign" &&
            value.target.kind === "element"
        ) {
            const key = this.temporary();
            const arms = keyed.map(
                (store) =>
                    `if (${SSAO_COMPUTED_KEY_STORE.armTest(key, store.target.name)}) { ${this.engineStore(store, scope)!} }`,
            );
            return `{ const auto& ${key} = ${this.stringOf(this.unconverted(value.target.index, scope), value.node)}; ${arms.join(" ")} }`;
        }
        if (
            value.kind !== "assign" ||
            value.target.kind !== "property" ||
            !this.engineTypeOf(value.target.object, true)
        )
            return undefined;
        // A value read lane by lane whose read runs code is bound once
        // first, where reading the object runs none.
        const bindings: EngineBinding[] = [];
        const object = this.storeReceiver(
            value.target.object,
            value.value,
            scope,
            bindings,
        );
        const write = this.engineCpp(
            this.engine(value.node, scope).write(
                object,
                value.target.name,
                this.engineOperand(
                    value.value,
                    scope,
                    this.expressionHasEffects(value.target.object)
                        ? undefined
                        : bindings,
                ),
                value,
                value.operator,
            ),
        );
        return bindings.length === 0
            ? write
            : `{ ${bindings.flatMap((binding) => binding.statements).join(" ")} ${write} }`;
    }

    /**
     * An engine property assignment whose value is read
     * (`const camera = (scene.camera = createArcRotateCamera(...))`): the
     * value bound once, stored through the engine spelling, and yielded;
     * undefined for another assignment.
     */
    private engineHandleStore(
        expression: IrExpression & { kind: "assign" },
        kind: Held,
        scope: Scope,
    ): Spelled | undefined {
        const target = expression.target;
        if (
            expression.operator !== undefined ||
            target.kind !== "property" ||
            !this.engineTypeOf(target.object, true)
        )
            return undefined;
        const node = expression.node;
        // A value generation knows (`msg.style.opacity = "0"` an arrow
        // returns): stored, then yielded, in either order alike.
        const known = generationValue(expression.value);
        if (
            typeof known === "string" ||
            typeof known === "number" ||
            typeof known === "boolean"
        ) {
            const write = this.engineStore(expression, scope);
            const result = this.spell(expression.value, scope);
            if (write)
                return {
                    cpp: `[&]() { ${write} return ${this.convertSpelled(result, kind, node)}; }()`,
                    held: kind,
                };
        }
        if (this.expressionHasEffects(target.object))
            refuseEngine(
                node,
                "A store on an engine object whose receiver runs code, read as a value, is not spelled yet.",
            );
        const bindings: EngineBinding[] = [];
        const receiver = this.storeReceiver(
            target.object,
            expression.value,
            scope,
            bindings,
        );
        const capture = bindings
            .flatMap((binding) => binding.statements)
            .join(" ");
        const value = this.engineOperand(expression.value, scope);
        if (value.handle) {
            const stored = this.temporary();
            const write = this.engineCpp(
                this.engine(node, scope).write(
                    receiver,
                    target.name,
                    { ...value, cpp: stored },
                    expression,
                    undefined,
                ),
            );
            return {
                cpp: `[&]() { ${capture}auto ${stored} = ${value.cpp}; ${write} return ${this.convert(stored, heldHandle(value.handle), kind, node)}; }()`,
                held: kind,
            };
        }
        const spelled = this.spell(expression.value, scope);
        if (
            spelled.held === "boolean" ||
            spelled.held === "number" ||
            spelled.held === "string" ||
            (receiver.handle === "ui-element" && spelled.held === "value")
        ) {
            const stored = this.temporary();
            // The setter converts its input; the assignment yields the original value.
            const bound = { cpp: stored, held: spelled.held };
            const operand: EngineOperand = {
                boxed: () => this.boxed(bound, node),
                stringified: () => this.stringOf(bound, node),
                cpp: stored,
                expression: expression.value,
                ...(spelled.held === "boolean"
                    ? { asBoolean: () => stored }
                    : spelled.held === "number"
                      ? { asNumber: () => stored }
                      : spelled.held === "string"
                        ? { text: () => stored }
                        : {}),
            };
            const write = this.engineCpp(
                this.engine(node, scope).write(
                    receiver,
                    target.name,
                    operand,
                    expression,
                    undefined,
                ),
            );
            return {
                cpp: `[&]() { ${capture}const auto ${stored} = ${spelled.cpp}; ${write} return ${this.convert(stored, spelled.held, kind, node)}; }()`,
                held: kind,
            };
        }
        refuseEngine(
            node,
            "A store on an engine object read as a value is spelled only for an engine object value.",
        );
    }

    /**
     * A render target a task's config holds (`task.config.rt`, `.rst`),
     * read off the task (`renderTaskTargetsCpp`); a resolve target the task
     * has none of boxes to undefined, as the pin's config holds none.
     * Undefined for another read.
     */
    private renderTaskTargetRead(
        expression: IrExpression & { kind: "property" },
        scope: Scope,
    ): Spelled | undefined {
        const config = unview(expression.object);
        if (
            (expression.name !== "rt" && expression.name !== "rst") ||
            config.kind !== "property" ||
            config.name !== "config" ||
            this.engineTypeOf(config.object) !== "task"
        )
            return undefined;
        const engineLocal = this.engineProgram?.facts.engineLocal;
        if (!engineLocal)
            return refuseEngine(
                expression.node,
                "A render task's targets in a program without createEngine are not spelled.",
            );
        const targets = renderTaskTargetsCpp(
            this.engineReference(engineLocal, scope),
            this.engineOperand(config.object, scope).cpp,
        );
        return {
            cpp: `${targets}.${expression.name}`,
            held: heldHandle("render-target"),
        };
    }

    /** `object.<vector>.<component>` read on a handle-held object, held as storage holds it; undefined for another read. */
    private engineVectorComponentRead(
        expression: IrExpression & { kind: "property" },
        scope: Scope,
    ): Spelled | undefined {
        const vector = expression.object;
        if (
            vector.kind !== "property" ||
            !this.engineTypeOf(vector.object, true)
        )
            return undefined;
        const read = this.engine(expression.node, scope).vectorComponentRead(
            this.propertyObjectOperand(vector.object, scope),
            vector.name,
            expression.name,
        );
        return (
            read &&
            this.engineResult(read, this.heldOf(expression), expression.node)
        );
    }

    /**
     * `object.<vector>.<component> op= value` on a handle-held object, as
     * statements, a lane of a list member written as `<vector>.<list>` and
     * its index generation knows (`layer.view.positionPx[0]`); undefined
     * for another store.
     */
    private engineVectorComponentStore(
        value: IrExpression,
        scope: Scope,
    ): readonly string[] | undefined {
        if (value.kind !== "assign") return undefined;
        if (value.target.kind === "element") {
            const list = unview(value.target.object);
            const index = generationValue(value.target.index);
            if (list.kind !== "property" || typeof index !== "number")
                return undefined;
            if (this.engineTypeOf(list.object, true)) {
                return this.engine(value.node, scope).vectorComponentWrite(
                    this.propertyObjectOperand(list.object, scope),
                    list.name,
                    String(index),
                    this.engineOperand(value.value, scope),
                    value,
                    value.operator,
                );
            }
            const vector = unview(list.object);
            if (
                vector.kind !== "property" ||
                !this.engineTypeOf(vector.object, true)
            )
                return undefined;
            return this.engine(value.node, scope).vectorComponentWrite(
                this.propertyObjectOperand(vector.object, scope),
                `${vector.name}.${list.name}`,
                String(index),
                this.engineOperand(value.value, scope),
                value,
                value.operator,
            );
        }
        if (value.target.kind !== "property") return undefined;
        // Through a view of the member (`material._anisotropy!.intensity`).
        const vector = unview(value.target.object);
        if (
            vector.kind !== "property" ||
            !this.engineTypeOf(vector.object, true)
        )
            return undefined;
        return this.engine(value.node, scope).vectorComponentWrite(
            this.propertyObjectOperand(vector.object, scope),
            vector.name,
            value.target.name,
            this.engineOperand(value.value, scope),
            value,
            value.operator,
        );
    }

    /** `object.<vector>.set(...)` on a handle-held object, as statements; undefined for another call. */
    private engineVectorSet(
        value: IrExpression,
        scope: Scope,
    ): readonly string[] | undefined {
        if (
            value.kind !== "call" ||
            value.callee.kind !== "method" ||
            value.callee.name !== "set"
        )
            return undefined;
        const vector = unview(value.callee.receiver);
        if (
            vector.kind !== "property" ||
            !this.engineTypeOf(vector.object, true)
        )
            return undefined;
        // A receiver that runs code bound once before the writes (a mesh's
        // lane writes it, then marks it dirty); the operands follow it, in
        // order, in the vector's braced initializer.
        const bindings: EngineBinding[] = [];
        const object = this.engineOperand(
            vector.object,
            scope,
            bindings,
            true,
            true,
        );
        const [only] = value.arguments;
        const statements = this.engine(value.node, scope).vectorSet(
            object,
            vector.name,
            only?.spread && value.arguments.length === 1
                ? // One array value spread: bound once, then read lane by lane.
                  { spread: this.engineOperand(only.value, scope, bindings) }
                : value.arguments.map((argument) => {
                      if (argument.spread)
                          refuseEngine(
                              argument.value.node,
                              "A spread argument of an engine vector's set beside others is not spelled.",
                          );
                      return this.engineOperand(argument.value, scope);
                  }),
            value.node,
        );
        return [
            ...bindings.flatMap((binding) => binding.statements),
            ...statements,
        ];
    }

    /**
     * `object.<method>(...)` on a handle-held object, or a scene node's
     * `children.push(child)` on its own list (`childPush`), as a statement;
     * undefined for another call.
     */
    private engineMethodCall(
        value: IrExpression,
        scope: Scope,
    ): string | undefined {
        const pushed = childPush(value);
        if (pushed && this.engineTypeOf(pushed.node))
            return this.engine(value.node, scope).childPush(
                this.engineOperand(pushed.node, scope),
                this.engineOperand(pushed.child, scope),
                value.node,
            );
        if (
            value.kind !== "call" ||
            value.callee.kind !== "method" ||
            !this.engineTypeOf(value.callee.receiver)
        )
            return undefined;
        const bindings: EngineBinding[] = [];
        const receiver = this.engineOperand(
            value.callee.receiver,
            scope,
            bindings,
            true,
            true,
        );
        const args = this.expandEngineArguments(
            value.arguments,
            scope,
            bindings,
            true,
            "A spread argument of an engine object's method is not spelled.",
        );
        const call = this.engine(value.node, scope).method(
            receiver,
            value.callee.name,
            args,
            value.node,
        );
        return bindings.length > 0
            ? `{ ${bindings.flatMap((binding) => binding.statements).join(" ")} ${call} }`
            : call;
    }

    // ── conversions ───────────────────────────────────────────────────

    /**
     * The C++ type of a value held as `kind` at `site` (the value, or the
     * local, parameter or function holding it): an engine handle's is the
     * engine spelling's.
     */
    private heldType(kind: Held): string {
        // The engine anywhere but the local its creation is declared in is a
        // `bbl::StoredEngine` (its handle type), which an operation dereferences.
        // Its type names no engine: a program reaching no engine operation
        // holds engine objects too (a typed list of them).
        const handle = handleOf(kind);
        if (handle) return engineObjectCppType(handle);
        const struct = structOf(kind);
        if (struct !== undefined) return `bbl::js::Ref<native_${struct}>`;
        const elements = elementsOf(kind);
        if (elements) return `bbl::js::Array<${this.heldType(elements)}>`;
        const entries = entriesOf(kind);
        if (entries)
            return entries.weak
                ? `bbl::js::WeakMap<${this.heldType(entries.value)}>`
                : `bbl::js::Map<${this.heldType(entries.key)}, ${this.heldType(entries.value)}>`;
        const entry = entryOf(kind);
        if (entry)
            return `std::pair<${this.heldType(entry.key)}, ${this.heldType(entry.value)}>`;
        const members = membersOf(kind);
        if (members) return `bbl::js::Set<${this.heldType(members)}>`;
        const values = dictionaryOf(kind);
        if (values)
            return `bbl::js::Dictionary<std::string, ${this.heldType(values)}>`;
        const typed = typedOf(kind);
        if (typed) return `bbl::js::TypedArray<${typed}>`;
        if (kind === "dataview") return "bbl::js::DataView";
        if (kind === "json") return "bbl::js::JsonValue";
        const optional = optionalOf(kind);
        if (optional) return `std::optional<${this.heldType(optional.value)}>`;
        const prom = promiseOf(kind);
        if (prom) return `bbl::js::Promise<${this.heldType(prom)}>`;
        const variant = variantOf(kind);
        if (variant) {
            const parts = [
                ...(variant.absent === "undefined" || variant.absent === "both"
                    ? ["bbl::ir::Undefined"]
                    : []),
                ...(variant.absent === "null" || variant.absent === "both"
                    ? ["bbl::ir::Null"]
                    : []),
                ...variant.members.map((member) => this.heldType(member)),
            ];
            return `std::variant<${parts.join(", ")}>`;
        }
        const closure = closureOf(kind);
        if (closure !== undefined)
            return this.closureEnvType(this.closureFunction(closure));
        const fnRef = functionRefOf(kind);
        if (fnRef !== undefined)
            return `bbl::js::FunctionRef<${this.heldType(fnRef.result)}(${fnRef.parameters.map((param) => this.heldType(param)).join(", ")}), ${this.callableKind(fnRef)}>`;
        return kind === "void"
            ? "void"
            : (unboxedTypes.get(kind) ?? "bbl::ir::Value");
    }

    /** The C++ type of a stored value (a local, a parameter): `void` stores as a `Value`. */
    private storedType(representation: IrRepresentation): string {
        const kind = held(representation);
        return this.heldType(kind === "void" ? "value" : kind);
    }

    /** How a value is held, as storage represents it. */
    private heldOf(value: IrStored): Held {
        return held(this.storage.representation(value));
    }

    /** How the object a literal or a library call makes is held, before its use boxes it. */
    private madeOf(value: IrExpression): Held {
        const made = this.storage.made(value);
        return made ? held(made) : this.heldOf(value);
    }

    /** Strips any optional wrappers from a native held kind. */
    private unwrapNativeHeld(kind: Held): Held {
        let current = kind;
        let opt = optionalOf(current);
        while (opt) {
            current = opt.value;
            opt = optionalOf(current);
        }
        return nativeHeld(current) ? current : kind;
    }

    /** An optional's value, present as its program says: an array's element (`Spelled.element`) is read as itself. */
    private presentCpp(cpp: string, node: ts.Node, element?: string): string {
        const site = siteLiteral(node);
        return element
            ? `bbl::ir::native_element_present${element}, ${site})`
            : `bbl::ir::present_optional(${cpp}, ${site})`;
    }

    /**
     * Whether an optional held as `from` is made `to` by its value, present
     * (`presentCpp`): a reference and a function have an undefined of their
     * own, which their use finds.
     */
    private takesPresent(from: Held, to: Held): boolean {
        const optional = optionalOf(from);
        if (!optional || !heldEquals(to, optional.value)) return false;
        if (optional.absent !== "undefined") return true;
        const struct = structOf(to);
        return struct === undefined
            ? functionRefOf(to) === undefined && closureOf(to) === undefined
            : this.nativeStruct(struct).absent !== "undefined";
    }

    /**
     * How a read consuming a struct at once reads the element `spelled` is,
     * made `to`, present as its program says: in place.
     */
    private borrowedElement(
        { element, held }: Spelled,
        to: Held,
        node: ts.Node,
    ): { readonly borrowed?: string } {
        return element &&
            structOf(to) !== undefined &&
            this.takesPresent(held, to)
            ? {
                  borrowed: `bbl::ir::native_element_present_in${element}, ${siteLiteral(node)})`,
              }
            : {};
    }

    /** Unwraps an optional native value to its present native value (`presentCpp`). */
    private presentNative(spelled: Spelled, node: ts.Node): Spelled {
        const inner = this.unwrapNativeHeld(spelled.held);
        if (heldEquals(inner, spelled.held)) return spelled;
        return {
            ...this.borrowedElement(spelled, inner, node),
            cpp: this.convertSpelled(spelled, inner, node),
            held: inner,
        };
    }

    /** Unwraps an optional native operand to its present native value (`present_optional`). */
    private presentNativeSpelled(spelled: Spelled, node: ts.Node): Spelled {
        const inner = this.unwrapNativeHeld(spelled.held);
        if (heldEquals(inner, spelled.held)) return spelled;
        const { element, ...rest } = spelled;
        return {
            ...rest,
            ...this.borrowedElement(spelled, inner, node),
            cpp: this.convertSpelled(spelled, inner, node),
            held: inner,
        };
    }

    private presentNativeOperand(operand: Operand, node: ts.Node): Operand {
        const inner = this.unwrapNativeHeld(operand.held);
        if (heldEquals(inner, operand.held)) return operand;
        const {
            identifier: _identifier,
            borrowed: _borrowed,
            local: _local,
            element,
            ...rest
        } = operand;
        void _identifier;
        void _borrowed;
        void _local;
        return {
            ...rest,
            ...this.borrowedElement(operand, inner, node),
            cpp: this.convertSpelled(operand, inner, node),
            held: inner,
            effects: true,
            constant: false,
        };
    }

    /** The native structs plain data is read as: each has its reader (`readStructPieces`). */
    private readonly readStructs = new Set<number>();

    /** Records the structs reading plain data as `kind` makes. */
    private readsData(kind: Held): void {
        const struct = structOf(kind);
        if (struct !== undefined) {
            if (this.readStructs.has(struct)) return;
            this.readStructs.add(struct);
            const native = this.nativeStruct(struct);
            for (const field of native.fields) {
                const held = this.storedHeld(field.representation);
                if (!isElidedNeverSetField(native, field) && this.isData(held))
                    this.readsData(held);
            }
            return;
        }
        for (const inner of [
            optionalOf(kind)?.value,
            elementsOf(kind),
            dictionaryOf(kind),
            ...(variantOf(kind)?.members ?? []),
        ])
            if (inner) this.readsData(inner);
    }

    /**
     * Whether plain data, or a copy of a message's, may be a value held as
     * `kind`: no function, class instance, engine object nor collection. A struct's field that is one of
     * them is one no data gives, which the struct may lack.
     */
    private isData(kind: Held, within = new Set<number>()): boolean {
        if (typeof kind === "string" || typedOf(kind) !== undefined)
            return true;
        const struct = structOf(kind);
        if (struct !== undefined) {
            if (within.has(struct)) return true;
            within.add(struct);
            const native = this.nativeStruct(struct);
            return (
                (native.literalOnly === true || native.length !== undefined) &&
                native.fields.every(
                    (field) =>
                        isElidedNeverSetField(native, field) ||
                        field.unset === true ||
                        this.isData(
                            this.storedHeld(field.representation),
                            within,
                        ),
                )
            );
        }
        const variant = variantOf(kind);
        if (variant)
            return variant.members.every((each) => this.isData(each, within));
        const inner =
            optionalOf(kind)?.value ?? elementsOf(kind) ?? dictionaryOf(kind);
        return inner !== undefined && this.isData(inner, within);
    }

    /** `cpp`, a value of parsed JSON, as the native object the program holds there. */
    private readParsed(cpp: string, to: Held, node: ts.Node): string {
        if (variantOf(to))
            return refuse(
                node,
                `Parsed JSON is used as a ${formatHeld(to)}; the IR states no conversion.`,
            );
        this.readsData(to);
        return `bbl::ir::read_document<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
    }

    /** The structs, closures and functions the program holds natively, and their members' and dynamic forms. */
    private nativePieces() {
        this.spellingForms = true;
        const members = this.nativeMemberPieces();
        const functionPieces = this.boxedFunctionPieces();
        this.spellingForms = false;
        const memberPieces = [...members, ...this.readStructPieces()];
        const read = this.readStructs.size;
        // First of the types: a closure a field holds is registered there.
        const structPieces = this.nativeStructPieces();
        const envPieces = this.closureEnvPieces();
        if (this.readStructs.size !== read)
            refuse(
                this.program.entry.declaration,
                "A closure's environment reads plain data its structs do not state.",
            );
        return { memberPieces, structPieces, functionPieces, envPieces };
    }

    /** The field `name` of a native struct where its objects have a place for it. */
    private heldField(id: number, name: string) {
        const own = this.structField(id, name);
        return own && !isElidedNeverSetField(this.nativeStruct(id), own.field)
            ? own
            : undefined;
    }

    /** The names whose values a native struct has a field for. */
    private heldNames(id: number): string[] {
        const struct = this.nativeStruct(id);
        return struct.fields
            .filter((field) => !isElidedNeverSetField(struct, field))
            .map((field) => getterProperty(field.name) ?? field.name);
    }

    /** `heldNames` as a C++ list. */
    private heldKeys(id: number): string {
        return `{${this.heldNames(id).map(stringLiteral).join(", ")}}`;
    }

    /** The value under `name`, one no field of the struct names, of an object that keeps its keys: undefined unless data gave it. */
    private unnamedRead(
        id: number,
        object: string,
        name: string,
    ): string | undefined {
        if (!this.nativeStruct(id).keyed || this.heldField(id, name))
            return undefined;
        this.keysFrom.asked.add(id);
        return `bbl::ir::unnamed_member(${object}->keys_, ${stringLiteral(name)}).value_or(${UNDEFINED_VALUE_CPP})`;
    }

    /** The structs data gives keys to, and those whose values are asked for by key. */
    private readonly keysFrom = {
        data: new Set<number>(),
        asked: new Set<number>(),
        copies: new Map<number, Set<number>>(),
    };

    /** The statement copying the own keys of `from` into `to`: `overwritten`, the names a later member sets. */
    private keysCopy(
        to: { readonly struct: number; readonly ref: string },
        from: { readonly struct: number; readonly ref: string },
        excluded: readonly string[] = [],
        overwritten: ReadonlySet<string> = new Set(),
    ): string {
        const { copies } = this.keysFrom;
        copies.set(
            from.struct,
            (copies.get(from.struct) ?? new Set()).add(to.struct),
        );
        const given = new Set(this.heldNames(from.struct));
        const lacking = this.heldNames(to.struct).filter(
            (name) => !given.has(name) && !overwritten.has(name),
        );
        return `bbl::ir::copy_keys(${to.ref}, ${from.ref}, {${excluded.map(stringLiteral).join(", ")}}, {${lacking.map(stringLiteral).join(", ")}});`;
    }

    /**
     * The structs whose objects hold what data gives under keys no field of
     * theirs names (`bbl::ir::OwnKeys`): data reaches them, itself or by a
     * copy, and so does what asks for a value by its key.
     */
    private unnamedHolders(): ReadonlySet<number> {
        const { data, asked, copies } = this.keysFrom;
        const reached = new Set([...data, ...this.readStructs]);
        for (const from of reached)
            for (const to of copies.get(from) ?? []) reached.add(to);
        const wanted = new Set([...asked, ...this.boxedStructs]);
        const sources = new Map<number, number[]>();
        for (const [from, targets] of copies)
            for (const to of targets) memo(sources, to, () => []).push(from);
        for (const to of wanted)
            for (const from of sources.get(to) ?? []) wanted.add(from);
        return new Set(
            [...reached].filter(
                (id) => wanted.has(id) && this.nativeStruct(id).keyed,
            ),
        );
    }

    /** Each struct's reader from plain data (`bbl::ir::read_document`): its fields, by name. */
    private readStructPieces(): {
        readonly name: string;
        readonly prototypes: string;
        readonly body: string;
    }[] {
        const { declaration: node } = this.program.entry;
        return [...this.readStructs].map((id) => {
            const struct = this.nativeStruct(id);
            const name = `native_${id}`;
            const reference = `const bbl::js::Ref<${name}>& object`;
            // From a document, or a dynamic value the program holds as plain data.
            const readers = ["bbl::js::JsonValue", "bbl::ir::Value"].map(
                (source) =>
                    `void read_fields(${reference}, const ${source}& source)`,
            );
            return {
                name,
                prototypes: `${readers.join(";\n")};`,
                body: [
                    `template <typename Source> static void read_fields_of([[maybe_unused]] ${reference}, [[maybe_unused]] const Source& source) {`,
                    ...(struct.keyed
                        ? [
                              `    bbl::ir::add_document_keys(object->keys_, source, ${this.heldKeys(id)});`,
                          ]
                        : []),
                    ...struct.fields.flatMap((field) => {
                        if (isElidedNeverSetField(struct, field)) return [];
                        const { cpp, held } = this.nativeField(
                            id,
                            field.name,
                            node,
                        );
                        const absent = optionalOf(held)?.absent === "null";
                        return [
                            `    bbl::ir::read_member<&${name}::${cpp}>(object, source, ${stringLiteral(field.name)}, ${stringLiteral(`field '${field.name}'`)}${absent ? ", true" : ""});`,
                        ];
                    }),
                    "}",
                    ...readers.map(
                        (each) => `${each} { read_fields_of(object, source); }`,
                    ),
                ].join("\n"),
            };
        });
    }

    /** `undefined` as `kind` holds it. */
    private undefinedAs(kind: Held, node: ts.Node): string {
        return this.convert(
            UNDEFINED_VALUE_CPP,
            "value",
            kind,
            node,
            "undefined",
        );
    }

    /** What a call gives a `FunctionRef`'s parameter, held as `kind`, that no closure the call reaches has. */
    private unreadArgument(kind: Held, node: ts.Node): string {
        return kind === "value" || optionalOf(kind)?.absent === "undefined"
            ? this.undefinedAs(kind, node)
            : `bbl::ir::unread_argument<${this.heldType(kind)}>()`;
    }

    /** `cpp`, held as `from`, as `to`: boxed or unboxed at the boundary; no implicit JavaScript conversion. */
    private convert(
        cpp: string,
        from: Held,
        to: Held,
        node: ts.Node,
        absent?: "null" | "undefined",
        element?: string,
    ): string {
        if (heldEquals(from, to)) return cpp;
        const dynamic = from === "value" || to === "value";
        const known =
            dynamic &&
            absent === undefined &&
            cpp.length <= REVERSIBLE_CHARACTERS;
        const source = known ? this.conversions.get(cpp) : undefined;
        if (source) {
            // What a box or an unboxing was made of, where it is what is asked.
            const present = (kind: Held): Held =>
                optionalOf(kind)?.value ?? kind;
            if (heldEquals(source.held, to)) return source.cpp;
            if (
                from === "value" &&
                heldEquals(present(source.held), present(to))
            )
                return this.conversion(
                    source.cpp,
                    source.held,
                    to,
                    node,
                    undefined,
                    source.element,
                );
        }
        const converted = this.conversion(cpp, from, to, node, absent, element);
        if (known && converted.length <= REVERSIBLE_CHARACTERS)
            this.conversions.set(converted, {
                cpp,
                held: from,
                ...(element ? { element } : {}),
            });
        return converted;
    }

    /** `convert` of a spelled value, by what its spelling tells of it. */
    private convertSpelled(spelled: Spelled, to: Held, node: ts.Node): string {
        return this.convert(
            spelled.cpp,
            spelled.held,
            to,
            node,
            spelled.absent,
            spelled.element,
        );
    }

    /** What each short conversion to or from a dynamic value was made of, by its C++. */
    private readonly conversions = new Map<
        string,
        Pick<Spelled, "cpp" | "held" | "element">
    >();

    /** A native value just boxed, before its box; another as it is. */
    private unboxedSource(value: Spelled): Spelled {
        const source =
            value.held === "value"
                ? this.conversions.get(value.cpp)
                : undefined;
        return source && nativeHeld(source.held)
            ? { ...value, ...source }
            : value;
    }

    private conversion(
        cpp: string,
        from: Held,
        to: Held,
        node: ts.Node,
        absent?: "null" | "undefined",
        element?: string,
    ): string {
        if (to === "void") return `static_cast<void>(${cpp})`;
        if (from === "void") return `(${cpp}, ${this.undefinedAs(to, node)})`;
        if (from === "json") {
            if (to === "value") return `bbl::ir::from_json(${cpp})`;
            if (to === "number") return `(${cpp}).to_number()`;
            if (to === "string") return `(${cpp}).to_string()`;
            if (to === "boolean") return `(${cpp}).truthy()`;
            // Several primitives, which a JSON value holds as it is.
            if (isPrimitiveVariant(to))
                return this.convert(
                    `bbl::ir::from_json(${cpp})`,
                    "value",
                    to,
                    node,
                );
            return this.readParsed(cpp, to, node);
        }
        const withAbsent = (synthesized: string): string =>
            cpp === UNDEFINED_VALUE_CPP || cpp === NULL_VALUE_CPP
                ? synthesized
                : `(static_cast<void>(${cpp}), ${synthesized})`;
        if (to === "json") {
            if (from === "number")
                return `bbl::js::JsonValue::from_number(${cpp})`;
            if (from === "string")
                return `bbl::js::JsonValue::from_string(${cpp})`;
            if (from === "boolean")
                return `bbl::js::JsonValue::from_boolean(${cpp})`;
            if (from === "value") {
                if (absent === "undefined")
                    return withAbsent("bbl::js::JsonValue{}");
                if (absent === "null")
                    return withAbsent("bbl::js::JsonValue::null_value()");
                return `bbl::ir::to_json(${cpp})`;
            }
        }
        const fromVariant = variantOf(from);
        const toVariant = variantOf(to);
        if (fromVariant || toVariant) {
            const hasAbsent = (
                v: { readonly absent: "none" | "null" | "undefined" | "both" },
                a: "null" | "undefined",
            ): boolean => v.absent === a || v.absent === "both";
            if (fromVariant && to === "value")
                return isPrimitiveVariant(from)
                    ? `bbl::ir::box_variant(${cpp})`
                    : this.boxNative(cpp, from, node);
            if (toVariant && from === "value") {
                if (absent !== undefined && hasAbsent(toVariant, absent))
                    return withAbsent(
                        `${this.heldType(to)}(std::in_place_type<${absent === "null" ? "bbl::ir::Null" : "bbl::ir::Undefined"}>)`,
                    );
                return isPrimitiveVariant(to)
                    ? `bbl::ir::unbox_variant<${this.heldType(to)}>(${cpp})`
                    : this.unboxNative(cpp, to, node);
            }
            if (toVariant && !fromVariant) {
                if (toVariant.members.some((m) => heldEquals(m, from))) {
                    if (
                        structOf(from) !== undefined &&
                        toVariant.absent !== "none"
                    ) {
                        const noneTag =
                            toVariant.absent === "undefined"
                                ? "bbl::ir::Undefined"
                                : "bbl::ir::Null";
                        return `[&](const auto& r) -> ${this.heldType(to)} { return r ? ${this.heldType(to)}(std::in_place_type<${this.heldType(from)}>, r) : ${this.heldType(to)}(std::in_place_type<${noneTag}>); }(${cpp})`;
                    }
                    return `${this.heldType(to)}(std::in_place_type<${this.heldType(from)}>, ${cpp})`;
                }
                const fromOpt = optionalOf(from);
                // One that may be null, and itself undefined.
                if (
                    fromOpt &&
                    (optionalOf(fromOpt.value) ?? variantOf(fromOpt.value))
                ) {
                    if (!hasAbsent(toVariant, fromOpt.absent))
                        return this.convert(
                            this.presentCpp(cpp, node, element),
                            fromOpt.value,
                            to,
                            node,
                        );
                    return `[&](const auto& outer) -> ${this.heldType(to)} { return outer.has_value() ? ${this.convert("*outer", fromOpt.value, to, node)} : ${this.heldType(to)}(std::in_place_type<${fromOpt.absent === "null" ? "bbl::ir::Null" : "bbl::ir::Undefined"}>); }(${cpp})`;
                }
                if (
                    fromOpt &&
                    toVariant.members.some((m) => heldEquals(m, fromOpt.value))
                ) {
                    if (hasAbsent(toVariant, fromOpt.absent)) {
                        const noneTag =
                            fromOpt.absent === "null"
                                ? "bbl::ir::Null"
                                : "bbl::ir::Undefined";
                        return `[&](const auto& opt) -> ${this.heldType(to)} { return opt.has_value() ? ${this.heldType(to)}(std::in_place_type<${this.heldType(fromOpt.value)}>, *opt) : ${this.heldType(to)}(std::in_place_type<${noneTag}>); }(${cpp})`;
                    }
                    return `${this.heldType(to)}(std::in_place_type<${this.heldType(fromOpt.value)}>, bbl::ir::present_optional(${cpp}, ${siteLiteral(node)}))`;
                }
            }
            if (fromVariant && !toVariant) {
                if (fromVariant.members.some((m) => heldEquals(m, to))) {
                    const id = structOf(to);
                    const none =
                        id === undefined
                            ? "none"
                            : this.nativeStruct(id).absent;
                    // An object's reference is null where it is absent.
                    return none !== "none" && hasAbsent(fromVariant, none)
                        ? `bbl::ir::variant_as_optional<${this.heldType(to)}>(${cpp}, ${none === "null"}, ${siteLiteral(node)}).value_or(${this.heldType(to)}{})`
                        : `bbl::ir::variant_as<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
                }
                const toOpt = optionalOf(to);
                if (
                    toOpt &&
                    fromVariant.members.some((m) => heldEquals(m, toOpt.value))
                )
                    return `bbl::ir::variant_as_optional<${this.heldType(toOpt.value)}>(${cpp}, ${toOpt.absent === "null"}, ${siteLiteral(node)})`;
                if (isPrimitiveVariant(from) && unboxedTypes.has(to))
                    return this.convert(
                        `bbl::ir::box_variant(${cpp})`,
                        "value",
                        to,
                        node,
                    );
            }
            if (fromVariant && toVariant) {
                const absentSubset =
                    fromVariant.absent === "none" ||
                    (fromVariant.absent === "null" &&
                        hasAbsent(toVariant, "null")) ||
                    (fromVariant.absent === "undefined" &&
                        hasAbsent(toVariant, "undefined")) ||
                    (fromVariant.absent === "both" &&
                        toVariant.absent === "both");
                const memberSubset = fromVariant.members.every((m) =>
                    toVariant.members.some((t) => heldEquals(m, t)),
                );
                if (absentSubset && memberSubset)
                    return `bbl::ir::variant_widen<${this.heldType(to)}>(${cpp})`;
                return `bbl::ir::variant_narrow<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
            }
            return refuse(
                node,
                `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
            );
        }
        // A primitive or native value that may be absent: a primitive boxed
        // as its value or its absent one, unboxed from undefined or null (the
        // one it stands for); its value where narrowing proved it present;
        // made of its value.
        const fromOptional = optionalOf(from);
        const toOptional = optionalOf(to);
        if (fromOptional || toOptional) {
            const boxes = (optional: { readonly value: Held }) =>
                unboxedTypes.has(optional.value);
            const optFromHandle = fromOptional
                ? handleOf(fromOptional.value)
                : undefined;
            const optToHandle = toOptional
                ? handleOf(toOptional.value)
                : undefined;
            // None is the absent constant it stands for.
            if (
                fromOptional &&
                to === "value" &&
                absent === fromOptional.absent
            )
                return withAbsent(
                    fromOptional.absent === "null"
                        ? NULL_VALUE_CPP
                        : UNDEFINED_VALUE_CPP,
                );
            if (fromOptional && to === "value" && boxes(fromOptional))
                return `bbl::ir::box_optional(${cpp}, ${fromOptional.absent === "null"})`;
            if (fromOptional && to === "value" && optFromHandle !== undefined) {
                const targetType =
                    optFromHandle === "engine"
                        ? "bbl::StoredEngine"
                        : this.heldType(fromOptional.value);
                return `bbl::ir::box_optional_engine<${targetType}>(${cpp}, ${fromOptional.absent === "null"})`;
            }
            // The absent constant it stands for is none; null, where a
            // struct reference stands for undefined, a reference to none.
            if (toOptional && from === "value" && absent === toOptional.absent)
                return withAbsent(`${this.heldType(to)}()`);
            // The other absent constant: present, as its value holds it (a
            // struct reference to none, an inner optional's none).
            if (
                toOptional &&
                from === "value" &&
                absent !== undefined &&
                (structOf(toOptional.value) !== undefined ||
                    optionalOf(toOptional.value) !== undefined)
            )
                return `${this.heldType(to)}(${this.convert(cpp, "value", toOptional.value, node, absent)})`;
            const optToTyped = toOptional
                ? typedOf(toOptional.value)
                : undefined;
            if (toOptional && from === "value" && boxes(toOptional))
                return `bbl::ir::unbox_optional<${this.heldType(toOptional.value)}>(${cpp}, ${toOptional.absent === "null"})`;
            if (toOptional && from === "value" && optToHandle !== undefined)
                return `bbl::ir::unbox_optional_engine<${this.heldType(toOptional.value)}>(${cpp}, ${toOptional.absent === "null"}, ${stringLiteral(engineObjectLabel(optToHandle))})`;
            if (toOptional && from === "value" && optToTyped !== undefined)
                return `bbl::ir::optional_typed_array<${optToTyped}>(${cpp}, "A typed array", ${toOptional.absent === "null"})`;
            if (fromOptional && to === "value")
                return this.boxNative(cpp, from, node);
            if (toOptional && from === "value")
                return this.unboxNative(cpp, to, node);
            if (fromOptional && heldEquals(to, fromOptional.value)) {
                if (!this.takesPresent(from, to))
                    return `${cpp}.value_or(${this.heldType(to)}{})`;
                // The value inside the storage it reads, which it keeps.
                const present = this.presentCpp(cpp, node, element);
                if (this.unchanging.has(cpp)) this.unchanging.add(present);
                return present;
            }
            if (toOptional && heldEquals(from, toOptional.value))
                return optToHandle !== undefined &&
                    !(holdsNull(from) && toOptional.absent === "undefined")
                    ? `bbl::ir::optional_engine_handle<${this.heldType(toOptional.value)}>(${cpp})`
                    : toOptional.absent === "undefined" &&
                        this.nonNullStruct(from)
                      ? `bbl::ir::optional_nonnull_ref(${cpp})`
                      : `${this.heldType(to)}(${cpp})`;
            // Same outer absence tag wrapping/unwrapping an inner optional (e.g.
            // `optional<undefined, T>` <-> `optional<undefined, optional<null, T>>`).
            if (
                fromOptional &&
                toOptional &&
                fromOptional.absent === toOptional.absent
            ) {
                const toInner = optionalOf(toOptional.value);
                if (toInner && heldEquals(fromOptional.value, toInner.value)) {
                    const tmp = this.temporary();
                    return `[&]() -> ${this.heldType(to)} { auto ${tmp} = ${cpp}; if (!${tmp}.has_value()) return std::nullopt; return ${this.heldType(toOptional.value)}(std::move(*${tmp})); }()`;
                }
                const fromInner = optionalOf(fromOptional.value);
                if (
                    fromInner &&
                    heldEquals(fromInner.value, toOptional.value)
                ) {
                    // The inner optional is the storage it reads, which it keeps.
                    const inner = `bbl::ir::present_inner(${cpp}, ${siteLiteral(node)})`;
                    if (this.unchanging.has(cpp)) this.unchanging.add(inner);
                    return inner;
                }
            }
            // An optional of an optional: its value, present, as the other.
            if (
                fromOptional &&
                optionalOf(fromOptional.value) &&
                to !== "value"
            )
                return this.convert(
                    this.presentCpp(cpp, node, element),
                    fromOptional.value,
                    to,
                    node,
                );
            if (toOptional && optionalOf(toOptional.value) && from !== "value")
                return `${this.heldType(to)}(${this.convert(cpp, from, toOptional.value, node, absent, element)})`;
            // One standing for the other absent value: through its box.
            if (
                fromOptional &&
                toOptional &&
                heldEquals(fromOptional.value, toOptional.value) &&
                (boxes(fromOptional) || optFromHandle !== undefined)
            )
                return this.conversion(
                    this.convert(cpp, from, "value", node, absent),
                    "value",
                    to,
                    node,
                    absent,
                );
            // Another: present, as its type says it is not the absent one.
            if (
                fromOptional &&
                toOptional &&
                fromOptional.absent !== toOptional.absent &&
                heldEquals(fromOptional.value, toOptional.value)
            )
                return `${this.heldType(to)}(${this.presentCpp(cpp, node, element)})`;
            // A value of several kinds that may be absent, as one of them.
            if (
                fromOptional &&
                toOptional &&
                fromOptional.absent === toOptional.absent &&
                variantOf(fromOptional.value)
            )
                return `[&](const auto& given) -> ${this.heldType(to)} { return given.has_value() ? ${this.heldType(to)}(${this.convert("*given", fromOptional.value, toOptional.value, node)}) : std::nullopt; }(${cpp})`;
            // A scene node and a node handle it unites, when either or both
            // sides may be absent: checked through the union's handle or box.
            if (
                fromOptional &&
                toOptional &&
                isSceneNodeBridge(optFromHandle, optToHandle)
            )
                return this.conversion(
                    this.convert(cpp, from, "value", node, absent),
                    "value",
                    to,
                    node,
                    absent,
                );
            if (
                fromOptional &&
                !toOptional &&
                isSceneNodeBridge(optFromHandle, handleOf(to))
            )
                return this.convert(
                    this.presentCpp(cpp, node, element),
                    fromOptional.value,
                    to,
                    node,
                );
            if (
                !fromOptional &&
                toOptional &&
                isSceneNodeBridge(handleOf(from), optToHandle)
            )
                return `bbl::ir::optional_engine_handle<${this.heldType(toOptional.value)}>(${this.convert(cpp, from, toOptional.value, node, absent)})`;
            return refuse(
                node,
                `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
            );
        }
        // A SpriteAtlas the pin takes as data, which a program may build as a
        // plain object: the engine's atlas of it, made once (`sprite_atlas_of`).
        if (
            handleOf(to) === "sprite-atlas" &&
            (from === "value" || structOf(from) !== undefined) &&
            this.engineProgram
        )
            return `bbl::ir::sprite_atlas_of(${STORED_ENGINE_CPP}, ${this.convert(cpp, from, "value", node)})`;
        // An object native code holds is the same object in a dynamic place,
        // its reference boxed. An absent constant is a struct reference to none.
        if (nativeHeld(from) || nativeHeld(to)) {
            // A field declared without a value holds its closure once set, and
            // one its object lacks is none, which a call finds no function.
            if (
                (structOf(to) !== undefined ||
                    closureOf(to) !== undefined ||
                    functionRefOf(to) !== undefined) &&
                from === "value" &&
                absent !== undefined
            )
                return withAbsent(`${this.heldType(to)}{}`);
            // A dynamic typed array where native ones are (storage's
            // `unboxedTyped`): its native handle, sharing its elements.
            const typed = typedOf(to);
            if (from === "value" && typed)
                return `bbl::ir::typed_array<${typed}>(${cpp}, "A typed array")`;
            if (to === "value") return this.boxNative(cpp, from, node);
            if (from === "value") return this.unboxNative(cpp, to, node);
            // An array an operation makes of a document's elements, held
            // with the program's.
            const read = elementsOf(to);
            if (elementsOf(from) === "json" && read) {
                this.readsData(read);
                return `bbl::ir::read_elements<${this.heldType(read)}>(${cpp}, ${siteLiteral(node)})`;
            }
            return refuse(
                node,
                `A native ${formatHeld(from)} is used as a ${formatHeld(to)}; storage holds no conversion.`,
            );
        }
        // An engine object is its native handle; in a dynamic place, its handle
        // boxed (`bbl::ir::EngineObject`) as its held type (a loaded file
        // texture as the stored texture a texture handle is), unboxed checked
        // to be one of `to`.
        const fromHandle = handleOf(from);
        const toHandle = handleOf(to);
        if (fromHandle || toHandle) {
            if (fromHandle && to === "value")
                // The engine boxes as its stored engine, from whichever form
                // spells it (its creation's owner, a reference, the stored one).
                return fromHandle === "engine"
                    ? `bbl::ir::box_engine<bbl::StoredEngine>(bbl::StoredEngine(${cpp}))`
                    : `bbl::ir::box_engine<${this.heldType(from)}>(${cpp})`;
            if (toHandle && from === "value") {
                const unboxed = `bbl::ir::unbox_engine<${this.heldType(to)}>(${cpp}, ${stringLiteral(engineObjectLabel(toHandle))})`;
                // A scene's operations take it by reference: the unboxed view
                // of its shared state as an lvalue (`as_lvalue`).
                return toHandle === "scene"
                    ? `bbl::ir::as_lvalue(${unboxed})`
                    : unboxed;
            }
            // A scene node and a node handle it unites, either way (a type
            // guard's narrowing): through its engine object, checked.
            if (isSceneNodeBridge(fromHandle, toHandle))
                return `bbl::ir::unbox_engine<${this.heldType(to)}>(bbl::ir::box_engine<${this.heldType(from)}>(${cpp}), ${stringLiteral(engineObjectLabel(toHandle!))})`;
            return refuseEngine(
                node,
                `An engine object (${formatHeld(from)}) is used as a ${formatHeld(to)}.`,
            );
        }
        if (to === "value")
            return `bbl::ir::${entryOf(from) ? "box_native" : "box"}(${cpp})`;
        if (from === "value")
            return `bbl::ir::unbox<${this.heldType(to)}>(${cpp})`;
        return refuse(
            node,
            `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
        );
    }

    private boxed(operand: Spelled, node: ts.Node): string {
        return this.convertSpelled(operand, "value", node);
    }

    /** ToNumber of the value, for the operators that convert. */
    private numeric(operand: Spelled, node: ts.Node): string {
        if (variantOf(operand.held))
            return `bbl::ir::variant_to_number(${operand.cpp})`;
        const opt = optionalOf(operand.held);
        if (opt?.value === "number") {
            const absentVal =
                opt.absent === "null"
                    ? "0.0"
                    : "std::numeric_limits<double>::quiet_NaN()";
            return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.value_or(${absentVal})`;
        }
        switch (operand.held) {
            case "number":
                return operand.cpp;
            case "boolean":
                return `(${asOperand(operand, CPP_PRECEDENCE.logicalOr)} ? 1.0 : 0.0)`;
            case "string":
                return `bbl::js::number_from_string(${operand.cpp})`;
            case "json":
                return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.to_number()`;
            case "bigint":
                return refuse(
                    node,
                    "A BigInt mixed with numbers is not spelled.",
                );
            default:
                return `bbl::ir::to_number(${this.boxed(operand, node)})`;
        }
    }

    /** An operand of a concatenation, spelled into its text where the native form allows it. */
    private concatPart(cpp: string, kind: Held, node: ts.Node): string {
        if (kind === "number") return jsNumberPart(cpp);
        const optional = optionalOf(kind);
        switch (optional?.value) {
            case "number":
                return jsOptionalPart(cpp, "number", optional.absent);
            case "string":
            case "boolean":
                return jsOptionalPart(cpp, "text", optional.absent);
            default:
                return this.stringOf({ cpp, held: kind }, node);
        }
    }

    /** ToString of the value. */
    private stringOf(operand: Spelled, node: ts.Node): string {
        if (variantOf(operand.held))
            return `bbl::ir::variant_to_string(${operand.cpp})`;
        const optional = optionalOf(operand.held);
        switch (optional?.value) {
            case "number":
            case "string":
            case "boolean":
            case "bigint":
                return `bbl::ir::optional_to_string(${operand.cpp}, "${optional.absent}")`;
        }
        switch (operand.held) {
            case "string":
                return operand.cpp;
            case "number":
            case "boolean":
            case "bigint":
                return `bbl::ir::to_string(${operand.cpp})`;
            case "json":
                return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.to_string()`;
            default:
                return `bbl::ir::to_string(${this.boxed(operand, node)})`;
        }
    }

    /** `!operand` as a boolean expression, parenthesizing only below unary precedence. */
    private negateTest(operand: Spelled): Spelled {
        return {
            cpp: `!${asOperand(operand, CPP_PRECEDENCE.unary)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.unary,
            ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
        };
    }

    /**
     * `left && right` or `left || right` as a boolean expression: parenthesizes
     * operands where C++ grammar or `-Wlogical-op-parentheses` (`&&` inside
     * `||`) requires it, without redundant outer parentheses.
     */
    private combineLogicalTest(
        operator: "&&" | "||",
        left: Spelled,
        right: Spelled,
    ): Spelled {
        const awaitNode = left.awaitNode ?? right.awaitNode;
        const leftCpp =
            operator === "&&"
                ? asOperand(left, CPP_PRECEDENCE.logicalAnd)
                : precedenceOf(left) === CPP_PRECEDENCE.logicalOr
                  ? left.cpp
                  : asOperand(left, CPP_PRECEDENCE.equality);
        const rightCpp = asOperand(right, CPP_PRECEDENCE.equality);
        return {
            cpp: `${leftCpp} ${operator} ${rightCpp}`,
            held: "boolean",
            precedence:
                operator === "&&"
                    ? CPP_PRECEDENCE.logicalAnd
                    : CPP_PRECEDENCE.logicalOr,
            ...(awaitNode ? { awaitNode } : {}),
        };
    }

    /** Large case splits can repeat the entire selector for each consumer.
     * Only parameter tests are in scope at the start of the function body. */
    private selectorScope(
        scope: Scope,
        branches: readonly { test: IrExpression }[],
    ): Scope | undefined {
        const fn = scope.function;
        // Keep short chains inline. A function creating its own engine
        // cannot refer to that local from the parameter prologue.
        if (
            branches.length < 16 ||
            fn === this.program.entry ||
            fn === this.engineProgram?.facts.engineLocal?.function ||
            fn.async ||
            fn.generator ||
            !this.openBlocks.includes(fn.body)
        )
            return undefined;
        if (!this.pureSelectorTests(branches, fn)) return undefined;
        scope.selectorReads ??= new Map();
        return { ...scope, selecting: true };
    }

    /**
     * Checks whether two distinct IR expressions have identical storage and
     * engine lowering metadata, so spelling one arm once is sound.
     */
    private sameLoweringMetadata(
        a: IrExpression,
        b: IrExpression,
        scope: Scope,
    ): boolean {
        if (!heldEquals(this.heldOf(a), this.heldOf(b))) return false;
        if (
            this.storage.representation(a).kind !==
            this.storage.representation(b).kind
        )
            return false;
        if (this.storage.lenient(a) !== this.storage.lenient(b)) return false;
        if (this.storage.libraryClass(a) !== this.storage.libraryClass(b))
            return false;
        if (scope.factoredCalls?.get(a) !== scope.factoredCalls?.get(b))
            return false;
        if (this.engineProgram) {
            if (
                this.engineProgram.heldResults?.get(a) !==
                this.engineProgram.heldResults?.get(b)
            )
                return false;
            if (
                this.engineProgram.hasSiteSpecificLowering?.(a) ||
                this.engineProgram.hasSiteSpecificLowering?.(b)
            )
                return false;
        }
        if (a.kind === "property" && b.kind === "property") {
            const fa = this.storage.field(a);
            const fb = this.storage.field(b);
            if (
                (fa?.layout.id ?? -1) !== (fb?.layout.id ?? -1) ||
                (fa?.slot ?? -1) !== (fb?.slot ?? -1)
            )
                return false;
        } else if (
            (a.kind === "object" && b.kind === "object") ||
            (a.kind === "object-members" && b.kind === "object-members")
        ) {
            if (a.layout !== b.layout && structOf(this.heldOf(a)) === undefined)
                return false;
        } else if (a.kind === "call" && b.kind === "call") {
            const engineNameA = engineCallName(a);
            if (engineNameA !== engineCallName(b)) return false;
            if (this.engineProgram && engineNameA !== undefined) return false;
            if (this.storage.sealedMethod(a) !== this.storage.sealedMethod(b))
                return false;
            if (
                !sameClosedTargets(
                    this.storage.closedMethodTargets(a),
                    this.storage.closedMethodTargets(b),
                )
            )
                return false;
            if (
                !sameClosedTargets(
                    this.storage.speculativeMethodTargets(a),
                    this.storage.speculativeMethodTargets(b),
                ) ||
                !sameClosedTargets(
                    this.storage.speculativeValueTargets(a),
                    this.storage.speculativeValueTargets(b),
                )
            )
                return false;
        }
        return true;
    }

    /** Structural and lowering equivalence of two IR arm expressions before spelling. */
    private sameLoweredExpr(
        a: IrExpression,
        b: IrExpression,
        scope: Scope,
    ): boolean {
        return sameIrExpr(a, b, 0, (ea, eb) =>
            this.sameLoweringMetadata(ea, eb, scope),
        );
    }

    private selectorGetterNames?: ReadonlySet<string> | "any";

    /**
     * Whether property `name` has no user-defined getter anywhere in the
     * program, so repeated reads of `(local, name)` within one side-effect-free
     * selector evaluation can be lazily cached.
     */
    private isPureSelectorProperty(name: string): boolean {
        if (this.selectorGetterNames === undefined) {
            const getters = new Set<string>();
            let dynamic = false;
            for (const cls of this.program.classes) {
                for (const [prop, acc] of cls.accessors)
                    if (acc.get) getters.add(prop);
            }
            for (const fn of this.program.functions) {
                walkFunction(fn, (expr) => {
                    if (expr.kind === "object-members") {
                        for (const member of expr.members) {
                            if (member.kind === "accessor" && member.get) {
                                const field = expr.layout.fields[member.field];
                                if (field) getters.add(field.name);
                                else dynamic = true;
                            }
                        }
                    } else if (
                        expr.kind === "new-intrinsic" &&
                        expr.name === "Proxy"
                    ) {
                        dynamic = true;
                    } else if (
                        expr.kind === "call" &&
                        expr.callee.kind === "intrinsic" &&
                        expr.callee.name === "Object.create" &&
                        (expr.arguments.length >= 2 ||
                            expr.arguments.some((a) => a.spread))
                    ) {
                        dynamic = true;
                    } else if (
                        expr.kind === "call" &&
                        ((expr.callee.kind === "intrinsic" &&
                            (expr.callee.name ===
                                "Object.prototype.__defineGetter__" ||
                                expr.callee.name ===
                                    "Object.prototype.__defineSetter__")) ||
                            (expr.callee.kind === "method" &&
                                (expr.callee.name === "__defineGetter__" ||
                                    expr.callee.name === "__defineSetter__")))
                    ) {
                        dynamic = true;
                    } else if (
                        expr.kind === "call" &&
                        expr.callee.kind === "intrinsic" &&
                        (expr.callee.name === "Object.defineProperty" ||
                            expr.callee.name === "Object.defineProperties" ||
                            expr.callee.name === "Reflect.defineProperty")
                    ) {
                        const descriptor =
                            expr.callee.name !== "Object.defineProperties" &&
                            expr.arguments.every((a) => !a.spread)
                                ? expr.arguments[2]?.value
                                : undefined;
                        // A property a literal gives its value has no getter.
                        if (descriptor && namedFields(descriptor)?.has("value"))
                            return;
                        const keyArg =
                            expr.callee.name === "Object.defineProperties" ||
                            expr.arguments.some((a) => a.spread)
                                ? undefined
                                : expr.arguments[1]?.value;
                        const keyConst = keyArg
                            ? constantOf(keyArg)
                            : undefined;
                        if (typeof keyConst?.value === "string")
                            getters.add(keyConst.value);
                        else dynamic = true;
                    }
                });
            }
            this.selectorGetterNames = dynamic ? "any" : getters;
        }
        return (
            this.selectorGetterNames !== "any" &&
            !this.selectorGetterNames.has(name)
        );
    }

    /** Whether every selector branch test contains only side-effect-free test operations.
     * When `parameterFn` is given, only its parameters are accepted as locals. */
    private pureSelectorTests(
        branches: readonly { test: IrExpression }[],
        parameterFn?: IrFunction,
    ): boolean {
        const eligible = (test: IrExpression): boolean => {
            const e = unview(test);
            switch (e.kind) {
                case "constant":
                    return true;
                case "local":
                    return (
                        parameterFn === undefined ||
                        parameterFn.parameters.some((p) => p.local === e.local)
                    );
                case "property":
                    return eligible(e.object);
                case "optional-chain":
                    return eligible(e.value);
                case "logical":
                case "binary":
                    return eligible(e.left) && eligible(e.right);
                case "unary":
                    return eligible(e.operand);
                default:
                    return false;
            }
        };
        return branches.every((b) => eligible(b.test));
    }

    private readonly hostOrEngineReceiverCache = new WeakMap<
        IrExpression,
        boolean
    >();

    /** Whether `expr` could be a DOM/host `EngineObject` whose property reads may invoke host getters. */
    private isHostOrEngineReceiver(expr: IrExpression): boolean {
        const read = unview(expr);
        if (read.kind === "local" && this.probeHandleLocals.has(read.local))
            return true;
        const cached = this.hostOrEngineReceiverCache.get(expr);
        if (cached !== undefined) return cached;
        let result: boolean;
        if (
            this.engineTypeOf(expr, true) !== undefined ||
            handleOf(this.heldOf(expr)) !== undefined ||
            handleOf(this.heldOf(read)) !== undefined
        ) {
            result = true;
        } else {
            const hasEngineType = (type: ts.Type): boolean => {
                if (
                    presentEngineHandleKind(type) !== undefined ||
                    engineHandleKind(type) !== undefined
                )
                    return true;
                if (type.isUnion() || type.isIntersection())
                    return type.types.some(hasEngineType);
                return false;
            };
            result = hasEngineType(expr.type) || hasEngineType(read.type);
        }
        this.hostOrEngineReceiverCache.set(expr, result);
        return result;
    }

    /**
     * Strict soundness gate for hoisting lazily cached property read values
     * (`selectorValues`) across branches of a selector chain:
     * (a) every property read anywhere in the tests (including intermediate
     *     segments and sibling reads) must be a pure property with no getter
     *     and on a non-host/non-engine receiver,
     * (b) unary operators are restricted to `!`, `typeof`, and `void` (never
     *     `delete` or coercing `+`/`-`/`~`),
     * (c) binary operators are restricted to `===` and `!==` (plus logical
     *     `&&`, `||`, `??`).
     */
    private canHoistSelectorValues(
        branches: readonly { test: IrExpression }[],
    ): boolean {
        const safe = (test: IrExpression): boolean => {
            const e = unview(test);
            switch (e.kind) {
                case "constant":
                case "local":
                    return true;
                case "property":
                    return (
                        this.isPureSelectorProperty(e.name) &&
                        !this.isHostOrEngineReceiver(e.object) &&
                        safe(e.object)
                    );
                case "optional-chain":
                    return safe(e.value);
                case "logical":
                    return (
                        (e.operator === "&&" ||
                            e.operator === "||" ||
                            e.operator === "??") &&
                        safe(e.left) &&
                        safe(e.right)
                    );
                case "binary":
                    return (
                        (e.operator === "===" || e.operator === "!==") &&
                        safe(e.left) &&
                        safe(e.right)
                    );
                case "unary":
                    return (
                        (e.operator === "!" ||
                            e.operator === "typeof" ||
                            e.operator === "void") &&
                        safe(e.operand)
                    );
                default:
                    return false;
            }
        };
        return branches.every((b) => safe(b.test));
    }

    /** Lazy `std::optional<Value>` cache declarations for pure selector property reads. */
    private selectorValuePrologue(
        selectorValues?: ReadonlyMap<string, SelectorCachedRead>,
    ): string[] {
        return [...(selectorValues?.values() ?? [])].flatMap(
            ({ valueName, getterName, receiver, key, cache }) => [
                `std::optional<bbl::ir::Value> ${valueName};`,
                `[[maybe_unused]] const auto ${getterName} = [&]() -> const bbl::ir::Value& { if (!${valueName}) ${valueName} = bbl::ir::get(${receiver}, ${key}, ${cache}); return *${valueName}; };`,
            ],
        );
    }

    /** Re-evaluate the ordered, short-circuiting tests on every use. Even when
     * all arms have one spelling, getters may run, mutate a parameter or throw. */
    private selectedBranch(
        scope: Scope,
        branches: readonly { test: Spelled; then: string }[],
        otherwise: string,
        selectorValues?: ReadonlyMap<string, SelectorCachedRead>,
    ): string {
        const cached = this.selectorValuePrologue(selectorValues);
        const tests = branches.map(
            ({ test }, index) => `if (${test.cpp}) return ${index};`,
        );
        const select = this.dispatcher(
            scope,
            "select",
            `[&]() -> int {\n${[...cached, ...tests].join("\n")}\nreturn ${branches.length};\n}`,
        );
        if (branches.every(({ then }) => then === otherwise))
            return `static_cast<void>(${select}());\nreturn ${otherwise};`;
        const grouped = new Map<string, number[]>();
        for (let index = 0; index < branches.length; index++) {
            const then = branches[index]!.then;
            if (then === otherwise) continue;
            let indices = grouped.get(then);
            if (!indices) grouped.set(then, (indices = []));
            indices.push(index);
        }
        const cases = [...grouped].map(
            ([then, indices]) =>
                `${indices.map((index) => `case ${index}:`).join(" ")} return ${then};`,
        );
        return `switch (${select}()) {\n${cases.join("\n")}\ndefault: return ${otherwise};\n}`;
    }

    /**
     * Factors repeated post-creation uniform-default writes across arms of a
     * multi-variant conditional chain (`createShaderMaterial` case splits):
     * arms sharing the same post-creation spec and uniforms expression call a
     * single local `bbl_init_K` lambda instead of duplicating uniform writes
     * and PropertyCaches per variant.
     */
    private factorConditionalArms(
        branchExprs: readonly IrExpression[],
        tailExpr: IrExpression,
        scope: Scope,
    ): {
        readonly map: Map<IrExpression, string>;
        readonly helpers: string[];
    } {
        const map = new Map<IrExpression, string>();
        const helpers: string[] = [];
        const engineProgram = this.engineProgram;
        if (!engineProgram) return { map, helpers };
        interface Group {
            readonly key: string;
            readonly engineName: string;
            readonly hasUniformsField: boolean;
            readonly uniformsExpr: IrExpression;
            readonly calls: (IrExpression & { kind: "call" })[];
        }
        const groupsByKey = new Map<string, Group[]>();
        for (const arm of [...branchExprs, tailExpr]) {
            const call = unview(arm);
            if (call.kind !== "call") continue;
            const engineName = engineCallName(call);
            if (engineName === undefined) continue;
            const key = engineProgram.factoredCallKey?.(call);
            if (key === undefined) continue;
            const firstArg = call.arguments[0];
            if (!firstArg || firstArg.spread) continue;
            const extractedUniforms = objectFields(firstArg.value)?.get(
                "uniforms",
            );
            const hasUniformsField = extractedUniforms !== undefined;
            const uniformsExpr = extractedUniforms ?? firstArg.value;
            let list = groupsByKey.get(key);
            if (!list) {
                list = [];
                groupsByKey.set(key, list);
            }
            const existing = list.find(
                (g) =>
                    g.hasUniformsField === hasUniformsField &&
                    sameIrExpr(g.uniformsExpr, uniformsExpr),
            );
            if (existing) existing.calls.push(call);
            else
                list.push({
                    key,
                    engineName,
                    hasUniformsField,
                    uniformsExpr,
                    calls: [call],
                });
        }
        for (const list of groupsByKey.values()) {
            for (const group of list) {
                if (group.calls.length < 2) continue;
                const rep = group.calls[0]!;
                const cachesBefore = this.caches.length;
                const tempsBefore = this.temporaries;
                const matParam = this.temporary();
                const bindings: EngineBinding[] = [];
                const { value: postCreate, awaitNode } = this.trackAwait(() => {
                    const args = this.expandEngineArguments(
                        rep.arguments,
                        scope,
                        bindings,
                        false,
                        "A spread argument of an engine operation is not spelled.",
                    );
                    return this.engine(rep.node, scope).factoredPostCreate(
                        group.engineName,
                        args,
                        rep.node,
                        rep,
                        matParam,
                    );
                });
                if (
                    awaitNode !== undefined ||
                    bindings.length > 0 ||
                    !postCreate
                ) {
                    this.caches.length = cachesBefore;
                    this.temporaries = tempsBefore;
                    continue;
                }
                const initName = `bbl_init_${this.temporaries++}`;
                helpers.push(
                    `const auto ${initName} = [&](const auto ${matParam}) { ${postCreate} return ${matParam}; };`,
                );
                for (const call of group.calls) map.set(call, initName);
            }
        }
        return { map, helpers };
    }

    /**
     * An expression's truthiness as a test: `&&`, `||` and `!` of
     * tests, short-circuiting as they do, with no value between.
     */
    private test(expression: IrExpression, scope: Scope): Spelled {
        const read = unview(expression);
        if (
            read.kind === "logical" &&
            (read.operator === "&&" || read.operator === "||")
        )
            return this.combineLogicalTest(
                read.operator,
                this.test(read.left, scope),
                this.test(read.right, scope),
            );
        if (read.kind === "unary" && read.operator === "!")
            return this.negateTest(this.test(read.operand, scope));
        return this.truthy(this.spell(expression, scope, true));
    }

    private truthy(operand: Spelled): Spelled {
        if (operand.held === "boolean") return operand;
        if (operand.held === "json")
            return {
                cpp: `${asOperand(operand, CPP_PRECEDENCE.postfix)}.truthy()`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.postfix,
            };
        if (variantOf(operand.held))
            return {
                cpp: `bbl::ir::variant_truthy(${operand.cpp})`,
                held: "boolean",
            };
        const optional = optionalOf(operand.held);
        if (optional)
            return {
                cpp:
                    unboxedTypes.has(optional.value) ||
                    structOf(optional.value) !== undefined ||
                    optionalOf(optional.value)
                        ? `bbl::ir::truthy_optional(${operand.cpp})`
                        : handleOf(optional.value) !== undefined
                          ? `bbl::ir::truthy_optional_engine(${operand.cpp})`
                          : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.has_value()`,
                held: "boolean",
            };
        // A struct reference is truthy unless absent; an array always is.
        if (structOf(operand.held) !== undefined)
            return {
                cpp: `static_cast<bool>(${operand.cpp})`,
                held: "boolean",
            };
        if (
            containerOf(operand.held) ||
            closureOf(operand.held) !== undefined ||
            functionRefOf(operand.held) !== undefined ||
            promiseOf(operand.held) !== undefined
        )
            return {
                cpp: `(static_cast<void>(${operand.cpp}), true)`,
                held: "boolean",
            };
        // An engine object is truthy, unless its handle names none (`truthy_engine`).
        if (handleOf(operand.held))
            return {
                cpp: `bbl::ir::truthy_engine(${operand.cpp})`,
                held: "boolean",
            };
        return {
            cpp: `bbl::ir::truthy(${operand.borrowed ?? operand.cpp})`,
            held: "boolean",
        };
    }

    /**
     * A boxed value read once (`SpelledField.orAbsent`): `absent` where it
     * is nullish (the pin's `??`), else `present` of its lanes, the value
     * as a number or its `keys`' ToNumber.
     */
    private orAbsent(
        boxed: string,
        present: (lanes: readonly string[], value: string) => string,
        absent: string,
        keys?: readonly string[],
    ): string {
        const value = this.temporary();
        const lanes = keys
            ? keys.map(
                  (key) =>
                      `bbl::ir::to_number(bbl::ir::get(${value}, ${stringLiteral(key)}, ${this.cache("PropertyCache")}))`,
              )
            : [`bbl::ir::to_number(${value})`];
        return `[&](const bbl::ir::Value& ${value}) { return bbl::ir::is_nullish(${value}) ? ${absent} : ${present(lanes, value)}; }(${boxed})`;
    }

    /**
     * Whether the value is null, undefined or either; an unboxed value is
     * neither, still evaluated. `type`: the operand's checked type.
     */
    private nullish(
        operand: Spelled,
        which: "null" | "undefined" | "nullish",
        type?: ts.Type,
    ): Spelled {
        const variant = variantOf(operand.held);
        if (variant) {
            const hasNull =
                variant.absent === "null" || variant.absent === "both";
            const hasUndef =
                variant.absent === "undefined" || variant.absent === "both";
            if (which === "null")
                return {
                    cpp: hasNull
                        ? `std::holds_alternative<bbl::ir::Null>(${operand.cpp})`
                        : `(static_cast<void>(${operand.cpp}), false)`,
                    held: "boolean",
                };
            if (which === "undefined")
                return {
                    cpp: hasUndef
                        ? `std::holds_alternative<bbl::ir::Undefined>(${operand.cpp})`
                        : `(static_cast<void>(${operand.cpp}), false)`,
                    held: "boolean",
                };
            if (hasNull && hasUndef) {
                const v = this.temporary();
                return {
                    cpp: `[&]() { const auto& ${v} = ${operand.cpp}; return std::holds_alternative<bbl::ir::Null>(${v}) || std::holds_alternative<bbl::ir::Undefined>(${v}); }()`,
                    held: "boolean",
                };
            }
            if (hasNull)
                return {
                    cpp: `std::holds_alternative<bbl::ir::Null>(${operand.cpp})`,
                    held: "boolean",
                };
            if (hasUndef)
                return {
                    cpp: `std::holds_alternative<bbl::ir::Undefined>(${operand.cpp})`,
                    held: "boolean",
                };
            return {
                cpp: `(static_cast<void>(${operand.cpp}), false)`,
                held: "boolean",
            };
        }
        // A struct reference to none is the one absent value its checked
        // type admits, else its struct's.
        const struct = structOf(operand.held);
        if (
            struct !== undefined &&
            (which === "nullish" ||
                which === structAbsent(type) ||
                (structAbsent(type) === undefined &&
                    which === this.nativeStruct(struct).absent))
        )
            return {
                cpp: `!${asOperand(operand, CPP_PRECEDENCE.unary)}`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.unary,
            };
        // A value that may be absent is absent as the one it stands for; a
        // struct reference that may be absent carries its own inner absent kind.
        const optional = optionalOf(operand.held);
        const optionalStruct = optional ? structOf(optional.value) : undefined;
        const innerStructAbsent =
            optionalStruct !== undefined
                ? this.nativeStruct(optionalStruct).absent
                : "none";
        const innerOpt = optional ? optionalOf(optional.value) : undefined;
        const inner =
            optional &&
            (optionalStruct !== undefined && innerStructAbsent !== "none"
                ? ("struct" as const)
                : innerOpt
                  ? ("optional" as const)
                  : undefined);
        if (optional && inner) {
            const value = this.temporary();
            const innerNone =
                inner === "struct" ? `!*${value}` : `!${value}->has_value()`;
            const innerAbsent =
                inner === "struct" ? innerStructAbsent : innerOpt!.absent;
            const test =
                which === "nullish"
                    ? `!${value}.has_value() || ${innerNone}`
                    : which === optional.absent
                      ? `!${value}.has_value()`
                      : which === innerAbsent
                        ? `${value}.has_value() && ${innerNone}`
                        : "false";
            return {
                cpp: `[&]() { const auto& ${value} = ${operand.cpp}; return ${test}; }()`,
                held: "boolean",
            };
        }
        // A handle whose sentinel is null, in a place that says no more, or
        // present in one that may be absent another way.
        if (holdsNull(optional?.value ?? operand.held)) {
            if (!optional)
                return which === "undefined"
                    ? {
                          cpp: `(static_cast<void>(${operand.cpp}), false)`,
                          held: "boolean",
                      }
                    : {
                          cpp: `!bbl::ir::truthy_engine(${operand.cpp})`,
                          held: "boolean",
                          precedence: CPP_PRECEDENCE.unary,
                      };
            if (which === "nullish" || optional.absent === "null")
                return which === "undefined"
                    ? {
                          cpp: `(static_cast<void>(${operand.cpp}), false)`,
                          held: "boolean",
                      }
                    : {
                          cpp: `!bbl::ir::truthy_optional_engine(${operand.cpp})`,
                          held: "boolean",
                          precedence: CPP_PRECEDENCE.unary,
                      };
            if (which === "null") {
                const value = this.temporary();
                return {
                    cpp: `[&]() { const auto& ${value} = ${operand.cpp}; return ${value}.has_value() && !bbl::ir::truthy_engine(*${value}); }()`,
                    held: "boolean",
                };
            }
        }
        if (optional && (which === "nullish" || which === optional.absent))
            return {
                cpp: `!${asOperand(operand, CPP_PRECEDENCE.postfix)}.has_value()`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.unary,
            };
        if (operand.held === "json")
            return {
                cpp:
                    which === "nullish"
                        ? `[](const bbl::js::JsonValue& v) { return v.is_null() || v.is_undefined(); }(${operand.cpp})`
                        : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.${which === "null" ? "is_null" : "is_undefined"}()`,
                held: "boolean",
            };
        if (operand.held !== "value")
            return {
                cpp: `(static_cast<void>(${operand.cpp}), false)`,
                held: "boolean",
            };
        return {
            cpp:
                which === "nullish"
                    ? `bbl::ir::is_nullish(${operand.cpp})`
                    : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.is<bbl::js::${which === "null" ? "Null" : "Undefined"}>()`,
            held: "boolean",
        };
    }

    /** `return undefined` from a lambda returning `kind`. */
    private returnUndefined(kind: Held, node: ts.Node): string {
        return kind === "void"
            ? "return;"
            : `return ${this.undefinedAs(kind, node)};`;
    }

    // ── naming and scope ──────────────────────────────────────────────

    private localBaseName(local: IrLocal): string {
        const id =
            this.program.modules.length > 1
                ? this.bindingIds.get(local)
                : local.id;
        if (id === undefined) throw new Error("Missing emitted binding id.");
        return `${this.globals.has(local) ? "g" : "l"}${id}_${identifier(local.name)}`;
    }

    private localName(local: IrLocal): string {
        const name = this.localBaseName(local);
        return this.lazyGlobal(local) ? `${name}()` : name;
    }

    /**
     * Whether a global holds a native array or map: storage its default
     * value already allocates, which static initialization would register
     * with the main thread's collector. Its accessor makes it on first use,
     * on the thread that runs the program.
     */
    private lazyGlobal(local: IrLocal): boolean {
        if (!this.globals.has(local)) return false;
        const kind = this.localHeld(local);
        return (
            elementsOf(kind) !== undefined ||
            entriesOf(kind) !== undefined ||
            membersOf(kind) !== undefined ||
            dictionaryOf(kind) !== undefined
        );
    }

    /** Whether the local lives in a shared cell (`bbl::js::Ref`) its closures, or the clauses of its `switch`, reach. */
    private celled(local: IrLocal): boolean {
        return (
            (local.captured || this.clauseShared.has(local)) &&
            !this.globals.has(local) &&
            !this.isEngineLocal(local) &&
            !this.capturedValue(local)
        );
    }

    /**
     * Whether its closures take a captured local's value, as a cell holds
     * it: nothing reassigns it and every closure reaching it is made once
     * it holds its value: after a `let` or `const` declaration's
     * initializer (in the same evaluation, no switch case jumping over it),
     * after a function declaration's hoisted closure (not its own, nor one
     * hoisted before it in the same statements), or anywhere for a parameter
     * or a function's `this`.
     */
    private capturedValue(local: IrLocal): boolean {
        const known = this.capturedValues.get(local);
        if (known !== undefined) return known;
        const declaration = local.declaration;
        const variable = ts.isBindingElement(declaration)
            ? ts.walkUpBindingElementsAndPatterns(declaration)
            : declaration;
        const initialized = ts.isFunctionDeclaration(variable)
            ? "hoisted"
            : ts.isParameter(variable) || ts.isFunctionLike(variable)
              ? "always"
              : ts.isVariableDeclaration(variable) &&
                  variable.initializer !== undefined &&
                  (ts.getCombinedNodeFlags(variable) &
                      (ts.NodeFlags.Let | ts.NodeFlags.Const)) !==
                      0 &&
                  !ts.isCaseClause(variable.parent.parent.parent) &&
                  !ts.isDefaultClause(variable.parent.parent.parent)
                ? "declared"
                : undefined;
        // A copy shares what the value reaches: a primitive, a dynamic
        // value, a native handle; an engine object may be a whole state.
        const kind = this.localHeld(local);
        const answer =
            local.captured &&
            !local.reassigned &&
            !this.globals.has(local) &&
            !this.isEngineLocal(local) &&
            handleOf(kind) === undefined &&
            initialized !== undefined &&
            (this.capturingFunctions.get(local) ?? []).every(
                (fn) =>
                    initialized === "always" ||
                    (initialized === "hoisted"
                        ? !ts.isFunctionDeclaration(fn.declaration) ||
                          fn.declaration.parent !== variable.parent ||
                          fn.declaration.getStart() > variable.getStart()
                        : !ts.isFunctionDeclaration(fn.declaration) &&
                          fn.declaration.getStart() >= variable.getEnd()),
            );
        this.capturedValues.set(local, answer);
        return answer;
    }

    private localHeld(local: IrLocal): Held {
        // The program's engine is its creation's handle, whatever type
        // holds it (a settled promise of it passed on, `Promise<T>`).
        if (this.isEngineLocal(local)) return heldHandle("engine");
        const kind = this.heldOf(local);
        return kind === "void" ? "value" : kind;
    }

    private readLocal(local: IrLocal, scope: Scope, node: ts.Node): Spelled {
        const held = this.localHeld(local);
        // The program's engine read as a value: its stored engine, set at its creation.
        if (this.isEngineLocal(local))
            return { cpp: STORED_ENGINE_HANDLE_CPP, held, identifier: true };
        // A realm's local holding the engine's surface canvas, whose
        // declaration went (`eraseSurfaceCanvases`): the canvas element the
        // engine renders into, which its size reads read.
        const facts = this.engineProgram?.facts;
        if (
            facts?.realm &&
            facts.engineLocal &&
            facts.surfaceCanvases.has(local)
        )
            return {
                cpp: `bbl::ir::engine_canvas(${this.hostEngineReference(facts.engineLocal, scope, node)})`,
                held,
            };
        const name = this.localName(local);
        // A read of a binding nothing reassigns keeps its value: an operand
        // bound once holds it by reference (`evaluatedOnce`).
        const read = (cpp: string): string => {
            if (!local.reassigned) this.unchanging.add(cpp);
            return cpp;
        };
        if (this.globals.has(local)) {
            // A read after the function's first one of the constant, in
            // its C++ scope (`checkedBinding`).
            const checked = this.checkedBindings.get(local);
            if (checked?.function === scope.function && !scope.selecting)
                return { cpp: checked.name, held, identifier: true };
            if (this.statics.has(local)) {
                this.variableNames.add(name);
                return {
                    cpp: name,
                    held,
                    ...(!this.lazyGlobal(local)
                        ? { identifier: true as const }
                        : {}),
                };
            }
            return {
                cpp: read(`${name}.ref(${stringLiteral(local.name)})`),
                held,
            };
        }
        if (!scope.visible.has(local))
            refuse(
                node,
                `'${local.name}' is read outside the functions that declare or capture it.`,
            );
        if (this.celled(local))
            return {
                cpp: read(`${name}->ref(${stringLiteral(local.name)})`),
                held,
            };
        this.variableNames.add(name);
        return { cpp: read(name), held, identifier: true };
    }

    private localReference(
        local: IrLocal,
        scope: Scope,
        node: ts.Node,
    ): string {
        return this.readLocal(local, scope, node).cpp;
    }

    private temporary(): string {
        const name = `t${this.scopePrefix}${++this.temporaries}`;
        this.unchanging.add(name);
        this.variableNames.add(name);
        return name;
    }

    /** `evaluatedOnceCpp`, storage that keeps its value known (`unchanging`). */
    private evaluatedOnce(
        type: string,
        name: string,
        cpp: string,
        options: {
            readonly isConst?: boolean;
            readonly maybeUnused?: boolean;
        } = {},
    ): string {
        return evaluatedOnceCpp(type, name, cpp, {
            ...options,
            unchanging: this.unchanging.has(cpp),
            copyVariable: this.variableNames.has(cpp),
        });
    }

    /**
     * Whether a function is a small leaf every unit defines `inline`, with
     * the shared declarations, so a call of it inlines across units: no
     * receiver, not async or a generator; numbers and booleans in, one
     * out; at most `INLINE_LEAF_STATEMENTS` statements of branches, loops,
     * returns and arithmetic over its own locals and the constants every
     * unit reads (`constants`), calling only `Math` and other such leaves.
     * A parameter's default is of those constants alone (`boundDefaults`).
     */
    private inlineLeaf(fn: IrFunction): boolean {
        const known = this.inlineLeaves.get(fn);
        if (known !== undefined) return known;
        this.inlineLeaves.set(fn, false);
        const scalar = (kind: Held): boolean =>
            kind === "number" || kind === "boolean";
        const own = (local: IrLocal): boolean =>
            local.function === fn &&
            !local.captured &&
            scalar(this.localHeld(local));
        // `fixed`: of constants alone, the function's locals aside.
        const expression = (value: IrExpression, fixed = false): boolean => {
            if (!scalar(this.heldOf(value))) return false;
            switch (value.kind) {
                case "constant":
                    return true;
                case "view":
                    return expression(value.value, fixed);
                case "local":
                    return (
                        (!fixed && own(value.local)) ||
                        this.constants.has(value.local)
                    );
                case "unary":
                    return (
                        value.operator !== "typeof" &&
                        value.operator !== "void" &&
                        expression(value.operand, fixed)
                    );
                case "binary":
                    return (
                        value.operator !== "in" &&
                        value.operator !== "instanceof" &&
                        expression(value.left, fixed) &&
                        expression(value.right, fixed)
                    );
            }
            if (fixed) return false;
            switch (value.kind) {
                case "logical":
                    return (
                        value.operator !== "??" &&
                        expression(value.left) &&
                        expression(value.right)
                    );
                case "conditional":
                    return (
                        expression(value.test) &&
                        expression(value.then) &&
                        expression(value.otherwise)
                    );
                case "assign":
                    return (
                        value.target.kind === "local" &&
                        own(value.target.local) &&
                        value.operator !== "??" &&
                        expression(value.value)
                    );
                case "update":
                    return (
                        value.target.kind === "local" && own(value.target.local)
                    );
                case "call": {
                    const callee = value.callee;
                    if (
                        value.optional ||
                        !value.arguments.every(
                            (argument) =>
                                !argument.spread && expression(argument.value),
                        )
                    )
                        return false;
                    if (callee.kind === "intrinsic")
                        return (
                            callee.receiver === undefined &&
                            callee.name.startsWith("Math.") &&
                            callee.name !== "Math.random"
                        );
                    // A leaf's missing arguments are its defaults.
                    return (
                        callee.kind === "function" &&
                        callee.receiver === undefined &&
                        value.arguments.length <=
                            callee.function.parameters.length &&
                        callee.function.parameters
                            .slice(value.arguments.length)
                            .every((parameter) => parameter.initializer) &&
                        this.inlineLeaf(callee.function)
                    );
                }
                default:
                    return false;
            }
        };
        let statements = 0;
        const block = (body: IrBlock): boolean =>
            body.statements.every((statement) => {
                if (++statements > INLINE_LEAF_STATEMENTS) return false;
                switch (statement.kind) {
                    case "declare":
                        return (
                            own(statement.local) &&
                            (!statement.initializer ||
                                expression(statement.initializer))
                        );
                    case "expression":
                        return expression(statement.value);
                    case "return":
                        return (
                            statement.value !== undefined &&
                            expression(statement.value)
                        );
                    case "if":
                        return (
                            expression(statement.test) &&
                            block(statement.then) &&
                            (!statement.otherwise || block(statement.otherwise))
                        );
                    case "block":
                        return block(statement.body);
                    case "loop":
                        return (
                            (!statement.test || expression(statement.test)) &&
                            (!statement.update ||
                                expression(statement.update)) &&
                            block(statement.body)
                        );
                    case "break":
                    case "continue":
                        return true;
                    default:
                        return false;
                }
            });
        const answer =
            fn !== this.program.entry &&
            !fn.owner &&
            !fn.async &&
            !fn.generator &&
            !this.constructors.has(fn) &&
            !this.withSelf.has(fn) &&
            this.cellCaptures(fn).length === 0 &&
            this.storage.reachable(fn) &&
            scalar(held(this.resultRepresentation(fn))) &&
            fn.parameters.every(
                (parameter) =>
                    !parameter.rest &&
                    (!parameter.initializer ||
                        expression(parameter.initializer, true)) &&
                    own(parameter.local),
            ) &&
            block(fn.body);
        this.inlineLeaves.set(fn, answer);
        return answer;
    }

    /**
     * Whether a function's body takes its defaulted parameters bound, as
     * numbers and booleans: a leaf (`inlineLeaf`), whose defaults are
     * constants. A call that gives each of them a number or a boolean calls
     * the body; any other calls the overload that binds the defaults
     * (`defaultsOverload`), as it would call another function.
     */
    private boundDefaults(fn: IrFunction): boolean {
        return (
            fn.parameters.some((parameter) => parameter.initializer) &&
            this.inlineLeaf(fn)
        );
    }

    /** Whether a parameter is taken absent where its argument is undefined, its default bound by the prologue. */
    private defaultedInput(parameter: IrParameter): boolean {
        return (
            parameter.initializer !== undefined &&
            !this.boundDefaults(parameter.local.function)
        );
    }

    /** The head of `defaultsOverload`. */
    private defaultsHead(fn: IrFunction): string {
        const parameters = fn.parameters.map((parameter) => {
            const type = this.heldType(this.localHeld(parameter.local));
            const name = this.localName(parameter.local);
            return parameter.initializer
                ? `[[maybe_unused]] std::optional<${type}> ${name}_in`
                : `[[maybe_unused]] ${type} ${name}`;
        });
        return `${this.heldType(held(this.resultRepresentation(fn)))} ${this.functionNames.get(fn)!}(${parameters.join(", ")})`;
    }

    /**
     * The overload of a function whose body takes its defaults bound
     * (`boundDefaults`): each defaulted parameter as every call of a
     * defaulted parameter spells it, absent where undefined, the body
     * called with the default there.
     */
    private defaultsOverload(fn: IrFunction, scope: Scope): string[] {
        const bound = fn.parameters.map((parameter) => {
            const name = this.localName(parameter.local);
            if (!parameter.initializer) return name;
            const kind = this.localHeld(parameter.local);
            return `${name}_in.has_value() ? *${name}_in : ${this.heldType(kind)}(${this.expression(parameter.initializer, kind, scope)})`;
        });
        return [
            `${this.defaultsHead(fn)} {`,
            `${indentUnit}return ${this.functionNames.get(fn)!}(${bound.join(", ")});`,
            "}",
            "",
        ];
    }

    /** A new inline cache for an access site: its accessor's call (`siteCacheDeclarations`). */
    private cache(kind: CacheSite["kind"]): string {
        const name = `cache_${this.scopePrefix}${this.caches.length - this.firstCache}`;
        this.caches.push({ name, kind });
        return `${name}()`;
    }

    /**
     * The functions that take a receiver: methods; functions reading `this`
     * (an arrow's is its creator's, any other's its caller's); and
     * functions creating or calling an arrow that needs one.
     */
    private findReceivers(): void {
        const reached = new Map<IrFunction, IrFunction[]>();
        for (const fn of this.program.functions) {
            const targets: IrFunction[] = [];
            let usesThis = false;
            walkFunction(fn, (expression) => {
                if (expression.kind === "this") usesThis = true;
                else if (expression.kind === "closure")
                    targets.push(expression.function);
                else if (
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                )
                    targets.push(expression.callee.function);
            });
            reached.set(fn, targets);
            if (fn.owner || usesThis) this.withSelf.add(fn);
        }
        for (let changed = true; changed;) {
            changed = false;
            for (const [fn, targets] of reached)
                if (
                    !this.withSelf.has(fn) &&
                    targets.some(
                        (target) =>
                            this.withSelf.has(target) &&
                            this.lexicalThis(target),
                    )
                ) {
                    this.withSelf.add(fn);
                    changed = true;
                }
        }
        if (this.withSelf.has(this.program.entry))
            refuse(
                this.program.entry.declaration,
                "`this` at a module's top level is undefined; it is not spelled.",
            );
    }

    /**
     * Names each private name, finds the methods read as values, and the
     * store defining each field: the first in its class's constructor
     * (`this.#x`), or in the function declaring the class (`C.#x`, static).
     */
    private findPrivateNames(): void {
        const byDeclaration = new Map<ts.Node, IrFunction>(
            this.program.functions.map((fn) => [fn.declaration, fn]),
        );
        const declaring = (cls: IrClass): IrFunction | undefined => {
            for (let at = cls.declaration.parent; at; at = at.parent) {
                const fn = byDeclaration.get(at);
                if (fn) return fn;
            }
            return undefined;
        };
        for (const cls of this.program.classes) {
            for (const name of cls.privates)
                this.privateNames.set(
                    name,
                    `private_${cls.id}_${name.static ? "static_" : ""}${identifier(name.name.slice(1))}`,
                );
            const fields = cls.privates.filter(
                (name) => name.member.kind === "field",
            );
            if (fields.length === 0) continue;
            const defined = new Set<IrPrivateName>();
            const define = (fn: IrFunction | undefined, statics: boolean) => {
                if (!fn) return;
                walkFunction(fn, (expression) => {
                    if (
                        expression.kind !== "assign" ||
                        expression.target.kind !== "private"
                    )
                        return;
                    const target = expression.target;
                    const name = target.name;
                    if (
                        name.class !== cls ||
                        name.static !== statics ||
                        name.member.kind !== "field" ||
                        defined.has(name) ||
                        target.object.kind !== (statics ? "class" : "this")
                    )
                        return;
                    defined.add(name);
                    this.privateDefinitions.add(target);
                });
            };
            define(cls.construct, false);
            define(declaring(cls), true);
            for (const name of fields)
                if (!defined.has(name))
                    refuse(
                        cls.declaration,
                        `The store defining ${cls.name}'s ${name.name} is not found.`,
                    );
        }
        for (const fn of this.program.functions)
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "private" &&
                    expression.name.member.kind === "method"
                )
                    this.privateMethodValues.add(expression.name);
            });
    }

    /** A class's private names, and the method value of each private method read as one. */
    private privateDefinitionsOf(cls: IrClass): string[] {
        return cls.privates.flatMap((name) => {
            const spelled = this.privateNames.get(name)!;
            const lines = [
                `inline const bbl::ir::PrivateName ${spelled}{${stringLiteral(name.name)}, &${this.classNames.get(cls)!}, ${name.static}, bbl::ir::PrivateName::Member::${name.member.kind}};`,
            ];
            if (
                name.member.kind !== "method" ||
                !this.privateMethodValues.has(name)
            )
                return lines;
            const fn = name.member.function;
            if (this.cellCaptures(fn).length > 0 || !this.withSelf.has(fn))
                refuse(
                    fn.declaration,
                    "A private method read as a value that captures a local or takes no receiver is not spelled yet.",
                );
            return [
                ...lines,
                ...this.methodThunk(fn),
                `inline const bbl::ir::Method ${spelled}_method{${stringLiteral(name.name)}, &${this.functionNames.get(fn)!}_thunk};`,
            ];
        });
    }

    /** Whether the function's `this` is its creator's (an arrow function's). */
    private lexicalThis(fn: IrFunction): boolean {
        return !fn.owner && ts.isArrowFunction(fn.declaration);
    }

    /** The captured locals a function receives: cells, and values (`capturedValue`); the top level's are globals. */
    private cellCaptures(fn: IrFunction): IrLocal[] {
        // One nothing calls has a body that reads none.
        if (!this.storage.reachable(fn)) return [];
        return fn.captures.filter(
            (local) => this.celled(local) || this.capturedValue(local),
        );
    }

    /** The function a native closure calls, by its index in the program. */
    private closureFunction(index: number): IrFunction {
        return this.program.functions[index]!;
    }

    private resultRepresentation(fn: IrFunction): IrRepresentation {
        const representation = this.storage.representation(fn);
        if (representation.kind !== "function")
            return refuse(
                fn.declaration,
                `A function's representation is ${representation.kind}, not a function.`,
            );
        return representation.result;
    }

    private parameterType(parameter: IrParameter): string {
        if (this.referenceParameter(parameter))
            return `const ${this.heldType(this.localHeld(parameter.local))}&`;
        const type = this.heldType(this.localHeld(parameter.local));
        return this.defaultedInput(parameter) ? `std::optional<${type}>` : type;
    }

    /**
     * Whether a parameter takes its argument by reference (a dynamic value,
     * a string, a native struct or closure, a native container its function
     * only reads (`readOnlyContainer`); another's elements are written
     * through a handle of its own):
     * nothing reassigns or captures it, and its function returns before
     * its caller goes on (no coroutine keeps it). A caller passes such a
     * parameter a copy of storage the call could change
     * (`referenceArgument`).
     */
    private referenceParameter(parameter: IrParameter): boolean {
        const local = parameter.local;
        return (
            !parameter.rest &&
            !parameter.initializer &&
            !local.reassigned &&
            !this.celled(local) &&
            !local.function.async &&
            !local.function.generator &&
            (this.localHeld(local) === "value" ||
                this.localHeld(local) === "string" ||
                structOf(this.localHeld(local)) !== undefined ||
                closureOf(this.localHeld(local)) !== undefined ||
                functionRefOf(this.localHeld(local)) !== undefined ||
                this.readOnlyContainer(local))
        );
    }

    /**
     * Whether a function parameter is only called while its function runs,
     * by it or by one it hands it to: its argument need not outlive the call.
     */
    private onlyCalled(parameter: IrParameter): boolean {
        const { local } = parameter;
        const known = this.onlyCalledLocals.get(local);
        if (known !== undefined) return known;
        this.onlyCalledLocals.set(local, false);
        if (
            local.captured ||
            functionRefOf(this.localHeld(local)) === undefined ||
            !this.referenceParameter(parameter)
        )
            return false;
        let reads = 0;
        const calls = new Set<IrExpression>();
        const isLocal = (value: IrExpression): boolean => {
            const read = unview(value);
            return read.kind === "local" && read.local === local;
        };
        walkFunction(local.function, (expression) => {
            if (expression.kind === "local" && expression.local === local)
                reads++;
            if (expression.kind !== "call") return;
            const { callee } = expression;
            if (callee.kind === "value" && isLocal(callee.value))
                calls.add(unview(callee.value));
            if (callee.kind !== "function") return;
            for (const [index, argument] of expression.arguments.entries()) {
                if (argument.spread) break;
                const taken = callee.function.parameters[index];
                if (taken && isLocal(argument.value) && this.onlyCalled(taken))
                    calls.add(unview(argument.value));
            }
        });
        const only = reads === calls.size;
        this.onlyCalledLocals.set(local, only);
        return only;
    }

    /**
     * Whether a local holds a native array or typed array of no containers,
     * a set or a map, or none, that its function reads only: its elements,
     * its length, a loop over it, a lookup, a test of whether it is there,
     * or an argument of a program function's call (which copies the handle
     * where it writes). A typed array's elements are stored through
     * whichever handle, which none of their stores changes.
     */
    private readOnlyContainer(local: IrLocal): boolean {
        const known = this.readOnlyContainers.get(local);
        if (known !== undefined) return known;
        const container = this.unwrapNativeHeld(this.localHeld(local));
        const elements = indexedElements(container);
        if (
            elements === undefined
                ? !entriesOf(container) && !membersOf(container)
                : containerOf(elements)
        ) {
            this.readOnlyContainers.set(local, false);
            return false;
        }
        let count = 0;
        const reads = new Set<IrExpression>();
        const read = (value: IrExpression | undefined): void => {
            const inner = value && unview(value);
            if (inner?.kind === "local" && inner.local === local)
                reads.add(inner);
        };
        walkFunction(
            local.function,
            (expression) => {
                read(this.typedElementStore(expression));
                switch (expression.kind) {
                    case "local":
                        if (expression.local === local) count++;
                        break;
                    case "element":
                        read(expression.object);
                        break;
                    case "property":
                        if (
                            expression.name === "length" ||
                            expression.name === "size"
                        )
                            read(expression.object);
                        break;
                    case "call":
                        if (expression.callee.kind === "function") {
                            for (const argument of expression.arguments)
                                if (!argument.spread) read(argument.value);
                        } else if (
                            expression.callee.kind === "intrinsic" &&
                            /^(?:Map|Set)\.prototype\.(?:has|get)$/.test(
                                expression.callee.name,
                            )
                        )
                            read(expression.callee.receiver);
                        break;
                    case "unary":
                        if (expression.operator === "!")
                            read(expression.operand);
                        break;
                    case "conditional":
                        read(expression.test);
                        break;
                    case "logical":
                        if (expression.operator === "&&") read(expression.left);
                        break;
                    case "binary":
                        if (isNullishConstant(expression.right))
                            read(expression.left);
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "for-of") read(statement.iterable);
                else if (statement.kind === "if") read(statement.test);
            },
        );
        const only = count === reads.size;
        this.readOnlyContainers.set(local, only);
        return only;
    }

    /** The typed array an assignment or an update stores an element of, if it does. */
    private typedElementStore(
        expression: IrExpression,
    ): IrExpression | undefined {
        return (expression.kind === "assign" || expression.kind === "update") &&
            expression.target.kind === "element" &&
            typedOf(this.heldOf(expression.target.object)) !== undefined
            ? expression.target.object
            : undefined;
    }

    /**
     * An argument for a reference parameter, `cpp` of C++ type `type` read
     * off `operand` (the argument, or the closure whose capture it is): a
     * read of a global, a cell, or any non-local expression (such as a
     * struct field or array element that the call could overwrite or
     * reallocate) is copied; for an rvalue temporary, C++17 copy elision
     * makes this free. A literal is one already.
     */
    private referenceArgument(
        operand: Pick<Operand, "local" | "cpp" | "simple">,
        cpp: string,
        type: string,
    ): string {
        const local = operand.local;
        if (operand.simple && operand.cpp === cpp) return cpp;
        return !local || this.globals.has(local) || this.celled(local)
            ? `${type}(${cpp})`
            : cpp;
    }

    /**
     * The receiver a method's or an accessor's body takes by reference
     * (`selfParameter`), `cpp` read off `receiver`: the body may replace
     * the place holding it (`referenceArgument`), which nothing does to a
     * name that keeps its value.
     */
    private receiverArgument(
        receiver: Spelled & Pick<Operand, "local">,
        cpp: string = receiver.cpp,
    ): string {
        return this.unchanging.has(cpp)
            ? cpp
            : this.referenceArgument(
                  receiver,
                  cpp,
                  this.heldType(receiver.held),
              );
    }

    private parameterName(parameter: IrParameter): string {
        const name = this.localName(parameter.local);
        return this.defaultedInput(parameter) || this.celled(parameter.local)
            ? `${name}_in`
            : name;
    }

    /** Whether a captured value is a native container, or none (`capturedValue`), written through its handle. */
    private capturedContainer(local: IrLocal): boolean {
        const kind = this.unwrapNativeHeld(this.localHeld(local));
        return !this.celled(local) && containerOf(kind);
    }

    /**
     * Whether `fn` only reads `local`'s elements and length, loops over
     * it (`for...of`, not `for await`) or stores its elements, a typed
     * array's (`typedElementStore`): no other store, call or use.
     */
    private readsOnly(local: IrLocal, fn: IrFunction): boolean {
        let reads = 0;
        const elementReads = new Set<IrExpression>();
        const read = (object: IrExpression): void => {
            const value = unview(object);
            if (value.kind === "local" && value.local === local)
                elementReads.add(value);
        };
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "local" && expression.local === local)
                    reads++;
                if (
                    (expression.kind === "element" && !expression.optional) ||
                    (expression.kind === "property" &&
                        expression.name === "length")
                )
                    read(expression.object);
                const stored = this.typedElementStore(expression);
                if (stored) read(stored);
            },
            (statement) => {
                if (statement.kind === "for-of" && !statement.await)
                    read(statement.iterable);
            },
        );
        return reads === elementReads.size;
    }

    private cellType(local: IrLocal): string {
        const type = this.heldType(this.localHeld(local));
        return this.celled(local)
            ? `bbl::js::Ref<bbl::ir::Binding<${type}>>`
            : type;
    }

    /**
     * A function's parameter list: its cells, its receiver, its parameters,
     * each maybe unused: a read emission folds to what generation knows
     * reads none of them.
     */
    private parameterList(fn: IrFunction): string {
        return [
            // A call's cells outlive it; a coroutine's are its own. A captured
            // container's value is a handle its elements are written through,
            // unless the function only reads them.
            ...this.cellCaptures(fn).map((local) =>
                fn.async ||
                fn.generator ||
                (this.capturedContainer(local) && !this.readsOnly(local, fn))
                    ? `[[maybe_unused]] ${this.cellType(local)} ${this.localName(local)}`
                    : `[[maybe_unused]] const ${this.cellType(local)}& ${this.localName(local)}`,
            ),
            ...this.selfParameter(fn),
            ...fn.parameters.map(
                (parameter) =>
                    `[[maybe_unused]] ${this.parameterType(parameter)} ${this.parameterName(parameter)}`,
            ),
        ].join(", ");
    }

    /**
     * A method's receiver parameter, none for a function: by reference, but
     * by value for an async function or a generator, whose coroutine outlives
     * the call's argument (a listener its target releases, a temporary).
     */
    private selfParameter(fn: IrFunction): string[] {
        if (!this.withSelf.has(fn)) return [];
        const type = this.heldType(this.selfHeld(fn));
        return [
            fn.async || fn.generator
                ? `[[maybe_unused]] ${type} self`
                : `[[maybe_unused]] const ${type}& self`,
        ];
    }

    private functionHead(fn: IrFunction): string {
        return `${this.heldType(held(this.resultRepresentation(fn)))} ${this.functionNames.get(fn)!}(${this.parameterList(fn)})`;
    }

    /** The body of a function of `StackStructs.functions`, which returns its native struct by value. */
    private stackResultName(fn: IrFunction): string {
        return `${this.functionNames.get(fn)!}_struct`;
    }

    private stackResultHead(fn: IrFunction): string {
        return `${this.stackStructType(held(this.resultRepresentation(fn)))} ${this.stackResultName(fn)}(${this.parameterList(fn)})`;
    }

    /** A function's inputs as its parameter list names them: its cells, its receiver, its parameters. */
    private inputNames(fn: IrFunction): string[] {
        return [
            ...this.cellCaptures(fn).map((local) => this.localName(local)),
            ...(this.withSelf.has(fn) ? ["self"] : []),
            ...fn.parameters.map((parameter) => this.parameterName(parameter)),
        ];
    }

    /** What an async function's coroutine settles its promise with: its native result (`IrStorage.settled`), else a value. */
    private settledHeld(fn: IrFunction): Held {
        const settled = this.storage.settled(fn);
        return settled ? held(settled) : "value";
    }

    /** An async function's coroutine, which takes its inputs by value (`selfParameter`). */
    private coroutineHead(fn: IrFunction): string {
        return `bbl::js::Promise<${this.heldType(this.settledHeld(fn))}> ${this.functionNames.get(fn)!}_async(${this.parameterList(fn)})`;
    }

    /** The scope of the function whose emission starts: its names and caches are its own. */
    private enteredScope(fn: IrFunction, result: Held): Scope {
        if (this.program.modules.length > 1) {
            this.scopePrefix = `${fn.id}_`;
            this.temporaries = 0;
            this.labels = 0;
            this.conversions.clear();
            this.firstCache = this.caches.length;
        }
        return this.scopeOf(fn, result);
    }

    private scopeOf(fn: IrFunction, result: Held): Scope {
        return {
            function: fn,
            result,
            self: this.withSelf.has(fn),
            visible: new Set([
                ...fn.locals,
                ...fn.parameters.map((parameter) => parameter.local),
                ...fn.captures,
            ]),
            targets: [],
            finallies: [],
            async: fn.async,
            generator: fn.generator,
            strictness: strictCode(fn.declaration)
                ? ""
                : ", bbl::ir::Strictness::sloppy",
        };
    }

    /** The parameters' defaults and cells, bound before the body runs. */
    private parameterPrologue(fn: IrFunction, scope: Scope): string[] {
        return fn.parameters.flatMap((parameter) => {
            const local = parameter.local;
            const defaulted = this.defaultedInput(parameter);
            if (!defaulted && !this.celled(local)) return [];
            const kind = this.localHeld(local);
            const input = this.parameterName(parameter);
            // Forwarding an optional struct can supply an empty reference
            // inside an engaged argument. Only undefined selects the default.
            const struct = structOf(kind);
            const supplied =
                struct !== undefined &&
                this.nativeStruct(struct).absent === "undefined"
                    ? `${input}.has_value() && *${input}`
                    : `${input}.has_value()`;
            const value = defaulted
                ? `${supplied} ? bbl::js::take_temporary(*${input}) : ${this.heldType(kind)}(${this.expression(parameter.initializer!, kind, scope)})`
                : `bbl::js::take_temporary(${input})`;
            return [this.declaration(local, value)];
        });
    }

    /**
     * A local's declaration. A top-level binding (a global) and a captured
     * local (a cell) are `bbl::ir::Binding`s, which a read before the
     * declaration runs refuses: the global is initialized here, the cell
     * created here, uninitialized where `value` is undefined (its block
     * creates it, `block`).
     */
    private declaration(local: IrLocal, value: string | undefined): string {
        const name = this.localName(local);
        // The program's engine is the `bbl::Engine` its creation returns, which
        // the engine's operations take by reference (`engineReference`).
        if (this.isEngineLocal(local)) {
            if (!value)
                refuseEngine(
                    local.declaration,
                    "The engine held in a local declared without createEngine's result is not spelled yet.",
                );
            this.engineDeclared = true;
            this.engineBlock = this.openBlocks.at(-1);
            // The engine answers the dynamic reads of the engine objects the
            // program holds as values while it lives (`install_engine_object_reads`).
            const created = this.outlivesCreation(local)
                ? `${STORED_ENGINE_HANDLE_CPP} = bbl::StoredEngine(std::make_shared<bbl::Engine>(${value})); [[maybe_unused]] auto& ${name} = *${STORED_ENGINE_HANDLE_CPP};`
                : `auto ${name} = ${value}; ${STORED_ENGINE_HANDLE_CPP} = bbl::StoredEngine(${name});`;
            return `${created} const auto ${name}_reads = bbl::ir::install_engine_object_reads(*${STORED_ENGINE_HANDLE_CPP}, &${STORED_ENGINE_HANDLE_CPP});`;
        }
        const type = this.heldType(this.localHeld(local));
        if (this.globals.has(local))
            return this.statics.has(local)
                ? `${name} = ${value ?? `${type}{}`};`
                : `${name}.init(${value ?? `${type}{}`});`;
        if (this.celled(local))
            return `auto ${name} = bbl::js::make_ref<bbl::ir::Binding<${type}>>(${value ?? ""});`;
        if (value === undefined) return `[[maybe_unused]] ${type} ${name}{};`;
        // A value nothing reassigns, named by storage that keeps it: that
        // storage, by reference.
        const declared = evaluatedOnceCpp(type, name, value, {
            maybeUnused: true,
            unchanging:
                !local.reassigned &&
                type === "bbl::ir::Value" &&
                this.unchanging.has(value),
            copyVariable: this.variableNames.has(value),
        });
        const element = this.typedHandles.get(local);
        if (element !== undefined)
            return `${declared} [[maybe_unused]] bbl::js::TypedArray<${element}> ${name}_typed = bbl::ir::typed_array<${element}>(${name}, "A typed array");`;
        return this.hasStringIndex(local.function, local)
            ? `${declared} ${this.stringIndex(local)}`
            : declared;
    }

    private functionBody(fn: IrFunction, scope: Scope): string[] {
        if (!this.storage.reachable(fn))
            return [
                'throw bbl::ir::Unsupported("Unreachable function invoked.");',
            ];
        this.findStringIndexes(fn);
        this.findTypedHandles(fn);
        return [
            ...this.cellCaptures(fn).flatMap((local) =>
                this.hasStringIndex(fn, local) ? [this.stringIndex(local)] : [],
            ),
            ...fn.parameters.flatMap((parameter) =>
                !this.defaultedInput(parameter) &&
                this.hasStringIndex(fn, parameter.local)
                    ? [this.stringIndex(parameter.local)]
                    : [],
            ),
            ...this.parameterPrologue(fn, scope),
            ...this.bodyStatements(fn, scope),
        ];
    }

    /** Whether `fn` reads `local`'s UTF-16 code units through a `bbl::js::StringIndex`. */
    private hasStringIndex(fn: IrFunction, local: IrLocal): boolean {
        return this.stringIndexes.get(fn)?.has(local) ?? false;
    }

    /**
     * The string locals a function indexes by number (`text[i]`), which
     * nothing reassigns: its own, and those captured by value that one of
     * its loops indexes. Each reads its UTF-16 code units through a
     * `bbl::js::StringIndex` declared in that function, counted once. A
     * captured string read outside a loop has none: every call would count
     * the whole string again for one read.
     */
    private findStringIndexes(fn: IrFunction): void {
        const captures = new Set(this.cellCaptures(fn));
        const locals = new Set<IrLocal>();
        const read = (
            expression: IrExpression,
            admits: (local: IrLocal) => boolean,
        ): void => {
            if (expression.kind !== "element" || expression.optional) return;
            const object = unview(expression.object);
            if (
                object.kind === "local" &&
                admits(object.local) &&
                !object.local.reassigned &&
                !this.celled(object.local) &&
                !this.globals.has(object.local) &&
                this.localHeld(object.local) === "string" &&
                this.heldOf(expression.index) === "number"
            )
                locals.add(object.local);
        };
        const looped = walker((expression) =>
            read(expression, (local) => captures.has(local)),
        );
        walkFunction(
            fn,
            (expression) => read(expression, (local) => local.function === fn),
            (statement) => {
                if (captures.size === 0) return;
                if (statement.kind === "loop") {
                    if (statement.test) looped.expression(statement.test);
                    if (statement.update) looped.expression(statement.update);
                    looped.block(statement.body);
                } else if (
                    statement.kind === "for-of" ||
                    statement.kind === "for-in"
                )
                    looped.block(statement.body);
            },
        );
        if (locals.size) this.stringIndexes.set(fn, locals);
    }

    /** The `bbl::js::StringIndex` over a string local's code units (`findStringIndexes`). */
    private stringIndex(local: IrLocal): string {
        const name = this.localName(local);
        return `bbl::js::StringIndex ${name}_units(${name});`;
    }

    /**
     * The typed arrays a function makes (`new Float32Array(n)`) and holds
     * as values in locals of its own that nothing reassigns or captures,
     * where it indexes them by number: each one's elements are read and
     * written through a native handle declared with the local
     * (`declaration`), which shares them. The value stays the one object
     * every other use takes, so its identity and its other properties are
     * the object's.
     */
    private findTypedHandles(fn: IrFunction): void {
        const indexed = (object: IrExpression, index: IrExpression): void => {
            const read = unview(object);
            if (read.kind !== "local") return;
            const local = read.local;
            const made = localInitializer(local);
            const created = made && unview(made);
            const element =
                created?.kind === "new-intrinsic"
                    ? typedArrayClassElementCpp(created.name)
                    : undefined;
            if (
                element !== undefined &&
                local.function === fn &&
                !local.reassigned &&
                !local.captured &&
                !this.globals.has(local) &&
                this.localHeld(local) === "value" &&
                this.heldOf(index) === "number"
            )
                this.typedHandles.set(local, element);
        };
        walkFunction(fn, (expression) => {
            if (expression.kind === "element" && !expression.optional)
                indexed(expression.object, expression.index);
            else if (
                (expression.kind === "assign" ||
                    expression.kind === "update") &&
                expression.target.kind === "element"
            )
                indexed(expression.target.object, expression.target.index);
        });
    }

    /** The native handle of the typed array `object` reads off a local of the function being spelled (`findTypedHandles`); undefined for another object. */
    private typedHandle(
        object: IrExpression,
        scope: Scope,
    ): string | undefined {
        const read = unview(object);
        return read.kind === "local" &&
            read.local.function === scope.function &&
            this.typedHandles.has(read.local)
            ? `${this.localName(read.local)}_typed`
            : undefined;
    }

    /** The statements of a block some path reaches: none after one that leaves the function. */
    private reachedStatements(block: IrBlock): readonly IrStatement[] {
        const last = block.statements.findIndex(leavesFunction);
        return last < 0
            ? block.statements
            : block.statements.slice(0, last + 1);
    }

    /** Whether `kind` can hold JavaScript `undefined`. */
    private holdsUndefined(kind: Held): boolean {
        if (kind === "value") return true;
        const optional = optionalOf(kind);
        if (optional)
            return (
                optional.absent === "undefined" ||
                this.holdsUndefined(optional.value)
            );
        const struct = structOf(kind);
        if (struct !== undefined)
            return this.nativeStruct(struct).absent === "undefined";
        const variant = variantOf(kind);
        if (variant)
            return variant.absent === "undefined" || variant.absent === "both";
        return false;
    }

    /**
     * The body's statements, then its end: running off it returns undefined,
     * which only a result that can hold undefined admits. C++ makes a
     * coroutine of a body that says `co_`, so that an async function's or a
     * generator's ends in a `co_return` on every path: one that only throws
     * would throw at its call.
     */
    private bodyStatements(fn: IrFunction, scope: Scope): string[] {
        const statements = this.block(fn.body, scope);
        const prologue: string[] = [];
        // Allocate real thread-local sites only after spelling succeeds. Engine
        // operands may be spelled twice, rewinding speculative cache allocations.
        for (const name of scope.selectorReads?.values() ?? [])
            prologue.push(
                `[[maybe_unused]] auto& ${name} = ${this.cache("PropertyCache")};`,
            );
        for (const [definition, name] of scope.dispatchers ?? [])
            prologue.push(`const auto ${name} = ${definition};`);
        const lines = prologue.length
            ? prologue.concat(statements)
            : statements;
        const unreached = scope.generator
            ? ["co_return;"]
            : scope.async
              ? [
                    `co_return bbl::js::Promise<${this.heldType(scope.result)}>();`,
                ]
              : [];
        if (!mayFallThrough(fn.body))
            return this.reachedStatements(fn.body).at(-1)?.kind === "return"
                ? lines
                : [...lines, ...unreached];
        const exit = scope.async ? "co_return" : "return";
        const end = scope.generator
            ? ["co_return;"]
            : scope.result === "void"
              ? unreached
              : optionalOf(scope.result)?.absent === "undefined"
                ? [`${exit} std::nullopt;`]
                : !scope.stackResult && this.holdsUndefined(scope.result)
                  ? [
                        `${exit} ${this.undefinedAs(scope.result, fn.declaration)};`,
                    ]
                  : [
                        'throw bbl::ir::Unsupported("A function whose result is unboxed returned undefined.");',
                        ...unreached,
                    ];
        return [...lines, ...end];
    }

    /**
     * A stateless function of numbers that builds a string (a Map key
     * spelled from coordinates) answers repeated arguments from its recent
     * results (`bbl::js::RecentStrings`): a string is a value, so reuse is
     * unobservable. Another function's body is `body`.
     */
    private recentStrings(fn: IrFunction, body: string[]): string[] {
        const remembered =
            held(this.resultRepresentation(fn)) === "string" &&
            fn.parameters.length > 0 &&
            fn.parameters.every(
                (parameter) =>
                    !parameter.rest &&
                    !parameter.initializer &&
                    !this.celled(parameter.local) &&
                    this.localHeld(parameter.local) === "number",
            ) &&
            this.cellCaptures(fn).length === 0 &&
            !this.withSelf.has(fn) &&
            statelessFunction(fn);
        if (!remembered) return body;
        const memo = this.temporary();
        return [
            `static thread_local bbl::js::RecentStrings<${fn.parameters.length}> ${memo};`,
            `return ${memo}.remember({${fn.parameters.map((parameter) => this.parameterName(parameter)).join(", ")}}, [&]() -> std::string {`,
            ...indent(body),
            "});",
        ];
    }

    private functionDefinition(fn: IrFunction): string[] {
        const result = held(this.resultRepresentation(fn));
        // An async function's returns settle its coroutine's promise.
        const scope = this.enteredScope(
            fn,
            fn.async && !fn.generator ? this.settledHeld(fn) : result,
        );
        if (fn.generator && this.storage.reachable(fn))
            return this.generatorDefinition(fn, scope);
        // A body returning its struct by value, and the function allocating
        // it for the calls and values that hold a reference.
        if (this.stackStructs.functions.has(fn))
            return [
                `${this.stackResultHead(fn)} {`,
                ...indent(
                    this.functionBody(fn, { ...scope, stackResult: true }),
                ),
                "}",
                "",
                `${this.functionHead(fn)} {`,
                `${indentUnit}return bbl::js::make_ref<${this.stackStructType(result)}>(${this.stackResultName(fn)}(${this.inputNames(fn).join(", ")}));`,
                "}",
                "",
            ];
        if (!fn.async || !this.storage.reachable(fn))
            return [
                `${this.functionHead(fn)} {`,
                ...indent(this.recentStrings(fn, this.functionBody(fn, scope))),
                "}",
                "",
                ...(this.boundDefaults(fn)
                    ? this.defaultsOverload(fn, scope)
                    : []),
            ];
        // An async function: a coroutine settling its promise, which the
        // function returns as an object; one each `await` of whose call
        // reads its native promise (`IrStorage.settled`) has no object.
        // The coroutine takes its receiver by value: it outlives the
        // call's argument.
        if (result !== "value" && !this.storage.settled(fn))
            refuse(
                fn.declaration,
                `An async function's result is held as ${formatHeld(result)}, not as its promise.`,
            );
        const coroutine = `${this.functionNames.get(fn)!}_async`;
        const inputs = this.inputNames(fn);
        return [
            `${this.coroutineHead(fn)} {`,
            ...indent(this.functionBody(fn, scope)),
            "}",
            "",
            ...(this.storage.settled(fn)
                ? []
                : [
                      `${this.functionHead(fn)} {`,
                      `${indentUnit}return bbl::ir::promise_object(${coroutine}(${inputs.map(movedInput).join(", ")}));`,
                      "}",
                      "",
                  ]),
        ];
    }

    /**
     * A generator function: its call binds the parameters (their defaults
     * run then) and returns the object of a coroutine (`js::Iterator`, the
     * shared generator frame), which runs the body at its first `next()`.
     * The coroutine takes its inputs by value: it outlives the call.
     */
    private generatorDefinition(fn: IrFunction, scope: Scope): string[] {
        if (scope.result !== "value")
            refuse(
                fn.declaration,
                `A generator function's result is held as ${formatHeld(scope.result)}, not as its generator object.`,
            );
        const coroutine = `${this.functionNames.get(fn)!}_generator`;
        // A parameter the prologue binds is passed bound: a local or its cell.
        const bound = (parameter: IrParameter) =>
            parameter.initializer !== undefined || this.celled(parameter.local);
        const inputs = [
            ...this.cellCaptures(fn).map((local) => this.localName(local)),
            ...(this.withSelf.has(fn) ? ["self"] : []),
            ...fn.parameters.map((parameter) =>
                bound(parameter)
                    ? this.localName(parameter.local)
                    : this.parameterName(parameter),
            ),
        ];
        const parameters = [
            ...this.cellCaptures(fn).map(
                (local) =>
                    `[[maybe_unused]] ${this.cellType(local)} ${this.localName(local)}`,
            ),
            ...this.selfParameter(fn),
            ...fn.parameters.map((parameter) => {
                const local = parameter.local;
                if (!bound(parameter))
                    return `[[maybe_unused]] ${this.parameterType(parameter)} ${this.parameterName(parameter)}`;
                const type = this.celled(local)
                    ? this.cellType(local)
                    : this.heldType(this.localHeld(local));
                return `[[maybe_unused]] ${type} ${this.localName(local)}`;
            }),
        ];
        const iteratorType = fn.async
            ? "bbl::js::AsyncIterator<bbl::ir::Value>"
            : "bbl::js::Iterator<bbl::ir::Value>";
        const maker = fn.async
            ? "bbl::ir::make_async_generator"
            : "bbl::ir::make_generator";
        return [
            `${iteratorType} ${coroutine}(${parameters.join(", ")}) {`,
            ...indent(this.bodyStatements(fn, scope)),
            "}",
            "",
            `${this.functionHead(fn)} {`,
            ...indent([
                ...this.parameterPrologue(fn, scope),
                `return ${maker}(${coroutine}(${inputs.map(movedInput).join(", ")}));`,
            ]),
            "}",
            "",
        ];
    }

    /** Statements clearing every non-lazy thread-local global on realm teardown. */
    private globalResets(): string[] {
        const resets: string[] = [];
        for (const local of this.globals)
            if (!this.lazyGlobal(local) && !this.constants.has(local))
                resets.push(`${this.localName(local)} = {};`);
        if (this.engineProgram?.facts.engineLocal)
            resets.push(`${STORED_ENGINE_HANDLE_CPP} = {};`);
        return resets;
    }

    /**
     * Wraps an already-emitted entry body with its realm-exit reset
     * registration: `resets`, by default a single unit's globals and inline
     * caches.
     */
    private wrapEntry(
        body: readonly string[],
        resets: readonly string[] = [
            ...this.globalResets(),
            ...(this.caches.length > 0
                ? [`${siteCachesName("main.cpp")}::reset();`]
                : []),
        ],
    ): string[] {
        const entry = this.program.entry;
        const setup =
            resets.length > 0
                ? [`bbl::ir::on_realm_exit([] { ${resets.join(" ")} });`]
                : [];
        if (
            [...(this.engineProgram?.facts.engineLocals ?? [])].some((local) =>
                this.outlivesCreation(local),
            )
        )
            setup.push(
                `const auto engine_release = bbl::js::finally([]() noexcept { ${STORED_ENGINE_HANDLE_CPP} = {}; });`,
            );
        return [
            entry.async
                ? "bbl::js::Promise<bbl::ir::Value> entry() {"
                : "void entry() {",
            ...indent([...setup, ...body]),
            "}",
            "",
        ];
    }

    /** The entry; a module awaiting at its top level is a coroutine. */
    private entryDefinition(): string[] {
        const entry = this.program.entry;
        const scope = this.enteredScope(entry, entry.async ? "value" : "void");
        return this.wrapEntry(this.functionBody(entry, scope));
    }

    /** Record that an IR `await` at `node` was emitted inside all active tracking scopes. */
    private recordAwait(node: ts.Node): void {
        for (let i = 0; i < this.awaitStack.length; i++) {
            if (this.awaitStack[i] === undefined) this.awaitStack[i] = node;
        }
    }

    /** Run `fn` and capture the first IR `await` source node emitted during its execution, if any. */
    private trackAwait<T>(fn: () => T): {
        readonly value: T;
        readonly awaitNode: ts.Node | undefined;
    } {
        this.awaitStack.push(undefined);
        try {
            const value = fn();
            const awaitNode = this.awaitStack.pop();
            return { value, awaitNode };
        } catch (error) {
            this.awaitStack.pop();
            throw error;
        }
    }

    /**
     * An expression made of statements: an immediately invoked lambda. A
     * coroutine cannot suspend inside it, so an `await` in `body` refuses.
     */
    private immediate(
        type: string | undefined,
        body: string,
        bodyAwait: ts.Node | undefined,
        parameter: {
            readonly declaration: string;
            readonly argument: string;
        } = {
            declaration: "",
            argument: "",
        },
    ): string {
        if (bodyAwait !== undefined)
            refuse(
                bodyAwait,
                "An await inside an expression spelled as a lambda (a sequence of operands with effects, a compound assignment, `&&`/`||`/`??` past its first operand, an optional chain, an object literal with members, an array spread, a construction) is not spelled yet.",
            );
        return `[&](${parameter.declaration})${type ? ` -> ${type}` : ""} { ${body} }(${parameter.argument})`;
    }

    // ── statements ────────────────────────────────────────────────────

    /**
     * A block's statements (`blockStatements`), its C++ block's extent
     * tracked: the engine's local, declared in it, is out of C++ scope once
     * it ends (`engineReference`).
     */
    private block(block: IrBlock, scope: Scope): string[] {
        this.openBlocks.push(block);
        const checked = this.checkedBindings.size;
        try {
            return this.blockStatements(block, scope);
        } finally {
            this.openBlocks.pop();
            if (this.engineBlock === block) this.engineBlock = "closed";
            this.forgetCheckedBindings(checked);
        }
    }

    /** Forgets the checked bindings that joined after the first `count`: their C++ scope ended. */
    private forgetCheckedBindings(count: number): void {
        const joined = [...this.checkedBindings.keys()].slice(count);
        for (const local of joined) this.checkedBindings.delete(local);
    }

    /**
     * Whether a function may keep the reference a read of a global's
     * binding gives: a constant held as a number, a boolean, a string or
     * a native array, whose reads no emission moves out of the statement
     * that spells them.
     */
    private checkedConstant(local: IrLocal): boolean {
        if (
            !this.globals.has(local) ||
            this.statics.has(local) ||
            local.reassigned ||
            this.isEngineLocal(local) ||
            this.engineProgram?.facts.surfaceCanvases.has(local)
        )
            return false;
        const kind = this.localHeld(local);
        return (
            kind === "number" ||
            kind === "boolean" ||
            kind === "string" ||
            typedOf(kind) !== undefined ||
            elementsOf(kind) !== undefined
        );
    }

    /**
     * The checked constant (`checkedConstant`) whose read is the first
     * thing running a statement does that a program can observe: before
     * it, the statement reads only its function's own locals and the
     * constants every unit reads, and computes numbers from them.
     */
    private leadingBinding(
        statement: IrStatement,
        fn: IrFunction,
    ): IrLocal | undefined {
        const scalar = (value: IrExpression): boolean => {
            const kind = this.heldOf(value);
            return kind === "number" || kind === "boolean";
        };
        const plain = (local: IrLocal): boolean =>
            this.constants.has(local) ||
            (local.function === fn &&
                !local.captured &&
                !this.globals.has(local) &&
                !this.isEngineLocal(local));
        // The constant an expression reads first, "none" where it runs
        // nothing a program observes, undefined where something else is first.
        const first = (value: IrExpression): IrLocal | "none" | undefined => {
            switch (value.kind) {
                case "constant":
                    return "none";
                case "view":
                    return first(value.value);
                case "local":
                    return this.checkedConstant(value.local)
                        ? value.local
                        : plain(value.local)
                          ? "none"
                          : undefined;
                case "unary": {
                    if (
                        value.operator === "typeof" ||
                        value.operator === "void"
                    )
                        return undefined;
                    const operand = first(value.operand);
                    return operand === "none" && !scalar(value.operand)
                        ? undefined
                        : operand;
                }
                case "binary": {
                    if (
                        value.operator === "in" ||
                        value.operator === "instanceof"
                    )
                        return undefined;
                    const left = first(value.left);
                    if (left !== "none") return left;
                    const right = first(value.right);
                    if (right !== "none") return right;
                    return scalar(value.left) && scalar(value.right)
                        ? "none"
                        : undefined;
                }
                case "logical": {
                    const left = first(value.left);
                    return left === "none" ? undefined : left;
                }
                case "conditional": {
                    const test = first(value.test);
                    return test === "none" ? undefined : test;
                }
                case "property": {
                    if (value.optional) return undefined;
                    const object = first(value.object);
                    return object === "none" ? undefined : object;
                }
                case "element": {
                    if (value.optional) return undefined;
                    const object = first(value.object);
                    if (object !== "none") return object;
                    const index = first(value.index);
                    return index === "none" ? undefined : index;
                }
                case "call": {
                    const callee = value.callee;
                    if (value.optional) return undefined;
                    if (callee.kind === "intrinsic") {
                        // A method reads its receiver, which may throw,
                        // before its arguments.
                        if (callee.receiver !== undefined) {
                            const receiver = first(callee.receiver);
                            return receiver === "none" ? undefined : receiver;
                        }
                    } else if (
                        callee.kind !== "function" ||
                        callee.receiver !== undefined
                    )
                        return undefined;
                    for (const argument of value.arguments) {
                        if (argument.spread) return undefined;
                        const given = first(argument.value);
                        if (given !== "none") return given;
                    }
                    return callee.kind === "intrinsic" &&
                        callee.name.startsWith("Math.") &&
                        callee.name !== "Math.random" &&
                        value.arguments.every((argument) =>
                            scalar(argument.value),
                        )
                        ? "none"
                        : undefined;
                }
                case "assign": {
                    const target = value.target;
                    if (
                        value.operator === "&&" ||
                        value.operator === "||" ||
                        value.operator === "??"
                    )
                        return undefined;
                    // An element store checks its object and key, and a
                    // compound one reads the element, before the value.
                    if (target.kind === "element") {
                        const object = first(target.object);
                        if (object !== "none") return object;
                        const index = first(target.index);
                        return index === "none" ? undefined : index;
                    }
                    if (target.kind !== "local" || !plain(target.local))
                        return undefined;
                    const stored = first(value.value);
                    return stored === "none" ? undefined : stored;
                }
                default:
                    return undefined;
            }
        };
        const lead = (value: IrExpression | undefined): IrLocal | undefined => {
            const read = value && first(value);
            return read === "none" ? undefined : read;
        };
        switch (statement.kind) {
            case "expression":
                return lead(statement.value);
            case "declare":
                return this.constants.has(statement.local) ||
                    this.storage.calledOnly(statement.local)
                    ? undefined
                    : lead(statement.initializer);
            case "return":
                return lead(statement.value);
            case "if":
                return lead(statement.test);
            case "loop":
                return statement.testAfter ? undefined : lead(statement.test);
            default:
                return undefined;
        }
    }

    /**
     * The statements that read a checked constant first
     * (`leadingBinding`), each with it: the first such statement of each
     * constant the statements from it on read again, in a function that
     * runs to its end in one go. The read is spelled once, ahead of the
     * statement, where JavaScript makes it; the reads after it, in the
     * statement's C++ scope, name its reference (`checkedBinding`), with
     * no check of a binding its first read found initialized.
     */
    private leadingBindings(
        statements: readonly IrStatement[],
        scope: Scope,
    ): ReadonlyMap<IrStatement, IrLocal> {
        const leading = new Map<IrStatement, IrLocal>();
        const fn = scope.function;
        if (
            scope.selecting ||
            fn.async ||
            fn.generator ||
            fn === this.program.entry ||
            this.program.startup.includes(fn)
        )
            return leading;
        const found = new Set<IrLocal>();
        statements.forEach((statement, index) => {
            const local = this.leadingBinding(statement, fn);
            if (!local || found.has(local)) return;
            let reads = 0;
            walker((expression) => {
                if (expression.kind === "local" && expression.local === local)
                    reads++;
            }).block({ statements: statements.slice(index) });
            if (reads < 2) return;
            found.add(local);
            leading.set(statement, local);
        });
        return leading;
    }

    /** The read of `local` ahead of the statement it leads (`leadingBindings`), none where the scope read it already. */
    private checkedBinding(local: IrLocal, scope: Scope): string[] {
        if (this.checkedBindings.has(local)) return [];
        const name = this.temporary();
        this.checkedBindings.set(local, { name, function: scope.function });
        return [
            `[[maybe_unused]] auto& ${name} = ${this.localName(local)}.ref(${stringLiteral(local.name)});`,
        ];
    }

    /**
     * Emits a straight-line sequence of statements, applying pure `PropertyCache`
     * CSE across maximal side-effect-free runs of statements.
     */
    private spellStraightLine(
        statements: readonly IrStatement[],
        scope: Scope,
        ownScope: boolean,
    ): string[] {
        // The statements' C++ scope is the block's own: a reference one
        // declares serves those after it (`leadingBindings`).
        const leading = ownScope
            ? this.leadingBindings(statements, scope)
            : undefined;
        const emitSingle = (statement: IrStatement, s: Scope): string[] =>
            refusalUnit(
                statementUnit(statement),
                () => {
                    const local = s.selecting
                        ? undefined
                        : leading?.get(statement);
                    if (!local) return this.statement(statement, s);
                    const checked = this.checkedBindings.size;
                    try {
                        return [
                            ...this.checkedBinding(local, s),
                            ...this.statement(statement, s),
                        ];
                    } catch (error) {
                        // A refused statement spells nothing.
                        this.forgetCheckedBindings(checked);
                        throw error;
                    }
                },
                () => [],
            );
        if (statements.length === 0 || scope.selectorValues)
            return statements.flatMap((s) => emitSingle(s, scope));

        interface StmtCseInfo {
            readonly pure: boolean;
            readonly declaredLocal?: IrLocal;
            readonly mutatedLocals: ReadonlySet<IrLocal>;
            readonly reads: readonly {
                readonly key: string;
                readonly root: IrLocal;
                readonly unconditional: boolean;
            }[];
        }

        const isPrimitiveHeld = (h: Held): boolean =>
            h === "number" ||
            h === "string" ||
            h === "boolean" ||
            h === "bigint";
        const isPrimitiveOrOptionalHeld = (h: Held): boolean => {
            if (isPrimitiveHeld(h)) return true;
            const opt = optionalOf(h);
            return opt !== undefined && isPrimitiveHeld(opt.value);
        };

        const analyzeStmt = (stmt: IrStatement): StmtCseInfo => {
            if (
                stmt.kind !== "declare" &&
                stmt.kind !== "expression" &&
                stmt.kind !== "return"
            )
                return { pure: false, mutatedLocals: new Set(), reads: [] };
            const mutatedLocals = new Set<IrLocal>();
            const reads: {
                readonly key: string;
                readonly root: IrLocal;
                readonly unconditional: boolean;
            }[] = [];
            const walk = (
                expr: IrExpression,
                unconditional: boolean,
            ): boolean => {
                const e = unview(expr);
                switch (e.kind) {
                    case "constant":
                    case "local":
                    case "this":
                    case "closure":
                        return true;
                    case "property": {
                        if (
                            !this.isPureSelectorProperty(e.name) ||
                            this.isHostOrEngineReceiver(e.object)
                        )
                            return false;
                        if (!walk(e.object, unconditional)) return false;
                        if (!e.optional) {
                            const info = directSelectorReadInfo(e);
                            if (
                                info &&
                                !this.celled(info.root) &&
                                info.receivers.every(
                                    (r) => !this.isHostOrEngineReceiver(r),
                                )
                            )
                                reads.push({
                                    key: info.key,
                                    root: info.root,
                                    unconditional,
                                });
                        }
                        return true;
                    }
                    case "element": {
                        const objHeld = this.heldOf(e.object);
                        const idxHeld = this.heldOf(e.index);
                        return (
                            (elementsOf(objHeld) !== undefined ||
                                typedOf(objHeld) !== undefined ||
                                dictionaryOf(objHeld) !== undefined) &&
                            (idxHeld === "number" || idxHeld === "string") &&
                            walk(e.object, unconditional) &&
                            walk(e.index, unconditional)
                        );
                    }
                    case "binary":
                        return (
                            (e.operator === "===" ||
                                e.operator === "!==" ||
                                (e.operator !== "instanceof" &&
                                    e.operator !== "in" &&
                                    isPrimitiveOrOptionalHeld(
                                        this.heldOf(e.left),
                                    ) &&
                                    isPrimitiveOrOptionalHeld(
                                        this.heldOf(e.right),
                                    ))) &&
                            walk(e.left, unconditional) &&
                            walk(e.right, unconditional)
                        );
                    case "unary":
                        return (
                            (e.operator === "!" ||
                                e.operator === "typeof" ||
                                e.operator === "void" ||
                                isPrimitiveOrOptionalHeld(
                                    this.heldOf(e.operand),
                                )) &&
                            walk(e.operand, unconditional)
                        );
                    case "logical":
                        return (
                            walk(e.left, unconditional) && walk(e.right, false)
                        );
                    case "conditional":
                        return (
                            walk(e.test, unconditional) &&
                            walk(e.then, false) &&
                            walk(e.otherwise, false)
                        );
                    case "optional-chain":
                        return walk(e.value, false);
                    case "template":
                        return e.values.every(
                            (v) =>
                                isPrimitiveOrOptionalHeld(this.heldOf(v)) &&
                                walk(v, unconditional),
                        );
                    case "array":
                        return e.elements.every(
                            (el) =>
                                !el ||
                                (!el.spread && walk(el.value, unconditional)),
                        );
                    case "object":
                        return e.fields.every((v) => walk(v, unconditional));
                    case "object-members":
                        return e.members.every(
                            (m) =>
                                m.kind === "field" &&
                                walk(m.value, unconditional),
                        );
                    case "assign":
                        if (
                            e.target.kind === "local" &&
                            !this.celled(e.target.local) &&
                            (e.operator === undefined ||
                                (isPrimitiveHeld(this.heldOf(e.target.local)) &&
                                    isPrimitiveHeld(this.heldOf(e.value))))
                        ) {
                            mutatedLocals.add(e.target.local);
                            const rhsUnconditional =
                                unconditional &&
                                e.operator !== "&&" &&
                                e.operator !== "||" &&
                                e.operator !== "??";
                            return walk(e.value, rhsUnconditional);
                        }
                        return false;
                    case "update":
                        if (
                            e.target.kind === "local" &&
                            !this.celled(e.target.local) &&
                            isPrimitiveOrOptionalHeld(
                                this.heldOf(e.target.local),
                            )
                        ) {
                            mutatedLocals.add(e.target.local);
                            return true;
                        }
                        return false;
                    default:
                        return false;
                }
            };
            const ok =
                stmt.kind === "declare"
                    ? !stmt.initializer || walk(stmt.initializer, true)
                    : stmt.kind === "expression"
                      ? walk(stmt.value, true)
                      : !stmt.value || walk(stmt.value, true);
            if (!ok)
                return { pure: false, mutatedLocals: new Set(), reads: [] };
            return {
                pure: true,
                ...(stmt.kind === "declare"
                    ? { declaredLocal: stmt.local }
                    : {}),
                mutatedLocals,
                reads,
            };
        };

        const infos = statements.map(analyzeStmt);
        const out: string[] = [];
        let segStart = -1;
        let segRoots = new Set<IrLocal>();

        const flushSegment = (endExclusive: number): void => {
            if (segStart < 0 || segStart >= endExclusive) {
                segStart = -1;
                segRoots = new Set();
                return;
            }
            const excludedRoots = new Set<IrLocal>();
            for (let k = segStart; k < endExclusive; k++) {
                const info = infos[k]!;
                if (info.declaredLocal) excludedRoots.add(info.declaredLocal);
                for (const m of info.mutatedLocals) excludedRoots.add(m);
            }
            const counts = new Map<
                string,
                { count: number; unconditional: boolean }
            >();
            for (let k = segStart; k < endExclusive; k++) {
                for (const r of infos[k]!.reads) {
                    if (excludedRoots.has(r.root)) continue;
                    const prev = counts.get(r.key);
                    if (prev) {
                        prev.count++;
                        if (r.unconditional) prev.unconditional = true;
                    } else {
                        counts.set(r.key, {
                            count: 1,
                            unconditional: r.unconditional,
                        });
                    }
                }
            }
            const allowedKeys = new Set<string>();
            for (const [key, stat] of counts)
                if (stat.count >= 2 && stat.unconditional) allowedKeys.add(key);

            if (allowedKeys.size === 0) {
                for (let k = segStart; k < endExclusive; k++)
                    out.push(...emitSingle(statements[k]!, scope));
            } else {
                const selectorValues: SelectorValueCache = {
                    entries: new Map(),
                    localIndex: false,
                    allowedKeys,
                };
                scope.selectorReads ??= new Map();
                scope.dispatchers ??= new Map();
                const cseScope: Scope = {
                    ...scope,
                    selectorValues,
                    selecting: true,
                };
                const body: string[] = [];
                for (let k = segStart; k < endExclusive; k++)
                    body.push(...emitSingle(statements[k]!, cseScope));
                if (selectorValues.entries.size > 0)
                    out.push(
                        ...this.selectorValuePrologue(selectorValues.entries),
                    );
                out.push(...body);
            }
            segStart = -1;
            segRoots = new Set();
        };

        const lastReadIndex = new Map<IrLocal, number>();
        for (let i = 0; i < infos.length; i++) {
            const info = infos[i]!;
            if (!info.pure) continue;
            for (const r of info.reads) lastReadIndex.set(r.root, i);
        }

        for (let i = 0; i < statements.length; i++) {
            const info = infos[i]!;
            if (!info.pure) {
                flushSegment(i);
                out.push(...emitSingle(statements[i]!, scope));
                continue;
            }
            if (
                segStart >= 0 &&
                [...info.mutatedLocals].some((m) => segRoots.has(m))
            )
                flushSegment(i);
            if (segStart < 0) segStart = i;
            for (const r of info.reads) segRoots.add(r.root);
            const declaredUsedLater =
                info.declaredLocal !== undefined &&
                (lastReadIndex.get(info.declaredLocal) ?? -1) > i;
            if (
                declaredUsedLater ||
                info.mutatedLocals.size > 0 ||
                statements[i]!.kind === "return"
            )
                flushSegment(i + 1);
        }
        flushSegment(statements.length);
        return out;
    }

    /**
     * Emits an `if / else if / else` statement chain, hoisting repeated pure
     * `PropertyCache` reads across branch tests into a scoped lazy cache block.
     */
    private ifStatement(
        statement: IrStatement & { kind: "if" },
        scope: Scope,
    ): string[] {
        const branches: { test: IrExpression; then: IrBlock }[] = [];
        let tail: IrBlock | undefined;
        let current: IrStatement & { kind: "if" } = statement;
        for (;;) {
            branches.push({ test: current.test, then: current.then });
            if (
                current.otherwise &&
                current.otherwise.statements.length === 1 &&
                current.otherwise.statements[0]!.kind === "if"
            ) {
                current = current.otherwise.statements[0]!;
                continue;
            }
            tail = current.otherwise;
            break;
        }
        let selectorValues: SelectorValueCache | undefined;
        if (branches.length >= 2 && this.canHoistSelectorValues(branches)) {
            const counts = new Map<string, number>();
            const countReads = (expr: IrExpression): void => {
                const e = unview(expr);
                switch (e.kind) {
                    case "property": {
                        countReads(e.object);
                        if (
                            !e.optional &&
                            this.isPureSelectorProperty(e.name)
                        ) {
                            const info = directSelectorReadInfo(e);
                            if (
                                info &&
                                info.receivers.every(
                                    (r) => !this.isHostOrEngineReceiver(r),
                                )
                            )
                                counts.set(
                                    info.key,
                                    (counts.get(info.key) ?? 0) + 1,
                                );
                        }
                        return;
                    }
                    case "optional-chain":
                        countReads(e.value);
                        return;
                    case "logical":
                    case "binary":
                        countReads(e.left);
                        countReads(e.right);
                        return;
                    case "unary":
                        countReads(e.operand);
                        return;
                }
            };
            for (const branch of branches) countReads(branch.test);
            const allowedKeys = new Set<string>();
            for (const [key, count] of counts)
                if (count >= 2) allowedKeys.add(key);
            if (allowedKeys.size > 0)
                selectorValues = {
                    entries: new Map(),
                    localIndex: false,
                    allowedKeys,
                };
        }
        if (selectorValues) {
            scope.selectorReads ??= new Map();
            scope.dispatchers ??= new Map();
        }
        const testScope: Scope = selectorValues
            ? { ...scope, selectorValues, selecting: true }
            : scope;
        const tests = branches.map((b) => this.test(b.test, testScope));
        const lines: string[] = [];
        for (let i = 0; i < branches.length; i++) {
            const head =
                i === 0
                    ? `if (${tests[i]!.cpp}) {`
                    : `} else if (${tests[i]!.cpp}) {`;
            lines.push(head, ...indent(this.block(branches[i]!.then, scope)));
        }
        if (tail) lines.push("} else {", ...indent(this.block(tail, scope)));
        lines.push("}");
        if (selectorValues && selectorValues.entries.size > 0)
            return this.braced([
                ...this.selectorValuePrologue(selectorValues.entries),
                ...lines,
            ]);
        return lines;
    }

    /** The creations of the cells of the locals `block` declares that `admits` admits. */
    private declaredCells(
        block: IrBlock,
        admits: (local: IrLocal) => boolean = () => true,
    ): string[] {
        return block.statements.flatMap((statement) =>
            statement.kind === "declare" &&
            this.celled(statement.local) &&
            admits(statement.local)
                ? [this.declaration(statement.local, undefined)]
                : [],
        );
    }

    /**
     * A block's statements, the cells of the captured locals it declares
     * created first: a closure may name a binding its block declares later,
     * or its own (a recursive arrow), and a loop body's are fresh each turn.
     */
    private blockStatements(block: IrBlock, scope: Scope): string[] {
        const cells = this.declaredCells(
            block,
            (local) => !this.clauseShared.has(local),
        );
        // What follows spells a block's statements in continuations.
        const spelled = (statements: readonly IrStatement[]): string[] =>
            this.spellStraightLine(statements, scope, false);
        const whole = (): string[] => [
            ...cells,
            ...this.spellStraightLine(
                this.reachedStatements(block),
                scope,
                true,
            ),
        ];
        const start = block.statements.findIndex(isEngineStartStatement);
        const engineLocal = this.engineProgram?.facts.engineLocal;
        // A realm application awaits its engine's start instead.
        if (!engineLocal || this.engineProgram?.facts.realm) return whole();
        if (start < 0) {
            const tried = this.startingTry(block, scope);
            if (!tried) return whole();
            // The entry's last statement, a `try` whose block runs
            // `startEngine` at its top level: its finalizer a guard, run
            // where the continuation ends, or where a throw leaves first.
            const { statement, at } = tried;
            const body = statement.body.statements;
            const guard = this.temporary();
            const completion = this.temporary();
            const bodyCells = this.declaredCells(statement.body);
            return [
                ...cells,
                ...spelled(block.statements.slice(0, -1)),
                `auto ${guard} = bbl::js::finally([&]() {`,
                ...indent(this.block(statement.finalizer!, scope)),
                "});",
                ...bodyCells,
                ...spelled(body.slice(0, at)),
                startContinuationHead(
                    this.engineReference(engineLocal, scope),
                    "[&]",
                ),
                ...indent([
                    `auto ${completion} = bbl::js::finally([&]() { ${guard}.run(); });`,
                    ...spelled(body.slice(at + 1)),
                ]),
                "});",
                ...spelled([body[at]!]),
            ];
        }
        // `startEngine` runs the frame loop: what follows it runs after the
        // first frame, registered before it (`startContinuationHead`). What
        // follows an enclosing block would run after the loop ends.
        if (block !== scope.function.body)
            refuse(
                block.statements[start]!.kind === "expression"
                    ? block.statements[start].value.node
                    : scope.function.declaration,
                "A startEngine inside a nested block is not spelled yet.",
            );
        // A frame yield before the loop exists is no wait: that frame's work
        // is done before the statement after it runs. After it, each one
        // cuts the continuation: the rest runs at the next frame's drain.
        const before = block.statements
            .slice(0, start)
            .filter((statement) => !isFrameYieldStatement(statement));
        const segments: IrStatement[][] = [[]];
        for (const statement of block.statements.slice(start + 1))
            if (isFrameYieldStatement(statement)) segments.push([]);
            else segments.at(-1)!.push(statement);
        // A continuation's locals end with it, before the next one runs.
        segments.slice(0, -1).forEach((segment, index) => {
            const later = segments.slice(index + 1).flat();
            for (const statement of segment)
                if (
                    statement.kind === "declare" &&
                    (statement.local.captured ||
                        later.some((each) => readsLocal(each, statement.local)))
                )
                    refuse(
                        statement.local.declaration,
                        "A local declared after startEngine and read past the next frame yield is not spelled yet.",
                    );
        });
        const continuation = (index: number): string[] =>
            index === segments.length ||
            (index === segments.length - 1 && segments[index]!.length === 0)
                ? []
                : [
                      startContinuationHead(
                          this.engineReference(engineLocal, scope),
                          "[&]",
                      ),
                      ...indent([
                          ...spelled(segments[index]!),
                          ...continuation(index + 1),
                      ]),
                      "});",
                  ];
        return [
            ...cells,
            ...spelled(before),
            ...continuation(0),
            ...spelled([block.statements[start]!]),
        ];
    }

    /**
     * An entry body whose last statement is a `try` with a finalizer and no
     * handler, its block running `startEngine` at its top level, nothing
     * after it yielding a frame, no `return` leaving it (a top-level `try`
     * no `break` or `continue` leaves): the statement and where its block
     * starts the engine; undefined for another block.
     */
    private startingTry(
        block: IrBlock,
        scope: Scope,
    ):
        | {
              readonly statement: IrStatement & { kind: "try" };
              readonly at: number;
          }
        | undefined {
        const index = block.statements.findIndex(
            (each) =>
                each.kind === "try" &&
                each.body.statements.some(isEngineStartStatement),
        );
        const statement = block.statements[index];
        if (
            block !== scope.function.body ||
            index !== block.statements.length - 1 ||
            statement?.kind !== "try" ||
            !statement.finalizer ||
            statement.handler
        )
            return undefined;
        const body = statement.body.statements;
        const at = body.findIndex(isEngineStartStatement);
        let returns = false;
        for (const each of [statement.body, statement.finalizer])
            walker(
                () => undefined,
                (inner) => {
                    if (inner.kind === "return") returns = true;
                },
            ).block(each);
        if (returns || body.slice(at + 1).some(isFrameYieldStatement))
            return refuse(
                body[at]!.kind === "expression"
                    ? body[at].value.node
                    : scope.function.declaration,
                "A startEngine inside a try whose block or finalizer returns, or yields a frame after it, is not spelled yet.",
            );
        return { statement, at };
    }

    private braced(lines: readonly string[]): string[] {
        return ["{", ...indent(lines), "}"];
    }

    private statement(statement: IrStatement, scope: Scope): string[] {
        // One the entry's own body places (`block`) is spelled there.
        if (statement.kind === "expression" && isFrameYieldStatement(statement))
            return refuse(
                statement.value.node,
                "A frame yield other than in the body that runs startEngine, at its top level, is not spelled yet.",
            );
        switch (statement.kind) {
            case "expression": {
                const store = this.engineStore(statement.value, scope);
                if (store !== undefined) return [store];
                // A frozen particle system's column the run writes.
                const value = statement.value;
                const column =
                    value.kind === "assign" &&
                    value.target.kind === "element" &&
                    this.engineProgram
                        ? this.engine(value.node, scope).particleColumnWrite(
                              value,
                              () => this.engineOperand(value.value, scope),
                          )
                        : undefined;
                if (column !== undefined) return [column];
                const component = this.engineVectorComponentStore(
                    statement.value,
                    scope,
                );
                if (component) return [...component];
                const set = this.engineVectorSet(statement.value, scope);
                if (set) return [...set];
                const method = this.engineMethodCall(statement.value, scope);
                if (method) return [method];
                if (statement.value.kind === "yield")
                    return this.yieldStatement(statement.value, scope);
                const appended = this.stringAppend(statement.value, scope);
                if (appended) return [appended];
                const assigned = this.assignmentStatement(
                    statement.value,
                    scope,
                );
                if (assigned !== undefined) return [...assigned];
                const updated = this.updateStatement(statement.value, scope);
                if (updated !== undefined) return [...updated];
                // Its value is discarded: spelled as it is naturally held.
                const discarded = this.unconverted(statement.value, scope);
                return [
                    `${this.convertSpelled(discarded, "void", statement.value.node)};`,
                ];
            }
            case "declare": {
                const local = statement.local;
                // A struct on the stack, which the local's reads reach
                // through its address, as they reach a referenced one.
                if (
                    statement.initializer &&
                    this.stackStructs.locals.has(local)
                ) {
                    const name = this.localName(local);
                    const struct = this.stackStruct(
                        statement.initializer,
                        scope,
                    );
                    return [
                        `[[maybe_unused]] ${this.spelledType(struct)} ${name}_struct = ${struct.cpp};`,
                        `[[maybe_unused]] ${this.spelledType(struct)}* const ${name} = &${name}_struct;`,
                    ];
                }
                if (
                    !local.reassigned &&
                    statement.initializer &&
                    this.nonDynamicEngineHandleObject(statement.initializer)
                ) {
                    this.probeHandleLocals.add(local);
                }
                // A closure every read calls directly holds no value, nor a
                // static method's no read takes, whose promise no value
                // holds (`IrStorage.settled`).
                if (this.storage.calledOnly(local)) return [];
                // A constant every unit reads by value has nothing to run.
                if (this.constants.has(local)) return [];
                if (
                    statement.initializer?.kind === "closure" &&
                    this.storage.settled(statement.initializer.function)
                )
                    return [];
                // `await createEngine(canvas)`: the native creation completes
                // before it returns; the
                // engine is held as its creation holds it, not as the promise
                // its call's type says.
                const created =
                    statement.initializer && unview(statement.initializer);
                const creation =
                    this.isEngineLocal(local) && created?.kind === "await"
                        ? this.unconverted(created.value, scope)
                        : undefined;
                const value = creation
                    ? this.convertSpelled(
                          creation,
                          this.localHeld(local),
                          local.declaration,
                      )
                    : statement.initializer &&
                      this.expression(
                          statement.initializer,
                          this.localHeld(local),
                          scope,
                      );
                // A captured local's cell is its block's (`block`).
                if (this.celled(local))
                    return [
                        `${this.localName(local)}->init(${value ?? `${this.heldType(this.localHeld(local))}{}`});`,
                    ];
                return [
                    this.declaration(local, value),
                    ...(this.isEngineLocal(local)
                        ? this.engineProgram!.engineCreated
                        : []),
                ];
            }
            case "block":
                return this.braced(this.block(statement.body, scope));
            case "if":
                return this.ifStatement(statement, scope);
            case "loop":
                return this.loop(statement, scope);
            case "for-of":
                return this.forOfStatement(statement, scope);
            case "for-in":
                return this.forInStatement(statement, scope);
            case "switch":
                return this.switchStatement(statement, scope);
            case "labeled":
                return this.withTarget(
                    scope,
                    "labeled",
                    statement.label,
                    (target) => [
                        ...this.braced(this.block(statement.body, scope)),
                        ...this.breakLabel(target),
                    ],
                );
            case "break":
            case "continue":
                return this.jump(statement.kind, statement.label, scope);
            case "return":
                return this.returnStatement(statement.value, scope);
            case "throw":
                return [
                    `bbl::ir::throw_value(${this.expression(statement.value, "value", scope)});`,
                ];
            case "try":
                return this.tryStatement(statement, scope);
        }
    }

    private returnStatement(
        value: IrExpression | undefined,
        scope: Scope,
    ): string[] {
        const node = value?.node ?? scope.function.declaration;
        if (scope.function === this.program.entry)
            refuse(node, "A return at a module's top level is not JavaScript.");
        if (scope.generator && value)
            refuse(
                node,
                "A generator's return value (its done result's value) is not spelled yet.",
            );
        const prefix: string[] = [];
        const derivation = this.engineProgram?.shaderViewDerivations?.get(
            scope.function,
        );
        if (derivation && value) {
            const ret = unview(value);
            if (ret.kind === "local" && ret.local === derivation.viewLocal) {
                const engineLocal = this.engineProgram?.facts.engineLocal;
                if (engineLocal) {
                    const engineCpp = this.engineReference(engineLocal, scope);
                    const viewSpelled = this.readLocal(
                        derivation.viewLocal,
                        scope,
                        node,
                    );
                    const viewCpp = this.convertSpelled(
                        viewSpelled,
                        { kind: "handle", handle: "material" },
                        node,
                    );
                    prefix.push(
                        ...spellShaderViewDerivationCpp(
                            derivation,
                            engineCpp,
                            viewCpp,
                            (local, want) => {
                                const sp = this.readLocal(local, scope, node);
                                if (want === "boolean")
                                    return this.truthy(sp).cpp;
                                return this.convertSpelled(sp, want, node);
                            },
                        ),
                    );
                }
            }
        }
        const frame = scope.finallies.at(-1);
        if (frame) {
            const kind = this.returnedHeld(scope);
            const result =
                kind === "void"
                    ? value
                        ? [
                              `static_cast<void>(${this.expression(value, undefined, scope)});`,
                          ]
                        : []
                    : [
                          `${frame.returned} = ${value ? this.expression(value, kind, scope) : this.undefinedAs(kind, node)};`,
                      ];
            frame.returns = true;
            return [
                ...prefix,
                ...result,
                `${frame.completion} = 1;`,
                `goto ${frame.label};`,
            ];
        }
        if (scope.generator) return [...prefix, "co_return;"];
        if (scope.async) return [...prefix, ...this.asyncReturn(value, scope)];
        if (scope.stackResult && value)
            return [...prefix, `return ${this.stackStruct(value, scope).cpp};`];
        if (scope.result === "void") {
            if (!value) return [...prefix, "return;"];
            const discarded = this.unconverted(value, scope);
            return [
                ...prefix,
                `${this.convertSpelled(discarded, "void", value.node)};`,
                "return;",
            ];
        }
        return [
            ...prefix,
            value
                ? `return ${this.expression(value, scope.result, scope)};`
                : this.returnUndefined(scope.result, node),
        ];
    }

    /**
     * What a pending return holds: an async function's settles its promise
     * after the finally blocks; a generator's holds nothing.
     */
    private returnedHeld(scope: Scope): Held {
        return scope.generator ? "void" : scope.result;
    }

    /**
     * `yield value` as a statement: the coroutine suspends with the value;
     * `yield* iterable` yields each value of the iteration, which closes
     * the delegate when the generator is closed during it.
     */
    private yieldStatement(
        expression: IrExpression & { kind: "yield" },
        scope: Scope,
    ): string[] {
        if (!expression.delegate)
            return [
                `co_yield ${expression.value ? this.expression(expression.value, "value", scope) : UNDEFINED_VALUE_CPP};`,
            ];
        const iteration = this.temporary();
        const next = this.temporary();
        return this.braced([
            `bbl::ir::Iteration ${iteration}(${this.expression(expression.value!, "value", scope)});`,
            ...this.leavingIteration(iteration, scope, [
                `while (auto ${next} = ${iteration}.next()) co_yield std::move(*${next});`,
            ]),
        ]);
    }

    /**
     * An async function's return settles its promise: a returned promise is
     * adopted; a native result (`IrStorage.settled`) is no promise.
     */
    private asyncReturn(
        value: IrExpression | undefined,
        scope: Scope,
    ): string[] {
        if (scope.result !== "value")
            return [
                `co_return ${value ? this.expression(value, scope.result, scope) : this.undefinedAs(scope.result, scope.function.declaration)};`,
            ];
        return [
            value
                ? `co_return bbl::ir::settlement(${this.expression(value, "value", scope)});`
                : "co_return bbl::ir::Value();",
        ];
    }

    private withTarget(
        scope: Scope,
        kind: JumpTarget["kind"],
        label: string | undefined,
        emit: (target: JumpTarget) => string[],
    ): string[] {
        const index = `${this.scopePrefix}${++this.labels}`;
        const target: JumpTarget = {
            kind,
            label,
            breakName: `break_${index}`,
            continueName: `continue_${index}`,
            breakUsed: false,
            continueUsed: false,
            finallyDepth: scope.finallies.length,
        };
        scope.targets.push(target);
        try {
            return emit(target);
        } finally {
            scope.targets.pop();
        }
    }

    /**
     * `break` and `continue` jump to labels after a body and after a loop: C++
     * has no labeled break. A jump out of finally frames goes through their blocks.
     */
    private jump(
        kind: "break" | "continue",
        label: string | undefined,
        scope: Scope,
    ): string[] {
        const node = scope.function.declaration;
        const target = [...scope.targets]
            .reverse()
            .find((candidate) =>
                label !== undefined
                    ? candidate.label === label
                    : kind === "continue"
                      ? candidate.kind === "loop"
                      : candidate.kind !== "labeled",
            );
        if (!target)
            return refuse(
                node,
                `A ${kind}${label ? ` ${label}` : ""} without its target.`,
            );
        if (kind === "continue" && target.kind !== "loop")
            return refuse(node, `A continue whose label names no loop.`);
        return this.jumpThrough(scope.finallies.length, target, kind, scope);
    }

    /** A jump to `target` from inside the innermost `depth` finally frames of the scope. */
    private jumpThrough(
        depth: number,
        target: JumpTarget,
        kind: "break" | "continue",
        scope: Scope,
    ): string[] {
        if (depth > target.finallyDepth) {
            const frame = scope.finallies[depth - 1]!;
            let index = frame.jumps.findIndex(
                (jump) => jump.target === target && jump.kind === kind,
            );
            if (index < 0) index = frame.jumps.push({ target, kind }) - 1;
            return [
                `${frame.completion} = ${2 + index};`,
                `goto ${frame.label};`,
            ];
        }
        if (kind === "continue") {
            target.continueUsed = true;
            return [`goto ${target.continueName};`];
        }
        target.breakUsed = true;
        return [`goto ${target.breakName};`];
    }

    /** A loop body with its `continue` label after it, where a continue jumps there. */
    private loopBody(lines: readonly string[], target: JumpTarget): string[] {
        return target.continueUsed
            ? [...this.braced(lines), `${target.continueName}:;`]
            : [...lines];
    }

    private breakLabel(target: JumpTarget): string[] {
        return target.breakUsed ? [`${target.breakName}:;`] : [];
    }

    private loop(
        statement: IrStatement & { kind: "loop" },
        scope: Scope,
    ): string[] {
        return this.withTarget(scope, "loop", statement.label, (target) => {
            const test = statement.test
                ? this.test(statement.test, scope).cpp
                : "true";
            const update = statement.update
                ? `static_cast<void>(${this.expression(statement.update, undefined, scope)})`
                : "";
            const body = indent(
                this.loopBody(this.block(statement.body, scope), target),
            );
            return [
                ...(statement.testAfter
                    ? ["do {", ...body, `} while (${test});`]
                    : [`for (; ${test}; ${update}) {`, ...body, "}"]),
                ...this.breakLabel(target),
            ];
        });
    }

    /**
     * A loop over what an iteration gives (`bbl::ir::Iteration` of
     * `source`, a value), each bound to `local`; `skip` tests a value the
     * loop passes over.
     */
    private elementLoop(
        source: string,
        local: IrLocal,
        body: IrBlock,
        label: string | undefined,
        scope: Scope,
        prelude: readonly string[] = [],
        skip?: (value: string) => string,
    ): string[] {
        const iteration = this.temporary();
        const next = this.temporary();
        return this.withTarget(scope, "loop", label, (target) => [
            "{",
            ...indent([
                ...prelude,
                `bbl::ir::Iteration ${iteration}(${source});`,
                ...this.leavingIteration(iteration, scope, [
                    `while (auto ${next} = ${iteration}.next()) {`,
                    ...indent([
                        ...(skip ? [`if (${skip(`*${next}`)}) continue;`] : []),
                        this.declaration(
                            local,
                            // The element moves into a local holding a
                            // value; another converts it.
                            this.localHeld(local) === "value"
                                ? `std::move(*${next})`
                                : this.convert(
                                      `*${next}`,
                                      "value",
                                      this.localHeld(local),
                                      local.declaration,
                                  ),
                        ),
                        ...this.loopBody(this.block(body, scope), target),
                    ]),
                    "}",
                ]),
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }

    /**
     * A loop over `iteration` in a generator's coroutine, where a yield
     * can close it (a return completion, `GeneratorClose`): what leaves
     * it is caught, so that `Iteration::leave` closes the delegate as the
     * completion requires, then rethrown. Elsewhere only a throw leaves
     * by an exception, which the iteration's destructor handles.
     */
    private leavingIteration(
        iteration: string,
        scope: Scope,
        loop: readonly string[],
    ): string[] {
        if (!scope.generator) return [...loop];
        const pending = this.temporary();
        return [
            `std::exception_ptr ${pending};`,
            "try {",
            ...indent(loop),
            ...catchInto(pending),
            `${iteration}.leave(${pending});`,
            `if (${pending}) std::rethrow_exception(${pending});`,
        ];
    }

    /** `for...of` over an iterable: an array (its live length), a string's code points, a Map, a Set, a typed array, an iterator. */
    private forOfStatement(
        statement: IrStatement & { kind: "for-of" },
        scope: Scope,
    ): string[] {
        if (statement.await) {
            const iteration = this.temporary();
            const step = this.temporary();
            const local = statement.local;
            const loop = (target: JumpTarget): string[] => [
                "while (true) {",
                ...indent([
                    `const auto ${step} = co_await ${iteration}.next();`,
                    `if (!${iteration}.takes(${step})) break;`,
                    this.declaration(
                        local,
                        this.convert(
                            `*${step}.value`,
                            "value",
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
                ...this.breakLabel(target),
            ];
            // Closing awaits, which no destructor can: it is the loop's
            // finalizer. Its error wins over all but a throw.
            return [
                "{",
                ...indent([
                    `bbl::ir::AsyncIteration ${iteration}(${this.expression(statement.iterable, "value", scope)});`,
                    ...this.finalized(
                        scope,
                        (pending) => [
                            "try {",
                            ...indent(
                                this.withTarget(
                                    scope,
                                    "loop",
                                    statement.label,
                                    loop,
                                ),
                            ),
                            ...catchCompletion(pending),
                        ],
                        (pending) => [
                            `if (${iteration}.open()) {`,
                            ...indent([
                                "try {",
                                `${indentUnit}static_cast<void>(co_await ${iteration}.close());`,
                                "} catch (...) {",
                                `${indentUnit}if (!bbl::js::is_throw_completion(${pending})) ${pending} = std::current_exception();`,
                                "}",
                            ]),
                            "}",
                        ],
                    ),
                ]),
                "}",
            ];
        }
        const iterable = this.unwrapNativeHeld(this.heldOf(statement.iterable));
        const elements = elementsOf(iterable);
        if (elements) {
            // A native array's elements by index, to its live length, each
            // copied as read (`read_now`): the body may change the array.
            // A copy of the array shares its elements, so it only keeps the
            // array a reassigned binding held: a binding that keeps its
            // value is held by reference (`evaluatedOnce`), but a body that
            // suspends keeps its own handle.
            const values = this.temporary();
            const index = this.temporary();
            const local = statement.local;
            const bound = (read: string): string => {
                const array = statement.skipsHoles
                    ? `bbl::js::array_without_holes(${read})`
                    : read;
                return suspends(statement.body)
                    ? `const auto ${values} = ${array};`
                    : this.evaluatedOnce("auto", values, array, {
                          isConst: true,
                      });
            };
            // A local that holds undefined takes a hole's, NaN where it is
            // read as a number.
            const kind = this.localHeld(local);
            const item =
                kind !== "value" && heldEquals(kind, elements)
                    ? {
                          cpp: `bbl::ir::read_now(${
                              elements === "number" &&
                              this.storage.lenientLocal(local)
                                  ? `${values}[${index}]`
                                  : `bbl::js::array_item${this.absentIsNull(elements) ? "<true>" : ""}(${values}, ${index})`
                          })`,
                          held: elements,
                      }
                    : this.nativeElement(
                          values,
                          `static_cast<double>(${index})`,
                          elements,
                          kind,
                          local.declaration,
                      );
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    bound(this.expression(statement.iterable, iterable, scope)),
                    `for (std::size_t ${index} = 0; ${index} < ${values}.size(); ++${index}) {`,
                    ...indent([
                        this.declaration(
                            local,
                            this.convertSpelled(item, kind, local.declaration),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        // A native dictionary's `Object.entries(dict)` destructured in `for...of`.
        const entriesDict =
            entryOf(this.localHeld(statement.local)) !== undefined
                ? objectEntriesOf(statement.iterable)
                : undefined;
        const dictHeld =
            entriesDict && this.unwrapNativeHeld(this.heldOf(entriesDict));
        const dictValue = dictHeld ? dictionaryOf(dictHeld) : undefined;
        if (entriesDict && dictHeld && dictValue) {
            const values = this.temporary();
            const member = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${values} = bbl::ir::record_native_entries(${this.expression(entriesDict, dictHeld, scope)});`,
                    `for (const auto& ${member} : ${values}) {`,
                    ...indent([
                        this.declaration(
                            local,
                            this.convert(
                                member,
                                heldEntry("string", dictValue),
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        if (entriesDict && dictHeld === "json") {
            const values = this.temporary();
            const member = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${values} = bbl::ir::json_native_entries(${this.expression(entriesDict, "json", scope)});`,
                    `for (const auto& ${member} : ${values}) {`,
                    ...indent([
                        this.declaration(
                            local,
                            this.convert(
                                member,
                                heldEntry("string", "json"),
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        if (iterable === "json") {
            const values = this.temporary();
            const member = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${values} = ${this.expression(statement.iterable, "json", scope)};`,
                    `for (const auto& ${member} : ${values}.elements()) {`,
                    ...indent([
                        this.declaration(
                            local,
                            this.convert(
                                member,
                                "json",
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        // A native map's `keys()`/`values()` or a native set's `values()`/`keys()` (`mapIteration`).
        const iteration = mapIteration(statement.iterable);
        const iterReceiverHeld =
            iteration && this.unwrapNativeHeld(this.heldOf(iteration.receiver));
        const map =
            iteration && iterReceiverHeld && iteration.part !== "members"
                ? entriesOf(iterReceiverHeld)
                : undefined;
        const iterSetMembers =
            iteration && iterReceiverHeld && iteration.part === "members"
                ? membersOf(iterReceiverHeld)
                : undefined;
        const container =
            iteration && (map || iterSetMembers)
                ? iteration.receiver
                : statement.iterable;
        const entries = map || iterSetMembers ? undefined : entriesOf(iterable);
        const part =
            iteration && map
                ? iteration.part === "keys"
                    ? "first"
                    : "second"
                : undefined;
        const members =
            iteration && map
                ? iteration.part === "keys"
                    ? map.key
                    : map.value
                : (iterSetMembers ??
                  membersOf(iterable) ??
                  (entries && heldEntry(entries.key, entries.value)));
        if (members) {
            // A native set's members or a native map's entries (each a copy
            // of its key and value), keys or values, in insertion order,
            // live: one added during the loop is visited, one deleted before
            // its turn is not.
            const values = this.temporary();
            const member = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${values} = ${this.expression(container, map || iterSetMembers ? iterReceiverHeld! : iterable, scope)};`,
                    `for (const auto& ${member} : ${values}) {`,
                    ...indent([
                        this.declaration(
                            local,
                            this.convert(
                                part ? `${member}.${part}` : member,
                                members,
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        const spelled = this.spell(statement.iterable, scope);
        // A proven recursive fill the reach folded into a packaged walk:
        // the loop over a container's `entities` whose body is the one
        // visit of each entity and the list.
        if (spelled.meshWalkFill) {
            const [visit] = statement.body.statements;
            const call =
                visit?.kind === "expression" ? unview(visit.value) : undefined;
            const list =
                call?.kind === "call" ? call.arguments[1]?.value : undefined;
            if (list) {
                const listHeld = this.unwrapNativeHeld(this.heldOf(list));
                const listElements = elementsOf(listHeld);
                const nativeMeshArray =
                    listElements !== undefined &&
                    handleOf(listElements) === "mesh";
                return [
                    spelled.meshWalkFill(
                        this.expression(
                            list,
                            nativeMeshArray ? listHeld : "value",
                            scope,
                        ),
                        nativeMeshArray,
                    ),
                ];
            }
        }
        const list = this.converted(spelled, "value", statement.iterable.node);
        return this.elementLoop(
            statement.skipsHoles
                ? `bbl::ir::detail::without_holes(${list})`
                : list,
            statement.local,
            statement.body,
            statement.label,
            scope,
        );
    }

    /** `for...in` over the enumerable keys, skipping a key deleted before its turn. */
    private forInStatement(
        statement: IrStatement & { kind: "for-in" },
        scope: Scope,
    ): string[] {
        const object = this.temporary();
        const kind = this.unwrapNativeHeld(this.heldOf(statement.object));
        if (kind === "json") {
            const key = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${object} = ${this.expression(statement.object, "json", scope)};`,
                    `for (const auto& ${key} : ${object}.for_in_keys()) {`,
                    ...indent([
                        `if (!${object}.has_own(${key})) continue;`,
                        this.declaration(
                            local,
                            this.convert(
                                key,
                                "string",
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        if (dictionaryOf(kind)) {
            // A native dictionary's keys as JavaScript orders them, one
            // deleted before its turn skipped.
            const key = this.temporary();
            const local = statement.local;
            return this.withTarget(scope, "loop", statement.label, (target) => [
                "{",
                ...indent([
                    `const auto ${object} = ${this.expression(statement.object, kind, scope)};`,
                    `for (const auto& ${key} : bbl::ir::record_keys(${object})) {`,
                    ...indent([
                        `if (!${object}.has(${key})) continue;`,
                        this.declaration(
                            local,
                            this.convert(
                                key,
                                "string",
                                this.localHeld(local),
                                local.declaration,
                            ),
                        ),
                        ...this.loopBody(
                            this.block(statement.body, scope),
                            target,
                        ),
                    ]),
                    "}",
                ]),
                "}",
                ...this.breakLabel(target),
            ]);
        }
        return this.elementLoop(
            `bbl::ir::Value(bbl::ir::for_in_keys(${object}))`,
            statement.local,
            statement.body,
            statement.label,
            scope,
            [this.heldOperand(object, statement.object, scope)],
            (value) => `!bbl::ir::still_enumerable(${object}, ${value})`,
        );
    }

    /**
     * `switch`: the case tests run in order until one is strictly equal,
     * then every body from the matched case (or `default`) on, as cases
     * fall through. The cells of the locals its clauses share are created
     * first.
     */
    private switchStatement(
        statement: IrStatement & { kind: "switch" },
        scope: Scope,
    ): string[] {
        const discriminant = this.spell(statement.discriminant, scope);
        const value = this.temporary();
        const selected = this.temporary();
        const subject: Operand = {
            cpp: value,
            held: discriminant.held,
            node: statement.discriminant.node,
            effects: false,
            constant: false,
        };
        const tests = statement.cases.flatMap((clause, index) =>
            clause.test
                ? [
                      `if (${this.strictEquality(subject, this.operand(clause.test, scope), clause.test.node).cpp}) ${selected} = ${index};`,
                  ]
                : [],
        );
        const defaultIndex = statement.cases.findIndex(
            (clause) => clause.test === undefined,
        );
        const hoisted = statement.cases
            .flatMap((clause) => clause.body.statements)
            .find(
                (each) =>
                    each.kind === "declare" &&
                    this.clauseShared.has(each.local) &&
                    ts.isFunctionDeclaration(each.local.declaration),
            );
        if (hoisted?.kind === "declare")
            refuse(
                hoisted.local.declaration,
                "A function one clause of a switch declares and another reads as a value is not spelled yet.",
            );
        return this.withTarget(scope, "switch", statement.label, (target) => [
            ...this.braced([
                this.evaluatedOnce("auto", value, discriminant.cpp, {
                    isConst: true,
                }),
                ...statement.cases.flatMap((clause) =>
                    this.declaredCells(clause.body, (local) =>
                        this.clauseShared.has(local),
                    ),
                ),
                `std::size_t ${selected} = ${defaultIndex < 0 ? statement.cases.length : defaultIndex};`,
                ...(tests.length === 0 ? [] : [tests.join(" else ")]),
                ...statement.cases.flatMap((clause, index) => [
                    `if (${selected} <= ${index}) {`,
                    ...indent(this.block(clause.body, scope)),
                    "}",
                ]),
            ]),
            ...this.breakLabel(target),
        ]);
    }

    /**
     * `try`: a source `catch` binds `bbl::ir::caught`, which lets what is no
     * JavaScript exception through; a `finally` block runs after the guarded
     * part however it ends, then rethrows what it caught or goes on with the
     * return, break or continue its frame holds; a terminated realm drops
     * the activation without it.
     */
    private tryStatement(
        statement: IrStatement & { kind: "try" },
        scope: Scope,
    ): string[] {
        // The handler runs after the C++ handler, where a coroutine can
        // suspend; under a `finally`, in a C++ try of its own beside the
        // body's, not nested in another (clang's coroutine lowering crashes
        // on a suspension in nested C++ try blocks). `pending` takes what
        // the handler throws.
        const guarded = (pending?: string): string[] => {
            const body = this.block(statement.body, scope);
            if (!statement.handler)
                return pending
                    ? ["try {", ...indent(body), ...catchCompletion(pending)]
                    : body;
            const thrown = this.temporary();
            const caught = `bbl::ir::caught(${thrown})`;
            const local = statement.catchLocal;
            const handler = [
                local
                    ? this.declaration(
                          local,
                          this.convert(
                              caught,
                              "value",
                              this.localHeld(local),
                              local.declaration,
                          ),
                      )
                    : `static_cast<void>(${caught});`,
                ...this.block(statement.handler, scope),
            ];
            return [
                `std::exception_ptr ${thrown};`,
                "try {",
                ...indent(body),
                ...catchInto(thrown),
                `if (${thrown}) {`,
                ...indent(
                    pending
                        ? [
                              "try {",
                              ...indent(handler),
                              ...catchCompletion(pending),
                          ]
                        : handler,
                ),
                "}",
            ];
        };
        const { finalizer } = statement;
        return finalizer
            ? this.finalized(scope, guarded, () => this.block(finalizer, scope))
            : guarded();
    }

    /**
     * `body`, its C++ given where to leave what it throws, then the
     * `finalizer`'s, which runs however the body is left: by a throw, or by
     * a return, a break or a continue, which each go on after it.
     */
    private finalized(
        scope: Scope,
        body: (pending: string) => string[],
        finalizer: (pending: string) => string[],
    ): string[] {
        const index = `${this.scopePrefix}${++this.labels}`;
        const frame: FinallyFrame = {
            label: `finally_${index}`,
            completion: `completion_${index}`,
            returned: `returned_${index}`,
            returns: false,
            jumps: [],
        };
        scope.finallies.push(frame);
        const pending = this.temporary();
        let inner: string[];
        try {
            inner = body(pending);
        } finally {
            scope.finallies.pop();
        }
        const kind = this.returnedHeld(scope);
        const completes = frame.returns || frame.jumps.length > 0;
        const last = finalizer(pending);
        const goesOn = (code: number, lines: readonly string[]): string[] => [
            `if (${frame.completion} == ${code}) {`,
            ...indent(lines),
            "}",
        ];
        return this.braced([
            `std::exception_ptr ${pending};`,
            ...(completes ? [`int ${frame.completion} = 0;`] : []),
            ...(frame.returns && kind !== "void"
                ? [`std::optional<${this.heldType(kind)}> ${frame.returned};`]
                : []),
            ...inner,
            ...(completes ? [`${frame.label}:;`] : []),
            ...last,
            `if (${pending}) std::rethrow_exception(${pending});`,
            ...(frame.returns
                ? goesOn(1, this.returnThrough(frame, scope))
                : []),
            ...frame.jumps.flatMap((jump, code) =>
                goesOn(
                    2 + code,
                    this.jumpThrough(
                        scope.finallies.length,
                        jump.target,
                        jump.kind,
                        scope,
                    ),
                ),
            ),
        ]);
    }

    /** A pending return after its finally block: through the enclosing frame, else out of the function. */
    private returnThrough(frame: FinallyFrame, scope: Scope): string[] {
        const kind = this.returnedHeld(scope);
        const outer = scope.finallies.at(-1);
        if (outer) {
            outer.returns = true;
            return [
                ...(kind === "void"
                    ? []
                    : [`${outer.returned} = std::move(${frame.returned});`]),
                `${outer.completion} = 1;`,
                `goto ${outer.label};`,
            ];
        }
        if (scope.generator) return ["co_return;"];
        if (scope.async)
            return [
                scope.result === "value"
                    ? `co_return bbl::ir::settlement(*${frame.returned});`
                    : `co_return std::move(*${frame.returned});`,
            ];
        return [
            kind === "void"
                ? "return;"
                : `return std::move(*${frame.returned});`,
        ];
    }

    // ── expressions ───────────────────────────────────────────────────

    /** The expression's C++ held as `target` (as storage holds it by default). */
    private expression(
        expression: IrExpression,
        target: Held | undefined,
        scope: Scope,
    ): string {
        // The pin's container of one entity held as an asset container: the
        // asset the native runtime holds the cloned hierarchy as
        // (`containerLiteralEntity`).
        const entity =
            target && handleOf(target) === "asset"
                ? containerLiteralEntity(expression)
                : undefined;
        if (entity)
            return `bbl::cloned_asset_container(${this.expression(entity, heldHandle("scene-node"), scope)})`;
        const spelled = this.spell(expression, scope);
        if (!target) return spelled.cpp;
        const unread = this.unreadResult(expression.type, spelled, target);
        if (unread) return unread;
        // An operation asks presence of a value whose type says nothing.
        if (absentOf(expression.type) !== "none")
            this.requireAbsence(expression, spelled.held, target);
        return this.converted(spelled, target, expression.node);
    }

    /**
     * What a function typed `void` gives (a callback's `list.push(x)`),
     * which nothing reads, where an optional takes it: undefined.
     */
    private unreadResult(
        type: ts.Type,
        { cpp, held }: Spelled,
        to: Held,
    ): string | undefined {
        return (type.flags & ts.TypeFlags.Void) !== 0 &&
            optionalOf(to)?.absent === "undefined" &&
            !heldEquals(held, to)
            ? `(static_cast<void>(${cpp}), ${this.heldType(to)}())`
            : undefined;
    }

    /**
     * The values made of a kind that has no absence though their type says
     * they may be absent: the analysis decided a place narrower than what it
     * is given, which would throw where the program runs.
     */
    readonly narrowedAbsence = new Map<string, string>();

    /** Records a value held as `from`, absent as its type says it may be, made `to`, which holds no absence. */
    private requireAbsence(
        expression: IrExpression,
        from: Held,
        to: Held,
    ): void {
        const absent = optionalOf(from)?.absent ?? variantOf(from)?.absent;
        if (absent === undefined || absent === "none") return;
        if (
            typeof to === "string"
                ? to !== "number" && to !== "string" && to !== "boolean"
                : optionalOf(to) !== undefined ||
                  (variantOf(to)?.absent ?? "none") !== "none" ||
                  structOf(to) !== undefined
        )
            return;
        const { type } = expression;
        if (
            absentOf(type) === "none" &&
            (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0
        )
            return;
        this.narrowedAbsence.set(
            irSite(expression.node),
            `${formatHeld(from)} made ${formatHeld(to)}`,
        );
    }

    /**
     * `convertSpelled` of a value a consumer takes: a read unboxed from where it is
     * (`Spelled.borrowed`), the conversion reading it at once.
     */
    private converted(spelled: Spelled, to: Held, node: ts.Node): string {
        // A native element read unboxed directly without constructing a Value.
        if (
            spelled.held === "value" &&
            spelled.directUnbox &&
            heldEquals(to, spelled.directUnbox.held)
        )
            return spelled.directUnbox.cpp;
        if (spelled.nothing && !this.isDynamicBoxable(to))
            return this.absentNative(spelled.cpp, to, node);
        if (to === "value" && spelled.asValue) {
            const boxed = spelled.asValue();
            // Unboxed again, it is the read itself.
            this.conversions.set(boxed, spelled);
            return boxed;
        }
        // A read unboxed as a number without a value between.
        if (to === "number" && spelled.held === "value" && spelled.checked)
            return spelled.checked;
        return this.convertSpelled(
            spelled.held === "value" && to !== "value" && spelled.borrowed
                ? { ...spelled, cpp: spelled.borrowed }
                : spelled,
            to,
            node,
        );
    }

    /** A dynamic value that holds no object, as a native kind no value unboxes to: its absence. */
    private absentNative(cpp: string, to: Held, node: ts.Node): string {
        return `bbl::ir::absent_native<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
    }

    /** The expression held as storage decided for it. */
    private spell(
        expression: IrExpression,
        scope: Scope,
        tested = false,
    ): Spelled {
        const spelled = this.spellStored(expression, scope, tested);
        return spelled.held === "value" &&
            spelled.absent === undefined &&
            this.storage.holdsNothing(expression)
            ? { ...spelled, nothing: true }
            : spelled;
    }

    /**
     * A read a test narrows to a primitive where only native objects are
     * stored: its branch never runs, so that a value there throws. One that
     * may be undefined still is, where nothing is.
     */
    private unstoredPrimitive(
        read: IrExpression,
        { cpp, held }: Spelled,
        to: Held,
    ): string | undefined {
        if (
            read.kind !== "local" &&
            read.kind !== "property" &&
            read.kind !== "element"
        )
            return undefined;
        const from = optionalOf(held);
        const optional = optionalOf(to);
        const primitive = optional?.value ?? to;
        if (
            !(
                primitive === "number" ||
                primitive === "string" ||
                primitive === "boolean"
            ) ||
            elementsOf(from?.value ?? held) === undefined ||
            (from && optional && from.absent !== optional.absent)
        )
            return undefined;
        const thrown = `bbl::ir::unbox<${this.heldType(primitive)}>(bbl::ir::Value())`;
        if (!optional) return `(static_cast<void>(${cpp}), ${thrown})`;
        const type = this.heldType(to);
        return from
            ? `(${cpp}.has_value() ? ${type}(${thrown}) : ${type}())`
            : `(static_cast<void>(${cpp}), ${type}(${thrown}))`;
    }

    /**
     * Whether a value held as `natural` may be absent where `kind`, what its
     * checked type gives, holds none.
     */
    private losesAbsence(natural: Held, kind: Held): boolean {
        return (
            (natural === "value" || optionalOf(natural) !== undefined) &&
            (structOf(kind) !== undefined ||
                variantOf(kind)?.absent === "none" ||
                holdsNull(kind) ||
                neverNullish(kind))
        );
    }

    /**
     * `tested`: only whether the value is absent, or its truth, is asked of
     * it, or decides what it is replaced by. An absence its checked type
     * rules out (an object asserted to be of that type) is then found, where
     * any other use of it throws.
     */
    private spellStored(
        expression: IrExpression,
        scope: Scope,
        tested: boolean,
    ): Spelled {
        const kind = this.heldOf(expression);
        const { value: natural, awaitNode: tracked } = this.trackAwait(() =>
            this.natural(expression, kind, scope),
        );
        const awaitNode = natural.awaitNode ?? tracked;
        const awaited = awaitNode ? { awaitNode } : {};
        if (
            kind === "number" &&
            (natural.held === "value" || natural.numeric !== undefined) &&
            this.storage.lenient(expression)
        )
            return {
                cpp:
                    natural.numeric ?? `bbl::ir::number_or_nan(${natural.cpp})`,
                held: "number",
                ...(natural.throws ? { throws: true as const } : {}),
                ...awaited,
            };
        const optional = optionalOf(natural.held);
        if (
            kind === "number" &&
            optional?.value === "number" &&
            optional.absent === "undefined" &&
            this.storage.lenient(expression)
        )
            return {
                cpp: natural.element
                    ? `bbl::ir::native_number_or_nan${natural.element})`
                    : this.numeric(natural, expression.node),
                held: "number",
                ...(natural.throws ? { throws: true as const } : {}),
                ...awaited,
            };
        // A read held as it is naturally keeps its borrowed spelling and metadata.
        if (heldEquals(natural.held, kind))
            return {
                cpp: natural.cpp,
                held: kind,
                ...(natural.borrowed ? { borrowed: natural.borrowed } : {}),
                ...(natural.element ? { element: natural.element } : {}),
                ...(natural.checked ? { checked: natural.checked } : {}),
                ...(natural.directUnbox
                    ? { directUnbox: natural.directUnbox }
                    : {}),
                ...(natural.parts ? { parts: natural.parts } : {}),
                ...(natural.meshWalkFill
                    ? { meshWalkFill: natural.meshWalkFill }
                    : {}),
                ...(natural.precedence !== undefined
                    ? { precedence: natural.precedence }
                    : {}),
                ...(natural.identifier ? { identifier: true as const } : {}),
                ...(natural.simple ? { simple: true as const } : {}),
                ...(natural.absent !== undefined
                    ? { absent: natural.absent }
                    : {}),
                ...(natural.throws ? { throws: true as const } : {}),
                ...awaited,
            };
        if (tested && this.losesAbsence(natural.held, kind))
            return awaitNode ? { ...natural, awaitNode } : natural;
        // A struct's field is held as all its stores say, though its type
        // may say more.
        const read = unview(expression);
        if (
            read.kind !== "property" ||
            structOf(this.unwrapNativeHeld(this.heldOf(read.object))) ===
                undefined
        )
            this.requireAbsence(expression, natural.held, kind);
        const unstored = this.unstoredPrimitive(read, natural, kind);
        if (unstored)
            return { cpp: unstored, held: kind, throws: true, ...awaited };
        const absent =
            natural.absent !== undefined &&
            optionalOf(kind)?.absent === natural.absent
                ? natural.absent
                : undefined;
        const targetOptional = optionalOf(kind);
        // An element's read boxed, then taken back as it was (`conversions`).
        const source =
            natural.held === "value"
                ? this.conversions.get(natural.cpp)
                : undefined;
        const throws =
            natural.throws === true ||
            (kind !== "value" &&
                kind !== "void" &&
                !(natural.held === "value" && absent !== undefined) &&
                !(
                    targetOptional !== undefined &&
                    heldEquals(natural.held, targetOptional.value)
                ));
        return {
            // Only reuse a borrowed read or direct unbox. A native array's
            // bounds check throws a catchable error; an invalid unbox must propagate.
            cpp:
                natural.held === "value" &&
                natural.directUnbox &&
                heldEquals(kind, natural.directUnbox.held)
                    ? natural.directUnbox.cpp
                    : natural.borrowed
                      ? this.converted(natural, kind, expression.node)
                      : this.convertSpelled(natural, kind, expression.node),
            held: kind,
            ...this.borrowedElement(natural, kind, expression.node),
            ...(source?.element && heldEquals(source.held, kind)
                ? { element: source.element }
                : {}),
            ...(absent !== undefined ? { absent } : {}),
            ...(throws ? { throws: true as const } : {}),
            ...awaited,
        };
    }

    /**
     * The expression as it is naturally held, without the conversion to the
     * representation its checked type gives: `typeof` inspects what the
     * value is, which a narrowed type may not say.
     */
    private unconverted(expression: IrExpression, scope: Scope): Operand {
        const { value: natural, awaitNode: tracked } = this.trackAwait(() =>
            this.natural(expression, this.heldOf(expression), scope),
        );
        const awaitNode = natural.awaitNode ?? tracked;
        return this.operandOf(
            expression,
            awaitNode ? { ...natural, awaitNode } : natural,
        );
    }

    /** Whether `value` reads a member of parsed JSON. */
    private readsDocument(value: IrExpression): boolean {
        const read = unview(value);
        return (
            (read.kind === "property" || read.kind === "element") &&
            this.unwrapNativeHeld(this.heldOf(read.object)) === "json"
        );
    }

    private operand(
        expression: IrExpression,
        scope: Scope,
        tested = false,
    ): Operand {
        return this.operandOf(
            expression,
            this.spell(expression, scope, tested),
        );
    }

    /** An expression's spelling as an operand: its effects, the local it reads, the locals it assigns (`sequenced`). */
    private operandOf(expression: IrExpression, spelled: Spelled): Operand {
        const assigns = new Set<IrLocal>();
        let readsCheckedBinding = false;
        walker((value) => {
            if (
                (value.kind === "assign" || value.kind === "update") &&
                value.target.kind === "local"
            )
                assigns.add(value.target.local);
            if (value.kind === "local") {
                if (
                    this.globals.has(value.local)
                        ? !this.statics.has(value.local) &&
                          !this.settled.has(value.local) &&
                          !this.constants.has(value.local) &&
                          !this.isEngineLocal(value.local)
                        : this.celled(value.local)
                )
                    readsCheckedBinding = true;
            }
        }).expression(expression);
        const writes = this.expressionHasEffects(expression);
        const effects =
            spelled.throws === true || readsCheckedBinding || writes;
        return {
            ...spelled,
            node: expression.node,
            effects,
            onlyThrows: effects && !writes,
            constant:
                !effects &&
                (isConstant(expression) || readsNoState(expression)),
            ...(expression.kind === "local" && !spelled.throws
                ? { local: expression.local }
                : {}),
            assigns,
        };
    }

    /**
     * Operands JavaScript evaluates left to right, combined. C++ leaves the
     * order of a call's arguments and of an operator's operands unspecified,
     * so where one operand may write what another reads, or two may throw,
     * they are evaluated into temporaries first.
     */
    private sequenced(
        operands: readonly Operand[],
        combine: (values: string[]) => Spelled,
        bindOnce?: ReadonlySet<number>,
    ): Spelled {
        const operandAwait = operands.find(
            (operand) => operand.awaitNode,
        )?.awaitNode;
        const withAwait = (spelled: Spelled): Spelled => {
            const awaitNode = operandAwait ?? spelled.awaitNode;
            return awaitNode ? { ...spelled, awaitNode } : spelled;
        };
        const hasBindOnce = (bindOnce?.size ?? 0) > 0;
        const reading = operands.filter((operand) => !operand.constant).length;
        const effects = operands.filter((operand) => operand.effects);
        if (
            !hasBindOnce &&
            (reading < 2 ||
                effects.length === 0 ||
                (effects.length === 1 && effects[0]!.onlyThrows))
        )
            return withAwait(combine(operands.map((operand) => operand.cpp)));
        // One operand that is not stable, which assigns no local another
        // reads, is the only one whose value its order changes: the others'
        // reads are the same before and after it, so none needs a copy (and
        // an await in it stays in the coroutine).
        const unstable = operands.filter(
            (_, index) => !this.stableOperand(operands, index, bindOnce),
        );
        if (
            !hasBindOnce &&
            unstable.length <= 1 &&
            operands.every(
                (operand) =>
                    operand.local === undefined ||
                    unstable.every(
                        (other) =>
                            other === operand ||
                            !other.assigns?.has(operand.local!),
                    ),
            )
        )
            return withAwait(combine(operands.map((operand) => operand.cpp)));
        const { names, declarations } = this.boundOperands(operands, bindOnce);
        const { value: combined, awaitNode: combineAwait } = this.trackAwait(
            () => combine(names),
        );
        const liftFirstAwait =
            operands.length > 0 &&
            operands[0]!.awaitNode !== undefined &&
            names[0] !== operands[0]!.cpp;
        const bodyDeclarations = liftFirstAwait
            ? declarations.slice(1)
            : declarations;
        const restAwait =
            operands.slice(1).find((operand) => operand.awaitNode)?.awaitNode ??
            combined.awaitNode ??
            combineAwait;
        return {
            cpp: this.immediate(
                this.spelledType(combined),
                `${bodyDeclarations.length > 0 ? `${bodyDeclarations.join(" ")} ` : ""}${combined.held === "void" ? `${combined.cpp};` : `return ${combined.cpp};`}`,
                liftFirstAwait ? restAwait : (operandAwait ?? restAwait),
                liftFirstAwait
                    ? {
                          declaration: `[[maybe_unused]] auto ${names[0]!}`,
                          argument: operands[0]!.cpp,
                      }
                    : undefined,
            ),
            held: combined.held,
            ...(liftFirstAwait ? { awaitNode: operands[0]!.awaitNode } : {}),
            ...(combined.promise ? { promise: true as const } : {}),
            ...(combined.stack ? { stack: true as const } : {}),
        };
    }

    /**
     * Whether the operand at `index` keeps its value while the later ones
     * run, so it needs no copy (a long string's would cost its length): a
     * constant, or a read of a local no function writes (neither captured
     * nor global) that no later operand assigns. None in `bindOnce` is.
     */
    private stableOperand(
        operands: readonly Operand[],
        index: number,
        bindOnce?: ReadonlySet<number>,
    ): boolean {
        const operand = operands[index]!;
        if (bindOnce?.has(index) || operand.effects) return false;
        const local = operand.local;
        return (
            operand.constant ||
            (local !== undefined &&
                !local.captured &&
                !this.globals.has(local) &&
                operands
                    .slice(index + 1)
                    .every((later) => !later.assigns?.has(local)))
        );
    }

    /**
     * Operands evaluated in order before what combines them: each one's
     * C++ where it is stable (`stableOperand`), else the temporary that
     * takes its value, with the temporaries' declarations.
     */
    private boundOperands(
        operands: readonly Operand[],
        bindOnce?: ReadonlySet<number>,
    ): { readonly names: string[]; readonly declarations: string[] } {
        const stable = operands.map((_, index) =>
            this.stableOperand(operands, index, bindOnce),
        );
        const names = operands.map((operand, index) =>
            stable[index] ? operand.cpp : this.temporary(),
        );
        const declarations = operands.flatMap((operand, index) =>
            stable[index]
                ? []
                : [
                      this.evaluatedOnce("auto", names[index]!, operand.cpp, {
                          maybeUnused: true,
                      }),
                  ],
        );
        return { names, declarations };
    }

    /** The C++ type of a spelled value. */
    private spelledType(spelled: Spelled): string {
        if (spelled.stack) return this.stackStructType(spelled.held);
        const type = this.heldType(spelled.held);
        return spelled.promise ? `bbl::js::Promise<${type}>` : type;
    }

    /** The native struct `kind` holds a reference to, as the stack holds it (`StackStructs`). */
    private stackStructType(kind: Held): string {
        const struct = structOf(kind);
        if (struct === undefined)
            throw new Error(`No native struct is held as ${formatHeld(kind)}.`);
        return `native_${struct}`;
    }

    /** The expression's C++ as it is naturally held; one a fold took a value for is compared with it (`folded-read`). */
    private natural(
        expression: IrExpression,
        kind: Held,
        scope: Scope,
    ): Spelled {
        const folded = this.engineProgram?.foldedRead(expression);
        const spelled = this.spellNatural(expression, kind, scope);
        return folded
            ? {
                  cpp: `bbl::ir::folded_read<${folded.fold}>(${this.convertSpelled(spelled, "number", expression.node)}, ${numberLiteral(folded.value)})`,
                  held: "number",
              }
            : spelled;
    }

    private spellNatural(
        expression: IrExpression,
        kind: Held,
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        switch (expression.kind) {
            case "constant":
                if (isDecodedDocument(expression))
                    return refuse(
                        node,
                        "A JSON document generation decoded is read at run time.",
                    );
                return this.constant(expression.value);
            case "local": {
                const read = this.readLocal(expression.local, scope, node);
                if (this.storage.boxedRead(expression))
                    return {
                        cpp: this.convertSpelled(read, "value", node),
                        held: "value",
                    };
                const narrowed = this.heldOf(expression);
                if (
                    variantOf(read.held) !== undefined &&
                    !heldEquals(read.held, narrowed) &&
                    narrowed !== "value" &&
                    narrowed !== "void"
                )
                    return {
                        cpp: this.convertSpelled(read, narrowed, node),
                        held: narrowed,
                    };
                return read;
            }
            case "this":
                if (!scope.self)
                    return refuse(
                        node,
                        "`this` outside a method is not spelled.",
                    );
                return {
                    cpp: "self",
                    held: this.selfHeld(scope.function),
                    identifier: true,
                };
            case "unbound":
                return {
                    cpp: `([]() -> bbl::ir::Value { throw bbl::js::NamedError("ReferenceError", ${stringLiteral(`${expression.name} is not defined`)}); }())`,
                    held: "value",
                };
            case "dynamic-import":
                return refuse(node, "A dynamic import is not spelled yet.");
            case "global":
                return this.globalValue(
                    expression.name,
                    node,
                    scope,
                    expression.windowUse !== undefined,
                );
            case "class":
                return {
                    cpp: `bbl::ir::class_value(${this.classNames.get(expression.class)!})`,
                    held: "value",
                };
            case "object-members":
                return this.objectMembers(expression, scope);
            case "iterated":
                return {
                    cpp: `bbl::ir::iterated(${this.expression(expression.value, "value", scope)}, ${numberLiteral(expression.count)}, ${expression.rest})`,
                    held: "value",
                };
            case "delete":
                return this.deletion(expression.target, scope, node);
            case "construct": {
                const target = this.operand(expression.target, scope);
                const { operands, array } = this.dynamicCallArguments(
                    expression.arguments,
                    scope,
                    node,
                );
                return this.sequenced(
                    [
                        {
                            ...target,
                            cpp: this.boxed(target, node),
                            held: "value",
                        },
                        ...operands,
                    ],
                    ([constructor, ...values]) => ({
                        cpp: `bbl::ir::construct(${constructor!}, ${array(values)})`,
                        held: "value",
                    }),
                );
            }
            case "super-property":
                return {
                    cpp: `bbl::ir::super_property(${this.classNames.get(expression.class)!}, ${stringLiteral(expression.name)}, ${this.expression(expression.receiver, "value", scope)})`,
                    held: "value",
                };
            case "has-private":
                return {
                    cpp: `bbl::ir::has_private(${this.expression(expression.object, "value", scope)}, ${this.privateNames.get(expression.name)!})`,
                    held: "boolean",
                };
            case "private":
                if (expression.optional)
                    return refuse(
                        node,
                        "An optional link outside its optional chain is not spelled.",
                    );
                return this.privateRead(
                    this.expression(expression.object, "value", scope),
                    expression.name,
                    scope,
                    node,
                );
            case "regexp":
                return {
                    cpp: regexpLiteralCpp(
                        expression.pattern,
                        expression.flags,
                        // A literal's source is its text between its slashes.
                        stringLiteral(
                            node
                                .getText()
                                .slice(1, node.getText().lastIndexOf("/")),
                        ),
                        "literals",
                        { refuse: (message) => refuse(node, message) },
                    ),
                    held: "value",
                };
            // The pin's `wgsl` tag is a template literal's join (`pinnedWgslTemplate`).
            case "tagged-template":
                return pinnedWgslTemplate(expression)
                    ? this.template(
                          {
                              node: expression.node,
                              type: expression.type,
                              kind: "template",
                              strings: expression.strings,
                              values: expression.values,
                          },
                          scope,
                      )
                    : refuse(node, "A tagged template is not spelled yet.");
            // A yield is a statement (`yieldStatement`): its value is what `next(v)` passes in.
            case "yield":
                return refuse(
                    node,
                    "The value of a yield (what next(v) passes in) is not spelled yet.",
                );
            case "optional-chain":
                return this.optionalChain(expression.value, kind, scope, node);
            case "property": {
                if (expression.optional)
                    return refuse(
                        node,
                        "An optional link outside its optional chain is not spelled.",
                    );
                // A field of the struct a call's body returns by value.
                const owner = unview(expression.object);
                if (this.stackStructs.calls.has(owner)) {
                    const struct = this.stackStruct(owner, scope);
                    const member = this.nativeField(
                        structOf(struct.held)!,
                        expression.name,
                        node,
                    );
                    return {
                        cpp: `${struct.cpp}.${member.cpp}`,
                        held: member.held,
                    };
                }
                // A field of a struct on the stack, read through the
                // local's address: its own, whatever an engine object's
                // property of that name is.
                if (
                    owner.kind === "local" &&
                    this.stackStructs.locals.has(owner.local)
                ) {
                    const struct = this.readLocal(owner.local, scope, node);
                    const member = this.nativeField(
                        structOf(struct.held)!,
                        expression.name,
                        node,
                    );
                    return {
                        cpp: `${struct.cpp}->${member.cpp}`,
                        held: member.held,
                    };
                }
                // A read the engine reach spelled whole, its object unread.
                const whole =
                    this.engineProgram &&
                    this.engine(node, scope).wholeRead(expression);
                if (whole)
                    return this.engineResult(
                        whole,
                        this.heldOf(expression),
                        node,
                    );
                const surface = this.surfaceCanvasRead(expression, scope);
                if (surface) return surface;
                const path = this.enginePathRead(expression, scope);
                if (path) return path;
                // A lane's component of an engine object (`mesh.position.y`).
                const lane = this.engineVectorComponentRead(expression, scope);
                if (lane) return lane;
                const target = this.renderTaskTargetRead(expression, scope);
                if (target) return target;
                // A dynamic CSSStyleDeclaration (e.g. `getComputedStyle(el)` or
                // a parameter accepting either `el.style` or a computed style):
                // dispatch between retained element inline style and JS object read.
                if (
                    domViewOf(expression.object) === "style" &&
                    this.heldOf(expression.object) === "value"
                ) {
                    const styleVal = this.expression(
                        expression.object,
                        "value",
                        scope,
                    );
                    const engineCpp = this.intrinsicSpelling(
                        node,
                        scope,
                    ).engine();
                    const cssProp = stringLiteral(
                        nativeUiStyleProperty(expression.name),
                    );
                    const jsProp = stringLiteral(expression.name);
                    const cache = this.cache("PropertyCache");
                    if (engineCpp) {
                        return {
                            cpp: `[&](const bbl::ir::Value& s) -> std::string { if (const auto h = bbl::ir::engine_handle_if<bbl::UiElementRef>(s)) return ${uiGetStylePropertyCpp(engineCpp, "*h", cssProp)}; return bbl::ir::to_string(bbl::ir::get(s, ${jsProp}, ${cache})); }(${styleVal})`,
                            held: "string",
                        };
                    }
                    return {
                        cpp: `bbl::ir::to_string(bbl::ir::get(${styleVal}, ${jsProp}, ${cache}))`,
                        held: "string",
                    };
                }
                // An engine object's property is the engine's.
                if (this.engineTypeOf(expression.object, true))
                    return this.engineResult(
                        this.engine(node, scope).read(
                            this.propertyObjectOperand(
                                expression.object,
                                scope,
                            ),
                            expression.name,
                            expression,
                        ),
                        this.heldOf(expression),
                        node,
                    );
                const kindRead = this.engineKindRead(expression, scope);
                if (kindRead) return kindRead;
                const object = this.spell(expression.object, scope);
                return this.propertyRead(
                    expression.object.kind === "local"
                        ? { ...object, local: expression.object.local }
                        : object,
                    expression.name,
                    node,
                    expression,
                    scope.selecting ? scope.selectorReads : undefined,
                    scope.selecting ? scope.selectorValues : undefined,
                );
            }
            case "element": {
                if (expression.optional)
                    return refuse(
                        node,
                        "An optional link outside its optional chain is not spelled.",
                    );
                // A read the engine reach spelled whole, its object unread.
                const whole =
                    this.engineProgram &&
                    this.engine(node, scope).wholeRead(expression, () =>
                        this.engineOperand(expression.index, scope),
                    );
                if (whole)
                    return this.engineResult(
                        whole,
                        this.heldOf(expression),
                        node,
                    );
                const named = this.namedEngineRead(expression, scope);
                if (named) return named;
                const container = this.unwrapNativeHeld(
                    held(this.storage.representation(expression.object)),
                );
                // A map entry's key or value.
                const entry = entryOf(container);
                if (entry) {
                    const at = constantIndex(expression.index);
                    if (at !== 0 && at !== 1)
                        return refuse(
                            node,
                            "A native map entry is read at its index 0 or 1.",
                        );
                    const object = this.operand(expression.object, scope);
                    return this.sequenced([object], ([pair]) => ({
                        cpp: `${pair!}.${at === 0 ? "first" : "second"}`,
                        held: at === 0 ? entry.key : entry.value,
                    }));
                }
                const record = structOf(container);
                if (record !== undefined) {
                    const object = this.presentNativeOperand(
                        this.operand(expression.object, scope),
                        node,
                    );
                    // A tuple's element at a constant index: its field.
                    const at = constantIndex(expression.index);
                    if (
                        at !== undefined &&
                        this.nativeStruct(record).length !== undefined
                    ) {
                        const field = this.nativeField(
                            record,
                            String(at),
                            node,
                        );
                        return this.sequenced([object], ([values]) => ({
                            cpp: `${values!}->${field.cpp}`,
                            held: field.held,
                        }));
                    }
                    const index = this.operand(expression.index, scope);
                    // At a key its type names a field of: that field.
                    const names = stringLiteralValues(expression.index.type);
                    if (names) {
                        const kind = held(
                            this.storage.representation(expression),
                        );
                        return this.sequenced(
                            [object, index],
                            ([values, key]) => ({
                                cpp: this.keyedFieldRead(
                                    record,
                                    values!,
                                    this.convert(
                                        key!,
                                        index.held,
                                        "string",
                                        node,
                                    ),
                                    names,
                                    kind,
                                    node,
                                ),
                                held: kind,
                            }),
                        );
                    }
                    return this.sequenced([object, index], ([values, key]) =>
                        this.recordRead(
                            record,
                            values!,
                            key!,
                            index.held,
                            held(this.storage.representation(expression)),
                            node,
                        ),
                    );
                }
                const elements =
                    indexedElements(container) ?? variantNumbers(container);
                if (elements)
                    return this.nativeElementRead(expression, elements, scope);
                this.dynamicReceiver(
                    expression.object,
                    "An element read",
                    node,
                );
                // A string a function indexes, through its code units.
                const indexed = unview(expression.object);
                if (
                    indexed.kind === "local" &&
                    this.hasStringIndex(scope.function, indexed.local) &&
                    this.heldOf(expression.index) === "number"
                )
                    return {
                        cpp: `bbl::ir::string_element(${this.localName(indexed.local)}_units, ${this.expression(expression.index, "number", scope)})`,
                        held: "value",
                    };
                const object = this.operand(expression.object, scope);
                const key = this.operand(expression.index, scope);
                const boxedArray =
                    object.held === "value" && key.held === "number";
                return this.sequenced([object, key], ([held, value]) => {
                    if (
                        boxedArray &&
                        this.storage.mayBox(expression.object).length > 0
                    )
                        return this.boxedNativeRead(
                            expression,
                            [
                                (held === object.cpp
                                    ? object.borrowed
                                    : undefined) ?? held!,
                                value!,
                            ],
                            ([from, at]) =>
                                this.elementRead(
                                    { cpp: from!, held: "value" },
                                    { cpp: at!, held: "number", simple: true },
                                    node,
                                    true,
                                    expression.object.type,
                                ),
                            (native, [values, at]) => {
                                const elements = indexedElements(native);
                                return (
                                    elements &&
                                    this.nativeElement(
                                        values!,
                                        at!,
                                        elements,
                                        this.heldOf(expression),
                                        node,
                                    )
                                );
                            },
                        );
                    return this.elementRead(
                        {
                            cpp: held!,
                            held: object.held,
                            // Read in place (no temporary took it first).
                            ...(held === object.cpp && object.borrowed
                                ? { borrowed: object.borrowed }
                                : {}),
                        },
                        {
                            cpp: value!,
                            held: key.held,
                            ...(value === key.cpp
                                ? {
                                      ...(key.identifier
                                          ? { identifier: true as const }
                                          : {}),
                                      ...(key.simple
                                          ? { simple: true as const }
                                          : {}),
                                  }
                                : { identifier: true as const }),
                        },
                        node,
                        !key.effects || key.constant,
                        expression.object.type,
                        key.held === "number"
                            ? this.typedHandle(expression.object, scope)
                            : undefined,
                    );
                });
            }
            case "call":
                return this.call(expression, scope);
            case "new":
                return this.construction(expression, scope);
            // A library construction (`new Error(m)`) is its intrinsic row.
            case "new-intrinsic":
                return this.intrinsicCall(
                    expression.name,
                    undefined,
                    expression.arguments,
                    scope,
                    expression,
                );
            case "object":
                return this.objectLiteral(expression, scope);
            case "array":
                return this.arrayLiteral(expression, scope);
            case "closure": {
                // A native closure is its cells; a FunctionRef is a typed trampoline + optional GC env.
                // One made in a dynamic place is boxed there: the same function wherever it is native.
                const kind = this.madeOf(expression);
                if (
                    this.isNativeCallable(kind) &&
                    this.heldOf(expression) === "value"
                )
                    return {
                        cpp: this.boxNative(
                            this.nativeClosure(expression, kind, scope).cpp,
                            kind,
                            node,
                        ),
                        held: "value",
                    };
                return this.nativeClosure(expression, kind, scope);
            }
            case "unary": {
                // `typeof context.createStereoPanner`: a method the
                // platform declares on an engine object, a function.
                const tested = unview(expression.operand);
                const declaration =
                    tested.kind === "property"
                        ? tested.type.getSymbol()?.declarations?.[0]
                        : undefined;
                if (
                    expression.operator === "typeof" &&
                    tested.kind === "property" &&
                    !tested.optional &&
                    this.engineTypeOf(tested.object) &&
                    declaration &&
                    ts.isMethodSignature(declaration) &&
                    declarationOrigin(declaration) === "dom"
                )
                    return {
                        cpp: hasEffects(tested.object, true)
                            ? `(static_cast<void>(${this.unconverted(tested.object, scope).cpp}), std::string("function"))`
                            : 'std::string("function")',
                        held: "string",
                    };
                // `typeof ResizeObserver`: a Window interface native
                // represents; `typeof navigator.getGamepads`: a function it
                // calls.
                const represented =
                    expression.operator === "typeof" && tested.kind === "global"
                        ? (windowInterfaceTypeof(
                              tested.name,
                              this.engineProgram?.facts.realm
                                  ? { namespace: undefined }
                                  : undefined,
                          ) ??
                          (tested.name.includes(".") &&
                          IR_INTRINSICS.has(tested.name) &&
                          tested.type.getCallSignatures().length > 0
                              ? "function"
                              : undefined))
                        : undefined;
                const native =
                    expression.operator === "typeof"
                        ? nativeTypeof(expression.operand)
                        : undefined;
                if (represented ?? native)
                    return {
                        cpp: `std::string(${stringLiteral((represented ?? native)!)})`,
                        held: "string",
                    };
                return this.unary(
                    expression.operator,
                    expression.operator === "typeof"
                        ? this.unconverted(expression.operand, scope)
                        : this.operand(
                              expression.operand,
                              scope,
                              expression.operator === "!",
                          ),
                    node,
                );
            }
            case "binary":
                // The class operand of instanceof is a class of the program, not a value.
                if (expression.operator === "instanceof")
                    return this.instanceOf(
                        this.operand(expression.left, scope),
                        expression.right,
                        node,
                        scope,
                    );
                return (
                    this.pointerLockComparison(expression, scope) ??
                    this.binary(
                        expression.operator,
                        ...this.binaryOperands(expression, scope),
                        node,
                        expression,
                    )
                );
            case "logical": {
                const rightConst = constantOf(expression.right);
                const rightCheap =
                    (rightConst !== undefined &&
                        (typeof rightConst.value === "number" ||
                            typeof rightConst.value === "boolean")) ||
                    (expression.right.kind === "local" &&
                        !this.celled(expression.right.local) &&
                        !this.globals.has(expression.right.local) &&
                        (this.localHeld(expression.right.local) === "number" ||
                            this.localHeld(expression.right.local) ===
                                "boolean"));
                return this.logical(
                    expression.operator,
                    this.spell(expression.left, scope, true),
                    this.spell(expression.right, scope),
                    kind,
                    node,
                    rightCheap,
                );
            }
            case "conditional": {
                // Flatten right-nested conditional chains (`a ? x : b ? y : ...`)
                // into a single immediate lambda with flat `if (...) return ...;`
                // statements once deep enough, so multi-variant case-split chains
                // stay below MSVC's 128-level nested block/expression limit (C1061)
                // without altering small 1-3 arm ternaries.
                const branches: {
                    test: IrExpression;
                    then: IrExpression;
                }[] = [];
                let tail: IrExpression = expression;
                while (tail.kind === "conditional") {
                    branches.push({ test: tail.test, then: tail.then });
                    tail = tail.otherwise;
                }
                if (branches.length >= 4) {
                    const cachesBefore = this.caches.length;
                    const tempsBefore = this.temporaries;
                    const selector = this.selectorScope(scope, branches);
                    const localSelectorReads =
                        !selector && branches.length >= 16
                            ? new Map<string, string>()
                            : undefined;
                    const selectorValues: SelectorValueCache | undefined =
                        (selector || localSelectorReads) &&
                        this.canHoistSelectorValues(branches)
                            ? {
                                  entries: new Map(),
                                  localIndex: selector !== undefined,
                              }
                            : undefined;
                    const testScope: Scope = selector
                        ? {
                              ...selector,
                              selectorValues,
                          }
                        : localSelectorReads
                          ? {
                                ...scope,
                                selectorReads: localSelectorReads,
                                selectorValues,
                                selecting: true,
                            }
                          : { ...scope, selectorValues: undefined };
                    const factored = this.factorConditionalArms(
                        branches.map((branch) => branch.then),
                        tail,
                        scope,
                    );
                    const armScope: Scope = factored.map.size
                        ? { ...scope, factoredCalls: factored.map }
                        : scope;
                    const allArms = [
                        ...branches.map((branch) => branch.then),
                        tail,
                    ];
                    const classes: IrExpression[] = [];
                    const armClass: number[] = [];
                    for (const arm of allArms) {
                        let found = -1;
                        for (let c = 0; c < classes.length; c++) {
                            if (
                                this.sameLoweredExpr(classes[c]!, arm, armScope)
                            ) {
                                found = c;
                                break;
                            }
                        }
                        if (found < 0) {
                            found = classes.length;
                            classes.push(arm);
                        }
                        armClass.push(found);
                    }
                    const {
                        value: { tests, classCpp },
                        awaitNode: branchAwait,
                    } = this.trackAwait(() => ({
                        tests: branches.map((branch) =>
                            this.test(branch.test, testScope),
                        ),
                        classCpp: classes.map((rep) =>
                            this.expression(rep, kind, armScope),
                        ),
                    }));
                    const emitted = branches.map((_, index) => ({
                        test: tests[index]!,
                        then: classCpp[armClass[index]!]!,
                    }));
                    const tailClass = armClass[branches.length]!;
                    const otherwise = classCpp[tailClass]!;
                    if (branchAwait === undefined) {
                        const localPrologue: string[] = [];
                        for (const cacheName of localSelectorReads?.values() ??
                            [])
                            localPrologue.push(
                                `[[maybe_unused]] auto& ${cacheName} = ${this.cache("PropertyCache")};`,
                            );
                        if (!selector && selectorValues)
                            localPrologue.push(
                                ...this.selectorValuePrologue(
                                    selectorValues.entries,
                                ),
                            );
                        localPrologue.push(...factored.helpers);
                        let body: string;
                        if (selector) {
                            body = this.selectedBranch(
                                scope,
                                emitted,
                                otherwise,
                                selectorValues?.entries,
                            );
                        } else if (classes.length === 1) {
                            const runTests = tests.map(
                                (test) => `if (${test.cpp}) return;`,
                            );
                            body = `[&]() -> void {\n${runTests.join("\n")}\n}();\nreturn ${otherwise};`;
                        } else if (classes.length < allArms.length) {
                            const pickLines = tests.map(
                                (test, index) =>
                                    `if (${test.cpp}) return ${armClass[index]!};`,
                            );
                            const cases = classCpp.flatMap((cpp, classIndex) =>
                                classIndex === tailClass
                                    ? []
                                    : [`case ${classIndex}: return ${cpp};`],
                            );
                            body = `switch ([&]() -> int {\n${pickLines.join("\n")}\nreturn ${tailClass};\n}()) {\n${cases.join("\n")}\ndefault: return ${otherwise};\n}`;
                        } else {
                            body = [
                                ...emitted.map(
                                    ({ test, then }) =>
                                        `if (${test.cpp}) return ${then};`,
                                ),
                                `return ${otherwise};`,
                            ].join("\n");
                        }
                        const fullBody = localPrologue.length
                            ? `${localPrologue.join("\n")}\n${body}`
                            : body;
                        return {
                            cpp: this.immediate(
                                this.heldType(kind),
                                `\n${fullBody}\n`,
                                undefined,
                            ),
                            held: kind,
                        };
                    }
                    // Fallback when an arm awaits: rewind caches/temps from the
                    // discarded pass and re-emit without local lambda-scoped
                    // helpers/selector reads so the ternary stays valid in the coroutine.
                    if (localSelectorReads?.size || factored.helpers.length) {
                        this.caches.length = cachesBefore;
                        this.temporaries = tempsBefore;
                        const fallback = this.trackAwait(() => ({
                            emitted: branches.map((branch) => ({
                                test: this.test(branch.test, scope),
                                then: this.expression(branch.then, kind, scope),
                            })),
                            otherwise: this.expression(tail, kind, scope),
                        }));
                        let cpp = fallback.value.otherwise;
                        for (
                            let i = fallback.value.emitted.length - 1;
                            i >= 0;
                            i--
                        ) {
                            const { test, then } = fallback.value.emitted[i]!;
                            cpp = `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${cpp})`;
                        }
                        return {
                            cpp,
                            held: kind,
                            ...(fallback.awaitNode !== undefined
                                ? { awaitNode: fallback.awaitNode }
                                : {}),
                        };
                    }
                    let cpp = otherwise;
                    for (let i = emitted.length - 1; i >= 0; i--) {
                        const { test, then } = emitted[i]!;
                        cpp = `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${cpp})`;
                    }
                    return {
                        cpp,
                        held: kind,
                        awaitNode: branchAwait,
                    };
                }
                const {
                    value: { test, then, otherwise },
                    awaitNode: branchAwait,
                } = this.trackAwait(() => ({
                    test: this.test(expression.test, scope),
                    then: this.expression(expression.then, kind, scope),
                    otherwise: this.expression(
                        expression.otherwise,
                        kind,
                        scope,
                    ),
                }));
                // A value of a class type is returned from an `if`: the static
                // analyzer loses the destruction of a `?:`'s class prvalue
                // and reports its allocation leaked
                // (clang-analyzer-cplusplus.NewDeleteLeaks). A branch that
                // awaits stays in the coroutine, as a `?:`.
                const classType =
                    kind === "value" ||
                    kind === "string" ||
                    kind === "bigint" ||
                    optionalOf(kind) !== undefined;
                if (classType && branchAwait === undefined)
                    return {
                        cpp: this.immediate(
                            this.heldType(kind),
                            `if (${test.cpp}) return ${then}; return ${otherwise};`,
                            undefined,
                        ),
                        held: kind,
                    };
                return {
                    cpp: `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${otherwise})`,
                    held: kind,
                    ...(branchAwait ? { awaitNode: branchAwait } : {}),
                };
            }
            case "assign":
                return this.assignment(expression, kind, scope);
            case "update":
                return this.update(expression, kind, scope);
            case "template":
                return this.template(expression, scope);
            case "await": {
                if (!scope.async)
                    return refuse(node, "An await outside an async function.");
                this.recordAwait(node);
                // The call of an async function whose promise stays native:
                // its coroutine's native promise, awaited directly.
                const awaited = unview(expression.value);
                if (
                    awaited.kind === "call" &&
                    awaited.callee.kind === "function" &&
                    this.storage.settled(awaited.callee.function)
                ) {
                    const called = this.call(awaited, scope, true);
                    return {
                        cpp: `(co_await ${called.cpp})`,
                        held: called.held,
                        awaitNode: node,
                    };
                }
                const closedTargets =
                    awaited.kind === "call"
                        ? this.storage.closedMethodTargets(awaited)
                        : undefined;
                if (
                    awaited.kind === "call" &&
                    closedTargets !== undefined &&
                    closedTargets.length === 1 &&
                    this.storage.settled(closedTargets[0]!.fn) !== undefined
                ) {
                    const called = this.call(awaited, scope);
                    const inner = promiseOf(this.unwrapNativeHeld(called.held));
                    if (inner !== undefined) {
                        const present = this.presentNative(called, node);
                        return {
                            cpp: `(co_await ${present.cpp})`,
                            held: inner,
                            awaitNode: node,
                        };
                    }
                }
                const spelled = this.spell(expression.value, scope);
                const inner = promiseOf(this.unwrapNativeHeld(spelled.held));
                if (inner !== undefined) {
                    const present = this.presentNative(spelled, node);
                    return {
                        cpp: `(co_await ${present.cpp})`,
                        held: inner,
                        awaitNode: node,
                    };
                }
                // A native value no promise is among: itself, a turn later.
                if (nativeHeld(spelled.held) && !variantOf(spelled.held))
                    return {
                        cpp: `(co_await bbl::js::Promise<${this.heldType(spelled.held)}>::resolved(${spelled.cpp}))`,
                        held: spelled.held,
                        awaitNode: node,
                    };
                return {
                    cpp: `(co_await bbl::ir::awaited(${this.convertSpelled(spelled, "value", node)}))`,
                    held: "value",
                    awaitNode: node,
                };
            }
            case "view": {
                // A literal of a Texture2D's GPU parts cast to one (`TEXTURE2D_PARTS`),
                // or a facade wrapping a RenderTarget's `_colorView`.
                const isTextureView =
                    this.engineTypeOf(expression) === "texture";
                const parts = isTextureView
                    ? objectFields(expression.value)
                    : undefined;
                if (parts && texture2DParts(parts))
                    return this.engineResult(
                        this.engine(node, scope).partsTexture(
                            (name) =>
                                this.engineOperand(parts.get(name)!, scope),
                            node,
                        ),
                        kind,
                        node,
                    );
                const rtWrap = isTextureView
                    ? renderTargetColorWrap(expression.value, scope.visible)
                    : undefined;
                if (rtWrap)
                    return this.engineResult(
                        this.engine(node, scope).renderTargetColorTexture(
                            this.engineOperand(rtWrap, scope),
                            node,
                        ),
                        kind,
                        node,
                    );
                return this.spell(expression.value, scope);
            }
            case "sequence": {
                const parts = expression.expressions.map((part) =>
                    this.spell(part, scope),
                );
                const last = parts.at(-1) ?? refuse(node, "An empty sequence.");
                return {
                    cpp: `(${[...parts.slice(0, -1).map((part) => `static_cast<void>(${part.cpp})`), last.cpp].join(", ")})`,
                    held: last.held,
                };
            }
        }
    }

    private constant(value: IntrinsicConstant): Spelled {
        switch (typeof value) {
            case "number":
                return {
                    cpp: numberLiteral(value),
                    held: "number",
                    simple: true,
                };
            case "string":
                return {
                    cpp: `std::string(${stringLiteral(value)})`,
                    held: "string",
                    simple: true,
                };
            case "boolean":
                return { cpp: String(value), held: "boolean", simple: true };
            case "bigint":
                return {
                    cpp: `bbl::js::BigInt::from_string(${stringLiteral(value.toString())})`,
                    held: "bigint",
                    simple: true,
                };
            default:
                return {
                    cpp: value === null ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP,
                    held: "value",
                    simple: true,
                    absent: value === null ? "null" : "undefined",
                };
        }
    }

    /**
     * `object.name`: through the object's shape, with the site's inline
     * cache. The one owner of property reads (a proven single-layout site's
     * direct field access comes here).
     */
    private propertyRead(
        object: Spelled & Pick<Operand, "local">,
        name: string,
        node: ts.Node,
        site?: (IrExpression | IrPlace) & { kind: "property" },
        selectorReads?: Map<string, string>,
        selectorValues?: SelectorValueCache,
    ): Spelled {
        const canvas = site && offscreenMember(site);
        if (canvas) {
            this.bodyHeaders.push(IR_CANVAS_HEADER);
            const self = this.boxed(object, node);
            if (canvas === "OffscreenCanvasRenderingContext2D") {
                if (name === "canvas")
                    return {
                        cpp: `bbl::ir::offscreen_context(${self})`,
                        held: heldHandle("offscreen-canvas"),
                    };
                return (
                    offscreen2DReadCpp(self, name) ??
                    refuse(node, `Offscreen 2D ${name} is not supported.`)
                );
            } else if (name === "width" || name === "height") {
                return {
                    cpp:
                        canvas === "ImageBitmap"
                            ? `bbl::ir::image_bitmap(${self}).${name}()`
                            : offscreenCanvasSizeCpp(
                                  `bbl::ir::offscreen_canvas(${self})`,
                                  name,
                              ),
                    held: "number",
                };
            }
        }
        if (object.held === "string" && name === "length")
            return {
                cpp: jsStringLength(object.cpp),
                held: "number",
            };
        // A native struct's field; a native array's length; a native variant's common field.
        object = this.presentNative(object, node);
        const objVariant = variantOf(object.held);
        if (objVariant && objVariant.absent === "none") {
            if (
                name === "length" &&
                objVariant.members.every(
                    (m) =>
                        m === "string" ||
                        elementsOf(m) !== undefined ||
                        typedOf(m) !== undefined ||
                        (structOf(m) !== undefined &&
                            this.nativeStruct(structOf(m)!).length !==
                                undefined),
                )
            ) {
                const arms = objVariant.members.map((m) => {
                    const cppType = this.heldType(m);
                    const expr =
                        m === "string"
                            ? "bbl::js::string_length(item)"
                            : structOf(m) !== undefined
                              ? `${this.nativeStruct(structOf(m)!).length!.toFixed(1)}`
                              : "static_cast<double>(item.size())";
                    return `if constexpr (std::is_same_v<U, ${cppType}>) return ${expr};`;
                });
                return {
                    cpp: `std::visit([](const auto& item) -> double { using U = std::decay_t<decltype(item)>; ${arms.join(" else ")} }, ${object.cpp})`,
                    held: "number",
                };
            }
            if (objVariant.members.every((m) => structOf(m) !== undefined)) {
                interface Arm {
                    cppType: string;
                    expr: string;
                    /** Undefined: a field nothing sets. */
                    held: Held | undefined;
                }
                let runsGetter = false;
                const perArm = objVariant.members.map((m): Arm => {
                    const sid = structOf(m)!;
                    const getter = this.nativeAccessor(sid, name)?.get;
                    runsGetter ||= getter !== undefined;
                    if (getter)
                        return {
                            cppType: this.heldType(m),
                            expr: `${this.functionNames.get(getter)!}(item)`,
                            held: held(this.resultRepresentation(getter)),
                        };
                    const structMeta = this.nativeStruct(sid);
                    const unnamed = this.unnamedRead(sid, "item", name);
                    if (unnamed)
                        return {
                            cppType: this.heldType(m),
                            expr: unnamed,
                            held: "value",
                        };
                    if (
                        isNeverSet(
                            structMeta,
                            this.structField(sid, name)?.field,
                        )
                    )
                        return {
                            cppType: this.heldType(m),
                            expr: UNDEFINED_VALUE_CPP,
                            held: undefined,
                        };
                    const field = this.nativeField(sid, name, node);
                    return {
                        cppType: this.heldType(m),
                        expr: `item->${field.cpp}`,
                        held: field.held,
                    };
                });
                const kinds = perArm.flatMap((arm) => arm.held ?? []);
                const resultHeld =
                    kinds.length === perArm.length &&
                    kinds.every((kind) => heldEquals(kind, kinds[0]!))
                        ? kinds[0]!
                        : joinHeld(
                              kinds,
                              new Set(
                                  kinds.length < perArm.length
                                      ? (["undefined"] as const)
                                      : [],
                              ),
                          );
                const resultType = this.heldType(resultHeld);
                const branches = perArm.map(
                    (arm) =>
                        `if constexpr (std::is_same_v<U, ${arm.cppType}>) return ${arm.held ? this.convert(arm.expr, arm.held, resultHeld, node) : this.convert(arm.expr, "value", resultHeld, node, "undefined")};`,
                );
                return {
                    cpp: `std::visit([](const auto& item) -> ${resultType} { using U = std::decay_t<decltype(item)>; ${branches.join(" else ")} }, ${runsGetter ? this.receiverArgument(object) : object.cpp})`,
                    held: resultHeld,
                };
            }
        }
        const struct = structOf(object.held);
        // A tuple's length: the one its literals share.
        const tupleLength =
            struct === undefined ? undefined : this.nativeStruct(struct).length;
        if (name === "length" && tupleLength !== undefined)
            return {
                cpp: `(static_cast<void>(${object.cpp}), ${tupleLength.toFixed(1)})`,
                held: "number",
            };
        if (struct !== undefined) {
            const getter = this.nativeAccessor(struct, name)?.get;
            if (getter)
                return {
                    cpp: `${this.functionNames.get(getter)!}(${this.receiverArgument(object)})`,
                    held: held(this.resultRepresentation(getter)),
                };
            // A field read at once reads its object in place.
            const from = object.borrowed ?? object.cpp;
            const structMeta = this.nativeStruct(struct);
            const fieldMeta = this.structField(struct, name)?.field;
            // An engine operation's own read of a getter every object has:
            // the program's reads call it as a method (`callLiteralMembers`).
            const accessor = this.structField(struct, getterField(name));
            if (
                (!fieldMeta || fieldMeta.neverSet) &&
                accessor &&
                !accessor.field.unset
            )
                return this.nativeGetterRead(
                    struct,
                    from,
                    accessor.field.name,
                    node,
                );
            if (isNeverSet(structMeta, fieldMeta)) {
                const temp = this.temporary();
                const unnamed = this.unnamedRead(struct, temp, name);
                if (structMeta.absent !== "none") {
                    return {
                        cpp: `[&](const auto& ${temp}) -> bbl::ir::Value { if (!${temp}) bbl::ir::throw_value(bbl::ir::make_error("TypeError", "Cannot read properties of ${structMeta.absent === "null" ? "null" : "undefined"} (reading '${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}')")); return ${unnamed ?? UNDEFINED_VALUE_CPP}; }(${from})`,
                        held: "value",
                        ...(unnamed ? {} : { absent: "undefined" as const }),
                    };
                }
                if (unnamed)
                    return {
                        cpp: `[&](const auto& ${temp}) -> bbl::ir::Value { return ${unnamed}; }(${from})`,
                        held: "value",
                    };
                return {
                    cpp: `(static_cast<void>(${from}), ${UNDEFINED_VALUE_CPP})`,
                    held: "value",
                    absent: "undefined",
                };
            }
            const field = this.nativeField(struct, name, node);
            const absent =
                site &&
                "type" in site &&
                nativeHeld(this.unwrapNativeHeld(field.held))
                    ? this.storage.absentRead(site)
                    : undefined;
            if (absent)
                return {
                    cpp: `(static_cast<void>(${from}), ${absent === "null" ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP})`,
                    held: "value",
                    absent,
                };
            const read = `${from}->${field.cpp}`;
            // A function an object keeps is called where it is, its
            // environment not copied, while what holds the object does.
            if (
                fieldMeta?.fixed &&
                this.unchanging.has(from) &&
                closureOf(this.unwrapNativeHeld(field.held)) !== undefined
            )
                this.unchanging.add(read);
            return {
                cpp: read,
                held: field.held,
                ...(fieldMeta?.neverSet === true && field.held === "value"
                    ? { absent: "undefined" as const }
                    : {}),
            };
        }
        if (object.held === "json")
            return {
                cpp: `${asOperand(object, CPP_PRECEDENCE.postfix)}.read_property(${stringLiteral(name)})`,
                held: "json",
            };
        const values = dictionaryOf(object.held);
        if (values)
            return this.dictionaryRead(
                object.cpp,
                `std::string(${stringLiteral(name)})`,
                values,
            );
        // A native container's size, length or byte range
        // (`nativeContainerProperty`).
        const container =
            (entriesOf(object.held) && !entriesOf(object.held)?.weak) ||
            membersOf(object.held)
                ? "collection"
                : object.held === "dataview"
                  ? "dataview"
                  : typedOf(object.held)
                    ? "typed"
                    : elementsOf(object.held)
                      ? "array"
                      : undefined;
        if (container) {
            const member = nativeContainerProperty(container, name);
            if (!member)
                return refuse(
                    node,
                    `A native ${container === "collection" ? "map's or set's" : container === "dataview" ? "DataView's" : "array's"} '${name}' is not spelled yet.`,
                );
            return {
                cpp: `static_cast<double>(${object.cpp}.${member}())`,
                held: "number",
            };
        }
        const receiver = this.receiver(object, node);
        // An array's length, read off its elements.
        if (
            name === "length" &&
            site &&
            this.storage.representation(site.object).kind === "array"
        )
            return {
                cpp: `bbl::ir::length_of(${receiver})`,
                held: "number",
            };
        const key = stringLiteral(name);
        // One layout reaches the object: its field's slot, guarded by its
        // shape (`IrStorage.field`), with no per-site TLS cache.
        const field = site && this.fieldSlot(site);
        if (field)
            return {
                cpp: `bbl::ir::field(${receiver}, ${field}, ${key})`,
                held: "value",
                borrowed: `bbl::ir::field_in(${receiver}, ${field}, ${key})`,
                numeric: `bbl::ir::field_number(${receiver}, ${field}, ${key})`,
                checked: `bbl::ir::field_number_checked(${receiver}, ${field}, ${key})`,
            };
        let cache: string;
        if (selectorReads) {
            const read =
                (site && selectorReadKey(site)) ??
                `bbl::ir::get(${receiver}, ${key})`;
            cache = selectorReads.get(read) ?? `bbl_read_${this.temporaries++}`;
            selectorReads.set(read, cache);
        } else cache = this.cache("PropertyCache");
        if (
            site &&
            site.name !== "setSinkId" &&
            this.nonDynamicEngineHandleObject(site.object)
        ) {
            return {
                cpp: `[&](const bbl::ir::Value& obj) -> bbl::ir::Value { return obj.is<bbl::ir::EngineObject>() ? bbl::ir::Value() : bbl::ir::get(obj, ${key}, ${cache}); }(${receiver})`,
                held: "value",
            };
        }
        if (
            selectorValues &&
            site &&
            this.isPureSelectorProperty(name) &&
            !this.isHostOrEngineReceiver(site.object)
        ) {
            const directRead = directSelectorReadKey(site);
            if (
                directRead !== undefined &&
                (!selectorValues.allowedKeys ||
                    selectorValues.allowedKeys.has(directRead))
            ) {
                let entry = selectorValues.entries.get(directRead);
                if (!entry) {
                    const id = selectorValues.localIndex
                        ? selectorValues.entries.size
                        : this.temporaries++;
                    entry = {
                        valueName: `bbl_v_${id}`,
                        getterName: `bbl_get_${id}`,
                        receiver,
                        key,
                        cache,
                    };
                    selectorValues.entries.set(directRead, entry);
                }
                const call = `${entry.getterName}()`;
                return {
                    cpp: call,
                    held: "value",
                    borrowed: call,
                    numeric: `bbl::ir::number_or_nan(${call})`,
                };
            }
        }
        const read = (from: string): Spelled => ({
            cpp: `bbl::ir::get(${from}, ${key}, ${cache})`,
            held: "value",
            borrowed: `bbl::ir::get_in(${from}, ${key}, ${cache})`,
            numeric: `bbl::ir::number_or_nan(bbl::ir::get_in(${from}, ${key}, ${cache}))`,
        });
        if (site && "type" in site && !selectorReads)
            return this.boxedNativeRead(
                site,
                [receiver],
                ([from]) => read(from!),
                (native, [self]) => {
                    const struct = structOf(native);
                    if (struct !== undefined) {
                        const meta = this.nativeStruct(struct);
                        const field = this.structField(struct, name)?.field;
                        if (this.structField(struct, getterField(name)))
                            return undefined;
                        if (
                            !this.nativeAccessor(struct, name)?.get &&
                            !(name === "length" && meta.length !== undefined) &&
                            (!field || field.neverSet)
                        )
                            return undefined;
                    }
                    return this.propertyRead(
                        { cpp: self!, held: native },
                        name,
                        node,
                    );
                },
            );
        return read(receiver);
    }

    /**
     * A read of a dynamic object that may be a native one boxed: each native
     * kind it may be (`IrStorage.mayBox`) is read as itself, `dynamic` where
     * it is none of them. `given`: the object, then the other operands, each
     * number; `native` gives none where the read is the dynamic one's.
     */
    private boxedNativeRead(
        site: IrExpression & { kind: "property" | "element" },
        given: readonly [string, ...string[]],
        dynamic: (given: readonly string[]) => Spelled,
        native: (kind: Held, given: readonly string[]) => Spelled | undefined,
    ): Spelled {
        const { node } = site;
        // A native object just boxed is read as it is.
        const source = this.conversions.get(given[0]);
        if (
            source &&
            nativeHeld(source.held) &&
            /^[\w.()>*-]+$/.test(source.cpp)
        ) {
            const direct = this.spellable(() =>
                native(source.held, [source.cpp, ...given.slice(1)]),
            );
            if (direct && direct.absent === undefined) {
                const cpp = this.spellable(() => this.boxed(direct, node));
                if (cpp !== undefined)
                    return {
                        cpp,
                        held: "value",
                        ...(direct.held === "number"
                            ? { numeric: direct.cpp }
                            : {}),
                    };
            }
        }
        const read = dynamic(given);
        const kinds = this.storage.mayBox(site.object).map(held);
        if (kinds.length === 0 || kinds.length > MAX_BOXED_KINDS) return read;
        const kind = this.heldOf(site);
        const [object, ...keys] = given.map(() => this.temporary());
        const [boxed, self] = [this.temporary(), this.temporary()];
        const arms = kinds.flatMap((each) => {
            const spelled = this.spellable(() =>
                native(each, [`(*${self})`, ...keys]),
            );
            return spelled && spelled.absent === undefined
                ? [{ kind: each, spelled }]
                : [];
        });
        const otherwise = dynamic([object!, ...keys]);
        /** The read as a `type`, of the natives `spell` spells it for. */
        const guarded = (
            type: string,
            spell: (spelled: Spelled) => string | undefined,
            rest: string,
        ): string | undefined => {
            const cases = arms.flatMap((arm) => {
                const cpp = this.spellable(() => spell(arm.spelled));
                return cpp === undefined
                    ? []
                    : [
                          `if (const auto* ${self} = ${boxed}->get_if<${this.heldType(arm.kind)}>()) return ${cpp};`,
                      ];
            });
            return cases.length === 0
                ? undefined
                : `[&](${[`const bbl::ir::Value& ${object}`, ...keys.map((key) => `double ${key}`)].join(", ")}) -> ${type} { if (const auto* ${boxed} = ${object}.get_if<bbl::ir::EngineObject>()) { ${cases.join(" ")} } return ${rest}; }(${given.join(", ")})`;
        };
        const numeric = guarded(
            "double",
            (spelled) => (spelled.held === "number" ? spelled.cpp : undefined),
            otherwise.numeric ?? `bbl::ir::number_or_nan(${otherwise.cpp})`,
        );
        const numbers = numeric ? { numeric } : {};
        if (kind === "void") return read;
        if (kind !== "value") {
            const cpp = guarded(
                this.heldType(kind),
                (spelled) => this.converted(spelled, kind, node),
                this.converted(otherwise, kind, node),
            );
            return {
                ...read,
                ...numbers,
                ...(cpp ? { directUnbox: { held: kind, cpp } } : {}),
            };
        }
        const cpp = guarded(
            "bbl::ir::Value",
            (spelled) => this.boxed(spelled, node),
            otherwise.cpp,
        );
        if (!cpp) return read;
        const checked = guarded(
            "double",
            (spelled) => (spelled.held === "number" ? spelled.cpp : undefined),
            this.converted(otherwise, "number", node),
        );
        return {
            cpp,
            held: "value",
            ...numbers,
            ...(checked ? { checked } : {}),
        };
    }

    /** What `spell` gives, or none where it refuses. */
    private spellable<T>(spell: () => T): T | undefined {
        try {
            return spell();
        } catch (error) {
            if (error instanceof IrRefusal) return undefined;
            throw error;
        }
    }

    private readonly probeHandleLocals = new Set<IrLocal>();

    /**
     * Whether an unspelled property read's receiver originates from a boxed
     * audio-context handle cast to a JS interface for optional browser feature
     * detection (e.g. `ctx.setSinkId`), which `scene_node_get` never serves.
     */
    private nonDynamicEngineHandleObject(object: IrExpression): boolean {
        const isProbeHandle = (type: ts.Type): boolean => {
            const handle = presentEngineHandleKind(type);
            if (handle === "audio-context") return true;
            if (type.isIntersection() || type.isUnion())
                return type.types.some(isProbeHandle);
            return false;
        };
        const raw = unview(object);
        if (isProbeHandle(raw.type)) return true;
        return raw.kind === "local" && this.probeHandleLocals.has(raw.local);
    }

    /**
     * The function giving a literal layout's shape, defined where emission
     * first reads it; layouts of one key list share one, as `Shape::literal`
     * does.
     */
    private literalShape(layout: IrLayout): string | undefined {
        if (layout.kind !== "literal") return undefined;
        const keys = layout.fields
            .map((field) => stringLiteral(field.name))
            .join(", ");
        const defined = this.shapesByKeys.get(keys);
        if (defined !== undefined) return defined;
        const name = `shape_${layout.id}`;
        this.shapesByKeys.set(keys, name);
        this.shapeDefinitions.push({
            name,
            proto: `const bbl::ir::Shape& ${name}();`,
            // A function-local static: built at its first use, where an
            // allocation failure is the caller's.
            body: `const bbl::ir::Shape& ${name}() { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({${keys}}); return shape; }`,
        });
        return name;
    }

    /**
     * A property site's field as `shape(), slot` where one layout reaches
     * its object (`IrStorage.field`): a literal's shape, or the shape a
     * class's constructor leaves its fields in.
     */
    private fieldSlot(site: {
        readonly object: IrExpression;
        readonly name: string;
    }): string | undefined {
        const field = this.storage.field(site);
        if (!field) return undefined;
        const layout = field.layout;
        let shape = this.literalShape(layout);
        if (!shape && layout.class) {
            const cls = layout.class;
            shape = `class_shape_${cls.id}`;
            if (!this.classShapes.has(cls))
                this.classShapes.set(
                    cls,
                    `inline const bbl::ir::Shape& ${shape}() { static const bbl::ir::Shape& shape = bbl::ir::Shape::root(&${this.classNames.get(cls)!})${layout.fields.map((each) => `.with(${stringLiteral(each.name)})`).join("")}; return shape; }`,
                );
        }
        return shape && `${shape}(), ${field.slot}`;
    }

    /**
     * The object a read reads from, boxed: a read the object is, borrowed
     * (`Spelled.borrowed`), since the read consumes it at once.
     */
    private receiver(object: Spelled, node: ts.Node): string {
        return object.borrowed ?? this.boxed(object, node);
    }

    /** `object.name = value` (the one owner of property writes), as `propertyRead`. */
    private propertyWrite(
        object: string,
        name: string,
        value: string,
        scope: Scope,
        site?: { readonly object: IrExpression; readonly name: string },
    ): string {
        const canvas = site && offscreenMember(site);
        if (
            canvas === "OffscreenCanvas" &&
            (name === "width" || name === "height")
        )
            return this.engineCpp(
                offscreenCanvasSizeStoreCpp(
                    `bbl::ir::offscreen_canvas(${object})`,
                    name,
                    `bbl::ir::to_number(${value})`,
                ),
            );
        const stored =
            canvas === "OffscreenCanvasRenderingContext2D"
                ? offscreen2DStoreCpp(object, name, value)
                : undefined;
        if (stored) {
            this.bodyHeaders.push(IR_CANVAS_HEADER);
            return `${stored};`;
        }
        const field = site && this.fieldSlot(site);
        return field
            ? `bbl::ir::set_field(${object}, ${field}, ${stringLiteral(name)}, ${value}${scope.strictness});`
            : `bbl::ir::set(${object}, ${stringLiteral(name)}, ${value}, ${this.cache("PropertyCache")}${scope.strictness});`;
    }

    /**
     * `object[index]`: an array's element directly for a number index.
     * `stateless`: the index evaluates no write (`hasEffects`, `readsNoState`).
     * `typedHandle`: the native handle sharing the elements of the typed
     * array the object is (`findTypedHandles`), which a number reads.
     */
    private elementRead(
        object: Spelled,
        index: Spelled,
        node: ts.Node,
        stateless = false,
        receiverType?: ts.Type,
        typedHandle?: string,
    ): Spelled {
        if (object.held === "json") {
            const key =
                index.held === "number" ||
                index.held === "string" ||
                index.held === "json"
                    ? index.cpp
                    : this.boxed(index, node);
            return {
                cpp: `bbl::ir::json_read_key(${object.cpp}, ${key})`,
                held: "json",
            };
        }
        const values = dictionaryOf(this.unwrapNativeHeld(object.held));
        if (values)
            return this.dictionaryRead(
                this.presentNative(object, node).cpp,
                this.convertSpelled(index, "string", node),
                values,
            );
        const key =
            index.held === "number" ? index.cpp : this.boxed(index, node);
        // A string held unboxed is indexed in place, not copied into a value.
        if (object.held === "string" && index.held === "number")
            return {
                cpp: `bbl::ir::string_element(${object.cpp}, ${key})`,
                held: "value",
            };
        // A key that writes nothing (a local, a literal, a stateless
        // computation) cannot store over a borrowed receiver before the read
        // takes it.
        const simple =
            stateless || index.identifier === true || index.simple === true;
        const receiver = simple
            ? this.receiver(object, node)
            : this.boxed(object, node);
        const lane = index.held === "number" ? typedLaneHint(receiverType) : "";
        return {
            cpp: `bbl::ir::element(${receiver}, ${key})`,
            held: "value",
            ...(index.held === "number" && simple
                ? { borrowed: `bbl::ir::element_in(${receiver}, ${key})` }
                : {}),
            ...(index.held === "number"
                ? {
                      numeric: typedHandle
                          ? `bbl::js::number_at(${typedHandle}, ${key})`
                          : `bbl::ir::element_number${lane}(${receiver}, ${key})`,
                      checked: `bbl::ir::element_number_checked${lane}(${receiver}, ${key})`,
                  }
                : {}),
        };
    }

    /**
     * A native array's element: checked to be in range where the read is
     * held as the element is (JavaScript's undefined has no native form),
     * none for a struct, undefined for a dynamic read.
     */
    private nativeElementRead(
        expression: IrExpression & { kind: "element" },
        elements: Held,
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const kind = this.heldOf(expression);
        const object = this.presentNativeOperand(
            this.operand(expression.object, scope),
            node,
        );
        const given = this.operand(expression.index, scope);
        // A key its type says is a number, held dynamically, is read as one.
        const index: Operand =
            given.held === "number" ||
            !isStaticNumberType(expression.index.type)
                ? given
                : {
                      cpp: this.numeric(given, node),
                      held: "number",
                      node: given.node,
                      effects: given.effects,
                      constant: given.constant,
                  };
        if (index.held !== "number")
            return refuse(node, "A native array's key is not a number.");
        return this.sequenced([object, index], ([values, key]) =>
            this.nativeElement(values!, key!, elements, kind, node),
        );
    }

    /** `values[key]` of a native array, both evaluated, the read held as `kind` (`nativeElementRead`). */
    private nativeElement(
        values: string,
        key: string,
        elements: Held,
        kind: Held,
        node: ts.Node,
    ): Spelled {
        // A read that may be absent held as its value or none (checked before
        // `structOf` so `optional<undefined, struct>` stays `std::nullopt` out of range).
        const optionalKind = optionalOf(kind);
        if (optionalKind && heldEquals(optionalKind.value, elements)) {
            const nullHole = this.nonNullStruct(elements) ? "<true>" : "";
            const read = `${nullHole}(${values}, ${key}`;
            return {
                cpp: `bbl::ir::native_element_optional${read})`,
                held: kind,
                element: read,
            };
        }
        if (structOf(elements) !== undefined)
            return {
                cpp: `bbl::ir::native_element_or_none(${values}, ${key})`,
                held: elements,
                borrowed: `bbl::ir::native_element_in(${values}, ${key})`,
                // None is a null its elements hold: a value tells them apart.
                ...(this.absentIsNull(elements)
                    ? {
                          asValue: () =>
                              this.convert(
                                  `bbl::ir::native_element_optional(${values}, ${key})`,
                                  orUndefined(elements),
                                  "value",
                                  node,
                              ),
                      }
                    : {}),
            };
        // One of a document's: undefined past the array's end too.
        if (elements === "json")
            return {
                cpp: `bbl::ir::native_element_optional(${values}, ${key}).value_or(bbl::js::JsonValue())`,
                held: elements,
            };
        // One that may be absent: undefined past the array's end too.
        if (optionalOf(elements)?.absent === "undefined")
            return {
                cpp: `bbl::ir::native_element_optional(${values}, ${key}).value_or(std::nullopt)`,
                held: elements,
            };
        // Another kind that holds undefined: that past the array's end.
        const absent = (variantOf(kind) ?? optionalKind)?.absent;
        if (
            kind === "value"
                ? nativeHeld(elements) || this.absentIsNull(elements)
                : (variantOf(elements) ?? optionalOf(elements)) &&
                  (absent === "undefined" || absent === "both")
        )
            return {
                cpp: this.convert(
                    `bbl::ir::native_element_optional(${values}, ${key})`,
                    {
                        kind: "optional",
                        absent: "undefined",
                        value: elements,
                    },
                    kind,
                    node,
                ),
                held: kind,
            };
        // A typed array's element reads as its number.
        const read = `bbl::js::array_index_checked(${values}, ${key}, ${siteLiteral(node)})`;
        const checked =
            elements === "number" ? `static_cast<double>(${read})` : read;
        const numbers =
            elements === "number"
                ? {
                      numeric: `bbl::ir::native_number_or_nan(${values}, ${key})`,
                  }
                : {};
        if (kind === "value" && !nativeHeld(elements)) {
            const directUnbox =
                elements === "number" ||
                elements === "string" ||
                elements === "boolean" ||
                elements === "bigint"
                    ? {
                          held: elements,
                          cpp: `bbl::ir::native_element_unbox<${this.heldType(elements)}>(${values}, ${key})`,
                      }
                    : handleOf(elements) !== undefined
                      ? {
                            held: elements,
                            cpp: this.convert(
                                `bbl::ir::native_element_optional(${values}, ${key})`,
                                {
                                    kind: "optional",
                                    absent: "undefined",
                                    value: elements,
                                },
                                elements,
                                node,
                                undefined,
                                `(${values}, ${key}`,
                            ),
                        }
                      : undefined;
            return {
                cpp: `bbl::ir::native_element(${values}, ${key})`,
                held: "value",
                ...numbers,
                ...(directUnbox ? { directUnbox } : {}),
                ...(elements === "number" ? { checked } : {}),
            };
        }
        return { cpp: checked, held: elements, ...numbers };
    }

    // ── places ────────────────────────────────────────────────────────

    /**
     * A place an assignment stores to. `settled`: nothing the assignment
     * evaluates after its object (a key, the stored value) has an effect,
     * so a native holder is read in place (`nativeHolder`).
     */
    private place(
        target: IrPlace,
        scope: Scope,
        node: ts.Node,
        settled = false,
    ): SpelledPlace {
        const { value, awaitNode } = this.trackAwait(() =>
            this.spellPlace(target, scope, node, settled),
        );
        return awaitNode ? { ...value, awaitNode } : value;
    }

    private spellPlace(
        target: IrPlace,
        scope: Scope,
        node: ts.Node,
        settled: boolean,
    ): SpelledPlace {
        switch (target.kind) {
            case "local":
            case "static": {
                const name =
                    target.kind === "static"
                        ? this.localName(target.local)
                        : this.localReference(target.local, scope, node);
                return {
                    prelude: [],
                    read: name,
                    write: (value) => `${name} = ${value};`,
                    held: this.localHeld(target.local),
                    lvalue: true,
                };
            }
            case "property": {
                // A library global's member (`Math.random = seed`,
                // `globalThis.fetch = wrapped`): a stage that owns it (a
                // node-particle seed, a browser helper's erasure) consumes
                // the store before emission.
                const library = unview(target.object);
                // A navigating page's location: this document with another
                // query, or another URL.
                const program = this.engineProgram;
                if (
                    library.kind === "global" &&
                    library.name === "location" &&
                    (target.name === "search" || target.name === "href") &&
                    program
                ) {
                    const member = target.name;
                    return {
                        prelude: [],
                        get read(): string {
                            return (
                                program.runtimeLocation?.[member] ??
                                refuse(
                                    node,
                                    `A compound store to a location.${member} generation knows is not spelled.`,
                                )
                            );
                        },
                        write: (value) =>
                            `${windowLocationStoreCpp(member, value, program.documentUrl)};`,
                        held: "string",
                        lvalue: false,
                    };
                }
                if (
                    library.kind === "global" &&
                    library.name === "document" &&
                    target.name === "title"
                ) {
                    return {
                        prelude: [],
                        read: DOCUMENT_TITLE_CPP,
                        write: (value) => `${DOCUMENT_TITLE_CPP} = ${value};`,
                        held: "string",
                        lvalue: true,
                    };
                }
                if (library.kind === "global") {
                    if (isTopLevelWindow(library.name)) {
                        const windowObj = "bbl::ir::window_object()";
                        const cache = this.cache("PropertyCache");
                        return {
                            prelude: [],
                            read: `bbl::ir::get(${windowObj}, ${stringLiteral(target.name)}, ${cache})`,
                            write: (value) =>
                                `bbl::ir::set(${windowObj}, ${stringLiteral(target.name)}, ${value}, ${cache});`,
                            held: "value",
                            lvalue: false,
                        };
                    }
                    return refuse(
                        node,
                        `A store to the library's '${library.name}.${target.name}' is not spelled yet.`,
                    );
                }
                const container = this.unwrapNativeHeld(
                    held(this.storage.representation(target.object)),
                );
                if (container === "json") {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    const key = stringLiteral(target.name);
                    return {
                        prelude: holder.prelude,
                        read: `${holder.cpp}.read_property(${key})`,
                        write: (value) =>
                            `bbl::ir::json_set_key(${holder.cpp}, std::string(${key}), ${value});`,
                        held: "json",
                        lvalue: false,
                    };
                }
                const values = dictionaryOf(container);
                if (values)
                    return this.dictionaryPlace(
                        target.object,
                        `std::string(${stringLiteral(target.name)})`,
                        [],
                        values,
                        scope,
                        node,
                    );
                // A native array's length, set: truncate or grow (`values.length = n`).
                if (target.name === "length" && elementsOf(container)) {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    return {
                        prelude: holder.prelude,
                        read: `static_cast<double>(${holder.cpp}.size())`,
                        write: (value) =>
                            `bbl::js::array_set_length(${holder.cpp}, ${value});`,
                        held: "number",
                        lvalue: false,
                    };
                }
                const struct = structOf(container);
                if (struct !== undefined) {
                    // A native class's accessor runs program code that may reassign the
                    // receiver binding, so always retain a value copy for accessors.
                    const accessor = this.nativeAccessor(struct, target.name);
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled && !accessor,
                    );
                    if (accessor) {
                        const setter =
                            accessor.set ??
                            refuse(node, `'${target.name}' has no setter.`);
                        const parameter = setter.parameters[0];
                        return {
                            prelude: holder.prelude,
                            read: accessor.get
                                ? `${this.functionNames.get(accessor.get)!}(${holder.cpp})`
                                : refuse(
                                      node,
                                      `'${target.name}' has no getter.`,
                                  ),
                            write: (value) =>
                                `${this.functionNames.get(setter)!}(${[holder.cpp, ...(parameter ? [value] : [])].join(", ")});`,
                            held: parameter
                                ? this.localHeld(parameter.local)
                                : "value",
                            lvalue: false,
                        };
                    }
                    return this.structFieldPlace(
                        holder,
                        this.nativeField(struct, target.name, node),
                        this.addsKey(struct, target.name)
                            ? target.name
                            : undefined,
                    );
                }
                this.dynamicReceiver(target.object, "A property store", node);
                const holder = this.temporary();
                const read = this.propertyRead(
                    { cpp: holder, held: "value" },
                    target.name,
                    node,
                    target,
                );
                return {
                    prelude: [this.heldOperand(holder, target.object, scope)],
                    read: this.boxed(read, node),
                    write: (value) =>
                        this.propertyWrite(
                            holder,
                            target.name,
                            value,
                            scope,
                            target,
                        ),
                    held: "value",
                    lvalue: false,
                };
            }
            case "private": {
                const holder = this.temporary();
                const name = target.name;
                const spelled = this.privateNames.get(name)!;
                const member = name.member;
                const write = (value: string): string => {
                    if (member.kind === "field")
                        return this.privateDefinitions.has(target)
                            ? `bbl::ir::private_define(${holder}, ${spelled}, ${value});`
                            : `bbl::ir::private_set(${holder}, ${spelled}, ${value});`;
                    if (member.kind === "accessor" && member.set) {
                        const parameter = member.set.parameters[0];
                        const argument = parameter
                            ? [
                                  this.convert(
                                      value,
                                      "value",
                                      this.localHeld(parameter.local),
                                      node,
                                  ),
                              ]
                            : [];
                        return `${this.privateMemberCall(member.set, holder, name, argument, scope, node).cpp};`;
                    }
                    return `static_cast<void>(${value}); bbl::ir::private_unusable(${holder}, ${spelled}, true);`;
                };
                return {
                    prelude: [this.heldOperand(holder, target.object, scope)],
                    read: this.privateRead(holder, name, scope, node).cpp,
                    write,
                    held: "value",
                    lvalue: false,
                };
            }
            case "element": {
                const container = this.unwrapNativeHeld(
                    held(this.storage.representation(target.object)),
                );
                if (container === "json") {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    const key = this.temporary();
                    const keyOp = this.operand(target.index, scope);
                    const keyType =
                        keyOp.held === "number"
                            ? "double"
                            : keyOp.held === "string"
                              ? "std::string"
                              : keyOp.held === "json"
                                ? "bbl::js::JsonValue"
                                : "bbl::ir::Value";
                    const keyCpp =
                        keyOp.held === "number" ||
                        keyOp.held === "string" ||
                        keyOp.held === "json"
                            ? keyOp.cpp
                            : this.boxed(keyOp, node);
                    return {
                        prelude: [
                            ...holder.prelude,
                            this.evaluatedOnce(keyType, key, keyCpp, {
                                isConst: true,
                            }),
                        ],
                        read: `bbl::ir::json_read_key(${holder.cpp}, ${key})`,
                        write: (value) =>
                            `bbl::ir::json_set_key(${holder.cpp}, ${key}, ${value});`,
                        held: "json",
                        lvalue: false,
                    };
                }
                const values = dictionaryOf(container);
                if (values) {
                    const key = this.temporary();
                    return this.dictionaryPlace(
                        target.object,
                        key,
                        [
                            this.evaluatedOnce(
                                "std::string",
                                key,
                                this.expression(target.index, "string", scope),
                                { isConst: true },
                            ),
                        ],
                        values,
                        scope,
                        node,
                    );
                }
                // A native struct at a key its type names a field of, the
                // fields it names held alike: that field, in place.
                const struct = structOf(container);
                // A tuple's element at a constant index: its field.
                const at = constantIndex(target.index);
                if (
                    struct !== undefined &&
                    at !== undefined &&
                    this.nativeStruct(struct).length !== undefined
                ) {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    return this.structFieldPlace(
                        holder,
                        this.nativeField(struct, String(at), node),
                    );
                }
                const names = stringLiteralValues(target.index.type);
                if (struct !== undefined && names) {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    const key = this.temporary();
                    const fields = [...names].map((name) =>
                        this.nativeField(struct, name, node),
                    );
                    const fieldHeld = fields[0]!.held;
                    const alike = fields.every((field) =>
                        heldEquals(field.held, fieldHeld),
                    );
                    const addKey = [...names].some((name) =>
                        this.addsKey(struct, name),
                    )
                        ? ` bbl::ir::add_key(${holder.cpp}->keys_, ${key});`
                        : "";
                    const prelude = [
                        ...holder.prelude,
                        this.evaluatedOnce(
                            "std::string",
                            key,
                            this.expression(target.index, "string", scope),
                            { isConst: true },
                        ),
                    ];
                    if (!alike) {
                        // Held differently: read dynamically, stored as each
                        // field holds it.
                        const kind: Held = "value";
                        const stored = this.temporary();
                        return {
                            prelude,
                            read: this.keyedFieldRead(
                                struct,
                                holder.cpp,
                                key,
                                names,
                                kind,
                                node,
                            ),
                            write: (value) =>
                                `{ const ${this.heldType(kind)} ${stored} = ${value}; ${[
                                    ...names,
                                ]
                                    .map(
                                        (name, index) =>
                                            `if (${key} == ${stringLiteral(name)}) ${holder.cpp}->${fields[index]!.cpp} = ${this.convert(stored, kind, fields[index]!.held, node)};`,
                                    )
                                    .join(" else ")}${addKey} }`,
                            held: kind,
                            lvalue: false,
                        };
                    }
                    const reference = `[&]() -> ${this.heldType(fieldHeld)}& { ${[
                        ...names,
                    ]
                        .map(
                            (name, index) =>
                                `if (${key} == ${stringLiteral(name)}) return ${holder.cpp}->${fields[index]!.cpp};`,
                        )
                        .join(
                            " ",
                        )} throw bbl::ir::Unsupported("A key names no field of its native struct."); }()`;
                    return {
                        prelude,
                        read: reference,
                        write: (value) => `${reference} = ${value};${addKey}`,
                        held: fieldHeld,
                        lvalue: false,
                    };
                }
                const alternatives = variantNumbers(container);
                const elements = indexedElements(container) ?? alternatives;
                if (elements) {
                    const holder = this.nativeHolder(
                        target.object,
                        scope,
                        settled,
                    );
                    const key = this.temporary();
                    const typed = typedOf(container) !== undefined;
                    return {
                        prelude: [
                            ...holder.prelude,
                            `const double ${key} = ${this.expression(target.index, "number", scope)};`,
                        ],
                        read:
                            typed || alternatives
                                ? `static_cast<double>(bbl::js::array_index_checked(${holder.cpp}, ${key}, ${siteLiteral(node)}))`
                                : elements === "number"
                                  ? // An operator takes undefined as NaN.
                                    `bbl::ir::native_number_or_nan(${holder.cpp}, ${key})`
                                  : `bbl::js::array_index_checked(${holder.cpp}, ${key}, ${siteLiteral(node)})`,
                        // JavaScript grows an array to the index written, and
                        // drops a typed array's store out of its range.
                        write: (value) =>
                            typed || alternatives
                                ? `bbl::js::${typed ? "typed_array_write" : "number_index_write"}(${holder.cpp}, ${key}, ${value});`
                                : `bbl::js::array_index_write(${holder.cpp}, bbl::js::array_write_index(${key})) = ${value};`,
                        held: elements,
                        absentRead: this.nativeElement(
                            holder.cpp,
                            key,
                            elements,
                            // A struct's reference may be to none.
                            structOf(elements) !== undefined
                                ? elements
                                : orUndefined(elements),
                            node,
                        ),
                        lvalue: false,
                    };
                }
                this.dynamicReceiver(target.object, "An element store", node);
                const index = this.spell(target.index, scope);
                const holder = this.temporary();
                const key = this.temporary();
                const keyHeld: Held =
                    index.held === "number" ? "number" : "value";
                // A typed array its function made stores a number through
                // its native handle (`findTypedHandles`).
                const typedHandle =
                    keyHeld === "number"
                        ? this.typedHandle(target.object, scope)
                        : undefined;
                return {
                    prelude: [
                        this.heldOperand(
                            holder,
                            target.object,
                            scope,
                            typedHandle !== undefined,
                        ),
                        this.evaluatedOnce(
                            this.heldType(keyHeld),
                            key,
                            this.convertSpelled(index, keyHeld, node),
                            { isConst: true },
                        ),
                    ],
                    read: `bbl::ir::element(${holder}, ${key})`,
                    write: (value) =>
                        `bbl::ir::set_element(${holder}, ${key}, ${value}${scope.strictness});`,
                    ...(keyHeld === "number"
                        ? {
                              writeNumber: (value: string) =>
                                  typedHandle
                                      ? `bbl::js::typed_array_write(${typedHandle}, ${key}, ${value});`
                                      : `bbl::ir::set_element${typedLaneHint(target.object.type)}(${holder}, ${key}, ${value}${scope.strictness});`,
                          }
                        : {}),
                    held: "value",
                    lvalue: false,
                };
            }
        }
    }

    /**
     * An operand evaluated once, before what follows it runs, as `name`: a
     * local nothing reassigns is held by reference, the value it keeps.
     * `maybeUnused`: what follows may not read it.
     */
    private heldOperand(
        name: string,
        expression: IrExpression,
        scope: Scope,
        maybeUnused = false,
    ): string {
        return this.evaluatedOnce(
            "bbl::ir::Value",
            name,
            this.expression(expression, "value", scope),
            { isConst: true, maybeUnused },
        );
    }

    /**
     * A native dictionary's value at `key` (a string's C++): undefined where
     * absent, as an optional for native values (a primitive, struct,
     * container, closure, etc.; one that may be null stays null) or a dynamic
     * value otherwise. A missing key naming an inherited member refuses.
     */
    private dictionaryRead(object: string, key: string, values: Held): Spelled {
        const found = `bbl::ir::record_find(${object}, ${key})`;
        const absent = optionalOf(values)?.absent;
        if (absent === "undefined")
            return { cpp: `${found}.value_or(std::nullopt)`, held: values };
        return nativeHeld(values) || neverNullish(values) || absent === "null"
            ? { cpp: found, held: heldOptional("undefined", values) }
            : {
                  cpp: `bbl::ir::record_value(${object}, ${key})`,
                  held: "value",
              };
    }

    /** A native dictionary's entry at `key` (a string's C++ `prelude` declares): read as `dictionaryRead` reads it, written as an own property. */
    private dictionaryPlace(
        object: IrExpression,
        key: string,
        prelude: readonly string[],
        values: Held,
        scope: Scope,
        _node: ts.Node,
    ): SpelledPlace {
        const holder = this.nativeHolder(object, scope);
        const read = this.dictionaryRead(holder.cpp, key, values);
        return {
            prelude: [...holder.prelude, ...prelude],
            read: read.cpp,
            write: (value) =>
                `bbl::ir::record_set(${holder.cpp}, ${key}, ${value});`,
            held: read.held,
            writeHeld: values,
            lvalue: false,
        };
    }

    /**
     * A native object a store writes through, evaluated once: a local is
     * itself; another value a copy of its handle, or (`byReference`, where
     * nothing evaluated after it can change it) the handle itself, no
     * reference count moved.
     */
    private nativeHolder(
        object: IrExpression,
        scope: Scope,
        byReference = false,
    ): { readonly prelude: readonly string[]; readonly cpp: string } {
        const spelled = this.spell(object, scope);
        const unwrapped = this.unwrapNativeHeld(spelled.held);
        if (!heldEquals(unwrapped, spelled.held)) {
            const holder = this.temporary();
            return {
                prelude: [
                    `auto ${holder} = ${this.convertSpelled(spelled, unwrapped, object.node)};`,
                ],
                cpp: holder,
            };
        }
        if (spelled.identifier) return { prelude: [], cpp: spelled.cpp };
        const holder = this.temporary();
        // A struct's field or settled direct mutable global/celled binding is an
        // lvalue a store writes through without copying its TypedArray/Array handle;
        // narrowed reads (e.g. `present_optional` of a `const` parameter) keep a copy.
        const directMutableLocal =
            object.kind === "local" &&
            (this.globals.has(object.local) || this.celled(object.local)) &&
            heldEquals(this.localHeld(object.local), spelled.held);
        const inPlace =
            byReference &&
            (unview(object).kind === "property" || directMutableLocal);
        return {
            prelude: [
                `${inPlace ? "auto&&" : "auto"} ${holder} = ${spelled.cpp};`,
            ],
            cpp: holder,
        };
    }

    /** A place's operands, then `body`, as a lambda returning `kind`. */
    private placeLambda(
        place: SpelledPlace,
        kind: Held,
        body: string,
        bodyAwait?: ts.Node,
    ): string {
        return this.immediate(
            this.heldType(kind),
            [...place.prelude, body].join(" "),
            place.awaitNode ?? bodyAwait,
        );
    }

    /**
     * An assignment: the place's operands, then (for a compound one) its
     * old value, then the right side, then the store, as JavaScript orders
     * them; its value is what it stored.
     */
    private assignment(
        expression: IrExpression & { kind: "assign" },
        kind: Held,
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const operator = expression.operator;
        const handleStore = this.engineHandleStore(expression, kind, scope);
        if (handleStore) return handleStore;
        if (this.assignsWorkerListener(expression)) {
            const { value: spelled, awaitNode } = this.trackAwait(() =>
                this.spell(expression.value, scope),
            );
            const listener = this.boxed(spelled, node);
            const install = `bbl::ir::add_message_listener(bbl::ir::box_engine(bbl::ir::WorkerGlobal{}), ${listener})`;
            if (kind === "void") return { cpp: install, held: "void" };
            const tmp = this.temporary();
            return {
                cpp: this.immediate(
                    this.heldType(kind),
                    `const bbl::ir::Value ${tmp} = ${listener}; bbl::ir::add_message_listener(bbl::ir::box_engine(bbl::ir::WorkerGlobal{}), ${tmp}); return ${this.convert(tmp, "value", kind, node)};`,
                    awaitNode,
                ),
                held: kind,
            };
        }
        const place = this.assignedPlace(expression, scope);
        // A field's first value no read sees (`overwritten`), where it is
        // held natively: nothing to store.
        if (expression.overwritten && place.held !== "value")
            return {
                cpp: this.undefinedAs(kind, node),
                held: kind,
            };
        const store = (value: Spelled): string =>
            `${this.writePlace(place, value, node)} return ${this.convertSpelled(value, kind, node)};`;
        if (operator === undefined) {
            const spelled = this.spell(expression.value, scope);
            const value = this.storedValue(spelled, place, node);
            // A place written in place: the value converted as it stores,
            // the assignment's value as the expression needs it.
            if (place.lvalue && place.prelude.length === 0) {
                const awaitNode = place.awaitNode ?? value.awaitNode;
                return {
                    cpp: this.convert(
                        `(${place.read} = ${this.convertSpelled(value, place.held, node)})`,
                        place.held,
                        kind,
                        node,
                    ),
                    held: kind,
                    ...(awaitNode ? { awaitNode } : {}),
                };
            }
            const stored = this.temporary();
            return {
                cpp: this.placeLambda(
                    place,
                    kind,
                    `auto ${stored} = ${value.cpp}; ${store({ cpp: stored, held: value.held })}`,
                    value.awaitNode,
                ),
                held: kind,
            };
        }
        if (operator === "&&" || operator === "||" || operator === "??") {
            const { current, read } = this.assignedCurrent(
                place,
                operator,
                node,
            );
            const keep = this.keepsCurrent(operator, current);
            let keptCpp = current.cpp;
            let keptHeld = current.held;
            if (operator === "??" || operator === "||") {
                let opt = optionalOf(keptHeld);
                while (opt) {
                    keptCpp = `(*${keptCpp})`;
                    keptHeld = opt.value;
                    opt = optionalOf(keptHeld);
                }
            }
            const value = this.spell(expression.value, scope);
            const right = this.temporary();
            return {
                cpp: this.placeLambda(
                    place,
                    kind,
                    `${read} if (${keep}) return ${this.convert(keptCpp, keptHeld, kind, node)}; auto ${right} = ${value.cpp}; ${store({ cpp: right, held: value.held })}`,
                    value.awaitNode,
                ),
                held: kind,
            };
        }
        const right = this.operand(expression.value, scope);
        const inPlace = this.assignedInPlace(expression, place, right);
        if (inPlace)
            return {
                cpp: this.convert(`(${inPlace})`, "number", kind, node),
                held: kind,
            };
        const { current, read } = this.assignedCurrent(place, operator, node);
        const result = this.binary(operator, current, right, node, undefined);
        const combined = this.temporary();
        return {
            cpp: this.placeLambda(
                place,
                kind,
                `${read} auto ${combined} = ${result.cpp}; ${store({ cpp: combined, held: result.held })}`,
                right.awaitNode ?? result.awaitNode,
            ),
            held: kind,
        };
    }

    /** Whether an assignment is the worker global's `self.onmessage = listener`. */
    private assignsWorkerListener(
        expression: IrExpression & { kind: "assign" },
    ): boolean {
        const target = expression.target;
        if (
            expression.operator !== undefined ||
            target.kind !== "property" ||
            target.name !== "onmessage" ||
            this.engineProgram?.workers?.namespace === undefined
        )
            return false;
        const object = unview(target.object);
        return object.kind === "global" && object.name === "self";
    }

    /** An assignment's place, settled where neither its value nor its index has effects. */
    private assignedPlace(
        expression: IrExpression & { kind: "assign" },
        scope: Scope,
    ): SpelledPlace {
        const target = expression.target;
        return this.place(
            target,
            scope,
            expression.node,
            !this.expressionHasEffects(expression.value) &&
                (target.kind !== "element" ||
                    !this.expressionHasEffects(target.index)),
        );
    }

    /** The value a plain assignment stores: an absent constant stored as a native struct reference is none. */
    private storedValue(
        spelled: Spelled,
        place: SpelledPlace,
        node: ts.Node,
    ): Spelled {
        const targetHeld = place.writeHeld ?? place.held;
        return structOf(targetHeld) !== undefined &&
            spelled.held === "value" &&
            spelled.absent !== undefined
            ? {
                  cpp: this.convert(
                      spelled.cpp,
                      "value",
                      targetHeld,
                      node,
                      spelled.absent,
                  ),
                  held: targetHeld,
              }
            : spelled;
    }

    /** What reading a key an object lacks gives, held as `kind`: no struct, or undefined. */
    private lackedAs(kind: Held, node: ts.Node): string {
        return structOf(kind) !== undefined
            ? `${this.heldType(kind)}{}`
            : this.undefinedAs(kind, node);
    }

    /** The field of a native struct a key names, where the key's type names them all, as `kind`. */
    private keyedFieldRead(
        struct: number,
        object: string,
        key: string,
        names: ReadonlySet<string>,
        kind: Held,
        node: ts.Node,
    ): string {
        const meta = this.nativeStruct(struct);
        const reads = [...names].map((name) => {
            const field = this.nativeField(struct, name, node);
            const own = this.structField(struct, name)?.field;
            const read = `${object}->${field.cpp}`;
            const named = `if (key == ${stringLiteral(name)})`;
            if (own && isElidedNeverSetField(meta, own))
                return `${named} return ${structOf(kind) !== undefined ? `${this.heldType(kind)}{}` : this.convert(UNDEFINED_VALUE_CPP, "value", kind, node)};`;
            if (
                own?.neverSet ||
                (field.held === "value" && structOf(kind) !== undefined)
            )
                return `${named} { if (bbl::ir::is_nullish(${read})) return ${this.heldType(kind)}{}; throw bbl::ir::Unsupported("A native struct field is not nullish."); }`;
            return `${named} return ${this.convert(read, field.held, kind, node)};`;
        });
        // Another key's value, one no field of the object has, is undefined.
        const other =
            kind === "value" ||
            structOf(kind) !== undefined ||
            optionalOf(kind)?.absent === "undefined"
                ? `return ${this.lackedAs(kind, node)};`
                : 'throw bbl::ir::Unsupported("A key names no field of its native struct.");';
        return `[&]() -> ${this.heldType(kind)} { const std::string& key = ${key}; ${reads.join(" ")} ${other} }()`;
    }

    /** The statement storing `value` into `place`, a number through its number write. */
    private writePlace(
        place: SpelledPlace,
        value: Spelled,
        node: ts.Node,
    ): string {
        return place.writeNumber && value.held === "number"
            ? place.writeNumber(value.cpp)
            : place.write(
                  this.convertSpelled(
                      value,
                      place.writeHeld ?? place.held,
                      node,
                  ),
              );
    }

    /**
     * What a compound assignment starts from: its place's `current` value,
     * read once. A logical one asks whether it is absent.
     */
    private assignedCurrent(
        place: SpelledPlace,
        operator: string,
        node: ts.Node,
    ): { readonly current: Operand; readonly read: string } {
        const logical =
            operator === "??" || operator === "||" || operator === "&&";
        const { cpp, held } = (logical && place.absentRead) || {
            cpp: place.read,
            held: place.held,
        };
        const old = this.temporary();
        return {
            current: {
                cpp: old,
                held,
                node,
                effects: false,
                constant: true,
            },
            read: this.evaluatedOnce("auto", old, cpp),
        };
    }

    /** The test under which `&&=`, `||=` or `??=` keeps the place's `current` value. */
    private keepsCurrent(
        operator: "&&" | "||" | "??",
        current: Operand,
    ): string {
        return operator === "&&"
            ? this.negateTest(this.truthy(current)).cpp
            : operator === "||"
              ? this.truthy(current).cpp
              : this.negateTest(this.nullish(current, "nullish")).cpp;
    }

    /**
     * The native typed array whose buffer a view's `buffer` argument reads
     * (`bytes.buffer`): its buffer is its bytes, no ArrayBuffer object.
     */
    private nativeBufferOwner(
        buffer: IrArgument | undefined,
    ): IrExpression | undefined {
        if (!buffer || buffer.spread) return undefined;
        const read = unview(buffer.value);
        return read.kind === "property" &&
            read.name === "buffer" &&
            typedOf(this.unwrapNativeHeld(this.heldOf(read.object)))
            ? read.object
            : undefined;
    }

    /**
     * A view of `source` at its number `bounds` (an offset, a length),
     * evaluated in order: what `view` spells of the source and of the
     * bounds, each led by a comma.
     */
    private nativeBufferView(
        source: IrExpression,
        bounds: readonly (IrArgument | undefined)[],
        scope: Scope,
        node: ts.Node,
        view: (source: Spelled, bounds: string) => Spelled,
    ): Spelled {
        const viewed = this.presentNativeOperand(
            this.operand(source, scope),
            node,
        );
        const numbers = bounds
            .filter((argument) => argument !== undefined)
            .map((argument) => this.operand(argument.value, scope));
        return this.sequenced([viewed, ...numbers], ([bytes, ...values]) =>
            view(
                { cpp: bytes!, held: viewed.held },
                values
                    .map(
                        (value, index) =>
                            `, ${this.convert(value, numbers[index]!.held, "number", node)}`,
                    )
                    .join(""),
            ),
        );
    }

    /** `new DataView(buffer, offset, length)` held natively (`bbl::ir::native_data_view`). */
    private nativeDataView(
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const [buffer, offset, length] = args;
        if (!buffer || buffer.spread)
            return refuse(node, "A native DataView views a buffer.");
        const owner = this.nativeBufferOwner(buffer);
        return this.nativeBufferView(
            owner ?? buffer.value,
            [offset, length],
            scope,
            node,
            (bytes, bounds) => ({
                cpp: `bbl::ir::native_data_view(${
                    owner
                        ? `${bytes.cpp}.buffer()`
                        : `bbl::ir::array_buffer_of(${this.boxed(bytes, node)}, "DataView")`
                }${bounds})`,
                held: "dataview",
            }),
        );
    }

    /**
     * `new Int32Array(floats.buffer, offset, length)` held natively as
     * `result`, of a native typed array `owner`: a view sharing its bytes.
     */
    private nativeTypedView(
        owner: IrExpression,
        bounds: readonly IrArgument[],
        result: Held,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        return this.nativeBufferView(
            owner,
            bounds,
            scope,
            node,
            (bytes, numbers) => ({
                cpp: `${this.heldType(result)}(${bytes.cpp}.buffer()${numbers})`,
                held: result,
            }),
        );
    }

    /**
     * `s += part` as a statement, `s` a string local no function writes
     * (neither captured nor global) and `part` a string or a number that
     * neither reads nor writes `s`: appended in place, copying nothing.
     */
    private stringAppend(
        expression: IrExpression,
        scope: Scope,
    ): string | undefined {
        if (
            expression.kind !== "assign" ||
            expression.operator !== "+" ||
            expression.target.kind !== "local"
        )
            return undefined;
        const local = expression.target.local;
        if (
            this.localHeld(local) !== "string" ||
            this.celled(local) ||
            this.globals.has(local)
        )
            return undefined;
        let touches = false;
        walker((value) => {
            if (
                (value.kind === "local" && value.local === local) ||
                ((value.kind === "assign" || value.kind === "update") &&
                    value.target.kind === "local" &&
                    value.target.local === local)
            )
                touches = true;
        }).expression(expression.value);
        const part = this.heldOf(expression.value);
        if (touches || (part !== "string" && part !== "number"))
            return undefined;
        const value = this.expression(expression.value, part, scope);
        return `bbl::js::concat_append(${this.localName(local)}, ${part === "number" ? jsNumberPart(value) : value});`;
    }

    /**
     * Statement-context assignment (`x = v;`, `obj.x = v;`, `x += v;`):
     * emits the store directly (or inside a plain `{ ... }` block when the
     * place needs prelude bindings) without wrapping in an IIFE lambda or
     * discarding a returned copy.
     */
    private assignmentStatement(
        expression: IrExpression,
        scope: Scope,
    ): readonly string[] | undefined {
        if (expression.kind !== "assign") return undefined;
        const target = expression.target;
        if (
            target.kind === "property" &&
            this.engineTypeOf(target.object, true)
        )
            return undefined;
        if (this.assignsWorkerListener(expression))
            return [`${this.assignment(expression, "void", scope).cpp};`];
        const node = expression.node;
        const operator = expression.operator;
        const place = this.assignedPlace(expression, scope);
        if (expression.overwritten && place.held !== "value") return [];
        const writeValue = (value: Spelled): string =>
            this.writePlace(place, value, node);
        if (operator === undefined) {
            const spelled = this.spell(expression.value, scope);
            const value = this.storedValue(spelled, place, node);
            const stmt = writeValue(value);
            return place.prelude.length === 0
                ? [stmt]
                : [`{ ${place.prelude.join(" ")} ${stmt} }`];
        }
        if (operator === "&&" || operator === "||" || operator === "??") {
            const { current, read } = this.assignedCurrent(
                place,
                operator,
                node,
            );
            const keep = this.keepsCurrent(operator, current);
            const value = this.spell(expression.value, scope);
            return [
                `{ ${[...place.prelude, read, `if (!(${keep})) { ${writeValue(value)} }`].join(" ")} }`,
            ];
        }
        const right = this.operand(expression.value, scope);
        const inPlace = this.assignedInPlace(expression, place, right);
        if (inPlace) return [`${inPlace};`];
        const { current, read } = this.assignedCurrent(place, operator, node);
        const result = this.binary(operator, current, right, node, undefined);
        return [
            `{ ${[...place.prelude, read, writeValue(result)].join(" ")} }`,
        ];
    }

    /**
     * A compound assignment C++ spells itself: arithmetic on a number held
     * as an lvalue, its right side a number whose evaluation has no effect.
     */
    private assignedInPlace(
        { target, operator }: IrExpression & { kind: "assign" },
        place: SpelledPlace,
        right: Operand,
    ): string | undefined {
        const arithmetic =
            operator === "+" ||
            operator === "-" ||
            operator === "*" ||
            operator === "/";
        const selfAssigns =
            target.kind === "local" && right.assigns?.has(target.local);
        return arithmetic &&
            this.numberLvalue(place) &&
            right.held === "number" &&
            !right.effects &&
            !selfAssigns
            ? `${place.read} ${operator}= ${right.cpp}`
            : undefined;
    }

    /** Whether a place is a C++ `double` lvalue, nothing to evaluate before it. */
    private numberLvalue(place: SpelledPlace): boolean {
        return (
            place.lvalue &&
            place.prelude.length === 0 &&
            place.held === "number"
        );
    }

    /**
     * Statement-context update (`i++;`, `--obj.count;`): emits the increment
     * or decrement directly without an IIFE lambda or discarded result copy.
     */
    private updateStatement(
        expression: IrExpression,
        scope: Scope,
    ): readonly string[] | undefined {
        if (expression.kind !== "update") return undefined;
        const target = expression.target;
        if (
            target.kind === "property" &&
            this.engineTypeOf(target.object, true)
        )
            return undefined;
        const node = expression.node;
        const step = expression.operator === "++" ? "+" : "-";
        const place = this.place(
            target,
            scope,
            node,
            target.kind !== "element" ||
                !this.expressionHasEffects(target.index),
        );
        if (this.numberLvalue(place)) return [`${place.read} ${step}= 1.0;`];
        const old = this.temporary();
        const body = [
            ...place.prelude,
            `const double ${old} = ${this.numeric({ cpp: place.read, held: place.held }, node)};`,
            place.write(
                this.convert(
                    `(${old} ${step} 1.0)`,
                    "number",
                    place.writeHeld ?? place.held,
                    node,
                ),
            ),
        ].join(" ");
        return [`{ ${body} }`];
    }

    private update(
        expression: IrExpression & { kind: "update" },
        kind: Held,
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const target = expression.target;
        if (
            target.kind === "property" &&
            this.engineTypeOf(target.object, true)
        ) {
            const receiver = this.propertyObjectOperand(target.object, scope);
            const obj = this.temporary();
            const objOperand: EngineOperand = { ...receiver, cpp: obj };
            const read = this.engine(node, scope).read(
                objOperand,
                target.name,
                expression,
            );
            if (read.primitive === "number") {
                const old = this.temporary();
                const next = this.temporary();
                const step = expression.operator === "++" ? "+" : "-";
                const write = this.engineCpp(
                    this.engine(node, scope).write(
                        objOperand,
                        target.name,
                        {
                            cpp: next,
                            expression,
                            asNumber: () => next,
                        },
                        expression,
                        undefined,
                    ),
                );
                return {
                    cpp: `[&]() { const auto ${obj} = ${receiver.cpp}; const double ${old} = ${read.cpp}; const double ${next} = ${old} ${step} 1.0; ${write} return ${this.convert(expression.prefix ? next : old, "number", kind, node)}; }()`,
                    held: kind,
                };
            }
        }
        const place = this.place(
            target,
            scope,
            node,
            target.kind !== "element" ||
                !this.expressionHasEffects(target.index),
        );
        const step = expression.operator === "++" ? "+" : "-";
        if (this.numberLvalue(place))
            return {
                cpp: this.convert(
                    expression.prefix
                        ? `(${place.read} ${step}= 1.0)`
                        : `(${place.read}${step}${step})`,
                    "number",
                    kind,
                    node,
                ),
                held: kind,
            };
        const old = this.temporary();
        const next = this.temporary();
        return {
            cpp: this.placeLambda(
                place,
                kind,
                `const double ${old} = ${this.numeric({ cpp: place.read, held: place.held }, node)}; const double ${next} = ${old} ${step} 1.0; ${place.write(
                    this.convert(
                        next,
                        "number",
                        place.writeHeld ?? place.held,
                        node,
                    ),
                )} return ${this.convert(expression.prefix ? next : old, "number", kind, node)};`,
            ),
            held: kind,
        };
    }

    // ── operators ─────────────────────────────────────────────────────

    private unary(
        operator: IrUnaryOperator,
        operand: Operand,
        node: ts.Node,
    ): Spelled {
        switch (operator) {
            case "-":
                if (operand.held === "bigint")
                    return { cpp: `(-${operand.cpp})`, held: "bigint" };
                return {
                    cpp: `(-${this.numeric(operand, node)})`,
                    held: "number",
                };
            case "+":
                return { cpp: this.numeric(operand, node), held: "number" };
            case "!":
                return this.negateTest(this.truthy(operand));
            case "~":
                return {
                    cpp: `static_cast<double>(${jsBitwiseNotCall(this.numeric(operand, node))})`,
                    held: "number",
                };
            case "typeof": {
                if (operand.held === "value" || operand.asValue)
                    return {
                        cpp: `bbl::ir::type_of(${operand.asValue?.() ?? operand.cpp})`,
                        held: "string",
                    };
                if (operand.held === "json")
                    return {
                        cpp: `${asOperand(operand, CPP_PRECEDENCE.postfix)}.type_of()`,
                        held: "string",
                    };
                if (variantOf(operand.held))
                    return {
                        cpp: `bbl::ir::variant_type_of(${operand.cpp})`,
                        held: "string",
                    };
                // A native value's type is its kind's; a reference to none's,
                // an optional none's, its absent value's.
                const present = (kind: Held): string =>
                    kind === "void"
                        ? "undefined"
                        : kind === "number" ||
                            kind === "string" ||
                            kind === "boolean" ||
                            kind === "bigint"
                          ? kind
                          : closureOf(kind) !== undefined ||
                              functionRefOf(kind) !== undefined
                            ? "function"
                            : "object";
                const absentType = (absent: "null" | "undefined"): string =>
                    absent === "null" ? "object" : "undefined";
                const optional = optionalOf(operand.held);
                const struct = structOf(operand.held);
                const value = this.temporary();
                return {
                    cpp: optional
                        ? `[&]() { const auto& ${value} = ${operand.cpp}; return std::string(${value}.has_value() ? "${present(optional.value)}" : "${absentType(optional.absent)}"); }()`
                        : struct !== undefined &&
                            this.nativeStruct(struct).absent !== "null"
                          ? `[&]() { const auto& ${value} = ${operand.cpp}; return std::string(${value} ? "object" : "undefined"); }()`
                          : `(static_cast<void>(${operand.cpp}), std::string("${present(operand.held)}"))`,
                    held: "string",
                };
            }
            case "void":
                return {
                    cpp: `(static_cast<void>(${operand.cpp}), bbl::ir::Value())`,
                    held: "value",
                };
        }
    }

    /** A binary operator's operands: two values asserted present (`a! === b!`) compare as they are held. */
    private binaryOperands(
        expression: IrExpression & { kind: "binary" },
        scope: Scope,
    ): readonly [Operand, Operand] {
        const { left, right } = expression;
        const comparedToNone = (other: IrExpression): boolean => {
            const constant = constantOf(other);
            return (
                EQUALITY_OPERATORS.has(expression.operator) &&
                constant !== undefined &&
                (constant.value === null || constant.value === undefined)
            );
        };
        return EQUALITY_OPERATORS.has(expression.operator) &&
            assertedPresent(left) &&
            assertedPresent(right)
            ? [this.unconverted(left, scope), this.unconverted(right, scope)]
            : [
                  this.operand(left, scope, comparedToNone(right)),
                  this.operand(right, scope, comparedToNone(left)),
              ];
    }

    /** A binary operator; `source` is its IR node where its operands are one's (a constant exponent, a null test). */
    private binary(
        operator: IrBinaryOperator,
        left: Operand,
        right: Operand,
        node: ts.Node,
        source: (IrExpression & { kind: "binary" }) | undefined,
    ): Spelled {
        const kinds = [left.held, right.held];
        const both = (kind: Held): boolean =>
            kinds.every((value) => heldEquals(value, kind));
        const combine = (
            result: Held,
            spell: (l: string, r: string) => string,
        ): Spelled =>
            this.sequenced([left, right], ([l, r]) => ({
                cpp: spell(l!, r!),
                held: result,
            }));
        const boxedBoth = (
            result: Held,
            helper: (l: string, r: string) => string,
        ): Spelled =>
            combine(result, (l, r) =>
                helper(
                    this.boxed({ cpp: l, held: left.held }, node),
                    this.boxed({ cpp: r, held: right.held }, node),
                ),
            );
        const number = (value: string, kind: Held): string =>
            this.numeric({ cpp: value, held: kind }, node);
        const isNumericOrOptUndef = (kind: Held): boolean => {
            if (kind === "number") return true;
            const opt = optionalOf(kind);
            return opt?.absent === "undefined" && opt.value === "number";
        };
        switch (operator) {
            case "+": {
                if (both("number"))
                    return combine("number", (l, r) => `(${l} + ${r})`);
                if (kinds.every(isNumericOrOptUndef))
                    return combine(
                        "number",
                        (l, r) =>
                            `(${number(l, left.held)} + ${number(r, right.held)})`,
                    );
                if (both("bigint"))
                    return combine("bigint", (l, r) => `(${l} + ${r})`);
                const unboxed =
                    !kinds.includes("value") && !kinds.includes("void");
                if (kinds.includes("string") && unboxed) {
                    // A concatenation's operands join the one it is in, read
                    // where they are (not taken first by a temporary).
                    // A string constant joins as a view, copying nothing first.
                    const partsOf = (
                        operand: Operand,
                        cpp: string,
                        side: IrExpression | undefined,
                    ): string[] => {
                        if (operand.parts && cpp === operand.cpp)
                            return [...operand.parts];
                        const constant = side && constantOf(side);
                        return [
                            typeof constant?.value === "string"
                                ? stringViewLiteral(constant.value)
                                : this.concatPart(cpp, operand.held, node),
                        ];
                    };
                    return this.sequenced([left, right], ([l, r]) => {
                        const parts = [
                            ...partsOf(left, l!, source?.left),
                            ...partsOf(right, r!, source?.right),
                        ];
                        return {
                            cpp: jsConcat(parts),
                            held: "string",
                            parts,
                        };
                    });
                }
                return boxedBoth("value", (l, r) => `bbl::ir::add(${l}, ${r})`);
            }
            case "-":
            case "*":
            case "/":
            case "%":
            case "**": {
                const exponent = source && constantOf(source.right)?.value;
                const numbers = (l: string, r: string): string =>
                    operator === "%"
                        ? pinnedRemainderCall(l, r)
                        : operator === "**"
                          ? exponentiationCall(
                                l,
                                r,
                                typeof exponent === "number"
                                    ? exponent
                                    : undefined,
                            )
                          : `(${l} ${operator} ${r})`;
                const bigints = (l: string, r: string): string =>
                    operator === "**"
                        ? `bbl::js::BigInt::pow(${l}, ${r})`
                        : `(${l} ${operator} ${r})`;
                const admitsBigInt = (kind: Held): boolean => {
                    const inner = optionalOf(kind)?.value ?? kind;
                    return (
                        inner === "bigint" ||
                        (variantOf(inner)?.members.includes("bigint") ?? false)
                    );
                };
                const guaranteedNonBigIntPrimitive = (kind: Held): boolean => {
                    const inner = optionalOf(kind)?.value ?? kind;
                    return (
                        inner === "number" ||
                        inner === "boolean" ||
                        inner === "string"
                    );
                };
                if (both("bigint")) return combine("bigint", bigints);
                if (
                    !kinds.some(admitsBigInt) &&
                    (!kinds.includes("value") ||
                        kinds.some(guaranteedNonBigIntPrimitive))
                )
                    return combine("number", (l, r) =>
                        numbers(number(l, left.held), number(r, right.held)),
                    );
                return boxedBoth(
                    "value",
                    (l, r) =>
                        `bbl::ir::arithmetic(${l}, ${r}, [](double a, double b) { return ${numbers("a", "b")}; }, [](const bbl::js::BigInt& a, const bbl::js::BigInt& b) { return ${bigints("a", "b")}; })`,
                );
            }
            case "<<":
            case ">>":
            case ">>>":
            case "&":
            case "|":
            case "^":
                if (kinds.includes("bigint"))
                    return refuse(
                        node,
                        "A BigInt bitwise operator is not spelled yet.",
                    );
                return combine(
                    "number",
                    (l, r) =>
                        `static_cast<double>(${jsBitwiseCall(bitwiseKinds.get(operator)!, number(l, left.held), number(r, right.held))!})`,
                );
            case "<":
            case "<=":
            case ">":
            case ">=":
                if (both("number") || both("bigint"))
                    return this.sequenced([left, right], ([l, r]) => ({
                        cpp: `${asOperand(l === left.cpp ? left : { cpp: l! }, CPP_PRECEDENCE.postfix)} ${operator} ${asOperand(r === right.cpp ? right : { cpp: r! }, CPP_PRECEDENCE.postfix)}`,
                        held: "boolean",
                        precedence: CPP_PRECEDENCE.relational,
                    }));
                if (kinds.every(isNumericOrOptUndef))
                    return combine(
                        "boolean",
                        (l, r) =>
                            `(${number(l, left.held)} ${operator} ${number(r, right.held)})`,
                    );
                if (both("string")) {
                    // a > b is b < a; a <= b is !(b < a).
                    const swap = operator === ">" || operator === "<=";
                    const negate = operator === "<=" || operator === ">=";
                    return this.sequenced([left, right], ([l, r]) => ({
                        cpp: `${negate ? "!" : ""}bbl::ir::string_less(${swap ? r : l}, ${swap ? l : r})`,
                        held: "boolean",
                        ...(negate ? { precedence: CPP_PRECEDENCE.unary } : {}),
                    }));
                }
                return boxedBoth(
                    "boolean",
                    (l, r) =>
                        `bbl::ir::${relationalHelpers.get(operator)!}(${l}, ${r})`,
                );
            case "===":
            case "!==":
            case "==":
            case "!=": {
                const negate = operator.startsWith("!");
                const strict = operator.length === 3;
                const absentTest = (
                    constant: IrExpression | undefined,
                    other: Operand,
                    otherType: ts.Type | undefined,
                ): Spelled | undefined => {
                    const value = constant && constantOf(constant);
                    if (
                        !value ||
                        (value.value !== null && value.value !== undefined)
                    )
                        return undefined;
                    return this.nullish(
                        other,
                        strict
                            ? value.value === null
                                ? "null"
                                : "undefined"
                            : "nullish",
                        otherType,
                    );
                };
                const test =
                    absentTest(source?.right, left, source?.left.type) ??
                    absentTest(source?.left, right, source?.right.type) ??
                    (strict ||
                    (both(left.held) &&
                        left.held !== "value" &&
                        left.held !== "json")
                        ? this.strictEquality(left, right, node)
                        : left.held === "json" || right.held === "json"
                          ? this.sequenced([left, right], ([a, b]) => ({
                                cpp: `bbl::ir::json_loose_equals(${this.convert(a!, left.held, "json", node)}, ${this.convert(b!, right.held, "json", node)})`,
                                held: "boolean",
                            }))
                          : boxedBoth(
                                "boolean",
                                (l, r) => `bbl::ir::loose_equals(${l}, ${r})`,
                            ));
                return negate ? this.negateTest(test) : test;
            }
            case "in": {
                if (this.unwrapNativeHeld(right.held) === "json") {
                    const obj = this.presentNative(right, node);
                    const key = this.temporary();
                    return {
                        cpp: this.immediate(
                            "bool",
                            `const std::string ${key} = ${this.stringOf(left, node)}; return ${obj.cpp}.has_property(${key});`,
                            left.awaitNode ?? right.awaitNode,
                        ),
                        held: "boolean",
                    };
                }
                // A native dictionary's own keys and inherited members.
                if (dictionaryOf(this.unwrapNativeHeld(right.held))) {
                    const dict = this.presentNative(right, node);
                    const key = this.temporary();
                    return {
                        cpp: this.immediate(
                            "bool",
                            `const std::string ${key} = ${this.convertSpelled(left, "string", node)}; return bbl::ir::record_has(${dict.cpp}, ${key});`,
                            left.awaitNode ?? right.awaitNode,
                        ),
                        held: "boolean",
                    };
                }
                const keyConst = source
                    ? constantOf(source.left)?.value
                    : undefined;
                if (typeof keyConst === "string") {
                    const rightVariant = variantOf(right.held);
                    if (rightVariant) {
                        const branches = rightVariant.members.map((m) => {
                            const sid = structOf(m);
                            const cppType = this.heldType(m);
                            const has =
                                sid !== undefined
                                    ? this.structHasKey(sid, "item", keyConst)
                                    : "false";
                            return `if constexpr (std::is_same_v<U, ${cppType}>) return ${has};`;
                        });
                        return {
                            cpp: `(static_cast<void>(${left.cpp}), std::visit([](const auto& item) -> bool { using U = std::decay_t<decltype(item)>; ${branches.join(" else ")} else return false; }, ${right.cpp}))`,
                            held: "boolean",
                        };
                    }
                    const rightStruct = structOf(
                        this.unwrapNativeHeld(right.held),
                    );
                    if (rightStruct !== undefined) {
                        const object = this.temporary();
                        const has = this.structHasKey(
                            rightStruct,
                            object,
                            keyConst,
                        );
                        const present = this.presentNative(right, node);
                        return {
                            cpp: ["true", "false"].includes(has)
                                ? `(static_cast<void>(${left.cpp}), static_cast<void>(${right.cpp}), ${has})`
                                : this.immediate(
                                      "bool",
                                      `const auto ${object} = ${present.cpp}; return ${has};`,
                                      right.awaitNode,
                                  ),
                            held: "boolean",
                        };
                    }
                }
                const handle = handleOf(right.held);
                const key = source && generationValue(source.left);
                // A scene node's key the engine answers, the key a
                // constant generation knows.
                if (answersSceneNodeIn(handle, key))
                    return {
                        cpp: `bbl::ir::scene_node_in(bbl::SceneNodeHandle(${right.cpp}), ${stringLiteral(key)})`,
                        held: "boolean",
                    };
                // A key the engine answers of an engine object, one held
                // dynamically unboxed checked as the one its type names.
                const tested =
                    handle ?? (source && this.engineTypeOf(source.right, true));
                const answered =
                    tested && source && typeof key === "string"
                        ? this.engine(node).inTest(
                              {
                                  cpp: this.convertSpelled(
                                      right,
                                      heldHandle(tested),
                                      node,
                                  ),
                                  expression: source.right,
                                  handle: tested,
                              },
                              key,
                          )
                        : undefined;
                if (answered) return { cpp: answered, held: "boolean" };
                if (handle)
                    return refuse(
                        node,
                        `An \`in\` test of an engine object (${formatHeld(right.held)}) is not spelled: its properties are the engine's.`,
                    );
                if (source)
                    this.dynamicReceiver(source.right, "An `in` test", node);
                return boxedBoth(
                    "boolean",
                    (l, r) => `bbl::ir::has_property(${r}, ${l})`,
                );
            }
            case "instanceof":
                return this.instanceOf(left, source?.right, node, undefined);
        }
    }

    /** The absent value an optional or a struct reference stands for when it holds none. */
    private heldAbsence(held: Held): "null" | "undefined" | undefined {
        const struct = structOf(held);
        const absent =
            optionalOf(held)?.absent ??
            (struct === undefined
                ? undefined
                : this.nativeStruct(struct).absent);
        return absent === "null" || absent === "undefined" ? absent : undefined;
    }

    /**
     * The absent values a representation stands for, from the outside in, and
     * the kind it holds past them; `spell` tests each on a named value.
     */
    private absenceLayers(held: Held): {
        readonly value: Held;
        readonly spell: (name: string) => {
            readonly name: string;
            readonly value: string;
            readonly present: string;
            readonly absences: readonly {
                readonly absent: "null" | "undefined";
                readonly test: string;
            }[];
        };
    } {
        const absents: ("null" | "undefined")[] = [];
        let value = held;
        for (let layer = optionalOf(value); layer; layer = optionalOf(value)) {
            absents.push(layer.absent);
            value = layer.value;
        }
        // A struct reference holds its own absent value.
        const reference = this.heldAbsence(value);
        return {
            value,
            spell: (name) => {
                const reached = absents.map(
                    (_, depth) => `${"*".repeat(depth)}${name}`,
                );
                const tests = reached.map((each) => `(${each}).has_value()`);
                const inner = `(${"*".repeat(absents.length)}${name})`;
                const all = reference ? [...tests, `!!${inner}`] : tests;
                return {
                    name,
                    value: inner,
                    present: all.join(" && "),
                    absences: [
                        ...absents,
                        ...(reference ? [reference] : []),
                    ].map((absent, depth) => ({
                        absent,
                        test: [...all.slice(0, depth), `!${all[depth]!}`].join(
                            " && ",
                        ),
                    })),
                };
            },
        };
    }

    /** `===`: values compared unboxed where both are, else as dynamic values. */
    private strictEquality(
        left: Operand,
        right: Operand,
        node: ts.Node,
    ): Spelled {
        const operand = (
            cpp: string,
            source: Operand,
            minimum: CppPrecedence,
        ): string => asOperand(cpp === source.cpp ? source : { cpp }, minimum);
        const boxedOperand = (cpp: string, source: Operand): string =>
            this.boxed(
                {
                    cpp,
                    held: source.held,
                    ...(cpp === source.cpp && source.absent !== undefined
                        ? { absent: source.absent }
                        : {}),
                },
                node,
            );
        const compare = (spell: (a: string, b: string) => Spelled): Spelled =>
            this.sequenced([left, right], ([a, b]) => spell(a!, b!));
        const stringLiteralView = (cpp: string): string | undefined => {
            const match = /^std::string\(("(?:[^"\\]|\\.)*")\)$/.exec(cpp);
            return match ? `std::string_view(${match[1]})` : undefined;
        };
        /** A string operand's literal as a `std::string_view`, any other as spelled. */
        const viewed = (cpp: string, side: Spelled): string =>
            side.held === "string" ? (stringLiteralView(cpp) ?? cpp) : cpp;
        const equals = (a: string, b: string): Spelled => {
            const leftIsStr =
                left.held === "string" ||
                optionalOf(left.held)?.value === "string";
            const rightIsStr =
                right.held === "string" ||
                optionalOf(right.held)?.value === "string";
            const aView =
                left.held === "string" && rightIsStr
                    ? stringLiteralView(a)
                    : undefined;
            const bView =
                right.held === "string" && leftIsStr
                    ? stringLiteralView(b)
                    : undefined;
            const lhs = aView ?? operand(a, left, CPP_PRECEDENCE.postfix);
            const rhs = bView ?? operand(b, right, CPP_PRECEDENCE.postfix);
            return {
                cpp: `${lhs} == ${rhs}`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.equality,
            };
        };
        if (left.held === "json" || right.held === "json")
            return compare((a, b) => {
                if (left.held === "json" && right.held === "json")
                    return {
                        cpp: `${operand(a, left, CPP_PRECEDENCE.postfix)}.strict_equals(${b})`,
                        held: "boolean",
                    };
                const jsonSide = left.held === "json" ? a : b;
                const jsonOp = left.held === "json" ? left : right;
                const otherSide = left.held === "json" ? b : a;
                const otherHeld = left.held === "json" ? right.held : left.held;
                const jExpr = operand(jsonSide, jsonOp, CPP_PRECEDENCE.postfix);
                if (otherHeld === "number")
                    return {
                        cpp: `[](const bbl::js::JsonValue& j, double v) { return j.is_number() && j.to_number() == v; }(${jExpr}, ${otherSide})`,
                        held: "boolean",
                    };
                if (otherHeld === "string")
                    return {
                        cpp: `[](const bbl::js::JsonValue& j, std::string_view v) { return j.is_string() && j.to_string() == v; }(${jExpr}, ${stringLiteralView(otherSide) ?? otherSide})`,
                        held: "boolean",
                    };
                if (otherHeld === "boolean")
                    return {
                        cpp: `[](const bbl::js::JsonValue& j, bool v) { return j.is_boolean() && j.truthy() == v; }(${jExpr}, ${otherSide})`,
                        held: "boolean",
                    };
                return {
                    cpp: `bbl::ir::strict_equals(${boxedOperand(a, left)}, ${boxedOperand(b, right)})`,
                    held: "boolean",
                };
            });
        const leftVariant = variantOf(left.held);
        const rightVariant = variantOf(right.held);
        if (leftVariant || rightVariant) {
            if (
                leftVariant &&
                rightVariant &&
                heldEquals(left.held, right.held)
            )
                return compare((a, b) => ({
                    cpp: `bbl::ir::variant_strict_equals(${a}, ${b})`,
                    held: "boolean",
                }));
            const variant = leftVariant ?? rightVariant!;
            const other = leftVariant ? right : left;
            const optional = optionalOf(other.held);
            const value = optional?.value ?? other.held;
            const member = variant.members.some((each) =>
                heldEquals(each, value),
            );
            const absent = this.heldAbsence(other.held);
            const shared =
                absent !== undefined &&
                (variant.absent === absent || variant.absent === "both");
            if (
                !(leftVariant && rightVariant) &&
                other.held !== "value" &&
                (member || handleOf(value) === undefined) &&
                (optional !== undefined || !shared)
            )
                return compare((a, b) => {
                    const [among, single] = leftVariant ? [a, b] : [b, a];
                    if (!optional)
                        return {
                            cpp: member
                                ? `bbl::ir::variant_equals_member<${this.heldType(value)}>(${among}, ${viewed(single, other)})`
                                : `(static_cast<void>(${a}), static_cast<void>(${b}), false)`,
                            held: "boolean",
                        };
                    const [lhs, rhs] = [this.temporary(), this.temporary()];
                    const [held, one] = leftVariant ? [lhs, rhs] : [rhs, lhs];
                    const equal = member
                        ? `bbl::ir::variant_equals_member<${this.heldType(value)}>(${held}, *${one})`
                        : "false";
                    const none = shared
                        ? `std::holds_alternative<bbl::ir::${absent === "null" ? "Null" : "Undefined"}>(${held})`
                        : "false";
                    return {
                        cpp: `[&]() -> bool { [[maybe_unused]] const auto& ${lhs} = ${a}; [[maybe_unused]] const auto& ${rhs} = ${b}; return ${one}.has_value() ? ${equal} : ${none}; }()`,
                        held: "boolean",
                    };
                });
            return compare((a, b) => ({
                cpp: `bbl::ir::strict_equals(${boxedOperand(a, left)}, ${boxedOperand(b, right)})`,
                held: "boolean",
            }));
        }
        const leftOptional = optionalOf(left.held);
        const rightOptional = optionalOf(right.held);
        const leftLayers = this.absenceLayers(left.held);
        const rightLayers = this.absenceLayers(right.held);
        const sameValue = heldEquals(leftLayers.value, rightLayers.value);
        // One kind behind absences of its own on each side (`T | null |
        // undefined` against `T | undefined`): both present and the same, or
        // both the same absent value. Arrays are the same where their
        // elements are.
        const layered = (): Spelled =>
            compare((a, b) => {
                const lhs = leftLayers.spell(this.temporary());
                const rhs = rightLayers.spell(this.temporary());
                const same = elementsOf(leftLayers.value)
                    ? `${lhs.value}.retained_storage() == ${rhs.value}.retained_storage()`
                    : `${lhs.value} == ${rhs.value}`;
                const absences = lhs.absences.flatMap((one) =>
                    rhs.absences
                        .filter((other) => other.absent === one.absent)
                        .map((other) => `(${one.test} && ${other.test})`),
                );
                return {
                    cpp: `[&]() -> bool { const auto& ${lhs.name} = ${a}; const auto& ${rhs.name} = ${b}; return ${[`(${[lhs.present, rhs.present, same].filter(Boolean).join(" && ")})`, ...absences].join(" || ")}; }()`,
                    held: "boolean",
                };
            });
        if (sameValue && elementsOf(leftLayers.value))
            return leftOptional || rightOptional
                ? layered()
                : compare((a, b) => ({
                      cpp: `${operand(a, left, CPP_PRECEDENCE.postfix)}.retained_storage() == ${operand(b, right, CPP_PRECEDENCE.postfix)}.retained_storage()`,
                      held: "boolean",
                      precedence: CPP_PRECEDENCE.equality,
                  }));
        if (heldEquals(left.held, right.held)) return compare(equals);
        // Handles whose sentinel is null, one of which may be absent another
        // way: through their boxes, which tell each absence.
        if (sameValue && holdsNull(leftLayers.value))
            return compare((a, b) => ({
                cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.equality,
            }));
        // A primitive that may be absent against its value's kind: present
        // and equal; against one standing for the other absent value: boxed.
        if (
            (leftOptional && heldEquals(leftOptional.value, right.held)) ||
            (rightOptional && heldEquals(rightOptional.value, left.held))
        )
            return compare(equals);
        if (sameValue) return layered();
        // A scene node and a handle it unites (present or optional): compare
        // through boxed engine objects so matching handles and shared absence match.
        if (
            isSceneNodeBridge(
                handleOf(leftOptional?.value ?? left.held),
                handleOf(rightOptional?.value ?? right.held),
            )
        )
            return compare((a, b) => ({
                cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.equality,
            }));
        const compareEager = (
            spell: (a: string, b: string) => Spelled,
        ): Spelled =>
            this.sequenced(
                [left, right],
                ([a, b]) => spell(a!, b!),
                right.effects ? new Set([0, 1]) : undefined,
            );
        // Values of disjoint types that may be absent alike (`null === null`
        // or `undefined === undefined`): equal iff both are absent.
        const leftAbsence = this.heldAbsence(left.held);
        if (
            leftAbsence !== undefined &&
            leftAbsence === this.heldAbsence(right.held)
        ) {
            const isNone = (cpp: string, side: Operand): string =>
                optionalOf(side.held)
                    ? `!${operand(cpp, side, CPP_PRECEDENCE.postfix)}.has_value()`
                    : `!${operand(cpp, side, CPP_PRECEDENCE.unary)}`;
            return compareEager((a, b) => ({
                cpp: `${isNone(a, left)} && ${isNone(b, right)}`,
                held: "boolean",
                precedence: CPP_PRECEDENCE.logicalAnd,
            }));
        }
        if (left.held !== "value" && right.held !== "value")
            return compare((a, b) => ({
                cpp: `(static_cast<void>(${a}), static_cast<void>(${b}), false)`,
                held: "boolean",
            }));
        // A dynamic value against a boolean, a number or a string: its
        // alternative compared, boxing neither.
        const primitive = (held: Held) =>
            held === "boolean" || held === "number" || held === "string";
        if (primitive(left.held) || primitive(right.held))
            return compare((a, b) => ({
                cpp:
                    left.held === "value"
                        ? `bbl::ir::strict_equals(${a}, ${viewed(b, right)})`
                        : `bbl::ir::strict_equals(${b}, ${viewed(a, left)})`,
                held: "boolean",
            }));
        return compare((a, b) => ({
            cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.equality,
        }));
    }

    /** `value instanceof C` for a class of the program: the object's class chain. */
    private instanceOf(
        left: Operand,
        right: IrExpression | undefined,
        node: ts.Node,
        scope: Scope | undefined,
    ): Spelled {
        const value = this.boxed(left, node);
        if (right?.kind === "global") {
            const test = IR_GLOBAL_CLASSES.get(right.name);
            if (test) return { cpp: test(value), held: "boolean" };
            // A node or element interface: the native target the value
            // names, an event's or a document element's (the reach reached
            // the DOM).
            const dom = domInstanceOfCpp(right.name, "(*target)");
            if (!dom)
                return refuse(
                    node,
                    `instanceof ${right.name} is not spelled yet.`,
                );
            return {
                cpp: `[&](const std::optional<bbl::DomEventTargetValue>& target) { return target.has_value() && ${dom}; }(bbl::ir::dom_instance_target(${value}, ${this.intrinsicSpelling(node, scope).engine() ?? refuse(node, "An element interface's instanceof outside an engine program is not spelled.")}))`,
                held: "boolean",
            };
        }
        // The left operand is evaluated before resolving an absent constructor.
        if (right?.kind === "unbound" && scope)
            return {
                cpp: `(static_cast<void>(${value}), static_cast<void>(${this.expression(right, undefined, scope)}), false)`,
                held: "boolean",
            };
        if (right?.kind === "constant" && right.value === undefined)
            return {
                cpp: `(static_cast<void>(${value}), []() -> bool { throw bbl::js::NamedError("TypeError", "Right-hand side of instanceof is not an object"); }())`,
                held: "boolean",
            };
        const declarations = right?.type.getSymbol()?.getDeclarations() ?? [];
        const cls =
            right?.kind === "class"
                ? right.class
                : this.program.classes.find((candidate) =>
                      declarations.includes(candidate.declaration),
                  );
        if (!cls)
            return refuse(
                node,
                "instanceof is spelled for the program's own classes, the library's error classes and Array only.",
            );
        return {
            cpp: `bbl::ir::instance_of(${value}, ${this.classTable(cls)})`,
            held: "boolean",
        };
    }

    /**
     * The falsy value `cpp`, held as an object that may be absent (`a` of
     * `a && b`), as `kind`: an object is truthy, so it is the absent value its
     * place stands for, as `kind` tells of a value held dynamically. Undefined
     * for a value whose falsy ones are not all absent.
     */
    private falsyObject(
        cpp: string,
        held: Held,
        kind: Held,
        node: ts.Node,
    ): string | undefined {
        const absentAs = (absent: "null" | "undefined"): string =>
            this.convert(
                absent === "null" ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP,
                "value",
                kind,
                node,
                absent,
            );
        const struct = structOf(held);
        if (struct !== undefined) {
            const { absent } = this.nativeStruct(struct);
            const admitted =
                optionalOf(kind)?.absent ??
                (variantOf(kind)?.absent === "both"
                    ? undefined
                    : variantOf(kind)?.absent);
            const known =
                admitted === "null" || admitted === "undefined"
                    ? admitted
                    : absent;
            return absentAs(known === "none" ? "undefined" : known);
        }
        const optional = held === "value" ? optionalOf(kind) : optionalOf(held);
        if (!optional) return undefined;
        // A string or number is only falsy as one: a result that holds none
        // of its kind was proven never to be it.
        const nativeResult = optionalOf(kind)?.value ?? kind;
        if (
            held !== "value" &&
            !nativeHeld(optional.value) &&
            nativeHeld(nativeResult) &&
            !variantOf(nativeResult)?.members.some((each) =>
                heldEquals(each, optional.value),
            )
        )
            return absentAs(optional.absent);
        const { value, absent } = optional;
        if (
            held !== "value" &&
            (structOf(value) !== undefined || optionalOf(value))
        ) {
            const inner = this.falsyObject(`(*${cpp})`, value, kind, node);
            return (
                inner && `(${cpp}.has_value() ? ${inner} : ${absentAs(absent)})`
            );
        }
        return nativeHeld(value) && !variantOf(value)
            ? absentAs(absent)
            : undefined;
    }

    /** `&&`, `||`, `??`: the left value where it decides, else the right one. */
    private logical(
        operator: IrLogicalOperator,
        left: Spelled,
        right: Spelled,
        kind: Held,
        node: ts.Node,
        rightCheap = false,
    ): Spelled {
        // A truth value (storage's for one only a test reads): each operand's.
        if (kind === "boolean") {
            const awaitNode = left.awaitNode ?? right.awaitNode;
            if (operator !== "??") {
                const combined = this.combineLogicalTest(
                    operator,
                    this.truthy(left),
                    this.truthy(right),
                );
                return awaitNode ? { ...combined, awaitNode } : combined;
            }
            const tested = (operand: Spelled): Spelled => ({
                ...this.truthy(operand),
                ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
            });
            if (neverNullish(left.held)) return tested(left);
            right = tested(right);
        }
        // Statically nullish left operand (`undefined`, `null`, or a neverSet field):
        // for `??` and `||`, evaluate `left` for any side effects and take `right`;
        // for `&&`, `left` always short-circuits without evaluating `right`.
        if (left.absent !== undefined) {
            if (operator === "&&") {
                return {
                    cpp: this.convertSpelled(left, kind, node),
                    held: kind,
                    ...(left.awaitNode ? { awaitNode: left.awaitNode } : {}),
                };
            }
            const rightCpp = this.convertSpelled(right, kind, node);
            const awaitNode = left.awaitNode ?? right.awaitNode;
            return {
                cpp:
                    left.cpp === UNDEFINED_VALUE_CPP ||
                    left.cpp === NULL_VALUE_CPP
                        ? rightCpp
                        : `(static_cast<void>(${left.cpp}), ${rightCpp})`,
                held: kind,
                ...(awaitNode ? { awaitNode } : {}),
            };
        }
        // `value ?? rest` past a test that `value` is no function, where the
        // functions are all it ever holds: it is absent, and `rest` decides.
        const heldLeft = optionalOf(left.held)?.value ?? left.held;
        const resultKind = optionalOf(kind)?.value ?? kind;
        // `object && rest`: an object never absent is truthy, so `rest` decides.
        // (A struct reference may be none: an element read out of range.)
        if (
            operator === "&&"
                ? nativeHeld(left.held) && neverNullish(left.held)
                : this.isNativeCallable(heldLeft) &&
                  nativeHeld(resultKind) &&
                  !variantOf(resultKind) &&
                  !this.isNativeCallable(resultKind)
        ) {
            const awaitNode = left.awaitNode ?? right.awaitNode;
            return {
                cpp: `(static_cast<void>(${left.cpp}), ${this.convertSpelled(right, kind, node)})`,
                held: kind,
                ...(awaitNode ? { awaitNode } : {}),
            };
        }
        // `nonNullable ?? fallback`: a statically non-nullish native/primitive
        // left operand always decides, skipping the lambda and dead nullish test.
        if (operator === "??" && neverNullish(left.held)) {
            return {
                cpp: this.convertSpelled(left, kind, node),
                held: kind,
                ...(left.awaitNode ? { awaitNode: left.awaitNode } : {}),
            };
        }
        // `opt ?? cheapDefault`: `std::optional::value_or` without a lambda.
        const optLeft = operator === "??" ? optionalOf(left.held) : undefined;
        if (
            optLeft &&
            rightCheap &&
            !left.awaitNode &&
            !right.awaitNode &&
            heldEquals(optLeft.value, kind) &&
            heldEquals(right.held, kind)
        ) {
            return {
                cpp: `${asOperand(left, CPP_PRECEDENCE.postfix)}.value_or(${right.cpp})`,
                held: kind,
            };
        }
        const name = this.temporary();
        const holder: Spelled = { cpp: name, held: left.held };
        const keep =
            operator === "&&"
                ? this.negateTest(this.truthy(holder)).cpp
                : operator === "||"
                  ? this.truthy(holder).cpp
                  : this.negateTest(this.nullish(holder, "nullish")).cpp;
        // The left value kept is neither null nor undefined, of an optional
        // of an optional both.
        const kept: { cpp: string; held: Held } = { ...holder };
        if (operator !== "&&")
            for (
                let optional = optionalOf(kept.held);
                optional;
                optional = optionalOf(kept.held)
            ) {
                kept.cpp = `(*${kept.cpp})`;
                kept.held = optional.value;
            }
        const leftKept =
            (operator === "&&"
                ? this.falsyObject(name, left.held, kind, node)
                : undefined) ??
            (operator === "??" && kind === "boolean"
                ? this.truthy(kept).cpp
                : this.converted(
                      {
                          ...kept,
                          ...(left.nothing ? { nothing: true } : {}),
                      },
                      kind,
                      node,
                  ));
        const decided = `if (${keep}) return ${leftKept}; return ${this.convertSpelled(right, kind, node)};`;
        // A left operand that awaits (`(await p) ?? []`) is the lambda's
        // argument: it runs first, as it does inside, in the coroutine,
        // which cannot suspend inside the lambda.
        if (left.awaitNode)
            return {
                cpp: this.immediate(
                    this.heldType(kind),
                    decided,
                    right.awaitNode,
                    {
                        declaration: `auto ${name}`,
                        argument: left.cpp,
                    },
                ),
                held: kind,
                awaitNode: left.awaitNode,
            };
        return {
            cpp: this.immediate(
                this.heldType(kind),
                `${this.evaluatedOnce("auto", name, left.cpp, { isConst: true })} ${decided}`,
                right.awaitNode,
            ),
            held: kind,
        };
    }

    private template(
        expression: IrExpression & { kind: "template" },
        scope: Scope,
    ): Spelled {
        // Nothing checks a value asserted present (`x!`): its absence is text.
        const operands = expression.values.map((value) =>
            assertedPresent(value)
                ? this.unconverted(value, scope)
                : this.operand(value, scope),
        );
        return this.sequenced(operands, (values) => {
            const parts = expression.strings.flatMap((text, index) => {
                const value = values[index];
                const operand = operands[index];
                return [
                    ...(text === "" ? [] : [stringViewLiteral(text)]),
                    ...(value === undefined || !operand
                        ? []
                        : [this.concatPart(value, operand.held, operand.node)]),
                ];
            });
            return parts.length === 0
                ? { cpp: "std::string()", held: "string" }
                : {
                      cpp: jsConcat(parts),
                      held: "string",
                      parts,
                  };
        });
    }

    // ── objects, arrays, closures ─────────────────────────────────────

    /**
     * A library global read as a value: a function of the intrinsic of its
     * name (`Number` in `xs.map(Number)`), made once so it keeps one identity.
     */
    private globalValue(
        name: string,
        node: ts.Node,
        scope: Scope,
        windowValue: boolean,
    ): Spelled {
        const value = IR_GLOBAL_VALUES.get(name)?.(
            this.intrinsicSpelling(node, scope),
        );
        if (value) return value;
        const known = this.globalValues.get(name);
        if (known) return { cpp: known, held: "value" };
        if (name.startsWith("babylon-lite#")) {
            const exported = name.slice("babylon-lite#".length);
            if (toneMappingExportNames().includes(exported))
                return { cpp: stringLiteral(exported), held: "string" };
        }
        // A host accessor (`devicePixelRatio`), the realm's current value.
        const accessor = hostAccessorCpp(
            name,
            this.engineProgram?.facts.realm === true,
        );
        if (accessor) return { cpp: accessor, held: "number" };
        // The Window, a top-level browsing context's every name of it
        // (`isTopLevelWindow`), compared by identity (`event.source !==
        // window.parent`), carrying program properties or forwarded as an
        // EventTarget: one object for all of them. Any other use reads
        // members the object does not hold, so it refuses.
        if (isTopLevelWindow(name)) {
            const comparison = outermostWrapper(node).parent;
            if (
                !windowValue &&
                (!ts.isBinaryExpression(comparison) ||
                    !equalityOperator(comparison.operatorToken.kind))
            )
                return refuse(
                    node,
                    `The Window (${name}) read as a value other than an identity comparison's operand is not spelled yet.`,
                );
            const window = "bbl::ir::window_object()";
            return { cpp: window, held: "value" };
        }
        const arity = IR_GLOBAL_FUNCTIONS.get(name);
        const speller = IR_INTRINSICS.get(name);
        if (arity === undefined || !speller)
            return refuse(
                node,
                `The library global ${name} read as a value is not spelled yet.`,
            );
        const spelled = speller(
            {
                name,
                // Read as a value, the global is a function the program calls.
                construct: false,
                receiver: undefined,
                arguments:
                    arity === "variadic"
                        ? [
                              {
                                  cpp: "bbl::ir::Value(arguments.to_array())",
                                  held: "value",
                                  spread: true,
                                  constant: undefined,
                              },
                          ]
                        : Array.from({ length: arity }, (_, index) => ({
                              cpp: `bbl::ir::argument(arguments, ${index})`,
                              held: "value" as const,
                              spread: false,
                              constant: undefined,
                          })),
            },
            this.intrinsicSpelling(node, undefined),
        );
        return {
            cpp: this.firstUseGlobal(
                name,
                `global_${this.globalValues.size}_${identifier(name)}`,
                `bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, [[maybe_unused]] bbl::ir::Args arguments) -> bbl::ir::Value { return ${this.convertSpelled(spelled, "value", node)}; }))`,
            ),
            held: "value",
        };
    }

    /**
     * A library global read as a value: a namespace-scope function holding
     * it, made on the first read, since making it may throw; its call.
     */
    private firstUseGlobal(
        name: string,
        variable: string,
        value: string,
    ): string {
        this.globalDefinitions.push({
            name: variable,
            decl: `inline const bbl::ir::Value& ${variable}() { struct Slot { bbl::ir::Value value{${value}}; }; return bbl::js::realm_scratch<Slot>().value; }`,
        });
        const read = `${variable}()`;
        this.globalValues.set(name, read);
        return read;
    }

    /**
     * An object literal with spreads or accessors: an empty object, then each
     * member in source order (a later one overwriting an earlier key).
     */
    private objectMembers(
        expression: IrExpression & { kind: "object-members" },
        scope: Scope,
    ): Spelled {
        const object = this.temporary();
        const fields = expression.layout.fields;
        const kind = this.madeOf(expression);
        const struct = structOf(kind);
        if (struct !== undefined)
            return this.spreadStructLiteral(expression, struct, scope);
        const { value: members, awaitNode } = this.trackAwait(() =>
            expression.members.map((member) => {
                switch (member.kind) {
                    case "field": {
                        const getter = getterProperty(
                            fields[member.field]!.name,
                        );
                        if (getter !== undefined)
                            return `bbl::ir::define_accessor(${object}, ${stringLiteral(getter)}, ${this.expression(member.value, "value", scope)}, ${UNDEFINED_VALUE_CPP});`;
                        return `bbl::ir::define(${object}, ${stringLiteral(fields[member.field]!.name)}, ${this.expression(member.value, "value", scope)}, ${this.cache("PropertyCache")});`;
                    }
                    case "keyed": {
                        // `[key]: value`: the key, then the value, then the definition.
                        const key = this.temporary();
                        return `auto ${key} = bbl::ir::property_key(${this.expression(member.key, "value", scope)}); { bbl::ir::PropertyCache uncached; bbl::ir::define(${object}, ${key}, ${this.expression(member.value, "value", scope)}, uncached); }`;
                    }
                    case "rest":
                    case "spread":
                        return this.dynamicObjectSpread(
                            object,
                            member,
                            member.value,
                            scope,
                        );
                    case "accessor": {
                        const half = (fn: IrFunction | undefined): string =>
                            fn
                                ? this.closure(fn, scope, expression.node).cpp
                                : UNDEFINED_VALUE_CPP;
                        return `bbl::ir::define_accessor(${object}, ${stringLiteral(fields[member.field]!.name)}, ${half(member.get)}, ${half(member.set)});`;
                    }
                }
            }),
        );
        return {
            cpp: this.immediate(
                "bbl::ir::Value",
                `auto ${object} = bbl::ir::make_literal(); ${members.join(" ")} return ${object};`,
                awaitNode,
            ),
            held: "value",
        };
    }

    /** Whether `held` spreads directly into a dynamic object literal without boxing the source. */
    private isNativeDynamicSpreadHeld(kind: Held): boolean {
        if (structOf(kind) !== undefined || dictionaryOf(kind) !== undefined)
            return true;
        const opt = optionalOf(kind);
        if (opt) return this.isNativeDynamicSpreadHeld(opt.value);
        const variant = variantOf(kind);
        return (
            variant !== undefined &&
            variant.members.length > 0 &&
            variant.members.every(
                (member) =>
                    structOf(member) !== undefined ||
                    dictionaryOf(member) !== undefined,
            )
        );
    }

    /** Whether `expr` (possibly through conditional/logical spread wrappers) contains a native spread target. */
    private hasNativeDynamicSpread(expr: IrExpression): boolean {
        if (this.isNativeDynamicSpreadHeld(this.heldOf(expr))) return true;
        const raw = unview(expr);
        if (raw.kind === "conditional")
            return (
                this.hasNativeDynamicSpread(raw.then) ||
                this.hasNativeDynamicSpread(raw.otherwise)
            );
        if (raw.kind === "logical" && raw.operator === "&&")
            return this.hasNativeDynamicSpread(raw.right);
        if (raw.kind === "logical" && raw.operator === "??")
            return (
                this.hasNativeDynamicSpread(raw.left) ||
                this.hasNativeDynamicSpread(raw.right)
            );
        return false;
    }

    /** Emits own-enumerable property definitions into dynamic `object` from a spread operand. */
    private dynamicObjectSpread(
        object: string,
        member: IrCopy,
        expr: IrExpression,
        scope: Scope,
    ): string {
        const raw = unview(expr);
        if (isNoOpSpreadSource(raw)) return "";
        const excluded =
            member.kind === "rest" ? member.excluded.map(stringLiteral) : [];
        /** Skips a dictionary's key a rest leaves out. */
        const leftOut = (key: string): string =>
            excluded.length > 0
                ? `if (${excluded.map((each) => `${key} == ${each}`).join(" || ")}) continue; `
                : "";
        const define = (cpp: string, kind: Held, node: ts.Node): string => {
            const given = this.convert(cpp, kind, "value", node);
            return member.kind === "rest"
                ? `bbl::ir::define_rest(${object}, ${given}, {${excluded.join(", ")}});`
                : `bbl::ir::define_spread(${object}, ${given});`;
        };
        const emitNative = (
            kind: Held,
            cpp: string,
            node: ts.Node,
        ): string | undefined => {
            const structId = structOf(kind);
            if (structId !== undefined) {
                const structMeta = this.nativeStruct(structId);
                // Only the object tells which keys it has, in what order.
                if (
                    structMeta.keyed ||
                    structMeta.fields.some((each) => isHiddenField(each.name))
                )
                    return define(cpp, kind, node);
                const tmp = this.temporary();
                const ordered = ownKeyOrder(
                    structMeta.fields
                        .filter(
                            (field) =>
                                !isElidedNeverSetField(structMeta, field) &&
                                !leavesOut(member, field.name),
                        )
                        .map((field) => field.name),
                );
                const defines = ordered.map((fieldName) => {
                    const { field } = this.structField(structId, fieldName)!;
                    const read = this.nativeField(structId, fieldName, node);
                    const access = `${tmp}->${read.cpp}`;
                    const defineCall = (
                        valCpp: string,
                        valHeld: Held,
                    ): string =>
                        `bbl::ir::define(${object}, ${stringLiteral(fieldName)}, ${this.convert(valCpp, valHeld, "value", node)}, ${this.cache("PropertyCache")});`;
                    if (!field.unset) return defineCall(access, read.held);
                    const opt = optionalOf(read.held);
                    if (opt?.absent === "undefined")
                        return `if (${access}.has_value()) { ${defineCall(`*${access}`, opt.value)} }`;
                    if (read.held === "value")
                        return `if (!${access}.is<bbl::js::Undefined>()) { ${defineCall(access, read.held)} }`;
                    return defineCall(access, read.held);
                });
                return `{ const auto ${tmp} = ${cpp}; if (${tmp}) { ${defines.join(" ")} } }`;
            }
            const dictVal = dictionaryOf(kind);
            if (dictVal !== undefined) {
                const tmp = this.temporary();
                const keyVar = this.temporary();
                const valVar = this.temporary();
                return `{ const auto ${tmp} = ${cpp}; for (const auto& ${keyVar} : bbl::ir::record_keys(${tmp})) { ${leftOut(keyVar)}bbl::ir::PropertyCache uncached; const auto ${valVar} = bbl::ir::native_map_get(${tmp}, ${keyVar}); bbl::ir::define(${object}, ${keyVar}, ${this.convert(valVar, dictVal, "value", node)}, uncached); } }`;
            }
            const opt = optionalOf(kind);
            if (opt) {
                const tmp = this.temporary();
                const inner = emitNative(opt.value, `(*${tmp})`, node);
                if (inner !== undefined)
                    return `{ const auto ${tmp} = ${cpp}; if (${tmp}.has_value()) { ${inner} } }`;
                return undefined;
            }
            const variant = variantOf(kind);
            if (
                variant &&
                variant.members.length > 0 &&
                variant.members.every(
                    (member) =>
                        structOf(member) !== undefined ||
                        dictionaryOf(member) !== undefined,
                )
            ) {
                const tmp = this.temporary();
                const arm = this.temporary();
                const branches = variant.members.map(
                    (member) =>
                        `if constexpr (std::is_same_v<T, ${this.heldType(member)}>) { ${emitNative(member, arm, node)!} }`,
                );
                return `{ const auto ${tmp} = ${cpp}; std::visit([&]([[maybe_unused]] const auto& ${arm}) { using T = std::decay_t<decltype(${arm})>; ${branches.join(" else ")} }, ${tmp}); }`;
            }
            return undefined;
        };
        if (
            raw.kind === "conditional" &&
            (this.hasNativeDynamicSpread(raw.then) ||
                this.hasNativeDynamicSpread(raw.otherwise))
        ) {
            const cond = this.test(raw.test, scope);
            return `if (${cond.cpp}) { ${this.dynamicObjectSpread(object, member, raw.then, scope)} } else { ${this.dynamicObjectSpread(object, member, raw.otherwise, scope)} }`;
        }
        if (
            raw.kind === "logical" &&
            raw.operator === "&&" &&
            this.hasNativeDynamicSpread(raw.right)
        ) {
            const cond = this.test(raw.left, scope);
            return `if (${cond.cpp}) { ${this.dynamicObjectSpread(object, member, raw.right, scope)} }`;
        }
        if (
            raw.kind === "logical" &&
            raw.operator === "??" &&
            (this.hasNativeDynamicSpread(raw.left) ||
                this.hasNativeDynamicSpread(raw.right))
        ) {
            const leftOp = this.operand(raw.left, scope);
            const leftTemp = this.temporary();
            const leftNullish = this.nullish(
                { cpp: leftTemp, held: leftOp.held },
                "nullish",
            );
            const leftBody =
                emitNative(leftOp.held, leftTemp, raw.left.node) ??
                (() => {
                    this.dynamicReceiver(raw.left, "A spread", raw.left.node);
                    return define(leftTemp, leftOp.held, raw.left.node);
                })();
            return `{ const auto ${leftTemp} = ${leftOp.cpp}; if (!(${leftNullish.cpp})) { ${leftBody} } else { ${this.dynamicObjectSpread(object, member, raw.right, scope)} } }`;
        }
        const source = this.operand(expr, scope);
        const native = emitNative(source.held, source.cpp, expr.node);
        if (native !== undefined) return native;
        this.dynamicReceiver(expr, "A spread", expr.node);
        return define(source.cpp, source.held, expr.node);
    }

    /** `delete o.k`, `delete o[k]`: the object, then the key, then the removal. */
    private deletion(
        target: IrPlace & { kind: "property" | "element" },
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        // A DOM element's dataset entry: its attribute removed.
        if (
            target.kind === "property" &&
            this.engineProgram &&
            this.engineTypeOf(target.object, true)
        ) {
            const { value: removal, awaitNode } = this.trackAwait(() =>
                this.engine(node, scope).remove?.(
                    this.propertyObjectOperand(target.object, scope),
                    target.name,
                ),
            );
            if (removal)
                return {
                    cpp: this.immediate(
                        "bool",
                        `${removal} return true;`,
                        awaitNode,
                    ),
                    held: "boolean",
                };
        }
        // A native JSON object's own property: removed; a delete is true.
        if (this.unwrapNativeHeld(this.heldOf(target.object)) === "json") {
            const { value: spelled, awaitNode } = this.trackAwait(() => {
                const holder = this.nativeHolder(target.object, scope);
                const key =
                    target.kind === "property"
                        ? `std::string(${stringLiteral(target.name)})`
                        : this.stringOf(
                              this.operand(target.index, scope),
                              node,
                          );
                return { holder, key };
            });
            return {
                cpp: this.immediate(
                    "bool",
                    `${spelled.holder.prelude.join(" ")} return bbl::ir::json_delete(${spelled.holder.cpp}, ${spelled.key});`,
                    awaitNode,
                ),
                held: "boolean",
            };
        }
        // A native literal's own property: its field holds none; a delete is true.
        const struct = structOf(
            this.unwrapNativeHeld(this.heldOf(target.object)),
        );
        if (struct !== undefined && target.kind === "property") {
            const { value: holder, awaitNode } = this.trackAwait(() =>
                this.nativeHolder(target.object, scope),
            );
            const object = this.temporary();
            return {
                cpp: this.immediate(
                    "bool",
                    `${holder.prelude.join(" ")} [[maybe_unused]] const auto& ${object} = ${holder.cpp}; ${this.fieldRemoval(struct, target.name, object)} return true;`,
                    awaitNode,
                ),
                held: "boolean",
            };
        }
        // A native dictionary's own property: removed; a delete is true.
        if (dictionaryOf(this.unwrapNativeHeld(this.heldOf(target.object)))) {
            const { value: spelled, awaitNode } = this.trackAwait(() => {
                const holder = this.nativeHolder(target.object, scope);
                const key =
                    target.kind === "property"
                        ? `std::string(${stringLiteral(target.name)})`
                        : this.expression(target.index, "string", scope);
                return { holder, key };
            });
            return {
                cpp: this.immediate(
                    "bool",
                    `${spelled.holder.prelude.join(" ")} return bbl::ir::record_delete(${spelled.holder.cpp}, ${spelled.key});`,
                    awaitNode,
                ),
                held: "boolean",
            };
        }
        this.dynamicReceiver(target.object, "A delete", node);
        const object = this.operand(target.object, scope);
        const boxed: Operand = {
            ...object,
            cpp: this.boxed(object, node),
            held: "value",
        };
        if (target.kind === "property")
            return {
                cpp: `bbl::ir::remove(${boxed.cpp}, ${stringLiteral(target.name)}${scope.strictness})`,
                held: "boolean",
            };
        const key = this.operand(target.index, scope);
        return this.sequenced(
            [boxed, { ...key, cpp: this.boxed(key, node), held: "value" }],
            ([held, value]) => ({
                cpp: `bbl::ir::remove_element(${held!}, ${value!}${scope.strictness})`,
                held: "boolean",
            }),
        );
    }

    /** The field `name` of a generated struct, holding a `kind`, or the cell of type `cell` that does. */
    private structPieceField(
        name: string,
        kind: Held,
        cell?: string,
    ): StructPieceField {
        const plain = cell === undefined;
        return {
            name,
            type: cell ?? this.heldType(kind),
            cell: !plain,
            direct:
                plain &&
                structOf(optionalOf(kind)?.value ?? kind) !== undefined,
            traced:
                !plain ||
                (kind !== "number" && kind !== "boolean" && kind !== "string"),
            initialized: plain && !nativeHeld(kind),
        };
    }

    /** The struct `name`: `before`, its fields, `after`; one whose fields hold traced edges traces them, and `edges`. */
    private structPiece(
        name: string,
        fields: readonly StructPieceField[],
        before: readonly string[],
        after: readonly string[],
        edges: readonly string[] = [],
    ): StructPiece {
        const traced = [
            ...fields.filter((field) => field.traced).map(({ name }) => name),
            ...edges,
        ];
        const head = "gc_trace(const bbl::js::TraceVisitor& visitor) const";
        return {
            name,
            fields,
            forward: `struct ${name};`,
            body: [
                `struct ${name} {`,
                ...before,
                ...fields.map(
                    (field) =>
                        `    ${field.type} ${field.name}${field.initialized ? "{}" : ""};`,
                ),
                ...after,
                ...(traced.length > 0 ? [`    void ${head};`] : []),
                "};",
            ].join("\n"),
            ...(traced.length > 0
                ? {
                      gcTrace: `inline void ${name}::${head} { ${traced.map((each) => `visitor(${each});`).join(" ")} }`,
                  }
                : {}),
        };
    }

    /** The native structs, declared first since their fields reference each other. */
    private nativeStructPieces(): StructPiece[] {
        const holders = this.unnamedHolders();
        return [...this.nativeStructs.values()].map((struct) => {
            const boxed = this.boxedStructs.has(struct.id);
            const holder = holders.has(struct.id);
            return this.structPiece(
                `native_${struct.id}`,
                struct.fields.flatMap((field, index) =>
                    isElidedNeverSetField(struct, field)
                        ? []
                        : [
                              this.structPieceField(
                                  nativeFieldName(field.name, index),
                                  this.storedHeld(field.representation),
                              ),
                          ],
                ),
                [
                    // Data gives a place of it no absent value (`read_document`).
                    ...(this.readStructs.has(struct.id) &&
                    struct.absent === "none"
                        ? ["    using never_absent = void;"]
                        : []),
                    // What its reference is in a dynamic place (`box_native`).
                    ...(boxed && struct.absent === "null"
                        ? ["    static constexpr bool absent_null = true;"]
                        : []),
                    ...(boxed && struct.length !== undefined
                        ? ["    static constexpr bool is_tuple = true;"]
                        : []),
                ],
                [
                    // Its own keys, in order (`IrNativeStruct.keyed`).
                    ...(struct.keyed
                        ? [
                              `    ${holder ? "bbl::ir::OwnKeys" : "const bbl::ir::Shape*"} keys_ = &bbl::ir::Shape::root(nullptr);`,
                          ]
                        : []),
                    ...(struct.frozen ? ["    bool frozen_ = false;"] : []),
                ],
                holder ? ["keys_"] : [],
            );
        });
    }

    /** Registers and returns the nominal environment struct name `env_N` for `fn`. */
    private closureEnvType(fn: IrFunction): string {
        const index = functionIndex(this.program, fn);
        this.usedClosureEnvs.add(index);
        return `env_${index}`;
    }

    /** What `fn` captured, read back from its environment struct at `env` in the order its body takes them. */
    private closureEnvArgs(
        fn: IrFunction,
        env: string,
        access: "->" | "." = "->",
    ): string[] {
        const count =
            this.cellCaptures(fn).length +
            (this.withSelf.has(fn) && this.lexicalThis(fn) ? 1 : 0);
        return Array.from(
            { length: count },
            (_, index) => `${env}${access}c${index}`,
        );
    }

    /** Whether a function the field a method call names holds reads the object as its `this`. */
    private readsReceiver(call: IrExpression): boolean {
        return this.storage
            .fieldFunctions(call)
            .some((fn) => this.withSelf.has(fn) && !this.lexicalThis(fn));
    }

    /** The `this` a dynamic call of a method of `receiver` passes: none where a native object's reads none. */
    private methodReceiver(
        call: IrExpression,
        receiver: Operand,
        node: ts.Node,
    ): string {
        return nativeHeld(this.unwrapNativeHeld(receiver.held)) &&
            !this.readsReceiver(call)
            ? UNDEFINED_VALUE_CPP
            : this.boxed(receiver, node);
    }

    /** A call of `fn`, the native closure the field `name` of `receiver` holds, which reads `this`. */
    private literalMethodCall(
        fn: IrFunction,
        receiver: Operand,
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const { operands, spell, bindOnce } = this.callArguments(
            fn.parameters,
            args,
            scope,
            node,
        );
        return this.sequenced(
            [receiver, ...operands],
            ([object, ...values]) => {
                const method = this.propertyRead(
                    rebound(receiver, object!),
                    name,
                    node,
                );
                const cells = (closure: string): string[] =>
                    this.closureEnvArgs(fn, closure, ".");
                const result = held(this.resultRepresentation(fn));
                const call = (cells: readonly string[]): string =>
                    `${this.functionNames.get(fn)!}(${[
                        ...cells,
                        this.convert(
                            object!,
                            receiver.held,
                            this.selfHeld(fn),
                            node,
                        ),
                        ...spell(values),
                    ].join(", ")})`;
                if (!optionalOf(method.held))
                    // The object, held here, always holds this closure.
                    return { cpp: call(cells(method.cpp)), held: result };
                const closure = this.temporary();
                const captured = cells(closure);
                const present = `bbl::ir::present_optional(${method.cpp}, ${siteLiteral(node)})`;
                return {
                    cpp:
                        captured.length > 0
                            ? `[&](const auto ${closure}) -> ${this.heldType(result)} { return ${call(captured)}; }(${present})`
                            : `(static_cast<void>(${present}), ${call([])})`,
                    held: result,
                };
            },
            new Set([0, ...(this.shiftBindOnce(bindOnce, 1) ?? [])]),
        );
    }

    /** `isPlainRead` as the one predicate `hasEffects` is given. */
    private readonly plainRead = (
        read: IrExpression & { kind: "property" | "element" },
    ): boolean => this.isPlainRead(read);

    /** Whether a property or element read targets a native data value that cannot run a JS getter. */
    private isPlainRead(
        read: IrExpression & { kind: "property" | "element" },
    ): boolean {
        const receiver = this.unwrapNativeHeld(this.heldOf(read.object));
        const struct = structOf(receiver);
        if (struct !== undefined)
            return read.kind === "property"
                ? this.nativeAccessor(struct, read.name) === undefined
                : (this.structClass(struct)?.accessors.size ?? 0) === 0;
        return (
            receiver === "string" ||
            receiver === "number" ||
            receiver === "boolean" ||
            receiver === "dataview" ||
            receiver === "json" ||
            containerOf(receiver)
        );
    }

    /** Whether evaluating `expression` may run code or invoke a program accessor. */
    private expressionHasEffects(expression: IrExpression): boolean {
        return hasEffects(expression, this.accessorNames, this.plainRead);
    }

    /**
     * Nominal closure-environment structs (`env_N`), topologically ordered so
     * any environment embedded by value precedes its container.
     */
    private closureEnvPieces(): StructPiece[] {
        const computed = new Map<number, readonly StructPieceField[]>();
        const fieldsOf = (fnIndex: number): readonly StructPieceField[] => {
            const existing = computed.get(fnIndex);
            if (existing) return existing;
            const fn = this.closureFunction(fnIndex);
            const fields = this.cellCaptures(fn).map((local, index) =>
                this.structPieceField(
                    `c${index}`,
                    this.localHeld(local),
                    this.celled(local) ? this.cellType(local) : undefined,
                ),
            );
            if (this.withSelf.has(fn) && this.lexicalThis(fn))
                fields.push(
                    this.structPieceField(
                        `c${fields.length}`,
                        this.selfHeld(fn),
                    ),
                );
            computed.set(fnIndex, fields);
            return fields;
        };
        // Computing field types can discover nested `env_M` references; expand to a fixed point.
        for (let size = -1; size !== this.usedClosureEnvs.size;) {
            size = this.usedClosureEnvs.size;
            for (const fnIndex of [...this.usedClosureEnvs]) fieldsOf(fnIndex);
        }
        const ordered: number[] = [];
        const visited = new Set<number>();
        const visiting = new Set<number>();
        const visit = (fnIndex: number): void => {
            if (visited.has(fnIndex) || visiting.has(fnIndex)) return;
            visiting.add(fnIndex);
            for (const { type, cell } of fieldsOf(fnIndex)) {
                // A cell's type needs no complete environment.
                if (cell) continue;
                for (const [, dep] of type.matchAll(/\benv_(\d+)\b/g))
                    if (this.usedClosureEnvs.has(Number(dep)))
                        visit(Number(dep));
            }
            visiting.delete(fnIndex);
            visited.add(fnIndex);
            ordered.push(fnIndex);
        };
        for (const fnIndex of [...this.usedClosureEnvs].sort((a, b) => a - b))
            visit(fnIndex);
        return ordered.map((fnIndex) => {
            const name = `env_${fnIndex}`;
            const fields = fieldsOf(fnIndex);
            const identity = this.storage.identifiedFunction(
                this.closureFunction(fnIndex),
            )
                ? [
                      "    std::size_t id = bbl::js::next_callback_identity();",
                      "    [[nodiscard]] std::size_t identity() const noexcept { return id; }",
                      `    [[nodiscard]] friend bool operator==(const ${name}& left, const ${name}& right) noexcept { return left.id == right.id; }`,
                  ]
                : [];
            if (fields.length === 0 && identity.length === 0)
                return {
                    name,
                    fields,
                    forward: `struct ${name};`,
                    body: `struct ${name} : bbl::js::EmptyEnvironment {};`,
                };
            return this.structPiece(
                name,
                fields,
                ["    using js_function = void;"],
                identity,
            );
        });
    }

    /**
     * The native structs and closure environments `referencedIn` reaches,
     * before it; what the boxed ones answer, which calls its functions, after.
     */
    private nativeStructDefinitions(referencedIn: readonly string[]): {
        readonly before: string[];
        readonly after: string[];
    } {
        const { memberPieces, structPieces, functionPieces, envPieces } =
            this.nativePieces();
        const kindPieces = [...this.callableKinds.values()].map((name) => ({
            name,
            forward: `struct ${name};`,
            body: "",
            gcTrace: undefined,
        }));
        const allPieces = [...envPieces, ...kindPieces, ...structPieces];
        let pieces = allPieces;
        if (allPieces.length > 0) {
            const byName = new Map(allPieces.map((p) => [p.name, p]));
            const functionBodies = new Map(
                functionPieces.map((p) => [p.name, p.body]),
            );
            const needed = new Set<string>();
            const queue: string[] = [];
            const scan = (text: string): void => {
                for (const match of text.matchAll(
                    /\b(?:native|env|callable)_\d+\b/g,
                )) {
                    const name = match[0];
                    if (byName.has(name) && !needed.has(name)) {
                        needed.add(name);
                        queue.push(name);
                    }
                }
            };
            for (const text of referencedIn) scan(text);
            while (queue.length > 0) {
                const name = queue.pop()!;
                scan(byName.get(name)!.body);
                scan(functionBodies.get(name) ?? "");
            }
            pieces = allPieces.filter((p) => needed.has(p.name));
        }
        const names = new Set(pieces.map((p) => p.name));
        const members = [...functionPieces, ...memberPieces].filter((p) =>
            names.has(p.name),
        );
        const before = [
            ...pieces.map((p) => p.forward),
            ...pieces.map((p) => p.body),
            // Traced once every struct is complete: a field's traceability
            // is its struct's.
            ...pieces.flatMap((p) => (p.gcTrace ? [p.gcTrace] : [])),
            ...members.map((p) => p.prototypes),
        ];
        return { before, after: members.map((p) => p.body) };
    }

    /**
     * `record[index]` of a native struct whose keys are array indices
     * (`IrStorage`'s record by index): its field the index names, undefined
     * (none for a struct's reference) where it names no field. Its reader
     * is defined once (`recordReaders`).
     */
    private recordRead(
        struct: number,
        record: string,
        index: string,
        indexHeld: Held,
        resultHeld: Held,
        node: ts.Node,
    ): Spelled {
        const structMeta = this.nativeStruct(struct);
        const fields = structMeta.fields;
        if (fields.length === 0)
            return refuse(node, "A native struct is read at a computed key.");
        const kind = this.storedHeld(fields[0]!.representation);
        // Fields of several kinds, a mixed tuple's, are each converted.
        if (
            !fields.every(
                (field) =>
                    keyIndex(field.name) !== undefined &&
                    heldEquals(this.storedHeld(field.representation), kind),
            )
        ) {
            const target = resultHeld === "void" ? "value" : resultHeld;
            const none = this.lackedAs(target, node);
            const keyCpp =
                indexHeld === "string"
                    ? index
                    : `bbl::ir::to_string(${this.convert(index, indexHeld, "value", node)})`;
            const keyVar = this.temporary();
            const arms = fields.map((field, slot) => {
                if (isElidedNeverSetField(structMeta, field))
                    return `if (${keyVar} == ${stringLiteral(field.name)}) return ${none};`;
                const fHeld = this.storedHeld(field.representation);
                const fCpp = `${record}->${nativeFieldName(field.name, slot)}`;
                if (
                    field.neverSet ||
                    (fHeld === "value" && structOf(target) !== undefined)
                )
                    return `if (${keyVar} == ${stringLiteral(field.name)}) { if (bbl::ir::is_nullish(${fCpp})) return ${this.heldType(target)}{}; throw bbl::ir::Unsupported("A native struct field is not nullish."); }`;
                return `if (${keyVar} == ${stringLiteral(field.name)}) return ${this.convert(fCpp, fHeld, target, node)};`;
            });
            return {
                cpp: `[&]() -> ${this.heldType(target)} { const std::string ${keyVar} = ${keyCpp}; ${arms.join(" ")} return ${none}; }()`,
                held: target,
            };
        }
        const name = `native_${struct}_at`;
        const read = structOf(kind) !== undefined ? kind : orUndefined(kind);
        const none = this.lackedAs(read, node);
        if (!this.recordReaders.has(struct))
            this.recordReaders.set(
                struct,
                // A switch over the index's integer: one jump.
                [
                    `inline ${this.heldType(read)} ${name}(const bbl::js::Ref<native_${struct}>& record, double index) {`,
                    `    if (index >= 0.0 && index <= 999999999.0 && index == std::trunc(index)) {`,
                    "        switch (static_cast<std::int32_t>(index)) {",
                    ...fields.map((field, slot) =>
                        isElidedNeverSetField(structMeta, field)
                            ? `        case ${field.name}: return ${none};`
                            : `        case ${field.name}: return ${this.convert(`record->${nativeFieldName(field.name, slot)}`, kind, read, node)};`,
                    ),
                    "        default: break;",
                    "        }",
                    "    }",
                    `    return ${none};`,
                    "}",
                ].join("\n"),
            );
        const numericIndex =
            indexHeld === "number"
                ? index
                : this.numeric({ cpp: index, held: indexHeld }, node);
        return { cpp: `${name}(${record}, ${numericIndex})`, held: read };
    }

    /** A native class's accessor `name`, where the struct is a class's. */
    private nativeAccessor(
        struct: number,
        name: string,
    ): IrAccessor | undefined {
        return this.structClass(struct)?.accessors.get(name);
    }

    private nativeStruct(id: number): IrNativeStruct {
        return this.nativeStructs.get(id)!;
    }

    /** A native struct's field as a place, through the struct reference `holder` holds. */
    private structFieldPlace(
        holder: { readonly prelude: readonly string[]; readonly cpp: string },
        field: { readonly cpp: string; readonly held: Held },
        // The key a store adds to the object (`IrNativeStruct.keyed`).
        key?: string,
    ): SpelledPlace {
        const write = (value: string): string =>
            `${holder.cpp}->${field.cpp} = ${value};`;
        return {
            prelude: holder.prelude,
            read: `${holder.cpp}->${field.cpp}`,
            write:
                key === undefined
                    ? write
                    : (value) =>
                          `${write(value)} ${addKeyCpp(holder.cpp, key)}`,
            held: field.held,
            lvalue: key === undefined,
        };
    }

    /** A native struct's field by name, its place among them and its member. */
    private structField(struct: number, name: string): StructField | undefined {
        let fields = this.structFields.get(struct);
        if (!fields) {
            fields = new Map(
                this.nativeStruct(struct).fields.map((field, index) => [
                    field.name,
                    { field, index, cpp: nativeFieldName(field.name, index) },
                ]),
            );
            this.structFields.set(struct, fields);
        }
        return fields.get(name);
    }

    /** Whether a store of field `name` may add its key to an object that keeps them (`IrNativeStruct.keyed`). */
    private addsKey(struct: number, name: string): boolean {
        return (
            this.nativeStruct(struct).keyed === true &&
            this.structField(struct, name)?.field.unset === true
        );
    }

    /** A native struct's field `name`: its member and how it is held. */
    private nativeField(
        struct: number,
        name: string,
        node: ts.Node,
    ): { readonly cpp: string; readonly held: Held } {
        const { cpp, field } =
            this.structField(struct, name) ??
            refuse(
                node,
                `The native struct of this object has no field '${name}'.`,
            );
        return { cpp, held: this.storedHeld(field.representation) };
    }

    /**
     * The fields a copy may give the objects of a struct. One it has none of
     * is of the other literals of the source's struct: no object copied here
     * has it, nor one nothing sets, a copy of a set one included (`neverSet`).
     */
    private copiedInto(struct: number): ReadonlySet<string> {
        return new Set(
            this.nativeStruct(struct).fields.flatMap((each) =>
                each.neverSet ? [] : [each.name],
            ),
        );
    }

    /** What copying the field `name` of `object`, one some literals of its struct lack, reads: whether the object has it, and its value then. */
    private setField(
        struct: number,
        object: string,
        name: string,
        node: ts.Node,
    ): { readonly test: string; readonly cpp: string; readonly held: Held } {
        const field = this.nativeField(struct, name, node);
        const cpp = `${object}->${field.cpp}`;
        const { held } = field;
        if (this.nativeStruct(struct).keyed)
            return { test: hasKeyCpp(object, name), cpp, held };
        // One its literal lacks: none, which no store gives, is not set.
        const optional = optionalOf(held);
        if (optional?.absent === "undefined")
            return {
                test: `${cpp}.has_value()`,
                cpp: `*${cpp}`,
                held: optional.value,
            };
        const of = structOf(held);
        if (of !== undefined && this.nativeStruct(of).absent === "undefined")
            return { test: cpp, cpp, held };
        if (held === "value")
            return { test: `!${cpp}.is<bbl::js::Undefined>()`, cpp, held };
        return refuse(
            node,
            `A copy of a field some literals lack, held as ${formatHeld(held)}, is not spelled.`,
        );
    }

    /** How a stored value is held: `void` stores as a value. */
    private storedHeld(representation: IrRepresentation): Held {
        const kind = held(representation);
        return kind === "void" ? "value" : kind;
    }

    /**
     * A new native struct by value (`Spelled.stack`): the object literal
     * `value` is under its views, or the call of its function's body
     * (`StackStructs.calls`).
     */
    private stackStruct(value: IrExpression, scope: Scope): Spelled {
        const made = unview(value);
        if (made.kind === "call" && this.stackStructs.calls.has(made))
            return this.call(made, scope, false, true);
        if (made.kind === "object" && structOf(this.heldOf(made)) !== undefined)
            return this.objectLiteral(made, scope, true);
        throw new Error("No native struct is made by value here.");
    }

    /**
     * A literal: its layout's shape, the values in order (a braced list
     * evaluates in order). `stack`: a native struct's, by value
     * (`Spelled.stack`).
     */
    private objectLiteral(
        expression: IrExpression & { kind: "object" },
        scope: Scope,
        stack = false,
    ): Spelled {
        const kind = this.madeOf(expression);
        // A dictionary (`Record<string, V>`), empty or initialized with fields in order.
        const dictValue = dictionaryOf(kind);
        if (dictValue !== undefined) {
            const type = this.heldType(kind);
            if (expression.fields.length === 0)
                return { cpp: `${type}()`, held: kind };
            const dict = this.temporary();
            const { value: stores, awaitNode } = this.trackAwait(() =>
                expression.layout.fields.map(
                    (field, index) =>
                        `${dict}.set(std::string(${stringLiteral(field.name)}), ${this.expression(expression.fields[index]!, dictValue, scope)});`,
                ),
            );
            return {
                cpp: this.immediate(
                    undefined,
                    `${type} ${dict}; ${dict}.reserve(${expression.fields.length}u); ${stores.join(" ")} return ${dict};`,
                    awaitNode,
                ),
                held: kind,
            };
        }
        const native = structOf(kind);
        if (native !== undefined)
            return this.nativeStructLiteral(
                expression.layout.fields.map((field, index) => ({
                    name: field.name,
                    value: expression.fields[index]!,
                })),
                native,
                expression.node,
                scope,
                stack,
                expression.layout,
            );
        const layout = expression.layout;
        const shape = this.literalShape(layout);
        if (!shape || expression.fields.length !== layout.fields.length)
            return refuse(
                expression.node,
                "An object literal gives one value per field of its literal layout.",
            );
        const values = expression.fields.map((field) =>
            this.expression(field, "value", scope),
        );
        return {
            cpp: `bbl::ir::make_object(${shape}(), ${literalValuesCpp(values)})`,
            held: "value",
        };
    }

    /**
     * A literal of fields and spreads storage holds as a native struct: its
     * members in order, a field's value stored, a spread's native struct
     * (none: nothing) copying each of its fields.
     */
    private spreadStructLiteral(
        expression: IrExpression & { kind: "object-members" },
        struct: number,
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const kind: Held = heldStruct(struct);
        const object = this.temporary();
        const keyed = this.nativeStruct(struct).keyed;
        // The fields a member surely sets, and those a spread may.
        const set = new Set<string>();
        const maybe = new Set<string>();
        // The fields a later member sets: no spread copies them.
        let overwritten: ReadonlySet<string> = new Set();
        // The fields the member at hand leaves out of what it copies.
        let excluded: readonly string[] = [];
        const emitSpreadExpr = (
            expr: IrExpression,
        ): {
            readonly cpp: string;
            readonly guaranteed: ReadonlySet<string>;
        } => {
            const raw = unview(expr);
            if (isNoOpSpreadSource(raw))
                return { cpp: "", guaranteed: new Set() };
            if (this.storage.readsLacked(raw))
                return {
                    cpp: `static_cast<void>(${this.operand(raw, scope).cpp});`,
                    guaranteed: new Set(),
                };
            if (raw.kind === "conditional") {
                const cond = this.test(raw.test, scope);
                const thenPart = emitSpreadExpr(raw.then);
                const elsePart = emitSpreadExpr(raw.otherwise);
                const guaranteed = new Set<string>();
                for (const name of thenPart.guaranteed)
                    if (elsePart.guaranteed.has(name)) guaranteed.add(name);
                return {
                    cpp: `if (${cond.cpp}) { ${thenPart.cpp} } else { ${elsePart.cpp} }`,
                    guaranteed,
                };
            }
            if (raw.kind === "logical" && raw.operator === "&&") {
                const cond = this.test(raw.left, scope);
                const rightPart = emitSpreadExpr(raw.right);
                return {
                    cpp: `if (${cond.cpp}) { ${rightPart.cpp} }`,
                    guaranteed: new Set(),
                };
            }
            if (raw.kind === "logical" && raw.operator === "??") {
                const rightPart = emitSpreadExpr(raw.right);
                if (this.storage.readsLacked(raw.left))
                    return {
                        ...rightPart,
                        cpp: `${emitSpreadExpr(raw.left).cpp} ${rightPart.cpp}`,
                    };
                const left = emitObjectCopies(raw.left);
                const guaranteed = new Set<string>();
                for (const name of left.guaranteed)
                    if (rightPart.guaranteed.has(name)) guaranteed.add(name);
                return {
                    cpp: `{ ${left.cpp} else { ${rightPart.cpp} } }`,
                    guaranteed,
                };
            }
            const copies = emitObjectCopies(expr);
            // Its type says the object is there; where a read out of range
            // may give none, the fields it was to set are checked to be.
            const typed = absentOf(expr.type) === "none";
            const missing =
                typed && copies.guaranteed.size > 0 && !surelyPresent(expr)
                    ? ` else { throw bbl::ir::Unsupported("A spread of an object its type does not say may be absent."); }`
                    : "";
            return {
                cpp: `{ ${copies.cpp}${missing} }`,
                guaranteed: typed ? copies.guaranteed : new Set(),
            };
        };
        // The source, then a branch copying it where it is an object: one
        // for each struct a dynamic place may hold boxed, and one for any
        // other object.
        const emitObjectCopies = (
            expr: IrExpression,
        ): {
            readonly cpp: string;
            readonly guaranteed: ReadonlySet<string>;
        } => {
            const source = this.operand(expr, scope);
            const copied = this.temporary();
            const boxed =
                source.held === "value" ? this.storage.boxed(expr) : [];
            if (
                source.held === "json" ||
                (source.held === "value" && boxed.length === 0)
            ) {
                const copy = emitNamedCopy(copied, source.held, expr);
                return {
                    ...copy,
                    cpp: `const auto ${copied} = ${source.cpp}; if (${source.held === "json" ? `${copied}.is_object()` : `bbl::ir::is_object_like(${copied})`}) { ${copy.cpp} }`,
                };
            }
            const structs = (
                source.held === "value" ? boxed.map(held) : [source.held]
            ).map((each) => structOf(optionalOf(each)?.value ?? each));
            const branches = structs.map((from) => {
                if (from === undefined) return undefined;
                if (source.held !== "value") {
                    const optional = optionalOf(source.held) !== undefined;
                    return {
                        test: optional
                            ? `${copied}.has_value() && (*${copied})`
                            : copied,
                        ...emitStructCopy(
                            from,
                            optional ? `(*${copied})` : copied,
                            expr,
                        ),
                    };
                }
                const unboxed = this.temporary();
                return {
                    test: `const auto ${unboxed} = bbl::ir::native_if<${this.heldType(heldStruct(from))}>(${copied}); ${unboxed} && *${unboxed}`,
                    ...emitStructCopy(from, `(*${unboxed})`, expr),
                };
            });
            const [first, ...others] = branches;
            if (!first || branches.includes(undefined))
                return refuse(
                    expr.node,
                    `A spread of a ${formatHeld(source.held)} into a native struct is not spelled.`,
                );
            // What else a dynamic place holds is copied by name.
            if (source.held === "value") {
                const named = {
                    test: `bbl::ir::is_object_like(${copied})`,
                    ...emitNamedCopy(copied, "value", expr),
                };
                others.push(named);
                branches.push(named);
            }
            return {
                cpp: `const auto ${copied} = ${source.cpp}; ${branches.map((each) => `if (${each!.test}) { ${each!.cpp} }`).join(" else ")}`,
                guaranteed: new Set(
                    [...first.guaranteed].filter((name) =>
                        others.every((each) => each!.guaranteed.has(name)),
                    ),
                ),
            };
        };
        // The own fields of parsed JSON, or of an object held dynamically, that
        // the literal has, each read as its place is (`convert`): one it lacks
        // reads as absent, except over what an earlier member gave.
        const emitNamedCopy = (
            copied: string,
            from: "json" | "value",
            spread: IrExpression,
        ): {
            readonly cpp: string;
            readonly guaranteed: ReadonlySet<string>;
        } => {
            const guaranteed = new Set<string>();
            const unnamed: string[] = [];
            const copies = this.nativeStruct(struct).fields.flatMap(
                ({ name, neverSet }) => {
                    if (excluded.includes(name) || overwritten.has(name))
                        return [];
                    if (!this.storage.givesField(spread, name)) {
                        unnamed.push(stringLiteral(name));
                        return [];
                    }
                    if (neverSet) return [];
                    const target = this.nativeField(struct, name, node);
                    const key = stringLiteral(name);
                    const read =
                        from === "json"
                            ? `${copied}.get(${key})`
                            : `bbl::ir::get(${copied}, ${key}, ${this.cache("PropertyCache")})`;
                    const has =
                        from === "json"
                            ? `${copied}.has_own(${key})`
                            : `bbl::ir::has_own(${copied}, ${key})`;
                    const store = `${object}->${target.cpp} = ${this.convert(read, from, target.held, spread.node)};`;
                    if (!set.has(name) && !maybe.has(name)) {
                        guaranteed.add(name);
                        return [store];
                    }
                    maybe.add(name);
                    return [`if (${has}) { ${store} }`];
                },
            );
            // A field its type does not name is none of the object's.
            if (unnamed.length > 0)
                copies.unshift(
                    `for (const char* const key : {${unnamed.join(", ")}}) if (${from === "json" ? `${copied}.has_own(key)` : `bbl::ir::has_own(${copied}, key)`}) throw bbl::ir::Unsupported("A spread gives the field '" + std::string(key) + "', which its type does not name.");`,
                );
            if (keyed) this.keysFrom.data.add(struct);
            if (keyed)
                copies.unshift(
                    `bbl::ir::add_document_keys(${object}->keys_, ${copied}, ${this.heldKeys(struct)}${excluded.length > 0 ? `, {${excluded.map(stringLiteral).join(", ")}}` : ""});`,
                );
            return { cpp: copies.join(" "), guaranteed };
        };
        const emitStructCopy = (
            from: number,
            copiedExpr: string,
            spread: IrExpression,
        ): {
            readonly cpp: string;
            readonly guaranteed: ReadonlySet<string>;
        } => {
            const guaranteed = new Set<string>();
            const own = this.copiedInto(struct);
            const source = this.nativeStruct(from);
            const copies = source.fields
                .filter(
                    (each) =>
                        !each.neverSet &&
                        own.has(getterProperty(each.name) ?? each.name) &&
                        !excluded.includes(
                            getterProperty(each.name) ?? each.name,
                        ),
                )
                .map((each) => {
                    // A getter's property is copied as what it gives.
                    const property = getterProperty(each.name);
                    if (property !== undefined) {
                        if (this.storage.lacksField(spread, each.name))
                            return "";
                        const given = this.nativeGetterRead(
                            from,
                            copiedExpr,
                            each.name,
                            node,
                        );
                        if (overwritten.has(property))
                            return `if (${given.present}) static_cast<void>(${given.cpp});`;
                        const target = this.nativeField(struct, property, node);
                        if (given.present === "true") guaranteed.add(property);
                        return `if (${given.present}) { ${keyed && !source.keyed ? `${addKeyCpp(object, property)} ` : ""}${object}->${target.cpp} = ${this.convertSpelled(given, target.held, node)}; }`;
                    }
                    const target = this.nativeField(struct, each.name, node);
                    const read = this.nativeField(from, each.name, node);
                    const value = `${copiedExpr}->${read.cpp}`;
                    const key =
                        keyed && !source.keyed
                            ? `${addKeyCpp(object, each.name)} `
                            : "";
                    const copy = (cpp: string, kind: Held): string =>
                        key + copyField(cpp, kind);
                    const copyField = (cpp: string, kind: Held): string => {
                        if (overwritten.has(each.name)) return "";
                        const into = `${object}->${target.cpp} =`;
                        // The literals the spread reads may never fill a field
                        // others of its struct do: nothing sets it, or it
                        // holds its absent value.
                        if (heldEquals(kind, target.held))
                            return `${into} ${cpp};`;
                        if (this.storage.lacksField(spread, each.name))
                            return "{}";
                        const optional = optionalOf(kind);
                        const given = optional?.value ?? kind;
                        const taken =
                            optionalOf(target.held)?.value ?? target.held;
                        // A field its type does not name, held as another
                        // object of its struct holds it, is none of its own.
                        if (
                            kind !== "value" &&
                            taken !== "value" &&
                            !heldEquals(given, taken) &&
                            !this.storage.namesField(spread, each.name)
                        )
                            return `throw bbl::ir::Unsupported("A spread gives the field '" ${stringLiteral(each.name)} "', which its type does not name.");`;
                        const held = structOf(given);
                        if (
                            held === undefined ||
                            !this.storage.holdsNoObject(spread, each.name)
                        )
                            return `${into} ${this.convert(cpp, kind, target.held, node)};`;
                        const [first, second] = [
                            ...new Set([
                                this.nativeStruct(held).absent,
                                optional?.absent ?? "none",
                            ]),
                        ]
                            .filter((absent) => absent !== "none")
                            .map((absent) =>
                                this.convert(
                                    absent === "null"
                                        ? NULL_VALUE_CPP
                                        : UNDEFINED_VALUE_CPP,
                                    "value",
                                    target.held,
                                    node,
                                    absent === "null" ? "null" : "undefined",
                                ),
                            );
                        if (first === undefined) return "{}";
                        return `${into} ${second === undefined ? first : `${cpp}.has_value() ? ${first} : ${second}`};`;
                    };
                    if (!each.unset) {
                        guaranteed.add(each.name);
                        return copy(value, read.held);
                    }
                    maybe.add(each.name);
                    const set = this.setField(
                        from,
                        copiedExpr,
                        each.name,
                        spread.node,
                    );
                    return `if (${set.test}) { ${copy(set.cpp, set.held)} }`;
                });
            if (keyed && source.keyed)
                copies.unshift(
                    this.keysCopy(
                        { struct, ref: object },
                        { struct: from, ref: copiedExpr },
                        excluded,
                        overwritten,
                    ),
                );
            return { cpp: copies.join(" "), guaranteed };
        };
        const { value: statements, awaitNode } = this.trackAwait(() =>
            expression.members.map((member, index) => {
                if (member.kind === "field") {
                    const name = expression.layout.fields[member.field]!.name;
                    const field = this.nativeField(struct, name, node);
                    set.add(name);
                    return `${object}->${field.cpp} = ${this.expression(member.value, field.held, scope)};${keyed && name !== PROXIED_FIELD ? ` ${addKeyCpp(object, getterProperty(name) ?? name)}` : ""}`;
                }
                if (!isCopy(member))
                    return refuse(
                        node,
                        "A native literal's computed or accessor member is not spelled.",
                    );
                overwritten = fieldsSetAfter(expression, index);
                excluded = member.kind === "rest" ? member.excluded : [];
                const spreadResult = emitSpreadExpr(member.value);
                for (const name of spreadResult.guaranteed) set.add(name);
                return spreadResult.cpp;
            }),
        );
        // A field a spread may leave unset reads undefined, as its type
        // admits.
        const structFields = this.nativeStruct(struct).fields;
        const unset = expression.layout.fields.find((each) => {
            if (set.has(each.name)) return false;
            if (structFields.find((f) => f.name === each.name)?.neverSet)
                return false;
            const held = this.nativeField(struct, each.name, node).held;
            const fieldStruct = structOf(held);
            return (
                held !== "value" &&
                optionalOf(held)?.absent !== "undefined" &&
                !(
                    fieldStruct !== undefined &&
                    this.nativeStruct(fieldStruct).absent === "undefined"
                )
            );
        });
        if (unset)
            return refuse(
                node,
                `A native literal's field '${unset.name}' no member surely sets.`,
            );
        return {
            cpp: this.immediate(
                this.heldType(kind),
                `auto ${object} = bbl::js::make_ref<native_${struct}>(native_${struct}{}); ${statements.join(" ")} return ${object};`,
                awaitNode,
            ),
            held: kind,
        };
    }

    /**
     * A literal storage holds natively: its struct, the values evaluated in
     * the literal's order, into temporaries where the struct's differs; a
     * reference to it, or with `stack` the struct itself (`Spelled.stack`).
     */
    private nativeStructLiteral(
        entries: readonly {
            readonly name: string;
            readonly value: IrExpression;
        }[],
        struct: number,
        node: ts.Node,
        scope: Scope,
        stack = false,
        layout?: IrLayout,
    ): Spelled {
        const kind: Held = heldStruct(struct);
        const type = `native_${struct}`;
        const made = (value: string): string =>
            stack ? value : `bbl::js::make_ref<${type}>(${value})`;
        const form = stack ? { stack: true as const } : {};
        const structMeta = this.nativeStruct(struct);
        const fields = structMeta.fields;
        const { value: values, awaitNode } = this.trackAwait(() =>
            entries.map((entry) => {
                const member = this.nativeField(struct, entry.name, node);
                return {
                    member,
                    order: this.structField(struct, entry.name)!.index,
                    cpp: this.expression(entry.value, member.held, scope),
                };
            }),
        );
        const ordered = [...values].sort((a, b) => a.order - b.order);
        const byOrder = new Map(
            values.map((value, index) => [value.order, { value, index }]),
        );
        const initializers = (spell: (index: number) => string): string =>
            [
                ...fields.flatMap((field, fieldIndex) => {
                    if (isElidedNeverSetField(structMeta, field)) return [];
                    const provided = byOrder.get(fieldIndex);
                    if (provided)
                        return [
                            `.${provided.value.member.cpp} = ${spell(provided.index)}`,
                        ];
                    const member = this.nativeField(struct, field.name, node);
                    return [`.${member.cpp} = {}`];
                }),
                ...(structMeta.keyed
                    ? [
                          `.keys_ = &${(layout && this.literalShape(layout)) ?? refuse(node, "A keyed native struct is made by a literal alone.")}()`,
                      ]
                    : []),
            ].join(", ");
        if (ordered.every((value, index) => value === values[index]))
            return {
                cpp: made(
                    `${type}{${initializers((index) => values[index]!.cpp)}}`,
                ),
                held: kind,
                ...form,
                ...(awaitNode ? { awaitNode } : {}),
            };
        const temporaries = values.map(() => this.temporary());
        return {
            cpp: this.immediate(
                this.spelledType({ cpp: type, held: kind, ...form }),
                `${values.map((value, index) => `auto ${temporaries[index]!} = ${value.cpp};`).join(" ")} return ${made(`${type}{${initializers((index) => (copiesTrivially(values[index]!.member.held) ? temporaries[index]! : `std::move(${temporaries[index]!})`))}}`)};`,
                awaitNode,
            ),
            held: kind,
            ...form,
        };
    }

    private arrayLiteral(
        expression: IrExpression & { kind: "array" },
        scope: Scope,
    ): Spelled {
        const kind = this.madeOf(expression);
        // A tuple's struct: its elements, by index.
        const tuple = structOf(kind);
        if (tuple !== undefined)
            return this.nativeStructLiteral(
                expression.elements.map((element, index) => ({
                    name: String(index),
                    value: element.value,
                })),
                tuple,
                expression.node,
                scope,
            );
        return this.listOf(expression.elements, kind, scope);
    }

    /** A new array of `given`, each spread one's elements in its place, held as `kind`. */
    private listOf(
        given: readonly IrArgument[],
        kind: Held,
        scope: Scope,
    ): Spelled {
        const native = elementsOf(kind);
        if (native) {
            // Spread native arrays, sets and maps' keys or values: their
            // elements appended in order.
            if (given.some((element) => element.spread)) {
                const values = this.temporary();
                const append = (value: IrExpression): string => {
                    const iter = mapIteration(value);
                    const set = this.presentNativeOperand(
                        this.operand(iter?.receiver ?? value, scope),
                        value.node,
                    );
                    const map = entriesOf(set.held);
                    if (iter && map) {
                        const entry = this.temporary();
                        const [part, held] =
                            iter.part === "keys"
                                ? ["first", map.key]
                                : ["second", map.value];
                        return `for (const auto& ${entry} : ${set.cpp}) ${values}.push_back(${this.convert(`${entry}.${part}`, held, native, value.node)});`;
                    }
                    return appendItems(
                        values,
                        native,
                        { ...set, spread: false, constant: undefined },
                        this.intrinsicSpelling(value.node, scope),
                    );
                };
                const { value: appends, awaitNode } = this.trackAwait(() =>
                    given
                        .map((element) =>
                            element.spread
                                ? append(element.value)
                                : `${values}.push_back(${this.expression(element.value, native, scope)});`,
                        )
                        .join(" "),
                );
                return {
                    cpp: this.immediate(
                        this.heldType(kind),
                        `${this.heldType(kind)} ${values}; ${appends} return ${values};`,
                        awaitNode,
                    ),
                    held: kind,
                };
            }
            return {
                cpp: `${this.heldType(kind)}{${given.map((element) => this.expression(element.value, native, scope)).join(", ")}}`,
                held: kind,
            };
        }
        const { value: elements, awaitNode } = this.trackAwait(() =>
            given.map((element) =>
                this.expression(element.value, "value", scope),
            ),
        );
        if (given.every((element) => !element.spread) && elements.length <= 256)
            return {
                cpp: `bbl::ir::make_array({${elements.join(", ")}})`,
                held: "value",
                ...(awaitNode ? { awaitNode } : {}),
            };
        const result = this.temporary();
        const appends = given.map((element, index) =>
            element.spread
                ? `bbl::ir::append_spread(${result}, ${elements[index]!});`
                : `${result}.push_back(${elements[index]!});`,
        );
        return {
            cpp: this.immediate(
                undefined,
                `bbl::js::Array<bbl::ir::Value> ${result}; ${appends.join(" ")} return bbl::ir::Value(${result});`,
                awaitNode,
            ),
            held: "value",
        };
    }

    /**
     * A callback native code calls directly (`directCallback`): a lambda of
     * an element held as `element` (undefined where none is given) and its
     * index, calling `fn`'s definition, its result held as `result`
     * (`truthy`: its truthiness; `void`: dropped).
     */
    private directLambda(
        fn: IrFunction,
        element: Held | undefined,
        result: Held | "truthy",
        scope: Scope,
        node: ts.Node,
        // What the second parameter is given: an index, a comparator's other
        // element, or a map's key.
        second: Held = "number",
        // For reduce/reduceRight: `(acc, element, index)` signature.
        accumulator?: Held,
        // Whether the elements are an array's, whose slots may be empty.
        slots = false,
    ): string {
        const receiver =
            this.withSelf.has(fn) && !this.lexicalThis(fn)
                ? [UNDEFINED_VALUE_CPP]
                : [];
        if (accumulator !== undefined) {
            const parameters = fn.parameters.map((parameter, index) => {
                const kind = this.localHeld(parameter.local);
                if (index === 0)
                    return this.convert("acc", accumulator, kind, node);
                if (index === 1)
                    return element
                        ? this.convert("element", element, kind, node)
                        : this.undefinedAs(kind, node);
                return this.convert("index", "number", kind, node);
            });
            const call = `${this.functionNames.get(fn)!}(${[...this.environment(fn, scope, node), ...receiver, ...parameters].join(", ")})`;
            const returned = held(this.resultRepresentation(fn));
            const target = result === "truthy" ? accumulator : result;
            const body =
                target === "void"
                    ? `${call};`
                    : `return ${this.convert(call, returned, target, node)};`;
            return `[&]([[maybe_unused]] const ${this.heldType(accumulator)}& acc, [[maybe_unused]] ${element ? `const ${this.heldType(element)}&` : "const bbl::ir::Value&"} element, [[maybe_unused]] double index) { ${body} }`;
        }
        // A callback that holds undefined, or reads its number so, is given
        // the slot, which an empty one has no element for.
        const first = fn.parameters[0]?.local;
        const given =
            slots &&
            element &&
            (structOf(element) === undefined || this.absentIsNull(element))
                ? this.slotElement(first, element, node)
                : undefined;
        const parameters = fn.parameters.map((parameter, index) => {
            const kind = this.localHeld(parameter.local);
            return index === 1
                ? this.convert("index", second, kind, node)
                : given !== undefined
                  ? given
                  : element
                    ? this.convert("element", element, kind, node)
                    : this.undefinedAs(kind, node);
        });
        const call = `${this.functionNames.get(fn)!}(${[...this.environment(fn, scope, node), ...receiver, ...parameters].join(", ")})`;
        const returned = held(this.resultRepresentation(fn));
        const body =
            result === "void"
                ? `${call};`
                : `return ${result === "truthy" ? this.truthy({ cpp: call, held: returned }).cpp : this.convert(call, returned, result, node)};`;
        const elementType =
            given !== undefined
                ? `bbl::js::ElementSlot<${this.heldType(element!)}>`
                : element
                  ? `const ${this.heldType(element)}&`
                  : "const bbl::ir::Value&";
        return `[&]([[maybe_unused]] ${elementType} element, [[maybe_unused]] ${second === "number" ? "double" : `const ${this.heldType(second)}&`} index) { ${body} }`;
    }

    /**
     * An `ElementSlot` named `element` as the callback parameter `local`
     * takes it, an empty one as undefined; undefined where the parameter
     * holds no undefined, and takes the element.
     */
    private slotElement(
        local: IrLocal | undefined,
        element: Held,
        node: ts.Node,
    ): string | undefined {
        if (!local) return "";
        const kind = this.localHeld(local);
        if (heldEquals(kind, element))
            return element === "number" && this.storage.lenientLocal(local)
                ? "element.number()"
                : this.absentIsNull(element)
                  ? "element.present()"
                  : undefined;
        const absent = (variantOf(kind) ?? optionalOf(kind))?.absent;
        return kind === "value" || absent === "undefined" || absent === "both"
            ? this.convert(
                  "element.optional()",
                  { kind: "optional", absent: "undefined", value: element },
                  kind,
                  node,
              )
            : undefined;
    }

    /** The cells (and the receiver of an arrow function) a function takes from its creator's or caller's scope. */
    private environment(fn: IrFunction, scope: Scope, node: ts.Node): string[] {
        const cells = this.cellCaptures(fn).map((local) => {
            if (!scope.visible.has(local))
                refuse(
                    node,
                    `'${local.name}', which '${fn.name || "a function"}' captures, is not in scope here.`,
                );
            return this.localName(local);
        });
        if (this.withSelf.has(fn) && this.lexicalThis(fn)) {
            if (!scope.self)
                refuse(
                    node,
                    `${fn.name || "A function"} reads an enclosing \`this\` that is not in scope.`,
                );
            cells.push("self");
        }
        return cells;
    }

    /**
     * A defaulted parameter's dynamic argument (`bbl::ir::present`):
     * absent where it is undefined, else held as the parameter is, a value
     * held other than unboxed converted as an undefaulted one is.
     */
    private presentArgument(
        value: string,
        kind: Held,
        node: ts.Node,
        nothing = false,
    ): string {
        const type = this.heldType(kind);
        // Undefined, where no function reaches the argument.
        if (nothing && !this.isDynamicBoxable(kind))
            return `bbl::ir::present<${type}>(${value}, [&](const bbl::ir::Value& given) { return ${this.absentNative("given", kind, node)}; })`;
        return kind === "value" || unboxedTypes.has(kind)
            ? `bbl::ir::present<${type}>(${value})`
            : `bbl::ir::present<${type}>(${value}, [&](const bbl::ir::Value& given) { return ${this.convert("given", "value", kind, node)}; })`;
    }

    /** A call of `fn`'s definition with dynamic arguments: each unboxed to its parameter. */
    private dynamicArguments(
        parameters: readonly IrParameter[],
        values: string,
    ): string[] {
        return parameters.map((parameter, index) => {
            const kind = this.localHeld(parameter.local);
            if (parameter.rest) {
                const rest = `bbl::js::Array<bbl::ir::Value>(${values}.begin() + std::min<std::ptrdiff_t>(${index}, std::ssize(${values})), ${values}.end())`;
                const element = elementsOf(kind);
                return element
                    ? `bbl::ir::native_from_projected<${this.heldType(element)}>(${rest}, [&](const bbl::ir::Value& given, double) { return ${this.convert("given", "value", element, parameter.local.declaration)}; })`
                    : this.convert(
                          `bbl::ir::Value(${rest})`,
                          "value",
                          kind,
                          parameter.local.declaration,
                      );
            }
            const value = `bbl::ir::argument(${values}, ${index})`;
            return parameter.initializer
                ? this.presentArgument(value, kind, parameter.local.declaration)
                : this.convert(
                      value,
                      "value",
                      kind,
                      parameter.local.declaration,
                  );
        });
    }

    /** Converts one native callback argument to `kind`, using `given.boxed` when boxing an escaped parameter. */
    private nativeCallbackArg(
        given: NativeCallbackSpec["args"][number] | undefined,
        kind: Held,
        node: ts.Node,
    ): string {
        if (!given) return this.undefinedAs(kind, node);
        if (kind === "value" && given.boxed !== undefined) return given.boxed;
        return this.convertSpelled(given, kind, node);
    }

    /**
     * Wraps a native closure (`heldClosure`) as a GC-traced
     * `bbl::js::make_closure(env, [](auto& environment, ...params) { ... })`
     * calling `fn` directly without `bbl::ir::Function` or `Array<Value>` boxing.
     */
    private nativeClosureCallback(
        fn: IrFunction,
        envCpp: string,
        spec: NativeCallbackSpec,
        node: ts.Node,
    ): string {
        const fnName = this.functionNames.get(fn)!;
        const receiver =
            this.withSelf.has(fn) && !this.lexicalThis(fn)
                ? [UNDEFINED_VALUE_CPP]
                : [];
        const envArgs = this.closureEnvArgs(fn, "environment", ".");
        const callArgs = fn.parameters.map((parameter, index) => {
            const kind = this.localHeld(parameter.local);
            const given = spec.args[index];
            if (parameter.initializer) {
                if (!given) return "std::nullopt";
                const defaulted = this.defaultedArgument(
                    given.held,
                    kind,
                    node,
                );
                return defaulted.spell(
                    this.nativeCallbackArg(given, defaulted.as, node),
                );
            }
            return this.nativeCallbackArg(given, kind, node);
        });
        return this.nativeCallbackClosure(
            envCpp,
            `${fnName}(${[...envArgs, ...receiver, ...callArgs].join(", ")})`,
            held(this.resultRepresentation(fn)),
            spec,
            node,
        );
    }

    /** Wraps a `bbl::js::FunctionRef<R(Args...)>` as a C++ `bbl::js::Closure` callback. */
    private nativeFunctionRefCallback(
        fnRef: NonNullable<ReturnType<typeof functionRefOf>>,
        fnCpp: string,
        value: IrExpression | undefined,
        spec: NativeCallbackSpec,
        node: ts.Node,
    ): string {
        const taken =
            (value && this.storage.parametersOf(value)) ??
            Number.POSITIVE_INFINITY;
        const callArgs = fnRef.parameters.map((paramKind, index) =>
            index >= taken
                ? this.unreadArgument(paramKind, node)
                : this.nativeCallbackArg(spec.args[index], paramKind, node),
        );
        return this.nativeCallbackClosure(
            fnCpp,
            `environment(${callArgs.join(", ")})`,
            fnRef.result,
            spec,
            node,
        );
    }

    /**
     * The `bbl::js::make_closure` over `envCpp` whose body is `invoke`
     * (reading `environment`), its `returned` value as `spec.result` asks.
     */
    private nativeCallbackClosure(
        envCpp: string,
        invoke: string,
        returned: Held,
        spec: NativeCallbackSpec,
        node: ts.Node,
    ): string {
        const paramsCpp = [
            "[[maybe_unused]] auto& environment",
            ...spec.params.map(
                (param) => `[[maybe_unused]] ${param.type} ${param.name}`,
            ),
        ].join(", ");
        if (spec.result === "boolean")
            return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) -> bool { return ${this.truthy({ cpp: invoke, held: returned }).cpp}; })`;
        if (spec.result !== undefined && spec.result !== "void")
            return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) -> ${this.heldType(spec.result)} { return ${this.convert(invoke, returned, spec.result, node)}; })`;
        return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) { ${this.convert(invoke, returned, "void", node)}; })`;
    }

    /** Whether a value held as `kind` wraps as a native callback (`nativeCallbackOf`). */
    private isNativeCallable(kind: Held): boolean {
        return (
            closureOf(kind) !== undefined || functionRefOf(kind) !== undefined
        );
    }

    /** A native closure or `FunctionRef` value as the callback `spec` asks for. */
    private nativeCallbackOf(
        callee: {
            readonly cpp: string;
            readonly held: Held;
            readonly value?: IrExpression | undefined;
        },
        spec: NativeCallbackSpec,
        node: ts.Node,
    ): string {
        const closure = closureOf(callee.held);
        return closure !== undefined
            ? this.nativeClosureCallback(
                  this.closureFunction(closure),
                  callee.cpp,
                  spec,
                  node,
              )
            : this.nativeFunctionRefCallback(
                  functionRefOf(callee.held)!,
                  callee.cpp,
                  callee.value,
                  spec,
                  node,
              );
    }

    /** Whether `fn` emits a tag symbol and `make_tagged_closure` (closed or speculative). */
    private isTaggedClosure(fn: IrFunction): boolean {
        return (
            this.storage.closedMethodClosure(fn) ||
            this.storage.speculativeClosure(fn) ||
            this.storage.boxedFunction(fn)
        );
    }

    /**
     * A function value: a `bbl::ir::Function` whose environment holds the
     * function's cells (and an arrow's receiver), calling its definition.
     */
    private closure(fn: IrFunction, scope: Scope, node: ts.Node): Spelled {
        if (fn.owner)
            return refuse(
                node,
                "A method read as a value is not spelled here.",
            );
        const environment = this.environment(fn, scope, node);
        const tagged = this.isTaggedClosure(fn);
        const useNominalEnv = tagged || environment.length > 0;
        const envType = useNominalEnv
            ? this.closureEnvType(fn)
            : "std::tuple<>";
        const invoker = dynamicInvoker(this.dynamicCallBody(fn, node));
        const makeClosure = tagged
            ? `bbl::js::make_tagged_closure(&${this.functionNames.get(fn)!}_tag, ${envType}{${environment.join(", ")}}, ${invoker})`
            : `bbl::js::make_closure(${envType}{${environment.join(", ")}}, ${invoker})`;
        return {
            cpp: `bbl::ir::Value(bbl::ir::Function(${makeClosure}))`,
            held: "value",
        };
    }

    /**
     * The function `expression` makes, held as `kind`: natively, or as a
     * dynamic value. One `borrowed` by a call that only calls it
     * (`onlyCalled`) reads what it captures where it is.
     */
    private nativeClosure(
        expression: IrExpression & { kind: "closure" },
        kind: Held,
        scope: Scope,
        borrowed = false,
    ): Spelled {
        const { node } = expression;
        const fnRef = functionRefOf(kind);
        if (fnRef !== undefined) {
            const fn = expression.function;
            if (this.withSelf.has(fn))
                return refuse(
                    node,
                    "A native FunctionRef closure reads no `this`.",
                );
            const fnName = this.functionNames.get(fn)!;
            const envValues = this.environment(fn, scope, node);
            const fnRefType = this.heldType(kind);
            const retType = this.heldType(fnRef.result);
            const paramDecls = fnRef.parameters.map(
                (param, index) =>
                    `[[maybe_unused]] ${this.heldType(param)} a${index}`,
            );
            const callArgs = fn.parameters.map((parameter, index) => {
                const paramKind = this.localHeld(parameter.local);
                const fromKind = fnRef.parameters[index]!;
                if (parameter.initializer) {
                    const defaulted = this.defaultedArgument(
                        fromKind,
                        paramKind,
                        node,
                    );
                    return defaulted.spell(
                        this.convert(`a${index}`, fromKind, defaulted.as, node),
                    );
                }
                return this.convert(`a${index}`, fromKind, paramKind, node);
            });
            const fnResult = held(this.resultRepresentation(fn));
            const envArgs = borrowed
                ? envValues
                : envValues.map((_, i) => `env->c${i}`);
            const invoke = `${fnName}(${[...envArgs, ...callArgs].join(", ")})`;
            const retStmt =
                fnRef.result === "void"
                    ? `${this.convert(invoke, fnResult, "void", node)};`
                    : `return ${this.unreadResult(fn.returnType, { cpp: invoke, held: fnResult }, fnRef.result) ?? this.convert(invoke, fnResult, fnRef.result, node)};`;
            if (envValues.length === 0) {
                const trampoline = `+[](${["[[maybe_unused]] void*", ...paramDecls].join(", ")}) -> ${retType} { ${retStmt} }`;
                return {
                    cpp: `${fnRefType}::stateless(${trampoline})`,
                    held: kind,
                };
            }
            if (borrowed)
                return {
                    cpp: `bbl::js::borrow_function<${fnRefType}>([&](${paramDecls.join(", ")}) -> ${retType} { ${retStmt} })`,
                    held: kind,
                };
            const envType = this.closureEnvType(fn);
            const trampoline = `+[](${["void* raw_env", ...paramDecls].join(", ")}) -> ${retType} { auto* env = static_cast<${envType}*>(raw_env); ${retStmt} }`;
            return {
                cpp: `${fnRefType}::make(${envType}{${envValues.join(", ")}}, ${trampoline})`,
                held: kind,
            };
        }
        if (closureOf(kind) === undefined)
            return this.closure(expression.function, scope, node);
        if (
            this.withSelf.has(expression.function) &&
            this.lexicalThis(expression.function)
        )
            return refuse(node, "A native arrow function reads no `this`.");
        return {
            cpp: `${this.heldType(kind)}{${this.environment(expression.function, scope, node).join(", ")}}`,
            held: kind,
        };
    }

    /** `return` of what a call gives, held as `result`, as a dynamic value. */
    private returnedValue(cpp: string, result: Held, node: ts.Node): string {
        return `return ${this.convert(cpp, result, "value", node)};`;
    }

    /** The body calling `fn` from a dynamic call: its cells of `environment`, its parameters of `arguments`. */
    private dynamicCallBody(fn: IrFunction, node: ts.Node): string {
        const receiver =
            this.withSelf.has(fn) && !this.lexicalThis(fn) ? ["self_"] : [];
        const fnName = this.functionNames.get(fn)!;
        if (!this.storage.reachable(fn))
            return 'throw bbl::ir::Unsupported("Unreachable closure invoked.");';
        if (
            (this.storage.closedMethodOnly(fn) ||
                this.storage.neverCalledDynamically(fn)) &&
            (!this.storage.speculativeClosure(fn) ||
                this.hasUnboxableNativeSignature(fn) ||
                this.storage.settled(fn) !== undefined)
        )
            return `throw bbl::ir::Unsupported("Non-dynamically-called closure invoked dynamically. (${fnName})");`;
        return this.returnedValue(
            `${fnName}(${[
                ...this.closureEnvArgs(fn, "environment", "."),
                ...receiver,
                ...this.dynamicArguments(fn.parameters, "arguments"),
            ].join(", ")})`,
            held(this.resultRepresentation(fn)),
            node,
        );
    }

    // ── calls ─────────────────────────────────────────────────────────

    /**
     * Each value the spread of `argument`, held natively, gives of what
     * `object` spells it: a tuple struct's lanes, or the elements of an array
     * the type says the length of, an optional one's undefined past its end.
     */
    private spreadLanes(
        argument: IrExpression,
    ): readonly ((object: string) => Spelled)[] | undefined {
        const kind = this.unwrapNativeHeld(this.heldOf(argument));
        const { node } = argument;
        const id = structOf(kind);
        if (id !== undefined) {
            const { length } = this.nativeStruct(id);
            return length === undefined
                ? undefined
                : Array.from({ length }, (_, index) => {
                      const field = this.nativeField(id, String(index), node);
                      return (object) => ({
                          cpp: `${object}->${field.cpp}`,
                          held: field.held,
                      });
                  });
        }
        const elements = elementsOf(kind);
        return (
            elements &&
            this.storage.spreadLanes(argument)?.map(
                ({ optional }, index) =>
                    (object) =>
                        this.nativeElement(
                            object,
                            String(index),
                            elements,
                            optional && !optionalOf(elements)
                                ? {
                                      kind: "optional",
                                      absent: "undefined",
                                      value: elements,
                                  }
                                : elements,
                            node,
                        ),
            )
        );
    }

    /**
     * Whether every spread argument in `args` can be expanded directly into
     * `parameters` without boxing: its lanes each into one of them
     * (`spreadLanes`), or its elements into a rest parameter's.
     */
    private canExpandTupleSpreads(
        parameters: readonly IrParameter[],
        args: readonly IrArgument[],
    ): boolean {
        const restAt = parameters.findIndex((parameter) => parameter.rest);
        const given = this.givenArguments(args, restAt);
        return (
            given !== undefined &&
            (restAt < 0 || !given.slice(restAt).some((each) => each.lane))
        );
    }

    /**
     * The values a call's arguments give, in order: an argument, or each
     * lane of a spread one (`spreadLanes`), whole where it starts in the
     * rest parameter at `restAt`. Undefined where a spread one's lanes are
     * not known.
     */
    private givenArguments(
        args: readonly IrArgument[],
        restAt = -1,
    ): GivenArgument[] | undefined {
        const given: GivenArgument[] = [];
        for (const [from, argument] of args.entries()) {
            if (!argument.spread || (restAt >= 0 && given.length >= restAt)) {
                given.push({ from, argument });
                continue;
            }
            const lanes = this.spreadLanes(argument.value);
            if (!lanes) return undefined;
            for (const lane of lanes) given.push({ from, argument, lane });
        }
        return given;
    }

    /** What a spread argument's lanes are read off, and whether they take it bound: each would evaluate it again. */
    private spreadOperand(
        argument: IrExpression,
        scope: Scope,
    ): { readonly tuple: Operand; readonly once: boolean } {
        const tuple = this.presentNativeOperand(
            this.operand(argument, scope),
            argument.node,
        );
        return { tuple, once: !tuple.local || tuple.effects };
    }

    /**
     * How a call gives a defaulted parameter held as `paramKind` an argument
     * held as `argHeld`: absent where the argument is undefined, whatever
     * representation holds the undefined. `given` is an argument known only
     * to be the null constant, which is no undefined; `nothing`, one that
     * holds no object where it is dynamic (`presentArgument`).
     */
    private defaultedArgument(
        argHeld: Held,
        paramKind: Held,
        node: ts.Node,
        { isNull = false, nothing = false } = {},
    ): DefaultedArgument {
        const type = this.heldType(paramKind);
        const engaged = (cpp: string): string =>
            `std::optional<${type}>(${cpp})`;
        const present: DefaultedArgument = {
            as: paramKind,
            present: true,
            spell: engaged,
        };
        const dynamic: DefaultedArgument = {
            as: "value",
            present: false,
            spell: (cpp) => this.presentArgument(cpp, paramKind, node, nothing),
        };
        /** Read as it is held, absent where it holds undefined, else converted. */
        const tested: DefaultedArgument = {
            as: argHeld,
            present: false,
            spell: (cpp) => {
                const given = this.temporary();
                const absent = this.nullish(
                    { cpp: given, held: argHeld },
                    "undefined",
                );
                return `[&](const ${this.heldType(argHeld)}& ${given}) -> std::optional<${type}> { if (${absent.cpp}) return std::nullopt; return std::optional<${type}>(std::in_place, ${this.convert(given, argHeld, paramKind, node)}); }(${cpp})`;
            },
        };
        if (isNull) return present;
        if (typeof argHeld === "string")
            switch (argHeld) {
                case "value":
                case "void":
                    return dynamic;
                case "json":
                    return tested;
                case "number":
                case "string":
                case "boolean":
                case "bigint":
                case "dataview":
                    return present;
            }
        switch (argHeld.kind) {
            case "optional":
                if (argHeld.absent === "null") return present;
                if (heldEquals(argHeld.value, paramKind))
                    return { as: argHeld, present: false, spell: (cpp) => cpp };
                if (heldEquals(argHeld, paramKind))
                    return {
                        as: argHeld,
                        present: false,
                        spell: (cpp) =>
                            `bbl::ir::present_optional_argument(${cpp})`,
                    };
                return dynamic;
            case "variant":
                return argHeld.absent === "undefined" ||
                    argHeld.absent === "both"
                    ? tested
                    : present;
            // A struct reference to none reaches the prologue, which takes
            // the default there (`parameterPrologue`). A function declared
            // without a value is none until it is set, and a call of it
            // finds no function.
            case "struct":
            case "closure":
            case "function-ref":
            case "handle":
            case "array":
            case "map":
            case "entry":
            case "set":
            case "dictionary":
            case "typed":
            case "promise":
                return present;
        }
    }

    /**
     * A direct call's arguments in its callee's parameters: a default's
     * absence, a rest array, undefined for a missing one; extra arguments
     * are evaluated and dropped.
     */
    private callArguments(
        parameters: readonly IrParameter[],
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): {
        readonly operands: Operand[];
        readonly spell: (values: string[]) => string[];
        readonly bindOnce?: ReadonlySet<number>;
    } {
        const operands: Operand[] = [];
        const slots: ((values: string[]) => string)[] = [];
        const bindOnce = new Set<number>();
        const take = (
            argument: IrArgument,
            kind: Held,
            reference = false,
            called = false,
        ): number => {
            const made = unview(argument.value);
            if (
                called &&
                made.kind === "closure" &&
                !this.withSelf.has(made.function)
            ) {
                operands.push(
                    this.operandOf(
                        made,
                        this.nativeClosure(made, kind, scope, true),
                    ),
                );
                return operands.length - 1;
            }
            const spelled = this.operand(argument.value, scope);
            const cpp = this.converted(spelled, kind, argument.value.node);
            operands.push({
                ...spelled,
                cpp: reference
                    ? this.referenceArgument(spelled, cpp, this.heldType(kind))
                    : cpp,
                held: kind,
            });
            return operands.length - 1;
        };
        const restAt = parameters.findIndex((parameter) => parameter.rest);
        const given =
            this.givenArguments(args, restAt) ??
            refuse(node, "A spread argument is not spelled yet.");
        // The operand each argument read by lanes is, evaluated where it
        // stands among the others.
        const tuples = new Map<number, number>();
        const whole = new Set(
            given.filter(({ lane }) => !lane).map(({ from }) => from),
        );
        let reached = 0;
        const reach = (end: number): void => {
            for (; reached < end; reached++) {
                const { value, spread } = args[reached]!;
                if (!spread || whole.has(reached)) continue;
                const { tuple, once } = this.spreadOperand(value, scope);
                if (once) bindOnce.add(operands.length);
                tuples.set(reached, operands.length);
                operands.push(tuple);
            }
        };
        // A call giving each defaulted parameter of a function whose body
        // takes them bound (`boundDefaults`) as it holds it, or nothing,
        // calls the body: with the default, a constant, for nothing.
        const defaulted = parameters.find((parameter) => parameter.initializer);
        let body =
            defaulted !== undefined &&
            this.boundDefaults(defaulted.local.function);
        const absent = (parameter: IrParameter, kind: Held): string =>
            body && parameter.initializer
                ? `${this.heldType(kind)}(${this.expression(parameter.initializer, kind, scope)})`
                : "std::nullopt";
        let next = 0;
        for (const parameter of parameters) {
            if (parameter.rest) {
                reach(args.length);
                const rest = given
                    .slice(next)
                    .map(({ argument, lane }) =>
                        lane
                            ? refuse(
                                  node,
                                  "A tuple spread across a rest parameter is not spelled yet.",
                              )
                            : argument,
                    );
                next = given.length;
                const kind = this.localHeld(parameter.local);
                if (rest.some((each) => each.spread)) {
                    const list = operands.length;
                    operands.push(
                        this.operandOf(
                            {
                                kind: "array",
                                elements: rest,
                                type: parameter.local.type,
                                node,
                            },
                            this.listOf(rest, kind, scope),
                        ),
                    );
                    slots.push((values) => values[list]!);
                    continue;
                }
                const element = elementsOf(kind) ?? "value";
                const indices = rest.map((each) => take(each, element));
                slots.push((values) => {
                    const given = indices.map((index) => values[index]!);
                    return elementsOf(kind) === undefined
                        ? `bbl::ir::make_array(${literalValuesCpp(given)})`
                        : `${this.heldType(kind)}{${given.join(", ")}}`;
                });
                continue;
            }
            const kind = this.localHeld(parameter.local);
            const item = given[next++];
            if (!item) {
                slots.push(() =>
                    parameter.initializer
                        ? absent(parameter, kind)
                        : this.undefinedAs(kind, node),
                );
                continue;
            }
            reach(item.from + 1);
            const { argument, lane } = item;
            if (lane) {
                const tuple = tuples.get(item.from)!;
                if (parameter.initializer) body = false;
                const laneHeld = lane("").held;
                const defaulted = parameter.initializer
                    ? this.defaultedArgument(laneHeld, kind, node)
                    : undefined;
                slots.push((values) => {
                    const converted = this.convertSpelled(
                        lane(values[tuple]!),
                        defaulted ? defaulted.as : kind,
                        argument.value.node,
                    );
                    return defaulted ? defaulted.spell(converted) : converted;
                });
                continue;
            }
            const constant = constantOf(argument.value);
            if (
                parameter.initializer &&
                constant !== undefined &&
                constant.value === undefined
            ) {
                slots.push(() => absent(parameter, kind));
                continue;
            }
            const defaulted = parameter.initializer
                ? this.defaultedArgument(
                      this.heldOf(argument.value),
                      kind,
                      node,
                      {
                          isNull:
                              constant !== undefined && constant.value === null,
                          nothing: this.storage.holdsNothing(argument.value),
                      },
                  )
                : undefined;
            const index = take(
                argument,
                defaulted ? defaulted.as : kind,
                this.referenceParameter(parameter),
                this.onlyCalled(parameter),
            );
            if (defaulted && !defaulted.present) body = false;
            slots.push((values) =>
                !defaulted
                    ? values[index]!
                    : body
                      ? `${this.heldType(kind)}(${values[index]!})`
                      : defaulted.spell(values[index]!),
            );
        }
        for (const { from, argument, lane } of given.slice(next)) {
            reach(from + 1);
            if (lane) continue;
            const op = this.operand(argument.value, scope);
            if (op.effects || (!op.constant && op.local === undefined)) {
                bindOnce.add(operands.length);
                operands.push(
                    op.held === "void"
                        ? { ...op, cpp: this.boxed(op, node), held: "value" }
                        : op,
                );
            }
        }
        reach(args.length);
        return {
            operands,
            spell: (values) => slots.map((slot) => slot(values)),
            ...(bindOnce.size > 0 ? { bindOnce } : {}),
        };
    }

    /** Bind side-effectful or non-local surplus arguments in order, boxing void results. */
    private bindSurplusArguments(
        rawArgs: readonly Operand[],
        paramCount: number,
        offset: number,
        node: ts.Node,
    ): {
        readonly operands: Operand[];
        readonly bindOnce: ReadonlySet<number> | undefined;
    } {
        const bindOnce = new Set<number>();
        const operands = rawArgs.map((operand, index) => {
            if (
                index >= paramCount &&
                (operand.effects ||
                    (!operand.constant && operand.local === undefined))
            ) {
                bindOnce.add(index + offset);
                if (operand.held === "void")
                    return {
                        ...operand,
                        cpp: this.boxed(operand, node),
                        held: "value" as const,
                    };
            }
            return operand;
        });
        return {
            operands,
            bindOnce: bindOnce.size > 0 ? bindOnce : undefined,
        };
    }

    /**
     * A dispatch's arguments after its receiver or callee, those past the
     * parameters of its target taking the fewest bound as surplus
     * (`bindSurplusArguments`): a branch whose target omits one spells none
     * of it, so one that runs code is evaluated once, before the dispatch.
     */
    private bindOmittedArguments(
        rawArgs: readonly Operand[],
        targets: readonly IrClosedMethodTarget[],
        node: ts.Node,
    ): {
        readonly operands: Operand[];
        readonly bindOnce: ReadonlySet<number> | undefined;
    } {
        return this.bindSurplusArguments(
            rawArgs,
            Math.min(
                ...targets.map(
                    ({ fn }) =>
                        (this.targetReference(fn) ?? fn).parameters.length,
                ),
            ),
            1,
            node,
        );
    }

    /** Shift a `bindOnce` index set when leading operands (callee / receiver) are prepended. */
    private shiftBindOnce(
        bindOnce: ReadonlySet<number> | undefined,
        offset: number,
    ): ReadonlySet<number> | undefined {
        if (!bindOnce || bindOnce.size === 0) return undefined;
        return new Set([...bindOnce].map((index) => index + offset));
    }

    /**
     * Arguments of a dynamic call, each boxed, and the `bbl::js::Array`
     * they make (their values as `sequenced` gives them): a spread
     * argument's iteration appended in its place.
     */
    private dynamicCallArguments(
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): {
        readonly operands: Operand[];
        readonly array: (values: readonly string[]) => string;
    } {
        const operands = args.map((argument): Operand => {
            const spelled = this.operand(argument.value, scope);
            const boxed = this.boxed(spelled, node);
            return {
                ...spelled,
                cpp: argument.spread ? this.spreadSnapshot(boxed) : boxed,
                held: "value",
                effects: spelled.effects || argument.spread,
            };
        });
        return {
            operands,
            array: (values) =>
                this.argumentPack(
                    values.map((cpp, index) => ({
                        cpp,
                        spread: args[index]!.spread,
                        ...(cpp === operands[index]!.cpp &&
                        operands[index]!.awaitNode
                            ? { awaitNode: operands[index]!.awaitNode }
                            : {}),
                    })),
                ),
        };
    }

    /** An array an operation flattens, its holes left out. */
    private withoutHoles(list: Operand, node: ts.Node): Operand {
        const native = elementsOf(this.unwrapNativeHeld(list.held));
        return {
            cpp: native
                ? `bbl::js::array_without_holes(${this.presentNativeOperand(list, node).cpp})`
                : `bbl::ir::detail::without_holes(${this.boxed(list, node)})`,
            held: native ? this.unwrapNativeHeld(list.held) : "value",
            node: list.node,
            effects: list.effects,
            constant: false,
        };
    }

    /**
     * A spread argument's values, iterated where it stands: the arguments
     * after it run after its iteration, as JavaScript evaluates them.
     */
    private spreadSnapshot(value: string): string {
        return `bbl::ir::Value(bbl::ir::collect(${value}))`;
    }

    /** Stack argument pack for dynamic calls (no heap Array unless a spread is present). */
    private argumentPack(
        values: readonly {
            readonly cpp: string;
            readonly spread: boolean;
            readonly awaitNode?: ts.Node;
        }[],
    ): string {
        if (values.some((value) => value.spread))
            return this.argumentArray(values);
        if (values.length === 0) return "bbl::ir::Args{}";
        return `std::array<bbl::ir::Value, ${values.length}>{${values.map((value) => value.cpp).join(", ")}}`;
    }

    /** A call's arguments (each a value's C++) as a `bbl::js::Array`, a spread's iteration appended. */
    private argumentArray(
        values: readonly {
            readonly cpp: string;
            readonly spread: boolean;
            readonly awaitNode?: ts.Node;
        }[],
    ): string {
        if (!values.some((value) => value.spread))
            return `bbl::js::Array<bbl::ir::Value>{${values.map((value) => value.cpp).join(", ")}}`;
        const array = this.temporary();
        return this.immediate(
            "bbl::js::Array<bbl::ir::Value>",
            `bbl::js::Array<bbl::ir::Value> ${array}; ${values
                .map((value) =>
                    value.spread
                        ? `bbl::ir::append_spread(${array}, ${value.cpp});`
                        : `${array}.push_back(${value.cpp});`,
                )
                .join(" ")} return ${array};`,
            values.find((value) => value.awaitNode)?.awaitNode,
        );
    }

    /**
     * A call. `stack`: a call of `StackStructs.calls`, of its function's
     * body that returns its native struct by value (`Spelled.stack`).
     */
    private call(
        expression: IrExpression & { kind: "call" },
        scope: Scope,
        awaited = false,
        stack = false,
    ): Spelled {
        const node = expression.node;
        const callee = expression.callee;
        if (
            expression.optional ||
            ((callee.kind === "method" ||
                callee.kind === "intrinsic" ||
                callee.kind === "keyed-method" ||
                callee.kind === "private") &&
                callee.optional)
        )
            return refuse(
                node,
                "An optional link outside its optional chain is not spelled.",
            );
        switch (callee.kind) {
            case "function": {
                const fn = callee.function;
                if (fn.owner && !callee.receiver)
                    return refuse(
                        node,
                        "A method called by name is not spelled yet.",
                    );
                // A function's own `this` is its caller's receiver: the class a
                // static method is called on, else undefined.
                const { value: receiver, awaitNode: receiverAwait } =
                    this.trackAwait(() =>
                        this.withSelf.has(fn) && !this.lexicalThis(fn)
                            ? [
                                  callee.receiver
                                      ? this.expression(
                                            callee.receiver,
                                            "value",
                                            scope,
                                        )
                                      : UNDEFINED_VALUE_CPP,
                              ]
                            : [],
                    );
                const environment = this.environment(fn, scope, node);
                // A call of an async function whose promise stays native
                // (`IrStorage.settled`) calls its coroutine directly: either
                // awaited in place, or held as a native `bbl::js::Promise<T>`.
                const settledFn = this.storage.settled(fn) !== undefined;
                const name = stack
                    ? this.stackResultName(fn)
                    : awaited || settledFn
                      ? `${this.functionNames.get(fn)!}_async`
                      : this.functionNames.get(fn)!;
                const result = awaited
                    ? this.settledHeld(fn)
                    : settledFn
                      ? heldPromise(this.settledHeld(fn))
                      : held(this.resultRepresentation(fn));
                // What the call's C++ is of `result`: its promise, or the struct itself.
                const form = awaited
                    ? { promise: true as const }
                    : stack
                      ? { stack: true as const }
                      : {};
                // Spread arguments of non-tuple values bind through a dynamic array;
                // native tuple spreads expand directly into the function's parameters.
                if (
                    expression.arguments.some((argument) => argument.spread) &&
                    !this.canExpandTupleSpreads(
                        fn.parameters,
                        expression.arguments,
                    )
                ) {
                    const { operands, array } = this.dynamicCallArguments(
                        expression.arguments,
                        scope,
                        node,
                    );
                    const values = this.temporary();
                    const invoke = `${name}(${[
                        ...environment,
                        ...receiver,
                        ...this.dynamicArguments(fn.parameters, values),
                    ].join(", ")})`;
                    return {
                        cpp: this.immediate(
                            this.spelledType({
                                cpp: invoke,
                                held: result,
                                ...form,
                            }),
                            `const auto ${values} = ${array(operands.map((operand) => operand.cpp))}; ${result === "void" ? `${invoke};` : `return ${invoke};`}`,
                            receiverAwait ??
                                operands.find((operand) => operand.awaitNode)
                                    ?.awaitNode,
                        ),
                        held: result,
                        ...form,
                    };
                }
                const { operands, spell, bindOnce } = this.callArguments(
                    fn.parameters,
                    expression.arguments,
                    scope,
                    node,
                );
                return this.sequenced(
                    operands,
                    (values) => ({
                        cpp: `${name}(${[...environment, ...receiver, ...spell(values)].join(", ")})`,
                        held: result,
                        ...form,
                    }),
                    bindOnce,
                );
            }
            case "super": {
                if (!scope.self)
                    return refuse(node, "super() outside a constructor.");
                const { operands, spell, bindOnce } = this.callArguments(
                    this.constructorParameters(callee.class),
                    expression.arguments,
                    scope,
                    node,
                );
                return this.sequenced(
                    operands,
                    (values) => ({
                        cpp: `${this.constructorNames.get(callee.class)!}(${[...(callee.class.construct ? this.environment(callee.class.construct, scope, node) : []), "self", ...spell(values)].join(", ")})`,
                        held: "void",
                    }),
                    bindOnce,
                );
            }
            case "super-method":
                return this.superMethodCall(
                    callee,
                    expression.arguments,
                    scope,
                    node,
                );
            case "super-library": {
                if (!scope.self)
                    return refuse(node, "super() outside a constructor.");
                if (!IR_ERROR_CLASSES.has(callee.name))
                    return refuse(
                        node,
                        `super() of the library's ${callee.name} is not spelled yet.`,
                    );
                if (expression.arguments.length > 1)
                    return refuse(
                        node,
                        "An error's options (its cause) are not spelled yet.",
                    );
                if (expression.arguments.some((argument) => argument.spread))
                    return refuse(
                        node,
                        "A spread argument of super() of a library error is not spelled.",
                    );
                const [message] = this.dynamicCallArguments(
                    expression.arguments,
                    scope,
                    node,
                ).operands;
                return {
                    cpp: `bbl::ir::construct_error(self, ${message?.cpp ?? UNDEFINED_VALUE_CPP})`,
                    held: "void",
                };
            }
            case "private":
                return this.privateMethodCall(
                    callee,
                    expression.arguments,
                    scope,
                    node,
                );
            case "keyed-method":
                return this.keyedCall(
                    this.operand(callee.receiver, scope),
                    callee.key,
                    expression.arguments,
                    scope,
                    node,
                );
            case "method": {
                const beforeRender = this.sceneBeforeRenderCall(
                    callee.receiver,
                    callee.name,
                    expression.arguments,
                    scope,
                );
                if (beforeRender) return beforeRender;
                const upload = this.deviceQueueWrite(expression, scope);
                if (upload) return upload;
                // An engine object's method yielding a value (a GPU
                // texture's view, a device's sampler).
                const engineValue =
                    this.engineTypeOf(callee.receiver) &&
                    this.engine(node, scope).valueMethod(
                        this.engineOperand(callee.receiver, scope),
                        callee.name,
                        expression.arguments.map((argument) =>
                            argument.spread
                                ? refuseEngine(
                                      argument.value.node,
                                      "A spread argument of an engine object's method is not spelled.",
                                  )
                                : this.engineOperand(argument.value, scope),
                        ),
                        node,
                    );
                if (engineValue)
                    return this.engineResult(
                        engineValue,
                        this.heldOf(expression),
                        node,
                    );
                // An engine object's method of no result, read as a value
                // (an arrow's body): its statement, then undefined.
                const statement = this.engineMethodCall(expression, scope);
                if (statement !== undefined)
                    return {
                        cpp: `[&]() -> bbl::ir::Value { ${statement} return bbl::ir::Value(); }()`,
                        held: "value",
                    };
                // A method of the library class every value of the
                // receiver is constructed by (`libraryClass`): that class's.
                const library = this.storage.libraryClass(callee.receiver);
                const method = library && `${library}.prototype.${callee.name}`;
                if (method && IR_INTRINSICS.has(method))
                    return this.intrinsicCall(
                        method,
                        this.receiverOperand(callee.receiver, scope),
                        expression.arguments,
                        scope,
                        expression,
                    );
                const listener = structuralListenerName(
                    expression,
                    this.engineProgram?.facts,
                );
                if (listener) {
                    return this.intrinsicCall(
                        listener,
                        this.receiverOperand(callee.receiver, scope),
                        expression.arguments,
                        scope,
                        expression,
                    );
                }
                this.dynamicReceiver(callee.receiver, "A method call", node);
                return this.methodCall(
                    this.operand(callee.receiver, scope),
                    callee.receiver,
                    callee.name,
                    expression.arguments,
                    scope,
                    expression,
                );
            }
            case "value": {
                // A local the function declares holding a closure it never
                // replaces: that closure's definition, called directly.
                const closure = localClosure(callee.value, scope.function);
                if (closure)
                    return this.call(
                        {
                            ...expression,
                            callee: { kind: "function", function: closure },
                        },
                        scope,
                    );
                return this.valueCall(
                    this.operand(callee.value, scope),
                    expression.arguments,
                    scope,
                    node,
                    expression,
                );
            }
            case "intrinsic": {
                const engineName = engineCallName(expression);
                if (engineName !== undefined)
                    return this.engineCall(engineName, expression, scope);
                const timer = this.engineTimer(
                    callee.name,
                    expression.arguments,
                    scope,
                    expression,
                );
                if (timer) return timer;
                const beforeRender =
                    callee.receiver &&
                    callee.name.startsWith("Array.prototype.")
                        ? this.sceneBeforeRenderCall(
                              callee.receiver,
                              callee.name.slice("Array.prototype.".length),
                              expression.arguments,
                              scope,
                          )
                        : undefined;
                if (beforeRender) return beforeRender;
                const assigned = this.engineObjectAssign(expression, scope);
                if (assigned) return assigned;
                const upload = this.deviceQueueWrite(expression, scope);
                if (upload) return upload;
                // The engine's erased surface canvas is no operand: its
                // methods' rows spell it over the engine.
                return this.intrinsicCall(
                    callee.name,
                    callee.receiver &&
                        !this.erasedSurfaceCanvas(callee.receiver)
                        ? this.receiverOperand(callee.receiver, scope)
                        : undefined,
                    expression.arguments,
                    scope,
                    expression,
                );
            }
        }
    }

    /**
     * Whether a value is a read of the canvas that is the engine's surface
     * outside a realm, whose lookup went (`eraseSurfaceCanvases`).
     */
    private erasedSurfaceCanvas(value: IrExpression): boolean {
        const facts = this.engineProgram?.facts;
        const read = unview(value);
        return (
            !!facts?.engineLocal &&
            !facts.realm &&
            !this.engineProgram?.pageSurface &&
            read.kind === "local" &&
            facts.surfaceCanvases.has(read.local)
        );
    }

    /** A write of the engine's GPU queue (`deviceQueueCall`), a texture's or a buffer's; undefined for another call. */
    private deviceQueueWrite(
        expression: IrExpression,
        scope: Scope,
    ): Spelled | undefined {
        return (
            this.pixelsTextureUpload(expression, scope) ??
            this.gpuBufferWrite(expression, scope)
        );
    }

    /**
     * `device.queue.writeBuffer(buffer, offset, data, dataOffset, size)` on
     * the engine's GPU device, its data an ArrayBuffer (`GPU_BUFFER_WRITE`):
     * the queue is never held; undefined for another call.
     */
    private gpuBufferWrite(
        expression: IrExpression,
        scope: Scope,
    ): Spelled | undefined {
        const args = deviceQueueCall(expression, "writeBuffer");
        if (!args) return undefined;
        const node = expression.node;
        const engine = this.engineProgram?.facts.engineLocal;
        const [buffer, offset, data, dataOffset, size] = args.map((argument) =>
            argument.spread
                ? undefined
                : this.engineOperand(argument.value, scope),
        );
        const target = buffer?.boxed?.();
        const bytes = data?.arrayBuffer?.("GPUQueue.writeBuffer's data");
        const numbers = [offset, dataOffset, size].map((lane) =>
            lane?.asNumber?.(),
        );
        if (
            !engine ||
            args.length !== 5 ||
            target === undefined ||
            bytes === undefined ||
            numbers.some((lane) => lane === undefined)
        )
            return refuse(
                node,
                "GPUQueue.writeBuffer takes a buffer of the program's engine, its offset, an ArrayBuffer, the data's offset and size here.",
            );
        return {
            cpp: GPU_BUFFER_WRITE.cpp(
                this.hostEngineReference(engine, scope, node),
                [target, numbers[0]!, bytes, numbers[1]!, numbers[2]!],
            ),
            held: "void",
        };
    }

    /**
     * `device.queue.writeTexture({ texture: pixels.texture }, texels, ...)`
     * on the engine's GPU device: the pixels texture's upload
     * (`PIXELS_TEXTURE_UPLOAD`), the queue and the GPU texture never held;
     * undefined for another call.
     */
    private pixelsTextureUpload(
        expression: IrExpression,
        scope: Scope,
    ): Spelled | undefined {
        const upload = pixelsTextureUpload(expression);
        if (!upload) return undefined;
        const node = expression.node;
        if (this.engineTypeOf(upload.texture) !== "texture")
            return refuse(
                node,
                "GPUQueue.writeTexture currently updates createTexture2DFromPixels results.",
            );
        const engine = this.engineProgram?.facts.engineLocal;
        const pixels =
            upload.texels &&
            this.engineOperand(upload.texels, scope).typedArray?.(
                "u8",
                "GPUQueue.writeTexture's source",
            );
        if (!engine || !pixels)
            return refuse(
                node,
                "GPUQueue.writeTexture's source is a Uint8Array of the program's engine here.",
            );
        return {
            cpp: PIXELS_TEXTURE_UPLOAD.cpp(
                this.hostEngineReference(engine, scope, node),
                // The stored texture's pixels alternative, the one a
                // `createTexture2DFromPixels` made.
                `std::get<bbl::PixelsTexture>(${this.engineOperand(upload.texture, scope).cpp})`,
                pixels,
            ),
            held: "void",
        };
    }

    /**
     * `Object.assign(object, options)` on an engine object: each of the
     * options' properties stored on it in order, as its own store would
     * (`EngineEmission.write`), the options an object literal or a local
     * record of one shape; the object, boxed. The object and the options
     * that run code are read before the first store. Undefined for another
     * call.
     */
    private engineObjectAssign(
        expression: IrExpression & { kind: "call" },
        scope: Scope,
    ): Spelled | undefined {
        const [target, source, ...rest] = expression.arguments;
        if (
            expression.callee.kind !== "intrinsic" ||
            expression.callee.name !== "Object.assign" ||
            !target ||
            target.spread ||
            !this.engineTypeOf(target.value)
        )
            return undefined;
        const node = expression.node;
        if (!source || source.spread || rest.length > 0)
            return refuse(
                node,
                "Object.assign on an engine object takes one options record here.",
            );
        const fields = objectFields(source.value);
        const bindings: EngineBinding[] = [];
        let object = this.storeReceiver(
            target.value,
            source.value,
            scope,
            bindings,
        );
        if (bindings.length === 0 && this.expressionHasEffects(target.value)) {
            const cpp = this.temporary();
            bindings.push({
                expression: target.value,
                statements: [
                    this.evaluatedOnce("auto", cpp, object.cpp, {
                        isConst: true,
                    }),
                ],
            });
            object = { ...object, cpp };
        }
        const options = this.engineOperand(
            source.value,
            scope,
            bindings,
            fields !== undefined &&
                [...fields.values()]
                    .slice(1)
                    .some((value) => this.expressionHasEffects(value)),
        );
        const names = fields ? [...fields.keys()] : options.record?.names;
        const field = options.field ?? options.record?.field;
        if (!names || !field)
            return refuse(
                node,
                "Object.assign on an engine object of other than an object literal or a record of one shape is not spelled yet.",
            );
        const engine = this.engine(node, scope);
        const stores = names.map((name) =>
            this.engineCpp(
                engine.write(
                    object,
                    name,
                    field(name) ??
                        refuse(
                            node,
                            `Object.assign's ${name} is not read here.`,
                        ),
                    expression,
                ),
            ),
        );
        const statements = [
            ...bindings.flatMap((binding) => binding.statements),
            ...stores,
        ];
        return {
            cpp: `[&]() -> bbl::ir::Value { ${statements.join(" ")} return ${this.boxed({ cpp: object.cpp, held: heldHandle(this.engineTypeOf(target.value)!) }, node)}; }()`,
            held: "value",
        };
    }

    /**
     * `scene._beforeRender.push(fn)`, `.indexOf(fn)` and
     * `.splice(start, count)`: the scene's before-render list
     * (`SCENE_BEFORE_RENDER_LIST`), its entries keyed by the function's
     * listener identity; undefined for another call.
     */
    private sceneBeforeRenderCall(
        receiver: IrExpression,
        method: string,
        args: readonly IrArgument[],
        scope: Scope,
    ): Spelled | undefined {
        const list = unview(receiver);
        if (
            list.kind !== "property" ||
            list.name !== "_beforeRender" ||
            this.engineTypeOf(list.object) !== "scene"
        )
            return undefined;
        const node = list.node;
        const scene = this.engineOperand(list.object, scope).cpp;
        const operands = args.map((argument) =>
            argument.spread
                ? refuse(
                      node,
                      "A spread argument of scene._beforeRender's methods is not spelled.",
                  )
                : argument.value,
        );
        const only = (count: number): void => {
            if (operands.length !== count)
                refuse(
                    node,
                    `scene._beforeRender.${method} takes ${count} argument(s) here.`,
                );
        };
        switch (method) {
            case "push": {
                only(1);
                const fn = this.temporary();
                return {
                    cpp: `[&](const bbl::ir::Value& ${fn}) { return ${SCENE_BEFORE_RENDER_LIST.push(scene, `bbl::ir::listener_identity(${fn})`, `bbl::ir::ProgramCallback<double>{${fn}}`)}; }(${this.expression(operands[0]!, "value", scope)})`,
                    held: "number",
                };
            }
            case "indexOf":
                only(1);
                return {
                    cpp: SCENE_BEFORE_RENDER_LIST.indexOf(
                        scene,
                        `bbl::ir::listener_identity(${this.expression(operands[0]!, "value", scope)})`,
                    ),
                    held: "number",
                };
            case "splice":
                only(2);
                return {
                    cpp: SCENE_BEFORE_RENDER_LIST.splice(
                        scene,
                        this.expression(operands[0]!, "number", scope),
                        this.expression(operands[1]!, "number", scope),
                    ),
                    held: "void",
                };
            default:
                return refuse(
                    node,
                    `scene._beforeRender.${method} is not spelled yet.`,
                );
        }
    }

    /**
     * `receiver.name(...)` through the receiver's shape and the site's
     * method cache; `receiverExpression` is the receiver's IR, which tells
     * an array's or a string's library member (the frontend's intrinsic)
     * from its element.
     */
    private methodCall(
        receiver: Operand,
        receiverExpression: IrExpression,
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ): Spelled {
        const node = site.node;
        receiver = this.presentNativeOperand(receiver, node);
        // A native map's method, named where the checker gives its receiver
        // no Map type (`let m: Map<K, V> | null = null` filled elsewhere):
        // the map's operation, as storage holds it.
        const mapEntries = entriesOf(receiver.held);
        if (
            mapEntries &&
            (mapEntries.weak
                ? nativeWeakMapMethod(name)
                : nativeMapMethod(name))
        )
            return this.intrinsicCall(
                `${mapEntries.weak ? "WeakMap" : "Map"}.prototype.${name}`,
                receiver,
                args,
                scope,
                site,
            );
        // A native class's method, called directly on its struct.
        const struct = structOf(receiver.held);
        if (struct !== undefined) {
            const method = this.structClass(struct)?.methods.get(name);
            // A field holding functions that read no `this`: called as a value.
            if (!method) {
                const field = this.propertyRead(receiver, name, node);
                const unwrappedField = this.unwrapNativeHeld(field.held);
                const closure = closureOf(unwrappedField);
                if (
                    closure !== undefined &&
                    this.withSelf.has(this.closureFunction(closure))
                )
                    return this.literalMethodCall(
                        this.closureFunction(closure),
                        receiver,
                        name,
                        args,
                        scope,
                        node,
                    );
                if (
                    closure !== undefined ||
                    functionRefOf(unwrappedField) !== undefined
                )
                    return this.valueCall(
                        {
                            ...field,
                            node,
                            effects: true,
                            constant: false,
                        },
                        args,
                        scope,
                        node,
                    );
                const closed =
                    field.held === "value" &&
                    this.targetedMethodCall(receiver, name, args, scope, site);
                if (closed) return closed;
                const { operands, array } = this.dynamicCallArguments(
                    args,
                    scope,
                    node,
                );
                if (!this.readsReceiver(site))
                    return this.sequenced(operands, (values) => ({
                        cpp: `bbl::ir::call(${this.boxed(field, node)}, ${UNDEFINED_VALUE_CPP}, ${array(values)})`,
                        held: "value",
                    }));
                return this.sequenced(
                    [receiver, ...operands],
                    ([object, ...values]) => {
                        const called = rebound(receiver, object!);
                        return {
                            cpp: `bbl::ir::call(${this.boxed(this.propertyRead(called, name, node), node)}, ${this.boxed(called, node)}, ${array(values)})`,
                            held: "value",
                        };
                    },
                    new Set([0]),
                );
            }
            if (this.cellCaptures(method).length > 0)
                return refuse(
                    node,
                    "A method capturing a local is not spelled yet.",
                );
            const { operands, spell, bindOnce } = this.callArguments(
                method.parameters,
                args,
                scope,
                node,
            );
            const shifted = this.shiftBindOnce(bindOnce, 1);
            const settledMethod = this.storage.settled(method) !== undefined;
            return this.sequenced(
                [receiver, ...operands],
                ([object, ...values]) => ({
                    cpp: `${this.functionNames.get(method)!}${settledMethod ? "_async" : ""}(${[this.receiverArgument(receiver, object), ...spell(values)].join(", ")})`,
                    held: settledMethod
                        ? heldPromise(this.settledHeld(method))
                        : held(this.resultRepresentation(method)),
                }),
                shifted,
            );
        }
        // A dynamic object defines the property a literal's getter is of.
        const getter = getterProperty(name);
        if (getter !== undefined)
            return this.propertyRead(receiver, getter, node);
        const receiverKind =
            this.storage.representation(receiverExpression).kind;
        if (
            (receiverKind === "array" || receiverKind === "string") &&
            !/^(?:0|[1-9]\d*)$/.test(name)
        )
            return refuse(
                node,
                `The library method ${receiverKind === "array" ? "Array" : "String"}.prototype.${name} is not spelled yet.`,
            );
        const closedTargets = this.storage.closedMethodTargets(site);
        if (closedTargets) {
            const closed = this.closedMethodCall(
                receiver,
                name,
                args,
                closedTargets,
                scope,
                site,
            );
            if (closed) return closed;
        }
        const { operands, array } = this.dynamicCallArguments(
            args,
            scope,
            node,
        );
        // Arguments that run code may replace the method: it is read first, through MethodCache.
        if (operands.some((operand) => operand.effects)) {
            const speculative = this.speculativeReadFirstCall(
                receiver,
                name,
                args,
                scope,
                site,
            );
            if (speculative) return speculative;
            const cache = this.cache("MethodCache");
            return this.callReadFirst(
                this.boxed(receiver, node),
                (object) =>
                    `bbl::ir::resolve_method(${object}, ${stringLiteral(name)}, ${cache})`,
                operands,
                array,
                [],
                receiver.awaitNode,
                true,
            );
        }
        const direct = this.classMethodCall(
            receiver,
            receiverExpression,
            name,
            args,
            scope,
            node,
        );
        if (direct) return direct;
        const speculativeTargets = this.storage.speculativeMethodTargets(site);
        if (speculativeTargets && speculativeTargets.length > 0) {
            const speculative = this.closedMethodCall(
                receiver,
                name,
                args,
                speculativeTargets,
                scope,
                site,
                true,
            );
            if (speculative) return speculative;
        }
        const cache = this.cache("MethodCache");
        return this.sequenced(
            [
                {
                    ...receiver,
                    cpp: `bbl::ir::checked_receiver(${this.boxed(receiver, node)}, ${stringLiteral(name)})`,
                    held: "value",
                },
                ...operands,
            ],
            ([object, ...values]) => ({
                cpp: `bbl::ir::call_method(${object!}, ${stringLiteral(name)}, ${cache}, ${array(values)})`,
                held: "value",
            }),
        );
    }

    /**
     * A call of a native object's function field held dynamically: the bodies
     * storage names for the site, called directly; undefined where it names
     * none this call takes.
     */
    private targetedMethodCall(
        receiver: Operand,
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ): Spelled | undefined {
        const closed = this.storage.closedMethodTargets(site);
        const targets = closed ?? this.storage.speculativeMethodTargets(site);
        return (
            targets &&
            this.closedMethodCall(
                receiver,
                name,
                args,
                targets,
                scope,
                site,
                !closed,
            )
        );
    }

    /**
     * The native objects a closed-set call's receiver is one of: each
     * struct's class method, or its function field, neither where nothing
     * sets the field. Undefined for another receiver.
     */
    private receiverMembers(
        receiver: Held,
        name: string,
    ):
        | readonly {
              readonly held: Held;
              readonly method?: IrFunction;
              readonly field?: { readonly cpp: string; readonly held: Held };
          }[]
        | undefined {
        const members = (variantOf(receiver)?.members ?? [receiver]).map(
            (member) => {
                const id = structOf(member);
                if (id === undefined) return undefined;
                const method = this.structClass(id)?.methods.get(name);
                if (method) return { held: member, method };
                const struct = this.nativeStruct(id);
                const own = this.structField(id, name);
                if (isNeverSet(struct, own?.field)) return { held: member };
                if (!own) return undefined;
                const given = this.storedHeld(own.field.representation);
                const closure = closureOf(given);
                return given === "value" ||
                    functionRefOf(given) !== undefined ||
                    (closure !== undefined &&
                        !this.withSelf.has(this.closureFunction(closure)))
                    ? {
                          held: member,
                          field: {
                              cpp: `object->${own.cpp}`,
                              held: given,
                          },
                      }
                    : undefined;
            },
        );
        return members.some((each) => !each)
            ? undefined
            : members.map((each) => each!);
    }

    /**
     * Closed-set polymorphic method dispatch over known class methods and
     * tagged object-literal closures, keeping native struct arguments unboxed.
     */
    private closedMethodCall(
        receiver: Operand,
        name: string,
        args: readonly IrArgument[],
        targets: readonly IrClosedMethodTarget[],
        scope: Scope,
        site: IrExpression,
        speculative = false,
    ): Spelled | undefined {
        if (targets.length === 0 || args.some((argument) => argument.spread))
            return undefined;
        const node = site.node;
        const argOperands = args.map((argument) =>
            this.operand(argument.value, scope),
        );
        const key = stringLiteral(name);
        const settledTargets =
            !speculative &&
            targets.every((t) => this.storage.settled(t.fn) !== undefined) &&
            targets.every((t) =>
                heldEquals(
                    this.settledHeld(t.fn),
                    this.settledHeld(targets[0]!.fn),
                ),
            );
        const result = settledTargets
            ? heldPromise(this.settledHeld(targets[0]!.fn))
            : this.heldOf(site);
        const returnType = this.heldType(result);
        // Whether the site may call a method no target is, dynamically.
        const dynamic =
            this.crossesDynamicCall(argOperands, result) &&
            (speculative || !this.storage.sealedMethod(site));
        if (speculative) {
            targets = this.speculativeClosureTargets(
                targets,
                argOperands,
                result,
            );
            if (targets.length === 0) return undefined;
        }
        const members = this.receiverMembers(receiver.held, name);
        if (
            members?.every(
                ({ method }) =>
                    !method ||
                    (this.storage.settled(method) !== undefined) ===
                        settledTargets,
            )
        )
            return this.memberDispatch(
                receiver,
                members,
                args,
                argOperands,
                targets,
                result,
                settledTargets,
                dynamic,
                site,
            );
        const receiverChecked: Operand = {
            ...receiver,
            cpp: `bbl::ir::checked_receiver(${this.boxed(receiver, node)}, ${key})`,
            held: "value",
            effects: true,
        };
        const sealedSingle =
            !speculative &&
            targets.length === 1 &&
            this.storage.sealedMethod(site)
                ? targets[0]
                : undefined;
        const sealedZeroEnvClosure =
            sealedSingle?.kind === "closure" &&
            this.cellCaptures(sealedSingle.fn).length === 0 &&
            !(
                this.withSelf.has(sealedSingle.fn) &&
                this.lexicalThis(sealedSingle.fn)
            );
        const directSealed =
            sealedSingle !== undefined &&
            (sealedSingle.kind === "class-method" || sealedZeroEnvClosure);
        const sealedClosureSlot =
            !directSealed &&
            sealedSingle?.kind === "closure" &&
            site.kind === "call" &&
            site.callee.kind === "method"
                ? this.fieldSlot({ object: site.callee.receiver, name })
                : undefined;
        const cache =
            directSealed || sealedClosureSlot ? "" : this.cache("MethodCache");
        const { operands, bindOnce } = this.bindOmittedArguments(
            argOperands,
            targets,
            node,
        );
        return this.sequenced(
            [receiverChecked, ...operands],
            ([receiverValue, ...values]) => {
                const dispatch: Dispatch = {
                    args,
                    operands,
                    values,
                    result,
                    settled: settledTargets,
                    node,
                };
                if (directSealed && sealedSingle) {
                    const { fn, kind } = sealedSingle;
                    const takesSelf =
                        kind === "class-method" ||
                        (this.withSelf.has(fn) && !this.lexicalThis(fn));
                    const call = this.targetCall(
                        fn,
                        takesSelf ? [receiverValue!] : [],
                        dispatch,
                    );
                    return {
                        cpp: takesSelf
                            ? call
                            : `(static_cast<void>(${receiverValue!}), ${call})`,
                        held: result,
                    };
                }
                const closureBranch = (fn: IrFunction, guarded: string) =>
                    this.taggedClosureBranch(
                        fn,
                        { guarded, env: "env", self: "object" },
                        dispatch,
                    );
                if (sealedClosureSlot && sealedSingle)
                    return {
                        cpp: `[&](const bbl::ir::Value& object) -> ${returnType} { ${this.dispatched([closureBranch(sealedSingle.fn, `bbl::ir::field_in(object, ${sealedClosureSlot}, ${key})`)], dispatch, undefined)} }(${receiverValue!})`,
                        held: result,
                    };
                const branches = targets.map(({ fn, kind }) =>
                    kind === "class-method"
                        ? this.guardedMethod(
                              fn,
                              "object",
                              (self) => this.targetCall(fn, [self], dispatch),
                              `resolved_.thunk == &${this.functionNames.get(fn)!}_thunk`,
                          )
                        : closureBranch(fn, "resolved_"),
                );
                return {
                    cpp: `[&](const bbl::ir::Value& object) -> ${returnType} { const auto resolved_ = bbl::ir::resolve_method(object, ${key}, ${cache}); ${this.dispatched(
                        branches,
                        dispatch,
                        dynamic
                            ? (pack) =>
                                  `bbl::ir::call_resolved_method(resolved_, object, ${pack})`
                            : undefined,
                    )} }(${receiverValue!})`,
                    held: result,
                };
            },
            bindOnce,
        );
    }

    /** `closedMethodCall` on a receiver held natively: its struct tells which `members` it is. */
    private memberDispatch(
        receiver: Operand,
        members: NonNullable<ReturnType<ProgramEmitter["receiverMembers"]>>,
        args: readonly IrArgument[],
        argOperands: readonly Operand[],
        targets: readonly IrClosedMethodTarget[],
        result: Held,
        settled: boolean,
        dynamic: boolean,
        site: IrExpression,
    ): Spelled {
        const { node } = site;
        const { operands, bindOnce } = this.bindOmittedArguments(
            argOperands,
            targets,
            node,
        );
        const dispatched = (
            member: (typeof members)[number],
            values: readonly string[],
        ): string => {
            const dispatch: Dispatch = {
                args,
                operands,
                values,
                result,
                settled,
                node,
            };
            if (member.method)
                return `return ${this.targetCall(member.method, ["object"], dispatch)};`;
            if (!member.field)
                return "static_cast<void>(object); bbl::js::throw_not_a_function();";
            const { cpp: called, held: function_ } = member.field;
            const closure = closureOf(function_);
            if (closure !== undefined) {
                const fn = this.closureFunction(closure);
                return `return ${this.targetCall(fn, this.closureEnvArgs(fn, `(&${called})`), { ...dispatch, settled: false })};`;
            }
            const reference = functionRefOf(function_);
            if (reference)
                return `return ${this.convert(`${called}(${this.referenceArguments(reference, dispatch)})`, reference.result, result, node)};`;
            const self = this.methodReceiver(
                site,
                {
                    ...receiver,
                    cpp: "object",
                    held: member.held,
                },
                node,
            );
            const branches = targets.flatMap((target) =>
                target.kind === "closure"
                    ? [
                          this.taggedClosureBranch(
                              target.fn,
                              { guarded: called, env: "env", self },
                              dispatch,
                          ),
                      ]
                    : [],
            );
            return this.dispatched(
                branches,
                dispatch,
                dynamic
                    ? (pack) => `bbl::ir::call(${called}, ${self}, ${pack})`
                    : undefined,
            );
        };
        const returned = this.heldType(result);
        const absent = variantOf(receiver.held)?.absent ?? "none";
        return this.sequenced(
            [{ ...receiver, effects: true }, ...operands],
            ([object, ...values]) => ({
                cpp:
                    members.length === 1
                        ? `[&](const auto& object) -> ${returned} { ${dispatched(members[0]!, values)} }(${this.receiverArgument(receiver, object)})`
                        : `std::visit([&](const auto& object) -> ${returned} { using U = std::decay_t<decltype(object)>; ${members
                              .map(
                                  (member) =>
                                      `if constexpr (std::is_same_v<U, ${this.heldType(member.held)}>) { ${dispatched(member, values)} }`,
                              )
                              .join(
                                  " else ",
                              )}${absent === "none" ? "" : " else bbl::js::throw_nullish_access();"} }, ${this.receiverArgument(receiver, object)})`,
                held: result,
            }),
            bindOnce,
        );
    }

    /**
     * A return of `call` on the value `object` where it is an instance whose
     * `method` that is: of a native class, the struct it boxes; of another,
     * one `finds` tells.
     */
    private guardedMethod(
        method: IrFunction,
        object: string,
        call: (self: string) => string,
        finds: string,
    ): string {
        const self = this.selfHeld(method);
        return self === "value"
            ? `if (${finds}) return ${call(object)};`
            : `if (const auto self_ = bbl::ir::native_if<${this.heldType(self)}>(${object}); self_ && *self_) return ${call("(*self_)")};`;
    }

    /** Whether a dynamic call takes the operands and gives `result`: each crosses `bbl::ir::Value`. */
    private crossesDynamicCall(
        operands: readonly Operand[],
        result: Held,
    ): boolean {
        return (
            operands.every((operand) => this.isDynamicBoxable(operand.held)) &&
            this.isDynamicBoxable(result)
        );
    }

    /**
     * The closure targets a speculative site calls directly, its dynamic
     * call the fallback: the site's arguments and `result` cross that call,
     * and the target's typed body takes each argument as the site holds it
     * (a missing one undefined or its default) and gives `result`.
     */
    private speculativeClosureTargets(
        targets: readonly IrClosedMethodTarget[],
        argOperands: readonly Operand[],
        result: Held,
    ): IrClosedMethodTarget[] {
        if (!this.crossesDynamicCall(argOperands, result)) return [];
        return targets.filter((target) => {
            if (target.kind !== "closure") return false;
            const fn = target.fn;
            const reference = this.targetReference(fn);
            const branchResult =
                reference?.result ?? held(this.resultRepresentation(fn));
            const resultOk =
                heldEquals(branchResult, result) ||
                result === "void" ||
                result === "value" ||
                branchResult === "value";
            if (!resultOk) return false;
            if (reference)
                return reference.parameters.every((parameter, index) =>
                    this.takesArgument(parameter, argOperands[index]),
                );
            return fn.parameters.every(
                (parameter, index) =>
                    (index >= argOperands.length &&
                        parameter.initializer !== undefined) ||
                    this.takesArgument(
                        this.localHeld(parameter.local),
                        argOperands[index],
                    ),
            );
        });
    }

    /** Whether a parameter held as `kind` takes a site's `argument` as the site holds it, a missing one as undefined. */
    private takesArgument(kind: Held, argument: Operand | undefined): boolean {
        if (kind === "value") return true;
        const optional = optionalOf(kind);
        if (!argument) return optional?.absent === "undefined";
        if (heldEquals(argument.held, kind)) return true;
        if (argument.held === "value") return this.isDynamicBoxable(kind);
        return (
            optional !== undefined && heldEquals(argument.held, optional.value)
        );
    }

    /** The `FunctionRef` a dispatch target is called through, where one holds it. */
    private targetReference(fn: IrFunction): ReturnType<typeof functionRefOf> {
        const shared = this.storage.functionReference(fn);
        return shared && functionRefOf(held(shared));
    }

    /** The arguments a `FunctionRef` takes from a site's, undefined for a missing one. */
    private referenceArguments(
        reference: NonNullable<ReturnType<typeof functionRefOf>>,
        { operands, values, node }: Dispatch,
    ): string {
        return reference.parameters
            .map((kind, index) =>
                index < values.length
                    ? this.convertSpelled(
                          rebound(operands[index]!, values[index]!),
                          kind,
                          node,
                      )
                    : this.undefinedAs(kind, node),
            )
            .join(", ");
    }

    /**
     * The body of a dispatch target called with the site's arguments after
     * `leading` (its environment, its receiver), as the site's result.
     */
    private targetCall(
        fn: IrFunction,
        leading: readonly string[],
        dispatch: Dispatch,
    ): string {
        const { settled, result, node } = dispatch;
        return this.convert(
            `${this.functionNames.get(fn)!}${settled ? "_async" : ""}(${[...leading, ...this.targetArguments(fn, dispatch)].join(", ")})`,
            settled ? result : held(this.resultRepresentation(fn)),
            result,
            node,
        );
    }

    /**
     * A dispatch target's parameters from a site's arguments: each as its
     * parameter holds it, a default's absence, undefined for a missing one.
     */
    private targetArguments(
        fn: IrFunction,
        { args, operands, values, node }: Dispatch,
    ): string[] {
        return fn.parameters.map((parameter, index) => {
            const paramKind = this.localHeld(parameter.local);
            const argument = args[index];
            const constant = argument && constantOf(argument.value);
            if (
                index >= values.length ||
                (parameter.initializer &&
                    constant !== undefined &&
                    constant.value === undefined)
            ) {
                return parameter.initializer
                    ? "std::nullopt"
                    : this.undefinedAs(paramKind, node);
            }
            const given = rebound(operands[index]!, values[index]!);
            if (parameter.initializer) {
                const defaulted = this.defaultedArgument(
                    given.held,
                    paramKind,
                    node,
                    {
                        isNull:
                            constant !== undefined && constant.value === null,
                    },
                );
                return defaulted.spell(
                    this.convertSpelled(given, defaulted.as, node),
                );
            }
            const converted = this.convertSpelled(given, paramKind, node);
            return this.referenceParameter(parameter)
                ? this.referenceArgument(
                      operands[index]!,
                      converted,
                      this.heldType(paramKind),
                  )
                : converted;
        });
    }

    /**
     * A tagged closure target's guarded direct call: where `guarded` (a
     * function value or a resolved method) is `fn`'s closure, its typed
     * body run over that closure's environment (bound as `env`), `self` its
     * receiver where it takes one. A closure a `FunctionRef` holds is called
     * through it, as are the others it holds.
     */
    private taggedClosureBranch(
        fn: IrFunction,
        site: {
            readonly guarded: string;
            readonly env: string;
            readonly self: string;
        },
        dispatch: Dispatch,
    ): string {
        const branch = (type: string, tag: string, call: string) =>
            `if ([[maybe_unused]] auto ${site.env} = bbl::ir::calls_tagged_closure<${type}>(${site.guarded}, ${tag})) return ${call};`;
        const shared = this.storage.functionReference(fn);
        const kind = shared && held(shared);
        const reference = kind && functionRefOf(kind);
        if (kind && reference) {
            const { result, node } = dispatch;
            const type = this.heldType(kind);
            this.reachesDynamic(
                kind,
                `called through a value at ${irSite(node)}`,
            );
            return branch(
                type,
                `function_tag(std::type_identity<${type}>{})`,
                this.convert(
                    `(*${site.env}.env)(${this.referenceArguments(reference, dispatch)})`,
                    reference.result,
                    result,
                    node,
                ),
            );
        }
        return branch(
            this.closureEnvType(fn),
            `&${this.functionNames.get(fn)!}_tag`,
            this.targetCall(
                fn,
                [
                    ...this.closureEnvArgs(fn, site.env),
                    ...(this.withSelf.has(fn) && !this.lexicalThis(fn)
                        ? [site.self]
                        : []),
                ],
                dispatch,
            ),
        );
    }

    /**
     * A dispatch's statements: its targets' `branches`, then, where none is
     * taken, `dynamic`'s call of the arguments boxed, or a refusal.
     */
    private dispatched(
        branches: readonly string[],
        dispatch: Dispatch,
        dynamic: ((pack: string) => string) | undefined,
    ): string {
        const { operands, values, result, node } = dispatch;
        return `${branches.join(" ")} ${
            dynamic
                ? `return ${this.convert(dynamic(this.boxedPack(operands, values, node)), "value", result, node)};`
                : `throw bbl::ir::Unsupported("Unexpected receiver in closed-set interface method call.");`
        }`;
    }

    /** A dynamic call's arguments, each boxed: `values` the C++ of what `operands` hold. */
    private boxedPack(
        operands: readonly Operand[],
        values: readonly string[],
        node: ts.Node,
    ): string {
        return this.argumentPack(
            values.map((value, index) => ({
                cpp: this.convertSpelled(
                    rebound(operands[index]!, value),
                    "value",
                    node,
                ),
                spread: false,
            })),
        );
    }

    /**
     * A call of a function value held dynamically whose closures storage
     * names (`speculativeValueTargets`): where the value is one of them,
     * its typed body called directly, its arguments and result as the site
     * holds them (no box); another function, the dynamic call. Undefined
     * for a call no target takes.
     */
    private speculativeValueCall(
        callee: Operand,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ): Spelled | undefined {
        const candidates = this.storage.speculativeValueTargets(site);
        if (!candidates || callee.held !== "value") return undefined;
        const speculated = this.speculativeArguments(
            candidates,
            args,
            scope,
            site,
        );
        if (!speculated || callee.awaitNode !== undefined) return undefined;
        const { targets, result } = speculated;
        const node = site.node;
        const { operands, bindOnce } = this.bindOmittedArguments(
            speculated.operands,
            targets,
            node,
        );
        // Each target's branch and the fallback spell every argument: a
        // long one (a nested call) is evaluated once.
        const once = new Set(bindOnce);
        operands.forEach((operand, index) => {
            if (
                operand.cpp.length > SPECULATIVE_ARGUMENT_CHARACTERS &&
                !operand.constant &&
                operand.local === undefined
            )
                once.add(index + 1);
        });
        const called = this.temporary();
        return this.sequenced(
            [callee, ...operands],
            ([function_, ...values]) => ({
                cpp: `[&](const bbl::ir::Value& ${called}) -> ${this.heldType(result)} { ${this.speculativeDispatch(
                    targets,
                    { guarded: called, self: UNDEFINED_VALUE_CPP },
                    { args, operands, values, result, settled: false, node },
                    (pack) =>
                        `bbl::ir::call(${called}, ${UNDEFINED_VALUE_CPP}, ${pack})`,
                )} }(${function_!})`,
                held: result,
            }),
            once.size > 0 ? once : undefined,
        );
    }

    /**
     * `receiver.name(...)` whose arguments run code, at a site storage
     * names closures for (`speculativeMethodTargets`): the receiver, the
     * method read off it (`resolve_method`), the arguments in order, as
     * JavaScript evaluates them; then, where the method read is one of the
     * closures, its typed body called directly, another method as read
     * (`call_resolved_method`). Undefined for a call no target takes.
     */
    private speculativeReadFirstCall(
        receiver: Operand,
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ): Spelled | undefined {
        const candidates = this.storage.speculativeMethodTargets(site);
        if (!candidates || receiver.awaitNode !== undefined) return undefined;
        const speculated = this.speculativeArguments(
            candidates,
            args,
            scope,
            site,
        );
        if (!speculated) return undefined;
        const { operands, targets, result } = speculated;
        const node = site.node;
        const object = this.temporary();
        const method = this.temporary();
        const { names, declarations } = this.boundOperands(operands);
        return {
            cpp: this.immediate(
                this.heldType(result),
                [
                    this.evaluatedOnce(
                        "bbl::ir::Value",
                        object,
                        this.boxed(receiver, node),
                        { isConst: true },
                    ),
                    `const bbl::ir::ResolvedMethod ${method} = bbl::ir::resolve_method(${object}, ${stringLiteral(name)}, ${this.cache("MethodCache")});`,
                    ...declarations,
                    this.speculativeDispatch(
                        targets,
                        { guarded: method, self: object },
                        {
                            args,
                            operands,
                            values: names,
                            result,
                            settled: false,
                            node,
                        },
                        (pack) =>
                            `bbl::ir::call_resolved_method(${method}, ${object}, ${pack})`,
                    ),
                ].join(" "),
                undefined,
            ),
            held: result,
        };
    }

    /**
     * The arguments of a call a speculative site may dispatch, each as the
     * site holds it (one that gives nothing, boxed), with the closure
     * targets that take them (`speculativeClosureTargets`) and the site's
     * result. Undefined where an argument awaits (the dispatch is a
     * lambda, where a coroutine cannot suspend: `immediate`), so the call
     * keeps its dynamic form, or where no target takes them.
     */
    private speculativeArguments(
        candidates: readonly IrClosedMethodTarget[],
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ):
        | {
              readonly operands: Operand[];
              readonly targets: IrClosedMethodTarget[];
              readonly result: Held;
          }
        | undefined {
        if (args.some((argument) => argument.spread)) return undefined;
        const { value: operands, awaitNode } = this.trackAwait(() =>
            args.map((argument): Operand => {
                const operand = this.operand(argument.value, scope);
                return operand.held === "void"
                    ? {
                          ...operand,
                          cpp: this.boxed(operand, site.node),
                          held: "value",
                      }
                    : operand;
            }),
        );
        if (awaitNode !== undefined) return undefined;
        const result = this.heldOf(site);
        const targets = this.speculativeClosureTargets(
            candidates,
            operands,
            result,
        );
        return targets.length === 0 ? undefined : { operands, targets, result };
    }

    /**
     * A speculative dispatch's statements: for each target, where `guarded`
     * (a function value or a resolved method) is its closure, its typed
     * body called with the arguments as the site holds them (no box) and
     * `self` as its receiver; else `dynamic`'s call of the arguments boxed.
     */
    private speculativeDispatch(
        targets: readonly IrClosedMethodTarget[],
        callee: { readonly guarded: string; readonly self: string },
        dispatch: Dispatch,
        dynamic: (pack: string) => string,
    ): string {
        const branches = targets.map(({ fn }) =>
            this.taggedClosureBranch(
                fn,
                { ...callee, env: this.temporary() },
                dispatch,
            ),
        );
        return this.dispatched(branches, dispatch, dynamic);
    }

    /**
     * `receiver.name(...)` on an instance of a program class (its static
     * type) whose `name` is a method taking each argument as passed: its
     * typed body called with the arguments as they are where the site's
     * cache finds that method (`calls_method`), else `call_method`'s
     * boxed call, as an override or an own property of the receiver
     * answers. Undefined for another call.
     */
    private classMethodCall(
        receiver: Operand,
        receiverExpression: IrExpression,
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled | undefined {
        const declarations =
            receiverExpression.type.getSymbol()?.getDeclarations() ?? [];
        const cls = this.program.classes.find((candidate) =>
            declarations.includes(candidate.declaration),
        );
        const method = cls && classMethod(cls, name);
        if (
            !method ||
            args.length !== method.parameters.length ||
            args.some((argument) => argument.spread) ||
            method.parameters.some((parameter) => parameter.rest) ||
            this.cellCaptures(method).length > 0
        )
            return undefined;
        const { operands, spell, bindOnce } = this.callArguments(
            method.parameters,
            args,
            scope,
            node,
        );
        if (
            bindOnce !== undefined ||
            operands.length !== args.length ||
            operands.some((operand) => operand.effects)
        )
            return undefined;
        const values = spell(operands.map((operand) => operand.cpp));
        const key = stringLiteral(name);
        const cache = this.cache("MethodCache");
        const fn = this.functionNames.get(method)!;
        const result = held(this.resultRepresentation(method));
        const pack = this.boxedPack(
            operands,
            operands.map(({ cpp }) => cpp),
            node,
        );
        const call = this.guardedMethod(
            method,
            "object",
            (self) => `${fn}(${[self, ...values].join(", ")})`,
            `bbl::ir::calls_method(object, ${key}, ${cache}, &${fn}_thunk)`,
        );
        const slow = `bbl::ir::call_method(object, ${key}, ${cache}, ${pack})`;
        const receiverCpp = `bbl::ir::checked_receiver(${this.boxed(receiver, node)}, ${key})`;
        // The method's result held as its body holds it: an override's,
        // which the boxed call returns, is converted, checked, to it.
        if (result !== "value")
            return {
                cpp: `[&](const bbl::ir::Value& object) -> ${this.heldType(result)} { ${call} return ${this.convert(slow, "value", result, node)}; }(${receiverCpp})`,
                held: result,
            };
        return {
            cpp: `[&](const bbl::ir::Value& object) -> bbl::ir::Value { ${call} return ${slow}; }(${receiverCpp})`,
            held: "value",
        };
    }

    /**
     * `super.name(...)`: the method of the base class (or the nearest class
     * it extends that has one), found statically, called on the receiver.
     */
    private superMethodCall(
        callee: IrCallee & { kind: "super-method" },
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const method = classMethod(callee.class, callee.name);
        if (!method)
            return refuse(
                node,
                `super.${callee.name}() names no method of ${callee.class.name} or its bases.`,
            );
        if (this.cellCaptures(method).length > 0)
            return refuse(
                node,
                "A method capturing a local is not spelled yet.",
            );
        const receiver = this.operand(callee.receiver, scope);
        const { operands, spell, bindOnce } = this.callArguments(
            method.parameters,
            args,
            scope,
            node,
        );
        const result = held(this.resultRepresentation(method));
        return this.sequenced(
            [
                { ...receiver, cpp: this.boxed(receiver, node), held: "value" },
                ...operands,
            ],
            ([self, ...values]) => ({
                cpp: `${this.functionNames.get(method)!}(${[self!, ...spell(values)].join(", ")})`,
                held: result,
            }),
            this.shiftBindOnce(bindOnce, 1),
        );
    }

    /** `receiver[key](...)`: the receiver, the key, then the call reading the function first. */
    private keyedCall(
        receiver: Operand,
        key: IrExpression,
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const name = this.operand(key, scope);
        const value = this.temporary();
        const { operands, array } = this.dynamicCallArguments(
            args,
            scope,
            node,
        );
        return this.callReadFirst(
            this.boxed(receiver, node),
            (object) => `bbl::ir::keyed_method(${object}, ${value})`,
            operands,
            array,
            [
                this.evaluatedOnce(
                    "bbl::ir::Value",
                    value,
                    this.boxed(name, node),
                    { isConst: true },
                ),
            ],
            receiver.awaitNode ?? name.awaitNode,
        );
    }

    /**
     * A call on `receiver` of the function `read` takes off it, read before
     * the arguments run, as JavaScript reads it: the receiver, `prelude`
     * (a key), the function, the arguments in order, then the call.
     */
    private callReadFirst(
        receiver: string,
        read: (object: string) => string,
        operands: readonly Operand[],
        array: (values: readonly string[]) => string,
        prelude: readonly string[] = [],
        preludeAwait?: ts.Node,
        resolvedMethod = false,
    ): Spelled {
        const object = this.temporary();
        const method = this.temporary();
        const values = operands.map(() => this.temporary());
        return {
            cpp: this.immediate(
                "bbl::ir::Value",
                [
                    this.evaluatedOnce("bbl::ir::Value", object, receiver, {
                        isConst: true,
                    }),
                    ...prelude,
                    `const ${resolvedMethod ? "bbl::ir::ResolvedMethod" : "bbl::ir::Value"} ${method} = ${read(object)};`,
                    ...operands.map((operand, index) =>
                        this.evaluatedOnce(
                            "bbl::ir::Value",
                            values[index]!,
                            operand.cpp,
                            { isConst: true },
                        ),
                    ),
                    `return ${resolvedMethod ? "bbl::ir::call_resolved_method" : "bbl::ir::call"}(${method}, ${object}, ${array(values)});`,
                ].join(" "),
                preludeAwait ??
                    operands.find((operand) => operand.awaitNode)?.awaitNode,
            ),
            held: "value",
        };
    }

    /**
     * A call of a function value, with undefined as its receiver; `site` is
     * the call where it is one storage may name closures for
     * (`speculativeValueCall`).
     */
    private valueCall(
        callee: Operand,
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
        site?: IrExpression,
    ): Spelled {
        // A native closure or FunctionRef (or optional thereof): called directly without Value/Array boxing.
        const unwrappedCallee = this.unwrapNativeHeld(callee.held);
        const optionalCallee = optionalOf(callee.held) !== undefined;
        const presentCallee = (cpp: string): string => {
            let present = cpp;
            for (
                let absent = optionalOf(callee.held);
                absent;
                absent = optionalOf(absent.value)
            )
                present = `bbl::ir::present_optional(${present}, ${siteLiteral(node)})`;
            return present;
        };
        const fnRef = functionRefOf(unwrappedCallee);
        if (fnRef !== undefined) {
            const given =
                this.givenArguments(args) ??
                refuse(node, "A spread argument is not spelled yet.");
            const spread = new Set<number>();
            const rawArgs = args.map((argument, from) => {
                if (!argument.spread)
                    return this.operand(argument.value, scope);
                const { tuple, once } = this.spreadOperand(
                    argument.value,
                    scope,
                );
                if (once) spread.add(from + 1);
                return tuple;
            });
            const { operands: argOperands, bindOnce: surplus } =
                this.bindSurplusArguments(
                    rawArgs,
                    fnRef.parameters.length,
                    1,
                    node,
                );
            const extraBindOnce =
                spread.size > 0
                    ? new Set([...spread, ...(surplus ?? [])])
                    : surplus;
            const taken = this.storage.taken(args) ?? Infinity;
            return this.sequenced(
                [callee, ...argOperands],
                ([fnValue, ...values]) => {
                    const fnExpr = presentCallee(fnValue!);
                    const passed = fnRef.parameters.map((paramKind, index) => {
                        const value = given[index];
                        const unread = (): string =>
                            this.unreadArgument(paramKind, node);
                        if (value && index >= taken)
                            return argOperands[value.from]!.effects
                                ? `(static_cast<void>(${values[value.from]!}), ${unread()})`
                                : unread();
                        if (value) {
                            const cpp = values[value.from]!;
                            return this.convertSpelled(
                                value.lane?.(cpp) ??
                                    rebound(argOperands[value.from]!, cpp),
                                paramKind,
                                node,
                            );
                        }
                        return unread();
                    });
                    return {
                        cpp: `${fnExpr}(${passed.join(", ")})`,
                        held: fnRef.result,
                    };
                },
                extraBindOnce,
            );
        }
        const native = closureOf(unwrappedCallee);
        if (native !== undefined) {
            const fn = this.closureFunction(native);
            const settledFn = this.storage.settled(fn) !== undefined;
            const captures = this.cellCaptures(fn);
            const { operands, spell, bindOnce } = this.callArguments(
                fn.parameters,
                args,
                scope,
                node,
            );
            const shifted = this.shiftBindOnce(bindOnce, 1);
            const bindCallee =
                captures.length > 1 &&
                callee.local === undefined &&
                !callee.constant;
            const calleeBindOnce = bindCallee
                ? new Set([0, ...(shifted ?? [])])
                : shifted;
            return this.sequenced(
                [callee, ...operands],
                ([environment, ...values]) => {
                    const boundCallee = environment !== callee.cpp;
                    const envExpr = presentCallee(environment!);
                    // The body takes its captures by reference
                    // (`parameterList`), and may replace the closure it is
                    // called through; a callee already bound to a temporary
                    // owns its captures.
                    const call = `${this.functionNames.get(fn)!}${settledFn ? "_async" : ""}(${[
                        ...captures.map((local, index) => {
                            const capture = `${envExpr}.c${index}`;
                            return boundCallee
                                ? capture
                                : this.referenceArgument(
                                      callee,
                                      capture,
                                      this.cellType(local),
                                  );
                        }),
                        ...spell(values),
                    ].join(", ")})`;
                    const mustEvalCallee =
                        captures.length === 0 &&
                        (optionalCallee ||
                            callee.effects ||
                            (!callee.constant && callee.local === undefined));
                    return {
                        cpp: mustEvalCallee
                            ? `(static_cast<void>(${envExpr}), ${call})`
                            : call,
                        held: settledFn
                            ? heldPromise(this.settledHeld(fn))
                            : held(this.resultRepresentation(fn)),
                    };
                },
                calleeBindOnce,
            );
        }
        const speculative =
            site && this.speculativeValueCall(callee, args, scope, site);
        if (speculative) return speculative;
        const { operands, array } = this.dynamicCallArguments(
            args,
            scope,
            node,
        );
        return this.sequenced(
            [
                { ...callee, cpp: this.boxed(callee, node), held: "value" },
                ...operands,
            ],
            ([function_, ...values]) => ({
                cpp: `bbl::ir::call(${function_!}, bbl::ir::Value(), ${array(values)})`,
                held: "value",
            }),
        );
    }

    /**
     * `object.#x` (`object` a value's C++, evaluated once): a field's
     * value, a method's function, a getter's result run on the object.
     */
    private privateRead(
        object: string,
        name: IrPrivateName,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const spelled = this.privateNames.get(name)!;
        const member = name.member;
        if (member.kind === "field")
            return {
                cpp: `bbl::ir::private_get(${object}, ${spelled})`,
                held: "value",
            };
        if (member.kind === "method")
            return {
                cpp: `bbl::ir::private_method(${object}, ${spelled}, ${spelled}_method)`,
                held: "value",
            };
        if (!member.get)
            return {
                cpp: `bbl::ir::private_unusable(${object}, ${spelled}, false)`,
                held: "value",
            };
        const got = this.privateMemberCall(
            member.get,
            object,
            name,
            [],
            scope,
            node,
        );
        return {
            cpp: this.convertSpelled(got, "value", node),
            held: "value",
        };
    }

    /**
     * A private method's or accessor's function run on `object` (a value's
     * C++, evaluated once), its class checked first.
     */
    private privateMemberCall(
        fn: IrFunction,
        object: string,
        name: IrPrivateName,
        args: readonly string[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const branded = `bbl::ir::private_brand(${object}, ${this.privateNames.get(name)!})`;
        const takesSelf = this.withSelf.has(fn) && !this.lexicalThis(fn);
        const call = `${this.functionNames.get(fn)!}(${[
            ...this.environment(fn, scope, node),
            ...(takesSelf ? [branded] : []),
            ...args,
        ].join(", ")})`;
        return {
            cpp: takesSelf ? call : `(static_cast<void>(${branded}), ${call})`,
            held: held(this.resultRepresentation(fn)),
        };
    }

    /** `receiver.#m(...)`: a private method called directly, or a field's function called on the receiver. */
    private privateMethodCall(
        callee: IrCallee & { kind: "private" },
        args: readonly IrArgument[],
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const receiver = this.operand(callee.receiver, scope);
        const boxed: Operand = {
            ...receiver,
            cpp: this.boxed(receiver, node),
            held: "value",
        };
        const member = callee.name.member;
        if (member.kind === "method") {
            const fn = member.function;
            const { operands, spell, bindOnce } = this.callArguments(
                fn.parameters,
                args,
                scope,
                node,
            );
            return this.sequenced(
                [boxed, ...operands],
                ([self, ...values]) =>
                    this.privateMemberCall(
                        fn,
                        self!,
                        callee.name,
                        spell(values),
                        scope,
                        node,
                    ),
                this.shiftBindOnce(bindOnce, 1),
            );
        }
        if (member.kind === "accessor")
            return refuse(
                node,
                "A call of the function a private getter returns is not spelled yet.",
            );
        const { operands, array } = this.dynamicCallArguments(
            args,
            scope,
            node,
        );
        return this.sequenced([boxed, ...operands], ([self, ...values]) => ({
            cpp: `bbl::ir::private_call(${self!}, ${this.privateNames.get(callee.name)!}, ${array(values)})`,
            held: "value",
        }));
    }

    /**
     * An optional chain (`a?.b.c`, `o?.m()`, `f?.()`): one lambda evaluating
     * the chain's links in order into temporaries; where an optional link
     * finds what it tests null or undefined, the chain is undefined and the
     * links after it, their keys and arguments, do not run.
     */
    private optionalChain(
        value: IrExpression,
        kind: Held,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const statements: string[] = [];
        const { value: result, awaitNode } = this.trackAwait(() =>
            this.chainLink(value, kind, scope, statements),
        );
        return {
            cpp: this.immediate(
                this.heldType(kind),
                `${statements.join(" ")} return ${this.convertSpelled(result, kind, node)};`,
                awaitNode,
            ),
            held: kind,
        };
    }

    /**
     * One link of an optional chain, its objects' links first: its value as
     * storage holds it. `statements` evaluates the links before it; a link
     * that is no property, element or call of the chain is its base.
     */
    private chainLink(
        link: IrExpression,
        kind: Held,
        scope: Scope,
        statements: string[],
        mayBeNullish = false,
    ): Spelled {
        const node = link.node;
        const hold = (value: Spelled, mutable = false): Operand => {
            const name = this.temporary();
            const opt = optionalOf(value.held);
            const unwrapped = opt
                ? this.unwrapNativeHeld(value.held)
                : undefined;
            const mutableNativeOptional =
                mutable &&
                unwrapped !== undefined &&
                (elementsOf(unwrapped) !== undefined ||
                    entriesOf(unwrapped) !== undefined ||
                    membersOf(unwrapped) !== undefined ||
                    dictionaryOf(unwrapped) !== undefined ||
                    typedOf(unwrapped) !== undefined);
            statements.push(
                mutableNativeOptional
                    ? `[[maybe_unused]] auto ${name} = ${value.cpp};`
                    : this.evaluatedOnce("auto", name, value.cpp, {
                          maybeUnused: true,
                      }),
            );
            return {
                cpp: name,
                held: value.held,
                node,
                effects: false,
                constant: true,
            };
        };
        const stopsAt = (value: Spelled): void => {
            if (neverNullish(value.held)) return;
            statements.push(
                `if (${this.nullish(value, "nullish").cpp}) ${this.returnUndefined(kind, node)}`,
            );
        };
        // A value `?.` stops at where absent: the present one past the test.
        const presentPast = (held: Operand): Operand => {
            stopsAt(held);
            let present: Operand = held;
            for (
                let optional = optionalOf(present.held);
                optional;
                optional = optionalOf(present.held)
            ) {
                const deref = `(*${present.cpp})`;
                if (this.unchanging.has(present.cpp))
                    this.unchanging.add(deref);
                present = {
                    ...present,
                    cpp: deref,
                    held: optional.value,
                };
            }
            return present;
        };
        const object = (
            part: IrExpression,
            optional: boolean,
            mutable = false,
        ): Operand => {
            const held = hold(
                this.chainLink(part, kind, scope, statements, optional),
                mutable,
            );
            const present = optional ? presentPast(held) : held;
            // The present object of a dynamic one, as storage holds it.
            const native = this.unwrapNativeHeld(this.heldOf(part));
            return present.held === "value" &&
                nativeHeld(native) &&
                optional &&
                this.isDynamicBoxable(native)
                ? hold(
                      {
                          cpp: this.convert(present.cpp, "value", native, node),
                          held: native,
                      },
                      mutable,
                  )
                : present;
        };
        const stored = this.heldOf(link);
        const as = (natural: Spelled): Spelled => {
            if (
                (mayBeNullish && natural.held === "value") ||
                heldEquals(natural.held, stored)
            )
                return natural;
            const opt = optionalOf(stored);
            if (opt && heldEquals(natural.held, opt.value)) return natural;
            return {
                ...this.borrowedElement(natural, stored, node),
                cpp: this.convertSpelled(natural, stored, node),
                held: stored,
            };
        };
        switch (link.kind) {
            case "view":
                return as(
                    this.chainLink(
                        link.value,
                        kind,
                        scope,
                        statements,
                        mayBeNullish,
                    ),
                );
            case "property": {
                // A read the property table spells through both links
                // (`engine._pbrFallbackTex?.texture`): the link is the
                // engine's, always present.
                const path = this.enginePathRead(link, scope);
                if (path) return as(path);
                const retagged =
                    link.optional &&
                    this.optionalRetagLink(
                        link.object,
                        link.name,
                        scope,
                        node,
                        statements,
                    );
                if (retagged) {
                    statements.push(
                        `if (!(${retagged.found})) ${this.returnUndefined(kind, node)}`,
                    );
                    return as({ cpp: retagged.cpp, held: retagged.held });
                }
                // An engine object's property no `?.` stops before
                // (`container.animationGroups?.find(...)`): the engine's read.
                if (
                    !link.optional &&
                    !chainStops(link.object) &&
                    this.engineTypeOf(link.object)
                )
                    return as(this.spell(link, scope));
                // An engine object that may be absent (`info?.hit`): the
                // engine's read of the present one.
                // A DOM element's too (`overlay?.classList`).
                const present =
                    (link.optional || chainStops(link.object)) &&
                    (this.presentEngineTypeOf(link.object) ??
                        presentEngineHandleKind(link.object.type) ??
                        this.engineTypeOf(link.object));
                if (present) {
                    const holder = object(link.object, link.optional);
                    return as(
                        this.engineResult(
                            this.engine(node, scope).read(
                                {
                                    cpp: this.convertSpelled(
                                        holder,
                                        heldHandle(present),
                                        node,
                                    ),
                                    expression: link.object,
                                    handle: present,
                                },
                                link.name,
                                link,
                            ),
                            stored,
                            node,
                        ),
                    );
                }
                // A lane of a vector of an engine object that may be absent
                // (`body?.position.y`): the engine's read of the present
                // one's lane.
                const vector = unview(link.object);
                const owner =
                    !link.optional &&
                    vector.kind === "property" &&
                    vector.optional
                        ? this.presentEngineTypeOf(vector.object)
                        : undefined;
                if (owner && vector.kind === "property") {
                    const holder = object(vector.object, true);
                    const lane = this.engine(node, scope).vectorComponentRead(
                        {
                            cpp: this.convertSpelled(
                                holder,
                                heldHandle(owner),
                                node,
                            ),
                            expression: vector.object,
                            handle: owner,
                        },
                        vector.name,
                        link.name,
                    );
                    if (lane) return as(this.engineResult(lane, stored, node));
                }
                this.dynamicReceiver(link.object, "An optional read", node);
                return as(
                    this.propertyRead(
                        object(link.object, link.optional),
                        link.name,
                        node,
                        link,
                        scope.selecting ? scope.selectorReads : undefined,
                    ),
                );
            }
            case "private":
                return as(
                    this.privateRead(
                        this.boxed(object(link.object, link.optional), node),
                        link.name,
                        scope,
                        node,
                    ),
                );
            case "element": {
                this.dynamicReceiver(
                    link.object,
                    "An optional element read",
                    node,
                );
                const target = this.presentNativeOperand(
                    object(link.object, link.optional),
                    node,
                );
                const record = structOf(target.held);
                if (record !== undefined) {
                    const at = constantIndex(link.index);
                    if (
                        at !== undefined &&
                        this.structField(record, String(at))
                    ) {
                        const field = this.nativeField(
                            record,
                            String(at),
                            node,
                        );
                        return as({
                            cpp: `${asOperand(target, CPP_PRECEDENCE.postfix)}->${field.cpp}`,
                            held: field.held,
                        });
                    }
                    const idx = this.spell(link.index, scope);
                    return as(
                        this.recordRead(
                            record,
                            target.cpp,
                            idx.cpp,
                            idx.held,
                            this.heldOf(link),
                            node,
                        ),
                    );
                }
                const elements = indexedElements(target.held);
                if (elements) {
                    const index = this.spell(link.index, scope);
                    return as(
                        this.nativeElement(
                            target.cpp,
                            this.numeric(index, node),
                            elements,
                            this.heldOf(link),
                            node,
                        ),
                    );
                }
                return as(
                    this.elementRead(
                        target,
                        this.spell(link.index, scope),
                        node,
                    ),
                );
            }
            case "call": {
                const callee = link.callee;
                switch (callee.kind) {
                    case "method": {
                        // An engine object's method returning nothing
                        // (`handle?.update(dt)`): the engine's statement once
                        // the receiver is there; the link is undefined.
                        const stored = this.storage.representation(
                            callee.receiver,
                        );
                        const engineObject =
                            stored.kind === "handle"
                                ? stored.handle
                                : stored.kind === "resource"
                                  ? stored.resource
                                  : (this.engineTypeOf(callee.receiver) ??
                                    this.presentEngineTypeOf(callee.receiver));
                        if (
                            engineObject === "light" &&
                            callee.name === "_bumpLightVersion"
                        ) {
                            const receiver = object(
                                callee.receiver,
                                callee.optional,
                            );
                            statements.push(
                                `static_cast<void>(${receiver.cpp});`,
                            );
                            return as({
                                cpp: UNDEFINED_VALUE_CPP,
                                held: "value",
                            });
                        }
                        if (
                            engineObject &&
                            undefinedOnly(link.type) &&
                            !link.optional
                        ) {
                            const receiver = object(
                                callee.receiver,
                                callee.optional,
                            );
                            const operand: EngineOperand = {
                                cpp: this.convertSpelled(
                                    receiver,
                                    heldHandle(engineObject),
                                    node,
                                ),
                                expression: callee.receiver,
                                handle: engineObject,
                            };
                            statements.push(
                                this.engine(node, scope).method(
                                    operand,
                                    callee.name,
                                    link.arguments.map((argument) => {
                                        if (argument.spread)
                                            refuseEngine(
                                                argument.value.node,
                                                "A spread argument of an engine object's method is not spelled.",
                                            );
                                        return this.engineOperand(
                                            argument.value,
                                            scope,
                                        );
                                    }),
                                    node,
                                ),
                            );
                            return as({
                                cpp: UNDEFINED_VALUE_CPP,
                                held: "value",
                            });
                        }
                        this.dynamicReceiver(
                            callee.receiver,
                            "An optional method call",
                            node,
                        );
                        const receiver = object(
                            callee.receiver,
                            callee.optional,
                            true,
                        );
                        const listener = structuralListenerName(
                            link,
                            this.engineProgram?.facts,
                        );
                        if (listener) {
                            return as(
                                this.intrinsicCall(
                                    listener,
                                    receiver,
                                    link.arguments,
                                    scope,
                                    link,
                                ),
                            );
                        }
                        if (this.storage.uncalled(link)) {
                            statements.push(
                                `static_cast<void>(${receiver.cpp});`,
                            );
                            return as({
                                cpp: UNDEFINED_VALUE_CPP,
                                held: "value",
                            });
                        }
                        if (!link.optional)
                            return as(
                                this.methodCall(
                                    receiver,
                                    callee.receiver,
                                    callee.name,
                                    link.arguments,
                                    scope,
                                    link,
                                ),
                            );
                        // `o.m?.()`: the method value is tested, then called on `o`;
                        // a native closure a native struct's field holds,
                        // reading no `this`, directly.
                        const method = presentPast(
                            hold(
                                this.propertyRead(receiver, callee.name, node),
                            ),
                        );
                        const closure = closureOf(method.held);
                        if (
                            closure !== undefined &&
                            this.withSelf.has(this.closureFunction(closure))
                        )
                            return as(
                                this.literalMethodCall(
                                    this.closureFunction(closure),
                                    receiver,
                                    callee.name,
                                    link.arguments,
                                    scope,
                                    node,
                                ),
                            );
                        if (
                            closure !== undefined ||
                            functionRefOf(method.held) !== undefined
                        )
                            return as(
                                this.valueCall(
                                    method,
                                    link.arguments,
                                    scope,
                                    node,
                                ),
                            );
                        const { operands, array } = this.dynamicCallArguments(
                            link.arguments,
                            scope,
                            node,
                        );
                        return as({
                            cpp: `bbl::ir::call(${this.boxed(method, node)}, ${this.methodReceiver(link, receiver, node)}, ${array(operands.map((operand) => operand.cpp))})`,
                            held: "value",
                        });
                    }
                    case "value": {
                        const closure = localClosure(
                            callee.value,
                            scope.function,
                        );
                        if (closure)
                            return as(
                                this.call(
                                    {
                                        ...link,
                                        optional: false,
                                        callee: {
                                            kind: "function",
                                            function: closure,
                                        },
                                    },
                                    scope,
                                ),
                            );
                        return as(
                            this.valueCall(
                                object(callee.value, link.optional),
                                link.arguments,
                                scope,
                                node,
                            ),
                        );
                    }
                    case "keyed-method": {
                        const receiver = object(
                            callee.receiver,
                            callee.optional,
                            true,
                        );
                        if (!link.optional)
                            return as(
                                this.keyedCall(
                                    receiver,
                                    callee.key,
                                    link.arguments,
                                    scope,
                                    node,
                                ),
                            );
                        const method = presentPast(
                            hold(
                                this.elementRead(
                                    receiver,
                                    this.spell(callee.key, scope),
                                    node,
                                ),
                            ),
                        );
                        const { operands, array } = this.dynamicCallArguments(
                            link.arguments,
                            scope,
                            node,
                        );
                        return as({
                            cpp: `bbl::ir::call(${this.boxed(method, node)}, ${nativeHeld(this.unwrapNativeHeld(receiver.held)) ? UNDEFINED_VALUE_CPP : this.boxed(receiver, node)}, ${array(operands.map((operand) => operand.cpp))})`,
                            held: "value",
                        });
                    }
                    case "intrinsic": {
                        // An engine operation a chain's link calls (`pickSprite2D(...)?.spriteIndex`).
                        const engineName = engineCallName(link);
                        if (engineName !== undefined)
                            return as(this.engineCall(engineName, link, scope));
                        return as(
                            this.intrinsicCall(
                                callee.name,
                                callee.receiver &&
                                    object(
                                        callee.receiver,
                                        callee.optional,
                                        true,
                                    ),
                                link.arguments,
                                scope,
                                link,
                            ),
                        );
                    }
                    default:
                        return this.spell(link, scope);
                }
            }
            default:
                return this.spell(link, scope);
        }
    }
    /**
     * What an intrinsic's row spells with: conversions and refusals at
     * `node`, the reach's records of `call`, the intrinsic's call.
     */
    private intrinsicSpelling(
        node: ts.Node,
        scope: Scope | undefined,
        call?: IrExpression,
    ): IntrinsicSpelling {
        const engine = this.engineProgram?.facts.engineLocal;
        // The engine whose surface canvas the call's receiver is, outside
        // a realm (`EngineFacts.surfaceCanvases`).
        const surfaceCanvasEngine = (): string | undefined => {
            const receiver =
                call?.kind === "call" && call.callee.kind === "intrinsic"
                    ? call.callee.receiver
                    : undefined;
            return engine && receiver && this.erasedSurfaceCanvas(receiver)
                ? this.hostEngineReference(engine, scope, node)
                : undefined;
        };
        return {
            // A realm application's document is the window's, whose engine
            // exists before the program creates its own.
            engine: () =>
                this.engineProgram?.facts.realm
                    ? WINDOW_DOCUMENT_ENGINE_CPP
                    : engine && this.hostEngineReference(engine, scope, node),
            array: (operands) =>
                this.argumentArray(
                    operands.map((operand) => ({
                        cpp: this.convert(
                            operand.cpp,
                            operand.held,
                            "value",
                            node,
                            absentOfConstant(operand.constant),
                        ),
                        spread: operand.spread,
                        ...(operand.awaitNode
                            ? { awaitNode: operand.awaitNode }
                            : {}),
                    })),
                ),
            convert: (operand, target) =>
                this.convert(
                    operand.cpp,
                    operand.held,
                    target,
                    node,
                    absentOfConstant(operand.constant),
                    operand.element,
                ),
            string: (operand) => this.stringOf(operand, node),
            number: (operand) => this.numeric(operand, node),
            refuse: (message) => refuse(node, message),
            realm: () => this.engineProgram?.facts.realm ?? false,
            programEngine: () =>
                engine && this.hostEngineReference(engine, scope, node),
            argument: (index) =>
                call?.kind === "call" || call?.kind === "new-intrinsic"
                    ? call.arguments[index]?.value
                    : undefined,
            engineCanvasReceiver: () => {
                const receiver =
                    call?.kind === "call" && call.callee.kind === "intrinsic"
                        ? call.callee.receiver && unview(call.callee.receiver)
                        : undefined;
                return (
                    receiver?.kind === "local" &&
                    (this.engineProgram?.facts.engineCanvases.has(
                        receiver.local,
                    ) ??
                        false)
                );
            },
            workerEntry: () =>
                ts.isNewExpression(node)
                    ? this.engineProgram?.workers?.register(node)
                    : undefined,
            workerModule: () =>
                this.engineProgram?.workers?.namespace !== undefined,
            receiverInterface: () => {
                const receiver =
                    call?.kind === "call" && call.callee.kind === "intrinsic"
                        ? call.callee.receiver
                        : undefined;
                return intrinsicInterface(receiver);
            },
            surfaceCanvasEngine,
            surfaceClientBox: () => {
                const host = surfaceCanvasEngine();
                if (!host) return undefined;
                return {
                    width: canvasSizeCpp(host, { axis: "width", client: true }),
                    height: canvasSizeCpp(host, {
                        axis: "height",
                        client: true,
                    }),
                };
            },
            markupQuery: () =>
                this.engineProgram &&
                call &&
                this.engine(node, scope).markupQuery(call),
            authoredMarkup: () =>
                this.engineProgram &&
                call &&
                this.engine(node, scope).authoredMarkup(call),
            selectorAlternatives: () =>
                this.engineProgram &&
                call &&
                this.engine(node, scope).selectorAlternatives(call),
            packagedFetch: () =>
                this.engineProgram &&
                call &&
                this.engine(node, scope).packagedFetch(call),
            styleAttribute: () =>
                this.engineProgram &&
                call &&
                this.engine(node, scope).styleAttribute(call),
            cppType: (kind) => this.heldType(kind),
            auditedStyle: () =>
                this.engineProgram !== undefined &&
                call !== undefined &&
                this.engine(node, scope).auditedStyle?.(call) === true,
            runtimeLocation: () => this.engineProgram?.runtimeLocation,
            documentUrl: () => this.engineProgram?.documentUrl,
            nonNullStruct: (kind) => this.nonNullStruct(kind),
        };
    }

    /** Whether an array's element held as `kind` is null where it is none, so that a hole is no such element. */
    private absentIsNull(kind: Held): boolean {
        const id = structOf(kind);
        return (
            (id !== undefined && this.nativeStruct(id).absent === "null") ||
            optionalOf(kind)?.absent === "null"
        );
    }

    /** Whether `kind` is a native struct whose group admits neither `null` nor `undefined` (so a null `Ref` in an array is a hole). */
    private nonNullStruct(kind: Held): boolean {
        const id = structOf(kind);
        return id !== undefined && this.nativeStruct(id).absent === "none";
    }
    private parameterCallArgs:
        Map<IrLocal, readonly GenerationValue[] | null> | undefined;

    /**
     * Possible generation-time values of `expression`: direct `possibleValues`,
     * or for a non-reassigned function parameter, the union of constant values
     * passed at every direct call site of its function.
     */
    private possibleArgumentValues(
        expression: IrExpression,
    ): readonly GenerationValue[] | undefined {
        const direct = possibleValues(expression);
        if (direct && direct.length > 0) return direct;
        const read = unview(expression);
        if (read.kind !== "local" || read.local.reassigned) return direct;
        const local = read.local;
        const fn = local.function;
        const paramIndex = fn.parameters.findIndex((p) => p.local === local);
        if (paramIndex < 0) return direct;
        if (!this.parameterCallArgs) this.parameterCallArgs = new Map();
        if (this.parameterCallArgs.has(local)) {
            const cached = this.parameterCallArgs.get(local);
            return cached ?? direct;
        }
        const collected = new Set<GenerationValue>();
        let calls = 0;
        let allKnown = true;
        for (const caller of this.program.functions) {
            if (!allKnown) break;
            walkFunction(caller, (expr) => {
                if (!allKnown || expr.kind !== "call") return;
                const callee = expr.callee;
                const target =
                    callee.kind === "function" && !callee.receiver
                        ? callee.function
                        : callee.kind === "value"
                          ? calledFunction(callee.value)
                          : undefined;
                if (target !== fn) return;
                calls++;
                const arg = expr.arguments[paramIndex];
                if (!arg || arg.spread) {
                    allKnown = false;
                    return;
                }
                const vals = possibleValues(arg.value);
                if (!vals || vals.length === 0) {
                    allKnown = false;
                    return;
                }
                for (const v of vals) collected.add(v);
            });
        }
        const result =
            allKnown && calls > 0 && collected.size > 0 ? [...collected] : null;
        this.parameterCallArgs.set(local, result);
        return result ?? direct;
    }

    /**
     * A timer of an engine program: on the engine's queues
     * (`engineTimeout` and the engine calls of schedulers.ts); undefined for another call, or without an engine,
     * where the realm's event loop runs timers. An animation frame is the
     * engine's frame; in a realm, once the engine is stopped, the window's
     * repaint on the realm's loop, which the browser goes on with, a
     * cancel following the same rule.
     */
    private engineTimer(
        name: string,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
    ): Spelled | undefined {
        const node = site.node;
        const engineLocal = this.engineProgram?.facts.engineLocal;
        const cancel = CANCELS.get(name);
        const kind = cancel ?? SCHEDULERS.get(name);
        if (engineLocal && kind === "frame" && cancel)
            return this.intrinsicCall(
                name,
                undefined,
                args,
                scope,
                site,
                (call, spelling) => {
                    const [id] = call.arguments;
                    if (call.arguments.length !== 1 || id?.spread)
                        spelling.refuse(
                            `'${name}' on an engine takes a request's id.`,
                        );
                    const engine = this.hostEngineReference(
                        engineLocal,
                        scope,
                        node,
                    );
                    const number = spelling.number(id!);
                    return {
                        cpp: this.engineProgram?.facts.realm
                            ? `[&](bbl::Engine* engine, double id) { if (!engine || engine->stopped || !engine->render_function) bbl::ir::cancel_animation_frame(bbl::ir::Value(id)); else ${engineCancelAnimationFrameCpp("(*engine)", "id")}; }(${this.realmFrameEngine(engineLocal, scope, node)}, ${number})`
                            : engineCancelAnimationFrameCpp(engine, number),
                        held: "void",
                    };
                },
            );
        if (engineLocal && kind === "frame")
            return this.intrinsicCall(
                name,
                undefined,
                args,
                scope,
                site,
                (call, spelling) => {
                    const [callback] = call.arguments;
                    if (call.arguments.length !== 1 || callback?.spread)
                        spelling.refuse(
                            `'${name}' on an engine takes a callback.`,
                        );
                    const engine = this.hostEngineReference(
                        engineLocal,
                        scope,
                        node,
                    );
                    if (callback!.nativeCallback) {
                        const nativeCb = callback!.nativeCallback({
                            params: [{ type: "double", name: "arg0" }],
                            args: [{ cpp: "arg0", held: "number" }],
                        });
                        return {
                            cpp: this.engineProgram?.facts.realm
                                ? `[&](bbl::Engine* engine, bbl::js::Callback<void(double)> callback) { return !engine || engine->stopped || !engine->render_function ? bbl::ir::request_animation_frame_callback(std::move(callback)) : static_cast<double>(${engineAnimationFrameCpp("(*engine)", "std::move(callback)")}); }(${this.realmFrameEngine(engineLocal, scope, node)}, ${nativeCb})`
                                : `static_cast<double>(${engineAnimationFrameCpp(engine, nativeCb)})`,
                            held: "number",
                        };
                    }
                    const value = spelling.convert(callback!, "value");
                    return {
                        cpp: this.engineProgram?.facts.realm
                            ? `[&](bbl::Engine* engine, bbl::ir::Value callback) { return !engine || engine->stopped || !engine->render_function ? bbl::ir::request_animation_frame(callback) : static_cast<double>(${engineAnimationFrameCpp("(*engine)", "bbl::ir::frame_callback(callback)")}); }(${this.realmFrameEngine(engineLocal, scope, node)}, ${value})`
                            : `static_cast<double>(${engineAnimationFrameCpp(engine, `bbl::ir::frame_callback(${value})`)})`,
                        held: "number",
                    };
                },
            );
        // A realm application's timers are its loop's (`set_timer`).
        if (this.engineProgram?.facts.realm) return undefined;
        if (!engineLocal || (kind !== "timeout" && kind !== "interval"))
            return undefined;
        const engine = this.hostEngineReference(engineLocal, scope, node);
        return this.intrinsicCall(
            name,
            undefined,
            args,
            scope,
            site,
            (call, spelling) => {
                const operands = call.arguments;
                if (
                    operands.some((operand) => operand.spread) ||
                    operands.length !== (cancel ? 1 : 2)
                )
                    spelling.refuse(
                        `'${name}' on an engine takes ${cancel ? "a timer's id" : "a callback and a delay"}.`,
                    );
                if (cancel)
                    return {
                        cpp: engineCancelCpp(
                            kind,
                            engine,
                            spelling.number(operands[0]!),
                        ),
                        held: "void",
                    };
                const callback = operands[0]!.nativeCallback
                    ? operands[0]!.nativeCallback({ params: [], args: [] })
                    : `bbl::ir::task_callback(${spelling.convert(operands[0]!, "value")})`;
                if (kind === "interval")
                    return {
                        cpp: engineIntervalCpp(
                            engine,
                            callback,
                            spelling.number(operands[1]!),
                        ),
                        held: "number",
                    };
                const delay = generationValue(args[1]!.value);
                const timeout = engineTimeout(
                    typeof delay === "number" ? delay : undefined,
                );
                if (timeout.kind === "refused")
                    return refuse(args[1]!.value.node, timeout.message);
                return {
                    cpp: engineTimeoutCpp(timeout, engine, callback),
                    held: timeout.kind === "timer" ? "number" : "void",
                };
            },
        );
    }

    /**
     * A method call's receiver. A promise a call the native runtime
     * completes at once returns (`loadGltf(url).then(...)`) is held as its
     * result: the promise is the one resolved with it.
     */
    private receiverOperand(receiver: IrExpression, scope: Scope): Operand {
        const operand = this.operand(receiver, scope);
        const unwrapped = unview(receiver);
        const name = engineCallName(unwrapped);
        return name !== undefined &&
            this.engineProgram?.heldResults?.get(unwrapped) !== "value" &&
            engineOperation(name)?.synchronous &&
            libraryName(receiver.type) === "Promise"
            ? {
                  ...operand,
                  cpp: `bbl::ir::promise_resolve(${this.boxed(operand, receiver.node)})`,
                  held: "value",
              }
            : operand;
    }

    /**
     * `Object.values` of a native struct (its fields in key order) or a
     * native dictionary, as the native array `result`.
     */
    private nativeValues(
        args: readonly IrArgument[],
        result: Held,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const elements = elementsOf(result)!;
        const object = this.presentNativeOperand(
            this.operand(args[0]!.value, scope),
            node,
        );
        const values = dictionaryOf(object.held);
        if (values) {
            const listed = `bbl::ir::record_values(${object.cpp})`;
            if (heldEquals(values, elements))
                return { cpp: listed, held: result };
            const made = this.temporary();
            const each = this.temporary();
            return {
                cpp: this.immediate(
                    this.heldType(result),
                    `${this.heldType(result)} ${made}; for (const auto& ${each} : ${listed}) ${made}.push_back(${this.convert(each, values, elements, node)}); return ${made};`,
                    object.awaitNode,
                ),
                held: result,
            };
        }
        const struct = structOf(object.held);
        if (struct === undefined)
            return refuse(
                node,
                `Object.values of a ${formatHeld(object.held)} as a native array is not spelled.`,
            );
        const value = this.temporary();
        const structMeta = this.nativeStruct(struct);
        const type = this.heldType(result);
        const fields = ownKeyOrder(
            structMeta.fields
                .filter((field) => !isElidedNeverSetField(structMeta, field))
                .map((field) => field.name),
        ).map((name) => {
            const field = this.nativeField(struct, name, node);
            return {
                name,
                present: this.structHasKey(struct, value, name),
                cpp: this.convert(
                    `${value}->${field.cpp}`,
                    field.held,
                    elements,
                    node,
                ),
            };
        });
        const listed = this.temporary();
        const key = this.temporary();
        const unnamed = this.temporary();
        if (structMeta.keyed) this.keysFrom.asked.add(struct);
        return {
            cpp: this.immediate(
                type,
                `const auto ${value} = ${object.cpp}; ${
                    !structMeta.keyed &&
                    fields.every(({ present }) => present === "true")
                        ? `return ${type}{${fields.map(({ cpp }) => cpp).join(", ")}};`
                        : `${type} ${listed}; ${
                              structMeta.keyed
                                  ? `for (const auto& ${key} : ${value}->keys_->properties()) { ${fields
                                        .map(
                                            ({ name, cpp }) =>
                                                `if (${key}.key == ${stringLiteral(name)}) ${listed}.push_back(${cpp});`,
                                        )
                                        .concat(
                                            this.isDynamicBoxable(elements)
                                                ? `if (const auto ${unnamed} = bbl::ir::unnamed_member(${value}->keys_, ${key}.key)) ${listed}.push_back(${this.convert(`(*${unnamed})`, "value", elements, node)});`
                                                : [],
                                        )
                                        .join(" else ")} }`
                                  : fields
                                        .map(
                                            ({ present, cpp }) =>
                                                `if (${present}) ${listed}.push_back(${cpp});`,
                                        )
                                        .join(" ")
                          } return ${listed};`
                }`,
                object.awaitNode,
            ),
            held: result,
        };
    }

    /**
     * `new Set(...)` as the native set `result`: empty, from a native array,
     * set, typed array, map/set iterator (`mapIteration`), or any dynamic
     * iterable whose items unbox to the set's native member type.
     */
    private nativeSetConstruction(
        args: readonly IrArgument[],
        result: Held,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const member = membersOf(result)!;
        const memberType = this.heldType(member);
        const setType = this.heldType(result);
        if (args.length === 0) return { cpp: `${setType}()`, held: result };
        const [arg] = args;
        if (args.length > 1 || !arg || arg.spread)
            return refuse(
                node,
                "new Set with spread or multiple arguments as a native set is not spelled.",
            );
        const iter = mapIteration(arg.value);
        if (iter) {
            const recHeld = this.unwrapNativeHeld(this.heldOf(iter.receiver));
            if (iter.part === "members") {
                const recMembers = membersOf(recHeld);
                if (recMembers && heldEquals(recMembers, member)) {
                    const rec = this.presentNativeOperand(
                        this.operand(iter.receiver, scope),
                        node,
                    );
                    return {
                        cpp: `bbl::ir::native_set_from_range<${memberType}>(${rec.cpp})`,
                        held: result,
                        ...(rec.awaitNode ? { awaitNode: rec.awaitNode } : {}),
                    };
                }
            } else {
                const map = entriesOf(recHeld);
                if (map && !map.weak) {
                    const rec = this.presentNativeOperand(
                        this.operand(iter.receiver, scope),
                        node,
                    );
                    const partField = iter.part === "keys" ? "first" : "second";
                    const partHeld = iter.part === "keys" ? map.key : map.value;
                    return {
                        cpp: `bbl::ir::native_set_from_projected<${memberType}>(${rec.cpp}, [&](const auto& entry) { return ${this.convert(`entry.${partField}`, partHeld, member, node)}; })`,
                        held: result,
                        ...(rec.awaitNode ? { awaitNode: rec.awaitNode } : {}),
                    };
                }
            }
        }
        const source = this.operand(arg.value, scope);
        const unwrapped = this.unwrapNativeHeld(source.held);
        const arrayElem = elementsOf(unwrapped);
        if (arrayElem && heldEquals(arrayElem, member)) {
            const present = this.presentNativeOperand(source, node);
            return {
                cpp: `${setType}(${present.cpp})`,
                held: result,
                ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
            };
        }
        const setElem = membersOf(unwrapped);
        if (setElem && heldEquals(setElem, member)) {
            const present = this.presentNativeOperand(source, node);
            return {
                cpp: `bbl::ir::native_set_from_range<${memberType}>(${present.cpp})`,
                held: result,
                ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
            };
        }
        if (typedOf(unwrapped) !== undefined && member === "number") {
            const present = this.presentNativeOperand(source, node);
            return {
                cpp: `bbl::ir::native_set_from_range<double>(${present.cpp})`,
                held: result,
                ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
            };
        }
        return {
            cpp: `bbl::ir::native_set_from_iterable<${memberType}>(${this.boxed(source, node)}, [&](const bbl::ir::Value& item) { return ${this.convert("item", "value", member, node)}; })`,
            held: result,
            ...(source.awaitNode ? { awaitNode: source.awaitNode } : {}),
        };
    }

    /** `new Map([[k1, v1], ...])` constructing a native `bbl::js::Map<K, V>`. */
    private nativeMapFromEntries(
        pairs: readonly (readonly [IrExpression, IrExpression])[],
        result: Held,
        scope: Scope,
        node: ts.Node,
    ): Spelled {
        const { key, value } = entriesOf(result)!;
        const mapType = this.heldType(result);
        const flatOperands = pairs.flatMap(([k, v]) => [
            this.operand(k, scope),
            this.operand(v, scope),
        ]);
        const name = this.temporary();
        return this.sequenced(flatOperands, (values) => {
            const inserts: string[] = [];
            for (let i = 0; i < pairs.length; ++i) {
                const kOp = flatOperands[i * 2]!;
                const vOp = flatOperands[i * 2 + 1]!;
                const kCpp = this.convertSpelled(
                    rebound(kOp, values[i * 2]!),
                    key,
                    node,
                );
                const vCpp = this.convertSpelled(
                    rebound(vOp, values[i * 2 + 1]!),
                    value,
                    node,
                );
                inserts.push(`${name}.set(${kCpp}, ${vCpp});`);
            }
            return {
                cpp: this.immediate(
                    mapType,
                    `${mapType} ${name}; ${inserts.join(" ")} return ${name};`,
                    undefined,
                ),
                held: result,
            };
        });
    }

    /** `Array.from(source, mapFn?)` as a native array: of a native array or set, a native map's keys or values, or a dynamic iterable. */
    private nativeArrayFromIterable(
        args: readonly IrArgument[],
        result: Held,
        scope: Scope,
        site: IrExpression,
    ): Spelled {
        const node = site.node;
        const outElem = elementsOf(result)!;
        const outElemType = this.heldType(outElem);
        const mapFn = site.kind === "call" ? directCallback(site) : undefined;
        const sourceExpr = args[0]!.value;
        const iter = mapIteration(sourceExpr);
        const given = this.presentNativeOperand(
            this.operand(iter?.receiver ?? sourceExpr, scope),
            node,
        );
        const native =
            iter !== undefined ||
            elementsOf(given.held) !== undefined ||
            membersOf(given.held) !== undefined;
        const source = native
            ? given
            : {
                  ...given,
                  cpp: this.convertSpelled(given, "value", node),
                  held: "value" as const,
              };
        // A map's keys or values are read off its entries; a set's members
        // and any other source are its items.
        const entryPart =
            iter === undefined || iter.part === "members"
                ? undefined
                : iter.part === "keys"
                  ? "first"
                  : "second";
        const received =
            iter && this.unwrapNativeHeld(this.heldOf(iter.receiver));
        const item =
            received === undefined
                ? (elementsOf(source.held) ?? membersOf(source.held) ?? "value")
                : entryPart === undefined
                  ? membersOf(received)!
                  : entryPart === "first"
                    ? entriesOf(received)!.key
                    : entriesOf(received)!.value;
        const lambda =
            mapFn &&
            this.directLambda(
                mapFn,
                item,
                outElem,
                scope,
                args[1]!.value.node,
                undefined,
                undefined,
                iter === undefined && elementsOf(source.held) !== undefined,
            );
        const projected = (project: string): string =>
            `bbl::ir::${native ? "native_from_projected" : "native_from_value"}<${outElemType}>(${source.cpp}, ${project})`;
        const cpp = entryPart
            ? projected(
                  lambda
                      ? `[&](const auto& entry, double index) { return (${lambda})(entry.${entryPart}, index); }`
                      : `[&](const auto& entry, double) { return ${this.convert(`entry.${entryPart}`, item, outElem, node)}; }`,
              )
            : lambda
              ? projected(lambda)
              : native && heldEquals(item, outElem)
                ? `bbl::ir::native_from_range<${outElemType}>(${source.cpp})`
                : projected(
                      `[&](const ${this.heldType(item)}& item, double) { return ${this.convert("item", item, outElem, node)}; }`,
                  );
        return {
            cpp,
            held: result,
            ...(source.awaitNode ? { awaitNode: source.awaitNode } : {}),
        };
    }

    /**
     * A library operation, spelled by `speller` (its row of
     * `IR_INTRINSICS`): one over dynamic values making a native array
     * (`IrStorage.converted`) makes a dynamic one, new and held nowhere
     * else, of the same elements.
     */
    private intrinsicCall(
        name: string,
        receiver: Operand | undefined,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
        speller = IR_INTRINSICS.get(name),
    ): Spelled {
        // A native array's construction and methods are the native array's.
        const made = this.madeOf(site);
        const element = this.storage.converted(site)
            ? elementsOf(made)
            : undefined;
        if (element === undefined)
            return this.spelledIntrinsic(
                name,
                receiver,
                args,
                scope,
                site,
                made,
                speller,
            );
        const given = this.spelledIntrinsic(
            name,
            receiver,
            args,
            scope,
            site,
            "value",
            speller,
        );
        return {
            ...given,
            cpp: `bbl::ir::native_from_value<${this.heldType(element)}>(${this.convertSpelled(given, "value", site.node)}, [&](const bbl::ir::Value& item, double) { return ${this.convert("item", "value", element, site.node)}; })`,
            held: made,
        };
    }

    /** `intrinsicCall`, giving its result as `result`. */
    private spelledIntrinsic(
        name: string,
        receiver: Operand | undefined,
        args: readonly IrArgument[],
        scope: Scope,
        site: IrExpression,
        result: Held,
        speller = IR_INTRINSICS.get(name),
    ): Spelled {
        const node = site.node;
        const header = IR_BODY_HEADERS.get(name);
        if (header) this.bodyHeaders.push(header);
        if (
            site.kind === "call" &&
            site.callee.kind === "intrinsic" &&
            offscreen2DCall(name, site.callee.receiver)
        )
            this.bodyHeaders.push(IR_CANVAS_HEADER);
        if (receiver) receiver = this.presentNativeOperand(receiver, node);
        const keyed = args.length === 1 ? args[0]! : undefined;
        if (
            name === "JSON.parse" &&
            result === "json" &&
            keyed &&
            !keyed.spread
        ) {
            const text = this.operand(keyed.value, scope);
            return {
                cpp: `bbl::js::json_parse(${this.stringOf(text, node)})`,
                held: "json",
                ...(text.awaitNode ? { awaitNode: text.awaitNode } : {}),
            };
        }
        if (
            name === "JSON.stringify" &&
            args.length >= 1 &&
            args.length <= 3 &&
            args.every((each) => !each.spread) &&
            this.unwrapNativeHeld(this.heldOf(args[0]!.value)) === "json"
        ) {
            const source = this.presentNativeOperand(
                this.operand(args[0]!.value, scope),
                node,
            );
            const indentOp = args[2]
                ? this.operand(args[2].value, scope)
                : undefined;
            const indentCpp = indentOp
                ? `, ${this.numeric(indentOp, node)}`
                : "";
            const awaitNode = source.awaitNode ?? indentOp?.awaitNode;
            return {
                cpp: `bbl::ir::json_stringify_native(${source.cpp}${indentCpp})`,
                held: heldOptional("undefined", "string"),
                ...(awaitNode ? { awaitNode } : {}),
            };
        }
        if (
            name === "Array.isArray" &&
            keyed &&
            !keyed.spread &&
            (this.unwrapNativeHeld(this.heldOf(keyed.value)) === "json" ||
                this.readsDocument(keyed.value))
        ) {
            // A member is tested as the document holds it, whatever its type
            // says it is read as.
            const target = this.presentNativeOperand(
                this.unconverted(unview(keyed.value), scope),
                node,
            );
            return {
                cpp: `${asOperand(target, CPP_PRECEDENCE.postfix)}.is_array()`,
                held: "boolean",
                ...(target.awaitNode ? { awaitNode: target.awaitNode } : {}),
            };
        }
        if (
            name === "Object.values" &&
            keyed &&
            !keyed.spread &&
            this.unwrapNativeHeld(this.heldOf(keyed.value)) === "json"
        ) {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return elementsOf(result) === "json"
                ? {
                      cpp: `${asOperand(object, CPP_PRECEDENCE.postfix)}.own_values()`,
                      held: result,
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  }
                : {
                      cpp: `bbl::ir::json_values_value(${object.cpp})`,
                      held: "value",
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  };
        }
        if (name === "Object.values" && elementsOf(result))
            return this.nativeValues(args, result, scope, node);
        if (name === "Object.keys" && keyed && !keyed.spread) {
            const unwrapped = this.unwrapNativeHeld(this.heldOf(keyed.value));
            if (unwrapped === "json") {
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                return elementsOf(result) === "string"
                    ? {
                          cpp: `bbl::ir::json_keys(${object.cpp})`,
                          held: result,
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      }
                    : {
                          cpp: `bbl::ir::json_keys_value(${object.cpp})`,
                          held: "value",
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      };
            }
            if (dictionaryOf(unwrapped) !== undefined) {
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                return elementsOf(result) === "string"
                    ? {
                          cpp: `bbl::ir::record_keys(${object.cpp})`,
                          held: result,
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      }
                    : {
                          cpp: `bbl::ir::record_keys_value(${object.cpp})`,
                          held: "value",
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      };
            }
            const struct = structOf(unwrapped);
            if (struct !== undefined) {
                const structMeta = this.nativeStruct(struct);
                const ordered = ownKeyOrder(
                    structMeta.fields
                        .filter(
                            (field) =>
                                !isElidedNeverSetField(structMeta, field),
                        )
                        .map((field) => field.name),
                );
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                return elementsOf(result) === "string"
                    ? {
                          cpp: `(static_cast<void>(${object.cpp}), ${this.heldType(result)}{${ordered.map((key) => `std::string(${stringLiteral(key)})`).join(", ")}})`,
                          held: result,
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      }
                    : {
                          cpp: `(static_cast<void>(${object.cpp}), bbl::ir::make_array(${literalValuesCpp(ordered.map((key) => `bbl::ir::Value(std::string(${stringLiteral(key)}))`))}))`,
                          held: "value",
                          ...(object.awaitNode
                              ? { awaitNode: object.awaitNode }
                              : {}),
                      };
            }
            if (
                (unwrapped === "value" || variantOf(unwrapped)) &&
                elementsOf(result) === "string"
            )
                return {
                    cpp: `bbl::ir::key_names(${this.expression(keyed.value, "value", scope)})`,
                    held: result,
                };
        }
        if (name === "Object.entries" && keyed && !keyed.spread) {
            const unwrapped = this.unwrapNativeHeld(this.heldOf(keyed.value));
            if (unwrapped === "json") {
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                return {
                    cpp: `bbl::ir::json_entries_value(${object.cpp})`,
                    held: "value",
                    ...(object.awaitNode
                        ? { awaitNode: object.awaitNode }
                        : {}),
                };
            }
            const dictValue = dictionaryOf(unwrapped);
            if (dictValue !== undefined) {
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                return {
                    cpp: `bbl::ir::record_entries(${object.cpp}, [&](const ${this.heldType(dictValue)}& entry_value) { return ${this.convert("entry_value", dictValue, "value", node)}; })`,
                    held: "value",
                    ...(object.awaitNode
                        ? { awaitNode: object.awaitNode }
                        : {}),
                };
            }
            const struct = structOf(unwrapped);
            if (struct !== undefined) {
                const object = this.presentNativeOperand(
                    this.operand(keyed.value, scope),
                    node,
                );
                const structMeta = this.nativeStruct(struct);
                const ordered = ownKeyOrder(
                    structMeta.fields
                        .filter(
                            (field) =>
                                !isElidedNeverSetField(structMeta, field),
                        )
                        .map((field) => field.name),
                );
                const obj = this.temporary();
                const entries = ordered.map((key) => {
                    const field = this.nativeField(struct, key, node);
                    const val = this.boxed(
                        { cpp: `${obj}->${field.cpp}`, held: field.held },
                        node,
                    );
                    return `bbl::ir::make_array({bbl::ir::Value(std::string(${stringLiteral(key)})), ${val}})`;
                });
                return {
                    cpp: `[&](const auto& ${obj}) { if (!${obj}) bbl::ir::throw_value(bbl::ir::make_error("TypeError", "Cannot convert undefined or null to object")); return bbl::ir::make_array(${literalValuesCpp(entries)}); }(${object.cpp})`,
                    held: "value",
                    ...(object.awaitNode
                        ? { awaitNode: object.awaitNode }
                        : {}),
                };
            }
        }
        if (
            !receiver &&
            name === "Object.assign" &&
            args.length >= 2 &&
            args.every((arg) => !arg.spread)
        ) {
            const dstHeld = this.heldOf(args[0]!.value);
            const dstStruct = structOf(this.unwrapNativeHeld(dstHeld));
            const srcStructs = args
                .slice(1)
                .map((arg) =>
                    structOf(this.unwrapNativeHeld(this.heldOf(arg.value))),
                );
            if (
                dstStruct !== undefined &&
                srcStructs.every((s) => s !== undefined)
            ) {
                const { value: ops, awaitNode } = this.trackAwait(() =>
                    args.map((arg) => this.operand(arg.value, scope)),
                );
                const unwrapLayers = (
                    name: string,
                    h: Held,
                ): { guard: string; ref: string; inner: Held } => {
                    const checks: string[] = [];
                    let expr = name;
                    let cur = h;
                    while (optionalOf(cur) !== undefined) {
                        checks.push(`${expr}.has_value()`);
                        expr = `(*${expr})`;
                        cur = optionalOf(cur)!.value;
                    }
                    checks.push(expr);
                    return {
                        guard: checks.join(" && "),
                        ref: expr,
                        inner: cur,
                    };
                };
                const dstName = this.temporary();
                const srcNames = ops.slice(1).map(() => this.temporary());
                const dst = unwrapLayers(dstName, ops[0]!.held);
                const own = this.copiedInto(dstStruct);
                const bodyStmts: string[] = [
                    `if (!(${dst.guard})) bbl::ir::throw_value(bbl::ir::make_error("TypeError", "Cannot convert undefined or null to object"));`,
                ];
                for (let i = 0; i < srcStructs.length; i++) {
                    const srcStruct = srcStructs[i]!;
                    const src = unwrapLayers(srcNames[i]!, ops[i + 1]!.held);
                    const { fields, keyed } = this.nativeStruct(srcStruct);
                    const copied = new Map(
                        fields
                            .filter(
                                (each) => !each.neverSet && own.has(each.name),
                            )
                            .map((each) => [each.name, each]),
                    );
                    const copies = ownKeyOrder([...copied.keys()]).map(
                        (key) => {
                            const target = this.nativeField(
                                dstStruct,
                                key,
                                node,
                            );
                            const read = this.nativeField(srcStruct, key, node);
                            const set = copied.get(key)!.unset
                                ? this.setField(srcStruct, src.ref, key, node)
                                : undefined;
                            const { cpp, held } = set ?? {
                                cpp: `${src.ref}->${read.cpp}`,
                                held: read.held,
                            };
                            const copy = `${dst.ref}->${target.cpp} = ${this.convert(cpp, held, target.held, node)};${!keyed && this.addsKey(dstStruct, key) ? ` ${addKeyCpp(dst.ref, key)}` : ""}`;
                            return set ? `if (${set.test}) { ${copy} }` : copy;
                        },
                    );
                    if (keyed && this.nativeStruct(dstStruct).keyed)
                        copies.unshift(
                            this.keysCopy(
                                { struct: dstStruct, ref: dst.ref },
                                { struct: srcStruct, ref: src.ref },
                            ),
                        );
                    bodyStmts.push(`if (${src.guard}) { ${copies.join(" ")} }`);
                }
                bodyStmts.push(`return ${dst.ref};`);
                const returnType = this.heldType(dst.inner);
                let cpp: string;
                if (awaitNode === undefined) {
                    const initStmts = [
                        `auto ${dstName} = ${ops[0]!.cpp};`,
                        ...ops
                            .slice(1)
                            .map(
                                (op, i) =>
                                    `const auto ${srcNames[i]} = ${op.cpp};`,
                            ),
                        ...bodyStmts,
                    ];
                    cpp = this.immediate(
                        returnType,
                        initStmts.join(" "),
                        undefined,
                    );
                } else {
                    // Evaluate arguments in the enclosing coroutine in strict
                    // left-to-right order via braced std::tuple initialization.
                    const tupName = this.temporary();
                    const tupTypes = ops
                        .map((op) => this.heldType(op.held))
                        .join(", ");
                    const bindStmts = [
                        `auto& ${dstName} = std::get<0>(${tupName});`,
                        ...srcNames.map(
                            (n, i) =>
                                `const auto& ${n} = std::get<${i + 1}>(${tupName});`,
                        ),
                        ...bodyStmts,
                    ];
                    cpp = `[&](std::tuple<${tupTypes}> ${tupName}) -> ${returnType} { ${bindStmts.join(" ")} }({${ops.map((op) => op.cpp).join(", ")}})`;
                }
                return {
                    cpp,
                    held: dst.inner,
                    ...(awaitNode ? { awaitNode } : {}),
                };
            }
        }
        if (!receiver && name === "Set" && membersOf(result) !== undefined)
            return this.nativeSetConstruction(args, result, scope, node);
        if (
            !receiver &&
            name === "Map" &&
            entriesOf(result) !== undefined &&
            !entriesOf(result)!.weak &&
            args.length === 1 &&
            !args[0]!.spread
        ) {
            const pairs = mapEntryPairs(args[0]!.value);
            if (pairs)
                return this.nativeMapFromEntries(pairs, result, scope, node);
        }
        if (
            !receiver &&
            name === "Array.from" &&
            elementsOf(result) !== undefined &&
            args.length >= 1 &&
            args.length <= 2 &&
            !args[0]!.spread &&
            !isLengthOnlyObject(args[0]!.value)
        )
            return this.nativeArrayFromIterable(args, result, scope, site);
        if (
            !receiver &&
            name === "Object.freeze" &&
            args.length === 1 &&
            !args[0]!.spread
        ) {
            const argHeld = this.unwrapNativeHeld(this.heldOf(args[0]!.value));
            if (
                structOf(argHeld) !== undefined ||
                elementsOf(argHeld) !== undefined ||
                dictionaryOf(argHeld) !== undefined
            ) {
                const given = this.operand(args[0]!.value, scope);
                const struct = structOf(argHeld);
                if (struct === undefined || !this.nativeStruct(struct).frozen)
                    return given;
                const object = this.temporary();
                const reference = optionalOf(given.held)
                    ? `(*${object})`
                    : object;
                return {
                    held: given.held,
                    cpp: `[&]() { const auto ${object} = ${given.cpp}; if (${reference === object ? "" : `${object}.has_value() && `}${reference}) ${reference}->frozen_ = true; return ${object}; }()`,
                };
            }
        }
        if (!receiver && containerOf(result)) {
            const sourceIsNumber =
                args.length === 1 &&
                args[0] !== undefined &&
                !args[0].spread &&
                isStaticNumberType(args[0].value.type);
            speller = nativeArrayConstruction(
                name,
                result,
                this.heldType(result),
                sourceIsNumber,
            );
            if (!speller)
                return refuse(
                    node,
                    `${name} as a native array is not spelled yet.`,
                );
        }
        // A native DataView: of a typed array's buffer, or of an ArrayBuffer.
        if (!receiver && result === "dataview")
            return this.nativeDataView(args, scope, node);
        // A native typed array viewing a native typed array's buffer.
        const viewedTyped =
            !receiver &&
            typedOf(result) !== undefined &&
            typedArrayClassElementCpp(name) !== undefined &&
            args.length <= 3 &&
            args.every((argument) => !argument.spread)
                ? this.nativeBufferOwner(args[0])
                : undefined;
        if (viewedTyped)
            return this.nativeTypedView(
                viewedTyped,
                args.slice(1),
                result,
                scope,
                node,
            );
        // A dynamic typed array of a native array's or typed array's elements.
        const [source] = args;
        const dynamicTyped =
            !receiver &&
            result === "value" &&
            args.length === 1 &&
            source &&
            !source.spread &&
            (elementsOf(this.unwrapNativeHeld(this.heldOf(source.value))) !==
                undefined ||
                typedOf(this.unwrapNativeHeld(this.heldOf(source.value))) !==
                    undefined)
                ? dynamicTypedConstruction(name)
                : undefined;
        if (dynamicTyped) speller = dynamicTyped;
        // A dynamic array's map calls its callback as a native one's does.
        if (
            receiver &&
            (elementsOf(receiver.held) ||
                (name === "Array.prototype.map" && elementsOf(result)))
        ) {
            speller = NATIVE_ARRAY_INTRINSICS.get(name);
            if (!speller)
                return refuse(
                    node,
                    `${name} of a native array is not spelled yet.`,
                );
        }
        if (PROPERTY_READING_INTRINSICS.has(name))
            for (const argument of args)
                this.dynamicReceiver(
                    argument.value,
                    `A call of '${name}'`,
                    argument.value.node,
                );
        if (!speller)
            return refuse(
                node,
                `The library operation ${name} is not spelled yet.`,
            );
        // A native array or set operation calls its callback directly, and
        // `Array.from({ length }, f)` takes the length alone.
        if (receiver && typedOf(receiver.held)) {
            // Another method runs on a value sharing its elements.
            speller =
                NATIVE_TYPED_INTRINSICS.get(
                    typedArrayMethod(name)?.method ?? "",
                ) ?? speller;
        }
        if (receiver && entriesOf(receiver.held)) {
            speller = NATIVE_MAP_INTRINSICS.get(name);
            if (!speller)
                return refuse(
                    node,
                    `${name} of a native map is not spelled yet.`,
                );
        }
        if (receiver && membersOf(receiver.held)) {
            speller = NATIVE_SET_INTRINSICS.get(name);
            if (!speller)
                return refuse(
                    node,
                    `${name} of a native set is not spelled yet.`,
                );
        }
        const native =
            elementsOf(result) !== undefined ||
            (receiver !== undefined &&
                (elementsOf(receiver.held) !== undefined ||
                    membersOf(receiver.held) !== undefined ||
                    entriesOf(receiver.held) !== undefined));
        const directDynamicArray =
            !native &&
            receiver !== undefined &&
            receiver.held === "value" &&
            site.kind === "call" &&
            dynamicArrayCallback(site) !== undefined;
        const callback =
            (native || directDynamicArray) && site.kind === "call"
                ? directCallback(site)
                : undefined;
        const operands = args.map((argument, index): Operand => {
            const read = unview(argument.value);
            if (
                callback &&
                read.kind === "closure" &&
                read.function === callback
            ) {
                const role =
                    ELEMENT_CALLBACK_ROLES.get(name) ??
                    refuse(node, `The callback of ${name} is not spelled yet.`);
                const reduceAcc =
                    role.returns !== "accumulator"
                        ? undefined
                        : directDynamicArray
                          ? "value"
                          : result !== "void"
                            ? result
                            : args[1]
                              ? this.heldOf(args[1].value)
                              : "value";
                const returned = held(this.resultRepresentation(callback));
                // The list a `flatMap` callback returns, which the result
                // takes the elements of.
                const chunk =
                    elementsOf(returned) === undefined ? result : returned;
                const elementHeld = receiver
                    ? (elementsOf(receiver.held) ??
                      membersOf(receiver.held) ??
                      entriesOf(receiver.held)?.value ??
                      "value")
                    : undefined;
                return {
                    cpp: this.directLambda(
                        callback,
                        elementHeld,
                        role.returns === "accumulator"
                            ? reduceAcc!
                            : role.returns === "list"
                              ? directDynamicArray
                                  ? "value"
                                  : chunk
                              : role.returns === "element"
                                ? directDynamicArray
                                    ? "value"
                                    : (elementsOf(result) ?? "value")
                                : role.returns,
                        scope,
                        argument.value.node,
                        role.second === "element"
                            ? elementHeld
                            : role.second === "key"
                              ? entriesOf(receiver!.held)!.key
                              : undefined,
                        reduceAcc,
                        role.second === undefined &&
                            receiver !== undefined &&
                            elementsOf(receiver.held) !== undefined,
                    ),
                    held:
                        role.returns === "list" && !directDynamicArray
                            ? chunk
                            : "value",
                    node: argument.value.node,
                    effects: false,
                    constant: false,
                };
            }
            if (callback && !receiver && index === 0 && read.kind === "object")
                return this.operand(read.fields[0]!, scope);
            const whole = this.operand(argument.value, scope);
            const spelled = argument.skipsHoles
                ? this.withoutHoles(whole, node)
                : whole;
            if (dynamicTyped && index === 0)
                return this.presentNativeOperand(spelled, argument.value.node);
            // A native array spread into a native array's push or splice, or
            // into Math.min or Math.max, as it is.
            if (
                argument.spread &&
                elementsOf(this.unwrapNativeHeld(spelled.held)) &&
                ((receiver && elementsOf(receiver.held)) ||
                    NATIVE_SPREAD_INTRINSICS.has(name))
            )
                return this.presentNativeOperand(spelled, argument.value.node);
            return argument.spread
                ? {
                      ...spelled,
                      cpp: this.spreadSnapshot(this.boxed(spelled, node)),
                      held: "value",
                      effects: true,
                  }
                : spelled;
        });
        const spelling = this.intrinsicSpelling(node, scope, site);
        const intrinsic = (
            operand: Operand,
            cpp: string,
            argument: IrArgument | undefined,
        ): IntrinsicOperand => {
            const closure = argument && unview(argument.value);
            // Lazily resolve callback/event metadata: only listener and timer
            // intrinsics inspect these, avoiding program scans on array/map ops.
            let resolvedChoices: readonly IrFunction[] | undefined | null =
                null;
            const getChoices = (): readonly IrFunction[] | undefined => {
                if (resolvedChoices === null) {
                    resolvedChoices =
                        argument &&
                        callbackFunctions(argument.value, this.program);
                }
                return resolvedChoices;
            };
            const getCalled = (): IrFunction | undefined => {
                const choices = getChoices();
                return choices?.length === 1 ? choices[0] : undefined;
            };
            let resolvedEventUse: EventParameterUse | undefined | null = null;
            const getEventUse = (): EventParameterUse | undefined => {
                if (resolvedEventUse === null) {
                    const called = getCalled();
                    resolvedEventUse =
                        called?.parameters.length === 1
                            ? eventParameterUse(called, this.program)
                            : undefined;
                }
                return resolvedEventUse;
            };

            const known = argument
                ? generationValue(argument.value)
                : UNKNOWN_AT_GENERATION;
            const { program, storage } = this;
            return {
                cpp,
                held: operand.held,
                ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
                ...(operand.element && cpp === operand.cpp
                    ? { element: operand.element }
                    : {}),
                spread: argument?.spread ?? false,
                constant: argument ? constantOf(argument.value) : undefined,
                ...(known !== UNKNOWN_AT_GENERATION &&
                typeof known === "object" &&
                known !== null
                    ? { known }
                    : {}),
                ...(closure?.kind === "closure"
                    ? { closureParameters: closure.function.parameters.length }
                    : {}),
                ...(this.isNativeCallable(operand.held)
                    ? {
                          nativeCallback: (spec: NativeCallbackSpec) =>
                              this.nativeCallbackOf(
                                  {
                                      cpp,
                                      held: operand.held,
                                      value: argument?.value,
                                  },
                                  spec,
                                  operand.node,
                              ),
                      }
                    : {}),
                get functionParameters(): number | undefined {
                    const called = getCalled();
                    if (called) return called.parameters.length;
                    const choices = getChoices();
                    // Of functions the run selects among, known only
                    // where none takes a parameter.
                    const none = choices
                        ? choices.every((each) => each.parameters.length === 0)
                        : argument !== undefined &&
                          storage.parametersOf(argument.value) === 0;
                    return none ? 0 : undefined;
                },
                get stringifiesNothing(): boolean {
                    return (
                        argument !== undefined &&
                        storage.stringifiesNothing(argument.value)
                    );
                },
                get hiddenEvent(): "tested boolean" | "other" | undefined {
                    const signatures = argument
                        ? presentMembers(argument.value.type).flatMap((each) =>
                              each.getCallSignatures(),
                          )
                        : [];
                    if (
                        signatures.length === 0 ||
                        signatures.some((each) => each.parameters.length > 0)
                    )
                        return undefined;
                    const taking = storage.functionsTaking(argument!.value);
                    if (taking.length === 0) return undefined;
                    return taking.every(
                        (fn) =>
                            presentMembers(fn.parameters[0]!.local.type).every(
                                (each) => each.flags & ts.TypeFlags.BooleanLike,
                            ) && onlyTestsParameter(fn, program),
                    )
                        ? "tested boolean"
                        : "other";
                },
                get eventUse(): EventParameterUse | undefined {
                    return getEventUse();
                },
                ...(argument
                    ? {
                          possible: () =>
                              this.possibleArgumentValues(argument.value),
                      }
                    : {}),
            };
        };
        return this.sequenced(
            receiver ? [receiver, ...operands] : operands,
            (values) => {
                const offset = receiver ? 1 : 0;
                // A lookup that runs no program code reads a receiver read in
                // place, its arguments writing nothing.
                const borrowed =
                    receiver?.borrowed !== undefined &&
                    values[0] === receiver.cpp &&
                    BORROWING_LOOKUPS.has(name) &&
                    operands.every((operand) => !operand.effects)
                        ? { borrowed: receiver.borrowed }
                        : {};
                return speller(
                    {
                        name,
                        result,
                        construct: ts.isNewExpression(node),
                        receiver: receiver
                            ? {
                                  ...intrinsic(receiver, values[0]!, undefined),
                                  ...borrowed,
                              }
                            : undefined,
                        arguments: operands.map((operand, index) =>
                            intrinsic(
                                operand,
                                values[index + offset]!,
                                args[index],
                            ),
                        ),
                    },
                    spelling,
                );
            },
        );
    }

    /** `new C(...)`: the arguments, then an instance of C, then C's constructor over it. */
    private construction(
        expression: IrExpression & { kind: "new" },
        scope: Scope,
    ): Spelled {
        const node = expression.node;
        const cls = expression.class;
        // Spread arguments construct through the class's dynamic construction,
        // unless every spread is a native tuple into a native class constructor.
        const native = this.nativeClass(cls);
        if (
            expression.arguments.some((argument) => argument.spread) &&
            !(
                native !== undefined &&
                this.canExpandTupleSpreads(
                    this.constructorParameters(cls),
                    expression.arguments,
                )
            )
        ) {
            const { operands, array } = this.dynamicCallArguments(
                expression.arguments,
                scope,
                node,
            );
            return {
                cpp: `${this.constructorNames.get(cls)!}_new(${array(operands.map((operand) => operand.cpp))})`,
                held: "value",
            };
        }
        const { operands, spell } = this.callArguments(
            this.constructorParameters(cls),
            expression.arguments,
            scope,
            node,
        );
        const names = operands.map(() => this.temporary());
        const object = this.temporary();
        // A native class's instance is its struct, made empty for its
        // constructor to fill.
        const kind: Held = native === undefined ? "value" : heldStruct(native);
        const instance =
            native === undefined
                ? `bbl::ir::make_instance(${this.classNames.get(cls)!})`
                : `bbl::js::make_ref<native_${native}>()`;
        return {
            cpp: this.immediate(
                this.heldType(kind),
                `${operands
                    .map((operand, index) =>
                        this.evaluatedOnce("auto", names[index]!, operand.cpp, {
                            maybeUnused: true,
                        }),
                    )
                    .join(
                        " ",
                    )} auto ${object} = ${instance}; ${this.constructorNames.get(cls)!}(${[
                    ...(cls.construct
                        ? this.environment(cls.construct, scope, node)
                        : []),
                    object,
                    ...spell(names),
                ].join(", ")}); return ${object};`,
                operands.find((operand) => operand.awaitNode)?.awaitNode,
            ),
            held: kind,
        };
    }

    /** The native struct a class's instances are, where storage holds them natively. */
    private nativeClass(cls: IrClass): number | undefined {
        return structOf(held(this.storage.instances(cls)));
    }

    /** Each native struct's class (`nativeClass`), indexed at first use. */
    private structClasses: Map<number, IrClass> | undefined;

    /** Each class by its declaration (`classesByDeclaration`), indexed at first use. */
    private declaredClasses: Map<ts.Node, IrClass> | undefined;

    /** The class whose instances a native struct is. */
    private structClass(struct: number): IrClass | undefined {
        if (!this.structClasses) {
            this.structClasses = new Map();
            for (const cls of this.program.classes) {
                const native = this.nativeClass(cls);
                if (native !== undefined && !this.structClasses.has(native))
                    this.structClasses.set(native, cls);
            }
        }
        return this.structClasses.get(struct);
    }

    /** Each function's `selfHeld`, once asked for. */
    private readonly selfHeldOf = new Map<IrFunction, Held>();

    /** How a function's `this` is held: its class's instance (or enclosing class for an arrow), the native object a literal's method is called on, or a value. */
    private selfHeld(fn: IrFunction): Held {
        let self = this.selfHeldOf.get(fn);
        if (self === undefined) {
            const owner =
                fn.owner ??
                (this.lexicalThis(fn)
                    ? enclosingClassOfArrow(
                          fn,
                          (this.declaredClasses ??= classesByDeclaration(
                              this.program,
                          )),
                      )
                    : undefined);
            const receiver = this.storage.receiver(fn);
            self = owner
                ? held(this.storage.instances(owner))
                : receiver
                  ? held(receiver)
                  : "value";
            this.selfHeldOf.set(fn, self);
        }
        return self;
    }
}
