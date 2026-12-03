import type ts from "typescript";
import { cppIdentifierPattern, stringLiteral } from "../../cpp-literals.js";
import { writable } from "../emission-transaction.js";
import { isHandleKind } from "../data-types/handles.js";
import type { DataType, HandleKind } from "../data-types/model.js";
import {
    isUndefinedDataType,
    presentDataType,
} from "../data-types/operations.js";
import type { ValueBase, ValueFields, ValueKind } from "../types.js";
import type { ValuePayloads } from "./payloads.js";
import {
    generationPayloadFields,
    type GenerationPayloadKey,
} from "./payloads.js";
import { valueMetadataFields } from "./metadata.js";

type PayloadKey = {
    [K in keyof ValuePayloads]: keyof ValuePayloads[K];
}[keyof ValuePayloads];
type PayloadValue<K extends keyof ValuePayloads> = {
    [P in K]: ValueBase & { kind: P } & ValuePayloads[P] &
        Partial<Record<Exclude<PayloadKey, keyof ValuePayloads[P]>, never>>;
}[K];

/**
 * The value kind determines which compile-time payload it may carry. A value
 * is compiler state a declined probe must restore, so its fields are written
 * in place only through `writable()`.
 */
export type Value<K extends ValueKind = ValueKind> = Readonly<
    | PayloadValue<Extract<K, keyof ValuePayloads>>
    | (ValueBase & { kind: Exclude<K, keyof ValuePayloads> } & Partial<
              Record<PayloadKey, never>
          >)
>;

/**
 * The fields through which a value shares generation state with another:
 * the aggregates the scope-wide searches of a lowering match a binding by
 * (its holder, its collection facts, its callback's owner).
 */
export const sharedGenerationStateFields = [
    "tupleElements",
    "staticElements",
    "staticElementsOwner",
    "collectionCardinality",
    "callbackRecordOwner",
    "recordProperties",
] as const satisfies readonly (keyof ValueFields)[];

/** Stored data type, or the intrinsic scalar storage of an unannotated value. */
export function valueDataType(value: Value): DataType | undefined {
    return (
        value.dataType ??
        (value.kind === "number" ||
        value.kind === "boolean" ||
        value.kind === "string"
            ? { kind: value.kind }
            : undefined)
    );
}

const payloadFields = new Map<ValueKind, ReadonlySet<string>>(
    Object.entries({ ...valueMetadataFields, ...generationPayloadFields }).map(
        ([kind, fields]) => [kind as ValueKind, new Set<string>(fields)],
    ),
);
const allPayloadFields = new Set(
    [...payloadFields.values()].flatMap((fields) => [...fields]),
);

/** Reclassify transported metadata without carrying fields from another kind. */
export function valueForKind<K extends ValueKind>(
    kind: K,
    fields: ValueFields & Pick<Value, GenerationPayloadKey>,
): Value<K> {
    const allowed = payloadFields.get(kind);
    const metadata = Object.fromEntries(
        Object.entries(fields).filter(
            ([key]) =>
                key !== "kind" &&
                (!allPayloadFields.has(key) || allowed?.has(key)),
        ),
    );
    // The field registry validates this dynamic projection; cpp and kind are explicit.
    return { ...metadata, cpp: fields.cpp, kind } as Value<K>;
}

/** Restore transported facts after materializing a native data leaf. */
export function withNativeMetadata(
    value: Value,
    source: Value | undefined,
): Value {
    return valueForKind(value.kind, {
        ...nativeDataMetadata(source),
        ...value,
    });
}

/** Copy only scalar facts that the source value actually carries. */
export function scalarFacts(
    value: Value,
): Pick<Value, "staticString" | "staticNumber" | "staticBoolean"> {
    return {
        ...(value.staticString !== undefined
            ? { staticString: value.staticString }
            : {}),
        ...(value.staticNumber !== undefined
            ? { staticNumber: value.staticNumber }
            : {}),
        ...(value.staticBoolean !== undefined
            ? { staticBoolean: value.staticBoolean }
            : {}),
    };
}

/**
 * Whether a value is never `null` or `undefined`: one carrying that fact
 * (`neverNullish`), or a number, string or boolean generation knows.
 */
export function neverNullish(value: Value): boolean {
    return value.neverNullish === true || hasScalarFacts(value);
}

/**
 * Whether an argument binds a parameter as present: a value never nullish
 * (`neverNullish`), or a number, string or boolean whose storage has no
 * absent state, which converting it to the parameter keeps.
 */
