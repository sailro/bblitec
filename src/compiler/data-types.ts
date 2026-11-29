import type { DataType, HandleKind } from "./data-types/model.js";
import {
    collectionViews,
    programObservations,
} from "./program-observations.js";
import { KEYED_COLLECTIONS } from "./receiver-methods.js";
import {
    belongsToEntryEngine,
    isEngineScopedHandleKind,
    isRuntimeIdentityHandleKind,
    isWindowHandleKind,
    isWorkerHandleKind,
} from "./data-types/handles.js";
import { pinnedHandleKind } from "./data-types/pinned-handles.js";
import {
    AssertedHandleFieldStorageRequired,
    type ErasedHandleStorage,
} from "./asserted-handle-field-storage.js";
import { INDEXED_DB_OBJECTS, indexedDbRequestKind } from "./indexed-db.js";
import {
    EngineOwnerStorageRequired,
    isEngineOwnerStorageDeclaration,
    type EngineOwnerStorageDeclaration,
} from "./engine-owner-storage.js";
import { demandOrPlan } from "./storage-demand-planner.js";
import {
    documentReadClosure,
    intersectedParts,
} from "./document-read-closure.js";
import { StorageDemand } from "./storage-demand.js";
import { CompileError, unlessRefused } from "./compile-error.js";
import { UNINHABITED_DOM_OBJECTS } from "./data-types/model.js";
import { ERROR_CLASS_FIELDS, ERROR_CONSTRUCTORS } from "./error-values.js";
import { functionSignatureSite } from "./function-storage-flow.js";
import {
    BUFFER_VIEW_KINDS,
    TYPED_ARRAY_KINDS,
    isTypedArrayType,
} from "./data-types/typed-arrays.js";
import {
    completionFacts,
    withoutCompletionFacts,
    dataTypeChildren,
    dataTypeCppType,
    dataTypeKey,
    dataTypesEqual,
    isTaggedStorageWidening,
    passesByReferenceKind,
    containsDataKind,
    isUndefinedDataType,
    isOpaqueReference,
    isNativeStructuralView,
    documentHoldsItself,
    isScalarDataType,
    sharesStorageKind,
    tracedEdgeCondition,
    recordTraceConditions,
    type DataTypeCppContext,
    erasedFieldWidens,
    presentDataType,
} from "./data-types/operations.js";
export type { DataType, TypedArrayKind } from "./data-types/model.js";
export {
    isHandleKind,
    isWindowHandleKind,
    handleCppType,
    resourceValueCppType,
} from "./data-types/handles.js";
export {
    pinnedHandleKind,
    isPinnedHandleType,
    isPinnedEngineObjectKind,
    pinnedSourceHandleKind,
    pinnedHandleTypeNames,
    pinnedRecordHandleKind,
} from "./data-types/pinned-handles.js";
export {
    TYPED_ARRAY_KINDS,
    BUFFER_VIEW_KINDS,
    isBinaryDataType,
    isNumericSequenceType,
    isTypedArrayType,
    isTypedArrayUnion,
    typedArrayBytesPerElement,
    typedArrayConstructorName,
    typedArrayStem,
    typedArrayElement,
    typedArrayStoreExpression,
} from "./data-types/typed-arrays.js";
export {
    dataTypesEqual,
    dropsResourceEngine,
    functionArmIndex,
    unrecordedFact,
    passesByReferenceKind,
    presentDataType,
    soleMemberIndex,
    soleArrayArmIndex,
    isOpaqueReference,
    isNativeStructuralView,
    isScalarDataType,
    isUndefinedDataType,
    primitiveTraits,
    reseatsOnAssignment,
    sharesStorageKind,
    typeofTag,
} from "./data-types/operations.js";
import {
    emissionArray,
    EmissionMap,
    EmissionSet,
    EmissionTransaction,
    journaled,
} from "./emission-transaction.js";
import {
    classViewSite,
    dictionaryStorage,
    documentStorageSite,
    joinedNativeStorage,
    nativeViewSite,
    NativeRecordStorageRequired,
    refusingRecordDemand,
    type NativeRecordStorageDemand,
    type RecordStorageSite,
} from "./native-record-storage.js";
import { nodeSite } from "../source-location.js";
import { AbsentRecordProperties } from "./absent-record-properties.js";
import { ReplayStorage } from "./replay-storage.js";
import {
    EnumRecordStorageRequired,
    KeyRecordStructRequired,
} from "./enum-record-storage.js";
import {
    agreedKeyOrder,
    ownKeyOrder,
    RecordKeyOrderRequired,
    RecordKeyOrders,
} from "./record-key-orders.js";
import { SharedClassStorageRequired } from "./shared-class-storage.js";
import {
    numericSlotRead,
    numericSlotStorage,
    withNumericSlotStorage,
    type NumericSlotKind,
} from "./numeric-slot-storage.js";
import {
    holdsRecord,
    observedUnderOwnType,
    recordCopyObservation,
    recordFieldIsWritten,
    type RecordObservationContext,
} from "./record-observations.js";
import {
    instantiatedRecord,
    isPlainRecord,
    isComponentRecord,
    isRecordLike,
    layoutsCompatible,
    readsHeldObject,
    recordIdentity,
    type UnwrittenField,
    widenedUnwritten,
    type InstantiatedRecord,
    type RecordComponent,
    type RecordComponentKey,
    type RecordJoin,
} from "./record-components.js";
import ts from "typescript";
import {
    requireDeclarationAbsenceTag,
    requireRecordSlotAbsenceTag,
} from "./absence-tag-storage.js";
import { classFieldPresenceSource } from "./class-field-presence-storage.js";
import { createHash } from "node:crypto";
import {
    cppIdentifier,
    doubleLiteral,
    stringLiteral,
} from "../cpp-literals.js";
import {
    accessedPropertySymbol,
    declaredIn,
    declaredInDefaultLibrary,
    declaredInDomLibrary,
    declaredSymbol,
    isSymbolPropertyKey,
    libraryGlobal,
    resolvedSymbol,
    symbolFieldName,
    staticPropertyKey,
    libraryName,
    namedMember,
} from "./symbols.js";
import {
    arrayElementType,
    absentValueKind,
    isNullable,
    nullability,
    presentMembers,
    readonlyArrayType,
    isTypeReference,
    type AbsentValueKind,
    undefinedOnly,
    isVoid,
    erasedParameterType,
    holdsNoPayload,
    holdsOnly,
    arrayShape,
    type ArrayShape,
    callSignatures,
    classInstanceDeclaration,
    inheritsFrom,
    unionMembers,
    objectLikeType,
    impossibleIntersection,
    boundedTupleElements,
    tupleElements,
    fixedTupleElements,
    signatureParameterTypes,
    declaredRecordName,
    holdsAnyPresentValue,
    isEmptyObjectType,
    isObjectLiteralType,
    holdsObjectKeyword,
    sourceOrderedProperties,
    valueKindOf,
} from "./type-facts.js";
import { nativeReturnTsType } from "./native-return-type.js";
import {
    hasUndefinedCompletion,
    hasNonThenableCompletion,
} from "./undefined-values.js";
import {
    CompletionStorageRequired,
    UnprovenCompletionRequired,
    type CompletionProof,
} from "./completion-storage.js";
import {
    type ClassHierarchy,
    classBindingNames,
    classChain,
    classErrorBase,
    classInstanceProperties,
    isStaticMember,
} from "./class-members.js";
import { sourceFilesWalk } from "./analysis-walk.js";
import {
    bindingElementKey,
    propertyKey,
    unwrapExpression,
    outermostWrapper,
    isTypeAssertion,
    wrappersUnder,
    declarationNamed,
    objectLiteralMembers,
    variableKind,
    classBaseExpression,
} from "./syntax.js";
import type { DataPreamble, NativeDefinition } from "./source-units.js";
import {
    lightKindFacts,
    lightKinds,
    optionalPresentCpp,
    type Value,
} from "./types.js";
import { callTypeArguments } from "./type-arguments.js";
import {
    GenericFunctionStorageRequired,
    divergentGenericFunctionDemand,
    sameGenericFunctionSignature,
    sameTypeFrames,
    type GenericFunctionDemand,
} from "./generic-function-storage.js";
import {
    finiteArraySources,
    type FiniteArraySources,
} from "./finite-array-sources.js";
import { jsonAbsenceCpp } from "./values/model.js";

type Fail = (node: ts.Node, message: string) => never;

interface GenericFunctionField {
    name: string;
    type: DataType<"function">;
    demand: GenericFunctionDemand;
}

/** The suffix an accessor-backed field adds to its struct's identity key. */
function accessorKey(field: DataStructField): string {
    return field.accessor
        ? `:${field.accessor}${field.accessorReceiver ? ":receiver" : ""}`
        : "";
}

/** The callbacks an accessor-backed field stores, as the data walks see them. */
function accessorFunctionTypes(field: DataStructField): DataType[] {
    return [
        { kind: "function", parameters: [], result: field.type },
        ...(field.accessor === "get-set"
            ? [{ kind: "function" as const, parameters: [field.type] }]
            : []),
    ];
}

/**
 * The value a union member's tag property is declared as, when it is one
 * literal: a string, a number or a boolean. Each arm of a discriminated
 * union carries one such literal, and the checker's own narrowing is what
 * makes the tag decide the arm.
 */
function literalTagValue(
    checker: ts.TypeChecker,
    type: ts.Type,
): string | undefined {
    if ((type.flags & ts.TypeFlags.StringLiteral) !== 0) {
        return (type as ts.StringLiteralType).value;
    }
    // A numeric enum member's literal is its number, not its name.
    if ((type.flags & ts.TypeFlags.NumberLiteral) !== 0) {
        return String((type as ts.NumberLiteralType).value);
    }
    if ((type.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
        return checker.typeToString(type);
    }
    return undefined;
}

/** The literals a tag property admits: one literal, or a union of them. */
function literalTagValues(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly string[] | undefined {
    const values = unionMembers(type).map((member) =>
        literalTagValue(checker, member),
    );
    return values.every((value) => value !== undefined) ? values : undefined;
}

/**
 * Whether a tag tells two arms apart: the other arm declares it
 * (`otherValues`) and none of its literals is one of `values`.
 */
function disjointTag(
    otherValues: readonly string[] | undefined,
    values: readonly string[],
): boolean {
    return (
        otherValues !== undefined &&
        !otherValues.some((value) => values.includes(value))
    );
}

/**
 * A pinned engine value that owns a native record but is NOT part of the
 * plain-data model above.
 *
 * `HandleKind` is what a struct, a vector or a map may hold, and these are
 * deliberately outside it: `fromTsType` declines them, so a gizmo still
 * cannot travel inside data. What one of them does need is somewhere for a
 * single name to hold it -- the storage between `let g: T | null = null`
 * and the guarded assignment that fills it -- which is a narrower question
 * than whether data can carry the value.
 */
type OpaqueEngineKind =
    | "axis-drag-gizmo"
    | "axis-scale-gizmo"
    | "plane-drag-gizmo"
    | "plane-rotation-gizmo"
    | "position-gizmo"
    | "rotation-gizmo"
    | "scale-gizmo"
    | "bounding-box-gizmo"
    | "camera-gizmo"
    | "light-gizmo"
    | "render-target-texture";

/**
 * The pinned type name and the native record behind each of them.
 *
 * Every row is a trivially copyable record declared unconditionally in
 * `runtime.hpp`, which is what lets one live in a `std::optional` without
 * the declaring scene having reached the family that builds it yet: the
 * declaration comes before the factory call it is waiting for.
 */
const opaqueEngineTypes: Record<
    string,
    { kind: OpaqueEngineKind; cppType: string }
> = {
    AxisDragGizmo: { kind: "axis-drag-gizmo", cppType: "bbl::EditGizmoHandle" },
    AxisScaleGizmo: {
        kind: "axis-scale-gizmo",
        cppType: "bbl::EditGizmoHandle",
    },
    PlaneDragGizmo: {
        kind: "plane-drag-gizmo",
        cppType: "bbl::EditGizmoHandle",
    },
    PlaneRotationGizmo: {
        kind: "plane-rotation-gizmo",
        cppType: "bbl::EditGizmoHandle",
    },
    PositionGizmo: {
        kind: "position-gizmo",
        cppType: "bbl::CompositeGizmoHandle",
    },
    RotationGizmo: {
        kind: "rotation-gizmo",
        cppType: "bbl::CompositeGizmoHandle",
    },
    ScaleGizmo: { kind: "scale-gizmo", cppType: "bbl::CompositeGizmoHandle" },
    BoundingBoxGizmo: {
        kind: "bounding-box-gizmo",
        cppType: "bbl::BoundingBoxGizmoHandle",
    },
    CameraGizmo: { kind: "camera-gizmo", cppType: "bbl::CameraGizmoHandle" },
    LightGizmo: { kind: "light-gizmo", cppType: "bbl::LightGizmoHandle" },
    // `createRenderTargetTexture`'s result: its target and sampled facades.
    RenderTargetTextureResult: {
        kind: "render-target-texture",
        cppType: "bbl::RenderTargetTexture",
    },
};

/**
 * Classify an opaque pinned engine value, gated on the pinned typings the
 * same way `pinnedHandleKind` is, so a scene's own `interface CameraGizmo`
 * is never mistaken for the engine one.
 */
export function opaqueEngineValue(
    type: ts.Type,
): { kind: OpaqueEngineKind; cppType: string } | undefined {
    const symbol =
        type.aliasSymbol && opaqueEngineTypes[type.aliasSymbol.name]
            ? type.aliasSymbol
            : type.symbol;
    const entry = symbol ? opaqueEngineTypes[symbol.name] : undefined;
    return entry && declaredIn(symbol, "babylon") ? entry : undefined;
}

/**
 * The element exposed by a native data-container `for...of` loop.
 * Maps expose a typed key/value entry rather than the all-number tuple used
 * for ordinary numeric tuple values.
 */
/**
 * What one for...of step binds: an element, a Map's `[key, value]`, or --
 * for `array.entries()`/`array.keys()` -- the element beside its index,
 * or the index alone. The index variants carry the native loop counter
 * they read, because the loop walks the array by index so an entry's
 * value is the element in place.
 */
export type DataIterationElement =
    | DataType
    | { kind: "map-entry"; key: DataType; value: DataType }
    | { kind: "set-entry"; element: DataType }
    | { kind: "array-entry"; element: DataType; indexCpp: string }
    | { kind: "array-index"; indexCpp: string };

export interface DataStructField {
    /** Property spelling in TypeScript/JSON. */
    sourceName: string;
    /** Identifier-safe spelling in generated C++. */
    name: string;
    type: DataType;
    /** The source property cannot be rebound after construction. */
    readOnly?: boolean;
    /** A discriminated-union field absent from at least one inactive arm. */
    defaultWhenMissing?: boolean;
    /** Which union tags actually own this field (wire serialization observes absence). */
    presentForTags?: Array<Array<{ discriminant: string; value: string }>>;
    /** A hierarchy struct's field only some classes declare: the class tags whose instances own it. */
    ownForClassTags?: readonly number[];
    /** A class layout slot storing whether this source property is present. */
    presenceOf?: string;
    /**
     * The source declared the property with `?`, so JavaScript can observe it
     * as absent rather than as null. `JSON.stringify` is the observer: it
     * omits an absent member and writes `null` for one that is present and
     * null, which is the whole difference between `sh?: number` and
     * `sh: number | null` once both are a `Nullable` field here.
     */
    optionalProperty?: boolean;
    /** An asserted empty object can lack this otherwise required property. */
    uncheckedProperty?: boolean;
    /**
     * A shared layout holds this field for the record types declaring it;
     * records of a type sharing the layout without it hold it absent.
     */
    sharedAbsent?: boolean;
    /**
     * A repository object literal (or a class that `implements` the type)
     * defines the property with `get`, and `set` when "get-set", or the
     * record is a view of an open record: the field is a `bbl::js::Accessor`
     * slot whose reads run the getter.
     */
    accessor?: StructFieldAccessor;
    /** The finite record type supplied as `this` when the slot is read. */
    accessorReceiver?: string;
    /** The source property declarations the slot stores, for absence-tag demands. */
    declarations?: readonly ts.Declaration[];
}

/** A struct field's key across the program, `Struct.field`. */
export function structFieldKey(
    structName: string,
    field: DataStructField,
): string {
    return `${structName}.${field.name}`;
}

/** How many alternatives the tag test of a field's ownership joins (`fieldTagsCpp`). */
function tagAlternatives(field: DataStructField): number {
    return field.ownForClassTags?.length ?? field.presentForTags?.length ?? 0;
}

/**
 * A field a record stored as another type cannot fill: one the target
 * requires (no `optional` storage, no default) that the source does not
 * store. The JavaScript object lacks it, so no copy can hold the record.
 */
export function lackedField(
    sourceFields: readonly DataStructField[],
    targetFields: readonly DataStructField[],
): DataStructField | undefined {
    return targetFields.find(
        (field) =>
            !field.defaultWhenMissing &&
            field.type.kind !== "optional" &&
            !sourceFields.some(
                (source) => source.sourceName === field.sourceName,
            ),
    );
}

/** The accessors an accessor-backed record field holds. */
export type StructFieldAccessor = "get" | "get-set";

/**
 * Whether a field is one of its object's own keys: `own` always (a required
 * property), `stored` while its storage holds a value (a `?` property, absent
 * when empty), `nullable` while it holds a value and unknown when empty (a
 * `?` property that also admits `null`, whose empty storage is either), and
 * `ambiguous` when type shapes sharing the struct disagree.
 */
export type OwnPropertyPresence = "own" | "stored" | "nullable" | "ambiguous";

/**
 * The run-time tests of a key whose storage or record tags decide whether it
 * is own: `ownCpp` passes while it is. `holdsValueCpp`, set where an own key
 * may still hold an empty slot (own by its record's tags alone, as a union arm
 * declaring `x: T | undefined` is), passes while the slot holds a value;
 * without it, an own key's slot holds its value. `emptySlot` is set where the
 * slot alone decides: `absent` when `ownCpp` is exactly its engagement, so
 * the slot carries the presence wherever its value goes, and `ambiguous` when
 * an empty slot may be null or absent and `ownCpp` refuses on it.
 */
export interface OwnPresence {
    readonly ownCpp: string;
    readonly holdsValueCpp?: string;
    readonly emptySlot?: "absent" | "ambiguous";
}

export function propertyIsReadOnly(property: ts.Symbol): boolean {
    return (property.declarations ?? []).some(
        (declaration) =>
            (ts.isPropertySignature(declaration) ||
                ts.isPropertyDeclaration(declaration) ||
                ts.isParameter(declaration)) &&
            declaration.modifiers?.some(
                (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
            ),
    );
}

interface DataStructDefinition {
    name: string;
    fields: DataStructField[];
    /** One struct for a class hierarchy: it stores which class each object is. */
    classTag?: true;
    /**
     * A hierarchy whose classes create their keys in orders no one layout
     * takes: each class tag's fields, in the order its instances create them.
     */
    classKeyOrders?: readonly (readonly string[])[];
    /**
     * A function object with properties (`(() => T) & { dispose(): void }`):
     * the record's own call, held beside its properties as `callMember`.
     */
    call?: DataType<"function">;
}

/** The member a callable record keeps its call in; it is not a property. */
export const callMember = "bbl_call";

/** The member a class hierarchy's shared struct keeps each object's class tag in. */
export const classTagMember = "bbl_class_tag";

/**
 * The member a struct of instance views keeps the instance a view stands
 * for in (`bbl::js::ViewedObject`); the runtime's `bbl::js::ViewedRecord`
 * requires it.
 */
const viewedMember = "bbl_viewed";

/**
 * One local class with a demanded runtime representation.
 *
 * `type` is the instantiated class type the demand named, so a generic
 * class's fields resolve through `Workspace<Part>` rather than through the
 * declaration's own `P`.
 */
interface ClassStructBinding {
    declaration: ts.ClassLikeDeclaration;
    type: ts.Type;
}

interface DataEnumDefinition {
    name: string;
    members: string[];
}

interface DataTableDefinition {
    name: string;
    dimensions: number[];
    values: string;
}

const numberType: DataType = { kind: "number" };
/** The kinds whose storage is a BigInt (js_bigint.hpp). */
const BIGINT_KINDS: readonly DataType["kind"][] = [
    "bigint",
    "i64array",
    "u64array",
];
/** The kinds whose storage is an Intl formatter (pal_locale.hpp). */
const LOCALE_KINDS: readonly DataType["kind"][] = [
    "collator",
    "number-format",
    "plural-rules",
    "list-format",
];
const booleanType: DataType = { kind: "boolean" };

/**
 * A member a sink stores, read out of the value of `of` where no
 * expression of its own names it (a spread's member): its checked type.
 */
export interface ConvertedMember {
    readonly type: ts.Type;
    readonly of: ts.Expression;
}

/**
 * A type the engine declares with no members (`interface NavigationPlugin {}`):
 * an object only the engine makes, which no program record is natively.
 */
export function isOpaqueEngineObject(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    return (
        declaredIn(type.symbol, "babylon") &&
        (type.symbol.flags & ts.SymbolFlags.Interface) !== 0 &&
        checker.getPropertiesOfType(type).length === 0 &&
        callSignatures(checker, type, "exact").length === 0 &&
        type.getConstructSignatures().length === 0 &&
        checker.getIndexInfosOfType(type).length === 0
    );
}

export function isPinnedType(type: ts.Type, names: readonly string[]): boolean {
    return [type.aliasSymbol, type.symbol].some(
        (symbol) =>
            symbol !== undefined &&
            names.includes(symbol.name) &&
            declaredIn(symbol, "babylon"),
    );
}

/**
 * The facts a pinned type proves of every value it types: only
 * `createRenderTask` returns the pin's `RenderTask`, so the type proves its
 * factory's `renderTask` fact, even for a name never assigned; a light
 * interface proves its kind. An intersection proves what a member proves
 * (`DirectionalLight & { _bumpLightVersion?: () => void }`).
 */
export function typeImpliedFacts(
    type: ts.Type,
): Pick<Value, "renderTask" | "lightKind"> | undefined {
    if (type.isIntersection()) {
        for (const member of type.types) {
            const facts = typeImpliedFacts(member);
            if (facts) return facts;
        }
        return undefined;
    }
    if (isPinnedType(type, ["RenderTask"])) return { renderTask: true };
    const lightKind = lightKinds.find((kind) =>
        isPinnedType(type, [lightKindFacts[kind].interfaceName]),
    );
    return lightKind ? { lightKind } : undefined;
}

/**
 * The pin's scene-graph shape: a node owns `children: SceneNode[]` and a
 * `worldMatrix`. SceneNode and every camera interface carry both.
 */
function isSceneGraphNode(type: ts.Type): boolean {
    return (
        type.getProperty("children") !== undefined &&
        type.getProperty("worldMatrix") !== undefined
    );
}

/** Library objects held as opaque data values: [symbol, declaring library, data type]. */
const LIBRARY_OBJECT_KINDS: readonly (readonly [
    string,
    "dom" | "default",
    DataType,
])[] = [
    ["Storage", "dom", { kind: "storage" }],
    ["File", "dom", { kind: "file" }],
    ["Blob", "dom", { kind: "blob" }],
    ["FileList", "dom", { kind: "file-list" }],
    ["Response", "dom", { kind: "http-response" }],
    ["Headers", "dom", { kind: "http-headers" }],
    ["CompressionStream", "dom", { kind: "byte-transform-stream" }],
    ["DecompressionStream", "dom", { kind: "byte-transform-stream" }],
    ["AbortController", "dom", { kind: "abort-controller" }],
    ["AbortSignal", "dom", { kind: "abort-signal" }],
    ["RequestInit", "dom", { kind: "request-init" }],
    ["URL", "dom", { kind: "url" }],
    ["ImageBitmap", "dom", { kind: "image-bitmap" }],
    [
        "OffscreenCanvasRenderingContext2D",
        "dom",
        { kind: "offscreen-canvas-2d" },
    ],
    ["DOMRect", "dom", { kind: "dom-rect" }],
    ["DOMRectReadOnly", "dom", { kind: "dom-rect" }],
    ["DOMMatrix", "dom", { kind: "dom-matrix" }],
    ["DOMMatrixReadOnly", "dom", { kind: "dom-matrix" }],
    ["DOMPoint", "dom", { kind: "dom-point" }],
    ["DOMPointReadOnly", "dom", { kind: "dom-point" }],
    ["IdleDeadline", "dom", { kind: "idle-deadline" }],
    ["URLSearchParams", "dom", { kind: "search-params" }],
    // A form entry list of strings is the same ordered name/value list.
    ["FormData", "dom", { kind: "search-params" }],
    ["Date", "default", { kind: "date" }],
    ["RegExp", "default", { kind: "regexp" }],
    ["DateTimeFormat", "default", { kind: "date-time-format" }],
    ["TextDecoder", "dom", { kind: "text-decoder" }],
    ["TextEncoder", "dom", { kind: "text-encoder" }],
    ["Collator", "default", { kind: "collator" }],
    ["NumberFormat", "default", { kind: "number-format" }],
    ["PluralRules", "default", { kind: "plural-rules" }],
    ["ListFormat", "default", { kind: "list-format" }],
    ["BigInt64Array", "default", { kind: "i64array" }],
    ["BigUint64Array", "default", { kind: "u64array" }],
    ...INDEXED_DB_OBJECTS.map(
        ([name, kind]) => [name, "dom", { kind }] as const,
    ),
];

/**
 * The DOM's byte stream interfaces over `Uint8Array` chunks: a stream, its
 * default reader, and either arm of a read's result (the result's storage is
 * one record whatever TypeScript has narrowed it to).
 */
const BYTE_STREAM_KINDS: ReadonlyMap<
    string,
    | "byte-stream"
    | "byte-stream-reader"
    | "byte-stream-controller"
    | "byte-read-result"
> = new Map([
    ["ReadableStream", "byte-stream"],
    ["ReadableStreamDefaultReader", "byte-stream-reader"],
    ["ReadableStreamDefaultController", "byte-stream-controller"],
    ["ReadableStreamReadValueResult", "byte-read-result"],
    ["ReadableStreamReadDoneResult", "byte-read-result"],
]);

/** Kinds whose storage `pal_fetch_response.hpp` declares. */
const RESPONSE_KINDS: readonly DataType["kind"][] = [
    "http-response",
    "http-headers",
    "byte-stream",
    "byte-stream-reader",
    "byte-stream-controller",
    "byte-read-result",
    "byte-transform-stream",
];

/** Header-only web platform storage, included where a program stores it. */
const WEB_PLATFORM_HEADERS: readonly (readonly [
    readonly DataType["kind"][],
    string,
    ((type: DataType) => boolean)?,
])[] = [
    [["abort-controller", "abort-signal"], "js_abort"],
    [["request-init"], "web_platform"],
    [["url"], "js_url"],
    [["image-bitmap"], "pal_image_bitmap"],
    [["offscreen-canvas-2d"], "pal_canvas"],
    [["idle-deadline"], "pal_idle_callbacks"],
    [["dom-matrix", "dom-point"], "js_dom_geometry"],
    [["uninhabited-object"], "pal_media_stream"],
    // A stored error or rejection listener spells the realm's error event.
    [
        ["platform-event"],
        "pal_application_errors",
        (type) =>
            type.kind === "platform-event" &&
            (type.event === "error" || type.event === "rejection"),
    ],
];

/** A default-library binary class `instanceof` decides: ArrayBuffer, DataView, a view or typed array. */
function binaryLibraryClass(type: ts.Type): boolean {
    const name = type.symbol?.name;
    return (
        (type.flags & ts.TypeFlags.Object) !== 0 &&
        name !== undefined &&
        declaredInDefaultLibrary(type.symbol) &&
        (BUFFER_VIEW_KINDS.has(name) ||
            TYPED_ARRAY_KINDS.has(name) ||
            name === "ArrayBufferView" ||
            name === "SharedArrayBuffer")
    );
}

/** The pin's `Mat4`: the reached native matrix producers own its F32 storage. */
function pinnedMatrix(type: ts.Type): boolean {
    return isPinnedType(type, ["Mat4"]);
}

/** A binary library class or a pinned matrix: a member stored as its binary storage. */
function binaryStorageMember(type: ts.Type): boolean {
    return binaryLibraryClass(type) || pinnedMatrix(type);
}

/** A typed array of numbers, or an array whose elements are numbers. */
function numericArrayMember(checker: ts.TypeChecker, type: ts.Type): boolean {
    if (
        declaredInDefaultLibrary(type.symbol) &&
        TYPED_ARRAY_KINDS.has(type.symbol.name)
    )
        return true;
    const shape = arrayShape(checker, type);
    return shape !== undefined && holdsOnly(shape.element, ["number"]);
}

/** Web Audio and media identities are recognized from the DOM declarations. */
export function domAudioHandleKind(type: ts.Type): HandleKind | undefined {
    if (!type.symbol || !declaredInDomLibrary(type.symbol)) return undefined;
    switch (type.symbol.name) {
        case "MediaStream":
            return "media-stream";
        case "MediaStreamTrack":
            return "media-stream-track";
        case "AudioParam":
            return "audio-param";
        case "AudioBuffer":
            return "audio-buffer";
        case "AudioContext":
        case "BaseAudioContext":
        case "OfflineAudioContext":
            return "audio-context";
        case "AudioNode":
            return "audio-node";
        case "HTMLAudioElement":
            return "audio-element";
    }
    return inheritsFrom(type, (base) => libraryName(base) === "AudioNode")
        ? "audio-node"
        : undefined;
}

export function platformHandleKind(
    type: ts.Type,
):
    | "gamepad"
    | "gamepad-button"
    | "touch"
    | "gpu-device"
    | "gpu-texture"
    | "gpu-texture-view"
    | "gpu-sampler"
    | "custom-event"
    | "dom-event"
    | undefined {
    if (declaredIn(type.symbol, "dom", "webgpu")) {
        if (libraryName(type) === "GPUDevice") return "gpu-device";
        if (libraryName(type) === "GPUTexture") return "gpu-texture";
        if (libraryName(type) === "GPUTextureView") return "gpu-texture-view";
        if (libraryName(type) === "GPUSampler") return "gpu-sampler";
    }
    if (!type.symbol || !declaredInDomLibrary(type.symbol)) return undefined;
    if (libraryName(type) === "Gamepad") return "gamepad";
    if (libraryName(type) === "GamepadButton") return "gamepad-button";
    if (libraryName(type) === "Touch") return "touch";
    if (libraryName(type) === "CustomEvent") return "custom-event";
    if (["PointerEvent", "WheelEvent", "InputEvent"].includes(type.symbol.name))
        return "dom-event";
    return undefined;
}

/** Whether a type is the DOM's TouchList, a TouchEvent's read-only list of Touch values. */
export function isTouchListType(type: ts.Type): boolean {
    return libraryName(type) === "TouchList";
}

/** A TouchList's storage: a snapshot vector (`bbl::dom_touch_list`). */
export function touchListDataType(): DataType {
    return { kind: "vector", element: { kind: "handle", handle: "touch" } };
}

/** Whether a DOM event interface extends MouseEvent: a pointer or a wheel event is a mouse event. */
export function extendsMouseEvent(name: string | undefined): boolean {
    return name === "PointerEvent" || name === "WheelEvent";
}

export function platformEventKind(
    symbol: ts.Symbol | undefined,
): DataType<"platform-event">["event"] | undefined {
    if (!symbol || !declaredInDomLibrary(symbol)) return undefined;
    // Extended events and DataTransfer view the checked dispatch payload.
    if (
        [
            "Event",
            "TransitionEvent",
            "TouchEvent",
            "DragEvent",
            "DataTransfer",
            "StorageEvent",
        ].includes(symbol.name)
    )
        return "event";
    if (libraryName(symbol) === "MouseEvent") return "mouse";
    if (libraryName(symbol) === "KeyboardEvent") return "keyboard";
    if (libraryName(symbol) === "ErrorEvent") return "error";
    if (libraryName(symbol) === "PromiseRejectionEvent") return "rejection";
    return undefined;
}

/** Preserve event provenance through inheritance and complete mapped views. */
function isDomEventType(
    checker: ts.TypeChecker,
    type: ts.Type,
    candidate = type,
    seen = new Set<ts.Type>(),
): boolean {
    if (seen.has(candidate)) return false;
    seen.add(candidate);
    return inheritsFrom(
        candidate,
        (inherited) =>
            (libraryName(inherited) === "Event" &&
                checker.isTypeAssignableTo(type, inherited)) ||
            (inherited.aliasTypeArguments ?? []).some((argument) =>
                isDomEventType(checker, type, argument, seen),
            ),
    );
}

/**
 * Whether a type is, or includes, the DOM's EventTarget: a platform object
 * the engine holds, never a plain record (`EventTarget & { ... }` included).
 */
function isDomEventTargetType(type: ts.Type): boolean {
    return inheritsFrom(
        type,
        (inherited) =>
            libraryName(inherited) === "EventTarget" &&
            declaredInDomLibrary(inherited.symbol),
    );
}

/** Whether a DOM interface is an element's: `Element` or an HTML or SVG element interface. */
export function isDomElementType(symbol: ts.Symbol): boolean {
    return (
        declaredInDomLibrary(symbol) &&
        (libraryName(symbol) === "Element" ||
            /^(?:HTML|SVG)[A-Za-z0-9]*Element$/.test(symbol.name))
    );
}

/** Text nodes share retained node handles, but are never element interfaces. */
function isDomTextType(symbol: ts.Symbol): boolean {
    return libraryName(symbol) === "Text";
}

/**
 * The DOM interfaces a retained UI element handle carries: an element, a
 * text node, and a canvas's 2D context, which is its canvas's handle.
 */
export function isUiElementHandleType(symbol: ts.Symbol): boolean {
    return (
        isDomElementType(symbol) ||
        isDomTextType(symbol) ||
        (declaredInDomLibrary(symbol) &&
            libraryName(symbol) === "CanvasRenderingContext2D")
    );
}

/** Whether a compiled value is a data struct. */
export function isDataStruct(value: {
    kind: string;
    dataType?: DataType;
}): boolean {
    return value.kind === "data" && value.dataType?.kind === "struct";
}

/**
 * Whether a compiled value is a plain-data numeric tuple of `arity`.
 *
 * The data model gives an annotated `[number, number, number]` a
 * `bbl::js::Tuple<3>` rather than the compile-time tuple an in-place literal
 * produces, so every reader of a tuple-valued option has to recognise both.
 */
export function isDataTuple(
    value: { kind: string; dataType?: DataType },
    arity: number,
): boolean {
    return (
        value.kind === "data" &&
        ((value.dataType?.kind === "tuple" && value.dataType.arity === arity) ||
            (value.dataType?.kind === "table" &&
                value.dataType.dimensions.length === 1 &&
                value.dataType.dimensions[0] === arity))
    );
}

/**
 * Whether a native function parameter must alias its caller's JavaScript
 * object rather than copy its native representation.
 *
 * Primitive values, strings, optional primitive values, non-owning spans,
 * reference-backed structs, and tables already preserve their source
 * semantics by value. Mutable containers and value-backed structs do not.
 */
export function passesByReference(
    dataTypes: DataTypeRegistry,
    dataType: DataType,
): boolean {
    return (
        (dataType.kind === "struct" &&
            !dataTypes.isReferenceStruct(dataType.name)) ||
        passesByReferenceKind(dataType)
    );
}

/**
 * The `arity` components of a native tuple expression, as float expressions.
 *
 * `base` is indexed once per component, so a caller whose expression is not
 * free to repeat -- a call, or anything else with an effect -- binds it to a
 * local first and passes the local.
 */
export function tupleComponents(
    base: string,
    arity: number,
    precision: "float" | "double",
): string[] {
    return Array.from({ length: arity }, (_unused, index) =>
        precision === "float"
            ? `static_cast<float>(${base}[${index}])`
            : `${base}[${index}]`,
    );
}

/** Record types a shared layout can redirect: object types and their intersections. */
const RECORD_TYPE_FLAGS = ts.TypeFlags.Object | ts.TypeFlags.Intersection;

/** Stored callback fields and collection entries preserve function identity. */
function markIdentityFunctions(dataType: DataType): DataType {
    switch (dataType.kind) {
        case "product":
            return {
                kind: "product",
                elements: dataType.elements.map(markIdentityFunctions),
            };
        case "union":
            return {
                kind: "union",
                members: dataType.members.map(markIdentityFunctions),
            };
        case "function":
            return { ...dataType, identity: true };
        case "optional":
            return {
                ...dataType,
                inner: markIdentityFunctions(dataType.inner),
            };
        default:
            return dataType;
    }
}

function sanitizeIdentifier(name: string): string {
    return cppIdentifier(name);
}

/** A storage as the value it holds, whichever absent value tells apart. */
function withoutAbsenceTag(type: DataType | undefined): DataType | undefined {
    return type?.kind === "tagged" ? type.inner : type;
}

/**
 * A `?` property's presence: its storage is empty exactly when the property
 * is absent, unless the storage also holds a `null` the property admits.
 * Dynamic storage keeps `undefined` apart from `null`.
 */
function storedPresence(
    type: DataType,
    admitsNull: boolean,
): OwnPropertyPresence {
    // Tagged storage is undefined exactly when the property holds nothing.
    if (type.kind === "json" || type.kind === "tagged") return "stored";
    if (
        type.kind !== "optional" &&
        type.kind !== "struct" &&
        type.kind !== "function"
    )
        return "ambiguous";
    return admitsNull ? "nullable" : "stored";
}

/**
 * A slot holding a record, function, handle or other shared storage: its
 * records keep an own undefined apart from a missing key in proxy storage.
 */
function holdsReferencePayload(type: DataType): boolean {
    let payload = type;
    while (payload.kind === "optional" || payload.kind === "tagged")
        payload = payload.inner;
    return (
        payload.kind === "struct" ||
        payload.kind === "function" ||
        payload.kind === "handle" ||
        isOpaqueReference(payload) ||
        sharesStorageKind(payload)
    );
}

/** Storage whose empty slot reads `undefined`, whether its key is own or missing. */
function emptySlotReadsUndefined(type: DataType): boolean {
    return (
        type.kind === "json" ||
        type.kind === "tagged" ||
        (type.kind === "optional" &&
            ["number", "string", "boolean", "enum"].includes(type.inner.kind))
    );
}

/** The absent values a field's property types admit. */
function valueAbsence(types: readonly ts.Type[]): AbsentValueKind | undefined {
    const absent = types.map(nullability);
    return absentValueKind({
        null: absent.some((each) => each.null),
        undefined: absent.some((each) => each.undefined),
    });
}

/**
 * One field's own-key facts, as one type shape gives them and as its struct
 * holds them merged over every shape it stands for: whether the field is an
 * own key, whether it is within the union arms declaring it when its
 * record's tags decide that (`armPresence`), and what its empty slot holds.
 */
interface FieldPresence {
    readonly presence?: OwnPropertyPresence;
    readonly armPresence?: OwnPropertyPresence;
    /** What an empty native slot of the field holds as a JavaScript value. */
    readonly absence?: AbsentValueKind;
}

function fieldPresence(
    presence: OwnPropertyPresence | undefined,
    absence: AbsentValueKind | undefined,
    armPresence?: OwnPropertyPresence,
): FieldPresence {
    return {
        ...(presence ? { presence } : {}),
        ...(armPresence ? { armPresence } : {}),
        ...(absence ? { absence } : {}),
    };
}

/**
 * Whether a field's slot holds whether its record owns the property
 * (`has_own()`): a receiver-aware slot, or a `?` property's accessor slot,
 * empty where the record lacks it.
 */
export function slotHoldsOwnPresence(field: DataStructField): boolean {
    return (
        field.accessorReceiver !== undefined ||
        (field.accessor !== undefined && field.optionalProperty === true)
    );
}

/** The storage a field holds its values in: its present type, literal tags as strings. */
function fieldStorage(type: DataType): DataType {
    return type.kind === "optional"
        ? fieldStorage(type.inner)
        : type.kind === "enum"
          ? { kind: "string" }
          : type;
}

/** Whether storage is an array or a map, which a document can hold as one. */
function isContainerStorage(type: DataType): boolean {
    return (
        type.kind === "vector" || type.kind === "span" || type.kind === "map"
    );
}

/**
 * The side storing a field as an array, a map or a record documents hold
 * boxed (`boxed`: a class instance) where the other side holds it as a
 * document: JavaScript holds one object under both, which a native copy
 * splits.
 */
function typedSideOfDocument(
    held: DataType,
    stored: DataType,
    boxed: (type: DataType) => boolean,
): "held" | "stored" | undefined {
    const from = fieldStorage(held),
        to = fieldStorage(stored);
    return from.kind === "json" && storesTyped(to, boxed)
        ? "stored"
        : to.kind === "json" && storesTyped(from, boxed)
          ? "held"
          : undefined;
}

/** Whether a field's storage holds its value typed beside a document: an array, a map or a boxed instance. */
function storesTyped(
    type: DataType,
    boxed: (type: DataType) => boolean,
): boolean {
    const storage = fieldStorage(type);
    return isContainerStorage(storage) || boxed(storage);
}

/** Whether field storage holds records, directly or in an array. */
function holdsRecordStorage(type: DataType): boolean {
    return (
        type.kind === "struct" ||
        ((type.kind === "vector" || type.kind === "span") &&
            holdsRecordStorage(fieldStorage(type.element)))
    );
}

/** One fact two shapes give: shapes that disagree leave `conflict`. */
function mergedFact<T>(
    previous: T | undefined,
    next: T | undefined,
    conflict: T,
): T | undefined {
    return previous === undefined || next === undefined || previous === next
        ? (next ?? previous)
        : conflict;
}

/** A synthesized undefined-only spread slot is missing, rather than an own undefined key. */
export function isAbsentSpreadProperty(
    properties: readonly ts.Symbol[],
    types: readonly ts.Type[],
    index: number,
): boolean {
    const property = properties[index]!;
    const declarations = property.declarations;
    return (
        (property.flags & ts.SymbolFlags.Optional) !== 0 &&
        presentMembers(types[index]!).length === 0 &&
        valueAbsence([types[index]!]) === "undefined" &&
        declarations !== undefined &&
        declarations.length > 0 &&
        declarations.every(
            (declaration) =>
                (ts.isPropertyAssignment(declaration) ||
                    ts.isShorthandPropertyAssignment(declaration)) &&
                properties.some(
                    (other, otherIndex) =>
                        (other.flags & ts.SymbolFlags.Optional) === 0 &&
                        valueAbsence([types[otherIndex]!]) === undefined &&
                        other.declarations?.includes(declaration),
                ),
        )
    );
}

/** The accessors and type assertions `registerRecordFacts` reads, in source order. */
type RecordFactNode =
    | ts.GetAccessorDeclaration
    | ts.SetAccessorDeclaration
    | ts.AsExpression
    | ts.TypeAssertion;

/** A program's record fact sources. */
const recordFactSources = sourceFilesWalk((node): RecordFactNode | undefined =>
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    isTypeAssertion(node)
        ? node
        : undefined,
);

/** One field from a property every member of a union declares. */
function unionPresence(
    properties: readonly ts.Symbol[],
    types: readonly ts.Type[],
    mapped: DataType,
): OwnPropertyPresence {
    const optional = properties.map(
        (property) => (property.flags & ts.SymbolFlags.Optional) !== 0,
    );
    if (optional.every((flag) => !flag)) return "own";
    // A required property no empty value holds fills its slot, and an
    // optional one holding undefined is absent: the slot alone says whether
    // the key is own. An optional undefined-only property keeps its own
    // presence, which no slot of the required one's storage holds.
    if (
        optional.some((flag) => !flag) &&
        !optional.every((flag, index) =>
            flag
                ? presentMembers(types[index]!).length > 0 ||
                  isAbsentSpreadProperty(properties, types, index)
                : valueAbsence([types[index]!]) === undefined,
        )
    )
        return "ambiguous";
    return storedPresence(
        mapped,
        types.some((type) => nullability(type).null),
    );
}

/** Whether a constructor statement is `this.name = value`. */
function assignsThisName(statement: ts.Statement): boolean {
    if (
        !ts.isExpressionStatement(statement) ||
        !ts.isBinaryExpression(statement.expression) ||
        statement.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    )
        return false;
    const assigned = statement.expression.left;
    return (
        ts.isPropertyAccessExpression(assigned) &&
        assigned.expression.kind === ts.SyntaxKind.ThisKeyword &&
        assigned.name.text === "name"
    );
}

/**
 * Whether a struct field is a property of the object, which a document
 * view of it lists and reads: a private name's slot (`#x`) is none.
 */
function isPropertyField(field: DataStructField): boolean {
    return !(field.declarations ?? []).some((declaration) => {
        const name = ts.getNameOfDeclaration(declaration);
        return name !== undefined && ts.isPrivateIdentifier(name);
    });
}

/** `items` in the order `order` gives their keys, the others after them as they were. */
function inKeyOrder<T>(
    items: readonly T[],
    key: (item: T) => string,
    order: readonly string[],
): T[] {
    const positions = new Map(order.map((name, index) => [name, index]));
    const at = (item: T): number => positions.get(key(item)) ?? positions.size;
    return [...items].sort((left, right) => at(left) - at(right));
}

/**
 * The C++ spelling of a class field. A private name's sigil is not an
 * identifier character, and the prefix keeps `#x` apart from a public `_x`
 * on the same class; readers find fields by their source name, so this is
 * the one place the spelling matters.
 */
function structFieldName(name: ts.MemberName): string {
    return ts.isPrivateIdentifier(name)
        ? `private_${name.text.slice(1)}`
        : name.text;
}

/** Whether an erased field's settled handle storage holds a use of `storage`. */
function erasedFieldHolds(known: DataType, storage: DataType): boolean {
    return (
        dataTypesEqual(known, storage) ||
        (known.kind === "optional" && dataTypesEqual(known.inner, storage))
    );
}

/**
 * @unjournaled Pure functions of the checked source: the keys a `const`
 * Map's or Set's lookups take, or none when it is used any other way.
 */
const erasedCollectionKeys = new WeakMap<ts.Symbol, readonly ts.Expression[]>();

type ErasedCollectionKind = "Map" | "Set";

/** The methods whose first argument is a key the collection looks up. */
const ERASED_COLLECTION_LOOKUPS: Readonly<
    Record<ErasedCollectionKind, readonly string[]>
> = {
    Map: ["get", "set", "has", "delete"],
    Set: ["add", "has", "delete"],
};

/**
 * An array's storage: a vector where it is mutable, or of booleans (deque
 * storage keeps real boolean references, which contiguous spans cannot); a
 * span for a readonly view of other elements.
 */
function arrayLayout(
    mutable: boolean,
    element: DataType,
): DataType<"vector" | "span"> {
    return mutable || element.kind === "boolean"
        ? { kind: "vector", element }
        : { kind: "span", element };
}

/** A `Map` or `Set` whose keys are typed `unknown` or `object`. */
function erasedCollectionKind(
    checker: ts.TypeChecker,
    type: ts.Type,
): ErasedCollectionKind | undefined {
    const name = libraryName(type);
    if (name !== "Map" && name !== "Set") return undefined;
    const [key] = checker.getTypeArguments(type as ts.TypeReference);
    return key &&
        ((key.flags & ts.TypeFlags.Unknown) !== 0 || holdsObjectKeyword(key))
        ? name
        : undefined;
}

/**
 * The optionality a mapped type gives every property it maps: `+` adds it
 * (`?`, `+?`), `-` removes it (`-?`); none keeps each property's own.
 */
type MappedOptionality = "+" | "-" | undefined;

/**
 * A property a struct stores, with the optionality its record type gives
 * it: its declaration's, or the one a mapped type over a substituted record
 * applies (`keyedSelection`), as the checker gives a concrete one's
 * properties. Mutability is the declaration's (`propertyIsReadOnly`), as it
 * is for a concrete mapped type's properties, which share it.
 */
interface StructProperty {
    readonly symbol: ts.Symbol;
    /** The last mapped type's over it, none for the declaration's own. */
    readonly optionality: MappedOptionality;
}

/** A struct property of one of the shapes a struct's layout holds. */
interface OwnedStructProperty extends StructProperty {
    readonly owner: ts.Type;
    /** An instantiation's own property: the type arguments it is declared under. */
    readonly substitution?: ReadonlyMap<ts.Symbol, ts.Type>;
}

function declaredStructProperty(symbol: ts.Symbol): StructProperty {
    return { symbol, optionality: undefined };
}

function structPropertyOptional({
    symbol,
    optionality,
}: StructProperty): boolean {
    return optionality === undefined
        ? (symbol.flags & ts.SymbolFlags.Optional) !== 0
        : optionality === "+";
}

/**
 * The record a mapped type selects properties of, the keys it selects them
 * by, and the optionality it gives them, as its alias's arguments: an
 * alias of the shape of `Pick` (`{ [P in K]: T[P] }`, renaming no key),
 * whose constraint and template name its own parameters, keeps the keys --
 * every key of the record for the constraint `keyof T` (`Partial<T>`,
 * `Required<T>`, `Readonly<T>`); `Omit<T, K>`, `Pick` over the keys `K`
 * leaves, keeps the others.
 */
interface KeyedSelection {
    readonly record: ts.Type;
    /** Undefined for every key of the record. */
    readonly keys: ts.Type | undefined;
    readonly kept: boolean;
    readonly optionality: MappedOptionality;
}

function keyedSelection(type: ts.Type): KeyedSelection | undefined {
    const parameters = type.aliasTypeArguments ?? [];
    if (libraryName(type.aliasSymbol) === "Omit") {
        const [record, keys] = parameters;
        return record && keys
            ? {
                  record,
                  keys,
                  kept: false,
                  optionality: undefined,
              }
            : undefined;
    }
    const alias = type.aliasSymbol?.declarations?.find(
        ts.isTypeAliasDeclaration,
    );
    const mapped = alias?.type;
    if (!alias || !mapped || !ts.isMappedTypeNode(mapped) || mapped.nameType)
        return undefined;
    // The index of the alias parameter a type node names: a bare reference
    // to one of the alias's parameters.
    const parameterIndex = (node: ts.TypeNode | undefined): number => {
        const name =
            node &&
            ts.isTypeReferenceNode(node) &&
            !node.typeArguments &&
            ts.isIdentifier(node.typeName)
                ? node.typeName.text
                : undefined;
        return (
            alias.typeParameters?.findIndex(
                (parameter) => parameter.name.text === name,
            ) ?? -1
        );
    };
    const argument = (index: number): ts.Type | undefined =>
        index < 0 ? undefined : parameters[index];
    const template = mapped.type;
    const recordIndex =
        template &&
        ts.isIndexedAccessTypeNode(template) &&
        ts.isTypeReferenceNode(template.indexType) &&
        ts.isIdentifier(template.indexType.typeName) &&
        template.indexType.typeName.text === mapped.typeParameter.name.text
            ? parameterIndex(template.objectType)
            : -1;
    const record = argument(recordIndex);
    const constraint = mapped.typeParameter.constraint;
    const everyKey =
        constraint !== undefined &&
        ts.isTypeOperatorNode(constraint) &&
        constraint.operator === ts.SyntaxKind.KeyOfKeyword &&
        parameterIndex(constraint.type) === recordIndex;
    const keys = everyKey ? undefined : argument(parameterIndex(constraint));
    return record && (everyKey || keys)
        ? {
              record,
              keys,
              kept: true,
              optionality:
                  mapped.questionToken === undefined
                      ? undefined
                      : mapped.questionToken.kind === ts.SyntaxKind.MinusToken
                        ? "-"
                        : "+",
          }
        : undefined;
}

/**
 * The object a record type's values already are, which stores them: a
 * native owner's carrier, or the shared instance of a class.
 */
type ObjectView = { readonly site: RecordStorageSite } & (
    | { readonly storage: DataType }
    | { readonly instance: ts.ClassLikeDeclaration }
);

/**
 * The one view holding the objects of views `held` and `next`: one class's
 * instances, or native owners one storage holds (`joinedNativeStorage`).
 */
function joinedObjectView(
    held: ObjectView,
    next: ObjectView,
): ObjectView | undefined {
    if ("instance" in held)
        return "instance" in next && held.instance === next.instance
            ? held
            : undefined;
    if (!("storage" in next)) return undefined;
    const storage = joinedNativeStorage(held.storage, next.storage);
    return (
        storage && {
            storage,
            site: dataTypesEqual(storage, held.storage) ? held.site : next.site,
        }
    );
}

/**
 * The refusal of a record type demanded as two views, or as a view and a
 * document or dictionary: it names each storage and where it was demanded.
 */
function conflictingRecordViews(sites: readonly RecordStorageSite[]): string {
    return `A structural record has conflicting native object storage demands. ${sites
        .map((site) => `'${site.storage}' at '${nodeSite(site.node)}'`)
        .join(" and ")}.`;
}

/**
 * Maps checker types onto native data types and owns the generated struct,
 * enum, and static-table definitions emitted ahead of `main`.
 */
export class DataTypeRegistry {
    private readonly structsByKey = new EmissionMap<
        string,
        DataStructDefinition
    >();
    private readonly structsByName = new EmissionMap<
        string,
        DataStructDefinition
    >();
    private readonly structNames = new EmissionSet<string>();
    private readonly enumsByKey = new EmissionMap<string, DataEnumDefinition>();
    private readonly enumsByName = new EmissionMap<
        string,
        DataEnumDefinition
    >();
    private readonly enumNames = new EmissionSet<string>();
    /** String-union enums that actually receive a runtime string value. */
    private readonly runtimeEnumParsers = new EmissionSet<string>();
    private readonly runtimeEnumSerializers = new EmissionSet<string>();
    /** Named data types that reached emitted C++ rather than a type probe. */
    private readonly emittedNamedTypes = new EmissionSet<string>();
    @journaled private accessor emittedJsonType = false;
    @journaled private accessor emittedFileType = false;
    @journaled private accessor emittedWindowType = false;
    @journaled private accessor emittedWorkerType = false;
    @journaled private accessor emittedResponseType = false;
    /** The web platform headers whose storage was rendered (`webPlatformHeaders`). */
    @journaled
    private accessor emittedWebPlatformHeaders: readonly string[] = [];
    @journaled private accessor emittedBigIntType = false;
    @journaled private accessor emittedSymbolType = false;
    @journaled private accessor emittedLocaleType = false;
    private readonly tables = new EmissionMap<ts.Node, DataTableDefinition>();
    private readonly tableNames = new EmissionSet<string>();
    /**
     * One-dimensional constant arrays, materialized so a runtime index
     * can reach them. The numeric tables above are doubles all the way
     * down and may nest; these are flat and hold any scalar element.
     */
    private readonly tagTables = new EmissionMap<
        ts.Node,
        {
            name: string;
            elementCppType: string;
            elements: string[];
            source: string;
            allocates: boolean;
        }
    >();
    /** @unjournaled Scoped recursion stack; each insertion is removed in finally. */
    private readonly structNamesInProgress = new Map<
        ts.Symbol | ts.Type | string,
        string
    >();
    private readonly structTypesByIdentity = new EmissionMap<
        ts.Symbol | ts.Type | string,
        DataType & { kind: "struct" }
    >();
    private readonly referenceStructNames = new EmissionSet<string>();
    private readonly substitutedStructIdentities = new EmissionMap<
        ts.Type,
        readonly { frames: GenericFunctionDemand["frames"]; key: string }[]
    >();
    @journaled private accessor nextSubstitutedStructIdentity = 0;
    private readonly genericFunctions = new EmissionMap<
        string,
        {
            family: string;
            signature: ts.Signature;
            declaration: ts.SignatureDeclaration;
            fields: GenericFunctionField[];
        }
    >();
    private readonly genericFunctionNames = new EmissionMap<string, string>();
    @journaled private accessor genericFunctionAncestors: readonly string[] =
        [];
    private readonly nativeRecordSources = new EmissionMap<
        string,
        NativeRecordStorageDemand
    >();
    /**
     * Local classes that reached a native data position, by the struct name
     * standing for them. The declaration is how a method call on a value read
     * back out of a container recovers what to inline.
     */
    private readonly classStructDeclarations = new EmissionMap<
        string,
        ClassStructBinding
    >();
    private readonly classStructNames = new EmissionMap<
        ts.Symbol | ts.Type | string,
        string
    >();
    /**
     * Whether the current mapping is inside a stored position.
     *
     * A local class is a compile-time record until something demands a value
     * of it in native data -- an array element, a map key or value, a set
     * member, a stored field, a callback parameter or result. Without that
     * demand a class maps to nothing and stays a record.
     */
    @journaled private accessor classDemanded = false;
    /**
     * What the class's type parameters stand for while one of its bodies is
     * being inlined. Empty outside a generic receiver.
     */
    @journaled private accessor activeTypeArguments:
        ReadonlyMap<ts.Symbol, ts.Type> | undefined;
    /**
     * What generic functions' type parameters stand for while their bodies
     * are inlined, innermost call last. A frame's binding may itself name an
     * enclosing frame's parameter (`g<U>` called on `f<T>`'s `T`), which the
     * lookup follows outward.
     */
    private readonly callTypeArguments: ReadonlyMap<ts.Symbol, ts.Type>[] =
        emissionArray([]);
    /** Every substitution in force as one struct-identity key, spelled when they change. */
    @journaled private accessor activeTypeArgumentKey = "";
    @journaled private accessor anonymousStructIndex = 0;
    @journaled private accessor anonymousEnumIndex = 0;
    /**
     * The structs `JSON.stringify` actually reaches, in the order the walk
     * found them. Nothing else emits a codec: a scene that serializes one
     * record does not carry a writer for every other record it declares.
     */
    private readonly jsonSerializedStructs = new EmissionMap<string, ts.Node>();
    private readonly jsonBoxedStructs = new EmissionMap<string, ts.Node>();
    /** Boxed authored Error structs whose instances own `name` (`ownsErrorName`). */
    private readonly ownErrorNames = new EmissionSet<string>();
    /** Each field's own-key facts by `<struct>.<property>`, merged over every type shape the struct stands for. */
    private readonly fieldPresences = new EmissionMap<string, FieldPresence>();
    /** Lowered reads of a field's presence, checked again once every shape is known. */
    private readonly presenceReads = new EmissionMap<
        string,
        {
            structName: string;
            field: DataStructField;
            /** The read tested the record's tags. */
            arms: boolean;
            node: ts.Node;
        }
    >();
    /** Structs a scalar field of which was written an own undefined before any of their presence was read. */
    private readonly ownUndefinedWrites = new EmissionMap<
        string,
        { field: DataStructField; node: ts.Node }
    >();
    /** Structs some field presence of which was read. */
    private readonly presenceReadStructs = new EmissionSet<string>();
    private readonly jsonBoxedEnums = new EmissionSet<string>();
    private readonly jsonSerializedEnums = new EmissionSet<string>();
    /**
     * Closed `Record<Union, V>` values `JSON.stringify` reaches, by type
     * key: each is written by its own helper, keys in the union's order.
     */
    private readonly jsonEnumMaps = new EmissionMap<
        string,
        { name: string; type: DataType<"enummap"> }
    >();

    /** The writer of an enummap type `JSON.stringify` reaches, registered once. */
    public jsonEnumMapWriter(type: DataType<"enummap">): string {
        const key = dataTypeKey(type);
        const known = this.jsonEnumMaps.get(key);
        if (known) return known.name;
        const name = `json_write_${type.enumName}_map_${this.jsonEnumMaps.size}`;
        this.jsonEnumMaps.set(key, { name, type });
        return name;
    }

    /**
     * The first creation, per closed `Record` union, whose own keys
     * JavaScript orders apart from the union's order -- the order its
     * slots are laid out and written in.
     */
    private readonly enumMapKeyOrders = new EmissionMap<string, ts.Node>();

    /** Observes a closed Record created with `keys`, in creation order. */
    public observeEnumMapKeys(
        type: DataType<"enummap">,
        keys: readonly string[],
        node: ts.Node,
    ): void {
        if (this.enumMapKeyOrders.has(type.enumName)) return;
        const members = this.enumMembers(type.enumName);
        const own = ownKeyOrder(keys);
        if (
            own.length !== members.length ||
            own.some((key, index) => key !== members[index])
        )
            this.enumMapKeyOrders.set(type.enumName, node);
    }

    /** The statement writing `cpp` of `type` as JSON through `writer`. */
    public jsonWriteCpp(type: DataType, cpp: string): string {
        // EnumMap's native array does not carry the closed Record's key schema.
        // Preserve its generated writer through nullable storage as well.
        if (type.kind === "optional" && type.inner.kind === "enummap")
            return `{ const auto& json_optional = ${cpp}; if (json_optional.has_value()) { ${this.jsonWriteCpp(type.inner, "*json_optional")} } else { writer.null_value(); } }`;
        return type.kind === "enummap"
            ? `bblscene::${this.jsonEnumMapWriter(type)}(writer, ${cpp});`
            : `json_write(writer, ${cpp});`;
    }
    private readonly partialRecords = new EmissionSet<
        ts.Symbol | ts.Type | string
    >();
    /** The required properties asserted literals lack, by record identity. */
    private readonly lackedProperties = new EmissionMap<
        ts.Symbol | ts.Type | string,
        ReadonlySet<string>
    >();
    private readonly absentProperties = new AbsentRecordProperties(
        (node, message) => this.fail(node, message),
        (target, sources, property, node) =>
            this.retainConvertedRecordProperty(target, sources, property, node),
    );
    /** The own-key orders native records are created and enumerated in. */
    public readonly keyOrders = new RecordKeyOrders();

    /**
     * An enumerated struct lays its fields out in the one order its records
     * create their keys in; records creating them in different orders keep
     * each its own as documents, and refuse where no document holds them.
     * One replay settles every struct the program needs settled.
     */
    /**
     * Notes a write of `key` (undefined: one only the run time names) on a
     * record of struct `name` that no creation places
     * (`writePlacedOnDeclaration`): a class instance's keys are its
     * class's; any other record may be given the key in the run time's
     * order (`RecordKeyOrders.noteUnplacedWrite`).
     */
    public noteUnplacedKeyWrite(name: string, key: string | undefined): void {
        if (!this.isClassStruct(name))
            this.keyOrders.noteUnplacedWrite(name, key);
    }

    private checkRecordKeyOrders(): void {
        const reordered: RecordKeyOrderRequired[] = [];
        const documents: NativeRecordStorageRequired[] = [];
        this.keyOrders.check(
            (name) =>
                this.structsByName
                    .get(name)
                    ?.fields.filter(
                        (field) =>
                            isPropertyField(field) &&
                            !isSymbolPropertyKey(field.sourceName),
                    )
                    .map((field) => ({
                        key: field.sourceName,
                        maybe:
                            field.optionalProperty === true ||
                            this.presenceByTags(name, field),
                    })),
            (name, orders, node) => {
                // A class instance creates its keys as its constructor runs.
                if (this.isClassStruct(name)) return;
                const source = this.nativeRecordSources.get(name);
                const record =
                    source && recordIdentity(this.checker, source.type);
                if (
                    orders &&
                    record &&
                    !this.storage.demandedKeyOrders(record, orders)
                ) {
                    reordered.push(new RecordKeyOrderRequired(record, orders));
                    return;
                }
                const document =
                    orders ||
                    (source &&
                        this.documentRecords.has(
                            this.structIdentity(source.type),
                        ))
                        ? undefined
                        : this.documentRecordDemand(name);
                if (document) {
                    documents.push(new NativeRecordStorageRequired(document));
                    return;
                }
                this.fail(
                    node,
                    orders
                        ? `'${name}' records create their keys in one order its layout does not take; enumerating them would list them in another.`
                        : `'${name}' records create their own keys in different orders; enumerating them requires each record's own order, which no document holds for these records.`,
                );
            },
        );
        const [document, ...otherDocuments] = documents;
        if (document) throw document.joinedWith(otherDocuments);
        const [order, ...otherOrders] = reordered;
        if (order) throw order.joinedWith(otherOrders);
    }

    /**
     * A write of a property struct `target`'s record type declares, through
     * a record of struct `source`, whose layout lacks it (a parameter of the
     * wider type bound to a narrower record): JavaScript adds the property
     * to that one object, so the two record types, the `owner` expression's
     * under the instantiation in force, join one layout.
     */
    public joinWrittenRecordProperty(
        source: string,
        target: string,
        owner: ts.Expression,
    ): void {
        const from = this.nativeRecordSources.get(source);
        if (!from) return;
        const record = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(owner),
        );
        const join = this.recordJoin(
            from,
            from.type,
            source,
            this.recordDemand(record, owner),
            record,
            target,
            "value",
        );
        if (
            join &&
            (join.sourceInstantiation || join.targetInstantiation
                ? this.structLayoutsCompatible(
                      this.structFields(source, owner, "accessors"),
                      this.structFields(target, owner, "accessors"),
                  )
                : layoutsCompatible(this.checker, from.type, record))
        )
            this.requireJoin({ ...from, node: owner, joins: [join] });
    }

    /**
     * The join storing records of `source` (struct `sourceName`) as
     * `target` (struct `targetName`) asks for, each generic endpoint under
     * its own instantiation in force. Undefined where an endpoint cannot
     * join a record component -- it is not one type under every
     * instantiation (`joinableRecord`) and names no instantiation in force,
     * or its struct holds a class's instances -- or where both already
     * share one.
     */
    private recordJoin(
        source: NativeRecordStorageDemand,
        sourceRecord: ts.Type,
        sourceName: string,
        target: NativeRecordStorageDemand,
        targetRecord: ts.Type,
        targetName: string,
        kind: RecordJoin["kind"],
    ): RecordJoin | undefined {
        const sourceInstantiation = this.recordInstantiation(
            source,
            sourceRecord,
            sourceName,
        );
        const targetInstantiation = this.recordInstantiation(
            target,
            targetRecord,
            targetName,
        );
        const joinable = (
            demand: NativeRecordStorageDemand,
            record: ts.Type,
            name: string,
            instantiation: InstantiatedRecord | undefined,
        ): boolean =>
            instantiation !== undefined ||
            (this.joinableRecord(demand, record) && !this.isClassStruct(name));
        const component = (
            record: ts.Type,
            instantiation: InstantiatedRecord | undefined,
        ) =>
            this.recordComponents.get(
                instantiation ?? recordIdentity(this.checker, record),
            );
        const sourceComponent = component(sourceRecord, sourceInstantiation);
        if (
            !joinable(source, sourceRecord, sourceName, sourceInstantiation) ||
            !joinable(target, targetRecord, targetName, targetInstantiation) ||
            (sourceComponent !== undefined &&
                sourceComponent ===
                    component(targetRecord, targetInstantiation))
        )
            return undefined;
        return {
            source: sourceRecord,
            target: targetRecord,
            ...(sourceInstantiation ? { sourceInstantiation } : {}),
            ...(targetInstantiation ? { targetInstantiation } : {}),
            kind,
        };
    }

    /** An observable extra property joins the concrete record layouts that carried it. */
    private retainConvertedRecordProperty(
        name: string,
        sources: readonly string[],
        property: string,
        node: ts.Node,
    ): void {
        const target = this.nativeRecordSources.get(name);
        if (!target || !this.joinableRecord(target, target.type)) return;
        const carried: NativeRecordStorageDemand[] = [];
        for (const name of sources) {
            const source = this.nativeRecordSources.get(name);
            if (
                !source ||
                !this.joinableRecord(source, source.type) ||
                !layoutsCompatible(this.checker, source.type, target.type)
            )
                return;
            carried.push(source);
        }
        if (
            !carried.some((source) => {
                const type = source.type;
                const shapes =
                    this.recordComponentOf(type)?.shapes ?? unionMembers(type);
                return shapes.some((shape) => shape.getProperty(property));
            })
        )
            return;
        const joins = carried.flatMap((source) =>
            this.joined(source.type, target.type)
                ? []
                : [
                      {
                          source: source.type,
                          target: target.type,
                          kind: "value" as const,
                      },
                  ],
        );
        if (joins.length)
            throw new NativeRecordStorageRequired({
                ...target,
                node,
                joins,
            });
    }

    public constructor(
        private readonly checker: ts.TypeChecker,
        private readonly fail: Fail,
        /** Which local classes extend which, for class-backed structs and dispatch. */
        public readonly classHierarchy: ClassHierarchy,
        private readonly asynchronous = false,
        /** The storage demands this compile replays with; read, never added to. */
        private readonly storage = new ReplayStorage(checker),
        /** Whether `HTMLVideoElement` storage holds generation-baked videos (`programBakesVideos`). */
        private readonly bakedVideos = false,
    ) {}

    /** Demands a record join; a planning attempt goes on with a copy. */
    private requireJoin(demand: NativeRecordStorageDemand): void {
        demandOrPlan(new NativeRecordStorageRequired(demand));
    }

    /** Demands an engine owner; a planning attempt goes on with the storage it has. */
    private requireEngineOwner(
        declaration: EngineOwnerStorageDeclaration,
    ): void {
        demandOrPlan(new EngineOwnerStorageRequired(declaration));
    }

    /** A string literal union's identity across replays: its sorted members. */
    public enumLiterals(name: string): string {
        return this.enumMembers(name).join("|");
    }

    /** A finite-key record type's identity across replays: its key union's members and its value storage. */
    private keyRecordSchema(enumName: string, element: DataType): string {
        return JSON.stringify([
            this.enumMembers(enumName),
            dataTypeKey(element),
        ]);
    }

    /**
     * A record of a key union stored as a struct whose fields are exactly
     * its keys, each of its value storage: replay with the record stored as
     * that struct (`KeyRecordStructRequired`), one object under both types.
     */
    public requireKeyRecordStruct(
        record: DataType<"enummap">,
        struct: DataType<"struct">,
        node: ts.Node,
    ): void {
        const source = this.nativeRecordSources.get(struct.name);
        if (!source || this.isClassStruct(struct.name)) return;
        const fields = this.structFields(struct.name, node, "accessors");
        const members = this.enumMembers(record.enumName);
        if (
            fields.length !== members.length ||
            !fields.every(
                (field) =>
                    !field.accessor &&
                    members.includes(field.sourceName) &&
                    dataTypesEqual(field.type, record.element),
            )
        )
            return;
        throw new KeyRecordStructRequired(
            this.keyRecordSchema(record.enumName, record.element),
            { type: source.type, node: source.node },
        );
    }

    /** Replay finite-key record storage when enumeration cannot prove its own order. */
    public requireOrderedRecordKeys(type: DataType): void {
        if (type.kind === "enummap")
            throw new EnumRecordStorageRequired(
                JSON.stringify(this.enumMembers(type.enumName)),
            );
        if (type.kind !== "struct") return;
        let source = this.nativeRecordSources.get(type.name)?.type;
        while (source && libraryName(source.aliasSymbol) === "Readonly")
            source = source.aliasTypeArguments?.[0];
        if (source && this.isNamedRecordAlias(source))
            throw new EnumRecordStorageRequired(
                JSON.stringify(
                    source
                        .getProperties()
                        .map((property) => property.name)
                        .sort(),
                ),
            );
    }

    /** Whether arrays of the named literal union store its members as strings. */
    public storesEnumElementsAsStrings(name: string): boolean {
        return this.storage.stringElementUnions.has(this.enumLiterals(name));
    }

    /**
     * Whether array elements of `source` and `target` types are stored
     * alike but for literal unions whose string storage this compile took
     * while it lowered (a survey takes a demand at once): an array built
     * before that demand stores the union's members as tags, one built
     * after as strings, through optional lanes and nested arrays.
     */
    public storedAlikeSinceStart(source: DataType, target: DataType): boolean {
        const late = (type: DataType): DataType => {
            switch (type.kind) {
                case "enum": {
                    const union = this.enumLiterals(type.name);
                    return this.storage.takenDuringAttempt(union)
                        ? { kind: "string" }
                        : type;
                }
                case "optional": {
                    const inner = late(type.inner);
                    return inner === type.inner ? type : { ...type, inner };
                }
                case "vector":
                case "span": {
                    const element = late(type.element);
                    return element === type.element
                        ? type
                        : { ...type, element };
                }
                default:
                    return type;
            }
        };
        const [lateSource, lateTarget] = [late(source), late(target)];
        return (
            (lateSource !== source || lateTarget !== target) &&
            dataTypesEqual(lateSource, lateTarget)
        );
    }

    /**
     * An array element as its array stores it: a literal union a demand
     * gave string storage (`stringElementUnions`) as a string, also as an
     * optional lane.
     */
    private arrayElementStorage(element: DataType): DataType {
        if (
            element.kind === "enum" &&
            this.storesEnumElementsAsStrings(element.name)
        )
            return { kind: "string" };
        if (element.kind === "optional") {
            const inner = this.arrayElementStorage(element.inner);
            return inner === element.inner ? element : { ...element, inner };
        }
        return element;
    }

    /** The numeric array kinds a demand retyped `declaration`'s `ArrayLike<number>` position for. */
    public numericSlotKinds(
        declaration: ts.Declaration,
    ): ReadonlySet<NumericSlotKind> | undefined {
        return this.storage.numericSlots.get(declaration);
    }

    /**
     * The storage of the value `expression` reads from a slot whose
     * `ArrayLike<number>` position (or elements) a demand retyped, if any.
     */
    public numericSlotReadStorage(
        expression: ts.Expression,
    ): DataType | undefined {
        const declaration = numericSlotRead(this.checker, expression);
        if (!declaration || !this.storage.numericSlots.has(declaration))
            return undefined;
        const type = this.checker.getTypeAtLocation(expression);
        const mapped = this.fromTsType(type, expression);
        return mapped && this.demandedNumericStorage(declaration, type, mapped);
    }

    /**
     * `mapped`, the storage `declaration` of `type` takes, with its
     * `ArrayLike<number>` position stored as the numeric arrays a demand
     * found there (`NumericSlotStorageRequired`).
     */
    public withDemandedNumericSlot(
        declaration: ts.Declaration | undefined,
        type: ts.Type,
        mapped: DataType,
    ): DataType {
        if (!declaration) return mapped;
        return (
            this.demandedNumericStorage(declaration, type, mapped) ??
            this.fail(
                declaration,
                "A demanded ArrayLike slot no longer maps to a numeric array position.",
            )
        );
    }

    /** {@link withDemandedNumericSlot}, undefined where the slot no longer lines up. */
    private demandedNumericStorage(
        declaration: ts.Declaration,
        type: ts.Type,
        mapped: DataType,
    ): DataType | undefined {
        const kinds = this.storage.numericSlots.get(declaration);
        return kinds
            ? withNumericSlotStorage(
                  this.checker,
                  type,
                  mapped,
                  numericSlotStorage(kinds),
              )
            : mapped;
    }

    /**
     * `type` as the storage of `declaration`: tagged when the program
     * observes which absent value it holds (`AbsenceTagStorageRequired`).
     * Dynamic documents and storage without an absent state already answer.
     */
    public absenceTaggedStorage(
        declaration: ts.Declaration | undefined,
        type: DataType,
    ): DataType {
        if (
            declaration === undefined ||
            !this.storage.absenceTags.has(declaration) ||
            type.kind === "json" ||
            type.kind === "tagged"
        )
            return type;
        // An array is never absent itself: its elements keep the tags.
        if (type.kind === "vector" && type.element.kind === "optional")
            return {
                ...type,
                element: { kind: "tagged", inner: type.element },
            };
        if (this.slotPresentCpp(type, "slot") === undefined) return type;
        return { kind: "tagged", inner: type };
    }

    /**
     * A record field's storage: one layout stores the property once, tagged
     * when a program tells its absent values apart through any member
     * declaring it ({@link absenceTaggedStorage}).
     */
    private fieldAbsenceTaggedStorage(
        declarations: readonly ts.Declaration[],
        type: DataType,
    ): DataType {
        return this.absenceTaggedStorage(
            declarations.find((declaration) =>
                this.storage.absenceTags.has(declaration),
            ),
            type,
        );
    }

    /**
     * The storage of a source declaration whose value has `type` (resolved
     * at `site`) when the program observes which absent value it holds:
     * tagged, or an array of tagged elements ({@link absenceTaggedStorage});
     * undefined while one state answers.
     */
    public taggedDeclarationStorage(
        declaration: ts.Declaration,
        type: ts.Type,
        site: ts.Node,
    ): DataType | undefined {
        if (!this.storage.absenceTags.has(declaration)) return undefined;
        const stored = this.fromStoredTsType(type, site);
        const storage =
            stored && this.absenceTaggedStorage(declaration, stored);
        return storage?.kind === "tagged" ||
            (storage?.kind === "vector" && storage.element.kind === "tagged")
            ? storage
            : undefined;
    }

    /** @unjournaled Immutable checked source inventory shared across emission replays. */
    private arraySources?: FiniteArraySources;

    /**
     * One walk over the repository's sources for the record facts that
     * decide struct layouts before anything is emitted:
     * - an asserted empty literal is a partial record, whose fields its
     *   declared view later fills;
     * - a property a repository object literal defines with an accessor --
     *   the literal's own declaration, and the property of its contextual
     *   type (`const batch: Batch = { get count() {...} }`, a factory
     *   returning `Batch`) -- or an interface property a class `implements`
     *   with one, is an accessor slot;
     * - a closed record asserted from an open string-keyed record
     *   (`Object.fromEntries(...) as Record<Union, V>`) is a view of it.
     */
    public registerRecordFacts(files: readonly ts.SourceFile[]): void {
        this.arraySources = finiteArraySources(this.checker, files);
        for (const node of recordFactSources(files)) {
            if (
                ts.isGetAccessorDeclaration(node) ||
                ts.isSetAccessorDeclaration(node)
            )
                this.registerAccessor(node);
            else {
                this.registerAssertedRecord(node);
                if (ts.isTypeReferenceNode(node.type))
                    this.namedAssertions.push(node);
            }
        }
    }

    /**
     * @unjournaled Source facts gathered once before lowering: the
     * assertions to a named type, whose types resolve only when a phantom
     * brand needs them.
     */
    private readonly namedAssertions: (ts.AsExpression | ts.TypeAssertion)[] =
        [];
    /** @unjournaled The object type each phantom brand's assertions brand, from source alone. */
    private readonly brandSources = new Map<string, ts.Type | null>();
    /**
     * @unjournaled Diagnostics only: the layout property a record type's
     * mapping found no storage for, which `unrepresentedPart` explains.
     */
    private readonly unstoredLayoutProperties = new Map<
        ts.Type,
        {
            readonly name: string;
            readonly type: ts.Type;
            /** Why no storage holds it where each part has one. */
            readonly reason?: () => string;
        }
    >();

    /**
     * A phantom brand (`Readonly<{ readonly [brand]: true }>` over a
     * `declare const brand: unique symbol`): every property is keyed by a
     * symbol with no runtime value, so no object has one and the type adds
     * nothing to the object asserted to it. The key names its symbols.
     */
    private phantomBrandKey(type: ts.Type): string | undefined {
        const cached = this.phantomBrandKeys.get(type);
        if (cached !== undefined) return cached ?? undefined;
        const key = this.computePhantomBrandKey(type);
        this.phantomBrandKeys.set(type, key ?? null);
        return key;
    }

    /** Whether a checked type is a phantom brand, which no object has without an assertion. */
    public isPhantomBrand(type: ts.Type): boolean {
        return this.phantomBrandKey(type) !== undefined;
    }

    /** @unjournaled Whether a checked type is a phantom brand, from source alone. */
    private readonly phantomBrandKeys = new WeakMap<ts.Type, string | null>();

    private computePhantomBrandKey(type: ts.Type): string | undefined {
        if (
            type.isUnionOrIntersection() ||
            callSignatures(this.checker, type, "exact").length > 0 ||
            type.getConstructSignatures().length > 0 ||
            this.checker.getIndexInfosOfType(type).length > 0
        )
            return undefined;
        const properties = this.checker.getPropertiesOfType(type);
        if (properties.length === 0) return undefined;
        for (const property of properties) {
            const declaration = property.declarations?.[0];
            const name =
                declaration && ts.isPropertySignature(declaration)
                    ? declaration.name
                    : undefined;
            if (
                !name ||
                !ts.isComputedPropertyName(name) ||
                !ts.isIdentifier(name.expression)
            )
                return undefined;
            const key = resolvedSymbol(
                this.checker,
                name.expression,
            )?.valueDeclaration;
            if (
                !key ||
                !ts.isVariableDeclaration(key) ||
                key.initializer !== undefined ||
                key.getSourceFile().isDeclarationFile ||
                (ts.getCombinedModifierFlags(key) &
                    ts.ModifierFlags.Ambient) ===
                    0
            )
                return undefined;
        }
        return properties
            .map((property) => String(property.escapedName))
            .sort()
            .join(",");
    }

    /**
     * A phantom brand stores the one object type the program asserts to it
     * (`new Key() as unknown as Brand`): the brand is that object, so it
     * keeps that object's storage and identity. Assertions from another
     * brand value or from an unknown value (`unknown`, `object`, `{}`)
     * decide nothing; a brand asserted from several object types has no one
     * storage.
     */
    private brandStorage(type: ts.Type, node: ts.Node): DataType | undefined {
        const key = this.phantomBrandKey(type);
        if (key === undefined) return undefined;
        let source = this.brandSources.get(key);
        if (source === undefined) {
            const sources = new Set<ts.Symbol | ts.Type>();
            let first: ts.Type | undefined;
            for (const assertion of this.namedAssertions) {
                if (
                    this.phantomBrandKey(
                        this.checker.getTypeFromTypeNode(assertion.type),
                    ) !== key
                )
                    continue;
                const sourceType = this.checker.getNonNullableType(
                    this.checker.getTypeAtLocation(
                        unwrapExpression(assertion.expression),
                    ),
                );
                if (
                    (sourceType.flags &
                        (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !==
                        0 ||
                    this.isNonNullConstraint(sourceType) ||
                    this.phantomBrandKey(sourceType) === key
                )
                    continue;
                first ??= sourceType;
                sources.add(sourceType.symbol ?? sourceType);
            }
            source = sources.size === 1 ? first! : null;
            this.brandSources.set(key, source);
        }
        // Without one asserted object type the brand keeps its record shape,
        // which no object can be stored as.
        return source ? this.fromStoredTsType(source, node) : undefined;
    }

    private registerAssertedRecord(
        node: ts.AsExpression | ts.TypeAssertion,
    ): void {
        // Only these shapes resolve types here: resolving every cast's
        // type ahead of emission would reorder the checker's unions.
        const source = unwrapExpression(node.expression);
        const literal = ts.isObjectLiteralExpression(source)
            ? source
            : undefined;
        const partial = literal?.properties.length === 0;
        if (
            !partial &&
            !this.spellsRecordType(node.type) &&
            !(
                literal &&
                ts.isTypeReferenceNode(node.type) &&
                !ts.isConstTypeReference(node.type)
            )
        )
            return;
        const type = this.checker.getTypeAtLocation(node);
        if (
            callSignatures(this.checker, type, "exact").length ||
            type.getConstructSignatures().length ||
            classInstanceDeclaration(type) !== undefined ||
            this.checker.getPropertiesOfType(type).length === 0
        )
            return;
        if (partial) {
            this.partialRecords.add(this.structIdentity(type));
            return;
        }
        if (literal) {
            this.registerLackedProperties(type, literal);
            return;
        }
        const sourceType = this.checker.getTypeAtLocation(source);
        if (
            this.checker.getIndexInfoOfType(sourceType, ts.IndexKind.String) &&
            this.checker.getPropertiesOfType(sourceType).length === 0 &&
            !this.checker.getIndexInfoOfType(type, ts.IndexKind.String)
        )
            this.recordViews.add(this.structIdentity(type));
    }

    /**
     * Whether a type spells a record type: `Record<K, V>`, one under
     * `Readonly`/`Partial`/`Required`, or an alias declared as one.
     */
    private spellsRecordType(node: ts.TypeNode, depth = 0): boolean {
        if (!ts.isTypeReferenceNode(node) || depth > 8) return false;
        const name = ts.isIdentifier(node.typeName)
            ? node.typeName.text
            : node.typeName.right.text;
        const [argument] = node.typeArguments ?? [];
        if (name === "Record") return true;
        if (["Readonly", "Partial", "Required"].includes(name) && argument)
            return this.spellsRecordType(argument, depth + 1);
        const symbol = resolvedSymbol(this.checker, node.typeName);
        const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
        return (
            alias !== undefined && this.spellsRecordType(alias.type, depth + 1)
        );
    }

    /**
     * An object literal asserted to a record type it lacks required
     * properties of (`{ depth } as Spec`): records of that type can lack
     * them, as an asserted empty object can lack every property.
     */
    private registerLackedProperties(
        type: ts.Type,
        literal: ts.ObjectLiteralExpression,
    ): void {
        const required = (property: ts.Symbol): boolean =>
            (property.flags & ts.SymbolFlags.Optional) === 0;
        const provided = new Set(
            this.checker
                .getPropertiesOfType(this.checker.getTypeAtLocation(literal))
                .filter(required)
                .map((property) => property.name),
        );
        const lacked = this.checker
            .getPropertiesOfType(type)
            .filter(
                (property) =>
                    required(property) && !provided.has(property.name),
            )
            .map((property) => property.name);
        if (!lacked.length) return;
        const identity = recordIdentity(this.checker, type);
        this.lackedProperties.set(
            identity,
            new Set([
                ...(this.lackedProperties.get(identity) ?? []),
                ...lacked,
            ]),
        );
    }

    /**
     * Records of the type can lack some property they declare required: an
     * asserted empty object lacks them all, an asserted literal those it
     * does not write.
     */
    public isPartialRecord(type: ts.Type): boolean {
        return (
            this.assertedEmpty(type) ||
            this.lackedProperties.has(recordIdentity(this.checker, type))
        );
    }

    /**
     * Whether an empty object was asserted to the type, which was registered
     * by its own identity before record components joined it with others.
     */
    private assertedEmpty(type: ts.Type): boolean {
        return (
            this.partialRecords.has(this.structIdentity(type)) ||
            this.partialRecords.has(recordIdentity(this.checker, type))
        );
    }

    /** Whether a record of the type can lack this property it declares required. */
    public mayLackProperty(type: ts.Type, name: string): boolean {
        return (
            this.assertedEmpty(type) ||
            this.lackedProperties
                .get(recordIdentity(this.checker, type))
                ?.has(name) === true
        );
    }

    /** Property declarations a getter, and a setter, define. */
    private readonly getterProperties = new EmissionSet<ts.Node>();
    private readonly setterProperties = new EmissionSet<ts.Node>();
    /** Property declarations whose values are documents (`documentFields`). */
    private readonly documentProperties = new EmissionSet<ts.Node>();
    /**
     * Property declarations a class's prototype accessor stands for (an
     * `implements`ed or converted class getter): no own property of the
     * instance a struct slot holds.
     */
    private readonly prototypeAccessors = new EmissionSet<ts.Node>();
    /** Structs whose accessor slots may hold a class's prototype accessor. */
    private readonly prototypeAccessorStructs = new EmissionSet<string>();
    /** Closed records asserted from open string-keyed records, by struct identity. */
    private readonly recordViews = new EmissionSet<
        ts.Symbol | ts.Type | string
    >();
    private readonly proxyRecords = new EmissionSet<
        NativeRecordStorageDemand["identity"]
    >();
    /** Record types whose class instances are stored as views (`instanceViews`), by record identity. */
    private readonly instanceViewRecords = new EmissionSet<
        NativeRecordStorageDemand["identity"]
    >();
    /** The structs of those record types: each keeps the instance a view stands for (`viewedMember`). */
    private readonly instanceViewStructs = new EmissionSet<string>();
    /** The class structs whose instances each such struct views (`noteInstanceView`). */
    private readonly viewedClassStructs = new EmissionMap<
        string,
        readonly string[]
    >();
    /** Such structs whose records enumerate, with the first node enumerating each (`viewedDocument`). */
    private readonly enumeratedViewStructs = new EmissionMap<string, ts.Node>();
    private readonly proxyTargets = new EmissionSet<
        NativeRecordStorageDemand["identity"]
    >();
    /**
     * @unjournaled Set once before lowering: the record types a converted
     * record joins into one object, by record identity
     * (`record-components.ts`).
     */
    private recordComponents: ReadonlyMap<RecordComponentKey, RecordComponent> =
        new Map();
    /**
     * @unjournaled Set once before lowering: whether no write in the program
     * replaces a record field (`recordFieldIsWritten`).
     */
    private unwrittenField: UnwrittenField | undefined;
    /**
     * @unjournaled Set once before lowering: the joins earlier replays
     * demanded, by source type.
     */
    private demandedJoins: ReadonlyMap<ts.Type, readonly RecordJoin[]> =
        new Map();
    /**
     * Unions whose records hold fields only some members declare, by struct
     * identity: they store every member's fields, not their common view.
     */
    private readonly armFieldUnions = new EmissionSet<
        ts.Symbol | ts.Type | string
    >();
    /** Union layouts being resolved, so a member mapped through one maps once. */
    private readonly resolvingLayouts = new EmissionSet<ts.Type>();

    /**
     * Fix every record component's layout before any record is mapped, and
     * register the stronger demands replays carry (a proxy's accessor
     * slots, document storage, the joins lowering met).
     */
    public prepareRecordComponents(
        components: ReadonlyMap<RecordComponentKey, RecordComponent>,
        demands: Iterable<NativeRecordStorageDemand>,
        program: ts.Program,
    ): void {
        this.recordComponents = components;
        const writes = { program, checker: this.checker };
        this.unwrittenField = (owner, property) =>
            !recordFieldIsWritten(writes, owner, property);
        const joins = new Map<ts.Type, RecordJoin[]>();
        for (const demand of demands) {
            // A demand no native object can hold stands refused.
            if (demand.dictionaryConflict)
                refusingRecordDemand(demand, () =>
                    this.fail(
                        demand.node,
                        "A record has conflicting scalar dictionary storage demands.",
                    ),
                );
            const nativeConflict = demand.nativeConflict;
            if (nativeConflict)
                refusingRecordDemand(demand, () =>
                    this.fail(
                        demand.node,
                        conflictingRecordViews(nativeConflict),
                    ),
                );
            if (demand.proxy)
                this.withRecordDemand(demand, () =>
                    this.proxyRecords.add(this.structIdentity(demand.type)),
                );
            if (demand.proxyTarget)
                this.withRecordDemand(demand, () =>
                    this.proxyTargets.add(this.structIdentity(demand.type)),
                );
            if (demand.armFields)
                this.withRecordDemand(demand, () =>
                    this.armFieldUnions.add(this.structIdentity(demand.type)),
                );
            if (demand.instanceViews)
                this.withRecordDemand(demand, () =>
                    this.instanceViewRecords.add(
                        this.structIdentity(demand.type),
                    ),
                );
            if (demand.view)
                this.withRecordDemand(demand, () =>
                    this.recordViews.add(this.structIdentity(demand.type)),
                );
            if (demand.bareCallable)
                this.withRecordDemand(demand, () =>
                    this.partialRecords.add(this.structIdentity(demand.type)),
                );
            for (const name of demand.documentFields ?? [])
                for (const declaration of this.checker.getPropertyOfType(
                    demand.type,
                    name,
                )?.declarations ?? [])
                    this.documentProperties.add(declaration);
            for (const { name, setter, own } of demand.accessors ?? [])
                for (const declaration of this.checker.getPropertyOfType(
                    demand.type,
                    name,
                )?.declarations ?? []) {
                    this.getterProperties.add(declaration);
                    if (!own) this.prototypeAccessors.add(declaration);
                    if (setter) this.setterProperties.add(declaration);
                }
            // A record type read out of a document is a document with it
            // (`documentReadClosure`).
            if (demand.document)
                this.withRecordDemand(demand, () => {
                    for (const record of [
                        demand.type,
                        ...documentReadClosure(
                            this.checker,
                            program,
                            demand.type,
                        ),
                    ])
                        this.documentRecords.set(
                            this.structIdentity(record),
                            demand.node,
                        );
                });
            if (demand.documentDictionary)
                this.withRecordDemand(demand, () =>
                    this.documentDictionaries.add(
                        this.structIdentity(demand.type),
                    ),
                );
            if (demand.dictionary)
                this.withRecordDemand(demand, () => {
                    const identity = this.structIdentity(demand.type);
                    const previous = this.recordDictionaries.get(identity);
                    if (previous && previous.value !== demand.dictionary)
                        this.fail(
                            demand.node,
                            "A record has conflicting scalar dictionary storage demands.",
                        );
                    this.recordDictionaries.set(identity, {
                        value: demand.dictionary!,
                        node: demand.node,
                    });
                });
            const view: ObjectView | undefined = demand.native
                ? {
                      storage: demand.native.storage,
                      site: nativeViewSite(demand.native),
                  }
                : demand.classView && {
                      instance: demand.classView,
                      site: classViewSite(demand.classView),
                  };
            if (view)
                this.withRecordDemand(demand, () => {
                    const identity = this.structIdentity(demand.type);
                    const previous = this.objectViews.get(identity);
                    const joined = previous && joinedObjectView(previous, view);
                    const held =
                        previous && !joined ? previous.site : undefined;
                    const asked = documentStorageSite(demand);
                    if (
                        ("storage" in view &&
                            !isNativeStructuralView(view.storage)) ||
                        held ||
                        asked
                    )
                        refusingRecordDemand(demand, () =>
                            this.fail(
                                demand.node,
                                conflictingRecordViews(
                                    held
                                        ? [held, view.site]
                                        : asked
                                          ? [view.site, asked]
                                          : [view.site],
                                ),
                            ),
                        );
                    this.objectViews.set(identity, joined ?? view);
                });
            for (const join of demand.joins ?? []) {
                const known = joins.get(join.source);
                if (known) known.push(join);
                else joins.set(join.source, [join]);
            }
        }
        this.demandedJoins = joins;
    }

    /**
     * Record types whose values are parsed documents the program reads as
     * them (`documentRecordDemand`), by record identity, with the node
     * that demanded it: each maps to document storage.
     */
    private readonly documentRecords = new EmissionMap<
        ts.Symbol | ts.Type | string,
        ts.Node
    >();
    private readonly documentDictionaries = new EmissionSet<
        NativeRecordStorageDemand["identity"]
    >();
    /** Record types stored as scalar dictionaries, with the value kind and the node that demanded it. */
    private readonly recordDictionaries = new EmissionMap<
        NativeRecordStorageDemand["identity"],
        {
            readonly value: NonNullable<
                NativeRecordStorageDemand["dictionary"]
            >;
            readonly node: ts.Node;
        }
    >();
    /**
     * Record types demanded as views of an object their values already
     * are, by record identity: each maps to that object's storage, a
     * native owner's carrier (`nativeRecordViewDemand`) or a class's shared
     * instance (`classViewDemand`).
     */
    private readonly objectViews = new EmissionMap<
        NativeRecordStorageDemand["identity"],
        ObjectView
    >();

    /** Whether any record type is stored as the object its values are (`objectViews`). */
    public get hasObjectViews(): boolean {
        return this.objectViews.size > 0;
    }

    /** The view a record type's values are stored as. */
    private objectViewOf(type: ts.Type): ObjectView | undefined {
        return this.objectViews.size
            ? this.objectViews.get(
                  this.structIdentity(
                      this.checker.getNonNullableType(
                          this.resolveTypeParameter(type),
                      ),
                  ),
              )
            : undefined;
    }

    /** A structural annotation whose reached native owners demanded their concrete carrier. */
    public hasNativeRecordView(type: ts.Type): boolean {
        const view = this.objectViewOf(type);
        return view !== undefined && "storage" in view;
    }

    /**
     * The record type struct `name` maps, as a view of the class
     * `declaration` whose instance is stored as it: the instance has every
     * property the record type declares, so it is itself the record and no
     * copy is made.
     */
    public classViewDemand(
        name: string,
        declaration: ts.ClassLikeDeclaration,
    ): NativeRecordStorageDemand | undefined {
        const source = this.nativeRecordSources.get(name);
        const instance = this.classInstanceType(declaration);
        if (!source || !instance || this.isClassStruct(name)) return undefined;
        const view = this.checker.getNonNullableType(source.type);
        return this.viewableRecord(view) &&
            this.checker.isTypeAssignableTo(instance, view)
            ? { ...source, classView: declaration }
            : undefined;
    }

    /**
     * The record type `type`, met at `node`, as one whose class instances
     * are each stored as their one view (`instance_view`): the type a
     * class's instances and other objects both are, which no one class's
     * instance storage holds.
     */
    public instanceViewsDemand(
        type: ts.Type,
        node: ts.Node,
    ): NativeRecordStorageDemand | undefined {
        const view = this.checker.getNonNullableType(type);
        return this.viewableRecord(view)
            ? { ...this.recordDemand(view, node), instanceViews: true }
            : undefined;
    }

    /** Whether struct `name` stores class instances as views (`instanceViewsDemand`). */
    public viewsInstances(name: string): boolean {
        return this.instanceViewStructs.has(name);
    }

    /**
     * A copy of struct `source`'s records (a spread, `Object.assign`, an
     * object rest, a structured clone) stored in struct `target`, met at
     * `node`: where `source` stores class instances as views, a copy has the
     * instance's own keys (`viewedDocument`), which only a document of the
     * target's record type holds (`storedRecordType`, for the `stored`
     * copy, a spread's literal).
     */
    public requireViewCopyStorage(
        source: string,
        target: string,
        node: ts.Node,
        stored?: ts.Node,
    ): void {
        if (this.viewsInstances(source))
            this.requireCopyDocument(
                target,
                node,
                stored,
                `A copy of a record that may be a class instance's view has the instance's own keys, which '${target}' storage does not hold.`,
            );
    }

    /**
     * A copy of class struct `source`'s records stored in struct `target`,
     * met at `node`, carrying `key`, which `target` does not store: where
     * `source` stands for a hierarchy, each copy has its instance's class's
     * own keys, which only a document of the target's record type holds
     * (`storedRecordType`, for the `stored` copy, a spread's literal).
     */
    public requireClassCopyStorage(
        source: string,
        target: string,
        key: string,
        node: ts.Node,
        stored?: ts.Node,
    ): void {
        if (this.classStructTagged(source))
            this.requireCopyDocument(
                target,
                node,
                stored,
                `A copy of a '${source}' instance has its class's own key '${key}', which '${target}' storage does not hold.`,
            );
    }

    /** Requires that a copy stored in struct `target` be a document of its record type, or refuses with `refusal`. */
    private requireCopyDocument(
        target: string,
        node: ts.Node,
        stored: ts.Node | undefined,
        refusal: string,
    ): never {
        const record = this.storedRecordType(target, stored);
        const demand = record && this.documentDemandOf(record, node);
        if (demand) throw new NativeRecordStorageRequired(demand);
        return this.fail(node, refusal);
    }

    /** Struct `name` views instances of class struct `classStruct` (`instance_view`). */
    public noteInstanceView(name: string, classStruct: string): void {
        const known = this.viewedClassStructs.get(name) ?? [];
        if (!known.includes(classStruct))
            this.viewedClassStructs.set(name, [...known, classStruct]);
    }

    /**
     * Where struct `name` stores class instances as views, which enumerate
     * as the instances do: the test that the record `ownerCpp` names (its
     * member operator included) is a view, and that instance as a document
     * (`ViewedObject::document`), whose own keys and values are the
     * instance's. Undefined for any other struct.
     */
    public viewedDocument(
        name: string,
        ownerCpp: string,
        node: ts.Node,
    ): { readonly viewCpp: string; readonly documentCpp: string } | undefined {
        if (!this.viewsInstances(name)) return undefined;
        this.noteEnumeratedView(name, node);
        return {
            viewCpp: `${ownerCpp}${viewedMember}.get()`,
            documentCpp: `${ownerCpp}${viewedMember}.document()`,
        };
    }

    /** Records of struct `name`, where it views instances, enumerate. */
    private noteEnumeratedView(name: string, node: ts.Node): void {
        if (this.viewsInstances(name) && !this.enumeratedViewStructs.has(name))
            this.enumeratedViewStructs.set(name, node);
    }

    /** Each class an enumerated view views has a document view (`json_value_keys`). */
    private boxViewedClasses(): void {
        for (const [name, node] of this.enumeratedViewStructs)
            for (const classStruct of this.viewedClassStructs.get(name) ?? [])
                this.markJsonBoxed({ kind: "struct", name: classStruct }, node);
    }

    /**
     * The address the object `cpp` of reference struct `name` is identified
     * by: an instance's view is the instance it stands for.
     */
    public referenceIdentityCpp(name: string, cpp: string): string {
        return this.viewsInstances(name)
            ? `bbl::js::viewed_object(${cpp})`
            : `${cpp}.get()`;
    }

    /** Whether a record type can be a view of an object: named properties only. */
    private viewableRecord(view: ts.Type): boolean {
        // An intersection of object types (`Query & Pick<Store, "resolve">`)
        // is a view as one object type is.
        return (
            objectLikeType(view) &&
            this.checker.getPropertiesOfType(view).length > 0 &&
            callSignatures(this.checker, view, "exact").length === 0 &&
            view.getConstructSignatures().length === 0 &&
            this.checker.getIndexInfosOfType(view).length === 0
        );
    }

    /** The class whose instances a record type is stored as (`classViewDemand`). */
    public classViewOf(type: ts.Type): ts.ClassLikeDeclaration | undefined {
        const view = this.objectViewOf(type);
        return view && "instance" in view ? view.instance : undefined;
    }

    /** The instance type of a named class that declares no type parameters. */
    private classInstanceType(
        declaration: ts.ClassLikeDeclaration,
    ): ts.Type | undefined {
        const symbol =
            declaration.name && !declaration.typeParameters?.length
                ? declaredSymbol(this.checker, declaration.name)
                : undefined;
        return symbol && this.checker.getDeclaredTypeOfSymbol(symbol);
    }

    /**
     * The part of a checked type that the native owner stored as `actual`
     * is: the type itself, a part of the intersection it is (`window` is a
     * `Window & typeof globalThis`), or the element of the list it is (a host
     * list of owners sinks element by element).
     */
    private nativeOwnerType(
        checked: ts.Type,
        actual: DataType,
        expression: ts.Expression,
    ): ts.Type | undefined {
        for (const part of presentMembers(checked).flatMap((member) => [
            member,
            ...intersectedParts(member),
        ])) {
            const mapped = this.fromStoredTsType(part, expression);
            // A DOM event target is the object itself, whatever its
            // declared interface maps to.
            if (
                mapped &&
                (dataTypesEqual(mapped, actual) ||
                    actual.kind === "event-target" ||
                    (actual.kind === "handle" &&
                        (mapped.kind === "struct" ||
                            (mapped.kind === "handle" &&
                                mapped.handle === actual.handle))) ||
                    // A platform object (a GPU adapter, its info) is the
                    // object a record type of its members views.
                    (isOpaqueReference(actual) && mapped.kind === "struct"))
            )
                return part;
            const element =
                mapped?.kind === "vector" || mapped?.kind === "span"
                    ? arrayElementType(this.checker, part)
                    : undefined;
            const owner =
                element && this.nativeOwnerType(element, actual, expression);
            if (owner) return owner;
        }
        return undefined;
    }

    /**
     * A checked structural projection retains the represented native owner:
     * the one `node` evaluates to, or the `member` read out of it.
     */
    public nativeRecordViewDemand(
        name: string,
        actual: DataType,
        node: ts.Node,
        member?: ConvertedMember,
    ): NativeRecordStorageDemand | undefined {
        const source = this.nativeRecordSources.get(name);
        const owner = member?.of ?? (ts.isExpression(node) ? node : undefined);
        if (
            !source ||
            this.isClassStruct(name) ||
            !isNativeStructuralView(actual) ||
            !owner
        )
            return undefined;
        const expression = unwrapExpression(owner);
        // Where the owner's own type does not say what it holds (a binding
        // of erased elements), the type the program asserts it as does
        // (`held as unknown as readonly View[]`).
        const checked =
            this.nativeOwnerType(
                member?.type ?? this.checker.getTypeAtLocation(owner),
                actual,
                expression,
            ) ??
            (member
                ? undefined
                : this.nativeOwnerType(
                      this.checker.getTypeAtLocation(outermostWrapper(owner)),
                      actual,
                      expression,
                  ));
        if (
            !checked ||
            !this.checker.isTypeAssignableTo(
                checked,
                this.checker.getNonNullableType(source.type),
            )
        )
            return undefined;
        return {
            ...source,
            native: { type: checked, node: expression, storage: actual },
        };
    }

    /**
     * A parameter whose storage holds a record type (`readonly { material?:
     * unknown }[]`) passed engine objects (meshes): demands the view the
     * record type is of them, which a copy into its records would not keep.
     * Returns where the record type takes no view.
     */
    public requireArgumentRecordView(
        parameter: DataType,
        argument: DataType,
        node: ts.Expression,
    ): void {
        const element = (type: DataType | undefined): DataType | undefined => {
            const present = presentDataType(type);
            return present?.kind === "vector" || present?.kind === "span"
                ? presentDataType(present.element)
                : present;
        };
        const record = element(parameter);
        const held = element(argument);
        if (record?.kind === "struct" && held?.kind === "handle")
            this.requireNativeRecordView(record.name, held, node);
    }

    /** Demands the view `nativeRecordViewDemand` finds; returns where there is none. */
    public requireNativeRecordView(
        name: string,
        actual: DataType,
        node: ts.Node,
        member?: ConvertedMember,
    ): void {
        const demand = this.nativeRecordViewDemand(name, actual, node, member);
        if (demand) throw new NativeRecordStorageRequired(demand);
    }

    /**
     * A record stored where a DOM event target is held is that target, which
     * the program asserted its record type views: demands the view for the
     * record type struct `name` maps. Returns where the struct maps none.
     */
    public requireEventTargetView(name: string, node: ts.Node): void {
        const source = this.nativeRecordSources.get(name);
        if (!source || this.isClassStruct(name) || !ts.isExpression(node))
            return;
        throw new NativeRecordStorageRequired({
            ...source,
            native: {
                type: this.checker.getTypeAtLocation(node),
                node: unwrapExpression(node),
                storage: { kind: "event-target" },
            },
        });
    }

    /**
     * A structural record type no layout stores (a member has no native
     * storage) as a view of the native owner that the expression `node`,
     * checked as that type, holds. `held` gives the owner's storage; it is
     * asked only of such a record type.
     */
    public layoutlessRecordViewDemand(
        record: ts.Type,
        held: () => DataType | undefined,
        node: ts.Expression,
    ): NativeRecordStorageDemand | undefined {
        const type = this.checker.getNonNullableType(
            this.resolveTypeParameter(record),
        );
        if (
            (type.flags & ts.TypeFlags.Object) === 0 ||
            !type.symbol?.declarations?.every(
                (declaration) =>
                    ts.isInterfaceDeclaration(declaration) ||
                    ts.isTypeLiteralNode(declaration),
            ) ||
            declaredIn(type.symbol, "babylon", "dom", "webgpu") ||
            declaredInDefaultLibrary(type.symbol) ||
            this.fromStoredTsType(type, node)
        )
            return undefined;
        const actual = held();
        const checked = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(node),
        );
        if (
            !actual ||
            !isNativeStructuralView(actual) ||
            !this.checker.isTypeAssignableTo(checked, type)
        )
            return undefined;
        return {
            ...this.recordDemand(type, node),
            native: {
                type: checked,
                node: unwrapExpression(node),
                storage: actual,
            },
        };
    }

    public dictionaryRecordDemand(
        name: string,
        value: DataType,
    ): NativeRecordStorageDemand | undefined {
        if (
            value.kind !== "string" &&
            value.kind !== "number" &&
            value.kind !== "boolean"
        )
            return undefined;
        const source = this.nativeRecordSources.get(name);
        const fields = this.structsByName.get(name)?.fields;
        if (
            !source ||
            !fields ||
            this.isClassStruct(name) ||
            fields.some((field) => {
                const type =
                    field.type.kind === "optional"
                        ? field.type.inner
                        : field.type;
                return (
                    field.accessor ||
                    (!dataTypesEqual(type, value) &&
                        !(type.kind === "enum" && value.kind === "string"))
                );
            })
        )
            return undefined;
        return { ...source, dictionary: value.kind };
    }

    /** Whether struct `name` is a record type the pinned package declares. */
    private isPackageRecord(name: string): boolean {
        const type = this.nativeRecordSources.get(name)?.type;
        return declaredIn(
            type && (type.aliasSymbol ?? type.getSymbol()),
            "babylon",
        );
    }

    /**
     * The demand that stores every record of struct `name` as a document,
     * for a parsed document reaching it: a plain-data record or synthetic
     * dictionary view (no stored functions or authored accessors), not a
     * class, and not a record type the pinned package declares, which keeps
     * the struct its engine intrinsics exchange. Record types share a struct
     * by layout: the demand names the `stored` value's own type where it
     * maps to the struct, else the type that registered it.
     */
    public documentRecordDemand(
        name: string,
        stored?: ts.Node,
    ): NativeRecordStorageDemand | undefined {
        if (this.isPackageRecord(name)) return undefined;
        const source = this.nativeRecordSources.get(name);
        const fields = this.structsByName.get(name)?.fields;
        // A synthetic dictionary view has no source accessor to preserve.
        // Its document wrapper reads and writes the same backing entries.
        const dictionaryView =
            source !== undefined &&
            this.recordViews.has(this.structIdentity(source.type)) &&
            fields?.every(
                (field) =>
                    !field.accessorReceiver &&
                    !(field.declarations ?? []).some(
                        (declaration) =>
                            this.getterProperties.has(declaration) ||
                            this.setterProperties.has(declaration),
                    ),
            );
        if (
            !source ||
            !fields ||
            this.isClassStruct(name) ||
            fields.some((field) => field.accessor && !dictionaryView)
        )
            return undefined;
        const own = this.storedRecordType(name, stored);
        const named =
            stored &&
            own &&
            own !== source.type &&
            this.ownDocumentDemand(own, stored);
        return named || { ...source, document: true };
    }

    /**
     * The type of the `stored` value where it maps to struct `name`, else
     * the type that registered the struct: record types share a struct by
     * layout.
     */
    private storedRecordType(
        name: string,
        stored: ts.Node | undefined,
    ): ts.Type | undefined {
        const own =
            stored &&
            this.checker.getNonNullableType(
                this.checker.getTypeAtLocation(stored),
            );
        const mapped = own && this.fromTsType(own, stored);
        return mapped?.kind === "struct" && mapped.name === name
            ? own
            : this.nativeRecordSources.get(name)?.type;
    }

    /**
     * Whether struct `name`'s record type declares a method or an
     * accessor, which no document holds (`ownedDocument`).
     */
    private declaresBehavior(name: string): boolean {
        const source = this.nativeRecordSources.get(name);
        return (
            source !== undefined &&
            this.checker
                .getPropertiesOfType(source.type)
                .some((property) =>
                    (property.declarations ?? []).some(
                        (declaration) =>
                            ts.isMethodSignature(declaration) ||
                            ts.isMethodDeclaration(declaration) ||
                            ts.isAccessor(declaration),
                    ),
                )
        );
    }

    /**
     * The demand storing property `field` of struct `name`'s records as a
     * document (`documentFields`); undefined where no source registered the
     * struct or the property is already one.
     */
    private documentFieldDemand(
        name: string,
        field: string,
    ): NativeRecordStorageDemand | undefined {
        const source = this.nativeRecordSources.get(name);
        const property =
            source && this.checker.getPropertyOfType(source.type, field);
        if (
            !source ||
            !property ||
            (property.declarations ?? []).some((declaration) =>
                this.documentProperties.has(declaration),
            )
        )
            return undefined;
        return { ...source, documentFields: [field] };
    }

    /** Whether struct `name`'s property `field` reads the object others store (`readsHeldObject`). */
    private readsHeldObjectField(name: string, field: string): boolean {
        const source = this.nativeRecordSources.get(name);
        const property =
            source && this.checker.getPropertyOfType(source.type, field);
        return (
            property !== undefined &&
            readsHeldObject(
                this.checker,
                property,
                this.checker.getTypeOfSymbol(property),
            )
        );
    }

    /**
     * One layout storing property `name` that one record type stores as a
     * document and another typed (`typedSideOfDocument`) holds one value:
     * each record type storing it typed stores it as a document too
     * (`documentFields`), as `requireSharedValueViews` rules for the
     * fields of shared records.
     */
    private requireDocumentProperty(
        name: string,
        [left, right]: readonly [DataType, DataType],
        declared: readonly { readonly owner: ts.Type }[],
        values: readonly { readonly mapped: DataType | undefined }[],
        node: ts.Node,
    ): void {
        const boxed = this.holdsBoxedInstance;
        if (!typedSideOfDocument(left, right, boxed)) return;
        for (const [index, { mapped }] of values.entries()) {
            if (!mapped || !storesTyped(mapped, boxed)) continue;
            const owner = declared[index]!.owner;
            const property = this.checker.getPropertyOfType(owner, name);
            if (
                !property ||
                (property.declarations ?? []).some((declaration) =>
                    this.documentProperties.has(declaration),
                )
            )
                continue;
            throw new NativeRecordStorageRequired({
                ...this.recordDemand(owner, node),
                documentFields: [name],
            });
        }
    }

    /** The document demand naming record type `record` itself; undefined where it has the layout. */
    private ownDocumentDemand(
        record: ts.Type,
        node: ts.Node,
    ): NativeRecordStorageDemand | undefined {
        return this.documentRecords.has(this.structIdentity(record))
            ? undefined
            : { ...this.recordDemand(record, node), document: true };
    }

    /** Whether storage holds an instance documents hold boxed (`documentHoldsBoxed`). */
    private readonly holdsBoxedInstance = (type: DataType): boolean =>
        type.kind === "struct" && this.documentHoldsBoxed(type);

    /**
     * The document layout for a plain record type its objects need (an
     * accessor defined on one at run time), or undefined where the type has
     * it or no plain record holds it.
     */
    public documentDemandOf(
        type: ts.Type,
        node: ts.Node,
    ): NativeRecordStorageDemand | undefined {
        const record = this.checker.getNonNullableType(
            this.resolveTypeParameter(type),
        );
        return isPlainRecord(this.checker, record)
            ? this.ownDocumentDemand(record, node)
            : undefined;
    }

    /** Scalar dictionary slots can share mutable storage with a document view. */
    public isScalarDocumentStorage(value: DataType): boolean {
        return value.kind === "optional" || value.kind === "tagged"
            ? this.isScalarDocumentStorage(value.inner)
            : value.kind === "union"
              ? value.members.every((member) =>
                    this.isScalarDocumentStorage(member),
                )
              : [
                    "string",
                    "number",
                    "boolean",
                    "enum",
                    "undefined",
                    "null",
                    "json",
                ].includes(value.kind);
    }

    /** A scalar dictionary stored through a writable document keeps own undefined entries. */
    public documentDictionaryDemand(
        type: ts.Type,
        node: ts.Node,
    ): NativeRecordStorageDemand | undefined {
        const concrete = this.checker.getNonNullableType(
            this.resolveTypeParameter(type),
        );
        if (
            !this.checker.getIndexInfoOfType(concrete, ts.IndexKind.String) ||
            this.documentDictionaries.has(this.structIdentity(concrete))
        )
            return undefined;
        const mapped = this.fromStoredTsType(concrete, node);
        if (
            mapped?.kind !== "map" ||
            !mapped.dictionary ||
            mapped.key.kind !== "string" ||
            mapped.value.kind === "json" ||
            !this.isScalarDocumentStorage(mapped.value)
        )
            return undefined;
        return {
            ...this.recordDemand(concrete, node),
            documentDictionary: true,
        };
    }

    /**
     * The instantiation in force under `demand` of a generic record type
     * that is not one type under every instantiation (`joinableRecord`),
     * unless its struct `name`, where one stores it, holds a class's
     * instances: the identity a record join names it by.
     */
    private recordInstantiation(
        demand: NativeRecordStorageDemand,
        record: ts.Type,
        name?: string,
    ): InstantiatedRecord | undefined {
        return !this.joinableRecord(demand, record) &&
            (name === undefined || !this.isClassStruct(name))
            ? this.withRecordDemand(demand, () =>
                  this.plainUnderSubstitution(record)
                      ? this.instantiatedRecordOf(record)
                      : undefined,
              )
            : undefined;
    }

    /**
     * A use of a union's struct names a field only some members declare (a
     * literal `{ ok: false, reason }`, a read through a view) where the
     * union stores its members' common view: replays store every member's
     * fields, the arms its tags cannot tell apart told apart by those
     * fields' slots. A generic record's struct lacking a field that a
     * record built from it declares (`{ ...rest, fit }` stored as `rest`'s
     * `Omit<T, "fit">`) joins the two under their instantiations. Refuses
     * with `message` otherwise.
     */
    public requireArmFields(
        structName: string,
        field: string,
        node: ts.Node,
        message: string,
    ): never {
        const source = this.nativeRecordSources.get(structName);
        const expression =
            ts.isPropertyAccessExpression(node) ||
            ts.isElementAccessExpression(node)
                ? node.expression
                : ts.isSpreadAssignment(node)
                  ? node.expression
                  : ts.isExpression(node)
                    ? node
                    : ts.isObjectLiteralExpression(node.parent)
                      ? node.parent
                      : undefined;
        const actual =
            expression &&
            this.checker.getNonNullableType(
                this.checker.getTypeAtLocation(expression),
            );
        // One struct stands for each record union laid out alike (unions
        // whose common fields agree), named for the first: the union the
        // node reads is the one whose arms a replay stores, unless it is a
        // narrowing of the struct's own.
        const sourceArms = source ? unionMembers(source.type) : [];
        const read =
            source?.type.isUnion() &&
            actual?.isUnion() &&
            !actual.types.every((member) => sourceArms.includes(member)) &&
            actual.types.some((member) => member.getProperty(field))
                ? actual
                : undefined;
        const union = read ?? source?.type;
        if (source && !union?.isUnion()) {
            const checked =
                actual &&
                (this.checker.getBaseConstraintOfType(actual) ?? actual);
            // The struct and the record declaring the field (built as it, or
            // read through an assertion) join; a generic one under the
            // instantiation its call puts in force.
            if (
                checked &&
                this.checker
                    .getPropertiesOfType(checked)
                    .some((property) => property.name === field) &&
                !this.joined(source.type, checked)
            ) {
                const sourceInstantiation = this.recordInstantiation(
                    source,
                    source.type,
                    structName,
                );
                const targetInstantiation = this.recordInstantiation(
                    this.recordDemand(checked, node),
                    checked,
                );
                const demanded = this.demandedJoins
                    .get(source.type)
                    ?.some(
                        (join) =>
                            join.target === checked &&
                            join.sourceInstantiation === sourceInstantiation &&
                            join.targetInstantiation === targetInstantiation &&
                            join.kind === "assertion",
                    );
                if (
                    sourceInstantiation || targetInstantiation
                        ? !demanded
                        : isRecordLike(this.checker, checked) &&
                          isPlainRecord(this.checker, source.type) &&
                          layoutsCompatible(this.checker, source.type, checked)
                )
                    throw new NativeRecordStorageRequired({
                        ...source,
                        joins: [
                            {
                                source: source.type,
                                target: checked,
                                ...(sourceInstantiation
                                    ? { sourceInstantiation }
                                    : {}),
                                ...(targetInstantiation
                                    ? { targetInstantiation }
                                    : {}),
                                kind: "assertion",
                            },
                        ],
                    });
            }
        }
        if (
            !source ||
            !union?.isUnion() ||
            this.armFieldUnions.has(this.structIdentity(union)) ||
            !union.types.some((member) => member.getProperty(field))
        )
            this.fail(node, message);
        throw new NativeRecordStorageRequired({
            // The node reads a native struct: its union's records are stored.
            ...(read
                ? { ...this.recordDemand(read, node), stored: true as const }
                : source),
            armFields: true,
        });
    }

    /**
     * An open string-keyed record converted into the closed record type of
     * the struct, whose fields would copy its entries: replays make the type
     * a view of the open record (`registerAssertedRecord`), one object.
     * Refuses with `message` otherwise.
     */
    public requireRecordView(
        structName: string,
        node: ts.Node,
        message: string,
    ): never {
        const source = this.nativeRecordSources.get(structName);
        if (!source || this.recordViews.has(this.structIdentity(source.type)))
            this.fail(node, message);
        throw new NativeRecordStorageRequired({ ...source, view: true });
    }

    /**
     * A record converted into the struct defines a property it stores as
     * data with accessors (a class getter, without an `implements` naming
     * the type): replays give the property an accessor slot.
     */
    public requireAccessorSlot(
        type: DataType<"struct">,
        name: string,
        setter: boolean,
        node: ts.Node,
        own?: "own",
    ): never {
        const source = this.nativeRecordSources.get(type.name);
        const declarations =
            source &&
            this.checker.getPropertyOfType(source.type, name)?.declarations;
        if (
            !source ||
            !declarations?.length ||
            declarations.some(
                (declaration) =>
                    this.getterProperties.has(declaration) &&
                    (!setter || this.setterProperties.has(declaration)),
            )
        )
            this.fail(
                node,
                `Property '${name}' is an accessor; the native record stores it as data.`,
            );
        throw new NativeRecordStorageRequired({
            ...source,
            accessors: [{ name, setter, ...(own ? { own: true } : {}) }],
        });
    }

    /** Whether two record types already share one record component. */
    private joined(left: ts.Type, right: ts.Type): boolean {
        const component = this.recordComponentOf(left);
        return (
            component !== undefined &&
            component === this.recordComponentOf(right)
        );
    }

    /**
     * Whether storage of a record type can hold a record lacking a field
     * the type declares: its component holds narrower records in it
     * (`RecordComponent.holdsNarrower`), so the field's own slot, not the
     * declaration, says whether a record holds it.
     */
    public mayHoldNarrower(type: ts.Type): boolean {
        return (
            this.recordComponentOf(type)?.holdsNarrower.has(
                this.instantiatedRecordOf(type) ??
                    recordIdentity(this.checker, type),
            ) === true
        );
    }

    /**
     * The component a record type's records share their layout with; a
     * generic record type's under the instantiation in force.
     */
    private recordComponentOf(type: ts.Type): RecordComponent | undefined {
        if (!this.recordComponents.size) return undefined;
        const instantiation = this.instantiatedRecordOf(type);
        return this.recordComponents.get(
            instantiation ?? recordIdentity(this.checker, type),
        );
    }

    /**
     * A generic record type naming type parameters the instantiations in
     * force substitute, as that one instantiation: its generic interface,
     * class or alias with each argument resolved (a generic argument as its
     * own instantiation), an intersection with each part resolved
     * (`H & { id: number }`), or an object literal type a generic function
     * declares (`{ key: Key }`, or a local alias of one) with every argument
     * in force. Undefined for a type no instantiation reaches, and for one
     * an argument of which does not resolve.
     */
    private instantiatedRecordOf(
        type: ts.Type,
    ): InstantiatedRecord | undefined {
        if (!this.mentionsSubstitution(type)) return undefined;
        const [declared, declaredArguments] = this.genericArguments(type);
        const literal =
            !declared &&
            ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Anonymous) !==
                0
                ? (type.aliasSymbol ?? type.symbol)
                : undefined;
        const generic = declared ?? literal;
        if (!generic) return undefined;
        const arguments_ = literal
            ? this.substitutedParameters(type)
            : declaredArguments;
        const resolved = arguments_.map((argument) => {
            const concrete = this.resolveTypeParameter(argument);
            return this.mentionsSubstitution(concrete)
                ? this.instantiatedRecordOf(concrete)
                : concrete;
        });
        return resolved.every((argument) => argument !== undefined)
            ? instantiatedRecord(generic, resolved)
            : undefined;
    }

    /** The type parameters in force a type mentions, in declaration order. */
    private substitutedParameters(type: ts.Type): ts.Type[] {
        const site = (parameter: ts.Type) => parameter.symbol.declarations?.[0];
        return [...this.substitutionsMentioned([type])].sort(
            (a, b) =>
                (site(a)?.getSourceFile().fileName ?? "").localeCompare(
                    site(b)?.getSourceFile().fileName ?? "",
                ) || (site(a)?.pos ?? 0) - (site(b)?.pos ?? 0),
        );
    }

    /**
     * The declared type of the generic record an instantiation instantiates
     * and the substitution its arguments give that type's own parameters:
     * the instantiation's fields are the declared type's, laid out under
     * it. Undefined for an intersection's, which declares no parameters,
     * and where an argument is itself an instantiation.
     */
    private instantiationLayout(
        record: InstantiatedRecord,
    ):
        | { type: ts.Type; substitution: ReadonlyMap<ts.Symbol, ts.Type> }
        | undefined {
        const { generic } = record;
        const symbol = "escapedName" in generic ? generic : generic.symbol;
        if (
            !symbol ||
            (!("escapedName" in generic) && generic.isIntersection())
        )
            return undefined;
        const declaration = symbol.declarations?.find(
            (
                node,
            ): node is
                | ts.TypeAliasDeclaration
                | ts.InterfaceDeclaration
                | ts.ClassLikeDeclaration =>
                (ts.isTypeAliasDeclaration(node) ||
                    ts.isInterfaceDeclaration(node) ||
                    ts.isClassLike(node)) &&
                node.typeParameters !== undefined,
        );
        const parameters = declaration?.typeParameters ?? [];
        const substitution = new Map<ts.Symbol, ts.Type>();
        for (const [index, parameter] of parameters.entries()) {
            const argument = record.arguments[index];
            const name = declaredSymbol(this.checker, parameter.name);
            if (!argument || "generic" in argument || !name) return undefined;
            substitution.set(name, argument);
        }
        return substitution.size > 0
            ? {
                  type:
                      "escapedName" in generic
                          ? this.checker.getDeclaredTypeOfSymbol(generic)
                          : generic,
                  substitution,
              }
            : undefined;
    }

    /**
     * The generic declaration a record type instantiates and the arguments
     * it takes: an alias's symbol, a generic interface's or class's type,
     * or an intersection itself, of its parts.
     */
    private genericArguments(
        type: ts.Type,
    ): readonly [ts.Symbol | ts.Type | undefined, readonly ts.Type[]] {
        const object = type as ts.ObjectType;
        return type.aliasSymbol && type.aliasTypeArguments?.length
            ? [type.aliasSymbol, type.aliasTypeArguments]
            : type.isIntersection()
              ? [type, type.types]
              : (object.objectFlags & ts.ObjectFlags.Reference) !== 0
                ? [
                      (type as ts.TypeReference).target,
                      this.checker.getTypeArguments(type as ts.TypeReference),
                  ]
                : [undefined, []];
    }

    /**
     * @unjournaled A pure function of the checked program and of the
     * components fixed before lowering: each component's `layoutUnion`
     * answer, by component key.
     */
    private readonly unionLayouts = new Map<string, ts.UnionType | null>();

    /**
     * The record union whose own layout a record type's component takes:
     * its one union, where that layout stores a field of every name the
     * component's shapes declare -- every arm's fields when literal tags
     * tell the arms apart (`unionArmTags`), else those every arm declares.
     * Otherwise the component's layout is the union of its shapes' fields
     * (`layoutProperties`), the unions' arms included.
     */
    private layoutUnion(
        type: ts.Type,
        node: ts.Node,
    ): ts.UnionType | undefined {
        const component = this.recordComponentOf(type);
        if (component?.unions.length !== 1) return undefined;
        let layout = this.unionLayouts.get(component.key);
        if (layout === undefined) {
            const union = component.unions[0]!;
            const arms = union.types.map((arm) =>
                this.checker.getPropertiesOfType(arm),
            );
            const tagged =
                this.unionArmTags(
                    union,
                    node,
                    this.armFieldUnions.has(this.structIdentity(union)),
                ) !== undefined;
            const held = new Set(
                arms
                    .flat()
                    .filter(
                        ({ name }) =>
                            tagged ||
                            arms.every((properties) =>
                                properties.some(
                                    (property) => property.name === name,
                                ),
                            ),
                    )
                    .map(({ name }) => name),
            );
            layout = component.shapes.every((shape) =>
                this.checker
                    .getPropertiesOfType(shape)
                    .every(
                        (property) =>
                            held.has(property.name) &&
                            !this.widensUnionField(union, shape, property),
                    ),
            )
                ? union
                : null;
            this.unionLayouts.set(component.key, layout);
        }
        return layout ?? undefined;
    }

    /**
     * Whether a shape of a union's component types `property` as a union
     * wider than the union's arms do, where no write replaces it on the
     * shape's records (`widenedUnwritten`): the union's own layout cannot
     * hold it, the component's layout of its shapes can, and the arms'
     * reads find only their own storage there.
     */
    private widensUnionField(
        union: ts.UnionType,
        shape: ts.Type,
        property: ts.Symbol,
    ): boolean {
        const unwritten = this.unwrittenField;
        if (shape === union || !unwritten) return false;
        const own = this.checker.getTypeOfSymbol(property);
        return union.types.some((arm) => {
            const declared = arm.getProperty(property.name);
            return (
                declared !== undefined &&
                widenedUnwritten(
                    this.checker,
                    own,
                    shape,
                    this.checker.getTypeOfSymbol(declared),
                    property.name,
                    unwritten,
                )
            );
        });
    }

    /**
     * A property the shapes of one layout store different ways: functions
     * of different signatures (`bind(from, variant, count)` beside
     * `bind(from, count)`), a method beside a plain value, or lists of
     * different elements (`items: number[]` beside `items: string[]`). One
     * slot holds the value of whichever shape the record is, which a read
     * selects by the type its own receiver gives the property
     * (`DataLowerer` struct reads). Each arm is a scalar, a function or
     * storage a copy shares, so a read arm is the value the slot holds.
     * Undefined for any other disagreement.
     */
    private shapeUnionField(
        values: readonly { mapped: DataType | undefined }[],
        storage: (mapped: DataType) => DataType,
    ): DataType<"union"> | undefined {
        const members: DataType[] = [];
        for (const value of values) {
            const stored = value.mapped && storage(value.mapped);
            if (
                !stored ||
                (stored.kind === "function"
                    ? stored.generic
                    : !isScalarDataType(stored) &&
                      !sharesStorageKind(stored) &&
                      !(
                          stored.kind === "struct" &&
                          this.isReferenceStruct(stored.name)
                      ))
            )
                return undefined;
            if (!members.some((member) => this.joinedStorage(member, stored)))
                members.push(stored);
        }
        return members.length > 1 ? { kind: "union", members } : undefined;
    }

    /** Synthetic own-presence slots alone do not change a method's receiver. */
    public isProxyTarget(name: string): boolean {
        const source = this.nativeRecordSources.get(name);
        return (
            !!source &&
            this.withRecordDemand(source, () =>
                this.proxyTargets.has(this.structIdentity(source.type)),
            )
        );
    }

    /** A proxy and its target retain one field layout but distinct object identities. */
    public requireProxyRecord(type: DataType<"struct">, node: ts.Node): void {
        if (
            this.isProxyTarget(type.name) &&
            this.structFields(type.name, node, "accessors").every(
                (field) => field.accessorReceiver,
            )
        )
            return;
        const source = this.nativeRecordSources.get(type.name);
        if (!source)
            this.fail(
                node,
                "A Proxy target requires a retained source record layout.",
            );
        throw new NativeRecordStorageRequired({
            ...source,
            proxy: true,
            proxyTarget: true,
        });
    }

    private registerAccessor(
        node: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,
    ): void {
        const name = staticPropertyKey(this.checker, node.name);
        if (name === undefined) return;
        const properties = ts.isGetAccessorDeclaration(node)
            ? this.getterProperties
            : this.setterProperties;
        const noteImplemented = (type: ts.Type, prototype = false): void => {
            for (const member of unionMembers(type))
                for (const declaration of this.checker.getPropertyOfType(
                    member,
                    name,
                )?.declarations ?? []) {
                    properties.add(declaration);
                    if (prototype) this.prototypeAccessors.add(declaration);
                }
        };
        if (ts.isObjectLiteralExpression(node.parent)) {
            properties.add(node);
            const contextual = this.checker.getContextualType(node.parent);
            if (contextual) noteImplemented(contextual);
            return;
        }
        if (!ts.isClassLike(node.parent) || isStaticMember(node)) return;
        for (const clause of node.parent.heritageClauses ?? [])
            if (clause.token === ts.SyntaxKind.ImplementsKeyword)
                for (const implemented of clause.types)
                    noteImplemented(
                        this.checker.getTypeAtLocation(implemented),
                        true,
                    );
    }

    /**
     * Whether a write to this property can reach an accessor slot: a getter
     * or setter defines it, or it belongs to a record view.
     */
    public isAccessorProperty(property: ts.Symbol, owner: ts.Type): boolean {
        const accessor = (symbol: ts.Symbol | undefined): boolean =>
            (symbol?.declarations ?? []).some(
                (declaration) =>
                    this.getterProperties.has(declaration) ||
                    this.setterProperties.has(declaration),
            );
        const record = this.checker.getNonNullableType(owner);
        return (
            accessor(property) ||
            // A data property shares the accessor slot of the layout its
            // record joins (`fromStructTypeInner`).
            (this.recordComponentOf(record)?.shapes.some((shape) =>
                accessor(shape.getProperty(property.name)),
            ) ??
                false) ||
            this.viewsInAccessorSlots(record)
        );
    }

    /**
     * Whether record type `record` stores its data fields in accessor slots:
     * a record view, a proxy or an instance view (`instanceViewsDemand`).
     */
    private viewsInAccessorSlots(record: ts.Type): boolean {
        const identity = this.structIdentity(record);
        return (
            this.recordViews.has(identity) ||
            this.proxyRecords.has(identity) ||
            this.instanceViewRecords.has(identity)
        );
    }

    /** Records whose accessor slots a run-time key selects, by struct name. */
    private readonly keyedSlots = new EmissionMap<
        string,
        { key: DataType<"enum">; node: ts.Node }
    >();

    /**
     * The member a run-time key of `key` selects a record's accessor slot
     * with, when every member names an accessor slot of one type: one
     * switch in the record, rather than one per keyed read or write.
     */
    public keyedSlotMember(
        structName: string,
        key: DataType<"enum">,
        node: ts.Node,
    ): string | undefined {
        const fields = this.enumMembers(key.name).map((member) =>
            this.structField(structName, member, node, "accessors"),
        );
        const [first] = fields;
        if (
            !first ||
            fields.some(
                (field) =>
                    !field.accessor || !dataTypesEqual(field.type, first.type),
            )
        )
            return undefined;
        const known = this.keyedSlots.get(structName);
        if (known && known.key.name !== key.name) return undefined;
        if (!known) this.keyedSlots.set(structName, { key, node });
        return "slot_at";
    }

    private renderKeyedSlot(definition: DataStructDefinition): string[] {
        const keyed = this.keyedSlots.get(definition.name);
        if (!keyed) return [];
        const members = this.enumMembers(keyed.key.name);
        const field = (member: string): DataStructField =>
            this.structField(definition.name, member, keyed.node, "accessors");
        return [
            `    ${this.structFieldCppType(field(members[0]!))}& slot_at(${this.cppType(keyed.key)} key) {`,
            "        switch (key) {",
            ...members.map(
                (member) =>
                    `        case ${this.enumMemberCpp(keyed.key, member, keyed.node)}: return ${field(member).name};`,
            ),
            "        }",
            '        throw std::out_of_range("Record key is not a member of its key union.");',
            "    }",
        ];
    }

    /** Whether a record type stores a field in an accessor slot. */
    public isAccessorRecordType(type: ts.Type): boolean {
        const record = this.checker.getNonNullableType(type);
        return (
            this.viewsInAccessorSlots(record) ||
            this.checker
                .getPropertiesOfType(record)
                .some((property) =>
                    (property.declarations ?? []).some(
                        (declaration) =>
                            this.getterProperties.has(declaration) ||
                            this.setterProperties.has(declaration),
                    ),
                )
        );
    }

    /** The accessors a struct field of this property holds, if any. */
    private propertyAccessor(
        property: ts.Symbol,
        view: boolean,
    ): StructFieldAccessor | undefined {
        if (view) return "get-set";
        const declarations = property.declarations ?? [];
        const get = declarations.some((declaration) =>
            this.getterProperties.has(declaration),
        );
        const set = declarations.some((declaration) =>
            this.setterProperties.has(declaration),
        );
        // A setter-only property maps as data; a record holding its setter
        // refuses where it is stored.
        if (!get) return undefined;
        return set ? "get-set" : "get";
    }

    /** @unjournaled Pure functions of the checked program: whether a declaration types a read-only array view. */
    private readonly readonlyArrayDeclarations = new WeakMap<
        ts.Declaration,
        boolean
    >();

    /**
     * Whether every declaration a field stores types it as a read-only array
     * view (`readonlyArrayType`): no array grows through the field.
     */
    public readonlyArrayField(field: DataStructField): boolean {
        const declarations = field.declarations ?? [];
        return (
            declarations.length > 0 &&
            declarations.every((declaration) => {
                let known = this.readonlyArrayDeclarations.get(declaration);
                if (known === undefined) {
                    known = readonlyArrayType(
                        this.checker,
                        this.checker.getTypeAtLocation(declaration),
                    );
                    this.readonlyArrayDeclarations.set(declaration, known);
                }
                return known;
            })
        );
    }

    /**
     * A field's native initializer from the value it stores: in an accessor
     * slot, the value is held inline. `{}` is the default value.
     */
    public structFieldInitializerCpp(
        field: DataStructField,
        cpp: string,
    ): string {
        if (!field.accessor) return cpp;
        const slot = this.structFieldCppType(field);
        return cpp === "{}" ? `${slot}{}` : `${slot}(${cpp})`;
    }

    /**
     * Marks object values stored behind another JavaScript object/container
     * as references. Copies of arrays, maps, sets, and record fields retain
     * the identity of their object-valued entries in JavaScript.
     */
    public markStoredObjectReferences(dataType: DataType): DataType {
        switch (dataType.kind) {
            case "promise":
                return dataType.result
                    ? {
                          kind: "promise",
                          result: this.markStoredObjectReferences(
                              dataType.result,
                          ),
                      }
                    : dataType;
            case "product":
                return {
                    kind: "product",
                    elements: dataType.elements.map((element) =>
                        this.markStoredObjectReferences(element),
                    ),
                };
            case "union":
                return {
                    kind: "union",
                    members: dataType.members.map((member) =>
                        this.markStoredObjectReferences(member),
                    ),
                };
            case "struct":
                if (
                    !this.referenceStructNames.has(dataType.name) &&
                    this.emittedNamedTypes.has(dataType.name)
                ) {
                    const demand = this.nativeRecordSources.get(dataType.name);
                    if (demand) throw new NativeRecordStorageRequired(demand);
                }
                this.referenceStructNames.add(dataType.name);
                return dataType;
            case "optional": {
                const inner = this.markStoredObjectReferences(dataType.inner);
                return inner.kind === "struct" &&
                    this.isReferenceStruct(inner.name)
                    ? inner
                    : { ...dataType, inner };
            }
            case "tagged":
                return {
                    kind: "tagged",
                    inner: this.markStoredObjectReferences(dataType.inner),
                };
            case "vector":
            case "span": {
                const element = this.markStoredObjectReferences(
                    dataType.element,
                );
                return {
                    kind: "vector",
                    element,
                };
            }
            case "enummap":
                return {
                    ...dataType,
                    element: this.markStoredObjectReferences(dataType.element),
                };
            case "iterator":
            case "arguments":
            case "set":
                return {
                    ...dataType,
                    element: this.markStoredObjectReferences(dataType.element),
                };
            case "map":
                return {
                    ...dataType,
                    key: this.markStoredObjectReferences(dataType.key),
                    value: this.markStoredObjectReferences(dataType.value),
                };
            default:
                return dataType;
        }
    }

    /** Engine table slots are identities only together with their owning engine. */
    public collectionKeyStorage(type: DataType, source?: ts.Type): DataType {
        if (source && type.kind !== "json" && type.kind !== "tagged") {
            const absent = nullability(this.resolveTypeParameter(source));
            if (absent.null && absent.undefined)
                return {
                    kind: "tagged",
                    inner: this.engineOwnedStorage(type),
                };
        }
        return this.engineOwnedStorage(type);
    }

    /** Resource slots retain their actual engine across storage boundaries. */
    public engineOwnedStorage(type: DataType): DataType {
        switch (type.kind) {
            case "handle":
                return isEngineScopedHandleKind(type.handle)
                    ? { ...type, ownedEngine: true }
                    : type;
            case "optional":
            case "tagged":
                return {
                    ...type,
                    inner: this.engineOwnedStorage(type.inner),
                };
            case "union":
                return {
                    ...type,
                    members: type.members.map((member) =>
                        this.engineOwnedStorage(member),
                    ),
                };
            default:
                return type;
        }
    }

    public requiresEngineParameterStorage(
        declaration: ts.ParameterDeclaration,
    ): boolean {
        return this.storage.engineOwners.has(declaration);
    }

    /** A parameter's storage: one whose resources need their engine stores it. */
    public engineParameterStorage(
        declaration: ts.Node | undefined,
        type: DataType,
    ): DataType {
        return declaration &&
            ts.isParameter(declaration) &&
            this.requiresEngineParameterStorage(declaration)
            ? this.collectionKeyStorage(type)
            : type;
    }

    /** A parameter or field whose resources need their engine stores it. */
    public requireEngineOwnerStorage(
        declaration: ts.Declaration | undefined,
    ): void {
        if (
            declaration &&
            isEngineOwnerStorageDeclaration(declaration) &&
            !this.storage.engineOwners.has(declaration)
        )
            this.requireEngineOwner(declaration);
    }

    public requireEngineFieldStorage(
        field: DataStructField,
        node: ts.Node,
        elements = false,
    ): void {
        if (
            dataTypesEqual(
                field.type,
                elements
                    ? this.engineOwnedFieldStorage(field.type)
                    : this.collectionKeyStorage(field.type),
            )
        )
            return;
        const owners = (field.declarations ?? []).filter(
            isEngineOwnerStorageDeclaration,
        );
        // A field whose owner the storage took after this attempt laid it
        // out (a survey pass takes demands as it lowers) raises that demand
        // again, for a layout built with it.
        const owner =
            owners.find(
                (declaration) => !this.storage.engineOwners.has(declaration),
            ) ??
            owners.find((declaration) =>
                this.storage.takenDuringAttempt(declaration),
            );
        if (owner) {
            this.requireEngineOwner(owner);
            return;
        }
        this.fail(
            node,
            `Resource field '${field.sourceName}' requires represented engine owner storage.`,
        );
    }

    /**
     * `requireEngineFieldStorage` for each field one store writes, at the
     * node writing it (`nodeOf`), in order. A field's storage depends on its own
     * declarations alone, so the store demands every field that needs its
     * engine in one replay; a field that refuses ends the scan, as the
     * store would. `elements` as `requireEngineFieldStorage` takes it.
     */
    public requireEngineFieldsStorage(
        fields: readonly DataStructField[],
        nodeOf: (field: DataStructField) => ts.Node,
        elements = false,
    ): void {
        const demands: EngineOwnerStorageRequired[] = [];
        for (const field of fields) {
            try {
                this.requireEngineFieldStorage(field, nodeOf(field), elements);
            } catch (error) {
                if (!(error instanceof EngineOwnerStorageRequired)) {
                    if (demands.length === 0) throw error;
                    break;
                }
                demands.push(error);
            }
        }
        const [first, ...others] = demands;
        if (first) throw first.joinedWith(others);
    }

    /** A reached native-handle assertion settles an otherwise erased field's layout. */
    public requireAssertedHandleFieldStorage(
        expression: ts.Expression,
        target: DataType,
    ): void {
        const present =
            target.kind === "optional" || target.kind === "tagged"
                ? target.inner
                : target;
        if (present.kind !== "handle") return;
        const declaration = this.readFieldDeclaration(expression);
        if (declaration)
            this.requireWrittenHandleFieldStorage(
                declaration,
                target,
                expression,
            );
    }

    /** Whether an expression reads a record field the program types `unknown`. */
    public isErasedFieldRead(expression: ts.Expression): boolean {
        const declaration = this.readFieldDeclaration(expression);
        return (
            declaration !== undefined &&
            (ts.isPropertySignature(declaration) ||
                ts.isPropertyDeclaration(declaration)) &&
            (this.checker.getTypeAtLocation(declaration).flags &
                ts.TypeFlags.Unknown) !==
                0
        );
    }

    /** The one declaration of the field an access or a destructured binding reads. */
    private readFieldDeclaration(
        expression: ts.Expression,
    ): ts.Declaration | undefined {
        const access = unwrapExpression(expression);
        const property =
            ts.isPropertyAccessExpression(access) ||
            ts.isElementAccessExpression(access)
                ? accessedPropertySymbol(this.checker, access)
                : ts.isIdentifier(access)
                  ? this.destructuredField(access)
                  : undefined;
        return property?.declarations?.length === 1
            ? property.declarations[0]
            : undefined;
    }

    /**
     * The key storage of an erased collection (`erasedCollection`): the
     * handle a written key settled it with (`requireWrittenHandleFieldStorage`
     * on its declaration), or else the one native handle type, present or
     * optional, its lookups' keys are typed with. Those handles are every key
     * it can hold, compared by identity as JavaScript compares objects.
     */
    private erasedCollectionKeyStorage(
        node: ts.Node,
        collection: ErasedCollectionKind,
    ): DataType | undefined {
        const erased = this.erasedCollection(node, collection);
        if (!erased) return undefined;
        const written = this.storage.assertedHandleFields.get(
            erased.declaration,
        );
        if (written) return written;
        const { keys } = erased;
        const types = keys.map((key) =>
            this.fromStoredTsType(this.checker.getTypeAtLocation(key), key),
        );
        const handle = presentDataType(types[0]);
        if (
            handle?.kind !== "handle" ||
            !types.every((type) => {
                const inner = presentDataType(type);
                return inner !== undefined && dataTypesEqual(inner, handle);
            })
        )
            return undefined;
        return types.some((type) => type?.kind === "optional")
            ? { kind: "optional", inner: handle }
            : handle;
    }

    /**
     * The declaration of the erased collection whose key the argument
     * `index` of `call` looks up (`receiver.has(key)`), if any.
     */
    public erasedCollectionKeyDeclaration(
        call: ts.CallLikeExpression,
        index: number,
    ): ts.VariableDeclaration | undefined {
        if (index !== 0 || !ts.isCallExpression(call)) return undefined;
        const access = call.expression;
        if (!ts.isPropertyAccessExpression(access)) return undefined;
        const collection = erasedCollectionKind(
            this.checker,
            this.checker.getTypeAtLocation(access.expression),
        );
        return collection &&
            ERASED_COLLECTION_LOOKUPS[collection].includes(access.name.text)
            ? this.erasedCollection(access.expression, collection)?.declaration
            : undefined;
    }

    /**
     * A `const c = new Map<K, V>()` or `new Set<K>()` with `unknown` or
     * `object` keys that `node` names (its name, its declaration or its
     * initializer), whose only uses look keys up
     * (`ERASED_COLLECTION_LOOKUPS`), besides `size` and `clear`: the keys
     * those lookups take are every key it can hold.
     */
    private erasedCollection(
        node: ts.Node,
        collection: ErasedCollectionKind,
    ):
        | {
              readonly declaration: ts.VariableDeclaration;
              readonly keys: readonly ts.Expression[];
          }
        | undefined {
        const symbol = ts.isIdentifier(node)
            ? resolvedSymbol(this.checker, node)
            : ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
              ? resolvedSymbol(this.checker, node.name)
              : ts.isNewExpression(node) &&
                  ts.isVariableDeclaration(node.parent) &&
                  ts.isIdentifier(node.parent.name)
                ? resolvedSymbol(this.checker, node.parent.name)
                : undefined;
        const declaration = symbol?.valueDeclaration;
        if (
            !declaration ||
            !ts.isVariableDeclaration(declaration) ||
            !ts.isIdentifier(declaration.name) ||
            variableKind(declaration.parent) !== "const" ||
            !declaration.initializer ||
            !ts.isNewExpression(unwrapExpression(declaration.initializer)) ||
            erasedCollectionKind(
                this.checker,
                this.checker.getTypeAtLocation(declaration.name),
            ) !== collection
        )
            return undefined;
        let keys = erasedCollectionKeys.get(symbol);
        if (keys === undefined) {
            const found: ts.Expression[] = [];
            let closed = true;
            const visit = (child: ts.Node): void => {
                if (!closed) return;
                if (
                    ts.isIdentifier(child) &&
                    child !== declaration.name &&
                    resolvedSymbol(this.checker, child) === symbol
                ) {
                    const access = child.parent;
                    const call = access.parent;
                    if (
                        ts.isPropertyAccessExpression(access) &&
                        access.expression === child &&
                        ERASED_COLLECTION_LOOKUPS[collection].includes(
                            access.name.text,
                        ) &&
                        ts.isCallExpression(call) &&
                        call.expression === access &&
                        call.arguments[0]
                    )
                        found.push(call.arguments[0]);
                    else if (
                        !ts.isPropertyAccessExpression(access) ||
                        access.expression !== child ||
                        !["size", "clear"].includes(access.name.text)
                    )
                        closed = false;
                    return;
                }
                ts.forEachChild(child, visit);
            };
            visit(declaration.parent.parent.parent);
            keys = closed ? found : [];
            erasedCollectionKeys.set(symbol, keys);
        }
        return keys.length > 0 ? { declaration, keys } : undefined;
    }

    /**
     * The field a `const` destructuring binding holds (`const { view } =
     * entry`, `for (const { view } of entries)`): the member its pattern
     * reads. A default, a rest or a computed key holds something else.
     */
    private destructuredField(
        identifier: ts.Identifier,
    ): ts.Symbol | undefined {
        const element = resolvedSymbol(
            this.checker,
            identifier,
        )?.valueDeclaration;
        if (
            !element ||
            !ts.isBindingElement(element) ||
            element.initializer ||
            element.dotDotDotToken ||
            !ts.isObjectBindingPattern(element.parent) ||
            variableKind(element) !== "const"
        )
            return undefined;
        const key = bindingElementKey(element);
        return key === undefined
            ? undefined
            : this.checker.getTypeAtLocation(element.parent).getProperty(key);
    }

    /**
     * A native handle written to an erased record field (`unknown`),
     * parameter (`unknown` or `object`) or collection key
     * (`erasedCollection`) settles that storage's layout as an assertion
     * would: it keeps the handle. A parameter's `null` and
     * `undefined` members make it optional.
     */
    public requireWrittenHandleFieldStorage(
        declaration: ts.Declaration,
        target: DataType,
        node: ts.Node,
    ): void {
        const present =
            target.kind === "optional" || target.kind === "tagged"
                ? target.inner
                : target;
        if (
            present.kind !== "handle" ||
            !this.isErasedHandleStorage(declaration)
        )
            return;
        const absent = ts.isParameter(declaration)
            ? nullability(this.checker.getTypeAtLocation(declaration))
            : undefined;
        const storage =
            this.erasedArrayStorage(declaration, present) ??
            this.engineOwnedStorage(
                absent?.null || absent?.undefined
                    ? this.nullableType(present, !absent.null)
                    : target,
            );
        const known = this.storage.assertedHandleFields.get(declaration);
        if (!known || erasedFieldWidens(known, storage))
            throw new AssertedHandleFieldStorageRequired(declaration, storage);
        if (!erasedFieldHolds(known, storage))
            this.fail(
                node,
                "An erased field or parameter holds incompatible native handles.",
            );
    }

    /**
     * Whether a declaration is storage a native handle can settle: a record
     * field typed `unknown`, a program parameter, not a rest one, typed
     * `unknown` or `object` besides `null` and `undefined`, or an erased
     * collection's keys (`erasedCollection`).
     */
    private isErasedHandleStorage(
        declaration: ts.Declaration,
    ): declaration is ErasedHandleStorage {
        const type = this.checker.getTypeAtLocation(declaration);
        if (ts.isVariableDeclaration(declaration)) {
            const collection = erasedCollectionKind(this.checker, type);
            return (
                collection !== undefined &&
                this.erasedCollection(declaration, collection) !== undefined
            );
        }
        if (this.erasedArrayShape(declaration)) return true;
        if (
            ts.isPropertySignature(declaration) ||
            ts.isPropertyDeclaration(declaration)
        )
            return (type.flags & ts.TypeFlags.Unknown) !== 0;
        return (
            ts.isParameter(declaration) &&
            !declaration.dotDotDotToken &&
            !declaration.getSourceFile().isDeclarationFile &&
            ((type.flags & ts.TypeFlags.Unknown) !== 0 ||
                holdsObjectKeyword(type))
        );
    }

    /**
     * The shape of the array a program declaration (a binding, a parameter,
     * not a rest one, or a record field) is typed, when its elements are
     * `unknown` or `object` where it is lowered. A binding's elements take
     * the handles written to it as a dynamic binding's (`{ elements }`); a
     * parameter's or a field's as erased storage
     * (`requireWrittenHandleFieldStorage`).
     */
    public erasedArrayShape(
        declaration: ts.Declaration,
    ): ArrayShape | undefined {
        if (
            declaration.getSourceFile().isDeclarationFile ||
            !(
                ts.isVariableDeclaration(declaration) ||
                ts.isPropertySignature(declaration) ||
                ts.isPropertyDeclaration(declaration) ||
                (ts.isParameter(declaration) && !declaration.dotDotDotToken)
            )
        )
            return undefined;
        const shape = arrayShape(
            this.checker,
            this.checker.getTypeAtLocation(declaration),
        );
        if (!shape || shape.tuple) return undefined;
        // A type parameter no substitution replaces here stands for its
        // constraint, and for `unknown` without one.
        const resolved = this.resolveTypeParameter(shape.element);
        const element =
            (resolved.flags & ts.TypeFlags.TypeParameter) !== 0
                ? this.checker.getBaseConstraintOfType(resolved)
                : resolved;
        return !element ||
            (element.flags & ts.TypeFlags.Unknown) !== 0 ||
            holdsObjectKeyword(element)
            ? shape
            : undefined;
    }

    /**
     * The storage of an erased array parameter or field
     * (`erasedArrayShape`) whose elements a reached write gives one native
     * `handle` kind: its own array layout, each element held as an array
     * of that handle holds it, by identity.
     */
    private erasedArrayStorage(
        declaration: ts.Declaration,
        handle: DataType,
    ): DataType | undefined {
        const shape =
            !ts.isVariableDeclaration(declaration) &&
            this.erasedArrayShape(declaration);
        return shape
            ? arrayLayout(shape.mutable, this.arrayElementOf(handle))
            : undefined;
    }

    /** The storage an erased array a written handle settled has where `node` names it. */
    private erasedArrayDemand(node: ts.Node): DataType | undefined {
        const declaration = this.arraySources?.declarationOf(node);
        return declaration && this.erasedArrayShape(declaration)
            ? this.storage.assertedHandleFields.get(declaration)
            : undefined;
    }

    /** The handle storage a reached use settled an erased parameter with. */
    public assertedParameterStorage(
        declaration: ts.ParameterDeclaration,
    ): DataType | undefined {
        return this.storage.assertedHandleFields.get(declaration);
    }

    private assertedHandleFieldStorage(
        node: ts.Node,
        property?: ts.Symbol,
    ): DataType | undefined {
        const named = declarationNamed(node);
        const declaration =
            property?.declarations?.length === 1
                ? property.declarations[0]
                : ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)
                  ? node
                  : named &&
                      (ts.isPropertySignature(named) ||
                          ts.isPropertyDeclaration(named))
                    ? named
                    : undefined;
        return (
            declaration && this.storage.assertedHandleFields.get(declaration)
        );
    }

    private engineFieldStorage(
        type: DataType,
        declarations: readonly ts.Declaration[] | undefined,
    ): DataType {
        return declarations?.some((declaration) =>
            this.storage.engineOwners.has(declaration),
        )
            ? this.engineOwnedFieldStorage(type)
            : type;
    }

    /** An owned resource field's storage; an array of resources owns each element. */
    private engineOwnedFieldStorage(type: DataType): DataType {
        return type.kind === "vector" || type.kind === "span"
            ? { ...type, element: this.engineOwnedStorage(type.element) }
            : this.collectionKeyStorage(type);
    }

    /**
     * The named records a named record type holds in its fields, for one
     * that takes a layout only where it is stored (a field holds an anonymous
     * record of methods): wherever it is stored they are behind its object,
     * so they take reference storage before a value of theirs is emitted by
     * value. Each is a named type its own `named-type` site already mapped.
     */
    public markHeldNamedRecords(type: ts.Type, node: ts.Node): void {
        for (const property of this.checker.getPropertiesOfType(type)) {
            const held = this.checker.getNonNullableType(
                this.checker.getTypeOfSymbol(property),
            );
            if (
                !isPlainRecord(this.checker, held) ||
                declaredRecordName(held) === undefined
            )
                continue;
            const mapped = this.fromTsType(held, node);
            if (mapped?.kind === "struct")
                this.markStoredObjectReferences(mapped);
        }
    }

    /** Resolve ownership demands before any earlier initializer or alias is emitted. */
    public predeclareOwnedRecord(demand: NativeRecordStorageDemand): void {
        this.withRecordDemand(demand, () => {
            const type = this.withClassDemand(demand.stored === true, () =>
                this.fromTsType(demand.type, demand.node),
            );
            if (
                type?.kind === "map" &&
                type.dictionary &&
                (demand.documentDictionary
                    ? type.value.kind === "json"
                    : demand.dictionary)
            )
                return;
            if (demand.native && isNativeStructuralView(type)) return;
            // Another demand in this joined component may already require a document.
            if (
                type?.kind === "json" &&
                this.documentRecords.has(this.structIdentity(demand.type))
            )
                return;
            if (type?.kind !== "struct") {
                const shared = this.unsharedLayoutClass(demand.type);
                if (shared) throw shared;
                this.fail(
                    demand.node,
                    `Demanded record no longer has a native object representation: ${this.unrepresentedPart(demand.type, demand.node, true)}.`,
                );
            }
            this.markStoredObjectReferences(type);
        });
    }

    /**
     * The demand sharing a class whose instances a demanded record's layout
     * holds where no replay shares it yet, which leaves that field with no
     * storage: storing an instance in the record shares the class, as a
     * lowered store of one does (`requireSharedClass`).
     */
    private unsharedLayoutClass(
        record: ts.Type,
    ): SharedClassStorageRequired | undefined {
        const seen = new Set<ts.Type>();
        for (let current = record; !seen.has(current);) {
            seen.add(current);
            const unstored =
                this.unstoredLayoutProperties.get(current) ??
                this.unstoredLayoutProperties.get(
                    this.checker.getNonNullableType(current),
                );
            if (!unstored || unstored.reason) return undefined;
            for (const part of presentMembers(unstored.type)) {
                const declaration = classInstanceDeclaration(part);
                if (declaration) return this.sharedClassDemand(declaration);
            }
            current = unstored.type;
        }
        return undefined;
    }

    /** Map in the generic frames and storage mode a record was demanded in. */
    private withRecordDemand<T>(
        demand: NativeRecordStorageDemand,
        work: () => T,
    ): T {
        return this.withDynamicJsonTypes(
            demand.dynamicJsonStorage === true,
            () => this.withTypeArgumentFrames(demand.frames, work),
        );
    }

    /** Map a checker type and retain its source for a later ownership demand. */
    public fromTsType(type: ts.Type, node: ts.Node): DataType | undefined {
        if (
            this.recordComponents.size &&
            (type.flags & RECORD_TYPE_FLAGS) !== 0
        ) {
            // A record of a component holding a union takes the union's layout.
            const layout = this.layoutUnion(type, node);
            if (
                layout &&
                layout !== type &&
                !this.resolvingLayouts.has(layout)
            ) {
                this.resolvingLayouts.add(layout);
                try {
                    const held = this.fromTsType(layout, node);
                    if (held?.kind === "struct")
                        this.requireUnionHolds(held, type, node);
                    return held;
                } finally {
                    this.resolvingLayouts.delete(layout);
                }
            }
        }
        const mapped = this.mapTsType(type, node);
        if (
            mapped?.kind === "struct" &&
            !this.nativeRecordSources.has(mapped.name)
        ) {
            // The struct is the type's present part (an optional field's
            // `T | undefined` maps to T's struct): demands name that type.
            this.nativeRecordSources.set(
                mapped.name,
                this.recordDemand(this.checker.getNonNullableType(type), node),
            );
        }
        // A method parameter a demand retyped stores the numeric arrays its
        // calls pass (`NumericSlotStorageRequired`) wherever its declared
        // `ArrayLike<number>` position is typed; other types it locates keep
        // their storage.
        const named = declarationNamed(node);
        const parameter = ts.isParameter(node)
            ? node
            : named && ts.isParameter(named)
              ? named
              : undefined;
        const kinds = parameter && this.storage.numericSlots.get(parameter);
        return (
            (mapped &&
                kinds &&
                withNumericSlotStorage(
                    this.checker,
                    type,
                    mapped,
                    numericSlotStorage(kinds),
                )) ||
            mapped
        );
    }

    /**
     * A demand for records of `type` met at `node`, in the generic
     * environment and mapping mode lowering is in.
     */
    private recordDemand(
        type: ts.Type,
        node: ts.Node,
    ): NativeRecordStorageDemand {
        const instantiation = this.instantiatedRecordOf(type);
        return {
            identity: this.structIdentity(type),
            ...(instantiation ? { instantiation } : {}),
            type,
            node,
            frames: this.typeArgumentFrames().map((frame) => new Map(frame)),
            ...(this.classDemanded ? { stored: true as const } : {}),
            ...(this.dynamicJsonStorage
                ? { dynamicJsonStorage: true as const }
                : {}),
        };
    }

    /**
     * A record of an instantiation stored as a component's struct where
     * instantiations of its generic record lay their own fields out beside
     * the shapes (`RecordComponent.instantiated`) joins the component as
     * they did, before any conversion copies it: its own fields join the
     * one layout theirs take, rather than being converted to another
     * instantiation's storage. The `expression` stored, its own and
     * contextual types, names the records.
     */
    public joinInstantiationBeside(
        sourceType: DataType<"struct">,
        targetType: DataType<"struct">,
        expression: ts.Expression | undefined,
    ): void {
        const source = this.storedRecordSource(
            sourceType,
            expression && this.checker.getTypeAtLocation(expression),
            expression,
        );
        const target = this.storedRecordSource(
            targetType,
            expression && this.checker.getContextualType(expression),
            expression,
        );
        if (source && target)
            this.requireBesideJoin(
                source,
                this.checker.getNonNullableType(source.type),
                this.checker.getNonNullableType(target.type),
            );
    }

    /**
     * Demands that `record`, an instantiation met as or through
     * `target`'s struct, join `target`'s component where instantiations of
     * its generic record lay their fields out beside the component's shapes
     * (`joinInstantiationBeside`); nothing otherwise.
     */
    private requireBesideJoin(
        source: NativeRecordStorageDemand,
        record: ts.Type,
        target: ts.Type,
    ): void {
        const beside = this.recordComponentOf(target)?.instantiated;
        if (!beside?.length) return;
        const instantiated = this.recordInstantiation(source, record);
        if (
            !instantiated ||
            !beside.some(
                (identity) => identity.generic === instantiated.generic,
            ) ||
            beside.includes(instantiated) ||
            this.demandedJoins
                .get(record)
                ?.some(
                    (join) =>
                        join.target === target &&
                        join.sourceInstantiation === instantiated,
                )
        )
            return;
        this.requireJoin({
            ...source,
            type: record,
            joins: [
                {
                    source: record,
                    target,
                    sourceInstantiation: instantiated,
                    kind: "value",
                },
            ],
        });
    }

    /**
     * A record the program may still reach, stored as another record type.
     * JavaScript keeps one object under both types. A native copy is kept
     * only where nothing in the program can tell it from that object
     * (`recordCopyObservation`): records read out of a shared array
     * (`sharedArray`) never are, except for a call lending a copy to a
     * callee that only reads it (`lentForCall`); a copy handed to a call as
     * `argument` needs only the call's writes; a source lacking a field the
     * target requires (`lackedField`) has no copy at all. The `stored`
     * expression's own and contextual types name the two records. Otherwise
     * the two types join one record component (`record-components.ts`)
     * through a storage replay, after which both map to one struct and no
     * conversion is left;
     * types no one layout holds (`layoutsCompatible`; a union's layout,
     * `requireUnionHolds`), or still separate after their join, refuse,
     * naming the types.
     */
    public storeRecordAs(
        sourceType: DataType<"struct">,
        targetType: DataType<"struct">,
        node: ts.Node,
        observation: RecordObservationContext,
        {
            sharedArray = false,
            lentForCall = false,
            argument,
            stored,
        }: {
            sharedArray?: boolean;
            lentForCall?: boolean;
            argument?: ts.Node | undefined;
            stored?: ts.Expression | undefined;
        } = {},
    ): void {
        // The stored expression's own and contextual types name the stored
        // records (`storedRecordSource`).
        const expression =
            stored ??
            (argument && ts.isExpression(argument) ? argument : undefined);
        const source = this.storedRecordSource(
            sourceType,
            expression && this.checker.getTypeAtLocation(expression),
            expression,
        );
        const target = this.storedRecordSource(
            targetType,
            expression && this.checker.getContextualType(expression),
            expression,
        );
        const sourceFields = this.structFields(
            sourceType.name,
            node,
            "accessors",
        );
        const targetFields = this.structFields(
            targetType.name,
            node,
            "accessors",
        );
        // A nullable record type stores the records of its present type.
        const sourceRecord =
            source && this.checker.getNonNullableType(source.type);
        const targetRecord =
            target && this.checker.getNonNullableType(target.type);
        if (source && sourceRecord && targetRecord)
            this.requireBesideJoin(source, sourceRecord, targetRecord);
        const union = targetRecord?.isUnion() === true;
        const lacked = lackedField(sourceFields, targetFields);
        const split = targetFields.find((field) => {
            const from = sourceFields.find(
                (candidate) => candidate.sourceName === field.sourceName,
            );
            return (
                from !== undefined &&
                // A boxed instance keeps its object in a document: no split.
                typedSideOfDocument(from.type, field.type, () => false) !==
                    undefined
            );
        });
        // A union view of a stored record always shares its layout.
        const observed =
            !source || !target
                ? "its record types have no checked source"
                : lacked
                  ? `its records lack '${lacked.sourceName}'`
                  : split
                    ? `a copy splits the one object '${split.sourceName}' holds`
                    : sharedArray
                      ? "the array holding them is one shared array"
                      : sourceType.name !== targetType.name &&
                          [...sourceFields, ...targetFields].some(
                              (field) => field.accessorReceiver,
                          )
                        ? "receiver-aware property slots retain their owner"
                        : union && this.isReferenceStruct(sourceType.name)
                          ? "a union view shares its arm's storage"
                          : recordCopyObservation(
                                observation,
                                source.type,
                                target.type,
                                targetFields.map((field) => field.sourceName),
                                sourceFields.some(
                                    (field) =>
                                        !targetFields.some(
                                            (candidate) =>
                                                candidate.sourceName ===
                                                field.sourceName,
                                        ),
                                ),
                                argument,
                            );
        // A copy lent to a callee that only reads it lives for the call.
        if (observed === undefined || (lentForCall && !lacked && !split))
            return;
        this.requireSharedValueViews(sourceType, targetType);
        const sourceByName = new Map(
            sourceFields.map((field) => [field.sourceName, field]),
        );
        const callableFields = targetFields.flatMap((target) => {
            const source = sourceByName.get(target.sourceName);
            return source ? [{ source: source.type, target: target.type }] : [];
        });
        if (this.joinCallableRecordTypes(callableFields)) return;
        const kind: RecordJoin["kind"] = sharedArray
            ? "element"
            : isTypeAssertion(node)
              ? "assertion"
              : "value";
        const join =
            source && target && sourceRecord && targetRecord
                ? this.recordJoin(
                      source,
                      sourceRecord,
                      sourceType.name,
                      target,
                      targetRecord,
                      targetType.name,
                      kind,
                  )
                : undefined;
        // A join an earlier replay demanded that left the two apart refuses.
        const demanded = (join: RecordJoin): boolean =>
            this.demandedJoins
                .get(join.source)
                ?.some(
                    (earlier) =>
                        earlier.target === join.target &&
                        earlier.sourceInstantiation ===
                            join.sourceInstantiation &&
                        earlier.targetInstantiation ===
                            join.targetInstantiation &&
                        earlier.kind === join.kind,
                ) === true;
        if (source && sourceRecord && targetRecord && join && !demanded(join)) {
            const { sourceInstantiation, targetInstantiation } = join;
            // A record stored as a union, or a union's record stored as
            // another record type, keeps its fields in the union's layout
            // (or in one the union shares with it); two unions, or two
            // records, take one layout of all their shapes.
            const sourceUnion = sourceRecord.isUnion();
            if (union !== sourceUnion)
                this.requireUnionHolds(
                    union ? targetType : sourceType,
                    union ? sourceRecord : targetRecord,
                    node,
                    true,
                );
            // Every property any arm declares takes one storage in the
            // joined layout, including those the union's own fields omit;
            // two instantiations of one generic record, the storage their
            // structs give it. A field one record types wider than the
            // other is one slot where no write replaces it through the
            // wider records.
            const generic = this.genericArguments(sourceRecord)[0];
            if (
                sourceInstantiation ||
                targetInstantiation ||
                (generic !== undefined &&
                    generic === this.genericArguments(targetRecord)[0])
                    ? union !== sourceUnion ||
                      this.structLayoutsCompatible(sourceFields, targetFields)
                    : layoutsCompatible(
                          this.checker,
                          sourceRecord,
                          targetRecord,
                          this.unwrittenField,
                      )
            ) {
                this.requireJoin({
                    ...source,
                    type: sourceRecord,
                    joins: [join],
                });
                return;
            }
            // A fresh literal's records the program reads only as the
            // target type are built in the target's layout: one object.
            if (
                !union &&
                !sourceUnion &&
                !sourceInstantiation &&
                !targetInstantiation &&
                !this.demandedJoins
                    .get(sourceRecord)
                    ?.some(
                        (join) =>
                            join.target === targetRecord &&
                            join.kind === "construction",
                    ) &&
                this.constructedAsTarget(
                    sourceRecord,
                    targetRecord,
                    observation,
                )
            ) {
                this.requireJoin({
                    ...source,
                    type: sourceRecord,
                    joins: [
                        {
                            source: sourceRecord,
                            target: targetRecord,
                            kind: "construction",
                        },
                    ],
                });
                return;
            }
        }
        return this.fail(
            node,
            `A '${source ? this.checker.typeToString(source.type) : sourceType.name}' record stored as '${target ? this.checker.typeToString(target.type) : targetType.name}' would be a copy of the one object JavaScript keeps, and ${observed}; no shared layout holds both record types.`,
        );
    }

    /**
     * Whether records of an object literal's type (its symbol declared by
     * literals alone) can be built in a plain target record's layout: the
     * target declares each of its
     * properties, and nothing reads, writes, enumerates or copies them
     * through the literal's own type (`observedUnderOwnType`).
     */
    private constructedAsTarget(
        literal: ts.Type,
        target: ts.Type,
        observation: RecordObservationContext,
    ): boolean {
        const declarations = literal.getSymbol()?.declarations ?? [];
        return (
            declarations.length > 0 &&
            declarations.every(ts.isObjectLiteralExpression) &&
            isPlainRecord(this.checker, target) &&
            this.checker
                .getPropertiesOfType(literal)
                .every(
                    (property) =>
                        this.checker.getPropertyOfType(
                            target,
                            property.name,
                        ) !== undefined,
                ) &&
            !observedUnderOwnType(observation, literal)
        );
    }

    /**
     * Shared records and arrays retain nested records through one dictionary
     * or document view. A field one record stores as a dynamic value and the
     * other as an array or map holds one object in JavaScript: the record
     * storing it typed takes the document layout, which holds that value,
     * or, where its type declares a method or an accessor, stores just that
     * field as a document. A field the other holds as a boxed instance (a
     * class's, `documentHoldsBoxed`) is stored as a document alone, which
     * holds the instance itself.
     */
    public requireSharedValueViews(source: DataType, target: DataType): void {
        const seen = new Set<string>();
        const boxed = this.holdsBoxedInstance;
        const compare = (a: DataType, b: DataType): void => {
            const left = fieldStorage(a),
                right = fieldStorage(b);
            const key = `${this.typeKey(left)}:${this.typeKey(right)}`;
            if (seen.has(key) || dataTypesEqual(left, right)) return;
            seen.add(key);
            const project = (record: DataType, view: DataType): void => {
                if (record.kind !== "struct") return;
                const demand =
                    view.kind === "map" &&
                    view.dictionary &&
                    view.key.kind === "string"
                        ? this.dictionaryRecordDemand(record.name, view.value)
                        : view.kind === "json"
                          ? this.documentRecordDemand(record.name)
                          : undefined;
                if (demand) throw new NativeRecordStorageRequired(demand);
            };
            project(left, right);
            project(right, left);
            if (
                (left.kind === "vector" || left.kind === "span") &&
                (right.kind === "vector" || right.kind === "span")
            )
                compare(left.element, right.element);
            if (left.kind === "struct" && right.kind === "struct")
                fields(
                    this.structsByName.get(left.name)?.fields ?? [],
                    this.structsByName.get(right.name)?.fields ?? [],
                    left.name,
                    right.name,
                );
            // One function under both types takes and returns one value.
            if (
                left.kind === "function" &&
                right.kind === "function" &&
                !left.generic &&
                !right.generic &&
                left.parameters.length === right.parameters.length
            ) {
                left.parameters.forEach((parameter, index) =>
                    compare(parameter, right.parameters[index]!),
                );
                if (left.result && right.result)
                    compare(left.result, right.result);
            }
        };
        const fields = (
            left: readonly DataStructField[],
            right: readonly DataStructField[],
            leftRecord: string,
            rightRecord: string,
        ): void => {
            const sources = new Map(
                left.map((field) => [field.sourceName, field]),
            );
            for (const field of right) {
                const from = sources.get(field.sourceName);
                if (!from) continue;
                const side = typedSideOfDocument(from.type, field.type, boxed);
                const typed =
                    side === "stored"
                        ? rightRecord
                        : side === "held"
                          ? leftRecord
                          : undefined;
                // A `readonly` field typed `object` reads the object the
                // typed record stores (`readsHeldObject`): their join keeps
                // it, no document.
                const viewing =
                    typed === rightRecord ? leftRecord : rightRecord;
                if (
                    typed &&
                    this.readsHeldObjectField(viewing, field.sourceName)
                )
                    continue;
                // A document holds no method or accessor: a record type
                // declaring one keeps its native layout, the field the
                // document holds stored as a document; so does a field
                // holding a boxed instance, which a document holds as
                // itself.
                const demand =
                    typed &&
                    (this.declaresBehavior(typed) ||
                    boxed(
                        fieldStorage(
                            side === "stored" ? field.type : from.type,
                        ),
                    )
                        ? this.documentFieldDemand(typed, field.sourceName)
                        : this.documentRecordDemand(typed));
                if (demand) throw new NativeRecordStorageRequired(demand);
                compare(from.type, field.type);
            }
        };
        compare(source, target);
    }

    /**
     * Whether one layout can store two structs' common fields, each in one
     * storage (`joinedStorage`; `?` and `| undefined` aside), records in
     * records of a component joined with them.
     */
    private structLayoutsCompatible(
        left: readonly DataStructField[],
        right: readonly DataStructField[],
    ): boolean {
        return right.every((field) => {
            const held = left.find(
                (candidate) => candidate.sourceName === field.sourceName,
            );
            if (!held) return true;
            const a = fieldStorage(held.type);
            const b = fieldStorage(field.type);
            return (
                (holdsRecordStorage(a) && holdsRecordStorage(b)) ||
                this.joinedStorage(a, b) !== undefined
            );
        });
    }

    /** Concrete callable slots share their record arguments before generic outer records are interned. */
    public joinCallableRecordTypes(
        pairs: readonly { source: DataType; target: DataType }[],
    ): boolean {
        const demands: NativeRecordStorageDemand[] = [];
        const held = (from: DataType, to: DataType): boolean => {
            if (dataTypesEqual(from, to)) return true;
            if (from.kind !== "struct" || to.kind !== "struct") return false;
            const source = this.nativeRecordSources.get(from.name);
            const target = this.nativeRecordSources.get(to.name);
            if (
                !source ||
                !target ||
                this.isClassStruct(from.name) ||
                this.isClassStruct(to.name)
            )
                return false;
            const sourceInstantiation = this.withRecordDemand(source, () =>
                this.instantiatedRecordOf(source.type),
            );
            const targetInstantiation = this.withRecordDemand(target, () =>
                this.instantiatedRecordOf(target.type),
            );
            const sourceComponent = this.recordComponents.get(
                sourceInstantiation ??
                    recordIdentity(this.checker, source.type),
            );
            const targetComponent = this.recordComponents.get(
                targetInstantiation ??
                    recordIdentity(this.checker, target.type),
            );
            if (
                (!sourceInstantiation &&
                    !this.joinableRecord(source, source.type)) ||
                (!targetInstantiation &&
                    !this.joinableRecord(target, target.type)) ||
                (sourceComponent && sourceComponent === targetComponent) ||
                !(sourceInstantiation || targetInstantiation
                    ? this.structLayoutsCompatible(
                          this.structFields(
                              from.name,
                              source.node,
                              "accessors",
                          ),
                          this.structFields(to.name, target.node, "accessors"),
                      )
                    : layoutsCompatible(this.checker, source.type, target.type))
            )
                return false;
            demands.push({
                ...source,
                joins: [
                    {
                        source: source.type,
                        target: target.type,
                        ...(sourceInstantiation ? { sourceInstantiation } : {}),
                        ...(targetInstantiation ? { targetInstantiation } : {}),
                        kind: "assertion",
                    },
                ],
            });
            return true;
        };
        for (const { source: a, target: b } of pairs) {
            if (dataTypesEqual(a, b)) continue;
            if (
                a.kind !== "function" ||
                b.kind !== "function" ||
                a.generic ||
                b.generic ||
                a.parameters.length !== b.parameters.length ||
                (a.result === undefined) !== (b.result === undefined) ||
                !dataTypesEqual(
                    {
                        ...a,
                        parameters: b.parameters,
                        ...(b.result ? { result: b.result } : {}),
                    },
                    b,
                )
            )
                return false;
            // The view's caller supplies arguments to the retained function;
            // the retained function supplies its result back through the view.
            if (
                !a.parameters.every((parameter, index) =>
                    held(b.parameters[index]!, parameter),
                ) ||
                (a.result && b.result && !held(a.result, b.result))
            )
                return false;
        }
        for (const demand of demands) this.requireJoin(demand);
        return demands.length > 0;
    }

    /**
     * Whether a record type is a plain record, or a union of them, under
     * the instantiations in force: itself, an intersection whose parts are
     * once each parameter is resolved (`H & { id: number }`), or a mapped
     * type over a substituted record (`substitutedSelection`) that is. A
     * callable record's shape is its own under every instantiation.
     */
    private plainUnderSubstitution(record: ts.Type): boolean {
        const selection = this.substitutedSelection(record);
        return (
            isComponentRecord(this.checker, record) ||
            (selection !== undefined &&
                this.plainUnderSubstitution(
                    this.resolveTypeParameter(selection.record),
                )) ||
            (record.isIntersection() &&
                record.types.every((part) => {
                    const resolved = this.resolveTypeParameter(part);
                    return (
                        isPlainRecord(this.checker, resolved) ||
                        (this.substitutedSelection(resolved) !== undefined &&
                            this.plainUnderSubstitution(resolved))
                    );
                }))
        );
    }

    /**
     * Whether a record type can join a record component: a plain record, a
     * union of them or a callable record (`isComponentRecord`) that no
     * generic instantiation in force reaches, so it is one type under every
     * instantiation.
     */
    private joinableRecord(
        demand: NativeRecordStorageDemand,
        record: ts.Type,
    ): boolean {
        return (
            (!demand.frames.length ||
                !this.withRecordDemand(demand, () =>
                    this.mentionsSubstitution(record),
                )) &&
            isComponentRecord(this.checker, record)
        );
    }

    /**
     * The checked source of a stored struct: `actual` -- the type the
     * stored expression has or is stored as -- when it maps to the struct
     * and can join a component, else the registered one (the first type
     * mapped to the struct, which records of another type with the same
     * layout share).
     */
    private storedRecordSource(
        dataType: DataType<"struct">,
        actual: ts.Type | undefined,
        node: ts.Expression | undefined,
    ): NativeRecordStorageDemand | undefined {
        const registered = this.nativeRecordSources.get(dataType.name);
        const record = actual && this.checker.getNonNullableType(actual);
        if (
            !record ||
            !node ||
            (registered &&
                this.checker.getNonNullableType(registered.type) === record)
        )
            return registered;
        const candidate = this.recordDemand(record, node);
        if (!this.joinableRecord(candidate, record)) return registered;
        const mapped = this.fromTsType(record, node);
        return mapped?.kind === "struct" && mapped.name === dataType.name
            ? candidate
            : registered;
    }

    /**
     * The one storage two record types sharing a layout store a property
     * in: the same storage, a string for a string and its literal tags, a
     * number array for a numeric tuple and a number array, an array for a
     * readonly view and an array of the same elements; undefined when no
     * one storage holds both.
     */
    private joinedStorage(
        left: DataType,
        right: DataType,
    ): DataType | undefined {
        if (dataTypesEqual(left, right)) return left;
        // A union holding the other storage among its members holds both
        // (`boolean | { beyond }` beside `{ beyond }`): only a join no
        // write through the union's records reaches admits it
        // (`layoutsCompatible`).
        const holds = (union: DataType, member: DataType): boolean =>
            union.kind === "union" &&
            union.members.some((candidate) =>
                dataTypesEqual(candidate, member),
            );
        if (holds(left, right)) return left;
        if (holds(right, left)) return right;
        // One declared signature stored generically in one layout is that
        // table in both: it holds every concrete signature its calls reach.
        if (
            left.kind === "function" &&
            right.kind === "function" &&
            !left.generic !== !right.generic &&
            left.signatureSite !== undefined &&
            left.signatureSite === right.signatureSite
        )
            return left.generic ? left : right;
        // One signature declared twice is stored once; the storage keeps
        // only the completion facts every value it holds proves.
        if (left.kind === "function" && right.kind === "function") {
            const joined = withoutCompletionFacts(left);
            if (dataTypesEqual(joined, withoutCompletionFacts(right))) {
                if (
                    left.signatureSite &&
                    left.signatureSite === right.signatureSite
                )
                    joined.signatureSite = left.signatureSite;
                for (const fact of completionFacts)
                    if (left[fact] && right[fact]) joined[fact] = true;
                return joined;
            }
        }
        if (
            left.kind === "function" &&
            right.kind === "function" &&
            !left.generic &&
            !right.generic &&
            left.result &&
            right.result &&
            dataTypesEqual({ ...left, result: right.result }, right)
        ) {
            if (isTaggedStorageWidening(right.result, left.result)) return left;
            if (isTaggedStorageWidening(left.result, right.result))
                return right;
        }
        if (
            (left.kind === "string" || left.kind === "enum") &&
            (right.kind === "string" || right.kind === "enum")
        )
            return { kind: "string" };
        // A dynamic value holds a primitive by value.
        if (
            (left.kind === "json" && isScalarDataType(right)) ||
            (right.kind === "json" && isScalarDataType(left))
        )
            return { kind: "json" };
        const array = (type: DataType): DataType | undefined =>
            type.kind === "vector" || type.kind === "span"
                ? type.element
                : type.kind === "tuple"
                  ? { kind: "number" }
                  : undefined;
        const leftElement = array(left);
        const rightElement = array(right);
        // An empty tuple holds no element of its own.
        if (left.kind === "tuple" && left.arity === 0 && rightElement)
            return { kind: "vector", element: rightElement };
        if (right.kind === "tuple" && right.arity === 0 && leftElement)
            return { kind: "vector", element: leftElement };
        return leftElement &&
            rightElement &&
            dataTypesEqual(leftElement, rightElement) &&
            (left.kind !== "tuple" || right.kind !== "tuple")
            ? { kind: "vector", element: leftElement }
            : undefined;
    }

    /**
     * A record taking a union's layout keeps every field it declares, in
     * storage holding its own (`joinedStorage`; `?` and `| undefined`
     * aside). `beforeJoin`, a field the union's layout lacks is one the
     * joined layout adds (`layoutUnion`), and records a field holds are
     * joined with the union's (`record-components.ts`).
     */
    private requireUnionHolds(
        union: DataType<"struct">,
        member: ts.Type,
        node: ts.Node,
        beforeJoin = false,
    ): void {
        const fields = this.structFields(union.name, node, "accessors");
        for (const memberProperty of this.structProperties(member)) {
            const property = memberProperty.symbol;
            const field = fields.find(
                (candidate) => candidate.sourceName === property.name,
            );
            if (!field && beforeJoin) continue;
            const declaration =
                property.valueDeclaration ?? property.declarations?.[0];
            const propertyType = this.structPropertyType(
                memberProperty,
                declaration ?? node,
            );
            // A stored function maps as a layout stores it; the joined
            // layout decides whether one storage holds both signatures.
            const callable = this.checker.getNonNullableType(propertyType);
            if (
                callSignatures(this.checker, callable, "exact").length > 0 &&
                beforeJoin
            )
                continue;
            // A property only null or undefined is the field's empty state.
            if (
                (field?.type.kind === "optional" ||
                    field?.type.kind === "undefined") &&
                presentMembers(propertyType).length === 0
            )
                continue;
            const own =
                field &&
                (callSignatures(this.checker, callable, "exact").length > 0
                    ? this.fromFunctionType(callable, declaration ?? node)
                    : this.fromRecordFieldType(
                          propertyType,
                          declaration ?? node,
                          property,
                      ));
            const held = field && fieldStorage(field.type);
            const joined =
                held &&
                own &&
                this.joinedStorage(
                    fieldStorage(markIdentityFunctions(own)),
                    held,
                );
            if (
                held &&
                own &&
                beforeJoin &&
                holdsRecordStorage(held) &&
                holdsRecordStorage(fieldStorage(own))
            )
                continue;
            // A field holding each arm's own record type (`host` a tower's
            // host in one arm, a house's in another) holds this member's.
            const ownStorage = own && fieldStorage(markIdentityFunctions(own));
            if (
                held?.kind === "union" &&
                ownStorage &&
                held.members.some((candidate) =>
                    dataTypesEqual(candidate, ownStorage),
                )
            )
                continue;
            const message = (): string =>
                `A retained record union requires one shared layout preserving its original fields and storage kinds: '${this.checker.typeToString(member)}' records stored as '${union.name}' would lose '${property.name}'.`;
            // A union storing its members' common fields stores every
            // member's on a replay (`requireArmFields`).
            if (!field)
                this.requireArmFields(
                    union.name,
                    property.name,
                    node,
                    message(),
                );
            // Before the join, a member storing a union holding the
            // layout's storage of the field (`boolean | { beyond }` beside
            // `{ beyond }`) gives the joined layout that union where no
            // write replaces the field on its records.
            const widened =
                beforeJoin &&
                held &&
                joined?.kind === "union" &&
                !dataTypesEqual(joined, held) &&
                this.unwrittenField?.(member, property.name) === true;
            if (!held || !joined || (!widened && !dataTypesEqual(joined, held)))
                this.fail(node, message());
        }
    }

    /**
     * A spread copying a field the source's records may lack (its static
     * type can hold narrower records, `mayHoldNarrower`, or an asserted
     * literal lacks it) into a field its new object requires, or one the new
     * object's type does not store: the new object's type joins the source's
     * record component, so the copy holds the field as the source does.
     */
    public joinSpreadTarget(
        sourceType: DataType<"struct">,
        targetType: DataType<"struct">,
    ): void {
        const source = this.nativeRecordSources.get(sourceType.name);
        const target = this.nativeRecordSources.get(targetType.name);
        if (
            !source ||
            !target ||
            target.frames.length > 0 ||
            !isPlainRecord(this.checker, target.type) ||
            this.joined(source.type, target.type)
        )
            return;
        this.requireJoin({
            ...source,
            joins: [
                { source: source.type, target: target.type, kind: "spread" },
            ],
        });
    }

    /**
     * A record built fresh as a record type its component takes for a view
     * of the others' records (`RecordComponent.views`) -- a literal checked
     * as it, or the object an object rest makes (`built`) -- is a record of
     * that type: its construction lends the layout the fields the type lacks
     * as absences. Returns where the type is no such view.
     */
    public requireViewConstruction(node: ts.Node, built?: ts.Type): void {
        if (!this.recordComponents.size) return;
        const contextual =
            built ??
            (ts.isExpression(node)
                ? this.checker.getContextualType(node)
                : undefined);
        const target =
            contextual && this.checker.getNonNullableType(contextual);
        const identity = target && recordIdentity(this.checker, target);
        const component = target && this.recordComponentOf(target);
        if (
            !target ||
            !component ||
            ![...component.views].some(
                (view) => recordIdentity(this.checker, view) === identity,
            )
        )
            return;
        const source = built ?? this.checker.getTypeAtLocation(node);
        this.requireJoin({
            ...this.recordDemand(source, node),
            joins: [{ source, target, kind: "construction" }],
        });
    }

    /** Why records of the type a literal is checked against take another type's layout. */
    public sharedLayoutNote(node: ts.Node): string {
        if (!this.recordComponents.size || !ts.isExpression(node)) return "";
        const type =
            this.checker.getContextualType(node) ??
            this.checker.getTypeAtLocation(node);
        const component = this.recordComponentOf(type);
        return component
            ? ` '${this.checker.typeToString(type)}' records share the '${this.checker.typeToString(this.layoutUnion(type, node) ?? component.named)}' layout, since a record converted between their types stays one object.`
            : "";
    }

    /** A checked object can use its declared layout only when no source field is lost or widened. */
    public fromCheckedObjectInitializer(
        initializer: ts.Expression,
    ): DataType | undefined {
        const check = wrappersUnder(initializer).find(ts.isSatisfiesExpression);
        if (
            !check ||
            !ts.isObjectLiteralExpression(unwrapExpression(check.expression))
        )
            return undefined;
        const target = this.fromTsType(
            this.checker.getTypeFromTypeNode(check.type),
            check.type,
        );
        if (target?.kind !== "struct") return undefined;
        const properties = this.checker.getPropertiesOfType(
            this.checker.getTypeAtLocation(check.expression),
        );
        const fields = this.structFields(target.name, check);
        if (properties.length !== fields.length) return undefined;
        for (const field of fields) {
            const property = properties.find(
                ({ name }) => name === field.sourceName,
            );
            if (!property) return undefined;
            const node =
                property.valueDeclaration ??
                property.declarations?.[0] ??
                check;
            const actual = this.fromTsType(
                this.checker.getTypeOfSymbolAtLocation(property, node),
                node,
            );
            if (
                !actual ||
                !dataTypesEqual(markIdentityFunctions(actual), field.type)
            )
                return undefined;
        }
        return this.markStoredObjectReferences(target);
    }

    private mapTsType(type: ts.Type, node: ts.Node): DataType | undefined {
        // An IndexedDB key is a number or a string the store decides: a
        // dynamic value, as a stored value read back is.
        if (libraryName(type.aliasSymbol) === "IDBValidKey")
            return { kind: "json" };
        if (libraryName(type.aliasSymbol) === "Transferable")
            return { kind: "handle", handle: "transferable" };
        const readonlyTarget =
            libraryName(type.aliasSymbol) === "Readonly"
                ? type.aliasTypeArguments?.[0]
                : undefined;
        // A read-only record is the record it wraps (`fromRecordType`): under
        // a substitution, the one its type argument names there.
        if (
            readonlyTarget &&
            (this.proxyRecords.has(this.structIdentity(readonlyTarget)) ||
                this.mentionsSubstitution(readonlyTarget))
        )
            return this.fromTsType(readonlyTarget, node);
        const module = type.getSymbol()?.declarations?.find(ts.isSourceFile);
        if (module)
            return { kind: "module-namespace", module: module.fileName };
        if (!type.isUnion() || !isNullable(type)) {
            return this.fromNonNullableType(type, node);
        }
        const absent = { ...nullability(type) };
        // Flow narrowing distributes an unconstrained T into `T & undefined`
        // (or null). A concrete instantiation can make that arm impossible.
        for (const [kind, absence] of [
            ["null", this.checker.getNullType()],
            ["undefined", this.checker.getUndefinedType()],
            ["void", this.checker.getVoidType()],
        ] as const) {
            absent[kind] &&= type.types.some(
                (member) =>
                    nullability(member)[kind] &&
                    (!member.isIntersection() ||
                        member.types.every((part) => {
                            const concrete = this.resolveTypeParameter(part);
                            return (
                                concrete === part ||
                                this.checker.isTypeAssignableTo(
                                    absence,
                                    concrete,
                                )
                            );
                        })),
            );
        }
        // A lone member maps as itself, which also registers it as its own
        // record source; the checker's NonNullable<T> intersection would map
        // through the intersection arm of `fromNonNullableType` instead.
        // Beside several present members, `void` marks a result nobody is
        // meant to read, which names no storage.
        // A type parameter bound to void or undefined (`T | null` at T =
        // void) is an undefined value; nothing but `null` and one is what a
        // dynamic value tells apart. A union spelled with no such parameter
        // (`null | undefined`) keeps the storage it has without one.
        let voided = false;
        const present = presentMembers(type).filter((member) => {
            const resolvedVoid =
                (this.resolveTypeParameter(member).flags &
                    ts.TypeFlags.VoidLike) !==
                0;
            voided ||= resolvedVoid;
            absent.undefined ||= resolvedVoid;
            return !resolvedVoid;
        });
        if (voided && present.length === 0 && absent.null)
            return { kind: "json" };
        // The checker spells `boolean` as its two literals: one present type.
        const booleanOnly =
            present.length === 2 &&
            present.every((member) => valueKindOf(member) === "boolean");
        const inner =
            present.length === 1
                ? this.fromTsType(present[0]!, node)
                : booleanOnly
                  ? { kind: "boolean" as const }
                  : absent.void
                    ? undefined
                    : this.fromNonNullableType(
                          this.checker.getNonNullableType(type),
                          node,
                      );
        // One optional flag cannot distinguish the two JavaScript absence values.
        // Primitive dynamic storage carries both tags and keeps ordinary scalar sinks.
        if (
            inner &&
            absent.null &&
            absent.undefined &&
            ["number", "boolean", "string", "enum"].includes(inner.kind)
        )
            return { kind: "json" };
        return inner && (absent.null || absent.undefined || absent.void)
            ? this.nullableType(inner, !absent.null)
            : inner;
    }

    /** Nullable objects retain identity; callbacks also carry their own absent state. */
    public nullableType(inner: DataType, undefinedOnly = false): DataType {
        // A nullable object selects an existing identity. Inline optional
        // storage would copy its fields across parameters and coalescing.
        if (inner.kind === "struct")
            return this.markStoredObjectReferences(inner);
        return inner.kind === "optional" ||
            inner.kind === "tagged" ||
            inner.kind === "json" ||
            inner.kind === "function"
            ? inner
            : {
                  kind: "optional",
                  inner,
                  ...(undefinedOnly ? { undefinedOnly: true } : {}),
              };
    }

    /**
     * The storage of an array read that may fall past the array's end
     * (`bbl::js::array_relative_at`), whose JavaScript value is then
     * `undefined`: the element's own where its absent state holds that (an
     * optional, a shared object's null reference), else an optional of it.
     */
    public absentableElement(
        element: DataType,
        undefinedOnly = false,
    ): DataType {
        return element.kind === "optional" ||
            (element.kind === "struct" && this.isReferenceStruct(element.name))
            ? element
            : {
                  kind: "optional",
                  inner: element,
                  ...(undefinedOnly ? { undefinedOnly: true } : {}),
              };
    }

    /** The absent spelling of a nullable type: an empty optional, or the null reference of a shared object. */
    public absentValue(type: DataType): string {
        const cpp = this.cppType(type);
        const optional =
            type.kind === "optional" &&
            !(
                type.inner.kind === "struct" &&
                this.isReferenceStruct(type.inner.name)
            );
        return optional ? `${cpp}{std::nullopt}` : `${cpp}{}`;
    }

    /** `value` carried as the nullable `type`: wrapped for an optional, as itself for a shared object. */
    public presentValue(type: DataType, value: string): string {
        return type.kind === "optional"
            ? `${this.cppType(type)}{${value}}`
            : value;
    }

    /**
     * The test that the slot `cpp` of `type` holds a value rather than its
     * absent state (an empty optional, an undefined document, a null shared
     * object or function); undefined for storage with no absent state.
     */
    public slotPresentCpp(type: DataType, cpp: string): string | undefined {
        if (type.kind === "optional") return optionalPresentCpp(cpp);
        if (type.kind === "tagged") return `${cpp}.defined()`;
        if (type.kind === "json") return `!${cpp}.is_undefined()`;
        return type.kind === "function" ||
            (type.kind === "struct" && this.isReferenceStruct(type.name))
            ? `static_cast<bool>(${cpp})`
            : undefined;
    }

    public requireFromTsType(
        type: ts.Type,
        node: ts.Node,
        role: string,
    ): DataType {
        const mapped = this.fromTsType(type, node);
        if (!mapped) {
            this.fail(
                node,
                `${role} type is outside the supported native-data subset: ${this.unrepresentedPart(type, node)}.`,
            );
        }
        return mapped;
    }

    /**
     * Why `type` has no native data type, for a refusal: the path from it
     * to the part that has none (a union's member, a type argument, a
     * property, an index signature's value), then what that part lacks. A
     * union each of whose members has a data type lacks one layout holding
     * them all. A `stored` type is explained as a stored position maps it:
     * its function members too, down to the parameter or result of one
     * that has no native signature.
     */
    public unrepresentedPart(
        type: ts.Type,
        node: ts.Node,
        stored = false,
        explaining = new Set<ts.Type>(),
    ): string {
        const represented = (part: ts.Type): boolean | undefined =>
            this.represented(part, node, stored);
        const path = [`'${this.checker.typeToString(type)}'`];
        let current = type;
        for (;;) {
            const members = presentMembers(current);
            const single = members.length > 1 ? undefined : members[0];
            if (
                single &&
                (single.flags &
                    (ts.TypeFlags.TypeParameter |
                        ts.TypeFlags.IndexedAccess)) !==
                    0 &&
                !this.substituteTypeParameter(single)
            )
                return `${path.join(" > ")}: no call binds the type parameter here`;
            // A function member is stored by its owner's rules, not its own.
            const parts: [string, ts.Type][] =
                members.length > 1
                    ? members.map((member) => ["member", member])
                    : single === undefined || path.length > 6
                      ? []
                      : [
                            ...(isTypeReference(single)
                                ? this.checker
                                      .getTypeArguments(single)
                                      .map((argument): [string, ts.Type] => [
                                          "type argument",
                                          argument,
                                      ])
                                : []),
                            // A primitive's apparent members are no parts,
                            // nor an array's methods: its element is.
                            ...(objectLikeType(single) &&
                            !this.checker.isArrayType(single) &&
                            !this.checker.isTupleType(single)
                                ? this.checker.getPropertiesOfType(single)
                                : []
                            )
                                .map((property): [string, ts.Type] => [
                                    `property '${property.name}' of type`,
                                    this.checker.getTypeOfSymbolAtLocation(
                                        property,
                                        node,
                                    ),
                                ])
                                // A field typed `object` holds dynamic
                                // values (`fromRecordFieldType`).
                                .filter(
                                    ([, propertyType]) =>
                                        !this.holdsObjectValue(propertyType) &&
                                        (stored ||
                                            callSignatures(
                                                this.checker,
                                                propertyType,
                                                "present",
                                            ).length === 0),
                                ),
                            ...this.checker
                                .getIndexInfosOfType(single)
                                .map((index): [string, ts.Type] => [
                                    "index signature value",
                                    index.type,
                                ]),
                        ];
            const part = parts.find(([, part]) => represented(part) === false);
            const signature =
                !part &&
                stored &&
                single &&
                this.unrepresentedSignaturePart(single, node, explaining);
            if (signature) return `${path.join(" > ")} > ${signature}`;
            // A record whose layout (its component's, a union's) holds a
            // property no storage holds: that property is the part.
            const unstored =
                !part && path.length <= 6
                    ? (this.unstoredLayoutProperties.get(current) ??
                      // `T | null`'s present union is the one mapped.
                      this.unstoredLayoutProperties.get(
                          this.checker.getNonNullableType(current),
                      ) ??
                      (single && this.unstoredLayoutProperties.get(single)))
                    : undefined;
            if (unstored?.reason)
                return `${path.join(" > ")} > layout property '${unstored.name}': ${unstored.reason()}`;
            if (unstored && unstored.type !== current) {
                path.push(
                    `layout property '${unstored.name}' of type '${this.checker.typeToString(unstored.type)}'`,
                );
                current = unstored.type;
                continue;
            }
            if (!part)
                return `${path.join(" > ")}: ${
                    members.length > 1
                        ? "no one layout holds every member"
                        : "no native representation"
                }`;
            path.push(`${part[0]} '${this.checker.typeToString(part[1])}'`);
            current = part[1];
        }
    }

    /**
     * Whether `part` has a native data type; undefined where its own
     * mapping refuses or demands storage, which says nothing of its parts.
     */
    private represented(
        part: ts.Type,
        node: ts.Node,
        stored = false,
    ): boolean | undefined {
        try {
            return (
                (stored
                    ? this.fromStoredTsType(part, node)
                    : this.fromTsType(part, node)) !== undefined
            );
        } catch (error) {
            if (error instanceof CompileError || error instanceof StorageDemand)
                return undefined;
            throw error;
        }
    }

    /**
     * Why a function type has no native signature, for a refusal: its
     * first parameter or its result with no data type, explained as
     * `unrepresentedPart` explains it. Nothing where every part has one.
     */
    public unrepresentedSignaturePart(
        type: ts.Type,
        node: ts.Node,
        explaining = new Set<ts.Type>(),
    ): string | undefined {
        // A recursive signature (`(next: Visitor) => void`) is explained once.
        if (explaining.has(type)) return undefined;
        explaining.add(type);
        const signature = callSignatures(this.checker, type, "present")[0];
        if (!signature) return undefined;
        const parts = [
            ...signatureParameterTypes(this.checker, signature, node),
            this.checker.getReturnTypeOfSignature(signature),
        ];
        // A signature stores its parameters and result (`fromFunctionType`).
        const lacking = parts.find(
            (part) =>
                (part.flags & ts.TypeFlags.VoidLike) === 0 &&
                this.represented(part, node, true) !== true,
        );
        return (
            lacking && this.unrepresentedPart(lacking, node, true, explaining)
        );
    }

    /** A checked recursive boundary may retain a dynamic parsed value. Call sinks
     * still require JSON storage; this does not erase arbitrary native objects. */
    public dynamicJsonType(type: ts.Type): DataType<"json"> | undefined {
        const substituted = this.substituteTypeParameter(type);
        if (substituted) return this.dynamicJsonType(substituted);
        if ((type.flags & ts.TypeFlags.Unknown) !== 0) return { kind: "json" };
        if (
            this.holdsObjectValue(type) ||
            holdsAnyPresentValue(this.checker, type)
        )
            return { kind: "json" };
        const element = this.checker.isArrayType(type)
            ? this.checker.getIndexTypeOfType(type, ts.IndexKind.Number)
            : this.checker.getIndexTypeOfType(type, ts.IndexKind.String);
        return element && (element.flags & ts.TypeFlags.Unknown) !== 0
            ? { kind: "json" }
            : undefined;
    }

    /**
     * Whether a slot of `type` is typed `object` (`holdsObjectKeyword`)
     * once the active substitution binds the type parameter it names: a
     * `T | undefined` at `T extends object`.
     */
    public holdsObjectValue(type: ts.Type): boolean {
        if (!type.isUnion() && (type.flags & ts.TypeFlags.TypeParameter) === 0)
            return (type.flags & ts.TypeFlags.NonPrimitive) !== 0;
        const present = presentMembers(type);
        return (
            present.length === 1 &&
            holdsObjectKeyword(this.resolveTypeParameter(present[0]!))
        );
    }

    @journaled private accessor dynamicJsonStorage = false;
    public get hasDynamicJsonStorage(): boolean {
        return this.dynamicJsonStorage;
    }

    /**
     * The type `map` gives, or the one it gives where the `unknown` values
     * it reaches are stored as documents.
     */
    public orDynamicJsonTypes<T>(map: () => T | undefined): T | undefined {
        return map() ?? this.withDynamicJsonTypes(true, map);
    }

    public withDynamicJsonTypes<T>(enabled: boolean, work: () => T): T {
        const previous = this.dynamicJsonStorage;
        this.dynamicJsonStorage ||= enabled;
        try {
            return work();
        } finally {
            this.dynamicJsonStorage = previous;
        }
    }

    /**
     * Storage every value of a record type, or an array of them, can take,
     * for a position several writes share (a rebound binding, a function's
     * returns): the members it reaches typed `unknown` hold dynamic values.
     */
    public storedDynamicRecordType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const records = (candidate: ts.Type): boolean =>
            isRecordLike(
                this.checker,
                this.checker.getNonNullableType(candidate),
            );
        const present = this.checker.getNonNullableType(type);
        const element = this.checker.isArrayType(present)
            ? arrayElementType(this.checker, present)
            : undefined;
        return records(type) || (element !== undefined && records(element))
            ? this.withDynamicJsonTypes(true, () =>
                  this.fromStoredTsType(type, node),
              )
            : undefined;
    }

    /**
     * `undefined`, `null` and an empty object literal: values a parsed
     * document holds, which have no typed storage of their own.
     */
    private holdsOnlyDynamicValues(type: ts.Type): boolean {
        return presentMembers(type).every(
            (member) =>
                isObjectLiteralType(member) && this.isNonNullConstraint(member),
        );
    }

    /** `{}` or `object`: the checker's spelling of a non-null constraint, which adds no members of its own. */
    private isNonNullConstraint(type: ts.Type): boolean {
        return (
            (type.flags & ts.TypeFlags.NonPrimitive) !== 0 ||
            isEmptyObjectType(this.checker, type)
        );
    }

    /** Full property views keep the pinned owner's identity and storage. */
    private nativeHandleKind(
        type: ts.Type,
        seen?: Set<ts.Type>,
    ): HandleKind | undefined {
        const concrete = this.resolveTypeParameter(type);
        const direct = pinnedHandleKind(concrete);
        if (direct) return direct;
        // Pinned types of one engine object (`ShaderMaterial & MaterialView`)
        // intersect to that object.
        if (concrete.isIntersection()) {
            const kinds = new Set(
                concrete.types.map((member) =>
                    pinnedHandleKind(this.resolveTypeParameter(member)),
                ),
            );
            const [kind] = kinds;
            if (kinds.size === 1 && kind) return kind;
        }
        const sources = concrete.isIntersection()
            ? concrete.types
            : (concrete.flags & ts.TypeFlags.Object) !== 0 &&
                ((concrete as ts.ObjectType).objectFlags &
                    ts.ObjectFlags.Mapped) !==
                    0
              ? (concrete.aliasTypeArguments ?? [])
              : [];
        if (sources.length === 0) return undefined;
        const visited = seen ?? new Set<ts.Type>();
        if (visited.has(concrete)) return undefined;
        visited.add(concrete);
        for (const source of sources) {
            const owner = this.resolveTypeParameter(source);
            const kind = this.nativeHandleKind(owner, visited);
            if (!kind) continue;
            const fields = this.checker.getPropertiesOfType(concrete);
            const owned = this.checker.getPropertiesOfType(owner);
            if (
                callSignatures(this.checker, concrete, "exact").length ||
                concrete.getConstructSignatures().length ||
                this.checker.getIndexInfosOfType(concrete).length ||
                fields.length !== owned.length ||
                !fields.every((field) => {
                    const original = owner.getProperty(field.name);
                    return (
                        original !== undefined &&
                        (field.flags & ts.SymbolFlags.Optional) ===
                            (original.flags & ts.SymbolFlags.Optional) &&
                        this.checker.getTypeOfSymbol(field) ===
                            this.checker.getTypeOfSymbol(original)
                    );
                })
            )
                continue;
            return kind;
        }
        return undefined;
    }

    /**
     * The byte stream kind of a DOM stream interface over `Uint8Array`
     * chunks. Unconstrained or differently typed streams are not represented:
     * they must not share a byte stream's native identity.
     */
    private byteStreamKind(
        type: ts.Type,
        node: ts.Node,
    ):
        | "byte-stream"
        | "byte-stream-reader"
        | "byte-stream-controller"
        | "byte-read-result"
        | undefined {
        const kind = BYTE_STREAM_KINDS.get(type.symbol?.name ?? "");
        if (
            !kind ||
            !declaredInDomLibrary(type.symbol) ||
            !isTypeReference(type)
        )
            return undefined;
        const arguments_ = this.checker.getTypeArguments(type);
        const chunk = arguments_[0];
        return arguments_.length === 1 &&
            chunk &&
            (chunk.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0 &&
            this.fromTsType(chunk, node)?.kind === "u8array"
            ? kind
            : undefined;
    }

    private fromNonNullableType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const substituted = this.substituteTypeParameter(type);
        if (substituted) {
            return this.fromTsType(substituted, node);
        }
        if (
            this.dynamicJsonStorage &&
            (type.flags & ts.TypeFlags.Unknown) !== 0
        )
            return { kind: "json" };
        if (
            (type.flags &
                (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) !==
            0
        ) {
            return numberType;
        }
        if (
            (type.flags &
                (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !==
            0
        ) {
            return booleanType;
        }
        if ((type.flags & ts.TypeFlags.StringLike) !== 0) {
            return { kind: "string" };
        }
        if ((type.flags & ts.TypeFlags.ESSymbolLike) !== 0)
            return { kind: "symbol" };
        if ((type.flags & ts.TypeFlags.BigIntLike) !== 0)
            return { kind: "bigint" };
        if ((type.flags & ts.TypeFlags.Union) !== 0) {
            const members = (type as ts.UnionType).types;
            // `ReadableStreamReadResult<Uint8Array>`: either arm is one record.
            if (
                members.every(
                    (member) =>
                        this.byteStreamKind(member, node) ===
                        "byte-read-result",
                )
            )
                return { kind: "byte-read-result" };
            if (
                members.length === 2 &&
                members.some(
                    (member) => member.flags === ts.TypeFlags.Number,
                ) &&
                members.some(
                    (member) => pinnedHandleKind(member) === "text-run",
                )
            )
                return { kind: "handle", handle: "text-run-ref" };
            return this.fromUnionType(type as ts.UnionType, node);
        }
        if ((type.flags & ts.TypeFlags.Intersection) !== 0) {
            const handle = this.nativeHandleKind(type);
            if (handle) return { kind: "handle", handle };
            // `S & {}` is NonNullable<S>, the checker's type for a parameter
            // narrowed past null: map `S` under the active substitution.
            const constrained = (type as ts.IntersectionType).types.filter(
                (member) => !this.isNonNullConstraint(member),
            );
            if (constrained.length === 1) {
                const concrete = this.resolveTypeParameter(constrained[0]!);
                if (
                    concrete !== constrained[0] &&
                    (concrete.flags & ts.TypeFlags.TypeParameter) === 0
                )
                    return this.fromTsType(
                        this.checker.getNonNullableType(concrete),
                        node,
                    );
                return this.fromTsType(constrained[0]!, node);
            }
            // A primitive intersected with object types (a branded
            // `string & { readonly brand: unique symbol }`) holds only
            // values of that primitive: the object members are phantom.
            const primitives = constrained.filter(
                (member) =>
                    (member.flags &
                        (ts.TypeFlags.StringLike |
                            ts.TypeFlags.NumberLike |
                            ts.TypeFlags.BooleanLike)) !==
                    0,
            );
            if (
                primitives.length === 1 &&
                constrained.every(
                    (member) =>
                        member === primitives[0] ||
                        (member.flags & ts.TypeFlags.Object) !== 0,
                )
            )
                return this.fromTsType(primitives[0]!, node);
            return (
                this.fromCallableRecordType(type, node) ??
                this.fromStructType(type, node)
            );
        }
        if ((type.flags & ts.TypeFlags.Object) === 0) {
            return undefined;
        }
        // These demands also precede the Record/index-signature shortcuts.
        const identity = this.structIdentity(type);
        if (this.documentRecords.has(identity)) return { kind: "json" };
        if (this.documentDictionaries.has(identity))
            return {
                kind: "map",
                dictionary: true,
                key: { kind: "string" },
                value: { kind: "json" },
            };
        const brand = this.brandStorage(type, node);
        if (brand) return brand;
        if (
            type.symbol &&
            ((ERROR_CONSTRUCTORS.has(type.symbol.name) &&
                declaredInDefaultLibrary(type.symbol)) ||
                libraryName(type) === "DOMException")
        )
            return { kind: "error" };
        const libraryObject = LIBRARY_OBJECT_KINDS.find(
            ([name, library]) =>
                type.symbol?.name === name &&
                (library === "dom"
                    ? declaredInDomLibrary(type.symbol)
                    : declaredInDefaultLibrary(type.symbol)),
        );
        if (libraryObject) return libraryObject[2];
        if (libraryName(type) === "IDBRequest")
            return { kind: indexedDbRequestKind(this.checker, type) };
        // A tagged template's frozen strings array; its `raw` array is
        // found from its identity (`bbl::js::template_raw`).
        if (libraryName(type) === "TemplateStringsArray")
            return { kind: "vector", element: { kind: "string" } };
        if (isTouchListType(type)) return touchListDataType();
        const uninhabited =
            declaredInDomLibrary(type.symbol) &&
            UNINHABITED_DOM_OBJECTS.find((name) => name === type.symbol.name);
        if (uninhabited)
            return { kind: "uninhabited-object", name: uninhabited };
        if (
            BYTE_STREAM_KINDS.has(type.symbol?.name ?? "") &&
            declaredInDomLibrary(type.symbol)
        ) {
            const byteStream = this.byteStreamKind(type, node);
            return byteStream ? { kind: byteStream } : undefined;
        }
        if (declaredIn(type.symbol, "dom", "webgpu")) {
            if (libraryName(type) === "GPUAdapterInfo")
                return { kind: "gpu-adapter-info" };
            if (libraryName(type) === "GPU") return { kind: "gpu" };
            if (libraryName(type) === "GPUAdapter")
                return { kind: "gpu-adapter" };
        }
        // Every name below is the library's own type only when the library
        // declares it: a program's `interface DataView` is its own record.
        const library = declaredInDefaultLibrary(type.symbol);
        // A SharedArrayBuffer is the same storage branded shared.
        if (
            library &&
            (libraryName(type) === "ArrayBuffer" ||
                libraryName(type) === "SharedArrayBuffer")
        ) {
            return { kind: "arraybuffer" };
        }
        if (library && libraryName(type) === "DataView") {
            return { kind: "dataview" };
        }
        if (libraryName(type) === "ArrayBufferView") {
            return { kind: "bufferview" };
        }
        const platformHandle = platformHandleKind(type);
        if (
            ["EventTarget", "Window", "Document"].includes(
                type.symbol?.name ?? "",
            ) &&
            declaredInDomLibrary(type.symbol)
        )
            return { kind: "event-target" };
        if (platformHandle) return { kind: "handle", handle: platformHandle };
        // A program declaring a bounded video producer stores the videos
        // generation bakes; any other stores retained video elements.
        if (
            this.bakedVideos &&
            libraryName(type) === "HTMLVideoElement" &&
            declaredInDomLibrary(type.symbol)
        )
            return { kind: "handle", handle: "video" };
        const platformEvent = platformEventKind(type.symbol);
        if (platformEvent) {
            return {
                kind: "platform-event",
                event: platformEvent,
            };
        }
        if (
            library &&
            (libraryName(type) === "RegExpExecArray" ||
                libraryName(type) === "RegExpMatchArray")
        ) {
            return {
                kind: "vector",
                element: { kind: "string" },
            };
        }
        // Web Audio buffers are opaque context-owned resources. They are safe
        // to retain in ordinary JS containers (sound caches are the common
        // case), but their PCM storage stays behind the audio PAL.
        const audioHandle = domAudioHandleKind(type);
        if (audioHandle) return { kind: "handle", handle: audioHandle };
        if (
            isPinnedType(type, [
                "CsgSolid",
                "Csg2Solid",
                "Font",
                "AnimationManager",
                "NodeParticleSet",
                "RenderTask",
                "MaterialPlugin",
                "SpriteRenderer",
            ])
        ) {
            // These interfaces carry compiler-owned identity, not plain-data
            // storage: audio context/buses, geometry, font, animation or particle plans.
            return undefined;
        }
        if (type.symbol && isUiElementHandleType(type.symbol)) {
            return { kind: "handle", handle: "ui-element" };
        }
        if (libraryName(type) === "OffscreenCanvas") {
            return { kind: "handle", handle: "offscreen-canvas" };
        }
        if (libraryName(type) === "MutationObserver") {
            return { kind: "handle", handle: "worker-mutation-observer" };
        }
        if (libraryName(type) === "MediaQueryList") {
            return { kind: "handle", handle: "worker-media-query" };
        }
        if (libraryName(type) === "MessagePort") {
            return { kind: "handle", handle: "message-port" };
        }
        if (libraryName(type) === "MessageChannel") {
            return { kind: "handle", handle: "message-channel" };
        }
        if (
            type.symbol &&
            (type.symbol.declarations ?? []).some(ts.isClassLike)
        ) {
            if (declaredIn(type.symbol, "babylon")) {
                return undefined;
            }
            // Reached local classes keep their methods and identity in the
            // class lowerer. Treating their public fields as an anonymous
            // struct would erase both at a parameter or field boundary, so a
            // class only takes a runtime representation where a native data
            // position demands one.
            return this.fromLocalClassType(type, node);
        }
        const recordMap = this.fromRecordType(type, node);
        if (recordMap) {
            return recordMap;
        }
        const typedArray = library
            ? TYPED_ARRAY_KINDS.get(type.symbol.name)
            : undefined;
        if (typedArray) {
            return { kind: typedArray };
        }
        if (pinnedMatrix(type)) {
            // Keep the pin's opaque, numerically indexed interface through
            // parameters and returns; ordinary data sinks still refuse
            // incompatible F64 producers.
            return { kind: "f32array" };
        }
        const pinnedHandle = this.nativeHandleKind(type);
        if (pinnedHandle) return { kind: "handle", handle: pinnedHandle };
        if (
            type.symbol &&
            declaredIn(type.symbol, "babylon") &&
            isSceneGraphNode(type)
        ) {
            // A pinned scene-graph entity outside the handle table (Camera's
            // subtypes) is an engine value the compiler models by kind, not plain
            // data; its `children: SceneNode[]` member must not turn it into a
            // struct now that SceneNode itself has a handle.
            return undefined;
        }
        const objectType = type as ts.ObjectType;
        if ((objectType.objectFlags & ts.ObjectFlags.Reference) !== 0) {
            const reference = type as ts.TypeReference;
            const target = reference.target;
            // A PromiseLike is a native promise where no site of the program
            // gives an object a `then` member (`definitions`).
            if (
                library &&
                (libraryName(type) === "Promise" ||
                    (libraryName(type) === "PromiseLike" &&
                        !programObservations(
                            this.classHierarchy.program,
                        ).definitions.has("then")))
            ) {
                const [argument] = this.checker.getTypeArguments(reference);
                if (!argument) return undefined;
                const resolvedType = this.resolveTypeParameter(argument);
                if (this.asynchronous) {
                    if (
                        undefinedOnly(resolvedType) ||
                        (resolvedType.flags & ts.TypeFlags.Never) !== 0
                    )
                        return { kind: "promise" };
                    const result = this.fromPromiseResultType(
                        resolvedType,
                        node,
                    );
                    return result
                        ? {
                              kind: "promise",
                              result: this.markStoredObjectReferences(result),
                          }
                        : undefined;
                }
                // Reached async work executes synchronously in the native lowering.
                // A promise retained in a data container therefore stores its
                // resolved value, preserving cache/get/set behavior without adding a
                // second scheduler or a host Promise object.
                return isVoid(resolvedType)
                    ? { kind: "boolean" }
                    : this.fromTsType(resolvedType, node);
            }
            if ((target.objectFlags & ts.ObjectFlags.Tuple) !== 0) {
                return this.fromTupleType(reference, node);
            }
            const symbolName = library ? type.symbol.name : undefined;
            // Iterable describes a protocol, not a record with a callable iterator
            // field. Reached helpers specialize to their actual collection storage;
            // a stored position (a field, a stored function's result) holds the
            // object it is given and opens its iterator at each iteration.
            if (symbolName === "Iterable") {
                if (!this.classDemanded) return undefined;
                const [elementType] = this.checker.getTypeArguments(reference);
                const element = elementType
                    ? this.fromStoredTsType(elementType, node)
                    : undefined;
                return element && { kind: "iterable", element };
            }
            if (
                symbolName &&
                [
                    "MapIterator",
                    "SetIterator",
                    "IterableIterator",
                    "IteratorObject",
                    "Iterator",
                    "Generator",
                    "AsyncGenerator",
                    "AsyncIterableIterator",
                    "AsyncIterator",
                ].includes(symbolName)
            ) {
                const [elementType] = this.checker.getTypeArguments(reference);
                const element = elementType
                    ? this.fromStoredTsType(elementType, node)
                    : undefined;
                return element
                    ? {
                          kind: "iterator",
                          element,
                          ...(symbolName === "SetIterator" ||
                          symbolName === "MapIterator"
                              ? { traced: true }
                              : {}),
                          ...(symbolName.startsWith("Async")
                              ? { asynchronous: true }
                              : {}),
                      }
                    : undefined;
            }
            if (symbolName === "ArrayLike") {
                const [elementType] = this.checker.getTypeArguments(reference);
                if (!elementType) return undefined;
                const element = this.fromStoredTsType(elementType, node);
                return element
                    ? {
                          kind: element.kind === "boolean" ? "vector" : "span",
                          element,
                      }
                    : undefined;
            }
            if (symbolName === "Array" || symbolName === "ReadonlyArray") {
                const [elementType] = this.checker.getTypeArguments(reference);
                if (!elementType) {
                    return undefined;
                }
                const demanded = this.erasedArrayDemand(node);
                if (demanded) return demanded;
                if ((elementType.flags & ts.TypeFlags.Unknown) !== 0) {
                    const finite = this.finiteArrayType(node);
                    if (finite) return finite;
                }
                const storedElement = this.arrayStoredElement(
                    elementType,
                    node,
                );
                if (!storedElement) {
                    return undefined;
                }
                return arrayLayout(symbolName === "Array", storedElement);
            }
            // A view the program's own object implements is that object.
            if (symbolName && KEYED_COLLECTIONS.has(symbolName)) {
                const own = this.ownCollectionView(type, symbolName, node);
                if (own) return own;
            }
            // Erased object and DOM keys carry native weak identity tokens.
            // Other concrete weak collections retain the Map/Set adaptation.
            if (
                symbolName === "Map" ||
                symbolName === "ReadonlyMap" ||
                symbolName === "WeakMap"
            ) {
                const [keyType, valueType] =
                    this.checker.getTypeArguments(reference);
                if (!keyType || !valueType) return undefined;
                const key =
                    (symbolName === "Map" &&
                        this.erasedCollectionKeyStorage(node, "Map")) ||
                    this.fromStoredTsType(keyType, node);
                const value: DataType | undefined =
                    symbolName === "WeakMap" &&
                    (valueType.flags & ts.TypeFlags.NonPrimitive) !== 0
                        ? { kind: "json" }
                        : this.fromStoredTsType(valueType, node);
                if (
                    symbolName === "WeakMap" &&
                    value &&
                    ((keyType.flags & ts.TypeFlags.NonPrimitive) !== 0 ||
                        key?.kind === "event-target")
                )
                    return {
                        kind: "map",
                        weak: true,
                        key: { kind: "weak-key" },
                        value: this.markStoredObjectReferences(value),
                    };
                if (!key || !value) return undefined;
                return {
                    kind: "map",
                    key: markIdentityFunctions(
                        this.collectionKeyStorage(
                            this.markStoredObjectReferences(key),
                            keyType,
                        ),
                    ),
                    value: this.markStoredObjectReferences(value),
                };
            }
            if (symbolName === "WeakRef") {
                const [targetType] = this.checker.getTypeArguments(reference);
                if (!targetType) return undefined;
                const target = this.fromStoredTsType(targetType, node);
                return target
                    ? {
                          kind: "weak-ref",
                          target: this.markStoredObjectReferences(target),
                      }
                    : undefined;
            }
            if (
                symbolName === "Set" ||
                symbolName === "ReadonlySet" ||
                symbolName === "WeakSet"
            ) {
                const [elementType] = this.checker.getTypeArguments(reference);
                if (!elementType) return undefined;
                const element =
                    symbolName === "WeakSet"
                        ? this.fromStoredTsType(elementType, node)
                        : (symbolName === "Set" &&
                              this.erasedCollectionKeyStorage(node, "Set")) ||
                          this.storedElementType(elementType, node);
                if (
                    symbolName === "WeakSet" &&
                    element?.kind === "platform-event"
                )
                    return {
                        kind: "set",
                        weak: true,
                        element: {
                            kind: "handle",
                            handle: "dom-event-identity",
                        },
                    };
                return element
                    ? {
                          kind: "set",
                          ...(symbolName === "WeakSet"
                              ? { weak: true as const }
                              : {}),
                          element: markIdentityFunctions(
                              this.collectionKeyStorage(
                                  this.markStoredObjectReferences(element),
                                  elementType,
                              ),
                          ),
                      }
                    : undefined;
            }
        }
        // After the symbol-named lookups above, which cost less than an index
        // signature query and never describe a dictionary.
        const dictionary = this.fromIndexSignatureType(type, node);
        // An open index signature is not a closed record of its named fields.
        // Leave an unrepresented entry type on the source-specialized path.
        if (dictionary !== undefined) return dictionary ?? undefined;
        const callable = this.fromCallableRecordType(type, node);
        if (callable) return callable;
        const functionType = this.fromFunctionType(type, node);
        if (functionType) return functionType;
        if (type.getConstructSignatures().length > 0) {
            return undefined;
        }
        return this.fromStructType(type, node);
    }

    /** @unjournaled Scoped recursion guard, emptied by finally after each query. */
    private readonly finiteArraysInProgress = new Set<ts.Node>();

    /**
     * The function type of a callback a method calls with values of its own:
     * each parameter the callback declares takes the storage of the value
     * passed in its position, as an inline callback binds that value.
     */
    public passedCallbackType(
        type: ts.Type,
        node: ts.Node,
        passed: readonly DataType[],
    ): DataType<"function"> | undefined {
        const mapped = this.fromFunctionType(
            type,
            node,
            false,
            undefined,
            undefined,
            undefined,
            passed,
        );
        return mapped?.kind === "function" ? mapped : undefined;
    }

    /** Unknown arrays acquire only layouts proven by their source writes. */
    private finiteArrayType(node: ts.Node): DataType<"vector"> | undefined {
        const sources = this.arraySources;
        const writes = sources?.elements(node);
        if (
            !sources ||
            !writes?.length ||
            this.finiteArraysInProgress.has(node)
        )
            return undefined;
        this.finiteArraysInProgress.add(node);
        try {
            const elements: DataType[] = [];
            const mapped = (
                expression: ts.Expression,
            ): DataType | undefined => {
                const spread = ts.isSpreadElement(expression);
                const value = spread ? expression.expression : expression;
                const source = this.checker.getTypeAtLocation(value);
                const type = spread
                    ? this.checker.getIndexTypeOfType(
                          source,
                          ts.IndexKind.Number,
                      )
                    : source;
                return type
                    ? this.fromStoredTsType(
                          this.checker.getBaseTypeOfLiteralType(type),
                          value,
                      )
                    : undefined;
            };
            for (const write of writes) {
                const calls = sources.argumentsCalls(write);
                if (calls !== undefined) {
                    if (!calls.length) return undefined;
                    for (const call of calls) {
                        const lanes = call.arguments.map(mapped);
                        if (lanes.some((lane) => !lane)) return undefined;
                        const concrete = lanes.filter(
                            (lane): lane is DataType => lane !== undefined,
                        );
                        elements.push({
                            kind: "arguments",
                            element: this.ownedArrayType(concrete).element,
                        });
                    }
                } else {
                    const element = mapped(write);
                    if (!element) return undefined;
                    elements.push(element);
                }
            }
            return this.ownedArrayType(elements);
        } finally {
            this.finiteArraysInProgress.delete(node);
        }
    }

    /** Stored callbacks retain record arguments; ArrayLike parameters remain borrowed views. */
    private ownFunctionRecord(type: DataType): DataType {
        switch (type.kind) {
            case "struct":
                return this.markStoredObjectReferences(type);
            case "optional": {
                const inner = this.ownFunctionRecord(type.inner);
                return inner.kind === "struct" ? inner : { ...type, inner };
            }
            case "tagged":
                return { ...type, inner: this.ownFunctionRecord(type.inner) };
            case "union":
                return {
                    ...type,
                    members: type.members.map((member) =>
                        this.ownFunctionRecord(member),
                    ),
                };
            default:
                return type;
        }
    }

    /** Require proof at the source contract so replay checks every producer. */
    public requireFunctionCompletion(
        type: DataType<"function">,
        proof: CompletionProof,
    ): void {
        if (!type.signatureSite) return;
        const known = this.storage.completions.get(type.signatureSite);
        if (known !== "undefined" && known !== proof)
            throw new CompletionStorageRequired(type.signatureSite, proof);
    }

    /**
     * A producer that cannot prove a completion `type` claims from its own
     * source withdraws the claims (replayed), so only a read of a call's
     * result refuses; a completion a reader demanded is kept.
     */
    public withdrawCompletion(type: DataType<"function">): void {
        const site = type.signatureSite;
        if (
            site &&
            !this.storage.completions.has(site) &&
            !this.storage.unprovenCompletions.has(site)
        )
            throw new UnprovenCompletionRequired(site);
    }

    /**
     * Whether calls through `type` return arrays no other reference holds:
     * its slot claims fresh results (demanded here, so a replay checks every
     * producer) and no producer withdrew the claim.
     */
    public claimFreshCompletion(type: DataType<"function">): boolean {
        if (type.freshCompletion) return true;
        const site = type.signatureSite;
        if (
            !site ||
            this.storage.unprovenCompletions.has(site) ||
            this.storage.completions.get(site) === "undefined"
        )
            return false;
        throw new CompletionStorageRequired(site, "fresh");
    }

    /** A producer that cannot prove a fresh result withdraws its slot's claim (replayed). */
    public withdrawFreshCompletion(type: DataType<"function">): void {
        const site = type.signatureSite;
        if (site && !this.storage.unprovenCompletions.has(site))
            throw new UnprovenCompletionRequired(site);
    }

    public connectFunctionCompletion(
        from: DataType<"function">,
        to: DataType<"function">,
    ): void {
        const forward =
            from.signatureSite &&
            this.storage.completions.get(from.signatureSite);
        const backward =
            to.signatureSite && this.storage.completions.get(to.signatureSite);
        if (forward) this.requireFunctionCompletion(to, forward);
        if (backward) this.requireFunctionCompletion(from, backward);
    }

    private functionCompletion(
        signature: ts.Signature,
        declaration = signature.declaration,
    ): Pick<
        DataType<"function">,
        | "signatureSite"
        | "undefinedCompletion"
        | "awaitedUndefinedCompletion"
        | "nonThenableCompletion"
        | "freshCompletion"
    > {
        const signatureSite = functionSignatureSite(signature);
        const unproven =
            signatureSite !== undefined &&
            this.storage.unprovenCompletions.has(signatureSite);
        // A fresh claim a producer withdrew claims nothing.
        const claimed =
            signatureSite && this.storage.completions.get(signatureSite);
        const demanded = claimed === "fresh" && unproven ? undefined : claimed;
        const synchronous =
            !unproven && hasUndefinedCompletion(this.checker, declaration);
        return {
            ...(signatureSite ? { signatureSite } : {}),
            ...(synchronous || demanded === "undefined"
                ? { undefinedCompletion: true as const }
                : {}),
            ...(synchronous ||
            demanded === "undefined" ||
            (!unproven &&
                hasUndefinedCompletion(this.checker, declaration, true))
                ? { awaitedUndefinedCompletion: true as const }
                : {}),
            ...(synchronous ||
            (!unproven &&
                undefinedOnly(
                    this.checker.getReturnTypeOfSignature(signature),
                ) &&
                hasNonThenableCompletion(this.checker, declaration)) ||
            demanded
                ? { nonThenableCompletion: true as const }
                : {}),
            ...(demanded === "fresh" ? { freshCompletion: true as const } : {}),
        };
    }

    /**
     * A stored JavaScript function with a fully native data signature. A
     * parameter in a position `passed` names takes that value's storage.
     */
    private fromFunctionType(
        type: ts.Type,
        node: ts.Node,
        storedClassField = false,
        parameterOverrides?: readonly (ts.Type | undefined)[],
        resultOverride?: ts.Signature,
        restArguments?: readonly ts.Type[],
        passed?: readonly DataType[],
    ): DataType | undefined {
        const signatures = callSignatures(this.checker, type, "exact");
        if (signatures.length !== 1) return undefined;
        const signature = signatures[0]!;
        for (const origin of [node, signature.declaration]) {
            let owner: ts.Node | undefined = origin;
            while (owner && !ts.isSourceFile(owner)) {
                if (
                    !storedClassField &&
                    ts.isPropertyDeclaration(owner) &&
                    ts.isClassLike(owner.parent) &&
                    callSignatures(
                        this.checker,
                        this.checker.getTypeAtLocation(owner),
                        "exact",
                    ).length > 0
                ) {
                    // Class callback fields use the class lowerer's method-like binding,
                    // including `this`; they are not ordinary stored struct slots.
                    return undefined;
                }
                owner = owner.parent;
            }
        }
        if (
            signature.typeParameters?.some(
                (parameter) => !this.substituteTypeParameter(parameter),
            ) ||
            (!parameterOverrides &&
                !passed &&
                signature
                    .getParameters()
                    .some(
                        (parameter) =>
                            (this.checker.getTypeOfSymbol(parameter).flags &
                                ts.TypeFlags.Unknown) !==
                                0 || this.isUnknownRestParameter(parameter),
                    ))
        ) {
            const generic = this.classDemanded
                ? this.fromGenericFunction(signature, node)
                : undefined;
            return (
                generic && {
                    ...generic,
                    ...this.functionCompletion(signature),
                }
            );
        }
        const erasedParameters: number[] = [];
        const optionalParameters: number[] = [];
        let restParameter: number | undefined;
        // Each mapped parameter's declaration and symbol; a tuple lane has none.
        const declarations: (
            readonly [ts.ParameterDeclaration, ts.Symbol] | undefined
        )[] = [];
        const mapParameter = (
            index: number,
            declaredType: ts.Type,
            location: ts.Node,
            source:
                | {
                      declaration: ts.Declaration | undefined;
                      symbol: ts.Symbol;
                      override: ts.Type | undefined;
                  }
                | { lane: ts.ElementFlags },
        ): (DataType | undefined)[] => {
            const lane = "lane" in source ? source.lane : undefined;
            const declaration =
                "declaration" in source ? source.declaration : undefined;
            const parameter =
                declaration && ts.isParameter(declaration)
                    ? declaration
                    : undefined;
            const override = "override" in source ? source.override : undefined;
            if (lane !== undefined && (lane & ts.ElementFlags.Variadic) !== 0)
                return [undefined];
            if (lane !== undefined && (lane & ts.ElementFlags.Rest) !== 0) {
                restParameter = index - erasedParameters.length;
                declarations.push(undefined);
                const element = this.arrayStoredElement(declaredType, location);
                return [element && { kind: "vector", element }];
            }
            const declaredCallable =
                this.checker.getNonNullableType(declaredType);
            const declaredSignature = callSignatures(
                this.checker,
                declaredCallable,
                "exact",
            )[0];
            const actualSignature = override
                ? callSignatures(this.checker, override, "present")[0]
                : undefined;
            const parameterType =
                callSignatures(this.checker, declaredCallable, "exact")
                    .length && !actualSignature
                    ? declaredType
                    : (override ?? declaredType);
            // A parameter declared only `undefined` is erased as well,
            // whatever an argument's override types it as.
            if (
                holdsNoPayload(parameterType) ||
                erasedParameterType(declaredType)
            ) {
                erasedParameters.push(index);
                return [];
            }
            // A default initializer makes its parameter optional to callers; the
            // function's own body supplies the default for an absent argument.
            const defaulted =
                parameter?.initializer !== undefined &&
                !nullability(declaredType).undefined;
            if (
                (lane !== undefined &&
                    (lane & ts.ElementFlags.Optional) !== 0) ||
                nullability(declaredType).undefined ||
                defaulted
            )
                optionalParameters.push(index - erasedParameters.length);
            const given = "symbol" in source ? passed?.[index] : undefined;
            const mapped =
                given ??
                (parameter && this.assertedParameterStorage(parameter)) ??
                (restArguments &&
                "symbol" in source &&
                this.isUnknownRestParameter(source.symbol)
                    ? this.storedRestArray(restArguments, location)
                    : actualSignature &&
                        callSignatures(this.checker, declaredCallable, "exact")
                            .length === 1
                      ? this.fromFunctionType(
                            declaredCallable,
                            location,
                            false,
                            undefined,
                            (this.checker.getReturnTypeOfSignature(
                                actualSignature,
                            ).flags &
                                ts.TypeFlags.Never) !==
                                0 &&
                                declaredSignature &&
                                isVoid(
                                    this.checker.getReturnTypeOfSignature(
                                        declaredSignature,
                                    ),
                                )
                                ? undefined
                                : actualSignature,
                        )
                      : ((this.dynamicJsonStorage ||
                        this.holdsObjectValue(parameterType)
                            ? this.dynamicJsonType(parameterType)
                            : undefined) ??
                        this.fromStoredTsType(parameterType, location) ??
                        // Every call writes its argument here: a record
                        // type reaching `unknown` members stores them as
                        // dynamic values, as a result's does.
                        this.storedDynamicRecordType(parameterType, location) ??
                        // An `unknown` parameter passed `undefined`, `null`
                        // or `{}`, values without storage of their own,
                        // holds them as the dynamic value it can be.
                        (override &&
                        (declaredType.flags & ts.TypeFlags.Unknown) !== 0 &&
                        this.holdsOnlyDynamicValues(override)
                            ? { kind: "json" as const }
                            : undefined)));
            if (parameter?.dotDotDotToken) {
                if (mapped?.kind !== "vector") return [undefined];
                restParameter = index - erasedParameters.length;
            }
            // A function passed through another stored function remains the same
            // JavaScript function object. Carry its identity across that native
            // call boundary so an eventual Array/Map/Set comparison can observe it.
            if (!mapped) return [undefined];
            const owned = markIdentityFunctions(
                this.ownFunctionRecord(
                    this.ownReadonlyArray(mapped, parameterType),
                ),
            );
            const retained = this.engineParameterStorage(declaration, owned);
            declarations.push(
                parameter && "symbol" in source
                    ? [parameter, source.symbol]
                    : undefined,
            );
            return [
                this.absenceTaggedStorage(
                    declaration,
                    defaulted ? this.nullableType(retained, true) : retained,
                ),
            ];
        };
        const parameters = signature
            .getParameters()
            .flatMap((symbol, index) => {
                const declaration =
                    symbol.valueDeclaration ?? symbol.declarations?.[0];
                const declaredType = this.checker.getTypeOfSymbolAtLocation(
                    symbol,
                    declaration ?? node,
                );
                const override = parameterOverrides?.[index];
                // A rest parameter of a tuple type (how TypeScript spells a
                // bound function) is its elements, each a parameter.
                const lanes =
                    !override &&
                    declaration &&
                    ts.isParameter(declaration) &&
                    declaration.dotDotDotToken
                        ? tupleElements(this.checker, declaredType)
                        : undefined;
                return lanes
                    ? lanes.flatMap((lane, offset) =>
                          mapParameter(
                              index + offset,
                              lane.type,
                              declaration ?? node,
                              {
                                  lane: lane.flags,
                              },
                          ),
                      )
                    : mapParameter(index, declaredType, declaration ?? node, {
                          declaration,
                          symbol,
                          override,
                      });
            });
        if (parameters.some((parameter) => parameter === undefined)) {
            return undefined;
        }
        const signatureResult = this.resolveTypeParameter(
            this.checker.getReturnTypeOfSignature(resultOverride ?? signature),
        );
        const resultType =
            this.asynchronous && !undefinedOnly(signatureResult)
                ? signatureResult
                : nativeReturnTsType(
                      this.checker,
                      signatureResult,
                      signature.declaration,
                  );
        // A `void` member of a result union (`void | boolean`) completes
        // without a value: natively the result is its other members or
        // undefined. A returned void call still refuses as any value sink.
        const voidMember =
            resultType?.isUnion() === true &&
            resultType.types.some(isVoid) &&
            !nullability(resultType).null;
        const presentResult = voidMember
            ? this.checker.getNonNullableType(resultType)
            : resultType;
        const mappedPresent = presentResult
            ? ((this.dynamicJsonStorage || this.holdsObjectValue(presentResult)
                  ? this.dynamicJsonType(presentResult)
                  : undefined) ??
              this.fromStoredTsType(presentResult, node) ??
              // Every call's result is the function's returns.
              this.storedDynamicRecordType(presentResult, node) ??
              // A concrete null result uses the same payload as a required
              // null-only record field; it is still a returned value.
              ((presentResult.flags & ts.TypeFlags.Null) !== 0
                  ? { kind: "null" as const }
                  : undefined))
            : undefined;
        const mappedResult =
            voidMember && mappedPresent
                ? this.nullableType(mappedPresent, true)
                : mappedPresent;
        const returnedAbsence = resultType && nullability(resultType);
        const result = mappedResult
            ? returnedAbsence?.null &&
              returnedAbsence.undefined &&
              mappedResult.kind !== "tagged" &&
              mappedResult.kind !== "json" &&
              this.slotPresentCpp(mappedResult, "slot") !== undefined
                ? {
                      kind: "tagged" as const,
                      inner: this.ownReturnedArray(mappedResult),
                  }
                : this.ownReturnedArray(mappedResult)
            : undefined;
        if (resultType && !result) {
            return undefined;
        }
        const mapped: DataType<"function"> = {
            kind: "function",
            ...this.functionCompletion(
                signature,
                (resultOverride ?? signature).declaration,
            ),
            ...(restParameter === undefined ? {} : { restParameter }),
            parameters: (parameters as DataType[]).map((parameter) =>
                this.returnsArray(result)
                    ? this.ownReturnedArray(parameter)
                    : parameter,
            ),
            ...(result ? { result } : {}),
            ...(erasedParameters.length > 0 ? { erasedParameters } : {}),
            ...(optionalParameters.length > 0 ? { optionalParameters } : {}),
        };
        // Parameter declarations connect a stored signature to the body's
        // demands for nullish tags, a resource's engine owner or an erased
        // parameter's handle.
        const sites = declarations.map((entry, index) => {
            if (!entry) return "";
            const [declaration, symbol] = entry;
            const absent = nullability(
                this.checker.getTypeOfSymbolAtLocation(symbol, declaration),
            );
            const stored = parameters[index]!;
            if (
                (!absent.null ||
                    (!absent.undefined && !declaration.initializer)) &&
                dataTypesEqual(stored, this.collectionKeyStorage(stored)) &&
                !this.isErasedHandleStorage(declaration)
            )
                return "";
            const site = `${declaration.getSourceFile().fileName}:${declaration.pos}`;
            this.parameterSites.set(site, declaration);
            return site;
        });
        return sites.some((site) => site !== "")
            ? { ...mapped, parameterSites: sites }
            : mapped;
    }

    /**
     * @unjournaled Declarations are program facts; the sites function types
     * name them by survive every replay.
     */
    private readonly parameterSites = new Map<
        string,
        ts.ParameterDeclaration
    >();

    /**
     * The source parameter declaration behind native parameter `index` of a
     * signature this registry mapped (`parameterSites`).
     */
    public signatureParameterDeclaration(
        type: DataType<"function">,
        index: number,
    ): ts.ParameterDeclaration | undefined {
        const site = type.parameterSites?.[index];
        return site ? this.parameterSites.get(site) : undefined;
    }

    /**
     * A function stored where a signature's erased parameter receives the
     * native handle its own parameter holds: that parameter takes the
     * handle's storage too.
     */
    public requireErasedHandleParameters(
        source: DataType<"function">,
        target: DataType<"function">,
        node: ts.Node,
    ): void {
        source.parameters.forEach((stored, index) => {
            const declaration = this.signatureParameterDeclaration(
                target,
                index,
            );
            if (declaration && target.parameters[index]?.kind === "json")
                this.requireWrittenHandleFieldStorage(
                    declaration,
                    stored,
                    node,
                );
        });
    }

    private fromGenericFunction(
        signature: ts.Signature,
        node: ts.Node,
    ): DataType<"function"> | undefined {
        const declaration = signature.declaration;
        if (!declaration || ts.isJSDocSignature(declaration)) return undefined;
        const family = this.storage.genericFunctions.family(
            this.checker,
            signature,
            this.typeArgumentFramesRead([signature]),
        );
        const existing = this.genericFunctionNames.get(family);
        if (existing)
            return { kind: "function", parameters: [], generic: existing };
        const name = this.uniqueName(
            `GenericFunction${++this.anonymousStructIndex}`,
            this.structNames,
        );
        this.genericFunctionNames.set(family, name);
        this.referenceStructNames.add(name);
        const fields: GenericFunctionField[] = [];
        this.genericFunctions.set(name, {
            family,
            signature,
            declaration,
            fields,
        });
        for (const demand of this.storage.genericFunctions.get(family)) {
            // A signature no native type holds (a survey root's call at a
            // type parameter no call binds) refuses at its own call, which
            // instantiates it on its own (`representedGenericFunctionField`);
            // the family stores every other.
            const type = unlessRefused(() =>
                this.genericFunctionInstantiation(declaration, demand, node),
            );
            if (type)
                fields.push({ name: `call_${fields.length}`, type, demand });
        }
        this.registerStructDefinition(`generic:${family}`, {
            name,
            fields: fields.map((field) => ({
                sourceName: field.name,
                name: field.name,
                type: field.type,
            })),
        });
        return { kind: "function", parameters: [], generic: name };
    }

    /**
     * The substitutions in force that `signatures` and `types` read: each
     * frame keeps the type parameters they mention
     * (`substitutionsMentioned`), and those the arguments bound to them
     * mention in turn. A stored generic function's family and each call in
     * it take their frames here: instantiations that differ only elsewhere
     * are one family and one call, so records holding the function under
     * either keep one layout.
     */
    private typeArgumentFramesRead(
        signatures: readonly ts.Signature[],
        types: readonly (ts.Type | undefined)[] = [],
    ): GenericFunctionDemand["frames"] {
        const frames = this.typeArgumentFrames();
        if (!frames.length) return frames;
        const seen = new EmissionSet<ts.Type>();
        const read = this.substitutionsMentioned(types, signatures, seen);
        // A set visits what is added while it is iterated.
        const symbols = new Set<ts.Symbol>();
        for (const parameter of read) {
            symbols.add(parameter.symbol);
            this.substitutionsMentioned(
                frames.map((frame) => frame.get(parameter.symbol)),
                [],
                seen,
                read,
            );
        }
        return frames.map(
            (frame) =>
                new Map([...frame].filter(([symbol]) => symbols.has(symbol))),
        );
    }

    /** The native signature `demand` instantiates a stored generic function at. */
    private genericFunctionInstantiation(
        declaration: ts.SignatureDeclaration,
        demand: GenericFunctionDemand,
        node: ts.Node,
    ): DataType<"function"> {
        // A call's callee type is the declaration as its receiver's type
        // arguments instantiate it: a method of `Adapter<unknown>` returns
        // what they make of its declared result, which no frame of the
        // caller binds. A callee with type parameters of its own is bound
        // by the demand.
        const callee = ts.isCallExpression(demand.site)
            ? callSignatures(
                  this.checker,
                  this.checker.getTypeAtLocation(demand.site.expression),
                  "exact",
              )
            : [];
        const instantiated =
            callee.length === 1 &&
            callee[0]!.declaration === declaration &&
            !callee[0]!.typeParameters?.length
                ? callee[0]
                : undefined;
        // A method of a generic interface or class reads the type
        // parameters its receiver's type arguments bind.
        const bound: GenericFunctionDemand = {
            ...demand,
            frames: [
                ...demand.frames,
                this.receiverTypeArguments(
                    declaration,
                    demand.site,
                    demand.frames,
                ),
            ],
        };
        // An optional method's declared type also admits undefined.
        const declared = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(declaration),
        );
        const type = this.withGenericFunctionArguments(declaration, bound, () =>
            this.fromFunctionType(
                declared,
                node,
                false,
                demand.parameters,
                instantiated,
                demand.restArguments,
            ),
        );
        if (type?.kind !== "function" || type.generic) {
            const lacking = this.withGenericFunctionArguments(
                declaration,
                bound,
                () => this.unrepresentedSignaturePart(declared, node),
            );
            this.fail(
                node,
                `Stored generic function instantiation requires a fully represented native signature${lacking ? ` (${lacking})` : ""}.`,
            );
        }
        return { ...type, identity: true };
    }

    public genericFunctionFields(
        name: string,
    ): readonly GenericFunctionField[] {
        return this.genericFunctions.get(name)!.fields;
    }

    private isUnknownRestParameter(parameter: ts.Symbol): boolean {
        const declaration =
            parameter.valueDeclaration ?? parameter.declarations?.[0];
        if (
            !declaration ||
            !ts.isParameter(declaration) ||
            !declaration.dotDotDotToken
        )
            return false;
        const element = this.checker.getIndexTypeOfType(
            this.checker.getTypeOfSymbol(parameter),
            ts.IndexKind.Number,
        );
        return (
            element !== undefined &&
            (element.flags & ts.TypeFlags.Unknown) !== 0
        );
    }

    /** Pack reached rest arguments with ordinary owned array storage. */
    private storedRestArray(
        arguments_: readonly ts.Type[],
        node: ts.Node,
    ): DataType | undefined {
        const elements: DataType[] = [];
        for (const argument of arguments_) {
            const element = this.fromStoredTsType(argument, node);
            if (!element) return undefined;
            elements.push(markIdentityFunctions(element));
        }
        return this.ownedArrayType(elements);
    }

    /** Concrete value lanes share the existing tuple union and object ownership rules. */
    public ownedArrayType(elements: DataType[]): DataType<"vector"> {
        if (!elements.length)
            return { kind: "vector", element: { kind: "undefined" } };
        const storage = this.tupleStorage(elements);
        return storage.kind === "tuple"
            ? { kind: "vector", element: { kind: "number" } }
            : storage;
    }

    /**
     * The type arguments a method call's receiver binds to the type
     * parameters of the generic interface or class declaring `declaration`
     * (`deps.constrain(choice)` on a `Deps<Choice>`); none elsewhere.
     */
    private receiverTypeArguments(
        declaration: ts.SignatureDeclaration,
        site: ts.Node,
        frames: GenericFunctionDemand["frames"],
    ): ReadonlyMap<ts.Symbol, ts.Type> {
        const frame = new Map<ts.Symbol, ts.Type>();
        const owner = declaration.parent;
        const member = ts.isCallExpression(site)
            ? namedMember(this.checker, site.expression)
            : undefined;
        if (
            !member ||
            !(ts.isInterfaceDeclaration(owner) || ts.isClassLike(owner)) ||
            !owner.typeParameters?.length
        )
            return frame;
        const receiver = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(member.expression),
        );
        const ownerSymbol = this.checker.getTypeAtLocation(owner).symbol;
        // A method whose signature instantiates its own interface again
        // (`swap(): Pair<B, A>`) would unfold the receiver's instantiations
        // without end: it stays bound by its own type parameters alone.
        const instantiatesOwner = (node: ts.Node): boolean =>
            (ts.isTypeReferenceNode(node) &&
                resolvedSymbol(this.checker, node.typeName) === ownerSymbol) ||
            ts.forEachChild(node, instantiatesOwner) === true;
        if (
            !isTypeReference(receiver) ||
            receiver.target.symbol !== ownerSymbol ||
            instantiatesOwner(declaration)
        )
            return frame;
        // Each argument as the demand's frames resolve it: a parameter it
        // leaves unbound binds nothing, so the frame adds no cycle between
        // type parameters.
        const arguments_ = this.withTypeArgumentFrames(frames, () =>
            this.checker
                .getTypeArguments(receiver)
                .map((argument) => this.resolveTypeParameter(argument)),
        );
        owner.typeParameters.forEach((parameter, index) => {
            const symbol = this.checker.getTypeAtLocation(parameter).symbol;
            const argument = arguments_[index];
            if (
                symbol &&
                argument &&
                (argument.flags & ts.TypeFlags.TypeParameter) === 0
            )
                frame.set(symbol, argument);
        });
        return frame;
    }

    /** Bind an implementation's parameters by position, independent of its interface's symbols. */
    public withGenericFunctionArguments<T>(
        declaration: ts.SignatureDeclaration,
        demand: GenericFunctionDemand,
        work: () => T,
    ): T {
        const arguments_ = new Map<ts.Symbol, ts.Type>();
        declaration.typeParameters?.forEach((parameter, index) => {
            const argument = demand.arguments[index];
            if (argument)
                arguments_.set(
                    this.checker.getTypeAtLocation(parameter).symbol,
                    argument,
                );
        });
        const frames = [...demand.frames, arguments_];
        const previous = this.genericFunctionAncestors;
        this.genericFunctionAncestors = [...demand.ancestors, demand.family];
        try {
            return this.withDynamicJsonTypes(
                demand.dynamicJsonStorage === true,
                () => this.withTypeArgumentFrames(frames, work),
            );
        } finally {
            this.genericFunctionAncestors = previous;
        }
    }

    /**
     * The stored signature a call of generic function storage reaches.
     * `holdsError` says whether an argument names a binding whose value is
     * a native Error, which instantiates an `unknown` parameter with the
     * library Error type.
     */
    public genericFunctionCall(
        name: string,
        call: ts.CallExpression,
        holdsError: (argument: ts.Identifier) => boolean,
    ): { name: string; type: DataType<"function"> } {
        const generic = this.genericFunctions.get(name)!;
        const declaration = generic.declaration;
        const substitution = callTypeArguments(
            this.checker,
            call,
            declaration,
            this.fail,
        );
        const arguments_ = (generic.signature.typeParameters ?? []).map(
            (parameter) => {
                return this.resolveTypeParameter(
                    substitution!.get(parameter.symbol)!,
                );
            },
        );
        const parameters = generic.signature
            .getParameters()
            .map((parameter, index) => {
                const declared = this.checker.getTypeOfSymbol(parameter);
                if (
                    this.dynamicJsonStorage &&
                    (declared.flags & ts.TypeFlags.Unknown) !== 0
                )
                    return declared;
                if (
                    (declared.flags & ts.TypeFlags.Unknown) === 0 &&
                    !callSignatures(this.checker, declared, "present").length
                )
                    return undefined;
                const argument = call.arguments[index];
                if (!argument) {
                    // An omitted optional parameter holds `undefined`.
                    const declaration = parameter.valueDeclaration;
                    if (
                        (declared.flags & ts.TypeFlags.Unknown) !== 0 &&
                        declaration &&
                        ts.isParameter(declaration) &&
                        this.checker.isOptionalParameter(declaration)
                    )
                        return this.checker.getUndefinedType();
                    if ((declared.flags & ts.TypeFlags.Unknown) !== 0)
                        this.fail(
                            call,
                            "Stored unknown parameters require a represented argument.",
                        );
                    return undefined;
                }
                return (
                    this.caughtErrorType(argument, holdsError) ??
                    this.storage.genericFunctions.expressionType(
                        this.checker,
                        argument,
                    )
                );
            });
        const restIndex = generic.signature
            .getParameters()
            .findIndex((parameter) => this.isUnknownRestParameter(parameter));
        const restArguments =
            restIndex < 0
                ? undefined
                : [
                      ...new Set(
                          call.arguments.slice(restIndex).map((argument) => {
                              const type =
                                  this.storage.genericFunctions.expressionType(
                                      this.checker,
                                      ts.isSpreadElement(argument)
                                          ? argument.expression
                                          : argument,
                                  );
                              const element = ts.isSpreadElement(argument)
                                  ? this.checker.getIndexTypeOfType(
                                        type,
                                        ts.IndexKind.Number,
                                    )
                                  : type;
                              if (!element)
                                  this.fail(
                                      argument,
                                      "Stored rest spread requires an array with represented elements.",
                                  );
                              return this.checker.getBaseTypeOfLiteralType(
                                  element,
                              );
                          }),
                      ),
                  ];
        const dynamicJsonStorage =
            this.dynamicJsonStorage ||
            parameters.some(
                (parameter, index) =>
                    parameter !== undefined &&
                    (this.checker.getTypeOfSymbol(
                        generic.signature.getParameters()[index]!,
                    ).flags &
                        ts.TypeFlags.Unknown) !==
                        0 &&
                    this.dynamicJsonType(parameter) !== undefined,
            );
        if (dynamicJsonStorage)
            generic.signature.getParameters().forEach((parameter, index) => {
                const declared = this.checker.getTypeOfSymbol(parameter);
                if ((declared.flags & ts.TypeFlags.Unknown) !== 0)
                    parameters[index] = declared;
            });
        const demand: GenericFunctionDemand = {
            family: generic.family,
            ...(dynamicJsonStorage ? { dynamicJsonStorage: true } : {}),
            arguments: arguments_,
            parameters,
            ...(restArguments ? { restArguments } : {}),
            frames: this.typeArgumentFramesRead(
                callSignatures(
                    this.checker,
                    this.checker.getTypeAtLocation(call.expression),
                    "exact",
                ),
                [
                    this.checker.getTypeAtLocation(declaration),
                    ...arguments_,
                    ...parameters,
                    ...(restArguments ?? []),
                ],
            ),
            ancestors: this.genericFunctionAncestors,
            site: call,
        };
        return this.representedGenericFunctionField(generic, demand);
    }

    /**
     * The signature of a stored generic function an operation calls with
     * values it supplies (a promise rejection handed to `catch(handler)`):
     * each unknown or callable parameter takes its value's type, as a
     * source call's argument types do. A generic signature with type
     * parameters has no types to infer here.
     */
    public genericFunctionValueCall(
        name: string,
        supplied: readonly (ts.Type | undefined)[],
        node: ts.Node,
    ): { name: string; type: DataType<"function"> } {
        const generic = this.genericFunctions.get(name)!;
        if (generic.signature.typeParameters?.length)
            this.fail(
                node,
                "Stored generic callbacks require a source call with concrete type arguments.",
            );
        const parameters = generic.signature
            .getParameters()
            .map((parameter, index) => {
                const declared = this.checker.getTypeOfSymbol(parameter);
                if (
                    (declared.flags & ts.TypeFlags.Unknown) === 0 &&
                    !callSignatures(this.checker, declared, "present").length
                )
                    return undefined;
                return (
                    supplied[index] ??
                    this.fail(
                        node,
                        "A stored generic callback requires a represented type for each value an operation supplies.",
                    )
                );
            });
        const demand: GenericFunctionDemand = {
            family: generic.family,
            arguments: [],
            parameters,
            frames: this.typeArgumentFramesRead(
                [generic.signature],
                [
                    this.checker.getTypeAtLocation(generic.declaration),
                    ...parameters,
                ],
            ),
            ancestors: this.genericFunctionAncestors,
            site: node,
        };
        return this.representedGenericFunctionField(generic, demand);
    }

    /**
     * The field holding `demand`'s signature, or the storage demand that
     * replays emission with it. A site whose types change identity at every
     * replay would never reach a represented field, so it refuses instead.
     */
    private representedGenericFunctionField(
        generic: {
            family: string;
            declaration: ts.SignatureDeclaration;
            fields: readonly GenericFunctionField[];
        },
        demand: GenericFunctionDemand,
    ): GenericFunctionField {
        const field = generic.fields.find((field) =>
            sameGenericFunctionSignature(field.demand, demand),
        );
        if (field) return field;
        // A signature the storage took after the family was built -- in an
        // attempt that takes demands at once (a survey pass, a discarded
        // plan), whose emission is not kept -- instantiates on its own, so
        // the attempt lowers past the call and meets the family's other
        // calls; the next attempt builds the family with it.
        if (
            this.storage.genericFunctions
                .get(generic.family)
                .some((known) => sameGenericFunctionSignature(known, demand))
        )
            return {
                name: `call_${generic.fields.length}`,
                type: this.genericFunctionInstantiation(
                    generic.declaration,
                    demand,
                    demand.site,
                ),
                demand,
            };
        if (
            divergentGenericFunctionDemand(
                this.checker,
                generic.fields.map((field) => field.demand),
                demand,
            )
        )
            this.fail(
                demand.site,
                "Stored generic function instantiation does not converge: this call's argument types change identity at every emission.",
            );
        if (this.genericFunctionAncestors.includes(generic.family))
            this.fail(
                demand.site,
                "Recursive stored generic functions require an already represented signature.",
            );
        throw new GenericFunctionStorageRequired(demand);
    }

    /** The checker type of a value an operation supplies, where its storage names one. */
    public suppliedValueType(value: Value, node: ts.Node): ts.Type | undefined {
        const kind = value.dataType?.kind ?? value.kind;
        if (kind === "number") return this.checker.getNumberType();
        if (kind === "string") return this.checker.getStringType();
        if (kind === "boolean") return this.checker.getBooleanType();
        if (kind !== "error") return undefined;
        const error = this.checker
            .getSymbolsInScope(node, ts.SymbolFlags.Interface)
            .find((symbol) => libraryName(symbol) === "Error");
        return error && this.checker.getDeclaredTypeOfSymbol(error);
    }

    /**
     * A binding typed `unknown` whose value is the native Error a `catch`
     * received (the catch binding, or a `const` it was copied to): an
     * argument naming one instantiates a stored function's parameter with
     * the library Error type.
     */
    private caughtErrorType(
        argument: ts.Expression,
        holdsError: (argument: ts.Identifier) => boolean,
    ): ts.Type | undefined {
        const name = unwrapExpression(argument);
        if (
            !ts.isIdentifier(name) ||
            (this.checker.getTypeAtLocation(name).flags &
                ts.TypeFlags.Unknown) ===
                0 ||
            !holdsError(name)
        )
            return undefined;
        const error = this.checker
            .getSymbolsInScope(name, ts.SymbolFlags.Interface)
            .find((symbol) => libraryName(symbol) === "Error");
        return error && this.checker.getDeclaredTypeOfSymbol(error);
    }

    private fromUnionType(
        type: ts.UnionType,
        node: ts.Node,
    ): DataType | undefined {
        // Record-union document and dictionary demands precede their
        // specialized native layouts.
        if (
            (this.documentRecords.size !== 0 ||
                this.recordDictionaries.size !== 0) &&
            (this.documentRecords.has(this.structIdentity(type)) ||
                this.recordDictionaries.has(this.structIdentity(type)))
        )
            return this.fromStructType(type, node);
        // The one member beside impossible intersections is the union.
        const possible = type.types.filter(
            (member) => !impossibleIntersection(member),
        );
        if (possible.length === 1 && possible.length < type.types.length)
            return this.fromTsType(possible[0]!, node);
        const members = type.types;
        const handles = members.map((member) => this.nativeHandleKind(member));
        if (handles.every((kind) => kind === "mesh" || kind === "scene-node"))
            return { kind: "handle", handle: "scene-node" };
        // DOM interfaces (`HTMLElement | SVGElement`) are one retained
        // element handle: the element's kind is its own, read at run time.
        if (
            members.every(
                (member) =>
                    member.symbol !== undefined &&
                    isUiElementHandleType(member.symbol),
            )
        )
            return { kind: "handle", handle: "ui-element" };
        // `PrimaryAudioBus`: no API hands a program the engine's main bus, so
        // a primary bus it holds is a bus it created.
        if (
            members.every(
                (member, index) =>
                    handles[index] === "audio-bus" ||
                    isPinnedType(member, ["MainBus"]),
            )
        )
            return { kind: "handle", handle: "audio-bus" };
        if (
            members.every(
                (member) =>
                    (member.flags &
                        (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) !==
                    0,
            )
        ) {
            return numberType;
        }
        if (
            members.every(
                (member) =>
                    (member.flags &
                        (ts.TypeFlags.Boolean |
                            ts.TypeFlags.BooleanLiteral)) !==
                    0,
            )
        ) {
            return booleanType;
        }
        if (
            members.every(
                (member) => (member.flags & ts.TypeFlags.StringLiteral) !== 0,
            )
        ) {
            return this.registerEnum(
                type,
                members.map((member) => (member as ts.StringLiteralType).value),
            );
        }
        const tuple = this.fromTupleUnion(type, node);
        if (tuple) return tuple;
        const signature = this.fromOneSignatureUnion(type, node);
        if (signature) return signature;
        const settled = this.fromValueOrPromiseUnion(type, node);
        if (settled) return settled;
        // Tuple alternatives with different lengths still share array storage.
        // Ask the checker for their indexed element union instead of treating
        // length and the array methods as fields of a common record.
        if (members.every((member) => this.arrayMember(member))) {
            if (this.arrayUnionsInProgress.has(type)) return undefined;
            this.arrayUnionsInProgress.add(type);
            try {
                const indexed = this.checker.getIndexTypeOfType(
                    type,
                    ts.IndexKind.Number,
                );
                const element = indexed && this.fromStoredTsType(indexed, node);
                return element ? this.sharedArrayStorage(element) : undefined;
            } finally {
                this.arrayUnionsInProgress.delete(type);
            }
        }
        // Typed arrays beside number arrays (`Float32Array | number[]`) share
        // one numeric view, as an ArrayLike<number> slot storing several
        // kinds of them does.
        if (
            type.types.every((member) =>
                numericArrayMember(this.checker, member),
            ) &&
            type.types.some((member) => !binaryLibraryClass(member))
        )
            return { kind: "numberindex" };
        // Opaque handles, library binary classes and pinned matrices retain
        // their alternatives (`Mat4 | Float32Array` is one F32 storage); a
        // common-field record would discard their owners and identities.
        if (
            handles.every((kind) => kind !== undefined) ||
            type.types.every(binaryStorageMember)
        )
            return this.fromMixedUnion(type, node);
        // A record union whose component stores shapes its own layout does
        // not hold takes the component's layout (`layoutUnion`).
        if (this.recordComponentOf(type) && !this.layoutUnion(type, node))
            return this.fromStructType(type, node);
        // An array beside records (`Ignore | readonly Ignore[]`) is an arm of
        // its own, which `Array.isArray` tells apart: no common-field record
        // holds both.
        if (members.some((member) => this.arrayMember(member)))
            return this.fromMixedUnion(type, node, "arrays");
        // A tagged union whose arm field cannot map has no representation: the
        // common-field struct would hide that field and refuse at the literal
        // that spells it, far from the cause.
        const object = members.every(objectLikeType)
            ? this.mapRecursiveStruct(type, type.aliasSymbol?.name, (name) => {
                  const discriminated = this.fromDiscriminatedObjectUnion(
                      type,
                      node,
                      name,
                      this.armFieldUnions.has(this.structIdentity(type)),
                  );
                  return discriminated !== undefined
                      ? discriminated
                      : (this.fromCommonObjectUnion(type, node, name) ??
                            this.fromPropertyObjectUnion(type, node, name));
              })
            : undefined;
        if (object === null) return undefined;
        return object ?? this.fromMixedUnion(type, node);
    }

    /**
     * Plain functions of one native signature declared apart (`methods[key]`
     * over methods of one shape) are one function storage: every member
     * stores as that signature.
     */
    private fromOneSignatureUnion(
        type: ts.UnionType,
        node: ts.Node,
    ): DataType<"function"> | undefined {
        if (
            !type.types.every(
                (member) =>
                    callSignatures(this.checker, member, "exact").length > 0 &&
                    this.checker.getPropertiesOfType(member).length === 0,
            )
        )
            return undefined;
        const [first, ...rest] = type.types.map((member) =>
            this.fromTsType(member, node),
        );
        return first?.kind === "function" &&
            rest.every(
                (member) =>
                    member?.kind === "function" &&
                    dataTypesEqual(member, first),
            )
            ? first
            : undefined;
    }

    /**
     * `T | Promise<T>` (a result that may settle later) holds either the
     * value or the promise, as one union of the two: awaiting it adopts the
     * promise arm or resolves the value arm. Where a promise is stored as
     * its value, both arms are that value.
     */
    private fromValueOrPromiseUnion(
        type: ts.UnionType,
        node: ts.Node,
    ): DataType | undefined {
        const promises = type.types.filter(
            (member): member is ts.TypeReference =>
                libraryName(member) === "Promise" && isTypeReference(member),
        );
        const promise = promises[0];
        if (!promise || promises.length > 1) return undefined;
        const [argument] = this.checker.getTypeArguments(promise);
        if (!argument) return undefined;
        const settled = unionMembers(argument);
        const values = type.types.filter((member) => member !== promise);
        // Two spellings of one object literal type are distinct checker types.
        const same = (left: ts.Type, right: ts.Type): boolean =>
            left === right ||
            (this.checker.isTypeAssignableTo(left, right) &&
                this.checker.isTypeAssignableTo(right, left));
        if (
            values.length !== settled.length ||
            !values.every((member) =>
                settled.some((candidate) => same(member, candidate)),
            )
        )
            return undefined;
        const value = this.fromTsType(argument, node);
        const promised = this.fromTsType(promise, node);
        if (!value || !promised) return undefined;
        // Outside an asynchronous realm a promise is stored as its value.
        if (dataTypesEqual(promised, value)) return value;
        return promised.kind === "promise" &&
            promised.result &&
            dataTypesEqual(promised.result, value)
            ? { kind: "union", members: [value, promised] }
            : undefined;
    }

    private readonly arrayUnionsInProgress = new EmissionSet<ts.Type>();

    /** The array storing tuples and arrays of several lengths whose elements are stored as `element`. */
    private sharedArrayStorage(element: DataType): DataType<"vector"> {
        return {
            kind: "vector",
            element: markIdentityFunctions(
                this.markStoredObjectReferences(
                    this.arrayElementStorage(element),
                ),
            ),
        };
    }

    /**
     * The array storing a field some arms of a record union declare as
     * tuples or arrays of several lengths, as the union of those types is
     * stored where every arm declares it. Undefined where a type is no
     * array or the elements are stored differently.
     */
    private sharedArrayOfArms(
        types: readonly ts.Type[],
        node: ts.Node,
    ): DataType<"vector"> | undefined {
        let shared: DataType | undefined;
        for (const type of types) {
            const held = arrayShape(this.checker, type)?.element;
            const element = held && this.fromStoredTsType(held, node);
            if (!element || (shared && !dataTypesEqual(shared, element)))
                return undefined;
            shared = element;
        }
        return shared && this.sharedArrayStorage(shared);
    }

    /** Fixed tuple alternatives share lanes where their stored representations agree. */
    private fromTupleUnion(
        type: ts.UnionType,
        node: ts.Node,
    ): DataType | undefined {
        const lanes: (readonly ts.Type[])[] = [];
        for (const member of type.types) {
            const lane = fixedTupleElements(this.checker, member);
            if (!lane) return undefined;
            lanes.push(lane);
        }
        if (
            !lanes[0]?.length ||
            lanes.some((lane) => lane.length !== lanes[0]!.length)
        )
            return undefined;
        const elements: DataType[] = [];
        for (let index = 0; index < lanes[0].length; index++) {
            const candidates = lanes.map((lane) =>
                this.fromStoredTsType(lane[index]!, node),
            );
            const first = candidates[0];
            if (!first) return undefined;
            if (
                candidates.every(
                    (candidate) =>
                        candidate && dataTypesEqual(candidate, first),
                )
            )
                elements.push(first);
            else if (
                candidates.every(
                    (candidate) =>
                        candidate?.kind === "string" ||
                        candidate?.kind === "enum",
                )
            )
                elements.push({ kind: "string" });
            else return undefined;
        }
        return this.tupleStorage(elements);
    }

    /**
     * Mixed scalar/object alternatives retain their own representation and
     * identity, as do a function and one object `typeof` tells apart (an
     * array or its resolver).
     */
    private readonly mixedUnionsInProgress = new EmissionSet<ts.Type>();
    /** Mixed unions reached again through their own arrays: documents. */
    private readonly selfNestedUnions = new EmissionSet<ts.Type>();

    private fromMixedUnion(
        type: ts.UnionType,
        node: ts.Node,
        arrays?: "arrays",
    ): DataType | undefined {
        // A pair of one callable and one other member.
        const callablePair = (): boolean =>
            type.types.length === 2 &&
            type.types.filter(
                (member) =>
                    callSignatures(this.checker, member, "present").length > 0,
            ).length === 1;
        if (
            !type.types.some(
                (member) =>
                    (member.flags &
                        (ts.TypeFlags.StringLike |
                            ts.TypeFlags.NumberLike |
                            ts.TypeFlags.BooleanLike)) !==
                    0,
            ) &&
            !callablePair() &&
            !arrays &&
            !type.types.every(binaryStorageMember) &&
            !type.types.every(
                (member) => this.nativeHandleKind(member) !== undefined,
            )
        )
            return undefined;
        // Scalars and arrays of the union itself (`type Part = number |
        // readonly Part[]`) nest to any depth, as a JSON value does: the
        // union is a document.
        if (this.mixedUnionsInProgress.has(type)) {
            if (!type.types.every((member) => this.documentMember(member)))
                return undefined;
            this.selfNestedUnions.add(type);
            return { kind: "json" };
        }
        this.mixedUnionsInProgress.add(type);
        try {
            const members: DataType[] = [];
            for (const source of type.types) {
                const mapped =
                    (source.flags & ts.TypeFlags.StringLike) !== 0
                        ? { kind: "string" as const }
                        : this.fromTsType(source, node);
                if (!mapped) return undefined;
                const retained = this.markStoredObjectReferences(mapped);
                if (!members.some((member) => dataTypesEqual(member, retained)))
                    members.push(retained);
            }
            if (this.selfNestedUnions.has(type)) return { kind: "json" };
            members.sort((left, right) =>
                this.typeKey(left).localeCompare(this.typeKey(right)),
            );
            return members.length === 1
                ? members[0]
                : { kind: "union", members };
        } finally {
            this.mixedUnionsInProgress.delete(type);
        }
    }

    /** An array, tuple or `ReadonlyArray` type. */
    private arrayMember(member: ts.Type): boolean {
        return (
            this.checker.isTupleType(member) ||
            this.checker.isArrayType(member) ||
            (declaredInDefaultLibrary(member.symbol) &&
                libraryName(member) === "ReadonlyArray")
        );
    }

    /** A primitive, an absence or an array: what a JSON value nests. */
    private documentMember(member: ts.Type): boolean {
        return (
            (member.flags &
                (ts.TypeFlags.StringLike |
                    ts.TypeFlags.NumberLike |
                    ts.TypeFlags.BooleanLike |
                    ts.TypeFlags.Null |
                    ts.TypeFlags.Undefined)) !==
                0 || this.arrayMember(member)
        );
    }

    /**
     * TypeScript exposes only the fields shared by a non-discriminated object
     * union. Store precisely that common structural view so an expression such
     * as `cities[0] ?? fallbackTile` does not force the fallback into the
     * richer City representation when both arms are subsequently used as
     * `{x, y}`.
     */
    private fromCommonObjectUnion(
        type: ts.UnionType,
        node: ts.Node,
        name: string,
    ): DataType | undefined {
        if (type.types.length < 2 || !type.types.every(objectLikeType)) {
            return undefined;
        }
        const propertiesByMember = type.types.map((member) =>
            this.checker.getPropertiesOfType(member),
        );
        const common = propertiesByMember[0]!.filter((property) =>
            propertiesByMember
                .slice(1)
                .every((properties) =>
                    properties.some(({ name }) => name === property.name),
                ),
        );
        if (common.length === 0) return undefined;

        const fields: DataStructField[] = [];
        const presences: FieldPresence[] = [];
        for (const property of common) {
            const memberProperties = propertiesByMember.map((properties) =>
                properties.find(({ name }) => name === property.name)!,
            );
            const memberTypes = memberProperties.map((memberProperty) =>
                this.checker.getTypeOfSymbolAtLocation(
                    memberProperty,
                    memberProperty.valueDeclaration ??
                        memberProperty.declarations?.[0] ??
                        node,
                ),
            );
            const candidates = memberTypes.map((memberType, index) =>
                this.fromRecordFieldType(
                    memberType,
                    node,
                    memberProperties[index],
                ),
            );
            let first = candidates[0];
            if (
                !first ||
                candidates.some(
                    (candidate) =>
                        !candidate ||
                        !dataTypesEqual(candidate, candidates[0]!),
                )
            ) {
                const shared = type.getProperty(property.name);
                first = shared
                    ? this.fromRecordFieldType(
                          this.checker.getTypeOfSymbolAtLocation(shared, node),
                          node,
                          shared,
                      )
                    : undefined;
                if (!first) return undefined;
            }
            const optional = memberProperties.some(
                (member) => (member.flags & ts.SymbolFlags.Optional) !== 0,
            );
            const declarations = memberProperties.flatMap(
                (member) => member.declarations ?? [],
            );
            const stored = this.fieldAbsenceTaggedStorage(
                declarations,
                markIdentityFunctions(this.markStoredObjectReferences(first)),
            );
            fields.push({
                sourceName: property.name,
                name: sanitizeIdentifier(property.name),
                type: stored,
                declarations,
                ...(optional ? { optionalProperty: true } : {}),
                ...(optional && stored.kind !== "optional"
                    ? { defaultWhenMissing: true }
                    : {}),
                ...(propertiesByMember.every((properties) =>
                    propertyIsReadOnly(
                        properties.find(({ name }) => name === property.name)!,
                    ),
                )
                    ? { readOnly: true }
                    : {}),
            });
            presences.push(
                fieldPresence(
                    unionPresence(memberProperties, memberTypes, first),
                    valueAbsence(memberTypes),
                ),
            );
        }

        return this.internMappedStruct(name, fields, presences, undefined, [
            type,
        ]);
    }

    /** Required, non-null payloads use their existing empty storage for an absent union key. */
    private fromPropertyObjectUnion(
        type: ts.UnionType,
        node: ts.Node,
        name: string,
    ): DataType | undefined {
        if (
            type.types.some(
                (member) =>
                    // Class instances retain their nominal owner; their fields
                    // alone cannot represent instanceof or private brands.
                    classInstanceDeclaration(member) !== undefined ||
                    callSignatures(this.checker, member, "exact").length > 0 ||
                    member.getConstructSignatures().length > 0 ||
                    this.checker.getIndexInfosOfType(member).length > 0,
            )
        )
            return undefined;
        const properties = type.types.map((member) =>
            this.checker.getPropertiesOfType(member),
        );
        if (properties.some((members) => members.length === 0))
            return undefined;
        const byName = new Map<string, ts.Symbol[]>();
        for (const members of properties) {
            for (const member of members) {
                const group = byName.get(member.name);
                if (group) group.push(member);
                else byName.set(member.name, [member]);
            }
        }
        const fields: DataStructField[] = [];
        const presences: FieldPresence[] = [];
        for (const [propertyName, members] of byName) {
            const memberTypes = members.map((member) =>
                this.checker.getTypeOfSymbolAtLocation(
                    member,
                    member.valueDeclaration ?? member.declarations?.[0] ?? node,
                ),
            );
            const absent = members.length < properties.length;
            // The part `unrepresentedPart` explains where no layout holds it.
            const unstored = (index: number, reason?: string): undefined => {
                this.unstoredLayoutProperties.set(type, {
                    name: propertyName,
                    type: memberTypes[index]!,
                    ...(reason ? { reason: () => reason } : {}),
                });
                return undefined;
            };
            // An empty payload cannot also stand for a present null/undefined
            // key: a required one that may hold undefined, or a null. An
            // optional key's empty slot is absent, as everywhere.
            if (
                absent &&
                memberTypes.some((member, index) => {
                    const absence = nullability(member);
                    return (
                        absence.null ||
                        ((members[index]!.flags & ts.SymbolFlags.Optional) ===
                            0 &&
                            (absence.undefined || absence.void))
                    );
                })
            )
                return unstored(
                    0,
                    "a member lacks it while another may hold it absent, which one optional slot cannot tell apart",
                );
            const mapped = memberTypes.map((member, index) =>
                this.fromRecordFieldType(member, node, members[index]),
            );
            const first = mapped[0];
            const differing = mapped.findIndex(
                (member) => !member || !first || !dataTypesEqual(member, first),
            );
            if (differing >= 0 || !first)
                return unstored(Math.max(differing, 0));
            const stored = markIdentityFunctions(
                this.markStoredObjectReferences(first),
            );
            const fieldType = absent ? this.nullableType(stored, true) : stored;
            fields.push({
                sourceName: propertyName,
                name: sanitizeIdentifier(propertyName),
                type: fieldType,
                declarations: members.flatMap(
                    (member) => member.declarations ?? [],
                ),
                ...(absent
                    ? { optionalProperty: true, defaultWhenMissing: true }
                    : {}),
                ...(!absent && members.every(propertyIsReadOnly)
                    ? { readOnly: true }
                    : {}),
            });
            presences.push(
                fieldPresence(
                    absent
                        ? "stored"
                        : unionPresence(members, memberTypes, first),
                    valueAbsence(memberTypes),
                ),
            );
        }
        return this.internMappedStruct(name, fields, presences, undefined, [
            type,
        ]);
    }

    /**
     * How literal tags tell a union's object arms apart: `distinguish(index,
     * others, exclude)` gives the tag alternatives, each a conjunction of
     * tag literals, selecting arm `index` among `others` (`exclude` names a
     * tag not to use); undefined when a tag tells no arm apart from another,
     * unless the union stores every member's fields (`armFields`): then the
     * arms no tag tells apart form one group, told apart by their fields.
     */
    private unionArmTags(
        type: ts.UnionType,
        node: ts.Node,
        armFields = false,
    ):
        | {
              readonly propertiesByMember: readonly (readonly ts.Symbol[])[];
              readonly distinguish: (
                  index: number,
                  others: number[],
                  exclude?: string,
              ) => DataStructField["presentForTags"];
              /** The group an arm shares with the arms no tag tells it apart from. */
              readonly root: (index: number) => number;
              /** The arms of `among` outside the group of arm `index`. */
              readonly outside: (
                  index: number,
                  among: readonly number[],
              ) => number[];
              /** Some arms share a group (`armFields` only). */
              readonly grouped: boolean;
          }
        | undefined {
        if (type.types.length < 2 || !type.types.every(objectLikeType)) {
            return undefined;
        }
        const propertiesByMember = type.types.map((member) =>
            this.checker.getPropertiesOfType(member),
        );
        const tags = propertiesByMember.map(
            (properties) =>
                new Map(
                    properties.flatMap((property) => {
                        const declaration =
                            property.valueDeclaration ??
                            property.declarations?.[0] ??
                            node;
                        const values = literalTagValues(
                            this.checker,
                            this.checker.getTypeOfSymbolAtLocation(
                                property,
                                declaration,
                            ),
                        );
                        return values === undefined
                            ? []
                            : [[property.name, values] as const];
                    }),
                ),
        );
        // Several tags may distinguish an arm: a boolean success flag can group
        // multiple failures, whose reason then selects the remaining payload.
        // An arm's tag may admit several literals; it distinguishes the arms
        // whose literals are disjoint from them. Single literals are preferred.
        const distinguish = (
            index: number,
            others: number[],
            exclude?: string,
        ):
            | Array<Array<{ discriminant: string; value: string }>>
            | undefined => {
            const conditions: Array<{
                discriminant: string;
                values: readonly string[];
            }> = [];
            let remaining = others;
            while (remaining.length > 0) {
                const candidates = [...tags[index]!]
                    .filter(([name]) => name !== exclude)
                    .map(([name, values]) => ({
                        discriminant: name,
                        values,
                        covered: remaining.filter((other) =>
                            disjointTag(tags[other]!.get(name), values),
                        ),
                    }))
                    .filter((candidate) => candidate.covered.length > 0)
                    .sort(
                        (left, right) =>
                            Number(left.values.length > 1) -
                                Number(right.values.length > 1) ||
                            right.covered.length - left.covered.length,
                    );
                const selected = candidates[0];
                if (!selected) return undefined;
                conditions.push(selected);
                const covered = new Set(selected.covered);
                remaining = remaining.filter((other) => !covered.has(other));
            }
            // Every combination of the selected tags' literals is one
            // alternative the arm may hold.
            return conditions.reduce<
                Array<Array<{ discriminant: string; value: string }>>
            >(
                (alternatives, { discriminant, values }) =>
                    alternatives.flatMap((alternative) =>
                        values.map((value) => [
                            ...alternative,
                            { discriminant, value },
                        ]),
                    ),
                [[]],
            );
        };
        const indices = type.types.map((_member, index) => index);
        // Arms no tag tells apart form one group. A union whose records hold
        // every member's fields (`armFields`) tells the members of a group
        // apart by the slots of the fields only some of them declare; other
        // unions need every arm told apart by its tags.
        const group = indices.map((index) => index);
        const root = (index: number): number => {
            let found = index;
            while (group[found] !== found) found = group[found]!;
            for (let step = index; group[step] !== found;) {
                const parent = group[step]!;
                group[step] = found;
                step = parent;
            }
            return found;
        };
        // A tag both arms declare with disjoint literals tells them apart,
        // either way round: `distinguish` covers each with the other's tag.
        // Arms declaring the same tags, one literal each, are told apart by
        // any differing literal: they group by their literals.
        const names = [...(tags[0]?.keys() ?? [])];
        const singleLiterals = tags.every(
            (memberTags) =>
                memberTags.size === names.length &&
                names.every((name) => memberTags.get(name)?.length === 1),
        );
        if (singleLiterals) {
            const byLiterals = new Map<string, number>();
            for (const index of indices) {
                const key = JSON.stringify(
                    names.map((name) => tags[index]!.get(name)![0]),
                );
                const first = byLiterals.get(key);
                if (first === undefined) byLiterals.set(key, index);
                else group[root(index)] = root(first);
            }
        } else
            for (const index of indices)
                for (let other = index + 1; other < indices.length; other++)
                    if (
                        ![...tags[index]!].some(([name, values]) =>
                            disjointTag(tags[other]!.get(name), values),
                        )
                    )
                        group[root(other)] = root(index);
        const outside = (index: number, among: readonly number[]): number[] =>
            among.filter((other) => root(other) !== root(index));
        const grouped = new Set(indices.map(root)).size < indices.length;
        // A field only some arms of a group declare tells them apart by its
        // slot: an empty one is absent, so no declaring arm may hold null
        // there. A required arm's undefined is an own undefined its write
        // records (`requireOwnUndefinedField`) for the reads of its presence.
        const slotsTellApart = (): boolean =>
            [
                ...new Set(
                    propertiesByMember.flatMap((properties) =>
                        properties.map(({ name }) => name),
                    ),
                ),
            ].every((name) => {
                const declared = propertiesByMember.map((properties) =>
                    properties.find((property) => property.name === name),
                );
                const lacking = new Set(
                    indices.flatMap((index) =>
                        declared[index] ? [] : [root(index)],
                    ),
                );
                return (
                    !indices.some(
                        (index) => declared[index] && lacking.has(root(index)),
                    ) ||
                    declared.every(
                        (property) =>
                            !property ||
                            !nullability(
                                this.checker.getTypeOfSymbolAtLocation(
                                    property,
                                    property.valueDeclaration ??
                                        property.declarations?.[0] ??
                                        node,
                                ),
                            ).null,
                    )
                );
            });
        // Arms of different groups are told apart pairwise, so `distinguish`
        // tells an arm apart from every arm outside its group: each one's
        // tag covers it at every step. Only a group's arms need fields.
        if (grouped && (!armFields || !slotsTellApart())) return undefined;
        return { propertiesByMember, distinguish, root, outside, grouped };
    }

    /**
     * A closed object union as one native struct: the tag is an enum and fields
     * which exist only in one arm receive an inert default in the other arms.
     * TypeScript's discriminant narrowing guarantees those inactive fields are
     * never observed by valid source code.
     */
    /** `null` when the union is tagged but an arm's field has no representation. */
    private fromDiscriminatedObjectUnion(
        type: ts.UnionType,
        node: ts.Node,
        name: string,
        armFields: boolean,
    ): DataType | undefined | null {
        const arms = this.unionArmTags(type, node, armFields);
        if (!arms) return undefined;
        const { propertiesByMember, distinguish, root, outside, grouped } =
            arms;
        const indices = type.types.map((_member, index) => index);
        const propertyNames: string[] = [];
        for (const properties of propertiesByMember) {
            for (const property of properties) {
                if (!propertyNames.includes(property.name)) {
                    propertyNames.push(property.name);
                }
            }
        }
        const fields: DataStructField[] = [];
        const presences: FieldPresence[] = [];
        for (const propertyName of propertyNames) {
            const memberProperties = propertiesByMember.flatMap(
                (properties) => {
                    const property = properties.find(
                        ({ name: candidate }) => candidate === propertyName,
                    );
                    return property ? [property] : [];
                },
            );
            const propertyTypes = propertiesByMember.flatMap((properties) => {
                const property = properties.find(
                    ({ name: candidate }) => candidate === propertyName,
                );
                if (!property) return [];
                const declaration =
                    property.valueDeclaration ?? property.declarations?.[0];
                return [
                    this.checker.getTypeOfSymbolAtLocation(
                        property,
                        declaration ?? node,
                    ),
                ];
            });
            const declaring = indices.filter((index) =>
                propertiesByMember[index]!.some(
                    (property) => property.name === propertyName,
                ),
            );
            const declares = new Set(declaring);
            const absent = indices.filter((index) => !declares.has(index));
            // A declaring arm's group mates lacking the field tell it apart
            // by its slot, whose empty state no declaring arm holds
            // (`unionArmTags`).
            const absentGroups = new Set(absent.map(root));
            const bySlot = declaring.some((index) =>
                absentGroups.has(root(index)),
            );
            // The tags tell a declaring arm apart from the arms lacking the
            // field outside its group; an arm no tag restricts leaves the
            // slot alone to decide.
            const tagConditions = declaring.map((index) => {
                const conditions = distinguish(
                    index,
                    outside(index, absent),
                    propertyName,
                );
                if (!conditions)
                    throw new Error(
                        "A union field must be distinguished by another tag.",
                    );
                return conditions;
            });
            const presentForTags = tagConditions.some((alternatives) =>
                alternatives.some((alternative) => alternative.length === 0),
            )
                ? undefined
                : tagConditions.flat();
            let mapped: DataType | undefined;
            const literalStrings = propertyTypes.flatMap((propertyType) =>
                unionMembers(propertyType),
            );
            // Arms told apart by their fields may share tag literals.
            mapped = this.literalEnum(type, literalStrings);
            if (!mapped) {
                const candidates = propertyTypes.map((propertyType, index) =>
                    this.fromRecordFieldType(
                        propertyType,
                        node,
                        memberProperties[index],
                    ),
                );
                const first = candidates[0];
                if (
                    !first ||
                    candidates.some(
                        (candidate) =>
                            !candidate || !dataTypesEqual(candidate, first),
                    )
                ) {
                    // A shared property may vary between arms, for example null in
                    // one record and a string in another. Ask the checker for that
                    // property's union instead of choosing one arm's representation.
                    const sharedProperty = type.getProperty(propertyName);
                    mapped = sharedProperty
                        ? this.fromRecordFieldType(
                              this.checker.getTypeOfSymbolAtLocation(
                                  sharedProperty,
                                  node,
                              ),
                              node,
                          )
                        : undefined;
                    // A field only some arms declare has no checker-wide
                    // property union.
                    const nullable = candidates.find(
                        (candidate): candidate is DataType<"optional"> =>
                            candidate?.kind === "optional",
                    );
                    // Tuples of several lengths are one array, as their
                    // union is where every arm declares the field.
                    const array = sharedProperty
                        ? undefined
                        : this.sharedArrayOfArms(
                              propertyTypes.map((propertyType) =>
                                  this.checker.getNonNullableType(propertyType),
                              ),
                              node,
                          );
                    if (array)
                        mapped = nullable
                            ? { ...nullable, inner: array }
                            : array;
                    // Arms storing it one way, some with an empty state
                    // (required in one arm, `?` in another), store it with
                    // that state.
                    if (
                        !mapped &&
                        nullable &&
                        candidates.every(
                            (candidate) =>
                                candidate &&
                                dataTypesEqual(
                                    presentDataType(candidate),
                                    nullable.inner,
                                ),
                        )
                    )
                        mapped = nullable;
                    // Arms storing string literals, some with that empty
                    // state (`shape?: "box"` in one arm, another
                    // literal set in the next), store every arm's literals
                    // with it.
                    const present = literalStrings.filter(
                        (propertyType) =>
                            (propertyType.flags & ts.TypeFlags.Undefined) === 0,
                    );
                    const literals =
                        !mapped && nullable && present.length > 0
                            ? this.literalEnum(type, present)
                            : undefined;
                    if (nullable && literals)
                        mapped = { ...nullable, inner: literals };
                    // Its plain-record payloads can still share one layout,
                    // preserving each payload's identity.
                    if (
                        !mapped &&
                        armFields &&
                        first?.kind === "struct" &&
                        candidates.every(
                            (candidate) => candidate?.kind === "struct",
                        )
                    ) {
                        const records = propertyTypes.map((propertyType) =>
                            this.checker.getNonNullableType(propertyType),
                        );
                        const source = records[0]!;
                        const demand = this.recordDemand(source, node);
                        if (
                            records.every(
                                (record) =>
                                    this.joinableRecord(demand, record) &&
                                    layoutsCompatible(
                                        this.checker,
                                        source,
                                        record,
                                    ),
                            )
                        ) {
                            const joins = records
                                .slice(1)
                                .filter(
                                    (target) =>
                                        !this.joined(source, target) &&
                                        !this.demandedJoins
                                            .get(source)
                                            ?.some(
                                                (join) =>
                                                    join.target === target,
                                            ),
                                )
                                .map((target): RecordJoin => ({
                                    source,
                                    target,
                                    kind: "value",
                                }));
                            if (joins.length) {
                                this.requireJoin({ ...demand, joins });
                                // A planning attempt may finish with a copy;
                                // emission replays with the shared layout.
                                mapped = first;
                            }
                        }
                    }
                    // Arms the tags tell apart may each give the field a
                    // record type of its own: the field holds the one its
                    // arm declares.
                    if (
                        !mapped &&
                        candidates.every(
                            (candidate) => candidate?.kind === "struct",
                        ) &&
                        declaring.every((index, at) =>
                            declaring.every(
                                (other, otherAt) =>
                                    dataTypesEqual(
                                        candidates[at]!,
                                        candidates[otherAt]!,
                                    ) ||
                                    (root(index) !== root(other) &&
                                        distinguish(
                                            index,
                                            [other],
                                            propertyName,
                                        ) !== undefined),
                            ),
                        )
                    ) {
                        const members = candidates.filter(
                            (candidate, index) =>
                                candidates.findIndex((other) =>
                                    dataTypesEqual(other, candidate),
                                ) === index,
                        ) as DataType[];
                        mapped =
                            members.length === 1
                                ? members[0]
                                : { kind: "union", members };
                    }
                    // A field one arm stores as a document stores every
                    // arm's record as one: a replay makes each a document.
                    if (
                        !mapped &&
                        candidates.some(
                            (candidate) => candidate?.kind === "json",
                        ) &&
                        candidates.every(
                            (candidate) =>
                                candidate?.kind === "json" ||
                                candidate?.kind === "struct",
                        )
                    )
                        for (const candidate of candidates)
                            if (candidate?.kind === "struct") {
                                const demand = this.documentRecordDemand(
                                    candidate.name,
                                );
                                if (demand)
                                    throw new NativeRecordStorageRequired(
                                        demand,
                                    );
                            }
                    // Grouped arms fall back to the members' common view.
                    if (!mapped) {
                        // The part `unrepresentedPart` explains: the arm type
                        // no storage holds, else the property's union.
                        const unstored = candidates.findIndex(
                            (candidate) => !candidate,
                        );
                        const shared = type.getProperty(propertyName);
                        this.unstoredLayoutProperties.set(type, {
                            name: propertyName,
                            type:
                                unstored >= 0 || !shared
                                    ? propertyTypes[Math.max(unstored, 0)]!
                                    : this.checker.getTypeOfSymbolAtLocation(
                                          shared,
                                          node,
                                      ),
                            ...(unstored < 0
                                ? {
                                      reason: () =>
                                          `its arms store it as ${candidates.map((candidate) => JSON.stringify(candidate)).join(", ")}`,
                                  }
                                : {}),
                        });
                        return grouped ? undefined : null;
                    }
                } else {
                    mapped = first;
                }
            }
            if (bySlot) mapped = this.nullableType(mapped, true);
            fields.push({
                sourceName: propertyName,
                name: sanitizeIdentifier(propertyName),
                declarations: memberProperties.flatMap(
                    (member) => member.declarations ?? [],
                ),
                type: markIdentityFunctions(
                    this.markStoredObjectReferences(mapped),
                ),
                ...(bySlot ||
                memberProperties.some(
                    (property) =>
                        (property.flags & ts.SymbolFlags.Optional) !== 0,
                )
                    ? {
                          optionalProperty: true,
                          ...(mapped.kind !== "optional"
                              ? { defaultWhenMissing: true }
                              : {}),
                      }
                    : {}),
                ...(memberProperties.length === type.types.length &&
                memberProperties.every(propertyIsReadOnly)
                    ? { readOnly: true }
                    : {}),
                ...(absent.length
                    ? {
                          defaultWhenMissing: true,
                          ...(presentForTags ? { presentForTags } : {}),
                      }
                    : {}),
            });
            // A field some arms lack is an own key by tag, which no
            // presence read decides; its presence within those arms is
            // kept apart for reads that test the tags. A field group mates
            // lack is own while its slot holds a value.
            const presence = bySlot
                ? storedPresence(fields.at(-1)!.type, false)
                : unionPresence(
                      memberProperties,
                      propertyTypes,
                      fields.at(-1)!.type,
                  );
            const tagged = presentForTags !== undefined;
            presences.push(
                fieldPresence(
                    tagged ? "ambiguous" : presence,
                    valueAbsence(propertyTypes),
                    tagged ? presence : undefined,
                ),
            );
        }
        return this.internMappedStruct(name, fields, presences, undefined, [
            type,
        ]);
    }

    /**
     * A tuple with a rest element (`readonly [Seat, ...Seat[]]`, an array the
     * type system keeps non-empty) is an array of its elements' one storage,
     * as `Array` and `ReadonlyArray` are: a span when read-only.
     */
    private restTupleArray(
        reference: ts.TypeReference,
        node: ts.Node,
    ): DataType | undefined {
        const lanes = tupleElements(this.checker, reference);
        if (!lanes?.length) return undefined;
        const stored = lanes.map((lane) =>
            this.arrayStoredElement(lane.type, node),
        );
        const element = stored[0];
        if (
            !element ||
            stored.some((lane) => !lane || !dataTypesEqual(lane, element))
        )
            return undefined;
        const readonly = (reference.target as ts.TupleType).readonly;
        return !readonly || element.kind === "boolean"
            ? { kind: "vector", element }
            : { kind: "span", element };
    }

    private fromTupleType(
        reference: ts.TypeReference,
        node: ts.Node,
    ): DataType | undefined {
        const lanes = boundedTupleElements(this.checker, reference);
        if (!lanes) return this.restTupleArray(reference, node);
        const elements = lanes.map((lane) => lane.type);
        // An empty tuple (`[] as const`) is an array of no elements: a
        // zero-length numeric tuple, which any array storage of a joined
        // layout holds (`joinedStorage`).
        if (elements.length === 0) return { kind: "tuple", arity: 0 };
        // The shared element layout can represent fields such as null in one
        // arm even when that arm has no useful standalone record storage.
        if (
            elements.every(
                (element) =>
                    (this.resolveTypeParameter(element).flags &
                        ts.TypeFlags.Object) !==
                    0,
            )
        ) {
            const indexed = this.checker.getIndexTypeOfType(
                reference,
                ts.IndexKind.Number,
            );
            const element = indexed && this.fromTsType(indexed, node);
            if (element?.kind === "struct")
                return {
                    kind: "vector",
                    element: this.markStoredObjectReferences(element),
                };
        }
        const mapped = elements.map((element) =>
            this.fromStoredTsType(element, node),
        );
        if (mapped.some((element) => !element)) {
            return undefined;
        }
        const complete = mapped as DataType[];
        return this.tupleStorage(complete);
    }

    /** What a `keys`, `values` or `entries` iterator over keys and their values yields. */
    public mapPartElement(
        part: "keys" | "values" | "entries",
        key: DataType,
        value: DataType,
    ): DataType {
        return part === "entries"
            ? this.tupleStorage([key, value])
            : part === "values"
              ? value
              : key;
    }

    public tupleStorage(elements: DataType[]): DataType<"vector" | "tuple"> {
        if (
            elements.length > 0 &&
            elements.every(
                (element) =>
                    element.kind === "string" || element.kind === "enum",
            )
        )
            return { kind: "vector", element: { kind: "string" } };
        if (elements.every((element) => element.kind === "number")) {
            return {
                kind: "tuple",
                arity: elements.length,
            };
        }
        // Tuples share array identity. Heterogeneous lanes use a nullable union
        // so dynamic writes, resizing and missing elements use ordinary array
        // operations instead of separate fixed-product mutation paths.
        const first = elements[0]!;
        if (elements.every((element) => dataTypesEqual(element, first))) {
            return {
                kind: "vector",
                element: this.markStoredObjectReferences(first),
            };
        }
        const members: DataType[] = [];
        const append = (type: DataType): void => {
            if (type.kind === "optional" || type.kind === "tagged")
                append(type.inner);
            else if (type.kind === "union") type.members.forEach(append);
            else if (type.kind === "enum") append({ kind: "string" });
            else if (!members.some((member) => dataTypesEqual(member, type)))
                members.push(type);
        };
        elements
            .map((element) => this.markStoredObjectReferences(element))
            .forEach(append);
        // An erased lane already stores every primitive and both absent
        // values. Wrapping it in an optional union would lose those tags.
        if (members.some((member) => member.kind === "json"))
            return { kind: "vector", element: { kind: "json" } };
        const tagged = elements.some((type) => type.kind === "tagged");
        const undefinedOnly =
            !tagged &&
            elements.every(
                (element) =>
                    element.kind !== "optional" || element.undefinedOnly,
            )
                ? true
                : undefined;
        const element: DataType = {
            kind: "optional",
            ...(undefinedOnly ? { undefinedOnly } : {}),
            inner:
                members.length === 1 ? members[0]! : { kind: "union", members },
        };
        return {
            kind: "vector",
            element: tagged ? { kind: "tagged", inner: element } : element,
        };
    }

    /**
     * Whether `type` is an intersection with a record type stored as
     * documents (`T & { id: number }` over a parsed `T`): its records are
     * that type's records too, so they are documents.
     */
    private intersectsDocumentRecord(type: ts.Type): boolean {
        return (
            this.documentRecords.size !== 0 &&
            intersectedParts(type).some((part) =>
                this.documentRecords.has(
                    this.structIdentity(
                        this.checker.getNonNullableType(
                            this.resolveTypeParameter(part),
                        ),
                    ),
                ),
            )
        );
    }

    private fromStructType(
        type: ts.Type,
        node: ts.Node,
        call?: DataType<"function">,
    ): DataType | undefined {
        const identity = this.structIdentity(type);
        const view = this.objectViews.get(identity);
        const instance =
            view && "instance" in view
                ? this.classInstanceType(view.instance)
                : undefined;
        if (instance)
            return this.withClassDemand(true, () =>
                this.fromLocalClassType(instance, node),
            );
        if (view && "storage" in view) {
            const document = this.documentRecords.get(identity);
            const dictionary = this.recordDictionaries.get(identity);
            if (document)
                this.fail(
                    node,
                    conflictingRecordViews([
                        view.site,
                        { storage: "document", node: document },
                    ]),
                );
            if (dictionary)
                this.fail(
                    node,
                    conflictingRecordViews([
                        view.site,
                        {
                            storage: dictionaryStorage(dictionary.value),
                            node: dictionary.node,
                        },
                    ]),
                );
            return view.storage;
        }
        if (
            this.documentRecords.has(identity) ||
            this.intersectsDocumentRecord(type)
        )
            return { kind: "json" };
        const dictionary = this.recordDictionaries.get(identity)?.value;
        if (dictionary)
            return {
                kind: "map",
                dictionary: true,
                key: { kind: "string" },
                value: { kind: dictionary },
            };
        // A record component's struct takes its widest member's name, and
        // stores the functions any named member declares.
        const component = this.recordComponentOf(type);
        const preferredName = declaredRecordName(component?.named ?? type);
        const storesFunctions =
            preferredName !== undefined ||
            this.classDemanded ||
            component?.members.some(
                (member) => declaredRecordName(member) !== undefined,
            ) === true;
        return (
            this.mapRecursiveStruct(type, preferredName, (name) =>
                this.fromStructTypeInner(
                    type,
                    node,
                    name,
                    storesFunctions,
                    call,
                ),
            ) ?? undefined
        );
    }

    /** Recursive fields resolve to one provisional identity; declined layouts leave no stored types. */
    private mapRecursiveStruct(
        type: ts.Type,
        preferredName: string | undefined,
        build: (name: string) => DataType | undefined | null,
    ): DataType | undefined | null {
        const identity = this.structIdentity(type);
        const completed = this.structTypesByIdentity.get(identity);
        if (completed) {
            return completed;
        }
        const activeName = this.structNamesInProgress.get(identity);
        if (activeName) {
            this.referenceStructNames.add(activeName);
            return { kind: "struct", name: activeName };
        }
        return new EmissionTransaction().run(
            () => {
                const name = this.uniqueName(
                    preferredName
                        ? sanitizeIdentifier(preferredName)
                        : `Record${++this.anonymousStructIndex}`,
                    this.structNames,
                );
                this.structNamesInProgress.set(identity, name);
                try {
                    const mapped = build(name);
                    if (mapped?.kind === "struct")
                        this.structTypesByIdentity.set(identity, mapped);
                    return mapped;
                } finally {
                    this.structNamesInProgress.delete(identity);
                }
            },
            (mapped) => mapped?.kind === "struct",
        );
    }

    /**
     * Runs `map` with a generic receiver's instantiation in force.
     *
     * Everything inlined under one `this` sees the same substitution, which
     * is what makes a generic class's method body resolve `P` the way the
     * construction site spelled it.
     */
    public setActiveTypeArguments(
        substitution: ReadonlyMap<ts.Symbol, ts.Type> | undefined,
    ): void {
        this.activeTypeArguments = substitution;
        this.activeTypeArgumentFrameKey = substitution
            ? this.frameKey(substitution)
            : undefined;
        this.refreshTypeArgumentKey();
    }

    /** {@link withTypeArguments} for each of `frames`, outermost first. */
    public withTypeArgumentFrames<T>(
        frames: readonly (ReadonlyMap<ts.Symbol, ts.Type> | undefined)[],
        work: () => T,
        index = 0,
    ): T {
        return index === frames.length
            ? work()
            : this.withTypeArguments(frames[index], () =>
                  this.withTypeArgumentFrames(frames, work, index + 1),
              );
    }

    /** Runs `work` with a generic call's instantiation in force above the receiver's. */
    public withTypeArguments<T>(
        substitution: ReadonlyMap<ts.Symbol, ts.Type> | undefined,
        work: () => T,
    ): T {
        if (!substitution) {
            return work();
        }
        this.callTypeArguments.push(substitution);
        this.callTypeArgumentKeys.push(this.frameKey(substitution));
        this.refreshTypeArgumentKey();
        try {
            return work();
        } finally {
            this.callTypeArguments.pop();
            this.callTypeArgumentKeys.pop();
            this.refreshTypeArgumentKey();
        }
    }

    /** Snapshot the lexical generic environment for a returned callable. */
    public captureTypeArguments(): ReadonlyMap<ts.Symbol, ts.Type> | undefined {
        const frames = this.typeArgumentFrames();
        if (frames.length === 0) return undefined;
        return new EmissionMap(frames.flatMap((frame) => [...frame]));
    }

    /** Every substitution in force, the receiver's beneath the calls'. */
    private typeArgumentFrames(): readonly ReadonlyMap<ts.Symbol, ts.Type>[] {
        return [
            ...(this.activeTypeArguments ? [this.activeTypeArguments] : []),
            ...this.callTypeArguments,
        ];
    }

    /** One frame's share of the struct-identity key, spelled once when the frame is pushed. */
    private frameKey(frame: ReadonlyMap<ts.Symbol, ts.Type>): string {
        return [...frame.values()]
            .map((argument) => this.checker.typeToString(argument))
            .join(",");
    }

    /** The receiver frame's key, and the call frames' keys beside their stack. */
    @journaled private accessor activeTypeArgumentFrameKey: string | undefined;
    private readonly callTypeArgumentKeys: string[] = emissionArray([]);

    /**
     * The struct-identity key folds every instantiation in force in, and it
     * is the same string for the whole window a substitution is in force --
     * so it is joined when the frames change rather than per cache lookup.
     */
    private refreshTypeArgumentKey(): void {
        this.activeTypeArgumentKey = [
            ...(this.activeTypeArgumentFrameKey === undefined
                ? []
                : [this.activeTypeArgumentFrameKey]),
            ...this.callTypeArgumentKeys,
        ].join(";");
    }

    /** The active substitution, so a receiver can carry it. */
    public typeArgumentsOf(
        declaration: ts.ClassLikeDeclaration,
        type: ts.Type,
    ): ReadonlyMap<ts.Symbol, ts.Type> | undefined {
        const parameters = declaration.typeParameters;
        if (!parameters || parameters.length === 0) {
            return undefined;
        }
        const objectType = type as ts.ObjectType;
        const supplied =
            (objectType.objectFlags & ts.ObjectFlags.Reference) !== 0
                ? this.checker.getTypeArguments(type as ts.TypeReference)
                : [];
        const substitution = new EmissionMap<ts.Symbol, ts.Type>();
        parameters.forEach((parameter, index) => {
            const argument = supplied[index];
            const symbol = this.checker.getTypeAtLocation(parameter).symbol;
            if (argument && symbol) {
                substitution.set(symbol, argument);
            }
        });
        return substitution.size > 0 ? substitution : undefined;
    }

    /** The type a type parameter stands for here, when one is in force. */
    private substituteTypeParameter(type: ts.Type): ts.Type | undefined {
        if ((type.flags & ts.TypeFlags.TypeParameter) === 0 || !type.symbol) {
            return undefined;
        }
        const frames = this.typeArgumentFrames();
        for (let index = frames.length - 1; index >= 0; index -= 1) {
            const argument = frames[index]!.get(type.symbol);
            if (argument !== undefined) {
                return argument === type ? undefined : argument;
            }
        }
        return undefined;
    }

    /** Whether a generic call's type arguments are in force (`resolveTypeParameter`). */
    public substitutesTypeParameters(): boolean {
        return (
            this.activeTypeArguments !== undefined ||
            this.callTypeArguments.length > 0
        );
    }

    /** A type with every type parameter in force replaced by its argument. */
    public resolveTypeParameter(type: ts.Type): ts.Type {
        if ((type.flags & ts.TypeFlags.TypeParameter) === 0) return type;
        const seen = new Set<ts.Type>();
        while (!seen.has(type)) {
            seen.add(type);
            const next = this.substituteTypeParameter(type);
            if (!next) break;
            type = next;
        }
        return type;
    }

    /**
     * Whether a type still mentions a parameter the active substitution
     * replaces, so two instantiations of one generic declaration cannot
     * share a cached struct.
     *
     * The walk covers every place a parameter can hide inside one type: a
     * union or intersection constituent, a reference's own type arguments,
     * callable signatures, and the members of an anonymous or instantiated
     * object -- an inline `{ part: P; distance: number }` is spelled identically under two
     * instantiations and would otherwise read back the first one's struct.
     * `seen` closes the recursion on self-referential shapes, and every
     * branch is a disjunction over a set, so no answer depends on order.
     * Given `found`, the walk collects every such parameter instead of
     * stopping at the first.
     */
    private mentionsSubstitution(
        type: ts.Type,
        seen: Set<ts.Type> = new EmissionSet(),
        found?: Set<ts.Type>,
    ): boolean {
        if (this.typeArgumentFrames().length === 0 || seen.has(type)) {
            return false;
        }
        seen.add(type);
        if (this.substituteTypeParameter(type)) {
            if (!found) return true;
            found.add(type);
            return false;
        }
        const constituents =
            (type.flags & (ts.TypeFlags.Union | ts.TypeFlags.Intersection)) !==
            0
                ? (type as ts.UnionOrIntersectionType).types
                : [];
        if (
            constituents.some((member) =>
                this.mentionsSubstitution(member, seen, found),
            )
        ) {
            return true;
        }
        const objectType = type as ts.ObjectType;
        if ((type.flags & ts.TypeFlags.Object) === 0) {
            return false;
        }
        if (
            (objectType.objectFlags & ts.ObjectFlags.Reference) !== 0 &&
            this.checker
                .getTypeArguments(type as ts.TypeReference)
                .some((argument) =>
                    this.mentionsSubstitution(argument, seen, found),
                )
        ) {
            return true;
        }
        // A mapped type over a parameter (`Omit<T, "id">`) has no members
        // to walk: its alias arguments name what it maps.
        if (
            (objectType.objectFlags & ts.ObjectFlags.Mapped) !== 0 &&
            type.aliasTypeArguments?.some((argument) =>
                this.mentionsSubstitution(argument, seen, found),
            )
        ) {
            return true;
        }
        if (
            callSignatures(this.checker, type, "exact").some((signature) =>
                this.signatureMentionsSubstitution(signature, seen, found),
            )
        ) {
            return true;
        }
        // A named interface or class declares its members against its own
        // parameters, which the reference arguments above already answer for.
        // What is left is the object whose members ARE the type: an anonymous
        // literal, or an instantiation of one.
        if (
            (objectType.objectFlags &
                (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Instantiated)) ===
            0
        ) {
            return false;
        }
        return this.checker
            .getPropertiesOfType(type)
            .some((property) =>
                this.mentionsSubstitution(
                    this.checker.getTypeOfSymbol(property),
                    seen,
                    found,
                ),
            );
    }

    /**
     * Whether a signature mentions a parameter the active substitution
     * replaces (`mentionsSubstitution`): as one of its own type parameters,
     * their constraints or defaults, its parameters' types or its result.
     */
    private signatureMentionsSubstitution(
        signature: ts.Signature,
        seen: Set<ts.Type>,
        found?: Set<ts.Type>,
    ): boolean {
        const mentions = (type: ts.Type | undefined): boolean =>
            type !== undefined && this.mentionsSubstitution(type, seen, found);
        return (
            (signature.typeParameters ?? []).some(
                (parameter) =>
                    mentions(parameter) ||
                    mentions(parameter.getConstraint()) ||
                    mentions(parameter.getDefault()),
            ) ||
            signature
                .getParameters()
                .some((parameter) =>
                    mentions(this.checker.getTypeOfSymbol(parameter)),
                ) ||
            mentions(signature.getReturnType())
        );
    }

    /**
     * The type parameters in force `types` and `signatures` mention
     * (`mentionsSubstitution`), added to `found`; one `seen` walks each
     * type once.
     */
    private substitutionsMentioned(
        types: readonly (ts.Type | undefined)[],
        signatures: readonly ts.Signature[] = [],
        seen: Set<ts.Type> = new EmissionSet(),
        found = new Set<ts.Type>(),
    ): Set<ts.Type> {
        for (const signature of signatures)
            this.signatureMentionsSubstitution(signature, seen, found);
        for (const type of types)
            if (type) this.mentionsSubstitution(type, seen, found);
        return found;
    }

    /**
     * The record a keyed collection instantiation stores when the program's
     * own object implements it (`collectionViews`): a `ReadonlyMap` or
     * `ReadonlySet` view's member reads and calls are that object's own,
     * and one layout holds one such object type. A `Map`, `Set` or weak
     * collection is native storage no such object is.
     */
    private ownCollectionView(
        view: ts.Type,
        name: string,
        node: ts.Node,
    ): DataType | undefined {
        const implementations = collectionViews(
            this.classHierarchy.program,
        ).get(view);
        const implemented = implementations?.[0];
        if (!implementations || !implemented) return undefined;
        const { own, site } = implemented;
        if (name !== "ReadonlyMap" && name !== "ReadonlySet")
            return this.fail(
                site,
                `A '${this.checker.typeToString(own)}' object stored as '${this.checker.typeToString(view)}' is not a native ${name}: only a ReadonlyMap or ReadonlySet view keeps the program's own object and its members.`,
            );
        const stored = implementations.map((implementation) =>
            this.fromStoredTsType(implementation.own, node),
        );
        const [first] = stored;
        if (
            first?.kind !== "struct" ||
            stored.some((other) => !other || !dataTypesEqual(other, first))
        )
            return this.fail(
                site,
                `A '${this.checker.typeToString(view)}' the program's own object implements is stored as that object's record; ${implementations.map((implementation) => `'${this.checker.typeToString(implementation.own)}'`).join(" and ")} share no one record layout.`,
            );
        return first;
    }

    private structIdentity(type: ts.Type): ts.Symbol | ts.Type | string {
        // A generic alias inside its own body still names the same checker
        // type under different substitutions; resolve that distinction first.
        if (this.mentionsSubstitution(type)) {
            // An instantiation a record joined is its component's struct.
            const instantiation = this.instantiatedRecordOf(type);
            const component =
                instantiation && this.recordComponents.get(instantiation);
            if (component) return component.key;
            const frames = this.typeArgumentFrames();
            const identities = this.substitutedStructIdentities.get(type) ?? [];
            const existing = identities.find((identity) =>
                sameTypeFrames(identity.frames, frames),
            );
            if (existing) return existing.key;
            const key = `substituted:${this.nextSubstitutedStructIdentity++}`;
            this.substitutedStructIdentities.set(type, [
                ...identities,
                {
                    frames: frames.map((frame) => new Map(frame)),
                    key,
                },
            ]);
            return key;
        }
        // A name several checker types share keys each by the type
        // (`recordIdentity`): `Record<ClosedKeys, T>` and `Record<string, U>`
        // expose different property sets. The members of a record component
        // are one struct.
        const own = recordIdentity(this.checker, type);
        return this.recordComponents.get(own)?.key ?? own;
    }

    /**
     * Storage for a binding whose type admits only `undefined` (`void`,
     * `undefined`, a type parameter instantiated as either): it holds
     * nothing but its state of having been assigned.
     */
    public undefinedOnlyStorage(type: ts.Type): DataType | undefined {
        const resolved = this.resolveTypeParameter(type);
        return undefinedOnly(resolved) ? { kind: "undefined" } : undefined;
    }

    /** Required undefined fields own a key independently of their payload. */
    private fromRecordFieldType(
        type: ts.Type,
        node: ts.Node,
        property?: ts.Symbol,
    ): DataType | undefined {
        const assertedHandle = this.assertedHandleFieldStorage(node, property);
        if (assertedHandle) return assertedHandle;
        if (
            property?.declarations?.some((declaration) =>
                this.documentProperties.has(declaration),
            )
        )
            return { kind: "json" };
        const resolved = this.resolveTypeParameter(type);
        const members = unionMembers(resolved);
        // A required null-only field has storage before its record joins
        // another shape; the joined layout can then hold its null value.
        if (members.every((member) => (member.flags & ts.TypeFlags.Null) !== 0))
            return { kind: "null" };
        // A field typed `object` holds dynamic values, as such a binding does
        // (`dynamicJsonType`): the records it holds keep their identity. So
        // does one typed `unknown`, or a dictionary of unknown values, where
        // storage is dynamic; elsewhere its record keeps the concrete values
        // it holds.
        const present = this.checker.getNonNullableType(resolved);
        if (
            (this.dynamicJsonStorage &&
                ((resolved.flags & ts.TypeFlags.Unknown) !== 0 ||
                    (!this.checker.isArrayLikeType(present) &&
                        this.dynamicJsonType(present) !== undefined))) ||
            this.holdsObjectValue(present)
        )
            return { kind: "json" };
        if (!undefinedOnly(resolved)) {
            const mapped = this.fromTsType(type, node);
            return mapped && property?.declarations?.length === 1
                ? this.absenceTaggedStorage(property.declarations[0], mapped)
                : mapped;
        }
        if (property && (property.flags & ts.SymbolFlags.Optional) !== 0)
            return this.nullableType({ kind: "undefined" }, true);
        return { kind: "undefined" };
    }

    /**
     * The own keys an object literal creates, in JavaScript's order: integer
     * keys ascending, then the others as written, a spread inserting its
     * source's keys where it stands and a later key keeping the position of
     * the one it overwrites. TypeScript orders a spread's synthesized type
     * otherwise. Undefined for a type no object literal declares, or one
     * with a computed key.
     */
    private objectLiteralKeyOrder(type: ts.Type): string[] | undefined {
        const literal = type.symbol?.declarations?.[0];
        if (!literal || !ts.isObjectLiteralExpression(literal))
            return undefined;
        const keys: string[] = [];
        for (const member of objectLiteralMembers(literal)) {
            // A `__proto__` setter creates no own key.
            if (member.kind === "proto") continue;
            if (member.kind === "spread") {
                const source = this.checker.getNonNullableType(
                    this.checker.getTypeAtLocation(member.node.expression),
                );
                keys.push(
                    ...(this.objectLiteralKeyOrder(source) ??
                        this.checker
                            .getPropertiesOfType(source)
                            .map((symbol) => symbol.name)),
                );
                continue;
            }
            if (member.key === undefined) return undefined;
            keys.push(member.key);
        }
        return ownKeyOrder(keys);
    }

    /** Intersection constraints keep their refinements without hiding concrete generic fields. */
    private structProperties(type: ts.Type): readonly StructProperty[] {
        const keyed = this.keyedProperties(type);
        if (keyed) return keyed;
        const declared = sourceOrderedProperties(this.checker, type);
        // A literal's fields follow the order its own keys are created in.
        const order = this.objectLiteralKeyOrder(type);
        const properties = (
            order
                ? inKeyOrder(declared, (symbol) => symbol.name, order)
                : declared
        ).map(declaredStructProperty);
        if (!type.isIntersection()) return properties;
        // In its members' order, as the checker orders a concrete
        // intersection's: a member a type parameter names contributes the
        // properties of the instantiation in force where it stands.
        const declaredByName = new Map(
            properties.map((property) => [property.symbol.name, property]),
        );
        const byName = new Map<string, StructProperty>();
        // Each name's properties as the members declare it under the
        // instantiation, and whether a substituted member is among them.
        const resolved = new Map<
            string,
            { declared: StructProperty[]; substituted: boolean }
        >();
        for (const member of type.types) {
            const concrete = this.resolveTypeParameter(member);
            const keyed = this.keyedProperties(concrete);
            const substituted = concrete !== member || keyed !== undefined;
            for (const property of keyed ??
                (concrete.isIntersection()
                    ? this.structProperties(concrete)
                    : this.checker
                          .getPropertiesOfType(concrete)
                          .map(declaredStructProperty))) {
                const name = property.symbol.name;
                const entry = resolved.get(name);
                if (entry) {
                    entry.declared.push(property);
                    entry.substituted ||= substituted;
                } else
                    resolved.set(name, {
                        declared: [property],
                        substituted,
                    });
                if (!byName.has(name))
                    byName.set(name, declaredByName.get(name) ?? property);
            }
        }
        // The checker types a property a substituted member declares against
        // the parameter (`T["tower"]`); where every member declaring it
        // agrees under the instantiation, the property is that one.
        for (const [name, { declared, substituted }] of resolved)
            if (substituted && this.agreeingProperties(declared))
                byName.set(name, declared[0]!);
        for (const property of properties)
            if (!byName.has(property.symbol.name))
                byName.set(property.symbol.name, property);
        return [...byName.values()];
    }

    /**
     * Whether properties of one name are one property: one type, the same
     * optionality and mutability, and data declarations only (an accessor's
     * declaration decides its slot).
     */
    private agreeingProperties(declared: readonly StructProperty[]): boolean {
        const [first] = declared;
        if (!first) return false;
        const type = this.checker.getTypeOfSymbol(first.symbol);
        const readOnly = propertyIsReadOnly(first.symbol);
        const optional = structPropertyOptional(first);
        return declared.every(
            (property) =>
                this.checker.getTypeOfSymbol(property.symbol) === type &&
                property.optionality === first.optionality &&
                structPropertyOptional(property) === optional &&
                propertyIsReadOnly(property.symbol) === readOnly &&
                (property.symbol.declarations ?? []).every(
                    (declaration) =>
                        !this.getterProperties.has(declaration) &&
                        !this.setterProperties.has(declaration),
                ),
        );
    }

    /**
     * The selection of a mapped type selecting a record's properties by key
     * (`keyedSelection`) whose arguments the instantiation in force
     * substitutes: the checker gives its properties against the parameters'
     * constraints, the instantiation's record holds them.
     */
    private substitutedSelection(type: ts.Type): KeyedSelection | undefined {
        const selection = keyedSelection(type);
        return selection && this.mentionsSubstitution(type)
            ? selection
            : undefined;
    }

    /**
     * The properties of a mapped type over a substituted record
     * (`substitutedSelection`): those of the record that the keys' literals
     * select, or leave, or all of them (`keyof T`), each keeping its
     * modifiers but the optionality the mapped type gives it, as a
     * homomorphic mapped type does. Undefined for any other type and for
     * keys that are not string literals.
     */
    private keyedProperties(
        type: ts.Type,
    ): readonly StructProperty[] | undefined {
        const selection = this.substitutedSelection(type);
        if (!selection) return undefined;
        let names: Set<string> | undefined;
        if (selection.keys) {
            names = new Set();
            for (const key of unionMembers(
                this.resolveTypeParameter(selection.keys),
            )) {
                if (!key.isStringLiteral()) return undefined;
                names.add(key.value);
            }
        }
        return this.structProperties(
            this.resolveTypeParameter(selection.record),
        )
            .filter(
                (property) =>
                    !names ||
                    names.has(property.symbol.name) === selection.kept,
            )
            .map(({ symbol, optionality }) => ({
                symbol,
                optionality: selection.optionality ?? optionality,
            }));
    }

    /**
     * The properties a record type's struct holds, each with every
     * declaration of it the struct stores: the type's own, or, for a member
     * of a record component, the union of its shapes' properties (its
     * members', a record union's arms') in the widest shape's order, a
     * property some shape holding records of its own (`holders`, not a
     * view of the others') lacks held absent in that shape's records. The
     * instantiations a component joined beside its shapes add theirs, each
     * declared under its instantiation (`instantiationLayout`).
     */
    private layoutProperties(type: ts.Type): {
        readonly holders: readonly ts.Type[];
        readonly properties: ReadonlyMap<
            string,
            readonly OwnedStructProperty[]
        >;
    } {
        const component = this.recordComponentOf(type);
        const shapes = component?.shapes ?? [type];
        const properties = new Map<string, OwnedStructProperty[]>();
        const add = (owned: OwnedStructProperty): void => {
            const declared = properties.get(owned.symbol.name);
            if (declared) declared.push(owned);
            else properties.set(owned.symbol.name, [owned]);
        };
        for (const owner of shapes)
            for (const property of this.structProperties(owner))
                add({ owner, ...property });
        for (const identity of component?.instantiated ?? []) {
            const layout = this.instantiationLayout(identity);
            if (!layout) continue;
            for (const property of this.withTypeArguments(
                layout.substitution,
                () => this.structProperties(layout.type),
            ))
                add({
                    owner: layout.type,
                    ...property,
                    substitution: layout.substitution,
                });
        }
        return {
            holders: shapes.filter((shape) => !component?.views.has(shape)),
            properties,
        };
    }

    /**
     * The type a struct property holds, as the checker types a concrete
     * mapped type's: its symbol's, with `undefined` where the mapped type
     * makes it optional (`Partial<T>`) and without it where it makes it
     * required (`Required<T>`).
     */
    private structPropertyType(
        { symbol, optionality }: StructProperty,
        location: ts.Node,
    ): ts.Type {
        const type = this.checker.getTypeOfSymbolAtLocation(symbol, location);
        if (optionality === "+")
            return this.checker.getNullableType(type, ts.TypeFlags.Undefined);
        if (optionality === undefined) return type;
        const present = this.checker.getNonNullableType(type);
        return unionMembers(type).some(
            (member) => (member.flags & ts.TypeFlags.Null) !== 0,
        )
            ? this.checker.getNullableType(present, ts.TypeFlags.Null)
            : present;
    }

    /**
     * The storage a record union stores its property `name` in, where it
     * holds the storage of every shape declaring it (`values`): numeric
     * tuples of several lengths in a number array, a value and null in a
     * nullable slot. Undefined when no union of `unions` declares it in
     * every arm or holds them all.
     */
    private unionFieldStorage(
        unions: readonly ts.UnionType[],
        name: string,
        values: readonly { type: ts.Type; mapped: DataType | undefined }[],
        node: ts.Node,
    ): DataType | undefined {
        const storage = (type: DataType): DataType =>
            type.kind === "optional" ? storage(type.inner) : type;
        for (const union of unions) {
            const property = union.getProperty(name);
            const mapped =
                property &&
                this.fromRecordFieldType(
                    this.checker.getTypeOfSymbolAtLocation(property, node),
                    node,
                    property,
                );
            if (!mapped) continue;
            const held = storage(mapped);
            if (
                values.every(({ type, mapped: own }) => {
                    if (!own || own.kind === "undefined")
                        return presentMembers(type).length === 0;
                    const joined = this.joinedStorage(storage(own), held);
                    return joined !== undefined && dataTypesEqual(joined, held);
                })
            )
                return mapped;
        }
        return undefined;
    }

    private fromStructTypeInner(
        type: ts.Type,
        node: ts.Node,
        provisionalName: string,
        allowStoredFunctions: boolean,
        call?: DataType<"function">,
    ): DataType | undefined {
        if (isDomEventType(this.checker, type) || isDomEventTargetType(type))
            return undefined;
        const component = this.recordComponentOf(type);
        const layout = this.layoutProperties(type);
        if (layout.properties.size === 0) {
            return undefined;
        }
        const fields: DataStructField[] = [];
        const presences: FieldPresence[] = [];
        // An asserted empty object is filled through its views later.
        const partial = this.assertedEmpty(type);
        const view = this.recordViews.has(this.structIdentity(type));
        const proxy = this.proxyRecords.has(this.structIdentity(type));
        const instanceViews = this.instanceViewRecords.has(
            this.structIdentity(type),
        );
        const valueOf = (
            owned: OwnedStructProperty,
        ): {
            type: ts.Type;
            mapped: DataType | undefined;
            callable: boolean;
            readsObject: boolean;
        } => {
            // An instantiation's own property maps under its instantiation.
            if (owned.substitution) {
                const { substitution, ...declaredOwn } = owned;
                return this.withTypeArguments(substitution, () =>
                    valueOf(declaredOwn),
                );
            }
            const { owner, symbol: property } = owned;
            const declaration =
                property.valueDeclaration ?? property.declarations?.[0];
            const propertyType = this.structPropertyType(
                owned,
                declaration ?? node,
            );
            const callableType = this.checker.getNonNullableType(propertyType);
            // A callable record (a function with properties) is a record.
            const callable =
                callSignatures(this.checker, callableType, "exact").length >
                    0 && !this.isCallableRecordType(callableType);
            // A mapped type's own property (`Record<K, () => void>`) has
            // no declaration: the type's template declares its signature.
            const declaresSignature =
                declaration === undefined
                    ? ((owner as ts.ObjectType).objectFlags &
                          ts.ObjectFlags.Mapped) !==
                      0
                    : ts.isPropertySignature(declaration) ||
                      ts.isMethodSignature(declaration) ||
                      ts.isMethodDeclaration(declaration) ||
                      (this.classDemanded &&
                          (ts.isPropertyAssignment(declaration) ||
                              ts.isShorthandPropertyAssignment(declaration)));
            const mapped = callable
                ? allowStoredFunctions && declaresSignature
                    ? this.fromFunctionType(callableType, declaration ?? node)
                    : undefined
                : // A record's own field inherits the position the record is in
                  // rather than demanding one: an interface written to carry a
                  // scene's singletons -- a tool context holding the workspace, the
                  // mouse and the dragger -- is a compile-time record, and giving
                  // each of those a runtime object because a field names them would
                  // turn every one of them into a shared allocation nothing shares.
                  // Its tagged absence is the layout's, decided below.
                  withoutAbsenceTag(
                      this.fromRecordFieldType(
                          propertyType,
                          declaration ?? node,
                          property,
                      ),
                  );
            return {
                type: propertyType,
                callable,
                readsObject: readsHeldObject(
                    this.checker,
                    property,
                    propertyType,
                ),
                mapped:
                    mapped &&
                    this.withDemandedNumericSlot(
                        declaration,
                        propertyType,
                        mapped,
                    ),
            };
        };
        for (const [name, declared] of layout.properties) {
            const values = declared.map(valueOf);
            // A function an object literal declares is stored only in a
            // stored position (`fromStoredTsType`); elsewhere a component
            // member declaring its signature stores it for every member.
            const storing = ({
                mapped,
                callable,
            }: {
                mapped: DataType | undefined;
                callable: boolean;
            }): boolean => mapped !== undefined || !callable;
            // A shape declaring the property only null or undefined (an
            // optional `reason?: undefined` too) holds it in the empty
            // state of the storage the others give it.
            const nullish = ({
                type,
                mapped,
            }: (typeof values)[number]): boolean =>
                (mapped === undefined ||
                    isUndefinedDataType(mapped) ||
                    mapped.kind === "null") &&
                presentMembers(type).length === 0;
            // A `readonly` field typed `object` reads the object the
            // others store (`readsHeldObject`).
            const held = (value: (typeof values)[number]): boolean =>
                nullish(value) || value.readsObject;
            const valued = values.filter(
                (value) => storing(value) && !held(value),
            );
            const empty = (value: (typeof values)[number]): boolean =>
                valued.length > 0 && held(value);
            // A shape typing it only as a dynamic value (`unknown`) holds it
            // as one where another shape stores it typed, as the shapes
            // after it do; alone, it leaves the layout unstored.
            const first = valued[0] ?? values.find(storing);
            const mappedValue =
                first &&
                (first.mapped ??
                    (holdsOnly(first.type, ["unknown"]) &&
                    values.some((value) => value.mapped !== undefined)
                        ? this.withDynamicJsonTypes(
                              true,
                              () =>
                                  valueOf(declared[values.indexOf(first)]!)
                                      .mapped,
                          )
                        : undefined));
            if (!mappedValue) {
                this.unstoredLayoutProperties.set(type, {
                    name,
                    type: values[0]!.type,
                });
                return undefined;
            }
            // One layout stores the property once: every member declaring it
            // must store it one way (`joinedStorage`) -- or, where they are
            // arms of a record union the component holds, the way that
            // union stores it (`unionFieldStorage`).
            const storage = (mapped: DataType): DataType =>
                mapped.kind === "optional" ? mapped.inner : mapped;
            let stored: DataType = storage(mappedValue);
            let unionField: DataType | undefined;
            for (const [index, value] of values.entries()) {
                if (!storing(value) || empty(value)) continue;
                // A shape typing it only as a dynamic value (`unknown`)
                // holds what the others store in it as dynamic values.
                const mapped =
                    value.mapped ??
                    this.withDynamicJsonTypes(
                        true,
                        () => valueOf(declared[index]!).mapped,
                    );
                const next =
                    mapped && this.joinedStorage(stored, storage(mapped));
                if (next) {
                    stored = next;
                    continue;
                }
                if (mapped) {
                    this.requireSharedValueViews(stored, storage(mapped));
                    this.requireDocumentProperty(
                        name,
                        [stored, storage(mapped)],
                        declared.slice(0, index + 1),
                        values.slice(0, index + 1),
                        node,
                    );
                }
                const storedValues = values.filter(storing);
                unionField =
                    this.unionFieldStorage(
                        component?.unions ?? [],
                        name,
                        storedValues,
                        node,
                    ) ?? this.shapeUnionField(storedValues, storage);
                if (!unionField)
                    this.fail(
                        node,
                        `Record types '${this.checker.typeToString(declared[0]!.owner)}' and '${this.checker.typeToString(declared[index]!.owner)}' hold one object (a record of one is stored as the other), but no one layout stores their property '${name}' both ways (${JSON.stringify(stored)} and ${JSON.stringify(mapped && storage(mapped))}).`,
                    );
                stored = storage(unionField);
                break;
            }
            // Records of a shape not declaring it hold it absent.
            const absent = layout.holders.some(
                (holder) =>
                    !declared.some(
                        ({ owner, substitution }) =>
                            !substitution && owner === holder,
                    ),
            );
            const unchecked =
                partial ||
                absent ||
                declared.some(({ owner }) => this.mayLackProperty(owner, name));
            const optional = unchecked || declared.some(structPropertyOptional);
            // Members storing it with and without an empty state store it
            // with one.
            const nullable = values.find(
                ({ mapped }) => mapped?.kind === "optional",
            )?.mapped;
            const joined: DataType =
                unionField ??
                (declared.length === 1
                    ? mappedValue
                    : nullable && dataTypesEqual(storage(nullable), stored)
                      ? nullable
                      : nullable || values.some(empty)
                        ? this.nullableType(stored)
                        : stored);
            const declarations = declared.flatMap(
                ({ symbol }) => symbol.declarations ?? [],
            );
            // A property whose tuples a number array may grow stores arrays.
            const growable: DataType =
                joined.kind === "tuple" &&
                declarations.some((declaration) =>
                    this.storage.tupleArraySlots.has(declaration),
                )
                    ? { kind: "vector", element: { kind: "number" } }
                    : joined;
            const untagged: DataType = this.markStoredObjectReferences(
                markIdentityFunctions(
                    optional
                        ? this.nullableType(
                              growable,
                              growable.kind === "undefined",
                          )
                        : growable,
                ),
            );
            const mapped = this.fieldAbsenceTaggedStorage(
                declarations,
                untagged,
            );
            // A property one member declares as an accessor and another as
            // data is one accessor slot: it holds a data property's value
            // inline, and a write to a getter-only slot throws, as it does
            // in JavaScript (`bbl::js::Accessor`). An instance's view reads
            // and writes the instance's own properties through its slots.
            const accessors = declared.map(({ symbol }) =>
                this.propertyAccessor(
                    symbol,
                    view ||
                        proxy ||
                        (instanceViews && mapped.kind !== "function"),
                ),
            );
            const accessor = accessors.includes("get-set")
                ? "get-set"
                : accessors.find((kind) => kind !== undefined);
            fields.push({
                sourceName: name,
                name: sanitizeIdentifier(
                    isSymbolPropertyKey(name) ? symbolFieldName(name) : name,
                ),
                type: mapped,
                declarations,
                ...(accessor ? { accessor } : {}),
                ...(proxy ? { accessorReceiver: provisionalName } : {}),
                ...(declared.every(({ symbol }) => propertyIsReadOnly(symbol))
                    ? { readOnly: true }
                    : {}),
                ...(optional ? { optionalProperty: true } : {}),
                ...(unchecked ? { uncheckedProperty: true } : {}),
                ...(absent ? { sharedAbsent: true } : {}),
                ...(optional && mapped.kind !== "optional"
                    ? { defaultWhenMissing: true }
                    : {}),
            });
            presences.push(
                fieldPresence(
                    optional && (!accessor || proxy)
                        ? storedPresence(
                              mapped,
                              values.some(
                                  (value) => nullability(value.type).null,
                              ),
                          )
                        : // A view's `?` slot reads an entry its open record
                          // may lack; the slot does not say whether it has it.
                          optional && view
                          ? "ambiguous"
                          : // Any other `?` accessor slot holds whether it is own.
                            optional
                            ? "stored"
                            : "own",
                    valueAbsence(values.map((value) => value.type)),
                ),
            );
        }
        // A component's members are one object under several types, a
        // function object is one object wherever it is passed, and an
        // instance's view is one object for that instance.
        if (partial || proxy || component || call || instanceViews) {
            this.referenceStructNames.add(provisionalName);
        }
        if (fields.some((field) => this.carriesPlatformEvent(field.type))) {
            // A synchronous callback observes one JavaScript payload object. Making
            // the whole record reference-backed ensures a handler's field mutation
            // is visible to the dispatcher after the call.
            this.referenceStructNames.add(provisionalName);
        }
        const mapped = this.internMappedStruct(
            provisionalName,
            fields,
            presences,
            call,
            [type, ...(component?.shapes ?? [])],
        );
        if (
            [...layout.properties.values()].some((declared) =>
                declared.some(({ symbol }) =>
                    (symbol.declarations ?? []).some((declaration) =>
                        this.prototypeAccessors.has(declaration),
                    ),
                ),
            )
        )
            this.prototypeAccessorStructs.add(mapped.name);
        if (instanceViews) this.instanceViewStructs.add(mapped.name);
        return mapped;
    }

    /**
     * Whether a struct's accessor slots may hold a class's prototype
     * accessor, which is no own property; other slots (a view's entries, an
     * object literal's accessors, values held as data) are own and
     * enumerable.
     */
    public holdsPrototypeAccessors(name: string): boolean {
        return this.prototypeAccessorStructs.has(name);
    }

    /**
     * The order the key orders demanded for `records` put `keys` in
     * (`RecordKeyOrderRequired`); undefined where none is demanded.
     */
    private demandedKeyOrder(
        records: readonly ts.Type[],
        keys: readonly string[],
    ): string[] | undefined {
        const demanded = [...new Set(records)].flatMap((record) => {
            const orders = this.storage.recordKeyOrders.get(
                recordIdentity(this.checker, record),
            );
            return orders ? [orders] : [];
        });
        return demanded.length > 0
            ? agreedKeyOrder(demanded.flat(), keys)
            : undefined;
    }

    /**
     * The struct of `fields`, an existing one with the same layout or a new
     * one: an enumerated record type of `records` lays its fields out in the
     * order its records create their keys in (`demandedKeyOrder`).
     */
    private internMappedStruct(
        provisionalName: string,
        fields: DataStructField[],
        presences: readonly FieldPresence[],
        call?: DataType<"function">,
        records: readonly ts.Type[] = [],
    ): DataType<"struct"> {
        const order = this.demandedKeyOrder(
            records,
            fields.map((field) => field.sourceName),
        );
        if (order) {
            const placed = inKeyOrder(
                fields.map((field, index) => ({
                    field,
                    presence: presences[index]!,
                })),
                ({ field }) => field.sourceName,
                order,
            );
            fields = placed.map(({ field }) => field);
            presences = placed.map(({ presence }) => presence);
        }
        fields = fields.map((field) => ({
            ...field,
            type: this.engineFieldStorage(field.type, field.declarations),
        }));
        // A union's stored element and a callback's declared result share an
        // object when their field layouts agree, regardless of mapping path.
        const key = this.structKey(fields, call, true);
        const existing = this.structsByKey.get(key);
        const name =
            existing && !this.referenceStructNames.has(provisionalName)
                ? existing.name
                : provisionalName;
        this.recordFieldPresences(name, fields, presences);
        if (name === provisionalName)
            this.registerStructDefinition(key, {
                name,
                fields,
                ...(call ? { call } : {}),
            });
        return { kind: "struct", name };
    }

    /** A struct's interning key; without `readOnly`, only what its storage holds. */
    private structKey(
        fields: readonly DataStructField[],
        call: DataType<"function"> | undefined,
        readOnly: boolean,
    ): string {
        return fields
            .map(
                (field) =>
                    `${field.sourceName}:${field.name}:${this.typeKey(field.type)}:${field.defaultWhenMissing ? "default" : "required"}:${readOnly ? (field.readOnly ? "readonly" : "mutable") : ""}:${field.optionalProperty ? "optional" : "present"}:${field.sharedAbsent ? "shared" : field.uncheckedProperty ? "unchecked" : "checked"}:${JSON.stringify(field.presentForTags)}${accessorKey(field)}`,
            )
            .join(",")
            .concat(call ? `;call:${this.typeKey(call)}` : "");
    }

    /**
     * Whether two structs store the same fields the same way: a record
     * converted between their types reads the same through either, as
     * `readonly` is a fact about the type, not its storage.
     */
    public storesSameLayout(left: string, right: string): boolean {
        const a = this.structsByName.get(left);
        const b = this.structsByName.get(right);
        return (
            a !== undefined &&
            b !== undefined &&
            this.structKey(a.fields, a.call, false) ===
                this.structKey(b.fields, b.call, false)
        );
    }

    /**
     * A function object with properties: one call signature beside named
     * properties (`(() => T) & { onResize?: ... }`, an interface declaring
     * both). Its record stores the properties and, apart, its call.
     */
    private isCallableRecordType(type: ts.Type): boolean {
        return (
            callSignatures(this.checker, type, "exact").length === 1 &&
            type.getConstructSignatures().length === 0 &&
            this.checker.getPropertiesOfType(type).length > 0
        );
    }

    private fromCallableRecordType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        if (!this.isCallableRecordType(type)) return undefined;
        const signature = this.fromFunctionType(type, node);
        if (signature?.kind !== "function" || signature.generic)
            return undefined;
        // The call is the function object itself: it keeps that identity.
        const call: DataType<"function"> = {
            ...signature,
            identity: true,
            ...(signature.result
                ? { result: this.markStoredObjectReferences(signature.result) }
                : {}),
        };
        const record = this.fromStructType(type, node, call);
        return record?.kind === "struct" && this.structCall(record.name)
            ? record
            : undefined;
    }

    /** The call a callable record holds (`fromCallableRecordType`). */
    public structCall(name: string): DataType<"function"> | undefined {
        return this.structsByName.get(name)?.call;
    }

    /** A callable starts with its original call identity and no installed named properties. */
    public callableRecordDemand(
        name: string,
    ): NativeRecordStorageDemand | undefined {
        const source = this.nativeRecordSources.get(name);
        if (!source || !this.structCall(name)) return undefined;
        const demand: NativeRecordStorageDemand = {
            ...source,
            stored: true,
            bareCallable: true,
            proxy: true,
        };
        if (
            !this.withRecordDemand(source, () =>
                this.assertedEmpty(source.type),
            ) ||
            this.structFields(name, source.node, "accessors").some(
                (field) => !field.accessorReceiver,
            )
        )
            throw new NativeRecordStorageRequired(demand);
        return demand;
    }

    /** Remap a callable's canonical source in the generic environment that demanded it. */
    public fromCallableRecordDemand(
        demand: NativeRecordStorageDemand,
    ): DataType<"struct"> | undefined {
        return this.withRecordDemand(demand, () => {
            const mapped = this.fromStoredTsType(demand.type, demand.node);
            return mapped?.kind === "struct" && this.structCall(mapped.name)
                ? mapped
                : undefined;
        });
    }

    /**
     * Merges the own-key facts a type shape gives each field into what its
     * struct already holds: shapes that disagree (`f?: T` beside
     * `f: T | undefined`) leave the field ambiguous, and an empty slot that
     * holds `null` for one shape and `undefined` for another `either`.
     */
    private recordFieldPresences(
        structName: string,
        fields: readonly DataStructField[],
        presences: readonly FieldPresence[],
    ): void {
        fields.forEach((field, index) => {
            const next = presences[index];
            if (!next) return;
            const key = `${structName}.${field.sourceName}`;
            const previous = this.fieldPresences.get(key);
            // A shape whose field is own and never empty fills the slot a
            // shape storing it optionally reads presence from.
            const filled = (fact: FieldPresence | undefined): boolean =>
                fact?.presence === "own" && fact.absence === undefined;
            const presence =
                (filled(previous) && next.presence === "stored") ||
                (filled(next) && previous?.presence === "stored")
                    ? "stored"
                    : mergedFact(
                          previous?.presence,
                          next.presence,
                          "ambiguous",
                      );
            this.fieldPresences.set(
                key,
                fieldPresence(
                    presence,
                    mergedFact(previous?.absence, next.absence, "either"),
                    mergedFact(
                        previous?.armPresence,
                        next.armPresence,
                        "ambiguous",
                    ),
                ),
            );
        });
    }

    /**
     * A field's own-key presence; within the union arms declaring it for
     * `arms`. A field no type shape recorded (a class field, an owned
     * result) answers from its own declaration.
     */
    public ownPropertyPresence(
        structName: string,
        field: DataStructField,
        arms = false,
    ): OwnPropertyPresence {
        const recorded = this.fieldPresences.get(
            `${structName}.${field.sourceName}`,
        );
        return (
            (arms ? recorded?.armPresence : recorded?.presence) ??
            (field.optionalProperty || field.uncheckedProperty
                ? storedPresence(field.type, false)
                : "own")
        );
    }

    /**
     * Whether every field of a struct is always an own key of its records,
     * in field order: neither its storage, the record's tags (`ownPresence`),
     * its class's key order (`classKeyOrders`) nor the instance a view
     * stands for (`viewedDocument`) decide it.
     */
    public ownKeysDecided(structName: string, node: ts.Node): boolean {
        if (
            this.structsByName.get(structName)?.classKeyOrders ||
            this.viewsInstances(structName)
        )
            return false;
        return this.structFields(structName, node, "accessors").every(
            (field) =>
                !this.presenceByTags(structName, field) &&
                this.ownPropertyPresence(structName, field) === "own",
        );
    }

    /** Whether some field of the struct was written an own undefined its presence does not hold. */
    public writesOwnUndefined(structName: string): boolean {
        return this.ownUndefinedWrites.has(structName);
    }

    /** An own field written undefined needs presence separate from its payload. */
    public requireOwnUndefinedField(
        structName: string,
        field: DataStructField,
        source: ts.Type,
        node: ts.Node,
    ): void {
        const resolved = this.resolveTypeParameter(source);
        if (
            !field.optionalProperty ||
            !nullability(resolved).undefined ||
            field.accessorReceiver ||
            !(
                emptySlotReadsUndefined(field.type) ||
                holdsReferencePayload(field.type)
            )
        )
            return;
        // An empty slot reads undefined either way: an own undefined differs
        // from a missing key only where the program reads the record's
        // presence. A write of a reference payload decides its storage.
        if (this.presenceReadStructs.has(structName))
            this.requireOwnUndefinedStorage(structName, field, node);
        else if (
            !this.ownUndefinedWrites.has(structName) ||
            holdsReferencePayload(field.type)
        )
            this.ownUndefinedWrites.set(structName, { field, node });
    }

    /**
     * A record holding an own undefined whose presence is read keeps its
     * own keys apart from its payloads: in proxy storage where a slot holds
     * a reference payload, else in a document.
     */
    private requireOwnUndefinedStorage(
        structName: string,
        field: DataStructField,
        node: ts.Node,
    ): void {
        if (holdsReferencePayload(field.type)) {
            const demand = this.nativeRecordSources.get(structName);
            if (
                demand &&
                !this.isClassStruct(structName) &&
                !demand.type.isUnion()
            )
                throw new NativeRecordStorageRequired({
                    ...demand,
                    proxy: true,
                });
        } else {
            const demand = this.documentRecordDemand(structName);
            if (demand) throw new NativeRecordStorageRequired(demand);
        }
        this.refuseAmbiguousPresence(field, node);
    }

    /**
     * The run-time presence of `field` as an own key of the struct
     * `ownerCpp` names (read through `access`), or undefined when it always
     * is one. A nullable field's empty storage refuses at run time; an
     * ambiguous field refuses here, and the read is checked again once every
     * shape is known.
     */
    public ownPresence(
        structName: string,
        field: DataStructField,
        ownerCpp: string,
        access: "->" | ".",
        node: ts.Node,
    ): OwnPresence | undefined {
        // A field only some union arms declare is own when the record's
        // tags select one of them, and then as those arms declare it.
        const tags = this.tagPresenceCpp(structName, field, ownerCpp, access);
        const arms = tags !== undefined;
        const presence = this.ownPropertyPresence(structName, field, arms);
        if (arms || presence !== "own") {
            this.presenceReadStructs.add(structName);
            const written = this.ownUndefinedWrites.get(structName);
            if (written)
                this.requireOwnUndefinedStorage(
                    structName,
                    written.field,
                    written.node,
                );
        }
        if (presence === "ambiguous")
            this.ambiguousPresenceRead(structName, field, node);
        // A field holding null beside absence, whose presence is read, keeps
        // the two apart in tagged storage.
        if (presence === "nullable" && !field.accessorReceiver)
            requireRecordSlotAbsenceTag(
                this.storage.absenceTags,
                field.declarations ?? [],
            );
        if (arms || presence !== "own")
            this.presenceReads.set(`${structName}.${field.sourceName}`, {
                structName,
                field,
                arms,
                node,
            });
        const slot = `${ownerCpp}${access}${field.name}`;
        if (presence === "own") {
            if (tags === undefined) return undefined;
            const holdsValueCpp = this.slotPresentCpp(field.type, slot);
            return {
                ownCpp: tags,
                ...(holdsValueCpp ? { holdsValueCpp } : {}),
            };
        }
        const held = slotHoldsOwnPresence(field)
            ? `${slot}.has_own()`
            : presence === "nullable"
              ? `bbl::js::held_own_property(${slot}, ${stringLiteral(field.sourceName)})`
              : this.slotPresentCpp(field.type, slot);
        if (held === undefined)
            return this.fail(
                node,
                `Own-property presence of '${field.sourceName}' is not represented: its storage has no absent state.`,
            );
        if (tags !== undefined)
            return {
                ownCpp: `${tagAlternatives(field) > 1 ? `(${tags})` : tags} && ${held}`,
            };
        return {
            ownCpp: held,
            ...(presence === "nullable" && !field.accessorReceiver
                ? { emptySlot: "ambiguous" as const }
                : field.accessorReceiver
                  ? {}
                  : { emptySlot: "absent" as const }),
        };
    }

    /** Whether the record's tags decide whether `field` is an own key. */
    public presenceByTags(structName: string, field: DataStructField): boolean {
        return (
            this.structsByName.has(structName) &&
            (field.presentForTags !== undefined ||
                field.ownForClassTags !== undefined) &&
            !field.accessor
        );
    }

    /**
     * The run-time test that a record's tags select a union arm declaring
     * `field`, read beside it; undefined for a field every arm declares.
     */
    private tagPresenceCpp(
        structName: string,
        field: DataStructField,
        ownerCpp: string,
        access: "->" | ".",
    ): string | undefined {
        const definition = this.structsByName.get(structName);
        if (!definition || !this.presenceByTags(structName, field))
            return undefined;
        return this.fieldTagsCpp(
            definition,
            field,
            (member) => `${ownerCpp}${access}${member}`,
            "bblscene::",
        );
    }

    /**
     * The run-time test that a record's tags make `field` own, reading each
     * tag member through `member`: a union arm declaring it is selected, or
     * the instance is of a class declaring it. Undefined for a field every
     * record of the struct owns.
     */
    private fieldTagsCpp(
        definition: DataStructDefinition,
        field: DataStructField,
        member: (name: string) => string,
        namespace: string,
    ): string | undefined {
        if (field.ownForClassTags)
            return field.ownForClassTags.length === 0
                ? "false"
                : field.ownForClassTags
                      .map((tag) => `${member(classTagMember)} == ${tag}`)
                      .join(" || ");
        return field.presentForTags
            ? this.tagConditionCpp(
                  definition,
                  field.presentForTags,
                  (tag) => member(tag.name),
                  namespace,
              )
            : undefined;
    }

    /**
     * Tag alternatives as C++: any alternative, each a conjunction of tag
     * literals. Comparisons bind more tightly than the logical operators,
     * so only a conjunction among several alternatives is parenthesized;
     * the whole never is, as `if ((a == b))` is -Wparentheses-equality.
     */
    private tagConditionCpp(
        definition: DataStructDefinition,
        alternatives: NonNullable<DataStructField["presentForTags"]>,
        member: (tag: DataStructField) => string,
        namespace: string,
    ): string {
        return alternatives
            .map((alternative) => {
                const conjunction = alternative
                    .map(({ discriminant, value }) => {
                        const tag = definition.fields.find(
                            (candidate) =>
                                candidate.sourceName === discriminant,
                        )!;
                        const literal =
                            tag.type.kind === "enum"
                                ? `${namespace}${tag.type.name}::${this.enumMemberIdentifier(this.enumsByName.get(tag.type.name)!, value)}`
                                : tag.type.kind === "string"
                                  ? JSON.stringify(value)
                                  : value;
                        return `${member(tag)} == ${literal}`;
                    })
                    .join(" && ");
                return alternatives.length > 1 && alternative.length > 1
                    ? `(${conjunction})`
                    : conjunction;
            })
            .join(" || ");
    }

    /**
     * A presence read of a field whose shapes disagree on whether it is own.
     * A dictionary view's optional slot is ambiguous by design: its records
     * are stored as documents, whose own keys and their order are the open
     * record's. Any other refuses.
     */
    private ambiguousPresenceRead(
        structName: string,
        field: DataStructField,
        node: ts.Node,
    ): never {
        const source = this.nativeRecordSources.get(structName);
        if (source && this.recordViews.has(this.structIdentity(source.type))) {
            const demand = this.documentRecordDemand(structName);
            if (demand && !demand.type.isUnion())
                throw new NativeRecordStorageRequired(demand);
        }
        return this.refuseAmbiguousPresence(field, node);
    }

    private refuseAmbiguousPresence(
        field: DataStructField,
        node: ts.Node,
    ): never {
        return this.fail(
            node,
            `Own-property presence of '${field.sourceName}' is not represented: the type shapes sharing its storage disagree on whether it is an own property.`,
        );
    }

    /** A presence read stays sound only if no later shape made its field ambiguous. */
    private checkFieldPresenceReads(): void {
        for (const read of this.presenceReads.values())
            if (
                this.ownPropertyPresence(
                    read.structName,
                    read.field,
                    read.arms,
                ) === "ambiguous"
            )
                this.ambiguousPresenceRead(
                    read.structName,
                    read.field,
                    read.node,
                );
    }

    public isReferenceStruct(name: string): boolean {
        return this.referenceStructNames.has(name);
    }

    /**
     * Records of `name` stored by reference, as a comparison of their
     * identity needs: undefined where no source decides their storage.
     */
    public referenceRecordDemand(
        name: string,
    ): NativeRecordStorageDemand | undefined {
        const source = this.nativeRecordSources.get(name);
        return source && !this.isClassStruct(name)
            ? { ...source, stored: true }
            : undefined;
    }

    /** How a record of the struct reaches its fields: through its reference, or in place. */
    public memberAccess(name: string): "->" | "." {
        return this.isReferenceStruct(name) ? "->" : ".";
    }

    /**
     * Maps a local class demanded by a native data position onto the reference
     * struct that stands for one of its instances.
     *
     * The representation is the one shared objects already have here: a
     * `bbl::js::Ref<XData>`, marked reference-valued the moment the name is
     * minted rather than when a container happens to store it, so identity,
     * null, `includes`, `indexOf`, `Set` membership and `Map` keys all use Ref
     * identity whatever order the demands arrive in.
     *
     * The struct's fields are not read here: `defineClassStructFields` fills
     * them from the class's own property declarations when the class lowerer
     * first constructs one, which is also where a field that turns out to hold
     * a compile-time value is hoisted out of the layout.
     */
    private fromLocalClassType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const declaration = (type.symbol?.declarations ?? []).find(
            ts.isClassLike,
        );
        if (!declaration) {
            return undefined;
        }
        const identity = this.structIdentity(type);
        const existing = this.classStructNames.get(identity);
        if (existing) {
            return { kind: "struct", name: existing };
        }
        // Demand mints the representation; it does not scope it. Once one
        // position stores a class, every mention of it is that same shared
        // object -- otherwise a field typed `Part | null` beside an array of
        // `Part` would be a different thing from the array's elements. A
        // class a replay shares is that object wherever it is mentioned.
        if (!this.classDemanded && !this.isSharedClass(declaration)) {
            return undefined;
        }
        this.rejectUnsupportedRuntimeClass(declaration, node);
        if (this.classHierarchy.inHierarchy(declaration)) {
            return this.fromClassHierarchy(declaration, node);
        }
        const name = this.uniqueName(
            sanitizeIdentifier(
                classBindingNames(declaration)[0]?.text ?? "Instance",
            ),
            this.structNames,
        );
        this.classStructNames.set(identity, name);
        this.classStructDeclarations.set(name, { declaration, type });
        this.referenceStructNames.add(name);
        const { fields, presences } = this.classStructFields(declaration, type);
        this.recordFieldPresences(name, fields, presences);
        this.registerStructDefinition(`class#${name}`, { name, fields });
        return { kind: "struct", name };
    }

    /**
     * Mints the one reference struct every class of a hierarchy shares.
     *
     * A value typed as a base class can be an instance of any class under
     * it, so the classes cannot each have a layout of their own: one struct,
     * named after the root, holds the fields every class of the hierarchy
     * declares, and a tag records which class an object is. A field two
     * sibling classes both declare shares its slot, since one object is only
     * ever one of them; a field an override restates is the base's slot.
     */
    private fromClassHierarchy(
        declaration: ts.ClassLikeDeclaration,
        node: ts.Node,
    ): DataType {
        const root = this.classHierarchy.root(declaration);
        const classes = this.classHierarchy.hierarchyClasses(root);
        const typeOf = (member: ts.ClassLikeDeclaration): ts.Type =>
            this.classInstanceType(member) ??
            this.fail(
                node,
                `Class '${member.name?.text ?? "?"}' of the hierarchy under ` +
                    `'${root.name?.text ?? "?"}' is ${member.name ? "generic" : "unnamed"}; ` +
                    "a stored instance of a hierarchy needs one layout per class.",
            );
        const name = this.uniqueName(
            sanitizeIdentifier(root.name?.text ?? "Instance"),
            this.structNames,
        );
        const types = classes.map(typeOf);
        for (const type of types) {
            this.classStructNames.set(this.structIdentity(type), name);
        }
        this.classStructDeclarations.set(name, {
            declaration: root,
            type: types[0]!,
        });
        this.referenceStructNames.add(name);
        const fields: DataStructField[] = [];
        const layouts = classes.map((member, index) =>
            this.classStructFields(member, types[index]!),
        );
        const declarationsByField = new Map<string, ts.Declaration[]>();
        for (const layout of layouts)
            for (const field of layout.fields) {
                const declarations =
                    declarationsByField.get(field.sourceName) ?? [];
                for (const declaration of field.declarations ?? [])
                    if (!declarations.includes(declaration))
                        declarations.push(declaration);
                declarationsByField.set(field.sourceName, declarations);
            }
        classes.forEach((member, index) => {
            const declared = layouts[index]!;
            for (const field of declared.fields) {
                field.declarations =
                    declarationsByField.get(field.sourceName) ?? [];
                field.type = this.engineFieldStorage(
                    field.type,
                    field.declarations,
                );
            }
            this.recordFieldPresences(
                name,
                declared.fields,
                declared.presences,
            );
            for (const field of declared.fields) {
                if (field.name === classTagMember) {
                    this.fail(
                        node,
                        `Field '${field.sourceName}' of class '${member.name?.text ?? "?"}' ` +
                            "collides with the class tag the hierarchy's struct stores.",
                    );
                }
                const existing = fields.find(
                    (candidate) => candidate.sourceName === field.sourceName,
                );
                if (!existing) {
                    fields.push(field);
                    continue;
                }
                if (this.typeKey(existing.type) !== this.typeKey(field.type)) {
                    this.fail(
                        node,
                        `Field '${field.sourceName}' has a different native type in ` +
                            `class '${member.name?.text ?? "?"}' than elsewhere in the ` +
                            `hierarchy under '${root.name?.text ?? "?"}', so one shared ` +
                            "struct cannot store it.",
                    );
                }
                if (existing.readOnly && !field.readOnly) {
                    delete existing.readOnly;
                }
            }
        });
        // An instance owns the fields its own class and the classes it
        // extends declare, not those only another class of the hierarchy
        // does, created base class first.
        const concrete = this.classHierarchy.concreteClasses(root);
        const declaredBy = concrete.map((member) =>
            classChain(this.classHierarchy.table(member))
                .reverse()
                .flatMap(
                    (link) =>
                        layouts[classes.indexOf(link.declaration)]?.fields ??
                        [],
                ),
        );
        // The struct lists its fields in the order every class creates
        // them; where classes disagree, each enumerates in its own.
        const classKeyOrders = declaredBy.map((declared) =>
            ownKeyOrder(declared.map((field) => field.sourceName)),
        );
        const agreed = agreedKeyOrder(
            classKeyOrders,
            fields.map((field) => field.sourceName),
        );
        if (agreed)
            fields.sort(
                (left, right) =>
                    agreed.indexOf(left.sourceName) -
                    agreed.indexOf(right.sourceName),
            );
        for (const field of fields) {
            const tags = concrete.flatMap((_, tag) =>
                declaredBy[tag]!.some(
                    (declared) => declared.sourceName === field.sourceName,
                )
                    ? [tag]
                    : [],
            );
            if (tags.length < concrete.length) field.ownForClassTags = tags;
        }
        this.registerStructDefinition(`class#${name}`, {
            name,
            fields,
            classTag: true,
            ...(agreed ? {} : { classKeyOrders }),
        });
        return { kind: "struct", name };
    }

    /**
     * The orders records of struct `name` list `items` (fields or entries,
     * keyed by `key`) in when its classes create their keys in different
     * orders: by class tag, the items that class owns in its order.
     * Undefined where the items' own order is every record's.
     */
    public classKeyOrders<T>(
        name: string,
        items: readonly T[],
        key: (item: T) => string,
    ): readonly (readonly T[])[] | undefined {
        return this.structsByName
            .get(name)
            ?.classKeyOrders?.map((order) =>
                order.flatMap((owned) =>
                    items.filter((item) => key(item) === owned),
                ),
            );
    }

    /** The test that the record `ownerCpp` names (its member operator included) is of class `tag`. */
    public classTagTestCpp(ownerCpp: string, tag: number): string {
        return `${ownerCpp}${classTagMember} == ${tag}`;
    }

    /**
     * Lines branching on the class of the record `ownerCpp` names (its
     * member operator included): each class runs its arm's lines.
     */
    public classTagBranches(
        ownerCpp: string,
        arms: readonly (readonly string[])[],
    ): string[] {
        return [
            ...arms.flatMap((arm, tag) => [
                `${tag === 0 ? "" : "} else "}if (${this.classTagTestCpp(ownerCpp, tag)}) {`,
                ...arm,
            ]),
            "}",
        ];
    }

    /**
     * The statements `statements` spells for `items` of a record of struct
     * `name` (fields or entries, keyed by `key`) in the order its class
     * creates its keys: where its classes create them in different orders
     * (`classKeyOrders`), a branch per class on the record `ownerCpp`
     * names (`classTagBranches`).
     */
    public classOrderedStatements<T>(
        name: string,
        ownerCpp: string,
        items: readonly T[],
        key: (item: T) => string,
        statements: (ordered: readonly T[]) => string,
    ): string {
        const orders = this.classKeyOrders(name, items, key);
        return orders
            ? this.classTagBranches(
                  ownerCpp,
                  orders.map((ordered) => [statements(ordered)]),
              ).join(" ")
            : statements(items);
    }

    /** Whether a class-backed struct stands for a hierarchy and stores a class tag. */
    public classStructTagged(name: string): boolean {
        return this.structsByKey.get(`class#${name}`)?.classTag === true;
    }

    /**
     * Which of a class's properties the shared object stores.
     *
     * A property is stored when its declared type -- resolved through the
     * instantiated class type, so `Workspace<Part>` answers with `Part` and
     * not with `P` -- maps into the plain-data model. Copyable resource handles
     * are slots too: a runtime collection of class instances must preserve
     * which camera, mesh, material, or other resource belongs to each instance
     * just as it preserves its numbers.
     *
     * The layout is settled the moment the struct exists, before any
     * construction: a method inlined on an instance read out of a container
     * must name the same slots whatever order the walk reached things in.
     */
    private classStructFields(
        declaration: ts.ClassLikeDeclaration,
        type: ts.Type,
    ): { fields: DataStructField[]; presences: FieldPresence[] } {
        const table = this.classHierarchy.table(declaration);
        const errorBase = classErrorBase(table);
        const fields: DataStructField[] = table.errorBase
            ? ERROR_CLASS_FIELDS.map((field) => ({ ...field }))
            : [];
        const presences: FieldPresence[] = fields.map(() => ({}));
        const fieldsByName = new Map(
            fields.map((field) => [field.sourceName, field]),
        );
        for (const member of classInstanceProperties(declaration)) {
            if (!ts.isMemberName(member.name)) {
                this.fail(
                    member,
                    "Computed class field names are outside the supported subset.",
                );
            }
            const nativeName = sanitizeIdentifier(structFieldName(member.name));
            if (errorBase && nativeName === "bbl_error")
                this.fail(
                    member,
                    "A class field collides with the internal Error payload slot.",
                );
            const property = this.classPropertySymbol(type, member.name);
            const propertyType = property
                ? this.checker.getTypeOfSymbolAtLocation(property, member.name)
                : this.checker.getTypeAtLocation(member.name);
            // A field the program types `unknown` (or an array of unknown
            // values) holds them as documents, as such a record field does.
            const declared =
                this.fromFunctionType(
                    this.checker.getNonNullableType(propertyType),
                    member.name,
                    true,
                ) ??
                this.orDynamicJsonTypes(() =>
                    this.fromClassFieldType(propertyType, member.name),
                );
            const mapped =
                declared &&
                this.withDemandedNumericSlot(member, propertyType, declared);
            if (
                !mapped &&
                callSignatures(this.checker, propertyType, "present").length > 0
            ) {
                this.fail(
                    member,
                    `Field '${member.name.text}' of shared class ` +
                        `'${declaration.name?.text ?? "?"}' requires a callback with a native data signature.`,
                );
            }
            if (!mapped) {
                // A hoisted field one construction leaves absent stores
                // whether it is present (`ClassFieldPresenceRequired`).
                if (this.storage.classFieldPresence.has(member)) {
                    fields.push({
                        sourceName: classFieldPresenceSource(member.name.text),
                        name: sanitizeIdentifier(`${nativeName}_present`),
                        declarations: [member],
                        type: { kind: "boolean" },
                        presenceOf: member.name.text,
                    });
                    presences.push({});
                }
                continue;
            }
            const sourceName = member.name.text;
            const inheritedErrorField = fieldsByName.get(sourceName);
            if (inheritedErrorField) {
                if (
                    this.typeKey(inheritedErrorField.type) !==
                    this.typeKey(mapped)
                )
                    this.fail(
                        member,
                        `Error field '${sourceName}' requires its inherited native type.`,
                    );
                continue;
            }
            const field: DataStructField = {
                sourceName: member.name.text,
                name: nativeName,
                declarations: [member],
                type: this.engineFieldStorage(
                    this.markStoredObjectReferences(
                        markIdentityFunctions(mapped),
                    ),
                    [member],
                ),
                ...(member.modifiers?.some(
                    (modifier) =>
                        modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
                )
                    ? { readOnly: true }
                    : {}),
            };
            fields.push(field);
            presences.push(
                fieldPresence(undefined, valueAbsence([propertyType])),
            );
            fieldsByName.set(sourceName, field);
        }
        return { fields, presences };
    }

    /**
     * The shapes that cannot be one concrete `Ref<XData>`: a class whose
     * `extends` names something other than a local class, and a class no
     * instance can have -- abstract with no concrete class under it.
     */
    private rejectUnsupportedRuntimeClass(
        declaration: ts.ClassLikeDeclaration,
        node: ts.Node,
    ): void {
        const className = declaration.name?.text ?? "?";
        for (const link of classChain(this.classHierarchy.table(declaration))) {
            if (link.unsupportedHeritage) {
                this.fail(
                    node,
                    `Class '${link.declaration.name?.text ?? "?"}' extends '${link.unsupportedHeritage.expression.getText()}', ` +
                        "which is not a local class; a stored instance needs a local hierarchy.",
                );
            }
        }
        if (this.classHierarchy.concreteClasses(declaration).length === 0) {
            this.fail(
                node,
                `Abstract class '${className}' has no concrete class under it, so no ` +
                    "instance can be stored.",
            );
        }
    }

    /**
     * A class property's type as an instantiated class sees it.
     *
     * `new Workspace<Part>()` must resolve `_parts: P[]` to `Part[]`; asking
     * the checker at the declaration would answer with the type parameter,
     * which maps to nothing and would leave the field unbound.
     */
    public classFieldDataType(
        type: ts.Type,
        name: ts.MemberName,
    ): DataType | undefined {
        const property = this.classPropertySymbol(type, name);
        if (!property) {
            return undefined;
        }
        const stored = this.existingClassStruct(type);
        const field =
            stored &&
            this.structsByName
                .get(stored)
                ?.fields.find(
                    (candidate) => candidate.sourceName === name.text,
                );
        if (field) return field.type;
        const fieldType = this.checker.getTypeOfSymbolAtLocation(
            property,
            name,
        );
        const declared = this.fromClassFieldType(fieldType, name);
        const mapped =
            declared &&
            this.withDemandedNumericSlot(
                property.valueDeclaration,
                fieldType,
                declared,
            );
        // A class outlives the constructor expression that initializes it.
        // In particular, `readonly T[]` is readonly through the field but it is
        // still an owned JavaScript Array.  Keeping the ordinary parameter/view
        // representation (`Span<const T>`) here would leave the field pointing
        // into a temporary such as `items.map(...)` after construction returns.
        return mapped
            ? this.engineFieldStorage(
                  this.markStoredObjectReferences(mapped),
                  property.declarations,
              )
            : undefined;
    }

    /** The class one class-backed struct name stands for. */
    public classStruct(name: string): ClassStructBinding | undefined {
        return this.classStructDeclarations.get(name);
    }

    /**
     * The struct a class type has already taken, without demanding one.
     *
     * Construction asks this rather than mapping the type: a class becomes a
     * shared object because something stored it, so a class nothing stores
     * keeps the compile-time record the subset started with.
     */
    public existingClassStruct(type: ts.Type): string | undefined {
        const existing = this.classStructNames.get(this.structIdentity(type));
        if (existing) return existing;
        // A replay shares a class a late store demanded from its first construction.
        const declaration = (type.symbol?.declarations ?? []).find(
            ts.isClassLike,
        );
        if (!declaration || !this.isSharedClass(declaration)) return undefined;
        const minted = this.withClassDemand(true, () =>
            this.fromLocalClassType(type, declaration),
        );
        return minted?.kind === "struct" ? minted.name : undefined;
    }

    /**
     * Something stores the class after one of its instances was built as a
     * compile-time record: replay with the class shared from its first
     * construction. Returns when the replay already does.
     */
    public requireSharedClass(declaration: ts.ClassLikeDeclaration): void {
        const demand = this.sharedClassDemand(declaration);
        if (demand) throw demand;
    }

    /** The replay sharing the class from its first construction, unless this one does. */
    public sharedClassDemand(
        declaration: ts.ClassLikeDeclaration,
    ): SharedClassStorageRequired | undefined {
        return this.isSharedClass(declaration)
            ? undefined
            : new SharedClassStorageRequired(this.sharedClassKey(declaration));
    }

    /** Whether a replay shares the class from its first construction. */
    private isSharedClass(declaration: ts.ClassLikeDeclaration): boolean {
        return (
            this.storage.sharedClasses.size > 0 &&
            this.storage.sharedClasses.has(this.sharedClassKey(declaration))
        );
    }

    /** Whether instances of two classes are records of one struct. */
    public sharesClassStruct(
        left: ts.ClassLikeDeclaration,
        right: ts.ClassLikeDeclaration,
    ): boolean {
        return this.sharedClassKey(left) === this.sharedClassKey(right);
    }

    /** A hierarchy shares one struct, named by its root. */
    private sharedClassKey(
        declaration: ts.ClassLikeDeclaration,
    ): ts.ClassLikeDeclaration {
        return this.classHierarchy.inHierarchy(declaration)
            ? this.classHierarchy.root(declaration)
            : declaration;
    }

    /** Whether a struct name stands for a local class rather than a record. */
    public isClassStruct(name: string): boolean {
        return this.classStructDeclarations.has(name);
    }

    /**
     * The stored slot one SOURCE property name maps to, when the layout kept
     * it.
     *
     * The registry owns the spelling: it mints the slot through the same
     * identifier sanitizer every other struct field goes through, so nothing
     * outside has to re-derive it and then diverge from it.
     */
    public classStructField(
        name: string,
        property: string,
    ): DataStructField | undefined {
        return this.classStructLayout(name).find(
            (candidate) => candidate.sourceName === property,
        );
    }

    /**
     * The slot storing whether a class field is present
     * (`ClassFieldPresenceRequired`), when its layout keeps one.
     */
    public classFieldPresenceSlot(
        name: string,
        property: string,
    ): DataStructField | undefined {
        return this.storage.classFieldPresence.size === 0
            ? undefined
            : this.classStructLayout(name).find(
                  (field) => field.presenceOf === property,
              );
    }

    /**
     * Every stored field of a class-backed struct, in layout order, paired
     * with the source property each one came from.
     *
     * Settled when the struct is minted, so a construction reads it rather
     * than deciding it.
     */
    public classStructLayout(name: string): readonly DataStructField[] {
        return this.structsByKey.get(`class#${name}`)?.fields ?? [];
    }

    /**
     * Runs `map` with class demand set to `demanded`.
     *
     * One save/restore for both directions: a stored position raises the
     * demand, and a class's own field mapping drops it to zero so the demand
     * does not cross into a class-backed struct's layout.
     */
    private withClassDemand<T>(demanded: boolean, map: () => T): T {
        const saved = this.classDemanded;
        this.classDemanded = demanded;
        try {
            return map();
        } finally {
            this.classDemanded = saved;
        }
    }

    /** Owned Promise settlements may observe a proven void completion as undefined. */
    public fromPromiseResultType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const resolved = this.resolveTypeParameter(type);
        const absent = nullability(resolved);
        if (!absent.void) {
            const mapped = this.fromStoredTsType(resolved, node);
            return mapped &&
                absent.null &&
                absent.undefined &&
                mapped.kind !== "json" &&
                mapped.kind !== "tagged"
                ? undefined
                : mapped;
        }
        const present = presentMembers(resolved);
        if (present.length === 0)
            return absent.null ? { kind: "json" } : { kind: "undefined" };
        const mapped = present.map((member) =>
            this.fromStoredTsType(member, node),
        );
        if (mapped.some((member) => member === undefined)) return undefined;
        const first = mapped[0]!;
        const primitive = mapped.every(
            (member) =>
                member &&
                ["number", "boolean", "string", "enum"].includes(member.kind),
        );
        if (
            primitive &&
            (absent.null ||
                mapped.some((member) => !dataTypesEqual(first, member!)))
        )
            return { kind: "json" };
        if (
            absent.null ||
            mapped.some((member) => !dataTypesEqual(first, member!))
        )
            return undefined;
        return this.nullableType(first, true);
    }

    /** `fromTsType` in a stored position. */
    public fromStoredTsType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const mapped = this.withClassDemand(true, () =>
            this.fromTsType(type, node),
        );
        const absent = nullability(this.resolveTypeParameter(type));
        return mapped?.kind === "struct" && absent.null && absent.undefined
            ? {
                  kind: "tagged",
                  inner: this.markStoredObjectReferences(mapped),
              }
            : mapped;
    }

    public returnsArray(type: DataType | undefined): boolean {
        const inner = type?.kind === "optional" ? type.inner : type;
        return inner?.kind === "vector" || inner?.kind === "span";
    }

    /** Returned arrays retain their backing storage, including readonly arrays. */
    public ownReturnedArray(type: DataType): DataType {
        const inner = type.kind === "optional" ? type.inner : type;
        return inner.kind === "span"
            ? this.markStoredObjectReferences(type)
            : type;
    }

    /**
     * The element an Array of `elementType` stores. Replacing an element and
     * mutating the object stored in an element are separate permissions:
     * even ReadonlyArray keeps object identity for its values. Functions
     * carry identity too, because indexOf/includes compare the stored
     * function object.
     */
    /**
     * A collection element's own type: one typed `object` holds dynamic
     * values, as a field so typed does (`fromRecordFieldType`).
     */
    private storedElementType(
        elementType: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        return this.holdsObjectValue(elementType)
            ? { kind: "json" }
            : this.fromStoredTsType(elementType, node);
    }

    private arrayStoredElement(
        elementType: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const mapped = this.storedElementType(elementType, node);
        return mapped && this.arrayElementOf(mapped);
    }

    /** How an array holds an element of storage `mapped`. */
    private arrayElementOf(mapped: DataType): DataType {
        return markIdentityFunctions(
            this.markStoredObjectReferences(this.arrayElementStorage(mapped)),
        );
    }

    /**
     * A readonly Array is still a JavaScript object. A parameter's callee
     * can retain it in a record, callback or another container without
     * returning an array directly, and a rebound binding holds whichever
     * array was assigned last. ArrayLike remains a borrowed view: it does
     * not promise an Array owner.
     */
    public ownReadonlyArray(type: DataType, sourceType: ts.Type): DataType {
        const inner = type.kind === "optional" ? type.inner : type;
        if (inner.kind !== "span") return type;
        const concrete = this.checker.getNonNullableType(
            this.resolveTypeParameter(sourceType),
        );
        const shape = arrayShape(this.checker, concrete);
        return shape && !shape.mutable && !shape.tuple
            ? this.ownReturnedArray(type)
            : type;
    }

    /** Shared returns can own local classes whose fields all have native storage. */
    public fromSharedReturnType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const concrete = this.checker.getNonNullableType(type);
        const mapped = this.fromTsType(type, node);
        if (mapped) {
            const stored = this.ownReturnedArray(mapped);
            const owned =
                stored.kind === "promise" && stored.result
                    ? {
                          ...stored,
                          result: this.engineOwnedStorage(stored.result),
                      }
                    : this.engineOwnedStorage(stored);
            const absent = nullability(this.resolveTypeParameter(type));
            return !dataTypesEqual(stored, owned) &&
                owned.kind !== "tagged" &&
                absent.null &&
                absent.undefined
                ? { kind: "tagged", inner: owned }
                : owned;
        }
        const symbol = concrete.symbol;
        const declaration = classInstanceDeclaration(concrete);
        if (
            !symbol ||
            !declaration ||
            declaredIn(symbol, "babylon") ||
            (ts.getCombinedModifierFlags(declaration) &
                ts.ModifierFlags.Abstract) !==
                0 ||
            classBaseExpression(declaration) !== undefined
        )
            return undefined;
        for (const member of classInstanceProperties(declaration)) {
            if (!ts.isMemberName(member.name)) return undefined;
            const property = this.classPropertySymbol(concrete, member.name);
            const fieldType = property
                ? this.checker.getTypeOfSymbolAtLocation(property, member.name)
                : this.checker.getTypeAtLocation(member.name);
            const field = this.fromClassFieldType(fieldType, member.name);
            if (!field || this.carriesFunction(field)) return undefined;
        }
        return this.fromStoredTsType(type, node);
    }

    /**
     * The property `name` declares on `type`, read from the instantiated
     * type's own member list: a type parameter answers as its argument, and
     * a private name is found by its spelling, which the property table
     * escapes.
     */
    private classPropertySymbol(
        type: ts.Type,
        name: ts.MemberName,
    ): ts.Symbol | undefined {
        return type
            .getProperties()
            .find((property) => property.name === name.text);
    }

    /**
     * `fromTsType` for a class's own stored field.
     *
     * The demand does not cross into a class-backed struct: a field whose type
     * is itself a local class would need that class to have a layout before
     * this one does, and a per-instance reference to another instance is not
     * part of the reached subset. Such a field is hoisted instead, and the
     * hoist has to prove itself uniform across every construction, unless a
     * replay shares the field's class: its instance is then the slot's value.
     */
    public fromClassFieldType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | undefined {
        const assertedHandle = this.assertedHandleFieldStorage(node);
        if (assertedHandle) return assertedHandle;
        return this.withClassDemand(false, () => this.fromTsType(type, node));
    }

    /**
     * Recognizes `Record<Union, T>` where the key is a string-literal
     * union, and lowers it to a fixed slot per union member.
     *
     * The check is on the `Record` alias itself, so an interface that
     * happens to declare the same property names stays the struct it
     * already was.
     */
    /**
     * An object type whose string index signature types every member --
     * `{ [id: string]: number }`, or an interface declaring named entries
     * of that same type beside the signature -- is a dictionary: a
     * string-keyed map whose declared members are ordinary entries.
     * (`Record<string, T>` arrives through the alias above.) A present but
     * unrepresented signature returns null, preventing closed-record fallback.
     */
    private fromIndexSignatureType(
        type: ts.Type,
        node: ts.Node,
    ): DataType | null | undefined {
        if ((type.flags & ts.TypeFlags.Object) === 0) {
            return undefined;
        }
        const stringIndex = this.checker.getIndexInfoOfType(
            type,
            ts.IndexKind.String,
        );
        const index =
            stringIndex ??
            this.checker.getIndexInfoOfType(type, ts.IndexKind.Number);
        if (!index) return undefined;
        // An array-like view (`{ [index: number]: number; length: number }`)
        // writes through whatever numeric array it is handed.
        if (
            !stringIndex &&
            (index.type.flags & ts.TypeFlags.Number) !== 0 &&
            this.checker
                .getPropertiesOfType(type)
                .every(
                    (property) =>
                        property.name === "length" &&
                        (this.checker.getTypeOfSymbol(property).flags &
                            ts.TypeFlags.Number) !==
                            0,
                )
        ) {
            return { kind: "numberindex" };
        }
        const uniform = this.checker
            .getPropertiesOfType(type)
            .every((property) =>
                this.checker.isTypeAssignableTo(
                    this.checker.getTypeOfSymbol(property),
                    index.type,
                ),
            );
        if (!uniform) return null;
        const value = this.fromStoredTsType(index.type, node);
        return value
            ? {
                  kind: "map",
                  key: { kind: stringIndex ? "string" : "number" },
                  dictionary: true,
                  value: this.markStoredObjectReferences(value),
              }
            : null;
    }

    private isNamedRecordAlias(type: ts.Type): boolean {
        return (type.aliasSymbol?.declarations ?? []).some(
            (declaration) =>
                ts.isTypeAliasDeclaration(declaration) &&
                ts.isTypeReferenceNode(declaration.type) &&
                ts.isIdentifier(declaration.type.typeName) &&
                libraryGlobal(this.checker, declaration.type.typeName) ===
                    "Record",
        );
    }

    private fromRecordType(type: ts.Type, node: ts.Node): DataType | undefined {
        // `readonly` restricts writes in the type system only: a read-only
        // record is the record it wraps, one object and one representation.
        // One asserted from an open dictionary stays that dictionary's view.
        const readonlyTarget =
            libraryName(type.aliasSymbol) === "Readonly"
                ? type.aliasTypeArguments?.[0]
                : undefined;
        if (readonlyTarget && !this.recordViews.has(this.structIdentity(type)))
            // A record alias's own mapping, its storage demands included.
            return libraryName(readonlyTarget.aliasSymbol) === "Record" ||
                this.isNamedRecordAlias(readonlyTarget)
                ? this.fromTsType(readonlyTarget, node)
                : this.fromRecordType(readonlyTarget, node);
        const directRecordAlias = libraryName(type.aliasSymbol) === "Record";
        const namedRecordAlias = this.isNamedRecordAlias(type);
        if (!directRecordAlias && !namedRecordAlias) {
            return undefined;
        }
        if (namedRecordAlias && !directRecordAlias) {
            const properties = type.getProperties();
            if (
                properties.length &&
                this.storage.orderedRecordSchemas.has(
                    JSON.stringify(
                        properties.map((property) => property.name).sort(),
                    ),
                )
            ) {
                const values = properties.map((property) =>
                    this.fromStoredTsType(
                        this.checker.getTypeOfSymbol(property),
                        node,
                    ),
                );
                const value = values[0];
                if (
                    !value ||
                    values.some(
                        (member) => !member || !dataTypesEqual(member, value),
                    )
                )
                    return undefined;
                return {
                    kind: "map",
                    dictionary: true,
                    key: { kind: "string" },
                    value: this.markStoredObjectReferences(value),
                };
            }
        }
        const [keyType, valueType] = type.aliasTypeArguments ?? [];
        if (!keyType || !valueType) {
            const stringValue = this.checker.getIndexTypeOfType(
                type,
                ts.IndexKind.String,
            );
            const numberValue = stringValue
                ? undefined
                : this.checker.getIndexTypeOfType(type, ts.IndexKind.Number);
            const indexedValue = stringValue ?? numberValue;
            if (!indexedValue) return undefined;
            const element = this.fromStoredTsType(indexedValue, node);
            if (!element) return undefined;
            return {
                kind: "map",
                key: stringValue ? { kind: "string" } : { kind: "number" },
                dictionary: true,
                value: this.markStoredObjectReferences(element),
            };
        }
        const key = this.fromStoredTsType(keyType, node);
        const element = this.fromStoredTsType(valueType, node);
        if (!element) {
            return undefined;
        }
        if (key?.kind === "string" || key?.kind === "number") {
            return {
                kind: "map",
                key: this.markStoredObjectReferences(key),
                dictionary: true,
                value: this.markStoredObjectReferences(element),
            };
        }
        if (key?.kind !== "enum") {
            return undefined;
        }
        // Asserted from `{}`, a closed record lacks each entry until it is
        // written, which a dictionary keeps apart from a stored value.
        if (
            this.isPartialRecord(type) ||
            this.storage.orderedRecordSchemas.has(
                JSON.stringify(this.enumMembers(key.name)),
            )
        )
            return {
                kind: "map",
                key: { kind: "string" },
                dictionary: true,
                value: this.markStoredObjectReferences(element),
            };
        // Stored as a struct of its keys, the record is that struct.
        const struct = this.storage.structRecordSchemas.get(
            this.keyRecordSchema(key.name, element),
        );
        if (struct) return this.fromStoredTsType(struct.type, struct.node);
        return {
            kind: "enummap",
            enumName: key.name,
            element: this.markStoredObjectReferences(element),
        };
    }

    /**
     * The union's members in tag order, which is the order the slots of
     * a `Record` keyed by it are laid out in.
     */
    public enumMembers(name: string): string[] {
        const definition = this.enumsByName.get(name);
        return definition ? [...definition.members] : [];
    }

    /** The enum of the string literals `members` are; undefined where one is not a string literal. */
    private literalEnum(
        type: ts.UnionType,
        members: readonly ts.Type[],
    ): DataType | undefined {
        return members.every(
            (member) => (member.flags & ts.TypeFlags.StringLiteral) !== 0,
        )
            ? this.registerEnum(type, [
                  ...new Set(
                      members.map(
                          (member) => (member as ts.StringLiteralType).value,
                      ),
                  ),
              ])
            : undefined;
    }

    private registerEnum(type: ts.UnionType, literals: string[]): DataType {
        const sorted = [...literals].sort();
        const key = sorted.join("|");
        const existing = this.enumsByKey.get(key);
        if (existing) {
            return {
                kind: "enum",
                name: existing.name,
            };
        }
        const preferredName = type.aliasSymbol?.name;
        const name = this.uniqueName(
            preferredName
                ? sanitizeIdentifier(preferredName)
                : `Enum${++this.anonymousEnumIndex}`,
            this.enumNames,
        );
        const definition = { name, members: sorted };
        this.enumsByKey.set(key, definition);
        this.enumsByName.set(name, definition);
        return { kind: "enum", name };
    }

    /**
     * Resolves a string literal against an enum data type, failing when the
     * literal is not a member.
     */
    public enumMemberCpp(
        dataType: DataType & { kind: "enum" },
        literal: string,
        node: ts.Node,
    ): string {
        const definition = this.enumsByName.get(dataType.name);
        if (!definition || !definition.members.includes(literal)) {
            this.fail(
                node,
                `'${literal}' is not a member of ${dataType.name}.`,
            );
        }
        this.emittedNamedTypes.add(dataType.name);
        return `bblscene::${dataType.name}::${this.enumMemberIdentifier(definition, literal)}`;
    }

    /** A C++ identifier for one member, disambiguating punctuation aliases. */
    private enumMemberIdentifier(
        definition: DataEnumDefinition,
        literal: string,
    ): string {
        const occurrences = new EmissionMap<string, number>();
        for (const member of definition.members) {
            const base = sanitizeIdentifier(member) || "empty";
            const occurrence = (occurrences.get(base) ?? 0) + 1;
            occurrences.set(base, occurrence);
            if (member === literal) {
                return occurrence === 1 ? base : `${base}_${occurrence}`;
            }
        }
        throw new Error(`Unknown enum member '${literal}'.`);
    }

    /**
     * Converts a runtime string that TypeScript control flow narrowed to a
     * string-literal union. The parser is emitted only for enums that reach
     * this bridge, keeping ordinary literal-only enums zero-cost.
     */
    public enumFromStringCpp(
        dataType: DataType & { kind: "enum" },
        cpp: string,
        node: ts.Node,
    ): string {
        return this.enumBridgeCpp(dataType, cpp, node, "from_string");
    }

    /** Collection queries may miss the represented literal domain without throwing. */
    public enumFindStringCpp(
        dataType: DataType<"enum">,
        cpp: string,
        node: ts.Node,
    ): string {
        return this.enumBridgeCpp(dataType, cpp, node, "find_string");
    }

    /** Converts a runtime string-literal union back to its JavaScript text. */
    public enumToStringCpp(
        dataType: DataType & { kind: "enum" },
        cpp: string,
        node: ts.Node,
    ): string {
        return this.enumBridgeCpp(dataType, cpp, node, "to_string");
    }

    /**
     * One direction of the runtime string bridge: the call, and the record
     * that its parser or serializer is emitted for this enum.
     */
    private enumBridgeCpp(
        dataType: DataType & { kind: "enum" },
        cpp: string,
        node: ts.Node,
        bridge: "from_string" | "find_string" | "to_string",
    ): string {
        const definition = this.enumsByName.get(dataType.name);
        if (!definition) {
            this.fail(node, `Unknown enum '${dataType.name}'.`);
        }
        this.emittedNamedTypes.add(dataType.name);
        (bridge !== "to_string"
            ? this.runtimeEnumParsers
            : this.runtimeEnumSerializers
        ).add(dataType.name);
        return `bblscene::${dataType.name}_${bridge}(${cpp})`;
    }

    /**
     * A struct's field types, or an empty list when the struct is not
     * registered. Unlike `structFields` this asks a question rather
     * than asserting an answer, so it needs no node to blame.
     */
    public structFieldTypes(name: string): DataType[] {
        const definition = this.structsByName.get(name);
        return [
            ...(definition?.fields ?? []).flatMap((field) =>
                field.accessor ? accessorFunctionTypes(field) : [field.type],
            ),
            ...(definition?.call ? [definition.call] : []),
        ];
    }

    private registerStructDefinition(
        key: string,
        definition: DataStructDefinition,
    ): void {
        this.structsByKey.set(key, definition);
        this.structsByName.set(definition.name, definition);
    }

    /**
     * An owned result's field layout, without changing how its source type
     * specializes elsewhere. A layout retaining a declared record (`retains`)
     * keeps that record's checked source, so stores join it as they join
     * the declared record.
     */
    public ownedRecordType(
        fields: readonly Omit<DataStructField, "name">[],
        retains?: DataType<"struct">,
    ): DataType<"struct"> {
        const layout = this.ownedLayout(fields);
        const source = retains && this.nativeRecordSources.get(retains.name);
        if (source && !this.nativeRecordSources.has(layout.name))
            this.nativeRecordSources.set(layout.name, source);
        return layout;
    }

    private ownedLayout(
        fields: readonly Omit<DataStructField, "name">[],
    ): DataType<"struct"> {
        const stored = fields.map((field) => ({
            ...field,
            name: sanitizeIdentifier(field.sourceName),
            type:
                field.declarations === undefined
                    ? this.engineOwnedFieldStorage(
                          this.markStoredObjectReferences(field.type),
                      )
                    : this.engineFieldStorage(
                          this.markStoredObjectReferences(field.type),
                          field.declarations,
                      ),
        }));
        const key = `owned-result:${stored
            .map(
                (field) =>
                    `${field.sourceName}:${this.typeKey(field.type)}:${field.readOnly ? "readonly" : "mutable"}:${field.defaultWhenMissing ? "default" : "required"}:${field.optionalProperty ? "optional" : "present"}:${JSON.stringify(field.presentForTags)}${accessorKey(field)}`,
            )
            .join(",")}`;
        const existing = this.structsByKey.get(key);
        if (existing) return { kind: "struct", name: existing.name };
        const name = this.uniqueName(
            `Record${++this.anonymousStructIndex}`,
            this.structNames,
        );
        this.registerStructDefinition(key, { name, fields: stored });
        this.referenceStructNames.add(name);
        return { kind: "struct", name };
    }

    /** Whether a data shape contains a stored native closure. */
    public carriesFunction(
        type: DataType,
        seen = new EmissionSet<string>(),
    ): boolean {
        return containsDataKind(
            type,
            "function",
            (name) => this.structFieldTypes(name),
            false,
            seen,
        );
    }

    /** Whether a value of `type` holds a generic function's family. */
    public carriesGenericFunction(type: DataType): boolean {
        return containsDataKind(
            type,
            "function",
            (name) => this.structFieldTypes(name),
            false,
            new Set(),
            (part) => part.kind === "function" && part.generic !== undefined,
        );
    }

    /** Iterator frames cannot currently describe every suspended local edge to the cycle collector. */
    public carriesOpaqueIterator(type: DataType): boolean {
        return containsDataKind(
            type,
            "iterator",
            (name) => this.structFieldTypes(name),
            false,
            new Set(),
            (candidate) => candidate.kind === "iterator" && !candidate.traced,
        );
    }

    /**
     * Whether a value of this shape physically contains a platform event.
     *
     * Function signatures deliberately stop the walk: a stored handler may
     * accept an event-bearing payload without itself containing a live event.
     */
    public carriesPlatformEvent(
        type: DataType,
        seen = new EmissionSet<string>(),
    ): boolean {
        return containsDataKind(
            type,
            "platform-event",
            (name) => this.structFieldTypes(name),
            false,
            seen,
        );
    }

    /** Whether a value physically retains an engine beside a resource handle. */
    public carriesOwnedEngine(type: DataType): boolean {
        return containsDataKind(
            type,
            "handle",
            (name) => this.structFieldTypes(name),
            false,
            new Set(),
            (candidate) =>
                candidate.kind === "handle" && candidate.ownedEngine === true,
        );
    }

    /** Whether a plain-data shape owns an engine/PAL resource handle. */
    public carriesHandle(
        type: DataType,
        seen = new EmissionSet<string>(),
    ): boolean {
        return containsDataKind(
            type,
            "handle",
            (name) => this.structFieldTypes(name),
            true,
            seen,
        );
    }

    /**
     * Whether a value of `type` holds a handle only the entry point's
     * engine binding makes usable (`belongsToEntryEngine`): one storing no
     * engine of its own (`ownedEngine`) that names no run-time identity
     * (`isRuntimeIdentityHandleKind`).
     */
    public carriesEngineBoundHandle(type: DataType): boolean {
        return containsDataKind(
            type,
            "handle",
            (name) => this.structFieldTypes(name),
            true,
            new EmissionSet<string>(),
            (handle) =>
                handle.kind === "handle" &&
                !handle.ownedEngine &&
                !isRuntimeIdentityHandleKind(handle.handle) &&
                belongsToEntryEngine(handle.handle),
        );
    }

    /**
     * Whether a value of `type` is plain data: strings, numbers, booleans
     * and enums, optionals, unions and lists of them, and structs of those.
     */
    public holdsPlainData(type: DataType, node: ts.Node, depth = 0): boolean {
        if (depth > 4) return false;
        switch (type.kind) {
            case "string":
            case "number":
            case "boolean":
            case "enum":
                return true;
            case "optional":
            case "tagged":
                return this.holdsPlainData(type.inner, node, depth + 1);
            case "vector":
                return this.holdsPlainData(type.element, node, depth + 1);
            case "union":
                return type.members.every((member) =>
                    this.holdsPlainData(member, node, depth + 1),
                );
            case "struct":
                return this.structFields(type.name, node, "accessors").every(
                    (field) =>
                        !field.accessor &&
                        this.holdsPlainData(field.type, node, depth + 1),
                );
            default:
                return false;
        }
    }

    /**
     * A struct's fields. A use that reads or writes every field as stored
     * data refuses an accessor-backed one; the uses that run accessors pass
     * `"accessors"`.
     */
    public structFields(
        name: string,
        node: ts.Node,
        accessors?: "accessors",
    ): DataStructField[] {
        const definition = this.structsByName.get(name);
        if (!definition) {
            this.fail(node, `Unknown generated struct '${name}'.`);
        }
        if (!accessors) {
            const accessor = definition.fields.find((field) => field.accessor);
            if (accessor) this.failAccessorField(accessor, node);
        }
        return definition.fields;
    }

    /**
     * The field storing source property `property` of a struct, if any; an
     * accessor-backed one too (the caller tests `accessor`).
     */
    public findStructField(
        name: string,
        property: string,
        node: ts.Node,
    ): DataStructField | undefined {
        return this.structFields(name, node, "accessors").find(
            (field) => field.sourceName === property,
        );
    }

    /** One struct field; an accessor-backed one only for a use that runs accessors. */
    public structField(
        name: string,
        field: string,
        node: ts.Node,
        accessors?: "accessors",
    ): DataStructField {
        const found = this.structFields(name, node, "accessors").find(
            (candidate) =>
                candidate.sourceName === field || candidate.name === field,
        );
        if (!found)
            this.requireArmFields(
                name,
                field,
                node,
                `Struct ${name} has no field '${field}'.`,
            );
        if (found.accessor && !accessors) this.failAccessorField(found, node);
        this.joinReadInstantiation(name, node);
        return found;
    }

    /**
     * A read at `node` of `structName`'s field through a record of an
     * instantiation joins the struct's component first where instantiations
     * of its generic record lay their fields out beside its shapes
     * (`requireBesideJoin`).
     */
    private joinReadInstantiation(structName: string, node: ts.Node): void {
        const expression =
            ts.isPropertyAccessExpression(node) ||
            ts.isElementAccessExpression(node)
                ? node.expression
                : undefined;
        const source = this.nativeRecordSources.get(structName)?.type;
        const target = source && this.checker.getNonNullableType(source);
        if (!expression || !target) return;
        if (!this.recordComponentOf(target)?.instantiated.length) return;
        const read = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(expression),
        );
        this.requireBesideJoin(this.recordDemand(read, node), read, target);
    }

    /**
     * Whether `structName`'s records provably lack `property`, so a read of
     * it is `undefined`: no record type the struct stands for declares it.
     * Class instances, proxies and views of open records keep their own
     * lookup.
     */
    public absentRecordProperty(
        structName: string,
        property: string,
        node: ts.Node,
    ): boolean {
        if (!this.lacksRecordProperty(structName, property)) return false;
        this.absentProperties.read(structName, property, node);
        return true;
    }

    /**
     * Whether no record type `structName` stands for declares `property`.
     * Unlike a read, deleting it needs no check against conversions: the
     * JavaScript object lacks it afterwards either way.
     */
    public lacksRecordProperty(structName: string, property: string): boolean {
        const definition = this.structsByName.get(structName);
        if (
            !definition ||
            this.isClassStruct(structName) ||
            !AbsentRecordProperties.omittable(property) ||
            definition.fields.some(
                (field) =>
                    field.sourceName === property || field.name === property,
            )
        )
            return false;
        const source = this.nativeRecordSources.get(structName);
        if (!source) return true;
        if (
            this.recordViews.has(source.identity) ||
            this.proxyRecords.has(source.identity)
        )
            return false;
        // Union layouts can start with common fields only. A declared arm
        // field needs layout replay instead of an assumed absent value.
        return !this.withRecordDemand(source, () =>
            this.recordSourceShapes(source).some((shape) =>
                shape.getProperty(property),
            ),
        );
    }

    private recordSourceShapes(source: NativeRecordStorageDemand): ts.Type[] {
        const shapes = this.recordComponentOf(source.type)?.shapes ?? [
            source.type,
        ];
        return shapes.flatMap((shape) => unionMembers(shape));
    }

    /** Membership cannot treat a declared property omitted by a common union layout as absent. */
    public requireStoredRecordProperties(
        structName: string,
        node: ts.Node,
        property?: string,
    ): void {
        const source = this.nativeRecordSources.get(structName);
        if (!source || this.isClassStruct(structName)) return;
        this.withRecordDemand(source, () => {
            if (property !== undefined) {
                if (
                    this.recordSourceShapes(source).some((shape) =>
                        this.checker
                            .getPropertiesOfType(shape)
                            .some((declared) => declared.name === property),
                    )
                )
                    this.requireArmFields(
                        structName,
                        property,
                        node,
                        `Own-property membership requires represented field '${property}'.`,
                    );
                return;
            }
            const fields = this.structFields(structName, node, "accessors");
            const stored = new Set(fields.map((field) => field.sourceName));
            for (const shape of this.recordSourceShapes(source)) {
                for (const declared of this.checker.getPropertiesOfType(
                    shape,
                )) {
                    if (!stored.has(declared.name))
                        this.requireArmFields(
                            structName,
                            declared.name,
                            node,
                            `Own-property membership requires represented field '${declared.name}'.`,
                        );
                }
            }
        });
    }

    /**
     * A record converted into `target` storage, carrying `extra` properties
     * beyond its fields; a struct source also passes on what was carried
     * into it.
     */
    public noteRecordConversion(
        target: DataType<"struct">,
        extra: readonly string[],
        source?: DataType<"struct">,
    ): void {
        if (source?.name === target.name) return;
        this.absentProperties.noteConversion(target.name, extra, source?.name);
    }

    private failAccessorField(field: DataStructField, node: ts.Node): never {
        return this.fail(
            node,
            `Property '${field.sourceName}' is an accessor; this use reads and writes stored record fields only.`,
        );
    }

    /** The native slot type of a struct field: its value, or the accessor pair that produces it. */
    public structFieldCppType(field: DataStructField): string {
        const value = this.cppType(field.type);
        if (field.accessorReceiver)
            return `bbl::js::ReceiverAccessor<${value}, bblscene::${field.accessorReceiver}>`;
        return field.accessor ? `bbl::js::Accessor<${value}>` : value;
    }

    /**
     * The native expression naming a generated constant table. A table whose
     * construction allocates is a function-local static behind an accessor,
     * since a namespace-scope initializer that throws terminates the process.
     */
    private tableReference(name: string, allocates: boolean): string {
        return allocates ? `bblscene::${name}()` : `bblscene::${name}`;
    }

    /** Whether constructing a constant of this element type can allocate. */
    public constantAllocates(element: DataType): boolean {
        return !["number", "boolean", "enum"].includes(element.kind);
    }

    /**
     * Materializes a uniform static numeric table (nested readonly array
     * literals with numeric leaves) as a generated constant. Returns the
     * table's native reference and dimensions. Each row and leaf is read
     * through `unwrap`, as the caller's shape test reads it.
     */
    public registerTable(
        declaration: ts.Node,
        preferredName: string,
        literal: ts.ArrayLiteralExpression,
        compileLeaf: (expression: ts.Expression) => number,
        unwrap: (expression: ts.Expression) => ts.Expression,
    ): { reference: string; dimensions: number[] } {
        const existing = this.tables.get(declaration);
        if (existing) {
            return {
                reference: this.tableReference(existing.name, true),
                dimensions: existing.dimensions,
            };
        }
        const dimensions = this.tableDimensions(literal, compileLeaf, unwrap);
        const name = this.uniqueName(
            sanitizeIdentifier(preferredName),
            this.tableNames,
        );
        const values = this.renderTableValues(
            literal,
            dimensions,
            compileLeaf,
            unwrap,
        );
        this.tables.set(declaration, {
            name,
            dimensions,
            values,
        });
        return { reference: this.tableReference(name, true), dimensions };
    }

    /**
     * Materializes a one-dimensional constant array as a generated
     * constant, so an index computed at runtime can read it. Keyed by the
     * array's declaration, so every use site shares one constant. Returns
     * the constant's native reference.
     */
    public registerConstantArray(
        declaration: ts.Node,
        preferredName: string,
        elementCppType: string,
        elements: string[],
        allocates: boolean,
        source: ts.Node = declaration,
    ): string {
        const existing = this.tagTables.get(declaration);
        if (existing) {
            return this.tableReference(existing.name, existing.allocates);
        }
        const name = this.uniqueName(
            sanitizeIdentifier(preferredName),
            this.tableNames,
        );
        this.tagTables.set(declaration, {
            name,
            elementCppType,
            elements,
            source: source.getSourceFile().fileName,
            allocates,
        });
        return this.tableReference(name, allocates);
    }

    private readonly sharedConstantArrays = new EmissionMap<string, string>();

    public registerSharedConstantArray(
        preferredName: string,
        elementCppType: string,
        elements: string[],
        allocates: boolean,
        source: ts.Node,
    ): string {
        const key = createHash("sha256")
            .update(JSON.stringify([elementCppType, elements]))
            .digest("hex");
        const existing = this.sharedConstantArrays.get(key);
        if (existing !== undefined) return existing;
        const reference = this.registerConstantArray(
            ts.factory.createNumericLiteral("0"),
            preferredName,
            elementCppType,
            elements,
            allocates,
            source,
        );
        this.sharedConstantArrays.set(key, reference);
        return reference;
    }

    private tableDimensions(
        literal: ts.ArrayLiteralExpression,
        compileLeaf: (expression: ts.Expression) => number,
        unwrap: (expression: ts.Expression) => ts.Expression,
    ): number[] {
        if (literal.elements.length === 0) {
            this.fail(
                literal,
                "Static tables require non-empty array literals.",
            );
        }
        const first = unwrap(literal.elements[0]!);
        if (ts.isArrayLiteralExpression(first)) {
            const inner = this.tableDimensions(first, compileLeaf, unwrap);
            for (const entry of literal.elements) {
                const element = unwrap(entry);
                if (!ts.isArrayLiteralExpression(element)) {
                    this.fail(
                        element,
                        "Static tables require uniform nesting.",
                    );
                }
                const elementDims = this.tableDimensions(
                    element,
                    compileLeaf,
                    unwrap,
                );
                if (elementDims.join(",") !== inner.join(",")) {
                    this.fail(
                        element,
                        "Static tables require uniform dimensions.",
                    );
                }
            }
            return [literal.elements.length, ...inner];
        }
        for (const element of literal.elements) {
            compileLeaf(unwrap(element));
        }
        return [literal.elements.length];
    }

    private renderTableValues(
        literal: ts.ArrayLiteralExpression,
        dimensions: number[],
        compileLeaf: (expression: ts.Expression) => number,
        unwrap: (expression: ts.Expression) => ts.Expression,
    ): string {
        // The innermost numeric row is a JavaScript tuple and every outer level
        // is a std::array aggregate. Preserve the aggregate's double braces while
        // constructing the row through Tuple's initializer-list constructor.
        if (dimensions.length === 1) {
            return `{${literal.elements
                .map((element) => doubleLiteral(compileLeaf(unwrap(element))))
                .join(", ")}}`;
        }
        return `{{${literal.elements
            .map((element) =>
                this.renderTableValues(
                    unwrap(element) as ts.ArrayLiteralExpression,
                    dimensions.slice(1),
                    compileLeaf,
                    unwrap,
                ),
            )
            .join(", ")}}}`;
    }

    public tableCppType(dimensions: number[]): string {
        let cpp = `bbl::js::Tuple<${dimensions.at(-1)!}>`;
        for (let index = dimensions.length - 2; index >= 0; index -= 1) {
            cpp = `std::array<${cpp}, ${dimensions[index]}>`;
        }
        return cpp;
    }

    public cppType(dataType: DataType): string {
        if (["file", "blob", "file-list"].includes(dataType.kind))
            this.emittedFileType = true;
        if (dataType.kind === "json") this.emittedJsonType = true;
        if (BIGINT_KINDS.includes(dataType.kind)) this.emittedBigIntType = true;
        if (dataType.kind === "symbol") this.emittedSymbolType = true;
        if (LOCALE_KINDS.includes(dataType.kind)) this.emittedLocaleType = true;
        if (RESPONSE_KINDS.includes(dataType.kind))
            this.emittedResponseType = true;
        for (const [kinds, header, matches] of WEB_PLATFORM_HEADERS)
            if (
                kinds.includes(dataType.kind) &&
                (matches?.(dataType) ?? true) &&
                !this.emittedWebPlatformHeaders.includes(header)
            )
                this.emittedWebPlatformHeaders = [
                    ...this.emittedWebPlatformHeaders,
                    header,
                ];
        if (dataType.kind === "handle") {
            if (isWindowHandleKind(dataType.handle))
                this.emittedWindowType = true;
            if (isWorkerHandleKind(dataType.handle))
                this.emittedWorkerType = true;
        }
        return dataTypeCppType(dataType, this.cppContext);
    }

    /** Whether rendered storage holds a handle `holds` admits, a named record's field included. */
    private usesHandleStorage(
        emitted: boolean,
        holds: (kind: HandleKind) => boolean,
    ): boolean {
        return (
            emitted ||
            this.usesNamedKind(
                "handle",
                (type) => type.kind === "handle" && holds(type.handle),
            )
        );
    }

    public usesWindowStorage(): boolean {
        return this.usesHandleStorage(
            this.emittedWindowType,
            isWindowHandleKind,
        );
    }

    /** Whether rendered storage holds a messaging object (`isWorkerHandleKind`). */
    public usesWorkerStorage(): boolean {
        return this.usesHandleStorage(
            this.emittedWorkerType,
            isWorkerHandleKind,
        );
    }

    public usesResponseStorage(): boolean {
        return this.emittedResponseType || this.usesNamedKind(RESPONSE_KINDS);
    }

    /** The native headers (`bblite/<name>.hpp`) of the web platform kinds stored. */
    public webPlatformHeaders(): string[] {
        return WEB_PLATFORM_HEADERS.filter(
            ([kinds, header, matches]) =>
                this.emittedWebPlatformHeaders.includes(header) ||
                this.usesNamedKind(kinds, matches),
        ).map(([, header]) => header);
    }

    /** JSON storage can occur in a defaulted field with no JSON expression. */
    public usesJsonStorage(): boolean {
        return this.emittedJsonType || this.usesNamedKind("json");
    }

    /** BigInt and Symbol storage, like JSON's, can occur with no expression of the family. */
    public usesBigIntStorage(): boolean {
        return this.emittedBigIntType || this.usesNamedKind(BIGINT_KINDS);
    }

    public usesSymbolStorage(): boolean {
        return this.emittedSymbolType || this.usesNamedKind("symbol");
    }

    /** Intl formatter storage (a cache of formatters) can occur with no construction reached. */
    public usesLocaleStorage(): boolean {
        return this.emittedLocaleType || this.usesNamedKind(LOCALE_KINDS);
    }

    public usesFileStorage(): boolean {
        return (
            this.emittedFileType ||
            this.usesNamedKind(["file", "blob", "file-list"])
        );
    }

    private usesNamedKind(
        kind: DataType["kind"] | readonly DataType["kind"][],
        matches?: (type: DataType) => boolean,
    ): boolean {
        const seen = new Set<string>();
        return [...this.emittedNamedTypes].some(
            (name) =>
                this.structsByName.has(name) &&
                containsDataKind(
                    { kind: "struct", name },
                    kind,
                    (record) => this.structFieldTypes(record),
                    true,
                    seen,
                    matches,
                ),
        );
    }

    /** @unjournaled Closures over this registry; never written. */
    private readonly cppContext: DataTypeCppContext = {
        cppType: (type) => this.cppType(type),
        namedType: (name) => {
            this.emittedNamedTypes.add(name);
            return `bblscene::${name}`;
        },
        isReferenceStruct: (name) => this.isReferenceStruct(name),
        enumSize: (name) => this.enumMembers(name).length,
        tableCppType: (dimensions) => this.tableCppType(dimensions),
    };

    private typeKey(dataType: DataType): string {
        return dataTypeKey(dataType);
    }

    private uniqueName(preferred: string, used: Set<string>): string {
        let name = preferred;
        let suffix = 1;
        while (
            used.has(name) ||
            this.structNames.has(name) ||
            this.enumNames.has(name) ||
            this.tableNames.has(name)
        ) {
            name = `${preferred}${++suffix}`;
        }
        used.add(name);
        return name;
    }

    /**
     * Registers every generated record `JSON.stringify` reaches through this
     * value, so the codec emission below writes exactly those and no others.
     *
     * A record that reaches itself has no finite document -- JavaScript
     * throws on the circular structure at run time -- and a walk that
     * emitted a codec for it would recurse until the stack ended. Refuse the
     * cycle by name instead, at the call site that asked for it.
     */
    public markJsonSerialized(dataType: DataType, node: ts.Node): void {
        const path: string[] = [];
        // `direct`: the writer names this value's own type (the stringified
        // value, a record field, a closed Record's slot); `directInner`:
        // an optional's present value is written that way too.
        const visit = (
            current: DataType,
            direct = false,
            directInner = false,
        ): void => {
            switch (current.kind) {
                case "enum":
                    this.enumToStringCpp(current, "value", node);
                    this.jsonSerializedEnums.add(current.name);
                    return;
                case "struct": {
                    if (path.includes(current.name)) {
                        this.fail(
                            node,
                            `JSON.stringify reaches a cycle through '${[...path, current.name].join(" -> ")}'; ` +
                                "a self-referential record has no JSON document.",
                        );
                    }
                    if (this.jsonSerializedStructs.has(current.name)) {
                        return;
                    }
                    this.jsonSerializedStructs.set(current.name, node);
                    this.noteEnumeratedView(current.name, node);
                    this.keyOrders.noteEnumeration(current.name, node);
                    path.push(current.name);
                    for (const field of this.structFields(
                        current.name,
                        node,
                        "accessors",
                    )) {
                        // JSON.stringify writes what a getter returns. A
                        // getter that may return undefined decides at run
                        // time whether the key is written at all, which a
                        // slot holding its own presence writes per record.
                        if (
                            field.accessor &&
                            !slotHoldsOwnPresence(field) &&
                            field.type.kind === "optional"
                        )
                            this.fail(
                                node,
                                `JSON.stringify of accessor property '${field.sourceName}' requires a getter that always returns a value.`,
                            );
                        if (
                            field.optionalProperty &&
                            !field.accessor &&
                            !isUndefinedDataType(field.type)
                        )
                            this.ownPresence(
                                current.name,
                                field,
                                "value",
                                ".",
                                node,
                            );
                        if (slotHoldsOwnPresence(field))
                            this.definedFieldValueCpp(
                                current.name,
                                field,
                                "member",
                            );
                        visit(
                            field.type,
                            true,
                            field.optionalProperty === true,
                        );
                    }
                    path.pop();
                    return;
                }
                case "optional":
                    visit(current.inner, directInner);
                    return;
                case "union":
                    current.members.forEach((member) => visit(member));
                    return;
                case "enummap":
                    // Written by its own helper, which only a writer naming
                    // the type calls.
                    if (!direct)
                        this.fail(
                            node,
                            "JSON.stringify writes a closed Record where the stringified value, a record field or another closed Record holds it.",
                        );
                    this.enumToStringCpp(
                        { kind: "enum", name: current.enumName },
                        "value",
                        node,
                    );
                    this.jsonEnumMapWriter(current);
                    visit(
                        current.element,
                        true,
                        current.element.kind === "optional" &&
                            current.element.undefinedOnly === true,
                    );
                    return;
                case "vector":
                case "span":
                    visit(current.element);
                    return;
                case "map":
                    if (!current.dictionary)
                        this.fail(
                            node,
                            "JSON.stringify does not serialize a Map value; only dictionary storage is represented.",
                        );
                    if (
                        current.key.kind !== "string" &&
                        current.key.kind !== "number"
                    ) {
                        this.fail(
                            node,
                            "JSON.stringify writes a record's keys as strings, so a map " +
                                "reaching it needs string or number keys.",
                        );
                    }
                    visit(current.value);
                    return;
                case "number":
                case "boolean":
                case "string":
                case "tuple":
                case "json":
                case "undefined":
                case "null":
                    return;
                default:
                    // A typed array is written as the object of its indices.
                    if (isTypedArrayType(current)) return;
                    this.fail(
                        node,
                        `JSON.stringify does not serialize a '${current.kind}' value.`,
                    );
            }
        };
        visit(dataType, true);
    }

    /** One conversion contract for dynamic sinks and reflected native fields. */
    public jsonValueCpp(
        type: DataType,
        cpp: string,
        node: ts.Node,
    ): string | undefined {
        if (isUndefinedDataType(type))
            return `(static_cast<void>(${cpp}), ${jsonAbsenceCpp("undefined")})`;
        if (type.kind === "null")
            return `(static_cast<void>(${cpp}), ${jsonAbsenceCpp("null")})`;
        if (type.kind === "tagged") {
            const present = this.jsonPresentValueCpp(
                type.inner,
                "value.value()",
                node,
            );
            return present === undefined
                ? undefined
                : `([](const auto& value) { return value.defined() ? ${present} : bbl::js::JsonValue{}; })(${cpp})`;
        }
        if (type.kind === "enum") {
            this.enumToStringCpp(type, cpp, node);
            this.jsonBoxedEnums.add(type.name);
            return `bblscene::json_value(${cpp})`;
        }
        // A Blob is held boxed: `instanceof Blob` reads the instance back;
        // a function too, which a member call reads back with its declared
        // signature (`json_call`); a typed array too, whose indices and
        // length the document reads through the box.
        if (
            type.kind === "blob" ||
            type.kind === "function" ||
            isTypedArrayType(type)
        )
            return `bbl::js::JsonValue::from_native(${cpp})`;
        if (type.kind === "struct") {
            const errorBase = this.markJsonBoxed(type, node);
            if (errorBase)
                return `bbl::js::json_authored_error(${cpp}, ${stringLiteral(errorBase)})`;
        } else if (type.kind === "vector") {
            if (this.jsonValueCpp(type.element, "value", node) === undefined)
                return undefined;
        } else if (type.kind === "optional") {
            if (
                !type.undefinedOnly ||
                this.jsonValueCpp(type.inner, "value", node) === undefined
            )
                return undefined;
        } else if (type.kind === "union") {
            if (
                type.members.some(
                    (member) =>
                        this.jsonValueCpp(member, "value", node) === undefined,
                )
            )
                return undefined;
        } else if (type.kind === "map") {
            if (
                !type.dictionary ||
                type.key.kind !== "string" ||
                this.jsonValueCpp(type.value, "value", node) === undefined
            )
                return undefined;
        } else if (type.kind === "table") {
            // A one-dimensional table is a tuple of its numbers
            // (`tableCppType`); a deeper one has no document form here.
            if (type.dimensions.length !== 1) return undefined;
        } else if (
            ![
                "json",
                "string",
                "number",
                "boolean",
                "tuple",
                "undefined",
                "error",
            ].includes(type.kind)
        )
            return undefined;
        return `bbl::js::json_value(${cpp})`;
    }

    /** A defined slot's empty native storage is null, never undefined. */
    private jsonPresentValueCpp(
        type: DataType,
        cpp: string,
        node: ts.Node,
    ): string | undefined {
        if (type.kind !== "optional") return this.jsonValueCpp(type, cpp, node);
        return this.jsonValueCpp(type.inner, "value", node) === undefined
            ? undefined
            : `bbl::js::json_value_or_null(${cpp})`;
    }

    /** Reflected fields use their declared absence, including replayed tags. */
    private jsonFieldValueCpp(
        structName: string,
        field: DataStructField,
        cpp: string,
        node: ts.Node,
    ): string | undefined {
        if (field.type.kind === "optional" && !field.type.undefinedOnly) {
            const absence =
                this.fieldPresences.get(`${structName}.${field.sourceName}`)
                    ?.absence ??
                valueAbsence(
                    (field.declarations ?? []).map((declaration) =>
                        this.checker.getTypeAtLocation(declaration),
                    ),
                );
            if (absence === "null")
                return this.jsonPresentValueCpp(field.type, cpp, node);
            if (
                absence === "undefined" ||
                (absence === undefined &&
                    field.optionalProperty &&
                    (field.declarations?.length ?? 0) > 0)
            )
                return this.jsonValueCpp(
                    { ...field.type, undefinedOnly: true },
                    cpp,
                    node,
                );
            if (absence === "either")
                for (const declaration of field.declarations ?? [])
                    requireDeclarationAbsenceTag(
                        this.storage.absenceTags,
                        declaration,
                    );
        }
        return this.jsonValueCpp(field.type, cpp, node);
    }

    /**
     * Whether values of `type` hold a native object (a handle, an event
     * target or another native carrier, `isNativeStructuralView`), in place
     * or through their containers and record fields: no document has a form
     * for one. `native` narrows which leaves count.
     */
    public holdsNativeHandle(
        type: DataType,
        seen: Set<string> = new Set(),
        native: (leaf: DataType) => boolean = isNativeStructuralView,
    ): boolean {
        if (native(type)) return true;
        switch (type.kind) {
            case "optional":
            case "tagged":
                return this.holdsNativeHandle(type.inner, seen, native);
            case "vector":
            case "set":
                return this.holdsNativeHandle(type.element, seen, native);
            case "map":
                return (
                    this.holdsNativeHandle(type.key, seen, native) ||
                    this.holdsNativeHandle(type.value, seen, native)
                );
            case "union":
                return type.members.some((member) =>
                    this.holdsNativeHandle(member, seen, native),
                );
            case "struct":
                if (seen.has(type.name)) return false;
                seen.add(type.name);
                return (this.structsByName.get(type.name)?.fields ?? []).some(
                    (field) => this.holdsNativeHandle(field.type, seen, native),
                );
            default:
                return false;
        }
    }

    /**
     * Whether a document holds records of struct `type` boxed, by reference:
     * a class's instances, and records holding a native handle
     * (`holdsNativeHandle`) no document has a form for. A Blob is not one: a
     * document holds it as itself (`documentHoldsItself`), so a record of
     * Blobs is a document after a structured clone. A document read as a
     * boxed record is the record it holds, asserted (`assertedInstance`).
     */
    public documentHoldsBoxed(type: DataType<"struct">): boolean {
        return (
            this.isClassStruct(type.name) ||
            (this.isReferenceStruct(type.name) &&
                this.holdsNativeHandle(
                    type,
                    new Set(),
                    (leaf) =>
                        isNativeStructuralView(leaf) &&
                        !documentHoldsItself(leaf),
                ))
        );
    }

    /**
     * Native object views retain the original reference and read its live
     * fields; a field holding a native handle reads undefined or null while
     * it holds none, and refuses a held one (`native_handle_field_json`), as
     * no document holds the handle. An authored Error's record is boxed as
     * the Error it is (`json_authored_error`), the view reading its own
     * properties: the Error base it answers names that case.
     */
    public markJsonBoxed(
        type: DataType<"struct">,
        node: ts.Node,
    ): string | undefined {
        if (!this.isReferenceStruct(type.name)) {
            const demand = this.nativeRecordSources.get(type.name);
            if (demand) throw new NativeRecordStorageRequired(demand);
            this.fail(
                node,
                "Dynamic object storage requires an owned reference.",
            );
        }
        const source = this.classStruct(type.name);
        const errorBase = this.authoredErrorBase(type.name);
        if (this.jsonBoxedStructs.has(type.name)) return errorBase;
        const stored = this.classStructLayout(type.name);
        if (source)
            for (const member of classInstanceProperties(source.declaration)) {
                const name =
                    ts.isObjectBindingPattern(member.name) ||
                    ts.isArrayBindingPattern(member.name)
                        ? undefined
                        : propertyKey(member.name);
                if (
                    name === undefined ||
                    !stored.some((field) => field.sourceName === name)
                )
                    this.fail(
                        node,
                        `Dynamic class storage requires a represented field '${name ?? member.name.getText()}'.`,
                    );
            }
        if (errorBase && this.ownsErrorName(type.name, node))
            this.ownErrorNames.add(type.name);
        this.jsonBoxedStructs.set(type.name, node);
        this.keyOrders.noteEnumeration(type.name, node);
        this.noteEnumeratedView(type.name, node);
        this.cppType(type);
        for (const field of this.viewedFields(
            type.name,
            this.structFields(type.name, node, "accessors"),
        )) {
            // The view lists a field among its own keys while it is one.
            this.ownPresence(type.name, field, "value", "->", node);
            if (
                this.jsonFieldValueCpp(type.name, field, "value", node) ===
                    undefined &&
                !this.holdsNativeHandle(field.type)
            )
                this.fail(
                    node,
                    `Dynamic object field '${field.sourceName}' has no retained value view for ${field.type.kind}.`,
                );
        }
        return errorBase;
    }

    /**
     * Whether an authored Error's instances own `name`, which a view lists
     * after their fields: JavaScript creates it there where a constructor
     * of a class the record holds assigns `this.name` as a statement of
     * its body, or a base's constructor does and no class below it declares
     * instance properties. Any other write of `name` to such records
     * refuses.
     */
    private ownsErrorName(name: string, node: ts.Node): boolean {
        const declaration = this.classStruct(name)!.declaration;
        const placed = new Set<ts.Node>();
        const misplaced = new Set<ts.Node>();
        for (const held of this.classHierarchy.hierarchyClasses(declaration)) {
            let fieldsBelow = false;
            for (const table of classChain(this.classHierarchy.table(held))) {
                for (const statement of table.constructorDeclaration?.body
                    ?.statements ?? [])
                    if (assignsThisName(statement))
                        (fieldsBelow ? misplaced : placed).add(statement);
                fieldsBelow ||= table.instanceProperties.length > 0;
            }
        }
        for (const statement of misplaced) placed.delete(statement);
        const instance = this.checker.getTypeAtLocation(
            declaration.name ?? node,
        );
        for (const [holder, writes] of programObservations(
            this.classHierarchy.program,
        ).writes)
            for (const write of writes)
                if (
                    write.property === "name" &&
                    holdsRecord(this.checker, holder, [instance]) &&
                    !ts.findAncestor(write.node, (ancestor) =>
                        placed.has(ancestor),
                    )
                )
                    this.fail(
                        write.node,
                        "An authored Error a dynamic value holds owns 'name' only where its class's constructor assigns it as a statement, after the fields of every class below it.",
                    );
        return placed.size > 0;
    }

    /** The Error base of a struct holding an authored Error class's instances. */
    private authoredErrorBase(name: string): string | undefined {
        const source = this.classStruct(name);
        return source
            ? classErrorBase(this.classHierarchy.table(source.declaration))
            : undefined;
    }

    /**
     * The fields a document view of a record lists and reads: its
     * properties, but an authored Error's own slots (`ERROR_CLASS_FIELDS`),
     * which the Error it is boxed as reads.
     */
    private viewedFields(
        name: string,
        fields: readonly DataStructField[],
    ): DataStructField[] {
        const error = this.authoredErrorBase(name) !== undefined;
        return fields.filter(
            (field) =>
                isPropertyField(field) &&
                !(
                    error &&
                    ERROR_CLASS_FIELDS.some(
                        (slot) => slot.sourceName === field.sourceName,
                    )
                ),
        );
    }

    private renderJsonObjectViews(used: ReadonlySet<string>): string[] {
        const names = [...this.jsonBoxedStructs.keys()].filter((name) =>
            used.has(name),
        );
        const lines = names.flatMap((name) => [
            `inline bbl::js::JsonValue json_value_property(const ${name}& value, std::string_view key);`,
            `inline bbl::js::Array<std::string> json_value_keys(const ${name}& value);`,
        ]);
        for (const name of names) {
            const fields = this.viewedFields(
                name,
                this.structsByName.get(name)!.fields,
            );
            const node = this.jsonBoxedStructs.get(name)!;
            const presences = fields.map((field) =>
                this.ownPresence(name, field, "value", "->", node),
            );
            // A view reads the instance it stands for.
            const view = this.viewedDocument(name, "value->", node);
            lines.push(
                `inline bbl::js::JsonValue json_value_property(const ${name}&${fields.length ? " value" : ""}, std::string_view${fields.length ? " key" : ""}) {`,
                ...(view
                    ? [
                          `    if (${view.viewCpp}) return ${view.documentCpp}.get(key);`,
                      ]
                    : []),
            );
            fields.forEach((field, index) => {
                const property = `value->${field.name}${field.accessor ? ".get()" : ""}`;
                const cpp = this.jsonFieldValueCpp(name, field, property, node);
                if (cpp === undefined) {
                    lines.push(
                        `    if (key == ${stringLiteral(field.sourceName)}) return bbl::js::native_handle_field_json(key, ${property});`,
                    );
                    return;
                }
                // An absent shared object, or a field the record's tags do
                // not make own, reads undefined, not its slot, and a nullable
                // field's empty storage refuses to guess.
                const presence = presences[index];
                const read =
                    presence &&
                    (field.type.kind === "struct" ||
                        this.presenceByTags(name, field) ||
                        presence.emptySlot === "ambiguous")
                        ? `${presence.ownCpp} ? ${cpp} : bbl::js::JsonValue{}`
                        : cpp;
                lines.push(
                    `    if (key == ${stringLiteral(field.sourceName)}) return ${read};`,
                );
            });
            lines.push("    return {};", "}");
            // An authored Error's own `name` is created after its fields.
            const keys = [
                ...fields.map((field) => field.sourceName),
                ...(this.ownErrorNames.has(name) ? ["name"] : []),
            ];
            // A class lists its keys in the order its instances create them.
            const indices = fields.map((_, index) => index);
            const orders = this.classKeyOrders(
                name,
                indices,
                (index) => fields[index]!.sourceName,
            );
            const pushes = (ordered: readonly number[]): string[] =>
                ordered.map((index) => {
                    const push = `keys.push_back(${stringLiteral(fields[index]!.sourceName)});`;
                    const presence = presences[index];
                    return presence ? `if (${presence.ownCpp}) ${push}` : push;
                });
            if (
                !orders &&
                !view &&
                presences.every((presence) => presence === undefined)
            )
                lines.push(
                    `inline bbl::js::Array<std::string> json_value_keys([[maybe_unused]] const ${name}& value) {`,
                    `    return {${keys.map(stringLiteral).join(", ")}};`,
                    "}",
                    "",
                );
            else
                lines.push(
                    `inline bbl::js::Array<std::string> json_value_keys(const ${name}& value) {`,
                    ...(view
                        ? [
                              `    if (${view.viewCpp}) return ${view.documentCpp}.own_keys();`,
                          ]
                        : []),
                    "    bbl::js::Array<std::string> keys;",
                    ...(orders
                        ? this.classTagBranches(
                              "value->",
                              orders.map((ordered) =>
                                  pushes(ordered).map((line) => `    ${line}`),
                              ),
                          )
                        : pushes(indices)
                    ).map((line) => `    ${line}`),
                    ...keys
                        .slice(fields.length)
                        .map(
                            (key) =>
                                `    keys.push_back(${stringLiteral(key)});`,
                        ),
                    "    return keys;",
                    "}",
                    "",
                );
        }
        return lines;
    }

    /**
     * The `json_write` overloads for the reached records, emitted beside the
     * structs themselves so ADL finds them from the generic writer. The
     * declarations come first, so a record that names another one -- in
     * either order -- resolves.
     */
    private renderJsonCodecs(used: ReadonlySet<string>): string[] {
        const names = [...this.jsonSerializedStructs.keys()].filter((name) =>
            used.has(name),
        );
        // A closed Record's writer is emitted where every record it holds is.
        const structsOf = (type: DataType): string[] =>
            type.kind === "struct"
                ? [type.name]
                : type.kind === "optional"
                  ? structsOf(type.inner)
                  : type.kind === "vector" ||
                      type.kind === "span" ||
                      type.kind === "enummap"
                    ? structsOf(type.element)
                    : type.kind === "union"
                      ? type.members.flatMap(structsOf)
                      : type.kind === "map"
                        ? structsOf(type.value)
                        : [];
        const maps = [...this.jsonEnumMaps.values()].filter(({ type }) =>
            structsOf(type).every((name) => names.includes(name)),
        );
        if (names.length === 0 && maps.length === 0) {
            return [];
        }
        const structName = (name: string): string =>
            `${name}${this.isReferenceStruct(name) ? "Data" : ""}`;
        const lines: string[] = names.map(
            (name) =>
                `inline void json_write(bbl::js::JsonWriter& writer, const ${structName(name)}& value);`,
        );
        for (const { name, type } of maps)
            lines.push(
                `inline void ${name}(bbl::js::JsonWriter& writer, const ${this.cppType(type)}& value);`,
            );
        lines.push("");
        for (const { name, type } of maps) {
            const created = this.enumMapKeyOrders.get(type.enumName);
            if (created)
                this.fail(
                    created,
                    "JSON.stringify writes a closed Record's keys in its union's order; this record creates them in another order.",
                );
            lines.push(
                `inline void ${name}(bbl::js::JsonWriter& writer, const ${this.cppType(type)}& value) {`,
                "    writer.begin_object();",
            );
            this.enumMembers(type.enumName).forEach((member, slot) => {
                const key = stringLiteral(member);
                const element = type.element;
                if (element.kind === "optional" && element.undefinedOnly)
                    lines.push(
                        `    if (${optionalPresentCpp(`value[${slot}]`)}) {`,
                        `        writer.key(${key});`,
                        `        ${this.jsonWriteCpp(element.inner, `*value[${slot}]`)}`,
                        "    }",
                    );
                else
                    lines.push(
                        `    writer.key(${key});`,
                        `    ${this.jsonWriteCpp(element, `value[${slot}]`)}`,
                    );
            });
            lines.push("    writer.end_object();", "}", "");
        }
        for (const name of names) {
            const definition = this.structsByName.get(name);
            // A view writes the instance it stands for.
            const view = this.viewedDocument(
                name,
                "value.",
                this.jsonSerializedStructs.get(name)!,
            );
            lines.push(
                `inline void json_write(bbl::js::JsonWriter& writer, const ${structName(name)}& value) {`,
                ...(view
                    ? [
                          `    if (${view.viewCpp}) {`,
                          `        ${this.jsonWriteCpp({ kind: "json" }, view.documentCpp)}`,
                          "        return;",
                          "    }",
                      ]
                    : []),
                "    writer.begin_object();",
            );
            const fields = definition?.fields ?? [];
            // JSON snapshots own keys before it reads any of their values.
            const snapshottedKeys = new Map(
                fields.flatMap((field, index) =>
                    !isSymbolPropertyKey(field.sourceName) &&
                    (slotHoldsOwnPresence(field) ||
                        (field.optionalProperty &&
                            !field.accessor &&
                            !isUndefinedDataType(field.type)))
                        ? [[field, `json_own_${index}`] as const]
                        : [],
                ),
            );
            for (const [field, key] of snapshottedKeys) {
                const own = slotHoldsOwnPresence(field)
                    ? `value.${field.name}.has_own()`
                    : (this.ownPresence(
                          name,
                          field,
                          "value",
                          ".",
                          this.jsonSerializedStructs.get(name)!,
                      )?.ownCpp ?? "true");
                lines.push(`    const bool ${key} = ${own};`);
            }
            const fieldLines = (field: DataStructField): string[] => {
                // JSON writes string-keyed properties only.
                if (isSymbolPropertyKey(field.sourceName)) return [];
                const keySnapshot = snapshottedKeys.get(field);
                if (keySnapshot) {
                    const defined = this.definedFieldValueCpp(
                        name,
                        field,
                        "member",
                    );
                    const write = isUndefinedDataType(field.type)
                        ? ["        static_cast<void>(member);"]
                        : [
                              `        writer.key(${stringLiteral(field.sourceName)});`,
                              `        ${this.jsonWriteCpp(field.type, "member")}`,
                          ];
                    return [
                        `    if (${keySnapshot}) {`,
                        `        const auto member = value.${field.name}${field.accessor ? ".get()" : ""};`,
                        ...(defined === undefined
                            ? write
                            : [
                                  `        if (${defined}) {`,
                                  ...write.map((line) => `    ${line}`),
                                  "        }",
                              ]),
                        "    }",
                    ];
                }
                if (isUndefinedDataType(field.type))
                    return [
                        `    static_cast<void>(value.${field.name}${field.accessor ? ".get()" : ""});`,
                    ];
                const key = stringLiteral(field.sourceName);
                if (
                    field.optionalProperty &&
                    field.type.kind === "struct" &&
                    this.isReferenceStruct(field.type.name)
                ) {
                    const slot = `value.${field.name}`;
                    const present =
                        this.ownPresence(
                            name,
                            field,
                            "value",
                            ".",
                            this.jsonSerializedStructs.get(name)!,
                        )?.ownCpp ?? "true";
                    return [
                        `    if (${present}) {`,
                        `        writer.key(${key});`,
                        `        json_write(writer, ${slot});`,
                        "    }",
                    ];
                }
                // An `f?: T` property is JavaScript's `undefined` when it is not
                // set, and `JSON.stringify` drops such a member outright. An
                // `f: T | null` one is present, so its key is written with `null`.
                const omittable =
                    field.optionalProperty === true &&
                    field.type.kind === "optional" &&
                    !(
                        field.type.inner.kind === "struct" &&
                        this.isReferenceStruct(field.type.inner.name)
                    );
                // A member whose value is undefined is dropped too, so an own
                // `f: T | undefined` field writes its key only while it holds
                // a value; an `f: T | null` one writes null.
                const definedCpp = omittable
                    ? undefined
                    : this.definedFieldValueCpp(name, field, "member");
                const written = omittable
                    ? [
                          `    if (${optionalPresentCpp(`value.${field.name}`)}) {`,
                          `        writer.key(${key});`,
                          `        ${this.jsonWriteCpp(field.type.kind === "optional" ? field.type.inner : field.type, `*value.${field.name}`)}`,
                          "    }",
                      ]
                    : definedCpp !== undefined
                      ? [
                            "    {",
                            `        const auto& member = value.${field.name}${field.accessor ? ".get()" : ""};`,
                            `        if (${definedCpp}) {`,
                            `            writer.key(${key});`,
                            `            ${this.jsonWriteCpp(field.type, "member")}`,
                            "        }",
                            "    }",
                        ]
                      : [
                            `    writer.key(${key});`,
                            `    ${this.jsonWriteCpp(field.type, `value.${field.name}${field.accessor ? ".get()" : ""}`)}`,
                        ];
                // A field only some union arms or classes declare is
                // written for them.
                const tags =
                    definition &&
                    this.fieldTagsCpp(
                        definition,
                        field,
                        (member) => `value.${member}`,
                        "",
                    );
                return tags
                    ? [
                          `    if (${tags}) {`,
                          ...written.map((line) => `    ${line}`),
                          "    }",
                      ]
                    : written;
            };
            // A class writes its keys in the order its instances create them.
            const orders = this.classKeyOrders(
                name,
                fields,
                (field) => field.sourceName,
            );
            if (orders)
                lines.push(
                    ...this.classTagBranches(
                        "value.",
                        orders.map((ordered) =>
                            ordered
                                .flatMap(fieldLines)
                                .map((line) => `    ${line}`),
                        ),
                    ).map((line) => `    ${line}`),
                );
            else for (const field of fields) lines.push(...fieldLines(field));
            lines.push("    writer.end_object();", "}", "");
        }
        return lines;
    }

    /**
     * The test that a non-`?` field's value `cpp` is not JavaScript's
     * undefined, which `JSON.stringify` omits; undefined when the field
     * never holds undefined. A field whose empty slot may be null or
     * undefined refuses.
     */
    private definedFieldValueCpp(
        structName: string,
        field: DataStructField,
        cpp: string,
    ): string | undefined {
        const present = this.slotPresentCpp(field.type, cpp);
        if (present === undefined) return undefined;
        // A document keeps undefined apart from null.
        if (field.type.kind === "json" || field.type.kind === "tagged")
            return present;
        if (field.optionalProperty && !field.accessorReceiver) {
            const presence = this.ownPropertyPresence(
                structName,
                field,
                this.presenceByTags(structName, field),
            );
            if (presence === "stored") return present;
            if (presence === "nullable")
                return `bbl::js::held_own_property(${cpp}, ${stringLiteral(field.sourceName)})`;
        }
        const absence =
            this.fieldPresences.get(`${structName}.${field.sourceName}`)
                ?.absence ??
            (field.accessorReceiver
                ? valueAbsence(
                      (field.declarations ?? []).map((declaration) =>
                          this.checker.getTypeAtLocation(declaration),
                      ),
                  )
                : undefined);
        if (absence === "either")
            this.fail(
                this.jsonSerializedStructs.get(structName)!,
                `JSON.stringify cannot tell whether an empty '${field.sourceName}' holds undefined (omitted) or null (written); its type admits both.`,
            );
        return absence === "undefined" ||
            (absence === undefined &&
                field.optionalProperty &&
                field.accessorReceiver)
            ? present
            : undefined;
    }

    /**
     * Renders the generated enum, struct, and table definitions in
     * dependency order inside `namespace bblscene`.
     */
    public renderPreamble(structuredClone = false): DataPreamble {
        this.boxViewedClasses();
        this.checkFieldPresenceReads();
        this.absentProperties.check();
        this.checkRecordKeyOrders();
        const used = this.reachableNamedTypes();
        if (
            used.structs.size === 0 &&
            used.enums.size === 0 &&
            this.tables.size === 0 &&
            this.tagTables.size === 0
        ) {
            return { standalone: "", shared: "", definitions: [] };
        }
        const lines: (string | (NativeDefinition & { declaration: string }))[] =
            ["namespace bblscene {", ""];
        for (const definition of this.enumsByKey.values()) {
            if (!used.enums.has(definition.name)) {
                continue;
            }
            lines.push(
                `enum class ${definition.name} {`,
                ...definition.members.map(
                    (member) =>
                        `    ${this.enumMemberIdentifier(definition, member)},`,
                ),
                "};",
                "",
            );
            if (
                structuredClone ||
                this.runtimeEnumParsers.has(definition.name)
            ) {
                lines.push(
                    `inline bbl::js::Nullable<${definition.name}> ${definition.name}_find_string(const std::string& value) {`,
                    ...definition.members.map(
                        (member) =>
                            `    if (value == ${JSON.stringify(member)}) return ${definition.name}::${this.enumMemberIdentifier(definition, member)};`,
                    ),
                    "    return {};",
                    "}",
                    `inline ${definition.name} ${definition.name}_from_string(const std::string& value) {`,
                    `    if (const auto found = ${definition.name}_find_string(value)) return *found;`,
                    `    throw std::runtime_error("Invalid ${definition.name} value: " + value);`,
                    "}",
                    "",
                );
            }
            if (
                structuredClone ||
                this.runtimeEnumSerializers.has(definition.name)
            ) {
                lines.push(
                    `inline std::string ${definition.name}_to_string(${definition.name} value) {`,
                    ...definition.members.map(
                        (member) =>
                            `    if (value == ${definition.name}::${this.enumMemberIdentifier(definition, member)}) return ${JSON.stringify(member)};`,
                    ),
                    `    throw std::runtime_error("Invalid ${definition.name} enum value.");`,
                    "}",
                    "",
                );
            }
            if (this.jsonBoxedEnums.has(definition.name)) {
                lines.push(
                    `inline bbl::js::JsonValue json_value(${definition.name} value) { return bbl::js::json_value(${definition.name}_to_string(value)); }`,
                    "",
                );
            }
            if (this.jsonSerializedEnums.has(definition.name)) {
                lines.push(
                    `inline void json_write(bbl::js::JsonWriter& writer, ${definition.name} value) { bbl::js::json_write(writer, ${definition.name}_to_string(value)); }`,
                    "",
                );
            }
            if (structuredClone) {
                lines.push(
                    `inline std::string clone_enum_value(${definition.name} value) { return ${definition.name}_to_string(value); }`,
                    `inline void clone_enum_value(${definition.name}& value, const std::string& text) { value = ${definition.name}_from_string(text); }`,
                    "",
                );
            }
        }
        const emitted = new EmissionSet<string>();
        const structs = [...this.structsByName.values()].filter((definition) =>
            used.structs.has(definition.name),
        );
        for (const name of this.referenceStructNames) {
            if (!used.structs.has(name)) {
                continue;
            }
            lines.push(
                `struct ${name}Data;`,
                `using ${name} = bbl::js::Ref<${name}Data>;`,
                "",
            );
        }
        const fieldTypes = (name: string): DataType[] =>
            this.structFieldTypes(name);
        const traceConditions = recordTraceConditions(
            this.structsByName.keys(),
            fieldTypes,
        );
        const emitStruct = (definition: DataStructDefinition): void => {
            if (emitted.has(definition.name)) {
                return;
            }
            emitted.add(definition.name);
            for (const field of [
                ...definition.fields,
                ...(definition.call ? [{ type: definition.call }] : []),
            ]) {
                for (const dependency of this.structDependencies(field.type)) {
                    const nested = structs.find(
                        (candidate) => candidate.name === dependency,
                    );
                    if (nested) {
                        emitStruct(nested);
                    }
                }
            }
            const cloneFields: DataStructField[] = [];
            const cloneCompleted = new Set<DataStructField>();
            const clonePending = new Set<DataStructField>();
            const visitCloneField = (field: DataStructField): void => {
                if (cloneCompleted.has(field)) return;
                if (clonePending.has(field))
                    throw new Error(
                        "Cyclic union field presence is not supported by structured clone.",
                    );
                clonePending.add(field);
                for (const condition of field.presentForTags?.flat() ?? [])
                    visitCloneField(
                        definition.fields.find(
                            (candidate) =>
                                candidate.sourceName === condition.discriminant,
                        )!,
                    );
                cloneFields.push(field);
                cloneCompleted.add(field);
                clonePending.delete(field);
            };
            if (structuredClone) definition.fields.forEach(visitCloneField);
            const traceCondition = traceConditions.get(definition.name)!;
            const traceFields = definition.fields.map((field) => ({
                field,
                condition: field.accessor
                    ? true
                    : tracedEdgeCondition(field.type, (name) =>
                          traceConditions.get(name)!,
                      ),
            }));
            lines.push(
                `struct ${definition.name}${this.isReferenceStruct(definition.name) ? "Data" : ""} {`,
                // Scalar members are value-initialized, so a record built
                // field by field never exposes an indeterminate value. Class
                // members keep their own construction: some (a platform
                // event view) have no default constructor to name.
                ...definition.fields.map(
                    (field) =>
                        `    ${this.structFieldCppType(field)} ${field.name}${
                            !field.accessor &&
                            (field.type.kind === "number" ||
                                field.type.kind === "boolean" ||
                                field.type.kind === "enum" ||
                                field.type.kind === "numberindex")
                                ? "{}"
                                : ""
                        };`,
                ),
                ...(definition.classTag
                    ? [`    int ${classTagMember}{};`]
                    : []),
                ...(this.instanceViewStructs.has(definition.name)
                    ? [`    bbl::js::ViewedObject ${viewedMember}{};`]
                    : []),
                ...(definition.call
                    ? [`    ${this.cppType(definition.call)} ${callMember};`]
                    : []),
                ...this.renderKeyedSlot(definition),
                ...(definition.fields.some((field) => field.accessorReceiver)
                    ? [
                          `    void bind_accessors(const ${definition.name}& receiver) {`,
                          ...definition.fields
                              .filter((field) => field.accessorReceiver)
                              .map(
                                  (field) =>
                                      `        ${field.name}.bind_receiver(receiver);`,
                              ),
                          "    }",
                      ]
                    : []),
                // Only a record that can own a traced edge joins cycle
                // collection, and it visits only the fields that can.
                ...(traceCondition === false
                    ? []
                    : [
                          ...(typeof traceCondition === "string"
                              ? [
                                    `    template <typename = void> requires (${traceCondition})`,
                                ]
                              : []),
                          `    friend void gc_trace_edges(const ${definition.name}${this.isReferenceStruct(definition.name) ? "Data" : ""}& record, const bbl::js::TraceVisitor& visitor) {`,
                          ...traceFields
                              .filter((entry) => entry.condition !== false)
                              .map(
                                  ({ field, condition }) =>
                                      `        ${typeof condition === "string" ? `if constexpr (${condition}) ` : ""}visitor(record.${field.name});`,
                              ),
                          ...(definition.call
                              ? [`        visitor(record.${callMember});`]
                              : []),
                          ...(this.instanceViewStructs.has(definition.name)
                              ? [`        visitor(record.${viewedMember});`]
                              : []),
                          "    }",
                      ]),
                ...(structuredClone
                    ? [
                          "",
                          // A record without fields clones none: its
                          // parameters stay unnamed.
                          ...["const ", ""].flatMap((qualifier) => [
                              `    template <typename Visitor> friend void clone_fields(${qualifier}${definition.name}${this.isReferenceStruct(definition.name) ? "Data" : ""}&${cloneFields.length ? " record" : ""}, Visitor&&${cloneFields.length ? " visitor" : ""}) {`,
                              ...cloneFields.map((field) => {
                                  const condition = this.fieldTagsCpp(
                                      definition,
                                      field,
                                      (member) => `record.${member}`,
                                      "",
                                  );
                                  if (condition)
                                      return `        visitor.when(${stringLiteral(field.sourceName)}, record.${field.name}, ${condition});`;
                                  return `        visitor(${stringLiteral(field.sourceName)}, record.${field.name}${field.defaultWhenMissing ? ", true" : ""});`;
                              }),
                              "    }",
                          ]),
                      ]
                    : []),
                "};",
                "",
            );
        };
        for (const definition of structs) {
            emitStruct(definition);
        }
        const emitTable = (
            source: string,
            type: string,
            name: string,
            initializer: string,
            allocates: boolean,
        ): void => {
            lines.push(
                allocates
                    ? {
                          source,
                          declaration: `const ${type}& ${name}();`,
                          definition: `const ${type}& ${name}() {\n    static const ${type} value${initializer};\n    return value;\n}`,
                      }
                    : {
                          source,
                          declaration: `extern const ${type} ${name};`,
                          definition: `const ${type} ${name}${initializer};`,
                      },
                "",
            );
        };
        for (const [node, table] of this.tables) {
            emitTable(
                node.getSourceFile().fileName,
                this.tableCppType(table.dimensions),
                table.name,
                ` = ${table.values}`,
                true,
            );
        }
        for (const table of this.tagTables.values()) {
            emitTable(
                table.source,
                `std::array<${table.elementCppType}, ${table.elements.length}>`,
                table.name,
                `{${table.elements.join(", ")}}`,
                table.allocates,
            );
        }
        lines.push(...this.renderJsonCodecs(used.structs));
        lines.push(...this.renderJsonObjectViews(used.structs));
        lines.push("}  // namespace bblscene");
        return {
            standalone: lines
                .map((line) =>
                    typeof line === "string"
                        ? line
                        : `inline ${line.definition}`,
                )
                .join("\n"),
            shared: lines
                .map((line) =>
                    typeof line === "string" ? line : line.declaration,
                )
                .join("\n"),
            definitions: lines.flatMap((line) =>
                typeof line === "string"
                    ? []
                    : [{ source: line.source, definition: line.definition }],
            ),
        };
    }

    private reachableNamedTypes(): {
        structs: Set<string>;
        enums: Set<string>;
    } {
        const structs = new EmissionSet<string>();
        const enums = new EmissionSet<string>();
        // Every type a reached type holds, as the kind table lists them (a
        // promise's result, a map's entries, a callable's signature); only
        // the named types are collected.
        const visit = (dataType: DataType): void => {
            if (dataType.kind === "struct") {
                if (structs.has(dataType.name)) return;
                structs.add(dataType.name);
            } else if (dataType.kind === "enum") enums.add(dataType.name);
            else if (dataType.kind === "enummap") enums.add(dataType.enumName);
            else if (dataType.kind === "function" && dataType.generic)
                visit({ kind: "struct", name: dataType.generic });
            dataTypeChildren(
                dataType,
                (name) => this.structFieldTypes(name),
                true,
            ).forEach(visit);
        };
        for (const name of this.emittedNamedTypes) {
            const struct = this.structsByName.get(name);
            if (struct) {
                visit({ kind: "struct", name });
            } else {
                enums.add(name);
            }
        }
        for (const name of this.runtimeEnumParsers) {
            enums.add(name);
        }
        for (const name of this.runtimeEnumSerializers) {
            enums.add(name);
        }
        return { structs, enums };
    }

    /** The by-value structs a field's type holds, which are defined before it. */
    private structDependencies(dataType: DataType): string[] {
        if (dataType.kind === "struct")
            return this.isReferenceStruct(dataType.name) ? [] : [dataType.name];
        return dataTypeChildren(dataType, () => [], true).flatMap((child) =>
            this.structDependencies(child),
        );
    }
}

export { doubleLiteral };
