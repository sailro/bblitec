import { elementChildrenSnapshot } from "./element-children.js";
import { sceneNodeThinInstancesInCpp } from "../scene-node-transform-descriptor.js";
import { uiDatasetAttribute, uiRemoveAttributeCpp } from "./ui-operations.js";
import { filledLengthGrowth } from "./array-length-growth.js";
import {
    hasScalarFacts,
    isAbsentValue,
    isPresentValue,
    isStringValue,
    nativeDataMetadata,
    objectTruthinessCpp,
    optionalPresentCpp,
    optionalValueCpp,
    presenceCpp,
    presenceFlagCpp,
    readsNativeStorage,
    representedStorage,
    scalarFacts,
    snapshotReadCpp,
    statedTruthinessCpp,
    valueForKind,
    withNativeMetadata,
} from "./types.js";
import { stringConcatPart } from "./expressions.js";
import { BranchState } from "./branch-state.js";
import { conditionComparison } from "./comparisons.js";
import { clusteredLightProperty } from "./clustered-light-surface.js";
import { FunctionStorageFlow } from "./function-storage-flow.js";
import {
    compileDataExpressionSink,
    compileDataValueSink,
} from "./data-sinks/operations.js";
import {
    absentFieldCpp,
    structSinkLowersWhole,
} from "./data-sinks/structures.js";
import { plainLane } from "./data-sinks/containers.js";
import { someAnalysisNode, forEachAnalysisNode } from "./analysis-walk.js";
import {
    EmissionSet,
    EmissionMap,
    EmissionWeakMap,
    writable,
} from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { isTaskMethodWrite } from "./effect-task-methods.js";
import { eventTargetCpp } from "./dom-targets.js";
import { refuseUnreadable } from "./unreadable-values.js";
import {
    absenceOf,
    absenceOfNull,
    heldHandle,
    holdsUnreadable,
    knownAbsent,
    knownCondition,
    knownOwnKeys,
    neverNullish,
    staticKeyOf,
    undefinedValue,
    valueDataType,
} from "./values/model.js";
import { countedLoopShape, stepsUpByOne } from "./counted-loops.js";
import { STORAGE_METHODS, storageValue } from "./web-storage.js";
import { isNativeOwnerRecord } from "./native-owner-carrier.js";
import {
    belongsToEntryEngine,
    handleCppType,
    isEngineScopedHandleKind,
    isInputSnapshotList,
    storesOneHandle,
} from "./data-types/handles.js";
import { documentEngine, windowErrorEventValue } from "./window-events.js";
import {
    accessedPropertySymbol,
    calledDeclaration,
    CompilerSymbols,
    declarationInDefaultLibrary,
    declaredSymbol,
    isGlobalUndefined,
    isNullishLiteral,
    resolvedSymbol,
    symbolPropertyKey,
    staticAccessKey,
    nullishLiteral,
    libraryName,
    memberAccessors,
    namedMember,
    libraryStaticMember,
    arrayMemberName,
    isSymbolPropertyKey,
    libraryInterfaceType,
} from "./symbols.js";
import {
    compileCollectionIterable,
    compileMapInitializer,
} from "./collection-methods.js";
import {
    knownPrototype,
    prototypeOfArgument,
    readsPrototype,
} from "./prototype-values.js";
import { requireObservedPromise } from "./promise-observations.js";
import {
    isDocumentRecordDemand,
    NativeRecordStorageRequired,
} from "./native-record-storage.js";
import {
    contextualProperty,
    absenceKind,
    admitsUndefined,
    arrayElementType,
    arrayShape,
    declaredContextualType,
    isNullable,
    provenPresent,
    isTypeReference,
    nullability,
    presentValuesTruthy,
    slotHoldsOnlyNull,
    presentMembers,
    isVoid,
    holdsOnly,
    erasedParameterType,
    valueKindOf,
    callSignatures,
    unionMembers,
    boundedTupleElements,
    stringLiteralValues,
    readsUndefinedAsNaN,
    recordObjectType,
} from "./type-facts.js";
import { HELD_RECORD } from "./value-guards.js";
import {
    absentAwareEquality,
    absentAwareIdentity,
    dataUnionEquality,
    pinSlotFound,
    sameAbsenceCpp,
    selfIdentity,
} from "./data-comparisons.js";
import { compileDateNew } from "./dates.js";
import { compileTextCodecNew } from "./text-codecs.js";
import { compileWeakRefNew } from "./weak-refs.js";
import {
    demandedStorageType,
    DynamicBindingStorageRequired,
    initializedVariableDeclaration,
    requireDynamicBindingStorage,
} from "./dynamic-binding-storage.js";
import { CompileError, unlessRefused } from "./compile-error.js";
import { StorageDemand } from "./storage-demand.js";
import { refuseEitherAbsence } from "./absence-tag-storage.js";
import {
    NumericSlotStorageRequired,
    numericSlotDeclaration,
    numericSlotKind,
    type SlotStep,
} from "./numeric-slot-storage.js";
import { httpResponseProperty } from "./http.js";
import {
    compileWebPlatformAssignment,
    webPlatformProperty,
} from "./web-platform.js";
import { gpuAdapterProperty } from "./gpu-adapter.js";
import { gpuValue } from "./gpu-value.js";
import {
    browserFileDataProperty,
    browserFileElementRead,
} from "./browser-file.js";
import {
    errorValue,
    exceptionPointer,
    thrownException,
    refuseErrorReflection,
} from "./error-values.js";
import {
    renderClosure,
    type NativeCaptureBinding,
} from "./closure-captures.js";
import {
    cppIdentifierPattern,
    cppMemberPath,
    cppRootName,
    doubleCpp,
    isCppPath,
} from "../cpp-literals.js";
import { cppIdentifiers } from "./cpp-identifiers.js";
import { renderNativeEmission } from "./native-statements.js";
import { pinCpp, pinOperand } from "./evaluation-order.js";
import { absentReceiverMessage, isDirectDataProperty } from "./properties.js";
import { representedResultType } from "./represented-result.js";
import {
    arrayWriteObservation,
    readonlyArrayWriteObservation,
    recordFieldIsWritten,
    builtRecordFieldIsWritten,
} from "./record-observations.js";
import { sceneRelativeSourceLabel } from "../source-location.js";
import { staticJsonValue, staticNumberValue } from "./option-helpers.js";
import {
    isObjectIdentityFunction,
    numberFromOptionalCpp,
} from "./static-evaluator.js";
import { typedArrayTable } from "./typed-array-tables.js";
import { numberConstantValue, staticScalarValue } from "./number-intrinsics.js";
import {
    describeMathArity,
    mathArityAccepts,
    foldMathCall,
    MATH_MEMBERS,
    mathMemberAccess,
} from "./math-intrinsics.js";
import {
    ASSIGNMENT_OPERATORS,
    compoundAssignmentValue,
    exponentiationCall,
} from "../lowering/pinned-operators.js";
import {
    dataTypesEqual,
    functionArmIndex,
    isUndefinedDataType,
    presentDataType,
    dropsResourceEngine,
    doubleLiteral,
    isNumericSequenceType,
    isTypedArrayType,
    isOpaqueReference,
    isScalarDataType,
    isHandleKind,
    passesByReference,
    reseatsOnAssignment,
    sharesStorageKind,
    pinnedHandleKind,
    primitiveTraits,
    TYPED_ARRAY_KINDS,
    typedArrayBytesPerElement,
    typedArrayConstructorName,
    typedArrayStem,
    typedArrayStoreExpression,
    tupleComponents,
    type ConvertedMember,
    type DataIterationElement,
    type DataStructField,
    type DataType,
    type TypedArrayKind,
    callMember,
    soleArrayArmIndex,
    slotHoldsOwnPresence,
    soleMemberIndex,
} from "./data-types.js";
import { holdsEngineObject } from "./document-read-closure.js";
import { isUiElementHandleType } from "./data-types/dom-handles.js";
import {
    booleanValue,
    commonResourceValue,
    runtimeMeshValue,
    withCommonResourceMetadata,
    type Value,
} from "./types.js";
import {
    deleteRecordProperty,
    keysDefinedOnDeclaration,
    keysWrittenOnDeclaration,
    ownEntries,
    propertyWrites,
    recordCreatedKeys,
    setRecordProperty,
    structOwnEntries,
    undeclaredMemberDropped,
    writePlacedOnDeclaration,
    type OwnEntry,
} from "./object-statics.js";
import type { CreatedKeys } from "./record-key-orders.js";
import {
    compileJsonStrictComparison,
    compileJsonElementRead,
    documentHoldsRecord,
    compileJsonPropertyKey,
    isJsonValue,
    isJsonRootedExpression,
} from "./json-bridge.js";
import {
    compileDataMethodCall,
    declareWalkedReceiver,
    receiverWalks,
    removedIndexGuard,
    type ReceiverWalkMethod,
} from "./data-methods.js";
import {
    callbackTakesReceiver,
    lengthPreservingArrayMethods,
    readOnlyDataMethods,
    resizingArrayMethods,
} from "./receiver-methods.js";
import { isTrsVectorName } from "./assignments.js";
import {
    constObjectLiteral,
    freshConstLocal,
    literalFieldObject,
    mappedElement,
    readOnlyFreshConst,
    returnedArgument,
    yieldsFreshObject,
    yieldsNewArray,
} from "./fresh-records.js";
import {
    isAssignmentOperator,
    expressionHasEffects,
    expressionMayRunCode,
    hasNonNullAssertion,
    isUpdateExpression,
    iteratorMethodCall,
    rootIdentifier,
    argumentAt,
    literalMember,
    outermostWrapper,
    propertyKey,
    unwrapExpression,
    valueConsumer,
    type ValueConsumer,
    wrappedParent,
    isTypeAssertion,
    wrappersUnder,
    writeSites,
    writeSiteOf,
    accessKey,
    isArrayIndex,
    keyIndex,
    patternSlots,
    refuseProtoSetter,
    equalityOperator,
    containsSuspension,
    isSuspensionPoint,
    variableKind,
    objectLiteralMembers,
    type MemberAccess,
    isMemberAccess,
    literalKey,
    localCallback,
    type LocalCallback,
    jsonScalarLiteral,
    notJson,
    plainDataMembers,
    type DataMember,
} from "./syntax.js";
import {
    namespaceMemberName,
    refuseNamespaceMemberWrite,
} from "./namespace-declarations.js";
import { isTemplateStringsArray } from "./tagged-templates.js";
import { symbolProperty } from "./symbol-values.js";
import {
    bigintArrayElementAccess,
    compileBigIntArrayNew,
    isBigIntTyped,
} from "./bigint-values.js";
import { recordAt } from "./record-access.js";
import {
    completeLiteralSelf,
    homeObjectMembers,
    homeReceiver,
    literalSelf,
} from "./home-object-methods.js";
import { integerCounterOf } from "./integer-loops.js";
import { provenVoidAsUndefined, readsErasedVoid } from "./undefined-values.js";
import {
    classPrototypeKeys,
    classMemberTable,
    namesSymbolIterator,
} from "./class-members.js";
import { isPlainJsonRecord } from "./json-record-views.js";

/** The DOM interface of each native platform object value. */
const platformObjectInterfaces: Partial<Record<Value["kind"], string>> = {
    worker: "Worker",
    "message-port": "MessagePort",
    "message-channel": "MessageChannel",
    "offscreen-canvas": "OffscreenCanvas",
};

/** A source a struct local cannot hold in place: JSON, or a native object. */
function outsideStructStorage(value: Value | undefined): boolean {
    return (
        isJsonValue(value) ||
        isOpaqueReference(presentDataType(value?.dataType))
    );
}

/** The value a literal property or shorthand stores; undefined for others. */
function literalMemberValue(
    property: ts.ObjectLiteralElementLike,
): ts.Expression | undefined {
    const [member] = objectLiteralMembers([property]);
    return member?.kind === "property" || member?.kind === "shorthand"
        ? member.value
        : undefined;
}

/**
 * Two member paths from one root, neither extending the other, name
 * different fields of that object; other spellings may denote the same
 * storage.
 */
function disjointMemberPaths(left: string, right: string): boolean {
    const leftFields = cppMemberPath(left);
    const rightFields = cppMemberPath(right);
    if (!leftFields || !rightFields) return false;
    const common = Math.min(leftFields.length, rightFields.length);
    return leftFields
        .slice(0, common)
        .some((field, index) => field !== rightFields[index]);
}

/** Container length extents, isolated by checker and source file. */
const lengthExtentsByChecker = new EmissionWeakMap<
    ts.TypeChecker,
    WeakMap<ts.SourceFile, ReadonlyMap<ts.Symbol, number>>
>();

/**
 * A native owner a binding names -- a local or parameter, a cell's value, or
 * the present value of an optional local -- rather than a temporary.
 */
function namesStableOwner(owner: Value): boolean {
    return (
        owner.sharedStorageCpp !== undefined ||
        owner.stableOwnerCpp !== undefined ||
        cppIdentifierPattern.test(owner.cpp)
    );
}

/**
 * An owner whose element read can miss and say so (`array_has_index`): an
 * Array, a span, a number index, a number tuple, a static table or a typed
 * array.
 */
function guardableElementOwner(
    type: DataType | undefined,
): type is DataType<
    "vector" | "span" | "numberindex" | "tuple" | "table" | TypedArrayKind
> {
    return (
        type?.kind === "vector" ||
        type?.kind === "span" ||
        type?.kind === "numberindex" ||
        type?.kind === "tuple" ||
        type?.kind === "table" ||
        isTypedArrayType(type)
    );
}

/**
 * `left ?? null` (or `?? undefined`): absent, the result is the fallback,
 * so whether the left's slot existed no longer says which absent value it is.
 */
function withFallbackAbsence(left: Value): Value {
    const {
        slotFoundCpp: _slot,
        preserveUncheckedLookup: _unchecked,
        ...selected
    } = left;
    return selected;
}

/**
 * `xs.length = n`. An array whose element type can never be absent may grow:
 * its new slots default, and no read can mistake one for a hole. Any other
 * array grows only ahead of the fill loop that writes every new slot before
 * a read (`filledLengthGrowth`), checked at run time to start no later than
 * the old end; otherwise it keeps the dense-array refusal, and a length of
 * zero only shrinks.
 */
function arrayLengthWrite(
    array: string,
    length: string,
    elementIsAlwaysPresent: boolean,
    fillStart: string | undefined,
): string {
    if (fillStart !== undefined && !elementIsAlwaysPresent)
        return `bbl::js::array_grow_filled(${array}, ${length}, ${fillStart});`;
    const grows = elementIsAlwaysPresent && length !== "0.0";
    return `bbl::js::${grows ? "array_set_length" : "array_truncate"}(${array}, ${length});`;
}

/** Whether `node` is assigned, updated or a loop target; `delete` keeps a length. */
function isWriteTarget(node: ts.Expression): boolean {
    const site = writeSiteOf(node);
    return site !== undefined && site.kind !== "delete";
}

/** The array member a value is the receiver of (`xs.push`), by name. */
function arrayMemberOf(
    checker: ts.TypeChecker,
    value: ts.Expression,
): { readonly access: MemberAccess; readonly name: string } | undefined {
    const parent = value.parent;
    if (!isMemberAccess(parent) || parent.expression !== value)
        return undefined;
    const name = arrayMemberName(checker, parent);
    return name === undefined ? undefined : { access: parent, name };
}

/**
 * How one reference to an array binding can change its length: not at all
 * (`0`), only up to an element count (an element write at a known index),
 * without bound (`Infinity`: a resizing method, a length write, rebinding,
 * a call argument, or reaching an owner the scan does not follow -- a
 * field, an element, a return, an export), or as `alias`, the local whose
 * declaration or assignment it initializes and whose extent it shares.
 */
function referenceLengthExtent(
    checker: ts.TypeChecker,
    reference: ts.Identifier,
): number | { readonly alias: ts.Identifier } {
    if (isWriteTarget(reference)) return Infinity;
    // The value flows through wrappers, selections and the methods that
    // return their receiver to the node that consumes it.
    let value: ts.Expression = reference;
    for (;;) {
        value = outermostWrapper(value, { branches: "objects" });
        const member = arrayMemberOf(checker, value);
        const call = member?.access.parent;
        if (
            member &&
            call &&
            ts.isCallExpression(call) &&
            call.expression === member.access &&
            lengthPreservingArrayMethods.has(member.name)
        ) {
            value = call;
            continue;
        }
        break;
    }
    const parent = value.parent;
    if (ts.isVariableDeclaration(parent) && parent.initializer === value)
        return ts.isIdentifier(parent.name) ? { alias: parent.name } : 0;
    if (
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        parent.right === value
    ) {
        const target = unwrapExpression(parent.left);
        if (ts.isIdentifier(target)) return { alias: target };
        return ts.isArrayLiteralExpression(target) ||
            ts.isObjectLiteralExpression(target)
            ? 0
            : Infinity;
    }
    const member = arrayMemberOf(checker, value);
    if (member) {
        const { access, name: method } = member;
        if (method === "length") return isWriteTarget(access) ? Infinity : 0;
        const call = access.parent;
        if (!ts.isCallExpression(call) || call.expression !== access) return 0;
        return resizingArrayMethods.has(method) ||
            (readOnlyDataMethods.has(method) &&
                callbackTakesReceiver(checker, method, call.arguments[0]))
            ? Infinity
            : 0;
    }
    if (ts.isElementAccessExpression(parent) && parent.expression === value) {
        if (!isWriteTarget(parent)) return 0;
        const index = checker.getTypeAtLocation(parent.argumentExpression);
        return index.isNumberLiteral() &&
            Number.isInteger(index.value) &&
            index.value >= 0
            ? index.value + 1
            : Infinity;
    }
    if (
        ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) &&
            parent.expression === value) ||
        ts.isSpreadElement(parent) ||
        ts.isSpreadAssignment(parent) ||
        ts.isExpressionStatement(parent) ||
        (ts.isTemplateSpan(parent) &&
            !ts.isTaggedTemplateExpression(parent.parent.parent)) ||
        ts.isTypeOfExpression(parent) ||
        ts.isVoidExpression(parent) ||
        (ts.isPrefixUnaryExpression(parent) && !isUpdateExpression(parent)) ||
        ts.isConditionalExpression(parent) ||
        ts.isIfStatement(parent) ||
        ts.isWhileStatement(parent) ||
        ts.isDoStatement(parent) ||
        ts.isSwitchStatement(parent) ||
        ts.isCaseClause(parent) ||
        (ts.isBinaryExpression(parent) &&
            !isAssignmentOperator(parent.operatorToken.kind))
    )
        return 0;
    return Infinity;
}

/**
 * The least length every statement of the entry source keeps each array
 * binding within (`Infinity` once one can resize it without bound),
 * following local aliases: a binding shares the extent of every alias it
 * initializes. Symbols keep unrelated same-named bindings independent.
 */
function lengthExtents(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): ReadonlyMap<ts.Symbol, number> {
    let byFile = lengthExtentsByChecker.get(checker);
    const cached = byFile?.get(file);
    if (cached) return cached;
    const symbols = new CompilerSymbols(checker);
    const extents = new EmissionMap<ts.Symbol, number>();
    const aliasSources = new EmissionMap<ts.Symbol, EmissionSet<ts.Symbol>>();
    const extend = (symbol: ts.Symbol, extent: number): boolean => {
        if ((extents.get(symbol) ?? 0) >= extent) return false;
        extents.set(symbol, extent);
        return true;
    };
    const unbounded = (node: ts.Node): void => {
        if (!ts.isIdentifier(node)) return;
        const symbol = symbols.valueSymbol(node);
        if (symbol) extend(symbol, Infinity);
    };
    forEachAnalysisNode(
        file,
        (node) => {
            if (ts.isCallExpression(node) || ts.isNewExpression(node))
                for (const argument of node.arguments ?? [])
                    forEachAnalysisNode(argument, unbounded);
            // The walk visits only references ({@link isValueReference}).
            if (!ts.isIdentifier(node)) return;
            const symbol = symbols.valueSymbol(node);
            if (!symbol) return;
            const extent = referenceLengthExtent(checker, node);
            if (typeof extent === "number") {
                extend(symbol, extent);
                return;
            }
            const alias = symbols.valueSymbol(extent.alias);
            if (!alias) {
                extend(symbol, Infinity);
                return;
            }
            let sources = aliasSources.get(alias);
            if (!sources)
                aliasSources.set(alias, (sources = new EmissionSet()));
            sources.add(symbol);
        },
        { types: "skip", names: "references" },
    );
    for (let changed = true; changed;) {
        changed = false;
        for (const [alias, sources] of aliasSources) {
            const extent = extents.get(alias);
            if (extent === undefined) continue;
            for (const source of sources)
                if (extend(source, extent)) changed = true;
        }
    }
    byFile ??= new EmissionWeakMap();
    byFile.set(file, extents);
    lengthExtentsByChecker.set(checker, byFile);
    return extents;
}

/**
 * Whether nothing in the entry source can change the length of `name`,
 * which a literal declares with `length` elements: no exported binding,
 * and no reference to it or to a local alias of it that can resize it.
 */
export function isNeverResized(
    checker: ts.TypeChecker,
    name: ts.Identifier,
    length: number,
): boolean {
    const symbol = declaredSymbol(checker, name);
    return (
        symbol !== undefined &&
        new CompilerSymbols(checker).moduleExportReference(name) ===
            undefined &&
        (lengthExtents(checker, name.getSourceFile()).get(symbol) ?? 0) <=
            length
    );
}

interface DataLoweringContext extends Pick<
    LoweringServices,
    | "declarations"
    | "speculating"
    | "objectProperty"
    | "symbols"
    | "optionalChainStop"
    | "moduleNamespaces"
    | "recordProxies"
    | "options"
    | "expectArgumentCount"
    | "sourceFile"
    | "program"
    | "activeThis"
    | "classOf"
    | "admissions"
    | "asyncActivations"
    | "libraryGlobal"
    | "hasStableNativeBinding"
    | "useNativeValue"
    | "emissionMark"
    | "reachesEmissionMark"
    | "registerNativeBinding"
    | "entryStorage"
    | "registerNativeConstBinding"
    | "registerNativeBindingType"
    | "registerNativeTemporary"
    | "nativeBindingCheckpoint"
    | "takeNativeTemporary"
    | "nativeEmission"
    | "checker"
    | "evaluationOrder"
    | "evaluator"
    | "impureReadCount"
    | "bindings"
    | "sharedClosures"
    | "dataTypes"
    | "deferredCapabilities"
    | "classLowerer"
    | "engineObjectProperties"
    | "compileValue"
    | "callbacks"
    | "compileStringLiteral"
    | "emitDiscardedValue"
    | "emitOptionalResourceAssignment"
    | "emitExpressionAsStatement"
    | "compileNumber"
    | "castNumber"
    | "conditions"
    | "cppString"
    | "propertyName"
    | "recordDataAssignmentMetadata"
    | "mutatesWhereCreated"
    | "sceneManifest"
    | "staticLiteralData"
    | "propertyAccess"
    | "resolveStaticExpression"
    | "constantNameValue"
    | "executedModuleConstantElements"
    | "executedModuleConstantMapEntry"
    | "executedInitializerElements"
    | "packagedValueDomain"
    | "unwrap"
    | "unwrapValue"
    | "emit"
    | "probeEmission"
    | "captureEmittedLines"
    | "captureNativeDependencies"
    | "captureEmittedStatements"
    | "emitCapturedStatements"
    | "allocateTemporaryCppName"
    | "increaseIndent"
    | "decreaseIndent"
    | "allocateBlockPrefix"
    | "compileCallbackWithValues"
    | "compileCallbackValueWithValues"
    | "dataLowerer"
    | "thrownValueKinds"
    | "captureManagedClosureLines"
    | "withRecordScopes"
    | "withCallbackScopes"
    | "expectSameEngine"
    | "compilePredicateWithValues"
    | "compileStoredDataFunction"
    | "compileStoredAccessor"
    | "compileSpriteAtlasRecord"
    | "resolveThisField"
    | "resolveRecordMember"
    | "resolveRecordValue"
    | "compileRecordSetter"
    | "compileClassParameterValue"
    | "browserErasure"
    | "knownValueWithoutEvaluation"
    | "enterRuntimeControlFlow"
    | "leaveRuntimeControlFlow"
    | "isInRuntimeControlFlow"
    | "requiresStaticDataIteration"
    | "enterRuntimeIteration"
    | "leaveRuntimeIteration"
    | "recordArrayPush"
    | "knownCollectionCardinality"
    | "recordCollectionKey"
    | "recordCollectionClear"
    | "reachJsData"
    | "reachJson"
    | "reachFeature"
    | "reachJsRandom"
    | "defaultEngine"
    | "requireDefaultEngine"
    | "requireEngine"
    | "storedResourceEngine"
    | "selectResourceOwner"
    | "fail"
    | "refuseWithDemand"
    | "dynamicBindings"
    | "parameterObjects"
    | "storageTakenDuringAttempt"
    | "storageRevision"
> {
    /** Source storages that keep `null` and `undefined` apart. */
    readonly absenceTags: ReadonlySet<ts.Declaration>;
    /** Record properties storing their numeric tuples as growable arrays. */
    readonly tupleArraySlots: ReadonlySet<ts.Declaration>;
}

/**
 * `owned` — the local holds a value it constructed.
 * `copy` — bound from a data path by value; writes are rejected.
 * `escaped` — an owned local that was copied into another data location.
 * `alias` — a const local bound to a data path as a native reference, so
 *   writes reach the container exactly like a JavaScript object binding.
 * `poisoned` — an alias whose container was structurally mutated; any
 *   later use would read through a dangling reference.
 */
type LocalOwnership = "owned" | "copy" | "escaped" | "alias" | "poisoned";

/** What iterating a value yields (`DataLowerer.iteratedElements`). */
type IteratedElements =
    /** A compile-time tuple's own elements. */
    | { readonly lanes: readonly Value[] }
    /** A native range read in order; a numeric tuple's has its lane count. */
    | {
          readonly range: Value;
          readonly element: DataType;
          readonly arity?: number;
      };

/** Where a numeric read-modify-write stores its result. */
type NumericUpdatePlace =
    /** A native number lvalue: C++ `++`/`--`/`op=` apply directly. */
    | { kind: "scalar"; cpp: string; target: Value }
    /** A represented numeric accessor retains its owner through the store. */
    | { kind: "accessor"; slot: string }
    /** A record's accessor (a class or object-literal `get`/`set`): read through the getter, stored through the setter. */
    | {
          kind: "setter";
          operand: ts.PropertyAccessExpression | ts.ElementAccessExpression;
          key: string;
      }
    /** An optional-number slot, absent until written. */
    | {
          kind: "optional";
          target: Value & { dataType: DataType & { kind: "optional" } };
      }
    | EntryUpdatePlace;

/** Two strict absence tests of one plain read, standing for a loose one. */
interface PairedAbsence {
    readonly reference: ts.Expression;
    /** `x != null` rather than `x == null`. */
    readonly present: boolean;
}

interface JsonAssignmentTarget {
    readonly owner: string;
    readonly key: string;
}

/**
 * A place holding a document that an assignment reads and stores back to
 * (compound, logical, `++`/`--`): the read, and the statement storing the
 * next value.
 */
interface JsonPlace {
    readonly read: string;
    store(next: string): string;
}

/** A document's property as such a place. */
function jsonPropertyPlace(target: JsonAssignmentTarget): JsonPlace {
    return {
        read: `${target.owner}.read_property(${target.key})`,
        store: (next) => `${target.owner}.set(${target.key}, ${next});`,
    };
}

/** A Map/Record entry with a number value, absent until set. */
interface EntryUpdatePlace {
    kind: "entry";
    owner: Value;
    dataType: DataType & { kind: "map" };
    keyCpp: string;
}

/**
 * The right side of an assignment used as a value while its store lowers
 * (`DataLowerer.assigned`): pending until a compile evaluates it, evaluating
 * meanwhile, then the binding it was evaluated into.
 */
type AssignedRight = Value | "pending" | "evaluating";

/** The C++ type of a compound assignment's old or stored value. */
function compoundTemporaryType(kind: "number" | "string"): string {
    return kind === "number" ? "const double" : "const auto";
}

/** The new value of `++`/`--` from the old one, already ToNumeric. */
function updateStepCpp(
    expression: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    previous: string,
): string {
    return `${previous} ${expression.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-"} 1.0`;
}

/**
 * Lowers the plain-data subset: struct paths, dynamic arrays, static tables,
 * enum tags, JavaScript Math, and typed literals. Aliasing follows the
 * documented value-copy contract: locals bound from data paths are copies and
 * reject writes; owned locals reject writes after escaping by copy.
 */
/** Whether an expression's wrappers include a type assertion. */
function assertsType(expression: ts.Expression): boolean {
    return wrappersUnder(expression).some(isTypeAssertion);
}

/**
 * The element facts a view of `value`'s array shares with it: the snapshot
 * and its owner, which a write through any view withdraws.
 */
function elementFacts(
    value: Value,
): Pick<
    Value,
    "staticElements" | "staticElementsOwner" | "runtimeElementTemplate"
> {
    const facts = value.staticElementsOwner ?? value;
    return {
        ...(facts.staticElements
            ? {
                  staticElements: facts.staticElements,
                  staticElementsOwner: facts,
              }
            : {}),
        ...(facts.runtimeElementTemplate
            ? { runtimeElementTemplate: facts.runtimeElementTemplate }
            : {}),
    };
}

/**
 * The index of a union's one record member: a record read of a union
 * holding one record type is that member's, and a value holding another
 * member throws where it is selected.
 */
function soleRecordMember(
    type: DataType<"union">,
): { index: number; member: DataType<"struct"> } | undefined {
    const records = type.members.flatMap((member, index) =>
        member.kind === "struct" ? [{ index, member }] : [],
    );
    return records.length === 1 ? records[0] : undefined;
}

/** An array element a parsed array's element is stored as, as scalar sinks store it. */
function storesDocumentScalars(element: DataType): boolean {
    const stored = element.kind === "optional" ? element.inner : element;
    return ["number", "string", "boolean", "enum"].includes(stored.kind);
}

/** A `const` table's object literal and the named data members it stores. */
interface ConstTable {
    readonly literal: ts.ObjectLiteralExpression;
    readonly members: readonly DataMember[];
}

export class DataLowerer {
    private readonly indexedStrings = new EmissionMap<
        string,
        { name?: string; declaration: ts.Node }
    >();

    /** Index only unchanged owned parameters, within their declaring function. */
    public captureStringIndexes(
        parameters: readonly { cpp: string; declaration: ts.Node }[],
        body: () => string[],
    ): string[] {
        for (const parameter of parameters)
            this.indexedStrings.set(parameter.cpp, {
                declaration: parameter.declaration,
            });
        try {
            const lines = body();
            return [
                ...parameters.flatMap((parameter) => {
                    const index = this.indexedStrings.get(parameter.cpp)!;
                    return index.name
                        ? [
                              `bbl::js::StringIndex ${index.name}(${parameter.cpp});`,
                          ]
                        : [];
                }),
                ...lines,
            ];
        } finally {
            for (const parameter of parameters) {
                this.indexedStrings.delete(parameter.cpp);
            }
        }
    }

    public stringIndexReceiver(value: Value, site: ts.Node): string {
        const index = this.indexedStrings.get(value.cpp);
        if (!index) return value.cpp;
        const owner = ts.findAncestor(site, ts.isFunctionLike);
        // Nested closures retain their normal string storage and capture protocol.
        if (owner !== index.declaration) return value.cpp;
        const name =
            index.name ?? this.context.allocateTemporaryCppName("string_units");
        if (!index.name) this.indexedStrings.set(value.cpp, { ...index, name });
        return name;
    }
    private readonly evaluatedLiteralKeys = new EmissionWeakMap<
        ts.ObjectLiteralExpression,
        string[]
    >();
    private readonly ownership = new BranchState<LocalOwnership>();
    /**
     * @unjournaled `literalDataHolderDemand` answers, by literal member, with
     * the storage revision each was probed at: the probe rolls back, and
     * the same storage meets the same demand.
     */
    private readonly literalHolderDemands = new WeakMap<
        ts.Expression,
        {
            readonly revision: number;
            readonly demand: DynamicBindingStorageRequired | undefined;
        }
    >();

    public constructor(public readonly context: DataLoweringContext) {}

    /**
     * `if (a[i++] = v)`, `x = (o.p = v)`, `a.x = b.x = v`: an assignment
     * used as a value evaluates its target and its right side once and
     * yields the right side as stored, never the target read back, which a
     * setter (a class's, an engine property's) may normalize. A plain number
     * or boolean slot stores in place and yields the stored scalar; any
     * other target stores through its statement, which binds the right
     * side where it first consumes it, converted for that consumer
     * (`assigned`), and the assignment yields that binding. Dynamic member
     * compound assignments return their new primitive. Other compound targets
     * and browser-only assignments remain with their respective lowerers.
     */
    public compileAssignmentValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        const deferred =
            this.context.deferredCapabilities.assignment(expression);
        if (deferred) return deferred;
        const platform = compileWebPlatformAssignment(this, expression);
        if (platform) return platform;
        if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
            const operator = ASSIGNMENT_OPERATORS.get(
                expression.operatorToken.kind,
            );
            if (!operator) return undefined;
            const left = this.context.unwrap(expression.left);
            return this.withStoreKeysHeld(expression, () => {
                const place = this.jsonPlace(left);
                return place
                    ? this.emitJsonCompoundAssignment(
                          expression,
                          place,
                          operator,
                      )
                    : this.compileCompoundStoreValue(expression, left);
            });
        }
        return this.withStoreKeysHeld(expression, () =>
            this.compileStoredAssignmentValue(expression),
        );
    }

    /**
     * Lowers the member store `expression` with the keys of its target read
     * first, as JavaScript reads them: each computed key of the target's
     * access chain (`a[i++] = i`, `rows[k].x = f()`) that the right side
     * could change or observe -- or that changes what the right side reads
     * -- is held in a temporary every compile entry point reads back
     * (`assigned`). A native store evaluates its right operand first and the
     * right side's statements run before the store, so either would
     * otherwise overtake the key. A key an enclosing store already holds
     * stays held.
     */
    public withStoreKeysHeld<T>(
        expression: ts.BinaryExpression,
        lower: () => T,
    ): T {
        const target = this.context.unwrap(expression.left);
        if (
            expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken &&
            ASSIGNMENT_OPERATORS.has(expression.operatorToken.kind) &&
            (ts.isPropertyAccessExpression(target) ||
                ts.isElementAccessExpression(target)) &&
            !this.context.browserErasure.isBrowserOnlyExpression(target)
        ) {
            if (this.jsonAssignmentTargets.has(target)) return lower();
            const prepared = this.jsonAssignmentTarget(target);
            if (prepared) {
                this.jsonAssignmentTargets.set(target, prepared);
                try {
                    return lower();
                } finally {
                    this.jsonAssignmentTargets.delete(target);
                }
            }
        }
        const keys: ts.Expression[] = [];
        for (
            let target = this.context.unwrap(expression.left);
            ts.isPropertyAccessExpression(target) ||
            ts.isElementAccessExpression(target);
            target = this.context.unwrap(target.expression)
        )
            if (ts.isElementAccessExpression(target))
                keys.unshift(target.argumentExpression);
        if (
            keys.length === 0 ||
            this.context.browserErasure.isBrowserOnlyExpression(expression.left)
        )
            return lower();
        const pins = this.context.evaluationOrder.operandsToPin([
            ...keys,
            expression.right,
        ]);
        // A compound store reads its target before writing it, so a key
        // with effects runs once for both.
        const compound =
            expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken;
        const held: ts.Expression[] = [];
        try {
            keys.forEach((key, index) => {
                const node = this.context.unwrap(key);
                if (
                    !(pins[index] || (compound && expressionHasEffects(key))) ||
                    this.assignedRights.has(node)
                )
                    return;
                this.assignedRights.set(
                    node,
                    pinOperand(
                        this.context,
                        this.context.compileValue(key),
                        key,
                        "store_key",
                    ),
                );
                held.push(node);
            });
            return lower();
        } finally {
            for (const node of held) this.assignedRights.delete(node);
        }
    }

    /** Whether evaluating a store's target runs code beyond its held keys. */
    private storeTargetRunsCode(target: ts.Expression): boolean {
        return someAnalysisNode(
            target,
            (node) =>
                ts.isCallExpression(node) ||
                ts.isNewExpression(node) ||
                isSuspensionPoint(node) ||
                writeSites(node).length > 0,
            {
                skip: (node) =>
                    ts.isExpression(node) && this.assignedRights.has(node),
            },
        );
    }

    /** `compileAssignmentValue` once its target's keys are read. */
    private compileStoredAssignmentValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        const left = this.context.unwrap(expression.left);
        const inPlace =
            ts.isPropertyAccessExpression(left) ||
            ts.isElementAccessExpression(left)
                ? this.scalarMemberAssignmentValue(expression, left)
                : ts.isIdentifier(left)
                  ? this.localAssignmentValue(expression, left)
                  : undefined;
        if (inPlace) return inPlace;
        if (this.context.browserErasure.isBrowserOnlyExpression(expression))
            return undefined;
        const right = this.context.unwrap(expression.right);
        this.assignedRights.set(right, "pending");
        let stored: AssignedRight | undefined;
        try {
            this.context.emitExpressionAsStatement(expression);
            stored = this.assignedRights.get(right);
        } finally {
            this.assignedRights.delete(right);
        }
        const rightType = this.context.checker.getTypeAtLocation(right);
        if (typeof stored === "object")
            return this.narrowOptional(
                stored,
                expression,
                this.context.checker.getNonNullableType(rightType) ===
                    rightType,
            );
        // A store evaluating no right side at run time (a compile-time
        // record's wiring, an erased browser write) leaves it in its
        // target, which reads it back unless reading would run code again.
        if (expressionHasEffects(left))
            this.context.fail(
                left,
                "This store evaluates its right side at generation; used as a value, its target, which runs code, would run again.",
            );
        return this.context.compileValue(expression.left);
    }

    /**
     * `compileAssignmentValue` for `target op= right` outside a dynamic
     * object: the store lowers as a statement and binds the number it
     * stores (`emitCompoundStore`), which is the assignment's value.
     */
    private compileCompoundStoreValue(
        expression: ts.BinaryExpression,
        left: ts.Expression,
    ): Value | undefined {
        if (this.context.browserErasure.isBrowserOnlyExpression(expression))
            return undefined;
        this.compoundValues.set(left, "pending");
        let stored: Value | "pending" | undefined;
        try {
            this.context.emitExpressionAsStatement(expression);
            stored = this.compoundValues.get(left);
        } finally {
            this.compoundValues.delete(left);
        }
        if (stored === undefined || stored === "pending")
            this.context.fail(
                expression,
                "This compound assignment target has no represented expression value.",
            );
        return stored;
    }

    /**
     * Each compound assignment used as a value whose store is lowering, by
     * its unwrapped target: "pending" until its store binds the value it
     * stores.
     */
    private readonly compoundValues = new EmissionMap<
        ts.Expression,
        Value | "pending"
    >();

    /**
     * `left op= right` over the numeric `place` whose old value `previous`
     * holds (`compoundPlace`): the number the one compound rule spells,
     * stored through `store`, or C++'s own `op=` where it means JavaScript's
     * and the place is read in place (`inPlace`: no conversion on store).
     */
    public emitNumericCompound(
        left: ts.Expression,
        right: ts.Expression,
        operator: string,
        place: string,
        previous: string,
        store: (value: string) => string,
        inPlace = true,
    ): void {
        const rightCpp = this.context.compileNumber(right, "double");
        const value = compoundAssignmentValue(
            operator,
            previous,
            rightCpp,
            staticNumberValue(this.context, right),
        );
        if (value.jsData) this.context.reachJsData();
        this.emitCompoundStore(
            left,
            value.cpp,
            store,
            value.native && inPlace && previous === place
                ? `${place} ${operator} ${rightCpp};`
                : undefined,
        );
    }

    /**
     * Stores the `kind` value `compound` computes for the compound
     * assignment to `left` through `store`, or as `native` (C++'s own `op=`
     * or an in-place append) when given. An assignment used as a value binds
     * the value first: that binding is its value (`compileCompoundStoreValue`).
     */
    public emitCompoundStore(
        left: ts.Expression,
        compound: string,
        store: (value: string) => string,
        native?: string,
        kind: "number" | "string" = "number",
    ): void {
        const target = this.context.unwrap(left);
        if (this.compoundValues.get(target) !== "pending") {
            this.context.emit({
                kind: "expression",
                code: native ?? store(compound),
            });
            return;
        }
        const next = this.context.allocateTemporaryCppName("compound_next");
        this.context.emit({
            kind: "declaration",
            type: compoundTemporaryType(kind),
            name: next,
            initializer: compound,
        });
        this.context.emit({ kind: "expression", code: store(next) });
        this.compoundValues.set(target, this.leafValue(next, { kind }));
    }

    /**
     * `target += right` into the string `place`: appended in place, or,
     * when the right side may write the target, onto its old value; the
     * value appended is returned. The
     * operand is spelled as a concatenation part (a chain of known parts is
     * one literal, a number its JavaScript spelling) and the runtime's
     * concatenation joins a surrogate pair split across the two strings,
     * which a native `+=` would not.
     */
    /**
     * `left += right` on a string place, or on an optional string lane
     * (`optional`), whose old value reads as JavaScript's ToString reads it:
     * an absent one as "undefined" or "null". A place that is a read, such
     * as an accessor slot's `get()`, stores through `store`.
     */
    public emitStringCompound(
        expression: ts.BinaryExpression,
        place: string,
        optional?: DataType<"optional">,
        store?: (value: string) => string,
    ): Value {
        const target = this.compoundPlace(
            expression.left,
            expression.right,
            place,
            optional !== undefined || store !== undefined,
            "string",
        );
        const appended = this.context.compileValue(expression.right);
        const part = stringConcatPart(this.context, appended, expression.right);
        const previous = optional
            ? stringConcatPart(
                  this.context,
                  this.leafValue(target.previous, optional),
                  expression.left,
              )
            : target.previous;
        this.context.reachJsData();
        this.emitCompoundStore(
            expression.left,
            `bbl::js::concat(${previous}, ${part})`,
            store ?? ((value) => `${target.place} = ${value};`),
            !optional && !store && target.previous === target.place
                ? `bbl::js::concat_append(${target.place}, ${part});`
                : undefined,
            "string",
        );
        return appended;
    }

    /**
     * The place `left op= right` stores and the old value it combines, from
     * the target's C++ `place`: the old value is held in a temporary when
     * the right side may write the target, since JavaScript reads it first
     * (`force` holds it regardless), and a target that runs code is then
     * bound once for both its read and its store.
     */
    public compoundPlace(
        left: ts.Expression,
        right: ts.Expression,
        place: string,
        force = false,
        kind: "number" | "string" = "number",
    ): { place: string; previous: string } {
        if (
            !force &&
            !this.context.evaluationOrder.operandsToPin([left, right])[0]
        )
            return { place, previous: place };
        let held = place;
        if (this.storeTargetRunsCode(left)) {
            held = this.context.allocateTemporaryCppName("compound_slot");
            this.context.emit({
                kind: "declaration",
                type: "auto&&",
                name: held,
                initializer: place,
            });
        }
        const previous =
            this.context.allocateTemporaryCppName("compound_previous");
        this.context.emit({
            kind: "declaration",
            type: compoundTemporaryType(kind),
            name: previous,
            initializer: held,
        });
        return { place: held, previous };
    }

    /**
     * The right side of each assignment used as a value whose store is
     * lowering, and each store key held ahead of its right side
     * (`withStoreKeysHeld`), by its unwrapped expression. The compile entry
     * points (`compileValue`, `compileNumber`, `compileBoolean`,
     * `compileCondition`, `compileForSink`) answer it through `assigned`.
     */
    private readonly assignedRights = new EmissionMap<
        ts.Expression,
        AssignedRight
    >();

    /**
     * `expression` as one consumer compiles it while it is the right side of
     * an assignment used as a value (`compileAssignmentValue`): the first
     * consumer evaluates it once, `compile`, into the binding `bind` makes;
     * every consumer reads that binding through `fromValue`. Undefined for
     * any other expression, which its consumer compiles as usual.
     */
    private assigned<T>(
        expression: ts.Expression,
        compile: () => T,
        bind: (compiled: T) => Value,
        fromValue: (value: Value) => T,
    ): T | undefined {
        const key = this.context.unwrap(expression);
        let state = this.assignedRights.get(key);
        if (state === undefined || state === "evaluating") return undefined;
        if (state === "pending") {
            this.assignedRights.set(key, "evaluating");
            let compiled: T;
            try {
                compiled = compile();
            } finally {
                this.assignedRights.set(key, "pending");
            }
            state = bind(compiled);
            this.assignedRights.set(key, state);
        }
        this.context.useNativeValue(state);
        return fromValue(state);
    }

    /** `compileValue` of an assigned right side (`assigned`), held once. */
    public assignedValue(expression: ts.Expression): Value | undefined {
        if (this.assignedRights.size === 0) return undefined;
        return this.assigned(
            expression,
            () => this.context.compileValue(expression),
            // A callback is a generation-time closure: reading it twice
            // evaluates nothing.
            (value) =>
                value.kind === "callback"
                    ? value
                    : pinOperand(this.context, value, expression, "assigned"),
            (value) => value,
        );
    }

    /** `compileNumber` of an assigned right side (`assigned`). */
    public assignedNumber(
        expression: ts.Expression,
        precision: "float" | "double",
    ): string | undefined {
        if (this.assignedRights.size === 0) return undefined;
        return this.assigned(
            expression,
            () => this.context.compileNumber(expression, "double"),
            (cpp) => this.bindAssigned(cpp, { kind: "number" }),
            (value) => this.context.castNumber(value, precision),
        );
    }

    /** `compileCondition` and `compileBoolean` of an assigned right side (`assigned`). */
    public assignedCondition(
        expression: ts.Expression,
        compile: () => string,
    ): string | undefined {
        if (this.assignedRights.size === 0) return undefined;
        return this.assigned(
            expression,
            compile,
            (cpp) => this.bindAssigned(cpp, { kind: "boolean" }),
            (value) =>
                this.truthinessCondition(value) ??
                this.context.fail(
                    expression,
                    "Assigned value has no represented truthiness.",
                ),
        );
    }

    /** A bound right side, declared once where its store first consumes it. */
    private bindAssigned(initializer: string, dataType: DataType): Value {
        const name = this.context.allocateTemporaryCppName("assigned");
        const value = this.leafValue(initializer, dataType);
        const scalar = ["number", "boolean", "string", "enum"].includes(
            dataType.kind,
        );
        const snapshot =
            (!scalar || dataType.kind === "string") &&
            readsNativeStorage(value);
        if (snapshot) this.context.reachJsData();
        this.context.emit({
            kind: "declaration",
            type: scalar
                ? `const ${this.context.dataTypes.cppType(dataType)}`
                : "auto",
            name,
            initializer: snapshot ? snapshotReadCpp(value) : initializer,
            attributes: "[[maybe_unused]] ",
        });
        return {
            ...this.leafValue(name, dataType),
            nativeBinding: true,
            nativeCaptures: [
                scalar
                    ? this.context.registerNativeConstBinding(name)
                    : this.context.registerNativeBinding(name),
            ],
        };
    }

    /** Whether `expression` is the right side of an assignment used as a value. */
    private isAssignedRight(expression: ts.Expression): boolean {
        return this.assignedRights.has(this.context.unwrap(expression));
    }

    /** Whether `expression` reads back a store key held ahead of its right side. */
    public isHeldStoreKey(expression: ts.Expression): boolean {
        return this.isAssignedRight(expression);
    }

    /** A plain number or boolean slot (no setter, no typed-array store). */
    private scalarMemberAssignmentValue(
        expression: ts.BinaryExpression,
        left: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): Value | undefined {
        const ownerType = this.context.checker.getTypeAtLocation(
            left.expression,
        );
        const property = ts.isPropertyAccessExpression(left)
            ? declaredSymbol(this.context.checker, left.name)
            : undefined;
        const accessor =
            resolvedSymbol(this.context.checker, left)?.declarations?.some(
                (declaration) =>
                    ts.isGetAccessorDeclaration(declaration) ||
                    ts.isSetAccessorDeclaration(declaration),
            ) ||
            (property
                ? this.context.dataTypes.isAccessorProperty(property, ownerType)
                : ts.isElementAccessExpression(left) &&
                  this.context.dataTypes.isAccessorRecordType(ownerType));
        if (accessor) return undefined;
        const scalar = (path: Value | undefined): boolean =>
            (path?.kind === "number" || path?.kind === "boolean") &&
            !path.dataStore;
        const target = this.context.probeEmission(
            () => this.compileDataPath(left, "write"),
            scalar,
        );
        if (!target || !scalar(target)) return undefined;
        // The store withdraws generation snapshots of the field's owner, as
        // a statement store does.
        const root = rootIdentifier(left, (node) => this.context.unwrap(node));
        const owner = root && this.context.bindings.lookupOptional(root);
        if (owner) this.context.bindings.invalidateRecordProperties(owner);
        else this.invalidateRecordFieldSnapshot(left);
        return target.kind === "number"
            ? {
                  kind: "number",
                  cpp: `(${target.cpp} = ${this.context.compileNumber(expression.right, "double")})`,
                  dataType: { kind: "number" },
              }
            : {
                  kind: "boolean",
                  cpp: `(${target.cpp} = ${this.context.conditions.compileCondition(expression.right)})`,
                  dataType: { kind: "boolean" },
                  impure: true,
              };
    }

    /** `x = (y = v)` for a number, boolean, function or optional local. */
    private localAssignmentValue(
        expression: ts.BinaryExpression,
        left: ts.Identifier,
    ): Value | undefined {
        const scalar = this.context.bindings.lookupOptional(left);
        if (scalar?.kind === "number") {
            return {
                kind: "number",
                cpp: `(${scalar.cpp} = ${this.context.compileNumber(expression.right, "double")})`,
                dataType: { kind: "number" },
                impure: true,
            };
        }
        if (scalar?.kind === "boolean") {
            return {
                kind: "boolean",
                cpp: `(${scalar.cpp} = ${this.context.conditions.compileCondition(expression.right)})`,
                dataType: { kind: "boolean" },
                impure: true,
            };
        }
        const target = this.compileDataPath(expression.left, "read");
        if (target?.kind !== "data" || !target.dataType) {
            return undefined;
        }
        if (target.dataType.kind === "function") {
            const value = this.compileForSink(
                expression.right,
                target.dataType,
            );
            return this.leafValue(
                `(${target.cpp} = ${value})`,
                target.dataType,
            );
        }
        const assignable =
            target.dataType.kind === "optional" &&
            (isTypedArrayType(target.dataType.inner) ||
                ["number", "vector", "map", "set"].includes(
                    target.dataType.inner.kind,
                ));
        if (!assignable) return undefined;
        const value = this.compileForSink(expression.right, target.dataType);
        // `x = null` is `null` whatever slot took it: a chain (`a = b =
        // null`) stores the literal again, never `b`'s storage.
        if (isNullishLiteral(this.context.checker, expression.right)) {
            this.context.emit({
                kind: "expression",
                code: `${target.cpp} = ${value};`,
            });
            return this.context.compileValue(expression.right);
        }
        return this.narrowOptional(
            this.leafValue(`(${target.cpp} = ${value})`, target.dataType),
            expression,
            this.context.checker.getNonNullableType(
                this.context.checker.getTypeAtLocation(expression.right),
            ) === this.context.checker.getTypeAtLocation(expression.right),
        );
    }

    /** Resolving functions share promise state even when a callback retains them. */
    public compilePromiseSettlement(
        callback: Value,
        values: readonly Value[],
        node: ts.Node,
    ): Value {
        this.context.useNativeValue(callback);
        const settlement = callback.nativePromiseSettlement;
        if (!settlement)
            this.context.fail(
                node,
                "Expected an owned promise resolving function.",
            );
        const value = values[0] ?? { kind: "void", cpp: "" };
        let cpp: string;
        if (settlement.mode === "reject") {
            // A rejection carries what a throw would.
            const exception = thrownException(this.context, value, node, {
                node,
                message:
                    "Promise rejection requires a represented Error or string reason.",
            });
            cpp = `${callback.cpp}.reject(${exceptionPointer(exception)})`;
        } else if (value.kind === "promise") {
            if (value.promiseType !== settlement.type)
                this.context.fail(
                    node,
                    "Promise resolver adoption requires matching represented result types.",
                );
            cpp = `${callback.cpp}.resolve(${value.cpp})`;
        } else {
            const result = settlement.result;
            let argument: string;
            if (result?.kind === "void") {
                if (value.kind !== "void" && value.kind !== "json-null")
                    this.context.fail(
                        node,
                        "A void promise resolver requires undefined or a void promise.",
                    );
                this.context.emitDiscardedValue(value);
                argument = "bbl::js::PromiseVoid{}";
            } else {
                if (!result?.dataType)
                    this.context.fail(
                        node,
                        "Promise resolver requires an owned result type.",
                    );
                // A resolving function called with no argument resolves
                // with undefined.
                argument = this.compileKnownValueForSink(
                    values[0] ?? undefinedValue(),
                    result.dataType,
                    node,
                );
            }
            cpp = `${callback.cpp}.resolve(${argument})`;
        }
        return { kind: "void", cpp };
    }

    /** Invoke an already evaluated callback with the values supplied by an API. */
    public compileFunctionValueCall(
        callback: Value,
        values: readonly Value[],
        node: ts.Node,
    ): Value {
        let type = callback.dataType;
        if (type?.kind !== "function")
            this.context.fail(
                node,
                "Callback requires a native function signature.",
            );
        let callable = callback.cpp;
        if (type.generic) {
            // The values select the concrete signature a source call would.
            const field = this.context.dataTypes.genericFunctionValueCall(
                type.generic,
                values.map((value) =>
                    this.context.dataTypes.suppliedValueType(value, node),
                ),
                node,
            );
            callable = `(${callable}).select(&bblscene::${type.generic}Data::${field.name})`;
            type = field.type;
        }
        this.context.useNativeValue(callback);
        const argumentsCpp = this.functionValueArguments(type, values, node);
        const cpp = `${callable}(${argumentsCpp.join(", ")})`;
        return type.result
            ? { ...this.storedCallResult(cpp, type.result), impure: true }
            : { kind: "void", cpp };
    }

    private functionValueArguments(
        type: DataType<"function">,
        values: readonly Value[],
        node: ts.Node,
    ): string[] {
        const erased = new Set(type.erasedParameters ?? []);
        if (
            type.restParameter === undefined &&
            values.length > type.parameters.length + erased.size
        )
            this.noteArgumentsPastSignature(type, "passes", node);
        const argumentsCpp: string[] = [];
        let runtimeIndex = 0;
        for (
            let sourceIndex = 0;
            runtimeIndex < type.parameters.length;
            sourceIndex++
        ) {
            if (erased.has(sourceIndex)) continue;
            const rest = runtimeIndex === type.restParameter;
            const parameter = type.parameters[runtimeIndex++]!;
            if (rest) {
                if (parameter.kind !== "vector")
                    this.context.fail(
                        node,
                        "A stored rest parameter requires an owned array.",
                    );
                argumentsCpp.push(
                    `${this.context.dataTypes.cppType(parameter)}{${values
                        .slice(sourceIndex)
                        .map((value) =>
                            this.compileKnownValueForSink(
                                value,
                                parameter.element,
                                node,
                            ),
                        )
                        .join(", ")}}`,
                );
                break;
            }
            const value = values[sourceIndex];
            if (
                !value &&
                parameter.kind !== "optional" &&
                !type.optionalParameters?.includes(runtimeIndex - 1)
            )
                this.context.fail(
                    node,
                    "Callback requires more arguments than the operation supplies.",
                );
            argumentsCpp.push(
                value
                    ? this.compileKnownValueForSink(value, parameter, node)
                    : this.context.dataTypes.absentValue(parameter),
            );
        }
        return argumentsCpp;
    }

    /** Apply snapshots its array after the callee and thisArg have been evaluated. */
    private appliedFunctionArguments(
        call: ts.CallExpression,
        type: DataType<"function">,
    ): string[] {
        this.context.expectArgumentCount(call, 0, 2);
        if (call.arguments[0])
            this.context.emitDiscardedValue(
                this.context.compileValue(call.arguments[0]),
            );
        const argument = call.arguments[1];
        if (!argument) return this.functionValueArguments(type, [], call);
        const value = this.context.compileValue(argument);
        if (value.kind === "json-null") {
            this.context.emitDiscardedValue(value);
            return this.functionValueArguments(type, [], call);
        }
        if (value.kind === "tuple")
            return this.functionValueArguments(
                type,
                (value.tupleElements ?? []).map((lane) =>
                    pinOperand(this.context, lane, argument, "apply_argument"),
                ),
                call,
            );
        const storage = value.dataType ?? this.dataTypeAt(argument);
        if (
            storage?.kind !== "tuple" &&
            storage?.kind !== "product" &&
            storage?.kind !== "vector"
        )
            this.context.fail(
                argument,
                "Function.apply requires an owned tuple or array argument list.",
            );
        const source = this.context.allocateTemporaryCppName("apply_arguments");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: source,
            initializer: this.compileKnownValueForSink(
                value,
                storage,
                argument,
            ),
        });
        const owner = this.leafValue(source, storage);
        if (storage.kind === "vector") {
            if (type.erasedParameters?.length)
                this.context.fail(
                    argument,
                    "Function.apply with an array requires represented parameter lanes.",
                );
            return this.arrayLaneArguments(
                type,
                0,
                owner,
                storage,
                argument,
                call,
                "Function.apply",
            );
        }
        const count =
            storage.kind === "tuple" ? storage.arity : storage.elements.length;
        return this.functionValueArguments(
            type,
            Array.from({ length: count }, (_, index) =>
                this.fixedTupleElement(owner, index, argument)!,
            ),
            call,
        );
    }

    /**
     * The parameters from `first` on, read from an owned array of argument
     * lanes (an `apply` list, a call's trailing array spread): lane zero
     * is parameter `first`, a lane past the array's end is an omitted
     * argument, a rest parameter takes the remaining lanes and lanes past
     * the parameters are passed and ignored.
     */
    private arrayLaneArguments(
        type: DataType<"function">,
        first: number,
        owner: Value,
        storage: DataType<"vector">,
        argument: ts.Expression,
        call: ts.Node,
        label: string,
    ): string[] {
        if (
            type.restParameter === undefined &&
            first + this.maximumTupleLength(argument) > type.parameters.length
        )
            this.noteArgumentsPastSignature(type, "passes", call);
        return type.parameters.slice(first).map((parameter, offset) => {
            const index = first + offset;
            if (index === type.restParameter)
                return this.compileKnownValueForSink(
                    this.arrayRestValue(owner, offset, argument),
                    parameter,
                    argument,
                );
            const optional =
                parameter.kind === "optional" ||
                type.optionalParameters?.includes(index);
            if (!optional)
                this.context.emit(
                    `if (${owner.cpp}.size() <= ${offset}) throw std::runtime_error("${label} is missing a required represented argument.");`,
                );
            const selected = optional
                ? this.guardableElementRead(
                      owner,
                      ts.factory.createElementAccessExpression(
                          argument,
                          ts.factory.createNumericLiteral(offset),
                      ),
                  )
                : this.leafValue(`${owner.cpp}[${offset}]`, storage.element);
            if (!selected)
                this.context.fail(
                    argument,
                    `${label} requires a represented optional array lane.`,
                );
            return this.compileKnownValueForSink(selected, parameter, argument);
        });
    }

    /** How many lanes the array `expression` can hold: a fixed tuple's own. */
    private maximumTupleLength(expression: ts.Expression): number {
        return (
            boundedTupleElements(
                this.context.checker,
                this.context.checker.getTypeAtLocation(expression),
            )?.length ?? Number.POSITIVE_INFINITY
        );
    }

    /** Arguments for a stored std::function, including omitted TS optionals. */
    public compileFunctionArguments(
        call: ts.CallExpression,
        functionType: DataType & { kind: "function" },
        label = "Stored function",
        argumentOffset: number | "apply" = 0,
    ): string[] {
        if (argumentOffset === "apply")
            return this.appliedFunctionArguments(call, functionType);
        for (const argument of call.arguments.slice(0, argumentOffset))
            this.context.emitDiscardedValue(
                this.context.compileValue(argument),
            );
        const arguments_ = call.arguments.slice(argumentOffset);
        const ordered = this.context.evaluationOrder.operandsToPin(arguments_);
        const erased = new EmissionSet(functionType.erasedParameters ?? []);
        const sourceParameterCount =
            functionType.parameters.length + erased.size;
        // `f(a, ...lanes)` with lanes an array (a tuple with optional
        // lanes): the leading arguments in order, then the array's lanes.
        const tail = arguments_.at(-1);
        const tailStorage =
            tail &&
            ts.isSpreadElement(tail) &&
            functionType.restParameter === undefined &&
            erased.size === 0 &&
            !arguments_.slice(0, -1).some(ts.isSpreadElement)
                ? this.dataTypeAt(tail.expression)
                : undefined;
        if (
            tail &&
            ts.isSpreadElement(tail) &&
            tailStorage?.kind === "vector"
        ) {
            const leading = arguments_.slice(0, -1);
            if (leading.length > functionType.parameters.length)
                this.context.fail(
                    tail,
                    `${label} spread lanes past its parameters require a numeric tuple.`,
                );
            const argumentsCpp = leading.map((argument, index) => {
                const boundary = this.context.nativeBindingCheckpoint();
                const value = this.compileForSink(
                    argument,
                    functionType.parameters[index]!,
                );
                const name =
                    this.context.allocateTemporaryCppName("call_argument");
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name,
                    initializer: this.context.takeNativeTemporary(
                        value,
                        boundary,
                    ),
                });
                return name;
            });
            const lanes =
                this.context.allocateTemporaryCppName("spread_arguments");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: lanes,
                initializer: this.compileForSink(tail.expression, tailStorage),
            });
            return [
                ...argumentsCpp,
                ...this.arrayLaneArguments(
                    functionType,
                    leading.length,
                    this.leafValue(lanes, tailStorage),
                    tailStorage,
                    tail.expression,
                    call,
                    label,
                ),
            ];
        }
        // `f(...lanes)` against fixed parameters: every argument in order,
        // each numeric tuple spread expanded into its lanes.
        const spreadSlots =
            functionType.restParameter === undefined &&
            erased.size === 0 &&
            arguments_.some(ts.isSpreadElement)
                ? this.spreadArgumentValues(arguments_, label)
                : undefined;
        // JavaScript evaluates arguments past the parameters, in order, and
        // the function ignores them: the signature's values read none. A
        // spread's lanes were each read once already.
        if (
            functionType.restParameter === undefined &&
            (spreadSlots ?? arguments_).length > sourceParameterCount
        )
            this.noteArgumentsPastSignature(functionType, "passes", call);
        const extraArguments =
            functionType.restParameter === undefined && !spreadSlots
                ? arguments_.slice(sourceParameterCount)
                : [];
        const argumentsCpp: string[] = [];
        let runtimeIndex = 0;
        for (
            let sourceIndex = 0;
            sourceIndex < sourceParameterCount;
            sourceIndex += 1
        ) {
            const slot = spreadSlots?.[sourceIndex];
            if (slot) {
                argumentsCpp.push(
                    this.compileKnownValueForSink(
                        slot.value,
                        functionType.parameters[runtimeIndex++]!,
                        slot.node,
                    ),
                );
                continue;
            }
            const argument = spreadSlots ? undefined : arguments_[sourceIndex];
            if (erased.has(sourceIndex)) {
                if (argument) {
                    const argumentType =
                        this.context.checker.getTypeAtLocation(argument);
                    const unwrapped = this.context.unwrap(argument);
                    if (!(
                        ts.isIdentifier(unwrapped) &&
                        (erasedParameterType(argumentType) ||
                            isGlobalUndefined(this.context.checker, unwrapped))
                    )) {
                        this.context.fail(
                            argument,
                            `${label} void/never payload must be an erased undefined or never value.`,
                        );
                    }
                }
                continue;
            }
            const rest = runtimeIndex === functionType.restParameter;
            const parameter = functionType.parameters[runtimeIndex++]!;
            if (rest) {
                if (parameter.kind !== "vector")
                    this.context.fail(
                        call,
                        "A stored rest parameter requires an owned array.",
                    );
                const packed =
                    this.context.allocateTemporaryCppName("rest_arguments");
                this.context.emit({
                    kind: "declaration",
                    type: this.context.dataTypes.cppType(parameter),
                    name: packed,
                    initializer: "{}",
                });
                for (const argument of arguments_.slice(sourceIndex)) {
                    if (ts.isSpreadElement(argument)) {
                        this.context.emit({
                            kind: "expression",
                            code: `bbl::js::array_append(${packed}, ${this.spreadSource(argument, parameter).cpp});`,
                        });
                    } else {
                        this.context.emit({
                            kind: "expression",
                            code: `${packed}.push_back(${this.compileForSink(argument, parameter.element)});`,
                        });
                    }
                }
                argumentsCpp.push(packed);
                break;
            }
            if (argument) {
                const boundary = this.context.nativeBindingCheckpoint();
                const value = this.compileForSink(argument, parameter);
                if (
                    functionType.restParameter !== undefined ||
                    ordered[sourceIndex]
                ) {
                    // A temporary this argument created is its own: the
                    // snapshot takes it rather than copying it.
                    const name =
                        this.context.allocateTemporaryCppName("call_argument");
                    this.context.emit({
                        kind: "declaration",
                        type: "const auto",
                        name,
                        initializer: this.context.takeNativeTemporary(
                            value,
                            boundary,
                        ),
                    });
                    argumentsCpp.push(name);
                } else argumentsCpp.push(value);
                continue;
            }
            // An omitted argument is `undefined`: an optional parameter's
            // absent state, an undefined document, or the one value an
            // undefined-only parameter holds.
            if (
                parameter.kind !== "optional" &&
                parameter.kind !== "json" &&
                parameter.kind !== "undefined" &&
                !functionType.optionalParameters?.includes(runtimeIndex - 1)
            ) {
                this.context.fail(
                    call,
                    `${label} expects ${sourceParameterCount} arguments.`,
                );
            }
            this.context.reachJsData();
            argumentsCpp.push(this.context.dataTypes.absentValue(parameter));
        }
        // Earlier arguments an extra one could change or observe are pinned
        // above (`ordered`).
        for (const argument of extraArguments) {
            if (ts.isSpreadElement(argument))
                this.context.fail(
                    argument,
                    `${label} spread arguments past its parameters require a numeric tuple.`,
                );
            this.context.emitDiscardedValue(
                this.context.compileValue(argument),
            );
        }
        return argumentsCpp;
    }

    private readonly functionStorageFlow = new FunctionStorageFlow();
    private readonly functionPropertyFlow = new FunctionStorageFlow();

    private refuseErasedFunctionProperties(node: ts.Node): never {
        return this.context.fail(
            node,
            "A stored function's properties cannot be read after callable record storage erased them.",
        );
    }

    /** Absence is valid only if storage never erased a callable record's properties. */
    public noteFunctionProperties(
        type: DataType<"function">,
        use: "reads" | "erases",
        node: ts.Node,
    ): void {
        if (
            type.generic ||
            !this.functionPropertyFlow.note(
                {
                    signatureSite: type.signatureSite,
                    abi: "function-properties",
                },
                use === "reads" ? "reads" : "passes",
            )
        )
            this.refuseErasedFunctionProperties(node);
    }

    private refuseDroppedArguments(node: ts.Node): never {
        return this.context.fail(
            node,
            "A stored function value reading arguments past its storage signature cannot share that signature with calls passing more arguments than it declares.",
        );
    }

    public noteArgumentsPastSignature(
        type: DataType<"function">,
        use: "reads" | "passes",
        node: ts.Node,
    ): void {
        if (type.generic) return;
        if (
            !this.functionStorageFlow.note(
                {
                    signatureSite: type.signatureSite,
                    abi: this.context.dataTypes.cppType(type),
                },
                use,
            )
        )
            this.refuseDroppedArguments(node);
    }

    /** Connect callback contracts even when an enclosing container keeps its ABI. */
    public connectFunctionStorage(
        source: DataType,
        target: DataType,
        node: ts.Node,
    ): void {
        const seen = new Map<DataType, Set<DataType>>();
        const connect = (from: DataType, to: DataType): void => {
            if (from === to) return;
            let targets = seen.get(from);
            if (!targets) seen.set(from, (targets = new Set()));
            if (targets.has(to)) return;
            targets.add(to);
            if (from.kind === "optional" || from.kind === "tagged")
                return connect(from.inner, to);
            if (to.kind === "optional" || to.kind === "tagged")
                return connect(from, to.inner);
            if (from.kind === "union") {
                for (const member of from.members) connect(member, to);
                return;
            }
            if (to.kind === "union") {
                for (const member of to.members) connect(from, member);
                return;
            }
            if (from.kind === "function" && to.kind === "function") {
                this.context.dataTypes.connectFunctionCompletion(from, to);
                if (!from.generic && !to.generic) {
                    const sourceContract = {
                        signatureSite: from.signatureSite,
                        abi: this.context.dataTypes.cppType(from),
                    };
                    const targetContract = {
                        signatureSite: to.signatureSite,
                        abi: this.context.dataTypes.cppType(to),
                    };
                    if (
                        !this.functionPropertyFlow.connect(
                            { ...sourceContract, abi: "function-properties" },
                            { ...targetContract, abi: "function-properties" },
                        )
                    )
                        this.refuseErasedFunctionProperties(node);
                    if (
                        !this.functionStorageFlow.connect(
                            sourceContract,
                            targetContract,
                        )
                    )
                        this.refuseDroppedArguments(node);
                }
                for (
                    let index = 0;
                    index <
                    Math.max(from.parameters.length, to.parameters.length);
                    index++
                ) {
                    const parameter = (
                        type: DataType<"function">,
                    ): DataType | undefined => {
                        if (
                            type.restParameter !== undefined &&
                            index >= type.restParameter
                        ) {
                            const rest = type.parameters[type.restParameter];
                            return rest?.kind === "vector"
                                ? rest.element
                                : undefined;
                        }
                        return type.parameters[index];
                    };
                    const a = parameter(from),
                        b = parameter(to);
                    if (a && b) connect(a, b);
                }
                if (from.result && to.result) connect(from.result, to.result);
                return;
            }
            if ("element" in from && "element" in to)
                return connect(from.element, to.element);
            if (from.kind === "map" && to.kind === "map") {
                connect(from.key, to.key);
                connect(from.value, to.value);
                return;
            }
            if (from.kind === "promise" && to.kind === "promise") {
                if (from.result && to.result) connect(from.result, to.result);
                return;
            }
            if (from.kind === "product" && to.kind === "product") {
                from.elements.forEach((element, index) => {
                    const other = to.elements[index];
                    if (other) connect(element, other);
                });
                return;
            }
            if (from.kind === "struct" && to.kind === "struct") {
                const fields = new Map(
                    this.context.dataTypes
                        .structFields(from.name, node, "accessors")
                        .map((field) => [field.sourceName, field]),
                );
                for (const field of this.context.dataTypes.structFields(
                    to.name,
                    node,
                    "accessors",
                )) {
                    const other = fields.get(field.sourceName);
                    if (other) connect(other.type, field.type);
                }
            }
        };
        connect(source, target);
    }

    /**
     * Call arguments with spreads, evaluated in source order and read
     * once each: a numeric tuple spread supplies one argument per lane, a
     * compile-time tuple's read here before the later arguments.
     */
    private spreadArgumentValues(
        arguments_: readonly ts.Expression[],
        label: string,
    ): { value: Value; node: ts.Expression }[] {
        return this.spreadLaneValues(
            arguments_,
            (argument) =>
                this.context.bindings.pinValueToTemporary(
                    this.context.compileValue(argument),
                    "call_argument",
                    argument,
                ),
            `${label} spread arguments expand a numeric tuple.`,
            (lane, spread) =>
                this.context.bindings.pinValueToTemporary(
                    lane,
                    "spread_lane",
                    spread,
                ),
        );
    }

    /**
     * Container path each alias refers into, and its root, for invalidation.
     * A poisoned alias keeps its entry: a terminating branch's restore
     * (`withPreservedAliasState`) can make it an alias again.
     */
    private readonly aliasContainers = new EmissionMap<
        string,
        { readonly root: string; readonly container: string }
    >();
    /** The aliases ever registered into each root, which a mutation of it scans. */
    private readonly aliasesByRoot = new EmissionMap<
        string,
        EmissionSet<string>
    >();

    /** Container locals whose length generation knows; see below. */
    private readonly fixedLengths = new EmissionMap<string, number>();

    /**
     * Records that `cppName` holds exactly `length` elements for as long
     * as it lives, so `.length` on it folds to a number.
     *
     * The caller establishes that from the declaration: a `const` bound
     * to an array literal, with no resizing method call, no whole-name
     * reassignment and no `.length` write against that name anywhere in
     * the entry source. That scan is what makes the fold independent of
     * the order statements compile in — a `while (i < a.length)` that
     * pushes inside its own body never registers at all, rather than
     * folding the bound before the push is reached.
     */
    public registerFixedLength(cppName: string, length: number): void {
        this.fixedLengths.set(cppName, length);
    }

    public registerLocal(cppName: string, ownership: "owned" | "copy"): void {
        this.ownership.set(cppName, ownership);
    }

    /**
     * Registers a const local bound to a data path as a reference into
     * `containerCpp`. Writes through it reach the container; a later
     * structural mutation of that container poisons it.
     */
    public registerAlias(cppName: string, containerCpp: string): void {
        this.ownership.set(cppName, "alias");
        const root = cppRootName(containerCpp);
        this.aliasContainers.set(cppName, { root, container: containerCpp });
        let aliases = this.aliasesByRoot.get(root);
        if (!aliases) {
            aliases = new EmissionSet();
            this.aliasesByRoot.set(root, aliases);
        }
        aliases.add(cppName);
    }

    /**
     * Marks every alias into `containerCpp` unusable: growing or
     * shrinking the backing vector can move its elements, so a
     * reference taken before the mutation no longer denotes the same
     * element (or any element at all). Distinct member paths of one
     * object name disjoint fields, so resizing one leaves the others.
     */
    public invalidateAliases(containerCpp: string): void {
        const root = cppRootName(containerCpp);
        for (const name of this.aliasesByRoot.get(root) ?? []) {
            // A name registered again since may now alias another root.
            const alias = this.aliasContainers.get(name);
            if (
                this.ownership.get(name) === "alias" &&
                alias?.root === root &&
                !disjointMemberPaths(alias.container, containerCpp)
            ) {
                this.ownership.set(name, "poisoned");
            }
        }
    }

    /** Restore only the alias states changed by a terminating branch. */
    public withPreservedAliasState(work: () => void): void {
        this.ownership.withRestoredChanges(work);
    }

    public markEscaped(value: Value): void {
        this.invalidateStoredArrayFacts(value);
        if (value.kind !== "data" || this.sharesObjectStorage(value.dataType)) {
            return;
        }
        const root = cppRootName(value.cpp);
        if (this.ownership.get(root) === "owned") {
            this.ownership.set(root, "escaped");
        }
    }

    private sharesObjectStorage(type: DataType | undefined): boolean {
        if (!type) return false;
        if (type.kind === "optional")
            return this.sharesObjectStorage(type.inner);
        return (
            sharesStorageKind(type) ||
            (type.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(type.name))
        );
    }

    /**
     * Maps the checker type at a node into the data model, or undefined for
     * non-data types.
     */
    /**
     * Whether a property or element chain can be a plain-data owner. A
     * chain rooted in a scene, engine or asset container -- `scene.lights`,
     * `container.meshes` -- names an engine handle collection that the
     * handle-collection arms own; compiling it as data would refuse it
     * before those arms are asked. Every other root (a record, an event, a
     * handle whose property rules expose data) is compiled and answered by
     * what comes back.
     */
    public plainDataOwnerChain(expression: ts.Expression): boolean {
        const node = rootIdentifier(expression, (chain) =>
            this.context.unwrap(chain),
        );
        if (!node) return true;
        const bound = this.context.bindings.lookupOptional(node);
        return (
            bound?.kind !== "scene" &&
            bound?.kind !== "engine" &&
            bound?.kind !== "asset"
        );
    }

    /**
     * The key an element access's compiled key names: what generation folded,
     * else what the checker knows of it ({@link staticAccessKey}).
     */
    private elementKeyName(
        access: ts.ElementAccessExpression,
        key: Value,
    ): string | undefined {
        return (
            staticKeyOf(key) ?? staticAccessKey(this.context.checker, access)
        );
    }

    /** A struct literal member's key, which generation must know. */
    private knownKey(name: ts.PropertyName): string {
        return (
            this.context.propertyName(name) ??
            this.context.fail(
                name,
                "A struct literal's keys must be known at generation.",
            )
        );
    }

    /**
     * The key expression of a literal property whose computed key a run-time
     * value selects; undefined for a written or generation-known key.
     */
    public runtimeKey(
        property: ts.ObjectLiteralElementLike,
    ): ts.Expression | undefined {
        if (!property.name || !ts.isComputedPropertyName(property.name))
            return undefined;
        const key = property.name.expression;
        if (symbolPropertyKey(this.context.checker, key) !== undefined)
            return undefined;
        const type = this.context.checker.getTypeAtLocation(key);
        return (type.isStringLiteral() || type.isNumberLiteral()) &&
            !expressionMayRunCode(key)
            ? undefined
            : key;
    }

    /**
     * Writes `value` into the field of the struct `owner` names (its member
     * operator included) that a run-time key of a finite string-literal union
     * selects: the key, then the value, are evaluated once, and the fields it
     * may select must store one data type. Returns the fields every run
     * writes.
     */
    private emitKeyedFieldWrite(
        owner: string,
        dataType: DataType<"struct">,
        key: ts.Expression,
        value: ts.Expression,
        node: ts.Node,
    ): string[] {
        const keyType = this.dataTypeAt(key);
        if (keyType?.kind !== "enum")
            this.context.fail(
                key,
                "Dynamic struct access requires a finite string-literal key union.",
            );
        const members = this.context.dataTypes.enumMembers(keyType.name);
        const fields = members.map((member) =>
            this.context.dataTypes.structField(dataType.name, member, node),
        );
        const common = fields[0]?.type;
        if (
            !common ||
            fields.some((field) => !dataTypesEqual(field.type, common))
        )
            this.context.fail(
                node,
                "Dynamic struct keys must select fields with one common data type.",
            );
        const keyCpp = this.context.allocateTemporaryCppName("property_key");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: keyCpp,
            initializer: this.compileEnumIndex(key, keyType.name),
        });
        const valueCpp =
            this.context.allocateTemporaryCppName("property_value");
        this.context.emit({
            kind: "declaration",
            type: "auto",
            name: valueCpp,
            initializer: this.compileForSink(value, common),
        });
        members.forEach((member, index) =>
            this.context.emit(
                `${index === 0 ? "" : "else "}if (${keyCpp} == ${this.context.dataTypes.enumMemberCpp(keyType, member, node)}) ${owner}${fields[index]!.name} = ${valueCpp};`,
            ),
        );
        return fields.length === 1 ? [fields[0]!.name] : [];
    }

    public dataTypeAt(node: ts.Node): DataType | undefined {
        // The checker types a private name only through its symbol; the
        // name node itself answers `any`.
        const checker = this.context.checker;
        const symbol = ts.isPrivateIdentifier(node)
            ? resolvedSymbol(checker, node)
            : undefined;
        // The checker types a synthesized call (a stored intrinsic's body)
        // as its original node; its value is its callee's one signature's.
        if (ts.isCallExpression(node) && ts.getParseTreeNode(node) !== node) {
            const signatures = callSignatures(
                checker,
                checker.getTypeAtLocation(node.expression),
                "exact",
            );
            if (signatures.length === 1)
                return this.context.dataTypes.fromTsType(
                    checker.getReturnTypeOfSignature(signatures[0]!),
                    node,
                );
        }
        return this.context.dataTypes.fromTsType(
            symbol
                ? checker.getTypeOfSymbolAtLocation(symbol, node)
                : checker.getTypeAtLocation(node),
            node,
        );
    }

    private usesNativeDataPath(expression: ts.Expression): boolean {
        let root = this.context.unwrap(expression);
        let thisField: ts.PropertyAccessExpression | undefined;
        while (
            ts.isPropertyAccessExpression(root) ||
            ts.isElementAccessExpression(root)
        ) {
            if (
                ts.isPropertyAccessExpression(root) &&
                this.context.unwrap(root.expression).kind ===
                    ts.SyntaxKind.ThisKeyword
            ) {
                thisField = root;
            }
            root = this.context.unwrap(root.expression);
        }
        const value = ts.isIdentifier(root)
            ? (this.context.bindings.lookupOptional(root) ??
              this.context.moduleNamespaces.fromIdentifier(root))
            : root.kind === ts.SyntaxKind.ThisKeyword && thisField
              ? this.context.resolveThisField(thisField.name.text)
              : undefined;
        return value?.kind === "data";
    }

    /**
     * A method writing `this.field` of an object literal lowered as a
     * compile-time record, where the field holds a generation-time constant,
     * has no object to write: a binding the literal initializes takes the
     * one object it creates before lowering reaches here
     * (`oneObjectObservation`), and any other literal refuses.
     */
    private refuseConstantReceiverWrite(
        instance: Value,
        access: ts.PropertyAccessExpression,
    ): void {
        const member = instance.recordProperties?.[access.name.text];
        if (
            !member ||
            member.sharedStorageCpp ||
            member.nativeLvalue ||
            (member.staticNumber === undefined &&
                member.staticBoolean === undefined &&
                member.staticString === undefined)
        )
            return;
        this.context.fail(
            access,
            "A write through `this` needs the object its literal creates stored where a binding names it.",
        );
    }

    /**
     * Compiles an identifier/property/element path rooted at a data local or
     * a static table. Returns undefined when the expression is not a data
     * path; fails only for definite data-model errors.
     */
    public compileDataPath(
        expression: ts.Expression,
        mode: "read" | "write",
        throughReceiver = false,
    ): Value | undefined {
        const unwrapped = this.context.unwrapValue(expression);
        // Await creates an owned result temporary. A member read or write
        // through that result uses its settled storage, never the promise.
        if (
            this.context.options.workers &&
            ts.isAwaitExpression(unwrapped) &&
            (mode === "read" || throughReceiver)
        )
            return this.context.compileValue(unwrapped);
        // A represented plain receiver uses the same indexed field path as
        // a local alias; class fields keep their separate binding protocol.
        if (throughReceiver && unwrapped.kind === ts.SyntaxKind.ThisKeyword) {
            const instance = this.context.activeThis();
            return instance?.dataType?.kind === "struct" &&
                !this.context.dataTypes.isClassStruct(instance.dataType.name)
                ? this.context.compileValue(unwrapped)
                : undefined;
        }
        if (ts.isIdentifier(unwrapped)) {
            const bound =
                this.context.bindings.lookupOptional(unwrapped) ??
                this.context.moduleNamespaces.fromIdentifier(unwrapped);
            if (
                bound?.kind !== "data" &&
                bound?.kind !== "promise" &&
                bound?.eventStorageCpp === undefined &&
                !(
                    bound?.dataType?.kind === "handle" &&
                    bound.dataType.ownedEngine
                )
            ) {
                // A module-level `const Record<Union, T> = { ... }` has no
                // runtime local binding. Materialize its typed literal at
                // the use site so a runtime enum index can select a slot;
                // compiling the object without this contextual type would
                // treat numeric members such as Math.PI as arbitrary record
                // values instead of number sinks.
                const type = this.dataTypeAt(unwrapped);
                const resolved =
                    type?.kind === "enummap"
                        ? this.context.resolveStaticExpression(unwrapped)
                        : unwrapped;
                if (
                    type?.kind === "enummap" &&
                    resolved !== unwrapped &&
                    ts.isObjectLiteralExpression(resolved)
                ) {
                    return this.leafValue(
                        `(${this.compileForSink(resolved, type)})`,
                        type,
                    );
                }
                return undefined;
            }
            const state = this.ownership.get(cppRootName(bound.cpp));
            // A poisoned alias is unusable in either direction: its
            // container was structurally mutated after the binding, so
            // the reference no longer denotes the same element.
            if (state === "poisoned") {
                this.context.fail(
                    unwrapped,
                    `'${unwrapped.text}' refers into a container that was resized after the binding; re-read the element instead of using the stale reference.`,
                );
            }
            if (mode === "write") {
                const stored = this.narrowOptional(bound, unwrapped).dataType;
                // A primitive (a BigInt, a symbol) is a value: writing a copy
                // of one is rebinding that copy.
                const shared =
                    this.sharesObjectStorage(stored) ||
                    primitiveTraits(stored) !== undefined;
                if (state === "copy" && !shared) {
                    this.context.fail(
                        unwrapped,
                        `'${unwrapped.text}' is a value copy of a data path; writes through aliases are outside the supported subset.`,
                    );
                }
                if (state === "escaped" && !shared) {
                    this.context.fail(
                        unwrapped,
                        `'${unwrapped.text}' was copied into another data location; later writes through it are outside the supported subset.`,
                    );
                }
            }
            return bound;
        }
        const namespaceMember = namespaceMemberName(
            this.context.checker,
            unwrapped,
        );
        if (namespaceMember) {
            if (mode === "write")
                refuseNamespaceMemberWrite(this.context, namespaceMember);
            return this.compileDataPath(namespaceMember, mode, throughReceiver);
        }
        if (ts.isPropertyAccessExpression(unwrapped) && mode === "write") {
            this.context.classLowerer.refuseInheritedStaticWrite(unwrapped);
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
            const instance = this.context.compileValue(unwrapped.expression);
            if (
                instance.dataType?.kind === "struct" &&
                !this.context.dataTypes.isClassStruct(instance.dataType.name)
            ) {
                if (
                    mode === "write" &&
                    !throughReceiver &&
                    this.accessorField(instance, unwrapped.name.text, unwrapped)
                )
                    this.context.fail(
                        unwrapped,
                        "An accessor property takes a represented assignment through its setter.",
                    );
                return this.propertyRead(instance, unwrapped);
            }
            if (
                mode === "write" &&
                instance.kind === "record" &&
                !this.context.classOf(instance)
            )
                this.refuseConstantReceiverWrite(instance, unwrapped);
            // A class field resolves to the local it was bound to, so
            // container methods and alias tracking see the same
            // storage a field read outside the method sees.
            const field = this.context.resolveThisField(unwrapped.name.text);
            return field &&
                (field.kind === "data" ||
                    field.kind === "number" ||
                    field.kind === "boolean")
                ? field
                : undefined;
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            if (mode === "write") {
                const ownerType = this.dataTypeAt(unwrapped.expression);
                if (
                    ownerType?.kind === "handle" &&
                    ownerType.handle === "clustered-light"
                ) {
                    // Keep the selected handle before the right side can
                    // replace it or grow the container's native storage.
                    const owner = this.context.bindings.pinValueToTemporary(
                        this.context.compileValue(unwrapped.expression),
                        "property_owner",
                        unwrapped.expression,
                    );
                    return clusteredLightProperty(
                        this.context,
                        owner,
                        unwrapped.name.text,
                        unwrapped,
                    );
                }
            }
            const staticTypedArrayLength =
                this.staticTypedArrayLength(unwrapped);
            if (staticTypedArrayLength !== undefined) {
                return {
                    kind: "number",
                    cpp: doubleLiteral(staticTypedArrayLength),
                    staticNumber: staticTypedArrayLength,
                    dataType: { kind: "number" },
                };
            }
            // A declared property of an engine handle that the table types
            // as plain data — a name, an id — is a data path too, read
            // through the one table every other read site uses.
            const declared = unwrapped.questionDotToken
                ? undefined
                : this.context.propertyAccess.declaredDataProperty(unwrapped);
            if (declared) {
                // Native handle properties use their represented writer, not
                // the value returned by their getter as a storage lvalue.
                if (mode === "write" && isHandleKind(declared.kind))
                    return undefined;
                return declared;
            }
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            // A member of a compile-time record — including a getter,
            // which re-reads its state here — is a data path when the
            // member it yields is data. Writes must keep following the
            // native path: a record member's static snapshot is a read fact,
            // not an assignable expression.
            if (
                !unwrapped.questionDotToken &&
                !this.usesNativeDataPath(unwrapped)
            ) {
                let resolvedMember = false;
                const member = this.context.probeEmission(() => {
                    const value = this.context.resolveRecordMember(unwrapped);
                    resolvedMember = value !== undefined;
                    return value?.kind === "data" ||
                        value?.kind === "number" ||
                        value?.kind === "boolean"
                        ? value
                        : undefined;
                });
                if (resolvedMember) return member;
            }
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            // Optional chaining is the one data path whose owner may be a
            // value-producing call (`map.get(key)?.field`) rather than a
            // path itself.
            const receiver = this.context.unwrap(unwrapped.expression);
            let owner =
                (mode === "write" && ts.isConditionalExpression(receiver)
                    ? this.selectedWriteOwner(receiver)
                    : undefined) ??
                this.guardedChainReceiver(unwrapped) ??
                this.compileDataPath(unwrapped.expression, mode, true) ??
                (ts.isCallExpression(receiver) ||
                ts.isElementAccessExpression(receiver) ||
                (mode === "read" &&
                    (ts.isBinaryExpression(receiver) ||
                        ts.isConditionalExpression(receiver)))
                    ? this.context.compileValue(unwrapped.expression)
                    : undefined) ??
                (unwrapped.questionDotToken &&
                !this.namesHandleCollection(unwrapped.expression)
                    ? this.context.compileValue(unwrapped.expression)
                    : undefined);
            if (!owner) {
                return undefined;
            }
            if (owner.dataType?.kind === "error" || isJsonValue(owner))
                owner =
                    this.context.classLowerer.errorView(
                        owner,
                        unwrapped.expression,
                    ) ?? owner;
            // `make().n = 5` writes the fresh object a call returns, which a
            // value struct holds only as a temporary.
            if (
                mode === "write" &&
                ts.isCallExpression(receiver) &&
                owner.dataType?.kind === "struct" &&
                !this.context.dataTypes.isReferenceStruct(owner.dataType.name)
            )
                owner = this.context.bindings.pinValueToTemporary(
                    owner,
                    "written_result",
                    receiver,
                );
            const ownerType =
                owner.dataType?.kind === "optional"
                    ? owner.dataType.inner
                    : owner.dataType;
            if (mode === "write" && ownerType?.kind === "regexp")
                return undefined;
            if (mode === "write" && ownerType?.kind === "arguments")
                this.context.fail(
                    unwrapped,
                    "Arguments property mutation is not represented.",
                );
            if (
                mode === "write" &&
                !throughReceiver &&
                ownerType?.kind === "module-namespace"
            )
                this.context.fail(
                    unwrapped,
                    "Module namespace properties are read-only.",
                );
            if (
                mode === "write" &&
                (ownerType?.kind === "gpu-adapter" ||
                    ownerType?.kind === "gpu-adapter-info")
            )
                this.context.fail(
                    unwrapped,
                    "GPU adapter metadata is read-only.",
                );
            if (mode === "write" && owner.nativeError)
                this.context.fail(
                    unwrapped,
                    "Mutation of represented Error properties is not supported.",
                );
            if (mode === "write" && owner.kind === "record") {
                if (
                    owner.recordGetters?.[unwrapped.name.text] ||
                    owner.recordSetters?.[unwrapped.name.text]
                )
                    this.context.fail(
                        unwrapped,
                        "This data assignment requires a stored field rather than an accessor.",
                    );
                const member = owner.recordProperties?.[unwrapped.name.text];
                return member?.sharedStorageCpp || member?.nativeLvalue
                    ? member
                    : undefined;
            }
            // A resource read can use both the value and its presence or
            // owning-engine expression. Preserve one evaluation of computed
            // receivers such as rows[index++].pickedMesh?.name.
            if (
                mode === "read" &&
                owner.dataType?.kind === "handle" &&
                !cppIdentifierPattern.test(owner.cpp)
            ) {
                if (owner.kind === "engine" || owner.dataType.ownedEngine) {
                    owner = this.context.bindings.pinValueToTemporary(
                        owner,
                        "property_owner",
                        unwrapped.expression,
                    );
                } else {
                    const temporary =
                        this.context.allocateTemporaryCppName("property_owner");
                    this.context.emit({
                        kind: "declaration",
                        type: "const auto",
                        name: temporary,
                        initializer: presenceFlagCpp(owner)
                            ? `(${presenceFlagCpp(owner)} ? ${owner.cpp} : ${this.context.dataTypes.cppType(owner.dataType)}{})`
                            : owner.cpp,
                        attributes: "[[maybe_unused]] ",
                    });
                    owner = withNativeMetadata(
                        this.leafValue(temporary, owner.dataType),
                        owner,
                    );
                    owner = {
                        ...owner,
                        nativeCaptures: [
                            this.context.registerNativeConstBinding(
                                temporary,
                                false,
                                `const ${this.context.dataTypes.cppType(owner.dataType!)}`,
                            ),
                        ],
                    };
                }
            }
            if (
                mode === "write" &&
                !throughReceiver &&
                this.accessorField(owner, unwrapped.name.text, unwrapped)
            )
                this.context.fail(
                    unwrapped,
                    `Accessor property '${unwrapped.name.text}' takes a plain assignment through its setter.`,
                );
            if (mode === "write" && owner.staticElementsOwner)
                this.invalidateStaticElements(owner);
            // A property the owner's declared record type has and its
            // record's layout lacks is added to that one object.
            if (
                mode === "write" &&
                ownerType?.kind === "struct" &&
                this.context.dataTypes.lacksRecordProperty(
                    ownerType.name,
                    unwrapped.name.text,
                )
            ) {
                const declared = presentDataType(
                    this.dataTypeAt(unwrapped.expression),
                );
                if (
                    declared?.kind === "struct" &&
                    declared.name !== ownerType.name &&
                    !this.context.dataTypes.lacksRecordProperty(
                        declared.name,
                        unwrapped.name.text,
                    )
                )
                    this.context.dataTypes.joinWrittenRecordProperty(
                        ownerType.name,
                        declared.name,
                        unwrapped.expression,
                    );
            }
            // A call can yield an intrinsic record or engine handle rather
            // than native data. Its owner has already been evaluated, so
            // continue through the shared property reader before declining
            // the path and causing the caller to evaluate it again.
            return (
                this.compilePropertyFromValue(owner, unwrapped) ??
                clusteredLightProperty(
                    this.context,
                    owner,
                    unwrapped.name.text,
                    unwrapped,
                ) ??
                (mode === "read"
                    ? this.context.propertyAccess.readResolvedProperty(
                          owner,
                          unwrapped,
                      )
                    : undefined)
            );
        }
        if (ts.isElementAccessExpression(unwrapped)) {
            const receiver = this.context.unwrap(unwrapped.expression);
            // A chain that stopped at generation is undefined.
            const stopped =
                mode === "read" && ts.isOptionalChain(unwrapped)
                    ? this.context.optionalChainStop(unwrapped)
                    : undefined;
            if (stopped) return stopped;
            // A chain continuation (`a?.list()[0]`) indexes the value the
            // chain produced.
            const chainOwner =
                unwrapped.questionDotToken ||
                (mode === "read" &&
                    ts.isOptionalChain(unwrapped) &&
                    ts.isCallExpression(receiver));
            const owner =
                this.guardedChainReceiver(unwrapped) ??
                this.compileDataPath(unwrapped.expression, mode, true) ??
                (chainOwner && !this.namesHandleCollection(unwrapped.expression)
                    ? this.context.probeEmission(() => {
                          const value = this.context.compileValue(
                              unwrapped.expression,
                          );
                          // An absent receiver of a running chain is the
                          // element reader's TypeError to raise.
                          return value.kind === "json-null" ? undefined : value;
                      })
                    : undefined) ??
                this.runtimeIndexedOwner(
                    unwrapped.expression,
                    unwrapped.argumentExpression,
                ) ??
                // An element of the array a call returns (`rows.get(k)![i] =
                // v`): that one array, held once.
                (mode === "write" && ts.isCallExpression(receiver)
                    ? this.context.bindings.pinValueToTemporary(
                          this.context.compileValue(unwrapped.expression),
                          "element_owner",
                          unwrapped.expression,
                      )
                    : undefined);
            if (!owner) {
                return undefined;
            }
            // A retained element and its views have members, not elements.
            if (owner.kind === "ui-element" && mode === "read") {
                const key = this.context.compileValue(
                    unwrapped.argumentExpression,
                );
                const member = (presentOwner: Value): Value | undefined =>
                    this.context.propertyAccess.readIndexedProperty(
                        presentOwner,
                        key,
                        unwrapped,
                    );
                return (
                    (ts.isOptionalChain(unwrapped) && !isPresentValue(owner)
                        ? this.optionalAccess(owner, unwrapped, member)
                        : member(owner)) ??
                    this.context.fail(
                        unwrapped.argumentExpression,
                        "A retained element member read requires a generation-known string key.",
                    )
                );
            }
            if (ts.isOptionalChain(unwrapped)) {
                const optional = this.optionalElementRead(owner, unwrapped);
                if (optional) return optional;
            }
            if (
                mode === "write" &&
                !throughReceiver &&
                owner.dataType?.kind === "module-namespace"
            )
                this.context.fail(
                    unwrapped,
                    "Module namespace properties are read-only.",
                );
            const receiverType =
                owner.dataType?.kind === "optional"
                    ? owner.dataType.inner
                    : owner.dataType;
            return this.elementRead(
                owner,
                unwrapped,
                throughReceiver && receiverType?.kind === "struct"
                    ? "read"
                    : mode,
            );
        }
        return undefined;
    }

    /** Whether a named write can reach an accessor slot, before lowering its owner. */
    private mayWriteAccessor(left: ts.PropertyAccessExpression): boolean {
        const receiver = this.context.unwrap(left.expression);
        const property = declaredSymbol(this.context.checker, left.name);
        // Stored views need not appear in the binding's declared type.
        return (
            property !== undefined &&
            (this.context.dataTypes.isAccessorProperty(
                property,
                this.context.checker.getTypeAtLocation(left.expression),
            ) ||
                ts.isIdentifier(receiver) ||
                receiver.kind === ts.SyntaxKind.ThisKeyword)
        );
    }

    /** `record.property = value` through an accessor-backed field's setter. */
    private emitAccessorAssignment(
        left: ts.PropertyAccessExpression,
        right: ts.Expression,
        preparedOwner?: Value,
    ): boolean {
        const receiver = this.context.unwrap(left.expression);
        if (!this.mayWriteAccessor(left)) return false;
        // One evaluation of the receiver, kept when it stores the property
        // in an accessor slot.
        const accessorOwner = (owner: Value | undefined): boolean =>
            owner !== undefined &&
            this.accessorField(owner, left.name.text, left) !== undefined;
        const owner =
            preparedOwner ??
            this.context.probeEmission(() => {
                const path =
                    this.compileDataPath(left.expression, "read") ??
                    (receiver.kind === ts.SyntaxKind.ThisKeyword
                        ? this.context.compileValue(receiver)
                        : undefined);
                return path && this.narrowOptional(path, left.expression);
            }, accessorOwner);
        const type = owner?.dataType;
        const field = owner && this.accessorField(owner, left.name.text, left);
        if (!owner || type?.kind !== "struct" || !field) return false;
        // A shared record is pinned before the value is evaluated; a record
        // stored inline is written in place.
        const reference = this.context.dataTypes.isReferenceStruct(type.name);
        const target =
            reference && !preparedOwner
                ? `${this.context.bindings.pinValueToTemporary(owner, "accessor_owner", left.expression).cpp}->`
                : `${owner.cpp}${this.context.dataTypes.memberAccess(type.name)}`;
        const value = this.compileForSink(right, field.type);
        this.context.emit({
            kind: "expression",
            code: `${target}${field.name}.set(${value});`,
        });
        if (owner.recordProperties)
            delete writable(owner.recordProperties)[left.name.text];
        return true;
    }

    /**
     * `record[key] = value` on a record that stores fields in accessor
     * slots: the selected field's setter runs, a data field is assigned.
     * The receiver, the key and the value evaluate once, in that order.
     */
    private emitAccessorElementAssignment(
        left: ts.ElementAccessExpression,
        right: ts.Expression,
        preparedOwner?: Value,
    ): boolean {
        if (
            !this.context.dataTypes.isAccessorRecordType(
                this.context.checker.getTypeAtLocation(left.expression),
            )
        )
            return false;
        const owner =
            preparedOwner ??
            this.context.probeEmission(
                () => {
                    const path = this.compileDataPath(left.expression, "read");
                    return path && this.narrowOptional(path, left.expression);
                },
                (candidate) =>
                    candidate?.dataType?.kind === "struct" &&
                    this.context.dataTypes
                        .structFields(
                            candidate.dataType.name,
                            left,
                            "accessors",
                        )
                        .some((field) => field.accessor),
            );
        const type = owner?.dataType;
        if (!owner || type?.kind !== "struct") return false;
        const reference = this.context.dataTypes.isReferenceStruct(type.name);
        const target =
            reference && !preparedOwner
                ? `${this.context.bindings.pinValueToTemporary(owner, "accessor_owner", left.expression).cpp}->`
                : `${owner.cpp}${this.context.dataTypes.memberAccess(type.name)}`;
        const write = (field: DataStructField, value: string): string =>
            field.accessor
                ? `${target}${field.name}.set(${value});`
                : `${target}${field.name} = ${value};`;
        // A key generation knows (a literal, or an expanded loop's element)
        // selects its field here.
        const staticName = this.context.probeEmission(() => {
            const key = this.context.compileValue(left.argumentExpression);
            const name = this.elementKeyName(left, key);
            if (name !== undefined) this.context.emitDiscardedValue(key);
            return name;
        });
        if (staticName !== undefined) {
            const field = this.context.dataTypes.structField(
                type.name,
                staticName,
                left,
                "accessors",
            );
            this.context.emit({
                kind: "expression",
                code: write(field, this.compileForSink(right, field.type)),
            });
            return true;
        }
        const keyData = this.dataTypeAt(left.argumentExpression);
        if (keyData?.kind !== "enum")
            this.context.fail(
                left.argumentExpression,
                "Dynamic struct access requires a finite string-literal key union.",
            );
        const members = this.context.dataTypes.enumMembers(keyData.name);
        const fields = members.map((member) =>
            this.context.dataTypes.structField(
                type.name,
                member,
                left,
                "accessors",
            ),
        );
        const commonType = fields[0]?.type;
        if (
            !commonType ||
            fields.some((field) => !dataTypesEqual(field.type, commonType))
        )
            this.context.fail(
                left,
                "Dynamic struct keys must select fields with one common data type.",
            );
        const slot = this.context.dataTypes.keyedSlotMember(
            type.name,
            keyData,
            left,
        );
        if (slot) {
            // The selection is evaluated before the value: C++ sequences a
            // call's postfix expression before its arguments, and a bound
            // value is declared ahead of the store, so the selection is too.
            let keyCpp = this.compileEnumIndex(
                left.argumentExpression,
                keyData.name,
            );
            if (this.isAssignedRight(right)) {
                const key =
                    this.context.allocateTemporaryCppName("property_key");
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: key,
                    initializer: keyCpp,
                });
                keyCpp = key;
            }
            this.context.emit({
                kind: "expression",
                code: `${target}${slot}(${keyCpp}).set(${this.compileForSink(right, commonType)});`,
            });
            return true;
        }
        const key = this.context.allocateTemporaryCppName("property_key");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: key,
            initializer: this.compileEnumIndex(
                left.argumentExpression,
                keyData.name,
            ),
        });
        const value = this.context.allocateTemporaryCppName("property_value");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: value,
            initializer: this.compileForSink(right, commonType),
        });
        members.forEach((member, index) =>
            this.context.emit(
                `${index === 0 ? "" : "else "}if (${key} == ${this.context.dataTypes.enumMemberCpp(keyData, member, left)}) ${write(fields[index]!, value)}`,
            ),
        );
        return true;
    }

    /**
     * A read of an accessor slot runs its getter on every read; a write
     * reaches it only through `=`, which runs the setter.
     */
    private accessorRead(
        slot: string,
        type: DataType,
        mode: "read" | "write",
        node: ts.Node,
    ): Value {
        if (mode === "write")
            this.context.fail(
                node,
                "An accessor property takes a plain assignment, which runs its setter.",
            );
        return { ...this.leafValue(`${slot}.get()`, type), impure: true };
    }

    /** The accessor-backed field a native record value stores under `property`. */
    private accessorField(
        owner: Value,
        property: string,
        node: ts.Node,
    ): DataStructField | undefined {
        const type =
            owner.dataType?.kind === "optional"
                ? owner.dataType.inner
                : owner.dataType;
        if (type?.kind !== "struct") return undefined;
        const field = this.context.dataTypes.findStructField(
            type.name,
            property,
            node,
        );
        return field?.accessor ? field : undefined;
    }

    /** The native slot of a struct's field on an owner spelled `ownerCpp`. */
    private fieldSlot(
        ownerCpp: string,
        structName: string,
        fieldName: string,
    ): string {
        return this.context.dataTypes.isReferenceStruct(structName)
            ? `${ownerCpp}->${fieldName}`
            : `${ownerCpp}.${fieldName}`;
    }

    /**
     * A record value's stored field, read in its slot: undefined for an
     * owner of no struct, a property no field stores, an accessor, or a
     * class's member, which the class lowerer owns.
     */
    public storedFieldRead(
        owner: Value,
        property: string,
        node: ts.Node,
    ): Value | undefined {
        const type = owner.dataType;
        if (
            type?.kind !== "struct" ||
            this.context.dataTypes.isClassStruct(type.name)
        )
            return undefined;
        const field = this.context.dataTypes.findStructField(
            type.name,
            property,
            node,
        );
        return field && !field.accessor
            ? this.leafValue(
                  this.fieldSlot(owner.cpp, type.name, field.name),
                  field.type,
              )
            : undefined;
    }

    /**
     * Continues a data path whose owner was produced by another lowering
     * surface (for example, a dynamically indexed compile-time record).
     */
    public compilePropertyFromValue(
        owner: Value,
        access: ts.PropertyAccessExpression,
    ): Value | undefined {
        if (ts.isPropertyAccessChain(access)) {
            const optional = this.optionalPropertyRead(owner, access);
            if (optional) return optional;
        }
        return this.propertyRead(owner, access);
    }

    /** Index a data value produced by a call rather than by a named path. */
    public compileElementFromValue(
        owner: Value,
        index: ts.Expression,
    ): Value | undefined {
        if (owner.kind === "string")
            owner = { ...owner, dataType: { kind: "string" } };
        if (
            (owner.kind !== "data" && owner.kind !== "string") ||
            !owner.dataType
        ) {
            return undefined;
        }
        return this.elementRead(
            owner,
            ts.factory.createElementAccessExpression(
                ts.factory.createIdentifier("value"),
                index,
            ),
            "read",
        );
    }

    /**
     * Selects the non-null owner of an optional-chain access and preserves
     * the source's absence as one flattened nullable result.
     *
     * Data optionals use their native presence bit. Unchecked object-array
     * reads already carry `optionalFoundCpp` plus a safe default reference;
     * retaining that predicate here gives `rows[i]?.field` JavaScript's
     * missing-index behavior without touching invalid storage.
     */
    public optionalAccess(
        owner: Value,
        access:
            | ts.PropertyAccessExpression
            | ts.ElementAccessExpression
            | ts.CallExpression,
        read: (presentOwner: Value) => Value | undefined,
    ): Value | undefined {
        // The presence moves into the chain's own test, so the owner read
        // inside it carries neither the flag nor the optional storage.
        const { optionalFoundCpp, optionalStorageCpp, ...plainOwner } = owner;
        // An owner that cannot be absent is read as it is. Stored objects
        // encode absence as an empty shared pointer instead (below), unless
        // generation knows the pointer set.
        const storedObject =
            owner.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(owner.dataType.name);
        if (
            (isPresentValue(owner) && !isJsonValue(owner) && !storedObject) ||
            (storedObject && knownCondition(presenceFlagCpp(owner)) === true)
        )
            return read(plainOwner);
        const ownerFound = presenceFlagCpp(owner);
        let present: string;
        let presentOwner: Value;
        let snapshotPresentOwner = false;
        if (isJsonValue(owner)) {
            const selected = this.context.bindings.pinValueToTemporary(
                owner,
                "optional_json",
                access.expression,
            );
            const notNullish = `(!(${selected.cpp}).is_null() && !(${selected.cpp}).is_undefined())`;
            // A member call's `?.` sits on its callee (`owner?.method()`).
            const link =
                ts.isCallExpression(access) && !access.questionDotToken
                    ? this.context.unwrap(access.expression)
                    : access;
            present = (
                ts.isPropertyAccessExpression(link) ||
                ts.isElementAccessExpression(link) ||
                ts.isCallExpression(link)
                    ? link.questionDotToken
                    : undefined
            )
                ? ownerFound
                    ? `(${ownerFound} && ${notNullish})`
                    : notNullish
                : (ownerFound ?? "true");
            presentOwner = this.leafValue(selected.cpp, { kind: "json" });
        } else if (owner.dataType?.kind === "optional") {
            const ownerType = this.context.dataTypes.cppType(owner.dataType);
            // Reads borrow container storage. Calls snapshot the receiver:
            // evaluating an argument can clear the original nullable slot.
            const selected = ts.isCallExpression(access)
                ? this.context.bindings.pinValueToTemporary(
                      owner,
                      "optional_chain",
                      access.expression,
                  )
                : (() => {
                      const temporary =
                          this.context.allocateTemporaryCppName(
                              "optional_chain",
                          );
                      this.context.emit({
                          kind: "declaration",
                          type: `const ${ownerType}&`,
                          name: temporary,
                          initializer: owner.cpp,
                          attributes: "[[maybe_unused]] ",
                      });
                      return { ...owner, cpp: temporary };
                  })();
            present = optionalPresentCpp(selected.cpp);
            presentOwner = this.presentOptionalValue(
                { ...plainOwner, cpp: selected.cpp },
                owner.dataType.inner,
            );
        } else if (ownerFound !== undefined) {
            if (
                owner.dataType?.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(owner.dataType.name)
            ) {
                // A nullable object lookup can spell the same call in both
                // its pointer and presence expressions. Optional chaining
                // evaluates that owner once, so bind the safe shared pointer
                // before reading either part.
                const temporary =
                    this.context.allocateTemporaryCppName("optional_chain");
                this.context.emit({
                    kind: "declaration",
                    type: `const ${this.context.dataTypes.cppType(owner.dataType)}&`,
                    name: temporary,
                    initializer: owner.cpp,
                    attributes: "[[maybe_unused]] ",
                });
                const bound = this.leafValue(temporary, owner.dataType);
                present = presenceFlagCpp(bound)!;
                presentOwner = {
                    ...plainOwner,
                    cpp: temporary,
                    objectIdentityCpp: bound.objectIdentityCpp!,
                };
            } else {
                present = ownerFound;
                presentOwner = plainOwner;
                snapshotPresentOwner = ts.isCallExpression(access);
            }
        } else if (
            owner.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(owner.dataType.name)
        ) {
            // Stored objects encode absence as an empty shared pointer. A
            // parameter can acquire that representation after its binding
            // was first classified, so derive the presence test from the
            // representation here instead of relying solely on metadata
            // captured at the binding site.
            present = `static_cast<bool>(${owner.cpp})`;
            presentOwner = plainOwner;
        } else {
            return undefined;
        }

        let selected: Value | undefined;
        const selectedLines = this.context.captureEmittedLines(() => {
            if (snapshotPresentOwner) {
                presentOwner = this.context.bindings.pinValueToTemporary(
                    presentOwner,
                    "optional_receiver",
                    ts.isCallExpression(access) ? access.expression : undefined,
                );
            }
            this.context.enterRuntimeControlFlow();
            try {
                selected = read(presentOwner);
            } finally {
                this.context.leaveRuntimeControlFlow();
            }
        });
        if (!selected) {
            // The owner can also be an optional engine handle. Its declared
            // property surface, rather than the plain-data model, owns that
            // read and will retain the same presence predicate.
            return undefined;
        }
        if (selected.kind === "void") {
            return {
                kind: "void",
                cpp: `([&]() {\nif (${present}) {\n${selectedLines.join("\n")}\n${selected.cpp ? `${selected.cpp};` : ""}\n}\n}())`,
            };
        }
        // An element's dataset or style view is no value of its own: it is
        // the owner of the chain's next link (`el?.dataset.key`), which
        // reads it under the presence it carries.
        if (
            selected.kind === "ui-element" &&
            (selected.uiDataset || selected.uiStyle) &&
            selectedLines.length === 0
        )
            return { ...selected, optionalFoundCpp: present };
        const checkerType = this.dataTypeAt(access);
        const checkedSelectedType =
            checkerType?.kind === "optional" ? checkerType.inner : checkerType;
        const selectedType =
            selected.dataType ??
            (checkedSelectedType?.kind === "handle" &&
            selected.kind === checkedSelectedType.handle
                ? checkedSelectedType
                : undefined) ??
            (selected.kind === "number" &&
            checkedSelectedType?.kind === "number"
                ? checkedSelectedType
                : selected.kind === "boolean" &&
                    checkedSelectedType?.kind === "boolean"
                  ? checkedSelectedType
                  : selected.kind === "string" &&
                      (checkedSelectedType?.kind === "string" ||
                          checkedSelectedType?.kind === "enum")
                    ? checkedSelectedType
                    : valueDataType(selected));
        if (!selectedType) {
            // Resolved engine properties can be discovered while probing a
            // condition as a data path, but their resource/value shape is
            // owned by the normal property compiler. Let that surface lower
            // the access so it can preserve both the owner's and property's
            // presence predicates.
            return undefined;
        }
        const selectedPresent = presenceFlagCpp(selected);
        const combinedPresent = selectedPresent
            ? `(${present} && ${selectedPresent})`
            : present;
        // A chain whose member may itself be `null` is `undefined` only when
        // the owner was absent (`Value.slotFoundCpp`).
        const slotFound = (() => {
            const member = ts.isCallExpression(access)
                ? undefined
                : ts.isPropertyAccessExpression(access)
                  ? resolvedSymbol(this.context.checker, access)
                  : undefined;
            const memberType =
                member && (member.flags & ts.SymbolFlags.Optional) === 0
                    ? this.context.checker.getTypeOfSymbol(member)
                    : ts.isCallExpression(access)
                      ? this.context.checker
                            .getResolvedSignature(access)
                            ?.getReturnType()
                      : ts.isElementAccessExpression(access)
                        ? arrayElementType(
                              this.context.checker,
                              this.context.checker.getTypeAtLocation(
                                  access.expression,
                              ),
                          )
                        : undefined;
            if (!memberType || !slotHoldsOnlyNull(memberType)) return undefined;
            const name = this.context.allocateTemporaryCppName("chain_found");
            this.context.emit({
                kind: "declaration",
                type: "const bool",
                name,
                initializer: present,
                attributes: "[[maybe_unused]] ",
            });
            return name;
        })();
        const withSlot = (value: Value): Value => ({
            ...value,
            ...(slotFound ? { slotFoundCpp: slotFound } : {}),
            ...(isJsonValue(value)
                ? { optionalFoundCpp: combinedPresent }
                : {}),
        });
        const impure = selected.impure;
        const optionalResult = (
            type: DataType,
            selectedCpp: string,
            empty: string,
        ): Value => {
            const cppType = this.context.dataTypes.cppType(type);
            if (selectedLines.length === 0 && !impure) {
                return this.leafValue(
                    `(${combinedPresent} ? ${selectedCpp} : ${empty})`,
                    type,
                );
            }
            // Getter lowering may emit an inlined method body. Both those
            // statements and the result expression belong to the present
            // branch, and the condition must not evaluate them twice.
            const result =
                this.context.allocateTemporaryCppName("optional_result");
            const resultCpp = selectedPresent
                ? `(${selectedPresent} ? ${selectedCpp} : ${empty})`
                : selectedCpp;
            this.context.emit({
                kind: "declaration",
                type: cppType,
                name: result,
                initializer: `([&]() -> ${cppType} {
    if (!(${present})) return ${empty};
${selectedLines.map((line) => `    ${line}\n`).join("")}    return ${resultCpp};
}())`,
            });
            this.context.registerNativeTemporary(result, type);
            return this.leafValue(result, type);
        };
        // A required undefined field and a short-circuited read have the same
        // value; owner presence must not turn that value into an engaged payload.
        const nullableType =
            selectedType.kind === "undefined"
                ? selectedType
                : this.context.dataTypes.nullableType(selectedType);
        if (nullableType.kind !== "optional") {
            return withSlot(
                optionalResult(
                    nullableType,
                    selected.cpp,
                    this.context.dataTypes.absentValue(nullableType),
                ),
            );
        }
        const resultType: DataType =
            selectedType.kind === "optional"
                ? selectedType
                : checkerType?.kind === "optional" &&
                    !(
                        selectedType.kind === "vector" &&
                        checkerType.inner.kind === "span"
                    )
                  ? checkerType
                  : nullableType;
        const selectedCpp =
            selectedType.kind === "optional"
                ? selected.cpp
                : this.compileKnownValueForSink(
                      selected,
                      resultType.kind === "optional"
                          ? resultType.inner
                          : resultType,
                      access,
                  );
        this.context.reachJsData();
        return withSlot(
            optionalResult(
                resultType,
                this.context.dataTypes.presentValue(resultType, selectedCpp),
                this.context.dataTypes.absentValue(resultType),
            ),
        );
    }

    /**
     * `owner?.[key](...)` calling a stored function: the chain's absence
     * skips the call (undefined); a present owner reads the element and
     * calls it, a missing one throwing as JavaScript's call does.
     */
    public optionalElementCall(
        owner: Value,
        call: ts.CallExpression,
        access: ts.ElementAccessExpression,
    ): Value | undefined {
        return this.optionalAccess(owner, call, (presentOwner) => {
            const member =
                this.guardableElementRead(presentOwner, access) ??
                this.elementRead(presentOwner, access, "read");
            return member?.kind === "data" &&
                member.dataType?.kind === "function"
                ? this.compileStoredCall(call, member.cpp, member.dataType)
                : undefined;
        });
    }

    private optionalPropertyRead(
        owner: Value,
        access: ts.PropertyAccessExpression,
    ): Value | undefined {
        return this.optionalAccess(
            owner,
            access,
            (presentOwner) =>
                this.propertyRead(presentOwner, access) ??
                this.context.propertyAccess.readResolvedProperty(
                    presentOwner,
                    access,
                ),
        );
    }

    private optionalElementRead(
        owner: Value,
        access: ts.ElementAccessExpression,
    ): Value | undefined {
        return this.optionalAccess(
            owner,
            access,
            (presentOwner) =>
                this.guardableElementRead(presentOwner, access) ??
                this.elementRead(presentOwner, access, "read"),
        );
    }

    /**
     * Index a static table expression supplied by another lowering rewrite.
     * Keeping the original owner node matters: TypeScript's checker cannot
     * resolve symbols on a freshly synthesized element-access parent.
     */
    public compileMaterializedElementAccess(
        ownerExpression: ts.Expression,
        indexExpression: ts.Expression,
    ): Value | undefined {
        if (this.isStaticIndex(indexExpression)) {
            return undefined;
        }
        // A selected arm need not be a name: any compile-time tuple indexes.
        const owner =
            this.runtimeIndexedOwner(ownerExpression, indexExpression) ??
            this.materializeKnownTuple(ownerExpression);
        if (!owner) {
            return undefined;
        }
        return this.elementRead(
            owner,
            ts.factory.createElementAccessExpression(
                ownerExpression,
                indexExpression,
            ),
        );
    }

    public materializeKnownTuple(
        expression: ts.Expression,
        knownValue?: Value,
    ): Value | undefined {
        const known = knownValue ?? this.context.compileValue(expression);
        if (
            known.kind === "data" &&
            (known.dataType?.kind === "vector" ||
                known.dataType?.kind === "span")
        )
            return known;
        if (known.kind !== "tuple") {
            return undefined;
        }
        const element = this.knownTupleElement(expression, known);
        if (!element) {
            return undefined;
        }
        const unwrapped = this.context.unwrap(expression);
        const symbol = ts.isIdentifier(unwrapped)
            ? resolvedSymbol(this.context.checker, unwrapped)
            : undefined;
        const declaration = symbol?.declarations?.[0] ?? unwrapped;
        let local = false;
        for (
            let current: ts.Node | undefined = declaration.parent;
            current && !ts.isSourceFile(current);
            current = current.parent
        ) {
            if (ts.isFunctionLike(current)) {
                local = true;
                break;
            }
        }
        if (
            local ||
            !(known.tupleElements ?? []).every((entry) =>
                this.knownValueFitsSink(entry, element, expression, true),
            )
        ) {
            if (
                ts.isVariableDeclaration(declaration) &&
                declaration.initializer &&
                ts.isIdentifier(unwrapped) &&
                this.context.bindings.lookupOptional(unwrapped)?.kind ===
                    "tuple"
            )
                throw new DynamicBindingStorageRequired(declaration, "array");
            const values = (known.tupleElements ?? []).map((entry) =>
                this.compileKnownValueForSink(entry, element, expression),
            );
            this.context.reachJsData();
            return {
                kind: "data",
                cpp:
                    `bbl::js::Array<${this.context.dataTypes.cppType(element)}>{` +
                    `${values.join(", ")}}`,
                dataType: { kind: "vector", element },
                freshData: true,
            };
        }
        const reference = this.context.dataTypes.registerConstantArray(
            declaration,
            ts.isIdentifier(unwrapped) ? unwrapped.text : "static_values",
            this.context.dataTypes.cppType(element),
            (known.tupleElements ?? []).map((entry) =>
                this.compileKnownValueForSink(
                    this.constantInitializerValue(entry),
                    element,
                    expression,
                ),
            ),
            this.context.dataTypes.constantAllocates(element),
        );
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: reference,
            dataType: { kind: "span", element },
        };
    }

    /**
     * The element type a compile-time tuple takes as a native array: the
     * one its expression declares, or the one every element shares, provided
     * every element fits that storage.
     */
    public knownTupleElement(
        expression: ts.Expression,
        known: Value,
    ): DataType | undefined {
        const container = this.dataTypeAt(expression);
        const sourceType = this.context.checker.getTypeAtLocation(expression);
        const tupleElement = this.context.checker.isTupleType(sourceType)
            ? arrayElementType(this.context.checker, sourceType)
            : undefined;
        const declaredElement =
            container?.kind === "vector" || container?.kind === "span"
                ? container.element
                : tupleElement
                  ? this.context.dataTypes.fromTsType(tupleElement, expression)
                  : undefined;
        const inferred = declaredElement
            ? []
            : (known.tupleElements ?? []).map((entry) =>
                  representedResultType(this.context.dataTypes, entry),
              );
        const first = inferred[0];
        const inferredElement =
            first &&
            inferred.every(
                (candidate) =>
                    candidate !== undefined && dataTypesEqual(candidate, first),
            )
                ? first
                : undefined;
        let element = declaredElement ?? inferredElement;
        if (!element) {
            return undefined;
        }
        const retained = this.retainedResultType(
            known,
            { kind: "vector", element },
            expression,
        );
        if (retained.kind === "vector") element = retained.element;
        if (
            !(known.tupleElements ?? []).every((entry) =>
                this.knownValueFitsSink(entry, element, expression, false),
            )
        ) {
            // Runtime storage can represent callback literals before they
            // have a native value. Probe the actual sink without leaking its
            // emitted statements or generated types into the chosen path.
            const fits = this.context.probeEmission(
                () => {
                    try {
                        for (const entry of known.tupleElements ?? [])
                            this.compileKnownValueForSink(
                                entry,
                                element,
                                expression,
                            );
                        return true;
                    } catch (error) {
                        if (error instanceof CompileError) return false;
                        throw error;
                    }
                },
                () => false,
            );
            if (!fits) return undefined;
        }
        return element;
    }

    /** Preserve represented owners in typed aggregate results. */
    public retainedResultType(
        source: Value,
        type: DataType,
        node: ts.Node,
    ): DataType {
        const actual =
            source.dataType?.kind === "optional"
                ? source.dataType.inner
                : source.dataType;
        const declared = type.kind === "optional" ? type.inner : type;
        if (
            declared.kind === "handle" &&
            isEngineScopedHandleKind(declared.handle) &&
            source.engineOwnerParameter &&
            (source.kind === declared.handle ||
                (actual?.kind === "handle" &&
                    actual.handle === declared.handle))
        )
            this.context.dataTypes.requireEngineOwnerStorage(
                source.engineOwnerParameter,
            );
        if (
            (type.kind === "vector" || type.kind === "span") &&
            type.element.kind === "handle"
        ) {
            const element = type.element;
            const candidates =
                source.kind === "tuple"
                    ? source.tupleElements?.map((value) => value.dataType)
                    : actual?.kind === "vector" || actual?.kind === "span"
                      ? [actual.element]
                      : undefined;
            if (
                candidates?.some(
                    (candidate) =>
                        candidate?.kind === "handle" &&
                        candidate.handle === element.handle &&
                        candidate.ownedEngine,
                )
            )
                return { ...type, element: { ...element, ownedEngine: true } };
        }
        if (
            actual?.kind === "handle" &&
            actual.ownedEngine &&
            declared.kind === "handle" &&
            actual.handle === declared.handle
        )
            return type.kind === "optional"
                ? { ...type, inner: actual }
                : actual;
        if (
            declared.kind === "struct" &&
            (isOpaqueReference(actual) || actual?.kind === "event-target")
        )
            return source.dataType!;
        if (
            isJsonValue(source) &&
            (type.kind === "struct" ||
                type.kind === "vector" ||
                type.kind === "map" ||
                type.kind === "json")
        ) {
            this.requireDocumentRecord(type);
            return source.dataType;
        }
        if (type.kind === "product" && source.dataType?.kind === "vector")
            return source.dataType;
        if (source.kind === "tuple" && type.kind === "product") {
            const elements = type.elements.map((element, index) => {
                const value = source.tupleElements?.[index];
                return value
                    ? this.retainedResultType(value, element, node)
                    : element;
            });
            return elements.some(
                (element, index) =>
                    !dataTypesEqual(element, type.elements[index]!),
            )
                ? { ...type, elements }
                : type;
        }
        if (type.kind !== "struct") return type;
        const actualFields =
            actual?.kind === "struct" && actual.name !== type.name
                ? new Map(
                      this.context.dataTypes
                          .structFields(actual.name, node, "accessors")
                          .map((field) => [field.sourceName, field.type]),
                  )
                : undefined;
        if (source.kind !== "record" && !actualFields) return type;
        const fields = this.context.dataTypes.structFields(
            type.name,
            node,
            "accessors",
        );
        // The fields whose resources need their engine, demanded in one replay.
        const owned: DataStructField[] = [];
        const represented = fields.map((field) => {
            const actualField = actualFields?.get(field.sourceName);
            const value =
                source.recordProperties?.[field.sourceName] ??
                (actualField
                    ? { kind: "data" as const, cpp: "", dataType: actualField }
                    : undefined);
            // A compile-time tuple builds the field's own array from its
            // lanes, so the declared element storage holds them.
            const candidate =
                value && value.kind !== "tuple"
                    ? this.retainedResultType(value, field.type, node)
                    : field.type;
            // A resource with its own process-wide identity (not an engine
            // slot) needs no engine owner in a plain declared field.
            const candidateHandle =
                candidate.kind === "optional" ? candidate.inner : candidate;
            const fieldHandle =
                field.type.kind === "optional" ? field.type.inner : field.type;
            const retained =
                candidateHandle.kind === "handle" &&
                candidateHandle.ownedEngine &&
                !isEngineScopedHandleKind(candidateHandle.handle) &&
                fieldHandle.kind === "handle" &&
                !fieldHandle.ownedEngine &&
                fieldHandle.handle === candidateHandle.handle &&
                // The plain field stores the very handle the pair holds.
                storesOneHandle(fieldHandle.handle) &&
                this.context.dataTypes.cppType(fieldHandle) ===
                    handleCppType(fieldHandle.handle)
                    ? field.type
                    : candidate;
            // An array of resources owns each element's engine, as one
            // resource does: the declared field stores it with its owner.
            if (
                dropsResourceEngine(retained, field.type) &&
                field.declarations?.length
            )
                owned.push(field);
            return {
                ...field,
                type: retained,
                ...(!dataTypesEqual(retained, field.type) &&
                retained.kind !== "optional" &&
                (isOpaqueReference(retained) ||
                    retained.kind === "event-target")
                    ? { optionalProperty: false, defaultWhenMissing: false }
                    : {}),
            };
        });
        this.context.dataTypes.requireEngineFieldsStorage(
            owned,
            () => node,
            true,
        );
        return represented.some(
            (field, index) => !dataTypesEqual(field.type, fields[index]!.type),
        )
            ? this.context.dataTypes.ownedRecordType(represented, type)
            : type;
    }

    /**
     * The owner an entry program's unowned handles share where no element
     * names one: raw DOM element storage belongs to the document realm, and
     * other handles to the program's one default engine, as each element
     * `leafValue` reconstructs does.
     */
    private unownedHandleOwner(element: DataType<"handle">): Value | undefined {
        return element.handle === "ui-element" ||
            (belongsToEntryEngine(element.handle) &&
                this.context.defaultEngine() !== undefined)
            ? this.leafValue(`${handleCppType(element.handle)}{}`, element)
            : undefined;
    }

    public knownValueFitsSink(
        value: Value,
        sink: DataType,
        node: ts.Node,
        staticOnly = false,
    ): boolean {
        if (staticOnly && value.impure) return false;
        if (
            !staticOnly &&
            value.dataType &&
            this.spanCompatible(value.dataType, sink)
        )
            return true;
        if (
            !staticOnly &&
            sink.kind === "bufferview" &&
            value.dataType &&
            (value.dataType.kind === "dataview" ||
                isTypedArrayType(value.dataType))
        )
            return true;
        switch (sink.kind) {
            case "handle":
                return !staticOnly && value.kind === sink.handle;
            case "json":
                // A dynamic value holds a scalar as the scalar's own sink does.
                return (
                    value.kind === "json-null" ||
                    (!staticOnly && isJsonValue(value)) ||
                    (["number", "boolean", "string"] as const).some((kind) =>
                        this.knownValueFitsSink(
                            value,
                            { kind },
                            node,
                            staticOnly,
                        ),
                    )
                );
            case "union":
                return sink.members.some((member) =>
                    this.knownValueFitsSink(value, member, node, staticOnly),
                );
            case "number":
                return staticOnly
                    ? value.staticNumber !== undefined
                    : value.kind === "number";
            case "boolean":
                return staticOnly
                    ? value.staticBoolean !== undefined
                    : value.kind === "boolean";
            case "string":
                return staticOnly
                    ? value.staticString !== undefined
                    : value.kind === "string";
            case "enum":
                return (
                    (value.staticString !== undefined &&
                        this.context.dataTypes
                            .enumMembers(sink.name)
                            .includes(value.staticString)) ||
                    (!staticOnly &&
                        value.dataType?.kind === "enum" &&
                        dataTypesEqual(value.dataType, sink))
                );
            case "optional":
                return (
                    value.kind === "json-null" ||
                    this.knownValueFitsSink(value, sink.inner, node, staticOnly)
                );
            case "tuple":
                return (
                    value.kind === "tuple" &&
                    value.tupleElements?.length === sink.arity &&
                    value.tupleElements.every((entry) =>
                        this.knownValueFitsSink(
                            entry,
                            { kind: "number" },
                            node,
                            staticOnly,
                        ),
                    )
                );
            case "product":
                return (
                    value.kind === "tuple" &&
                    value.tupleElements?.length === sink.elements.length &&
                    value.tupleElements.every((entry, index) =>
                        this.knownValueFitsSink(
                            entry,
                            sink.elements[index]!,
                            node,
                            staticOnly,
                        ),
                    )
                );
            case "vector":
            case "span":
                // A numeric tuple is a number array with the same identity.
                if (
                    !staticOnly &&
                    value.kind === "data" &&
                    value.dataType?.kind === "tuple"
                )
                    return (
                        sink.kind === "vector" && sink.element.kind === "number"
                    );
                return (
                    value.kind === "tuple" &&
                    (value.tupleElements ?? []).every((entry) =>
                        this.knownValueFitsSink(
                            entry,
                            sink.element,
                            node,
                            staticOnly,
                        ),
                    )
                );
            case "struct":
                if (
                    value.kind === "json-null" &&
                    this.context.dataTypes.isReferenceStruct(sink.name)
                )
                    return true;
                return (
                    value.kind === "record" &&
                    this.context.dataTypes
                        .structFields(sink.name, node, "accessors")
                        .every((field) => {
                            if (field.accessor) return false;
                            const property =
                                value.recordProperties?.[field.sourceName];
                            return property
                                ? this.knownValueFitsSink(
                                      property,
                                      field.type,
                                      node,
                                      staticOnly,
                                  )
                                : field.defaultWhenMissing === true ||
                                      field.type.kind === "optional";
                        })
                );
            default:
                return false;
        }
    }

    /** After the static sink proof, discard local spellings from namespace initializers. */
    private constantInitializerValue(value: Value): Value {
        const constant = staticScalarValue(value, (text) =>
            this.context.cppString(text),
        );
        if (constant) return constant;
        if (value.kind === "tuple")
            return {
                kind: "tuple",
                cpp: "",
                tupleElements: (value.tupleElements ?? []).map((entry) =>
                    this.constantInitializerValue(entry),
                ),
            };
        if (value.kind === "record")
            return {
                kind: "record",
                cpp: "",
                recordProperties: Object.fromEntries(
                    Object.entries(value.recordProperties ?? {}).map(
                        ([key, entry]) => [
                            key,
                            this.constantInitializerValue(entry),
                        ],
                    ),
                ),
            };
        return value;
    }

    private staticTypedArrayLength(
        access: ts.PropertyAccessExpression,
    ): number | undefined {
        if (access.name.text !== "length") {
            return undefined;
        }
        return this.staticTypedArrayLengthOf(access.expression);
    }

    /**
     * The length of a typed array whose construction is statically
     * resolvable — `new Float32Array(16)` or a literal-seeded
     * constructor. A typed array never resizes, so this length also
     * bounds every later element access.
     */
    private staticTypedArrayLengthOf(
        expression: ts.Expression,
    ): number | undefined {
        return this.typedArrayConstructionLength(
            this.context.resolveStaticExpression(expression),
        );
    }

    /**
     * The construction length of a `const`-bound typed array, read off
     * its declaration. Sound for the in-bounds proof alone: a typed
     * array never resizes and `const` bars rebinding, so element
     * writes through the binding cannot change its length. Kept off
     * the `.length` read path, which must keep emitting the live read.
     */
    private declaredConstTypedArrayLength(
        expression: ts.Expression,
    ): number | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (!ts.isIdentifier(unwrapped)) {
            return undefined;
        }
        const declarations =
            resolvedSymbol(this.context.checker, unwrapped)?.declarations ?? [];
        if (declarations.length !== 1) {
            return undefined;
        }
        const declaration = declarations[0]!;
        if (
            !ts.isVariableDeclaration(declaration) ||
            !ts.isVariableDeclarationList(declaration.parent) ||
            variableKind(declaration.parent) !== "const" ||
            declaration.initializer === undefined
        ) {
            return undefined;
        }
        return this.typedArrayConstructionLength(
            this.context.unwrap(declaration.initializer),
        );
    }

    private typedArrayConstructionLength(
        source: ts.Expression,
    ): number | undefined {
        if (
            !ts.isNewExpression(source) ||
            !TYPED_ARRAY_KINDS.has(
                this.context.libraryGlobal(source.expression) ?? "",
            ) ||
            source.arguments?.length !== 1
        ) {
            return undefined;
        }
        const argument = this.context.resolveStaticExpression(
            argumentAt(source, 0),
        );
        if (ts.isArrayLiteralExpression(argument)) {
            return argument.elements.length;
        }
        const count = staticNumberValue(this.context, argument);
        return count !== undefined && Number.isInteger(count) && count >= 0
            ? count
            : undefined;
    }

    private isStaticIndex(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (ts.isIdentifier(unwrapped)) {
            const bound = this.context.bindings.lookupOptional(unwrapped);
            if (bound) {
                return (
                    bound.kind === "number" && bound.staticNumber !== undefined
                );
            }
        }
        const resolved = this.context.resolveStaticExpression(unwrapped);
        return this.isStaticLeafNumber(resolved);
    }

    /**
     * Applies the checker's null narrowing to a declaration initializer:
     * when the declared binding's type is the non-null inner type of an
     * optional storage value, the copy dereferences the optional.
     */
    public narrowForDeclaration(value: Value, bindingName: ts.Node): Value {
        if (
            value.kind !== "data" ||
            value.dataType?.kind !== "optional" ||
            value.preserveUncheckedLookup
        ) {
            return value;
        }
        const declared = this.context.dataTypes.fromTsType(
            this.context.checker.getTypeAtLocation(bindingName),
            bindingName,
        );
        if (
            declared &&
            declared.kind !== "optional" &&
            dataTypesEqual(declared, value.dataType.inner)
        ) {
            return this.presentOptionalValue(value, declared);
        }
        return value;
    }

    /**
     * An optional a member access or an iteration reads through -- narrowed
     * by a guard the data types do not follow, declared present for an
     * implementation that may still produce nothing, or typed by a
     * JavaScript source -- as its present value, whose read throws when it
     * is absent, as JavaScript's member access and iteration do. Any other
     * value is returned as it is.
     */
    private presentForAccess(value: Value): Value {
        return value.dataType?.kind === "optional"
            ? this.presentOptionalValue(value, value.dataType.inner)
            : value;
    }

    private presentOptionalValue(value: Value, inner: DataType): Value {
        return this.projectedNativeValue(
            value,
            optionalValueCpp(value.cpp),
            inner,
        );
    }

    /**
     * The function a call reads from a union slot TypeScript narrowed to
     * its one function arm (`typeof f === "function" ? f() : f`). The call
     * checks the arm it reads: any other is not callable (a TypeError). An
     * optional slot so narrowed is present: the callee's type admits no
     * absence.
     */
    public unionFunctionMember(
        value: Value,
        callee: ts.Expression,
    ): (Value & { dataType: DataType<"function"> }) | undefined {
        const type = presentDataType(value.dataType);
        if (type?.kind !== "union") return undefined;
        const calleeType = this.context.checker.getTypeAtLocation(callee);
        // Beside other function arms, the arm of the signature the callee's
        // own type gives it (one method each record shape declares apart).
        const index = functionArmIndex(type, () =>
            this.context.dataTypes.fromStoredTsType(calleeType, callee),
        );
        const member = type.members[index];
        if (
            member?.kind !== "function" ||
            callSignatures(this.context.checker, calleeType, "exact").length ===
                0
        )
            return undefined;
        this.context.reachJsData();
        const present =
            type === value.dataType
                ? value
                : this.presentOptionalValue(value, type);
        return {
            ...this.projectedNativeValue(
                present,
                `bbl::js::function_member<${index}>(${present.cpp})`,
                member,
            ),
            dataType: member,
        };
    }

    /**
     * A call of a callable record (`binding()`, a function object given
     * properties by `Object.assign`): its own call, read through the record
     * once its reference is read.
     */
    public compileCallableRecordCall(
        call: ts.CallExpression,
        value: Value,
    ): Value | undefined {
        const callable = this.callableRecordSnapshot(value, value.dataType);
        return (
            callable &&
            this.compileStoredCall(
                call,
                `${callable.record}->${callMember}`,
                callable.callType,
                callable.record,
            )
        );
    }

    /**
     * `owner.member?.(...)` calling a callable record (a function with
     * properties) the member may not hold: an absent record, or an absent
     * owner (`receiver`), skips the call; a present one runs its call.
     */
    public compileOptionalCallableRecordCall(
        call: ts.CallExpression,
        value: Value,
        receiver?: string,
    ): Value | undefined {
        const type = value.dataType;
        const optional = type?.kind === "optional";
        const callable = this.callableRecordSnapshot(
            value,
            optional ? type.inner : type,
        );
        if (!callable) return undefined;
        const { record } = callable;
        const present = optional ? optionalPresentCpp(record) : record;
        const held = optional ? optionalValueCpp(record) : record;
        return this.compileOptionalStoredCall(
            call,
            `${held}->${callMember}`,
            callable.callType,
            receiver ? `(${receiver}) && ${present}` : present,
        );
    }

    /**
     * The call of the callable record `value` holds as a `struct` record of
     * `type`, and the temporary its reference is read into; undefined for a
     * value that holds no callable record.
     */
    private callableRecordSnapshot(
        value: Value,
        type: DataType | undefined,
    ): { record: string; callType: DataType<"function"> } | undefined {
        const callType =
            value.kind === "data" && type?.kind === "struct"
                ? this.context.dataTypes.structCall(type.name)
                : undefined;
        if (!callType) return undefined;
        this.context.useNativeValue(value);
        const record = this.context.allocateTemporaryCppName("callable_record");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: record,
            initializer: snapshotReadCpp(value),
        });
        return { record, callType };
    }

    /** A narrowed payload owns a snapshot of that payload, not its carrier. */
    private projectedNativeValue(
        value: Value,
        cpp: string,
        type: DataType,
    ): Value {
        // A getter or returned carrier dies at the end of this expression.
        // Retain its payload before a consumer binds a reference to it.
        const ownsPayload =
            !readsNativeStorage(value) && value.ownedCpp === undefined;
        const present = withNativeMetadata(
            this.leafValue(
                ownsPayload ? `bbl::js::snapshot_value(${cpp})` : cpp,
                type,
            ),
            value,
        );
        if (ownsPayload) {
            delete writable(present).nativeLvalue;
            writable(present).nativeOwnedRvalue = true;
        } else {
            writable(present).nativeLvalue = true;
            delete writable(present).nativeOwnedRvalue;
        }
        if (cppIdentifierPattern.test(value.cpp))
            writable(present).stableOwnerCpp = value.cpp;
        if (value.ownedCpp !== undefined) {
            writable(present).ownedCpp = `bbl::js::snapshot_value(${cpp})`;
        } else {
            delete writable(present).ownedCpp;
        }
        return present;
    }

    /**
     * A nullable the source has already guarded, as the value it was
     * narrowed to.
     *
     * The narrowing is the checker's, read through this repository's own
     * type mapping rather than a `TypeFlags` test, so it holds for any
     * inner type rather than for numbers alone. Shared with the static
     * evaluator, which needs the same answer where a guarded optional
     * reaches a numeric position -- `simulatedFrames >=
     * captureAfterFrames` after `captureAfterFrames !== null` is how
     * every physics scene compares its freeze counter.
     */
    /**
     * A member call `run` lowers on its evaluated receiver `owner`: under
     * the chain's guard when the call is `owner?.m()` or continues a chain
     * whose absence reached `owner` (`a?.b.stream.getTracks()`), else on
     * the receiver narrowed present: one no type narrows (a JavaScript
     * source's) is read as a member access reads it, throwing when absent.
     */
    public chainReceiverCall(
        owner: Value,
        callee: MemberAccess,
        call: ts.CallExpression,
        run: (present: Value) => Value | undefined,
    ): Value | undefined {
        return callee.questionDotToken ||
            (ts.isOptionalChain(callee) && owner.dataType?.kind === "optional")
            ? this.optionalAccess(owner, call, run)
            : run(
                  this.presentForAccess(
                      this.narrowOptional(owner, callee.expression),
                  ),
              );
    }

    /**
     * A reference struct spells an absent object as its null reference
     * (`truthinessCondition`). Read from `expression`, where the checker
     * proves it present (`provenPresent`), it holds an object: the value
     * states its truthiness, so a parameter that admits `undefined` keeps
     * knowing it is there.
     */
    public presentReference(value: Value, expression: ts.Expression): Value {
        if (
            value.kind !== "data" ||
            value.dataType?.kind !== "struct" ||
            value.truthinessCpp !== undefined ||
            !this.context.dataTypes.isReferenceStruct(value.dataType.name) ||
            !provenPresent(this.context.checker.getTypeAtLocation(expression))
        )
            return value;
        return { ...value, truthinessCpp: "true" };
    }

    /**
     * A value of a native union (a record beside a primitive, nullable or
     * not) as the document it boxes into, whose own keys and values are
     * those of the member it holds, as an enumeration reads them; any
     * other value as it is.
     */
    public nativeUnionDocument(value: Value, node: ts.Node): Value {
        const dataType =
            value.kind === "data" && value.dataType?.kind === "optional"
                ? value.dataType.inner
                : value.dataType;
        if (value.kind !== "data" || dataType?.kind !== "union") return value;
        const json: DataType = { kind: "json" };
        this.context.reachJson();
        return this.leafValue(
            this.compileKnownValueForSink(value, json, node),
            json,
        );
    }

    public narrowOptional(
        value: Value,
        expression: ts.Expression | ts.BindingName,
        assertedNonNull = false,
        expectedType?: DataType,
    ): Value {
        if (value.kind === "data" && value.dataType?.kind === "union") {
            const narrowed = expectedType ?? this.dataTypeAt(expression);
            const index = this.narrowedUnionMemberIndex(
                value.dataType,
                narrowed,
                expression,
            );
            if (index >= 0) {
                const member = value.dataType.members[index]!;
                const projected = this.projectedNativeValue(
                    value,
                    `std::get<${index}>(${value.cpp})`,
                    member,
                );
                // The array arm is the array the union's element facts
                // describe: writes through it reach them.
                return member.kind === "vector"
                    ? { ...projected, ...elementFacts(value) }
                    : projected;
            }
            if (!this.sharesSomeMembers(value.dataType, narrowed)) return value;
            const members = compileDataValueSink(
                narrowed,
                this,
                value,
                expression,
            );
            return members === undefined
                ? value
                : this.leafValue(members, narrowed);
        }
        if (value.kind !== "data" || value.dataType?.kind !== "optional") {
            return value;
        }
        const narrowed = expectedType ?? this.dataTypeAt(expression);
        const inner = value.dataType.inner;
        if (
            !assertedNonNull &&
            value.preserveUncheckedLookup &&
            inner.kind === "union" &&
            narrowed &&
            dataTypesEqual(narrowed, inner)
        )
            return value;
        if (
            assertedNonNull ||
            ((!value.preserveUncheckedLookup || inner.kind !== "number") &&
                ((narrowed &&
                    narrowed.kind !== "optional" &&
                    (dataTypesEqual(narrowed, inner) ||
                        (narrowed.kind === "handle" &&
                            inner.kind === "handle" &&
                            narrowed.handle === inner.handle) ||
                        this.spanCompatible(inner, narrowed) ||
                        (["string", "enum"].includes(inner.kind) &&
                            ["string", "enum"].includes(narrowed.kind)))) ||
                    (inner.kind === "union" &&
                        (this.narrowedUnionMemberIndex(
                            inner,
                            narrowed,
                            expression,
                        ) >= 0 ||
                            this.sharesSomeMembers(inner, narrowed))) ||
                    // Array.isArray widens a readonly array to any[]: the
                    // optional array it guarded is present.
                    (expectedType === undefined &&
                        ["vector", "span", "tuple"].includes(inner.kind) &&
                        this.context.checker.isArrayType(
                            this.context.checker.getTypeAtLocation(expression),
                        )) ||
                    // A typed array the checker's flow proves present
                    // (`if (!indices) continue;`) under a wider view type.
                    (expectedType === undefined &&
                        ([...TYPED_ARRAY_KINDS.values()].some(
                            (kind) => kind === inner.kind,
                        ) ||
                            // A stored node handle the checker narrows to
                            // its concrete family (`TransformNode`), a
                            // stored DOM event target, or a stored event
                            // under a structural view of it.
                            inner.kind === "handle" ||
                            inner.kind === "event-target" ||
                            inner.kind === "platform-event") &&
                        provenPresent(
                            this.context.checker.getTypeAtLocation(expression),
                        ))))
        ) {
            return this.narrowOptional(
                this.presentOptionalValue(value, inner),
                expression,
                false,
                expectedType,
            );
        }
        return value;
    }

    /**
     * Whether `narrowed` is the union of some of `type`'s members, each one
     * storage a copy shares (or a scalar): a union slot the checker types as
     * those members alone (one lane of a tuple array, stored as every lane's
     * union) reads as their union, the same objects the slot holds.
     */
    private sharesSomeMembers(
        type: DataType<"union">,
        narrowed: DataType | undefined,
    ): narrowed is DataType<"union"> {
        return (
            narrowed?.kind === "union" &&
            narrowed.members.length < type.members.length &&
            narrowed.members.every(
                (member) =>
                    (this.sharesObjectStorage(member) ||
                        isScalarDataType(member)) &&
                    type.members.some((stored) =>
                        dataTypesEqual(stored, member),
                    ),
            )
        );
    }

    /**
     * A union the checker narrows to its several record members
     * (`result === "carried" ? null : result`) stored as one record type:
     * each record arm converts as that type stores it, and an arm the
     * narrowing excluded is not held there (selecting it throws, as
     * `std::get` does). Undefined unless the narrowed type is exactly as
     * many object types as the union has record members, two or more.
     */
    private recordArmsCpp(
        value: Value,
        union: DataType<"union">,
        dataType: DataType<"struct">,
        narrowing: ts.Expression,
        node: ts.Node,
    ): string | undefined {
        const arms = union.members.flatMap((member, index) =>
            member.kind === "struct" ? [{ member, index }] : [],
        );
        if (arms.length < 2) return undefined;
        const admitted = unionMembers(
            this.context.checker.getNonNullableType(
                this.context.checker.getTypeAtLocation(narrowing),
            ),
        );
        if (
            admitted.length !== arms.length ||
            admitted.some((type) => (type.flags & ts.TypeFlags.Object) === 0)
        )
            return undefined;
        const source = this.context.allocateTemporaryCppName("record_arms");
        const cases = arms.map(({ member, index }) => {
            let converted = "";
            const lines = this.context.captureEmittedLines(() => {
                converted = this.compileKnownValueForSink(
                    this.leafValue(`std::get<${index}>(${source})`, member),
                    dataType,
                    node,
                );
            });
            return (
                `    if (${source}.index() == ${index}) {\n` +
                lines.map((line) => `        ${line}\n`).join("") +
                `        return ${converted};\n    }\n`
            );
        });
        return (
            `([&]() -> ${this.context.dataTypes.cppType(dataType)} {\n` +
            `    const auto& ${source} = ${value.cpp};\n` +
            cases.join("") +
            `    throw std::bad_variant_access{};\n}())`
        );
    }

    private narrowedUnionMemberIndex(
        type: DataType<"union">,
        narrowed: DataType | undefined,
        expression?: ts.Expression | ts.BindingName,
    ): number {
        const exact = type.members.findIndex(
            (member) =>
                narrowed &&
                (dataTypesEqual(member, narrowed) ||
                    (member.kind === "handle" &&
                        narrowed.kind === "handle" &&
                        member.handle === narrowed.handle) ||
                    this.spanCompatible(member, narrowed) ||
                    (member.kind === "string" && narrowed.kind === "enum")),
        );
        if (exact >= 0) return exact;
        // A narrowing to a function (`typeof value === "function"`) leaves
        // the union's one function member, whichever signature spells it.
        if (narrowed?.kind === "function") {
            const sole = soleMemberIndex(type, "function");
            if (sole >= 0) return sole;
        }
        // A record held under another record type of the same storage (a
        // method's fresh literal read through its interface's `readonly`
        // fields) is that member.
        if (narrowed?.kind === "struct") {
            const stored = type.members.flatMap((member, index) =>
                member.kind === "struct" &&
                this.context.dataTypes.storesSameLayout(
                    member.name,
                    narrowed.name,
                )
                    ? [index]
                    : [],
            );
            if (stored.length === 1) return stored[0]!;
        }
        // `(value as { name: string })` asserts a record view of a union
        // holding one record type: the read is that member's, and a value
        // holding another member throws where it is selected.
        if (
            expression &&
            ts.isExpression(expression) &&
            narrowed?.kind === "struct" &&
            assertsType(expression)
        ) {
            const record = soleRecordMember(type);
            if (record) return record.index;
        }
        // Array.isArray widens readonly arrays to any[] in lib.d.ts. The
        // represented union still supplies the element type when exactly one
        // member is an array; several array alternatives require more evidence.
        if (
            !expression ||
            !this.context.checker.isArrayType(
                this.context.checker.getTypeAtLocation(expression),
            )
        )
            return -1;
        let candidate = -1;
        for (const [index, member] of type.members.entries()) {
            if (
                member.kind !== "vector" &&
                member.kind !== "span" &&
                member.kind !== "tuple" &&
                member.kind !== "product" &&
                member.kind !== "table"
            )
                continue;
            if (candidate >= 0) return -1;
            candidate = index;
        }
        return candidate;
    }

    /**
     * A read every member of a data union answers, lowered once over each
     * member's own storage and selected at run time by the member the union
     * holds (`std::visit`), as JavaScript reads the property or element of
     * whichever object the binding refers to. Every member's read must have
     * one result type; a member without the read refuses through `read`.
     */
    private unionMemberRead(
        owner: Value,
        members: readonly DataType[],
        node: ts.Node,
        read: (member: Value) => Value,
        captures: readonly NativeCaptureBinding[] = owner.nativeCaptures ?? [],
    ): Value {
        const parameter = this.context.allocateTemporaryCppName("union_member");
        let resultType: DataType | undefined;
        const arms = members.map((member) => {
            let body = "";
            const lines = this.context.captureEmittedLines(() => {
                const result = read(this.leafValue(parameter, member));
                const type = valueDataType(result);
                if (
                    !type ||
                    result.optionalFoundCpp !== undefined ||
                    result.slotFoundCpp !== undefined ||
                    (resultType && !dataTypesEqual(resultType, type))
                )
                    this.context.fail(
                        node,
                        "A read through a data union requires one result " +
                            "type across its members.",
                    );
                resultType = type;
                body = `return ${this.compileKnownValueForSink(result, type, node)};`;
            });
            return { member, body: [...lines, body].join(" ") };
        });
        const resultCpp = this.context.dataTypes.cppType(resultType!);
        const memberType = `${parameter}_type`;
        const visitor =
            new Set(arms.map((arm) => arm.body)).size === 1
                ? arms[0]!.body
                : `using ${memberType} = std::decay_t<decltype(${parameter})>; ` +
                  arms
                      .map((arm, index) =>
                          index === arms.length - 1
                              ? `{ ${arm.body} }`
                              : `if constexpr (std::is_same_v<${memberType}, ` +
                                `${this.context.dataTypes.cppType(arm.member)}>) { ${arm.body} } else `,
                      )
                      .join("");
        return {
            ...this.leafValue(
                `std::visit([&](const auto& ${parameter}) -> ${resultCpp} { ${visitor} }, ${owner.cpp})`,
                resultType!,
            ),
            nativeCaptures: captures,
        };
    }

    /** `unionMemberRead` over a value held as a data union; undefined for any other value. */
    public readThroughUnion(
        owner: Value,
        node: ts.Node,
        read: (member: Value) => Value,
    ): Value | undefined {
        return owner.kind === "data" && owner.dataType?.kind === "union"
            ? this.unionMemberRead(owner, owner.dataType.members, node, read)
            : undefined;
    }

    /**
     * `left ?? right` over the data model — the general operator, taken
     * after the handle-collection concept and the static-record fold have
     * both declined.
     *
     * Three arms, decided by the left operand's own shape:
     *
     *  - a handle a search produced (`optionalFoundCpp`) selects on its
     *    found flag — a generation-resolved find is the result outright,
     *    a loaded search emits the ternary, and a fallback that can
     *    itself miss composes its flag into the result's;
     *  - an `optional(T)` left evaluates once into a temporary and
     *    selects natively. Scalar alternatives use the expression's joined
     *    type;
     *  - a left the model already proves non-nullish (a number, boolean,
     *    string, or non-optional data value) IS the result, and the dead
     *    right side is discarded exactly as JavaScript never evaluates
     *    it.
     *
     * In both selecting arms the right side and its preparation stay inside
     * the selection, so they are evaluated only when the left is nullish.
     * Anything else returns undefined and the caller's refusal names the
     * routes.
     */
    /** Whether a reference struct spelled `cpp` holds an object: the one presence spelling a leaf derives. */
    private referencePresence(cpp: string): string {
        return `static_cast<bool>(${cpp})`;
    }

    /**
     * Compiles one arm of a short circuit (`??`, `||`, `?:`) as runtime
     * control flow and returns what the arm emitted, so its caller keeps
     * that preparation (a pinned call result, an element's bounds test)
     * inside the arm instead of ahead of the select.
     */
    public compileArm<T>(compile: () => T): { value: T; lines: string[] } {
        let value: T | undefined;
        const lines = this.context.captureEmittedLines(() => {
            this.context.enterRuntimeControlFlow();
            try {
                value = compile();
            } finally {
                this.context.leaveRuntimeControlFlow();
            }
        });
        return { value: value as T, lines };
    }

    /**
     * `c ? a : b` over the arm spellings a caller computes (an intrinsic's
     * enum name, a record call): the condition by truthiness, each arm's
     * preparation run only on its own branch, and a generation-known
     * condition lowering only the arm it takes.
     */
    public selectArms(
        conditional: ts.ConditionalExpression,
        spell: (arm: ts.Expression) => string,
    ): string {
        const condition = this.context.conditions.compileCondition(
            conditional.condition,
        );
        const arm = (branch: ts.Expression): string => {
            const { value, lines } = this.compileArm(() => spell(branch));
            return this.armExpression(branch, lines, value);
        };
        if (knownCondition(condition) === true)
            return arm(conditional.whenTrue);
        if (knownCondition(condition) === false)
            return arm(conditional.whenFalse);
        return `(${condition} ? ${arm(conditional.whenTrue)} : ${arm(conditional.whenFalse)})`;
    }

    /**
     * An arm's expression evaluated after its preparation: the expression
     * itself when there is none, else an immediately invoked lambda. Await
     * belongs to the enclosing coroutine, never a lambda, so a prepared arm
     * that awaits refuses.
     */
    public armExpression(
        node: ts.Expression,
        lines: readonly string[],
        cpp: string,
        type?: DataType,
    ): string {
        if (lines.length === 0) return cpp;
        if (this.context.options.workers && containsSuspension(node))
            this.context.fail(
                node,
                "An awaited operand of a short circuit must be bound to its own declaration first.",
            );
        const returned =
            type === undefined
                ? ""
                : ` -> ${this.context.dataTypes.cppType(type)}`;
        return `([&]()${returned} {\n${lines.join("\n")}\nreturn ${cpp};\n}())`;
    }

    /**
     * `found ? left : fallback` and its found flag, pinned once as a pair:
     * `fallback` (the pair's two members, spelled) is prepared by `lines`,
     * which run only when `found` is false.
     */
    private pinNullishPair(
        node: ts.Expression,
        left: Value,
        found: string,
        fallback: string,
        lines: readonly string[],
    ): { name: string; binding: NativeCaptureBinding } {
        const pair = `std::pair<std::remove_cvref_t<decltype(${left.cpp})>, bool>`;
        const name = this.context.allocateTemporaryCppName("nullish_selection");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name,
            initializer: this.armExpression(
                node,
                [`if (${found}) return ${pair}{${left.cpp}, true};`, ...lines],
                `${pair}{${fallback}}`,
            ),
            attributes: "[[maybe_unused]] ",
        });
        return {
            name,
            binding: this.context.registerNativeConstBinding(name),
        };
    }

    /**
     * `a ?? b` over records of two types. JavaScript selects one of the two
     * objects, so each operand is stored as the expression's own record type
     * the way an assignment there would store it (one shared layout, or a
     * refusal where only a copy could hold it), or as `target`, the record
     * type the result is stored as. The result is absent exactly when the
     * left operand is and the fallback is too.
     */
    private coalesceDistinctRecords(
        expression: ts.BinaryExpression,
        left: Value,
        leftFound: string,
        fallback: Value,
        fallbackLines: readonly string[],
        target?: DataType,
    ): Value {
        const declared = target ?? this.dataTypeAt(expression);
        const record =
            declared?.kind === "optional" ? declared.inner : declared;
        if (record?.kind !== "struct")
            this.context.fail(
                expression,
                "Coalescing records of two types requires one record type for the result.",
            );
        // The selected object is an existing one: reference storage.
        const type = this.context.dataTypes.markStoredObjectReferences(record);
        const present = this.compileKnownValueForSink(
            { ...left, optionalFoundCpp: "true" },
            type,
            expression.left,
        );
        const arm = this.compileArm(() =>
            this.compileKnownValueForSink(fallback, type, expression.right),
        );
        return this.context.bindings.pinValueToTemporary(
            this.leafValue(
                `(${leftFound} ? ${present} : ` +
                    `${this.armExpression(expression.right, [...fallbackLines, ...arm.lines], arm.value, type)})`,
                type,
            ),
            "nullish_record",
            expression,
        );
    }

    /**
     * A fallback that awaits, run as statements only while `absentCpp`
     * holds -- after the left operand, as the short circuit evaluates it --
     * into storage the select then reads.
     */
    private awaitedFallback(
        right: ts.Expression,
        type: DataType,
        absentCpp: string,
    ): string {
        const name = this.context.allocateTemporaryCppName("awaited_fallback");
        this.context.emit({
            kind: "declaration",
            type: `std::optional<${this.context.dataTypes.cppType(type)}>`,
            name,
            initializer: "",
            initialization: "default",
        });
        this.emitGuardedStore(absentCpp, () =>
            this.context.emit({
                kind: "expression",
                code: `${name}.emplace(${this.compileForSink(right, type)});`,
            }),
        );
        return `(*${name})`;
    }

    /**
     * `a ?? fail()` with a fallback that never completes: the fallback runs
     * only when `a` is absent and leaves by throwing, so the result is `a`'s
     * present value, whatever the fallback's own kind.
     */
    private coalesceNeverFallback(
        expression: ts.BinaryExpression,
        left: Value,
    ): Value {
        const pinned = this.context.bindings.pinValueToTemporary(
            left,
            "nullish",
            expression.left,
        );
        const present = this.absentComparison(
            pinned,
            expression.left,
            undefined,
            true,
            true,
        );
        if (present === undefined)
            this.context.fail(
                expression.left,
                "A never-completing fallback requires a left operand whose absence the native storage represents.",
            );
        this.emitGuardedStore(
            knownCondition(present) === true
                ? "false"
                : knownCondition(present) === false
                  ? "true"
                  : `!(${present})`,
            () =>
                this.context.emitDiscardedValue(
                    this.context.compileValue(expression.right),
                ),
        );
        const narrowed = withFallbackAbsence(
            this.narrowOptional(pinned, expression.left, true),
        );
        return narrowed.optionalFoundCpp === undefined
            ? narrowed
            : { ...narrowed, optionalFoundCpp: "true" };
    }

    /**
     * `(a ?? table[key]) ?? c`: a scalar `a` that missed falls back to an
     * element read that can miss too (a bounds-checked index, a dictionary
     * lookup), and the next `??` takes over when it does, whatever the
     * element type says. The result keeps that absence as its found flag;
     * undefined when the read cannot miss or the coalesce is not another's
     * left side.
     */
    private chainedScalarCoalesce(
        expression: ts.BinaryExpression,
        leftFound: string,
        leftCpp: string,
        type: DataType,
    ): Value | undefined {
        const right = this.context.unwrap(expression.right);
        const outer = wrappedParent(expression);
        if (
            !isScalarDataType(type) ||
            !ts.isElementAccessExpression(right) ||
            !ts.isBinaryExpression(outer) ||
            outer.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken ||
            this.context.unwrap(outer.left) !== expression
        )
            return undefined;
        const optional: DataType = { kind: "optional", inner: type };
        const arm = this.context.probeEmission(
            () =>
                this.compileArm(() => {
                    const element =
                        this.compileGuardableElementAccess(right) ??
                        this.context.compileValue(right);
                    return presenceCpp(element) !== undefined
                        ? this.compileKnownValueForSink(
                              element,
                              optional,
                              right,
                          )
                        : undefined;
                }),
            (read) => read.value !== undefined,
        );
        if (arm.value === undefined) return undefined;
        const cppType = this.context.dataTypes.cppType(optional);
        const selected = this.context.bindings.pinValueToTemporary(
            this.leafValue(
                `(${leftFound} ? ${cppType}{${leftCpp}} : ${this.armExpression(expression.right, arm.lines, arm.value, optional)})`,
                optional,
            ),
            "nullish",
            expression,
        );
        return {
            ...this.leafValue(optionalValueCpp(selected.cpp), type),
            optionalFoundCpp: optionalPresentCpp(selected.cpp),
            ...(selected.nativeCaptures
                ? { nativeCaptures: selected.nativeCaptures }
                : {}),
        };
    }

    /**
     * `item ?? []` (a flatMap callback's element or nothing): the empty
     * array literal types as `never[]`, which nothing stores, so the result
     * is the element or an array of elements of its type.
     */
    private elementOrEmptyArray(
        element: DataType | undefined,
        expression: ts.BinaryExpression,
    ): DataType | undefined {
        const literal = this.context.unwrap(expression.right);
        const checker = this.context.checker;
        if (
            !ts.isArrayLiteralExpression(literal) ||
            literal.elements.length > 0 ||
            !element ||
            // A collection's empty fallback is an empty collection of it,
            // as the coalesce already stores one.
            ["vector", "span", "tuple", "json", "map", "set"].includes(
                element.kind,
            ) ||
            unionMembers(
                checker.getNonNullableType(
                    checker.getTypeAtLocation(expression.left),
                ),
            ).some(
                (member) =>
                    checker.isArrayType(member) || checker.isTupleType(member),
            )
        )
            return undefined;
        return {
            kind: "union",
            members: [element, { kind: "vector", element }],
        };
    }

    /** Whether an expression's value is never nullish (`neverNullish`); its evaluation is probed, not kept. */
    private neverNullishExpression(expression: ts.Expression): boolean {
        return this.context.probeEmission(
            () => {
                const value = unlessRefused(() =>
                    this.context.compileValue(expression),
                );
                return value !== undefined && neverNullish(value);
            },
            () => false,
        );
    }

    public compileNullishCoalesce(
        expression: ts.BinaryExpression,
        sink?: DataType,
    ): Value | undefined {
        // The operator tests storage even when TypeScript still considers a
        // field narrowed across a helper that can have changed it.
        const leftNode = this.context.unwrap(expression.left);
        const storage =
            ts.isIdentifier(leftNode) || ts.isPropertyAccessExpression(leftNode)
                ? this.context.probeEmission(() =>
                      this.compileDataPath(expression.left, "read"),
                  )
                : ts.isElementAccessExpression(leftNode)
                  ? this.compileGuardableElementAccess(leftNode)
                  : undefined;
        const computed = storage ?? this.context.compileValue(expression.left);
        // A struct a call produced carries its presence flag spelled from
        // the call itself; testing the flag and then reading the value
        // would run the call twice, so the call is pinned first and the
        // spellings follow the temporary. A name reads twice for free, and
        // a flag another source supplied selects the value once already.
        const left =
            computed.ownedCpp !== undefined
                ? this.context.bindings.pinValueToTemporary(
                      computed,
                      "nullish",
                      expression.left,
                  )
                : !storage &&
                    computed.dataType?.kind === "struct" &&
                    presenceFlagCpp(computed) ===
                        this.referencePresence(computed.cpp) &&
                    !cppIdentifierPattern.test(computed.cpp)
                  ? this.context.bindings.pinValueToTemporary(
                        computed,
                        "nullish",
                        expression.left,
                    )
                  : computed;
        if (isUndefinedDataType(left.dataType)) {
            this.context.emitDiscardedValue(left);
            return this.context.compileValue(expression.right);
        }
        if (left.kind === "json-null") {
            return this.context.compileValue(expression.right);
        }
        if (
            (this.context.checker.getTypeAtLocation(expression.right).flags &
                ts.TypeFlags.Never) !==
            0
        )
            return this.coalesceNeverFallback(expression, left);
        // `absentCpp` is the test under which the fallback runs: one that
        // awaits in an asynchronous realm is lowered as statements guarded
        // by it, since a suspension cannot happen inside an expression arm.
        const fallbackForSink = (
            type: DataType,
            absentCpp?: string,
        ): string => {
            if (
                absentCpp !== undefined &&
                this.context.options.workers &&
                containsSuspension(expression.right)
            )
                return this.awaitedFallback(expression.right, type, absentCpp);
            const arm = this.compileArm(() =>
                this.compileForSink(expression.right, type),
            );
            return this.armExpression(
                expression.right,
                arm.lines,
                arm.value,
                type,
            );
        };
        if (isJsonValue(left)) {
            const value = this.context.bindings.pinValueToTemporary(
                left,
                "nullish",
            );
            const type: DataType = { kind: "json" };
            const fallback = fallbackForSink(
                type,
                `(${value.cpp}.is_null() || ${value.cpp}.is_undefined())`,
            );
            return {
                ...this.leafValue(
                    `(${value.cpp}.is_null() || ${value.cpp}.is_undefined() ? ${fallback} : ${value.cpp})`,
                    type,
                ),
                ...(this.neverNullishExpression(expression.right)
                    ? { neverNullish: true as const }
                    : {}),
            };
        }
        if (left.kind === "record" || left.kind === "tuple") {
            return left;
        }
        const leftFound = presenceFlagCpp(left);
        // A retained element that cannot be absent is the result: a host
        // element, or a 2D context drawing on one.
        if (left.kind === "ui-element" && isPresentValue(left)) return left;
        if (left.kind === "data" && left.dataType?.kind === "function") {
            const type = left.dataType;
            const value =
                leftFound === undefined
                    ? left
                    : {
                          ...left,
                          cpp: `(${leftFound} ? ${left.cpp} : ${this.context.dataTypes.cppType(type)}{})`,
                      };
            const selected = this.context.bindings.pinValueToTemporary(
                value,
                "nullish_callback",
                expression.left,
            );
            return this.leafValue(
                `(${selected.cpp} ? ${selected.cpp} : ${fallbackForSink(type, `!${selected.cpp}`)})`,
                type,
            );
        }
        if (leftFound !== undefined) {
            // A handle a search produced: upstream's `find` yields
            // `undefined` on a miss, and `??` selects the fallback
            // exactly then. A generation-resolved find carries the
            // constant "true" and is the result outright; a loaded
            // search selects on its found flag. The fallback must be
            // the same handle kind; a fallback that can itself miss
            // composes its flag into the result's.
            if (knownCondition(leftFound) === true) {
                return left.kind === "data" &&
                    left.dataType?.kind === "optional"
                    ? {
                          ...this.presentOptionalValue(
                              left,
                              left.dataType.inner,
                          ),
                          ...scalarFacts(left),
                      }
                    : left;
            }
            if (knownCondition(leftFound) === false) {
                this.context.emitDiscardedValue(left);
                return this.context.compileValue(expression.right);
            }
            const chained =
                left.kind === "data" && left.dataType
                    ? this.chainedScalarCoalesce(
                          expression,
                          leftFound,
                          left.cpp,
                          left.dataType,
                      )
                    : undefined;
            if (chained) return chained;
            // The fallback runs only on a miss, so what it emits (a pinned
            // call result, say) stays inside the arm the select takes.
            const { value: fallback, lines: fallbackLines } = this.compileArm(
                () => this.context.compileValue(expression.right),
            );
            const fallbackArm = (
                type: DataType | undefined,
                spell: () => string,
            ): string => {
                const arm = this.compileArm(spell);
                return this.armExpression(
                    expression.right,
                    [...fallbackLines, ...arm.lines],
                    arm.value,
                    type,
                );
            };
            // A scalar element a bounds check found (`xs[0] ?? fallback`
            // through a span, or a fallback a document holds) selects its
            // value or the fallback converted to it.
            if (
                isScalarDataType(left.dataType) &&
                fallback.kind !== "json-null" &&
                (left.kind === "data" || isJsonValue(fallback))
            ) {
                const type = left.dataType;
                const fallbackCpp = fallbackArm(type, () =>
                    this.compileKnownValueForSink(
                        fallback,
                        type,
                        expression.right,
                    ),
                );
                return this.leafValue(
                    `(${leftFound} ? ${left.cpp} : ${fallbackCpp})`,
                    left.dataType,
                );
            }
            if (fallback.kind === "json-null" && fallbackLines.length > 0) {
                this.context.fail(
                    expression.right,
                    "A fallback that prepares an absent value must be bound to its own declaration first.",
                );
            }
            if (fallback.kind === "json-null" && left.dataType !== undefined) {
                if (
                    left.dataType.kind === "struct" &&
                    this.context.dataTypes.isReferenceStruct(left.dataType.name)
                ) {
                    const cppType = this.context.dataTypes.cppType(
                        left.dataType,
                    );
                    return {
                        ...withFallbackAbsence(left),
                        cpp: `(${leftFound} ? ${left.cpp} : ` + `${cppType}{})`,
                        objectIdentityCpp:
                            `(${leftFound} ? ` +
                            `${left.objectIdentityCpp ?? this.context.dataTypes.referenceIdentityCpp(left.dataType.name, left.cpp)} : nullptr)`,
                    };
                }
                const optionalType: DataType = {
                    kind: "optional",
                    inner: left.dataType,
                };
                const cppType = this.context.dataTypes.cppType(optionalType);
                const present =
                    left.dataType.kind === "handle" && left.dataType.ownedEngine
                        ? (representedStorage(left)?.cpp ??
                          this.context.fail(
                              expression.left,
                              "An owned resource requires its represented storage.",
                          ))
                        : left.cpp;
                this.context.reachJsData();
                const objectIdentity =
                    left.dataType.kind === "struct"
                        ? `(${leftFound} ? std::addressof(${left.cpp}) : nullptr)`
                        : undefined;
                return {
                    kind: "data",
                    cpp:
                        `(${leftFound} ? ${cppType}{${present}} : ` +
                        `${cppType}{std::nullopt})`,
                    dataType: optionalType,
                    optionalFoundCpp: leftFound,
                    ...(objectIdentity
                        ? { objectIdentityCpp: objectIdentity }
                        : {}),
                };
            }
            if (fallback.kind === "json-null") {
                // `optionalResource ?? undefined` remains the same optional
                // resource. Keep its presence flag so a later real fallback
                // can select without dereferencing empty storage.
                return withFallbackAbsence(left);
            }
            // A row of a constant numeric table and a literal row are both
            // the tuple of its lanes: the row is read, never written.
            if (
                left.kind === "data" &&
                left.dataType?.kind === "table" &&
                left.dataType.dimensions.length === 1 &&
                fallback.kind === "tuple"
            ) {
                const type: DataType = {
                    kind: "tuple",
                    arity: left.dataType.dimensions[0]!,
                };
                const fallbackCpp = fallbackArm(type, () =>
                    this.compileKnownValueForSink(
                        fallback,
                        type,
                        expression.right,
                    ),
                );
                return this.leafValue(
                    `(${leftFound} ? ${this.context.dataTypes.cppType(type)}{${left.cpp}} : ${fallbackCpp})`,
                    type,
                );
            }
            if (
                left.kind === "data" &&
                ((left.dataType?.kind === "struct" &&
                    fallback.kind === "record") ||
                    ((left.dataType?.kind === "tuple" ||
                        left.dataType?.kind === "vector") &&
                        fallback.kind === "tuple"))
            ) {
                const type = left.dataType;
                // A literal the left's record type cannot hold (a field it
                // requires is missing) is stored, with the left, as the
                // record type the result is stored as: the sink's, else the
                // one the expression's context (a parameter) declares.
                const contextual =
                    this.context.checker.getContextualType(expression);
                const result =
                    sink ??
                    (contextual &&
                        this.context.dataTypes.fromTsType(
                            contextual,
                            expression,
                        ));
                const shared =
                    type.kind === "struct" &&
                    result?.kind === "struct" &&
                    !dataTypesEqual(result, type) &&
                    this.context.probeEmission(
                        () =>
                            unlessRefused(() =>
                                this.compileKnownValueForSink(
                                    fallback,
                                    type,
                                    expression.right,
                                ),
                            ) === undefined,
                    )
                        ? result
                        : undefined;
                if (shared)
                    return this.coalesceDistinctRecords(
                        expression,
                        left,
                        leftFound,
                        fallback,
                        fallbackLines,
                        shared,
                    );
                const selected = this.leafValue(
                    `(${leftFound} ? ${left.cpp} : ` +
                        `${fallbackArm(type, () => this.compileKnownValueForSink(fallback, type, expression.right))})`,
                    type,
                );
                // A shared object or array keeps its identity through the
                // select; an inline record would be a copy of the left one.
                return type.kind === "struct" &&
                    !this.context.dataTypes.isReferenceStruct(type.name)
                    ? selected
                    : { ...selected, freshData: true };
            }
            // Records of two types are both stored as the result's record
            // type; records of one type select below, keeping the presence
            // a fallback that can itself be absent composes into the result.
            if (
                left.kind === "data" &&
                fallback.kind === "data" &&
                left.dataType?.kind === "struct" &&
                fallback.dataType?.kind === "struct" &&
                !dataTypesEqual(left.dataType, fallback.dataType)
            )
                return this.coalesceDistinctRecords(
                    expression,
                    left,
                    leftFound,
                    fallback,
                    fallbackLines,
                );
            // Operands of two members of the operator's union type (a found
            // record or a literal) are each stored as that union. Objects
            // of two kinds kept where any object is (`object | null`,
            // stored as a document value) are each stored as that document
            // value.
            const union =
                this.dataTypeAt(expression) ??
                this.elementOrEmptyArray(
                    presentDataType(left.dataType),
                    expression,
                );
            const stored =
                left.kind === "data" &&
                union?.kind === "union" &&
                (fallback.kind !== left.kind ||
                    (fallback.dataType !== undefined &&
                        left.dataType !== undefined &&
                        !dataTypesEqual(fallback.dataType, left.dataType)))
                    ? union
                    : sink?.kind === "json" && fallback.kind !== left.kind
                      ? sink
                      : undefined;
            if (stored) {
                const { optionalFoundCpp: _found, ...present } = left;
                const found = this.compileKnownValueForSink(
                    present,
                    stored,
                    expression.left,
                );
                return this.leafValue(
                    `(${leftFound} ? ${found} : ${fallbackArm(stored, () => this.compileKnownValueForSink(fallback, stored, expression.right))})`,
                    stored,
                );
            }
            if (fallback.kind !== left.kind) {
                // A scalar read that may miss (an element past the end)
                // falls back to a value of its scalar type, which the
                // fallback converts to as any sink of that type reads it
                // (a slot a partial record assertion left optional).
                const scalar = left.dataType;
                if (
                    scalar &&
                    (scalar.kind === "number" ||
                        scalar.kind === "boolean" ||
                        scalar.kind === "string") &&
                    left.kind === scalar.kind
                )
                    return this.leafValue(
                        `(${leftFound} ? ${left.cpp} : ${fallbackForSink(scalar, `!(${leftFound})`)})`,
                        scalar,
                    );
                this.context.fail(
                    expression.right,
                    `A missed search's fallback must be the same ` +
                        `handle kind; expected ${left.kind}, received ` +
                        `${fallback.kind}.`,
                );
            }
            // A fallback that can itself miss (an indexed element) keeps
            // the question open: the composed flag is what a scene's own
            // not-found guard then reads. Both operands are guarded
            // temporaries, so the select is safe either way. When the
            // fallback also prepares its search, the handle and its flag
            // are selected once, as a pair, so the preparation runs only
            // on a miss.
            const fallbackFound = presenceFlagCpp(fallback);
            const pair =
                fallbackFound !== undefined && fallbackLines.length > 0
                    ? this.pinNullishPair(
                          expression.right,
                          left,
                          leftFound,
                          `${fallback.cpp}, ${fallbackFound}`,
                          fallbackLines,
                      )
                    : undefined;
            // An engine-owned handle selects its storage, the fallback stored
            // the same way, so the result keeps the engine each element
            // belongs to; the select runs once, where the operator is.
            const ownedHandle =
                left.dataType?.kind === "handle" && left.dataType.ownedEngine
                    ? left.dataType
                    : undefined;
            const leftStorage = ownedHandle && representedStorage(left)?.cpp;
            if (
                ownedHandle &&
                leftStorage &&
                !pair &&
                fallbackFound === undefined
            )
                return this.context.bindings.pinValueToTemporary(
                    this.leafValue(
                        `(${leftFound} ? ${leftStorage} : ${fallbackArm(
                            ownedHandle,
                            () =>
                                this.compileKnownValueForSink(
                                    fallback,
                                    ownedHandle,
                                    expression.right,
                                ),
                        )})`,
                        ownedHandle,
                    ),
                    "nullish_handle",
                    expression,
                );
            // Handles of one kind whose engines are spelled apart select as
            // engine-owned storage, each arm paired with its own engine, as
            // a conditional between them does.
            if (
                !pair &&
                fallbackFound === undefined &&
                fallback.kind === left.kind &&
                isHandleKind(left.kind) &&
                isEngineScopedHandleKind(left.kind) &&
                left.engineCpp !== undefined &&
                fallback.engineCpp !== undefined &&
                left.engineCpp !== fallback.engineCpp
            ) {
                const owned: DataType<"handle"> = {
                    kind: "handle",
                    handle: left.kind,
                    ownedEngine: true,
                };
                const { optionalFoundCpp: _found, ...present } = left;
                const found = this.compileKnownValueForSink(
                    present,
                    owned,
                    expression.left,
                );
                return this.context.bindings.pinValueToTemporary(
                    this.leafValue(
                        `(${leftFound} ? ${found} : ${fallbackArm(owned, () =>
                            this.compileKnownValueForSink(
                                fallback,
                                owned,
                                expression.right,
                            ),
                        )})`,
                        owned,
                    ),
                    "nullish_handle",
                    expression,
                );
            }
            // A Texture2D has several native storages; a stored texture's
            // fallback is stored the same way, whichever factory made it.
            const storedTexture =
                left.dataType?.kind === "handle" &&
                left.dataType.handle === "texture"
                    ? left.dataType
                    : undefined;
            return valueForKind(left.kind, {
                cpp: pair
                    ? `${pair.name}.first`
                    : `(${leftFound} ? ${left.cpp} : ${fallbackArm(
                          left.dataType,
                          () =>
                              storedTexture
                                  ? this.compileKnownValueForSink(
                                        fallback,
                                        storedTexture,
                                        expression.right,
                                    )
                                  : fallback.cpp,
                      )})`,
                ...(pair
                    ? { nativeBinding: true, nativeCaptures: [pair.binding] }
                    : {}),
                ...(left.dataType !== undefined
                    ? { dataType: left.dataType }
                    : {}),
                ...(left.engineCpp !== undefined &&
                left.engineCpp === fallback.engineCpp
                    ? {
                          engineCpp: left.engineCpp,
                          ...(left.pickingEngineKnown &&
                          fallback.pickingEngineKnown
                              ? { pickingEngineKnown: true as const }
                              : {}),
                      }
                    : {}),
                ...(pair
                    ? { optionalFoundCpp: `${pair.name}.second` }
                    : fallbackFound !== undefined
                      ? {
                            optionalFoundCpp: `(${leftFound} || ${fallbackFound})`,
                        }
                      : {}),
            });
        }
        if (left.kind === "data" && left.dataType?.kind === "optional") {
            const inner = left.dataType.inner;
            if (
                left.staticNumber !== undefined ||
                left.staticBoolean !== undefined ||
                left.staticString !== undefined ||
                left.staticElements !== undefined
            ) {
                return {
                    ...this.leafValue(`(*${left.cpp})`, inner),
                    ...(left.staticNumber !== undefined
                        ? { staticNumber: left.staticNumber }
                        : {}),
                    ...(left.staticBoolean !== undefined
                        ? { staticBoolean: left.staticBoolean }
                        : {}),
                    ...(left.staticString !== undefined
                        ? { staticString: left.staticString }
                        : {}),
                    ...(left.staticElements !== undefined
                        ? {
                              staticElements: left.staticElements,
                              ...(left.staticElementsOwner
                                  ? {
                                        staticElementsOwner:
                                            left.staticElementsOwner,
                                    }
                                  : {}),
                          }
                        : {}),
                };
            }
            const temp = this.context.bindings.pinValueToTemporary(
                left,
                "nullish",
                expression.left,
            ).cpp;
            const chained = this.chainedScalarCoalesce(
                expression,
                optionalPresentCpp(temp),
                optionalValueCpp(temp),
                inner,
            );
            if (chained) return chained;
            const right = this.context.unwrap(expression.right);
            if (isNullishLiteral(this.context.checker, right)) {
                return {
                    kind: "data",
                    cpp: temp,
                    dataType: left.dataType,
                };
            }
            if (
                inner.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(inner.name)
            ) {
                const fallback = fallbackForSink(
                    inner,
                    `!static_cast<bool>(${temp})`,
                );
                return this.leafValue(
                    `(${temp} ? ${temp} : ${fallback})`,
                    inner,
                );
            }
            const rightType = this.dataTypeAt(expression.right);
            const rightInner =
                rightType?.kind === "optional"
                    ? this.context.dataTypes.markStoredObjectReferences(
                          rightType.inner,
                      )
                    : undefined;
            if (
                rightType?.kind === "optional" &&
                rightInner &&
                (dataTypesEqual(rightInner, inner) ||
                    // One kind of resource, however each side names its engine.
                    (rightInner.kind === "handle" &&
                        inner.kind === "handle" &&
                        rightInner.handle === inner.handle))
            ) {
                // Only the fallback can remain nullish. Its absence metadata
                // need not match the left operand's retained storage.
                const resultType: DataType = {
                    kind: "optional",
                    inner,
                    ...(rightType.undefinedOnly ? { undefinedOnly: true } : {}),
                };
                const fallbackOptional = fallbackForSink(
                    resultType,
                    `!${optionalPresentCpp(temp)}`,
                );
                return {
                    kind: "data",
                    cpp:
                        `(${optionalPresentCpp(temp)} ? ${temp} : ` +
                        `${fallbackOptional})`,
                    dataType: resultType,
                };
            }
            // A fallback may widen a scalar's literal union, or introduce a
            // different scalar alternative, or a record beside an array
            // (`frames ?? frame`), or a scalar beside a typed array
            // (`lanes ?? "-"`). Convert both branches through the joined
            // type's sinks rather than forcing the fallback into the left
            // operand's narrower storage.
            const emptyArrayJoin = this.elementOrEmptyArray(inner, expression);
            const arrayJoin =
                inner.kind === "vector" ||
                inner.kind === "span" ||
                isTypedArrayType(inner);
            const joined =
                !emptyArrayJoin &&
                (arrayJoin ||
                    ["enum", "string", "number", "boolean", "union"].includes(
                        inner.kind,
                    ))
                    ? this.dataTypeAt(expression)
                    : undefined;
            let resultType =
                emptyArrayJoin ??
                (inner.kind === "enum" ||
                inner.kind === "string" ||
                inner.kind === "number" ||
                inner.kind === "boolean" ||
                inner.kind === "union" ||
                (arrayJoin && joined?.kind === "union")
                    ? (joined ?? inner)
                    : inner);
            // Flow narrowing may omit a stored tag changed by a called helper.
            // Text storage preserves every live tag, including those absent
            // from the checker's narrower literal union at this read.
            if (resultType.kind === "enum") resultType = { kind: "string" };
            else if (
                resultType.kind === "optional" &&
                resultType.inner.kind === "enum"
            )
                resultType = { kind: "optional", inner: { kind: "string" } };
            // A readonly array selected from the union is its stored array,
            // as a conditional's selected array is (a view would not outlive
            // the select).
            else if (resultType.kind === "span")
                resultType =
                    this.context.dataTypes.markStoredObjectReferences(
                        resultType,
                    );
            const present = this.compileKnownValueForSink(
                this.leafValue(`(*${temp})`, inner),
                resultType,
                expression.left,
            );
            const fallback = fallbackForSink(
                resultType,
                `!${optionalPresentCpp(temp)}`,
            );
            // Through `leafValue`, so the select carries the result
            // type's own Value kind — an optional number selects as a
            // number, an optional handle keeps its engine spelling —
            // instead of a bare "data" every consumer would have to
            // special-case.
            const selected = this.leafValue(
                `(${optionalPresentCpp(temp)} ? ${present} : ${fallback})`,
                resultType,
            );
            // The conditional materializes either branch as a new C++ value.
            // Mark composite results as owned so a local can mutate that
            // materialization before explicitly storing it back (the common
            // Map.get(key) ?? [] / push / Map.set grouping idiom).
            return passesByReference(this.context.dataTypes, resultType)
                ? { ...selected, freshData: true }
                : selected;
        }
        // A non-nullish left is the result, a function the generation holds
        // (one an optional call of a present callback returned) included.
        if (
            left.kind === "number" ||
            left.kind === "boolean" ||
            left.kind === "string" ||
            left.kind === "callback" ||
            left.dataType?.kind === "handle" ||
            (left.kind === "data" && left.dataType !== undefined)
        ) {
            return left;
        }
        return undefined;
    }

    /** String literal unions use enum storage, but expose ordinary string members. */
    public stringReceiver(value: Value, node: ts.Node): Value {
        return value.dataType?.kind === "enum"
            ? {
                  ...this.leafValue(
                      this.context.dataTypes.enumToStringCpp(
                          value.dataType,
                          value.cpp,
                          node,
                      ),
                      { kind: "string" },
                  ),
                  ...(value.staticString !== undefined
                      ? { staticString: value.staticString }
                      : {}),
              }
            : value;
    }

    /**
     * Whether the record type `owner` is read as admits a property as
     * absent: `symbol` declares it optional or typed to include undefined,
     * or, where the type declares no such property, its string index holds
     * values that do.
     */
    private admitsAbsentProperty(
        owner: ts.Expression,
        symbol: ts.Symbol | undefined,
    ): boolean {
        const checker = this.context.checker;
        if (symbol)
            return (
                (symbol.flags & ts.SymbolFlags.Optional) !== 0 ||
                admitsUndefined(checker.getTypeOfSymbol(symbol))
            );
        const indexed = checker.getIndexTypeOfType(
            checker.getTypeAtLocation(owner),
            ts.IndexKind.String,
        );
        return indexed !== undefined && admitsUndefined(indexed);
    }

    /**
     * A read of a property the record's type admits as absent
     * (`admitsAbsentProperty`) and its struct does not store: the record
     * lacks it, so the read is `undefined`. A computed receiver
     * (`options[i]!.hidden`) is still evaluated once, for its effects.
     */
    private absentPropertyRead(
        owner: Value,
        dataType: DataType<"struct">,
        access: ts.PropertyAccessExpression,
    ): Value | undefined {
        const property = access.name.text;
        if (
            !this.admitsAbsentProperty(
                access.expression,
                accessedPropertySymbol(this.context.checker, access),
            )
        )
            return undefined;
        const path = !owner.impure && isCppPath(owner.cpp);
        if (
            (!path && expressionHasEffects(access.expression)) ||
            !this.context.dataTypes.absentRecordProperty(
                dataType.name,
                property,
                access,
            )
        )
            return undefined;
        if (!path) this.context.emitDiscardedValue(owner);
        return undefinedValue();
    }

    /**
     * A destructured identifier whose property the record's type admits as
     * absent and its struct does not store: the binding is `undefined`, as
     * the property's read is.
     */
    public absentBindingValue(
        binding: ts.BindingElement,
        structName: string,
        property: string,
    ): Value | undefined {
        if (
            !ts.isIdentifier(binding.name) ||
            binding.initializer ||
            !admitsUndefined(
                this.context.checker.getTypeAtLocation(binding.name),
            ) ||
            !this.context.dataTypes.absentRecordProperty(
                structName,
                property,
                binding,
            )
        )
            return undefined;
        return undefinedValue();
    }

    /**
     * A member of a platform object (a response, a stream and its reads, a
     * signal, an adapter) by name, read or destructured.
     */
    public platformMember(
        owner: Value,
        property: string,
        site: ts.Node,
    ): Value | undefined {
        return (
            httpResponseProperty(this, owner, property) ??
            webPlatformProperty(this, owner, property, site) ??
            gpuAdapterProperty(this, owner, property)
        );
    }

    private propertyRead(
        ownerValue: Value,
        access: ts.PropertyAccessExpression,
    ): Value | undefined {
        const property = access.name.text;
        const owner = this.stringReceiver(
            this.narrowOptional(ownerValue, access.expression),
            access,
        );
        const exported = this.context.moduleNamespaces.member(
            owner,
            property,
            access,
        );
        if (exported) return exported;
        const platform = this.platformMember(owner, property, access);
        if (platform) return platform;
        if (
            owner.dataType?.kind === "storage" &&
            STORAGE_METHODS.has(property)
        ) {
            // The method reads its operation from the area, evaluated once.
            const area = this.context.bindings.pinValueToTemporary(
                owner,
                "storage_area",
                access.expression,
            );
            return storageValue(area.cpp).recordProperties?.[property];
        }
        const deferred = this.context.deferredCapabilities.property(
            access,
            owner,
        );
        if (deferred) return deferred;
        const dataType =
            owner.dataType ??
            (owner.kind === "string"
                ? ({ kind: "string" } as const)
                : undefined);
        if (!dataType) {
            return undefined;
        }
        const uninstalled =
            dataType.kind === "function"
                ? this.context.propertyAccess.readUninstalledFunctionMember(
                      owner,
                      access,
                  )
                : undefined;
        if (uninstalled) return uninstalled;
        if (dataType.kind === "symbol")
            return symbolProperty(this, owner, property);
        if (dataType.kind === "regexp" && property === "lastIndex")
            return this.leafValue(`${owner.cpp}.last_index()`, {
                kind: "number",
            });
        // The kind fixes every instance's element size; an owner that runs
        // code still runs, in place.
        if (
            property === "BYTES_PER_ELEMENT" &&
            (isTypedArrayType(dataType) ||
                dataType.kind === "i64array" ||
                dataType.kind === "u64array")
        ) {
            const size = numberConstantValue(
                typedArrayBytesPerElement(dataType.kind),
            );
            return expressionMayRunCode(access.expression)
                ? this.leafValue(
                      `(static_cast<void>(${owner.cpp}), ${size.cpp})`,
                      size.dataType!,
                  )
                : size;
        }
        if (
            dataType.kind === "vector" &&
            property === "raw" &&
            isTemplateStringsArray(this.context.checker, access.expression)
        ) {
            this.context.reachFeature("data:tagged-template", access);
            return this.leafValue(
                `bbl::js::template_raw(${owner.cpp})`,
                dataType,
            );
        }
        if (dataType.kind === "handle") {
            // The path left the data model at a resource handle; the
            // engine's own property lowering owns everything past it.
            return undefined;
        }
        if (dataType.kind === "platform-event") {
            // The DataType gets the event through record fields and callback
            // parameters. Its properties still belong to the existing
            // platform-event Value lowering, which knows the supported DOM
            // names and preventDefault semantics.
            return undefined;
        }
        if (dataType.kind === "event-target") {
            // The owner as the checker narrowed it: a stored nullable
            // Document is present behind its guard.
            const element = this.context.propertyAccess.narrowedTargetProperty(
                owner,
                access,
            );
            if (element) return element;
        }
        if (dataType.kind === "json" && ts.isPrivateIdentifier(access.name)) {
            // A private name is no property of a document: the read is of
            // the class instance the document holds, which it asserts. The
            // class takes its stored struct, which a document holds boxed.
            const instance = this.documentClassInstance(
                owner,
                this.context.checker.getTypeAtLocation(access.expression),
                access.expression,
            );
            return instance ? this.propertyRead(instance, access) : undefined;
        }
        if (dataType.kind === "json") {
            const packaged = this.packagedPrimitive(access);
            if (packaged) return packaged;
            // A parsed document answers every property, because that is
            // what a document does: a key it does not carry reads as
            // `undefined` rather than failing here.
            return this.documentMemberRead(
                this.leafValue(
                    `${owner.cpp}.read_property(${this.context.cppString(property)})`,
                    { kind: "json" },
                ),
                access,
            );
        }
        if (["blob", "file", "file-list"].includes(dataType.kind))
            return browserFileDataProperty(this.context, owner, access);
        if (dataType.kind === "arguments") {
            if (property !== "length")
                return this.context.fail(
                    access,
                    "Arguments objects support indexed reads and length.",
                );
            return this.leafValue(`${owner.cpp}.length()`, { kind: "number" });
        }
        if (dataType.kind === "optional") {
            if (!access.questionDotToken)
                return this.propertyRead(this.presentForAccess(owner), access);
            this.context.fail(
                access,
                `'${access.expression.getText()}' may be null here; narrow it before member access.`,
            );
        }
        if (dataType.kind === "union") {
            return this.unionMemberRead(
                owner,
                dataType.members,
                access,
                (member) =>
                    this.propertyRead(member, access) ??
                    this.context.fail(
                        access,
                        `Unsupported data property '${property}' on union member ${member.dataType?.kind}.`,
                    ),
            );
        }
        if (dataType.kind === "struct") {
            if (
                this.context.dataTypes.isClassStruct(dataType.name) &&
                !this.context.dataTypes.classStructField(
                    dataType.name,
                    property,
                )
            ) {
                // A getter, a method, or a field the layout hoisted: none of
                // them is a slot in the shared object, and the class lowerer
                // owns all three.
                return undefined;
            }
            const stored = this.context.dataTypes
                .structFields(dataType.name, access, "accessors")
                .find(
                    (candidate) =>
                        candidate.sourceName === property ||
                        candidate.name === property,
                );
            // A property no field stores may be one the record lacks.
            if (!stored) {
                const absent = this.absentPropertyRead(owner, dataType, access);
                if (absent) return absent;
            }
            const field =
                stored ??
                this.context.dataTypes.structField(
                    dataType.name,
                    property,
                    access,
                    "accessors",
                );
            const slot = this.fieldSlot(owner.cpp, dataType.name, field.name);
            // Authored getters do not expose a stored field snapshot.
            if (field.accessor && !field.accessorReceiver)
                return {
                    ...this.leafValue(`${slot}.get()`, field.type),
                    impure: true,
                };
            // A generated receiver cell still runs its native read.
            const value = this.leafValue(
                field.accessor ? `${slot}.get()` : slot,
                field.type,
            );
            if (field.accessor) writable(value).impure = true;
            else writable(value).nativeLvalue = true;
            if (field.uncheckedProperty)
                writable(value).preserveUncheckedLookup = true;
            // The slot's own declarations, should a use demand it retyped.
            if (field.declarations)
                writable(value).slotDeclarations = field.declarations;
            const sourceField =
                this.context.bindings.recordPropertiesAreCurrent(owner)
                    ? owner.recordProperties?.[property]
                    : undefined;
            // A desugared access proves what its source node proves; a node the
            // compiler made for its own descriptors has no source to write it.
            const readNode =
                access.expression.pos < 0
                    ? ts.getOriginalNode(access.expression)
                    : access.expression;
            const sourceType = this.context.checker.getTypeAtLocation(readNode);
            // A mutable record can still have a field no alias replaces.
            // The whole-program write proof includes structural and asserted aliases.
            // A frozen record's fields are never replaced, and a write through a
            // `const` holding another literal's object never reaches this one.
            const created =
                constObjectLiteral(this.context.checker, readNode) ??
                (owner.recordLiteral
                    ? { literal: owner.recordLiteral, frozen: false }
                    : undefined);
            const provenWith = (keepsPresent: boolean): boolean =>
                this.context.bindings.recordPropertiesAreCurrent(owner) &&
                (sourceField !== undefined ||
                    owner.recordOwnKeys !== undefined) &&
                (readNode.pos < 0 ||
                    created?.frozen === true ||
                    readOnlyFreshConst(this.context.checker, readNode) ||
                    !recordFieldIsWritten(
                        this.context,
                        sourceType,
                        property,
                        keepsPresent,
                        created?.literal,
                    ));
            const unwrittenRecordField = provenWith(false);
            // A slot read with a presence test (an optional, or a shared
            // object's reference) is what the record knows of its presence.
            const presenceTested =
                field.type.kind === "optional" ||
                presenceFlagCpp(value) !== undefined;
            // What a field's presence or resource says survives another closure
            // replacing a shared cell's whole record; the values it holds do not.
            const unreplacedCell = owner.sharedStorageCpp === undefined;
            const resourceField =
                field.type.kind === "handle" ||
                (field.type.kind === "vector" &&
                    field.type.element.kind === "handle");
            const stableResourceField =
                sourceField &&
                unwrittenRecordField &&
                (resourceField || unreplacedCell);
            if (
                unwrittenRecordField &&
                (sourceField?.kind === "json-null" ||
                    knownAbsent(sourceField) ||
                    (sourceField === undefined &&
                        owner.recordOwnKeys !== undefined &&
                        !owner.recordOwnKeys.includes(property))) &&
                presenceTested
            ) {
                writable(value).optionalFoundCpp = "false";
            }
            if (
                knownCondition(sourceField?.optionalFoundCpp) === true &&
                presenceTested &&
                provenWith(true)
            ) {
                writable(value).optionalFoundCpp = "true";
            }
            // A shared object's field its type declares an object, which no
            // write in the program can leave absent, holds one.
            if (
                presenceTested &&
                field.type.kind !== "optional" &&
                !field.optionalProperty &&
                provenPresent(this.context.checker.getTypeAtLocation(access)) &&
                !recordFieldIsWritten(this.context, sourceType, property, true)
            ) {
                writable(value).optionalFoundCpp = "true";
            }
            const staticField =
                stableResourceField ||
                !this.context.dataTypes.isReferenceStruct(dataType.name) ||
                field.readOnly ||
                sourceField?.readOnly ||
                (owner.recordProperties !== undefined &&
                    owner.staticElementIndex !== undefined &&
                    owner.staticElementsOwner?.staticElements?.[
                        owner.staticElementIndex
                    ]?.recordProperties === owner.recordProperties)
                    ? sourceField
                    : undefined;
            const handleType =
                field.type.kind === "optional" &&
                field.type.inner.kind === "handle"
                    ? field.type.inner
                    : field.type.kind === "handle"
                      ? field.type
                      : undefined;
            if (staticField && handleType && isHandleKind(staticField.kind)) {
                const baseValue =
                    field.type.kind === "optional"
                        ? {
                              ...this.presentOptionalValue(value, handleType),
                              optionalFoundCpp: "true",
                          }
                        : value;
                const transported = withCommonResourceMetadata(baseValue, [
                    staticField,
                ]);
                return handleType.ownedEngine ||
                    baseValue.kind === "picking-info"
                    ? transported
                    : commonResourceValue(transported, [staticField]);
            }
            // A record, or a struct leaf knowing some of its fields (a
            // returned record's nested one).
            if (
                (staticField?.kind === "record" ||
                    (staticField?.dataType?.kind === "struct" &&
                        staticField.recordProperties !== undefined)) &&
                unwrittenRecordField &&
                unreplacedCell
            ) {
                if (staticField.recordProperties) {
                    writable(value).recordProperties =
                        staticField.recordProperties;
                }
                if (staticField.recordOwnKeys) {
                    writable(value).recordOwnKeys = staticField.recordOwnKeys;
                }
                // The field's object is the one its creating literal stores there.
                const literal =
                    created && ts.isObjectLiteralExpression(created.literal)
                        ? literalFieldObject(
                              this.context.checker,
                              created.literal,
                              property,
                          )
                        : undefined;
                if (literal) writable(value).recordLiteral = literal;
                if (field.type.kind === "optional") {
                    writable(value).optionalFoundCpp = "true";
                }
            }
            // An array slot, or a union slot whose array arm holds the
            // record's linked array (`retainRecordArrayLiteralFacts`) and
            // no write in the program can change.
            const slotType =
                field.type.kind === "optional" ? field.type.inner : field.type;
            if (
                staticField &&
                (slotType.kind === "vector" ||
                    (slotType.kind === "union" &&
                        soleArrayArmIndex(slotType) >= 0 &&
                        staticField.dataType?.kind === "vector" &&
                        this.unwrittenSlotArrays(field, staticField)))
            )
                return { ...value, ...elementFacts(staticField) };
            if (staticField?.staticNumber !== undefined) {
                writable(value).staticNumber = staticField.staticNumber;
            }
            if (staticField?.staticString !== undefined) {
                writable(value).staticString = staticField.staticString;
            }
            if (staticField?.staticBoolean !== undefined) {
                writable(value).staticBoolean = staticField.staticBoolean;
            }
            return value;
        }
        if (
            (dataType.kind === "vector" ||
                dataType.kind === "span" ||
                isTypedArrayType(dataType) ||
                dataType.kind === "i64array" ||
                dataType.kind === "u64array") &&
            property === "length"
        ) {
            this.context.reachJsData();
            // A container built from a literal and never resized has a
            // length generation knows, and knowing it is what lets a
            // counted `for` over it unroll — the difference between three
            // mesh records and one `createBox` run three times.
            const cardinality =
                owner.collectionCardinality ??
                owner.staticElementsOwner?.collectionCardinality;
            let fixed = cardinality?.untrackedAliases
                ? undefined
                : this.fixedLengths.get(cppRootName(owner.cpp));
            const elements = (owner.staticElementsOwner ?? owner)
                .staticElements;
            if (
                fixed === undefined &&
                !cardinality?.untrackedAliases &&
                (dataType.kind === "vector" || dataType.kind === "span") &&
                elements !== undefined &&
                this.context.bindings.recordPropertiesAreCurrent(owner)
            ) {
                const type = this.context.checker.getTypeAtLocation(
                    access.expression,
                );
                if (
                    arrayWriteObservation(
                        this.context,
                        type,
                        type,
                        access.expression,
                    ) === undefined
                )
                    fixed = elements.length;
            }
            return {
                kind: "number",
                cpp: `bbl::js::array_length(${owner.cpp})`,
                ...(fixed === undefined ? {} : { staticNumber: fixed }),
                dataType: { kind: "number" },
            };
        }
        if (
            (dataType.kind === "map" || dataType.kind === "set") &&
            property === "size" &&
            (dataType.kind !== "map" || !dataType.dictionary)
        ) {
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}.size())`,
                dataType: { kind: "number" },
            };
        }
        if (dataType.kind === "map" && dataType.key.kind === "string") {
            return this.mapPropertyValue(
                owner.cpp,
                this.context.cppString(property),
                dataType.value,
            );
        }
        if (
            dataType.kind === "u8array" ||
            dataType.kind === "i64array" ||
            dataType.kind === "u64array" ||
            dataType.kind === "dataview" ||
            dataType.kind === "bufferview"
        ) {
            if (property === "buffer") {
                return {
                    kind: "data",
                    cpp: `${owner.cpp}.buffer()`,
                    dataType: { kind: "arraybuffer" },
                };
            }
            if (property === "byteOffset") {
                return {
                    kind: "number",
                    cpp: `static_cast<double>(${owner.cpp}.byte_offset())`,
                    dataType: { kind: "number" },
                };
            }
            if (property === "byteLength") {
                return {
                    kind: "number",
                    cpp: `static_cast<double>(${owner.cpp}.byte_length())`,
                    dataType: { kind: "number" },
                };
            }
        }
        if (isTypedArrayType(dataType) && dataType.kind !== "u8array") {
            if (property === "buffer") {
                return {
                    kind: "data",
                    cpp: `bbl::js::ArrayBuffer(${owner.cpp})`,
                    dataType: { kind: "arraybuffer" },
                };
            }
            if (property === "byteOffset") {
                return {
                    kind: "number",
                    cpp: `static_cast<double>(bbl::js::typed_array_byte_offset(${owner.cpp}))`,
                    dataType: { kind: "number" },
                };
            }
            if (property === "byteLength") {
                return {
                    kind: "number",
                    cpp:
                        `static_cast<double>(${owner.cpp}.size() * ` +
                        `sizeof(${this.context.dataTypes.cppType(dataType)}::value_type))`,
                    dataType: { kind: "number" },
                };
            }
        }
        // The storage kind fixes the class of every value it holds.
        if (isTypedArrayType(dataType) && property === "constructor") {
            if (expressionMayRunCode(access.expression))
                this.context.emitDiscardedValue(owner);
            return {
                kind: "typed-array-constructor",
                cpp: "",
                typedArrayConstructor: dataType.kind,
            };
        }
        if (dataType.kind === "arraybuffer" && property === "byteLength") {
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}.byte_length())`,
                dataType: { kind: "number" },
            };
        }
        if (dataType.kind === "numberindex" && property === "length") {
            this.context.reachJsData();
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}.size())`,
                dataType: { kind: "number" },
            };
        }
        if (dataType.kind === "string" && property === "length") {
            this.context.reachJsData();
            return {
                kind: "number",
                cpp: `bbl::js::string_length(${owner.cpp})`,
                dataType: { kind: "number" },
            };
        }
        if (
            (dataType.kind === "tuple" || dataType.kind === "product") &&
            property === "length"
        ) {
            const length =
                dataType.kind === "tuple"
                    ? dataType.arity
                    : dataType.elements.length;
            return {
                kind: "number",
                cpp: `${length}.0`,
                staticNumber: length,
            };
        }
        if (dataType.kind === "table" && property === "length") {
            const length = dataType.dimensions[0]!;
            return {
                kind: "number",
                cpp: `${length}.0`,
                staticNumber: length,
            };
        }
        if (dataType.kind === "enummap") {
            const enumType = {
                kind: "enum" as const,
                name: dataType.enumName,
            };
            const tag = this.context.dataTypes.enumMemberCpp(
                enumType,
                property,
                access,
            );
            this.context.reachJsData();
            const table = this.constTable(access);
            const read = this.leafValue(
                `bbl::js::enum_map_at(${owner.cpp}, ${tag})`,
                dataType.element,
            );
            return table
                ? this.tableMember(access, table, property, read)
                : read;
        }
        // Error views expose their message and dynamic constructor name.
        const carried = owner.nativeError
            ? owner.recordProperties?.[property]
            : undefined;
        if (carried) {
            return carried;
        }
        this.context.fail(
            access,
            `Unsupported data property '${property}' on ${dataType.kind}.`,
        );
    }

    /** Read a statically selected lane while retaining its declared type. */
    public fixedTupleElement(
        value: Value,
        index: number,
        node: ts.Node,
    ): Value | undefined {
        const type = value.dataType;
        if (type?.kind !== "tuple" && type?.kind !== "product")
            return undefined;
        const length =
            type.kind === "tuple" ? type.arity : type.elements.length;
        if (!Number.isInteger(index) || index < 0 || index >= length)
            this.context.fail(node, `Tuple index ${index} is out of range.`);
        if (type.kind !== "product")
            return this.leafValue(`${value.cpp}[${index}]`, {
                kind: "number",
            });
        const lane = this.leafValue(
            `(${value.cpp}).template get<${index}>()`,
            type.elements[index]!,
        );
        // A lane of a stable tuple is borrowed by what binds it, as the
        // element object itself is.
        return this.context.hasStableNativeBinding(value)
            ? { ...lane, stableOwnerCpp: value.stableOwnerCpp ?? value.cpp }
            : lane;
    }

    /** Rest binding creates fresh array storage, retaining the identity of its elements. */
    public arrayRestValue(value: Value, index: number, node: ts.Node): Value {
        this.invalidateRecordArrayFacts(value);
        const sourceType = value.dataType;
        let type: DataType;
        let initializer: string;
        if (sourceType?.kind === "vector") {
            const declared = this.dataTypeAt(node);
            type = declared?.kind === "vector" ? declared : sourceType;
            if (
                type.kind === "vector" &&
                !dataTypesEqual(type.element, sourceType.element)
            ) {
                const elementType = type.element;
                const result =
                    this.context.allocateTemporaryCppName("rest_array");
                const position =
                    this.context.allocateTemporaryCppName("rest_index");
                let converted = "";
                const lines = this.context.captureEmittedLines(() => {
                    converted = this.compileKnownValueForSink(
                        this.leafValue(
                            `${value.cpp}[${position}]`,
                            sourceType.element,
                        ),
                        elementType,
                        node,
                    );
                });
                initializer =
                    `([&]() { ${this.context.dataTypes.cppType(type)} ${result}; ` +
                    `for (std::size_t ${position} = ${index}; ${position} < ${value.cpp}.size(); ++${position}) { ${lines.join("\n")} ${result}.push_back(${converted}); } return ${result}; }())`;
            } else {
                initializer =
                    `${this.context.dataTypes.cppType(type)}(` +
                    `${value.cpp}.begin() + std::min<std::size_t>(${index}, ${value.cpp}.size()), ${value.cpp}.end())`;
            }
        } else {
            let elements: Value[];
            if (value.kind === "tuple" && value.tupleElements) {
                elements = value.tupleElements.slice(index);
                const declared =
                    this.dataTypeAt(node) ??
                    (elements.length === 0
                        ? this.context.dataTypes.tupleStorage([])
                        : undefined);
                if (!declared)
                    this.context.fail(
                        node,
                        "A rest binding requires a concrete array type.",
                    );
                type = declared;
            } else if (
                sourceType?.kind === "tuple" ||
                sourceType?.kind === "product"
            ) {
                const types: DataType[] =
                    sourceType.kind === "product"
                        ? sourceType.elements
                        : Array.from({ length: sourceType.arity }, () => ({
                              kind: "number",
                          }));
                const remaining = types.slice(index);
                type = this.context.dataTypes.tupleStorage(remaining);
                elements = remaining.map((_type, offset) =>
                    this.fixedTupleElement(value, index + offset, node)!,
                );
            } else {
                this.context.fail(
                    node,
                    "A rest binding requires an array or tuple value.",
                );
            }
            initializer = this.compileKnownValueForSink(
                { kind: "tuple", cpp: "", tupleElements: elements },
                type,
                node,
            );
        }
        this.context.reachJsData();
        const cpp = this.context.allocateTemporaryCppName("binding_rest");
        this.context.emit({
            kind: "declaration",
            type: "auto",
            name: cpp,
            initializer: initializer,
            attributes: "[[maybe_unused]] ",
        });
        this.registerLocal(cpp, "owned");
        return {
            ...this.leafValue(cpp, type),
            nativeCaptures: [this.context.registerNativeBinding(cpp)],
        };
    }

    /**
     * Whether an element access's index can observe or change what its owner
     * expression evaluates. JavaScript evaluates the owner first; an index that
     * runs code emits its statements ahead of an owner that stays an
     * expression, so the owner is read into a temporary first when the two
     * touch the same storage and one writes it (`EvaluationOrder`). An index
     * that runs only code touching nothing the owner touches -- a pure helper
     * over locals -- reads the same element in either order.
     */
    private indexMayChangeOwner(access: ts.ElementAccessExpression): boolean {
        return (
            expressionMayRunCode(access.argumentExpression) &&
            this.context.evaluationOrder.operandsToPin([
                access.expression,
                access.argumentExpression,
            ])[0] === true
        );
    }

    private elementRead(
        ownerValue: Value,
        access: ts.ElementAccessExpression,
        mode: "read" | "write" = "read",
        preparedIndex?: Value,
    ): Value | undefined {
        let owner = this.stringReceiver(
            this.narrowOptional(ownerValue, access.expression),
            access,
        );
        if (owner.dataType?.kind === "optional" && !access.questionDotToken)
            owner = this.presentForAccess(owner);
        const dataType = owner.dataType;
        if (!dataType) {
            return undefined;
        }
        if (dataType.kind === "i64array" || dataType.kind === "u64array") {
            // The array is read before an index that may replace it.
            const array = this.indexMayChangeOwner(access)
                ? this.context.bindings.pinValueToTemporary(
                      owner,
                      "bigint_array",
                      access.expression,
                  )
                : owner;
            const index = preparedIndex
                ? this.compileKnownValueForSink(
                      preparedIndex,
                      { kind: "number" },
                      access.argumentExpression,
                  )
                : this.context.compileNumber(
                      access.argumentExpression,
                      "double",
                  );
            this.context.reachJsData();
            return bigintArrayElementAccess(
                this,
                array,
                index,
                mode,
                this.context.cppString(this.indexSiteLabel(access)),
            );
        }
        if (dataType.kind === "file-list") {
            if (mode === "write")
                return this.context.fail(
                    access,
                    "FileList indexed mutation is not represented.",
                );
            return browserFileElementRead(
                this.context,
                owner,
                access,
                preparedIndex,
            );
        }
        if (dataType.kind === "arguments") {
            if (mode === "write")
                return this.context.fail(
                    access,
                    "Arguments indexed mutation is not represented.",
                );
            const retained = this.context.bindings.retainedValue(
                owner,
                "arguments_owner",
            );
            const index =
                preparedIndex ??
                this.context.compileValue(access.argumentExpression);
            const result = this.context.dataTypes.nullableType(
                dataType.element,
                true,
            );
            return {
                ...this.leafValue(
                    `${retained.cpp}.get(${this.compileKnownValueForSink(index, { kind: "number" }, access.argumentExpression)})`,
                    result,
                ),
                freshData: true,
            };
        }
        // An element write changes the array whatever path names it: a
        // field's array (`record.lanes[0] = x`) drops the element facts its
        // record holds, which the root binding's do not reach.
        if (
            mode === "write" &&
            (dataType.kind === "tuple" || dataType.kind === "vector")
        ) {
            this.invalidateStaticElements(owner);
        }
        if (dataType.kind === "module-namespace") {
            owner = this.context.bindings.pinValueToTemporary(
                owner,
                "module_namespace",
            );
            const index =
                preparedIndex ??
                this.context.compileValue(access.argumentExpression);
            if (index.staticString === undefined)
                return this.context.fail(
                    access,
                    "Module namespace indexing requires a static exported name.",
                );
            return (
                this.context.moduleNamespaces.member(
                    owner,
                    index.staticString,
                    access,
                ) ?? undefinedValue()
            );
        }
        if (dataType.kind === "union") {
            if (
                !dataType.members.every(
                    (member) =>
                        isTypedArrayType(member) ||
                        member.kind === "vector" ||
                        member.kind === "span" ||
                        member.kind === "tuple",
                )
            )
                this.context.fail(
                    access,
                    "Element access is not supported on data union.",
                );
            if (mode === "write")
                this.context.fail(
                    access,
                    "Element writes through a data union are not supported; narrow it to one member first.",
                );
            // The owner is read before the index, which may rebind it; the
            // index is read once, whichever member reads it.
            const receiver = this.indexMayChangeOwner(access)
                ? this.context.bindings.retainedValue(owner, "indexed_union")
                : owner;
            const index =
                preparedIndex ??
                this.context.compileValue(access.argumentExpression);
            let member = index;
            if (index.staticNumber === undefined) {
                const pinned =
                    this.context.allocateTemporaryCppName("union_index");
                this.context.emit({
                    kind: "declaration",
                    type: "const double",
                    name: pinned,
                    initializer: this.compileKnownValueForSink(
                        index,
                        { kind: "number" },
                        access.argumentExpression,
                    ),
                });
                member = {
                    ...this.leafValue(pinned, { kind: "number" }),
                    nativeCaptures: [
                        this.context.registerNativeBinding(pinned),
                    ],
                };
            }
            return this.unionMemberRead(
                receiver,
                dataType.members,
                access,
                (value) =>
                    this.elementRead(value, access, "read", member) ??
                    this.context.fail(
                        access,
                        "Element access is not supported on data union.",
                    ),
                [
                    ...(receiver.nativeCaptures ?? []),
                    ...(member.nativeCaptures ?? []),
                ],
            );
        }
        if (
            (dataType.kind === "vector" || dataType.kind === "tuple") &&
            this.indexMayChangeOwner(access)
        ) {
            const receiver =
                this.context.allocateTemporaryCppName("indexed_array");
            this.context.emit({
                kind: "declaration",
                type: "auto",
                name: receiver,
                initializer: owner.cpp,
            });
            owner = {
                ...owner,
                cpp: receiver,
                nativeCaptures: [this.context.registerNativeBinding(receiver)],
            };
        }
        if (dataType.kind === "product") {
            // Each lane reads the owner once: a read of existing storage the
            // index cannot change is read in place, anything else once into
            // a receiver.
            const receiver =
                readsNativeStorage(owner) && !this.indexMayChangeOwner(access)
                    ? owner.cpp
                    : this.context.bindings.retainedValue(
                          owner,
                          "indexed_tuple",
                      ).cpp;
            const index =
                preparedIndex ??
                this.context.compileValue(access.argumentExpression);
            if (index.staticNumber !== undefined) {
                if (
                    mode === "read" &&
                    (!Number.isInteger(index.staticNumber) ||
                        index.staticNumber < 0 ||
                        index.staticNumber >= dataType.elements.length)
                )
                    return undefinedValue();
                return this.fixedTupleElement(
                    { ...owner, cpp: receiver },
                    index.staticNumber,
                    access,
                );
            }
            if (mode === "write")
                this.context.fail(
                    access,
                    "Dynamic mixed-tuple writes require mutable union-backed lanes.",
                );
            const elementTsType = arrayElementType(
                this.context.checker,
                this.context.checker.getTypeAtLocation(access.expression),
            );
            const elementType = elementTsType
                ? this.context.dataTypes.fromTsType(elementTsType, access)
                : undefined;
            if (!elementType)
                this.context.fail(
                    access,
                    "Mixed tuple indexing requires a concrete element union.",
                );
            const resultType = this.context.dataTypes.nullableType(elementType);
            const indexCpp =
                this.context.allocateTemporaryCppName("tuple_index");
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: indexCpp,
                initializer: this.compileKnownValueForSink(
                    index,
                    { kind: "number" },
                    access.argumentExpression,
                ),
            });
            const result =
                this.context.allocateTemporaryCppName("tuple_element");
            this.context.emit(
                `const auto ${result} = [&]() -> ${this.context.dataTypes.cppType(resultType)} {`,
            );
            this.context.increaseIndent();
            for (let lane = 0; lane < dataType.elements.length; ++lane) {
                const value = this.fixedTupleElement(
                    { ...owner, cpp: receiver },
                    lane,
                    access,
                )!;
                this.context.emit(
                    `if (${indexCpp} == ${lane}.0) return ${this.compileKnownValueForSink(value, resultType, access)};`,
                );
            }
            this.context.emit({
                kind: "control",
                code: "return std::nullopt;",
                transfer: "return",
            });
            this.context.decreaseIndent();
            this.context.emit("}();");
            return {
                ...this.leafValue(result, resultType),
                preserveUncheckedLookup: true,
            };
        }
        if (dataType.kind === "numberindex") {
            const receiver =
                this.context.allocateTemporaryCppName("indexed_numbers");
            const selection = expressionMayRunCode(access.argumentExpression)
                ? "const auto"
                : "const auto&";
            this.context.emit({
                kind: "declaration",
                type: selection,
                name: receiver,
                initializer: owner.cpp,
            });
            const index = this.context.compileNumber(
                access.argumentExpression,
                "double",
            );
            const site = this.context.cppString(this.indexSiteLabel(access));
            return {
                kind: "number",
                cpp: `${receiver}.${mode === "write" ? "slot" : "read"}(${index}, ${site})`,
                dataType: { kind: "number" },
                ...(mode === "write"
                    ? { dataStore: "numberindex" as const }
                    : {}),
            };
        }
        if (dataType.kind === "string") {
            if (mode === "write")
                this.context.fail(
                    access,
                    "String element writes are not supported.",
                );
            let source = this.stringIndexReceiver(owner, access);
            if (
                expressionMayRunCode(access.argumentExpression) &&
                source === owner.cpp &&
                (owner.staticString === undefined ||
                    source !== this.context.cppString(owner.staticString))
            ) {
                source =
                    this.context.allocateTemporaryCppName("indexed_string");
                this.context.emit({
                    kind: "declaration",
                    type: "const std::string",
                    name: source,
                    initializer: owner.cpp,
                });
            }
            const index = this.context.compileValue(access.argumentExpression);
            if (
                owner.staticString !== undefined &&
                index.staticNumber !== undefined
            ) {
                const character = owner.staticString[index.staticNumber];
                return character === undefined
                    ? undefinedValue()
                    : {
                          kind: "string",
                          cpp: this.context.cppString(character),
                          staticString: character,
                          dataType: { kind: "string" },
                      };
            }
            const indexCpp = this.compileKnownValueForSink(
                index,
                { kind: "number" },
                access.argumentExpression,
            );
            this.context.reachJsData();
            return {
                ...this.leafValue(
                    `bbl::js::string_index(${source}, ${indexCpp})`,
                    { kind: "optional", inner: { kind: "string" } },
                ),
                preserveUncheckedLookup: true,
            };
        }
        if (dataType.kind === "json") {
            return compileJsonElementRead(
                this.context,
                owner,
                access.argumentExpression,
            );
        }
        if (dataType.kind === "map") {
            // A number-keyed dictionary read by property name (a `for...in`
            // key) finds the number that name spells.
            const key =
                dataType.dictionary &&
                dataType.key.kind === "number" &&
                valueKindOf(
                    this.context.checker.getTypeAtLocation(
                        access.argumentExpression,
                    ),
                ) === "string"
                    ? `bbl::js::number_property_key(${this.compileForSink(
                          access.argumentExpression,
                          { kind: "string" },
                      )})`
                    : this.compileForSink(
                          access.argumentExpression,
                          dataType.key,
                      );
            return this.mapPropertyValue(owner.cpp, key, dataType.value);
        }
        if (dataType.kind === "enummap") {
            // A `Record` is keyed by the union's tag, not by a number,
            // so the index compiles as that enum and selects its slot.
            const tag = this.compileEnumIndex(
                access.argumentExpression,
                dataType.enumName,
            );
            this.context.reachJsData();
            const table = this.constTable(access);
            const key =
                table &&
                this.context.probeEmission(
                    () => this.context.compileValue(access.argumentExpression),
                    () => false,
                ).staticString;
            const read = this.leafValue(
                `bbl::js::enum_map_at(${owner.cpp}, ${tag})`,
                dataType.element,
            );
            return table && key !== undefined
                ? this.tableMember(access, table, key, read)
                : read;
        }
        if (dataType.kind === "struct") {
            // A write through a view of fixed fields names its field by a
            // literal key or a finite key union, as a struct key does.
            if (
                this.context.dataTypes.isReferenceStruct(dataType.name) &&
                this.indexMayChangeOwner(access)
            )
                owner = this.context.bindings.pinValueToTemporary(
                    owner,
                    "indexed_owner",
                    access.expression,
                );
            const keyTsType = this.context.checker.getTypeAtLocation(
                access.argumentExpression,
            );
            if (
                this.declaredAsDictionary(access.expression) &&
                !(
                    mode === "write" &&
                    unionMembers(keyTsType).every((member) =>
                        member.isStringLiteral(),
                    )
                )
            )
                return this.fixedFieldDictionaryRead(
                    owner,
                    dataType,
                    access,
                    mode,
                );
            const staticMember = this.context.probeEmission(() => {
                const key = this.context.compileValue(
                    access.argumentExpression,
                );
                const name = this.elementKeyName(access, key);
                if (name === undefined) return undefined;
                this.context.emitDiscardedValue(key);
                const field = this.context.dataTypes.structField(
                    dataType.name,
                    name,
                    access,
                    "accessors",
                );
                const arrow = this.context.dataTypes.memberAccess(
                    dataType.name,
                );
                if (field.accessor)
                    return this.accessorRead(
                        `${owner.cpp}${arrow}${field.name}`,
                        field.type,
                        mode,
                        access,
                    );
                if (mode === "write" && owner.recordProperties)
                    delete writable(owner.recordProperties)[name];
                const known =
                    mode === "read" &&
                    (field.readOnly || owner.recordOwnKeys || arrow === ".")
                        ? owner.recordProperties?.[name]
                        : undefined;
                const read = withNativeMetadata(
                    {
                        ...this.leafValue(
                            `${owner.cpp}${arrow}${field.name}`,
                            field.type,
                        ),
                        nativeLvalue: true,
                    },
                    known,
                );
                // The field's own presence flag defers to a member its record
                // knows present.
                return knownCondition(known?.optionalFoundCpp) === true
                    ? { ...read, optionalFoundCpp: "true" }
                    : read;
            });
            if (staticMember) return staticMember;
            const keyType = this.dataTypeAt(access.argumentExpression);
            // A string key reads the fields as one dictionary would.
            if (keyType?.kind === "string")
                return this.fixedFieldDictionaryRead(
                    owner,
                    dataType,
                    access,
                    mode,
                );
            if (keyType?.kind !== "enum") {
                this.context.fail(
                    access.argumentExpression,
                    "Dynamic struct access requires a finite string-literal key union.",
                );
            }
            const members = this.context.dataTypes.enumMembers(keyType.name);
            if (members.length === 0) {
                this.context.fail(
                    access.argumentExpression,
                    "Dynamic struct access requires at least one key.",
                );
            }
            // A key the record's type admits as absent and the struct's
            // records provably lack reads undefined, as a named read of it
            // does (`absentPropertyRead`); a write needs its field.
            const keyedType = this.context.checker.getNonNullableType(
                this.context.checker.getTypeAtLocation(access.expression),
            );
            const keyed = members.map((member) =>
                mode === "read" &&
                this.admitsAbsentProperty(
                    access.expression,
                    this.context.checker.getPropertyOfType(keyedType, member),
                ) &&
                this.context.dataTypes.absentRecordProperty(
                    dataType.name,
                    member,
                    access,
                )
                    ? undefined
                    : this.context.dataTypes.structField(
                          dataType.name,
                          member,
                          access,
                          "accessors",
                      ),
            );
            const fields = keyed.filter((field) => field !== undefined);
            if (fields.length === 0) {
                this.context.emitDiscardedValue(
                    this.context.compileValue(access.argumentExpression),
                );
                return undefinedValue();
            }
            // Fields of several types read as the one type the access has
            // (two layouts' records as their union's), each converted.
            const joinedType =
                mode === "read" &&
                fields.some(
                    (field) => !dataTypesEqual(field.type, fields[0]!.type),
                ) &&
                !fields.some((field) => field.accessor)
                    ? this.dataTypeAt(access)
                    : undefined;
            const commonType = joinedType ?? fields[0]!.type;
            if (
                fields.length !== keyed.length &&
                fields.some((field) => field.accessor)
            ) {
                this.context.fail(
                    access,
                    "A dynamic key over accessor fields requires a field for each of its keys.",
                );
            }
            if (mode === "write" && owner.recordProperties)
                for (const field of fields)
                    delete writable(owner.recordProperties)[field.sourceName];
            if (mode === "write" && fields.some((field) => field.accessor))
                this.accessorRead("", commonType, mode, access);
            if (
                !joinedType &&
                fields.some((field) => !dataTypesEqual(field.type, commonType))
            ) {
                this.context.fail(
                    access,
                    "Dynamic struct keys must select fields with one common data type.",
                );
            }
            const key = this.compileEnumIndex(
                access.argumentExpression,
                keyType.name,
            );
            const arrow = this.context.dataTypes.memberAccess(dataType.name);
            const slot = fields.some((field) => field.accessor)
                ? this.context.dataTypes.keyedSlotMember(
                      dataType.name,
                      keyType,
                      access,
                  )
                : undefined;
            if (slot)
                return this.accessorRead(
                    `${owner.cpp}${arrow}${slot}(${key})`,
                    commonType,
                    mode,
                    access,
                );
            const keyTemporary =
                this.context.allocateTemporaryCppName("property_key");
            // The read is undefined under a key no field stores, so it
            // answers a nullable value in place of the selected field.
            const selectedType =
                fields.length === keyed.length
                    ? commonType
                    : this.context.dataTypes.nullableType(commonType, true);
            // An accessor slot answers its getter's value.
            const read = (field: DataStructField | undefined): string => {
                if (!field)
                    return this.context.dataTypes.absentValue(selectedType);
                const own = `${owner.cpp}${arrow}${field.name}${field.accessor ? ".get()" : ""}`;
                const stored = joinedType
                    ? this.compileKnownValueForSink(
                          this.leafValue(own, field.type),
                          joinedType,
                          access,
                      )
                    : own;
                return selectedType === commonType
                    ? stored
                    : this.context.dataTypes.presentValue(selectedType, stored);
            };
            let selected = read(keyed.at(-1));
            for (let index = members.length - 2; index >= 0; --index) {
                const member = members[index]!;
                const memberCpp = this.context.dataTypes.enumMemberCpp(
                    keyType,
                    member,
                    access,
                );
                selected =
                    `(${keyTemporary} == ${memberCpp} ? ` +
                    `${read(keyed[index])} : ${selected})`;
            }
            return {
                ...this.leafValue(
                    `([&](const auto ${keyTemporary}) -> decltype(auto) { ` +
                        `return (${selected}); })(${key})`,
                    selectedType,
                ),
                ...(fields.some((field) => field.uncheckedProperty)
                    ? { preserveUncheckedLookup: true as const }
                    : {}),
            };
        }
        const ownedRead = owner.freshData && mode === "read";
        // Index calls, getters and mutations can replace the array binding.
        // Scalar arithmetic over locals and pure helpers cannot, so those
        // accesses need no extra wrapper copy before their index is evaluated.
        const typedIndexRunsCode =
            isTypedArrayType(dataType) && this.indexMayChangeOwner(access);
        // Accessor reads return owning views by value. Materialize that view
        // before taking its writable slot, just as for an effectful index.
        const ownedTypedStore =
            mode === "write" &&
            isTypedArrayType(dataType) &&
            !owner.nativeLvalue &&
            !namesStableOwner(owner);
        const retainedTypedOwner = typedIndexRunsCode || ownedTypedStore;
        const retainedIndexOwner = ownedRead || retainedTypedOwner;
        let index = "";
        const compileIndex = (): void => {
            index = preparedIndex
                ? this.compileKnownValueForSink(
                      preparedIndex,
                      { kind: "number" },
                      access.argumentExpression,
                  )
                : this.context.compileNumber(
                      access.argumentExpression,
                      "double",
                  );
        };
        const indexLines = retainedIndexOwner
            ? this.context.captureEmittedLines(compileIndex)
            : (compileIndex(), []);
        const ownerChoices =
            mode === "read" &&
            !retainedIndexOwner &&
            dataType.kind === "vector" &&
            dataType.element.kind === "handle" &&
            !dataType.element.ownedEngine &&
            dataType.element.handle !== "engine"
                ? (owner.staticElementsOwner?.staticElements ??
                  owner.staticElements)
                : undefined;
        let ownerIndex: Value | undefined;
        if (
            ownerChoices?.length &&
            ownerChoices.every((candidate) => candidate.engineCpp) &&
            ownerChoices.some(
                (candidate) =>
                    candidate.engineCpp !== ownerChoices[0]!.engineCpp,
            ) &&
            preparedIndex?.staticNumber === undefined &&
            staticNumberValue(this.context, access.argumentExpression) ===
                undefined
        ) {
            ownerIndex = pinOperand(
                this.context,
                this.leafValue(index, { kind: "number" }),
                access.argumentExpression,
                "resource_index",
            );
            index = ownerIndex.cpp;
        }
        const elementType = arrayElementType(
            this.context.checker,
            this.context.checker.getTypeAtLocation(access.expression),
        );
        const nullableElementRead =
            mode === "read" &&
            dataType.kind === "vector" &&
            dataType.element.kind === "optional" &&
            elementType !== undefined &&
            slotHoldsOnlyNull(elementType);
        // The slot test reads the index again, so an index that runs code
        // is read once, first.
        if (
            nullableElementRead &&
            !retainedIndexOwner &&
            expressionMayRunCode(access.argumentExpression)
        ) {
            const pinned =
                this.context.allocateTemporaryCppName("element_index");
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: pinned,
                initializer: index,
                attributes: "[[maybe_unused]] ",
            });
            index = pinned;
        }
        const indexedOwner = retainedIndexOwner
            ? this.context.allocateTemporaryCppName("indexed_owner")
            : owner.cpp;
        this.context.reachJsData();
        // Only proven arms use it: a proven counter is a non-negative integer.
        // A held store key is the counter's value before the right side,
        // which the live counter no longer is.
        const counter =
            ownerIndex || this.isHeldStoreKey(access.argumentExpression)
                ? undefined
                : this.integerCounterIndex(access.argumentExpression);
        const nativeIndex = counter
            ? `static_cast<std::size_t>(${preparedIndex ? index : counter})`
            : `bbl::js::array_index(${index})`;
        // Index provenance decides the emission arm. An index the
        // compiler proves in bounds — a static index against a
        // statically known length, or the induction variable of a
        // canonical `for (let i = 0; i < arr.length; i++)` over the
        // same array — keeps the raw fast path. Other reads preserve
        // absence in optional storage or convert it to NaN for numeric
        // consumers; reads with neither representation use the checked
        // accessor, which throws with the source location on a miss.
        // A vector write stays on the JavaScript growth semantics
        // either way; the checked form only refuses an index no
        // JavaScript array element could have.
        const proven =
            this.indexProvenInBounds(owner, access, dataType) ||
            (dataType.kind === "vector" &&
                mode === "write" &&
                this.staticGrowthIndex(access));
        const site = (): string =>
            this.context.cppString(this.indexSiteLabel(access));
        // A missed number whose consumer reads `undefined` as NaN reads NaN.
        const missReadsNaN =
            mode === "read" &&
            !proven &&
            (isTypedArrayType(dataType) ||
                dataType.kind === "tuple" ||
                (dataType.kind === "table" &&
                    dataType.dimensions.length === 1) ||
                ((dataType.kind === "vector" || dataType.kind === "span") &&
                    dataType.element.kind === "number")) &&
            readsUndefinedAsNaN(this.context.checker, access);
        const element = missReadsNaN
            ? `bbl::js::number_at(${indexedOwner}, ${index})`
            : dataType.kind === "vector" && mode === "write"
              ? proven
                  ? `bbl::js::array_index_write(${owner.cpp}, ${nativeIndex})`
                  : `bbl::js::array_index_write_checked(${owner.cpp}, ${index}, ${site()})`
              : dataType.kind === "vector" &&
                  dataType.element.kind === "optional" &&
                  mode === "read" &&
                  !proven
                ? `bbl::js::array_at_or_default(${indexedOwner}, ${index})`
                : proven
                  ? isTypedArrayType(dataType)
                      ? `bbl::js::typed_array_${mode === "write" ? "slot" : "load"}(${indexedOwner}, ${nativeIndex})`
                      : `${indexedOwner}[${nativeIndex}]`
                  : mode === "write" &&
                      (isTypedArrayType(dataType) || dataType.kind === "tuple")
                    ? `bbl::js::array_store_checked(${indexedOwner}, ${index}, ${site()})`
                    : `bbl::js::array_index_checked(${indexedOwner}, ${index}, ${site()})`;
        // Keep fresh containers and retained typed-array owners alive until
        // the index finishes. Numeric writes return a slot that owns its view;
        // reads return values. This expression stays behind its source guard.
        const retainedOwner = retainedTypedOwner
            ? `bbl::js::retain_typed_array_owner(${owner.cpp})`
            : owner.cpp;
        const indexed = retainedIndexOwner
            ? `([&]() { auto ${indexedOwner} = ${retainedOwner};\n` +
              indexLines.map((line) => `    ${line}\n`).join("") +
              `    return ${element}; }())`
            : element;
        if (isTypedArrayType(dataType)) {
            // Reads widen to JavaScript numbers; writes keep the raw
            // element lvalue and record the storage so assignment inserts
            // the exact conversion (fround for f32, ToUint32 for u32).
            if (mode === "write") {
                // A named owner (a local, parameter or cell) outlives the
                // statement; the assignment decides whether its right-hand
                // side can replace or release it before the store.
                const borrowedStoreCpp =
                    !retainedIndexOwner && namesStableOwner(owner)
                        ? proven
                            ? `bbl::js::typed_array_borrowed_slot(${owner.cpp}, ${nativeIndex})`
                            : `bbl::js::array_store_borrowed(${owner.cpp}, ${index}, ${site()})`
                        : undefined;
                return {
                    kind: "number",
                    cpp: indexed,
                    dataType: { kind: "number" },
                    dataStore: dataType.kind,
                    ...(borrowedStoreCpp ? { borrowedStoreCpp } : {}),
                };
            }
            return {
                kind: "number",
                cpp: `static_cast<double>(${indexed})`,
                dataType: { kind: "number" },
            };
        }
        switch (dataType.kind) {
            case "vector": {
                // An unproven read can miss the array (`Value.slotFoundCpp`).
                const slot =
                    nullableElementRead && !proven
                        ? {
                              preserveUncheckedLookup: true as const,
                              ...(retainedIndexOwner
                                  ? {}
                                  : {
                                        slotFoundCpp: `bbl::js::array_has_index(${owner.cpp}, ${index})`,
                                    }),
                          }
                        : {};
                const value: Value = {
                    ...this.leafValue(indexed, dataType.element),
                    ...slot,
                    ...(missReadsNaN ? {} : { nativeLvalue: true as const }),
                    nativeCaptures: owner.nativeCaptures ?? [],
                    ...(owner.readOnly ? { readOnly: true as const } : {}),
                    ...(ownedRead &&
                    passesByReference(this.context.dataTypes, dataType.element)
                        ? { freshData: true as const }
                        : {}),
                };
                const candidates =
                    owner.staticElementsOwner?.staticElements ??
                    owner.staticElements ??
                    (owner.runtimeElementTemplate
                        ? [owner.runtimeElementTemplate]
                        : undefined);
                const snapshotOwner = owner.staticElementsOwner ?? owner;
                const recordFacts = snapshotOwner.staticElements;
                if (
                    dataType.element.kind === "struct" &&
                    recordFacts?.[0]?.staticElementIndex === 0 &&
                    recordFacts?.[0]?.staticElementsOwner === snapshotOwner
                ) {
                    writable(value).staticElementsOwner = snapshotOwner;
                    const fixed =
                        preparedIndex?.staticNumber ??
                        staticNumberValue(
                            this.context,
                            access.argumentExpression,
                        );
                    const facts =
                        fixed !== undefined && Number.isInteger(fixed)
                            ? recordFacts[fixed]?.recordProperties
                            : undefined;
                    if (facts && fixed !== undefined) {
                        writable(value).recordProperties = facts;
                        writable(value).staticElementIndex = fixed;
                    } else if (fixed === undefined) {
                        const shared = this.sharedResourceFields(
                            indexed,
                            dataType.element.name,
                            recordFacts,
                            access,
                        );
                        if (shared) writable(value).recordProperties = shared;
                    }
                    if (mode === "write") this.invalidateStaticElements(value);
                }
                if (
                    mode === "read" &&
                    dataType.element.kind === "handle" &&
                    candidates?.length
                ) {
                    const fixed =
                        preparedIndex?.staticNumber ??
                        staticNumberValue(
                            this.context,
                            access.argumentExpression,
                        );
                    const selected =
                        snapshotOwner.staticElements &&
                        fixed !== undefined &&
                        Number.isInteger(fixed)
                            ? snapshotOwner.staticElements[fixed]
                            : undefined;
                    const possible = selected ? [selected] : candidates;
                    if (dataType.element.ownedEngine)
                        return withCommonResourceMetadata(value, possible);
                    // A container read has its own storage and presence. Producer
                    // facts may describe the handle, but cannot replace that storage.
                    const transported = withCommonResourceMetadata(
                        value,
                        possible,
                    );
                    if (value.kind === "picking-info") return transported;
                    const common = commonResourceValue(transported, possible);
                    return ownerIndex && ownerChoices
                        ? this.context.selectResourceOwner(
                              common,
                              ownerChoices,
                              ownerIndex,
                              access,
                          )
                        : common;
                }
                return value;
            }
            case "span":
                return {
                    ...this.leafValue(indexed, dataType.element),
                    readOnly: true,
                };
            case "tuple":
                return {
                    kind: "number",
                    cpp: indexed,
                    dataType: { kind: "number" },
                    nativeCaptures: owner.nativeCaptures ?? [],
                };
            case "table": {
                const remaining = dataType.dimensions.slice(1);
                if (remaining.length === 0) {
                    return {
                        kind: "number",
                        cpp: indexed,
                        dataType: { kind: "number" },
                    };
                }
                return {
                    kind: "data",
                    cpp: indexed,
                    dataType: {
                        kind: "table",
                        dimensions: remaining,
                    },
                };
            }
            default:
                this.context.fail(
                    access,
                    `Element access is not supported on data ${dataType.kind}.`,
                );
        }
    }

    /**
     * Whether this element access provably stays in bounds, so the raw
     * `values[array_index(i)]` fast path is sound. Two cheap proofs,
     * both over facts the emission site already holds:
     *
     *  - a static integer index against a statically known length — a
     *    tuple's arity, a constant table's leading dimension, a typed
     *    array's static construction length, or (outside runtime
     *    control flow, where the source walk is execution order) the
     *    exact element snapshot a generation-tracked array carries;
     *  - the induction variable of an enclosing canonical
     *    `for (let i = <static ≥ 0>; i < arr.length; i++)` over the
     *    same array, with a body that provably cannot shrink it.
     *
     * A static index a snapshot proves OUT of bounds is deliberately
     * not a generation-time refusal: an unrolled loop's dead-guarded
     * first iteration legitimately folds one (scene20 reads
     * `meshes[i - 1]` behind `level !== 0`), so it emits the checked
     * accessor and refuses only if reached.
     */
    private indexProvenInBounds(
        owner: Value,
        access: ts.ElementAccessExpression,
        dataType: DataType,
    ): boolean {
        const staticIndex = staticNumberValue(
            this.context,
            access.argumentExpression,
        );
        if (
            staticIndex !== undefined &&
            Number.isInteger(staticIndex) &&
            staticIndex >= 0
        ) {
            const bound = this.staticIndexBound(owner, access, dataType);
            if (bound !== undefined && staticIndex < bound) {
                return true;
            }
        }
        return this.indexBoundByCanonicalLoop(access);
    }

    /** The native counter an index names when it is a counted loop's own counter. */
    private integerCounterIndex(expression: ts.Expression): string | undefined {
        const unwrapped = this.context.unwrap(expression);
        const value = ts.isIdentifier(unwrapped)
            ? this.context.bindings.lookupOptional(unwrapped)
            : undefined;
        return integerCounterOf(value);
    }

    /**
     * Whether a growing Array write's index is statically a valid
     * JavaScript element index (an integer in `[0, 2^32-1)`). A vector
     * write can never read out of bounds — `array_index_write` extends
     * the array exactly as JavaScript does — so validity of the index
     * itself is the whole proof, with no length needed.
     */
    private staticGrowthIndex(access: ts.ElementAccessExpression): boolean {
        const staticIndex = staticNumberValue(
            this.context,
            access.argumentExpression,
        );
        return staticIndex !== undefined && isArrayIndex(staticIndex);
    }

    /** The statically known element count of `owner`, if it has one. */
    private staticIndexBound(
        owner: Value,
        access: ts.ElementAccessExpression,
        dataType: DataType,
    ): number | undefined {
        if (dataType.kind === "tuple") {
            return dataType.arity;
        }
        if (dataType.kind === "table") {
            return dataType.dimensions[0];
        }
        if (isTypedArrayType(dataType) && access.pos >= 0) {
            return (
                this.staticTypedArrayLengthOf(access.expression) ??
                this.declaredConstTypedArrayLength(access.expression)
            );
        }
        if (
            dataType.kind === "vector" &&
            !this.context.isInRuntimeControlFlow()
        ) {
            // The snapshot is exact at this point of the walk, and at
            // main scope the walk is execution order. Later writes only
            // grow the array (every shrinking route clears the
            // snapshot), so a static index below the snapshot length
            // stays in bounds. Inside runtime control flow emission
            // order is not execution order, so the snapshot proves
            // nothing there.
            return (owner.staticElementsOwner ?? owner).staticElements?.length;
        }
        return undefined;
    }

    /**
     * Verdicts for `for` statements already examined by
     * `indexBoundByCanonicalLoop`, keyed on the loop node. `undefined`
     * records a loop that failed the canonical shape or the body scan.
     */
    private readonly canonicalLoopVerdicts = new EmissionMap<
        ts.ForStatement,
        | {
              indexSymbol: ts.Symbol;
              boundOwner: ts.Expression;
          }
        | undefined
    >();

    /**
     * Whether the access indexes with the induction variable of an
     * enclosing canonical length-bound `for` loop over the same array.
     * The emitted loop re-tests `i < arr.length` before every
     * iteration, so the read is in bounds as long as nothing between
     * the test and the read mutates `i` or shrinks the array — which
     * the body scan in `canonicalLoopFacts` rules out. The walk never
     * crosses a function boundary: a closure body does not run under
     * the loop's condition.
     */
    private indexBoundByCanonicalLoop(
        access: ts.ElementAccessExpression,
    ): boolean {
        const indexExpression = this.context.unwrap(access.argumentExpression);
        if (!ts.isIdentifier(indexExpression)) {
            return false;
        }
        const indexSymbol = declaredSymbol(
            this.context.checker,
            indexExpression,
        );
        if (!indexSymbol) {
            return false;
        }
        const ownerExpression = this.context.unwrap(access.expression);
        if (!this.isSimplePath(ownerExpression)) {
            return false;
        }
        let child: ts.Node = access;
        for (
            let parent: ts.Node | undefined = access.parent;
            parent !== undefined && !ts.isSourceFile(parent);
            child = parent, parent = parent.parent
        ) {
            if (ts.isFunctionLike(parent)) {
                return false;
            }
            if (ts.isForStatement(parent) && child === parent.statement) {
                const facts = this.canonicalLoopFacts(parent);
                if (
                    facts !== undefined &&
                    facts.indexSymbol === indexSymbol &&
                    this.sameSimplePath(facts.boundOwner, ownerExpression)
                ) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * The canonical-loop verdict for one `for` statement: its
     * induction symbol and the array its condition bounds, or
     * `undefined` when the loop is not `for (let i = <static ≥ 0>;
     * i < path.length; i++)` (also `++i` / `i += 1`) or its body could
     * mutate the induction variable or shrink an array. The body scan
     * is deliberately strict — any call other than through the global
     * `Math`, any `new`, any write to the induction variable, or any
     * `.length` assignment rejects — because a rejected loop merely
     * emits the checked accessor.
     */
    private canonicalLoopFacts(loop: ts.ForStatement):
        | {
              indexSymbol: ts.Symbol;
              boundOwner: ts.Expression;
          }
        | undefined {
        if (this.canonicalLoopVerdicts.has(loop)) {
            return this.canonicalLoopVerdicts.get(loop);
        }
        const facts = this.deriveCanonicalLoopFacts(loop);
        this.canonicalLoopVerdicts.set(loop, facts);
        return facts;
    }

    private deriveCanonicalLoopFacts(loop: ts.ForStatement):
        | {
              indexSymbol: ts.Symbol;
              boundOwner: ts.Expression;
          }
        | undefined {
        const shape = countedLoopShape(loop, (identifier) =>
            declaredSymbol(this.context.checker, identifier),
        );
        if (!shape) return undefined;
        const start = staticNumberValue(this.context, shape.start);
        if (start === undefined || !Number.isInteger(start) || start < 0) {
            return undefined;
        }
        const indexSymbol = shape.symbol;
        // `i < path.length`, stepping by one.
        const condition = shape.condition;
        if (!condition || condition.mirrored || condition.operator !== "<")
            return undefined;
        const bound = this.context.unwrap(condition.bound);
        if (
            !ts.isPropertyAccessExpression(bound) ||
            bound.questionDotToken !== undefined ||
            bound.name.text !== "length" ||
            !this.isSimplePath(bound.expression)
        ) {
            return undefined;
        }
        if (
            !stepsUpByOne(shape, (amount) =>
                staticNumberValue(this.context, amount),
            )
        )
            return undefined;
        if (
            !this.loopBodyPreservesBounds(
                loop.statement,
                indexSymbol,
                bound.expression,
            )
        ) {
            return undefined;
        }
        return { indexSymbol, boundOwner: bound.expression };
    }

    private isSameSymbolIdentifier(
        expression: ts.Expression,
        symbol: ts.Symbol,
    ): boolean {
        const unwrapped = this.context.unwrap(expression);
        return (
            ts.isIdentifier(unwrapped) &&
            declaredSymbol(this.context.checker, unwrapped) === symbol
        );
    }

    /**
     * Whether a canonical loop body provably leaves its own bounds
     * facts intact: no write to the induction variable, no `.length`
     * assignment, and no call or construction that could run scene
     * code (only reads through the global `Math` are pure by
     * declaration). With no calls, only statements directly in the
     * body can mutate anything, and the scan sees all of them —
     * including inside a nested closure, which without a call can
     * never run during the loop.
     */
    private loopBodyPreservesBounds(
        body: ts.Statement,
        indexSymbol: ts.Symbol,
        boundOwner: ts.Expression,
    ): boolean {
        // `rows = []`, `obj.rows = x` or `obj = y` replace the bounded array.
        const boundPaths: ts.Expression[] = [];
        for (let path: ts.Expression | undefined = boundOwner; path;) {
            boundPaths.push(path);
            const unwrapped = this.context.unwrap(path);
            path = ts.isPropertyAccessExpression(unwrapped)
                ? unwrapped.expression
                : undefined;
        }
        const unsafeTarget = (target: ts.Expression): boolean =>
            this.isSameSymbolIdentifier(target, indexSymbol) ||
            boundPaths.some((path) => this.sameSimplePath(target, path)) ||
            ((ts.isPropertyAccessExpression(target) ||
                ts.isElementAccessExpression(target)) &&
                ((ts.isPropertyAccessExpression(target) &&
                    target.name.text === "length") ||
                    // A setter runs code the loop cannot see.
                    memberAccessors(this.context.checker, target, "set")
                        .length > 0));
        return !someAnalysisNode(
            body,
            (node) =>
                ts.isNewExpression(node) ||
                (ts.isCallExpression(node) && !this.isGlobalMathCall(node)) ||
                writeSites(node).some(({ target }) => unsafeTarget(target)),
        );
    }

    /** A call through the global `Math` object, pure by declaration. */
    private isGlobalMathCall(call: ts.CallExpression): boolean {
        return (
            mathMemberAccess(
                this.context.unwrap(call.expression),
                (owner) => this.context.libraryGlobal(owner),
                (node) => namedMember(this.context.checker, node),
            ) !== undefined
        );
    }

    /**
     * A path of identifiers and plain property reads — the only owner
     * shape whose loop-condition spelling and body spelling are
     * guaranteed to denote the same array (a call could return a fresh
     * one each evaluation).
     */
    private isSimplePath(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (
            ts.isIdentifier(unwrapped) ||
            unwrapped.kind === ts.SyntaxKind.ThisKeyword
        ) {
            return true;
        }
        return (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.questionDotToken === undefined &&
            this.isSimplePath(unwrapped.expression)
        );
    }

    /**
     * Whether two simple paths denote the same storage: identical
     * member chains over the same root symbol (or `this`, which the
     * function-boundary stop in the ancestor walk keeps unambiguous).
     */
    private sameSimplePath(left: ts.Expression, right: ts.Expression): boolean {
        const a = this.context.unwrap(left);
        const b = this.context.unwrap(right);
        if (ts.isIdentifier(a) && ts.isIdentifier(b)) {
            const symbol = declaredSymbol(this.context.checker, a);
            return (
                symbol !== undefined &&
                symbol === declaredSymbol(this.context.checker, b)
            );
        }
        if (
            a.kind === ts.SyntaxKind.ThisKeyword &&
            b.kind === ts.SyntaxKind.ThisKeyword
        ) {
            return true;
        }
        return (
            ts.isPropertyAccessExpression(a) &&
            ts.isPropertyAccessExpression(b) &&
            a.name.text === b.name.text &&
            this.sameSimplePath(a.expression, b.expression)
        );
    }

    /**
     * The scene source location a checked accessor reports on an
     * out-of-bounds index, as a stable path relative to the corpus
     * root (falling back to the base name for a source outside it, and
     * to a fixed label for a synthesized access with no position).
     */
    private indexSiteLabel(access: ts.Node): string {
        const node =
            access.pos >= 0
                ? access
                : ts.isElementAccessExpression(access)
                  ? access.argumentExpression
                  : access;
        if (node.pos < 0) {
            return "generated";
        }
        return sceneRelativeSourceLabel(node);
    }

    /**
     * Reads an unasserted object element without touching invalid storage.
     * The value carries the separate existence predicate consumed when the
     * source tests the result for truthiness; a trailing `!` deliberately
     * takes the ordinary direct-index path instead.
     */
    /**
     * Whether an expression reads a collection of engine handles, which
     * belongs to the handle-collection path rather than to this one.
     *
     * Both optional forms -- `container.skeletons?.[0]` and the property
     * read one level up -- carry an escape hatch that compiles the owner
     * when the data path cannot; for a handle collection that asks the
     * data model for a value it has no type for, and throws before the
     * collection path is reached. The declared type is what answers:
     * `data-types.ts` already maps every pinned handle type, so a further
     * collection needs no row here.
     */
    public namesHandleCollection(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (
            !ts.isPropertyAccessExpression(unwrapped) &&
            !ts.isPropertyAccessChain(unwrapped)
        ) {
            return false;
        }
        const element = arrayElementType(
            this.context.checker,
            this.context.checker.getTypeAtLocation(unwrapped),
        );
        const mapped =
            element && this.context.dataTypes.fromTsType(element, unwrapped);
        return (
            mapped?.kind === "handle" ||
            (mapped?.kind === "union" &&
                mapped.members.every((member) => member.kind === "handle"))
        );
    }

    public mayCompileGuardableElementAccess(
        access: ts.ElementAccessExpression,
    ): boolean {
        const checker = this.context.checker;
        const possible = (type: ts.Type): boolean => {
            if (type.isUnion()) return type.types.some(possible);
            return (
                checker.isArrayType(type) ||
                checker.isTupleType(type) ||
                (type.flags &
                    (ts.TypeFlags.Any |
                        ts.TypeFlags.Unknown |
                        ts.TypeFlags.TypeParameter |
                        ts.TypeFlags.Intersection)) !==
                    0
            );
        };
        return possible(
            checker.getNonNullableType(
                checker.getTypeAtLocation(access.expression),
            ),
        );
    }

    /**
     * `observesAbsence`: the source tests the read (`??`, `?.`, truthiness,
     * a comparison with undefined) rather than only using its value.
     */
    public compileGuardableElementAccess(
        access: ts.ElementAccessExpression,
        observesAbsence = true,
    ): Value | undefined {
        if (ts.isOptionalChain(access)) return undefined;
        // Resolving a computed owner can emit code. A declined guard must
        // discard that work before the ordinary element reader evaluates it.
        return this.context.probeEmission(() => {
            let owner =
                this.compileDataPath(access.expression, "read") ??
                (observesAbsence
                    ? this.runtimeIndexedOwner(
                          access.expression,
                          access.argumentExpression,
                      )
                    : undefined);
            if (!owner) {
                if (this.namesHandleCollection(access.expression))
                    return undefined;
                const declared = this.dataTypeAt(access.expression);
                const type =
                    declared?.kind === "optional" ? declared.inner : declared;
                if (!guardableElementOwner(type)) return undefined;
                owner = this.context.compileValue(access.expression);
            }
            return this.guardableElementRead(
                this.narrowOptional(owner, access.expression),
                access,
                observesAbsence,
            );
        });
    }

    /**
     * A lane of a tuple whose elements share union storage, bound as the
     * type its binding declares (a name, or a nested pattern destructuring
     * it): the union member that lane holds.
     */
    public narrowBindingLane(value: Value, name: ts.BindingName): Value {
        const type =
            value.dataType?.kind === "optional"
                ? value.dataType.inner
                : value.dataType;
        return value.kind === "data" && type?.kind === "union"
            ? this.narrowOptional(value, name)
            : value;
    }

    /**
     * Reads one binding from a native vector for an array destructuring
     * declaration. A lane past the end is JavaScript's `undefined`: a binding
     * whose type admits it reads an optional lane; one whose type does not
     * cannot represent it, so it uses the ordinary checked index path.
     */
    public readVectorBindingElement(
        vector: Value,
        index: number,
        node: ts.Node,
        binding?: ts.BindingElement,
    ): Value {
        this.invalidateRecordArrayFacts(vector);
        if (vector.kind !== "data" || vector.dataType?.kind !== "vector") {
            this.context.fail(
                node,
                "Array vector destructuring requires a native vector value.",
            );
        }
        this.context.reachJsData();
        if (vector.dataType.element.kind === "optional") {
            // A lane past the array's end is `undefined`; one within it
            // holds the element, whose absence is a stored `null` where its
            // type admits no `undefined`.
            return {
                ...this.leafValue(
                    `bbl::js::array_relative_at<${this.context.dataTypes.cppType(vector.dataType.element)}>(${vector.cpp}, ${index}.0)`,
                    vector.dataType.element,
                ),
                preserveUncheckedLookup: true,
                ...(slotHoldsOnlyNull(
                    this.context.checker.getTypeAtLocation(binding ?? node),
                )
                    ? {
                          slotFoundCpp: `bbl::js::array_has_index(${vector.cpp}, ${index}.0)`,
                      }
                    : {}),
            };
        }
        if (
            binding &&
            nullability(this.context.checker.getTypeAtLocation(binding.name))
                .undefined
        ) {
            const lane = this.context.dataTypes.absentableElement(
                vector.dataType.element,
            );
            return {
                ...this.leafValue(
                    `bbl::js::array_relative_at<${this.context.dataTypes.cppType(lane)}>(${vector.cpp}, ${index}.0)`,
                    lane,
                ),
                preserveUncheckedLookup: true,
            };
        }
        return this.leafValue(
            `bbl::js::array_index_checked(` +
                `${vector.cpp}, ${index}.0, ` +
                `${this.context.cppString(this.indexSiteLabel(node))})`,
            vector.dataType.element,
        );
    }

    private guardableElementRead(
        owner: Value,
        access: ts.ElementAccessExpression,
        observesAbsence = true,
    ): Value | undefined {
        if (owner?.kind !== "data" || !guardableElementOwner(owner.dataType))
            return undefined;
        const ownerType = owner.dataType;
        // Fixed storage keeps the checked read when it is read only for its
        // value or at an index it always holds.
        if (
            (ownerType.kind === "tuple" || ownerType.kind === "table") &&
            (!observesAbsence ||
                this.indexProvenInBounds(owner, access, ownerType))
        )
            return undefined;
        // A row of a table with more than one dimension is a table.
        const element: DataType =
            ownerType.kind === "vector" || ownerType.kind === "span"
                ? ownerType.element
                : ownerType.kind === "table" && ownerType.dimensions.length > 1
                  ? { kind: "table", dimensions: ownerType.dimensions.slice(1) }
                  : { kind: "number" };
        if (
            element.kind !== "optional" &&
            ![
                "event-target",
                "struct",
                "date",
                "regexp",
                "date-time-format",
                "storage",
                "vector",
                "tuple",
                "table",
                "product",
                "map",
                "set",
                "arraybuffer",
                "dataview",
                "bufferview",
                "numberindex",
                "function",
                "handle",
                "number",
                "boolean",
                "string",
                "enum",
            ].includes(element.kind) &&
            !isTypedArrayType(element)
        ) {
            return undefined;
        }
        this.invalidateRecordArrayFacts(owner);
        if (
            element.kind === "handle" &&
            this.context.evaluationOrder.mayWriteArray(
                access.argumentExpression,
            )
        )
            this.context.bindings.invalidateStaticElements(owner);
        // Array presence and element reads share this receiver. Retain it
        // before the index, which may run code or replace the source binding.
        owner = this.context.bindings.pinValueToTemporary(
            owner,
            "element_owner",
            access.expression,
        );
        const ownerCaptures = this.context.captureNativeDependencies(() =>
            this.context.useNativeValue(owner),
        ).nativeCaptures;
        // An array whose element type is already nullable has a native value
        // for JavaScript's out-of-range `undefined`: the empty optional. Read
        // it through the defaulting accessor and let the ordinary optional
        // path handle `??`, optional chaining, or truthiness. A separate
        // index-existence flag would incorrectly wrap `optional<T>` in a
        // second optional when the fallback is null.
        if (element.kind === "optional") {
            const index = this.context.compileNumber(
                access.argumentExpression,
                "double",
            );
            const indexTemporary =
                this.context.allocateTemporaryCppName("element_index");
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: indexTemporary,
                initializer: index,
                attributes: "[[maybe_unused]] ",
            });
            this.context.reachJsData();
            return {
                ...this.leafValue(
                    `bbl::js::array_at_or_default(${owner.cpp}, ${indexTemporary})`,
                    element,
                ),
                preserveUncheckedLookup: true,
                ...(slotHoldsOnlyNull(
                    arrayElementType(
                        this.context.checker,
                        this.context.checker.getTypeAtLocation(
                            access.expression,
                        ),
                    ) ?? this.context.checker.getAnyType(),
                )
                    ? {
                          slotFoundCpp: `bbl::js::array_has_index(${owner.cpp}, ${indexTemporary})`,
                      }
                    : {}),
                nativeCaptures: [
                    ...ownerCaptures,
                    this.context.registerNativeBinding(indexTemporary),
                ],
            };
        }
        const index = this.context.compileNumber(
            access.argumentExpression,
            "double",
        );
        // Both the guarded read and its truthiness test consume the index.
        // Snapshot it once so an expression with side effects still has
        // JavaScript's single element-access evaluation.
        const indexTemporary =
            this.context.allocateTemporaryCppName("element_index");
        this.context.emit({
            kind: "declaration",
            type: "const double",
            name: indexTemporary,
            initializer: index,
            attributes: "[[maybe_unused]] ",
        });
        this.context.reachJsData();
        // A missed number is `undefined`, which arithmetic reads as NaN.
        const indexed =
            element.kind === "number"
                ? `bbl::js::number_at(${owner.cpp}, ${indexTemporary})`
                : `bbl::js::array_at_or_default(${owner.cpp}, ${indexTemporary})`;
        const found = `bbl::js::array_has_index(${owner.cpp}, ${indexTemporary})`;
        const captures = [
            ...ownerCaptures,
            this.context.registerNativeBinding(indexTemporary),
        ];
        const elementOwner = owner.staticElementsOwner ?? owner;
        const snapshots = elementOwner.staticElements;
        const sourceIndex = staticNumberValue(
            this.context,
            access.argumentExpression,
        );
        const candidates =
            snapshots && sourceIndex !== undefined
                ? snapshots[sourceIndex]
                    ? [snapshots[sourceIndex]]
                    : []
                : (snapshots ??
                  (elementOwner.runtimeElementTemplate
                      ? [elementOwner.runtimeElementTemplate]
                      : []));
        const leaf = withCommonResourceMetadata(
            this.leafValue(indexed, element),
            element.kind === "handle" ? candidates : [],
        );
        // Reference presence belongs to the returned value, not its old array slot.
        const present = presenceFlagCpp(leaf) ?? found;
        const truthiness =
            element.kind === "boolean"
                ? indexed
                : element.kind === "number"
                  ? `bbl::js::number_truthy(${indexed})`
                  : element.kind === "string"
                    ? `!${indexed}.empty()`
                    : present;
        // A scalar read past the end is `undefined`, which text spells;
        // the defaulting accessor's value is not. An index the lowering
        // proves in range (a static index under a known length, a canonical
        // loop's counter) cannot miss and carries no slot test.
        const mayMiss =
            (element.kind === "number" ||
                element.kind === "boolean" ||
                element.kind === "string" ||
                element.kind === "enum") &&
            !this.indexProvenInBounds(owner, access, ownerType);
        return {
            ...leaf,
            nativeCaptures: captures,
            nativeCompanionCaptures: {
                optionalFoundCpp: captures,
                ...(truthiness !== present ? { truthinessCpp: captures } : {}),
                ...(mayMiss ? { slotFoundCpp: captures } : {}),
            },
            optionalFoundCpp: present,
            // Object truthiness is its presence. Keep only the presence
            // metadata so a declaration's pinned bit remains authoritative.
            ...(truthiness !== present ? { truthinessCpp: truthiness } : {}),
            ...(mayMiss ? { slotFoundCpp: found } : {}),
        };
    }

    /**
     * Compiles a `Record` index: the key is a member of the union the
     * map is keyed by, written either as a literal or as a value of
     * that union's type.
     */
    private compileEnumIndex(
        expression: ts.Expression,
        enumName: string,
    ): string {
        return this.compileForSink(expression, {
            kind: "enum",
            name: enumName,
        });
    }

    public mapPropertyValue(
        owner: string,
        key: string,
        type: DataType,
        preserveUncheckedLookup = true,
    ): Value {
        this.context.reachJsData();
        const lookup = `${owner}.get(${key})`;
        if (type.kind === "json") {
            this.context.reachJson();
            return this.leafValue(`bbl::js::json_value(${lookup})`, type);
        }
        if (type.kind === "tagged")
            return this.storedCallResult(
                `${lookup}.value_or(${this.context.dataTypes.cppType(type)}{})`,
                type,
            );
        // A slot of an opaque object reference reads as the Nullable an
        // optional object of that kind is stored as.
        if (isOpaqueReference(type))
            return {
                ...this.leafValue(
                    `bbl::js::nullable_object(${lookup})`,
                    this.context.dataTypes.nullableType(type),
                ),
                ownedCpp: `bbl::js::nullable_object(${owner}.get_owned(${key}))`,
                ...(preserveUncheckedLookup
                    ? { preserveUncheckedLookup: true as const }
                    : {}),
            };
        return {
            ...this.leafValue(
                lookup,
                this.context.dataTypes.nullableType(type),
            ),
            ownedCpp: `${owner}.get_owned(${key})`,
            nativeLvalue: true,
            ...(preserveUncheckedLookup
                ? { preserveUncheckedLookup: true as const }
                : {}),
        };
    }

    /**
     * A node handle or platform event stored as optional data that the
     * checker proves present.
     */
    public presentStoredHandle(
        value: Value,
        expression: ts.Expression,
    ): Value | undefined {
        if (
            value.kind !== "data" ||
            value.dataType?.kind !== "optional" ||
            (value.dataType.inner.kind !== "handle" &&
                value.dataType.inner.kind !== "platform-event")
        )
            return undefined;
        const narrowed = this.narrowOptional(value, expression);
        return narrowed === value ? undefined : narrowed;
    }

    /**
     * A record of a key union's own entries, in the union's order: each
     * member's key and its slot of the record, read once.
     */
    public enumMapEntries(
        record: Value,
        node: ts.Expression,
    ): (readonly [string, Value])[] {
        const type = record.dataType;
        if (type?.kind !== "enummap")
            return this.context.fail(
                node,
                "Entries are read off a record of a key union.",
            );
        const slots = this.context.bindings.pinValueToTemporary(
            record,
            "record_entries",
            node,
        );
        return this.context.dataTypes
            .enumMembers(type.enumName)
            .map(
                (name, slot) =>
                    [
                        name,
                        this.leafValue(`${slots.cpp}[${slot}]`, type.element),
                    ] as const,
            );
    }

    public leafValue(cpp: string, dataType: DataType): Value {
        if (dataType.kind === "module-namespace")
            return this.context.moduleNamespaces.value(dataType, cpp);
        if (dataType.kind === "tagged") {
            // The value is read through a const view, so only a tagged
            // store (`absenceTagStorageCpp`) can change it; whether it is
            // defined is what tells `undefined` from `null`.
            if (cppIdentifierPattern.test(cpp))
                this.context.registerNativeBindingType(
                    cpp,
                    this.context.dataTypes.cppType(dataType),
                );
            return {
                ...this.leafValue(`${cpp}.value()`, dataType.inner),
                slotFoundCpp: `${cpp}.defined()`,
                absenceTagStorageCpp: cpp,
                absenceTagType: dataType,
            };
        }
        if (cppIdentifierPattern.test(cpp))
            this.context.registerNativeBindingType(
                cpp,
                this.context.dataTypes.cppType(dataType),
            );
        if (dataType.kind === "error")
            return errorValue(
                {
                    kind: "data",
                    cpp: `bbl::js::error_message(${cpp})`,
                    dataType: { kind: "string" },
                },
                "Error",
                (text) => this.context.cppString(text),
                { kind: "data", cpp, dataType },
            );
        if (dataType.kind === "promise")
            return {
                kind: "promise",
                cpp,
                dataType,
                promiseType: dataType.result
                    ? this.context.dataTypes.cppType(dataType.result)
                    : "bbl::js::PromiseVoid",
                promiseResult: dataType.result
                    ? this.leafValue("", dataType.result)
                    : { kind: "void", cpp: "" },
            };
        if (dataType.kind === "storage") return storageValue(cpp);
        if (dataType.kind === "gpu") return gpuValue(cpp);
        if (dataType.kind === "handle" && dataType.handle === "engine") {
            return {
                kind: "engine",
                cpp: `(*${cpp})`,
                engineCpp: `(*${cpp})`,
                storedEngineCpp: cpp,
                dataType,
                ...(cppIdentifierPattern.test(cpp)
                    ? {
                          nativeCaptures: [
                              this.context.registerNativeBinding(cpp),
                          ],
                      }
                    : {}),
                ...(this.context.options.workers
                    ? { ownedEngineCpp: `(${cpp}).owner()` }
                    : {}),
            };
        }
        if (dataType.kind === "number") {
            // The dataType marker records that this number is a native
            // double lvalue, so float contexts insert an explicit cast.
            return { kind: "number", cpp, dataType };
        }
        if (dataType.kind === "boolean") {
            return { kind: "boolean", cpp, dataType };
        }
        if (dataType.kind === "platform-event") {
            if (dataType.event === "error" || dataType.event === "rejection") {
                return {
                    ...windowErrorEventValue(
                        this.context,
                        `${cpp}.get()`,
                        dataType.event === "rejection",
                    ),
                    dataType,
                    eventStorageCpp: cpp,
                };
            }
            return valueForKind(
                dataType.event === "keyboard"
                    ? "platform-keyboard-event"
                    : "platform-mouse-event",
                {
                    cpp: `${cpp}.get()`,
                    dataType,
                    eventStorageCpp: cpp,
                    ...(dataType.event === "event"
                        ? { platformEventBase: true as const }
                        : {}),
                },
            );
        }
        if (dataType.kind === "handle") {
            if (dataType.ownedEngine) {
                const raw = this.leafValue(`(${cpp}).second`, {
                    kind: "handle",
                    handle: dataType.handle,
                });
                const captures = cppIdentifierPattern.test(cpp)
                    ? [this.context.registerNativeBinding(cpp)]
                    : undefined;
                return {
                    ...raw,
                    dataType,
                    ownedCpp: cpp,
                    resourceStorageCpp: cpp,
                    engineCpp: `(*(${cpp}).first)`,
                    ...(captures
                        ? {
                              nativeCaptures: captures,
                              nativeCompanionCaptures: {
                                  engineCpp: captures,
                                  resourceStorageCpp: captures,
                              },
                          }
                        : {}),
                };
            }
            // Handle leaves surface as ordinary resource values, so
            // every mesh intrinsic and property assignment works on a
            // mesh read out of a struct or array exactly as it does on
            // a mesh local. The Window document has its own UI owner.
            const engineCpp = belongsToEntryEngine(dataType.handle)
                ? this.context.defaultEngine()
                : dataType.handle === "picking-info"
                  ? `bbl::picking_engine(${cpp})`
                  : dataType.handle === "ui-element"
                    ? documentEngine(this.context, this.context.sourceFile)
                    : undefined;
            return valueForKind(
                dataType.handle === "property-animation-group"
                    ? "animation-group"
                    : dataType.handle,
                {
                    cpp,
                    dataType,
                    ...(dataType.handle === "property-animation-group"
                        ? {
                              animationGroupSource: "property" as const,
                          }
                        : {}),
                    ...(dataType.handle === "scene"
                        ? {
                              sceneEnvironmentState: {
                                  rotationSet: false,
                                  hasTexturedSkybox: false,
                              },
                          }
                        : {}),
                    // Texture storage holds the stored record
                    // (`bbl::StoredTexture`), whatever factory made it.
                    ...(dataType.handle === "texture"
                        ? { textureStorage: "stored" as const }
                        : {}),
                    ...(engineCpp ? { engineCpp } : {}),
                },
            );
        }
        return {
            kind: "data",
            cpp,
            dataType,
            ...(dataType.kind === "struct"
                ? this.context.dataTypes.isReferenceStruct(dataType.name)
                    ? {
                          objectIdentityCpp:
                              this.context.dataTypes.referenceIdentityCpp(
                                  dataType.name,
                                  cpp,
                              ),
                          optionalFoundCpp: this.referencePresence(cpp),
                      }
                    : { objectIdentityCpp: `std::addressof(${cpp})` }
                : {}),
        };
    }

    /**
     * An optional engine handle where a required one is taken through an
     * assertion (`xs[i]!`, an asserted view of an engine slot): the handle
     * where present, and the TypeError a read through an absent value throws
     * where not (`bbl::js::present`). Any other value as it is.
     */
    public presentHandle(value: Value): Value {
        const inner =
            value.kind === "data" && value.dataType?.kind === "optional"
                ? value.dataType.inner
                : undefined;
        return inner?.kind === "handle"
            ? this.leafValue(`bbl::js::present(${value.cpp})`, inner)
            : value;
    }

    /**
     * Native identity token for a JavaScript plain-data object expression.
     *
     * Struct storage stays inline, but a binding that selects an existing
     * object (including a nullable conditional) must retain which object it
     * selected. A pointer to the existing lvalue is that token and also lets
     * later writes reach the original object instead of a value copy.
     */
    public objectIdentity(expression: ts.Expression): string | undefined {
        return this.objectIdentityRead(expression)?.cpp;
    }

    /**
     * {@link objectIdentity} with the read it was taken from, whose recorded
     * slot presence tells which absent value a null token stands for.
     */
    private objectIdentityRead(
        expression: ts.Expression,
    ): { readonly cpp: string; readonly read?: Value } | undefined {
        const unwrapped = this.context.unwrapValue(expression);
        if (isNullishLiteral(this.context.checker, unwrapped)) {
            return { cpp: "nullptr" };
        }
        if (ts.isConditionalExpression(unwrapped)) {
            const whenTrue = this.compileArm(() =>
                this.objectIdentity(unwrapped.whenTrue),
            );
            const whenFalse = this.compileArm(() =>
                this.objectIdentity(unwrapped.whenFalse),
            );
            if (!whenTrue.value || !whenFalse.value) {
                for (const line of [...whenTrue.lines, ...whenFalse.lines])
                    this.context.emit(line);
                return undefined;
            }
            const condition = this.context.conditions.compileCondition(
                unwrapped.condition,
            );
            const trueCpp = this.armExpression(
                unwrapped.whenTrue,
                whenTrue.lines,
                whenTrue.value,
            );
            const falseCpp = this.armExpression(
                unwrapped.whenFalse,
                whenFalse.lines,
                whenFalse.value,
            );
            return {
                cpp:
                    knownCondition(condition) === true
                        ? trueCpp
                        : knownCondition(condition) === false
                          ? falseCpp
                          : `(${condition} ? ${trueCpp} : ${falseCpp})`,
            };
        }
        const path = this.compileDataPath(unwrapped, "read");
        const computed =
            path ??
            this.context.resolveRecordValue(unwrapped) ??
            (ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
                ? this.context.compileValue(unwrapped)
                : undefined);
        if (!computed) {
            return undefined;
        }
        const value = this.narrowOptional(computed, unwrapped);
        const cpp =
            value.objectIdentityCpp ??
            (isOpaqueReference(value.dataType)
                ? `${value.cpp}.get()`
                : value.dataType?.kind === "struct"
                  ? this.context.dataTypes.isReferenceStruct(
                        value.dataType.name,
                    )
                      ? this.context.dataTypes.referenceIdentityCpp(
                            value.dataType.name,
                            value.cpp,
                        )
                      : `std::addressof(${value.cpp})`
                  : undefined);
        return cpp === undefined ? undefined : { cpp, read: computed };
    }

    /** Runtime record callbacks must observe the source array's object identities. */
    public prefersRuntimeTupleIteration(
        owner: ts.Expression,
        callback: ts.Expression | undefined,
    ): boolean {
        if (
            !ts.isIdentifier(owner) ||
            !callback ||
            this.context.requiresStaticDataIteration(callback)
        )
            return false;
        // A tuple holding a part generation cannot read has no native
        // storage to iterate.
        const bound = this.context.bindings.lookupOptional(owner);
        if (bound && holdsUnreadable(bound)) return false;
        const storage = this.dataTypeAt(owner);
        return (
            (storage?.kind === "vector" || storage?.kind === "span") &&
            storage.element.kind === "struct"
        );
    }

    /** Materializes a compile-time tuple as a shared constant array for runtime reads. */
    public materializeConstantArray(
        expression: ts.Expression,
    ): Value | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (!ts.isIdentifier(unwrapped)) {
            return undefined;
        }
        // A local constant binds as a compile-time tuple; a module-level
        // one is not bound at all and resolves through its initializer.
        const bound = this.context.bindings.lookupOptional(unwrapped);
        if (bound && bound.kind !== "tuple") {
            return undefined;
        }
        const literal = bound
            ? undefined
            : (() => {
                  const resolved =
                      this.context.resolveStaticExpression(unwrapped);
                  return resolved !== unwrapped &&
                      ts.isArrayLiteralExpression(resolved)
                      ? resolved
                      : undefined;
              })();
        if (!bound?.tupleElements && !literal) {
            return undefined;
        }
        const container = this.context.dataTypes.fromTsType(
            this.context.checker.getTypeAtLocation(unwrapped),
            unwrapped,
        );
        const element =
            container?.kind === "vector" || container?.kind === "span"
                ? container.element
                : undefined;
        if (!element) {
            return undefined;
        }
        const scalarElements = ["number", "boolean", "string", "enum"].includes(
            element.kind,
        );
        if (!scalarElements) {
            // Prove constant storage before requesting lexical replay. A
            // resource view can have a nominal data type without retaining
            // the native identity and metadata its specialized reads need.
            if (
                bound &&
                !bound.tupleElements!.every((entry) =>
                    this.knownValueFitsSink(entry, element, unwrapped, true),
                )
            )
                return undefined;
            // Keep allocated elements at the lexical initializer, including
            // fresh factory calls and aliases that precede the first search.
            const declaration = resolvedSymbol(
                this.context.checker,
                unwrapped,
            )?.valueDeclaration;
            if (
                declaration &&
                ts.isVariableDeclaration(declaration) &&
                declaration.initializer
            )
                throw new DynamicBindingStorageRequired(declaration, "array");
            if (bound) return this.materializeKnownTuple(unwrapped, bound);
        }
        const elements = this.context.probeEmission(
            () => {
                let entries: readonly Value[] = [];
                const lines = this.context.captureEmittedLines(() => {
                    entries = literal
                        ? literal.elements.map((entry) =>
                              this.context.compileValue(entry),
                          )
                        : bound!.tupleElements!;
                });
                if (
                    lines.length > 0 ||
                    !entries.every((entry) =>
                        this.knownValueFitsSink(
                            entry,
                            element,
                            unwrapped,
                            true,
                        ),
                    )
                )
                    return undefined;
                return entries.map((entry, index) =>
                    this.compileKnownValueForSink(
                        this.constantInitializerValue(entry),
                        element,
                        literal?.elements[index] ?? unwrapped,
                    ),
                );
            },
            (result) => result !== undefined,
        );
        if (!elements) {
            return undefined;
        }
        // Scalar contents can share storage. Allocated elements belong to
        // their source literal; equal contents do not imply shared identity.
        const reference = scalarElements
            ? this.context.dataTypes.registerSharedConstantArray(
                  unwrapped.text,
                  this.context.dataTypes.cppType(element),
                  elements,
                  this.context.dataTypes.constantAllocates(element),
                  literal ?? unwrapped,
              )
            : this.context.dataTypes.registerConstantArray(
                  literal!,
                  unwrapped.text,
                  this.context.dataTypes.cppType(element),
                  elements,
                  this.context.dataTypes.constantAllocates(element),
              );
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: reference,
            dataType: { kind: "span", element },
        };
    }

    /**
     * The receiver of `receiver[i]?.member` or `receiver[i]?.[k]`: the chain
     * tests it, so it is read in its guarded form, whose existence predicate
     * the ordinary direct-index path would lose.
     */
    private guardedChainReceiver(
        access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): Value | undefined {
        const receiver = this.context.unwrap(access.expression);
        return access.questionDotToken && ts.isElementAccessExpression(receiver)
            ? this.compileGuardableElementAccess(receiver)
            : undefined;
    }

    /**
     * The native storage an element access under a runtime index reads
     * from a static table, a constant array or a compile-time tuple. A
     * static index keeps the compile-time fold.
     */
    private runtimeIndexedOwner(
        ownerExpression: ts.Expression,
        indexExpression: ts.Expression,
    ): Value | undefined {
        if (this.isStaticIndex(indexExpression)) return undefined;
        const receiver = this.context.unwrap(ownerExpression);
        const bound = ts.isIdentifier(receiver)
            ? this.context.bindings.lookupOptional(receiver)
            : undefined;
        return (
            this.materializeStaticTable(ownerExpression) ??
            this.materializeConstantArray(ownerExpression) ??
            (bound?.kind === "tuple"
                ? this.materializeKnownTuple(receiver, bound)
                : undefined)
        );
    }

    public materializeStaticTable(
        expression: ts.Expression,
    ): Value | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (!ts.isIdentifier(unwrapped)) {
            return undefined;
        }
        // Entry-level static array constants are bound as compile-time
        // tuples; those still materialize. Any other binding is a runtime
        // local and never a static table.
        const bound = this.context.bindings.lookupOptional(unwrapped);
        if (bound && bound.kind !== "tuple") {
            return undefined;
        }
        const declaration = resolvedSymbol(
            this.context.checker,
            unwrapped,
        )?.valueDeclaration;
        const localLiteral =
            bound?.kind === "tuple" &&
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer
                ? this.context.unwrap(declaration.initializer)
                : undefined;
        const resolved =
            localLiteral ?? this.context.resolveStaticExpression(unwrapped);
        if (resolved === unwrapped || !ts.isArrayLiteralExpression(resolved)) {
            return undefined;
        }
        if (!this.isNumericTable(resolved)) {
            return undefined;
        }
        const table = this.context.dataTypes.registerTable(
            resolved,
            unwrapped.text,
            resolved,
            (leaf) => this.staticLeafNumber(leaf),
            (expression) => this.context.unwrap(expression),
        );
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: table.reference,
            dataType: {
                kind: "table",
                dimensions: table.dimensions,
            },
        };
    }

    /**
     * Whether nested array literals with numeric leaves form a static table:
     * every row at a depth has one length. A jagged one (rows of different
     * lengths) is ordinary array storage instead.
     */
    public isNumericTable(literal: ts.ArrayLiteralExpression): boolean {
        return this.tableShape(literal) !== undefined;
    }

    /** A uniform numeric table's dimensions, or undefined. */
    private tableShape(
        literal: ts.ArrayLiteralExpression,
    ): number[] | undefined {
        const shapes = literal.elements.map((element) => {
            const unwrapped = this.context.unwrap(element);
            if (ts.isArrayLiteralExpression(unwrapped))
                return this.tableShape(unwrapped);
            return this.isStaticLeafNumber(unwrapped) ? [] : undefined;
        });
        const first = shapes[0];
        if (
            !first ||
            shapes.some((shape) => !shape || shape.join() !== first.join())
        )
            return undefined;
        return [literal.elements.length, ...first];
    }

    private isStaticLeafNumber(expression: ts.Expression): boolean {
        return staticNumberValue(this.context, expression) !== undefined;
    }

    private staticLeafNumber(expression: ts.Expression): number {
        return (
            staticNumberValue(this.context, expression) ??
            this.context.fail(
                expression,
                "Static tables require generation-known numeric leaves.",
            )
        );
    }

    /** An element a range yields as a pair or an index rather than a value. */
    private pairedElement(
        element: DataIterationElement,
    ): element is Extract<
        DataIterationElement,
        { kind: "map-entry" | "set-entry" | "array-entry" | "array-index" }
    > {
        return (
            element.kind === "map-entry" ||
            element.kind === "set-entry" ||
            element.kind === "array-entry" ||
            element.kind === "array-index"
        );
    }

    /**
     * `from(iterable, (value, index) => mapped)` over a native range: one
     * walk that appends each mapped value to an array of `type`,
     * evaluating the mapper once per element in iteration order.
     * `Array.from` reads `type` from the call; a typed array's `from`
     * (`typedResult`) stores each mapped number into the typed array as it
     * goes, converted as an element store converts it. The walk maps while
     * it iterates; the spec's snapshot of an iterable source before mapping
     * differs only for a mapper that mutates its source.
     */
    private compileArrayFromMapped(
        call: ts.CallExpression,
        type: DataType<"vector">,
        typedResult?: DataType<TypedArrayKind>,
    ): Value {
        const context = this.context;
        const sourceNode = context.unwrap(argumentAt(call, 0));
        const mapper = context.unwrap(argumentAt(call, 1));
        context.reachJsData();
        const index = context.allocateTemporaryCppName("array_from_index");
        let count: string | undefined;
        let loop: string;
        let element: () => Value;
        let increment = false;
        if (ts.isObjectLiteralExpression(sourceNode)) {
            const length = this.context.objectProperty(sourceNode, "length");
            if (!length)
                return context.fail(
                    sourceNode,
                    "Array.from array-like object requires a length property.",
                );
            if (sourceNode.properties.length !== 1)
                return context.fail(
                    sourceNode,
                    "Array.from length objects cannot contain additional properties.",
                );
            count = context.allocateTemporaryCppName("array_from_count");
            context.emit({
                kind: "declaration",
                type: "const std::size_t",
                name: count,
                initializer: `bbl::js::array_from_length(${context.compileNumber(length, "double")})`,
            });
            loop = `for (std::size_t ${index} = 0; ${index} < ${count}; ++${index}) {`;
            element = () => undefinedValue();
        } else {
            const range = context.probeEmission(() =>
                this.iterationTarget(sourceNode),
            );
            if (
                !range ||
                range.element.kind === "array-entry" ||
                range.element.kind === "array-index"
            )
                return context.fail(
                    sourceNode,
                    "Array.from with a mapper takes a native array, Set or Map values range, or an object literal with a length property.",
                );
            const source =
                context.allocateTemporaryCppName("array_from_source");
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: source,
                initializer: range.container.cpp,
            });
            const item = context.allocateTemporaryCppName("array_from_item");
            if (range.container.dataType?.kind !== "iterator")
                count = `${source}.size()`;
            loop = `for (auto ${item} : ${source}) {`;
            increment = true;
            const entry = range.element;
            element = () =>
                entry.kind === "map-entry" || entry.kind === "set-entry"
                    ? this.materializeIterationPair(item, entry, call)
                    : this.iterationElementValue(item, entry);
        }
        const operand = this.callbackOperand(
            mapper,
            this.prepareCallbackValue(mapper, "array_from"),
            "Array.from",
        );
        const result = context.allocateTemporaryCppName("array_from_result");
        context.emit(
            `${typedResult ? `bbl::js::TypedArrayFill<${context.dataTypes.cppType(typedResult)}>` : context.dataTypes.cppType(type)} ${result};`,
        );
        if (count !== undefined)
            context.emit({
                kind: "expression",
                code: `${result}.reserve(${count});`,
            });
        const lines = context.captureEmittedStatements(() => {
            context.bindings.pushScope(context.allocateBlockPrefix());
            context.enterRuntimeControlFlow();
            context.enterRuntimeIteration(call);
            try {
                const args: Value[] = [
                    element(),
                    {
                        kind: "number",
                        cpp: `static_cast<double>(${index})`,
                        dataType: { kind: "number" },
                    },
                ];
                const value =
                    "stored" in operand
                        ? this.compileFunctionValueCall(
                              operand.stored,
                              args,
                              call,
                          )
                        : context.compileCallbackWithValues(
                              operand.local,
                              args,
                              call,
                              false,
                              { resultType: type.element },
                          );
                context.emit({
                    kind: "expression",
                    code: `${result}.push_back(${this.compileKnownValueForSink(value, type.element, call)});`,
                });
            } finally {
                context.leaveRuntimeIteration();
                context.leaveRuntimeControlFlow();
                context.bindings.popScope();
            }
        });
        // A range walk counts its index only for a mapper that reads it.
        const counted =
            increment &&
            cppIdentifiers(lines.map(renderNativeEmission).join("\n")).has(
                index,
            );
        if (counted)
            context.emit({
                kind: "declaration",
                type: "std::size_t",
                name: index,
                initializer: "0",
            });
        context.emit({ kind: "open", code: loop, iteration: true });
        context.increaseIndent();
        context.emitCapturedStatements(lines);
        if (counted) context.emit({ kind: "expression", code: `++${index};` });
        context.decreaseIndent();
        context.emit({ kind: "close", code: "}" });
        if (!typedResult) {
            this.registerLocal(result, "owned");
            return { kind: "data", cpp: result, dataType: type };
        }
        const typed = context.allocateTemporaryCppName("typed_result");
        context.emit({
            kind: "declaration",
            type: "auto",
            name: typed,
            initializer: `${result}.take()`,
        });
        this.registerLocal(typed, "owned");
        return { kind: "data", cpp: typed, dataType: typedResult };
    }

    /**
     * `Array.from` and `Array.of`. A mapped `from` builds `expectedResult`
     * when its sink names one (an array literal's spread), else the call's
     * own or contextual array type.
     */
    public compileArrayFrom(
        call: ts.CallExpression,
        expectedResult?: DataType<"vector">,
    ): Value | undefined {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (
            !callee ||
            this.context.libraryGlobal(callee.expression) !== "Array" ||
            (callee.name !== "from" && callee.name !== "of")
        ) {
            return undefined;
        }
        if (callee.name === "of") {
            const type = this.dataTypeAt(call);
            if (type?.kind !== "vector")
                this.context.fail(
                    call,
                    "Array.of requires a concrete array element type.",
                );
            this.context.reachJsData();
            const values = call.arguments.map((argument) => {
                const value = this.compileForSink(argument, type.element);
                const name =
                    this.context.allocateTemporaryCppName("array_of_value");
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: name,
                    initializer: value,
                });
                return name;
            });
            return {
                kind: "data",
                cpp: `${this.context.dataTypes.cppType(type)}{${values.join(", ")}}`,
                dataType: type,
            };
        }
        if (call.arguments.length === 1) {
            const paired = this.context.probeEmission(() => {
                const range = this.iterationTarget(argumentAt(call, 0));
                return range?.element.kind === "map-entry" ||
                    range?.element.kind === "set-entry"
                    ? range
                    : undefined;
            });
            if (paired) {
                const type = this.dataTypeAt(call);
                if (type?.kind !== "vector")
                    this.context.fail(
                        call,
                        "Array.from entries require a concrete array element type.",
                    );
                return this.leafValue(
                    this.materializeEntryRange(paired, type, call),
                    type,
                );
            }
            const source =
                this.elementChildren(argumentAt(call, 0)) ??
                this.context.compileValue(argumentAt(call, 0));
            this.invalidateRecordArrayFacts(source);
            // A fresh array of what iterating the source yields: a
            // compile-time tuple's lanes at the call's element type, a
            // string's code points as built, any other range copied.
            const iterated = this.iteratedElements(source);
            const type =
                iterated && "lanes" in iterated
                    ? this.dataTypeAt(call)
                    : undefined;
            if (type?.kind === "vector") {
                this.context.reachJsData();
                return {
                    kind: "data",
                    cpp: this.compileKnownValueForSink(source, type, call),
                    dataType: type,
                    freshData: true,
                };
            }
            return (
                this.collectedElements(source) ??
                this.context.fail(
                    argumentAt(call, 0),
                    "Array.from with one argument requires a native array, Set, stored iterator, numeric tuple, typed array or string value.",
                )
            );
        }
        if (call.arguments.length !== 2) {
            this.context.fail(
                call,
                "Array.from currently requires an array-like length object and one mapper callback.",
            );
        }
        const directType = expectedResult ?? this.dataTypeAt(call);
        // `Object.freeze(Array.from(...))` returns its argument: the freeze
        // call's own context types the array.
        let contextualNode: ts.Expression = call;
        while (
            ts.isCallExpression(contextualNode.parent) &&
            returnedArgument(this.context.checker, contextualNode.parent)
                ?.argument === contextualNode
        )
            contextualNode = contextualNode.parent;
        const contextualTsType =
            this.context.checker.getContextualType(contextualNode);
        const contextual = contextualTsType
            ? this.context.dataTypes.fromTsType(contextualTsType, call)
            : undefined;
        // A readonly context is read through the new array Array.from builds.
        const type =
            directType?.kind === "vector"
                ? directType
                : contextual?.kind === "span"
                  ? { kind: "vector" as const, element: contextual.element }
                  : contextual;
        if (type?.kind !== "vector")
            this.context.fail(
                call,
                "Array.from mapper results must belong to the native data model.",
            );
        return this.compileArrayFromMapped(call, type);
    }

    /**
     * `TypedArray.from(source[, mapper])` and `TypedArray.of(...items)`.
     *
     * Without a mapper, `from` over an array, a numeric tuple or a typed
     * array iterates the same values the constructor iterates, so it is
     * `new TypedArray(source)` (`typedArrayFromSource`). Sources where the
     * two differ refuse: `from` reads an ArrayBuffer or a number as an
     * empty array-like where the constructor views or sizes it. `of` is
     * the constructor over the literal of its arguments. A mapper is the
     * `Array.from` walk storing each mapped number into the typed array.
     */
    public compileTypedArrayFactory(
        call: ts.CallExpression,
    ): Value | undefined {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (!callee || (callee.name !== "from" && callee.name !== "of"))
            return undefined;
        const name = this.typedArrayClass(callee.expression);
        const kind =
            name === undefined ? undefined : TYPED_ARRAY_KINDS.get(name);
        if (!kind) return undefined;
        const dataType: DataType = { kind };
        this.context.reachJsData();
        if (callee.name === "of") {
            const spread = call.arguments.find(ts.isSpreadElement);
            if (spread)
                this.context.fail(
                    spread,
                    `${name}.of takes its elements as separate arguments; a spread refuses.`,
                );
            return {
                kind: "data",
                cpp: this.typedArrayFromNumbers(kind, call.arguments, call),
                dataType,
            };
        }
        if (call.arguments.length === 2) {
            return this.compileArrayFromMapped(
                call,
                { kind: "vector", element: { kind: "number" } },
                { kind },
            );
        }
        if (call.arguments.length !== 1)
            this.context.fail(
                call,
                `${name}.from takes a source and an optional mapper; a thisArg refuses.`,
            );
        const converted = this.typedArrayFromArgument(kind, call);
        if (converted === undefined)
            this.context.fail(
                argumentAt(call, 0),
                `${name}.from expects a numeric sequence: a typed array, a number array or a numeric tuple.`,
            );
        return { kind: "data", cpp: converted, dataType };
    }

    /**
     * Compiles JavaScript Math member calls with runtime arguments.
     * `target` is the Math member the call reaches, when a `const` alias
     * names it.
     */
    public compileMathCall(
        call: ts.CallExpression,
        target: ts.Expression = call.expression,
    ): Value | undefined {
        // Resolved, not spelled: a scene's own binding named `Math` is not
        // the library object, however the compiler came to know it.
        const callee = mathMemberAccess(
            this.context.unwrap(target),
            (expression) => this.context.libraryGlobal(expression),
            (node) => namedMember(this.context.checker, node),
        );
        if (!callee) {
            return undefined;
        }
        const method = callee.name;
        const numbers = (): string[] =>
            call.arguments.map((argument) =>
                this.context.compileNumber(argument, "double"),
            );
        const member = MATH_MEMBERS.get(method);
        if (!member)
            return this.context.fail(
                callee.key,
                `Math.${method} is not supported.`,
            );
        const count = call.arguments.length;
        if (!mathArityAccepts(member, count))
            this.context.fail(
                call,
                `Math.${method} expects ${describeMathArity(member)}.`,
            );
        const only = count === 1 ? argumentAt(call, 0) : undefined;
        if (member.rangeCpp && only && ts.isSpreadElement(only)) {
            // One spread: the iterated range itself, no rest array; an
            // exact member folds over static lanes.
            const spread = this.context.compileValue(only.expression);
            const iterated = this.iteratedElements(spread);
            let range: string | undefined;
            if (iterated && "lanes" in iterated) {
                const parts = iterated.lanes.map(
                    (element) => element.staticNumber,
                );
                const folded = parts.every(
                    (part): part is number => part !== undefined,
                )
                    ? foldMathCall(method, parts)
                    : undefined;
                if (folded !== undefined) {
                    this.context.emitDiscardedValue(spread);
                    return numberConstantValue(folded);
                }
                range = this.compileKnownValueForSink(
                    spread,
                    { kind: "vector", element: { kind: "number" } },
                    only.expression,
                );
            } else if (iterated?.element.kind === "number")
                range = iterated.range.cpp;
            // Parsed elements are read as numbers, as each argument is
            // (ToNumber), into a copy only the fold reads.
            else if (iterated?.element.kind === "json")
                range = this.elementwiseCopy(
                    iterated.range.cpp,
                    { kind: "json" },
                    { kind: "number" },
                    only,
                    "math_element",
                    `Math.${method} reads each parsed element as a number in place; this conversion needs statements.`,
                );
            if (range === undefined)
                return this.context.fail(
                    only,
                    `Math.${method} spread requires an array of numbers.`,
                );
            const source = this.context.allocateTemporaryCppName(
                `math_${method}_source`,
            );
            this.context.emit({
                kind: "declaration",
                type: "auto&&",
                name: source,
                initializer: range,
            });
            this.context.reachJsData();
            const result = this.context.allocateTemporaryCppName(
                `math_${method}_result`,
            );
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: result,
                initializer: member.rangeCpp(source),
            });
            return {
                kind: "number",
                cpp: result,
                dataType: { kind: "number" },
            };
        }
        // An exact member folds over static arguments (foldMathCall says
        // which), so a scene that hands one to generation-time state (a
        // particle column) gets the value rather than the expression; an
        // approximated one still runs, carrying the number JavaScript
        // formats. Folded from the SOURCE, never from a compiled value: this
        // arm runs before the runtime path compiles the arguments, and
        // compiling one speculatively would emit an inlined body twice when
        // the fold misses.
        const known = call.arguments.map((argument) =>
            ts.isSpreadElement(argument)
                ? undefined
                : staticNumberValue(this.context, argument),
        );
        const values = known.every(
            (value): value is number => value !== undefined,
        )
            ? known
            : undefined;
        const folded = values && foldMathCall(method, values);
        if (folded !== undefined) return numberConstantValue(folded);
        const formattedNumber = values && foldMathCall(method, values, true);
        const formatted =
            formattedNumber === undefined ? {} : { formattedNumber };
        if (method === "pow") {
            const [base, exponent] = numbers();
            const power = exponentiationCall(
                base!,
                exponent!,
                staticNumberValue(this.context, argumentAt(call, 1)),
            );
            if (power.jsData) this.context.reachJsData();
            return {
                kind: "number",
                cpp: power.cpp,
                dataType: { kind: "number" },
                ...formatted,
            };
        }
        // A list evaluates left to right without a rest-array allocation;
        // a spread among other arguments packs one.
        const cpp =
            member.rangeCpp && call.arguments.some(ts.isSpreadElement)
                ? member.rangeCpp(
                      this.compileFunctionArguments(call, {
                          kind: "function",
                          restParameter: 0,
                          parameters: [
                              {
                                  kind: "vector",
                                  element: { kind: "number" },
                              },
                          ],
                      })[0]!,
                  )
                : member.cpp(numbers());
        if (member.reach !== undefined) this.context.reachJsData();
        if (member.reach === "js-random") this.context.reachJsRandom();
        return {
            kind: "number",
            cpp,
            dataType: { kind: "number" },
            ...(member.impure ? { impure: true } : {}),
            ...formatted,
        };
    }

    /**
     * Compiles `typedArray.set(source, offset)`.
     *
     * A source of the target's OWN kind is copied; any other numeric
     * sequence is converted first, element by element, through the
     * target's own store — the spec's `ToNumber` is the identity over
     * this data model's numbers, so the store is all that is left of it.
     * That conversion is `typedArrayFromSource`, the same one the
     * constructor applies to the same sequence, so a source this method
     * accepts is exactly a source `new Float32Array(...)` accepts and
     * anything else refuses by name. The offset argument is optional
     * upstream and defaults to zero.
     */
    public compileTypedArraySet(
        call: ts.CallExpression,
        target: Value,
        kind: TypedArrayKind,
    ): Value {
        if (call.arguments.length < 1 || call.arguments.length > 2) {
            this.context.fail(
                call,
                "TypedArray.set expects a source and an optional offset.",
            );
        }
        const source = this.typedArrayFromArgument(kind, call, true);
        if (source === undefined) {
            this.context.fail(
                argumentAt(call, 0),
                "TypedArray.set expects a numeric sequence: a typed array, " +
                    "a number array or a numeric tuple.",
            );
        }
        this.context.reachJsData();
        const offset =
            call.arguments.length === 2
                ? this.context.compileNumber(argumentAt(call, 1), "double")
                : "0.0";
        return {
            kind: "void",
            cpp: `bbl::js::typed_array_set(${target.cpp}, ${source}, ${offset})`,
        };
    }

    /** A query can miss a narrow enum domain; a stored-value sink cannot. */
    public compileLookupKey(
        value: Value,
        type: DataType,
        node: ts.Node,
    ): string {
        if (
            type.kind === "enum" &&
            (isAbsentValue(value) ||
                value.kind === "number" ||
                value.kind === "boolean" ||
                value.dataType?.kind === "number" ||
                value.dataType?.kind === "boolean")
        ) {
            this.context.emitDiscardedValue(value);
            return `bbl::js::Nullable<${this.context.dataTypes.cppType(type)}>{}`;
        }
        if (type.kind === "enum" && isJsonValue(value)) {
            const key = this.context.bindings.pinValueToTemporary(
                value,
                "lookup_key",
            );
            const found = this.context.dataTypes.enumFindStringCpp(
                type,
                `${key.cpp}.string_value()`,
                node,
            );
            return `(${key.cpp}.is_string() ? ${found} : bbl::js::Nullable<${this.context.dataTypes.cppType(type)}>{})`;
        }
        if (
            type.kind === "enum" &&
            (value.kind === "string" ||
                value.dataType?.kind === "string" ||
                (value.dataType?.kind === "enum" &&
                    value.dataType.name !== type.name))
        ) {
            if (
                value.staticString !== undefined &&
                this.context.dataTypes
                    .enumMembers(type.name)
                    .includes(value.staticString)
            )
                return this.context.dataTypes.enumMemberCpp(
                    type,
                    value.staticString,
                    node,
                );
            const text = this.compileKnownValueForSink(
                value,
                { kind: "string" },
                node,
            );
            return this.context.dataTypes.enumFindStringCpp(type, text, node);
        }
        // A query compares an owned key's engine by identity and never
        // stores it, so it borrows the engine rather than owning it.
        if (
            type.kind === "handle" &&
            type.ownedEngine &&
            value.engineCpp &&
            !(value.dataType?.kind === "handle" && value.dataType.ownedEngine)
        ) {
            const raw = this.compileKnownValueForSink(
                value,
                { kind: "handle", handle: type.handle },
                node,
            );
            return `${this.context.dataTypes.cppType(type)}{bbl::StoredEngine::borrowed(${this.context.requireEngine(value, node)}), ${raw}}`;
        }
        return this.compileKnownValueForSink(value, type, node);
    }

    public compileArraySearch(
        call: ts.CallExpression,
        owner: Value,
        element: DataType,
        method: "indexOf" | "includes" | "lastIndexOf",
    ): Value {
        if (call.arguments.length < 1 || call.arguments.length > 2) {
            this.context.fail(
                call,
                `Array.${method} expects a search value and an optional fromIndex.`,
            );
        }
        const folded = this.foldedArraySearch(call, owner, method);
        if (folded) return folded;
        const present = presentDataType(element);
        if (
            present?.kind === "handle" &&
            !present.ownedEngine &&
            isEngineScopedHandleKind(present.handle)
        )
            return this.compileEngineHandleSearch(
                call,
                owner,
                element,
                present,
                method,
            );
        const unownedHandle = (type: DataType): boolean =>
            type.kind === "handle"
                ? !type.ownedEngine && isEngineScopedHandleKind(type.handle)
                : type.kind === "optional"
                  ? unownedHandle(type.inner)
                  : type.kind === "union" && type.members.some(unownedHandle);
        if (unownedHandle(element))
            this.context.fail(
                call,
                "Array resource identity requires represented engine owners.",
            );
        // Stored objects compare through their retained identity, including
        // nested collections. Borrowed views and value structs still refuse.
        const comparable = (type: DataType): boolean =>
            [
                "number",
                "boolean",
                "string",
                "enum",
                "handle",
                "function",
                "symbol",
                "bigint",
                "event-target",
                "error",
                "json",
                "arraybuffer",
                "dataview",
                "bufferview",
                "vector",
                "tuple",
                "product",
                "map",
                "set",
            ].includes(type.kind) ||
            isOpaqueReference(type) ||
            isTypedArrayType(type) ||
            (type.kind === "optional" && comparable(type.inner)) ||
            (type.kind === "union" && type.members.every(comparable)) ||
            (type.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(type.name));
        if (!comparable(element)) {
            this.context.fail(
                call,
                `Array.${method} is supported for numbers, booleans, strings, tags, handles, functions, symbols, BigInts and shared objects, not ${element.kind}: JavaScript would compare by identity here.`,
            );
        }
        this.context.reachJsData();
        const argument = argumentAt(call, 0);
        const value =
            element.kind === "enum"
                ? this.compileLookupKey(
                      this.context.compileValue(argument),
                      element,
                      argument,
                  )
                : this.compileForSink(argument, element);
        if (method === "lastIndexOf") {
            const needle =
                this.context.allocateTemporaryCppName("last_index_needle");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: needle,
                initializer: value,
            });
            const from = call.arguments[1]
                ? this.context.compileNumber(call.arguments[1], "double")
                : "std::numeric_limits<double>::infinity()";
            return this.leafValue(
                `bbl::js::array_last_index_of(${owner.cpp}, ${needle}, ${from})`,
                { kind: "number" },
            );
        }
        // A fromIndex is evaluated after the search value, which is read
        // first into a named value.
        let needle = value;
        let from = "";
        if (call.arguments[1]) {
            needle = this.context.allocateTemporaryCppName("search_needle");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: needle,
                initializer: value,
            });
            from = `, ${this.context.compileNumber(call.arguments[1], "double")}`;
        }
        const index = `bbl::js::array_index_of(${owner.cpp}, ${needle}${from})`;
        if (method === "indexOf")
            return { kind: "number", cpp: index, dataType: { kind: "number" } };
        // Enum lookups can be absent; their strict equality is SameValueZero.
        // Other lanes include NaN even inside erased and union storage.
        return {
            kind: "boolean",
            cpp:
                element.kind === "enum"
                    ? `(${index} >= 0)`
                    : `bbl::js::array_includes(${owner.cpp}, ${needle}${from})`,
            dataType: { kind: "boolean" },
        };
    }

    /**
     * A search whose receiver's elements and search value generation holds
     * as primitives, answered at generation: `includes` by SameValueZero
     * (NaN finds NaN), `indexOf`/`lastIndexOf` by strict equality. A
     * `fromIndex`, or any element or value generation does not hold, is the
     * run time's.
     */
    public foldedArraySearch(
        call: ts.CallExpression,
        owner: Value,
        method: "indexOf" | "includes" | "lastIndexOf",
    ): Value | undefined {
        if (call.arguments.length !== 1) return undefined;
        const literalLanes = (): (string | number | boolean)[] | undefined => {
            const callee = namedMember(this.context.checker, call.expression);
            if (
                !callee ||
                this.context.evaluationOrder.writesStorage(callee.expression)
            )
                return undefined;
            const literal = this.context.evaluator.staticArrayLiteral(
                callee.expression,
            );
            if (!literal) return undefined;
            const lanes: (string | number | boolean)[] = [];
            for (const element of literal.elements) {
                const lane = jsonScalarLiteral(
                    this.context.resolveStaticExpression(element),
                );
                if (lane === notJson || lane === null) return undefined;
                lanes.push(lane);
            }
            return lanes;
        };
        const elements =
            (owner.staticElementsOwner ?? owner).staticElements ??
            (owner.kind === "tuple" ? owner.tupleElements : undefined);
        const primitive = (
            value: Value,
        ): string | number | boolean | undefined =>
            value.staticString ?? value.staticNumber ?? value.staticBoolean;
        const known = elements?.map(primitive);
        const lanes =
            known && known.every((lane) => lane !== undefined)
                ? known
                : // The receiver has already been evaluated. Neither an arm
                  // selection nor a failed literal probe may emit a second read.
                  this.context.probeEmission(
                      () => unlessRefused(literalLanes),
                      () => false,
                  );
        if (!lanes) return undefined;
        const argument = argumentAt(call, 0);
        // A needle may change the receiver before the search reads its lanes.
        if (this.context.evaluationOrder.mayWriteArray(argument))
            return undefined;
        return this.context.probeEmission((): Value | undefined => {
            const needle = primitive(this.context.compileValue(argument));
            if (needle === undefined) return undefined;
            // The lanes are primitives: JavaScript's own search is the fold.
            if (method === "includes")
                return booleanValue(String(lanes.includes(needle)));
            const index = lanes[method](needle);
            return {
                kind: "number",
                cpp: `${index}.0`,
                staticNumber: index,
                dataType: { kind: "number" },
            };
        });
    }

    /**
     * A search of an array of engine-less handles, present or optional: the
     * needle is found only among handles of the engine the array's are
     * proved to come from; an absent needle is found among absent elements.
     */
    private compileEngineHandleSearch(
        call: ts.CallExpression,
        owner: Value,
        element: DataType,
        handle: DataType<"handle">,
        method: "indexOf" | "includes" | "lastIndexOf",
    ): Value {
        const optional = element.kind === "optional";
        const facts = owner.staticElementsOwner ?? owner;
        const receiver = this.context.bindings.pinValueToTemporary(
            owner,
            "search_owner",
        );
        const argument = argumentAt(call, 0);
        const rawNeedle = this.context.compileValue(argument);
        const storedType = { ...handle, ownedEngine: true } as const;
        // In an array of optional handles, the needle may be absent too:
        // always (`undefined`), or where its own storage says so.
        const absentNeedle = optional && isAbsentValue(rawNeedle);
        const maybeAbsent =
            optional &&
            !absentNeedle &&
            rawNeedle.dataType?.kind === "optional";
        const needleType = maybeAbsent
            ? this.context.dataTypes.nullableType(storedType, true)
            : storedType;
        const needle = absentNeedle
            ? rawNeedle
            : this.context.bindings.pinValueToTemporary(
                  this.leafValue(
                      this.compileKnownValueForSink(
                          rawNeedle,
                          needleType,
                          argument,
                      ),
                      needleType,
                  ),
                  "search_needle",
                  argument,
              );
        const from = this.compileNumberArgument(
            call.arguments[1],
            method === "lastIndexOf"
                ? "std::numeric_limits<double>::infinity()"
                : "0.0",
        );
        // Argument effects may have invalidated this exact array's contents.
        // An absent element names no engine.
        const members = (
            facts.staticElements ??
            (facts.runtimeElementTemplate
                ? [facts.runtimeElementTemplate]
                : undefined)
        )?.filter((member) => !isAbsentValue(member));
        const defaultOwner =
            handle.handle === "ui-element" || !members
                ? this.unownedHandleOwner(handle)
                : undefined;
        if (
            !defaultOwner &&
            (!members ||
                members.some(
                    (member) =>
                        !member.engineCpp ||
                        member.engineCpp !== members[0]?.engineCpp,
                ))
        )
            return this.context.fail(
                call,
                "Array resource identity requires one proved engine or owned element storage.",
            );
        const type = {
            kind: method === "includes" ? "boolean" : "number",
        } as const;
        const absent = method === "includes" ? "false" : "-1.0";
        const operation =
            method === "includes"
                ? "array_includes"
                : method === "indexOf"
                  ? "array_index_of"
                  : "array_last_index_of";
        // An absent needle is an absent element, which names no engine.
        const searchAbsent = `bbl::js::${operation}(${receiver.cpp}, ${this.context.dataTypes.cppType(element)}{}, ${from})`;
        if (absentNeedle) return this.leafValue(searchAbsent, type);
        const tested = (present: string): string =>
            maybeAbsent
                ? `(${optionalPresentCpp(needle.cpp)} ? ${present} : ${searchAbsent})`
                : present;
        if (!defaultOwner && !members?.length)
            return this.leafValue(tested(absent), type);
        const engine = this.context.storedResourceEngine(
            defaultOwner ?? members![0]!,
            call,
        );
        // A present needle is its engine and its handle, read once tested.
        const pair = optionalValueCpp(needle.cpp);
        const needleEngine = maybeAbsent
            ? `*(${pair}.first)`
            : this.context.requireEngine(needle, call);
        const needleHandle = maybeAbsent ? `${pair}.second` : needle.cpp;
        const same = `std::addressof(*(${engine})) == std::addressof(${needleEngine})`;
        return this.leafValue(
            tested(
                `(${same} ? bbl::js::${operation}(${receiver.cpp}, ${needleHandle}, ${from}) : ${absent})`,
            ),
            type,
        );
    }

    /** Snapshot a numeric argument before compiling the next argument's effects. */
    public compileNumberArgument(
        argument: ts.Expression | undefined,
        fallback: string,
    ): string {
        if (!argument) return fallback;
        return this.context.bindings.pinValueToTemporary(
            {
                kind: "number",
                cpp: this.context.compileNumber(argument, "double"),
            },
            "numeric_argument",
        ).cpp;
    }

    /**
     * A number argument whose absent `undefined` selects `undefinedReads`
     * (an omitted search position or byte offset): ToNumber of anything
     * else, an absent `null` reading 0.
     */
    public compileDefaultedNumberArgument(
        argument: ts.Expression,
        undefinedReads: number,
    ): string {
        const absent = nullability(
            this.context.checker.getTypeAtLocation(argument),
        );
        if (!absent.null && !absent.undefined)
            return this.context.compileNumber(argument, "double");
        const value = this.context.compileValue(argument);
        const ambiguous = (): never =>
            this.context.fail(
                argument,
                "A number argument that may be null or undefined requires distinguishable null and undefined storage.",
            );
        if (isAbsentValue(value)) {
            this.context.emitDiscardedValue(value);
            if (absent.null && absent.undefined && undefinedReads !== 0)
                ambiguous();
            return doubleCpp(absent.null ? 0 : undefinedReads);
        }
        if (value.kind === "data" && value.dataType?.kind === "json") {
            // A dynamic value holds undefined apart from null: undefined
            // takes the default, null and the rest read through ToNumber.
            const held = this.context.bindings.pinValueToTemporary(
                value,
                "number_argument",
                argument,
            );
            this.context.reachJsData();
            return `(${held.cpp}.is_undefined() ? ${doubleCpp(undefinedReads)} : ${held.cpp}.to_number())`;
        }
        if (
            value.kind !== "data" ||
            value.dataType?.kind !== "optional" ||
            value.dataType.inner.kind !== "number" ||
            presenceFlagCpp(value) !== undefined
        )
            return this.compileKnownValueForSink(
                value,
                { kind: "number" },
                argument,
            );
        this.context.reachJsData();
        return (
            numberFromOptionalCpp(
                this.context.checker,
                value,
                argument,
                undefinedReads,
            ) ?? ambiguous()
        );
    }

    /**
     * Promise-producing callbacks need retained invocation even inside a
     * synchronous iterator; one the caller calls with values of its own
     * takes their storage (`passed`).
     */
    public promiseCallbackType(
        callback: ts.Expression,
        passed?: readonly DataType[],
    ): DataType<"function"> | undefined {
        if (!this.context.options.workers) return undefined;
        const signature = callSignatures(
            this.context.checker,
            this.context.checker.getTypeAtLocation(callback),
            "exact",
        )[0];
        if (
            !signature ||
            libraryName(
                this.context.checker.getReturnTypeOfSignature(signature),
            ) !== "Promise"
        )
            return undefined;
        const type = passed
            ? this.context.dataTypes.passedCallbackType(
                  this.context.checker.getTypeAtLocation(callback),
                  callback,
                  passed,
              )
            : this.dataTypeAt(callback);
        if (type?.kind !== "function" || type.result?.kind !== "promise")
            return this.context.fail(
                callback,
                "Asynchronous collection callbacks require an owned function signature.",
            );
        return type;
    }

    /** Evaluate one retained callback before iteration, sharing ordinary function sinks. */
    public prepareCallbackValue(
        callback: ts.Expression,
        label: string,
        /** The value of a non-local `callback` its caller already read. */
        read?: Value,
        /** The storage of the values the caller calls an async `callback` with. */
        passed?: readonly DataType[],
    ): Value | undefined {
        const boundary = this.context.nativeBindingCheckpoint();
        const local = localCallback(callback) !== undefined;
        const value = ts.isIdentifier(callback)
            ? this.context.bindings.lookupOptional(callback)
            : !local
              ? (read ?? this.context.compileValue(callback))
              : undefined;
        const type =
            value?.dataType?.kind === "function"
                ? value.dataType
                : this.promiseCallbackType(callback, passed);
        if (!type) return undefined;
        if (value) this.context.useNativeValue(value);
        const cpp = value
            ? this.compileKnownValueForSink(value, type, callback)
            : this.compileForSink(callback, type);
        const name = this.context.allocateTemporaryCppName(`${label}_callback`);
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name,
            initializer: this.context.takeNativeTemporary(cpp, boundary),
        });
        return {
            ...this.leafValue(name, type),
            nativeCaptures: [this.context.registerNativeBinding(name)],
        };
    }

    /**
     * How `method` calls its callback: the function value `stored` read
     * once, or else a local function or literal inlined per call.
     */
    public callbackOperand(
        callback: ts.Expression,
        stored: Value | undefined,
        method: string,
    ): { stored: Value } | { local: LocalCallback } {
        if (stored) return { stored };
        const local = localCallback(callback);
        return local
            ? { local }
            : this.context.fail(
                  callback,
                  `${method} requires a represented callback.`,
              );
    }

    /** Emit the shared callback protocol for reached JavaScript array methods. */
    public emitArrayCallbackLoop(
        call: ts.CallExpression,
        method: Exclude<ReceiverWalkMethod, "reduce" | "reduceRight">,
        narrowed: Value,
        dataType: DataType & { kind: "vector" | "span" },
        snapshotLength: boolean,
        initialize: (source: string) => void,
        /** `element` is the visited element as a method keeps it. */
        emitBody: (
            result: Value,
            callback: ts.Expression,
            element: string,
            index: string,
        ) => void,
        /** The element type a collecting method stores each result as. */
        resultType?: DataType,
    ): void {
        if (call.arguments.length !== 1) {
            this.context.fail(
                call,
                `Array.${method} requires exactly one callback and no thisArg.`,
            );
        }
        const callback = this.context.unwrap(argumentAt(call, 0));
        const identity = isObjectIdentityFunction(
            this.context.checker,
            callback,
        );
        const local = localCallback(callback);
        const label = method === "forEach" ? "for_each" : method;
        const source = this.context.allocateTemporaryCppName(`${label}_source`);
        const index = this.context.allocateTemporaryCppName(`${label}_index`);
        // A callback that may change the receiver walks the receiver and
        // the length read at the call, checking each index against the
        // live length.
        const { writable, held } = declareWalkedReceiver(
            this,
            call,
            callback,
            narrowed,
            source,
        );
        const sourceType =
            narrowed.nativeCollectionCppType ??
            (dataType.kind === "vector" && !narrowed.nativeVectorData
                ? this.context.dataTypes.cppType(dataType)
                : undefined);
        const sourceCapture = this.context.registerNativeBinding(
            source,
            false,
            false,
            sourceType &&
                `${!held && narrowed.readOnly ? "const " : ""}${sourceType}`,
        );
        // The callback receives each element, its index and the receiver.
        const read =
            identity || local ? undefined : this.context.compileValue(callback);
        const storedCallback = identity
            ? undefined
            : this.prepareCallbackValue(callback, label, read, [
                  dataType.element,
                  { kind: "number" },
                  dataType,
              ]);
        // A compile-time callback a member read gives (`deps.isFlorist`) is
        // called as its declaration is, in the scopes it was read with.
        const valueCallback =
            !storedCallback &&
            read?.kind === "callback" &&
            read.callbackDeclaration !== undefined
                ? read
                : undefined;
        if (!local && !storedCallback && !valueCallback && !identity)
            this.context.fail(
                callback,
                `Array.${method} requires a represented callback.`,
            );
        initialize(source);
        // `findLast` and `findLastIndex` visit the length read at the call
        // from its last index down.
        const reverse = method === "findLast" || method === "findLastIndex";
        let bound = `${source}.size()`;
        if (snapshotLength || reverse || writable) {
            const count = this.context.allocateTemporaryCppName(
                `${label}_count`,
            );
            this.context.emit({
                kind: "declaration",
                type: "const std::size_t",
                name: count,
                initializer: bound,
            });
            bound = count;
        }
        const loop = {
            kind: "open" as const,
            code: reverse
                ? `for (std::size_t ${index} = ${bound}; ${index}-- > 0;) {`
                : `for (std::size_t ${index} = 0; ${index} < ${bound}; ++${index}) {`,
            iteration: true as const,
        };
        this.context.emit(loop);
        this.context.increaseIndent();
        this.context.bindings.pushScope(this.context.allocateBlockPrefix());
        const indexCapture = this.context.registerNativeBinding(
            index,
            false,
            false,
            "std::size_t",
        );
        try {
            this.context.enterRuntimeControlFlow();
            this.context.enterRuntimeIteration(call);
            try {
                const removedGuard = writable
                    ? {
                          kind: "expression" as const,
                          code: removedIndexGuard(this, method, index, source),
                      }
                    : undefined;
                if (removedGuard) this.context.emit(removedGuard);
                const elementValue = {
                    ...this.leafValue(`${source}[${index}]`, dataType.element),
                    nativeCaptures: [sourceCapture, indexCapture],
                };
                const kept =
                    writable && receiverWalks.get(method)!.keepsElement
                        ? this.context.allocateTemporaryCppName(
                              `${label}_element`,
                          )
                        : undefined;
                if (kept)
                    this.context.emit({
                        kind: "declaration",
                        type: "auto",
                        name: kept,
                        initializer: `bbl::js::snapshot_value(${source}[${index}])`,
                    });
                // `Boolean` only tests the element's truthiness and keeps
                // nothing, so it reads the slot in place.
                const inPlace =
                    !kept && this.context.libraryGlobal(callback) === "Boolean";
                const snapshotCpp =
                    kept ??
                    (inPlace
                        ? `${source}[${index}]`
                        : `bbl::js::snapshot_value(${source}[${index}])`);
                const callbackValue = this.leafValue(
                    snapshotCpp,
                    dataType.element,
                );
                const callbackArguments: Value[] = [
                    {
                        ...callbackValue,
                        ...(!kept &&
                        !inPlace &&
                        callbackValue.cpp === snapshotCpp
                            ? { nativeOwnedRvalue: true as const }
                            : {}),
                        nativeCaptures: kept
                            ? [this.context.registerNativeBinding(kept)]
                            : elementValue.nativeCaptures,
                    },
                    {
                        kind: "number",
                        cpp: `static_cast<double>(${index})`,
                        dataType: { kind: "number" },
                        nativeCaptures: [indexCapture],
                    },
                    {
                        ...nativeDataMetadata(narrowed),
                        kind: "data",
                        cpp: source,
                        dataType,
                        nativeCaptures: [sourceCapture],
                    },
                ];
                const predicateMethod = [
                    "find",
                    "findIndex",
                    "findLast",
                    "findLastIndex",
                    "filter",
                    "some",
                    "every",
                ].includes(method);
                const predicate =
                    predicateMethod && !this.callbackReturnsBoolean(callback);
                let result = identity
                    ? callbackValue
                    : storedCallback
                      ? this.compileFunctionValueCall(
                            storedCallback,
                            callbackArguments,
                            call,
                        )
                      : valueCallback
                        ? this.context.compileCallbackValueWithValues(
                              valueCallback,
                              callbackArguments,
                              call,
                              {
                                  discardReturn: method === "forEach",
                                  predicate,
                                  ...(resultType
                                      ? { body: { resultType } }
                                      : {}),
                              },
                          )
                        : predicate
                          ? this.context.compilePredicateWithValues(
                                local!,
                                callbackArguments,
                                call,
                            )
                          : this.context.compileCallbackWithValues(
                                local!,
                                callbackArguments,
                                call,
                                method === "forEach",
                                resultType ? { resultType } : undefined,
                            );
                // A callback that never completes normally ends the walk at
                // its first visit, so no increment is reachable: the walk
                // tests the first index once, unless a skipped removed
                // element steps the loop forward itself.
                if (
                    result.kind === "void" &&
                    result.abruptCompletion &&
                    !reverse
                ) {
                    if (
                        removedGuard &&
                        receiverWalks.get(method)!.removed === "skip"
                    ) {
                        loop.code = `for (std::size_t ${index} = 0; ${index} < ${bound};) {`;
                        removedGuard.code = `if (${index} >= ${source}.size()) { ++${index}; continue; }`;
                    } else
                        loop.code = `if (const std::size_t ${index} = 0; ${index} < ${bound}) {`;
                }
                if (predicateMethod && result.kind !== "boolean")
                    result = {
                        kind: "boolean",
                        cpp:
                            this.truthinessCondition(result) ??
                            this.context.fail(
                                call,
                                "Array predicate result has no native truthiness.",
                            ),
                        dataType: { kind: "boolean" },
                    };
                emitBody(
                    result,
                    callback,
                    kept ?? `${source}[${index}]`,
                    index,
                );
            } finally {
                this.context.leaveRuntimeIteration();
                this.context.leaveRuntimeControlFlow();
            }
        } finally {
            this.context.bindings.popScope();
            this.context.decreaseIndent();
        }
        this.context.emit({ kind: "close", code: "}" });
    }

    private callbackReturnsBoolean(callback: ts.Expression): boolean {
        const signature =
            ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)
                ? this.context.checker.getSignatureFromDeclaration(callback)
                : callSignatures(
                      this.context.checker,
                      this.context.checker.getTypeAtLocation(callback),
                      "exact",
                  )[0];
        return (
            signature !== undefined &&
            valueKindOf(
                this.context.checker.getReturnTypeOfSignature(signature),
            ) === "boolean"
        );
    }

    /**
     * Whether no write in the program changes `array`, the array a union
     * field holds, whatever path reaches it: no write reaches arrays of the
     * types the field's declarations hold, or the record's views are the
     * array's only writers (`recordLiteralArray`) and they hold it only as
     * readonly arrays (`readonlyArrayWriteObservation`).
     */
    private unwrittenSlotArrays(field: DataStructField, array: Value): boolean {
        const { checker } = this.context;
        const declared = (field.declarations ?? []).flatMap((declaration) =>
            presentMembers(checker.getTypeAtLocation(declaration)).filter(
                (member) => arrayShape(checker, member) !== undefined,
            ),
        );
        return (
            declared.length > 0 &&
            declared.every((type) =>
                array.recordLiteralArray &&
                arrayShape(checker, type)?.mutable === false
                    ? readonlyArrayWriteObservation(this.context, type) ===
                      undefined
                    : arrayWriteObservation(this.context, type, type) ===
                      undefined,
            )
        );
    }

    /**
     * Link literal array fields, and fields holding an array no write
     * reaches (`unwrittenConstantArray`), to their stored owner before
     * aliases can write them.
     */
    public retainRecordArrayLiteralFacts(owner: Value, node: ts.Node): void {
        const type = owner.dataType;
        const properties = owner.recordProperties;
        if (type?.kind !== "struct" || !properties) return;
        for (const field of this.context.dataTypes.structFields(
            type.name,
            node,
            "accessors",
        )) {
            const source = properties[field.sourceName];
            const held =
                field.type.kind === "optional" ? field.type.inner : field.type;
            // A union slot holds a literal array in its one array arm.
            const arm = held.kind === "union" ? soleArrayArmIndex(held) : -1;
            const memberType =
                held.kind === "union" && arm >= 0 ? held.members[arm]! : held;
            if (
                (source?.kind !== "tuple" && !source?.unwrittenConstantArray) ||
                memberType.kind !== "vector"
            )
                continue;
            const storedSlot = `${owner.cpp}${this.context.dataTypes.memberAccess(type.name)}${field.name}`;
            const slot = field.accessor ? `${storedSlot}.get()` : storedSlot;
            const present =
                field.type.kind === "optional" ? `(*${slot})` : slot;
            const member = this.leafValue(
                held.kind === "union"
                    ? `std::get<${arm}>(${present})`
                    : present,
                memberType,
            );
            const literal = ts.isExpression(node)
                ? literalMember(node, field.sourceName)
                : undefined;
            if (
                source.unwrittenConstantArray ||
                (literal &&
                    ts.isArrayLiteralExpression(unwrapExpression(literal)))
            )
                writable(member).recordLiteralArray = true;
            this.retainArrayLiteralFacts(member, source, node);
            writable(properties)[field.sourceName] = member;
        }
    }

    /** Views of an array's native elements, each with its literal element's scalar facts. */
    private indexedElementViews(
        owner: Value,
        elements: readonly Value[],
        elementType: DataType,
        node: ts.Node,
    ): Value[] {
        const captures = this.context.captureNativeDependencies(() =>
            this.context.useNativeValue(owner),
        );
        return elements.map((element, index) => ({
            ...this.leafValue(
                `bbl::js::array_index_checked(${owner.cpp}, ${index}.0, ${this.context.cppString(sceneRelativeSourceLabel(node))})`,
                elementType,
            ),
            nativeCaptures: captures.nativeCaptures,
            ...(!element.parameterBinding ? scalarFacts(element) : {}),
        }));
    }

    /**
     * A table of row literals nothing writes: each row is an array of its
     * own, whose view keeps the literal row's lanes the way a list of
     * scalars keeps its elements.
     */
    public retainTableRowFacts(
        owner: Value,
        initializer: Value,
        node: ts.Node,
    ): void {
        const type = owner.dataType;
        const rows = initializer.tupleElements;
        if (type?.kind !== "vector" || type.element.kind !== "vector" || !rows)
            return;
        const rowType = type.element;
        const views = this.indexedElementViews(owner, rows, rowType, node);
        views.forEach((view, index) => {
            const lanes = rows[index]!.tupleElements;
            if (lanes)
                writable(view).staticElements = this.indexedElementViews(
                    view,
                    lanes,
                    rowType.element,
                    node,
                );
        });
        writable(owner).staticElements = views;
    }

    /** Keep scalar facts on views of the native elements, never on copied records. */
    public retainArrayLiteralFacts(
        owner: Value,
        initializer: Value,
        node: ts.Node,
    ): void {
        const type = owner.dataType;
        const elements =
            initializer.tupleElements ??
            initializer.staticElementsOwner?.staticElements ??
            initializer.staticElements;
        if (type?.kind !== "vector" || !elements) return;
        if (
            elements.some(
                (element) =>
                    !this.context.bindings.recordPropertiesAreCurrent(element),
            )
        )
            return;
        if (
            type.element.kind === "union" ||
            (type.element.kind === "struct" &&
                elements.every(
                    (element) =>
                        element.kind === "data" &&
                        element.dataType?.kind === "struct",
                ))
        ) {
            const ownKeys = elements.map((element) =>
                knownOwnKeys(this.context, element, node),
            );
            if (
                !elements.every(
                    (element, index) =>
                        !element.parameterBinding &&
                        (element.staticString !== undefined ||
                            element.staticNumber !== undefined ||
                            element.staticBoolean !== undefined ||
                            (element.recordProperties !== undefined &&
                                ownKeys[index] !== undefined &&
                                Object.keys(element.recordGetters ?? {})
                                    .length === 0 &&
                                Object.keys(element.recordSetters ?? {})
                                    .length === 0 &&
                                Object.keys(element.recordMethods ?? {})
                                    .length === 0)),
                )
            )
                return;
            const captures = this.context.captureNativeDependencies(() =>
                this.context.useNativeValue(owner),
            );
            const sourceElement = arrayElementType(
                this.context.checker,
                this.context.checker.getTypeAtLocation(node),
            );
            // Losing array membership facts does not change readonly scalar
            // fields when whole-program analysis rules out writes through aliases.
            const unwrittenScalars =
                sourceElement !== undefined &&
                elements.every(
                    (element) =>
                        element.recordProperties !== undefined &&
                        Object.values(element.recordProperties).every(
                            (field) =>
                                field.readOnly === true &&
                                hasScalarFacts(field),
                        ),
                ) &&
                [
                    ...new Set(
                        elements.flatMap((element) =>
                            Object.keys(element.recordProperties ?? {}),
                        ),
                    ),
                ].every(
                    (key) =>
                        !recordFieldIsWritten(this.context, sourceElement, key),
                );
            for (const [index, element] of elements.entries())
                this.context.bindings.retainRecordPropertiesAlias(
                    element,
                    unwrittenScalars ||
                        // An object whose keys its struct decides or its
                        // declaration proves (a module constant's) was not
                        // built for the array: the array's escape withdraws
                        // the array's view of it, as a holder's escape
                        // leaves its own facts.
                        (element.kind !== "record" &&
                            (element.recordOwnKeys === undefined ||
                                element.declaredOwnKeys === true) &&
                            ownKeys[index] !== undefined),
                );
            writable(owner).staticElements = elements.map((element, index) => ({
                kind: "data",
                cpp: `bbl::js::array_index_checked(${owner.cpp}, ${index}.0, ${this.context.cppString(sceneRelativeSourceLabel(node))})`,
                dataType: type.element,
                nativeCaptures: captures.nativeCaptures,
                staticElementsOwner: owner,
                staticElementIndex: index,
                ...(type.element.kind === "struct"
                    ? { optionalFoundCpp: "true" }
                    : {}),
                ...scalarFacts(element),
                ...(element.recordProperties && ownKeys[index]
                    ? {
                          // Keep the source identity: writes through either
                          // record view invalidate the same indexed fact map.
                          recordProperties: element.recordProperties,
                          recordOwnKeys: ownKeys[index],
                      }
                    : {}),
            }));
            return;
        }
        if (
            ["number", "boolean", "string", "enum"].includes(type.element.kind)
        ) {
            writable(owner).staticElements = this.indexedElementViews(
                owner,
                elements,
                type.element,
                node,
            );
            return;
        }
        if (type.element.kind !== "struct") return;
        const fields = this.context.dataTypes.structFields(
            type.element.name,
            node,
            "accessors",
        );
        if (fields.some((field) => field.accessor)) return;
        if (
            !elements.every(
                (element) =>
                    element.kind === "record" &&
                    element.recordProperties &&
                    Object.keys(element.recordGetters ?? {}).length === 0 &&
                    Object.keys(element.recordSetters ?? {}).length === 0 &&
                    Object.keys(element.recordMethods ?? {}).length === 0 &&
                    fields.every(
                        (field) =>
                            field.optionalProperty ||
                            element.recordProperties?.[field.sourceName] !==
                                undefined,
                    ),
            )
        )
            return;
        const captures = this.context.captureNativeDependencies(() =>
            this.context.useNativeValue(owner),
        );
        const elementType = type.element;
        writable(owner).staticElements = elements.map((element, index) => {
            const cpp = `bbl::js::array_index_checked(${owner.cpp}, ${index}.0, ${this.context.cppString(sceneRelativeSourceLabel(node))})`;
            const recordProperties: Record<string, Value> = {};
            for (const field of fields) {
                const source = element.recordProperties![field.sourceName];
                if (!source || source.parameterBinding) continue;
                if (
                    source.staticNumber === undefined &&
                    source.staticString === undefined &&
                    source.staticBoolean === undefined &&
                    field.type.kind !== "handle"
                )
                    continue;
                recordProperties[field.sourceName] = {
                    ...this.elementField(cpp, elementType.name, field, [
                        source,
                    ]),
                    nativeCaptures: captures.nativeCaptures,
                    ...scalarFacts(source),
                };
            }
            const value = this.leafValue(cpp, elementType);
            writable(value).nativeCaptures = captures.nativeCaptures;
            writable(value).optionalFoundCpp = "true";
            writable(value).staticElementsOwner = owner;
            writable(value).staticElementIndex = index;
            writable(value).recordProperties = recordProperties;
            writable(value).recordOwnKeys = Object.keys(
                element.recordProperties!,
            );
            return value;
        });
    }

    /**
     * A record element's field read off the element `cpp` names: a handle
     * keeps the resource facts (family, engine) every value `sources` holds
     * shares, the one value a literal stored or each a runtime index can
     * read.
     */
    private elementField(
        cpp: string,
        struct: string,
        field: DataStructField,
        sources: readonly Value[],
    ): Value {
        const read = this.leafValue(
            `${cpp}${this.context.dataTypes.memberAccess(struct)}${field.name}`,
            field.type,
        );
        return field.type.kind === "handle"
            ? withCommonResourceMetadata(read, sources)
            : read;
    }

    /**
     * The handle fields of a record element a runtime index reads: those
     * every element of the array's snapshot holds, each with the resource
     * facts all of them share.
     */
    private sharedResourceFields(
        cpp: string,
        struct: string,
        elements: readonly Value[],
        node: ts.Node,
    ): Record<string, Value> | undefined {
        const maps = elements.map((element) =>
            this.context.bindings.recordPropertiesAreCurrent(element)
                ? element.recordProperties
                : undefined,
        );
        const shared: Record<string, Value> = {};
        for (const field of this.context.dataTypes.structFields(
            struct,
            node,
            "accessors",
        )) {
            if (field.type.kind !== "handle") continue;
            const sources = maps.map((map) => map?.[field.sourceName]);
            if (sources.every((source) => source !== undefined))
                shared[field.sourceName] = this.elementField(
                    cpp,
                    struct,
                    field,
                    sources,
                );
        }
        return Object.keys(shared).length > 0 ? shared : undefined;
    }

    /**
     * The object a write through `c ? a : b` reaches: the arm the condition
     * picks, read once before the value written. Both arms are write paths
     * of one storage type.
     */
    private selectedWriteOwner(selection: ts.ConditionalExpression): Value {
        const condition = this.context.conditions.compileCondition(
            selection.condition,
        );
        const known = knownCondition(condition);
        if (known !== undefined)
            return this.selectedWriteArm(
                known ? selection.whenTrue : selection.whenFalse,
            );
        const picked = this.context.allocateTemporaryCppName("write_selection");
        this.context.emit({
            kind: "declaration",
            type: "const bool",
            name: picked,
            initializer: condition,
        });
        const whenTrue = this.selectedWriteArm(selection.whenTrue);
        const whenFalse = this.selectedWriteArm(selection.whenFalse);
        if (
            !whenTrue.dataType ||
            !whenFalse.dataType ||
            !dataTypesEqual(whenTrue.dataType, whenFalse.dataType)
        )
            return this.context.fail(
                selection,
                "A write through a selection requires both arms to share one storage type.",
            );
        return {
            ...this.leafValue(
                `(${picked} ? ${whenTrue.cpp} : ${whenFalse.cpp})`,
                whenTrue.dataType,
            ),
            nativeCaptures: [
                this.context.registerNativeConstBinding(picked),
                ...(whenTrue.nativeCaptures ?? []),
                ...(whenFalse.nativeCaptures ?? []),
            ],
        };
    }

    /**
     * One arm a selection writes through, resolved as a member write's owner
     * is (a data path, an element, a call's result), its snapshot cleared.
     */
    private selectedWriteArm(arm: ts.Expression): Value {
        const expression = this.context.unwrap(arm);
        const value =
            this.compileDataPath(arm, "write", true) ??
            (ts.isElementAccessExpression(expression) ||
            ts.isCallExpression(expression)
                ? this.context.compileValue(arm)
                : undefined);
        if (value?.kind !== "data")
            return this.context.fail(
                arm,
                "A write through a selection requires each arm to be a represented data path.",
            );
        this.invalidateStaticElements(value);
        return value;
    }

    /** Clear a complete element snapshot through every compiler alias. */
    public invalidateStaticElements(
        value: Value,
        preserveCardinality = false,
    ): void {
        this.context.bindings.invalidateStaticElements(
            value,
            preserveCardinality,
        );
    }

    /** A retained mutable alias can invalidate both an array snapshot and its length. */
    public invalidateEscapingCollection(value: Value): void {
        const cardinality =
            value.collectionCardinality ??
            value.staticElementsOwner?.collectionCardinality;
        if (!cardinality && !value.staticElements && !value.staticElementsOwner)
            return;
        if (cardinality) writable(cardinality).untrackedAliases = true;
        this.invalidateStaticElements(value);
    }

    /** Runtime iteration or storage may retain any of the linked mutable records. */
    public invalidateRecordArrayFacts(value: Value): void {
        const owner =
            value.staticElementsOwner ??
            value.staticElements?.[0]?.staticElementsOwner;
        if (
            owner &&
            owner.staticElements?.some(
                (element) => element.recordProperties !== undefined,
            ) &&
            owner.staticElements?.[0]?.staticElementIndex === 0 &&
            owner.staticElements[0].staticElementsOwner === owner
        )
            this.invalidateEscapingCollection(owner);
    }

    /** A stored scalar array alias can replace elements outside the binding graph. */
    private invalidateStoredArrayFacts(value: Value, seen?: Set<Value>): void {
        if (value.recordProperties) {
            seen ??= new Set<Value>();
            if (seen.has(value)) return;
            seen.add(value);
            for (const [key, member] of Object.entries(
                value.recordProperties,
            )) {
                if (
                    this.retainedArraySinks?.owner === value &&
                    this.retainedArraySinks.fields.some(
                        (field) => field.key === key && field.value === member,
                    )
                )
                    continue;
                this.invalidateStoredArrayFacts(member, seen);
            }
        }
        this.invalidateRecordArrayFacts(value);
        if (
            !value.freshData &&
            value.dataType?.kind === "vector" &&
            ["number", "boolean", "string", "enum"].includes(
                value.dataType.element.kind,
            )
        )
            this.invalidateEscapingCollection(value);
    }

    /** @unjournaled Active only while one tracked record is stored; restored by finally. */
    private retainedArraySinks:
        | {
              owner: Value;
              fields: readonly {
                  value: Value;
                  node: ts.Expression;
                  key: string;
              }[];
          }
        | undefined;

    /** Keep fresh array fields only while the resulting record retains their owner. */
    public withRetainedArraySinks(
        owner: Value,
        fields: readonly { value: Value; node: ts.Expression; key: string }[],
        work: () => Value,
    ): Value {
        const previous = this.retainedArraySinks;
        this.retainedArraySinks = { owner, fields };
        try {
            const result = work();
            for (const field of fields)
                if (
                    result.recordProperties?.[field.key] !== field.value ||
                    !this.context.bindings.recordPropertiesAreCurrent(result)
                )
                    this.invalidateRecordArrayFacts(field.value);
            return result;
        } finally {
            this.retainedArraySinks = previous;
        }
    }

    /**
     * Compiles data-container method calls (`push`, `pop`, `fill`) and the
     * `new Array(n).fill(v)` chain. The dispatcher itself lives in
     * `data-methods.ts` beside the method-name sets it routes by; this
     * entry point keeps every caller on the lowerer.
     */
    public compileDataMethodCall(
        call: ts.CallExpression,
        expectedResult?: DataType<"vector">,
    ): Value | undefined {
        return compileDataMethodCall(this, call, expectedResult);
    }

    /** Invoke native function storage after resolving its receiver and callee. */
    public compileStoredCall(
        call: ts.CallExpression,
        callable: string,
        functionType: DataType<"function">,
        receiver?: string,
        argumentOffset: number | "apply" = 0,
    ): Value {
        if (functionType.generic) {
            if (argumentOffset !== 0)
                this.context.fail(
                    call,
                    "Stored generic Function.call/apply requires a concrete signature.",
                );
            const field = this.context.dataTypes.genericFunctionCall(
                functionType.generic,
                call,
                (argument) =>
                    this.context.bindings.lookupOptional(argument)?.dataType
                        ?.kind === "error",
            );
            callable = `(${callable}).select(&bblscene::${functionType.generic}Data::${field.name})`;
            functionType = field.type;
        }
        if (
            call.questionDotToken ||
            namedMember(this.context.checker, call.expression)?.access
                .questionDotToken ||
            (receiver !== undefined && this.chainShortCircuitsCall(call))
        ) {
            return this.compileOptionalStoredCall(
                call,
                callable,
                functionType,
                receiver,
                argumentOffset,
            );
        }
        if (receiver) {
            // JavaScript's TypeError, which a scene's catch can tell apart.
            this.context.reachJsData();
            this.context.emit({
                kind: "expression",
                code: `if (!(${receiver})) bbl::js::throw_nullish_access(${this.context.cppString(absentReceiverMessage("null or undefined", namedMember(this.context.checker, call.expression)?.name))});`,
            });
        }
        const callback =
            this.context.allocateTemporaryCppName("stored_callback");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: callback,
            initializer: `bbl::js::snapshot_callback(${callable})`,
        });
        const args = this.compileFunctionArguments(
            call,
            functionType,
            "Stored function",
            argumentOffset,
        );
        const cpp = `${callback}(${args.join(", ")})`;
        return functionType.result
            ? this.storedCallResult(cpp, functionType.result)
            : { kind: "void", cpp };
    }

    /** Tags and resource owners expose multiple reads of one call result. */
    public storedCallResult(
        cpp: string,
        type: DataType,
        label = "callback_result",
    ): Value {
        const ownsEngine = this.context.dataTypes.carriesOwnedEngine(type);
        if (type.kind !== "tagged" && !ownsEngine)
            return this.leafValue(cpp, type);
        const result = this.context.allocateTemporaryCppName(label);
        this.context.emit({
            kind: "declaration",
            type: ownsEngine ? "auto" : "const auto",
            name: result,
            initializer: cpp,
        });
        // Never rebound: an owned pair stays non-const only so a closure
        // environment's mutable reference can alias it.
        this.context.registerNativeConstBinding(result);
        return { ...this.leafValue(result, type), nativeBinding: true };
    }

    /** Snapshot a retained callback before evaluating its lazy arguments. */
    /**
     * Whether a method call inside an optional chain (`entry?.build.run()`)
     * finds its receiver absent only where an earlier `?.` short-circuited
     * the chain: the receiver is a member whose declared type admits
     * neither `null` nor `undefined`, so the call is skipped, not refused.
     */
    private chainShortCircuitsCall(call: ts.CallExpression): boolean {
        const callee = namedMember(this.context.checker, call.expression);
        if (!ts.isOptionalChain(call) || !callee) return false;
        const owner = namedMember(
            this.context.checker,
            unwrapExpression(callee.expression),
        );
        if (!owner) return false;
        const member = accessedPropertySymbol(
            this.context.checker,
            owner.access,
        );
        if (!member || (member.flags & ts.SymbolFlags.Optional) !== 0)
            return false;
        return !isNullable(this.context.checker.getTypeOfSymbol(member));
    }

    public compileOptionalStoredCall(
        call: ts.CallExpression,
        callable: string,
        functionType: DataType<"function">,
        receiver?: string,
        argumentOffset: number | "apply" = 0,
    ): Value {
        // A called helper can clear the slot without invalidating TypeScript's
        // property narrowing. Optional invocation still observes that absence.
        const returned = functionType.result;
        const resultType = returned
            ? this.context.dataTypes.nullableType(returned)
            : undefined;
        const resultCpp = resultType
            ? this.context.dataTypes.cppType(resultType)
            : "void";
        const missing = resultType ? "return {};" : "return;";
        const callback =
            this.context.allocateTemporaryCppName("optional_callback");
        // A result that may itself be absent (`number | null`) is undefined
        // only where the call did not run (`Value.slotFoundCpp`).
        const signatures = callSignatures(
            this.context.checker,
            this.context.checker.getTypeAtLocation(call.expression),
            "present",
        );
        const signature =
            signatures.length === 1
                ? signatures[0]
                : this.context.checker.getResolvedSignature(call);
        const returnAbsence = signature
            ? nullability(
                  this.context.checker.getReturnTypeOfSignature(signature),
              )
            : undefined;
        const called =
            returnAbsence?.null &&
            !returnAbsence.undefined &&
            (returned?.kind === "optional" ||
                (returned?.kind === "struct" &&
                    this.context.dataTypes.isReferenceStruct(returned.name)))
                ? this.context.allocateTemporaryCppName("optional_called")
                : undefined;
        if (called)
            this.context.emit({
                kind: "declaration",
                type: "bool",
                name: called,
                initializer: "false",
                attributes: "[[maybe_unused]] ",
            });
        const lines = this.context.captureEmittedLines(() => {
            if (receiver) this.context.emit(`if (!(${receiver})) ${missing}`);
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: callback,
                initializer: `bbl::js::snapshot_callback(${callable})`,
            });
            if (
                call.questionDotToken ||
                (argumentOffset !== 0 &&
                    namedMember(this.context.checker, call.expression)?.access
                        .questionDotToken)
            )
                this.context.emit(`if (!${callback}) ${missing}`);
            if (called) this.context.emit(`${called} = true;`);
            this.context.enterRuntimeControlFlow();
            try {
                const args = this.compileFunctionArguments(
                    call,
                    functionType,
                    "Stored function",
                    argumentOffset,
                );
                const invocation = `${callback}(${args.join(", ")})`;
                this.context.emit(
                    resultType
                        ? `return ${resultCpp}(${invocation});`
                        : `${invocation};`,
                );
            } finally {
                this.context.leaveRuntimeControlFlow();
            }
        });
        const cpp = `([&]() -> ${resultCpp} {\n${lines.join("\n")}\n}())`;
        return resultType
            ? {
                  ...this.storedCallResult(cpp, resultType),
                  preserveUncheckedLookup: true,
                  ...(called ? { slotFoundCpp: called } : {}),
              }
            : { kind: "void", cpp };
    }

    /**
     * A module `const` initialized with a literal Map/Set constructor is a
     * value even though it has no runtime local binding. Keep it lazy at the
     * use site, just like other module constants, so unused containers do not
     * enter the generated program.
     */
    public compileStaticContainer(
        expression: ts.Identifier,
    ): Value | undefined {
        const resolved = this.context.resolveStaticExpression(expression);
        if (!ts.isNewExpression(resolved)) {
            return undefined;
        }
        const value = this.compileMapOrSetNew(resolved);
        if (!value) {
            return undefined;
        }
        return {
            ...value,
            cpp: `(${value.cpp})`,
        };
    }

    /**
     * Lazily materializes a module map populated by a top-level for-of over
     * a constant array. This is the AOT form of the common index-building
     * pattern `for (const value of VALUES) index.set(value.key, value)`.
     */
    public compileModuleMapGet(
        call: ts.CallExpression,
        owner: ts.Identifier,
    ): Value | undefined {
        if (this.context.bindings.lookupOptional(owner)) {
            return undefined;
        }
        const ownerSymbol = resolvedSymbol(this.context.checker, owner);
        const declaration = ownerSymbol?.valueDeclaration;
        if (
            !declaration ||
            !ts.isVariableDeclaration(declaration) ||
            !declaration.initializer ||
            !ts.isNewExpression(declaration.initializer) ||
            this.context.libraryGlobal(declaration.initializer.expression) !==
                "Map"
        ) {
            return undefined;
        }
        const mapType = this.dataTypeAt(owner);
        if (mapType?.kind !== "map") {
            return undefined;
        }
        const sourceFile = declaration.getSourceFile();
        let iterable: ts.Expression | undefined;
        let keyField: string | undefined;
        for (const statement of sourceFile.statements) {
            if (
                !ts.isForOfStatement(statement) ||
                !ts.isVariableDeclarationList(statement.initializer) ||
                statement.initializer.declarations.length !== 1
            ) {
                continue;
            }
            const loopDeclaration = statement.initializer.declarations[0]!;
            if (!ts.isIdentifier(loopDeclaration.name)) {
                continue;
            }
            const loopSymbol = declaredSymbol(
                this.context.checker,
                loopDeclaration.name,
            );
            let matchedField: string | undefined;
            someAnalysisNode(statement.statement, (node) => {
                if (!ts.isCallExpression(node)) return false;
                const target = namedMember(
                    this.context.checker,
                    node.expression,
                );
                if (
                    target?.name !== "set" ||
                    !ts.isIdentifier(target.expression) ||
                    declaredSymbol(this.context.checker, target.expression) !==
                        ownerSymbol ||
                    node.arguments.length !== 2
                ) {
                    return false;
                }
                const key = this.context.unwrap(argumentAt(node, 0));
                const value = this.context.unwrap(argumentAt(node, 1));
                if (
                    ts.isPropertyAccessExpression(key) &&
                    ts.isIdentifier(key.expression) &&
                    declaredSymbol(this.context.checker, key.expression) ===
                        loopSymbol &&
                    ts.isIdentifier(value) &&
                    declaredSymbol(this.context.checker, value) === loopSymbol
                ) {
                    matchedField = key.name.text;
                    return true;
                }
                return "skip";
            });
            if (matchedField) {
                iterable = statement.expression;
                keyField = matchedField;
                break;
            }
        }
        if (!iterable || !keyField || call.arguments.length !== 1) {
            return undefined;
        }
        if (mapType.value.kind !== "struct") {
            return undefined;
        }
        const field = this.context.dataTypes.structField(
            mapType.value.name,
            keyField,
            call,
        );
        if (!dataTypesEqual(field.type, mapType.key)) {
            return undefined;
        }
        const resolvedIterable = this.context.resolveStaticExpression(iterable);
        if (!ts.isArrayLiteralExpression(resolvedIterable)) {
            return undefined;
        }
        const source =
            this.context.allocateTemporaryCppName("module_map_source");
        const sourceCpp = this.compileForSink(resolvedIterable, {
            kind: "vector",
            element: mapType.value,
        });
        this.context.emit({
            kind: "declaration",
            type: "static thread_local const auto",
            name: source,
            initializer: sourceCpp,
        });
        const key = this.compileForSink(argumentAt(call, 0), mapType.key);
        const resultType = this.dataTypeAt(call) ?? {
            kind: "optional" as const,
            inner: mapType.value,
        };
        const resultCpp = this.context.dataTypes.cppType(resultType);
        const fieldAccess = this.context.dataTypes.isReferenceStruct(
            mapType.value.name,
        )
            ? `item->${field.name}`
            : `item.${field.name}`;
        this.context.reachJsData();
        return {
            kind: "data",
            cpp:
                `([&]() -> ${resultCpp} { ` +
                `for (const auto& item : ${source}) { ` +
                `if (${fieldAccess} == ${key}) return ${resultCpp}{item}; ` +
                `} return ${resultCpp}{}; }())`,
            dataType: resultType,
        };
    }

    /**
     * Recognizes `new Array(n)` and compiles the length, or undefined when
     * the expression is not a global Array construction.
     */
    private newArrayCount(
        expression: ts.NewExpression | ts.CallExpression,
    ): string | undefined {
        if (this.context.libraryGlobal(expression.expression) !== "Array") {
            return undefined;
        }
        if (expression.arguments?.length !== 1) {
            this.context.fail(
                expression,
                "new Array requires exactly one length argument.",
            );
        }
        return this.context.compileNumber(argumentAt(expression, 0), "double");
    }

    public newArrayInfo(
        expression: ts.NewExpression | ts.CallExpression,
        filledElement?: DataType,
    ): { count: string; element: DataType } | undefined {
        const count = this.newArrayCount(expression);
        if (count === undefined) {
            return undefined;
        }
        return {
            count,
            element: this.newArrayElementType(expression, filledElement),
        };
    }

    private newArrayElementType(
        expression: ts.NewExpression | ts.CallExpression,
        filledElement?: DataType,
    ): DataType {
        const type = this.context.checker.getTypeAtLocation(expression);
        const mapped = this.context.dataTypes.fromTsType(type, expression);
        if (mapped?.kind === "vector") {
            return mapped.element;
        }
        // `new Array(n)` types as any[]: the declaration it initializes,
        // directly or through `.fill(...)`, names the element.
        const filled =
            ts.isPropertyAccessExpression(expression.parent) &&
            expression.parent.expression === expression &&
            expression.parent.name.text === "fill" &&
            ts.isCallExpression(expression.parent.parent)
                ? expression.parent.parent
                : expression;
        const contextual = this.context.checker.getContextualType(filled);
        const declared = contextual
            ? this.context.dataTypes.fromTsType(contextual, filled)
            : undefined;
        if (declared?.kind === "vector") return declared.element;
        if (filledElement) return filledElement;
        this.context.fail(
            expression,
            "new Array requires a data element type (annotate the receiving declaration).",
        );
    }

    /**
     * Compiles `new Array<T>(n)` without a fill chain: elements
     * zero-initialize (recorded as a fidelity adaptation).
     */
    public compileNewArray(
        expression: ts.NewExpression | ts.CallExpression,
    ): Value | undefined {
        const created = this.newArrayInfo(expression);
        if (!created) {
            return undefined;
        }
        if (created.element.kind === "platform-event") {
            this.context.fail(
                expression,
                "A sized Array cannot create default DOM event values; platform events exist only inside their active callback.",
            );
        }
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: `bbl::js::Array<${this.context.dataTypes.cppType(created.element)}>(static_cast<std::size_t>(${created.count}))`,
            dataType: {
                kind: "vector",
                element: created.element,
            },
        };
    }

    /**
     * Compiles supported constructor expressions: `new Array`,
     * `new Float64Array`, `new Float32Array`, `new Uint8Array`, `new Uint16Array`, `new Int16Array`, `new Uint32Array`, and `new Int32Array` (sized, from a numeric
     * array literal, or from a number[] value).
     */
    public compileNewExpression(
        expression: ts.NewExpression,
    ): Value | undefined {
        return (
            compileDateNew(this, expression) ??
            compileTextCodecNew(this, expression) ??
            compileWeakRefNew(this, expression) ??
            this.compileNewArray(expression) ??
            this.compileTypedArrayNew(expression) ??
            compileBigIntArrayNew(this, expression) ??
            this.compileArrayBufferNew(expression) ??
            this.compileDataViewNew(expression) ??
            this.compileMapOrSetNew(expression)
        );
    }

    /**
     * `new ArrayBuffer(byteLength)`: zero-filled shared bytes. A
     * `SharedArrayBuffer` is the same storage branded shared
     * (`ArrayBuffer::shared_bytes`), which `instanceof` and cloning read.
     */
    private compileArrayBufferNew(
        expression: ts.NewExpression,
    ): Value | undefined {
        const constructor = this.context.libraryGlobal(expression.expression);
        if (
            constructor !== "ArrayBuffer" &&
            constructor !== "SharedArrayBuffer"
        ) {
            return undefined;
        }
        const arguments_ = expression.arguments ?? [];
        if (arguments_.length !== 1) {
            this.context.fail(
                expression,
                `new ${constructor} takes one byte length.`,
            );
        }
        this.context.reachJsData();
        const length = this.context.compileNumber(arguments_[0]!, "double");
        return {
            kind: "data",
            cpp:
                constructor === "ArrayBuffer"
                    ? `bbl::js::ArrayBuffer(std::vector<std::uint8_t>(bbl::js::array_index(${length})))`
                    : `bbl::js::ArrayBuffer::shared_bytes(std::vector<std::uint8_t>(bbl::js::buffer_view_index(${length})))`,
            dataType: { kind: "arraybuffer" },
        };
    }

    public compileMapOrSetNew(
        expression: ts.NewExpression,
        expectedType?: DataType,
    ): Value | undefined {
        requireObservedPromise(this.context, expression);
        const constructor = this.context.libraryGlobal(expression.expression);
        if (
            constructor === undefined ||
            !["Map", "Set", "WeakMap", "WeakSet"].includes(constructor)
        ) {
            return undefined;
        }
        // Weak collections share the Map/Set operation family; key storage selects ownership.
        const constructedKind = constructor.endsWith("Map") ? "map" : "set";
        const weakSet =
            constructor === "WeakSet" ? { weak: true as const } : {};
        const direct = this.dataTypeAt(expression);
        const contextualType =
            this.context.checker.getContextualType(expression);
        const contextual = contextualType
            ? this.context.dataTypes.fromTsType(contextualType, expression)
            : undefined;
        const arguments_ = expression.arguments ?? [];
        // Type arguments naming `unknown` (`Map<number, Record<string,
        // unknown>>`) hold parsed documents in dynamic storage.
        const documents = (): DataType | undefined => {
            const type = this.context.checker.getTypeAtLocation(expression);
            if (!isTypeReference(type)) return undefined;
            const types = this.context.dataTypes;
            const checkedArguments =
                this.context.checker.getTypeArguments(type);
            const [first, second] = checkedArguments.map((argument) =>
                types.withDynamicJsonTypes(
                    true,
                    () =>
                        types.dynamicJsonType(argument) ??
                        // `new Map()` without type arguments holds
                        // whatever is stored, as documents.
                        ((argument.flags & ts.TypeFlags.Any) !== 0
                            ? { kind: "json" as const }
                            : types.fromTsType(argument, expression)),
                ),
            );
            if (
                !first ||
                (constructedKind === "map") !== (second !== undefined)
            )
                return undefined;
            return second
                ? {
                      kind: "map",
                      key: types.collectionKeyStorage(
                          types.markStoredObjectReferences(first),
                          checkedArguments[0],
                      ),
                      value: types.markStoredObjectReferences(second),
                  }
                : {
                      kind: "set",
                      ...weakSet,
                      element: types.collectionKeyStorage(
                          types.markStoredObjectReferences(first),
                          checkedArguments[0],
                      ),
                  };
        };
        const declared =
            expectedType?.kind === "map" || expectedType?.kind === "set"
                ? expectedType
                : contextual?.kind === "map" || contextual?.kind === "set"
                  ? contextual
                  : direct?.kind === "map" || direct?.kind === "set"
                    ? direct
                    : [documents()].find(
                          (type): type is DataType<"map" | "set"> =>
                              type?.kind === "map" || type?.kind === "set",
                      );
        // A Set copying a native collection whose element type the checker
        // widened (an `Array.isArray` guard leaves `any[]`) takes the
        // element type of the collection it copies.
        const copiedNode =
            !declared &&
            constructedKind === "set" &&
            arguments_.length === 1 &&
            !ts.isArrayLiteralExpression(this.context.unwrap(arguments_[0]!))
                ? this.context.unwrap(arguments_[0]!)
                : undefined;
        const copiedValue = copiedNode && this.context.compileValue(copiedNode);
        const copied =
            copiedNode && copiedValue?.kind === "tuple"
                ? (this.materializeKnownTuple(copiedNode, copiedValue) ??
                  copiedValue)
                : copiedValue;
        const copiedType = copied?.dataType;
        const dataType: DataType<"map" | "set"> | undefined =
            declared ??
            (copiedType?.kind === "vector" ||
            copiedType?.kind === "span" ||
            copiedType?.kind === "set"
                ? {
                      kind: "set",
                      ...weakSet,
                      element: this.context.dataTypes.collectionKeyStorage(
                          copiedType.element,
                      ),
                  }
                : // A parsed array the checker widened to `any[]` keeps its
                  // elements as documents.
                  copiedType?.kind === "json"
                  ? { kind: "set", ...weakSet, element: copiedType }
                  : undefined);
        if (!dataType) {
            this.context.fail(
                expression,
                `new ${constructor} requires concrete data type arguments or a contextual container type: ${this.context.dataTypes.unrepresentedPart(this.context.checker.getTypeAtLocation(expression), expression)}.`,
            );
        }
        if (dataType.kind !== constructedKind) {
            this.context.fail(
                expression,
                `Constructor ${constructor} does not match its ${dataType.kind} data type.`,
            );
        }
        this.context.reachJsData();
        const cppType = this.context.dataTypes.cppType(dataType);
        if (arguments_.length === 1) {
            const argument = arguments_[0]!;
            if (
                presentMembers(this.context.checker.getTypeAtLocation(argument))
                    .length === 0
            ) {
                const value = this.context.compileValue(argument);
                if (!isAbsentValue(value))
                    this.context.fail(
                        argument,
                        "An absent collection initializer requires a represented null or undefined value.",
                    );
                this.context.emitDiscardedValue(value);
                return { kind: "data", cpp: `${cppType}{}`, dataType };
            }
        }
        if (dataType.kind === "map") {
            if (dataType.weak && arguments_.length !== 0)
                this.context.fail(
                    expression,
                    "Erased-key WeakMap construction requires an empty initializer.",
                );
            if (arguments_.length !== 0) {
                return compileMapInitializer(this, expression, dataType);
            }
            return {
                kind: "data",
                cpp: `${cppType}{}`,
                dataType,
                recordProperties: {},
            };
        }
        if (arguments_.length === 0) {
            return { kind: "data", cpp: `${cppType}{}`, dataType };
        }
        if (arguments_.length !== 1) {
            this.context.fail(
                expression,
                "new Set expects zero or one iterable argument.",
            );
        }
        const iterable = this.context.unwrap(arguments_[0]!);
        if (ts.isArrayLiteralExpression(iterable)) {
            const values = this.compileVectorSink(iterable, {
                kind: "vector",
                element: dataType.element,
            });
            return {
                kind: "data",
                cpp: `${cppType}(${values})`,
                dataType,
            };
        }
        const source = copied ?? this.context.compileValue(iterable);
        return compileCollectionIterable(this, source, dataType, (source) => {
            const iterated = this.iteratedElements(source);
            // The constructor copies the elements into a new collection, even
            // when the source is a Set. A borrowed view is read, never retained.
            // The constructor reads each element once and keeps none of the
            // source, so an element conversion copies nothing JavaScript shares.
            const values =
                iterated &&
                "range" in iterated &&
                dataTypesEqual(iterated.element, dataType.element)
                    ? `bbl::js::array_from_iterable<${this.context.dataTypes.cppType(dataType.element)}>(${iterated.range.cpp})`
                    : isJsonValue(source) && dataType.element.kind !== "json"
                      ? this.documentElementsCopy(
                            source,
                            dataType.element,
                            iterable,
                        )
                      : this.compileKnownValueForSink(
                            {
                                ...(iterated && "range" in iterated
                                    ? iterated.range
                                    : source),
                                unaliased: source.unaliased ?? "object",
                            },
                            {
                                kind: "vector",
                                element: dataType.element,
                            },
                            iterable,
                        );
            return {
                kind: "data",
                cpp: `${cppType}(${values})`,
                dataType,
            };
        });
    }

    /**
     * The typed-array class a `new` or static-factory callee names: the
     * global itself, or a value that is a typed array's `constructor` --
     * a binding holding one, or the read itself (`new arr.constructor(n)`).
     */
    private typedArrayClass(callee: ts.Expression): string | undefined {
        const name = this.context.libraryGlobal(callee);
        if (name !== undefined)
            return TYPED_ARRAY_KINDS.has(name) ? name : undefined;
        const unwrapped = this.context.unwrap(callee);
        const value = ts.isIdentifier(unwrapped)
            ? this.context.bindings.lookupOptional(unwrapped)
            : ts.isPropertyAccessExpression(unwrapped) &&
                unwrapped.name.text === "constructor"
              ? this.context.compileValue(unwrapped)
              : undefined;
        return value?.kind === "typed-array-constructor" &&
            value.typedArrayConstructor
            ? typedArrayConstructorName(value.typedArrayConstructor)
            : undefined;
    }

    public compileTypedArrayNew(
        expression: ts.NewExpression,
    ): Value | undefined {
        const name = this.typedArrayClass(expression.expression);
        const kind =
            name === undefined ? undefined : TYPED_ARRAY_KINDS.get(name);
        if (!kind) {
            return undefined;
        }
        const dataType: DataType = { kind };
        const prefix = typedArrayStem(kind);
        this.context.reachJsData();
        const argument = expression.arguments?.[0];
        if (!argument) {
            return {
                kind: "data",
                cpp: `${this.context.dataTypes.cppType(dataType)}{}`,
                dataType,
            };
        }
        const unwrapped = unwrapExpression(argument);
        if (name === "Uint8Array") {
            const member = (node: ts.Node) =>
                namedMember(this.context.checker, node);
            const slice = ts.isCallExpression(unwrapped)
                ? member(unwrapped.expression)
                : undefined;
            const buffer =
                slice?.name === "slice" ? member(slice.expression) : undefined;
            const data =
                buffer?.name === "buffer"
                    ? member(buffer.expression)
                    : undefined;
            if (data?.name === "data" && ts.isIdentifier(data.expression)) {
                const imageData = this.context.bindings.lookupOptional(
                    data.expression,
                );
                const pixels = imageData?.recordProperties?.data;
                if (
                    pixels?.kind === "data" &&
                    pixels.dataType?.kind === "u8array"
                ) {
                    return {
                        kind: "data",
                        cpp: `bbl::js::U8Array(${pixels.cpp}.buffer())`,
                        dataType,
                    };
                }
            }
        }
        const sourceType = this.context.dataTypes.fromTsType(
            this.context.checker.getTypeAtLocation(unwrapped),
            unwrapped,
        );
        // Generic typed-array parameters expose ArrayBufferLike in lib.d.ts,
        // while a reached native array carries only an ordinary ArrayBuffer.
        // Resolve that value before selecting the overload. A non-buffer
        // probe must discard emissions so length/sequence arguments run once.
        const source = this.context.probeEmission(() => {
            const read =
                (ts.isAwaitExpression(unwrapped)
                    ? this.context.compileValue(unwrapped)
                    : this.compileDataPath(unwrapped, "read")) ??
                (sourceType?.kind === "arraybuffer"
                    ? this.context.compileValue(unwrapped)
                    : undefined);
            // A buffer-source union or an optional buffer the checker
            // narrowed to its ArrayBuffer.
            const value =
                read?.dataType?.kind === "union" ||
                read?.dataType?.kind === "optional"
                    ? this.narrowOptional(read, unwrapped)
                    : read;
            return value?.dataType?.kind === "arraybuffer" ? value : undefined;
        });
        if (source) {
            const arguments_ = expression.arguments ?? [];
            if (arguments_.length > 3) {
                this.context.fail(
                    expression,
                    `new ${name} over an ArrayBuffer expects an optional byte offset and length.`,
                );
            }
            // Constructor arguments evaluate left-to-right, including an
            // owner or numeric expression that changes another binding.
            const buffer = this.context.bindings.pinValueToTemporary(
                source,
                "view_buffer",
                unwrapped,
            ).cpp;
            const numericArgument = (
                argument: ts.Expression,
                value = this.context.compileNumber(argument, "double"),
            ): string => {
                const temporary =
                    this.context.allocateTemporaryCppName("view_index");
                this.context.emit({
                    kind: "declaration",
                    type: "const double",
                    name: temporary,
                    initializer: value,
                });
                return name === "Uint8Array"
                    ? `bbl::js::buffer_view_index(${temporary})`
                    : temporary;
            };
            // ToIndex reads an absent byte offset (undefined, or null as
            // ToNumber 0) as zero.
            const offsetArgument = (argument: ts.Expression): string =>
                numericArgument(
                    argument,
                    this.compileDefaultedNumberArgument(argument, 0),
                );
            const offset = arguments_[1]
                ? `, ${offsetArgument(arguments_[1])}`
                : "";
            const length = arguments_[2]
                ? `, ${numericArgument(arguments_[2])}`
                : "";
            // Construction owns a view now, even when a static tuple or
            // record retains its final element as a delayed expression.
            // Capturing that view also retains its backing buffer without
            // exposing the constructor's temporary arguments to a closure.
            return this.context.bindings.pinValueToTemporary(
                {
                    kind: "data",
                    cpp: `${this.context.dataTypes.cppType(dataType)}(${buffer}${offset}${length})`,
                    dataType,
                },
                "typed_view",
                expression,
            );
        }
        if ((expression.arguments?.length ?? 0) > 1) {
            this.context.fail(
                expression,
                `new ${name} supports at most one argument unless it views an ArrayBuffer.`,
            );
        }
        const converted = this.context.probeEmission(() =>
            this.typedArrayFromSource(kind, unwrapped),
        );
        if (converted !== undefined) {
            return { kind: "data", cpp: converted, dataType };
        }
        // An object argument is a sequence, never the length overload.
        if (
            valueKindOf(this.context.checker.getTypeAtLocation(unwrapped)) ===
            "object"
        )
            this.context.fail(
                argument,
                `new ${name} expects a length or a numeric sequence: a typed array, a number array or a numeric tuple.`,
            );
        return {
            kind: "data",
            cpp: `bbl::js::${prefix}_array_sized(${this.context.compileNumber(argument, "double")})`,
            dataType,
        };
    }

    /** A call's first argument as a typed-array source, under any `!` it wrote. */
    private typedArrayFromArgument(
        kind: TypedArrayKind,
        call: ts.CallExpression,
        keepKind = false,
    ): string | undefined {
        const argument = argumentAt(call, 0);
        return this.typedArrayFromSource(
            kind,
            this.context.unwrap(argument),
            keepKind,
            hasNonNullAssertion(argument),
        );
    }

    /**
     * One numeric sequence converted into a typed array of `kind`, or
     * undefined where the expression is not a sequence at all -- which is
     * how the constructor tells a source from a length.
     *
     * Every conversion the spec performs when a typed array is BUILT from
     * a sequence is the conversion it performs when one is FILLED from the
     * same sequence, so this is the one rule and `compileTypedArraySet`
     * reads it too. `${prefix}_array_from` carries the target's own store
     * for each element, which is what a differing source kind, an ordinary
     * array and a plain-data tuple all pass through.
     *
     * `keepKind` is where the two callers part: a constructor must produce
     * a NEW array even from a source of its own kind, so it converts
     * unconditionally, while `set` copies such a source straight into the
     * target and says so here.
     */
    private typedArrayFromSource(
        kind: TypedArrayKind,
        unwrapped: ts.Expression,
        keepKind = false,
        assertedNonNull = false,
    ): string | undefined {
        const prefix = typedArrayStem(kind);
        if (ts.isArrayLiteralExpression(unwrapped)) {
            return this.typedArrayFromNumbers(
                kind,
                unwrapped.elements,
                unwrapped,
            );
        }
        const source =
            (ts.isAwaitExpression(unwrapped)
                ? this.context.compileValue(unwrapped)
                : this.compileDataPath(unwrapped, "read")) ??
            (ts.isCallExpression(unwrapped)
                ? this.context.compileValue(unwrapped)
                : undefined);
        // Any other expression whose type is not a number is a sequence or
        // nothing (`a ?? b`, a conditional, a constructed view); a number is
        // the constructor's length.
        const compiled =
            source ??
            (ts.isIdentifier(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped) ||
            valueKindOf(this.context.checker.getTypeAtLocation(unwrapped)) !==
                "number"
                ? this.context.compileValue(unwrapped)
                : undefined);
        // A guarded optional or union reads as the member the checker
        // narrowed it to, under any assertion the source wrote.
        const staticSource =
            compiled &&
            this.narrowOptional(compiled, unwrapped, assertedNonNull);
        if (staticSource?.kind === "camera-world-matrix") {
            const engine = this.context.requireEngine(staticSource, unwrapped);
            return `bbl::js::${prefix}_array_from(bbl::upstream::camera_world_matrix(${recordAt(`${engine}.cameras`, staticSource.cpp)}))`;
        }
        if (
            keepKind &&
            staticSource?.kind === "data" &&
            staticSource.dataType?.kind === kind
        ) {
            return staticSource.cpp;
        }
        if (
            staticSource?.kind === "tuple" &&
            staticSource.tupleElements?.every(
                (entry) => entry.kind === "number",
            )
        ) {
            const elements = staticSource.tupleElements.map((entry) =>
                this.compileKnownValueForSink(
                    entry,
                    { kind: "number" },
                    unwrapped,
                ),
            );
            const values = staticSource.tupleElements.map(
                (entry) => entry.staticNumber,
            );
            return this.typedArrayFromElements(
                kind,
                elements,
                values.every((value): value is number => value !== undefined)
                    ? values
                    : undefined,
                unwrapped,
            );
        }
        // A parsed document converts as the numeric sequence the source
        // asserts it is, through that assertion's sink.
        if (isJsonValue(staticSource)) {
            const asserted = this.context.dataTypes.fromTsType(
                this.context.checker.getTypeAtLocation(unwrapped),
                unwrapped,
            );
            return asserted && isNumericSequenceType(asserted)
                ? `bbl::js::${prefix}_array_from(${this.compileKnownValueForSink(staticSource, asserted, unwrapped)})`
                : undefined;
        }
        // A single argument that is itself an array is never the length
        // overload, so this precedes the sized fallback in the caller. Every
        // source converts element by element where the kinds differ -- what
        // `%TypedArray%(typedArray)` does, and what `${prefix}_array_from`
        // already applies to a `number[]` -- so one arm serves them all. A
        // runtime tuple joins them because its lanes are doubles too: the
        // three components of a colour a scene computed.
        if (staticSource?.kind !== "data" || !staticSource.dataType)
            return undefined;
        const sourceType = staticSource.dataType;
        if (isNumericSequenceType(sourceType)) {
            return `bbl::js::${prefix}_array_from(${staticSource.cpp})`;
        }
        // Any other range of numbers (a Set in insertion order, a stored
        // iterator) is read as both the constructor and `from` read an
        // iterable (`iteratedElements`).
        const iterated = this.iteratedElements(staticSource);
        if (
            iterated &&
            "range" in iterated &&
            iterated.element.kind === "number"
        )
            return `bbl::js::${prefix}_array_from(bbl::js::array_from_iterable<double>(${iterated.range.cpp}))`;
        // A union of sequences converts the member it holds at run time.
        if (
            sourceType.kind === "union" &&
            sourceType.members.every(isNumericSequenceType)
        ) {
            const member = this.context.allocateTemporaryCppName("source");
            return (
                `std::visit([](const auto& ${member}) { ` +
                `return bbl::js::${prefix}_array_from(${member}); }, ${staticSource.cpp})`
            );
        }
        return undefined;
    }

    /**
     * At or past this many elements a constant typed-array literal is
     * materialized as the namespace-scope `inline const std::array`
     * table `registerConstantArray` already gives runtime-indexed
     * constants, and the use site converts from the shared table. Two
     * things fall out: a literal several sites restate is emitted once,
     * and startup no longer constructs a heap `bbl::js::Array<double>`
     * only to convert it and throw it away. Below the threshold the
     * inline form is unchanged — a vector-sized literal reads best in
     * place.
     */
    private static readonly HOISTED_TYPED_ARRAY_MIN_ELEMENTS = 128;

    /** A typed array of `kind` over number expressions, in source order. */
    private typedArrayFromNumbers(
        kind: TypedArrayKind,
        expressions: readonly ts.Expression[],
        source: ts.Node,
    ): string {
        if (expressions.some(ts.isSpreadElement)) {
            const pin = (value: Value, node: ts.Expression): Value =>
                this.context.bindings.pinValueToTemporary(
                    value,
                    "typed_array_lane",
                    node,
                );
            const lanes = this.spreadLaneValues(
                expressions,
                (element) => pin(this.context.compileValue(element), element),
                "Typed array literal spreads require represented numeric tuples.",
                pin,
            );
            const values = lanes.map(({ value }) => value.staticNumber);
            return this.typedArrayFromElements(
                kind,
                lanes.map(({ value, node }) =>
                    this.compileKnownValueForSink(
                        value,
                        { kind: "number" },
                        node,
                    ),
                ),
                values.every((value): value is number => value !== undefined)
                    ? values
                    : undefined,
                source,
            );
        }
        const elements = expressions.map((element) =>
            this.context.compileNumber(element, "double"),
        );
        // Constant-ness is a structural fact of the elements, not of the
        // emitted text: an element `staticNumberValue` folds is a
        // generation-known double, and one it cannot fold references
        // locals and must keep its expression at the use site.
        const values = expressions.map((element) =>
            staticNumberValue(this.context, element),
        );
        return this.typedArrayFromElements(
            kind,
            elements,
            values.every((value): value is number => value !== undefined)
                ? values
                : undefined,
            source,
        );
    }

    /**
     * The conversion expression for a typed-array constructor over
     * generation-known element text: inline below the hoisting
     * threshold, a shared namespace-scope table at or above it. Runtime
     * identity is untouched either way — every evaluation still
     * constructs its own typed array, exactly as two `new Float32Array`
     * expressions construct two arrays; only the immutable source is shared.
     * The table stores each element already converted into the array's own
     * element type (`typedArrayTable`), so the use site copies it unchanged.
     *
     * `values` are the elements' generation-known numbers, present only
     * when every element is one; an element referencing locals must keep
     * its expression at the use site, so only a fully constant literal
     * hoists.
     */
    private typedArrayFromElements(
        kind: TypedArrayKind,
        elements: readonly string[],
        values: readonly number[] | undefined,
        source: ts.Node,
    ): string {
        const prefix = typedArrayStem(kind);
        if (
            elements.length < DataLowerer.HOISTED_TYPED_ARRAY_MIN_ELEMENTS ||
            !values
        ) {
            return `bbl::js::${prefix}_array_from(bbl::js::Array<double>{${elements.join(", ")}})`;
        }
        // A value with no literal in the element type keeps the double
        // table the runtime store converts.
        const table = typedArrayTable(kind, values, elements) ?? {
            elementCppType: kind === "f32array" ? "float" : "double",
            elements:
                kind === "f32array"
                    ? elements.map((element) =>
                          typedArrayStoreExpression(kind, element),
                      )
                    : [...elements],
        };
        const reference = this.context.dataTypes.registerSharedConstantArray(
            `${prefix}_values`,
            table.elementCppType,
            table.elements,
            false,
            source,
        );
        return `bbl::js::${prefix}_array_from(${reference})`;
    }

    /**
     * A namespace-scope table of string pairs, emitted once per distinct
     * content and named here. Its entries are immutable literals, so any
     * realm reads it without owning a JS object on another thread.
     */
    public stringPairTable(
        preferredName: string,
        pairs: readonly (readonly [string, string])[],
        source: ts.Node,
    ): string {
        const entryType = "std::pair<std::string_view, std::string_view>";
        return this.context.dataTypes.registerSharedConstantArray(
            preferredName,
            entryType,
            pairs.map(
                ([first, second]) =>
                    `${entryType}{${this.context.cppString(first)}, ${this.context.cppString(second)}}`,
            ),
            false,
            source,
        );
    }

    private compileDataViewNew(
        expression: ts.NewExpression,
    ): Value | undefined {
        if (this.context.libraryGlobal(expression.expression) !== "DataView") {
            return undefined;
        }
        const arguments_ = expression.arguments ?? [];
        if (arguments_.length < 1 || arguments_.length > 3) {
            this.context.fail(
                expression,
                "new DataView expects an ArrayBuffer and up to two offsets.",
            );
        }
        const buffer = this.compileForSink(arguments_[0]!, {
            kind: "arraybuffer",
        });
        const offset = arguments_[1]
            ? `bbl::js::array_index(${this.context.compileNumber(arguments_[1], "double")})`
            : "0u";
        const length = arguments_[2]
            ? `, bbl::js::array_index(${this.context.compileNumber(arguments_[2], "double")})`
            : "";
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: `bbl::js::DataView(${buffer}, ${offset}${length})`,
            dataType: { kind: "dataview" },
        };
    }

    /**
     * Compiles an expression against a known data sink type, producing a C++
     * expression string.
     */
    /**
     * Lowers selected branch preparation after the caller evaluates the
     * condition once; `branchSink` stores an unprepared branch.
     */
    public compileConditionalForSink(
        unwrapped: ts.ConditionalExpression,
        dataType: DataType,
        condition: string,
        prepared?: Record<
            "whenTrue" | "whenFalse",
            { value: Value; lines: string[] }
        >,
        branchSink: (branch: ts.Expression) => string = (branch) =>
            this.compileForSink(branch, dataType),
    ): string {
        if (dataType.kind === "optional") {
            // The selected value is wrapped in `bbl::js::Nullable`
            // below, which is the data runtime's own type.
            this.context.reachJsData();
        }
        const compileBranch = (
            branch: ts.Expression,
            preparation?: { value: Value; lines: string[] },
        ): { cpp: string; lines: string[] } => {
            const { value: compiled, lines } = this.compileArm(() =>
                preparation
                    ? this.compileKnownValueForSink(
                          preparation.value,
                          dataType,
                          branch,
                      )
                    : branchSink(branch),
            );
            return {
                cpp:
                    dataType.kind === "optional"
                        ? `${this.context.dataTypes.cppType(dataType)}{${compiled}}`
                        : compiled,
                lines: [...(preparation?.lines ?? []), ...lines],
            };
        };
        if (knownCondition(condition) !== undefined) {
            const selected = compileBranch(
                knownCondition(condition) === true
                    ? unwrapped.whenTrue
                    : unwrapped.whenFalse,
                knownCondition(condition) === true
                    ? prepared?.whenTrue
                    : prepared?.whenFalse,
            );
            for (const line of selected.lines) {
                this.context.emit(line);
            }
            return selected.cpp;
        }
        const whenTrue = compileBranch(unwrapped.whenTrue, prepared?.whenTrue);
        const whenFalse = compileBranch(
            unwrapped.whenFalse,
            prepared?.whenFalse,
        );
        if (whenTrue.lines.length === 0 && whenFalse.lines.length === 0) {
            return (
                `(${condition}` + ` ? ${whenTrue.cpp}` + ` : ${whenFalse.cpp})`
            );
        }
        const returnType = this.context.dataTypes.cppType(dataType);
        if (
            this.context.options.workers &&
            [unwrapped.whenTrue, unwrapped.whenFalse].some((branch) =>
                containsSuspension(branch),
            )
        ) {
            // Await belongs to the enclosing coroutine, never a synchronous
            // branch IIFE. Keep preparation lazy in ordinary statement arms.
            const result =
                this.context.allocateTemporaryCppName("conditional_result");
            this.context.emit({
                kind: "declaration",
                type: returnType,
                name: result,
                initializer: "",
                initialization: "default",
            });
            this.context.registerNativeBinding(result);
            this.context.emit({ kind: "open", code: `if (${condition}) {` });
            for (const line of whenTrue.lines) this.context.emit(`    ${line}`);
            this.context.emit({
                kind: "expression",
                code: `    ${result} = ${whenTrue.cpp};`,
            });
            this.context.emit({ kind: "branch", code: "} else {" });
            for (const line of whenFalse.lines)
                this.context.emit(`    ${line}`);
            this.context.emit({
                kind: "expression",
                code: `    ${result} = ${whenFalse.cpp};`,
            });
            this.context.emit({ kind: "close", code: "}" });
            return result;
        }
        const indented = (lines: string[]): string =>
            lines.map((line) => `        ${line}`).join("\n");
        const trueLines = indented(whenTrue.lines);
        const falseLines = indented(whenFalse.lines);
        return (
            `([&]() -> ${returnType} {\n` +
            `    if (${condition}) {\n` +
            (trueLines ? `${trueLines}\n` : "") +
            `        return ${whenTrue.cpp};\n` +
            `    }\n` +
            (falseLines ? `${falseLines}\n` : "") +
            `    return ${whenFalse.cpp};\n` +
            `}())`
        );
    }

    /**
     * The right side an assignment sink lowers, whether it constructed an
     * array, and the struct local it stores (`requireStoredStructSource`).
     * @unjournaled Active sink proof, restored by compileAssignmentSink finally.
     */
    private assignmentSink:
        | {
              expression: ts.Expression;
              constructed: boolean;
              structLocal: ts.Identifier | undefined;
          }
        | undefined;

    /** An actual allocating vector sink reports its own result, not its elements. */
    public noteConstructedArray(node: ts.Node): void {
        if (
            this.assignmentSink?.expression === node &&
            this.convertedExpression(node) === node
        )
            writable(this.assignmentSink).constructed = true;
    }

    /**
     * The value a struct sink lowered a struct local's whole right side to
     * (`structSinkLowersWhole`), classified for the local's storage once,
     * as the value it stores (`requireStructSourceStorage`).
     */
    public requireStoredStructSource(node: ts.Expression, value: Value): void {
        const assignment = this.assignmentSink;
        if (assignment?.structLocal && assignment.expression === node)
            this.requireStructSourceStorage(
                assignment.structLocal,
                node,
                value,
            );
    }

    /**
     * A struct local cannot store a JSON value or a native object of its
     * type in place: either gives the binding dynamic storage.
     */
    private requireStructSourceStorage(
        local: ts.Identifier,
        right: ts.Expression,
        incoming: Value | undefined,
    ): void {
        if (isJsonValue(incoming))
            requireDynamicBindingStorage(this.context.checker, local);
        const actual = presentDataType(incoming?.dataType);
        if (!isOpaqueReference(actual)) return;
        const nativeType = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(right),
        );
        const represented = this.context.dataTypes.fromTsType(
            nativeType,
            right,
        );
        if (represented && actual && dataTypesEqual(represented, actual))
            requireDynamicBindingStorage(this.context.checker, local, {
                nativeType,
                node: right,
            });
    }

    private compileAssignmentSink(
        expression: ts.Expression,
        dataType: DataType,
        structLocal?: ts.Identifier,
    ): { cpp: string; constructedArray: boolean } {
        const previous = this.assignmentSink;
        const assignment = {
            expression: this.context.unwrap(expression),
            constructed: false,
            structLocal,
        };
        this.assignmentSink = assignment;
        try {
            const cpp = this.compileForSink(expression, dataType);
            return { cpp, constructedArray: assignment.constructed };
        } finally {
            this.assignmentSink = previous;
        }
    }

    public compileForSink(
        expression: ts.Expression,
        dataType: DataType,
    ): string {
        requireObservedPromise(this.context, expression);
        if (this.context.dataTypes.carriesFunction(dataType)) {
            const source = this.dataTypeAt(expression);
            if (source)
                this.connectFunctionStorage(source, dataType, expression);
        }
        const assigned =
            this.assignedRights.size === 0
                ? undefined
                : this.assigned(
                      expression,
                      () => this.compileForSink(expression, dataType),
                      (cpp) => this.bindAssigned(cpp, dataType),
                      (value) =>
                          this.compileKnownValueForSink(
                              value,
                              dataType,
                              expression,
                          ),
                  );
        if (assigned !== undefined) return assigned;
        if (ts.isAwaitExpression(this.context.unwrapValue(expression)))
            return this.compileKnownValueForSink(
                this.context.compileValue(expression),
                dataType,
                expression,
            );
        const unwrapped = this.context.unwrap(expression);
        // `(a, b)`: the left side runs for its effects and the right side
        // is the value this sink stores (as `compileValue` reads it).
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.CommaToken
        ) {
            this.context.emitExpressionAsStatement(unwrapped.left);
            return this.compileForSink(unwrapped.right, dataType);
        }
        // `a.x = b.x = null`: the inner assignment's value
        // (compileAssignmentValue), converted for this sink.
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.EqualsToken
        )
            return this.compileKnownValueForSink(
                this.context.compileValue(unwrapped),
                dataType,
                unwrapped,
            );
        if (ts.isBinaryExpression(unwrapped)) {
            if (
                dataType.kind === "tagged" &&
                (unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandAmpersandToken ||
                    unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken)
            )
                return this.compileLogicalSelection(
                    unwrapped,
                    dataType,
                    "logical_tagged",
                    (left) => {
                        const sourceType =
                            this.context.checker.getTypeAtLocation(
                                unwrapped.left,
                            );
                        if (
                            unwrapped.operatorToken.kind ===
                                ts.SyntaxKind.AmpersandAmpersandToken &&
                            presentValuesTruthy(
                                this.context.checker,
                                sourceType,
                            )
                        ) {
                            const absence = absenceKind(
                                this.context.checker,
                                left,
                                unwrapped.left,
                            );
                            if (absence === "either" && !isJsonValue(left))
                                refuseEitherAbsence(
                                    this.context,
                                    unwrapped.left,
                                    left,
                                    "A logical result requires storage telling null from undefined.",
                                );
                            const defined = isJsonValue(left)
                                ? `!${left.cpp}.is_undefined()`
                                : typeof absence === "object"
                                  ? absence.slotFoundCpp
                                  : String(absence === "null");
                            return `${this.context.dataTypes.cppType(dataType)}{${this.context.dataTypes.absentValue(dataType.inner)}, ${defined}}`;
                        }
                        return this.compileKnownValueForSink(
                            left,
                            dataType,
                            unwrapped.left,
                        );
                    },
                );
            const logical = this.compileRecordLogicalValue(unwrapped, dataType);
            if (logical)
                return this.compileKnownValueForSink(
                    logical,
                    dataType,
                    unwrapped,
                );
        }
        if (
            dataType.kind === "optional" &&
            ["boolean", "number", "string", "enum"].includes(
                dataType.inner.kind,
            ) &&
            ts.isBinaryExpression(unwrapped)
        ) {
            const logical = this.compileOptionalScalarLogicalValue(unwrapped);
            if (logical)
                return this.compileKnownValueForSink(
                    logical,
                    dataType,
                    unwrapped,
                );
        }
        const nullableLogicalSink =
            dataType.kind === "optional" ||
            (dataType.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(dataType.name));
        if (
            nullableLogicalSink &&
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
            isNullishLiteral(this.context.checker, unwrapped.right)
        ) {
            const left = this.context.unwrap(unwrapped.left);
            if (
                ts.isBinaryExpression(left) &&
                left.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandAmpersandToken
            ) {
                const condition = this.context.conditions.compileCondition(
                    left.left,
                );
                const empty = this.context.dataTypes.absentValue(dataType);
                if (knownCondition(condition) === false) return empty;
                if (knownCondition(condition) === true)
                    return this.compileForSink(left.right, dataType);
                const selected = this.compileArm(() =>
                    this.compileForSink(left.right, dataType),
                );
                return (
                    `(${condition} ? ` +
                    `${this.armExpression(left.right, selected.lines, selected.value, dataType)} : ${empty})`
                );
            }
        }
        // A conditional selects between two values of the sink's own
        // type, so each branch lowers for the same sink and the choice
        // stays where the source wrote it. Booleans keep their condition
        // compiler's surface. Numeric callers
        // use this same sink so branch preparation is guarded consistently.
        if (
            ts.isConditionalExpression(unwrapped) &&
            dataType.kind !== "boolean"
        ) {
            const condition = this.context.conditions.compileCondition(
                unwrapped.condition,
            );
            return this.compileConditionalForSink(
                unwrapped,
                dataType,
                condition,
            );
        }
        // `left ?? right` for a sink is a select the operator already
        // lowers: convert that selected value through the requested sink.
        // Recompiling the expression would repeat its operand effects. One arm here
        // closes the string, enum, boolean and container sinks together,
        // instead of the operator reappearing per scalar compiler; the
        // number sink stays with its own compiler below, which owns the
        // float/double precision casts.
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind ===
                ts.SyntaxKind.QuestionQuestionToken &&
            dataType.kind !== "number" &&
            dataType.kind !== "struct"
        ) {
            const folded = this.context.resolveStaticExpression(unwrapped);
            if (folded !== unwrapped) {
                return this.compileForSink(folded, dataType);
            }
            const selected = this.compileNullishCoalesce(unwrapped, dataType);
            if (selected)
                return this.compileKnownValueForSink(
                    selected,
                    dataType,
                    unwrapped,
                );
        }
        return compileDataExpressionSink(dataType, this, expression, unwrapped);
    }

    /**
     * The member a sink is storing, read out of the value its node
     * evaluates to: the node it converts at, the member's own expression
     * where known, and the array expression an element was read out of.
     *
     * @unjournaled Set for one member conversion and restored by its finally.
     */
    private memberConversion:
        | {
              readonly node: ts.Node;
              readonly expression: ts.Expression | undefined;
              readonly elementOf: ts.Expression | undefined;
              readonly read?: ConvertedMember | undefined;
          }
        | undefined;

    /**
     * Stores `member` as `dataType`: a member read out of the value a sink
     * at `node` converts -- the field `key`, the element at index `key`, or
     * without a key an element of a stored array. Its freshness is its own,
     * never its container's: where the container's syntax names the
     * member's expression (`literalMember`, `mappedElement`) it converts at
     * that expression, and otherwise at no known expression
     * (`convertedExpression`).
     */
    public compileMemberForSink(
        member: Value,
        dataType: DataType,
        node: ts.Node,
        key?: string | number,
    ): string {
        const container = this.convertedExpression(node);
        // An element of a stored array, a tuple's by its slot included, is
        // the expression a `map` callback builds every element with, where
        // there is one.
        const expression =
            container === undefined
                ? undefined
                : key === undefined
                  ? mappedElement(this.context.checker, container)
                  : (literalMember(container, key) ??
                    (typeof key === "number"
                        ? mappedElement(this.context.checker, container)
                        : undefined));
        if (container && !expression && typeof key === "string") {
            const property = this.memberProperty(container, key);
            if (property && member.dataType?.kind === "optional") {
                const absence = nullability(
                    this.context.checker.getTypeOfSymbolAtLocation(
                        property,
                        container,
                    ),
                );
                member = {
                    ...member,
                    ...(member.slotDeclarations || !property.declarations
                        ? {}
                        : { slotDeclarations: property.declarations }),
                    ...(absence.undefined && !absence.null
                        ? {
                              dataType: {
                                  ...member.dataType,
                                  undefinedOnly: true,
                              },
                          }
                        : absence.null &&
                            !absence.undefined &&
                            !member.preserveUncheckedLookup &&
                            member.slotFoundCpp === undefined
                          ? { slotFoundCpp: "true" }
                          : {}),
                };
            }
        }
        return this.compileConvertedMember(
            member,
            dataType,
            expression ?? node,
            expression,
            typeof key === "string" ? undefined : container,
        );
    }

    /**
     * Stores `lane` as `dataType`: one lane of a native value a sink at
     * `node` reads (a key or value of a collection entry pair), which no
     * expression of the source names, so neither its freshness nor its
     * narrowing is the node's.
     */
    public compileLaneForSink(
        lane: Value,
        dataType: DataType,
        node: ts.Node,
    ): string {
        return this.compileConvertedMember(
            this.recordLane(lane, dataType),
            dataType,
            node,
            undefined,
            undefined,
        );
    }

    /**
     * A pair array types both its lanes as one union (`[key, record]` as
     * `(string | Rec)[]`): a lane stored as another record type is the
     * union's one record member, read checked and converted from there.
     */
    private recordLane(lane: Value, target: DataType): Value {
        const type = lane.dataType;
        const union = type?.kind === "optional" ? type.inner : type;
        if (target.kind !== "struct" || union?.kind !== "union") return lane;
        const record = soleRecordMember(union);
        // The slot's own record already selects its member.
        if (!record || record.member.name === target.name) return lane;
        const { index, member } = record;
        if (type?.kind !== "optional")
            return this.projectedNativeValue(
                lane,
                `std::get<${index}>(${lane.cpp})`,
                member,
            );
        // A reference record is nullable storage of its own.
        const nullable: DataType = this.context.dataTypes.isReferenceStruct(
            member.name,
        )
            ? member
            : { kind: "optional", inner: member };
        const held = pinCpp(
            this.context,
            lane.cpp,
            "record_lane",
            "const auto&",
        );
        return this.leafValue(
            `(${optionalPresentCpp(held)} ? ${this.context.dataTypes.presentValue(nullable, `std::get<${index}>(${optionalValueCpp(held)})`)} : ${this.context.dataTypes.absentValue(nullable)})`,
            nullable,
        );
    }

    /**
     * The property `key` of the value `container` evaluates to: of its
     * type, or of the record a callback's signature returns (a `map`
     * element), unless the function holds the member.
     */
    private memberProperty(
        container: ts.Expression,
        key: string,
    ): ts.Symbol | undefined {
        const checker = this.context.checker;
        const memberOf = (type: ts.Type) =>
            checker.getPropertyOfType(checker.getNonNullableType(type), key);
        const signature = ts.isFunctionLike(container)
            ? checker.getSignatureFromDeclaration(container)
            : undefined;
        return (
            memberOf(checker.getTypeAtLocation(container)) ??
            (signature && memberOf(checker.getReturnTypeOfSignature(signature)))
        );
    }

    /**
     * Stores the member `key` read at `at` out of `source`'s value as
     * `dataType` (a spread's member, a module namespace document's): no
     * expression of its own names it, so a sink asking which native owner
     * it holds or which function it is reads its checked type
     * (`convertedMember`).
     */
    public compileReadMemberForSink(
        member: Value,
        dataType: DataType,
        at: ts.Node,
        source: ts.Expression,
        key: string,
    ): string {
        const property = this.memberProperty(source, key);
        return this.compileConvertedMember(
            member,
            dataType,
            at,
            undefined,
            undefined,
            property && {
                type: this.context.checker.getTypeOfSymbolAtLocation(
                    property,
                    source,
                ),
                of: source,
            },
        );
    }

    private compileConvertedMember(
        member: Value,
        dataType: DataType,
        at: ts.Node,
        expression: ts.Expression | undefined,
        elementOf: ts.Expression | undefined,
        read?: ConvertedMember,
    ): string {
        const previous = this.memberConversion;
        this.memberConversion = { node: at, expression, elementOf, read };
        try {
            return this.compileKnownValueForSink(member, dataType, at);
        } finally {
            this.memberConversion = previous;
        }
    }

    /**
     * The expression whose value a sink at `node` converts: `node` itself,
     * unless the sink stores a member read out of node's value, whose own
     * expression it is where known (`compileMemberForSink`). Freshness and
     * argument positions are decided for this expression alone.
     */
    public convertedExpression(node: ts.Node): ts.Expression | undefined {
        const member = this.memberConversion;
        if (member?.node === node) return member.expression;
        return ts.isExpression(node) ? node : undefined;
    }

    /** The array expression the element a sink at `node` stores was read out of. */
    public convertedElementOf(node: ts.Node): ts.Expression | undefined {
        const member = this.memberConversion;
        return member?.node === node ? member.elementOf : undefined;
    }

    /** The member a sink at `node` stores, where no expression of its own names it. */
    public convertedMember(node: ts.Node): ConvertedMember | undefined {
        const member = this.memberConversion;
        return member?.node === node ? member.read : undefined;
    }

    public compileKnownValueForSink(
        value: Value,
        dataType: DataType,
        node: ts.Node,
    ): string {
        // Storage holds what it is given: a part generation cannot read
        // has none.
        refuseUnreadable(this.context, value, node);
        this.requireDocumentDictionaryConversion(value, dataType, node);
        // An object URL is a string naming its handle, which a revocation
        // by that string resolves.
        if (value.kind === "object-url" && dataType.kind === "string")
            return `bbl::js::object_url_string(${value.cpp})`;
        if (dataType.kind === "json")
            this.requireNativeHandleBinding(value, node);
        if (value.dataType && this.context.dataTypes.carriesFunction(dataType))
            this.connectFunctionStorage(value.dataType, dataType, node);
        if (
            dataType.kind === "iterator" &&
            value.dataType?.kind === "iterator"
        ) {
            if (dataType.traced && !value.dataType.traced)
                this.context.fail(
                    node,
                    "A generator cannot enter traced collection iterator storage.",
                );
            if (
                dataType.asynchronous === value.dataType.asynchronous &&
                dataTypesEqual(dataType.element, value.dataType.element)
            ) {
                this.context.useNativeValue(value);
                return value.cpp;
            }
        }
        if (value.nativePromiseSettlement && dataType.kind === "function") {
            if (dataType.result)
                this.context.fail(
                    node,
                    "Promise resolving functions return void.",
                );
            const parameters = dataType.parameters.map((type) => ({
                type,
                name: this.context.allocateTemporaryCppName(
                    "resolver_argument",
                ),
            }));
            const compiled = this.context.captureManagedClosureLines(() => {
                const arguments_ = parameters.map(({ type, name }) => ({
                    ...this.leafValue(name, type),
                    nativeCaptures: [this.context.registerNativeBinding(name)],
                }));
                this.context.emitDiscardedValue(
                    this.compilePromiseSettlement(value, arguments_, node),
                );
            });
            return renderClosure(
                compiled,
                parameters
                    .map(
                        ({ type, name }) =>
                            `[[maybe_unused]] ${this.context.dataTypes.cppType(type)} ${name}`,
                    )
                    .join(", "),
            );
        }
        if (
            dataType.kind === "handle" &&
            dataType.handle === "engine" &&
            value.kind === "engine"
        ) {
            this.context.useNativeValue(value);
            return (
                value.storedEngineCpp ??
                `bbl::StoredEngine{${value.ownedEngineCpp ?? value.cpp}}`
            );
        }
        if (value.cameraVector)
            this.context.admissions.noteCameraVectorCopy(value, node);
        this.context.useNativeValue(value);
        const storedType =
            dataType.kind === "optional" ? dataType.inner : dataType;
        const trackedArrayField = this.retainedArraySinks?.fields.some(
            (field) =>
                field.node === node &&
                field.value === value &&
                value.freshData &&
                value.dataType?.kind === "vector" &&
                dataTypesEqual(value.dataType, storedType),
        );
        if (!trackedArrayField) this.invalidateStoredArrayFacts(value);
        // A stored tuple aliases its source. Once that alias leaves the local
        // binding graph, generation cannot retain a snapshot of its contents,
        // unless no write in the program reaches it.
        if (value.dataType?.kind === "tuple" && !value.unwrittenConstantArray)
            this.invalidateStaticElements(value);
        // A member read out of the node's value narrows by its own
        // expression; one no expression names keeps its stored type.
        const narrowing = this.convertedExpression(node);
        if (
            dataType.kind !== "optional" &&
            dataType.kind !== "json" &&
            !(
                dataType.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(dataType.name)
            ) &&
            narrowing !== undefined
        ) {
            value = this.narrowOptional(value, narrowing);
        }
        if (
            value.ownedCpp !== undefined &&
            value.dataType !== undefined &&
            dataTypesEqual(value.dataType, dataType)
        ) {
            return value.ownedCpp;
        }
        if (
            dataType.kind !== "platform-event" &&
            value.dataType &&
            this.spanCompatible(value.dataType, dataType)
        ) {
            return dataType.kind === "handle" && dataType.ownedEngine
                ? (representedStorage(value)?.cpp ??
                      this.context.fail(
                          node,
                          "An owned resource requires its represented storage.",
                      ))
                : value.cpp;
        }
        if (
            dataType.kind !== "optional" &&
            !(
                dataType.kind === "struct" &&
                this.context.dataTypes.isReferenceStruct(dataType.name)
            ) &&
            value.dataType?.kind === "optional"
        ) {
            const inner = value.dataType.inner;
            if (
                dataTypesEqual(inner, dataType) ||
                (dataType.kind === "enum" &&
                    (inner.kind === "string" || inner.kind === "enum")) ||
                (inner.kind === "union" &&
                    (this.narrowedUnionMemberIndex(inner, dataType) >= 0 ||
                        (dataType.kind === "union" &&
                            dataType.members.every(
                                (member) =>
                                    this.narrowedUnionMemberIndex(
                                        inner,
                                        member,
                                    ) >= 0,
                            ))))
            ) {
                value = this.presentOptionalValue(value, inner);
            }
        }
        if (value.dataType?.kind === "union" && dataType.kind !== "union") {
            const records =
                dataType.kind === "struct" && narrowing
                    ? this.recordArmsCpp(
                          value,
                          value.dataType,
                          dataType,
                          narrowing,
                          node,
                      )
                    : undefined;
            if (records !== undefined) return records;
            const member = this.narrowedUnionMemberIndex(
                value.dataType,
                dataType,
            );
            if (member >= 0)
                value = this.projectedNativeValue(
                    value,
                    `std::get<${member}>(${value.cpp})`,
                    value.dataType.members[member]!,
                );
        }
        // A parsed array reaching a fixed or growable numeric sink is the
        // lowering of the source's own assertion over it. Every lane is
        // `Number(element)`, so a lane the document does not carry is NaN
        // rather than a read past the end -- and the reached sources put
        // the assertion behind their own length/type guard.
        if (isJsonValue(value)) {
            if (
                (dataType.kind === "vector" || dataType.kind === "span") &&
                dataType.element.kind === "json"
            )
                return `${value.cpp}.array_value()`;
            if (dataType.kind === "tuple") {
                this.context.reachJsData();
                return `bbl::js::json_tuple<${dataType.arity}>(${value.cpp})`;
            }
            if (
                (dataType.kind === "vector" || dataType.kind === "span") &&
                dataType.element.kind === "number"
            ) {
                this.context.reachJsData();
                return `bbl::js::json_number_array(${value.cpp})`;
            }
            if (
                (dataType.kind === "vector" || dataType.kind === "span") &&
                dataType.element.kind === "string"
            ) {
                this.context.reachJsData();
                return `bbl::js::json_string_array(${value.cpp})`;
            }
            // A typeof-guarded assertion over a parsed scalar stores the
            // member the document's kind names; a source typed as one
            // primitive stores as that member.
            if (
                dataType.kind === "union" &&
                dataType.members.every(
                    (member) =>
                        member.kind === "number" ||
                        member.kind === "string" ||
                        member.kind === "boolean",
                ) &&
                new Set(
                    unionMembers(this.context.checker.getTypeAtLocation(node))
                        .map(valueKindOf)
                        .filter(
                            (kind) => kind !== "null" && kind !== "undefined",
                        ),
                ).size > 1
            ) {
                this.context.reachJsData();
                return `bbl::js::json_primitive_union<${this.context.dataTypes.cppType(dataType)}>(${value.cpp})`;
            }
            // Any other array stores each element as its element sink stores
            // a parsed value; parsed records stay documents.
            if (dataType.kind === "vector") {
                this.requireDocumentRecord(dataType.element);
                return this.documentElementsCopy(value, dataType.element, node);
            }
        }
        const compiled = compileDataValueSink(dataType, this, value, node);
        if (compiled !== undefined) return compiled;
        this.requireNumericSlot(value, dataType, node);
        const boxed = this.documentBoxedRecord(value, dataType);
        if (boxed) return boxed.cpp;
        if (isJsonValue(value)) this.requireDocumentRecord(dataType);
        if (dataType.kind === "enummap" && value.dataType?.kind === "struct") {
            this.requireRecordBinding(node);
            this.requireEnumMapBinding(node, dataType);
        }
        if (dataType.kind === "struct" && value.dataType?.kind === "enummap")
            this.context.dataTypes.requireKeyRecordStruct(
                value.dataType,
                dataType,
                node,
            );
        if (dataType.kind === "json")
            this.requireErasedHandleField(node, undefined, value);
        if (dataType.kind === "function" && value.dataType?.kind === "function")
            this.context.dataTypes.requireErasedHandleParameters(
                value.dataType,
                dataType,
                node,
            );
        // Immediate work stores a `Promise<void>` as the token of its
        // settlement; an owned promise (`enableMaterialTracking`'s) settles
        // in a later microtask, the realm's queue, where it is stored as the
        // promise it is.
        if (
            value.kind === "promise" &&
            dataType.kind === "boolean" &&
            !this.context.options.workers
        )
            throw new ApplicationRealmRequired();
        this.context.fail(
            node,
            `Compile-time ${value.kind} value does not match the expected data ${dataType.kind} ` +
                `(valueType=${JSON.stringify(value.dataType)}, expected=${JSON.stringify(dataType)}, nativeParameters=${JSON.stringify(value.nativeCallbackParameterTypes)}, nativeReturn=${JSON.stringify(value.nativeCallbackReturnType)}, cpp=${value.cpp.length > 0}).`,
            isJsonValue(value) ? "dynamic-storage-required" : "unsupported",
        );
    }

    /**
     * A native handle written to erased storage: an object literal's
     * `unknown` field, the `unknown` or `object` parameter an argument is
     * passed to, or the parameter an identity comparison reads on its other
     * side, or the erased collection a lookup's key is written to. That
     * declaration takes handle storage (a storage demand). The handle is
     * what `stored` says the written value holds, or what its type maps to,
     * or, for a type that maps to no handle (a view over the handle), the
     * handle the written `value` holds.
     */
    public requireErasedHandleField(
        node: ts.Node,
        stored?: DataType,
        value?: Value,
    ): void {
        if (!ts.isExpression(node)) return;
        const declaration = this.erasedStorageDeclaration(node);
        if (!declaration) return;
        const typed =
            stored ??
            this.context.dataTypes.fromTsType(
                this.context.checker.getTypeAtLocation(node),
                node,
            );
        const written =
            presentDataType(typed)?.kind === "handle"
                ? typed
                : ((value && heldHandle(value)) ?? typed);
        // A local array of erased elements holds the handles written to it
        // as a dynamic binding holds its elements (its array or source
        // storage refines to them).
        const handle = presentDataType(written);
        if (
            handle?.kind === "handle" &&
            ts.isVariableDeclaration(declaration) &&
            this.context.dataTypes.erasedArrayShape(declaration)
        ) {
            const binding = this.context.dynamicBindings.get(declaration);
            if (
                binding === undefined ||
                binding === "array" ||
                binding === "source"
            )
                throw new DynamicBindingStorageRequired(declaration, {
                    elements: handle,
                });
        }
        if (written)
            this.context.dataTypes.requireWrittenHandleFieldStorage(
                declaration,
                written,
                node,
            );
    }

    /**
     * The declaration whose storage receives the value of `node`, past its
     * wrappers and the selections yielding it: the field a literal property
     * writes, the parameter of the called signature an argument is passed
     * to, or the parameter a comparison's other operand names.
     */
    private erasedStorageDeclaration(
        node: ts.Expression,
    ): ts.Declaration | undefined {
        const checker = this.context.checker;
        const at = outermostWrapper(node, { branches: true });
        const consumer = valueConsumer(at);
        switch (consumer.kind) {
            case "property":
                return this.literalFieldDeclaration(consumer);
            case "argument":
                return (
                    this.context.dataTypes.erasedCollectionKeyDeclaration(
                        consumer.call,
                        consumer.index,
                    ) ??
                    calledDeclaration(checker, consumer.call)?.parameters[
                        consumer.index
                    ]
                );
            case "initializer":
            case "assigned": {
                // An array bound or assigned whole: the array the binding
                // or field names holds its elements.
                const target =
                    consumer.kind === "initializer"
                        ? consumer.declaration
                        : unwrapExpression(consumer.assignment.left);
                const symbol = ts.isVariableDeclaration(target)
                    ? resolvedSymbol(checker, target.name)
                    : ts.isPropertyAccessExpression(target)
                      ? accessedPropertySymbol(checker, target)
                      : ts.isIdentifier(target)
                        ? resolvedSymbol(checker, target)
                        : undefined;
                const declaration =
                    symbol?.declarations?.length === 1
                        ? symbol.declarations[0]
                        : undefined;
                return declaration &&
                    arrayShape(checker, checker.getTypeAtLocation(declaration))
                    ? declaration
                    : undefined;
            }
            case "compared": {
                const { comparison } = consumer;
                const other = unwrapExpression(
                    comparison.left === at ? comparison.right : comparison.left,
                );
                const read = ts.isIdentifier(other)
                    ? resolvedSymbol(checker, other)?.valueDeclaration
                    : undefined;
                return read && ts.isParameter(read) ? read : undefined;
            }
            default:
                return undefined;
        }
    }

    /** The one declaration of the field a literal property writes. */
    private literalFieldDeclaration(
        consumer: Extract<ValueConsumer, { kind: "property" }>,
    ): ts.Declaration | undefined {
        const name = this.context.propertyName(consumer.name);
        const field =
            name !== undefined
                ? contextualProperty(
                      this.context.checker,
                      consumer.literal,
                      name,
                  )
                : undefined;
        return field?.declarations?.length === 1
            ? field.declarations[0]
            : undefined;
    }

    /** A guarded numeric tuple, including a document array copied by spread. */
    public tupleSpreadValue(expression: ts.Expression, known?: Value): Value {
        const value = this.narrowOptional(
            known ?? this.context.compileValue(expression),
            expression,
        );
        if (!isJsonValue(value)) return value;
        const type = this.dataTypeAt(expression);
        if (type?.kind !== "tuple") return value;
        const copied = this.compileKnownValueForSink(
            value,
            { kind: "vector", element: { kind: "number" } },
            expression,
        );
        return {
            ...this.leafValue(
                `bbl::js::array_as_tuple<${type.arity}>(${copied})`,
                type,
            ),
            freshData: true,
        };
    }

    /**
     * The lanes a numeric tuple spreads (`iteratedElements`): a
     * compile-time tuple's own elements, or a native tuple's elements as
     * they are where the spread is read, each read once into a temporary.
     * Undefined for any other value, whose element count is not known.
     */
    public spreadTupleLanes(
        spread: Value,
        node: ts.Expression,
    ): readonly Value[] | undefined {
        const iterated = this.iteratedElements(spread);
        if (!iterated) return undefined;
        if ("lanes" in iterated) return iterated.lanes;
        const arity = iterated.arity;
        if (arity === undefined) return undefined;
        const tuple = this.context.bindings.bindDataTuple(
            spread,
            arity,
            "spread_tuple",
        );
        return tupleComponents(tuple, arity, "double").map((cpp) =>
            this.context.bindings.pinValueToTemporary(
                { kind: "number", cpp, dataType: { kind: "number" } },
                "spread_lane",
                node,
            ),
        );
    }

    /**
     * The values an argument list or array literal supplies one at a time,
     * in source order: a numeric tuple spread supplies its lanes
     * (`spreadTupleLanes`, a native tuple's already read), any other
     * element the value `read` gives it, and a compile-time tuple's lane
     * the value `readLane` gives it. Any other spread refuses with
     * `refusal`; without one, only compile-time tuples spread, and the
     * values are undefined at the first spread of any other value.
     */
    public spreadLaneValues(
        elements: readonly ts.Expression[],
        read: (element: ts.Expression) => Value,
        refusal: string,
        readLane?: (lane: Value, spread: ts.SpreadElement) => Value,
    ): { value: Value; node: ts.Expression }[];
    public spreadLaneValues(
        elements: readonly ts.Expression[],
        read: (element: ts.Expression) => Value,
        refusal: undefined,
        readLane?: (lane: Value, spread: ts.SpreadElement) => Value,
    ): { value: Value; node: ts.Expression }[] | undefined;
    public spreadLaneValues(
        elements: readonly ts.Expression[],
        read: (element: ts.Expression) => Value,
        refusal: string | undefined,
        readLane: (lane: Value, spread: ts.SpreadElement) => Value = (lane) =>
            lane,
    ): { value: Value; node: ts.Expression }[] | undefined {
        const values: { value: Value; node: ts.Expression }[] = [];
        for (const element of elements) {
            if (!ts.isSpreadElement(element)) {
                values.push({ value: read(element), node: element });
                continue;
            }
            const spread = this.tupleSpreadValue(element.expression);
            let lanes: readonly Value[] | undefined;
            if (refusal !== undefined)
                lanes =
                    this.spreadTupleLanes(spread, element) ??
                    this.context.fail(element, refusal);
            else {
                const iterated = this.iteratedElements(spread);
                if (!iterated || !("lanes" in iterated)) return undefined;
                lanes = iterated.lanes;
            }
            values.push(
                ...lanes.map((lane) => ({
                    value:
                        spread.kind === "tuple"
                            ? readLane(lane, element)
                            : lane,
                    node: element,
                })),
            );
        }
        return values;
    }

    public spanLikeForSink(
        expression: ts.Expression,
        dataType: DataType,
    ): string {
        // `[...head, tail]` into a fixed tuple: every lane in source order.
        if (
            dataType.kind === "tuple" &&
            ts.isArrayLiteralExpression(expression) &&
            expression.elements.length > 1 &&
            expression.elements.some(ts.isSpreadElement)
        ) {
            const lanes = this.spreadLaneValues(
                expression.elements,
                (element) => this.context.compileValue(element),
                "Tuple spread requires a numeric tuple.",
            ).map(
                ({ value, node }) =>
                    this.context.bindings.pinValueToTemporary(
                        this.leafValue(
                            this.compileKnownValueForSink(
                                value,
                                { kind: "number" },
                                node,
                            ),
                            { kind: "number" },
                        ),
                        "tuple_lane",
                        node,
                    ).cpp,
            );
            if (lanes.length !== dataType.arity)
                this.context.fail(
                    expression,
                    `Expected ${dataType.arity} tuple elements.`,
                );
            this.context.reachJsData();
            return `bbl::js::Tuple<${dataType.arity}>{${lanes.join(", ")}}`;
        }
        if (
            dataType.kind === "tuple" &&
            ts.isArrayLiteralExpression(expression)
        ) {
            if (
                expression.elements.length === 1 &&
                ts.isSpreadElement(expression.elements[0]!)
            ) {
                const spread = this.tupleSpreadValue(
                    expression.elements[0].expression,
                );
                if (
                    spread.dataType &&
                    dataTypesEqual(spread.dataType, dataType)
                ) {
                    return spread.freshData
                        ? spread.cpp
                        : `bbl::js::clone_tuple(${spread.cpp})`;
                }
                if (spread.kind === "tuple") {
                    return this.compileKnownValueForSink(
                        spread,
                        dataType,
                        expression,
                    );
                }
                this.context.fail(
                    expression.elements[0],
                    `Tuple spread requires a ${dataType.arity}-element numeric tuple.`,
                );
            }
            if (expression.elements.length !== dataType.arity) {
                this.context.fail(
                    expression,
                    `Expected ${dataType.arity} tuple elements.`,
                );
            }
            this.context.reachJsData();
            return `bbl::js::Tuple<${dataType.arity}>{${expression.elements
                .map((element) => this.context.compileNumber(element, "double"))
                .join(", ")}}`;
        }
        const rawValue =
            this.compileDataPath(expression, "read") ??
            this.materializeStaticTable(expression) ??
            this.context.compileValue(expression);
        const value = this.narrowOptional(rawValue, expression);
        this.invalidateStoredArrayFacts(value);
        if (isJsonValue(value))
            return this.compileKnownValueForSink(value, dataType, expression);
        if (value.dataType?.kind === "tuple")
            this.invalidateStaticElements(value);
        if (dataType.kind === "tuple" && value.kind === "tuple") {
            return this.compileKnownValueForSink(value, dataType, expression);
        }
        if (dataType.kind === "span" && value.kind === "tuple") {
            return this.compileKnownValueForSink(value, dataType, expression);
        }
        if (
            dataType.kind === "span" &&
            dataType.element.kind === "number" &&
            value.kind === "camera-world-matrix"
        ) {
            // `camera.worldMatrix` as `ArrayLike<number>`: its stored lanes,
            // as numbers, in a named local the call reads.
            const engine = this.context.requireEngine(value, expression);
            const lanes =
                this.context.allocateTemporaryCppName("camera_world_lanes");
            const widened =
                this.context.allocateTemporaryCppName("array_like_numbers");
            this.context.reachJsData();
            this.context.emit(
                `const auto ${lanes} = bbl::upstream::camera_world_matrix(${recordAt(`${engine}.cameras`, value.cpp)});`,
            );
            this.context.emit(
                `const bbl::js::F64Array ${widened}(${lanes}.begin(), ${lanes}.end());`,
            );
            this.registerLocal(widened, "owned");
            return widened;
        }
        if (value.kind !== "data" || !value.dataType) {
            this.context.fail(
                expression,
                `Expected a data ${dataType.kind} value.`,
            );
        }
        if (
            dataType.kind === "span" &&
            dataType.element.kind === "number" &&
            value.dataType.kind === "f32array"
        ) {
            // ArrayLike<number> observes Float32Array lanes as JavaScript
            // numbers. Materialize that widening in a named local: the native
            // callee takes span<const double>, and the local keeps its backing
            // storage alive for the complete call.
            const widened =
                this.context.allocateTemporaryCppName("array_like_numbers");
            this.context.reachJsData();
            this.context.emit(
                `const bbl::js::F64Array ${widened}(` +
                    `${value.cpp}.begin(), ${value.cpp}.end());`,
            );
            this.registerLocal(widened, "owned");
            return widened;
        }
        if (this.spanCompatible(value.dataType, dataType)) {
            return value.cpp;
        }
        // A numeric tuple is read through the readonly view of its storage.
        if (
            dataType.kind === "span" &&
            dataType.element.kind === "number" &&
            value.dataType.kind === "tuple"
        )
            return value.cpp;
        if (dataType.kind === "tuple" && value.dataType.kind === "vector")
            return this.compileKnownValueForSink(value, dataType, expression);
        if (
            dataType.kind === "span" &&
            (value.dataType.kind === "vector" ||
                value.dataType.kind === "span") &&
            value.dataType.element.kind === "struct" &&
            dataType.element.kind === "struct"
        ) {
            const source =
                this.context.allocateTemporaryCppName("project_source");
            const item = this.context.allocateTemporaryCppName("project_item");
            const result =
                this.context.allocateTemporaryCppName("project_result");
            const destinationCpp = this.context.dataTypes.cppType({
                kind: "vector",
                element: dataType.element,
            });
            const projected = this.compileKnownValueForSink(
                this.leafValue(item, value.dataType.element),
                dataType.element,
                expression,
            );
            return (
                `[&]() { auto&& ${source} = ${value.cpp}; ` +
                `${destinationCpp} ${result}; ` +
                `${result}.reserve(${source}.size()); ` +
                `for (const auto& ${item} : ${source}) { ` +
                `${result}.push_back(${projected}); } ` +
                `return ${result}; }()`
            );
        }
        this.context.fail(
            expression,
            `Data value of kind ${value.dataType.kind} does not match the expected ${dataType.kind}.`,
        );
    }

    /**
     * Structural compatibility for readonly views: spans accept vectors,
     * table rows, and same-element spans; tuples accept matching-arity
     * table rows.
     */
    public spanCompatible(source: DataType, sink: DataType): boolean {
        if (dataTypesEqual(source, sink)) {
            return true;
        }
        if (sink.kind === "span") {
            if (source.kind === "vector" || source.kind === "span") {
                return dataTypesEqual(source.element, sink.element);
            }
            if (source.kind === "table") {
                const remaining = source.dimensions.slice(1);
                if (remaining.length === 1 && sink.element.kind === "tuple") {
                    return sink.element.arity === remaining[0];
                }
                if (remaining.length === 0 && sink.element.kind === "number") {
                    return true;
                }
            }
            return false;
        }
        if (sink.kind === "tuple") {
            return (
                source.kind === "table" &&
                source.dimensions.length === 1 &&
                source.dimensions[0] === sink.arity
            );
        }
        return false;
    }

    /**
     * The data value `expression` produces for a `dataType` sink. `source`
     * is the expression as written, whose `!` asserts the value present.
     */
    /**
     * A parsed document read as a plain-data record type keeps its own
     * fields and identity only as a document: the program is lowered again
     * with every record of that type stored as one. A record type documents
     * hold boxed (`documentHoldsBoxed`) keeps its storage.
     */
    private requireDocumentRecord(dataType: DataType): void {
        const record = dataType.kind === "optional" ? dataType.inner : dataType;
        if (
            record.kind !== "struct" ||
            this.context.dataTypes.documentHoldsBoxed(record)
        )
            return;
        const demand = this.context.dataTypes.documentRecordDemand(record.name);
        if (demand) throw new NativeRecordStorageRequired(demand);
    }

    /**
     * A numeric array stored in a declared `ArrayLike<number>` slot whose
     * storage cannot hold its kind (`sink`), or an array of them stored in
     * an array of such slots: the slot takes storage for every kind stored
     * in it. A borrowed view has no array to keep, and refuses; returns where
     * no slot can, so the caller refuses.
     */
    public requireNumericSlot(
        value: Value | undefined,
        sink: DataType,
        node: ts.Node,
    ): void {
        const present = (type: DataType | undefined): DataType | undefined =>
            type?.kind === "optional" ? type.inner : type;
        let stored = present(value?.dataType);
        let target: DataType | undefined = present(sink);
        const within: SlotStep[] = [];
        if (
            (stored?.kind === "vector" || stored?.kind === "span") &&
            numericSlotKind(stored.element) !== undefined &&
            (target?.kind === "vector" || target?.kind === "span")
        ) {
            stored = present(stored.element);
            target = present(target.element);
            within.push("element");
        }
        const declaration = numericSlotDeclaration(
            this.context.checker,
            this.convertedExpression(node) ?? node,
            within,
        );
        if (!declaration || !target) return;
        if (stored?.kind === "span" && target.kind !== "span")
            this.context.fail(
                node,
                "A borrowed array view cannot retain JavaScript array identity in owning storage.",
            );
        const kind = numericSlotKind(stored);
        if (!kind) return;
        const kinds = this.context.dataTypes.numericSlotKinds(declaration);
        if (kinds ? kinds.has(kind) : numericSlotKind(target) === kind) return;
        throw new NumericSlotStorageRequired(declaration, kind);
    }

    /**
     * A record initializing a local declared as a closed `Record<Union, V>`
     * of the same keys (`const lines: Record<"a" | "b", V> = board`) is that
     * record: the local is stored as the record's own type.
     */
    private requireRecordBinding(node: ts.Node): void {
        const initializer = outermostWrapper(node, { branches: true });
        const declaration = initializer.parent;
        if (
            !ts.isVariableDeclaration(declaration) ||
            declaration.initializer !== initializer ||
            !ts.isIdentifier(declaration.name) ||
            this.context.dynamicBindings.has(declaration)
        )
            return;
        const nativeType = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(initializer),
        );
        if (
            this.context.dataTypes.fromStoredTsType(nativeType, initializer)
                ?.kind !== "struct"
        )
            return;
        throw new DynamicBindingStorageRequired(declaration, {
            nativeType,
            node: initializer as ts.Expression,
        });
    }

    /** An erased local retains a represented native owner in its existing handle storage. */
    private requireNativeHandleBinding(value: Value, node: ts.Node): void {
        const nativeHandle = heldHandle(value);
        if (!nativeHandle) return;
        const declaration = this.assignedBinding(node);
        if (
            !declaration ||
            (this.context.checker.getTypeAtLocation(declaration.name).flags &
                ts.TypeFlags.Unknown) ===
                0
        )
            return;
        throw new DynamicBindingStorageRequired(declaration, { nativeHandle });
    }

    /**
     * An array stored where its handles keep or drop their engine, one
     * array for both. Elements that keep their engine beside the handle: a
     * binding assigned the array keeps them so too; a const local holding a
     * new array, read where engine-less handles are expected, holds those
     * instead (its initializer converts each element while nothing else
     * holds the array); a record field a literal stores the array in keeps
     * them, as a resource field keeps its resource's engine. Engine-less
     * elements stored where their engine is kept: the local the array is
     * read from keeps it too. Plain lanes stored where the same lanes may
     * be absent: the local the array is read from holds them so.
     */
    public requireArrayBindingElements(
        value: Value,
        element: DataType,
        target: DataType,
        node: ts.Node,
    ): void {
        if (
            target.kind === "optional" &&
            plainLane(element) &&
            dataTypesEqual(target.inner, element)
        ) {
            const read = this.readLocal(value, node);
            if (read)
                throw new DynamicBindingStorageRequired(read, {
                    elements: target,
                });
            return;
        }
        // Parsed elements stored as plain lanes: a const local holding a
        // new array holds them so, its initializer converting each element
        // while nothing else holds the array.
        if (element.kind === "json" && plainLane(target)) {
            const local = this.newArrayLocal(node);
            if (local)
                throw new DynamicBindingStorageRequired(local, {
                    elements: target,
                });
            return;
        }
        // Resources stored where any value is (`unknown[]`): a binding
        // assigned the array holds them as the array does, which refines
        // the declared or source array it held.
        if (
            target.kind === "json" &&
            presentDataType(element)?.kind === "handle"
        ) {
            const declaration = this.assignedDeclaration(node);
            const held =
                declaration && this.context.dynamicBindings.get(declaration);
            if (
                declaration &&
                (held === undefined || held === "array" || held === "source")
            )
                throw new DynamicBindingStorageRequired(declaration, {
                    elements: element,
                });
            return;
        }
        const handle = (type: DataType): DataType =>
            type.kind === "optional" ? type.inner : type;
        const from = handle(element);
        const to = handle(target);
        if (
            from.kind !== "handle" ||
            to.kind !== "handle" ||
            from.handle !== to.handle ||
            !from.ownedEngine === !to.ownedEngine
        )
            return;
        if (!from.ownedEngine) {
            const read = this.readLocal(value, node);
            if (read)
                throw new DynamicBindingStorageRequired(read, {
                    elements: target,
                });
            return;
        }
        const declaration = this.assignedBinding(node);
        if (declaration)
            throw new DynamicBindingStorageRequired(declaration, {
                elements: element,
            });
        const local = this.newArrayLocal(node);
        if (local)
            throw new DynamicBindingStorageRequired(local, {
                elements: target,
            });
        const converted = this.convertedExpression(node);
        const consumer =
            converted &&
            valueConsumer(outermostWrapper(converted, { branches: true }));
        if (consumer?.kind === "property")
            this.context.dataTypes.requireEngineOwnerStorage(
                this.literalFieldDeclaration(consumer),
            );
    }

    /** The initialized local a converted value reads (its identifier, or the live binding it is), while it has no demanded storage. */
    public readLocal(
        value: Value,
        node: ts.Node,
    ): ts.VariableDeclaration | undefined {
        const converted = this.convertedExpression(node);
        const expression = converted && unwrapExpression(converted);
        const declaration =
            (expression && ts.isIdentifier(expression)
                ? initializedVariableDeclaration(
                      this.context.checker,
                      expression,
                  )
                : undefined) ??
            this.context.bindings.variableDeclarationOf(value.cpp);
        return declaration && !this.context.dynamicBindings.has(declaration)
            ? declaration
            : undefined;
    }

    /** The const local a converted expression reads, initialized with a new array, while it has no demanded storage or array storage its elements may refine. */
    private newArrayLocal(node: ts.Node): ts.VariableDeclaration | undefined {
        const converted = this.convertedExpression(node);
        const checker = this.context.checker;
        const declaration =
            converted &&
            freshConstLocal(checker, converted, (initializer) =>
                yieldsNewArray(checker, initializer),
            );
        return declaration &&
            (!this.context.dynamicBindings.has(declaration) ||
                this.context.dynamicBindings.get(declaration) === "array")
            ? declaration
            : undefined;
    }

    /** The local a converted expression initializes or plainly assigns, while it has no demanded storage. */
    private assignedBinding(node: ts.Node): ts.VariableDeclaration | undefined {
        const declaration = this.assignedDeclaration(node);
        return declaration && !this.context.dynamicBindings.has(declaration)
            ? declaration
            : undefined;
    }

    /** The local a converted expression initializes or plainly assigns. */
    private assignedDeclaration(
        node: ts.Node,
    ): ts.VariableDeclaration | undefined {
        const converted = this.convertedExpression(node);
        if (!converted) return undefined;
        const expression = outermostWrapper(converted, { branches: true });
        const parent = expression.parent;
        const declaration =
            ts.isVariableDeclaration(parent) &&
            parent.initializer === expression
                ? parent
                : ts.isBinaryExpression(parent) &&
                    parent.right === expression &&
                    [
                        ts.SyntaxKind.EqualsToken,
                        ts.SyntaxKind.QuestionQuestionEqualsToken,
                        ts.SyntaxKind.BarBarEqualsToken,
                        ts.SyntaxKind.AmpersandAmpersandEqualsToken,
                    ].includes(parent.operatorToken.kind) &&
                    ts.isIdentifier(parent.left)
                  ? resolvedSymbol(this.context.checker, parent.left)
                        ?.valueDeclaration
                  : undefined;
        return declaration && ts.isVariableDeclaration(declaration)
            ? declaration
            : undefined;
    }

    /**
     * The converse: a local record read where its context expects a closed
     * `Record<Union, V>` (`return { points }` into such a field) is that
     * record, so the local is stored as the expected record type.
     */
    private requireEnumMapBinding(
        node: ts.Node,
        dataType: DataType & { kind: "enummap" },
    ): void {
        if (!ts.isExpression(node)) return;
        const name = this.context.unwrap(node);
        if (!ts.isIdentifier(name)) return;
        const declaration = initializedVariableDeclaration(
            this.context.checker,
            name,
        );
        const contextual = this.context.checker.getContextualType(node);
        if (
            !declaration ||
            !contextual ||
            this.context.dynamicBindings.has(declaration)
        )
            return;
        const nativeType = this.context.checker.getNonNullableType(contextual);
        const stored = this.context.dataTypes.fromStoredTsType(
            nativeType,
            node,
        );
        if (stored && dataTypesEqual(stored, dataType))
            throw new DynamicBindingStorageRequired(declaration, {
                nativeType,
                node,
            });
    }

    /** Keep a scalar dictionary and its writable document aliases in one backing map. */
    private requireDocumentDictionaryConversion(
        value: Value,
        target: DataType,
        node: ts.Node,
    ): void {
        const dictionary = (
            type: DataType | undefined,
        ): DataType<"map"> | undefined => {
            while (type?.kind === "optional" || type?.kind === "tagged")
                type = type.inner;
            return type?.kind === "map" &&
                type.dictionary &&
                type.key.kind === "string"
                ? type
                : undefined;
        };
        const source = dictionary(value.dataType);
        if (!source) return;
        // Native dictionaries with represented object values already expose a
        // live observing view; their JSON bridge rejects dynamic writes/removal.
        if (
            target.kind === "json" &&
            !this.context.dataTypes.isScalarDocumentStorage(source.value)
        )
            return;
        const targetMap = dictionary(target);
        const sourceNeedsStorage =
            source.value.kind !== "json" &&
            (target.kind === "json" || targetMap?.value.kind === "json");
        const targetNeedsStorage =
            source.value.kind === "json" &&
            targetMap !== undefined &&
            targetMap.value.kind !== "json";
        if (!sourceNeedsStorage && !targetNeedsStorage) return;
        const expression = this.convertedExpression(node);
        const storage = sourceNeedsStorage ? source : targetMap!;
        if (expression) {
            const checked = sourceNeedsStorage
                ? [
                      this.context.checker.getTypeAtLocation(
                          this.context.unwrap(expression),
                      ),
                      this.context.checker.getTypeAtLocation(expression),
                  ]
                : [
                      declaredContextualType(this.context.checker, expression),
                      this.context.checker.getTypeAtLocation(expression),
                  ];
            for (const type of checked) {
                const mapped = dictionary(
                    type &&
                        this.context.dataTypes.fromStoredTsType(
                            type,
                            expression,
                        ),
                );
                if (!type || !mapped || !dataTypesEqual(mapped, storage))
                    continue;
                const demand = this.context.dataTypes.documentDictionaryDemand(
                    type,
                    expression,
                );
                if (demand) throw new NativeRecordStorageRequired(demand);
            }
        }
        this.context.fail(
            node,
            "A writable document view requires represented scalar dictionary storage shared by its checked aliases.",
        );
    }

    /**
     * `collection ?? []` (or `|| []`) whose value only iteration reads: an
     * array spread, a `for...of`, `Array.from` or a collection constructor.
     * The empty array iterates as an empty collection of the collection's
     * own type, so the fallback is that.
     */
    private iteratedEmptyFallback(literal: ts.Expression): boolean {
        if (
            !ts.isArrayLiteralExpression(literal) ||
            literal.elements.length > 0
        )
            return false;
        const fallback = outermostWrapper(literal);
        const selection = fallback.parent;
        if (
            !ts.isBinaryExpression(selection) ||
            selection.right !== fallback ||
            (selection.operatorToken.kind !==
                ts.SyntaxKind.QuestionQuestionToken &&
                selection.operatorToken.kind !== ts.SyntaxKind.BarBarToken)
        )
            return false;
        const value = outermostWrapper(selection);
        const reader = value.parent;
        if (ts.isSpreadElement(reader))
            return ts.isArrayLiteralExpression(reader.parent);
        if (ts.isForOfStatement(reader)) return reader.expression === value;
        if (ts.isNewExpression(reader))
            return (
                reader.arguments?.[0] === value &&
                ["Set", "Map"].includes(
                    this.context.libraryGlobal(reader.expression) ?? "",
                )
            );
        if (!ts.isCallExpression(reader) || reader.arguments[0] !== value)
            return false;
        const member = libraryStaticMember(
            this.context.checker,
            reader.expression,
        );
        return member?.owner === "Array" && member.name === "from";
    }

    /**
     * The class instance a document holds where `type` is a class the
     * program stores (`assertedInstance`); undefined for any other type.
     */
    public documentClassInstance(
        value: Value,
        type: ts.Type,
        node: ts.Node,
    ): Value | undefined {
        const instance = this.context.dataTypes.fromStoredTsType(type, node);
        return instance?.kind === "struct" &&
            this.context.dataTypes.isClassStruct(instance.name)
            ? this.assertedInstance(value, instance)
            : undefined;
    }

    /**
     * The record a dynamic value holds where `dataType` is a record type
     * documents hold boxed (`documentHoldsBoxed`): a class's instance, or a
     * record holding a native handle. Any other value throws TypeError
     * (docs/fidelity.md).
     */
    private documentBoxedRecord(
        value: Value,
        dataType: DataType,
    ): Value | undefined {
        return isJsonValue(value) &&
            dataType.kind === "struct" &&
            this.context.dataTypes.documentHoldsBoxed(dataType)
            ? this.assertedInstance(value, dataType)
            : undefined;
    }

    /**
     * A member `read` out of a document whose type is a record type holding
     * an engine object (`holdsEngineObject`), which stays native: the record
     * the document holds boxed. A read that may be absent stays the
     * document's value until narrowed.
     */
    public documentMemberRead(read: Value, access: ts.Expression): Value {
        const checker = this.context.checker;
        const type = checker.getTypeAtLocation(access);
        if (
            checker.getNonNullableType(type) !== type ||
            !holdsEngineObject(checker, this.context.program, type)
        )
            return read;
        const stored = this.context.dataTypes.fromStoredTsType(type, access);
        return (stored && this.documentBoxedRecord(read, stored)) ?? read;
    }

    /** The record a document holds boxed; any other document throws TypeError. */
    public assertedInstance(value: Value, dataType: DataType<"struct">): Value {
        return {
            kind: "data",
            cpp: `${value.cpp}.asserted_instance<${this.context.dataTypes.cppType(dataType)}>()`,
            dataType,
        };
    }

    public requireDataValue(
        expression: ts.Expression,
        dataType: DataType,
        source: ts.Expression = expression,
    ): Value {
        if (
            (dataType.kind === "set" || dataType.kind === "map") &&
            this.iteratedEmptyFallback(this.context.unwrap(expression))
        ) {
            this.context.reachJsData();
            return {
                kind: "data",
                cpp: `${this.context.dataTypes.cppType(dataType)}{}`,
                dataType,
                freshData: true,
            };
        }
        const raw =
            this.compileDataPath(expression, "read") ??
            this.context.compileValue(expression);
        // Storage holds what it is given: a part generation cannot read
        // has none.
        refuseUnreadable(this.context, raw, source);
        const narrowed =
            raw.kind === "data"
                ? this.narrowOptional(
                      raw,
                      expression,
                      hasNonNullAssertion(source),
                  )
                : raw;
        const value =
            dataType.kind === "struct"
                ? (this.context.classLowerer.errorView(narrowed, source) ??
                  narrowed)
                : narrowed;
        if (
            (value.kind === "data" || isNativeOwnerRecord(value)) &&
            value.dataType &&
            (dataTypesEqual(value.dataType, dataType) ||
                this.spanCompatible(value.dataType, dataType))
        ) {
            return value;
        }
        this.requireDocumentDictionaryConversion(value, dataType, source);
        // A typed array a document holds is read back as its class: the same
        // array (`valueResource`).
        if (isJsonValue(value) && isTypedArrayType(dataType))
            return {
                kind: "data",
                cpp: this.compileKnownValueForSink(value, dataType, source),
                dataType,
            };
        // A compile-time record stores its entries in a dictionary whatever
        // expression produced it, as a named one does (`valueMap`).
        if (value.kind === "record" && dataType.kind === "map")
            return {
                kind: "data",
                cpp: this.compileKnownValueForSink(value, dataType, source),
                dataType,
                freshData: true,
            };
        // A live engine collection stored as an array is the snapshot an
        // array copy of it takes: its handles in their current order.
        if (
            value.kind === "handle-collection" &&
            value.handleCollection &&
            dataType.kind === "vector" &&
            dataType.element.kind === "handle" &&
            dataType.element.handle === value.handleCollection.elementKind
        ) {
            const element = this.context.dataTypes.cppType(dataType.element);
            return {
                kind: "data",
                cpp:
                    `([&] { bbl::js::Array<${element}> copy; ` +
                    `for (auto&& item : ${value.handleCollection.containerCpp}) copy.push_back(${element}(item)); ` +
                    `return copy; }())`,
                dataType,
                freshData: true,
            };
        }
        // An array of another element type converts its elements as it is
        // stored (`valueVector`), which decides whether that copy is exact.
        if (
            value.kind === "data" &&
            value.dataType?.kind === "vector" &&
            dataType.kind === "vector"
        )
            return {
                kind: "data",
                cpp: this.compileKnownValueForSink(value, dataType, source),
                dataType,
                freshData: true,
            };
        // A map of another value type is stored as the map sink stores it
        // (`valueMap`), which joins its records with the target's.
        if (
            value.kind === "data" &&
            value.dataType?.kind === "map" &&
            dataType.kind === "map"
        )
            return {
                kind: "data",
                cpp: this.compileKnownValueForSink(value, dataType, source),
                dataType,
            };
        this.requireNumericSlot(value, dataType, expression);
        const boxed = this.documentBoxedRecord(value, dataType);
        if (boxed) return boxed;
        // A parsed array is stored as the array sink stores it: parsed
        // records stay documents, every other element converts.
        if (isJsonValue(value) && dataType.kind === "vector")
            return {
                kind: "data",
                cpp: this.compileKnownValueForSink(value, dataType, source),
                dataType,
                freshData: true,
            };
        if (isJsonValue(value)) this.requireDocumentRecord(dataType);
        if (dataType.kind === "enummap" && value.dataType?.kind === "struct")
            this.requireEnumMapBinding(expression, dataType);
        if (dataType.kind === "struct" && isOpaqueReference(value.dataType))
            this.context.dataTypes.requireNativeRecordView(
                dataType.name,
                value.dataType!,
                expression,
            );
        this.context.fail(
            expression,
            `Expression does not produce the expected data ${JSON.stringify(dataType)} value; received ${value.kind} ${value.dataType ? JSON.stringify(value.dataType) : "without a data type"}.`,
            // A parsed document keeps its own members and identity; typed
            // storage would copy it. The inline lowering keeps it dynamic.
            isJsonValue(value) ? "dynamic-storage-required" : "unsupported",
        );
    }

    /**
     * Stores `members[index]` of an object or array literal, which stores
     * its members one after another. A member whose holder needs object
     * storage ends this attempt; a later member naming a constant of literal
     * data stores the same record in the next attempt, so the demand its
     * holder meets joins this one and one replay plans them all. Likewise a
     * member whose record must become a document joins every later member's
     * own, each naming the member's own record type (`documentRecordDemand`
     * of the member's expression in the literal, `value`).
     */
    public storeLiteralMember<M, R = string>(
        members: readonly M[],
        index: number,
        value: (member: M) => ts.Expression | undefined,
        store: (member: M) => R,
    ): R {
        try {
            return store(members[index]!);
        } catch (error) {
            if (error instanceof DynamicBindingStorageRequired) {
                const joined: DynamicBindingStorageRequired[] = [];
                for (const member of members.slice(index + 1)) {
                    const expression = value(member);
                    const demand =
                        expression &&
                        this.literalDataHolderDemand(expression, () =>
                            store(member),
                        );
                    if (demand) joined.push(demand);
                }
                throw error.joinedWith(joined);
            }
            if (isDocumentRecordDemand(error)) {
                // A sink naming the struct's registering type for a member
                // written in the literal names the member's own instead.
                const own = (
                    member: M,
                    demand: NativeRecordStorageRequired,
                ): NativeRecordStorageRequired => {
                    const expression = value(member);
                    const struct =
                        expression &&
                        demand.requests.length === 1 &&
                        this.context.dataTypes.fromTsType(
                            demand.demand.type,
                            expression,
                        );
                    const named =
                        struct &&
                        struct.kind === "struct" &&
                        this.context.dataTypes.documentRecordDemand(
                            struct.name,
                            expression,
                        );
                    return named && named.type !== demand.demand.type
                        ? new NativeRecordStorageRequired(named)
                        : demand;
                };
                const joined: NativeRecordStorageRequired[] = [];
                for (const member of members.slice(index + 1)) {
                    const demand = this.probedDemand(
                        () => store(member),
                        isDocumentRecordDemand,
                    );
                    if (demand) joined.push(own(member, demand));
                }
                throw own(members[index]!, error).joinedWith(joined);
            }
            throw error;
        }
    }

    /** The demand `store` meets that `accepts`, probed; undefined when it meets another or none. */
    private probedDemand<D extends StorageDemand>(
        store: () => unknown,
        accepts: (error: unknown) => error is D,
    ): D | undefined {
        try {
            this.context.probeEmission(store, () => false);
        } catch (error) {
            if (accepts(error)) return error;
            if (
                !(error instanceof CompileError) &&
                !(error instanceof StorageDemand)
            )
                throw error;
        }
        return undefined;
    }

    /**
     * The holder demand storing a constant of literal data meets, probed
     * once for each storage revision.
     */
    private literalDataHolderDemand(
        member: ts.Expression,
        store: () => unknown,
    ): DynamicBindingStorageRequired | undefined {
        const name = this.context.unwrap(member);
        const declaration = ts.isIdentifier(name)
            ? initializedVariableDeclaration(this.context.checker, name)
            : undefined;
        if (
            !declaration ||
            variableKind(declaration) !== "const" ||
            staticJsonValue(this.context, declaration.initializer!) === notJson
        )
            return undefined;
        const revision = this.context.storageRevision();
        const known = this.literalHolderDemands.get(member);
        if (known?.revision === revision) return known.demand;
        const demand = this.probedDemand(
            store,
            (error): error is DynamicBindingStorageRequired =>
                error instanceof DynamicBindingStorageRequired &&
                error.declaration === declaration &&
                error.requests.length === 1,
        );
        this.literalHolderDemands.set(member, { revision, demand });
        return demand;
    }

    /**
     * Compiles an object literal against a struct type as a positional
     * aggregate in field order. Spread properties are rejected here; the
     * statement-level helper handles them.
     */
    /**
     * Builds a `Record` literal.
     *
     * Slots are laid out in the union's tag order so an index by tag
     * lands on the value the source wrote under that key, but the
     * initializers are EVALUATED in the order they were written, which
     * is the order JavaScript runs them in. A slot initializer can
     * create meshes or call a helper that mutates what it is handed,
     * so the order is observable.
     *
     * Two things could reorder it. Compiling in tag order would move
     * the statements an inlined initializer emits, so the loop below
     * compiles in written order. Placing those expressions into the
     * braces in tag order would then move any evaluation that stayed
     * inside the expression -- a call to a native helper, say -- since
     * a braced initializer list evaluates left to right. So when the
     * two orders differ, each slot is pinned to a temporary first.
     */
    public enumMapLiteral(
        literal: ts.ObjectLiteralExpression,
        dataType: DataType & { kind: "enummap" },
    ): string {
        if (
            literal.properties.some(
                (property) =>
                    ts.isSpreadAssignment(property) ||
                    (property.name &&
                        ts.isComputedPropertyName(property.name) &&
                        !this.namedEnumKey(property.name)),
            )
        )
            return this.writtenEnumMapLiteral(literal, dataType);
        const members = this.context.dataTypes.enumMembers(dataType.enumName);
        const compiled = new EmissionMap<string, string>();
        const written: string[] = [];
        const literalKeys = this.literalKeyOrder(literal);
        const reordered =
            members.some((member, index) => literalKeys[index] !== member) ||
            literal.properties.length !== members.length ||
            literal.properties.some(
                (property) =>
                    property.name && ts.isComputedPropertyName(property.name),
            );
        for (const [index, property] of literal.properties.entries()) {
            refuseProtoSetter(property, (node, message) =>
                this.context.fail(node, message),
            );
            if (!ts.isPropertyAssignment(property)) {
                this.context.fail(
                    property,
                    "Record literals support plain property assignments.",
                );
            }
            const name = this.context.propertyName(property.name);
            if (name === undefined) {
                this.context.fail(
                    property.name,
                    "Record keys must be literal names.",
                );
            }
            if (!members.includes(name)) {
                this.context.fail(
                    property.name,
                    `'${name}' is not a member of ${dataType.enumName}.`,
                );
            }
            written.push(name);
            let slot = this.storeLiteralMember(
                literal.properties,
                index,
                literalMemberValue,
                (member) =>
                    this.compileForSink(
                        literalMemberValue(member)!,
                        dataType.element,
                    ),
            );
            if (reordered) {
                const temporary = this.context.allocateTemporaryCppName("slot");
                this.context.emit({
                    kind: "declaration",
                    type: this.context.dataTypes.cppType(dataType.element),
                    name: temporary,
                    initializer: slot,
                });
                this.registerLocal(temporary, "owned");
                slot = temporary;
            }
            compiled.set(name, slot);
        }
        this.evaluatedLiteralKeys.set(literal, written);
        this.context.dataTypes.observeEnumMapKeys(dataType, written, literal);
        const slots = members.map((member) => {
            const slot = compiled.get(member);
            if (slot === undefined) {
                this.context.fail(
                    literal,
                    `Record literal is missing the '${member}' slot.`,
                );
            }
            return slot;
        });
        this.context.reachJsData();
        return `${this.context.dataTypes.cppType(dataType)}{${slots.join(", ")}}`;
    }

    /**
     * A computed key naming one member without effects (`[Tone.Bold]`):
     * the literal's slots are known where it is written.
     */
    private namedEnumKey(name: ts.ComputedPropertyName): boolean {
        const key = unwrapExpression(name.expression);
        return (
            (ts.isIdentifier(key) ||
                ts.isPropertyAccessExpression(key) ||
                ts.isStringLiteral(key)) &&
            this.context.checker.getTypeAtLocation(key).isStringLiteral()
        );
    }

    /**
     * A `Record` literal spreading another record of its key union or
     * writing a key a run-time tag selects (`{ ...byScheme, [scheme]: v }`):
     * a new record written in source order, a spread copying every slot.
     * Every slot must be written by a spread or a literal key.
     */
    private writtenEnumMapLiteral(
        literal: ts.ObjectLiteralExpression,
        dataType: DataType & { kind: "enummap" },
    ): string {
        const members = this.context.dataTypes.enumMembers(dataType.enumName);
        const result = this.context.allocateTemporaryCppName("record_slots");
        this.context.reachJsData();
        this.context.emit(
            `${this.context.dataTypes.cppType(dataType)} ${result}{};`,
        );
        const written = new EmissionSet<string>();
        // JavaScript's own-key order: a spread adds the slots not yet own.
        const order: string[] = [];
        const own = (name: string): void => {
            if (!order.includes(name)) order.push(name);
        };
        let spread = false;
        for (const property of literal.properties) {
            refuseProtoSetter(property, (node, message) =>
                this.context.fail(node, message),
            );
            if (ts.isSpreadAssignment(property)) {
                this.context.emit({
                    kind: "expression",
                    code: `${result} = ${this.compileForSink(property.expression, dataType)};`,
                });
                members.forEach(own);
                spread = true;
                continue;
            }
            if (!ts.isPropertyAssignment(property))
                this.context.fail(
                    property,
                    "Record literals support spreads and property assignments.",
                );
            const key = ts.isComputedPropertyName(property.name)
                ? property.name.expression
                : undefined;
            const keyType = key && this.context.checker.getTypeAtLocation(key);
            const name = keyType
                ? keyType.isStringLiteral()
                    ? keyType.value
                    : undefined
                : this.context.propertyName(property.name);
            if (name !== undefined && !members.includes(name))
                this.context.fail(
                    property.name,
                    `'${name}' is not a member of ${dataType.enumName}.`,
                );
            if (name !== undefined) own(name);
            else if (order.length < members.length)
                this.context.fail(
                    property.name,
                    "A run-time key written before every key of the record is own orders its keys at run time.",
                );
            // The key is evaluated before the value, as JavaScript does.
            const tag = this.context.allocateTemporaryCppName("record_key");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: tag,
                initializer: key
                    ? this.compileEnumIndex(key, dataType.enumName)
                    : this.context.dataTypes.enumMemberCpp(
                          { kind: "enum", name: dataType.enumName },
                          name!,
                          property.name,
                      ),
            });
            this.context.emit({
                kind: "expression",
                code: `bbl::js::enum_map_at(${result}, ${tag}) = ${this.compileForSink(property.initializer, dataType.element)};`,
            });
            if (name !== undefined) written.add(name);
        }
        const missing = members.find((member) => !written.has(member));
        if (!spread && missing !== undefined)
            this.context.fail(
                literal,
                `Record literal is missing the '${missing}' slot.`,
            );
        this.evaluatedLiteralKeys.set(literal, order);
        this.context.dataTypes.observeEnumMapKeys(dataType, order, literal);
        this.registerLocal(result, "owned");
        return result;
    }

    /**
     * Copies `source`'s own entries (`spreadOwnEntries`) into the
     * string-keyed dictionary `resultCpp` of type `dataType`, as a spread
     * and `Object.assign` do: a `?` field, or a key a conditional spread
     * wrote, while it is own; a class's keys in the order its instances
     * create them; a view's instance's into a document dictionary.
     * Returns false for a source
     * `spreadOwnEntries` does not read.
     */
    public copyOwnEntriesInto(
        resultCpp: string,
        dataType: DataType<"map">,
        source: Value,
        node: ts.Node,
    ): boolean {
        const spread = this.spreadOwnEntries(source, node);
        if (!spread) return false;
        const copy = (entries: readonly OwnEntry[]): void => {
            for (const { key, value, presence } of entries) {
                const cpp = this.compileKnownValueForSink(
                    value,
                    dataType.value,
                    node,
                );
                this.emitWhileOwn(presence?.ownCpp, () =>
                    this.context.emit({
                        kind: "expression",
                        code: `${resultCpp}.set(${this.context.cppString(key)}, ${cpp});`,
                    }),
                );
            }
        };
        const byClass = spread.byClass;
        const copyFields = (): void => {
            if (!byClass) return copy(spread.entries);
            for (const line of this.context.dataTypes.classTagBranches(
                byClass.classOwnerCpp,
                byClass.orders.map((entries) =>
                    this.context
                        .captureEmittedLines(() => copy(entries))
                        .map((line) => `    ${line}`),
                ),
            ))
                this.context.emit(line);
        };
        const view = spread.view;
        if (!view) {
            copyFields();
            return true;
        }
        if (dataType.value.kind !== "json")
            this.context.fail(
                node,
                "A record that may be a class instance's view copies the instance's own keys into a document dictionary only.",
            );
        this.context.emit({ kind: "open", code: `if (${view.viewCpp}) {` });
        this.context.emit({
            kind: "expression",
            code: `    bbl::js::json_spread_into(${resultCpp}, ${view.documentCpp});`,
        });
        this.context.emit({ kind: "branch", code: "} else {" });
        this.context.increaseIndent();
        copyFields();
        this.context.decreaseIndent();
        this.context.emit({ kind: "close", code: "}" });
        return true;
    }

    /**
     * The own entries a spread or `Object.assign` of `source` copies into
     * a dictionary. A copy snapshots the fields, not the root object's
     * identity, so a struct's native field storage (read through one copy)
     * and a plain compile-time record's members are enumerated without
     * boxing an unowned root record. Undefined for any other source, and
     * for a record with a symbol key no document key can hold. A class
     * whose classes create their keys in different orders gives each
     * class's entries in its order (`classKeyOrders`), read through
     * `classOwnerCpp`; a view copies the instance it stands for (`view`).
     */
    private spreadOwnEntries(
        source: Value,
        node: ts.Node,
    ):
        | {
              readonly entries: readonly OwnEntry[];
              readonly view?: {
                  readonly viewCpp: string;
                  readonly documentCpp: string;
              };
              readonly byClass?: {
                  readonly classOwnerCpp: string;
                  readonly orders: readonly (readonly OwnEntry[])[];
              };
          }
        | undefined {
        if (source.kind === "record") {
            if (
                source.cpp ||
                !isPlainJsonRecord(source) ||
                Object.keys(source.recordProperties ?? {}).some(
                    isSymbolPropertyKey,
                )
            )
                return undefined;
            return {
                entries: ownEntries(this.ownObjectContext(), source, node)!,
            };
        }
        if (source.kind !== "data" || source.dataType?.kind !== "struct")
            return undefined;
        const snapshot = this.context.allocateTemporaryCppName("spread_source");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: snapshot,
            initializer: source.cpp,
        });
        const entries = structOwnEntries(
            this.ownObjectContext(),
            { ...source, cpp: snapshot },
            source.dataType,
            node,
        );
        const dataTypes = this.context.dataTypes;
        const access = dataTypes.memberAccess(source.dataType.name);
        const orders = dataTypes.classKeyOrders(
            source.dataType.name,
            entries,
            (entry) => entry.key,
        );
        const view = dataTypes.viewedDocument(
            source.dataType.name,
            `${snapshot}${access}`,
            node,
        );
        return {
            entries,
            ...(view ? { view } : {}),
            ...(orders
                ? {
                      byClass: {
                          classOwnerCpp: `${snapshot}${access}`,
                          orders,
                      },
                  }
                : {}),
        };
    }

    /**
     * The members a spread of document `source` gives a record whose keys
     * are `keys`: the spread copies the document's own enumerable
     * properties into a dictionary where it runs, and each key is a member
     * while that copy holds it (`Value.conditionalOwnKey`), read from it.
     */
    public documentSpreadMembers(
        source: Value,
        keys: readonly string[],
        property: ts.SpreadAssignment,
    ): Array<[string, Value]> {
        const json: DataType = { kind: "json" };
        const dictionary: DataType = {
            kind: "map",
            key: { kind: "string" },
            value: json,
            dictionary: true,
        };
        const copy = this.context.allocateTemporaryCppName("document_spread");
        this.context.reachJson();
        this.context.emit(
            `${this.context.dataTypes.cppType(dictionary)} ${copy};`,
        );
        const binding = this.context.registerNativeBinding(copy);
        this.context.emit({
            kind: "expression",
            code: `bbl::js::json_spread_into(${copy}, ${this.compileKnownValueForSink(source, json, property)});`,
        });
        this.registerLocal(copy, "owned");
        return keys.map((key) => [
            key,
            {
                ...this.mapPropertyValue(
                    copy,
                    this.context.cppString(key),
                    json,
                ),
                conditionalOwnKey: true,
                nativeCaptures: [binding],
            },
        ]);
    }

    public openRecordLiteral(
        literal: ts.ObjectLiteralExpression,
        dataType: DataType & { kind: "map" },
        /** Members the caller lowers itself (a document's accessors). */
        skipped?: ReadonlySet<ts.ObjectLiteralElementLike>,
    ): string {
        if (
            literal.properties.some(
                (property) =>
                    ts.isSpreadAssignment(property) ||
                    ts.isShorthandPropertyAssignment(property) ||
                    (property.name && ts.isComputedPropertyName(property.name)),
            )
        ) {
            const result =
                this.context.allocateTemporaryCppName("record_spread");
            this.context.reachJsData();
            this.context.emit(
                `${this.context.dataTypes.cppType(dataType)} ${result};`,
            );
            // A closure created after the literal captures it.
            this.context.registerNativeBinding(result);
            for (const [index, property] of literal.properties.entries()) {
                if (skipped?.has(property)) continue;
                refuseProtoSetter(property, (node, message) =>
                    this.context.fail(node, message),
                );
                if (ts.isSpreadAssignment(property)) {
                    const source = this.context.compileValue(
                        property.expression,
                    );
                    if (source.kind === "json-null") continue;
                    if (
                        dataType.key.kind === "string" &&
                        dataType.value.kind === "json"
                    ) {
                        this.context.reachJson();
                        if (
                            this.copyOwnEntriesInto(
                                result,
                                dataType,
                                source,
                                property,
                            )
                        )
                            continue;
                        const value = this.compileKnownValueForSink(
                            source,
                            dataType.value,
                            property,
                        );
                        this.context.emit({
                            kind: "expression",
                            code: `bbl::js::json_spread_into(${result}, ${value});`,
                        });
                        continue;
                    }
                    const optional =
                        source.dataType?.kind === "optional" &&
                        source.dataType.inner.kind === "map" &&
                        source.dataType.inner.dictionary
                            ? source.dataType.inner
                            : undefined;
                    let presentSource: Value = source;
                    if (optional) {
                        const snapshot =
                            this.context.allocateTemporaryCppName(
                                "spread_source",
                            );
                        this.context.emit({
                            kind: "declaration",
                            type: "const auto",
                            name: snapshot,
                            initializer: source.cpp,
                        });
                        this.context.emit({
                            kind: "open",
                            code: `if (${optionalPresentCpp(snapshot)}) {`,
                        });
                        this.context.increaseIndent();
                        presentSource = this.leafValue(
                            optionalValueCpp(snapshot),
                            optional,
                        );
                    }
                    const value = this.compileKnownValueForSink(
                        presentSource,
                        dataType,
                        property,
                    );
                    const entry =
                        this.context.allocateTemporaryCppName("spread_entry");
                    this.context.emit({
                        kind: "expression",
                        code: `for (const auto& ${entry} : ${value}) ${result}.set(${entry}.first, ${entry}.second);`,
                    });
                    if (optional) {
                        this.context.decreaseIndent();
                        this.context.emit({ kind: "close", code: "}" });
                    }
                    continue;
                }
                if (
                    !ts.isPropertyAssignment(property) &&
                    !ts.isShorthandPropertyAssignment(property)
                )
                    this.context.fail(
                        property,
                        "Dictionary literals support properties, shorthand properties, and spreads.",
                    );
                const name = property.name;
                const keyText = propertyKey(name);
                const key =
                    keyText !== undefined
                        ? dataType.key.kind === "string"
                            ? this.context.cppString(keyText)
                            : doubleLiteral(Number(keyText))
                        : ts.isComputedPropertyName(name)
                          ? this.compileForSink(name.expression, dataType.key)
                          : this.context.fail(
                                name,
                                "Dictionary literal keys must be literal or computed.",
                            );
                const keyName =
                    this.context.allocateTemporaryCppName("record_key");
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: keyName,
                    initializer: key,
                });
                const value = this.storeLiteralMember(
                    literal.properties,
                    index,
                    literalMemberValue,
                    (member) =>
                        this.compileForSink(
                            literalMemberValue(member)!,
                            dataType.value,
                        ),
                );
                this.context.emit({
                    kind: "expression",
                    code: `${result}.set(${keyName}, ${value});`,
                });
            }
            this.registerLocal(result, "owned");
            return result;
        }
        const entries = literal.properties.map((property, index) => {
            if (!ts.isPropertyAssignment(property)) {
                this.context.fail(
                    property,
                    "Open Record literals support plain property assignments.",
                );
            }
            const name = this.context.propertyName(property.name);
            if (name === undefined) {
                this.context.fail(
                    property.name,
                    "Open Record keys must be known at generation.",
                );
            }
            const key =
                dataType.key.kind === "string"
                    ? this.context.cppString(name)
                    : dataType.key.kind === "number"
                      ? doubleLiteral(Number(name))
                      : this.context.fail(
                            property.name,
                            "Open Record keys must be strings or numbers.",
                        );
            return `{${key}, ${this.storeLiteralMember(
                literal.properties,
                index,
                literalMemberValue,
                (member) =>
                    this.compileForSink(
                        literalMemberValue(member)!,
                        dataType.value,
                    ),
            )}}`;
        });
        this.context.reachJsData();
        return `${this.context.dataTypes.cppType(dataType)}{${entries.join(", ")}}`;
    }

    /**
     * The keys of a literal, in the order they were written.
     */
    public literalKeyOrder(literal: ts.ObjectLiteralExpression): string[] {
        return (
            this.evaluatedLiteralKeys.get(literal) ??
            objectLiteralMembers(literal, (name) =>
                this.context.propertyName(name),
            ).flatMap((member) =>
                (member.kind === "property" || member.kind === "shorthand") &&
                member.key !== undefined
                    ? [member.key]
                    : [],
            )
        );
    }

    public structLiteral(
        literal: ts.ObjectLiteralExpression,
        dataType: DataType & { kind: "struct" },
    ): string {
        // Accessors close over the literal's record, which the record sink
        // turns into the struct's accessor slots.
        if (literal.properties.some(ts.isAccessor))
            return this.compileKnownValueForSink(
                this.context.compileValue(literal),
                dataType,
                literal,
            );
        // A key a run-time tag selects writes the record in source order.
        if (literal.properties.some((property) => this.runtimeKey(property))) {
            const temporary = this.context.allocateTemporaryCppName("keyed");
            this.emitSpreadStructDeclaration(temporary, literal, dataType);
            this.registerLocal(temporary, "owned");
            return temporary;
        }
        const fields = this.context.dataTypes.structFields(
            dataType.name,
            literal,
            "accessors",
        );
        const provided = new EmissionMap<
            string,
            ts.Expression | ts.MethodDeclaration
        >();
        for (const property of literal.properties) {
            refuseProtoSetter(property, (node, message) =>
                this.context.fail(node, message),
            );
            if (ts.isSpreadAssignment(property)) {
                this.context.fail(
                    property,
                    "Object spread is only supported in declarations and assignments.",
                );
            }
            if (ts.isPropertyAssignment(property)) {
                provided.set(
                    this.knownKey(property.name),
                    property.initializer,
                );
                continue;
            }
            if (ts.isShorthandPropertyAssignment(property)) {
                provided.set(property.name.text, property.name);
                continue;
            }
            if (ts.isMethodDeclaration(property)) {
                provided.set(this.knownKey(property.name), property);
                continue;
            }
            this.context.fail(
                property,
                "Struct literals support plain property assignments.",
            );
        }
        this.noteLiteralCreation(
            literal,
            dataType,
            [...provided.keys()].map((key) => ({ key })),
        );
        const self = literalSelf(
            this.context,
            dataType,
            homeObjectMembers(literal),
            literal,
        );
        const compileField = (
            field: DataStructField,
            initializer: ts.Expression | ts.MethodDeclaration,
        ): string => {
            if (!ts.isMethodDeclaration(initializer))
                this.context.dataTypes.requireOwnUndefinedField(
                    dataType.name,
                    field,
                    this.context.checker.getTypeAtLocation(initializer),
                    initializer,
                );
            if (ts.isMethodDeclaration(initializer)) {
                if (field.type.kind !== "function") {
                    this.context.fail(
                        initializer,
                        `Method '${field.sourceName}' requires a stored function field.`,
                    );
                }
                this.context.recordProxies.requireIndependentFunction(
                    field,
                    initializer,
                );
                const callback = this.context.compileStoredDataFunction(
                    initializer,
                    field.type,
                    undefined,
                    false,
                    homeReceiver(self, initializer),
                );
                return this.context.dataTypes.structFieldInitializerCpp(
                    field,
                    callback,
                );
            }
            if (
                ts.isArrowFunction(initializer) ||
                ts.isFunctionExpression(initializer) ||
                ts.isIdentifier(initializer)
            )
                this.context.recordProxies.requireIndependentFunction(
                    field,
                    initializer,
                );
            const method = this.context.unwrap(initializer);
            const receiver = homeReceiver(self, method);
            if (
                receiver &&
                ts.isFunctionExpression(method) &&
                field.type.kind === "function"
            )
                return this.context.dataTypes.structFieldInitializerCpp(
                    field,
                    this.context.compileStoredDataFunction(
                        method,
                        field.type,
                        undefined,
                        false,
                        receiver,
                    ),
                );
            return this.context.dataTypes.structFieldInitializerCpp(
                field,
                this.compileForSink(initializer, field.type),
            );
        };
        // Compile in source order and read conflicting operands before a
        // later initializer can emit statements that change their storage.
        const ordered = this.context.evaluationOrder.operandsToPin([
            ...provided.values(),
        ]);
        const compiled = new EmissionMap<string, string>();
        const fieldsByName = new Map(
            fields.map((field) => [field.sourceName, field]),
        );
        const members = [...provided];
        this.context.dataTypes.requireEngineFieldsStorage(
            [
                ...members.flatMap(([name]) => fieldsByName.get(name) ?? []),
                ...fields.filter((field) => !provided.has(field.sourceName)),
            ],
            (field) => provided.get(field.sourceName) ?? literal,
        );
        for (const [index, [name]] of members.entries()) {
            const field = fieldsByName.get(name);
            if (!field)
                this.context.dataTypes.requireArmFields(
                    dataType.name,
                    name,
                    literal,
                    `Struct literal has unknown field '${name}'.`,
                );
            let cpp = this.storeLiteralMember(
                members,
                index,
                ([member, initializer]) =>
                    fieldsByName.has(member) && ts.isExpression(initializer)
                        ? initializer
                        : undefined,
                ([member, initializer]) =>
                    compileField(fieldsByName.get(member)!, initializer),
            );
            if (ordered[index]) {
                cpp = pinCpp(
                    this.context,
                    cpp,
                    "field",
                    this.context.dataTypes.structFieldCppType(field),
                );
                this.registerLocal(cpp, "owned");
                this.context.reachJsData();
                cpp = `bbl::js::take_temporary(${cpp})`;
            }
            compiled.set(name, cpp);
        }
        const lacked = fields.filter(
            (field) =>
                !compiled.has(field.sourceName) &&
                absentFieldCpp(field) === undefined,
        );
        if (!this.lackedFieldsDefinedOnDeclaration(literal, lacked)) {
            this.context.dataTypes.requireViewConstruction(literal);
            this.context.fail(
                literal,
                `Struct literal is missing field '${lacked[0]!.sourceName}'.`,
            );
        }
        // A lacked field the next statements define holds a placeholder.
        const parts = fields.map(
            (field) =>
                compiled.get(field.sourceName) ??
                this.context.dataTypes.structFieldInitializerCpp(
                    field,
                    absentFieldCpp(field) ?? "{}",
                ),
        );
        if (self)
            return completeLiteralSelf(
                this.context,
                self,
                `bblscene::${dataType.name}Data{${parts.join(", ")}}`,
                fields,
            );
        return this.structAggregate(dataType, parts);
    }

    /**
     * One struct value from its fields, in declared order.
     *
     * The reference-vs-value fork is the whole of it, and it is stated
     * here alone: a reference struct is built through its `Data` shadow
     * and shared, a value struct is braced directly.
     */
    public structAggregate(
        dataType: DataType & { kind: "struct" },
        parts: readonly string[],
    ): string {
        // Besides yielding the spelling, cppType records the named type as
        // emitted so renderPreamble includes its definition. Reference
        // aggregates below spell the Data shadow directly and would
        // otherwise bypass that reachability bookkeeping.
        this.context.dataTypes.cppType(dataType);
        if (this.context.dataTypes.isReferenceStruct(dataType.name)) {
            return `bbl::js::make_ref<bblscene::${dataType.name}Data>(bblscene::${dataType.name}Data{${parts.join(", ")}})`;
        }
        return `${this.context.dataTypes.cppType(dataType)}{${parts.join(", ")}}`;
    }

    /**
     * Emits `store` under the test that a key is own, or bare for a key that
     * always is.
     */
    private emitWhileOwn(
        presentCpp: string | undefined,
        store: () => void,
    ): void {
        if (presentCpp === undefined) return store();
        this.context.emit({ kind: "open", code: `if (${presentCpp}) {` });
        this.context.increaseIndent();
        store();
        this.context.decreaseIndent();
        this.context.emit({ kind: "close", code: "}" });
    }

    /**
     * A compile-time record member's own entry: a member a conditional
     * spread wrote (`Value.conditionalOwnKey`) is own while its storage holds
     * a value, and then holds what that storage holds.
     */
    public recordMemberEntry(
        key: string,
        member: Value,
        node: ts.Node,
    ): OwnEntry {
        if (!member.conditionalOwnKey) return { key, value: member };
        this.context.useNativeValue(member);
        const ownCpp =
            presenceFlagCpp(member) ??
            (member.dataType &&
                this.context.dataTypes.slotPresentCpp(
                    member.dataType,
                    member.cpp,
                ));
        if (!ownCpp)
            return this.context.fail(
                node,
                "A record key a conditional spread decides needs a represented absent value.",
            );
        return {
            key,
            value:
                member.dataType?.kind === "optional"
                    ? this.presentOptionalValue(member, member.dataType.inner)
                    : member,
            presence: { ownCpp },
            slot: member,
        };
    }

    /**
     * Copies a struct's own properties into the fields of the struct
     * `target` names, as an object spread, `Object.assign` and an object
     * rest do. The source is read once (a local in place); a property
     * whose storage decides whether it is own is copied while it is; and
     * the copy is recorded as a conversion, so a property a record
     * converted into the source carried is known to be possibly present in
     * the target too. A field a shared layout holds for a wider record type
     * (`sharedAbsent`) is carried that way when the source's own type (at
     * `source`) lacks it, and present when that type declares it required.
     * A `?` field that also admits null cannot say whether its empty
     * storage is absent or null; into a target field still holding its
     * absent default (`fresh`) the storage copies as it is, exact either
     * way. `stored` is the copy's own node (a spread's literal), whose
     * type stores as a document a copy of a class instance's view or of a
     * class hierarchy's instance (`requireViewCopyStorage`,
     * `requireClassCopyStorage`). Returns the target fields every run writes.
     */
    public copyStructOwnProperties(
        target: { cpp: string; type: DataType<"struct"> },
        sourceValue: Value,
        sourceType: DataType<"struct">,
        source: ts.Node,
        operation: "spread" | "Object.assign" | "rest",
        options: {
            excludedKeys?: ReadonlySet<string>;
            fresh?: (field: string) => boolean;
            stored?: ts.Node;
        } = {},
    ): ReadonlySet<string> {
        this.context.dataTypes.requireViewCopyStorage(
            sourceType.name,
            target.type.name,
            source,
            options.stored,
        );
        this.context.dataTypes.noteRecordConversion(
            target.type,
            [],
            sourceType,
        );
        // A local is read in place: no store into the target rebinds it.
        const owner = cppIdentifierPattern.test(sourceValue.cpp)
            ? sourceValue
            : this.context.bindings.pinValueToTemporary(
                  sourceValue,
                  "copy_source",
                  ts.isExpression(source) ? source : undefined,
              );
        const declaredType = this.context.dataTypes.resolveTypeParameter(
            this.context.checker.getTypeAtLocation(source),
        );
        const sourceFields = new EmissionMap(
            this.context.dataTypes
                .structFields(sourceType.name, source, "accessors")
                .map((field) => [field.sourceName, field]),
        );
        const targetFields = new EmissionMap(
            this.context.dataTypes
                .structFields(target.type.name, source, "accessors")
                .map((field) => [field.sourceName, field]),
        );
        const member = this.context.dataTypes.memberAccess(target.type.name);
        const sourceMember = this.context.dataTypes.memberAccess(
            sourceType.name,
        );
        const assigned = new EmissionSet<string>();
        for (const entry of structOwnEntries(
            this.ownObjectContext(),
            owner,
            sourceType,
            source,
            {
                ...(options.excludedKeys
                    ? { excludedKeys: options.excludedKeys }
                    : {}),
                intoStruct: true,
            },
        )) {
            const sourceField = sourceFields.get(entry.key)!;
            const targetField = targetFields.get(entry.key);
            const declared = declaredType.getProperty(entry.key);
            if (!targetField) {
                if (sourceField.sharedAbsent && !declared) {
                    this.context.dataTypes.noteRecordConversion(target.type, [
                        entry.key,
                    ]);
                    continue;
                }
                this.context.dataTypes.requireClassCopyStorage(
                    sourceType.name,
                    target.type.name,
                    entry.key,
                    source,
                    options.stored,
                );
                // A copy carrying a property its new (or assigned) object's
                // type does not store gives that object the source's layout.
                if (operation !== "rest")
                    this.context.dataTypes.joinSpreadTarget(
                        sourceType,
                        target.type,
                    );
                this.context.fail(
                    source,
                    `${operation === "spread" ? "Spread" : operation === "rest" ? "Object rest" : operation} property '${entry.key}' cannot be retained in the narrower '${target.type.name}' storage.`,
                );
            }
            this.context.dataTypes.requireEngineFieldStorage(
                sourceField,
                source,
            );
            this.context.dataTypes.requireEngineFieldStorage(
                targetField,
                source,
            );
            // A key whose slot alone decides its presence is copied only
            // with the value it holds, never as an own `undefined`.
            if (declared && entry.presence?.emptySlot !== "absent")
                this.context.dataTypes.requireOwnUndefinedField(
                    target.type.name,
                    targetField,
                    this.context.checker.getTypeOfSymbol(declared),
                    source,
                );
            const raw =
                entry.presence?.emptySlot === "ambiguous" &&
                targetField.type.kind === "optional" &&
                options.fresh?.(targetField.name) === true;
            // A field a shared layout holds absent for other record types, or
            // stores as another type's `?` property, is present when the
            // source's own type declares it required (and, for a `?` slot,
            // not nullable), unless that type's storage can hold a record
            // lacking it (a narrower record pushed through an array view,
            // asserted to it, or an asserted literal lacking it): then its
            // slot says.
            const declaredRequired =
                declared !== undefined &&
                (declared.flags & ts.SymbolFlags.Optional) === 0 &&
                !this.context.dataTypes.mayHoldNarrower(declaredType) &&
                !this.context.dataTypes.mayLackProperty(
                    declaredType,
                    entry.key,
                );
            const presentCpp =
                raw ||
                (declaredRequired &&
                    (sourceField.sharedAbsent ||
                        (sourceField.optionalProperty &&
                            !isNullable(
                                this.context.checker.getTypeOfSymbol(declared),
                            ))))
                    ? undefined
                    : entry.presence?.ownCpp;
            // A copy that can lack a field its new object requires gives
            // that object the source's layout, absent fields and all: one a
            // shared layout holds absent, or one an asserted literal lacks.
            if (
                (sourceField.sharedAbsent || sourceField.uncheckedProperty) &&
                presentCpp !== undefined &&
                !targetField.optionalProperty &&
                targetField.type.kind !== "optional"
            )
                this.context.dataTypes.joinSpreadTarget(
                    sourceType,
                    target.type,
                );
            const value = raw
                ? {
                      ...this.leafValue(
                          `${owner.cpp}${sourceMember}${sourceField.name}`,
                          sourceField.type,
                      ),
                      nativeCaptures: owner.nativeCaptures ?? [],
                  }
                : entry.value;
            // An accessor slot of a new object (a spread, a rest) holds
            // the copied value as data; one of an assigned object runs its
            // setter.
            const store = (stored: string): string =>
                !targetField.accessor
                    ? `${target.cpp}${member}${targetField.name} = ${stored};`
                    : operation === "Object.assign"
                      ? `${target.cpp}${member}${targetField.name}.set(${stored});`
                      : `${target.cpp}${member}${targetField.name} = ${this.context.dataTypes.structFieldInitializerCpp(targetField, stored)};`;
            this.emitWhileOwn(presentCpp, () =>
                this.context.emit({
                    kind: "expression",
                    code: store(
                        this.compileKnownValueForSink(
                            value,
                            targetField.type,
                            source,
                        ),
                    ),
                }),
            );
            // A possibly absent source property cannot by itself satisfy a
            // required target field.
            if (
                (presentCpp === undefined && !raw) ||
                targetField.type.kind === "optional"
            )
                assigned.add(targetField.name);
        }
        return assigned;
    }

    /** A run-time string or native enum, spelled `cpp`, compared with one literal. */
    public literalEquality(
        cpp: string,
        storage: DataType | undefined,
        text: string,
        node: ts.Node,
    ): string {
        return `${cpp} == ${
            storage?.kind === "enum"
                ? this.context.dataTypes.enumMemberCpp(storage, text, node)
                : this.context.cppString(text)
        }`;
    }

    /** The own-object services the own-entry walks read. */
    public ownObjectContext(): Parameters<typeof structOwnEntries>[0] {
        return {
            checker: this.context.checker,
            program: this.context.program,
            dataTypes: this.context.dataTypes,
            dataLowerer: this,
            fail: (node, message) => this.context.fail(node, message),
        };
    }

    /**
     * Notes the record of `dataType` a literal creates making `keys` own,
     * then the keys the statements right after its declaration define on it
     * (`keysDefinedOnDeclaration`) and the keys later writes give its
     * binding (`keysWrittenOnDeclaration`): a definition or a write keeps a
     * key's place, and appends one the record lacks.
     */
    public noteLiteralCreation(
        literal: ts.ObjectLiteralExpression,
        dataType: DataType<"struct">,
        keys: readonly CreatedKeys[],
    ): void {
        this.context.dataTypes.keyOrders.noteCreation(dataType.name, [
            ...keys,
            ...keysDefinedOnDeclaration(this.context.checker, literal).map(
                (key) => ({ key }),
            ),
            ...keysWrittenOnDeclaration(this.context.checker, literal),
        ]);
    }

    /**
     * Whether a literal's record can hold placeholders in the fields it
     * lacks: the statements right after its declaration define each
     * (`keysDefinedOnDeclaration`) before anything reads the record. The
     * keys those definitions append are the creation's own key order
     * (`noteLiteralCreation`), whatever place the struct gives the field.
     */
    public lackedFieldsDefinedOnDeclaration(
        literal: ts.ObjectLiteralExpression,
        lacked: readonly DataStructField[],
    ): boolean {
        if (!lacked.length) return true;
        const keys = keysDefinedOnDeclaration(this.context.checker, literal);
        return lacked.every((field) => keys.includes(field.sourceName));
    }

    /**
     * Emits a declaration for an object literal with spread parts:
     * a default object followed by source-ordered field writes. Compile-time
     * records contribute only the keys they actually carry; a native struct
     * contributes every field. This preserves JavaScript's last-write-wins
     * spread semantics even when a partial record appears after explicit
     * properties. `sources` spread after the literal's own parts, as
     * `Object.assign` copies them onto a fresh literal.
     */
    public emitSpreadStructDeclaration(
        cppName: string,
        literal: ts.ObjectLiteralExpression,
        dataType: DataType & { kind: "struct" },
        sources: readonly ts.Expression[] = [],
    ): Record<string, Value> | undefined {
        const referenceStruct = this.context.dataTypes.isReferenceStruct(
            dataType.name,
        );
        let knownProperties: Record<string, Value> | undefined = {};
        let declared = false;
        const declareDefault = (): void => {
            if (declared) return;
            this.context.emit(
                referenceStruct
                    ? `${this.context.dataTypes.cppType(dataType)} ${cppName} = bbl::js::make_ref<bblscene::${dataType.name}Data>();`
                    : `${this.context.dataTypes.cppType(dataType)} ${cppName}{};`,
            );
            declared = true;
        };
        const member = this.context.dataTypes.memberAccess(dataType.name);
        // Every accessor slot of the new object holds the copied value as data.
        const fieldOf = (name: string, node: ts.Node): DataStructField =>
            this.context.dataTypes.structField(
                dataType.name,
                name,
                node,
                "accessors",
            );
        const store = (field: DataStructField, cpp: string): string =>
            `${cppName}${member}${field.name} = ${this.context.dataTypes.structFieldInitializerCpp(field, cpp)};`;
        // The record keeps a field's generation-known scalar only while the
        // field's value is one; anything else forgets it.
        const trackKnownField = (
            sourceName: string,
            field: DataStructField,
            facts: Value | undefined,
        ): void => {
            if (!knownProperties) return;
            if (facts && !facts.parameterBinding && hasScalarFacts(facts)) {
                knownProperties[sourceName] = {
                    ...this.leafValue(
                        `${cppName}${member}${field.name}`,
                        field.type,
                    ),
                    ...scalarFacts(facts),
                };
            } else {
                delete knownProperties[sourceName];
            }
        };
        const assigned = new EmissionSet<string>();
        // The keys the new record makes own, in creation order.
        const created: CreatedKeys[] = [];
        // A spread's member is read out of its value: stored at the spread.
        const assign = (
            sourceName: string,
            sourceValue: Value,
            node: ts.Node,
            source: ts.Expression,
        ): void => {
            const field = fieldOf(sourceName, node);
            this.context.emit({
                kind: "expression",
                code: store(
                    field,
                    this.compileReadMemberForSink(
                        sourceValue,
                        field.type,
                        node,
                        source,
                        sourceName,
                    ),
                ),
            });
            assigned.add(field.name);
            trackKnownField(
                sourceName,
                field,
                sourceValue.conditionalOwnKey ? undefined : sourceValue,
            );
        };
        // A spread copies a field a later property of the literal writes
        // again only to be replaced: the later value is the one kept.
        const writtenAfter = (index: number): Set<string> =>
            new Set(
                literal.properties
                    .slice(index + 1)
                    .flatMap((later) =>
                        ts.isPropertyAssignment(later) ||
                        ts.isShorthandPropertyAssignment(later)
                            ? [this.context.propertyName(later.name)].filter(
                                  (name): name is string => name !== undefined,
                              )
                            : [],
                    ),
            );
        const parts: readonly (ts.ObjectLiteralElementLike | ts.Expression)[] =
            [...literal.properties, ...sources];
        for (const [index, property] of parts.entries()) {
            // A source `Object.assign` copies onto the literal is a spread.
            if (
                !ts.isObjectLiteralElementLike(property) ||
                ts.isSpreadAssignment(property)
            ) {
                const spreadSource = ts.isSpreadAssignment(property)
                    ? property.expression
                    : property;
                const replaced = writtenAfter(index);
                const source =
                    this.compileDataPath(spreadSource, "read") ??
                    this.context.compileValue(spreadSource);
                // A union or optional source spreads the member its
                // narrowing selects.
                const spread =
                    source.kind === "data"
                        ? this.narrowOptional(source, spreadSource)
                        : source;
                if (spread.kind === "json-null" || knownAbsent(spread)) {
                    declareDefault();
                    continue;
                }
                if (spread.kind === "record") {
                    declareDefault();
                    created.push(...recordCreatedKeys(spread));
                    // A spread reads each getter once; it copies the value.
                    if (
                        Object.keys(spread.recordGetters ?? {}).length ||
                        Object.keys(spread.recordSetters ?? {}).length
                    )
                        this.context.fail(
                            property,
                            "A record with accessors spreads into a compile-time record, not a struct literal.",
                        );
                    for (const [name, value] of Object.entries(
                        spread.recordProperties ?? {},
                    )) {
                        if (replaced.has(name)) continue;
                        if (
                            undeclaredMemberDropped(
                                this.ownObjectContext(),
                                dataType.name,
                                name,
                                property,
                            )
                        )
                            continue;
                        // A key a conditional spread decides is stored only
                        // while it is own, keeping an earlier value
                        // otherwise; an unwritten `?` field is already
                        // absent, so its storage stores as it is.
                        const field = fieldOf(name, property);
                        if (!assigned.has(field.name)) {
                            assign(name, value, property, spreadSource);
                            continue;
                        }
                        trackKnownField(
                            name,
                            field,
                            value.conditionalOwnKey ? undefined : value,
                        );
                        const entry = this.recordMemberEntry(
                            name,
                            value.conditionalOwnKey
                                ? this.context.bindings.pinValueToTemporary(
                                      value,
                                      "spread_member",
                                      spreadSource,
                                  )
                                : value,
                            property,
                        );
                        this.emitWhileOwn(entry.presence?.ownCpp, () =>
                            this.context.emit({
                                kind: "expression",
                                code: store(
                                    field,
                                    this.compileReadMemberForSink(
                                        entry.value,
                                        field.type,
                                        property,
                                        spreadSource,
                                        name,
                                    ),
                                ),
                            }),
                        );
                    }
                    // Methods are own properties a spread copies too.
                    for (const [name, method] of Object.entries(
                        spread.recordMethods ?? {},
                    )) {
                        const field = fieldOf(name, property);
                        if (field.type.kind !== "function")
                            this.context.fail(
                                property,
                                `Method '${name}' requires a stored function field.`,
                            );
                        this.context.recordProxies.requireIndependentFunction(
                            field,
                            method,
                        );
                        const callback = this.context.compileStoredDataFunction(
                            method,
                            field.type,
                            spread,
                            ts.isMethodDeclaration(method) &&
                                ts.isClassLike(method.parent),
                        );
                        this.context.emit({
                            kind: "expression",
                            code: store(field, callback),
                        });
                        assigned.add(field.name);
                        if (knownProperties) delete knownProperties[name];
                    }
                    continue;
                }
                if (
                    spread.kind === "data" &&
                    spread.dataType?.kind === "struct" &&
                    dataTypesEqual(spread.dataType, dataType) &&
                    // A copied accessor slot would keep its getter: a spread
                    // reads each value.
                    !this.context.dataTypes
                        .structFields(dataType.name, property, "accessors")
                        .some(
                            (field) =>
                                field.accessor ||
                                (declared && field.type.kind === "optional"),
                        )
                ) {
                    created.push({ struct: dataType.name });
                    if (!declared) {
                        this.context.emit(
                            `${this.context.dataTypes.cppType(dataType)} ${cppName} = ` +
                                (referenceStruct
                                    ? `bbl::js::make_ref<bblscene::${dataType.name}Data>(*(${spread.cpp}));`
                                    : `${spread.cpp};`),
                        );
                        declared = true;
                    } else {
                        this.context.emit(
                            referenceStruct
                                ? `*${cppName} = *(${spread.cpp});`
                                : `${cppName} = ${spread.cpp};`,
                        );
                    }
                    const spreadProperties =
                        this.context.bindings.recordPropertiesAreCurrent(spread)
                            ? spread.recordProperties
                            : undefined;
                    if (!spreadProperties) knownProperties = undefined;
                    for (const field of this.context.dataTypes.structFields(
                        dataType.name,
                        property,
                        "accessors",
                    )) {
                        assigned.add(field.name);
                        if (
                            spreadProperties &&
                            !replaced.has(field.sourceName)
                        ) {
                            trackKnownField(
                                field.sourceName,
                                field,
                                spreadProperties[field.sourceName],
                            );
                        }
                    }
                    continue;
                }
                if (
                    spread.kind === "data" &&
                    spread.dataType?.kind === "struct"
                ) {
                    declareDefault();
                    created.push({ struct: spread.dataType.name });
                    // A getter still runs where the spread reads it.
                    const excludedKeys = new Set(
                        this.context.dataTypes
                            .structFields(
                                spread.dataType.name,
                                property,
                                "accessors",
                            )
                            .filter(
                                (field) =>
                                    !field.accessor &&
                                    replaced.has(field.sourceName),
                            )
                            .map((field) => field.sourceName),
                    );
                    const spreadProperties =
                        this.context.bindings.recordPropertiesAreCurrent(spread)
                            ? spread.recordProperties
                            : undefined;
                    if (!spreadProperties) knownProperties = undefined;
                    for (const name of this.copyStructOwnProperties(
                        { cpp: cppName, type: dataType },
                        spread,
                        spread.dataType,
                        spreadSource,
                        "spread",
                        {
                            excludedKeys,
                            fresh: (field) => !assigned.has(field),
                            stored: literal,
                        },
                    )) {
                        assigned.add(name);
                    }
                    if (knownProperties && spreadProperties) {
                        for (const field of this.context.dataTypes.structFields(
                            spread.dataType.name,
                            property,
                            "accessors",
                        )) {
                            if (excludedKeys.has(field.sourceName)) continue;
                            trackKnownField(
                                field.sourceName,
                                fieldOf(field.sourceName, property),
                                spreadProperties[field.sourceName],
                            );
                        }
                    }
                    continue;
                }
                if (
                    spread.kind === "data" &&
                    spread.dataType?.kind === "optional" &&
                    spread.dataType.inner.kind === "struct"
                ) {
                    knownProperties = undefined;
                    declareDefault();
                    const innerType = spread.dataType.inner;
                    created.push({ struct: innerType.name, maybe: true });
                    const pinned = this.context.bindings.pinValueToTemporary(
                        spread,
                        "spread_optional",
                        spreadSource,
                    );
                    const present = this.presentOptionalValue(
                        pinned,
                        innerType,
                    );
                    const excludedKeys = new Set(
                        this.context.dataTypes
                            .structFields(innerType.name, property, "accessors")
                            .filter(
                                (field) =>
                                    !field.accessor &&
                                    replaced.has(field.sourceName),
                            )
                            .map((field) => field.sourceName),
                    );
                    const copiedFields = new Set<string>();
                    this.context.emit(
                        `if (${optionalPresentCpp(pinned.cpp)}) {`,
                    );
                    for (const name of this.copyStructOwnProperties(
                        { cpp: cppName, type: dataType },
                        present,
                        innerType,
                        spreadSource,
                        "spread",
                        {
                            excludedKeys,
                            fresh: (field) => !assigned.has(field),
                            stored: literal,
                        },
                    ))
                        copiedFields.add(name);
                    this.context.emit("}");
                    for (const name of copiedFields) assigned.add(name);
                    continue;
                }
                // A record of a key union owns each member's key, in the
                // union's order: its slots.
                if (
                    spread.kind === "data" &&
                    spread.dataType?.kind === "enummap"
                ) {
                    knownProperties = undefined;
                    declareDefault();
                    for (const [name, slot] of this.enumMapEntries(
                        spread,
                        spreadSource,
                    )) {
                        created.push({ key: name });
                        if (!replaced.has(name))
                            assign(name, slot, property, spreadSource);
                    }
                    continue;
                }
                // A parsed document copies keys its type does not declare.
                if (isJsonValue(spread)) this.requireDocumentRecord(dataType);
                this.context.fail(
                    property,
                    "Object spread requires a compile-time record or native struct of the target type.",
                );
            }
            refuseProtoSetter(property, (node, message) =>
                this.context.fail(node, message),
            );
            const key = this.runtimeKey(property);
            if (key && ts.isPropertyAssignment(property)) {
                knownProperties = undefined;
                declareDefault();
                created.push({ unordered: true });
                for (const name of this.emitKeyedFieldWrite(
                    cppName + member,
                    dataType,
                    key,
                    property.initializer,
                    property,
                ))
                    assigned.add(name);
                continue;
            }
            if (ts.isPropertyAssignment(property)) {
                declareDefault();
                const field = fieldOf(this.knownKey(property.name), property);
                created.push({ key: field.sourceName });
                trackKnownField(
                    field.sourceName,
                    field,
                    knownProperties &&
                        !this.context.evaluationOrder.writesStorage(
                            property.initializer,
                        )
                        ? this.context.probeEmission(
                              () => {
                                  try {
                                      return this.context.compileValue(
                                          property.initializer,
                                      );
                                  } catch (error) {
                                      if (error instanceof CompileError)
                                          return undefined;
                                      throw error;
                                  }
                              },
                              () => false,
                          )
                        : undefined,
                );
                this.context.emit({
                    kind: "expression",
                    code: store(
                        field,
                        this.compileForSink(property.initializer, field.type),
                    ),
                });
                assigned.add(field.name);
                continue;
            }
            if (ts.isShorthandPropertyAssignment(property)) {
                declareDefault();
                const field = fieldOf(property.name.text, property);
                created.push({ key: field.sourceName });
                trackKnownField(
                    field.sourceName,
                    field,
                    knownProperties
                        ? this.context.bindings.lookupOptional(property.name)
                        : undefined,
                );
                this.context.emit({
                    kind: "expression",
                    code: store(
                        field,
                        this.compileForSink(property.name, field.type),
                    ),
                });
                assigned.add(field.name);
                continue;
            }
            // A method that does not read its home object is a stored
            // function written in source order.
            if (
                ts.isMethodDeclaration(property) &&
                !homeObjectMembers(literal).has(property)
            ) {
                const name = propertyKey(property.name);
                const field =
                    name === undefined ? undefined : fieldOf(name, property);
                if (field?.type.kind === "function") {
                    declareDefault();
                    created.push({ key: field.sourceName });
                    this.context.recordProxies.requireIndependentFunction(
                        field,
                        property,
                    );
                    this.context.emit({
                        kind: "expression",
                        code: store(
                            field,
                            this.context.compileStoredDataFunction(
                                property,
                                field.type,
                                undefined,
                                false,
                            ),
                        ),
                    });
                    assigned.add(field.name);
                    if (knownProperties)
                        delete knownProperties[field.sourceName];
                    continue;
                }
            }
            this.context.fail(
                property,
                "Spread struct literals support plain property overrides and methods that do not read 'this'.",
            );
        }
        declareDefault();
        this.noteLiteralCreation(literal, dataType, created);
        // An absent optional field keeps the default the declaration
        // stored, as a struct literal omitting it does; so does a lacked
        // field the next statements define, a placeholder until then.
        const fields = this.context.dataTypes.structFields(
            dataType.name,
            literal,
            "accessors",
        );
        const lacked = fields.filter(
            // A `?` field holding a nullable reference or function is
            // absent in its default storage.
            (field) =>
                field.type.kind !== "optional" &&
                !field.optionalProperty &&
                !field.defaultWhenMissing &&
                !assigned.has(field.name),
        );
        if (!this.lackedFieldsDefinedOnDeclaration(literal, lacked)) {
            this.context.dataTypes.requireViewConstruction(literal);
            this.context.fail(
                literal,
                `Struct literal is missing field '${lacked[0]!.name}'.`,
            );
        }
        return knownProperties && Object.keys(knownProperties).length > 0
            ? knownProperties
            : undefined;
    }

    /**
     * Assigns to a data-typed local by name (`currentMode = mode`).
     *
     * Scalars are native values. A vector is `js::Array`, whose copy
     * assignment copies its shared storage identity: aliases of the old
     * array keep the old object while the rebound name takes the right-hand
     * array, exactly like JavaScript. Value-backed structs and borrowed views
     * still cannot be rebound because their C++ assignment would copy
     * instead; declarations select owning storage for rebound bindings. A
     * stored function is immutable after creation, so copying its
     * `std::function` target preserves JavaScript's observable semantics.
     */
    private emitLocalDataAssignment(
        expression: ts.BinaryExpression,
        left: ts.Identifier,
    ): boolean {
        // Resolved as a read: the write-mode ownership rules guard
        // against a write through a copy reaching its container, which
        // is a question only aggregates raise. A `let` holding a tag or
        // a handle is a plain copy in both languages, and the scalar
        // check below is what keeps aggregates out.
        const target = this.compileDataPath(left, "read");
        if (
            target?.absenceTagStorageCpp !== undefined &&
            target.absenceTagType !== undefined
        ) {
            // A tagged binding takes the value and which absent value it is.
            this.context.emit({
                kind: "expression",
                code: `${target.absenceTagStorageCpp} = ${this.compileForSink(expression.right, target.absenceTagType)};`,
            });
            return true;
        }
        if (
            (target?.kind !== "data" &&
                target?.kind !== "promise" &&
                target?.eventStorageCpp === undefined &&
                !(
                    target?.dataType?.kind === "handle" &&
                    target.dataType.ownedEngine
                )) ||
            !target.dataType
        ) {
            return false;
        }
        const kind = target.dataType.kind;
        // An empty optional slot filled from a literal or an absence takes
        // fresh storage that no alias names.
        const right = this.context.unwrap(expression.right);
        const freshOptional =
            target.dataType.kind === "optional" &&
            (ts.isObjectLiteralExpression(right) ||
                ts.isArrayLiteralExpression(right) ||
                this.context.symbols.isNullishLiteral(right));
        // A new object no alias names (a literal, or a call whose callee
        // returns only such objects) is itself the copy a struct slot takes.
        const freshRecord =
            target.dataType.kind === "struct" &&
            yieldsFreshObject(this.context.checker, right);
        // The right side lowered alone, a refusal as undefined; `keep`
        // decides whether what it emitted stays.
        const probeRight = (keep: (value: Value | undefined) => boolean) =>
            this.context.probeEmission(
                () =>
                    unlessRefused(() =>
                        this.context.compileValue(expression.right),
                    ),
                keep,
            );
        if (
            kind !== "function" &&
            !reseatsOnAssignment(target.dataType, (name) =>
                this.context.dataTypes.isReferenceStruct(name),
            ) &&
            !freshOptional &&
            !freshRecord
        ) {
            this.requireNumericSlot(
                probeRight(() => false),
                target.dataType,
                expression.right,
            );
            this.context.fail(
                expression,
                `'${left.text}' holds a ${kind}; rebinding it would copy in native code where JavaScript would alias, so assign through a field or element instead.`,
            );
        }
        // The struct sink lowers a call or a name once, as the value it
        // stores, and classifies that value; any other right side is
        // probed for the local's storage first.
        const structLocal =
            target.dataType.kind === "struct" ? left : undefined;
        if (
            structLocal &&
            !structSinkLowersWhole(this.context.unwrap(expression.right))
        )
            this.requireStructSourceStorage(
                structLocal,
                expression.right,
                probeRight(outsideStructStorage),
            );
        // Preserve the evaluated text fact across a scalar store; replaying
        // its source cannot recover facts from every lowered helper chain.
        const textValue =
            kind === "string"
                ? this.context.compileValue(expression.right)
                : undefined;
        const value = textValue
            ? {
                  cpp: this.compileKnownValueForSink(
                      textValue,
                      target.dataType,
                      expression.right,
                  ),
                  constructedArray: false,
              }
            : this.compileAssignmentSink(
                  expression.right,
                  target.dataType,
                  structLocal,
              );
        const storage =
            target.resourceStorageCpp ?? target.eventStorageCpp ?? target.cpp;
        // Storage assigned its own read keeps the value it holds; C++
        // diagnoses the self-assignment.
        if (value.cpp !== storage || !isCppPath(storage))
            this.context.emit({
                kind: "expression",
                code: `${storage} = ${value.cpp};`,
            });
        const rebound = this.context.recordDataAssignmentMetadata(
            target,
            expression.right,
            left,
            value.constructedArray,
            textValue,
        );
        if (!rebound) this.invalidateStaticElements(target);
        return true;
    }

    /**
     * `delete object[key]` removes a dictionary entry; `delete object.field`
     * clears an optional struct field or drops a compile-time record's
     * property. Anything else has no native removal to lower to.
     */
    public emitDelete(expression: ts.DeleteExpression): void {
        const target = this.context.unwrap(expression.expression);
        if (
            ts.isPropertyAccessExpression(target) &&
            ts.isPropertyAccessExpression(target.expression) &&
            target.expression.name.text === "dataset"
        ) {
            const element = this.context.compileValue(
                target.expression.expression,
            );
            if (element.kind === "ui-element") {
                this.context.emit({
                    kind: "expression",
                    code: `${uiRemoveAttributeCpp(
                        this.context.requireEngine(element, expression),
                        element.cpp,
                        this.context.cppString(
                            uiDatasetAttribute(target.name.text),
                        ),
                    )};`,
                });
                return;
            }
        }
        if (ts.isElementAccessExpression(target)) {
            const recordOwner = ts.isIdentifier(target.expression)
                ? this.context.bindings.lookupOptional(target.expression)
                : undefined;
            if (recordOwner?.kind === "record") {
                const key = this.context.compileValue(
                    target.argumentExpression,
                );
                if (recordOwner.moduleNamespace)
                    this.context.fail(
                        expression,
                        "Module namespace properties are read-only.",
                    );
                if (key.staticString === undefined) {
                    this.context.fail(
                        target.argumentExpression,
                        "Deleting a compile-time record property requires a static key.",
                        "static-value-required",
                    );
                }
                this.requireRuntimeRecordStorage(
                    recordOwner,
                    target.expression,
                );
                deleteRecordProperty(recordOwner, key.staticString);
                return;
            }
            let owner =
                this.compileDataPath(target.expression, "read") ??
                this.context.compileValue(target.expression);
            if (owner.kind === "data") {
                if (owner.dataType?.kind === "struct")
                    this.context.dataTypes.markStoredObjectReferences(
                        owner.dataType,
                    );
                owner = this.context.bindings.pinValueToTemporary(
                    owner,
                    "delete_owner",
                    target.expression,
                );
            }
            const key = pinOperand(
                this.context,
                this.context.compileValue(target.argumentExpression),
                target.argumentExpression,
                "delete_key",
            );
            const narrowed =
                owner.kind === "data"
                    ? this.narrowOptional(owner, target.expression)
                    : undefined;
            if (narrowed?.dataType?.kind === "map") {
                this.context.reachJsData();
                const keyCpp = this.compileKnownValueForSink(
                    key,
                    narrowed.dataType.key,
                    target.argumentExpression,
                );
                this.context.emit({
                    kind: "expression",
                    code: `static_cast<void>(${narrowed.cpp}.erase(${keyCpp}));`,
                });
                this.context.bindings.invalidateRecordProperties(narrowed);
                return;
            }
            // A parsed document deletes its own property; a borrowed native
            // object or an array refuses at run time.
            if (narrowed && isJsonValue(narrowed)) {
                this.context.reachJson();
                const keyCpp =
                    key.kind === "number" || key.dataType?.kind === "number"
                        ? `bbl::js::number_to_string(${key.cpp})`
                        : this.compileKnownValueForSink(
                              key,
                              { kind: "string" },
                              target.argumentExpression,
                          );
                this.context.emit({
                    kind: "expression",
                    code: `${narrowed.cpp}.remove(${keyCpp});`,
                });
                return;
            }
            // A key generation knows (a literal, or a specialized key
            // parameter) names one optional struct field.
            const staticKey = this.elementKeyName(target, key);
            if (
                staticKey !== undefined &&
                narrowed?.dataType?.kind === "struct"
            ) {
                this.context.emitDiscardedValue(key);
                this.deleteStructField(
                    narrowed,
                    narrowed.dataType,
                    staticKey,
                    target,
                );
                return;
            }
            if (narrowed?.dataType?.kind === "struct") {
                const receiver = narrowed;
                const type = narrowed.dataType;
                const keyType = this.context.checker.getTypeAtLocation(
                    target.argumentExpression,
                );
                const possibleKeys =
                    unionMembers(keyType).length > 1
                        ? stringLiteralValues(keyType)
                        : undefined;
                const fields = this.context.dataTypes
                    .structFields(type.name, target, "accessors")
                    .filter(
                        (field) =>
                            !possibleKeys || possibleKeys.has(field.sourceName),
                    );
                const keyCpp = this.compileKnownValueForSink(
                    key,
                    { kind: "string" },
                    target.argumentExpression,
                );
                this.context.emit({
                    kind: "expression",
                    code: `static_cast<void>(*(${receiver.cpp}));`,
                });
                for (const field of fields)
                    this.emitGuardedStore(
                        `${keyCpp} == ${this.context.cppString(field.sourceName)}`,
                        () =>
                            this.deleteStructField(
                                receiver,
                                type,
                                field.sourceName,
                                target,
                            ),
                    );
                return;
            }
        }
        if (ts.isPropertyAccessExpression(target)) {
            const recordOwner = this.context.probeEmission(() =>
                this.context.resolveRecordValue(target.expression),
            );
            if (recordOwner?.kind === "record") {
                if (recordOwner.moduleNamespace)
                    this.context.fail(
                        expression,
                        "Module namespace properties are read-only.",
                    );
                this.requireRuntimeRecordStorage(
                    recordOwner,
                    target.expression,
                );
                deleteRecordProperty(recordOwner, target.name.text);
                return;
            }
            const owner =
                this.compileDataPath(target.expression, "read") ??
                this.context.compileValue(target.expression);
            if (owner?.kind === "data" && isJsonValue(owner)) {
                this.context.reachJson();
                this.context.emit({
                    kind: "expression",
                    code: `${owner.cpp}.remove(${this.context.cppString(target.name.text)});`,
                });
                return;
            }
            if (owner?.dataType?.kind === "struct") {
                this.deleteStructField(
                    owner,
                    owner.dataType,
                    target.name.text,
                    target,
                );
                return;
            }
            if (owner?.dataType?.kind === "map" && owner.dataType.dictionary) {
                this.context.reachJsData();
                this.context.emit({
                    kind: "expression",
                    code: `static_cast<void>(${owner.cpp}.erase(${this.context.cppString(target.name.text)}));`,
                });
                this.context.bindings.invalidateRecordProperties(owner);
                return;
            }
            const field = this.compileDataPath(target, "write");
            if (field) {
                const property = this.context.checker.getPropertyOfType(
                    this.context.checker.getTypeAtLocation(target.expression),
                    target.name.text,
                );
                this.deleteSlot(
                    field,
                    property !== undefined &&
                        (property.flags & ts.SymbolFlags.Optional) !== 0,
                    target.name.text,
                    target,
                );
                return;
            }
        }
        this.context.fail(
            expression,
            "delete is lowered for dictionary entries, optional struct fields and compile-time record properties.",
        );
    }

    /** `delete owner[key]` for a key generation knows: the `?` field's storage empties. */
    private requireRuntimeRecordStorage(
        owner: Value,
        expression: ts.Expression,
    ): void {
        if (!this.context.isInRuntimeControlFlow()) return;
        const declaration = this.context.bindings.recordDeclaration(
            owner,
            expression,
        );
        if (declaration && !this.context.dynamicBindings.has(declaration))
            throw new DynamicBindingStorageRequired(declaration, "source");
        this.context.fail(
            expression,
            "A compile-time record cannot be edited from runtime control flow.",
            "static-value-required",
        );
    }

    private deleteStructField(
        owner: Value,
        type: DataType<"struct">,
        key: string,
        node: ts.Node,
    ): void {
        if (this.context.dataTypes.lacksRecordProperty(type.name, key)) {
            if (this.context.dataTypes.isReferenceStruct(type.name))
                this.context.emit({
                    kind: "expression",
                    code: `static_cast<void>(*(${owner.cpp}));`,
                });
            else this.context.emitDiscardedValue(owner);
            return;
        }
        const field = this.context.dataTypes.structField(
            type.name,
            key,
            node,
            "accessors",
        );
        // A `?` property's accessor slot empties unless it is nonconfigurable,
        // where strict code's delete throws.
        if (field.accessor && slotHoldsOwnPresence(field)) {
            this.context.reachJsData();
            this.context.emit({
                kind: "expression",
                code: `if (!${owner.cpp}${this.context.dataTypes.memberAccess(type.name)}${field.name}.erase()) std::rethrow_exception(bbl::js::make_error("TypeError", ${this.context.cppString(`Cannot delete property '${key}' of #<Object>`)}, std::exception_ptr{}));`,
            });
            this.context.bindings.invalidateRecordProperties(owner);
            return;
        }
        if (field.accessor)
            this.context.fail(
                node,
                "Deleting an accessor property requires dynamic property descriptors.",
            );
        if (!field.optionalProperty) {
            const demand = this.context.dataTypes.documentRecordDemand(
                type.name,
            );
            if (demand) throw new NativeRecordStorageRequired(demand);
            this.context.fail(
                node,
                `'${key}' is a required field of its type; only an optional field can be deleted.`,
            );
        }
        this.deleteSlot(
            this.leafValue(
                `${owner.cpp}${this.context.dataTypes.memberAccess(type.name)}${field.name}`,
                field.type,
            ),
            field.optionalProperty === true,
            key,
            node,
        );
        this.context.bindings.invalidateRecordProperties(owner);
    }

    /**
     * Empties the slot of a deleted property, which is then absent: optional
     * storage empties, and a `?` property's shared object or function becomes
     * its null. Storage with no absent state for the property refuses.
     */
    private deleteSlot(
        slot: Value,
        optionalProperty: boolean,
        key: string,
        node: ts.Node,
    ): void {
        const type = slot.dataType;
        if (
            optionalProperty &&
            slot.absenceTagType &&
            slot.absenceTagStorageCpp
        ) {
            this.context.emit({
                kind: "expression",
                code: `${slot.absenceTagStorageCpp} = ${this.context.dataTypes.cppType(slot.absenceTagType)}{};`,
            });
            this.invalidateStaticElements(slot);
            return;
        }
        if (
            type?.kind !== "optional" &&
            !(
                optionalProperty &&
                (type?.kind === "function" ||
                    type?.kind === "json" ||
                    (type?.kind === "struct" &&
                        this.context.dataTypes.isReferenceStruct(type.name)))
            )
        )
            return this.context.fail(
                node,
                `'${key}' is a required field of its type; only an optional field can be deleted.`,
            );
        if (type.kind === "optional") this.context.reachJsData();
        this.context.emit({
            kind: "expression",
            code: `${slot.cpp} = ${this.context.dataTypes.absentValue(type)};`,
        });
        this.invalidateStaticElements(slot);
    }

    /** `key in object` as a condition. */
    public compileInOperator(expression: ts.BinaryExpression): string {
        if (ts.isPrivateIdentifier(expression.left)) {
            return this.context.classLowerer.compileBrandCheck(expression);
        }
        return this.compileMembership(expression.right, expression.left, "in");
    }

    public compileMembership(
        ownerNode: ts.Expression,
        keyNode: ts.Expression,
        operator: "in" | "Object.hasOwn",
    ): string {
        const compileKey = (): Value =>
            pinOperand(
                this.context,
                this.context.compileValue(keyNode),
                keyNode,
                "property_key",
            );
        const compileOwner = (): Value => {
            const value = this.context.compileValue(ownerNode);
            if (
                value.dataType?.kind === "struct" ||
                (value.dataType?.kind === "optional" &&
                    value.dataType.inner.kind === "struct")
            )
                this.context.dataTypes.markStoredObjectReferences(
                    value.dataType,
                );
            if (value.kind === "record") return value;
            return this.context.bindings.pinValueToTemporary(
                value,
                "property_owner",
                ownerNode,
            );
        };
        let owner: Value;
        let key: Value;
        if (operator === "in") {
            key = compileKey();
            owner = compileOwner();
        } else {
            owner = compileOwner();
            key = compileKey();
        }
        const present = this.narrowOptional(owner, ownerNode);
        if (
            present.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(present.dataType.name)
        )
            this.context.emit({
                kind: "expression",
                code: `static_cast<void>(*(${present.cpp}));`,
            });
        return this.membershipCpp(owner, ownerNode, key, keyNode, operator);
    }

    /**
     * Whether `owner` carries `key`, as a condition. A compile-time record
     * answers from its properties and a dictionary from its native
     * membership. A struct answers from its type: a
     * required field is always present and a `?` one is present when it
     * holds a value. `in` additionally includes Object.prototype names.
     */
    public membershipCpp(
        owner: Value,
        ownerNode: ts.Expression,
        key: Value,
        keyNode: ts.Expression,
        operator: "in" | "Object.hasOwn",
    ): string {
        refuseErrorReflection(this.context, owner, ownerNode);
        const narrowed =
            owner.kind === "data"
                ? this.narrowOptional(owner, ownerNode)
                : owner;
        if (
            (operator === "Object.hasOwn" || key.staticString === undefined) &&
            (narrowed.classDeclaration ||
                (narrowed.dataType?.kind === "struct" &&
                    this.context.dataTypes.isClassStruct(
                        narrowed.dataType.name,
                    )))
        )
            this.context.fail(
                ownerNode,
                "Dynamic or own membership of class instances requires represented prototype descriptors.",
            );
        // LightBase's discriminator is absent on loadGltf's synthetic SceneNode.
        if (
            operator === "in" &&
            (key.staticString === "material" || key.staticString === "_gpu")
        ) {
            if (narrowed.kind === "mesh") return "true";
            if (
                narrowed.kind === "asset-root" ||
                narrowed.kind === "transform-node"
            )
                return "false";
            if (narrowed.kind === "scene-node")
                return `std::holds_alternative<bbl::MeshHandle>(${narrowed.cpp})`;
        }
        // A native node is a mesh, a transform node or an asset root: each
        // carries the pin's SceneNode members.
        const nativeNode =
            operator === "in" &&
            ["mesh", "scene-node", "transform-node", "asset-root"].includes(
                narrowed.kind,
            );
        if (
            nativeNode &&
            (key.staticString === "children" ||
                key.staticString === "rotationQuaternion")
        )
            return "true";
        if (nativeNode && key.staticString === "thinInstances") {
            this.context.reachFeature("scene:node-transforms", ownerNode);
            const engine = this.context.requireEngine(narrowed, ownerNode);
            return sceneNodeThinInstancesInCpp(engine, narrowed.cpp);
        }
        // LightBase's discriminator: a native node is never a light.
        if (operator === "in" && key.staticString === "lightType") {
            if (nativeNode) return "false";
            if (narrowed.kind === "light") return "true";
        }
        const added =
            key.staticString === undefined
                ? undefined
                : this.context.engineObjectProperties.membershipCpp(
                      narrowed,
                      key.staticString,
                      ownerNode,
                  );
        if (added) return added;
        if (narrowed.kind === "record") {
            const keys = [
                ...new Set(
                    [
                        narrowed.recordProperties,
                        narrowed.recordMethods,
                        narrowed.recordGetters,
                        narrowed.recordSetters,
                    ].flatMap((fields) => Object.keys(fields ?? {})),
                ),
            ];
            // A key a conditional spread wrote is own while its value is.
            const ownWhile = (key: string): string | undefined => {
                const property = narrowed.recordProperties?.[key];
                return property
                    ? this.recordMemberEntry(key, property, ownerNode).presence
                          ?.ownCpp
                    : undefined;
            };
            // A class instance also inherits its classes' methods and
            // accessors.
            const prototypeKeys =
                operator === "in" && narrowed.classDeclaration
                    ? classPrototypeKeys(
                          classMemberTable(
                              this.context.checker,
                              narrowed.classDeclaration,
                          ),
                      )
                    : new Set<string>();
            const inherited = (key: string): boolean =>
                operator === "in" &&
                (Object.hasOwn(Object.prototype, key) ||
                    prototypeKeys.has(key));
            if (key.staticString !== undefined) {
                if (
                    keys.includes(key.staticString) &&
                    !inherited(key.staticString)
                )
                    return ownWhile(key.staticString) ?? "true";
                return String(
                    keys.includes(key.staticString) ||
                        inherited(key.staticString),
                );
            }
            const name = this.membershipStringKeyCpp(key, keyNode);
            const tests = keys.map((key) => {
                const test = `${name} == ${this.context.cppString(key)}`;
                const present = ownWhile(key);
                return present ? `(${test} && ${present})` : test;
            });
            if (operator === "in") {
                this.context.reachJsData();
                tests.push(`bbl::js::object_prototype_has_property(${name})`);
            }
            return tests.length ? `(${tests.join(" || ")})` : "false";
        }
        const dataType = narrowed.dataType;
        if (isJsonValue(narrowed)) {
            const keyCpp =
                key.kind === "number" || key.dataType?.kind === "number"
                    ? `bbl::js::number_to_string(${key.cpp})`
                    : this.compileKnownValueForSink(
                          key,
                          { kind: "string" },
                          keyNode,
                      );
            return `${narrowed.cpp}.${operator === "in" ? "has_property" : "has_own"}(${keyCpp})`;
        }
        if (narrowed.kind === "data" && dataType?.kind === "map") {
            this.context.reachJsData();
            const keyCpp = this.compileKnownValueForSink(
                key,
                dataType.key,
                keyNode,
            );
            return `${narrowed.cpp}.has(${keyCpp})`;
        }
        // A closed record of a key union owns every member's key.
        if (narrowed.kind === "data" && dataType?.kind === "enummap") {
            this.context.emitDiscardedValue(narrowed);
            const members = this.context.dataTypes.enumMembers(
                dataType.enumName,
            );
            const inherited =
                operator === "in"
                    ? (name: string): boolean =>
                          Object.hasOwn(Object.prototype, name)
                    : (): boolean => false;
            if (key.staticString !== undefined)
                return String(
                    members.includes(key.staticString) ||
                        inherited(key.staticString),
                );
            const name = this.membershipStringKeyCpp(key, keyNode);
            const tests = members.map(
                (member) => `${name} == ${this.context.cppString(member)}`,
            );
            if (operator === "in") {
                this.context.reachJsData();
                tests.push(`bbl::js::object_prototype_has_property(${name})`);
            }
            return tests.length ? `(${tests.join(" || ")})` : "false";
        }
        if (narrowed.kind === "data" && dataType?.kind === "struct") {
            if (
                this.context.dataTypes.structCall(dataType.name) &&
                (key.staticString === undefined ||
                    [
                        "name",
                        "length",
                        "prototype",
                        "arguments",
                        "caller",
                    ].includes(key.staticString) ||
                    (operator === "in" &&
                        ["call", "apply", "bind"].includes(key.staticString)))
            )
                this.context.fail(
                    keyNode,
                    "Function intrinsic property membership requires represented function metadata.",
                );
            if (key.staticString === undefined) {
                this.context.dataTypes.requireStoredRecordProperties(
                    dataType.name,
                    ownerNode,
                );
                const keyCpp = this.membershipStringKeyCpp(key, keyNode);
                const fields = this.context.dataTypes.structFields(
                    dataType.name,
                    ownerNode,
                    "accessors",
                );
                const tests = fields.map((field) => {
                    const present = this.structFieldMembershipCpp(
                        narrowed.cpp,
                        dataType.name,
                        field,
                        ownerNode,
                    );
                    return `(${keyCpp} == ${this.context.cppString(field.sourceName)} && (${present}))`;
                });
                if (operator === "in") {
                    this.context.reachJsData();
                    tests.push(
                        `bbl::js::object_prototype_has_property(${keyCpp})`,
                    );
                }
                return tests.length ? `(${tests.join(" || ")})` : "false";
            }
            const field = this.context.dataTypes.findStructField(
                dataType.name,
                key.staticString,
                ownerNode,
            );
            if (!field) {
                const classDeclaration = this.context.dataTypes.classStruct(
                    dataType.name,
                )?.declaration;
                if (
                    operator === "in" &&
                    (Object.hasOwn(Object.prototype, key.staticString) ||
                        (classDeclaration !== undefined &&
                            classPrototypeKeys(
                                classMemberTable(
                                    this.context.checker,
                                    classDeclaration,
                                ),
                            ).has(key.staticString)))
                )
                    return "true";
                this.context.dataTypes.requireStoredRecordProperties(
                    dataType.name,
                    ownerNode,
                    key.staticString,
                );
                this.context.dataTypes.absentRecordProperty(
                    dataType.name,
                    key.staticString,
                    ownerNode,
                );
                return "false";
            }
            return this.structFieldMembershipCpp(
                narrowed.cpp,
                dataType.name,
                field,
                ownerNode,
            );
        }
        // An array's own keys are its indices and its length; `in` also
        // reaches Array.prototype's and Object.prototype's members.
        const indexed = this.membershipArrayOwner(narrowed);
        if (indexed !== undefined) {
            if (key.staticString !== undefined) {
                const name = key.staticString;
                const index = keyIndex(name);
                if (name === "length") return "true";
                if (index !== undefined) {
                    this.context.reachJsData();
                    return `bbl::js::array_has_index(${indexed}, ${doubleLiteral(index)})`;
                }
                return String(
                    operator === "in" &&
                        (name in Array.prototype ||
                            Object.hasOwn(Object.prototype, name)),
                );
            }
            if (key.kind === "number" || key.dataType?.kind === "number") {
                this.context.reachJsData();
                return `bbl::js::array_has_index(${indexed}, ${this.context.castNumber(key, "double")})`;
            }
            return this.context.fail(
                keyNode,
                "Membership of an array takes a number or a generation-known string key.",
            );
        }
        // A platform object's members are its interface's, on its prototype
        // chain: `in` finds each, and none is an own property.
        const platformInterface = platformObjectInterfaces[narrowed.kind];
        if (platformInterface !== undefined) {
            if (key.staticString === undefined)
                return this.context.fail(
                    keyNode,
                    `Membership of a ${platformInterface} takes a generation-known string key.`,
                );
            if (operator !== "in") return "false";
            const type = libraryInterfaceType(
                this.context.checker,
                platformInterface,
            );
            if (!type)
                return this.context.fail(
                    ownerNode,
                    `The ${platformInterface} interface has no library declaration.`,
                );
            return String(
                type.getProperty(key.staticString) !== undefined ||
                    Object.hasOwn(Object.prototype, key.staticString),
            );
        }
        return this.context.fail(
            ownerNode,
            operator === "in"
                ? "'in' is decided for compile-time records, dictionaries, structs and arrays."
                : "Object.hasOwn is decided for compile-time records, dictionaries, structs and arrays.",
        );
    }

    /**
     * What `bbl::js::array_has_index` tests an array-like owner's index
     * against: a container, or a static tuple's length.
     */
    private membershipArrayOwner(owner: Value): string | undefined {
        if (owner.kind === "tuple" && owner.tupleElements) {
            this.context.emitDiscardedValue(owner);
            return doubleLiteral(owner.tupleElements.length);
        }
        const type = owner.kind === "data" ? owner.dataType : undefined;
        if (
            type?.kind === "vector" ||
            type?.kind === "span" ||
            (type !== undefined && isTypedArrayType(type))
        )
            return owner.cpp;
        return undefined;
    }

    private membershipStringKeyCpp(key: Value, node: ts.Expression): string {
        if (key.nativeBinding && isStringValue(key)) return key.cpp;
        const name = this.context.allocateTemporaryCppName("property_key");
        this.context.emit({
            kind: "declaration",
            type: "const std::string",
            name,
            initializer: this.compileKnownValueForSink(
                key,
                { kind: "string" },
                node,
            ),
            attributes: "[[maybe_unused]] ",
        });
        return name;
    }

    private structFieldMembershipCpp(
        ownerCpp: string,
        structName: string,
        field: DataStructField,
        node: ts.Node,
    ): string {
        // A union arm's field is own when the record's tags select an arm
        // declaring it.
        if (field.presentForTags && field.type.kind === "undefined")
            this.context.fail(
                node,
                "A tagged undefined field requires its discriminant for own-property membership.",
            );
        const presence = this.context.dataTypes.ownPresence(
            structName,
            field,
            ownerCpp,
            this.context.dataTypes.memberAccess(structName),
            node,
        );
        if (presence === undefined) return "true";
        this.context.reachJsData();
        return presence.ownCpp;
    }

    /**
     * A struct read by a string key, as a dictionary of its fields: one field
     * type in common, the selected field's value, or absent for a key no
     * field has. Writes need dynamic object storage.
     */
    private fixedFieldDictionaryRead(
        owner: Value,
        dataType: DataType<"struct">,
        access: ts.ElementAccessExpression,
        mode: "read" | "write",
    ): Value {
        if (mode === "write") {
            const demand = this.context.dataTypes.documentRecordDemand(
                dataType.name,
                access.expression,
            );
            if (demand) throw new NativeRecordStorageRequired(demand);
            this.context.fail(
                access,
                "Writing through an open dictionary view of fixed fields requires dynamic object storage.",
            );
        }
        const fields = this.context.dataTypes.structFields(
            dataType.name,
            access,
            "accessors",
        );
        const common = fields[0]?.type;
        this.context.dataTypes.markStoredObjectReferences(dataType);
        const receiver = this.context.bindings.pinValueToTemporary(
            owner,
            "dictionary_view",
            access.expression,
        );
        if (
            !common ||
            common.kind === "optional" ||
            common.kind === "json" ||
            fields.some((field) => !dataTypesEqual(field.type, common))
        ) {
            const cpp = this.compileKnownValueForSink(
                receiver,
                { kind: "json" },
                access.expression,
            );
            return compileJsonElementRead(
                this.context,
                this.leafValue(cpp, { kind: "json" }),
                access.argumentExpression,
            );
        }
        const key = this.compileForSink(access.argumentExpression, {
            kind: "string",
        });
        const parameter = this.context.allocateTemporaryCppName("property_key");
        const arrow = this.context.dataTypes.memberAccess(dataType.name);
        const resultType = this.context.dataTypes.nullableType(common, true);
        const resultCpp = this.context.dataTypes.cppType(resultType);
        this.context.reachJsData();
        return {
            ...this.leafValue(
                `([&](const std::string& ${parameter}) -> ${resultCpp} { ` +
                    fields
                        .map((field) => {
                            const value = this.leafValue(
                                `${receiver.cpp}${arrow}${field.name}${field.accessor ? ".get()" : ""}`,
                                field.type,
                            );
                            return `if (${parameter} == ${this.context.cppString(field.sourceName)}) return ${this.compileKnownValueForSink(value, resultType, access)};`;
                        })
                        .join(" ") +
                    ` return ${this.context.dataTypes.absentValue(resultType)}; })(${key})`,
                resultType,
            ),
            preserveUncheckedLookup: true,
            nativeCaptures: receiver.nativeCaptures ?? [],
        };
    }

    /**
     * Whether the checker declares `expression` as a string-keyed
     * dictionary: a `Record<string, T>` alias or an object type carrying a
     * string index signature. Read off the type alone, so asking costs no
     * emission and allocates nothing.
     */
    public declaredAsDictionary(expression: ts.Expression): boolean {
        const type = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(expression),
        );
        if ((type.flags & ts.TypeFlags.Object) === 0) {
            return false;
        }
        if (libraryName(type.aliasSymbol) === "Record") {
            const [key] = type.aliasTypeArguments ?? [];
            return key !== undefined && (key.flags & ts.TypeFlags.String) !== 0;
        }
        return (
            this.context.checker.getIndexInfoOfType(
                type,
                ts.IndexKind.String,
            ) !== undefined
        );
    }

    /**
     * The map owner and key shared by dictionary reads and writes. Asked of the
     * checker first, so a struct field store never pays for a probe that
     * resolves its owner and discards it.
     */
    private dictionaryEntry(
        left: ts.Expression,
        retainOwner = false,
    ):
        | { owner: Value; dataType: DataType & { kind: "map" }; keyCpp: string }
        | undefined {
        if (
            !ts.isElementAccessExpression(left) &&
            !ts.isPropertyAccessExpression(left)
        )
            return undefined;
        const root = this.context.unwrap(left.expression);
        const represented = ts.isIdentifier(root)
            ? this.context.bindings.lookupOptional(root)?.dataType
            : undefined;
        if (
            !(represented?.kind === "map" && represented.dictionary) &&
            !this.declaredAsDictionary(left.expression)
        )
            return undefined;
        let owner = this.context.probeEmission(() => {
            const path =
                this.compileDataPath(left.expression, "read") ??
                (retainOwner
                    ? this.context.compileValue(left.expression)
                    : undefined);
            const candidate =
                path?.kind === "data"
                    ? this.narrowOptional(path, left.expression)
                    : undefined;
            return candidate?.dataType?.kind === "map" ? candidate : undefined;
        });
        if (!owner || owner.dataType?.kind !== "map") {
            return undefined;
        }
        const dataType = owner.dataType;
        if (retainOwner)
            owner = this.context.bindings.pinValueToTemporary(
                owner,
                "entry_owner",
                left.expression,
            );
        if (ts.isPropertyAccessExpression(left)) {
            if (dataType.key.kind !== "string") return undefined;
            return {
                owner,
                dataType,
                keyCpp: this.context.cppString(left.name.text),
            };
        }
        if (!retainOwner && expressionMayRunCode(left.argumentExpression)) {
            const cpp = this.context.allocateTemporaryCppName("entry_owner");
            this.context.emit({
                kind: "declaration",
                type: "auto",
                name: cpp,
                initializer: owner.cpp,
            });
            owner = {
                ...owner,
                cpp,
                nativeCaptures: [this.context.registerNativeBinding(cpp)],
            };
        }
        const key = this.context.compileValue(left.argumentExpression);
        return {
            owner,
            dataType,
            keyCpp: this.compileKnownValueForSink(
                key,
                dataType.key,
                left.argumentExpression,
            ),
        };
    }

    private emitLogicalEntryAssignment(
        expression: ts.BinaryExpression,
        entry: {
            owner: Value;
            dataType: DataType & { kind: "map" };
            keyCpp: string;
        },
    ): Value {
        this.context.reachJsData();
        const key = this.context.allocateTemporaryCppName("entry_key");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: key,
            initializer: entry.keyCpp,
        });
        const target = this.mapPropertyValue(
            entry.owner.cpp,
            key,
            entry.dataType.value,
        );
        const guard = this.logicalAssignmentGuard(expression, target);
        if (guard === undefined) return target;
        this.emitGuardedStore(guard, () => {
            const value = this.compileForSink(
                expression.right,
                entry.dataType.value,
            );
            this.context.emit({
                kind: "expression",
                code: `${entry.owner.cpp}.set(${key}, ${value});`,
            });
            this.context.bindings.invalidateRecordProperties(entry.owner);
        });
        return this.mapPropertyValue(
            entry.owner.cpp,
            key,
            entry.dataType.value,
        );
    }

    /**
     * The condition under which a logical assignment stores its held target.
     * Undefined means the target is represented as always non-nullish.
     */
    private logicalAssignmentGuard(
        expression: ts.BinaryExpression,
        target: Value,
    ): string | undefined {
        const kind = expression.operatorToken.kind;
        if (kind === ts.SyntaxKind.QuestionQuestionEqualsToken) {
            if (isUndefinedDataType(target.dataType))
                return `(static_cast<void>(${target.cpp}), true)`;
            if (isJsonValue(target))
                return `((${target.cpp}).is_null() || (${target.cpp}).is_undefined())`;
            const present =
                presenceFlagCpp(target) ??
                (target.dataType?.kind === "optional"
                    ? optionalPresentCpp(`(${target.cpp})`)
                    : target.dataType?.kind === "struct" &&
                        this.context.dataTypes.isReferenceStruct(
                            target.dataType.name,
                        )
                      ? this.referencePresence(target.cpp)
                      : undefined);
            return present === undefined ? undefined : `!(${present})`;
        }
        const truthy =
            this.truthinessCondition(target) ??
            this.context.fail(
                expression.left,
                "Logical assignment requires a truth-testable stored value.",
            );
        if (kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken) {
            return truthy;
        }
        return knownCondition(truthy) === true
            ? "false"
            : knownCondition(truthy) === false
              ? "true"
              : `!(${truthy})`;
    }

    /**
     * Emits `store`'s lines under `guard`, as the runtime control flow the
     * plain assignment's bookkeeping treats as a conditional write. A guard
     * the model settled emits the lines bare (`true`) or nothing (`false`),
     * so a store that never happens compiles no right side either.
     */
    private emitGuardedStore(guard: string, store: () => void): void {
        if (knownCondition(guard) === false) {
            return;
        }
        this.context.enterRuntimeControlFlow();
        let lines: string[];
        try {
            lines = this.context.captureEmittedLines(store);
        } finally {
            this.context.leaveRuntimeControlFlow();
        }
        if (knownCondition(guard) === true) {
            for (const line of lines) this.context.emit(line);
            return;
        }
        this.context.emit({ kind: "open", code: `if (${guard}) {` });
        this.context.increaseIndent();
        for (const line of lines) this.context.emit(line);
        this.context.decreaseIndent();
        this.context.emit({ kind: "close", code: "}" });
    }

    /** Record-valued fallbacks retain only a truthy left value. */
    public compileRecordLogicalValue(
        expression: ts.BinaryExpression,
        sink?: DataType,
    ): Value | undefined {
        if (expression.operatorToken.kind !== ts.SyntaxKind.BarBarToken)
            return undefined;
        const type = sink ?? this.dataTypeAt(expression);
        const record = type?.kind === "optional" ? type.inner : type;
        if (!type || record?.kind !== "struct") return undefined;
        const result = this.context.allocateTemporaryCppName("logical_record");
        const selected =
            this.context.allocateTemporaryCppName("logical_selected");
        this.context.emit({
            kind: "declaration",
            type: this.context.dataTypes.cppType(type),
            name: result,
            initializer: "{}",
        });
        this.context.registerNativeBinding(result);
        this.context.emit({
            kind: "declaration",
            type: "bool",
            name: selected,
            initializer: "false",
        });
        // A falsy guard in `guard && value` cannot be selected by the outer
        // fallback. Keep the guard's effects and lower its right side lazily.
        const whenTruthy = (
            source: ts.Expression,
            accept: (value: Value, node: ts.Expression) => void,
        ): void => {
            const node = this.context.unwrap(source);
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandAmpersandToken
            ) {
                whenTruthy(node.left, () => whenTruthy(node.right, accept));
                return;
            }
            const value = this.context.bindings.pinValueToTemporary(
                this.context.compileValue(source),
                "logical_left",
                source,
            );
            const condition = this.truthinessCondition(value);
            if (condition === undefined)
                this.context.fail(
                    source,
                    "Logical record selection requires a truth-testable left operand.",
                );
            this.emitGuardedStore(condition, () => accept(value, source));
        };
        whenTruthy(expression.left, (value, node) => {
            const cpp = this.compileKnownValueForSink(value, type, node);
            this.context.emit({
                kind: "expression",
                code: `${result} = ${cpp};`,
            });
            this.context.emit({
                kind: "expression",
                code: `${selected} = true;`,
            });
        });
        this.emitGuardedStore(`!${selected}`, () => {
            const cpp = this.compileForSink(expression.right, type);
            this.context.emit({
                kind: "expression",
                code: `${result} = ${cpp};`,
            });
        });
        return this.leafValue(result, type);
    }

    /**
     * Nullable scalar selection (`flag && other`, `id || undefined`) keeps
     * absence distinct from false, 0, NaN and the empty string.
     */
    public compileOptionalScalarLogicalValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        const operator = expression.operatorToken.kind;
        if (
            operator !== ts.SyntaxKind.AmpersandAmpersandToken &&
            operator !== ts.SyntaxKind.BarBarToken
        )
            return undefined;
        const type = this.dataTypeAt(expression);
        const scalars = ["boolean", "number", "string", "enum"];
        // `maybe || fallback` with a present fallback is present: the left
        // value when truthy (so present), the fallback otherwise. Strings
        // take compileStringLogicalValue.
        const leftType = this.dataTypeAt(expression.left);
        if (
            operator === ts.SyntaxKind.BarBarToken &&
            type !== undefined &&
            ["boolean", "number", "enum"].includes(type.kind) &&
            leftType?.kind === "optional" &&
            leftType.inner.kind === type.kind
        )
            return this.leafValue(
                this.compileLogicalSelection(
                    expression,
                    type,
                    "logical_value",
                    (left, condition) => {
                        const present =
                            left.dataType?.kind === "optional"
                                ? this.leafValue(
                                      optionalValueCpp(left.cpp),
                                      left.dataType.inner,
                                  )
                                : left;
                        return `(${condition} ? ${this.compileKnownValueForSink(present, type, expression.left)} : ${this.context.dataTypes.cppType(type)}{})`;
                    },
                ),
                type,
            );
        if (type?.kind !== "optional" || !scalars.includes(type.inner.kind))
            return undefined;
        // A truthy present value contributes only its absent state to `&&`;
        // this includes unions of object shapes and nonempty literal types.
        const absentOnly =
            operator === ts.SyntaxKind.AmpersandAmpersandToken &&
            presentValuesTruthy(
                this.context.checker,
                this.context.checker.getTypeAtLocation(expression.left),
            );
        return this.leafValue(
            this.compileLogicalSelection(
                expression,
                type,
                "logical_value",
                (left) =>
                    absentOnly
                        ? this.context.dataTypes.absentValue(type)
                        : this.compileKnownValueForSink(
                              left,
                              type,
                              expression.left,
                          ),
            ),
            type,
        );
    }

    /**
     * `left && right` / `left || right` as a value of represented storage:
     * the left operand, pinned and truth-tested once, is the value unless
     * its truthiness selects the right one, which is evaluated only then.
     * `unselected` spells the value when the right one is not selected.
     */
    private compileLogicalSelection(
        expression: ts.BinaryExpression,
        type: DataType,
        label: string,
        unselected: (left: Value, condition: string) => string,
        evaluated = this.context.compileValue(expression.left),
    ): string {
        const left = this.context.bindings.pinValueToTemporary(
            evaluated,
            "logical_left",
            expression.left,
        );
        const condition =
            this.truthinessCondition(left) ??
            this.context.fail(
                expression.left,
                "Logical value selection requires a truth-testable left operand.",
            );
        const result = this.context.allocateTemporaryCppName(label);
        this.context.emit({
            kind: "declaration",
            type: this.context.dataTypes.cppType(type),
            name: result,
            initializer: unselected(left, condition),
        });
        this.context.registerNativeBinding(result);
        const isAnd =
            expression.operatorToken.kind ===
            ts.SyntaxKind.AmpersandAmpersandToken;
        this.emitGuardedStore(isAnd ? condition : `!(${condition})`, () => {
            const right = this.compileForSink(expression.right, type);
            this.context.emit({
                kind: "expression",
                code: `${result} = ${right};`,
            });
        });
        return result;
    }

    /**
     * `left || right` / `left && right` TypeScript types `any` (a JavaScript
     * source's reads of an `any` value): the left lowers once, and a
     * settled truth test selects an operand at generation; otherwise the
     * selection holds the storage the left lowers to, which the right, run
     * only where the left selects it, must lower to as well. Numbers are
     * the numeric lowering's (undefined here), as is a left without storage.
     */
    public compileUntypedLogicalValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        const left = this.context.compileValue(expression.left);
        const known = knownCondition(this.truthinessCondition(left));
        const isAnd =
            expression.operatorToken.kind ===
            ts.SyntaxKind.AmpersandAmpersandToken;
        if (known !== undefined)
            return known === isAnd
                ? this.context.compileValue(expression.right)
                : left;
        const type = valueDataType(left);
        if (!type || type.kind === "number") return undefined;
        return this.leafValue(
            this.compileLogicalSelection(
                expression,
                type,
                "logical_value",
                (value) =>
                    this.compileKnownValueForSink(value, type, expression.left),
                left,
            ),
            type,
        );
    }

    /**
     * `left && right` as a value of represented storage: the right operand,
     * evaluated only when the left is truthy, else the left itself. A left
     * whose present values are all truthy (an object, a non-empty literal)
     * contributes only its absent value; a nullable result whose storage
     * tells `null` from `undefined` needs the left to say which.
     */
    public compileLogicalAndValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        if (
            expression.operatorToken.kind !==
            ts.SyntaxKind.AmpersandAmpersandToken
        )
            return undefined;
        const type = this.dataTypeAt(expression);
        if (!type) return undefined;
        const leftType = this.context.checker.getTypeAtLocation(
            expression.left,
        );
        return this.leafValue(
            this.compileLogicalSelection(
                expression,
                type,
                "logical_value",
                (left) => {
                    let falsy: Value = left;
                    if (
                        !isJsonValue(left) &&
                        presentValuesTruthy(this.context.checker, leftType)
                    ) {
                        const absent = nullability(leftType);
                        if (
                            absent.null &&
                            absent.undefined &&
                            type.kind === "json"
                        )
                            this.context.fail(
                                expression.left,
                                "A short circuit whose left operand may be null or undefined selects a value only where its storage tells them apart.",
                            );
                        falsy = {
                            kind: "json-null",
                            cpp:
                                absent.null && !absent.undefined
                                    ? ""
                                    : "std::nullopt",
                        };
                    }
                    return this.compileKnownValueForSink(
                        falsy,
                        type,
                        expression.left,
                    );
                },
            ),
            type,
        );
    }

    /** String-valued logical operators keep the selected value and a lazy RHS. */
    public compileStringLogicalValue(expression: ts.BinaryExpression): Value {
        // A falsy string left is "", the one value a falsy string has.
        const result = this.compileLogicalSelection(
            expression,
            { kind: "string" },
            "logical_string",
            (left, condition) =>
                `${condition} ? ${this.compileKnownValueForSink(
                    this.narrowOptional(left, expression.left, true),
                    { kind: "string" },
                    expression.left,
                )} : std::string{}`,
        );
        return { kind: "string", cpp: result };
    }

    /**
     * `left || right` / `left && right` whose operands differ in kind (a
     * string or a number, `name || index`): the expression's union storage,
     * holding the left where its truth test selects it and the right, run
     * only otherwise, where it does not.
     */
    public compileUnionLogicalValue(
        expression: ts.BinaryExpression,
    ): Value | undefined {
        // Only a union, or a type parameter one may bind, maps to one.
        const checked = this.context.checker.getTypeAtLocation(expression);
        if (
            !checked.isUnion() &&
            (checked.flags & ts.TypeFlags.TypeParameter) === 0
        )
            return undefined;
        const type = this.dataTypeAt(expression);
        if (type?.kind !== "union") return undefined;
        const cppType = this.context.dataTypes.cppType(type);
        const isAnd =
            expression.operatorToken.kind ===
            ts.SyntaxKind.AmpersandAmpersandToken;
        const result = this.compileLogicalSelection(
            expression,
            type,
            "logical_value",
            (left, condition) =>
                `${isAnd ? `!(${condition})` : condition} ? ${cppType}{${this.compileKnownValueForSink(
                    isAnd
                        ? left
                        : this.narrowOptional(left, expression.left, true),
                    type,
                    expression.left,
                )}} : ${cppType}{}`,
        );
        return this.leafValue(result, type);
    }

    /** Logical accessor stores use one getter value and return the selected RHS. */
    private emitLogicalAccessorAssignment(
        expression: ts.BinaryExpression,
        left: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): Value | undefined {
        const owner = this.context.probeEmission(() => {
            const path =
                this.compileDataPath(left.expression, "read") ??
                this.context.compileValue(left.expression);
            const value = this.narrowOptional(path, left.expression);
            const type = value.dataType;
            if (type?.kind !== "struct") return undefined;
            return (
                ts.isPropertyAccessExpression(left)
                    ? this.accessorField(value, left.name.text, left)
                    : this.context.dataTypes
                          .structFields(type.name, left, "accessors")
                          .some((field) => field.accessor)
            )
                ? value
                : undefined;
        });
        if (!owner) return undefined;
        const ownerType = owner.dataType;
        if (ownerType?.kind !== "struct") return undefined;
        const held = this.context.dataTypes.isReferenceStruct(ownerType.name)
            ? this.context.bindings.pinValueToTemporary(
                  owner,
                  "accessor_owner",
                  left.expression,
              )
            : owner;
        const key = ts.isElementAccessExpression(left)
            ? this.context.unwrap(left.argumentExpression)
            : undefined;
        const previousKey = key && this.assignedRights.get(key);
        if (key)
            this.assignedRights.set(
                key,
                pinOperand(
                    this.context,
                    this.context.compileValue(key),
                    key,
                    "accessor_key",
                ),
            );
        try {
            const read = ts.isPropertyAccessExpression(left)
                ? this.compilePropertyFromValue(held, left)
                : this.elementRead(held, left, "read");
            if (!read?.dataType)
                this.context.fail(
                    left,
                    "Logical accessor assignment requires represented result storage.",
                );
            const type = read.absenceTagType ?? read.dataType;
            const selected =
                this.context.allocateTemporaryCppName("logical_selected");
            this.context.emit({
                kind: "declaration",
                type: this.context.dataTypes.cppType(type),
                name: selected,
                initializer: this.compileKnownValueForSink(read, type, left),
            });
            this.context.registerNativeBinding(selected);
            const result = this.leafValue(selected, type);
            const guard = this.logicalAssignmentGuard(expression, result);
            if (guard !== undefined)
                this.emitGuardedStore(guard, () => {
                    const right = this.context.unwrap(expression.right);
                    this.context.emit({
                        kind: "expression",
                        code: `${selected} = ${this.compileForSink(expression.right, type)};`,
                    });
                    const previous = this.assignedRights.get(right);
                    this.assignedRights.set(right, result);
                    try {
                        const stored = ts.isPropertyAccessExpression(left)
                            ? this.emitAccessorAssignment(left, right, held)
                            : this.emitAccessorElementAssignment(
                                  left,
                                  right,
                                  held,
                              );
                        if (!stored)
                            this.context.fail(
                                left,
                                "Logical accessor assignment requires a represented setter.",
                            );
                    } finally {
                        if (previous === undefined)
                            this.assignedRights.delete(right);
                        else this.assignedRights.set(right, previous);
                    }
                });
            return result;
        } finally {
            if (key) {
                if (previousKey === undefined) this.assignedRights.delete(key);
                else this.assignedRights.set(key, previousKey);
            }
        }
    }

    /**
     * `a ??= b`, `a ||= b` and `a &&= b` over the data model.
     *
     * Member targets retain their owner and key before the guard. The
     * right side runs only for a selected store; value consumers snapshot
     * the result before a later expression can mutate the same location.
     */
    public emitLogicalAssignment(
        expression: ts.BinaryExpression,
        asValue = false,
    ): Value {
        this.noteUnplacedKeyWrite(expression);
        if (isTaskMethodWrite(this.context, expression.left))
            this.context.fail(
                expression,
                "Task method replacements require simple assignment.",
            );
        const result = (value: Value): Value =>
            asValue
                ? this.context.bindings.pinValueToTemporary(
                      value,
                      "logical_result",
                      expression,
                  )
                : value;
        const left = this.context.unwrap(expression.left);
        if (
            ts.isPropertyAccessExpression(left) ||
            ts.isElementAccessExpression(left)
        ) {
            this.requireOwnUndefinedWrite(left, expression.right);
            const accessor = this.emitLogicalAccessorAssignment(
                expression,
                left,
            );
            if (accessor) return result(accessor);
            const json = this.jsonPlace(left);
            if (json) {
                const previous =
                    this.context.allocateTemporaryCppName("logical_value");
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: previous,
                    initializer: json.read,
                });
                const guard = this.logicalAssignmentGuard(
                    expression,
                    this.leafValue(previous, { kind: "json" }),
                )!;
                this.emitGuardedStore(guard, () => {
                    const value = this.compileForSink(expression.right, {
                        kind: "json",
                    });
                    this.context.emit({
                        kind: "expression",
                        code: json.store(value),
                    });
                });
                return result(this.leafValue(json.read, { kind: "json" }));
            }
        }
        // A dictionary entry has no native lvalue: its presence is the
        // guard and the store is `set`.
        const entry = this.dictionaryEntry(left, true);
        if (entry) {
            return result(this.emitLogicalEntryAssignment(expression, entry));
        }
        // A plain number, boolean or string local is a native scalar rather
        // than a data value; it stores the way its plain assignment does.
        const bound = ts.isIdentifier(left)
            ? this.context.bindings.lookupOptional(left)
            : undefined;
        // A nullable resource local holds an object or nothing, so `??=`
        // and `||=` store where its slot is empty, as its plain assignment
        // stores.
        if (
            bound?.optionalStorageCpp !== undefined &&
            expression.operatorToken.kind !==
                ts.SyntaxKind.AmpersandAmpersandEqualsToken
        ) {
            this.emitGuardedStore(
                `!(${optionalPresentCpp(bound.optionalStorageCpp)})`,
                () =>
                    void this.context.emitOptionalResourceAssignment(
                        expression,
                        bound,
                    ),
            );
            return result(bound);
        }
        const target =
            bound &&
            (bound.kind === "number" ||
                bound.kind === "boolean" ||
                bound.kind === "string")
                ? bound
                : ((ts.isPropertyAccessExpression(left) ||
                  ts.isElementAccessExpression(left)
                      ? (this.preparePropertyAssignmentTarget(left) ??
                        (ts.isElementAccessExpression(left)
                            ? this.prepareArrayAssignmentTarget(left)
                            : undefined))
                      : undefined) ??
                  this.compileDataPath(
                      left,
                      ts.isIdentifier(left) ? "read" : "write",
                  ));
        const root = !ts.isIdentifier(left)
            ? rootIdentifier(left, (chain) => this.context.unwrap(chain))
            : undefined;
        return result(
            this.emitLogicalSlotAssignment(
                expression,
                target,
                root ? this.context.bindings.lookupOptional(root) : undefined,
            ),
        );
    }

    /** A host-selected reference uses the same lazy store without evaluating its receiver again. */
    public emitLogicalSlotAssignment(
        expression: ts.BinaryExpression,
        target: Value | undefined,
        sourceOwner?: Value,
    ): Value {
        const left = this.context.unwrap(expression.left);
        const scalarKind =
            target &&
            (target.kind === "number" ||
                target.kind === "boolean" ||
                target.kind === "string")
                ? target.kind
                : undefined;
        if (
            !target ||
            target.freshData ||
            (!scalarKind && (target.kind !== "data" || !target.dataType))
        ) {
            this.context.fail(
                expression.operatorToken,
                `'${expression.operatorToken.getText()}' requires a data-model target; ` +
                    "a compile-time record or an engine handle takes an explicit conditional assignment.",
            );
        }
        if (target.dataStore) {
            this.context.fail(
                left,
                "A logical assignment into a typed-array lane is not lowered; store the selected value explicitly.",
            );
        }
        const targetType = target.absenceTagType ?? target.dataType;
        const nullish =
            expression.operatorToken.kind ===
            ts.SyntaxKind.QuestionQuestionEqualsToken;
        const guard = this.logicalAssignmentGuard(expression, target);
        if (guard === undefined) {
            // A non-nullable target never takes the right side.
            return target;
        }
        if (nullish) {
            this.context.reachJsData();
        }
        this.emitGuardedStore(guard, () => {
            const converted = scalarKind
                ? undefined
                : this.compileAssignmentSink(expression.right, targetType!);
            const value =
                scalarKind === "number"
                    ? this.context.compileNumber(expression.right, "double")
                    : scalarKind === "boolean"
                      ? this.context.conditions.compileCondition(
                            expression.right,
                        )
                      : scalarKind === "string"
                        ? this.compileKnownValueForSink(
                              this.context.compileValue(expression.right),
                              { kind: "string" },
                              expression.right,
                          )
                        : converted!.cpp;
            this.context.emit({
                kind: "expression",
                code: `${target.absenceTagStorageCpp ?? target.cpp} = ${value};`,
            });
            if (scalarKind) {
                return;
            }
            if (ts.isIdentifier(left)) {
                const rebound = this.context.recordDataAssignmentMetadata(
                    target,
                    expression.right,
                    left,
                    converted!.constructedArray,
                );
                if (!rebound) this.invalidateStaticElements(target);
            } else {
                this.invalidateStaticElements(target);
                if (sourceOwner) {
                    this.invalidateStaticElements(sourceOwner);
                    this.context.bindings.invalidateRecordProperties(
                        sourceOwner,
                    );
                }
            }
        });
        return target;
    }

    /** Compound stores prepare the whole receiver before any computed key. */
    private readonly jsonAssignmentTargets = new EmissionMap<
        ts.Expression,
        JsonAssignmentTarget
    >();

    private jsonAssignmentTarget(
        left: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): JsonAssignmentTarget | undefined {
        const prepared = this.jsonAssignmentTargets.get(left);
        if (prepared) return prepared;
        const jsonOwner = this.context.probeEmission(() => {
            if (
                !isJsonRootedExpression(this.context, left.expression) &&
                !this.usesNativeDataPath(left.expression) &&
                rootIdentifier(left.expression, (node) =>
                    this.context.unwrap(node),
                )
            )
                return undefined;
            const value = this.context.compileValue(left.expression);
            if (this.context.classLowerer.errorView(value, left.expression))
                return undefined;
            return isJsonValue(value) ? value : undefined;
        });
        if (!jsonOwner) return undefined;
        const owner = this.context.bindings.pinValueToTemporary(
            jsonOwner,
            "assignment_owner",
        );
        const key = ts.isPropertyAccessExpression(left)
            ? this.context.cppString(left.name.text)
            : this.context.bindings.pinValueToTemporary(
                  {
                      kind: "string",
                      cpp: compileJsonPropertyKey(
                          this.context,
                          this.context.compileValue(left.argumentExpression),
                          left.argumentExpression,
                      ),
                  },
                  "assignment_key",
              ).cpp;
        return { owner: owner.cpp, key };
    }

    /**
     * The document place an assignment target names: a document's
     * property, or a name holding a document (a local a parsed number
     * initialized).
     */
    private jsonPlace(left: ts.Expression): JsonPlace | undefined {
        if (
            ts.isPropertyAccessExpression(left) ||
            ts.isElementAccessExpression(left)
        ) {
            const target = this.jsonAssignmentTarget(left);
            return target && jsonPropertyPlace(target);
        }
        if (!ts.isIdentifier(left)) return undefined;
        const held = this.context.bindings.lookupOptional(left);
        return held && isJsonValue(held) && held.cpp
            ? { read: held.cpp, store: (next) => `${held.cpp} = ${next};` }
            : undefined;
    }

    /** Keep the selected place and old primitive ahead of the right side. */
    private emitJsonCompoundAssignment(
        expression: ts.BinaryExpression,
        place: JsonPlace,
        operator: string,
    ): Value {
        if (
            isBigIntTyped(this.context.checker, expression.left) ||
            isBigIntTyped(this.context.checker, expression.right)
        )
            this.context.fail(
                expression,
                "Dynamic object compound assignment does not represent BigInt operands.",
            );
        this.context.reachJson();
        const previous =
            this.context.allocateTemporaryCppName("compound_previous");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: previous,
            initializer: place.read,
        });
        const right = this.context.allocateTemporaryCppName("compound_right");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: right,
            initializer: this.compileForSink(expression.right, {
                kind: "json",
            }),
        });
        // Represented primitives have ordinary ToNumber and string addition.
        // Objects can run authored valueOf/toString hooks, which this boundary
        // cannot invoke merely from a dynamic carrier.
        this.context.emit({
            kind: "expression",
            code: `if (${previous}.is_object() || ${previous}.is_array() || ${right}.is_object() || ${right}.is_array()) throw std::runtime_error("Dynamic compound assignment requires primitive operands.");`,
        });
        const numeric = compoundAssignmentValue(
            operator,
            `${previous}.to_number()`,
            `${right}.to_number()`,
            staticNumberValue(this.context, expression.right),
        );
        if (numeric.jsData) this.context.reachJsData();
        const number = `bbl::js::json_value(${numeric.cpp})`;
        const next = this.context.allocateTemporaryCppName("compound_next");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: next,
            initializer:
                operator === "+="
                    ? `(${previous}.is_string() || ${right}.is_string() ? bbl::js::json_value(${previous}.to_string() + ${right}.to_string()) : ${number})`
                    : number,
        });
        this.context.emit({ kind: "expression", code: place.store(next) });
        return this.leafValue(next, { kind: "json" });
    }

    /**
     * `document === other` for a document already bound to `documentCpp`:
     * strict, so it holds only a value of that very type, and null and
     * undefined only themselves.
     */
    public jsonStrictEquality(
        documentCpp: string,
        other: ts.Expression,
    ): string | undefined {
        return compileJsonStrictComparison(
            this.context,
            documentCpp,
            other,
            isNullishLiteral(this.context.checker, other),
            (value) => this.compileForSink(value, { kind: "string" }),
            (value, node) =>
                this.compileKnownValueForSink(value, { kind: "json" }, node),
        );
    }

    /**
     * The Map an indexed write `owner[key]` stores an entry of. This first
     * resolution only asks whether the target is a Map. Resolving a
     * call-shaped owner emits its call, so the speculative emission is
     * discarded when the answer is no and the normal element-target path
     * performs the source's one evaluation.
     */
    private indexedMapOwner(
        left: ts.ElementAccessExpression,
    ): (Value & { dataType: DataType & { kind: "map" } }) | undefined {
        return this.context.probeEmission(() => {
            const owner = this.compileDataPath(left.expression, "read");
            const candidate =
                owner?.kind === "data"
                    ? this.narrowOptional(owner, left.expression)
                    : undefined;
            return candidate?.dataType?.kind === "map"
                ? { ...candidate, dataType: candidate.dataType }
                : undefined;
        });
    }

    /**
     * A direct write to a named field on a binding or `this` invalidates its fact,
     * not unrelated fields on the same object. The property snapshot object
     * is shared by aliases, so deleting in place updates every view while
     * preserving immutable dimensions/constants.
     */
    private invalidateRecordFieldSnapshot(
        left: ts.Expression,
        resolvedOwner?: Value,
    ): void {
        if (
            !ts.isPropertyAccessExpression(left) &&
            !ts.isElementAccessExpression(left)
        )
            return;
        const owner = this.context.unwrap(left.expression);
        const root =
            resolvedOwner ??
            (ts.isIdentifier(owner)
                ? this.context.bindings.lookupOptional(owner)
                : owner.kind === ts.SyntaxKind.ThisKeyword
                  ? this.context.activeThis()
                  : undefined);
        if (root?.dataType?.kind !== "struct" || !root.recordProperties) return;
        const property = ts.isPropertyAccessExpression(left)
            ? left.name.text
            : accessedPropertySymbol(this.context.checker, left)?.name;
        if (property !== undefined) {
            if (root.recordProperties[property]?.classStoredField) {
                // Rebuild the live slot without any prior value facts, keeping
                // its receiver capture and the layout's complete storage type.
                const field = this.context.dataTypes.classStructField(
                    root.dataType.name,
                    property,
                );
                if (field) {
                    writable(root.recordProperties)[property] =
                        this.context.classLowerer.storedFieldValue(
                            root.cpp,
                            root.dataType.name,
                            field,
                        );
                    return;
                }
            }
            delete writable(root.recordProperties)[property];
        }
    }

    /** Member stores demand the field's owner and own-presence representation. */
    private requireOwnUndefinedWrite(
        left: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        right: ts.Expression,
    ): void {
        const owner = this.dataTypeAt(left.expression);
        const held = owner?.kind === "optional" ? owner.inner : owner;
        if (held?.kind !== "struct") return;
        const name = accessKey(left);
        const named =
            name === undefined
                ? undefined
                : this.context.dataTypes.findStructField(held.name, name, left);
        const fields =
            name === undefined
                ? this.context.dataTypes.structFields(
                      held.name,
                      left,
                      "accessors",
                  )
                : named
                  ? [named]
                  : [];
        if (!fields.length) return;
        const source = this.context.dataTypes.resolveTypeParameter(
            this.context.checker.getTypeAtLocation(right),
        );
        for (const field of fields) {
            this.context.dataTypes.requireEngineFieldStorage(field, left);
            this.context.dataTypes.requireOwnUndefinedField(
                held.name,
                field,
                source,
                right,
            );
        }
    }

    /**
     * `target = value` / `target op= value` into data storage. The right
     * side compiles into the store; an assignment used as a value has it
     * bound where the store first consumes it (`compileAssignmentValue`).
     */

    /**
     * The property writes of `expression` on a struct's records that no
     * creation places (`writePlacedOnDeclaration`), each a key that may
     * join a record in the run time's order
     * (`DataTypeRegistry.noteUnplacedKeyWrite`).
     */
    private noteUnplacedKeyWrite(expression: ts.BinaryExpression): void {
        for (const write of propertyWrites(expression)) {
            if (
                writePlacedOnDeclaration(
                    this.context.checker,
                    write.owner,
                    write.key,
                    expression,
                )
            )
                continue;
            const record = presentDataType(this.dataTypeAt(write.owner));
            if (record?.kind === "struct")
                this.context.dataTypes.noteUnplacedKeyWrite(
                    record.name,
                    write.key,
                );
        }
    }

    public emitAssignment(expression: ts.BinaryExpression): boolean {
        const deferred =
            this.context.deferredCapabilities.assignment(expression);
        if (deferred) {
            this.context.emit({ kind: "expression", code: `${deferred.cpp};` });
            return true;
        }
        const platform = compileWebPlatformAssignment(this, expression);
        if (platform) {
            this.context.emitDiscardedValue(platform);
            return true;
        }
        const operator = ASSIGNMENT_OPERATORS.get(
            expression.operatorToken.kind,
        );
        if (!operator) {
            return false;
        }
        const staticRight = (): number | undefined =>
            staticNumberValue(this.context, expression.right);
        // The number `target op= right` stores, from the old value.
        const compoundNext = (previous: string): string => {
            const next = compoundAssignmentValue(
                operator,
                previous,
                this.context.compileNumber(expression.right, "double"),
                staticRight(),
            );
            if (next.jsData) this.context.reachJsData();
            return next.cpp;
        };
        const left = this.context.unwrap(expression.left);
        if (ts.isArrayLiteralExpression(left) && operator === "=") {
            return (
                this.emitArrayDestructuringAssignment(expression) ||
                this.emitSwapAssignment(expression)
            );
        }
        if (ts.isObjectLiteralExpression(left) && operator === "=")
            return this.emitObjectDestructuringAssignment(expression);
        if (ts.isIdentifier(left) && operator === "=") {
            return this.emitLocalDataAssignment(expression, left);
        }
        if (ts.isIdentifier(left)) {
            const place = this.jsonPlace(left);
            if (!place) return false;
            this.emitJsonCompoundAssignment(expression, place, operator);
            return true;
        }
        if (
            !ts.isPropertyAccessExpression(left) &&
            !ts.isElementAccessExpression(left)
        ) {
            return false;
        }
        if (operator === "=")
            this.requireOwnUndefinedWrite(left, expression.right);
        this.noteUnplacedKeyWrite(expression);
        const json = this.jsonPlace(left);
        if (json) {
            if (operator !== "=") {
                this.emitJsonCompoundAssignment(expression, json, operator);
                return true;
            }
            const value = this.compileForSink(expression.right, {
                kind: "json",
            });
            this.context.emit({ kind: "expression", code: json.store(value) });
            return true;
        }
        if (
            ts.isPropertyAccessExpression(left) &&
            ts.isPropertyAccessExpression(left.expression) &&
            // The TRS trio plus camera `target` and light `direction`: the
            // engine vectors whose component writes carry side effects.
            (isTrsVectorName(left.expression.name.text) ||
                left.expression.name.text === "target" ||
                left.expression.name.text === "direction")
        ) {
            const ownerExpression = this.context.unwrap(
                left.expression.expression,
            );
            const boundOwner = ts.isIdentifier(ownerExpression)
                ? this.context.bindings.lookupOptional(ownerExpression)
                : ts.isPropertyAccessExpression(ownerExpression) &&
                    ownerExpression.expression.kind ===
                        ts.SyntaxKind.ThisKeyword
                  ? this.context.resolveThisField(ownerExpression.name.text)
                  : undefined;
            if (
                boundOwner &&
                (boundOwner.kind === "mesh" ||
                    boundOwner.kind === "transform-node" ||
                    boundOwner.kind === "camera" ||
                    boundOwner.kind === "light")
            ) {
                return false;
            }
            const ownerType = this.context.dataTypes.fromTsType(
                this.context.checker.getNonNullableType(
                    this.context.checker.getTypeAtLocation(ownerExpression),
                ),
                ownerExpression,
            );
            if (
                ownerType?.kind === "handle" &&
                (ownerType.handle === "mesh" || ownerType.handle === "camera")
            ) {
                // Engine transform components have observable side effects:
                // mesh writes dirty cached transforms and camera/light
                // vectors may call generated setters. Leave them to the
                // resource-property layer rather than treating their exposed
                // numeric lane as an ordinary plain-data field.
                return false;
            }
        }
        // Direct data fields keep their handle slot; resource properties
        // with observable side effects go through their own setters.
        const resourceOwner = ts.isPropertyAccessExpression(left)
            ? this.dataTypeAt(left.expression)
            : undefined;
        const plainResourceProperty =
            ts.isPropertyAccessExpression(left) &&
            resourceOwner?.kind === "handle" &&
            (resourceOwner.handle === "clustered-light" ||
                isDirectDataProperty(resourceOwner.handle, left.name.text));
        if (resourceOwner?.kind === "handle" && !plainResourceProperty)
            return false;
        const clearStaticHandleSnapshot = (node: ts.Expression): void => {
            const root = rootIdentifier(node, (chain) =>
                this.context.unwrap(chain),
            );
            if (root) {
                const value = this.context.bindings.lookupOptional(root);
                if (value) this.invalidateStaticElements(value);
            }
        };
        if (!plainResourceProperty) clearStaticHandleSnapshot(left);
        if (
            ts.isPropertyAccessExpression(left) &&
            left.name.text === "length"
        ) {
            const truncated = this.context.probeEmission(() => {
                const owner =
                    this.compileDataPath(left.expression, "write", true) ??
                    (ts.isPropertyAccessExpression(left.expression) &&
                    this.plainDataOwnerChain(left.expression)
                        ? this.context.compileValue(left.expression)
                        : undefined) ??
                    // A call's array (`deps.rows().length = 0`): the one
                    // array it returns, held once.
                    (ts.isCallExpression(this.context.unwrap(left.expression))
                        ? this.context.bindings.pinValueToTemporary(
                              this.context.compileValue(left.expression),
                              "length_owner",
                              left.expression,
                          )
                        : undefined);
                if (owner?.kind === "data") {
                    const narrowed = this.narrowOptional(
                        owner,
                        left.expression,
                    );
                    if (narrowed.dataType?.kind === "vector") {
                        this.context.reachJsData();
                        if (operator !== "=") {
                            // `xs.length -= n` reads the length before the
                            // right side runs, then stores the combined length.
                            const previous =
                                this.context.allocateTemporaryCppName(
                                    "length_previous",
                                );
                            this.context.emit({
                                kind: "declaration",
                                type: "const double",
                                name: previous,
                                initializer: `static_cast<double>(${narrowed.cpp}.size())`,
                            });
                            const length = compoundNext(previous);
                            this.invalidateStaticElements(narrowed);
                            this.invalidateAliases(narrowed.cpp);
                            this.context.emit(
                                `bbl::js::array_truncate(${narrowed.cpp}, ${length});`,
                            );
                            return true;
                        }
                        // Truncation shrinks the array, so the exact
                        // element snapshot no longer describes it — and the
                        // static in-bounds proof over the snapshot's length
                        // must stop applying from here on.
                        this.invalidateStaticElements(narrowed);
                        const elementType = this.context.checker
                            .getTypeAtLocation(left.expression)
                            .getNumberIndexType();
                        const absent = elementType && nullability(elementType);
                        const alwaysPresent =
                            narrowed.dataType.element.kind === "struct" &&
                            absent !== undefined &&
                            !absent.null &&
                            !absent.undefined;
                        const fill = alwaysPresent
                            ? undefined
                            : filledLengthGrowth(
                                  this.context.program,
                                  this.context.checker,
                                  this.context.evaluationOrder,
                                  expression,
                              );
                        this.context.emit(
                            (this.invalidateAliases(narrowed.cpp),
                            arrayLengthWrite(
                                narrowed.cpp,
                                this.context.compileNumber(
                                    expression.right,
                                    "double",
                                ),
                                alwaysPresent,
                                fill &&
                                    this.context.compileNumber(
                                        fill.start,
                                        "double",
                                    ),
                            )),
                        );
                        return true;
                    }
                }
                return undefined;
            });
            if (truncated) return true;
            // Declining the sequence path rolls back receiver evaluation.
            // An ordinary field named `length` then uses the normal writer.
            const property = declaredSymbol(this.context.checker, left.name);
            if (
                !property?.declarations?.some(
                    (declaration) => !declarationInDefaultLibrary(declaration),
                )
            )
                return false;
        }
        if (ts.isElementAccessExpression(left)) {
            const recordOwner = ts.isIdentifier(left.expression)
                ? this.context.bindings.lookupOptional(left.expression)
                : undefined;
            if (recordOwner?.kind === "record") {
                if (operator !== "=") {
                    this.context.fail(
                        expression,
                        "Compile-time record entries support plain assignment only.",
                    );
                }
                const key = this.context.compileValue(left.argumentExpression);
                if (key.staticString === undefined) {
                    // A key known only at run time needs the binding's
                    // keyed storage: the declaration is lowered again with
                    // it.
                    const declaration = resolvedSymbol(
                        this.context.checker,
                        left.expression,
                    )?.valueDeclaration;
                    // The keyed storage the lowered-again declaration takes.
                    const storage =
                        declaration &&
                        ts.isVariableDeclaration(declaration) &&
                        declaration.initializer
                            ? demandedStorageType(
                                  this.context,
                                  declaration,
                                  "source",
                                  this.context.unwrap(declaration.initializer),
                              )
                            : undefined;
                    if (
                        declaration &&
                        ts.isVariableDeclaration(declaration) &&
                        (storage?.kind === "map" ||
                            storage?.kind === "enummap" ||
                            storage?.kind === "json")
                    )
                        throw new DynamicBindingStorageRequired(
                            declaration,
                            "source",
                        );
                    this.context.fail(
                        left.argumentExpression,
                        "A compile-time record assignment requires a static string key.",
                        "static-value-required",
                    );
                }
                if (this.context.isInRuntimeControlFlow()) {
                    this.context.fail(
                        expression,
                        "A compile-time record cannot be populated from runtime control flow.",
                        "static-value-required",
                    );
                }
                const assigned = this.context.compileValue(expression.right);
                if (recordOwner.moduleNamespace)
                    this.context.fail(
                        expression,
                        "Module namespace properties are read-only.",
                    );
                setRecordProperty(
                    recordOwner,
                    key.staticString,
                    this.context.bindings.pinValueToTemporary(
                        assigned,
                        "record_member",
                        expression.right,
                    ),
                );
                return true;
            }
        }
        // `entries[key] += n`, `dictionary.name -= n`: a numeric update of
        // the entry.
        if (operator !== "=") {
            const entry = this.entryUpdatePlace(left);
            if (entry === "not-number")
                this.context.fail(
                    expression,
                    "Compound assignment to an indexed Record entry requires a number value.",
                );
            if (entry) {
                this.emitNumericUpdate(entry, left, compoundNext);
                return true;
            }
        }
        if (ts.isElementAccessExpression(left)) {
            const narrowed = this.indexedMapOwner(left);
            if (narrowed) {
                const keyValue = this.context.compileValue(
                    left.argumentExpression,
                );
                const assignedValue = this.context.compileValue(
                    expression.right,
                );
                const key = this.compileKnownValueForSink(
                    keyValue,
                    narrowed.dataType.key,
                    left.argumentExpression,
                );
                const value = this.compileKnownValueForSink(
                    assignedValue,
                    narrowed.dataType.value,
                    expression.right,
                );
                if (this.context.isInRuntimeControlFlow()) {
                    // This write may execute zero or many times. The source
                    // value still mutates natively, but its complete
                    // generation snapshot no longer exists on every path.
                    this.context.bindings.invalidateRecordProperties(narrowed);
                } else if (
                    keyValue.staticString !== undefined &&
                    narrowed.recordProperties !== undefined
                ) {
                    writable(narrowed.recordProperties)[keyValue.staticString] =
                        {
                            ...assignedValue,
                            // Static consumers need the exact value this
                            // assignment stored, not a second evaluation of its
                            // source expression. The key snapshot proves the
                            // entry exists in every reached successful path.
                            cpp:
                                `${narrowed.cpp}.at(` +
                                `${this.context.cppString(keyValue.staticString)})`,
                        };
                } else if (keyValue.staticString === undefined) {
                    // A dynamic key means no finite property snapshot is
                    // complete enough for a generation-time consumer.
                    this.context.bindings.invalidateRecordProperties(narrowed);
                }
                this.context.emit({
                    kind: "expression",
                    code: `${narrowed.cpp}.set(${key}, ${value});`,
                });
                return true;
            }
        }
        if (ts.isPropertyAccessExpression(left)) {
            // `dictionary.name = value`: the named member is an entry.
            const entry = this.dictionaryEntry(left);
            if (entry) {
                // A number member updated above; a document's member
                // updates as a document place.
                if (operator !== "=") {
                    if (entry.dataType.value.kind !== "json")
                        this.context.fail(
                            expression,
                            "Compound assignment to a dictionary member requires a number value.",
                        );
                    this.emitJsonCompoundAssignment(
                        expression,
                        {
                            read: this.mapPropertyValue(
                                entry.owner.cpp,
                                entry.keyCpp,
                                entry.dataType.value,
                            ).cpp,
                            store: (next) =>
                                `${entry.owner.cpp}.set(${entry.keyCpp}, ${next});`,
                        },
                        operator,
                    );
                    this.context.bindings.invalidateRecordProperties(
                        entry.owner,
                    );
                    return true;
                }
                const value = this.compileKnownValueForSink(
                    this.context.compileValue(expression.right),
                    entry.dataType.value,
                    expression.right,
                );
                this.context.reachJsData();
                this.context.emit({
                    kind: "expression",
                    code: `${entry.owner.cpp}.set(${entry.keyCpp}, ${value});`,
                });
                this.context.bindings.invalidateRecordProperties(entry.owner);
                return true;
            }
        }
        if (operator !== "=") {
            const accessor = this.accessorNumberPlace(left);
            if (accessor) {
                this.emitNumericUpdate(accessor, left, compoundNext);
                return true;
            }
            const slot =
                operator === "+="
                    ? this.accessorSlot(left, "string")
                    : undefined;
            if (slot !== undefined) {
                this.emitStringCompound(
                    expression,
                    `${slot}.get()`,
                    undefined,
                    (value) => `${slot}.set(${value});`,
                );
                return true;
            }
        }
        if (
            operator === "=" &&
            (ts.isPropertyAccessExpression(left)
                ? this.emitAccessorAssignment(left, expression.right)
                : this.emitAccessorElementAssignment(left, expression.right))
        )
            return true;
        const target = this.context.probeEmission(() => {
            const type = this.dataTypeAt(left);
            const stored = type?.kind === "optional" ? type.inner : type;
            const retainOwner = this.context.evaluationOrder.writesStorage(
                expression.right,
            );
            const prepared = retainOwner
                ? (this.preparePropertyAssignmentTarget(left) ??
                  (stored?.kind === "handle" &&
                  ts.isElementAccessExpression(left)
                      ? this.prepareArrayAssignmentTarget(left)
                      : undefined))
                : undefined;
            const path = prepared ?? this.compileDataPath(left, "write");
            // A getter returning an owning wrapper is not a writable field.
            // Roll its receiver preparation back before the setter owns it.
            return path?.freshData ? undefined : path;
        });
        if (!target) {
            return false;
        }
        const invalidateRootRecordSnapshot = (): void =>
            this.invalidateRecordFieldSnapshot(left);
        if (
            target.absenceTagStorageCpp !== undefined &&
            target.absenceTagType !== undefined
        ) {
            // A tagged field takes the value and which absent value it is.
            if (operator !== "=")
                this.context.fail(
                    expression,
                    `Assignment operator '${operator}' is not supported for storage telling null from undefined.`,
                );
            this.context.emit({
                kind: "expression",
                code: `${target.absenceTagStorageCpp} = ${this.compileForSink(expression.right, target.absenceTagType)};`,
            });
            invalidateRootRecordSnapshot();
            return true;
        }
        if (target.kind === "number") {
            let targetCpp = target.cpp;
            let previous = target.cpp;
            if (target.dataStore) {
                targetCpp = this.context.allocateTemporaryCppName("typed_slot");
                this.context.emit({
                    kind: "declaration",
                    type: "auto&&",
                    name: targetCpp,
                    initializer:
                        target.borrowedStoreCpp !== undefined &&
                        !this.context.evaluationOrder.writesStorage(
                            expression.right,
                        )
                            ? target.borrowedStoreCpp
                            : target.cpp,
                });
                if (operator !== "=") {
                    previous =
                        this.context.allocateTemporaryCppName("typed_previous");
                    this.context.emit({
                        kind: "declaration",
                        type: "const double",
                        name: previous,
                        initializer: `static_cast<double>(${targetCpp})`,
                    });
                }
            } else if (operator !== "=") {
                ({ place: targetCpp, previous } = this.compoundPlace(
                    left,
                    expression.right,
                    target.cpp,
                    plainResourceProperty,
                ));
            }
            const dataStore = target.dataStore;
            const store = (value: string): string =>
                `${targetCpp} = ${dataStore ? typedArrayStoreExpression(dataStore, value) : value};`;
            if (operator === "=")
                this.context.emit({
                    kind: "expression",
                    code: store(
                        this.context.compileNumber(expression.right, "double"),
                    ),
                });
            else
                this.emitNumericCompound(
                    left,
                    expression.right,
                    operator,
                    targetCpp,
                    previous,
                    store,
                    !dataStore,
                );
            invalidateRootRecordSnapshot();
            return true;
        }
        if (target.kind === "boolean") {
            if (operator !== "=") {
                this.context.fail(
                    expression,
                    "Boolean fields support plain assignment only.",
                );
            }
            this.context.emit({
                kind: "expression",
                code: `${target.cpp} = ${this.context.conditions.compileCondition(expression.right)};`,
            });
            invalidateRootRecordSnapshot();
            return true;
        }
        if (
            (target.kind === "data" ||
                isHandleKind(target.kind) ||
                target.eventStorageCpp !== undefined) &&
            target.dataType
        ) {
            if (
                operator === "+=" &&
                (target.dataType.kind === "string" ||
                    (target.dataType.kind === "optional" &&
                        target.dataType.inner.kind === "string"))
            ) {
                this.emitStringCompound(
                    expression,
                    target.cpp,
                    target.dataType.kind === "optional"
                        ? target.dataType
                        : undefined,
                );
                invalidateRootRecordSnapshot();
                return true;
            }
            const optionalNumber =
                operator === "=" ? undefined : this.optionalNumberPlace(target);
            if (optionalNumber) {
                this.emitNumericUpdate(optionalNumber, left, compoundNext);
                return true;
            }
            if (operator !== "=") {
                this.context.fail(
                    expression,
                    `Compound assignment is not supported for data ${target.dataType.kind}.`,
                );
            }
            const right = this.context.unwrap(expression.right);
            if (
                target.dataType.kind === "struct" &&
                ts.isObjectLiteralExpression(right) &&
                right.properties.some((property) =>
                    ts.isSpreadAssignment(property),
                )
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("spread");
                this.emitSpreadStructDeclaration(
                    temporary,
                    right,
                    target.dataType,
                );
                this.context.emit({
                    kind: "expression",
                    code: `${target.cpp} = ${temporary};`,
                });
                invalidateRootRecordSnapshot();
                return true;
            }
            if (
                target.dataType.kind === "optional" &&
                target.dataType.inner.kind === "struct" &&
                ts.isObjectLiteralExpression(right) &&
                right.properties.some((property) =>
                    ts.isSpreadAssignment(property),
                )
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("spread");
                this.emitSpreadStructDeclaration(
                    temporary,
                    right,
                    target.dataType.inner,
                );
                this.context.emit({
                    kind: "expression",
                    code: `${target.cpp} = ${temporary};`,
                });
                invalidateRootRecordSnapshot();
                return true;
            }
            const value = this.compileAssignmentSink(
                expression.right,
                target.dataType,
            );
            this.context.emit({
                kind: "expression",
                code: `${target.resourceStorageCpp ?? target.storedEngineCpp ?? target.eventStorageCpp ?? target.cpp} = ${value.cpp};`,
            });
            this.context.recordDataAssignmentMetadata(
                target,
                expression.right,
                expression.left,
                value.constructedArray,
            );
            invalidateRootRecordSnapshot();
            return true;
        }
        return false;
    }

    /** Assign stored targets from one retained array, with a fresh final rest. */
    public emitArrayDestructuringAssignment(
        expression: ts.BinaryExpression,
    ): boolean {
        const left = this.context.unwrap(expression.left);
        if (!ts.isArrayLiteralExpression(left)) return false;
        const names: ts.Expression[] = [];
        const accepts = (pattern: ts.ArrayLiteralExpression): boolean =>
            pattern.elements.every((element, index) => {
                if (ts.isOmittedExpression(element)) return true;
                const rest = ts.isSpreadElement(element);
                let name = rest ? element.expression : element;
                if (rest && index !== pattern.elements.length - 1) return false;
                if (
                    ts.isBinaryExpression(name) &&
                    name.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    !rest
                )
                    name = name.left;
                if (ts.isArrayLiteralExpression(name)) return accepts(name);
                if (
                    !ts.isIdentifier(name) &&
                    !ts.isPropertyAccessExpression(name) &&
                    !ts.isElementAccessExpression(name)
                )
                    return false;
                names.push(name);
                return true;
            });
        if (!accepts(left)) return false;
        // Pre-render resource tuples also transfer generation-time composition
        // metadata. Keep those on the existing resource assignment path.
        if (
            !this.context.options.workers &&
            names.some(
                (name) =>
                    ts.isIdentifier(name) &&
                    this.context.bindings.lookupOptional(name)
                        ?.optionalStorageCpp,
            )
        )
            return false;
        let value: Value;
        const right = unwrapExpression(expression.right);
        if (
            ts.isArrayLiteralExpression(right) &&
            right.elements.every((element) => !ts.isSpreadElement(element))
        ) {
            const type = this.dataTypeAt(right);
            value = {
                kind: "tuple",
                cpp: "",
                tupleElements: right.elements.map((element, index) => {
                    if (ts.isOmittedExpression(element))
                        return undefinedValue();
                    // Each RHS lane is saved independently before assigning any
                    // target. Erased assertions cannot narrow that snapshot:
                    // `T!` can still contain null under the active substitution.
                    let elementType =
                        this.dataTypeAt(this.context.unwrap(element)) ??
                        (type?.kind === "vector"
                            ? type.element
                            : type?.kind === "tuple"
                              ? { kind: "number" as const }
                              : type?.kind === "product"
                                ? type.elements[index]
                                : this.dataTypeAt(element));
                    // A generic AST can still say T after its argument has an owned
                    // native representation. Read that value once to obtain its type.
                    const absence = isNullishLiteral(
                        this.context.checker,
                        this.context.unwrap(element),
                    );
                    const compiled =
                        !elementType || absence
                            ? this.context.compileValue(element)
                            : undefined;
                    if (compiled?.kind === "json-null") return compiled;
                    if (compiled?.kind === "void") {
                        if (readsErasedVoid(this.context, compiled, element))
                            this.context.fail(
                                element,
                                "A void result stored as an element requires a proven undefined completion.",
                            );
                        this.context.emitDiscardedValue(compiled);
                        return undefinedValue();
                    }
                    elementType ??=
                        compiled?.dataType ??
                        (compiled &&
                        (compiled.kind === "number" ||
                            compiled.kind === "string" ||
                            compiled.kind === "boolean")
                            ? { kind: compiled.kind }
                            : compiled && isHandleKind(compiled.kind)
                              ? { kind: "handle", handle: compiled.kind }
                              : undefined);
                    if (!elementType)
                        this.context.fail(
                            element,
                            "Destructuring source elements require a concrete data type.",
                        );
                    const initializer = compiled
                        ? this.compileKnownValueForSink(
                              compiled,
                              elementType,
                              element,
                          )
                        : this.compileForSink(element, elementType);
                    const cpp =
                        this.context.allocateTemporaryCppName(
                            "destructure_value",
                        );
                    this.context.emit({
                        kind: "declaration",
                        type: "const auto",
                        name: cpp,
                        initializer: initializer,
                    });
                    return {
                        ...this.leafValue(cpp, elementType),
                        nativeCaptures: [
                            this.context.registerNativeBinding(cpp),
                        ],
                    };
                }),
            };
        } else
            value = this.heldArraySource(
                this.context.compileValue(expression.right),
                right,
            );
        this.emitArrayAssignmentPattern(
            left,
            value,
            this.context.checker.getTypeAtLocation(right),
        );
        return true;
    }

    /**
     * An array pattern's source, held across the writes to its targets: a
     * compile-time tuple in native storage, any other value pinned (an
     * already stable one reused).
     */
    private heldArraySource(value: Value, node: ts.Expression): Value {
        const type = value.dataType ?? this.dataTypeAt(node);
        if (!type || !["vector", "tuple", "product"].includes(type.kind))
            this.context.fail(
                node,
                "Array destructuring assignment requires represented array storage.",
            );
        if (value.kind !== "tuple")
            return this.context.bindings.pinValueToTemporary(
                value,
                "destructure_source",
            );
        const source =
            this.context.allocateTemporaryCppName("destructure_source");
        this.context.emit({
            kind: "declaration",
            type: "auto",
            name: source,
            initializer: this.compileKnownValueForSink(value, type, node),
        });
        return {
            ...this.leafValue(source, type),
            nativeCaptures: [this.context.registerNativeBinding(source)],
        };
    }

    /**
     * Writes a value to an assignment target as `target = value` would: a
     * variable, a member, or an array or object pattern whose leaves take
     * their parts of it (a for-in/of head, a hoisted `var`'s declaration).
     */
    public emitAssignmentTargetWrite(
        target: ts.Expression,
        value: Value,
    ): void {
        const pattern = this.context.unwrap(target);
        if (ts.isArrayLiteralExpression(pattern)) {
            this.emitArrayAssignmentPattern(
                pattern,
                this.heldArraySource(value, pattern),
                this.context.checker.getTypeAtLocation(pattern),
            );
            return;
        }
        if (ts.isObjectLiteralExpression(pattern)) {
            const targets = this.objectPatternTargets(pattern);
            if (!targets)
                this.context.fail(
                    pattern,
                    "An object assignment pattern here writes plain keys to plain targets: no default, nested pattern or rest.",
                );
            this.emitObjectPatternWrites(targets, value, pattern);
            return;
        }
        this.emitDestructuringTargetWrite(pattern, () => value);
    }

    private emitArrayAssignmentPattern(
        pattern: ts.ArrayLiteralExpression,
        value: Value,
        sourceType: ts.Type | undefined,
    ): void {
        for (const [index, element] of pattern.elements.entries()) {
            if (ts.isOmittedExpression(element)) continue;
            const rest = ts.isSpreadElement(element);
            const entryPattern = rest ? element.expression : element;
            const fallback =
                ts.isBinaryExpression(entryPattern) &&
                entryPattern.operatorToken.kind === ts.SyntaxKind.EqualsToken
                    ? entryPattern.right
                    : undefined;
            const name =
                fallback && ts.isBinaryExpression(entryPattern)
                    ? entryPattern.left
                    : entryPattern;
            const lane = sourceType?.getProperty(String(index));
            const itemType = lane
                ? this.context.checker.getTypeOfSymbolAtLocation(lane, name)
                : sourceType &&
                  arrayElementType(this.context.checker, sourceType);
            const readItem = (): Value => {
                if (rest) return this.arrayRestValue(value, index, name);
                if (value.kind === "tuple")
                    return value.tupleElements?.[index] ?? undefinedValue();
                if (value.dataType?.kind === "vector")
                    return this.readVectorBindingElement(value, index, name);
                const type = value.dataType;
                const length =
                    type?.kind === "tuple"
                        ? type.arity
                        : type?.kind === "product"
                          ? type.elements.length
                          : undefined;
                if (length === undefined)
                    this.context.fail(
                        name,
                        "Nested array assignments require represented array storage.",
                    );
                return index < length
                    ? this.fixedTupleElement(value, index, name)!
                    : undefinedValue();
            };
            const readForTarget = (type: DataType): Value =>
                fallback
                    ? this.destructuringDefault(
                          value,
                          index,
                          itemType,
                          readItem,
                          fallback,
                          type,
                      )
                    : readItem();
            if (ts.isArrayLiteralExpression(name)) {
                const type =
                    itemType &&
                    this.context.dataTypes.fromTsType(
                        this.context.checker.getNonNullableType(itemType),
                        name,
                    );
                const item =
                    fallback && type ? readForTarget(type) : readItem();
                if (fallback && !type)
                    this.context.fail(
                        name,
                        "A nested destructuring default requires a concrete array type.",
                    );
                const narrowed = this.narrowOptional(item, name);
                const cpp =
                    this.context.allocateTemporaryCppName("destructure_nested");
                if (!narrowed.dataType)
                    this.context.fail(
                        name,
                        "Nested array assignments require represented array storage.",
                    );
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: cpp,
                    initializer: this.compileKnownValueForSink(
                        narrowed,
                        narrowed.dataType,
                        name,
                    ),
                });
                this.emitArrayAssignmentPattern(
                    name,
                    {
                        ...this.leafValue(cpp, narrowed.dataType),
                        nativeCaptures: [
                            this.context.registerNativeBinding(cpp),
                        ],
                    },
                    itemType &&
                        this.context.checker.getNonNullableType(itemType),
                );
                continue;
            }
            this.emitDestructuringTargetWrite(name, readForTarget);
        }
    }

    /**
     * `({ a: x, b } = source)`: the source evaluated once, then each target
     * written in order from the property it names (an accessor's getter
     * runs as its property is read). Patterns with defaults, nested
     * patterns or a rest decline.
     */
    public emitObjectDestructuringAssignment(
        expression: ts.BinaryExpression,
    ): boolean {
        const left = this.context.unwrap(expression.left);
        if (!ts.isObjectLiteralExpression(left)) return false;
        const targets = this.objectPatternTargets(left);
        if (!targets) return false;
        this.emitObjectPatternWrites(
            targets,
            this.context.compileValue(expression.right),
            expression.right,
        );
        return true;
    }

    /** An object pattern's `{ key: target }` slots, when each is plain. */
    private objectPatternTargets(
        pattern: ts.ObjectLiteralExpression,
    ): { key: string; name: ts.Expression }[] | undefined {
        const targets: { key: string; name: ts.Expression }[] = [];
        for (const { read, target, fallback } of patternSlots(pattern)) {
            const name = this.context.unwrap(target);
            if (
                read.kind !== "member" ||
                read.key === undefined ||
                fallback ||
                !(
                    ts.isIdentifier(name) ||
                    ts.isPropertyAccessExpression(name) ||
                    ts.isElementAccessExpression(name)
                )
            )
                return undefined;
            targets.push({ key: read.key, name });
        }
        return targets;
    }

    /** Writes each object-pattern target from its property of the source, evaluated once. */
    private emitObjectPatternWrites(
        targets: readonly { key: string; name: ts.Expression }[],
        raw: Value,
        node: ts.Expression,
    ): void {
        const narrowed =
            raw.kind === "data" ? this.narrowOptional(raw, node) : raw;
        const source =
            narrowed.kind === "record"
                ? narrowed
                : this.context.bindings.pinValueToTemporary(
                      narrowed,
                      "destructure_source",
                      node,
                  );
        for (const { key, name } of targets)
            this.emitDestructuringTargetWrite(name, () =>
                this.destructuredMember(source, key, name),
            );
    }

    /** The value of property `key` an object destructuring reads from `source`. */
    private destructuredMember(
        source: Value,
        key: string,
        node: ts.Node,
    ): Value {
        if (source.kind === "record") {
            const member = source.recordProperties?.[key];
            if (!member || source.recordGetters?.[key])
                this.context.fail(
                    node,
                    `Object destructuring reads the data property '${key}' of a compile-time record.`,
                );
            return member;
        }
        const type = source.dataType;
        if (source.kind !== "data" || type?.kind !== "struct")
            this.context.fail(
                node,
                "Object destructuring assignment requires a record or struct source.",
            );
        const field = this.context.dataTypes.structField(
            type.name,
            key,
            node,
            "accessors",
        );
        const arrow = this.context.dataTypes.memberAccess(type.name);
        return {
            ...this.leafValue(
                `${source.cpp}${arrow}${field.name}${field.accessor ? ".get()" : ""}`,
                field.type,
            ),
            nativeCaptures: source.nativeCaptures ?? [],
        };
    }

    /**
     * Writes one destructuring assignment target from the item
     * `readForTarget` reads for the target's storage type: a setter, a
     * dictionary entry, an element or a binding, each target reference
     * evaluated just before its item is read.
     */
    private emitDestructuringTargetWrite(
        name: ts.Expression,
        readForTarget: (type: DataType) => Value,
    ): void {
        if (
            (ts.isPropertyAccessExpression(name) ||
                ts.isElementAccessExpression(name)) &&
            memberAccessors(this.context.checker, name, "either").length > 0
        ) {
            if (
                !ts.isPropertyAccessExpression(name) &&
                !ts.isElementAccessExpression(name)
            )
                this.context.fail(
                    name,
                    "An accessor assignment requires a member target.",
                );
            const owner = this.context.compileValue(name.expression);
            const property = ts.isPropertyAccessExpression(name)
                ? name.name.text
                : this.elementKeyName(
                      name,
                      this.context.compileValue(name.argumentExpression),
                  );
            const setter =
                property === undefined
                    ? undefined
                    : owner.recordSetters?.[property];
            if (!setter || owner.moduleNamespace)
                this.context.fail(
                    name,
                    "Destructuring accessors require a represented writable setter.",
                );
            const type = this.dataTypeAt(setter.parameters[0]!);
            if (!type)
                this.context.fail(
                    name,
                    "A destructuring setter requires a concrete parameter type.",
                );
            const item = readForTarget(type);
            const cpp = this.context.allocateTemporaryCppName(
                "destructure_argument",
            );
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: cpp,
                initializer: this.compileKnownValueForSink(item, type, name),
            });
            const argument = {
                ...this.leafValue(cpp, type),
                nativeCaptures: [this.context.registerNativeBinding(cpp)],
            };
            this.context.withRecordScopes(owner, () =>
                this.context.classLowerer.compileSetter(
                    owner,
                    setter,
                    name,
                    argument,
                ),
            );
            return;
        }
        // Evaluate each reference after the RHS completes, immediately
        // before consuming that element. Earlier stores can change later
        // computed targets. Pin the slot before source reads/conversions.
        const entry = this.dictionaryEntry(name);
        const indexed =
            !entry && ts.isElementAccessExpression(name)
                ? this.prepareArrayAssignmentTarget(name)
                : undefined;
        const member =
            !entry && ts.isPropertyAccessExpression(name)
                ? this.preparePropertyAssignmentTarget(name)
                : undefined;
        const target =
            entry?.owner ??
            indexed ??
            member ??
            (ts.isIdentifier(name)
                ? this.context.bindings.lookupOptional(name)
                : this.compileDataPath(name, "write"));
        if (!target || target.freshData)
            this.context.fail(
                name,
                "Destructuring assignment requires a represented writable target.",
            );
        let targetType =
            entry?.dataType.value ??
            valueDataType(target) ??
            (isHandleKind(target.kind)
                ? { kind: "handle", handle: target.kind }
                : undefined);
        if (!targetType)
            this.context.fail(
                name,
                "Destructuring targets require a concrete storage type.",
            );
        if (
            !entry &&
            target.optionalStorageCpp &&
            targetType.kind !== "optional"
        )
            targetType = { kind: "optional", inner: targetType };
        if (
            targetType.kind === "struct" &&
            !this.context.dataTypes.isReferenceStruct(targetType.name)
        )
            this.context.fail(
                name,
                "Destructuring assignment requires reference storage for object targets.",
            );
        let slot = target.optionalStorageCpp ?? target.cpp;
        let key: string | undefined;
        if (!ts.isIdentifier(name) && !indexed) {
            const temporary =
                this.context.allocateTemporaryCppName("destructure_target");
            this.context.emit({
                kind: "declaration",
                type: entry ? "auto" : "auto&&",
                name: temporary,
                initializer: slot,
            });
            slot = temporary;
        }
        if (entry) {
            key = this.context.allocateTemporaryCppName("destructure_key");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: key,
                initializer: entry.keyCpp,
            });
        }
        const item = readForTarget(targetType);
        let cpp = this.compileKnownValueForSink(item, targetType, name);
        // Legacy nullable resource locals store std::optional, while data
        // fields and arrays retain JavaScript's null/undefined wrapper.
        if (
            !entry &&
            target.optionalStorageCpp &&
            target.dataType?.kind !== "optional"
        )
            cpp = `${this.context.dataTypes.cppType(targetType)}{${cpp}}.to_optional()`;
        this.context.emit(
            entry
                ? `${slot}.set(${key}, ${cpp});`
                : `${slot} = ${target.dataStore ? typedArrayStoreExpression(target.dataStore, cpp) : cpp};`,
        );
        this.invalidateStaticElements(target);
        this.context.bindings.invalidateRecordProperties(target);
        if (ts.isIdentifier(name)) this.context.bindings.markVarAssigned(name);
        const root = rootIdentifier(name, (node) => this.context.unwrap(node));
        const owner = root && this.context.bindings.lookupOptional(root);
        if (owner) this.context.bindings.invalidateRecordProperties(owner);
    }

    /** The right side may replace the last owner of the record being assigned. */
    private preparePropertyAssignmentTarget(
        access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): Value | undefined {
        return this.context.probeEmission(() => {
            // Intrinsic receivers have their own write dispatch. Only an
            // owned record needs a snapshot before evaluating the right side.
            const type = this.dataTypeAt(access.expression);
            if (
                type?.kind !== "struct" ||
                !this.context.dataTypes.isReferenceStruct(type.name)
            )
                return undefined;
            const owner = this.context.compileValue(access.expression);
            if (
                owner.dataType?.kind !== "struct" ||
                !this.context.dataTypes.isReferenceStruct(owner.dataType.name)
            )
                return undefined;
            const cpp =
                this.context.allocateTemporaryCppName("destructure_record");
            this.context.reachJsData();
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: cpp,
                initializer: `bbl::js::snapshot_value(${owner.cpp})`,
            });
            const retained = {
                ...owner,
                cpp,
                nativeCaptures: [this.context.registerNativeBinding(cpp)],
            };
            // The prepared receiver may have come from a getter. Withdraw
            // its shared field fact without evaluating that receiver again.
            this.invalidateRecordFieldSnapshot(access, retained);
            if (ts.isPropertyAccessExpression(access))
                return this.compilePropertyFromValue(retained, access);
            const field = this.elementRead(retained, access, "write");
            if (!field) return undefined;
            const resource =
                field.dataType?.kind === "handle" && field.dataType.ownedEngine
                    ? representedStorage(field)
                    : undefined;
            const slot = this.context.allocateTemporaryCppName("record_slot");
            this.context.emit({
                kind: "declaration",
                type: "auto&&",
                name: slot,
                initializer: resource?.cpp ?? field.cpp,
            });
            if (resource)
                return withNativeMetadata(
                    this.leafValue(slot, resource.type),
                    field,
                );
            return {
                ...field,
                cpp: slot,
                nativeCaptures: [this.context.registerNativeBinding(slot)],
            };
        });
    }

    /** Keep the array and key, never a vector slot that a default can invalidate. */
    private prepareArrayAssignmentTarget(
        access: ts.ElementAccessExpression,
    ): Value | undefined {
        return this.context.probeEmission(() => {
            const owner = this.context.compileValue(access.expression);
            const type = owner.dataType;
            if (
                !type ||
                (type.kind !== "vector" &&
                    type.kind !== "tuple" &&
                    type.kind !== "product" &&
                    !isTypedArrayType(type))
            )
                return undefined;
            const cpp =
                this.context.allocateTemporaryCppName("destructure_array");
            this.context.emit({
                kind: "declaration",
                type: "auto",
                name: cpp,
                initializer: owner.cpp,
            });
            const index = this.context.compileValue(access.argumentExpression);
            const key =
                this.context.allocateTemporaryCppName("destructure_index");
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: key,
                initializer: this.compileKnownValueForSink(
                    index,
                    { kind: "number" },
                    access.argumentExpression,
                ),
                attributes: "[[maybe_unused]] ",
            });
            return this.elementRead(
                {
                    ...owner,
                    cpp,
                    nativeCaptures: [this.context.registerNativeBinding(cpp)],
                },
                access,
                "write",
                {
                    kind: "number",
                    cpp: key,
                    ...(index.staticNumber === undefined
                        ? {}
                        : { staticNumber: index.staticNumber }),
                    nativeCaptures: [this.context.registerNativeBinding(key)],
                },
            );
        });
    }

    /** Defaults evaluate lazily, after the reference and one source read. */
    private destructuringDefault(
        source: Value,
        index: number,
        sourceType: ts.Type | undefined,
        read: () => Value,
        fallback: ts.Expression,
        type: DataType,
    ): Value {
        const vector =
            source.dataType?.kind === "vector" ? source.dataType : undefined;
        let item: Value;
        let absent: string;
        const sourceAbsence = sourceType && nullability(sourceType);
        const hasNull = sourceAbsence?.null === true;
        const hasUndefined = sourceAbsence?.undefined === true;
        if (vector) {
            const resultType = this.context.dataTypes.absentableElement(
                vector.element,
            );
            item = this.leafValue(
                `bbl::js::array_relative_at<${this.context.dataTypes.cppType(resultType)}>(${source.cpp}, ${index}.0)`,
                resultType,
            );
            absent = hasNull ? `${source.cpp}.size() <= ${index}` : "";
        } else {
            item = read();
            if (item.kind === "json-null")
                return absenceOf(item) === "undefined"
                    ? this.context.compileValue(fallback)
                    : item;
            absent = "false";
        }
        const innerOptional =
            vector?.element.kind === "optional" ||
            (!vector && item.dataType?.kind === "optional");
        if (
            (hasNull && hasUndefined) ||
            (innerOptional &&
                (!sourceType ||
                    (sourceType.flags & ts.TypeFlags.TypeParameter) !== 0))
        )
            this.context.fail(
                fallback,
                "Destructuring defaults require distinguishable null and undefined source elements.",
            );
        const saved = this.context.allocateTemporaryCppName(
            "destructure_element",
        );
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: saved,
            initializer: item.cpp,
        });
        item = {
            ...item,
            cpp: saved,
            nativeCaptures: [this.context.registerNativeBinding(saved)],
        };
        if (vector) absent ||= `!${optionalPresentCpp(saved)}`;
        else if (hasUndefined && item.dataType?.kind === "optional")
            absent = `!${optionalPresentCpp(saved)}`;
        if (vector?.element.kind === "struct" && hasUndefined)
            absent = `(${absent} || !${saved}.value())`;
        const present =
            vector && vector.element.kind !== "optional"
                ? this.leafValue(`${saved}.value()`, vector.element)
                : item;
        if (knownCondition(absent) === false) return present;
        const cpp = this.context.allocateTemporaryCppName(
            "destructure_default",
        );
        this.context.emit({
            kind: "declaration",
            type: this.context.dataTypes.cppType(type),
            name: cpp,
            initializer: "",
            initialization: "default",
        });
        this.emitGuardedStore(absent, () => {
            const replacement = this.compileForSink(fallback, type);
            this.context.emit({
                kind: "expression",
                code: `${cpp} = ${replacement};`,
            });
        });
        this.context.emit("else {");
        this.context.increaseIndent();
        this.context.emit({
            kind: "expression",
            code: `${cpp} = ${this.compileKnownValueForSink(present, type, fallback)};`,
        });
        this.context.decreaseIndent();
        this.context.emit({ kind: "close", code: "}" });
        return {
            ...this.leafValue(cpp, type),
            nativeCaptures: [this.context.registerNativeBinding(cpp)],
        };
    }

    private emitSwapAssignment(expression: ts.BinaryExpression): boolean {
        const left = this.context.unwrap(expression.left);
        const right = this.context.unwrap(expression.right);
        if (
            !ts.isArrayLiteralExpression(left) ||
            !ts.isArrayLiteralExpression(right) ||
            left.elements.length !== right.elements.length ||
            left.elements.length !== 2
        ) {
            this.context.fail(
                expression,
                "Array destructuring assignment supports exactly two elements.",
            );
        }
        const targets = left.elements.map((element) => {
            const target =
                this.compileDataPath(element, "write") ??
                (ts.isIdentifier(element)
                    ? this.context.bindings.lookupOptional(element)
                    : undefined);
            if (!target || target.kind !== "number") {
                this.context.fail(
                    element,
                    "Swap destructuring requires numeric data elements.",
                );
            }
            return target;
        });
        const sources = right.elements.map((element) =>
            this.context.compileNumber(element, "double"),
        );
        const temporaries = sources.map((source) => {
            const name = this.context.allocateTemporaryCppName("swap");
            this.context.emit({
                kind: "declaration",
                type: "const double",
                name: name,
                initializer: source,
            });
            return name;
        });
        targets.forEach((target, index) => {
            this.context.emit({
                kind: "expression",
                code: `${target.cpp} = ${temporaries[index]};`,
            });
        });
        return true;
    }

    /**
     * Emits `path++` / `path--` for numeric data paths. Returns false when
     * the operand is not a data path.
     */
    public emitPostfixUnary(expression: ts.PostfixUnaryExpression): boolean {
        if (this.compileJsonUpdate(expression)) return true;
        const place = this.numericUpdatePlace(expression.operand, true);
        if (!place) return false;
        if (place.kind === "scalar") {
            this.context.emit(
                `${place.cpp}${
                    expression.operator === ts.SyntaxKind.PlusPlusToken
                        ? "++"
                        : "--"
                };`,
            );
            return true;
        }
        this.emitNumericUpdate(place, expression.operand, (previous) =>
            updateStepCpp(expression, previous),
        );
        return true;
    }

    /**
     * `x++`, `x--`, `++x` and `--x` where the expression's value is used:
     * the old value after ToNumeric for a postfix form, the new one for a
     * prefix form. The operand's place is resolved once.
     */
    public compileUpdateValue(
        expression: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    ): Value | undefined {
        if (!isUpdateExpression(expression)) return undefined;
        const json = this.compileJsonUpdate(expression);
        if (json) return json;
        const place = this.numericUpdatePlace(expression.operand, false);
        if (!place) return undefined;
        const postfix = ts.isPostfixUnaryExpression(expression);
        if (place.kind === "scalar") {
            const operator =
                expression.operator === ts.SyntaxKind.PlusPlusToken
                    ? "++"
                    : "--";
            const value: Value = {
                ...place.target,
                cpp: postfix
                    ? `(${place.cpp}${operator})`
                    : `(${operator}${place.cpp})`,
                impure: true,
            };
            delete writable(value).staticNumber;
            return value;
        }
        const update = this.emitNumericUpdate(
            place,
            expression.operand,
            (previous) => updateStepCpp(expression, previous),
        );
        return {
            kind: "number",
            cpp: postfix ? update.previous : update.next,
            dataType: { kind: "number" },
            impure: true,
        };
    }

    /**
     * The entry a numeric update or compound assignment of `operand` writes,
     * resolved in one probe: a Record entry (a Map entry, as the assignment
     * lowering writes it) or a dictionary member with a number value.
     * "not-number" for a Record entry of another value type, which is no
     * numeric place; undefined, with nothing emitted, for any other operand.
     */
    private entryUpdatePlace(
        operand: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): EntryUpdatePlace | "not-number" | undefined {
        return this.context.probeEmission(
            (): EntryUpdatePlace | "not-number" | undefined => {
                if (ts.isPropertyAccessExpression(operand)) {
                    const found = this.dictionaryEntry(operand);
                    return found?.dataType.value.kind === "number"
                        ? { kind: "entry", ...found }
                        : undefined;
                }
                const owner = this.indexedMapOwner(operand);
                if (!owner) return undefined;
                if (owner.dataType.value.kind !== "number") return "not-number";
                return {
                    kind: "entry",
                    owner,
                    dataType: owner.dataType,
                    keyCpp: this.compileKnownValueForSink(
                        this.context.compileValue(operand.argumentExpression),
                        owner.dataType.key,
                        operand.argumentExpression,
                    ),
                };
            },
            (place) => typeof place === "object",
        );
    }

    /** Numeric setters and accessor slots, read once before the RHS and stored through the same owner. */
    private accessorNumberPlace(
        operand: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ):
        | Extract<NumericUpdatePlace, { kind: "accessor" | "setter" }>
        | undefined {
        const setter = this.recordSetterPlace(operand);
        if (setter) return setter;
        const slot = this.accessorSlot(operand, "number");
        return slot === undefined ? undefined : { kind: "accessor", slot };
    }

    /**
     * The accessor slot of a `kind` data field `operand` names (a member
     * a record stores in an accessor slot, such as a class instance's
     * interface view), its reference owner held once for the read and the
     * store; undefined for any other operand.
     */
    private accessorSlot(
        operand: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        kind: "number" | "string",
    ): string | undefined {
        if (
            !ts.isPropertyAccessExpression(operand) ||
            !this.mayWriteAccessor(operand)
        )
            return undefined;
        return this.context.probeEmission(() => {
            const raw =
                this.compileDataPath(operand.expression, "read") ??
                this.context.compileValue(operand.expression);
            const owner = this.narrowOptional(raw, operand.expression);
            const field = this.accessorField(owner, operand.name.text, operand);
            if (
                !field ||
                field.type.kind !== kind ||
                owner.dataType?.kind !== "struct"
            )
                return undefined;
            const reference = this.context.dataTypes.isReferenceStruct(
                owner.dataType.name,
            );
            const held = reference
                ? this.context.bindings.pinValueToTemporary(
                      owner,
                      "accessor_owner",
                      operand.expression,
                  )
                : owner;
            return `${held.cpp}${this.context.dataTypes.memberAccess(owner.dataType.name)}${field.name}`;
        });
    }

    /**
     * A member whose record carries an accessor (a class or object-literal
     * `get` / `set`): `o.v op= x` and `o.v++` read the getter and store
     * through the setter, never into the place the getter returned.
     */
    private recordSetterPlace(
        operand: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): Extract<NumericUpdatePlace, { kind: "setter" }> | undefined {
        const key = staticAccessKey(this.context.checker, operand);
        if (key === undefined) return undefined;
        const accessor = this.context.probeEmission(
            () => {
                const owner = this.context.resolveRecordValue(
                    operand.expression,
                );
                return Boolean(
                    owner?.recordSetters?.[key] || owner?.recordGetters?.[key],
                );
            },
            () => false,
        );
        return accessor ? { kind: "setter", operand, key } : undefined;
    }

    /**
     * The storage a numeric update writes, resolved once: a native number
     * (`x++` applies directly), an optional number slot, or a dictionary
     * entry. Undefined, with nothing emitted, for any other operand.
     */
    private numericUpdatePlace(
        operandExpression: ts.Expression,
        narrowScalar: boolean,
    ): NumericUpdatePlace | undefined {
        const operand = this.context.unwrap(operandExpression);
        if (ts.isIdentifier(operand)) {
            // A number local applies `++` in place: nothing to probe.
            const bound = this.context.bindings.lookupOptional(operand);
            if (bound?.kind === "number")
                return { kind: "scalar", cpp: bound.cpp, target: bound };
        } else if (
            ts.isPropertyAccessExpression(operand) ||
            ts.isElementAccessExpression(operand)
        ) {
            const accessor = this.accessorNumberPlace(operand);
            if (accessor) return accessor;
            const entry = this.entryUpdatePlace(operand);
            if (entry === "not-number") return undefined;
            if (entry) return entry;
        } else return undefined;
        return this.context.probeEmission(
            (): NumericUpdatePlace | undefined => {
                const rawTarget =
                    this.compileDataPath(operandExpression, "write") ??
                    (ts.isIdentifier(operand)
                        ? this.context.bindings.lookupOptional(operand)
                        : undefined);
                if (!rawTarget) return undefined;
                const target = narrowScalar
                    ? this.narrowOptional(rawTarget, operandExpression)
                    : rawTarget;
                if (target.kind === "number")
                    return { kind: "scalar", cpp: target.cpp, target };
                return this.optionalNumberPlace(target);
            },
        );
    }

    /** A written optional-number slot, the place a numeric update stores. */
    private optionalNumberPlace(
        target: Value,
    ): Extract<NumericUpdatePlace, { kind: "optional" }> | undefined {
        return target.kind === "data" &&
            !target.freshData &&
            target.dataType?.kind === "optional" &&
            target.dataType.inner.kind === "number"
            ? {
                  kind: "optional",
                  target: { ...target, dataType: target.dataType },
              }
            : undefined;
    }

    /**
     * Reads, updates and stores one optional-number slot or dictionary
     * entry, in JavaScript's order: the place, its old value (ToNumeric: an
     * absent undefined reads NaN, an absent null 0), then whatever `next`
     * evaluates, then the store.
     */
    private emitNumericUpdate(
        place: Exclude<NumericUpdatePlace, { kind: "scalar" }>,
        operand: ts.Expression,
        next: (previous: string) => string,
    ): { previous: string; next: string } {
        const previous =
            this.context.allocateTemporaryCppName("update_previous");
        const stored = this.context.allocateTemporaryCppName("update_next");
        let read: string;
        let store: (value: string) => string;
        let storeThroughSetter: ((value: string) => void) | undefined;
        if (place.kind === "setter") {
            const owner = this.context.resolveRecordValue(
                place.operand.expression,
            );
            const setter = owner?.recordSetters?.[place.key];
            if (!owner || !setter)
                this.context.fail(
                    place.operand,
                    "A member with a getter and no setter cannot be written: a module throws a TypeError.",
                );
            const value = this.context.compileValue(place.operand);
            if (value.kind !== "number")
                this.context.fail(
                    place.operand,
                    "A numeric update through an accessor requires a number getter.",
                );
            read = value.cpp;
            store = () => "";
            storeThroughSetter = (stored) =>
                this.context.compileRecordSetter(
                    owner,
                    setter,
                    place.operand,
                    this.leafValue(stored, { kind: "number" }),
                );
        } else if (place.kind === "accessor") {
            read = `${place.slot}.get()`;
            store = (value) => `${place.slot}.set(${value});`;
        } else if (place.kind === "entry") {
            const owner = this.context.allocateTemporaryCppName("update_owner");
            const key = this.context.allocateTemporaryCppName("update_key");
            this.context.emit({
                kind: "declaration",
                type: "auto&&",
                name: owner,
                initializer: place.owner.cpp,
            });
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: key,
                initializer:
                    place.dataType.key.kind === "string"
                        ? snapshotReadCpp(
                              this.leafValue(place.keyCpp, place.dataType.key),
                          )
                        : place.keyCpp,
            });
            read = `bbl::js::number_from_optional(${owner}.get(${key}))`;
            store = (value) => `${owner}.set(${key}, ${value});`;
        } else {
            const slot = this.context.allocateTemporaryCppName("update_slot");
            this.context.emit({
                kind: "declaration",
                type: "auto&&",
                name: slot,
                initializer: place.target.cpp,
            });
            read =
                numberFromOptionalCpp(
                    this.context.checker,
                    { ...place.target, cpp: slot },
                    this.context.unwrap(operand),
                ) ??
                this.context.fail(
                    operand,
                    "A numeric update requires distinguishable null and undefined storage.",
                );
            store = (value) =>
                `${slot} = ${this.compileKnownValueForSink(
                    this.leafValue(value, { kind: "number" }),
                    place.target.dataType,
                    operand,
                )};`;
        }
        this.context.reachJsData();
        this.context.emit({
            kind: "declaration",
            type: "const double",
            name: previous,
            initializer: read,
        });
        this.context.emit({
            kind: "declaration",
            type: "const double",
            name: stored,
            initializer: next(previous),
        });
        if (storeThroughSetter) storeThroughSetter(stored);
        else this.context.emit({ kind: "expression", code: store(stored) });
        const target = this.context.unwrap(operand);
        if (this.compoundValues.get(target) === "pending")
            this.compoundValues.set(
                target,
                this.leafValue(stored, { kind: "number" }),
            );
        if (place.kind === "entry")
            this.context.bindings.invalidateRecordProperties(place.owner);
        else this.invalidateRecordFieldSnapshot(this.context.unwrap(operand));
        return { previous, next: stored };
    }

    private compileJsonUpdate(
        expression: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    ): Value | undefined {
        const place = this.jsonPlace(this.context.unwrap(expression.operand));
        if (!place) return undefined;
        const previous =
            this.context.allocateTemporaryCppName("update_previous");
        const next = this.context.allocateTemporaryCppName("update_next");
        this.context.emit({
            kind: "declaration",
            type: "const double",
            name: previous,
            initializer: `${place.read}.to_number()`,
        });
        this.context.emit({
            kind: "declaration",
            type: "const double",
            name: next,
            initializer: `${previous} ${expression.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-"} 1.0`,
        });
        this.context.emit({
            kind: "expression",
            code: place.store(`bbl::js::json_value(${next})`),
        });
        return this.leafValue(
            ts.isPrefixUnaryExpression(expression) ? next : previous,
            { kind: "number" },
        );
    }

    /**
     * Produces a boolean C++ expression for a data condition operand, or
     * undefined when the expression is not data-typed.
     */
    public conditionOperand(expression: ts.Expression): string | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (ts.isElementAccessExpression(unwrapped)) {
            const guarded = this.compileGuardableElementAccess(unwrapped);
            const truthiness = guarded && this.truthinessCondition(guarded);
            if (truthiness !== undefined) return truthiness;
        }
        const value =
            this.compileDataPath(unwrapped, "read") ??
            this.context.compileValue(unwrapped);
        if (!value) {
            return undefined;
        }
        return this.truthinessCondition(value);
    }

    /**
     * A document member of a number or boolean type that reads one value
     * wherever the documents the package serves are the ones generation
     * holds (`packagedValueDomain`, whose leaves are values of that kind):
     * that value, where no write in the program replaces a member on the
     * way once its record is built (`membersStayAsBuilt`). Undefined for
     * any other.
     */
    public packagedPrimitive(access: ts.Expression): Value | undefined {
        const kind = valueKindOf(
            this.context.checker.getTypeAtLocation(access),
        );
        if (kind !== "number" && kind !== "boolean") return undefined;
        const stays = this.membersStayAsBuilt(access);
        if (!stays && !this.membersStayAsBuilt(access, "outer"))
            return undefined;
        const domain = this.context.packagedValueDomain(access, kind);
        if (domain?.length !== 1) return undefined;
        const [text] = domain as [string];
        let value: Value | undefined;
        if (kind === "boolean") {
            const known = knownCondition(text);
            value =
                known === undefined
                    ? undefined
                    : { kind: "boolean", cpp: text, staticBoolean: known };
        } else {
            const number = Number(text);
            value =
                text === (Object.is(number, -0) ? "-0" : String(number))
                    ? numberConstantValue(number)
                    : undefined;
        }
        // A write that runs only while the member holds another value
        // leaves it holding this one.
        return value &&
            (stays ||
                this.membersStayAsBuilt(access, {
                    value: value.staticNumber ?? value.staticBoolean,
                }))
            ? value
            : undefined;
    }

    /**
     * Whether no write in the program replaces any member a chain of named
     * member reads goes through, once the record holding it is built
     * (`builtRecordFieldIsWritten`): a read through a run-time key may be
     * any member. `leaf` "outer" asks of the members the read goes through
     * only; a known value asks of the read member too, a write that runs
     * only while it holds another value not counted. A member the read goes
     * through holds the record the next read is made of: where its type is
     * a record's, a write that runs only while it holds no record
     * (`HELD_RECORD`) is not counted.
     */
    private membersStayAsBuilt(
        access: ts.Expression,
        leaf?: "outer" | { readonly value: unknown },
    ): boolean {
        const { checker } = this.context;
        for (
            let node = this.context.unwrap(access);
            isMemberAccess(node);
            node = this.context.unwrap(node.expression)
        ) {
            const name = ts.isPropertyAccessExpression(node)
                ? node.name.text
                : literalKey(node.argumentExpression);
            if (name === undefined) return false;
            const read = node === this.context.unwrap(access);
            if (read && leaf === "outer") continue;
            const held = checker.getNonNullableType(
                checker.getTypeAtLocation(node),
            );
            const holding = read
                ? leaf !== "outer"
                    ? leaf
                    : undefined
                : recordObjectType(checker, held)
                  ? { value: HELD_RECORD }
                  : undefined;
            if (
                builtRecordFieldIsWritten(
                    this.context,
                    checker.getNonNullableType(
                        checker.getTypeAtLocation(node.expression),
                    ),
                    name,
                    holding,
                )
            )
                return false;
        }
        return true;
    }

    /**
     * The object literal a `const` holding a table initializes
     * (`constObjectLiteral`), with its members, when it only stores named
     * data; undefined for any other owner.
     */
    private constTable(
        access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): ConstTable | undefined {
        const created = constObjectLiteral(
            this.context.checker,
            access.expression,
        )?.literal;
        const members =
            created &&
            ts.isObjectLiteralExpression(created) &&
            plainDataMembers(created);
        return members ? { literal: created, members } : undefined;
    }

    /**
     * A member a known key reads of a `const` an object literal initializes:
     * the native read, holding what generation knows of the literal's
     * member where no write in the program replaces it (`recordFieldIsWritten`):
     * the entry itself, each scalar member kept, and for its own keys every
     * other property its type declares. A write that runs only while its
     * slot holds another value than the literal's (a record for the entry,
     * the scalar for a member, `undefined` for a key it does not spell)
     * never replaces it.
     */
    private tableMember(
        access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        table: ConstTable,
        key: string,
        read: Value,
    ): Value {
        const entry = table.members
            .filter((member) => member.key === key)
            .at(-1);
        const literal = entry && unwrapExpression(entry.value);
        const checker = this.context.checker;
        if (
            !literal ||
            !ts.isObjectLiteralExpression(literal) ||
            recordFieldIsWritten(
                this.context,
                checker.getTypeAtLocation(access.expression),
                key,
                false,
                table.literal,
                { value: HELD_RECORD },
            )
        )
            return read;
        const known = this.context.probeEmission(
            () => this.context.compileValue(literal),
            () => false,
        );
        if (known.kind !== "record" || !known.recordProperties) return read;
        const entryType = checker.getTypeAtLocation(access);
        const unwritten = (name: string, value?: unknown): boolean =>
            !recordFieldIsWritten(
                this.context,
                entryType,
                name,
                false,
                literal,
                { value },
            );
        const properties: Record<string, Value> = {};
        for (const [name, member] of Object.entries(known.recordProperties))
            if (
                hasScalarFacts(member) &&
                !member.parameterBinding &&
                unwritten(
                    name,
                    member.staticString ??
                        member.staticNumber ??
                        member.staticBoolean,
                )
            ) {
                const kept: Value = { ...member };
                writable(kept).readOnly = true;
                properties[name] = kept;
            }
        const ownKeys =
            known.recordOwnKeys ?? Object.keys(known.recordProperties);
        const keysKept = checker
            .getPropertiesOfType(entryType)
            .every(
                (property) =>
                    ownKeys.includes(property.name) || unwritten(property.name),
            );
        if (Object.keys(properties).length === 0 && !keysKept) return read;
        const member: Value = { ...read };
        writable(member).recordProperties = properties;
        if (keysKept) writable(member).recordOwnKeys = ownKeys;
        return member;
    }

    /**
     * The one JavaScript truthiness of a value the caller already compiled,
     * as a native condition. Presence alone -- whether a nullable is there,
     * whatever it holds -- is `presenceCpp`'s.
     */
    public truthinessCondition(value: Value): string | undefined {
        if (isUndefinedDataType(value.dataType))
            return `(static_cast<void>(${value.cpp}), false)`;
        // A promise is an object. One held in a name has nothing to run,
        // so generation knows the test.
        if (value.kind === "promise")
            return !value.impure && isCppPath(value.cpp)
                ? "true"
                : `(static_cast<void>(${value.cpp}), true)`;
        if (value.kind === "data" && value.dataType?.kind === "event-target")
            return "true";
        const primitive =
            value.kind === "data" ? primitiveTraits(value.dataType) : undefined;
        if (primitive) return primitive.truthyCpp(value.cpp);
        if (value.kind === "data" && isOpaqueReference(value.dataType)) {
            return (
                objectTruthinessCpp(value) ?? `static_cast<bool>(${value.cpp})`
            );
        }
        if (
            value.kind === "data" &&
            (value.dataType?.kind === "product" ||
                value.dataType?.kind === "iterator" ||
                value.dataType?.kind === "prototype")
        ) {
            return objectTruthinessCpp(value) ?? "true";
        }
        if (value.kind === "data" && value.dataType?.kind === "union") {
            return `bbl::js::union_truthy(${value.cpp})`;
        }
        // A primitive read through a maybe-absent owner (`found?.name`)
        // carries the owner's presence flag beside a storage read that is
        // only valid when present: `undefined` is falsy, and the flag
        // short-circuits the read.
        const whenPresent = (truthy: string): string => {
            const present = presenceFlagCpp(value);
            return present === undefined ? truthy : `(${present} && ${truthy})`;
        };
        if (
            value.kind === "boolean" ||
            (value.kind === "data" && value.dataType?.kind === "boolean")
        ) {
            return whenPresent(
                value.staticBoolean === undefined
                    ? value.cpp
                    : value.staticBoolean
                      ? "true"
                      : "false",
            );
        }
        if (value.kind === "number") {
            if (value.staticNumber !== undefined) {
                return value.staticNumber === 0 ||
                    Number.isNaN(value.staticNumber)
                    ? "false"
                    : whenPresent("true");
            }
            this.context.reachJsData();
            return whenPresent(`bbl::js::number_truthy(${value.cpp})`);
        }
        if (
            value.kind === "tuple" ||
            value.kind === "record" ||
            value.kind === "callback" ||
            value.kind === "asset-root"
        ) {
            // Present arrays, objects and functions are truthy.
            // Specialized records can also carry an optional-presence
            // guard instead of storing a native optional value.
            return objectTruthinessCpp(value) ?? "true";
        }
        if (
            value.kind === "data" &&
            value.dataType !== undefined &&
            (isTypedArrayType(value.dataType) ||
                [
                    "vector",
                    "span",
                    "tuple",
                    "table",
                    "map",
                    "set",
                    "arraybuffer",
                    "dataview",
                    "bufferview",
                    "numberindex",
                    "arguments",
                    "enummap",
                ].includes(value.dataType.kind))
        ) {
            // JavaScript containers and typed arrays are objects and are
            // therefore truthy even when their native storage is empty.
            return objectTruthinessCpp(value) ?? "true";
        }
        if (isJsonValue(value)) {
            // A parsed document is JavaScript-falsy exactly where the
            // browser says: `null`, an absent property, `false`, `0`, NaN
            // and the empty string; a value stating its truthiness (an arm
            // of a run-time case split) is what it states.
            return statedTruthinessCpp(value) ?? `${value.cpp}.truthy()`;
        }
        if (isStringValue(value)) {
            if (value.staticString !== undefined) {
                return value.staticString.length === 0
                    ? "false"
                    : whenPresent("true");
            }
            return whenPresent(
                value.kind === "string"
                    ? `!std::string(${value.cpp}).empty()`
                    : `!${value.cpp}.empty()`,
            );
        }
        if (value.kind === "data" && value.dataType?.kind === "enum") {
            // A string-literal union is falsy only as its empty member.
            if (
                !this.context.dataTypes
                    .enumMembers(value.dataType.name)
                    .includes("")
            )
                return whenPresent("true");
            const empty = this.context.dataTypes.enumMemberCpp(
                value.dataType,
                "",
                this.context.sourceFile,
            );
            return whenPresent(`(${value.cpp} != ${empty})`);
        }
        if (value.kind === "file") {
            // FileList index zero uses an empty opaque handle for absence.
            // A selected File is an object and therefore truthy regardless of
            // its contents; cancellation is the empty handle.
            return `static_cast<bool>(${value.cpp})`;
        }
        if (value.kind === "data" && value.dataType?.kind === "optional") {
            if (knownAbsent(value)) {
                return "false";
            }
            if (
                knownCondition(value.optionalFoundCpp) === true &&
                (value.dataType.inner.kind === "struct" ||
                    value.dataType.inner.kind === "vector" ||
                    value.dataType.inner.kind === "handle")
            ) {
                return "true";
            }
            if (value.staticBoolean !== undefined) {
                return value.staticBoolean ? whenPresent("true") : "false";
            }
            if (value.staticNumber !== undefined) {
                return value.staticNumber === 0 ||
                    Number.isNaN(value.staticNumber)
                    ? "false"
                    : whenPresent("true");
            }
            if (value.staticString !== undefined) {
                return value.staticString.length === 0
                    ? "false"
                    : whenPresent("true");
            }
            // The stored engagement and, once engaged, the value's own
            // truthiness. A presence flag beside the storage (an unchecked
            // element read's in-range test) is the slot's presence, so it
            // must hold too.
            const stated = statedTruthinessCpp(value);
            if (stated !== undefined) return stated;
            const inner = value.dataType.inner;
            if (["boolean", "string", "number"].includes(inner.kind)) {
                this.context.reachJsData();
                return whenPresent(`bbl::js::nullable_truthy(${value.cpp})`);
            }
            if (inner.kind === "union") {
                return whenPresent(
                    `([](const auto& value) { return value.has_value() && bbl::js::union_truthy(*value); }(${value.cpp}))`,
                );
            }
            if (
                inner.kind === "enum" &&
                this.context.dataTypes.enumMembers(inner.name).includes("")
            ) {
                const empty = this.context.dataTypes.enumMemberCpp(
                    inner,
                    "",
                    this.context.sourceFile,
                );
                return whenPresent(
                    `([](const auto& value) { return value.has_value() && *value != ${empty}; }(${value.cpp}))`,
                );
            }
            return whenPresent(optionalPresentCpp(value.cpp));
        }
        // Every other value that states truthiness or carries a presence
        // flag is an object: truthy exactly when present.
        const object = objectTruthinessCpp(value);
        if (object !== undefined) return object;
        if (
            isHandleKind(value.kind) ||
            value.dataType?.kind === "handle" ||
            value.dataType?.kind === "platform-event" ||
            value.kind === "platform-mouse-event" ||
            value.kind === "platform-keyboard-event"
        ) {
            // Native handle numbers and payload fields are not JavaScript
            // truthiness. Every present owner is an object, including handle
            // zero; absence was handled by its represented guard above.
            return value.cpp && !readsNativeStorage(value)
                ? `(static_cast<void>(${value.cpp}), true)`
                : "true";
        }
        if (
            value.kind === "data" &&
            value.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(value.dataType.name)
        ) {
            // An optional object stored in a Map/array uses the reference's
            // null state directly rather than wrapping it in std::optional;
            // one known to hold an object states so (`presentReference`).
            return (
                objectTruthinessCpp(value) ?? `static_cast<bool>(${value.cpp})`
            );
        }
        // An inline record is an object, present wherever it is held.
        if (value.kind === "data" && value.dataType?.kind === "struct")
            return value.cpp && !readsNativeStorage(value)
                ? `(static_cast<void>(${value.cpp}), true)`
                : "true";
        if (value.kind === "json-null") {
            return "false";
        }
        if (value.kind === "data" && value.dataType?.kind === "function") {
            return `static_cast<bool>(${value.cpp})`;
        }
        return undefined;
    }

    /** Which absent value a nullish operand names: `null`, `undefined`, or neither for another expression. */
    private absentLiteral(
        expression: ts.Expression,
    ): "null" | "undefined" | undefined {
        const node = this.context.unwrap(expression);
        const literal = nullishLiteral(this.context.checker, node);
        if (literal) return literal;
        if (ts.isIdentifier(node)) {
            const bound = this.context.bindings.lookupOptional(node);
            if (bound?.kind === "json-null") return absenceOfNull(bound);
        }
        return undefined;
    }

    /**
     * `record[key] === undefined` where a run-time key selects a field of a
     * struct: the selected field's own absence test, the record and the key
     * evaluated once. A finite string-literal key union selects among its
     * members (undefined where they share one type: the element read
     * decides); a string key among every field, a key no field has reading
     * undefined unless Object.prototype has it.
     */
    private keyedFieldAbsence(
        access: ts.ElementAccessExpression,
        literal: "null" | "undefined" | undefined,
        negated: boolean,
        loose: boolean,
    ): string | undefined {
        if (ts.isOptionalChain(access)) return undefined;
        const keyType = this.dataTypeAt(access.argumentExpression);
        if (keyType?.kind !== "enum" && keyType?.kind !== "string")
            return undefined;
        return this.context.probeEmission(() => {
            const path = this.compileDataPath(access.expression, "read");
            const owner =
                path?.kind === "data"
                    ? this.narrowOptional(path, access.expression)
                    : undefined;
            const dataType = owner?.dataType;
            if (!owner || dataType?.kind !== "struct") return undefined;
            const all = this.context.dataTypes.structFields(
                dataType.name,
                access,
                "accessors",
            );
            const fields =
                keyType.kind === "enum"
                    ? this.context.dataTypes
                          .enumMembers(keyType.name)
                          .map((member) =>
                              this.context.dataTypes.structField(
                                  dataType.name,
                                  member,
                                  access,
                                  "accessors",
                              ),
                          )
                    : all;
            // Fields of one type read through the element read (a dictionary
            // view of a string key needs one non-nullable type).
            const first = fields[0];
            if (
                !first ||
                (fields.every((field) =>
                    dataTypesEqual(field.type, first.type),
                ) &&
                    (keyType.kind === "enum" ||
                        (first.type.kind !== "optional" &&
                            first.type.kind !== "json")))
            )
                return undefined;
            const receiver = this.context.bindings.pinValueToTemporary(
                owner,
                "keyed_owner",
                access.expression,
            );
            const key = this.context.allocateTemporaryCppName("property_key");
            this.context.emit({
                kind: "declaration",
                type:
                    keyType.kind === "enum"
                        ? "const auto"
                        : "const std::string",
                name: key,
                initializer:
                    keyType.kind === "enum"
                        ? this.compileEnumIndex(
                              access.argumentExpression,
                              keyType.name,
                          )
                        : this.compileForSink(access.argumentExpression, {
                              kind: "string",
                          }),
            });
            const arrow = this.context.dataTypes.memberAccess(dataType.name);
            const tests = fields.map((field) => {
                const test = this.absentComparison(
                    this.leafValue(
                        `${receiver.cpp}${arrow}${field.name}${field.accessor ? ".get()" : ""}`,
                        field.type,
                    ),
                    access,
                    literal,
                    negated,
                    loose,
                );
                if (test === undefined)
                    this.context.fail(
                        access,
                        `Property '${field.sourceName}' has no absent state to compare.`,
                    );
                return test;
            });
            const selects = (index: number): string =>
                this.literalEquality(
                    key,
                    keyType,
                    fields[index]!.sourceName,
                    access,
                );
            // A key no field has reads an inherited method, or undefined.
            let selected: string;
            if (keyType.kind === "enum") selected = tests.at(-1)!;
            else {
                this.context.reachJsData();
                const inherited = `bbl::js::object_prototype_has_property(${key})`;
                const absent =
                    literal === "null" && !loose ? "false" : `!${inherited}`;
                selected = negated ? `!(${absent})` : absent;
            }
            const last =
                keyType.kind === "enum" ? fields.length - 2 : fields.length - 1;
            for (let index = last; index >= 0; --index)
                selected = `(${selects(index)} ? ${tests[index]} : ${selected})`;
            return selected;
        });
    }

    private absentComparison(
        value: Value,
        node: ts.Expression,
        literal: "null" | "undefined" | undefined,
        negated: boolean,
        loose: boolean,
    ): string | undefined {
        if (isJsonValue(value)) {
            // A truthy document value is neither null nor undefined.
            if (knownCondition(statedTruthinessCpp(value)) === true) {
                this.context.emitDiscardedValue(value);
                return negated ? "true" : "false";
            }
            const temporary = this.context.allocateTemporaryCppName(
                "json_absence_compare",
            );
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: temporary,
                initializer: value.cpp,
            });
            const equal = loose
                ? `(${temporary}.is_null() || ${temporary}.is_undefined())`
                : `${temporary}.is_${literal ?? "undefined"}()`;
            return negated ? `!(${equal})` : equal;
        }
        // `==` takes null and undefined as one; `===` asks which absent
        // state the operand is in (`absenceKind`).
        const absentTest = (
            present: string,
            absent = `!(${present})`,
        ): string => {
            if (loose || literal === undefined)
                return negated ? present : absent;
            const state = absenceKind(this.context.checker, value, node);
            if (state === "either")
                refuseEitherAbsence(
                    this.context,
                    node,
                    value,
                    `A value that may be null or undefined is compared strictly with ${literal} only once one of them is ruled out (compare with \`== null\`, or narrow the type).`,
                );
            // A read that knows whether its slot existed tells a missing
            // one (`undefined`) from a stored `null` exactly.
            if (typeof state === "object") {
                const found = state.slotFoundCpp;
                if (literal === "undefined")
                    return negated ? found : `!${found}`;
                const storedNull = `(${found} && ${absent})`;
                return negated ? `!${storedNull}` : storedNull;
            }
            if (state !== literal && state !== "unconstrained")
                return negated ? "true" : "false";
            return negated ? present : absent;
        };
        if (value.kind === "json-null") {
            const equal =
                loose ||
                literal === undefined ||
                absenceOfNull(value) === literal;
            return equal !== negated ? "true" : "false";
        }
        if (isUndefinedDataType(value.dataType)) {
            this.context.emitDiscardedValue(value);
            const equal =
                loose || literal === undefined || literal === "undefined";
            return equal !== negated ? "true" : "false";
        }
        if (value.dataType?.kind === "null") {
            this.context.emitDiscardedValue(value);
            const equal = loose || literal === undefined || literal === "null";
            return equal !== negated ? "true" : "false";
        }
        if (value?.kind === "data" && value.dataType?.kind === "optional") {
            if (knownAbsent(value)) {
                return absentTest("false", "true");
            }
            if (
                knownCondition(value.optionalFoundCpp) === true ||
                value.staticString !== undefined ||
                value.staticNumber !== undefined ||
                value.staticBoolean !== undefined ||
                value.staticElements !== undefined ||
                value.tupleElements !== undefined
            ) {
                return absentTest("true", "false");
            }
            return absentTest(
                optionalPresentCpp(value.cpp),
                `!${optionalPresentCpp(value.cpp)}`,
            );
        }
        if (value?.dataType?.kind === "function") {
            return absentTest(
                `static_cast<bool>(${value.cpp})`,
                `!static_cast<bool>(${value.cpp})`,
            );
        }
        const found = presenceFlagCpp(value);
        if (found !== undefined) {
            return absentTest(found);
        }
        if (
            value.kind === "data" &&
            value.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(value.dataType.name)
        ) {
            return absentTest(this.referencePresence(value.cpp));
        }
        // A value whose representation is already non-nullable has
        // either been flow-narrowed by TypeScript or was statically
        // non-nullish to begin with.
        if (value.kind !== "browser") {
            return negated ? "true" : "false";
        }
        return undefined;
    }

    /**
     * `x !== null && x !== undefined` (or `x === null || x === undefined`)
     * over one reference read without effects: the loose test `x != null`
     * (`x == null`), which one native absent state answers exactly whichever
     * absence `x` holds. Undefined for any other expression.
     */
    public pairedAbsence(
        expression: ts.BinaryExpression,
    ): PairedAbsence | undefined {
        return this.pairedAbsenceOf(
            expression.left,
            expression.right,
            expression.operatorToken.kind,
        );
    }

    /**
     * {@link pairedAbsence} of two operands joined by `operator`, wherever a
     * chain nests them (`ready && x !== null && x !== undefined`).
     */
    public pairedAbsenceOf(
        leftOperand: ts.Expression,
        rightOperand: ts.Expression,
        operator: ts.SyntaxKind,
    ): PairedAbsence | undefined {
        const isAnd = operator === ts.SyntaxKind.AmpersandAmpersandToken;
        if (!isAnd && operator !== ts.SyntaxKind.BarBarToken) return undefined;
        // `x !== null && x !== undefined`, `x === null || x === undefined`.
        const tested = (
            node: ts.Expression,
        ):
            | { reference: ts.Expression; literal: "null" | "undefined" }
            | undefined => {
            const binary = this.context.unwrap(node);
            const equality =
                ts.isBinaryExpression(binary) &&
                equalityOperator(binary.operatorToken.kind);
            if (
                !ts.isBinaryExpression(binary) ||
                !equality ||
                equality.loose ||
                equality.negated !== isAnd
            )
                return undefined;
            const right = this.absentLiteral(binary.right);
            const left = this.absentLiteral(binary.left);
            return right && !left
                ? {
                      reference: this.context.unwrap(binary.left),
                      literal: right,
                  }
                : left && !right
                  ? {
                        reference: this.context.unwrap(binary.right),
                        literal: left,
                    }
                  : undefined;
        };
        const first = tested(leftOperand);
        const second = tested(rightOperand);
        // Each operand reads the same storage: a name or a chain of data
        // fields, none of them an accessor.
        const plainRead = (node: ts.Expression): boolean =>
            ts.isIdentifier(node) ||
            node.kind === ts.SyntaxKind.ThisKeyword ||
            (ts.isPropertyAccessExpression(node) &&
                memberAccessors(this.context.checker, node, "get").length ===
                    0 &&
                plainRead(this.context.unwrap(node.expression)));
        return first &&
            second &&
            first.literal !== second.literal &&
            plainRead(first.reference) &&
            this.sameSimplePath(first.reference, second.reference)
            ? { reference: first.reference, present: isAnd }
            : undefined;
    }

    /** {@link pairedAbsence} as a condition. */
    public pairedAbsenceComparison(
        expression: ts.BinaryExpression,
    ): string | undefined {
        const paired = this.pairedAbsence(expression);
        return paired && this.pairedAbsenceCondition(paired);
    }

    /** The loose absence test a {@link PairedAbsence} stands for. */
    public pairedAbsenceCondition(paired: PairedAbsence): string | undefined {
        const value =
            this.compileDataPath(paired.reference, "read") ??
            this.context.compileValue(paired.reference);
        return this.absentComparison(
            value,
            paired.reference,
            undefined,
            paired.present,
            true,
        );
    }

    /**
     * `Object.getPrototypeOf(value) === C.prototype` for a class C no class
     * extends: the value is exactly a C, which `instanceof C` decides; a
     * class with subclasses refuses. Two prototypes read in place
     * (`readsPrototype`) compare as the identities they are, settled here
     * when generation knows both.
     */
    private prototypeComparison(
        left: ts.Expression,
        right: ts.Expression,
    ): string | undefined {
        const prototypeArgument = (
            node: ts.Expression,
        ): ts.Expression | undefined =>
            prototypeOfArgument(this.context.checker, node);
        const [call, prototype] = prototypeArgument(left)
            ? [left, right]
            : prototypeArgument(right)
              ? [right, left]
              : [];
        const owner = prototype && this.context.unwrap(prototype);
        const declaration =
            owner &&
            ts.isPropertyAccessExpression(owner) &&
            owner.name.text === "prototype" &&
            ts.isIdentifier(owner.expression)
                ? resolvedSymbol(this.context.checker, owner.expression)
                      ?.valueDeclaration
                : undefined;
        if (!call || !declaration || !ts.isClassLike(declaration)) {
            if (
                !readsPrototype(this.context, left) ||
                !readsPrototype(this.context, right)
            )
                return undefined;
            const first = this.context.compileValue(left);
            const second = this.context.compileValue(right);
            const [known, other] = [first, second].map(knownPrototype);
            return known !== undefined && other !== undefined
                ? known === other
                    ? "true"
                    : "false"
                : `${first.cpp} == ${second.cpp}`;
        }
        const instance = prototypeArgument(call)!;
        if (
            this.context.dataTypes.classHierarchy.subclasses(declaration)
                .length > 0
        )
            return this.context.fail(
                call,
                "Object.getPrototypeOf compared with the prototype of a class other classes extend is not represented.",
            );
        if (isNullable(this.context.checker.getTypeAtLocation(instance)))
            return this.context.fail(
                instance,
                "Object.getPrototypeOf needs a value that cannot be null or undefined.",
            );
        const value = this.context.compileValue(instance);
        return (
            this.context.classLowerer.instanceOf(
                value,
                declaration,
                instance,
            ) ??
            this.context.fail(
                instance,
                "Object.getPrototypeOf compares the class of a represented class instance only.",
            )
        );
    }

    public equalityComparison(
        expression: ts.BinaryExpression,
    ): string | undefined {
        requireObservedPromise(this.context, expression);
        const equality = equalityOperator(expression.operatorToken.kind);
        if (!equality) return undefined;
        const { negated } = equality;
        // Same-type loose equality is strict, including object identity.
        const loose =
            equality.loose &&
            conditionComparison(this.context.checker, expression) ===
                "coercing";
        const left = this.context.unwrapValue(expression.left);
        const right = this.context.unwrapValue(expression.right);
        if (!loose && this.context.options.workers) {
            const primitive = (side: ts.Expression): boolean =>
                holdsOnly(this.context.checker.getTypeAtLocation(side), [
                    "number",
                    "string",
                    "boolean",
                    "bigint",
                    "symbol",
                ]);
            if (
                (primitive(right) &&
                    this.dataTypeAt(left)?.kind === "promise") ||
                (primitive(left) && this.dataTypeAt(right)?.kind === "promise")
            )
                return this.context.fail(
                    expression,
                    "Strict Promise-to-primitive comparison has no represented lowering.",
                );
        }
        const isNullish = (candidate: ts.Expression): boolean =>
            isNullishLiteral(this.context.checker, candidate) ||
            (ts.isIdentifier(candidate) &&
                this.context.bindings.lookupOptional(candidate)?.kind ===
                    "json-null");
        const typeOf = (side: ts.Expression): ts.Type =>
            this.context.checker.getTypeAtLocation(side);
        // A value never nullish (`neverNullish`) is neither `null` nor
        // `undefined`: a binding holding one, or a `??` whose fallback is one.
        const tested = isNullish(right)
            ? left
            : isNullish(left)
              ? right
              : undefined;
        if (tested && ts.isIdentifier(tested)) {
            const binding = this.context.bindings.lookupOptional(tested);
            if (binding && neverNullish(binding))
                return negated ? "true" : "false";
        } else if (
            tested &&
            ts.isBinaryExpression(tested) &&
            tested.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
            this.neverNullishExpression(tested.right)
        ) {
            this.context.emitDiscardedValue(this.context.compileValue(tested));
            return negated ? "true" : "false";
        }
        // A void operand compares as `undefined` once its completion is
        // proven.
        if (
            isVoid(typeOf(left)) ||
            isVoid(typeOf(right)) ||
            (!isNullish(left) &&
                !isNullish(right) &&
                ((typeOf(left).flags | typeOf(right).flags) &
                    ts.TypeFlags.Undefined) !==
                    0)
        ) {
            const undefinedResult = this.context.probeEmission(() => {
                const operand = (node: ts.Expression): Value => {
                    const value = this.context.compileValue(node);
                    // A void annotation is not proof of undefined completion:
                    // the sink checks the callable body and preserves effects.
                    if (value.kind === "void")
                        return this.leafValue(
                            this.compileKnownValueForSink(
                                value,
                                { kind: "undefined" },
                                node,
                            ),
                            { kind: "undefined" },
                        );
                    return pinSlotFound(
                        this,
                        pinOperand(this.context, value, node, "comparison"),
                    );
                };
                const a = operand(left);
                const b = operand(right);
                const aUndefined = isUndefinedDataType(a.dataType);
                if (!aUndefined && !isUndefinedDataType(b.dataType))
                    return undefined;
                return this.absentComparison(
                    aUndefined ? b : a,
                    aUndefined ? right : left,
                    "undefined",
                    negated,
                    loose,
                );
            });
            if (undefinedResult !== undefined) return undefinedResult;
        }
        if (ts.isTypeOfExpression(left) || ts.isTypeOfExpression(right)) {
            const strings = (value: Value): readonly string[] | undefined =>
                value.staticString !== undefined
                    ? [value.staticString]
                    : value.possibleStrings;
            const leftStrings = strings(this.context.compileValue(left));
            const rightStrings = strings(this.context.compileValue(right));
            // Answers no string of the other side can be never compare equal.
            if (leftStrings && rightStrings) {
                const equal =
                    leftStrings.length === 1 &&
                    rightStrings.length === 1 &&
                    leftStrings[0] === rightStrings[0];
                if (
                    equal ||
                    !leftStrings.some((text) => rightStrings.includes(text))
                )
                    return equal !== negated ? "true" : "false";
            }
        }
        const prototypeTest = this.prototypeComparison(left, right);
        if (prototypeTest !== undefined)
            return negated ? `!(${prototypeTest})` : prototypeTest;
        // Typed-array classes are generation-time values: one per kind.
        const constructorOperand = (node: ts.Expression): boolean =>
            ts.isIdentifier(node) ||
            (ts.isPropertyAccessExpression(node) &&
                node.name.text === "constructor");
        if (constructorOperand(left) && constructorOperand(right)) {
            const classes = this.context.probeEmission(() => {
                try {
                    const values = [left, right].map((operand) =>
                        this.context.compileValue(operand),
                    );
                    return values.every(
                        (value) => value.kind === "typed-array-constructor",
                    )
                        ? values
                        : undefined;
                } catch (error) {
                    if (error instanceof CompileError) return undefined;
                    throw error;
                }
            });
            if (classes) {
                const [first, second] = [left, right].map((operand) =>
                    this.context.compileValue(operand),
                );
                const equal =
                    first!.typedArrayConstructor ===
                    second!.typedArrayConstructor;
                return equal !== negated ? "true" : "false";
            }
        }
        // A callable record is one object with the function it calls: two
        // compare by that call's identity, as a function compares.
        const callableRecord = (operand: ts.Expression): boolean => {
            const type = this.context.checker.getNonNullableType(
                this.context.checker.getTypeAtLocation(operand),
            );
            return (
                callSignatures(this.context.checker, type, "exact").length ===
                    1 &&
                this.context.checker.getPropertiesOfType(type).length > 0
            );
        };
        if (!loose && (callableRecord(left) || callableRecord(right))) {
            const identity = this.context.probeEmission(() => {
                const sides = [left, right].map((operand) => {
                    const value = this.context.bindings.pinValueToTemporary(
                        this.context.compileValue(operand),
                        "compared_function",
                        operand,
                    );
                    const type = value.dataType;
                    if (
                        value.kind === "data" &&
                        type?.kind === "struct" &&
                        this.context.dataTypes.structCall(type.name)
                    )
                        return `${value.cpp}->${callMember}`;
                    return value.kind === "data" && type?.kind === "function"
                        ? value.cpp
                        : undefined;
                });
                return sides[0] !== undefined && sides[1] !== undefined
                    ? `${sides[0]} ${negated ? "!=" : "=="} ${sides[1]}`
                    : undefined;
            });
            if (identity) return identity;
        }
        // An operand that reads undefined (a property no prototype of a
        // primitive defines) is strictly equal only to an operand that can
        // be undefined. Only a property or element read, or an operand whose
        // type admits undefined, can read it, and only against an operand
        // whose type excludes it does that decide: other comparisons skip
        // compiling both operands here.
        const excludesUndefined = (operand: ts.Expression): boolean => {
            const type = this.context.checker.getTypeAtLocation(operand);
            return (
                (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) ===
                    0 && !nullability(type).undefined
            );
        };
        const mayReadUndefined = (operand: ts.Expression): boolean =>
            ts.isPropertyAccessExpression(operand) ||
            ts.isElementAccessExpression(operand) ||
            !excludesUndefined(operand);
        if (
            !loose &&
            !isNullish(left) &&
            !isNullish(right) &&
            ((mayReadUndefined(left) && excludesUndefined(right)) ||
                (mayReadUndefined(right) && excludesUndefined(left)))
        ) {
            const known = this.context.probeEmission(() => {
                const a = this.context.compileValue(left);
                const b = this.context.compileValue(right);
                const absent = (value: Value): boolean =>
                    absenceOf(value) === "undefined";
                if (
                    absent(a) === absent(b) ||
                    !excludesUndefined(absent(a) ? right : left)
                )
                    return undefined;
                this.context.emitDiscardedValue(absent(a) ? b : a);
                return negated ? "true" : "false";
            });
            if (known !== undefined) return known;
        }
        if (loose && !isNullish(left) && !isNullish(right)) {
            // Two operands each `null` or `undefined` are loosely equal
            // (IsLooseEqual, steps 2 and 3), once both are evaluated.
            const nullish = (side: ts.Expression): boolean =>
                holdsOnly(typeOf(side), ["null", "undefined"]);
            if (!nullish(left) || !nullish(right)) return undefined;
            this.context.emitDiscardedValue(this.context.compileValue(left));
            this.context.emitDiscardedValue(this.context.compileValue(right));
            return negated ? "false" : "true";
        }
        if (
            !loose &&
            (ts.isCallExpression(left) || ts.isCallExpression(right))
        ) {
            const dynamic = this.context.probeEmission(() => {
                const a = this.context.bindings.pinValueToTemporary(
                    this.context.compileValue(left),
                    "comparison_left",
                );
                const b = this.context.bindings.pinValueToTemporary(
                    this.context.compileValue(right),
                    "comparison_right",
                );
                if (!isJsonValue(a) && !isJsonValue(b)) return undefined;
                const aCpp = this.compileKnownValueForSink(
                    a,
                    { kind: "json" },
                    left,
                );
                const bCpp = this.compileKnownValueForSink(
                    b,
                    { kind: "json" },
                    right,
                );
                return `${negated ? "!" : ""}(${aCpp}.strict_equals(${bCpp}))`;
            });
            if (dynamic !== undefined) return dynamic;
        }
        // A parsed document compares strictly: it is equal to a scalar
        // only when it holds a value of that very type, and equal to
        // `null` or `undefined` only when it is that one. Nothing here
        // coerces, because `===` does not.
        const documentSide = isJsonRootedExpression(this.context, left)
            ? left
            : isJsonRootedExpression(this.context, right)
              ? right
              : undefined;
        if (documentSide) {
            const other = documentSide === left ? right : left;
            const document = this.context.compileValue(documentSide);
            if (isJsonValue(document)) {
                if (loose) {
                    const temporary =
                        this.context.allocateTemporaryCppName(
                            "nullish_compare",
                        );
                    this.context.emit({
                        kind: "declaration",
                        type: "const auto",
                        name: temporary,
                        initializer: document.cpp,
                    });
                    const equal = `(${temporary}.is_null() || ${temporary}.is_undefined())`;
                    return negated ? `!${equal}` : equal;
                }
                const compare = compileJsonStrictComparison(
                    this.context,
                    document.cpp,
                    other,
                    isNullish(other),
                    (value) => this.compileForSink(value, { kind: "string" }),
                    (value, node) =>
                        this.compileKnownValueForSink(
                            value,
                            { kind: "json" },
                            node,
                        ),
                    nullability(
                        this.context.checker.getTypeAtLocation(documentSide),
                    ),
                );
                if (compare !== undefined) {
                    return negated ? `!(${compare})` : compare;
                }
            }
        }
        const nullSide = isNullish(left)
            ? right
            : isNullish(right)
              ? left
              : undefined;
        if (nullSide) {
            const literal = this.absentLiteral(
                nullSide === left ? right : left,
            );
            const keyed = ts.isElementAccessExpression(nullSide)
                ? this.keyedFieldAbsence(nullSide, literal, negated, loose)
                : undefined;
            if (keyed !== undefined) return keyed;
            const value =
                (ts.isElementAccessExpression(nullSide)
                    ? this.compileGuardableElementAccess(nullSide)
                    : undefined) ??
                this.compileDataPath(nullSide, "read") ??
                this.context.compileValue(nullSide);
            return this.absentComparison(
                value,
                nullSide,
                literal,
                negated,
                loose,
            );
        }
        if (!loose) {
            const union = dataUnionEquality(this, left, right, negated);
            if (union !== undefined) return union;
        }
        // Optional chaining produces `T | undefined`. Strict equality with
        // a non-null scalar is therefore true only when the chain reached a
        // value and that value compares equal; strict inequality is the
        // exact negation. Bind each optional once so a call or indexed owner
        // keeps JavaScript's single-evaluation semantics.
        // A UI element that may be absent.
        const optionalUiElement = (
            dataType: DataType | undefined,
        ): dataType is Extract<DataType, { kind: "optional" }> =>
            dataType?.kind === "optional" &&
            dataType.inner.kind === "handle" &&
            dataType.inner.handle === "ui-element";
        const optionalComparable = (
            dataType: DataType | undefined,
        ): dataType is Extract<DataType, { kind: "optional" }> =>
            dataType?.kind === "optional" &&
            ([
                "event-target",
                "function",
                "number",
                "boolean",
                "string",
                "enum",
                "handle",
                "date",
                "date-time-format",
                "storage",
                "arraybuffer",
                "dataview",
                "bufferview",
                "numberindex",
            ].includes(dataType.inner.kind) ||
                isTypedArrayType(dataType.inner) ||
                isOpaqueReference(dataType.inner));
        // TypeScript's index signatures describe `Record<K, V>[key]` as V,
        // even though a run-time lookup can miss. Our Map lowering preserves
        // that missing-key state and an optional chain over the lookup
        // therefore produces `Nullable<T>` even when the checker reports T.
        // Prefer that concrete lowered type for optional-chain operands so
        // `record[key]?.flag === true` compares the contained flag rather
        // than the nullable's presence bit.
        const optionalRepresentation = (
            value: Value | undefined,
            node: ts.Expression,
        ): Value | undefined => {
            if (
                value?.dataType?.kind === "handle" &&
                value.dataType.ownedEngine &&
                value.optionalStorageCpp
            )
                return this.leafValue(value.optionalStorageCpp, {
                    kind: "optional",
                    inner: value.dataType,
                    undefinedOnly: true,
                });
            if (
                value?.kind === "data" &&
                value.dataType?.kind === "optional" &&
                value.dataType.inner.kind === "handle" &&
                !value.dataType.inner.ownedEngine &&
                isEngineScopedHandleKind(value.dataType.inner.handle) &&
                (value.engineCpp ||
                    value.engineOwnerParameter ||
                    value.dataType.inner.handle === "ui-element")
            ) {
                const type: DataType<"optional"> = {
                    ...value.dataType,
                    inner: { ...value.dataType.inner, ownedEngine: true },
                };
                return this.leafValue(
                    `${this.context.dataTypes.cppType(type)}{${this.compileKnownValueForSink(value, type, node)}}`,
                    type,
                );
            }
            const declared = this.dataTypeAt(node);
            if (
                value &&
                isHandleKind(value.kind) &&
                isEngineScopedHandleKind(value.kind) &&
                (value.engineCpp || value.engineOwnerParameter) &&
                optionalComparable(declared) &&
                declared.inner.kind === "handle" &&
                declared.inner.handle === value.kind
            ) {
                const held = this.context.bindings.pinValueToTemporary(
                    value,
                    "optional_resource",
                    node,
                );
                const type: DataType<"optional"> = {
                    ...declared,
                    inner: { ...declared.inner, ownedEngine: true },
                };
                const source =
                    held.kind === "ui-element" && !held.optionalFoundCpp
                        ? {
                              ...held,
                              optionalFoundCpp: `(${held.cpp}).value != bbl::invalid_handle`,
                          }
                        : held;
                return this.leafValue(
                    `${this.context.dataTypes.cppType(type)}{${this.compileKnownValueForSink(source, type, node)}}`,
                    type,
                );
            }
            return value?.kind === "data" && optionalComparable(value.dataType)
                ? value
                : undefined;
        };
        const loweredOptional = (operand: ts.Expression): Value | undefined => {
            const unwrapped = this.context.unwrapValue(operand);
            if (ts.isIdentifier(unwrapped)) {
                const bound = this.context.bindings.lookupOptional(unwrapped);
                return optionalRepresentation(bound, operand);
            }
            // The input getter remains nullable after an earlier assignment:
            // a helper can change its retained slot without TypeScript
            // invalidating the caller's local property narrowing.
            if (
                ts.isPropertyAccessExpression(unwrapped) &&
                unwrapped.name.text === "texture" &&
                pinnedHandleKind(
                    this.context.checker.getNonNullableType(
                        this.context.checker.getTypeAtLocation(
                            unwrapped.expression,
                        ),
                    ),
                ) === "node-input"
            ) {
                return this.context.compileValue(unwrapped);
            }
            if (!ts.isOptionalChain(unwrapped)) {
                const dictionary = this.context.probeEmission(() => {
                    const entry = this.dictionaryEntry(unwrapped);
                    if (!entry) return undefined;
                    const value = this.mapPropertyValue(
                        entry.owner.cpp,
                        entry.keyCpp,
                        entry.dataType.value,
                    );
                    return optionalRepresentation(value, operand);
                });
                if (dictionary) return dictionary;
                if (
                    !ts.isElementAccessExpression(unwrapped) &&
                    !ts.isPropertyAccessExpression(unwrapped) &&
                    !ts.isCallExpression(unwrapped)
                )
                    return undefined;
                // Flow narrowing changes checker types, while nullable storage
                // keeps its declared element representation (including enums).
                return this.context.probeEmission(() => {
                    const value =
                        this.compileDataPath(unwrapped, "read") ??
                        this.context.compileValue(unwrapped);
                    return optionalRepresentation(value, operand);
                });
            }
            const value =
                this.compileDataPath(unwrapped, "read") ??
                (ts.isCallExpression(unwrapped)
                    ? this.context.compileValue(unwrapped)
                    : undefined);
            return optionalRepresentation(value, operand);
        };
        // Detect the representation without committing either operand's calls.
        // Once selected, evaluate and snapshot both operands in source order.
        const hasOptional = this.context.probeEmission(
            () =>
                optionalComparable(
                    loweredOptional(left)?.dataType ?? this.dataTypeAt(left),
                ) ||
                optionalComparable(
                    loweredOptional(right)?.dataType ?? this.dataTypeAt(right),
                ),
            () => false,
        );
        const compileOperand = (
            operand: ts.Expression,
            label: string,
        ): Value => {
            const lowered = this.context.probeEmission(() =>
                loweredOptional(operand),
            );
            return pinSlotFound(
                this,
                this.context.bindings.pinValueToTemporary(
                    lowered ??
                        this.compileDataPath(operand, "read") ??
                        this.context.compileValue(operand),
                    label,
                    operand,
                ),
            );
        };
        const leftOptional = hasOptional
            ? compileOperand(left, "comparison_left")
            : undefined;
        const rightOptional = hasOptional
            ? compileOperand(right, "comparison_right")
            : undefined;
        // A member generation knows absent equals no present scalar.
        const absentBeside = (absent?: Value, present?: Value): boolean =>
            absent !== undefined &&
            present !== undefined &&
            knownAbsent(absent) &&
            hasScalarFacts(present);
        if (
            absentBeside(leftOptional, rightOptional) ||
            absentBeside(rightOptional, leftOptional)
        )
            return negated ? "true" : "false";
        if (
            !loose &&
            leftOptional &&
            rightOptional &&
            (isJsonValue(leftOptional) || isJsonValue(rightOptional))
        ) {
            const a = this.compileKnownValueForSink(
                leftOptional,
                { kind: "json" },
                left,
            );
            const b = this.compileKnownValueForSink(
                rightOptional,
                { kind: "json" },
                right,
            );
            return `${negated ? "!" : ""}(${a}.strict_equals(${b}))`;
        }
        const leftType = optionalComparable(leftOptional?.dataType)
            ? leftOptional.dataType
            : this.dataTypeAt(left);
        const rightType = optionalComparable(rightOptional?.dataType)
            ? rightOptional.dataType
            : this.dataTypeAt(right);
        for (const [type, value, operand] of [
            [leftType, leftOptional, left],
            [rightType, rightOptional, right],
        ] as const) {
            if (
                type?.kind === "optional" &&
                type.inner.kind === "handle" &&
                isEngineScopedHandleKind(type.inner.handle) &&
                !type.inner.ownedEngine
            ) {
                // A parameter or local holding the handle stores its engine
                // beside it.
                const local = this.context.unwrap(operand);
                // Another operand (a property chain) has no storage to give
                // it one; an entry program's unowned handles share its one
                // default engine (`unownedHandleOwner`), so its slot
                // compares alone.
                if (
                    !ts.isIdentifier(local) &&
                    belongsToEntryEngine(type.inner.handle) &&
                    this.context.defaultEngine() !== undefined
                )
                    continue;
                this.context.dataTypes.requireEngineOwnerStorage(
                    value?.engineOwnerParameter,
                );
                if (ts.isIdentifier(local)) {
                    const declaration = resolvedSymbol(
                        this.context.checker,
                        local,
                    )?.valueDeclaration;
                    if (declaration && ts.isParameter(declaration))
                        this.context.dataTypes.requireEngineOwnerStorage(
                            declaration,
                        );
                    requireDynamicBindingStorage(this.context.checker, local, {
                        nativeHandle: { ...type.inner, ownedEngine: true },
                    });
                }
                this.context.fail(
                    expression,
                    "Handle identity requires represented engine owners.",
                );
            }
        }
        const widenTag = (
            value: { cpp: string; dataType: DataType },
            node: ts.Node,
        ): { cpp: string; dataType: DataType } =>
            value.dataType.kind === "enum"
                ? {
                      cpp: this.context.dataTypes.enumToStringCpp(
                          value.dataType,
                          value.cpp,
                          node,
                      ),
                      dataType: { kind: "string" },
                  }
                : value.dataType.kind === "function"
                  ? {
                        ...value,
                        dataType: { ...value.dataType, identity: true },
                    }
                  : value;
        const bindOptional = (
            operand: ts.Expression,
            expected: Extract<DataType, { kind: "optional" }>,
            lowered?: Value,
            snapshot = true,
        ): string => {
            this.context.reachJsData();
            const value =
                lowered ??
                this.compileDataPath(operand, "read") ??
                this.context.compileValue(operand);
            // An operand `compileOperand` pinned is already its own snapshot.
            const binding =
                snapshot && lowered === undefined
                    ? "const auto"
                    : "const auto&";
            // An element that may be absent, as the DOM target it is.
            if (
                expected.inner.kind === "event-target" &&
                optionalUiElement(value.dataType)
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("optional_compare");
                const cppType = this.context.dataTypes.cppType(expected);
                const present = this.leafValue(
                    optionalValueCpp(value.cpp),
                    value.dataType.inner,
                );
                const target = eventTargetCpp(
                    this.context,
                    value.engineCpp !== undefined
                        ? { ...present, engineCpp: value.engineCpp }
                        : present,
                    operand,
                );
                this.context.emit({
                    kind: "declaration",
                    type: `const ${cppType}`,
                    name: temporary,
                    initializer: `${optionalPresentCpp(value.cpp)} ? ${cppType}{${target}} : ${cppType}{std::nullopt}`,
                });
                return temporary;
            }
            if (
                expected.inner.kind === "handle" &&
                value.kind === expected.inner.handle &&
                value.optionalStorageCpp !== undefined
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("optional_compare");
                this.context.emit({
                    kind: "declaration",
                    type: binding,
                    name: temporary,
                    initializer: value.optionalStorageCpp,
                });
                return temporary;
            }
            const concreteType: DataType | undefined =
                value.dataType ??
                (value.domEventTargetCpp !== undefined
                    ? { kind: "event-target" }
                    : (valueDataType(value) ??
                      (expected.inner.kind === "handle" &&
                      value.kind === expected.inner.handle
                          ? expected.inner
                          : undefined)));
            // A call proven to complete with `undefined` runs, then
            // compares as the absence it returns.
            if (
                value.kind === "json-null" ||
                provenVoidAsUndefined(this.context, value, operand)
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("optional_compare");
                const cppType = this.context.dataTypes.cppType(expected);
                this.context.emit({
                    kind: "declaration",
                    type: `const ${cppType}`,
                    name: temporary,
                    initializer: "std::nullopt",
                    initialization: "direct",
                });
                return temporary;
            }
            if (
                concreteType &&
                (dataTypesEqual(concreteType, expected.inner) ||
                    (["string", "enum"].includes(concreteType.kind) &&
                        ["string", "enum"].includes(expected.inner.kind)))
            ) {
                const temporary =
                    this.context.allocateTemporaryCppName("optional_compare");
                const cppType = this.context.dataTypes.cppType(expected);
                const cpp = this.compileKnownValueForSink(
                    value,
                    expected.inner,
                    operand,
                );
                this.context.emit({
                    kind: "declaration",
                    type: `const ${cppType}`,
                    name: temporary,
                    initializer: cpp,
                    initialization: "direct",
                });
                return temporary;
            }
            if (value.kind !== "data" || value.dataType?.kind !== "optional") {
                this.context.fail(
                    operand,
                    "Optional comparison did not lower to its declared data type.",
                );
            }
            const temporary =
                this.context.allocateTemporaryCppName("optional_compare");
            this.context.emit({
                kind: "declaration",
                type: binding,
                name: temporary,
                initializer: this.compileKnownValueForSink(
                    value,
                    expected,
                    operand,
                ),
            });
            return temporary;
        };
        // Two optionals are equal when both hold equal values, or both are
        // the same absent value. Strings and tags of two closed sets compare
        // as the strings they spell.
        const textual = (type: DataType): boolean =>
            type.kind === "string" || type.kind === "enum";
        const presentEquality = (
            type: DataType,
            left: string,
            right: string,
        ): string =>
            type.kind === "handle" && type.ownedEngine
                ? `bbl::js::detail::same_value_zero(${left}, ${right})`
                : `${left} == ${right}`;
        // An element that may be absent compares with a DOM target that
        // may be (`event.target === overlay`) as the target it is.
        const targetOf = (
            target: DataType | undefined,
            element: DataType | undefined,
        ): DataType | undefined =>
            optionalComparable(target) &&
            target.inner.kind === "event-target" &&
            optionalComparable(element) &&
            optionalUiElement(element)
                ? target
                : element;
        const leftPair = targetOf(rightType, leftType);
        const rightPair = targetOf(leftType, rightType);
        if (
            optionalComparable(leftPair) &&
            optionalComparable(rightPair) &&
            (dataTypesEqual(leftPair.inner, rightPair.inner) ||
                (textual(leftPair.inner) && textual(rightPair.inner)))
        ) {
            const leftCpp = bindOptional(
                left,
                leftPair,
                leftOptional,
                expressionMayRunCode(right),
            );
            const rightCpp = bindOptional(
                right,
                rightPair,
                rightOptional,
                false,
            );
            const presentEqual = dataTypesEqual(leftPair.inner, rightPair.inner)
                ? presentEquality(
                      leftPair.inner,
                      `(*${leftCpp})`,
                      `(*${rightCpp})`,
                  )
                : `std::string(${widenTag({ cpp: `(*${leftCpp})`, dataType: leftPair.inner }, left).cpp}) == ` +
                  `std::string(${widenTag({ cpp: `(*${rightCpp})`, dataType: rightPair.inner }, right).cpp})`;
            const equal = absentAwareEquality(
                sameAbsenceCpp(
                    this,
                    { node: left, value: leftOptional },
                    { node: right, value: rightOptional },
                ),
                optionalPresentCpp(leftCpp),
                optionalPresentCpp(rightCpp),
                presentEqual,
            );
            return negated ? `!${equal}` : equal;
        }
        if (optionalComparable(leftType)) {
            const leftCpp = bindOptional(
                left,
                leftType,
                leftOptional,
                expressionMayRunCode(right),
            );
            const present = widenTag(
                { cpp: `(*${leftCpp})`, dataType: leftType.inner },
                left,
            );
            const rightCpp = rightOptional
                ? this.compileKnownValueForSink(
                      rightOptional,
                      present.dataType,
                      right,
                  )
                : this.compileForSink(right, present.dataType);
            const equal =
                `(${optionalPresentCpp(leftCpp)} && ` +
                `${presentEquality(present.dataType, present.cpp, rightCpp)})`;
            return negated ? `!${equal}` : equal;
        }
        if (optionalComparable(rightType)) {
            const rightCpp = bindOptional(
                right,
                rightType,
                rightOptional,
                false,
            );
            const present = widenTag(
                { cpp: `(*${rightCpp})`, dataType: rightType.inner },
                right,
            );
            const leftCpp = leftOptional
                ? this.compileKnownValueForSink(
                      leftOptional,
                      present.dataType,
                      left,
                  )
                : this.compileForSink(left, present.dataType);
            const equal =
                `(${optionalPresentCpp(rightCpp)} && ` +
                `${presentEquality(present.dataType, leftCpp, present.cpp)})`;
            return negated ? `!${equal}` : equal;
        }
        const compare = (
            leftCpp: string,
            rightCpp: string,
            type: DataType,
        ): string =>
            type.kind === "boolean"
                ? `(${leftCpp}) ${negated ? "!=" : "=="} (${rightCpp})`
                : `${leftCpp} ${negated ? "!=" : "=="} ${rightCpp}`;
        // Dynamic storage keeps both absent values and each primitive's type,
        // which its own strict equality compares; a sink of another type
        // would coerce it.
        const dynamicEquality = (leftCpp: string, rightCpp: string): string =>
            `${negated ? "!" : ""}(${leftCpp}.strict_equals(${rightCpp}))`;
        const leftValue = this.context.probeEmission(() => {
            const operand = this.comparableOperand(left);
            return operand?.read
                ? { ...operand, read: pinSlotFound(this, operand.read) }
                : operand;
        });
        if (leftValue) {
            const rightValue = this.context.probeEmission(() =>
                this.comparableOperand(right),
            );
            if (
                leftValue.dataType.kind === "json" ||
                rightValue?.dataType.kind === "json"
            ) {
                const boxed = (
                    operand: { cpp: string; dataType: DataType },
                    node: ts.Expression,
                ): string =>
                    this.compileKnownValueForSink(
                        this.leafValue(operand.cpp, operand.dataType),
                        { kind: "json" },
                        node,
                    );
                // A record compared with a document compares by identity.
                const held = (
                    document: { cpp: string; dataType: DataType },
                    node: ts.Expression,
                    record: Value,
                ): string | undefined => {
                    const compare = documentHoldsRecord(
                        this.context.dataTypes,
                        boxed(document, node),
                        record,
                    );
                    return compare && `${negated ? "!" : ""}${compare}`;
                };
                const leftRecord = this.leafValue(
                    leftValue.cpp,
                    leftValue.dataType,
                );
                if (rightValue?.dataType.kind === "json") {
                    const compare = held(rightValue, right, leftRecord);
                    if (compare) return compare;
                }
                if (leftValue.dataType.kind === "json") {
                    const compare = rightValue
                        ? held(
                              leftValue,
                              left,
                              this.leafValue(
                                  rightValue.cpp,
                                  rightValue.dataType,
                              ),
                          )
                        : this.context.probeEmission(() =>
                              held(
                                  leftValue,
                                  left,
                                  this.context.compileValue(right),
                              ),
                          );
                    if (compare) return compare;
                }
                return dynamicEquality(
                    boxed(leftValue, left),
                    rightValue
                        ? boxed(rightValue, right)
                        : this.compileForSink(right, { kind: "json" }),
                );
            }
            // A closed tag stores the same string as its source value.
            // Settled text compares before choosing its physical enum lane.
            if (
                textual(leftValue.dataType) &&
                rightValue &&
                textual(rightValue.dataType) &&
                leftValue.staticString !== undefined &&
                rightValue.staticString !== undefined
            ) {
                const equal =
                    leftValue.staticString === rightValue.staticString;
                return equal !== negated ? "true" : "false";
            }
            if (
                rightValue &&
                !dataTypesEqual(leftValue.dataType, rightValue.dataType) &&
                [leftValue.dataType, rightValue.dataType].every(
                    (type) => type.kind === "string" || type.kind === "enum",
                ) &&
                !(
                    leftValue.dataType.kind === "enum" &&
                    rightValue.staticString !== undefined &&
                    this.context.dataTypes
                        .enumMembers(leftValue.dataType.name)
                        .includes(rightValue.staticString)
                )
            ) {
                // A string outside a closed tag set simply does not match;
                // converting that string into the tag enum would throw.
                return `std::string(${widenTag(leftValue, left).cpp}) ${negated ? "!=" : "=="} std::string(${widenTag(rightValue, right).cpp})`;
            }
            const rightCpp =
                rightValue &&
                dataTypesEqual(rightValue.dataType, leftValue.dataType)
                    ? rightValue.cpp
                    : this.compileForSink(right, leftValue.dataType);
            if (leftValue.dataType.kind === "string") {
                return (
                    `std::string(${leftValue.cpp}) ` +
                    `${negated ? "!=" : "=="} std::string(${rightCpp})`
                );
            }
            // Two empty functions are identical; their absent values must
            // also be the same one.
            if (leftValue.dataType.kind === "function")
                return (
                    selfIdentity(leftValue.cpp, rightCpp, negated) ??
                    absentAwareIdentity(
                        sameAbsenceCpp(
                            this,
                            { node: left, value: leftValue.read },
                            { node: right, value: rightValue?.read },
                        ),
                        `static_cast<bool>(${leftValue.cpp})`,
                        (operator) =>
                            `${leftValue.cpp} ${operator} ${rightCpp}`,
                        negated,
                    )
                );
            return compare(leftValue.cpp, rightCpp, leftValue.dataType);
        }
        const rightValue = this.context.probeEmission(() =>
            this.comparableOperand(right),
        );
        if (rightValue) {
            const leftCpp = this.compileForSink(left, rightValue.dataType);
            if (rightValue.dataType.kind === "json")
                return dynamicEquality(leftCpp, rightValue.cpp);
            if (rightValue.dataType.kind === "string") {
                return (
                    `std::string(${leftCpp}) ${negated ? "!=" : "=="} ` +
                    `std::string(${rightValue.cpp})`
                );
            }
            return compare(leftCpp, rightValue.cpp, rightValue.dataType);
        }
        const leftObject = this.objectIdentityRead(left);
        const leftRead =
            leftObject?.read && pinSlotFound(this, leftObject.read);
        const rightObject = this.objectIdentityRead(right);
        if (leftObject && rightObject) {
            const leftPointer = `static_cast<const void*>(${leftObject.cpp})`;
            return absentAwareIdentity(
                sameAbsenceCpp(
                    this,
                    { node: left, value: leftRead },
                    { node: right, value: rightObject.read },
                ),
                `${leftPointer} != nullptr`,
                (operator) =>
                    `${leftPointer} ${operator} static_cast<const void*>(${rightObject.cpp})`,
                negated,
            );
        }
        return undefined;
    }

    /**
     * An operand whose data type the native `==`/`!=` serve directly, so the
     * other side compiles against it through the ordinary sink path — an enum
     * tag, a string or a dynamic value. Numbers keep the numeric comparison
     * above, which carries its own precision contract.
     */
    private comparableOperand(expression: ts.Expression):
        | {
              cpp: string;
              dataType: DataType;
              staticString?: string;
              /** The read a stored function came from. */
              read?: Value;
          }
        | undefined {
        const value =
            this.compileDataPath(expression, "read") ??
            this.context.compileValue(expression);
        if (value?.kind === "callback") {
            const mapped = this.dataTypeAt(expression);
            if (mapped?.kind === "function") {
                const dataType: DataType<"function"> = {
                    ...mapped,
                    identity: true,
                };
                return {
                    cpp: this.compileKnownValueForSink(
                        value,
                        dataType,
                        expression,
                    ),
                    dataType,
                };
            }
        }
        if (value?.kind === "string") {
            return {
                cpp:
                    value.staticString !== undefined && !value.parameterBinding
                        ? this.context.cppString(value.staticString)
                        : value.cpp,
                dataType: { kind: "string" },
                ...(value.staticString === undefined
                    ? {}
                    : { staticString: value.staticString }),
            };
        }
        if (value?.kind === "boolean") {
            return {
                cpp: value.cpp,
                dataType: { kind: "boolean" },
            };
        }
        if (
            value?.kind === "data" &&
            value.dataType !== undefined &&
            (isOpaqueReference(value.dataType) ||
                value.dataType.kind === "event-target" ||
                value.dataType.kind === "iterator" ||
                value.dataType.kind === "undefined" ||
                value.dataType.kind === "function" ||
                value.dataType.kind === "json" ||
                value.dataType?.kind === "enum" ||
                value.dataType?.kind === "string" ||
                value.dataType?.kind === "boolean")
        ) {
            return {
                cpp: value.cpp,
                ...(value.dataType.kind === "function"
                    ? {
                          dataType: { ...value.dataType, identity: true },
                          read: value,
                      }
                    : { dataType: value.dataType }),
                ...(value.staticString === undefined
                    ? {}
                    : { staticString: value.staticString }),
            };
        }
        return undefined;
    }

    /**
     * A typed array's elements as the numbers they hold
     * (`bbl::js::TypedArrayNumbers`), each read when it is visited, through
     * a view's bytes as through owned storage: the range array methods,
     * spreads and copies read off a typed array.
     */
    public typedArrayNumbersValue(
        cpp: string,
        dataType: DataType<TypedArrayKind | "numberindex">,
    ): Value {
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: `bbl::js::typed_array_numbers(${cpp})`,
            dataType: { kind: "span", element: { kind: "number" } },
            nativeCollectionCppType: `bbl::js::TypedArrayNumbers<${this.context.dataTypes.cppType(dataType)}>`,
        };
    }

    /**
     * What iterating a value yields to a spread, `Array.from` or a typed
     * array's construction, by the iteration protocol `for...of` reads
     * (`iterationTarget`): a compile-time tuple's own elements; otherwise a
     * native range and the element each step yields -- a string's code
     * points, a typed array's or numeric view's numbers, a numeric tuple's
     * lanes, the elements of an array, Set or stored iterator. Undefined for
     * a value that is none of these.
     */
    /**
     * A fresh array of what iterating a stored range yields, in order (the
     * array `Array.from(value)` builds); undefined for a compile-time tuple,
     * whose lanes stay their own values, or anything iteration cannot read.
     */
    public collectedElements(value: Value): Value | undefined {
        const iterated = this.iteratedElements(value);
        if (!iterated || "lanes" in iterated) return undefined;
        this.context.reachJsData();
        return iterated.range.freshData &&
            iterated.range.dataType?.kind === "vector"
            ? iterated.range
            : {
                  kind: "data",
                  cpp: `bbl::js::array_from_iterable<${this.context.dataTypes.cppType(iterated.element)}>(${iterated.range.cpp})`,
                  dataType: { kind: "vector", element: iterated.element },
                  freshData: true,
              };
    }

    public iteratedElements(value: Value): IteratedElements | undefined {
        if (value.kind === "tuple") return { lanes: value.tupleElements ?? [] };
        if (isStringValue(value)) {
            return {
                range: this.stringCharacters(value),
                element: { kind: "string" },
            };
        }
        const dataType = value.kind === "data" ? value.dataType : undefined;
        // A numeric view iterates the numbers of the array it views.
        if (isTypedArrayType(dataType) || dataType?.kind === "numberindex")
            return {
                range: this.typedArrayNumbersValue(value.cpp, dataType),
                element: { kind: "number" },
            };
        if (dataType?.kind === "tuple")
            return {
                range: value,
                element: { kind: "number" },
                arity: dataType.arity,
            };
        // Iterating an iterable iterates the iterator it opens.
        if (dataType?.kind === "iterable")
            return {
                range: this.leafValue(`${value.cpp}.iterator()`, {
                    kind: "iterator",
                    element: dataType.element,
                }),
                element: dataType.element,
            };
        return dataType?.kind === "vector" ||
            dataType?.kind === "span" ||
            dataType?.kind === "iterator" ||
            dataType?.kind === "set"
            ? { range: value, element: dataType.element }
            : undefined;
    }

    /** A string's code points, each a string, as iteration yields them. */
    /**
     * A parsed document the program reads as a string (`JSON.parse(text)
     * as string`) is that string: iterated, it yields its code points.
     */
    private documentAsDeclaredString(
        value: Value,
        expression: ts.Expression,
    ): Value {
        return isJsonValue(value) &&
            this.dataTypeAt(expression)?.kind === "string"
            ? this.leafValue(
                  this.compileKnownValueForSink(
                      value,
                      { kind: "string" },
                      expression,
                  ),
                  { kind: "string" },
              )
            : value;
    }

    private stringCharacters(value: Value): Value {
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: `bbl::js::string_characters(${value.cpp})`,
            dataType: { kind: "vector", element: { kind: "string" } },
            freshData: true,
        };
    }

    /**
     * Resolves a runtime for-of iteration target: vectors, spans, and table
     * rows. Returns the container value plus its element data type. A
     * string, array, Set or iterator iterates as `iteratedElements` reads
     * it; typed arrays and numeric views retain their owner and read each
     * element as a number through the same byte-safe range.
     */
    public iterationTarget(
        expression: ts.Expression,
        knownTuple?: Value,
    ):
        | {
              container: Value;
              element: DataIterationElement;
              template?: Value;
          }
        | undefined {
        const iteratorRange = knownTuple
            ? undefined
            : this.iteratorMethodTarget(expression);
        if (iteratorRange) {
            return iteratorRange;
        }
        // An object implementing `[Symbol.iterator]`.
        const iterable = knownTuple
            ? undefined
            : this.iterableIterator(expression);
        if (iterable?.dataType?.kind === "iterator")
            return { container: iterable, element: iterable.dataType.element };
        const rawValue =
            knownTuple && !ts.isIdentifier(this.context.unwrap(expression))
                ? this.materializeKnownTuple(expression, knownTuple)
                : (this.materializeConstantArray(expression) ??
                  this.compileDataPath(expression, "read") ??
                  this.materializeStaticTable(expression) ??
                  this.callSpanValue(expression) ??
                  this.selectedIterationValue(expression) ??
                  this.runtimeArrayLiteral(expression) ??
                  this.constructedCollection(expression) ??
                  this.elementChildren(expression) ??
                  this.nullishArrayValue(expression) ??
                  (knownTuple
                      ? this.materializeKnownTuple(expression, knownTuple)
                      : undefined) ??
                  // A string, or a TouchEvent's list (`bbl::dom_touch_list`).
                  (this.dataTypeAt(expression)?.kind === "string" ||
                  isInputSnapshotList(this.dataTypeAt(expression))
                      ? this.context.compileValue(expression)
                      : undefined));
        const value =
            rawValue?.kind === "data"
                ? this.documentAsDeclaredString(
                      this.presentForAccess(
                          this.narrowOptional(rawValue, expression),
                      ),
                      expression,
                  )
                : rawValue;
        if (value && isStringValue(value))
            return {
                container: this.stringCharacters(value),
                element: { kind: "string" },
            };
        if (value?.kind !== "data" || !value.dataType) {
            return undefined;
        }
        const dataType = value.dataType;
        if (dataType.kind === "json") {
            // `for (const entry of document)`: the array's own elements,
            // each another document. A non-array iterates zero times here,
            // where JavaScript would throw -- but every reached loop is
            // guarded by `Array.isArray` first, which is what the guard is
            // for, so nothing observes the difference.
            return {
                container: {
                    kind: "data",
                    cpp: `${value.cpp}.elements()`,
                },
                element: { kind: "json" },
            };
        }
        if (isTypedArrayType(dataType) || dataType.kind === "numberindex")
            return {
                container: this.typedArrayNumbersValue(value.cpp, dataType),
                element: { kind: "number" },
            };
        // An array, Set or iterator ranges over its own elements; a numeric
        // tuple only when nothing states its lanes at generation (a runtime
        // tuple a parameter or field holds).
        const iterated = this.iteratedElements(value);
        if (
            iterated &&
            "range" in iterated &&
            (iterated.arity === undefined ||
                (value.staticElements === undefined &&
                    value.staticElementsOwner === undefined &&
                    value.tupleElements === undefined))
        ) {
            const element = iterated.element;
            this.invalidateRecordArrayFacts(value);
            const elements =
                value.staticElementsOwner?.staticElements ??
                value.staticElements;
            const template =
                value.staticElementsOwner?.runtimeElementTemplate ??
                value.runtimeElementTemplate ??
                (element.kind === "handle" &&
                !element.ownedEngine &&
                elements?.length
                    ? commonResourceValue(
                          withNativeMetadata(
                              this.leafValue("", element),
                              elements[0],
                          ),
                          elements,
                      )
                    : undefined);
            return {
                container:
                    dataType.kind === "iterable" ? iterated.range : value,
                element,
                ...(template ? { template } : {}),
            };
        }
        if (dataType.kind === "map") {
            return {
                container: value,
                element: {
                    kind: "map-entry",
                    key: dataType.key,
                    value: dataType.value,
                },
            };
        }
        if (dataType.kind === "table") {
            const remaining = dataType.dimensions.slice(1);
            const element: DataType =
                remaining.length === 0
                    ? { kind: "number" }
                    : remaining.length === 1
                      ? {
                            kind: "tuple",
                            arity: remaining[0]!,
                        }
                      : {
                            kind: "table",
                            dimensions: remaining,
                        };
            return { container: value, element };
        }
        return undefined;
    }

    /**
     * `array.entries()`, `array.keys()` and `array.values()` as the range
     * of a for...of. JavaScript's iterator objects have no native
     * representation, so the loop iterates the container itself and binds
     * what the iterator would have yielded: the array walks by index, so
     * an entry's value is the element in place and a write through it
     * reaches the array, as the source's does. Map and Set iterator
     * methods return their container from the method call itself.
     */
    /**
     * The iterator `for...of` and spreads take from an object implementing
     * the iterable protocol: a class instance's generator method
     * (`compileIterableIterator`), or the iterator a record's own
     * `[Symbol.iterator]` member returns, a stored function called with no
     * arguments. Undefined for any other value.
     */
    private iterableIterator(expression: ts.Expression): Value | undefined {
        const instance =
            this.context.classLowerer.compileIterableIterator(expression);
        if (instance) return instance;
        const record = this.dataTypeAt(expression);
        if (
            record?.kind !== "struct" ||
            this.context.dataTypes.isClassStruct(record.name)
        )
            return undefined;
        const { checker } = this.context;
        const protocol = checker
            .getPropertiesOfType(checker.getTypeAtLocation(expression))
            .find((property) =>
                property.declarations?.some((declaration) =>
                    namesSymbolIterator(
                        checker,
                        ts.getNameOfDeclaration(declaration),
                    ),
                ),
            );
        if (!protocol) return undefined;
        const field = this.context.dataTypes.findStructField(
            record.name,
            protocol.name,
            expression,
        );
        const iterator =
            field?.type.kind === "function" &&
            field.type.parameters.length === 0 &&
            field.type.result?.kind === "iterator"
                ? field.type.result
                : undefined;
        if (!field || !iterator)
            return this.context.fail(
                expression,
                `An object of type '${checker.typeToString(checker.getTypeAtLocation(expression))}' is iterated through its own [Symbol.iterator] member, ${field ? "which must be a function returning an iterator" : "which its record does not implement"}.`,
            );
        const owner = this.context.compileValue(expression);
        return this.storedCallResult(
            `bbl::js::snapshot_callback(${this.fieldSlot(owner.cpp, record.name, field.name)})()`,
            iterator,
        );
    }

    private iteratorMethodTarget(
        expression: ts.Expression,
    ):
        | { container: Value; element: DataIterationElement; template?: Value }
        | undefined {
        const iterator = iteratorMethodCall(
            expression,
            (receiver) => this.context.libraryGlobal(receiver),
            (node) => namedMember(this.context.checker, node),
            (node) => this.context.unwrap(node),
        );
        if (!iterator) {
            return undefined;
        }
        const { method, receiver } = iterator;
        // The receiver resolves as a range the way the loop would resolve
        // it directly, so a constant array, a stored vector and a readonly
        // parameter all take the same walk. The whole classification runs
        // inside the probe, so a receiver whose iterator this walk does not
        // take leaves nothing behind.
        return this.context.probeEmission(() => {
            const range = this.iterationTarget(receiver);
            if (!range) {
                return undefined;
            }
            const container = range.container;
            const kind = container.dataType?.kind;
            if (kind === "map") {
                // The entry iterator yields the map's own [key, value] pairs;
                // keys() and values() are vectors the method call produces.
                return method === "entries" ? range : undefined;
            }
            if (kind === "set") {
                return method === "entries" &&
                    container.dataType?.kind === "set"
                    ? {
                          container,
                          element: {
                              kind: "set-entry",
                              element: container.dataType.element,
                          },
                      }
                    : range;
            }
            // A parsed document's elements view indexes like an array.
            const documentElements =
                kind === undefined && range.element.kind === "json";
            if (
                (kind !== "vector" && kind !== "span" && !documentElements) ||
                this.pairedElement(range.element)
            ) {
                return undefined;
            }
            const element = range.element;
            const template = range.template ? { template: range.template } : {};
            if (method === "values") {
                return { container, element, ...template };
            }
            this.context.reachJsData();
            const indexCpp = this.context.allocateTemporaryCppName("index");
            return method === "entries"
                ? {
                      container,
                      element: { kind: "array-entry", element, indexCpp },
                      ...template,
                  }
                : { container, element: { kind: "array-index", indexCpp } };
        });
    }

    /** `array ?? []`: the selected array, read as the vector its type names. */
    /** `element.children` as a range: what the walk reading it sees. */
    private elementChildren(expression: ts.Expression): Value | undefined {
        const access = this.context.unwrap(expression);
        if (
            !ts.isPropertyAccessExpression(access) ||
            access.name.text !== "children"
        )
            return undefined;
        const ownerType = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(access.expression),
        );
        if (!ownerType.symbol || !isUiElementHandleType(ownerType.symbol))
            return undefined;
        const owner = this.context.compileValue(access.expression);
        return owner.kind === "ui-element"
            ? elementChildrenSnapshot(
                  this,
                  owner,
                  this.context.requireEngine(owner, access),
              )
            : undefined;
    }

    private nullishArrayValue(expression: ts.Expression): Value | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (
            !ts.isBinaryExpression(unwrapped) ||
            unwrapped.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken
        )
            return undefined;
        const value = this.context.probeEmission(() => {
            const selected = this.context.compileValue(unwrapped);
            return selected.kind === "data" &&
                (selected.dataType?.kind === "vector" || isJsonValue(selected))
                ? selected
                : undefined;
        });
        if (value) return value;
        const dataType = this.dataTypeAt(unwrapped);
        if (dataType?.kind !== "vector") return undefined;
        this.context.reachJsData();
        return this.leafValue(
            this.compileForSink(unwrapped, dataType),
            dataType,
        );
    }

    private runtimeArrayLiteral(expression: ts.Expression): Value | undefined {
        const literal = this.context.unwrap(expression);
        if (!ts.isArrayLiteralExpression(literal)) return undefined;
        const dataType = this.dataTypeAt(literal);
        if (dataType?.kind !== "vector") return undefined;
        this.context.reachJsData();
        return {
            kind: "data",
            // Route through the vector sink so a literal containing
            // `...iterable` takes the same ordered append path as one stored
            // in a local before iteration.
            cpp: this.compileForSink(literal, dataType),
            dataType,
            freshData: true,
        };
    }

    /**
     * `new Set(...)`, `new Map(...)`: a fresh collection the loop ranges
     * over. A module constant without storage is the collection it
     * constructs, where the loop stands (`compileStaticContainer`).
     */
    private constructedCollection(
        expression: ts.Expression,
    ): Value | undefined {
        const named = this.context.unwrap(expression);
        const constructed =
            ts.isIdentifier(named) &&
            !this.context.bindings.lookupOptional(named)
                ? this.context.resolveStaticExpression(named)
                : named;
        if (
            !ts.isNewExpression(constructed) ||
            !["Set", "Map", "Array"].includes(
                this.context.libraryGlobal(constructed.expression) ?? "",
            )
        )
            return undefined;
        return this.context.probeEmission(() => {
            const value = this.context.compileValue(constructed);
            const kind = value.dataType?.kind;
            return value.kind === "data" &&
                (kind === "set" || kind === "map" || kind === "vector")
                ? { ...value, freshData: true }
                : undefined;
        });
    }

    /** A nullish/conditional container is materialized before range iteration. */
    private selectedIterationValue(
        expression: ts.Expression,
    ): Value | undefined {
        const unwrapped = this.context.unwrap(expression);
        const selected =
            ts.isConditionalExpression(unwrapped) ||
            (ts.isBinaryExpression(unwrapped) &&
                unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken);
        if (!selected) return undefined;
        const value = this.context.compileValue(unwrapped);
        return value.kind === "data" ? value : undefined;
    }

    private callSpanValue(expression: ts.Expression): Value | undefined {
        // Keep the await boundary: its resolved array can carry a richer
        // represented element type than the checker's promise annotation.
        const awaited = unwrapExpression(expression);
        const unwrapped = ts.isAwaitExpression(awaited)
            ? awaited
            : this.context.unwrap(expression);
        if (
            !ts.isCallExpression(unwrapped) &&
            !ts.isAwaitExpression(unwrapped)
        ) {
            return undefined;
        }
        const value = this.context.compileValue(unwrapped);
        return value.kind === "data" ? value : undefined;
    }

    /** The value yielded by each native iterable's storage representation. */
    private iterationElementValue(
        itemCpp: string,
        element: DataIterationElement,
    ): Value {
        if (element.kind === "set-entry")
            return {
                kind: "tuple",
                cpp: "",
                tupleElements: [
                    this.leafValue(itemCpp, element.element),
                    this.leafValue(itemCpp, element.element),
                ],
            };
        if (element.kind === "map-entry")
            return {
                kind: "tuple",
                cpp: "",
                tupleElements: [
                    this.leafValue(`${itemCpp}.first`, element.key),
                    this.leafValue(`${itemCpp}.second`, element.value),
                ],
            };
        if (element.kind === "array-index" || element.kind === "array-entry") {
            const index = this.leafValue(
                `static_cast<double>(${element.indexCpp})`,
                { kind: "number" },
            );
            return element.kind === "array-index"
                ? index
                : {
                      kind: "tuple",
                      cpp: "",
                      tupleElements: [
                          index,
                          this.leafValue(itemCpp, element.element),
                      ],
                  };
        }
        return this.leafValue(itemCpp, element);
    }

    private materializeIterationPair(
        item: string,
        element: Extract<
            DataIterationElement,
            { kind: "map-entry" | "set-entry" }
        >,
        site: ts.Node,
    ): Value {
        const pair = this.iterationElementValue(item, element);
        const lanes =
            element.kind === "set-entry"
                ? [element.element, element.element]
                : [element.key, element.value];
        const pairType = this.context.dataTypes.tupleStorage(lanes);
        const cpp = this.context.allocateTemporaryCppName("entry_pair");
        this.context.emit({
            kind: "declaration",
            type: "auto",
            name: cpp,
            initializer: this.compileKnownValueForSink(pair, pairType, site),
        });
        this.registerLocal(cpp, "owned");
        return {
            ...this.leafValue(cpp, pairType),
            nativeCaptures: [this.context.registerNativeBinding(cpp)],
        };
    }

    /**
     * Binds a for-of iteration variable (identifier, array pattern over
     * tuples, or object pattern over structs) to the range-for item.
     */
    public bindIterationVariable(
        name: ts.BindingName,
        itemCpp: string,
        element: DataIterationElement,
        template: Value | undefined,
        define: (identifier: ts.Identifier, value: Value) => void,
    ): void {
        const value = this.iterationValue(
            name,
            ts.isIdentifier(name),
            itemCpp,
            element,
            template,
        );
        // A pattern destructures the item as a destructuring declaration
        // destructures its initializer.
        if (ts.isIdentifier(name)) define(name, value);
        else this.context.declarations.bindPattern(name, value, name, true);
    }

    /**
     * Assigns a runtime iteration's item to a for-in/of head's existing
     * target, as `target = item` would.
     */
    public assignIterationTarget(
        target: ts.Expression,
        itemCpp: string,
        element: DataIterationElement,
        template: Value | undefined,
    ): void {
        const pattern = this.context.unwrap(target);
        this.emitAssignmentTargetWrite(
            target,
            this.iterationValue(
                target,
                !ts.isArrayLiteralExpression(pattern) &&
                    !ts.isObjectLiteralExpression(pattern),
                itemCpp,
                element,
                template,
            ),
        );
    }

    /**
     * The value one iteration gives its head: the element whole (an entry's
     * pair, a `keys()` index), or the item a pattern destructures.
     */
    private iterationValue(
        head: ts.Node,
        whole: boolean,
        itemCpp: string,
        element: DataIterationElement,
        template: Value | undefined,
    ): Value {
        const owner = this.context.registerNativeBinding(itemCpp, false, true);
        if (element.kind === "array-index") {
            if (!whole) {
                this.context.fail(
                    head,
                    "Array keys iteration binds one identifier.",
                );
            }
            // The yielded number is a writable binding, independent of the
            // iterator's counter and of numbers yielded on later iterations.
            const cpp = this.context.allocateTemporaryCppName("entry_index");
            this.context.emit({
                kind: "declaration",
                type: "double",
                name: cpp,
                initializer: `static_cast<double>(${element.indexCpp})`,
                attributes: "[[maybe_unused]] ",
            });
            return {
                kind: "number",
                cpp,
                dataType: { kind: "number" },
                nativeCaptures: [
                    this.context.registerNativeBinding(cpp, false, true),
                ],
            };
        }
        if (!whole)
            return this.iterationPatternValue(itemCpp, element, template);
        if (element.kind === "array-entry")
            this.context.fail(
                head,
                "Array entries iteration requires an [index, value] binding.",
            );
        if (element.kind === "map-entry" || element.kind === "set-entry")
            return this.materializeIterationPair(itemCpp, element, head);
        return {
            ...runtimeMeshValue({
                ...withNativeMetadata(
                    this.leafValue(itemCpp, element),
                    template,
                ),
                runtimeIteration: true,
            }),
            nativeCaptures: [owner],
        };
    }

    /**
     * The item a for-of pattern destructures: the iterable's element, an
     * entry's pair, or an array entry's index and element (which keeps the
     * iteration's handle metadata).
     */
    private iterationPatternValue(
        itemCpp: string,
        element: DataIterationElement,
        template: Value | undefined,
    ): Value {
        const value = this.iterationElementValue(itemCpp, element);
        if (element.kind !== "array-entry" || !value.tupleElements)
            return value;
        const [index, item] = value.tupleElements;
        return {
            ...value,
            tupleElements: [
                index!,
                runtimeMeshValue({
                    ...withNativeMetadata(item!, template),
                    runtimeIteration: true,
                }),
            ],
        };
    }

    public compileStringSink(
        unwrapped: ts.Expression,
        dataType: DataType & {
            kind: "string";
        },
        assertedNonNull = false,
    ): string {
        const resolved = this.context.resolveStaticExpression(unwrapped);
        if (resolved !== unwrapped) {
            return this.compileForSink(resolved, dataType);
        }
        // A literal is the string itself; a name bound to a
        // compile-time string is too, the way the enum arm below
        // reads one. Anything else has to be a path already typed as
        // a string, so a number or handle reaching a string sink
        // fails by type rather than by concatenation.
        if (ts.isStringLiteralLike(unwrapped)) {
            return this.context.cppString(unwrapped.text);
        }
        if (ts.isIdentifier(unwrapped)) {
            const bound = this.context.bindings.lookupOptional(unwrapped);
            if (bound?.staticString !== undefined) {
                return this.context.cppString(bound.staticString);
            }
            if (bound?.kind === "string") {
                return bound.cpp;
            }
            if (bound?.kind === "data") {
                const narrowed = this.narrowOptional(
                    bound,
                    unwrapped,
                    assertedNonNull,
                );
                if (narrowed.dataType?.kind === "string") {
                    return narrowed.cpp;
                }
            }
        }
        let computed: Value | undefined;
        if (
            ts.isCallExpression(unwrapped) ||
            ts.isBinaryExpression(unwrapped) ||
            ts.isTemplateExpression(unwrapped) ||
            ts.isTypeOfExpression(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
        ) {
            computed = this.context.compileValue(unwrapped);
            if (isStringValue(computed)) {
                return computed.cpp;
            }
        }
        const rawValue =
            computed ??
            this.compileDataPath(unwrapped, "read") ??
            (ts.isCallExpression(unwrapped) ||
            ts.isIdentifier(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
                ? this.context.compileValue(unwrapped)
                : undefined);
        const value =
            rawValue?.kind === "data"
                ? this.narrowOptional(rawValue, unwrapped, assertedNonNull)
                : rawValue;
        // A module binding read by name, a string generation computed.
        if (value && isStringValue(value)) return value.cpp;
        if (value?.kind === "data" && value.dataType?.kind === "enum") {
            return this.context.dataTypes.enumToStringCpp(
                value.dataType,
                value.cpp,
                unwrapped,
            );
        }
        if (isJsonValue(value)) {
            // `String(document)` at the sink, where JavaScript
            // coerces one.
            return `${value.cpp}.to_string()`;
        }
        if (
            value?.dataType === undefined ||
            !dataTypesEqual(value.dataType, dataType)
        ) {
            this.context.fail(unwrapped, "Expected a string.");
        }
        return value.cpp;
    }

    public compileOptionalSink(
        expression: ts.Expression,
        dataType: DataType<"optional">,
        // A handle selection retains the resource facts of its non-nullish arms.
        observeValue?: (value: Value) => void,
    ): string {
        if (dataType.inner.kind === "undefined")
            return this.context.dataTypes.presentValue(
                dataType,
                this.compileForSink(expression, dataType.inner),
            );
        // Through an `await` only where it settles in place: in a realm it
        // suspends, and the arm's value is what it settles with.
        const unwrapped = this.context.unwrapValue(expression);
        if (isNullishLiteral(this.context.checker, unwrapped)) {
            return this.context.dataTypes.absentValue(dataType);
        }
        const optional =
            (ts.isElementAccessExpression(unwrapped)
                ? this.compileGuardableElementAccess(unwrapped)
                : undefined) ??
            this.compileDataPath(unwrapped, "read") ??
            (observeValue ||
            ts.isCallExpression(unwrapped) ||
            ts.isIdentifier(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
                ? this.context.compileValue(unwrapped)
                : undefined);
        if (optional) observeValue?.(optional);
        if (optional?.kind === "void") {
            return this.compileKnownValueForSink(optional, dataType, unwrapped);
        }
        if (optional?.kind === "json-null") {
            // A destructured optional tuple lane can bind a local to
            // JavaScript null/undefined. The binding is still the
            // empty optional when it reaches a typed sink; requiring
            // the null token to remain syntactically in place would
            // make destructuring observably different.
            return this.context.dataTypes.absentValue(dataType);
        }
        if (
            optional?.kind === "data" &&
            (optional.dataType?.kind === "optional" || isJsonValue(optional))
        ) {
            return this.compileKnownValueForSink(optional, dataType, unwrapped);
        }
        // A missing indexed scalar and a missing handle both carry absence
        // independently of their default-initialized native payload.
        if (
            optional &&
            (presenceFlagCpp(optional) !== undefined ||
                (dataType.inner.kind === "handle" &&
                    optional.kind === dataType.inner.handle))
        )
            return this.compileKnownValueForSink(optional, dataType, unwrapped);
        // The same hazard the handle arm answers, for every other
        // inner type. The expression is already compiled, and for a
        // call whose body inlines, compiling it again emits that
        // body again: scene 173 binds a `WireMesh[] | null` from a
        // helper that builds twelve tubes, and before this arm the
        // native scene drew all twelve twice -- co-located, so the
        // capture matched the browser's while carrying 27% more
        // draws. A value whose own type is the inner one needs no
        // conversion, so it is handed on rather than recompiled.
        const inner = optional
            ? this.compileKnownValueForSink(
                  optional,
                  dataType.inner,
                  expression,
              )
            : this.compileForSink(expression, dataType.inner);
        if (
            dataType.inner.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(dataType.inner.name)
        ) {
            return inner;
        }
        this.context.reachJsData();
        return `${this.context.dataTypes.cppType(dataType)}{${inner}}`;
    }

    /** A fresh pair per entry; object lanes retain the collection member's identity. */
    private materializeEntryRange(
        range: { container: Value; element: DataIterationElement },
        type: DataType<"vector">,
        site: ts.Node,
    ): string {
        const source = this.context.allocateTemporaryCppName("entry_source");
        const entry = this.context.allocateTemporaryCppName("entry_item");
        const result = this.context.allocateTemporaryCppName("entry_array");
        this.context.emit({
            kind: "declaration",
            type: "const auto",
            name: source,
            initializer: range.container.cpp,
        });
        this.context.emit(`${this.context.dataTypes.cppType(type)} ${result};`);
        this.context.emit({
            kind: "expression",
            code: `${result}.reserve(${source}.size());`,
        });
        const pair = this.compileKnownValueForSink(
            this.iterationElementValue(entry, range.element),
            type.element,
            site,
        );
        this.context.emit({
            kind: "expression",
            code: `for (const auto& ${entry} : ${source}) ${result}.push_back(${pair});`,
        });
        return result;
    }

    /**
     * What a spread element appends to an array of `dataType` (an array
     * literal's, `push`'s), read as `iteratedElements` iterates it: a fresh
     * array where the spread builds one (a compile-time tuple, a projection
     * at the element type, Map/Set entries, a string's code points, elements
     * of another spelling), otherwise the iterated range itself; a parsed
     * document's elements for an array of documents.
     */
    public spreadSource(
        spread: ts.SpreadElement,
        dataType: DataType<"vector">,
        copiedRecordSources?: Value[],
    ): Value & { freshSpread?: true } {
        const expression = this.context.unwrap(spread.expression);
        if (ts.isConditionalExpression(expression)) {
            if (
                [
                    "number",
                    "boolean",
                    "string",
                    "enum",
                    "union",
                    "struct",
                ].includes(dataType.element.kind)
            ) {
                const condition = this.context.probeEmission(() => {
                    const reads = this.context.impureReadCount;
                    let compiled: string | undefined;
                    const effects = this.context.captureEmittedStatements(
                        () => {
                            compiled = this.context.conditions.compileCondition(
                                expression.condition,
                            );
                        },
                    );
                    return effects.length === 0 &&
                        this.context.impureReadCount === reads
                        ? compiled
                        : undefined;
                });
                if (knownCondition(condition) !== undefined) {
                    const selected = this.context.unwrap(
                        knownCondition(condition) === true
                            ? expression.whenTrue
                            : expression.whenFalse,
                    );
                    const value = this.context.compileValue(selected);
                    if (
                        copiedRecordSources &&
                        value.dataType &&
                        dataTypesEqual(value.dataType, dataType)
                    ) {
                        copiedRecordSources.push(value);
                        return {
                            ...value,
                            ...(ts.isArrayLiteralExpression(selected)
                                ? { freshSpread: true as const }
                                : {}),
                        };
                    }
                    const cpp = this.compileKnownValueForSink(
                        value,
                        dataType,
                        selected,
                    );
                    const elements =
                        value.tupleElements ??
                        value.staticElementsOwner?.staticElements ??
                        value.staticElements;
                    return {
                        ...this.leafValue(cpp, dataType),
                        ...(elements ? { staticElements: elements } : {}),
                        ...(ts.isArrayLiteralExpression(selected)
                            ? { freshSpread: true as const }
                            : {}),
                    };
                }
            }
            // A parsed document arm spreads its elements, as a parsed
            // operand does below; the other arm is stored as the destination.
            const read = (branch: ts.Expression): Value =>
                this.compileDataPath(branch, "read") ??
                this.context.compileValue(branch);
            const documentArms = new Set(
                [expression.whenTrue, expression.whenFalse].filter(
                    (branch) =>
                        storesDocumentScalars(dataType.element) &&
                        this.context.probeEmission(
                            () => isJsonValue(read(branch)),
                            () => false,
                        ),
                ),
            );
            if (documentArms.size > 0)
                return {
                    ...this.leafValue(
                        this.compileConditionalForSink(
                            expression,
                            dataType,
                            this.context.conditions.compileCondition(
                                expression.condition,
                            ),
                            undefined,
                            (branch) =>
                                documentArms.has(branch)
                                    ? this.documentElementsCopy(
                                          read(branch),
                                          dataType.element,
                                          spread,
                                      )
                                    : this.compileForSink(branch, dataType),
                        ),
                        dataType,
                    ),
                    freshSpread: true,
                };
            // Fresh branches inherit the destination element type before
            // their tuples choose narrower native storage independently.
            return this.leafValue(
                this.compileForSink(expression, dataType),
                dataType,
            );
        }
        const method = ts.isCallExpression(expression)
            ? namedMember(this.context.checker, expression.expression)?.name
            : undefined;
        const projected =
            ts.isCallExpression(expression) && method !== undefined
                ? ["map", "flatMap"].includes(method)
                    ? this.compileDataMethodCall(expression, dataType)
                    : expression.arguments.length === 2
                      ? this.compileArrayFrom(expression, dataType)
                      : undefined
                : undefined;
        // Only a Map or Set source iterates entries; an array, tuple or
        // string is lowered once, below.
        const sourceKind = projected
            ? undefined
            : this.dataTypeAt(spread.expression)?.kind;
        const mapRange =
            projected ||
            sourceKind === "vector" ||
            sourceKind === "span" ||
            sourceKind === "tuple" ||
            sourceKind === "string"
                ? undefined
                : this.context.probeEmission(() => {
                      const range = this.iterationTarget(spread.expression);
                      return range?.element.kind === "map-entry" ||
                          range?.element.kind === "set-entry"
                          ? range
                          : undefined;
                  });
        if (mapRange) {
            return {
                kind: "data",
                cpp: this.materializeEntryRange(mapRange, dataType, spread),
                dataType,
                freshSpread: true,
            };
        }
        const rawIterable =
            projected ??
            this.iterableIterator(spread.expression) ??
            (ts.isIdentifier(expression)
                ? this.materializeConstantArray(expression)
                : undefined) ??
            this.compileDataPath(spread.expression, "read") ??
            this.context.compileValue(spread.expression);
        const iterable = this.documentAsDeclaredString(
            this.narrowOptional(rawIterable, spread.expression, true),
            spread.expression,
        );
        // A copied array can keep linked record identities when its caller
        // retains every element. Otherwise the new alias escapes tracking.
        if (copiedRecordSources) copiedRecordSources.push(iterable);
        else this.invalidateRecordArrayFacts(iterable);
        if (
            iterable.kind === "handle-collection" &&
            iterable.handleCollection &&
            dataType.element.kind === "handle" &&
            iterable.handleCollection.elementKind === dataType.element.handle
        ) {
            return {
                kind: "data",
                cpp: iterable.handleCollection.containerCpp,
                dataType: { kind: "span", element: dataType.element },
                borrowedData: true,
            };
        }
        if (isJsonValue(iterable) && dataType.element.kind === "json")
            return {
                kind: "data",
                cpp: `${iterable.cpp}.elements()`,
                dataType: { kind: "span", element: dataType.element },
            };
        // A parsed array spreads into a new array, each element stored as
        // its element sink stores a parsed value; parsed records stay
        // documents.
        if (isJsonValue(iterable))
            return {
                ...this.leafValue(
                    this.compileKnownValueForSink(iterable, dataType, spread),
                    dataType,
                ),
                freshSpread: true,
            };
        const iterated = this.iteratedElements(iterable);
        if (iterated && "lanes" in iterated) {
            return {
                kind: "data",
                freshSpread: true,
                cpp: `bbl::js::Array<${this.context.dataTypes.cppType(dataType.element)}>{${iterated.lanes
                    .map((element) =>
                        this.compileKnownValueForSink(
                            element,
                            dataType.element,
                            spread,
                        ),
                    )
                    .join(", ")}}`,
                dataType: { kind: "vector", element: dataType.element },
                ...([
                    "number",
                    "boolean",
                    "string",
                    "enum",
                    "union",
                    "struct",
                ].includes(dataType.element.kind)
                    ? { staticElements: iterated.lanes }
                    : {}),
            };
        }
        const sourceElement = iterated?.element;
        const targetElement = dataType.element;
        const sameHandle =
            sourceElement?.kind === "handle" &&
            targetElement.kind === "handle" &&
            sourceElement.handle === targetElement.handle;
        // Resources spread into engine-owned storage pair each handle with
        // the one engine their elements are proven to share.
        if (
            iterated &&
            sameHandle &&
            !sourceElement.ownedEngine &&
            targetElement.ownedEngine
        ) {
            const members =
                iterated.range.staticElements ?? iterable.staticElements;
            const proof = iterated.range.engineCpp
                ? iterated.range
                : members?.length
                  ? commonResourceValue(members[0]!, members)
                  : this.unownedHandleOwner(sourceElement);
            if (!proof?.engineCpp)
                return this.context.fail(
                    spread,
                    "Array spread into engine-owned resource storage requires one proved engine.",
                );
            const engine = this.context.storedResourceEngine(proof, spread);
            const owned = this.context.dataTypes.cppType(dataType.element);
            const item = this.context.allocateTemporaryCppName("spread_item");
            return {
                ...this.leafValue(
                    `bbl::js::array_from_iterable<${owned}>(` +
                        `${iterated.range.cpp}, [&](const auto& ${item}) { return ${owned}{${engine}, ${item}}; })`,
                    dataType,
                ),
                freshSpread: true,
            };
        }
        // Lanes of another scalar spelling, records seen through the
        // target's record type (projected as a readonly view's elements
        // are), engine-owned resources stored as plain handles, handles
        // the target's handle holds (meshes as scene nodes), lanes a
        // union or optional element holds (numbers among `number |
        // string` lanes), parsed elements the target's scalar lanes read,
        // or scalar lanes parsed elements hold convert one by one: each
        // conversion keeps what an element shares with the source's.
        const target = dataType.element;
        if (
            iterated &&
            sourceElement &&
            !dataTypesEqual(sourceElement, target) &&
            ((sourceElement.kind === target.kind &&
                ["handle", "struct", "promise"].includes(target.kind)) ||
                (["string", "enum"].includes(sourceElement.kind) &&
                    ["string", "enum"].includes(target.kind)) ||
                (target.kind === "union" &&
                    target.members.some((member) =>
                        dataTypesEqual(member, sourceElement),
                    )) ||
                (target.kind === "optional" &&
                    dataTypesEqual(target.inner, sourceElement)) ||
                (sourceElement.kind === "json" && isScalarDataType(target)) ||
                (target.kind === "json" &&
                    isScalarDataType(
                        sourceElement.kind === "optional"
                            ? sourceElement.inner
                            : sourceElement,
                    )))
        )
            return {
                ...this.leafValue(
                    this.elementwiseCopy(
                        iterated.range.cpp,
                        sourceElement,
                        target,
                        spread,
                        "spread_item",
                        "Array spread converts each element in place; this element conversion needs statements.",
                    ),
                    dataType,
                ),
                freshSpread: true,
            };
        if (!iterated || !dataTypesEqual(iterated.element, dataType.element)) {
            return this.context.fail(
                spread,
                `Array spread requires a native Set, Array, or readonly array with the same element type (source=${JSON.stringify((iterated?.range ?? iterable).dataType)}, element=${JSON.stringify(dataType.element)}).`,
            );
        }
        // A fresh array is the copy; a fresh Set or Map still copies into one.
        return (projected?.freshData || iterated.range.freshData) &&
            iterated.range.dataType?.kind === "vector"
            ? { ...iterated.range, freshSpread: true }
            : iterated.range;
    }

    /**
     * A new array of a parsed array's elements, each stored as `element`
     * the way a scalar sink stores a parsed value. A value that is not an
     * array has no elements.
     */
    private documentElementsCopy(
        document: Value,
        element: DataType,
        node: ts.Node,
    ): string {
        const copy = this.elementwiseCopy(
            `${document.cpp}.elements()`,
            { kind: "json" },
            element,
            node,
            "document_item",
            "A parsed array's elements convert in place; this element conversion needs statements.",
        );
        this.context.reachJsData();
        return copy;
    }

    /**
     * A new array of the elements `rangeCpp` iterates, each `from` value
     * stored as `to` the way a sink stores it, in place: `failure` where a
     * conversion needs statements.
     */
    private elementwiseCopy(
        rangeCpp: string,
        from: DataType,
        to: DataType,
        node: ts.Node,
        itemName: string,
        failure: string,
    ): string {
        const item = this.context.allocateTemporaryCppName(itemName);
        let converted = "";
        const prepared = this.context.captureEmittedLines(() => {
            converted = this.compileKnownValueForSink(
                this.leafValue(item, from),
                to,
                node,
            );
        });
        if (prepared.length > 0) this.context.fail(node, failure);
        return (
            `bbl::js::array_from_iterable<${this.context.dataTypes.cppType(to)}>(` +
            `${rangeCpp}, [](const auto& ${item}) { return ${converted}; })`
        );
    }

    /**
     * Stores `expression` as an array of `dataType`; a `!` around an
     * optional array asserts it present.
     */
    public compileVectorSink(
        expression: ts.Expression,
        dataType: DataType & {
            kind: "vector";
        },
        retainElements?: (elements: readonly Value[] | undefined) => void,
        copiedRecordSources?: Value[],
    ): string {
        const unwrapped = this.context.unwrap(expression);
        if (ts.isArrayLiteralExpression(unwrapped)) {
            this.context.reachJsData();
            const spreads = unwrapped.elements.filter(ts.isSpreadElement);
            if (spreads.length > 0) {
                if (spreads.length === 1 && unwrapped.elements.length === 1) {
                    const iterable = this.spreadSource(
                        spreads[0]!,
                        dataType,
                        copiedRecordSources,
                    );
                    retainElements?.(
                        iterable.staticElementsOwner?.staticElements ??
                            iterable.staticElements,
                    );
                    if (iterable.freshSpread) return iterable.cpp;
                    return `bbl::js::array_from_iterable<${this.context.dataTypes.cppType(dataType.element)}>(${iterable.cpp})`;
                }
                const cppType = this.context.dataTypes.cppType(
                    dataType.element,
                );
                const result =
                    this.context.allocateTemporaryCppName("spread_array");
                this.context.emit({
                    kind: "declaration",
                    type: `bbl::js::Array<${cppType}>`,
                    name: result,
                    initializer: "{}",
                });
                this.context.registerNativeTemporary(result, dataType);
                let elements: Value[] | undefined = retainElements
                    ? []
                    : undefined;
                const retained = (value: Value): Value =>
                    dataType.element.kind === "union" ? value : { ...value };
                // One member's append and the values it retains, which the
                // loop keeps: a later member's store is probed for the
                // demand its holder meets (`storeLiteralMember`).
                const store = (
                    element: ts.Expression,
                ): {
                    statement: string;
                    known: readonly Value[] | undefined;
                } => {
                    if (ts.isSpreadElement(element)) {
                        const iterable = this.spreadSource(
                            element,
                            dataType,
                            copiedRecordSources,
                        );
                        return {
                            statement: `bbl::js::array_append(${result}, ${iterable.cpp});`,
                            known: (
                                iterable.staticElementsOwner?.staticElements ??
                                iterable.staticElements
                            )?.map(retained),
                        };
                    }
                    if (retainElements) {
                        const value = this.context.compileValue(element);
                        const known = [retained(value)];
                        const converted = this.compileKnownValueForSink(
                            value,
                            dataType.element,
                            element,
                        );
                        return {
                            statement: `${result}.push_back(${converted});`,
                            known,
                        };
                    }
                    return {
                        statement: `${result}.push_back(${this.compileForSink(element, dataType.element)});`,
                        known: undefined,
                    };
                };
                unwrapped.elements.forEach((_, index) => {
                    const { statement, known } = this.storeLiteralMember(
                        unwrapped.elements,
                        index,
                        (member) =>
                            ts.isSpreadElement(member) ? undefined : member,
                        store,
                    );
                    if (elements && known) elements.push(...known);
                    else elements = undefined;
                    this.context.emit({ kind: "expression", code: statement });
                });
                retainElements?.(elements);
                return result;
            }
            const pins = this.context.evaluationOrder.operandsToPin(
                unwrapped.elements,
            );
            const elements = unwrapped.elements.map((_, index) => {
                const cpp = this.storeLiteralMember(
                    unwrapped.elements,
                    index,
                    (member) => member,
                    (member) => this.compileForSink(member, dataType.element),
                );
                if (!pins[index]) return cpp;
                // This is already sink storage. Projecting it to a Value
                // would separate absence tags and native owners from their
                // payload before the array receives the complete element.
                const name =
                    this.context.allocateTemporaryCppName("array_member");
                this.context.emit({
                    kind: "declaration",
                    type: `const ${this.context.dataTypes.cppType(dataType.element)}`,
                    name,
                    initializer: cpp,
                });
                this.context.registerNativeConstBinding(name);
                return name;
            });
            return `bbl::js::Array<${this.context.dataTypes.cppType(dataType.element)}>{${elements.join(", ")}}`;
        }
        if (ts.isNewExpression(unwrapped) || ts.isCallExpression(unwrapped)) {
            const created = this.newArrayCount(unwrapped);
            if (created !== undefined) {
                this.context.reachJsData();
                return `bbl::js::Array<${this.context.dataTypes.cppType(dataType.element)}>(static_cast<std::size_t>(${created}))`;
            }
        }
        if (ts.isCallExpression(unwrapped)) {
            const fill = namedMember(
                this.context.checker,
                unwrapped.expression,
            );
            const candidateOwner =
                fill?.name === "fill"
                    ? this.context.unwrap(fill.expression)
                    : undefined;
            const fillOwner =
                candidateOwner &&
                (ts.isNewExpression(candidateOwner) ||
                    ts.isCallExpression(candidateOwner))
                    ? candidateOwner
                    : undefined;
            const fillCount = fillOwner
                ? this.newArrayCount(fillOwner)
                : undefined;
            if (fillCount !== undefined) {
                if (unwrapped.arguments.length !== 1) {
                    this.context.fail(
                        unwrapped,
                        "Array.fill expects one argument.",
                    );
                }
                const value = this.compileForSink(
                    argumentAt(unwrapped, 0),
                    dataType.element,
                );
                this.context.reachJsData();
                return (
                    `bbl::js::Array<${this.context.dataTypes.cppType(dataType.element)}>` +
                    `(static_cast<std::size_t>(${fillCount}), ${value})`
                );
            }
            const chained = this.compileDataMethodCall(unwrapped, dataType);
            if (
                chained?.kind === "data" &&
                chained.dataType &&
                dataTypesEqual(chained.dataType, dataType)
            ) {
                return chained.cpp;
            }
            // A method call that lowered (its callbacks already emitted, as
            // for the lanes `[a, b].map(f)` yields) is converted, never
            // lowered a second time.
            const mapped = chained ?? this.context.compileValue(unwrapped);
            if (mapped.kind === "tuple" || mapped.kind === "data") {
                return this.compileKnownValueForSink(
                    mapped,
                    dataType,
                    unwrapped,
                );
            }
        }
        if (
            ts.isIdentifier(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
        ) {
            const known = this.context.compileValue(unwrapped);
            // A numeric tuple shares its storage with a number array and
            // is copied into nullable lanes only where no one can tell.
            if (
                (isJsonValue(known) && dataType.element.kind === "json") ||
                known.kind === "tuple" ||
                (known.kind === "data" &&
                    known.dataType?.kind === "tuple" &&
                    (dataType.element.kind === "number" ||
                        (dataType.element.kind === "optional" &&
                            dataType.element.inner.kind === "number"))) ||
                (known.kind === "data" &&
                    known.dataType?.kind === "span" &&
                    dataTypesEqual(known.dataType.element, dataType.element))
            ) {
                return this.compileKnownValueForSink(
                    known,
                    dataType,
                    unwrapped,
                );
            }
        }
        const sourceType = this.dataTypeAt(unwrapped);
        if (
            sourceType?.kind === "vector" &&
            (sourceType.element.kind === "struct" ||
                sourceType.element.kind === "map") &&
            dataType.element.kind === "struct" &&
            !dataTypesEqual(sourceType, dataType)
        ) {
            return this.compileKnownValueForSink(
                this.context.compileValue(unwrapped),
                dataType,
                unwrapped,
            );
        }
        const value = this.requireDataValue(unwrapped, dataType, expression);
        this.markEscaped(value);
        return value.cpp;
    }
}
