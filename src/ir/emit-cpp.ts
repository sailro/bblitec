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
 * `ProgramEmitter` holds the state; the `emit-*` modules hold its methods.
 */
import ts from "typescript";
import { type SourceUnit } from "../compiler/source-units.js";
import { presentMembers } from "../compiler/type-facts.js";
import { engineOperation } from "../engine-operations.js";
import { isTopLevelWindow, libraryName } from "../compiler/symbols.js";
import { equalityOperator, outermostWrapper } from "../compiler/syntax.js";
import { doubleCpp, stringLiteral } from "../cpp-literals.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import type { WorkerCompilation } from "../compiler/types.js";
import { canvasSizeCpp, IR_CANVAS_HEADER } from "../compiler/canvas.js";
import {
    IR_GLOBAL_FUNCTIONS,
    IR_GLOBAL_VALUES,
    IR_INTRINSICS,
    NATIVE_ARRAY_INTRINSICS,
    NATIVE_MAP_INTRINSICS,
    NATIVE_SET_INTRINSICS,
    NATIVE_SPREAD_INTRINSICS,
    optionalOf,
    NATIVE_TYPED_INTRINSICS,
    typedArrayMethod,
    dynamicTypedConstruction,
    nativeArrayConstruction,
    IR_BODY_HEADERS,
    offscreen2DCall,
    intrinsicInterface,
    dictionaryOf,
    elementsOf,
    entriesOf,
    formatHeld,
    handleOf,
    heldEquals,
    heldHandle,
    heldOptional,
    heldStruct,
    membersOf,
    structOf,
    typedOf,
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
    IrArgument,
    IrBlock,
    IrClass,
    IrExpression,
    IrFunction,
    IrLocal,
    IrNativeStruct,
    IrPlace,
    IrPrivateName,
    IrProgram,
    IrStorage,
} from "./model.js";
import { type EngineReach, type KeyedStore } from "./engine-reach.js";
import { type ShaderViewDerivation } from "./engine-reach-state.js";
import { refuse, refusalUnit } from "./refusal.js";
import {
    callbackFunctions,
    engineCallName,
    generationValue,
    possibleValues,
    UNKNOWN_AT_GENERATION,
    unview,
    type EngineFacts,
    type GenerationValue,
} from "./engine.js";
import { hostAccessorCpp } from "../compiler/host-globals.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { type EngineEmission, type NativeDefinitions } from "./emit-engine.js";
import {
    evaluatedOnceCpp,
    functionCppName,
    STORED_ENGINE_HANDLE_CPP,
    type StoreSpelling,
} from "./engine-dispatch.js";
import { accessorNames } from "./effects.js";
import { WINDOW_DOCUMENT_ENGINE_CPP } from "../compiler/ui-operations.js";
import { mayFallThrough, walker, walkFunction } from "./walk.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import { findStackStructs, type StackStructs } from "./stack-structs.js";
import {
    calledFunction,
    directCallback,
    dynamicArrayCallback,
    isLengthOnlyObject,
    mapEntryPairs,
    mapIteration,
    presentEngineHandleKind,
} from "./storage.js";
import {
    classesByDeclaration,
    enclosingClassOfArrow,
    isStaticNumberType,
} from "./storage-types.js";
import { constantOf, initializedConstants } from "./constant-folding.js";
import {
    literalValuesCpp,
    held,
    addKeyCpp,
    isElidedNeverSetField,
    ownKeyOrder,
    containerOf,
    identifier,
    asOperand,
    type Spelled,
    rebound,
    type Operand,
    type StructField,
    type Scope,
    namedLocals,
    type CacheSite,
} from "./emit-spelled.js";
import * as emitArguments from "./emit-arguments.js";
import * as emitCalls from "./emit-calls.js";
import * as emitClosures from "./emit-closures.js";
import * as emitConversions from "./emit-conversions.js";
import * as emitEngineOperands from "./emit-engine-operands.js";
import * as emitExpressions from "./emit-expressions.js";
import * as emitFunctions from "./emit-functions.js";
import * as emitObjects from "./emit-objects.js";
import * as emitOperators from "./emit-operators.js";
import * as emitPlaces from "./emit-places.js";
import * as emitSelectors from "./emit-selectors.js";
import * as emitStatements from "./emit-statements.js";
import * as emitUnits from "./emit-units.js";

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

function absentOfConstant(
    constant: { readonly value: IntrinsicConstant } | undefined,
): "null" | "undefined" | undefined {
    if (constant === undefined) return undefined;
    if (constant.value === null) return "null";
    if (constant.value === undefined) return "undefined";
    return undefined;
}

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

export class ProgramEmitter {
    // Collected while spelling, so an inlined operation belongs to its caller's unit.
    public readonly bodyHeaders: string[] = [];
    public readonly shapesByKeys = new Map<string, string>();
    /** The native structs storage holds object literals in, by id. */
    public readonly nativeStructs: ReadonlyMap<number, IrNativeStruct>;
    /** Their fields by name (`structField`). */
    public readonly structFields = new Map<
        number,
        ReadonlyMap<string, StructField>
    >();
    /** The readers of the native records read by index (`recordRead`), by struct. */
    public readonly recordReaders = new Map<number, string>();
    public readonly shapeDefinitions: {
        readonly name: string;
        readonly proto: string;
        readonly body: string;
    }[] = [];
    /** The shapes direct field access checks a class's instances against (`fieldSlot`). */
    public readonly classShapes = new Map<IrClass, string>();
    /**
     * The C++ names whose value nothing changes once declared: the
     * receiver, the temporaries, the plain locals nothing reassigns.
     */
    public readonly unchanging = new Set<string>(["self"]);

