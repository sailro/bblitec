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
import { doubleCpp, stringLiteral } from "../cpp-literals.js";
import type { WorkerCompilation } from "../compiler/types.js";
import {
    dictionaryOf,
    elementsOf,
    entriesOf,
    handleOf,
    heldHandle,
    membersOf,
    structOf,
    typedOf,
    type Held,
} from "./intrinsics.js";
import type {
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
import { unview, type EngineFacts, type GenerationValue } from "./engine.js";
import { type EngineEmission, type NativeDefinitions } from "./emit-engine.js";
import {
    evaluatedOnceCpp,
    functionCppName,
    STORED_ENGINE_HANDLE_CPP,
    type StoreSpelling,
} from "./engine-dispatch.js";
import { accessorNames, type PlainObject } from "./effects.js";
import { unwrittenCalls, type UnwrittenCalls } from "./unwritten-calls.js";
import { mayFallThrough, walker, walkFunction } from "./walk.js";
import { findStackStructs, type StackStructs } from "./stack-structs.js";
import { presentEngineHandleKind } from "./storage.js";
import {
    classesByDeclaration,
    enclosingClassOfArrow,
} from "./storage-types.js";
import { initializedConstants } from "./constant-folding.js";
import {
    held,
    identifier,
    type Spelled,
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
import * as emitLibrary from "./emit-library.js";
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
    /** The definitions those derived programs hold (`EngineReach.heldViewDefinitions`). */
    readonly heldViewDefinitions?: ReadonlySet<IrExpression>;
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

/** What declares a local, and when it holds its value: undefined where that is not known (a `var`, a clause of a `switch` another may jump over). */
function initialization(local: IrLocal): {
    readonly variable: ts.Node;
    readonly initialized: "hoisted" | "always" | "declared" | undefined;
} {
    const declaration = local.declaration;
    const variable = ts.isBindingElement(declaration)
        ? ts.walkUpBindingElementsAndPatterns(declaration)
        : declaration;
    const initialized = ts.isFunctionDeclaration(variable)
        ? "hoisted"
        : ts.isParameter(variable) || ts.isFunctionLike(variable)
          ? "always"
          : ts.isVariableDeclaration(variable) &&
              (ts.getCombinedNodeFlags(variable) &
                  (ts.NodeFlags.Let | ts.NodeFlags.Const)) !==
                  0 &&
              !ts.isCaseClause(variable.parent.parent.parent) &&
              !ts.isDefaultClause(variable.parent.parent.parent)
            ? "declared"
            : undefined;
    return { variable, initialized };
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
    /** The top-level constants no code reads before their declaration ran, held as any kind (`initializedConstants`). */
    public readonly initializedGlobals = new Set<IrLocal>();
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
    public readonly globalValues = new Map<string, string>();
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
    /** The program's code the language runs where nothing calls it. */
    public readonly unwritten: UnwrittenCalls;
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
    public readonly slotRead = emitEngineOperands.slotRead;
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
    public readonly discarded = emitStatements.discarded;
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
    public readonly statement = emitStatements.statement;
    public readonly returnStatement = emitStatements.returnStatement;
    public readonly yieldStatement = emitStatements.yieldStatement;
    public readonly asyncReturn = emitStatements.asyncReturn;
    public readonly withTarget = emitStatements.withTarget;
    public readonly jump = emitStatements.jump;
    public readonly loop = emitStatements.loop;
    public readonly elementLoop = emitStatements.elementLoop;
    public readonly nativeRangeLoop = emitStatements.nativeRangeLoop;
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
    public readonly spellStored = emitExpressions.spellStored;
    public readonly unconverted = emitExpressions.unconverted;
    public readonly readsDocument = emitExpressions.readsDocument;
    public readonly operand = emitExpressions.operand;
    public readonly operandOf = emitExpressions.operandOf;
    public readonly spelledAs = emitExpressions.spelledAs;
    public readonly sequenced = emitExpressions.sequenced;
    public readonly stableOperand = emitExpressions.stableOperand;
    public readonly boundOperands = emitExpressions.boundOperands;
    public readonly spelledType = emitExpressions.spelledType;
    public readonly stackStructType = emitExpressions.stackStructType;
    public readonly natural = emitExpressions.natural;
    public readonly spellNatural = emitExpressions.spellNatural;
    public readonly constant = emitExpressions.constant;
    public readonly isPlainObject = emitExpressions.isPlainObject;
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
    public readonly absentFunction = emitPlaces.absentFunction;
    public readonly place = emitPlaces.place;
    public readonly spellPlace = emitPlaces.spellPlace;
    public readonly heldOperand = emitPlaces.heldOperand;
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
    public readonly updateStatement = emitPlaces.updateStatement;
    public readonly update = emitPlaces.update;
    public readonly deletion = emitPlaces.deletion;

    public readonly negateTest = emitOperators.negateTest;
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
    public readonly arrayOfValues = emitArguments.arrayOfValues;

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

    public readonly globalValue = emitLibrary.globalValue;
    public readonly firstUseGlobal = emitLibrary.firstUseGlobal;
    public readonly intrinsicSpelling = emitLibrary.intrinsicSpelling;
    public readonly absentIsNull = emitLibrary.absentIsNull;
    public readonly refusesHole = emitLibrary.refusesHole;
    public readonly nonNullStruct = emitLibrary.nonNullStruct;
    public readonly possibleArgumentValues = emitLibrary.possibleArgumentValues;
    public readonly receiverOperand = emitLibrary.receiverOperand;
    public readonly nativeValues = emitLibrary.nativeValues;
    public readonly nativeSetConstruction = emitLibrary.nativeSetConstruction;
    public readonly nativeMapFromEntries = emitLibrary.nativeMapFromEntries;
    public readonly nativeArrayFromIterable =
        emitLibrary.nativeArrayFromIterable;
    public readonly intrinsicCall = emitLibrary.intrinsicCall;
    public readonly spelledIntrinsic = emitLibrary.spelledIntrinsic;
    public readonly construction = emitLibrary.construction;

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
        this.accessorNames = accessorNames(program);
        this.unwritten = unwrittenCalls(program);
        const constants = initializedConstants(program, this.accessorNames);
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
        for (const local of [...constants.initialized, ...constants.settled])
            this.initializedGlobals.add(local);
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
        const { variable, initialized } = initialization(local);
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
            (initialized !== "declared" ||
                (ts.isVariableDeclaration(variable) &&
                    variable.initializer !== undefined)) &&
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

    /**
     * Whether the local holds its value wherever `node` reads it: the read
     * follows its declaration, in the same function or in a function value,
     * which code there makes. A function declaration may run ahead of it.
     */
    public holdsValue(local: IrLocal, node: ts.Node): boolean {
        if (this.initializedGlobals.has(local)) return true;
        // Read ahead of the statement, in the function that reads it here.
        const checked = this.checkedBindings.get(local);
        if (
            checked &&
            checked.function?.declaration ===
                (ts.findAncestor(node, ts.isFunctionLike) ??
                    node.getSourceFile())
        )
            return true;
        const { variable, initialized } = initialization(local);
        if (initialized === undefined) return false;
        if (initialized === "hoisted" || ts.isFunctionLike(variable))
            return true;
        if (
            node.pos < variable.end ||
            node.getSourceFile() !== variable.getSourceFile()
        )
            return false;
        if (initialized === "always") return true;
        // The value a `for`-`of` or a `for`-`in` runs over is read first.
        const loop = variable.parent.parent;
        if (
            (ts.isForOfStatement(loop) || ts.isForInStatement(loop)) &&
            node.pos < loop.statement.pos
        )
            return false;
        let outer: ts.Node | undefined;
        for (
            let at: ts.Node | undefined = node;
            at && at.pos > variable.pos;
            at = at.parent
        )
            if (ts.isFunctionLike(at)) outer = at;
        return !outer || !ts.isFunctionDeclaration(outer);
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

    /** `isPlainObject` as the one predicate `hasEffects` is given. */
    public readonly plainObject: PlainObject = (object, name) =>
        this.isPlainObject(object, name);

    public parameterCallArgs:
        Map<IrLocal, readonly GenerationValue[] | null> | undefined;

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