export function bindsPresent(value: Value): boolean {
    const kind = value.kind === "data" ? value.dataType?.kind : value.kind;
    return (
        neverNullish(value) ||
        kind === "number" ||
        kind === "string" ||
        kind === "boolean"
    );
}

/** Whether a value carries a generation-known string, number or boolean. */
export function hasScalarFacts(value: Value): boolean {
    return (
        value.staticString !== undefined ||
        value.staticNumber !== undefined ||
        value.staticBoolean !== undefined
    );
}

/**
 * Whether generation knows all of a value: a scalar it knows, an absence,
 * or a compile-time record of such members.
 */
export function knownPlainData(value: Value, depth = 0): boolean {
    if (hasScalarFacts(value) || value.kind === "json-null") return true;
    return (
        depth < 4 &&
        value.kind === "record" &&
        value.recordProperties !== undefined &&
        Object.keys(value.recordMethods ?? {}).length === 0 &&
        Object.keys(value.recordGetters ?? {}).length === 0 &&
        Object.values(value.recordProperties).every((member) =>
            knownPlainData(member, depth + 1),
        )
    );
}

/** The shader variants a material may draw, when generation knows them. */
export function shaderVariantsOf(value: Value): readonly string[] | undefined {
    if (value.sceneShaderVariant !== undefined)
        return [value.sceneShaderVariant];
    return value.possibleSceneShaderVariants?.length
        ? value.possibleSceneShaderVariants
        : undefined;
}

/**
 * The variant facts of a material drawing one of `variants`: the one
 * variant it draws, or the variants it may draw.
 */
export function shaderVariantFacts(
    variants: readonly string[],
): Pick<
    Value,
    "shaderVariant" | "sceneShaderVariant" | "possibleSceneShaderVariants"
> {
    const distinct = [...new Set(variants)].sort();
    if (distinct.length === 1)
        return {
            shaderVariant: distinct[0]!,
            sceneShaderVariant: distinct[0]!,
        };
    return distinct.length > 1 ? { possibleSceneShaderVariants: distinct } : {};
}

/** `value` drawing one of `variants`, in place of the variants it carried. */
export function withShaderVariants(
    value: Value,
    variants: readonly string[],
): Value {
    const updated: Value = { ...value };
    delete writable(updated).shaderVariant;
    delete writable(updated).sceneShaderVariant;
    delete writable(updated).possibleSceneShaderVariants;
    Object.assign(writable(updated), shaderVariantFacts(variants));
    return updated;
}

/**
 * `undefined` as a value: the json-null kind spelling the empty native
 * optional. {@link absenceOf} reads which absence a json-null value is.
 */
export function undefinedValue(): Value<"json-null"> {
    return { kind: "json-null", cpp: "std::nullopt" };
}

/** `null` as a value: the json-null kind with no native spelling of its own. */
export function nullValue(): Value<"json-null"> {
    return { kind: "json-null", cpp: "" };
}

/**
 * A part of plain data the program holds where generation cannot read it:
 * an object (its `typeof`, truthiness and presence are an array's), whose
 * every read refuses with `refusal` ({@link unreadableRefusal}).
 */
export function unreadableValue(refusal: string): Value<"unreadable"> {
    return {
        kind: "unreadable",
        cpp: "",
        truthinessCpp: "true",
        unreadableRefusal: refusal,
    };
}

/** Why generation cannot read a value; undefined for a value it reads. */
export function unreadableRefusal(value: Value): string | undefined {
    return value.kind === "unreadable" ? value.unreadableRefusal : undefined;
}

/**
 * Whether a value holds a part generation cannot read: it has no native
 * storage, so it stays generation's (a compile-time aggregate, iterated and
 * passed inline) until a read of that part refuses.
 */
export function holdsUnreadable(value: Value): boolean {
    return heldUnreadableRefusal(value) !== undefined;
}

/**
 * Why generation cannot read all of a value: the refusal of the first
 * unreadable part ({@link unreadableRefusal}) its elements or members hold,
 * at any depth.
 */
export function heldUnreadableRefusal(
    value: Value,
    visited: Set<Value> = new Set(),
): string | undefined {
    if (visited.has(value)) return undefined;
    visited.add(value);
    const own = unreadableRefusal(value);
    if (own !== undefined) return own;
    for (const part of [
        ...(value.tupleElements ?? []),
        ...(value.staticElements ?? []),
        ...Object.values(value.recordProperties ?? {}),
    ]) {
        const held = heldUnreadableRefusal(part, visited);
        if (held !== undefined) return held;
    }
    return undefined;
}