    /** The C++ variable identifiers emitted by this emitter, for `evaluatedOnceCpp`. */
    public readonly variableNames = new Set<string>([
        "self",
        STORED_ENGINE_HANDLE_CPP,
    ]);
    /** Each function parameter's answer (`onlyCalled`). */
    public readonly onlyCalledLocals = new Map<IrLocal, boolean>();
    /** Each native container parameter's answer (`readOnlyContainer`). */
    public readonly readOnlyContainers = new Map<IrLocal, boolean>();
    public readonly classNames = new Map<IrClass, string>();
    public readonly functionNames = new Map<IrFunction, string>();
    public readonly constructorNames = new Map<IrClass, string>();
    public readonly constructors = new Set<IrFunction>();
    /** The top level's own locals and the classes' statics, at namespace scope. */
    public readonly globals = new Set<IrLocal>();
    /** The classes' statics: globals no declaration initializes. */
    public readonly statics = new Set<IrLocal>();
    /**
     * The top-level constants of an initializer that runs code which no
     * code reads before their declaration ran (`initializedConstants`),
     * held as a number, a boolean, a native array, typed array or struct:
     * each a `bbl::js::InitializedBinding`, a binding no read checks.
     */
    public readonly settled = new Set<IrLocal>();
    /**
     * The checked top-level constants the C++ scope emission is in read
     * already, each with the reference that read gave and its function
     * (`checkedBinding`), in the order they joined: a block's leave with it.
     */
    public readonly checkedBindings = new Map<
        IrLocal,
        { readonly name: string; readonly function: IrFunction }
    >();
    /**
     * The top-level constants generation knows the value of, each with its
     * C++ value: an `inline constexpr` every unit reads, with no storage,
     * no initialization and nothing to reset (`initializedConstants`).
     */
    public readonly constants = new Map<IrLocal, string>();
    /** The functions taking a receiver: methods, functions reading `this`, and those passing it on. */
    public readonly withSelf = new Set<IrFunction>();
    /** Each function's answer to `inlineLeaf`: false while it is asked, so one that calls itself is none. */
    public readonly inlineLeaves = new Map<IrFunction, boolean>();
    private readonly capturedValues = new Map<IrLocal, boolean>();
    private readonly capturingFunctions = new Map<IrLocal, IrFunction[]>();
    /** The locals several clauses of a `switch` name (`clauseSharedLocals`). */
    public readonly clauseShared = new Set<IrLocal>();
    /** The string locals each function reads through their code units (`findStringIndexes`). */
    public readonly stringIndexes = new Map<IrFunction, Set<IrLocal>>();
    /** The typed-array locals held as values whose elements a native handle reads and writes, each with its C++ element type (`findTypedHandles`). */
    public readonly typedHandles = new Map<IrLocal, string>();
    /** The inline caches of the property and method access sites. */
    public readonly caches: CacheSite[] = [];
    /** The library globals read as values, each one namespace-scope function. */
    private readonly globalValues = new Map<string, string>();
    /** The classes' private names, each a `bbl::ir::PrivateName`; a method read as a value has a `bbl::ir::Method` too. */
    public readonly privateNames = new Map<IrPrivateName, string>();
    public readonly privateMethodValues = new Set<IrPrivateName>();
    /** The stores that define a private field: its class's constructor's (a static one's declaration's) first. */
    public readonly privateDefinitions = new Set<IrPlace>();
    public readonly globalDefinitions: {
        readonly name: string;
        readonly decl: string;
    }[] = [];
    /** Closure function indices whose nominal environment struct `env_N` is referenced. */
    public readonly usedClosureEnvs = new Set<number>();
    /** The names the program's accessors run for (`accessorNames`). */
    public readonly accessorNames: ReadonlySet<string>;
    /** In multi-module programs a body edit must not renumber the next module. */
    private readonly bindingIds = new Map<IrLocal, string>();
    public scopePrefix = "";
    public firstCache = 0;
    public temporaries = 0;
    public labels = 0;
    /** Active scopes tracking whether an IR `await` was emitted within them. */
    private readonly awaitStack: (ts.Node | undefined)[] = [];
    /** The native structs held on the stack, which no reference holds. */
    public readonly stackStructs: StackStructs;

    /** In collect mode, the functions, classes and globals a refusal skipped. */
    private readonly refused = new Set<IrFunction | IrClass | IrLocal>();

    /** The engine spelling of an engine program, over its engine's local. */
    public readonly engineSpellings = new Map<
        string | undefined,
        EngineEmission
    >();
    /** Whether the engine's local is declared at the point emission spells. */
    public engineDeclared = false;
    /** The blocks emission is inside, innermost last (`block`). */
    public readonly openBlocks: IrBlock[] = [];
    /**
     * The block declaring the engine's local while emission is inside it;
     * "closed" once it ended, past which the local is out of C++ scope.
     */
    public engineBlock: IrBlock | "closed" | undefined;

