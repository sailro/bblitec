import ts from "typescript";
import { typedArrayClassElementCpp } from "./data-types/typed-arrays.js";
import {
    declaredInDefaultLibrary,
    declaredInDomLibrary,
    libraryName,
} from "./symbols.js";

/**
 * What a value of one member of a type is at run time. `void` is its own
 * kind: a result its caller is not meant to read, whose run-time value only
 * a proven completion makes `undefined`. `unknown` covers `any`, `unknown`
 * and types only an instantiation decides.
 */
export type ValueKind =
    | "number"
    | "string"
    | "boolean"
    | "bigint"
    | "symbol"
    | "null"
    | "undefined"
    | "void"
    | "object"
    | "unknown";

const scalarKinds: readonly [ts.TypeFlags, ValueKind][] = [
    [ts.TypeFlags.NumberLike, "number"],
    [ts.TypeFlags.StringLike, "string"],
    [ts.TypeFlags.BooleanLike, "boolean"],
    [ts.TypeFlags.BigIntLike, "bigint"],
    [ts.TypeFlags.ESSymbolLike, "symbol"],
    [ts.TypeFlags.Null, "null"],
    [ts.TypeFlags.Undefined, "undefined"],
    [ts.TypeFlags.Void, "void"],
];

/** The kind of value one member of a type (not a union) holds. */
export function valueKindOf(member: ts.Type): ValueKind {
    for (const [flags, kind] of scalarKinds)
        if ((member.flags & flags) !== 0) return kind;
    if (member.isIntersection()) {
        // A branded primitive (`number & { brand }`) is its primitive.
        const kinds = member.types.map(valueKindOf);
        return (
            kinds.find((kind) => kind !== "object" && kind !== "unknown") ??
            (kinds.includes("unknown") ? "unknown" : "object")
        );
    }
    return (member.flags &
        (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) !==
        0
        ? "object"
        : "unknown";
}

/** The kinds of value a type's members hold; `never` holds none. */
export function valueKinds(type: ts.Type): ReadonlySet<ValueKind> {
    if ((type.flags & ts.TypeFlags.Never) !== 0) return new Set();
    return new Set(unionMembers(type).map(valueKindOf));
}

/**
 * Whether values of two types may be of one kind. `never`, the type of an
 * empty list's elements and of a value asserted so to pass anywhere, is of any.
 */
export function shareKind(one: ts.Type, other: ts.Type): boolean {
    const [left, right] = [valueKinds(one), valueKinds(other)];
    return (
        left.size === 0 ||
        right.size === 0 ||
        left.has("unknown") ||
        right.has("unknown") ||
        [...left].some((kind) => right.has(kind))
    );
}

/** Whether every value of a type is of one of `kinds`. */
export function holdsOnly(type: ts.Type, kinds: readonly ValueKind[]): boolean {
    return (
        (type.flags & ts.TypeFlags.Never) !== 0 ||
        unionMembers(type).every((member) =>
            kinds.includes(valueKindOf(member)),
        )
    );
}

/** Whether `name` is a measure of the Window (`innerWidth`), a number the host answers. */
export function isWindowMeasure(
    checker: ts.TypeChecker,
    name: string,
): boolean {
    const symbol = checker.resolveName(
        name,
        undefined,
        ts.SymbolFlags.Value,
        false,
    );
    return (
        symbol !== undefined &&
        declaredInDomLibrary(symbol) &&
        holdsOnly(checker.getTypeOfSymbol(symbol), ["number"])
    );
}

/** The primitive kinds: no code changes such a value in place. */
export const PRIMITIVE_KINDS: readonly ValueKind[] = [
    "number",
    "string",
    "boolean",
    "bigint",
    "symbol",
    "null",
    "undefined",
];

/** The kinds of value no callee shares: each copies into it. */
export const SCALAR_KINDS: readonly ValueKind[] = [...PRIMITIVE_KINDS, "void"];

/** Scalars copy into callees; composites and unresolved types may alias. */
export function typeCanCarryReference(type: ts.Type): boolean {
    return !holdsOnlyScalars(type);
}

/**
 * Whether every value of a type is a scalar: a type parameter holds its
 * constraint's values, and a `keyof` type property keys.
 */
function holdsOnlyScalars(type: ts.Type): boolean {
    if ((type.flags & ts.TypeFlags.Index) !== 0) return true;
    const parameter = type.isTypeParameter() ? type : undefined;
    if (parameter) {
        const constraint = parameter.getConstraint();
        return constraint !== undefined && holdsOnlyScalars(constraint);
    }
    return type.isUnion()
        ? type.types.every(holdsOnlyScalars)
        : holdsOnly(type, SCALAR_KINDS);
}

const ABSENT = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void;

/**
 * The absent flags one member contributes: its own, or those of the parts of
 * an intersection the checker distributed one of them into (`S & undefined`,
 * from narrowing `S | null` past a null check).
 */
function absentFlags(member: ts.Type): number {
    const own = member.flags & ABSENT;
    if (own !== 0 || !member.isIntersection()) return own;
    return member.types.reduce(
        (flags, part) => flags | (part.flags & ABSENT),
        0,
    );
}

/** A union's members, or the type itself. */
export function unionMembers(type: ts.Type): readonly ts.Type[] {
    return type.isUnion() ? type.types : [type];
}

/**
 * The members of a type that stand for a present value: a union's members
 * less `null`, `undefined`, `void` and the intersections that distribute one
 * of them; any other type is its own single member unless it is itself
 * absent. The one statement of the nullable-union member rule.
 */
export function presentMembers(type: ts.Type): readonly ts.Type[] {
    return unionMembers(type).filter((member) => absentFlags(member) === 0);
}

/**
 * The call signatures of a value of `type`. Its `null`, `undefined` and
 * `void` members say nothing about calling it: `present` reads the value's
 * signatures once present (an optional callback is callable after its
 * test); `exact` gives a nullable type none, for a site that calls, binds
 * or stores the value as it is. Several function members answer the
 * checker's merged signature.
 */
export function callSignatures(
    checker: ts.TypeChecker,
    type: ts.Type,
    absent: "present" | "exact",
): readonly ts.Signature[] {
    const members = presentMembers(type);
    if (absent === "exact" && members.length !== unionMembers(type).length)
        return [];
    return members.length === 1
        ? members[0]!.getCallSignatures()
        : checker.getNonNullableType(type).getCallSignatures();
}

/** Which JavaScript absent values a type admits: one of the two, or "either". */
type AbsentValueKind = "undefined" | "null" | "either";

/** The absent values `absent` admits; undefined when it admits neither. */
export function absentValueKind(
    absent: Pick<Nullability, "null" | "undefined">,
): AbsentValueKind | undefined {
    if (absent.null) return absent.undefined ? "either" : "null";
    return absent.undefined ? "undefined" : undefined;
}

/**
 * Whether a type, or a class or interface type it extends at any depth,
 * passes `test`. An intersection passes when one of its members does; a
 * union when `unions` says ("some" member, "every" member, or "none").
 * `through` keeps a type that fails it from lending its bases.
 */
export function inheritsFrom(
    type: ts.Type,
    test: (type: ts.Type) => boolean,
    options: {
        readonly unions?: "some" | "every" | "none";
        readonly through?: (type: ts.Type) => boolean;
    } = {},
): boolean {
    const seen = new Map<ts.Type, boolean>();
    const visit = (candidate: ts.Type): boolean => {
        const known = seen.get(candidate);
        if (known !== undefined) return known;
        seen.set(candidate, false);
        const result =
            test(candidate) ||
            (candidate.isIntersection() && candidate.types.some(visit)) ||
            (candidate.isUnion() &&
                (options.unions === "some"
                    ? candidate.types.some(visit)
                    : options.unions === "every" &&
                      candidate.types.every(visit))) ||
            ((options.through?.(candidate) ?? true) &&
                (candidate.getBaseTypes() ?? []).some(visit));
        seen.set(candidate, result);
        return result;
    };
    return visit(type);
}

/** Whether a type is a generic instantiation (`Map<K, V>`, `Array<T>`). */
export function isTypeReference(type: ts.Type): type is ts.TypeReference {
    return (
        (type.flags & ts.TypeFlags.Object) !== 0 &&
        ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0
    );
}

/** Whether a type, or each member of a union, is an array or a tuple, told by its symbol and flags alone. */
export function isArrayOrTupleType(type: ts.Type): boolean {
    const isArray = (each: ts.Type): boolean =>
        each.symbol?.name === "Array" ||
        each.symbol?.name === "ReadonlyArray" ||
        ((each.flags & ts.TypeFlags.Object) !== 0 &&
            ((each as ts.ObjectType).objectFlags & ts.ObjectFlags.Tuple) !== 0);
    return unionMembers(type).every(
        (member) =>
            isArray(member) ||
            (isTypeReference(member) && isArray(member.target)),
    );
}

/** Whether a type is declared by a library: a declaration file declares its symbol. */
export function libraryDeclaredType(type: ts.Type): boolean {
    return (type.getSymbol()?.declarations ?? []).some(
        (declaration) => declaration.getSourceFile().isDeclarationFile,
    );
}

/**
 * The types a value of `type` can lead to: its union and intersection
 * members and, through each, a generic instantiation's or an alias's type
 * arguments (an array's, a `Promise`'s, a `Record`'s), its index
 * signatures' value types and the member types of an object type the
 * program declares. A library type's members are not followed: it holds a
 * program's values only through its type arguments.
 */
export function reachedTypes(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ts.Type[] {
    const reached = new Set<ts.Type>();
    const visit = (candidate: ts.Type): void => {
        if (reached.has(candidate)) return;
        reached.add(candidate);
        if (candidate.isUnionOrIntersection()) {
            candidate.types.forEach(visit);
            return;
        }
        if ((candidate.flags & ts.TypeFlags.Object) === 0) return;
        if (isTypeReference(candidate))
            checker.getTypeArguments(candidate).forEach(visit);
        candidate.aliasTypeArguments?.forEach(visit);
        for (const info of checker.getIndexInfosOfType(candidate))
            visit(info.type);
        if (libraryDeclaredType(candidate)) return;
        for (const property of checker.getPropertiesOfType(candidate))
            visit(checker.getTypeOfSymbol(property));
    };
    visit(type);
    return [...reached];
}

/**
 * Whether `JSON.stringify` of a value of `type` may meet an object whose
 * `toJSON` it calls: a type it reaches (`reachedTypes`) declares one, or
 * does not say what it holds (any, unknown, object, one an instantiation
 * decides).
 */
export function mayReachToJson(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const unsaid =
        ts.TypeFlags.Any |
        ts.TypeFlags.Unknown |
        ts.TypeFlags.NonPrimitive |
        ts.TypeFlags.InstantiableNonPrimitive;
    return reachedTypes(checker, type).some(
        (each) =>
            (each.flags & unsaid) !== 0 ||
            ((each.flags & ts.TypeFlags.Object) !== 0 &&
                each.getProperty("toJSON") !== undefined),
    );
}

/**
 * Whether `JSON.stringify` of a value of `type` may answer undefined, which
 * its declared `string` result does not say: the value, or what its `toJSON`
 * gives in its place, may be undefined, a function or a symbol, or its type
 * does not say what it holds.
 */
export function mayStringifyNothing(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const given = unionMembers(type).flatMap((each) => {
        const own =
            (each.flags & ts.TypeFlags.Object) !== 0
                ? each.getProperty("toJSON")
                : undefined;
        const calls = own
            ? callSignatures(checker, checker.getTypeOfSymbol(own), "present")
            : [];
        return calls.length > 0
            ? calls.map((call) => call.getReturnType())
            : [each];
    });
    const nothing = (each: ts.Type): boolean =>
        each.isUnion()
            ? each.types.some(nothing)
            : (each.flags &
                  (ts.TypeFlags.Any |
                      ts.TypeFlags.Unknown |
                      ts.TypeFlags.Undefined |
                      ts.TypeFlags.Void |
                      ts.TypeFlags.ESSymbolLike |
                      ts.TypeFlags.NonPrimitive |
                      ts.TypeFlags.Instantiable)) !==
                  0 || each.getCallSignatures().length > 0;
    return given.some(nothing);
}

/**
 * The element type of an array-like type, or undefined for another type.
 */
export function arrayElementType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    return checker.getIndexTypeOfType(
        checker.getNonNullableType(type),
        ts.IndexKind.Number,
    );
}

/** Whether a type says nothing of its values: `unknown`, `any`, `object`, `{}`. */
export function tellsNothing(checker: ts.TypeChecker, type: ts.Type): boolean {
    return (
        (type.flags &
            (ts.TypeFlags.Any |
                ts.TypeFlags.Unknown |
                ts.TypeFlags.NonPrimitive)) !==
            0 ||
        checker.isTypeAssignableTo(checker.getUnknownType(), type) ||
        ((type.flags & ts.TypeFlags.Object) !== 0 &&
            checker.getPropertiesOfType(type).length === 0 &&
            checker.getSignaturesOfType(type, ts.SignatureKind.Call).length ===
                0 &&
            checker.getIndexInfosOfType(type).length === 0)
    );
}

/** Whether a value of a type may be a function. */
export function mayBeFunction(type: ts.Type): boolean {
    return unionMembers(type).some(
        (member) =>
            member.getCallSignatures().length > 0 ||
            valueKindOf(member) === "unknown",
    );
}

/**
 * The names of the properties a type says its objects have, where it says
 * every one: none of its members but null and undefined tells nothing of its
 * objects, is a list or a function, or is indexed. Undefined for another.
 */
export function closedPropertyNames(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly string[] | undefined {
    const members = unionMembers(checker.getNonNullableType(type));
    const closed = members.every(
        (member) =>
            (member.flags &
                (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !==
                0 &&
            !checker.isArrayLikeType(member) &&
            (checker.getPropertiesOfType(member).length > 0 ||
                // The `{}` an expression makes, beside what others give.
                member
                    .getSymbol()
                    ?.declarations?.every(ts.isObjectLiteralExpression) ===
                    true) &&
            checker.getSignaturesOfType(member, ts.SignatureKind.Call)
                .length === 0 &&
            checker.getIndexInfosOfType(member).length === 0,
    );
    const names = new Set(
        members.flatMap((member) =>
            checker.getPropertiesOfType(member).map(({ name }) => name),
        ),
    );
    return closed && names.size > 0 ? [...names] : undefined;
}

/**
 * Whether a type leaves open what objects it has: it tells nothing of them,
 * or is a record or a list of such (`Record<string, unknown>`, `any[][]`).
 */
export function isOpenType(checker: ts.TypeChecker, type: ts.Type): boolean {
    const seen = new Set<ts.Type>();
    const open = (held: ts.Type | undefined): boolean => {
        if (!held || seen.has(held)) return false;
        seen.add(held);
        return (
            tellsNothing(checker, held) ||
            open(checker.getIndexTypeOfType(held, ts.IndexKind.String)) ||
            open(checker.getIndexTypeOfType(held, ts.IndexKind.Number))
        );
    };
    return open(type);
}

/**
 * Whether a type names objects of the program by more than `of`, a type it is
 * given as, does: every property of `of`, and others; or lists of such.
 */
export function saysMore(
    checker: ts.TypeChecker,
    type: ts.Type,
    of: ts.Type,
): boolean {
    const own = checker.getNonNullableType(type);
    const asked = checker.getNonNullableType(of);
    if (own === asked) return false;
    if (checker.isArrayType(own) && checker.isArrayType(asked)) {
        const [element] = checker.getTypeArguments(own as ts.TypeReference);
        const [named] = checker.getTypeArguments(asked as ts.TypeReference);
        return !!element && !!named && saysMore(checker, element, named);
    }
    const isStruct = (each: ts.Type): boolean =>
        (each.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !==
            0 &&
        !checker.isArrayLikeType(each) &&
        !declaredInDefaultLibrary(each.getSymbol()) &&
        checker.getSignaturesOfType(each, ts.SignatureKind.Call).length === 0 &&
        checker.getIndexInfosOfType(each).length === 0;
    if (!isStruct(own) || !isStruct(asked)) return false;
    const names = checker.getPropertiesOfType(asked);
    return (
        names.length > 0 &&
        checker.getPropertiesOfType(own).length > names.length
    );
}

/** A kind of list a type names: an array, or one class of typed arrays; undefined for another type. */
function listKind(checker: ts.TypeChecker, type: ts.Type): string | undefined {
    if (checker.isArrayType(type) || checker.isTupleType(type)) return "Array";
    const name = type.getSymbol()?.getName();
    return name !== undefined && typedArrayClassElementCpp(name) !== undefined
        ? name
        : undefined;
}

/** Whether a type is one kind of list alone. */
export const isOneList = (checker: ts.TypeChecker, type: ts.Type): boolean =>
    listKind(checker, type) !== undefined;

/**
 * Whether a type leaves open what kind of list it takes: anything numbers
 * index (`ArrayLike<number>`, `{ [index: number]: number }`), or lists of
 * several kinds (`Float32Array | number[]`).
 */
export function takesAnyList(checker: ts.TypeChecker, type: ts.Type): boolean {
    const members = type.isUnion() ? type.types : [type];
    const kinds = new Set<string>();
    for (const member of members) {
        const kind = listKind(checker, member);
        const indexes = checker.getIndexInfosOfType(member);
        if (kind !== undefined) kinds.add(kind);
        else if (
            indexes.length === 1 &&
            (indexes[0]!.keyType.flags & ts.TypeFlags.Number) !== 0 &&
            checker
                .getPropertiesOfType(member)
                .every((property) => property.getName() === "length")
        )
            return true;
        else return false;
    }
    return kinds.size > 1;
}

/** A tuple type's elements: each one's type and its required/optional/rest/variadic flags. */
function tupleElements(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly { type: ts.Type; flags: ts.ElementFlags }[] | undefined {
    if (!checker.isTupleType(type)) return undefined;
    const flags = ((type as ts.TypeReference).target as ts.TupleType)
        .elementFlags;
    const types = checker.getTypeArguments(type as ts.TypeReference);
    return flags.map((flag, index) => ({ type: types[index]!, flags: flag }));
}

/** The elements of a tuple type with no rest or variadic element. */
export function boundedTupleElements(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly { type: ts.Type; flags: ts.ElementFlags }[] | undefined {
    const elements = tupleElements(checker, type);
    return elements?.every(
        ({ flags }) =>
            (flags & (ts.ElementFlags.Rest | ts.ElementFlags.Variadic)) === 0,
    )
        ? elements
        : undefined;
}

/** The element types of a tuple type whose elements are all required. */
export function fixedTupleElements(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ts.Type[] | undefined {
    const elements = tupleElements(checker, type);
    return elements?.every(
        (element) => (element.flags & ts.ElementFlags.Required) !== 0,
    )
        ? elements.map((element) => element.type)
        : undefined;
}

/**
 * The values a spread of a value of `type` gives one by one: each element of a
 * tuple type with no rest or variadic one, an optional one's undefined where
 * the tuple ends before it. Undefined where the type does not say how many.
 */
export function spreadLanes(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly { type: ts.Type; optional: boolean }[] | undefined {
    const elements = boundedTupleElements(checker, type);
    return elements?.length
        ? elements.map((element) => ({
              type: element.type,
              optional: (element.flags & ts.ElementFlags.Optional) !== 0,
          }))
        : undefined;
}

export interface ArrayShape {
    readonly element: ts.Type;
    readonly mutable: boolean;
    readonly tuple: boolean;
}

/**
 * The shape of a library array (`T[]`, `Array<T>`, `ReadonlyArray<T>`) or a
 * tuple; undefined for any other type, a union included.
 */
export function arrayShape(
    checker: ts.TypeChecker,
    type: ts.Type,
): ArrayShape | undefined {
    if (checker.isTupleType(type)) {
        const element = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
        return (
            element && {
                element,
                mutable: !(type as ts.TupleTypeReference).target.readonly,
                tuple: true,
            }
        );
    }
    if (!checker.isArrayType(type)) return undefined;
    const [element] = checker.getTypeArguments(type as ts.TypeReference);
    return (
        element && {
            element,
            mutable: libraryName(type) === "Array",
            tuple: false,
        }
    );
}

/** Which absent values a type admits. */
export interface Nullability {
    /** A member is `null`. */
    readonly null: boolean;
    /** A member is `undefined` or `void`, which reads as undefined. */
    readonly undefined: boolean;
    /** A member is `void` itself, a result the caller is not meant to read. */
    readonly void: boolean;
}

/**
 * Whether a type is `void` itself: a result its caller is not meant to read,
 * which has no storage (`undefined` has; a `void | T` union is not `void`).
 */
export function isVoid(type: ts.Type): boolean {
    return (type.flags & ts.TypeFlags.Void) !== 0;
}

/**
 * Whether every member of a type is `undefined` or `void`: a value of it is
 * `undefined`, and a call returning it completes without a value.
 */
export function undefinedOnly(type: ts.Type): boolean {
    return unionMembers(type).every((member) => {
        const flags = absentFlags(member);
        return (
            (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0 &&
            (flags & ts.TypeFlags.Null) === 0
        );
    });
}

/** See {@link Nullability}; members are those of {@link presentMembers}. */
export function nullability(type: ts.Type): Nullability {
    const flags = unionMembers(type).reduce(
        (all, member) => all | absentFlags(member),
        0,
    );
    return {
        null: (flags & ts.TypeFlags.Null) !== 0,
        undefined: (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0,
        void: (flags & ts.TypeFlags.Void) !== 0,
    };
}

/** The absent values a value may be. */
export type Absent = "none" | "null" | "undefined" | "both";

/** Whether a type says nothing of what it holds. */
export const untyped = (type: ts.Type): boolean =>
    (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;

/**
 * The absent values a type admits: both for one that says nothing of what it
 * holds, those of its constraint for a type parameter (`X extends Host |
 * undefined`).
 */
export function absentOf(type: ts.Type): Absent {
    if (untyped(type)) return "both";
    const constraint = type.isTypeParameter()
        ? type.getConstraint()
        : undefined;
    if (constraint && !untyped(constraint)) return absentOf(constraint);
    const { null: hasNull, undefined: hasUndefined } = nullability(type);
    return hasNull && hasUndefined
        ? "both"
        : hasNull
          ? "null"
          : hasUndefined
            ? "undefined"
            : "none";
}

/** An object type, or an intersection of them (`{ committed: true } & Moved`), which is one object. */
function objectLikeType(type: ts.Type): boolean {
    return (
        (type.flags & ts.TypeFlags.Object) !== 0 ||
        (type.isIntersection() && type.types.every(objectLikeType))
    );
}

/** Whether a slot of this type holds a record: an object neither array-like nor callable or constructible. */
export function recordObjectType(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    return (
        objectLikeType(type) &&
        !checker.isArrayLikeType(type) &&
        type.getCallSignatures().length === 0 &&
        type.getConstructSignatures().length === 0
    );
}

/** The strings of a string literal type or union of them; undefined for any other type. */
export function stringLiteralValues(
    type: ts.Type,
): ReadonlySet<string> | undefined {
    const values = new Set<string>();
    for (const member of unionMembers(type)) {
        if (!member.isStringLiteral()) return undefined;
        values.add(member.value);
    }
    return values;
}

/**
 * The values of a type of a few scalars: a boolean's two, or the strings of
 * a literal union; undefined for any other type.
 */
export function finiteScalarValues(
    type: ts.Type,
): readonly (boolean | string)[] | undefined {
    if (holdsOnly(type, ["boolean"])) return [true, false];
    const strings = stringLiteralValues(type);
    return strings && strings.size > 0 ? [...strings] : undefined;
}

/** Whether a value of `type` may be `undefined`: it names it, or it is `unknown` or `any`. */
export function admitsUndefined(type: ts.Type): boolean {
    return (
        nullability(type).undefined ||
        (type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0
    );
}

/** Whether a type admits `null`, `undefined` or `void`. */
export function isNullable(type: ts.Type): boolean {
    const absent = nullability(type);
    return absent.null || absent.undefined;
}