/** The property key a value folds to: its static text, or its static number's. */
export function staticKeyOf(value: Value | undefined): string | undefined {
    return (
        value?.staticString ??
        (value?.staticNumber === undefined
            ? undefined
            : String(value.staticNumber))
    );
}

/** The boolean a value is known to be: its static fact, or a literal spelling. */
export function staticBooleanOf(value: Value): boolean | undefined {
    return value.staticBoolean ?? knownCondition(value.cpp);
}

/**
 * `spelling` with each whole occurrence of the C++ expression `from` read as
 * `to`: a fact spelled over a value's C++ (its presence, truthiness or
 * identity) carried to the binding that now holds the value. An occurrence
 * inside a longer name, or a member of that name, is not `from`.
 */
export function rebaseSpelling(
    spelling: string,
    from: string,
    to: string,
): string {
    if (from.length === 0) return spelling;
    const name = /[\w$]/;
    const opensName = name.test(from[0]!);
    const closesName = name.test(from.at(-1)!);
    let rebased = "";
    let index = 0;
    for (
        let at = spelling.indexOf(from);
        at >= 0;
        at = spelling.indexOf(from, index)
    ) {
        const before = spelling.slice(Math.max(0, at - 2), at);
        const after = spelling[at + from.length] ?? "";
        const whole =
            !(opensName && /(?:[\w$.]|->|::)$/.test(before)) &&
            !(closesName && name.test(after));
        rebased += spelling.slice(index, at) + (whole ? to : from);
        index = at + from.length;
    }
    return rebased + spelling.slice(index);
}

/**
 * The boolean a compiled condition is known to be: the `true` / `false`
 * spelling a condition, presence or truthiness lowering folds to.
 */
export function knownCondition(cpp: string | undefined): boolean | undefined {
    return cpp === "true" ? true : cpp === "false" ? false : undefined;
}

/**
 * Whether generation knows an optional member absent: its found test
 * (`optionalFoundCpp`) folds to false.
 */
export function knownAbsent(
    value: Pick<Value, "optionalFoundCpp"> | undefined,
): boolean {
    return knownCondition(value?.optionalFoundCpp) === false;
}

/** Which absence a json-null value is; undefined for any other value. */
export function absenceOf(value: Value): "undefined" | "null" | undefined {
    if (value.kind !== "json-null") return undefined;
    return value.cpp === "std::nullopt" ? "undefined" : "null";
}

/** A JsonValue holding an absence: `undefined` is the empty value, `null` JSON null. */
export function jsonAbsenceCpp(
    absence: "undefined" | "null",
    namespace = "bbl::js",
): string {
    return absence === "undefined"
        ? `${namespace}::JsonValue{}`
        : `${namespace}::JsonValue::null_value()`;
}

/** Which absence a value the caller knows is json-null is. */
export function absenceOfNull(value: Value): "undefined" | "null" {
    const absence = absenceOf(value);
    if (absence === undefined)
        throw new Error(`A ${value.kind} value is no absence.`);
    return absence;
}

/** Whether a record member's generation-known shape survives a copy of the record. */
export function keepsStaticMember(value: Value): boolean {
    return (
        !value.parameterBinding &&
        (value.kind === "json-null" ||
            knownAbsent(value) ||
            knownCondition(value.optionalFoundCpp) === true ||
            value.kind === "record" ||
            isHandleKind(value.kind) ||
            hasScalarFacts(value) ||
            value.staticElements !== undefined ||
            value.tupleElements !== undefined)
    );
}

/** Whether the emitted expression is the literal spelling of its known text. */
export function hasLiteralStringCpp(value: Value, cpp = value.cpp): boolean {
    return (
        value.staticString !== undefined &&
        (cpp.startsWith('"') || cpp.startsWith("std::string(")) &&
        cpp === stringLiteral(value.staticString)
    );
}

/** Whether a value's spelling reads storage that already exists. */
export function readsNativeStorage(value: Value): boolean {
    return (
        (value.nativeLvalue === true ||
            value.sharedStorageCpp !== undefined ||
            cppIdentifierPattern.test(value.cpp)) &&
        !hasLiteralStringCpp(value)
    );
}

/** A numeric tuple's `cpp` as the number array it is: its lanes' storage, one array. */
export function tupleNumberArrayCpp(cpp: string): string {
    return `bbl::js::Array<double>{(${cpp}).retained_storage()}`;
}