    // What the modules of emission define: functions over this state, their `this`.
    public readonly emitUnits = emitUnits.emitUnits;
    public readonly classOrder = emitUnits.classOrder;
    public readonly isDynamicBoxable = emitUnits.isDynamicBoxable;
    public readonly reachesDynamic = emitUnits.reachesDynamic;
    public readonly calledResult = emitUnits.calledResult;
    public readonly boxNative = emitUnits.boxNative;
    public readonly unboxNative = emitUnits.unboxNative;
    public readonly callableKind = emitUnits.callableKind;
    public readonly boxedFunctionPieces = emitUnits.boxedFunctionPieces;
    public readonly nativeMemberPieces = emitUnits.nativeMemberPieces;
    public readonly nativeGetterRead = emitUnits.nativeGetterRead;
    public readonly fieldPresent = emitUnits.fieldPresent;
    public readonly fieldRemoval = emitUnits.fieldRemoval;
    public readonly structHasKey = emitUnits.structHasKey;
    public readonly hasUnboxableNativeSignature =
        emitUnits.hasUnboxableNativeSignature;
    public readonly methodThunk = emitUnits.methodThunk;
    public readonly baseClass = emitUnits.baseClass;
    public readonly constructionThunk = emitUnits.constructionThunk;
    public readonly nativeClassTable = emitUnits.nativeClassTable;
    public readonly classTable = emitUnits.classTable;
    public readonly classDefinition = emitUnits.classDefinition;
    public readonly constructorParameters = emitUnits.constructorParameters;
    public readonly constructorHead = emitUnits.constructorHead;
    public readonly constructorDefinition = emitUnits.constructorDefinition;
    public readonly structPieceField = emitUnits.structPieceField;
    public readonly structPiece = emitUnits.structPiece;
    public readonly nativeStructPieces = emitUnits.nativeStructPieces;
    public readonly closureEnvPieces = emitUnits.closureEnvPieces;
    public readonly nativeStructDefinitions = emitUnits.nativeStructDefinitions;
    public readonly recordRead = emitUnits.recordRead;

    public readonly engine = emitEngineOperands.engine;
    public readonly engineSpelling = emitEngineOperands.engineSpelling;
    public readonly isEngineLocal = emitEngineOperands.isEngineLocal;
    public readonly outlivesCreation = emitEngineOperands.outlivesCreation;
    public readonly scopedEngineLocal = emitEngineOperands.scopedEngineLocal;
    public readonly engineReference = emitEngineOperands.engineReference;
    public readonly realmFrameEngine = emitEngineOperands.realmFrameEngine;
    public readonly hostEngineReference =
        emitEngineOperands.hostEngineReference;
    public readonly surfaceCanvasRead = emitEngineOperands.surfaceCanvasRead;
    public readonly recordShape = emitEngineOperands.recordShape;
    public readonly engineOperand = emitEngineOperands.engineOperand;
    public readonly applyStyleSheet = emitEngineOperands.applyStyleSheet;
    public readonly dispatchStyleSheet = emitEngineOperands.dispatchStyleSheet;
    public readonly dispatcher = emitEngineOperands.dispatcher;
    public readonly propertyObjectOperand =
        emitEngineOperands.propertyObjectOperand;
    public readonly engineTypeOf = emitEngineOperands.engineTypeOf;
    public readonly pointerLockComparison =
        emitEngineOperands.pointerLockComparison;
    public readonly enginePathRead = emitEngineOperands.spelledEnginePathRead;
    public readonly optionalRetagLink = emitEngineOperands.optionalRetagLink;
    public readonly namedEngineRead = emitEngineOperands.namedEngineRead;
    public readonly engineKindRead = emitEngineOperands.engineKindRead;
    public readonly dynamicReceiver = emitEngineOperands.dynamicReceiver;
    public readonly presentEngineTypeOf =
        emitEngineOperands.presentEngineTypeOf;
    public readonly engineCpp = emitEngineOperands.engineCpp;
    public readonly engineResult = emitEngineOperands.engineResult;
    public readonly expandEngineArguments =
        emitEngineOperands.expandEngineArguments;
    public readonly engineCall = emitEngineOperands.engineCall;
    public readonly storeReceiver = emitEngineOperands.storeReceiver;
    public readonly engineStore = emitEngineOperands.engineStore;
    public readonly engineHandleStore = emitEngineOperands.engineHandleStore;
    public readonly renderTaskTargetRead =
        emitEngineOperands.renderTaskTargetRead;
    public readonly engineVectorComponentRead =
        emitEngineOperands.engineVectorComponentRead;
    public readonly engineVectorComponentStore =
        emitEngineOperands.engineVectorComponentStore;
    public readonly engineVectorSet = emitEngineOperands.engineVectorSet;
    public readonly engineMethodCall = emitEngineOperands.engineMethodCall;
    public readonly erasedSurfaceCanvas =
        emitEngineOperands.erasedSurfaceCanvas;
    public readonly deviceQueueWrite = emitEngineOperands.deviceQueueWrite;
    public readonly gpuBufferWrite = emitEngineOperands.gpuBufferWrite;
    public readonly pixelsTextureUpload =
        emitEngineOperands.spelledPixelsTextureUpload;
    public readonly engineObjectAssign = emitEngineOperands.engineObjectAssign;
    public readonly sceneBeforeRenderCall =
        emitEngineOperands.sceneBeforeRenderCall;
    public readonly engineTimer = emitEngineOperands.engineTimer;

    public readonly heldType = emitConversions.heldType;
    public readonly storedType = emitConversions.storedType;
    public readonly heldOf = emitConversions.heldOf;
    public readonly madeOf = emitConversions.madeOf;
    public readonly unwrapNativeHeld = emitConversions.unwrapNativeHeld;
    public readonly presentCpp = emitConversions.presentCpp;
    public readonly takesPresent = emitConversions.takesPresent;
    public readonly borrowedElement = emitConversions.borrowedElement;
    public readonly presentNative = emitConversions.presentNative;
    public readonly presentNativeSpelled = emitConversions.presentNativeSpelled;
    public readonly presentNativeOperand = emitConversions.presentNativeOperand;
    public readonly readsData = emitConversions.readsData;
    public readonly isData = emitConversions.isData;
    public readonly readParsed = emitConversions.readParsed;
    public readonly nativePieces = emitConversions.nativePieces;
    public readonly heldField = emitConversions.heldField;
    public readonly heldNames = emitConversions.heldNames;
    public readonly heldKeys = emitConversions.heldKeys;
    public readonly unnamedRead = emitConversions.unnamedRead;
    public readonly keysCopy = emitConversions.keysCopy;
    public readonly unnamedHolders = emitConversions.unnamedHolders;
    public readonly readStructPieces = emitConversions.readStructPieces;
    public readonly undefinedAs = emitConversions.undefinedAs;
    public readonly unreadArgument = emitConversions.unreadArgument;
    public readonly convert = emitConversions.convert;
    public readonly convertSpelled = emitConversions.convertSpelled;
    public readonly unboxedSource = emitConversions.unboxedSource;
    public readonly conversion = emitConversions.conversion;
    public readonly boxed = emitConversions.boxed;
    public readonly numeric = emitConversions.numeric;
    public readonly concatPart = emitConversions.concatPart;
    public readonly stringOf = emitConversions.stringOf;

    public readonly selectorScope = emitSelectors.selectorScope;
    public readonly sameLoweringMetadata = emitSelectors.sameLoweringMetadata;
    public readonly sameLoweredExpr = emitSelectors.sameLoweredExpr;
    public readonly isPureSelectorProperty =
        emitSelectors.isPureSelectorProperty;
    public readonly pureSelectorTests = emitSelectors.pureSelectorTests;
    public readonly isHostOrEngineReceiver =
        emitSelectors.isHostOrEngineReceiver;
    public readonly canHoistSelectorValues =
        emitSelectors.canHoistSelectorValues;
    public readonly selectorValuePrologue = emitSelectors.selectorValuePrologue;
    public readonly selectedBranch = emitSelectors.selectedBranch;
    public readonly factorConditionalArms = emitSelectors.factorConditionalArms;

    public readonly returnUndefined = emitFunctions.returnUndefined;
    public readonly inlineLeaf = emitFunctions.inlineLeaf;
    public readonly boundDefaults = emitFunctions.boundDefaults;
    public readonly defaultedInput = emitFunctions.defaultedInput;
    public readonly defaultsHead = emitFunctions.defaultsHead;
    public readonly defaultsOverload = emitFunctions.defaultsOverload;
    public readonly findReceivers = emitFunctions.findReceivers;
    public readonly findPrivateNames = emitFunctions.findPrivateNames;
    public readonly privateDefinitionsOf = emitFunctions.privateDefinitionsOf;
    public readonly lexicalThis = emitFunctions.lexicalThis;
    public readonly cellCaptures = emitFunctions.cellCaptures;
    public readonly resultRepresentation = emitFunctions.resultRepresentation;
    public readonly parameterType = emitFunctions.parameterType;
    public readonly referenceParameter = emitFunctions.referenceParameter;
    public readonly onlyCalled = emitFunctions.onlyCalled;
    public readonly readOnlyContainer = emitFunctions.readOnlyContainer;
    public readonly typedElementStore = emitFunctions.typedElementStore;
    public readonly referenceArgument = emitFunctions.referenceArgument;
    public readonly receiverArgument = emitFunctions.receiverArgument;
    public readonly parameterName = emitFunctions.parameterName;
    public readonly capturedContainer = emitFunctions.capturedContainer;
    public readonly readsOnly = emitFunctions.readsOnly;
    public readonly cellType = emitFunctions.cellType;
    public readonly parameterList = emitFunctions.parameterList;
    public readonly selfParameter = emitFunctions.selfParameter;
    public readonly functionHead = emitFunctions.functionHead;
    public readonly stackResultName = emitFunctions.stackResultName;
    public readonly stackResultHead = emitFunctions.stackResultHead;
    public readonly inputNames = emitFunctions.inputNames;
    public readonly settledHeld = emitFunctions.settledHeld;
    public readonly coroutineHead = emitFunctions.coroutineHead;
    public readonly enteredScope = emitFunctions.enteredScope;
    public readonly scopeOf = emitFunctions.scopeOf;
    public readonly parameterPrologue = emitFunctions.parameterPrologue;
    public readonly declaration = emitFunctions.declaration;
    public readonly functionBody = emitFunctions.functionBody;
    public readonly hasStringIndex = emitFunctions.hasStringIndex;
    public readonly findStringIndexes = emitFunctions.findStringIndexes;
    public readonly stringIndex = emitFunctions.stringIndex;
    public readonly findTypedHandles = emitFunctions.findTypedHandles;
    public readonly typedHandle = emitFunctions.typedHandle;
    public readonly reachedStatements = emitFunctions.reachedStatements;
    public readonly holdsUndefined = emitFunctions.holdsUndefined;
    public readonly bodyStatements = emitFunctions.bodyStatements;
    public readonly recentStrings = emitFunctions.recentStrings;
    public readonly functionDefinition = emitFunctions.functionDefinition;
    public readonly generatorDefinition = emitFunctions.generatorDefinition;
    public readonly globalResets = emitFunctions.globalResets;
    public readonly wrapEntry = emitFunctions.wrapEntry;
    public readonly entryDefinition = emitFunctions.entryDefinition;