/** The initializer of a local that owns `value`: a snapshot of existing storage. */
export function snapshotReadCpp(value: Value): string {
    return readsNativeStorage(value)
        ? `bbl::js::snapshot_value(${value.cpp})`
        : value.cpp;
}

/**
 * Whether every own key of a compile-time record or a struct is known at
 * generation: no record member a conditional spread wrote, no struct
 * field whose storage or tags decide it, unless a record snapshot proved
 * the struct's keys.
 */
export function ownKeysKnown(
    context: {
        readonly dataTypes: {
            ownKeysDecided(structName: string, node: ts.Node): boolean;
        };
    },
    owner: Value,
    node: ts.Node,
): boolean {
    if (owner.kind === "record")
        return !Object.values(owner.recordProperties ?? {}).some(
            (member) => member.conditionalOwnKey,
        );
    return (
        owner.dataType?.kind !== "struct" ||
        owner.recordOwnKeys !== undefined ||
        context.dataTypes.ownKeysDecided(owner.dataType.name, node)
    );
}

/**
 * The own keys of a compile-time record or a struct where generation knows
 * every one (`ownKeysKnown`): its proven keys, a record's property keys, or
 * a struct's fields where the struct decides them. Undefined otherwise.
 */
export function knownOwnKeys(
    context: {
        readonly dataTypes: {
            ownKeysDecided(structName: string, node: ts.Node): boolean;
            structFields(
                structName: string,
                node: ts.Node,
                accessors: "accessors",
            ): readonly { readonly sourceName: string }[];
        };
    },
    owner: Value,
    node: ts.Node,
): readonly string[] | undefined {
    if (!ownKeysKnown(context, owner, node)) return undefined;
    if (owner.recordOwnKeys) return owner.recordOwnKeys;
    if (owner.kind === "record")
        return Object.keys(owner.recordProperties ?? {});
    return owner.dataType?.kind === "struct"
        ? context.dataTypes
              .structFields(owner.dataType.name, node, "accessors")
              .map((field) => field.sourceName)
        : undefined;
}

/** The backing value to store, before projecting a handle or other data leaf. */
export function representedStorage(
    value: Value,
): { cpp: string; type: DataType } | undefined {
    const type = value.dataType;
    if (!type) return undefined;
    const storage =
        type.kind === "handle" && type.ownedEngine
            ? value.resourceStorageCpp
            : value.cpp;
    return storage ? { cpp: value.ownedCpp ?? storage, type } : undefined;
}

/** The native test that an optional expression holds a value. */
export function optionalPresentCpp(cpp: string): string {
    return `${cpp}.has_value()`;
}

/** The native read of the value an optional expression holds. */
export function optionalValueCpp(cpp: string): string {
    return `(*${cpp})`;
}

/**
 * The presence flag a maybe-absent value carries BESIDE its storage: a
 * search's found bit, a guarded element read's in-range test, or the
 * owner presence an optional chain threads through its reads. The storage
 * then holds a safe default, so the flag, not the storage, says whether
 * the value is there. Undefined when absence lives in the storage itself
 * ({@link presenceCpp} reads that too) or cannot occur. Presence only.
 */
export function presenceFlagCpp(value: Value): string | undefined {
    return value.optionalFoundCpp;
}

/**
 * The `T | undefined` test for a handle: a slot nothing filled and a
 * search that matched nothing are one shape here, and both report it by
 * carrying `invalid_handle`. Spelled once, because a second spelling
 * composes differently under `??` and `!`.
 */
export function handleFoundCpp(cpp: string): string {
    return `(${cpp}.value != bbl::invalid_handle)`;
}

/**
 * Whether a nullable value is there, as a native test: its
 * {@link presenceFlagCpp}, else the engagement of its optional storage;
 * undefined for a value that cannot be absent. Presence only --
 * JavaScript truthiness of a present but falsy value is
 * `DataLowerer.truthinessCondition`'s.
 */
export function presenceCpp(value: Value): string | undefined {
    return (
        presenceFlagCpp(value) ??
        (value.dataType?.kind === "optional"
            ? optionalPresentCpp(value.cpp)
            : undefined)
    );
}

/** The element a retained Canvas2D context draws on: its `canvas`. */
export function contextCanvas(value: Value | undefined): Value | undefined {
    if (!value?.uiCanvasContext) return undefined;
    const { uiCanvasContext: _context, ...canvas } = value;
    return canvas;
}