    public readonly immediate = emitStatements.immediate;
    public readonly block = emitStatements.block;
    public readonly forgetCheckedBindings =
        emitStatements.forgetCheckedBindings;
    public readonly checkedConstant = emitStatements.checkedConstant;
    public readonly leadingBinding = emitStatements.leadingBinding;
    public readonly leadingBindings = emitStatements.leadingBindings;
    public readonly checkedBinding = emitStatements.checkedBinding;
    public readonly spellStraightLine = emitStatements.spellStraightLine;
    public readonly ifStatement = emitStatements.ifStatement;
    public readonly declaredCells = emitStatements.declaredCells;
    public readonly blockStatements = emitStatements.blockStatements;
    public readonly startingTry = emitStatements.startingTry;
    public readonly braced = emitStatements.braced;
    public readonly statement = emitStatements.statement;
    public readonly returnStatement = emitStatements.returnStatement;
    public readonly returnedHeld = emitStatements.returnedHeld;
    public readonly yieldStatement = emitStatements.yieldStatement;
    public readonly asyncReturn = emitStatements.asyncReturn;
    public readonly withTarget = emitStatements.withTarget;
    public readonly jump = emitStatements.jump;
    public readonly jumpThrough = emitStatements.jumpThrough;
    public readonly loopBody = emitStatements.loopBody;
    public readonly breakLabel = emitStatements.breakLabel;
    public readonly loop = emitStatements.loop;
    public readonly elementLoop = emitStatements.elementLoop;
    public readonly leavingIteration = emitStatements.leavingIteration;
    public readonly forOfStatement = emitStatements.forOfStatement;
    public readonly forInStatement = emitStatements.forInStatement;
    public readonly switchStatement = emitStatements.switchStatement;
    public readonly tryStatement = emitStatements.tryStatement;
    public readonly finalized = emitStatements.finalized;
    public readonly returnThrough = emitStatements.returnThrough;

    public readonly expression = emitExpressions.expression;
    public readonly unreadResult = emitExpressions.unreadResult;
    public readonly requireAbsence = emitExpressions.requireAbsence;
    public readonly converted = emitExpressions.converted;
    public readonly absentNative = emitExpressions.absentNative;
    public readonly spell = emitExpressions.spell;
    public readonly unstoredPrimitive = emitExpressions.unstoredPrimitive;
    public readonly losesAbsence = emitExpressions.losesAbsence;
    public readonly spellStored = emitExpressions.spellStored;
    public readonly unconverted = emitExpressions.unconverted;
    public readonly readsDocument = emitExpressions.readsDocument;
    public readonly operand = emitExpressions.operand;
    public readonly operandOf = emitExpressions.operandOf;
    public readonly sequenced = emitExpressions.sequenced;
    public readonly stableOperand = emitExpressions.stableOperand;
    public readonly boundOperands = emitExpressions.boundOperands;
    public readonly spelledType = emitExpressions.spelledType;
    public readonly stackStructType = emitExpressions.stackStructType;
    public readonly natural = emitExpressions.natural;
    public readonly spellNatural = emitExpressions.spellNatural;
    public readonly constant = emitExpressions.constant;
    public readonly isPlainRead = emitExpressions.isPlainRead;
    public readonly expressionHasEffects = emitExpressions.expressionHasEffects;

    public readonly propertyRead = emitPlaces.propertyRead;
    public readonly boxedNativeRead = emitPlaces.boxedNativeRead;
    public readonly spellable = emitPlaces.spellable;
    public readonly nonDynamicEngineHandleObject =
        emitPlaces.nonDynamicEngineHandleObject;
    public readonly literalShape = emitPlaces.literalShape;
    public readonly fieldSlot = emitPlaces.fieldSlot;
    public readonly receiver = emitPlaces.receiver;
    public readonly propertyWrite = emitPlaces.propertyWrite;
    public readonly elementRead = emitPlaces.elementRead;
    public readonly nativeElementRead = emitPlaces.nativeElementRead;
    public readonly nativeElement = emitPlaces.nativeElement;
    public readonly place = emitPlaces.place;
    public readonly spellPlace = emitPlaces.spellPlace;
    public readonly heldOperand = emitPlaces.heldOperand;
    public readonly dictionaryRead = emitPlaces.dictionaryRead;
    public readonly dictionaryPlace = emitPlaces.dictionaryPlace;
    public readonly nativeHolder = emitPlaces.nativeHolder;
    public readonly placeLambda = emitPlaces.placeLambda;
    public readonly assignment = emitPlaces.assignment;
    public readonly assignsWorkerListener = emitPlaces.assignsWorkerListener;
    public readonly assignedPlace = emitPlaces.assignedPlace;
    public readonly storedValue = emitPlaces.storedValue;
    public readonly lackedAs = emitPlaces.lackedAs;
    public readonly keyedFieldRead = emitPlaces.keyedFieldRead;
    public readonly writePlace = emitPlaces.writePlace;
    public readonly assignedCurrent = emitPlaces.assignedCurrent;
    public readonly keepsCurrent = emitPlaces.keepsCurrent;
    public readonly nativeBufferOwner = emitPlaces.nativeBufferOwner;
    public readonly nativeBufferView = emitPlaces.nativeBufferView;
    public readonly nativeDataView = emitPlaces.nativeDataView;
    public readonly nativeTypedView = emitPlaces.nativeTypedView;
    public readonly stringAppend = emitPlaces.stringAppend;
    public readonly assignmentStatement = emitPlaces.assignmentStatement;
    public readonly assignedInPlace = emitPlaces.assignedInPlace;
    public readonly numberLvalue = emitPlaces.numberLvalue;
    public readonly updateStatement = emitPlaces.updateStatement;
    public readonly update = emitPlaces.update;
    public readonly deletion = emitPlaces.deletion;

    public readonly negateTest = emitOperators.negateTest;
    public readonly combineLogicalTest = emitOperators.combineLogicalTest;
    public readonly test = emitOperators.test;
    public readonly truthy = emitOperators.truthy;
    public readonly orAbsent = emitOperators.orAbsent;
    public readonly nullish = emitOperators.nullish;
    public readonly unary = emitOperators.unary;
    public readonly binaryOperands = emitOperators.binaryOperands;
    public readonly binary = emitOperators.binary;
    public readonly heldAbsence = emitOperators.heldAbsence;
    public readonly absenceLayers = emitOperators.absenceLayers;
    public readonly strictEquality = emitOperators.strictEquality;
    public readonly instanceOf = emitOperators.instanceOf;
    public readonly falsyObject = emitOperators.falsyObject;
    public readonly logical = emitOperators.logical;
    public readonly template = emitOperators.template;

    public readonly objectMembers = emitObjects.objectMembers;
    public readonly isNativeDynamicSpreadHeld =
        emitObjects.isNativeDynamicSpreadHeld;
    public readonly hasNativeDynamicSpread = emitObjects.hasNativeDynamicSpread;
    public readonly dynamicObjectSpread = emitObjects.dynamicObjectSpread;
    public readonly nativeAccessor = emitObjects.nativeAccessor;
    public readonly nativeStruct = emitObjects.nativeStruct;
    public readonly structFieldPlace = emitObjects.structFieldPlace;
    public readonly structField = emitObjects.structField;
    public readonly addsKey = emitObjects.addsKey;
    public readonly nativeField = emitObjects.nativeField;
    public readonly copiedInto = emitObjects.copiedInto;
    public readonly setField = emitObjects.setField;
    public readonly storedHeld = emitObjects.storedHeld;
    public readonly stackStruct = emitObjects.stackStruct;
    public readonly objectLiteral = emitObjects.objectLiteral;
    public readonly spreadStructLiteral = emitObjects.spreadStructLiteral;
    public readonly nativeStructLiteral = emitObjects.nativeStructLiteral;
    public readonly arrayLiteral = emitObjects.arrayLiteral;
    public readonly listOf = emitObjects.listOf;

    public readonly closureFunction = emitClosures.closureFunction;
    public readonly closureEnvType = emitClosures.closureEnvType;
    public readonly closureEnvArgs = emitClosures.closureEnvArgs;
    public readonly directLambda = emitClosures.directLambda;
    public readonly slotElement = emitClosures.slotElement;
    public readonly environment = emitClosures.environment;
    public readonly presentArgument = emitClosures.presentArgument;
    public readonly dynamicArguments = emitClosures.dynamicArguments;
    public readonly nativeCallbackArg = emitClosures.nativeCallbackArg;
    public readonly nativeClosureCallback = emitClosures.nativeClosureCallback;
    public readonly nativeFunctionRefCallback =
        emitClosures.nativeFunctionRefCallback;
    public readonly nativeCallbackClosure = emitClosures.nativeCallbackClosure;
    public readonly isNativeCallable = emitClosures.isNativeCallable;
    public readonly nativeCallbackOf = emitClosures.nativeCallbackOf;
    public readonly isTaggedClosure = emitClosures.isTaggedClosure;
    public readonly closure = emitClosures.closure;
    public readonly nativeClosure = emitClosures.nativeClosure;
    public readonly returnedValue = emitClosures.returnedValue;