/** A value that is no value: `null` or `undefined`. */
export function isAbsentValue(value: Value): boolean {
    return (
        value.kind === "json-null" ||
        value.dataType?.kind === "null" ||
        isUndefinedDataType(value.dataType)
    );
}

/**
 * Whether generation has proven a value present where its storage could
 * hold an absence (a parsed document's member): a case split's arm found it,
 * or the value is never nullish (`neverNullish`, `doc.v ?? 0.2`).
 */
export function valueProvenPresent(value: Value): boolean {
    return value.optionalFoundCpp === "true" || neverNullish(value);
}

/**
 * A value that cannot be absent: an element the host holds, whatever storage
 * it was kept in, or a value with no presence to test that is not `null`.
 */
export function isPresentValue(value: Value): boolean {
    return (
        value.uiHostId !== undefined ||
        (value.kind !== "json-null" && presenceCpp(value) === undefined)
    );
}

/**
 * The JavaScript truthiness a value states where it differs from its
 * presence: an object that is always truthy (`"true"`), or one whose
 * native spelling of "there" is not its presence flag. Undefined when the
 * value states none.
 */
export function statedTruthinessCpp(value: Value): string | undefined {
    return value.truthinessCpp;
}

/**
 * An OBJECT value's JavaScript truthiness: what it states, else its
 * presence flag, because a present object is truthy whatever it holds.
 * Undefined when the value states neither, which for an object that
 * cannot be absent means truthy. Never a primitive's truthiness: a
 * present `0`, `""` or `false` is falsy (`truthinessCondition`).
 */
export function objectTruthinessCpp(value: Value): string | undefined {
    return statedTruthinessCpp(value) ?? presenceFlagCpp(value);
}

/**
 * A copy of an object generation knows present is present: one whose
 * truthiness states "true", or one with no presence to test that is not
 * null. The copy's own presence flag and truthiness then say so.
 */
export function presentCopy(copy: Value, source: Value): Value {
    const truthy = objectTruthinessCpp(source);
    const present =
        truthy === undefined
            ? isPresentValue(source)
            : knownCondition(truthy) === true;
    return present && presenceFlagCpp(copy) !== undefined
        ? { ...copy, optionalFoundCpp: "true", truthinessCpp: "true" }
        : copy;
}

/** Native data views retain shared metadata, without generation-only payloads. */
export function nativeDataMetadata(value: Value | undefined): ValueFields {
    if (!value) return { cpp: "" };
    const {
        kind,
        abruptCompletion,
        coroutineResult,
        promiseResult,
        promiseType,
        textFont,
        csgSolid,
        csg2Solid,
        executedUrl,
        animationGroupMask,
        ...metadata
    } = value;
    return metadata;
}

/** The engine handle a value holds: its present handle storage, or its own handle kind. */
export function heldHandle(value: {
    readonly kind: string;
    readonly dataType?: DataType | undefined;
}): DataType<"handle"> | undefined {
    const stored = presentDataType(value.dataType);
    if (stored?.kind === "handle") return stored;
    return isHandleKind(value.kind)
        ? { kind: "handle", handle: value.kind }
        : undefined;
}

/** The engine object a value holds (`heldHandle`). */
export function heldHandleKind(value: {
    readonly kind: string;
    readonly dataType?: DataType | undefined;
}): HandleKind | undefined {
    return heldHandle(value)?.handle;
}

/** Whether a value holds a material: a material itself, or a material handle stored as data. */
export function holdsMaterial(value: {
    readonly kind: string;
    readonly dataType?: DataType | undefined;
}): boolean {
    return heldHandleKind(value) === "material";
}

/** Whether a material value is a PBR material's: a scene creation or a loaded asset's. */
export function isPbrMaterialValue(value: {
    readonly scenePbrMaterialIndex?: number | undefined;
    readonly assetPbrMaterial?: true | undefined;
}): boolean {
    return (
        value.scenePbrMaterialIndex !== undefined ||
        value.assetPbrMaterial === true
    );
}

/** `isPbrMaterial(material)` where generation knows the material's family; undefined where it does not. */
export function knownPbrMaterial(value: {
    readonly scenePbrMaterialIndex?: number | undefined;
    readonly assetPbrMaterial?: true | undefined;
    readonly standardMaterial?: unknown;
}): boolean | undefined {
    if (isPbrMaterialValue(value)) return true;
    return value.standardMaterial ? false : undefined;
}

/** Why `isPbrMaterial` of a material generation does not know the family of refuses. */
export const UNKNOWN_MATERIAL_FAMILY =
    "isPbrMaterial requires a material whose family is known at generation.";