    public readonly dynamicCallBody = emitArguments.dynamicCallBody;
    public readonly spreadLanes = emitArguments.spreadLanes;
    public readonly canExpandTupleSpreads = emitArguments.canExpandTupleSpreads;
    public readonly givenArguments = emitArguments.givenArguments;
    public readonly spreadOperand = emitArguments.spreadOperand;
    public readonly defaultedArgument = emitArguments.defaultedArgument;
    public readonly callArguments = emitArguments.callArguments;
    public readonly bindSurplusArguments = emitArguments.bindSurplusArguments;
    public readonly bindOmittedArguments = emitArguments.bindOmittedArguments;
    public readonly shiftBindOnce = emitArguments.shiftBindOnce;
    public readonly dynamicCallArguments = emitArguments.dynamicCallArguments;
    public readonly withoutHoles = emitArguments.withoutHoles;
    public readonly spreadSnapshot = emitArguments.spreadSnapshot;
    public readonly argumentPack = emitArguments.argumentPack;
    public readonly argumentArray = emitArguments.argumentArray;

    public readonly readsReceiver = emitCalls.readsReceiver;
    public readonly methodReceiver = emitCalls.methodReceiver;
    public readonly literalMethodCall = emitCalls.literalMethodCall;
    public readonly call = emitCalls.call;
    public readonly methodCall = emitCalls.methodCall;
    public readonly targetedMethodCall = emitCalls.targetedMethodCall;
    public readonly receiverMembers = emitCalls.receiverMembers;
    public readonly closedMethodCall = emitCalls.closedMethodCall;
    public readonly memberDispatch = emitCalls.memberDispatch;
    public readonly guardedMethod = emitCalls.guardedMethod;
    public readonly crossesDynamicCall = emitCalls.crossesDynamicCall;
    public readonly speculativeClosureTargets =
        emitCalls.speculativeClosureTargets;
    public readonly takesArgument = emitCalls.takesArgument;
    public readonly targetReference = emitCalls.targetReference;
    public readonly referenceArguments = emitCalls.referenceArguments;
    public readonly targetCall = emitCalls.targetCall;
    public readonly targetArguments = emitCalls.targetArguments;
    public readonly taggedClosureBranch = emitCalls.taggedClosureBranch;
    public readonly dispatched = emitCalls.dispatched;
    public readonly boxedPack = emitCalls.boxedPack;
    public readonly speculativeValueCall = emitCalls.speculativeValueCall;
    public readonly speculativeReadFirstCall =
        emitCalls.speculativeReadFirstCall;
    public readonly speculativeArguments = emitCalls.speculativeArguments;
    public readonly speculativeDispatch = emitCalls.speculativeDispatch;
    public readonly classMethodCall = emitCalls.classMethodCall;
    public readonly superMethodCall = emitCalls.superMethodCall;
    public readonly keyedCall = emitCalls.keyedCall;
    public readonly callReadFirst = emitCalls.callReadFirst;
    public readonly valueCall = emitCalls.valueCall;
    public readonly privateRead = emitCalls.privateRead;
    public readonly privateMemberCall = emitCalls.privateMemberCall;
    public readonly privateMethodCall = emitCalls.privateMethodCall;
    public readonly optionalChain = emitCalls.optionalChain;
    public readonly chainLink = emitCalls.chainLink;

    public constructor(
        public readonly program: IrProgram,
        public readonly storage: IrStorage,
        public readonly engineProgram: EngineProgram | undefined,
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

    // ── classes ───────────────────────────────────────────────────────

    /**
     * The lines `spell` spells for a function, class or global; in collect
     * mode, none once one of its spellings refused (`refusalUnit`).
     */
    public lines(
        owner: IrFunction | IrClass | IrLocal,
        spell: () => string[],
    ): string[] {
        if (this.refused.has(owner)) return [];
        return refusalUnit(owner.declaration, spell, () => {
            this.refused.add(owner);
            return [];
        });
    }

    /** The native structs a dynamic place holds: each answers a dynamic access of its members (`nativeMemberPieces`). */
    public readonly boxedStructs = new Set<number>();

    /** The native functions a dynamic place holds, by their environment's name: each has a dynamic form (`boxedFunctionPieces`). */
    public readonly boxedFunctions = new Map<string, Held>();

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
    public spellingForms = false;

    /** The structs and functions a value put in a dynamic place reaches: dynamic code may ask them anything. */
    public readonly reachedBoxed = new Set<number | string>();

    /** Each signature a group of functions is held as, by its spelling: the name of its type. */
    public readonly callableKinds = new Map<string, string>();

    /** The native structs plain data is read as: each has its reader (`readStructPieces`). */
    public readonly readStructs = new Set<number>();

    /** The structs data gives keys to, and those whose values are asked for by key. */
    public readonly keysFrom = {
        data: new Set<number>(),
        asked: new Set<number>(),
        copies: new Map<number, Set<number>>(),
    };

    /** What each short conversion to or from a dynamic value was made of, by its C++. */
    public readonly conversions = new Map<
        string,
        Pick<Spelled, "cpp" | "held" | "element">
    >();

    public selectorGetterNames?: ReadonlySet<string> | "any";

    public readonly hostOrEngineReceiverCache = new WeakMap<
        IrExpression,
        boolean
    >();

    // ── naming and scope ──────────────────────────────────────────────

    public localBaseName(local: IrLocal): string {
        const id =
            this.program.modules.length > 1
                ? this.bindingIds.get(local)
                : local.id;
        if (id === undefined) throw new Error("Missing emitted binding id.");
        return `${this.globals.has(local) ? "g" : "l"}${id}_${identifier(local.name)}`;
    }

    public localName(local: IrLocal): string {
        const name = this.localBaseName(local);
        return this.lazyGlobal(local) ? `${name}()` : name;
    }

    /**
     * Whether a global holds a native array or map: storage its default
     * value already allocates, which static initialization would register
     * with the main thread's collector. Its accessor makes it on first use,
     * on the thread that runs the program.
     */
    public lazyGlobal(local: IrLocal): boolean {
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
    public celled(local: IrLocal): boolean {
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
    public capturedValue(local: IrLocal): boolean {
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

    public localHeld(local: IrLocal): Held {
        // The program's engine is its creation's handle, whatever type
        // holds it (a settled promise of it passed on, `Promise<T>`).
        if (this.isEngineLocal(local)) return heldHandle("engine");
        const kind = this.heldOf(local);
        return kind === "void" ? "value" : kind;
    }

    public readLocal(local: IrLocal, scope: Scope, node: ts.Node): Spelled {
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

    public localReference(local: IrLocal, scope: Scope, node: ts.Node): string {
        return this.readLocal(local, scope, node).cpp;
    }

    public temporary(): string {
        const name = `t${this.scopePrefix}${++this.temporaries}`;
        this.unchanging.add(name);
        this.variableNames.add(name);
        return name;
    }

    /** `evaluatedOnceCpp`, storage that keeps its value known (`unchanging`). */
    public evaluatedOnce(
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

    /** A new inline cache for an access site: its accessor's call (`siteCacheDeclarations`). */
    public cache(kind: CacheSite["kind"]): string {
        const name = `cache_${this.scopePrefix}${this.caches.length - this.firstCache}`;
        this.caches.push({ name, kind });
        return `${name}()`;
    }

    /** Record that an IR `await` at `node` was emitted inside all active tracking scopes. */
    public recordAwait(node: ts.Node): void {
        for (let i = 0; i < this.awaitStack.length; i++) {
            if (this.awaitStack[i] === undefined) this.awaitStack[i] = node;
        }
    }

    /** Run `fn` and capture the first IR `await` source node emitted during its execution, if any. */
    public trackAwait<T>(fn: () => T): {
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
     * The values made of a kind that has no absence though their type says
     * they may be absent: the analysis decided a place narrower than what it
     * is given, which would throw where the program runs.
     */
    readonly narrowedAbsence = new Map<string, string>();

    public readonly probeHandleLocals = new Set<IrLocal>();

    // ── objects, arrays, closures ─────────────────────────────────────

    /**
     * A library global read as a value: a function of the intrinsic of its
     * name (`Number` in `xs.map(Number)`), made once so it keeps one identity.
     */
    public globalValue(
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

    /** `isPlainRead` as the one predicate `hasEffects` is given. */
    public readonly plainRead = (
        read: IrExpression & { kind: "property" | "element" },
    ): boolean => this.isPlainRead(read);

    /**
     * What an intrinsic's row spells with: conversions and refusals at
     * `node`, the reach's records of `call`, the intrinsic's call.
     */
    public intrinsicSpelling(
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
    public absentIsNull(kind: Held): boolean {
        const id = structOf(kind);
        return (
            (id !== undefined && this.nativeStruct(id).absent === "null") ||
            optionalOf(kind)?.absent === "null"
        );
    }

    /** Whether `kind` is a native struct whose group admits neither `null` nor `undefined` (so a null `Ref` in an array is a hole). */
    public nonNullStruct(kind: Held): boolean {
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
     * A method call's receiver. A promise a call the native runtime
     * completes at once returns (`loadGltf(url).then(...)`) is held as its
     * result: the promise is the one resolved with it.
     */
    public receiverOperand(receiver: IrExpression, scope: Scope): Operand {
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
    public intrinsicCall(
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
    public construction(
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
    public nativeClass(cls: IrClass): number | undefined {
        return structOf(held(this.storage.instances(cls)));
    }

    /** Each native struct's class (`nativeClass`), indexed at first use. */
    private structClasses: Map<number, IrClass> | undefined;

    /** Each class by its declaration (`classesByDeclaration`), indexed at first use. */
    private declaredClasses: Map<ts.Node, IrClass> | undefined;

    /** The class whose instances a native struct is. */
    public structClass(struct: number): IrClass | undefined {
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
    public selfHeld(fn: IrFunction): Held {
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
