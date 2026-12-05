import ts from "typescript";
import { libraryName } from "./symbols.js";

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

/** Whether every value of a type is of one of `kinds`. */
export function holdsOnly(type: ts.Type, kinds: readonly ValueKind[]): boolean {
    return (
        (type.flags & ts.TypeFlags.Never) !== 0 ||
        unionMembers(type).every((member) =>
            kinds.includes(valueKindOf(member)),
        )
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
const SCALAR_KINDS: readonly ValueKind[] = [...PRIMITIVE_KINDS, "void"];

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

/**
 * The properties of a record type all of whose properties are optional
 * (TypeScript's weak type, no call, construct or index signature), which
 * takes only a value sharing one of them; undefined for another type.
 */
export function weakTypeProperties(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ts.Symbol[] | undefined {
    const objects = unionMembers(type).filter(
        (member) => (member.flags & ts.TypeFlags.Object) !== 0,
    );
    const properties = objects.flatMap((member) => member.getProperties());
    return properties.length > 0 &&
        properties.every(
            (property) => (property.flags & ts.SymbolFlags.Optional) !== 0,
        ) &&
        objects.every(
            (member) =>
                member.getCallSignatures().length === 0 &&
                member.getConstructSignatures().length === 0 &&
                checker.getIndexInfosOfType(member).length === 0,
        )
        ? properties
        : undefined;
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
 * The class whose instances a type describes: a class's instance type (a
 * generic one's instantiation, its `this`). Undefined for the constructor
 * (`typeof C`), which shares the class's symbol, and any other type.
 */
export function classInstanceDeclaration(
    type: ts.Type,
): ts.ClassLikeDeclaration | undefined {
    const declaration = type.symbol?.declarations?.find(ts.isClassLike);
    return declaration && type.getConstructSignatures().length === 0
        ? declaration
        : undefined;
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

/** Whether a type is declared by a library: a declaration file declares its symbol. */
function libraryDeclaredType(type: ts.Type): boolean {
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
function reachedTypes(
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
 * does not say what it holds (any, unknown, object, a type parameter).
 */
export function mayReachToJson(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const unsaid =
        ts.TypeFlags.Any |
        ts.TypeFlags.Unknown |
        ts.TypeFlags.NonPrimitive |
        ts.TypeFlags.TypeParameter;
    return reachedTypes(checker, type).some(
        (each) =>
            (each.flags & unsaid) !== 0 ||
            ((each.flags & ts.TypeFlags.Object) !== 0 &&
                each.getProperty("toJSON") !== undefined),
    );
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
 * The types of a signature's parameters at `location`, a final rest
 * parameter of a tuple type without a rest element (how TypeScript spells
 * a bound function) as its elements.
 */
function signatureParameterTypes(
    checker: ts.TypeChecker,
    signature: ts.Signature,
    location: ts.Node,
): readonly ts.Type[] {
    const types = signature.parameters.map((parameter) =>
        checker.getTypeOfSymbolAtLocation(parameter, location),
    );
    const last = signature.parameters.at(-1)?.valueDeclaration;
    const lanes =
        last && ts.isParameter(last) && last.dotDotDotToken
            ? boundedTupleElements(checker, types.at(-1)!)
            : undefined;
    return lanes
        ? [...types.slice(0, -1), ...lanes.map((lane) => lane.type)]
        : types;
}

/** The most parameters a callable expression's signatures declare, tuple rest lanes counted. */
export function callableParameterCount(
    checker: ts.TypeChecker,
    callable: ts.Expression,
): number {
    return Math.max(
        0,
        ...callSignatures(
            checker,
            checker.getTypeAtLocation(callable),
            "exact",
        ).map(
            (signature) =>
                signatureParameterTypes(checker, signature, callable).length,
        ),
    );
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
 * Whether `type` is an empty object type such as `{}`: anonymous, with no
 * properties, signatures or index signatures of its own.
 */
function isEmptyObjectType(checker: ts.TypeChecker, type: ts.Type): boolean {
    return (
        (type.flags & ts.TypeFlags.Object) !== 0 &&
        ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Anonymous) !==
            0 &&
        checker.getPropertiesOfType(type).length === 0 &&
        type.getCallSignatures().length === 0 &&
        type.getConstructSignatures().length === 0 &&
        checker.getIndexInfosOfType(type).length === 0
    );
}

/**
 * Whether a slot of this type holds any value but `null` and `undefined`:
 * the empty object type `{}`, which is also what TypeScript narrows
 * `unknown` to where a test rules an absent value out (`x !== null` leaves
 * `{} | undefined`).
 */
export function holdsAnyPresentValue(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const present = presentMembers(type);
    const only = present.length === 1 ? present[0]! : undefined;
    return (
        only !== undefined &&
        isEmptyObjectType(checker, only) &&
        // An empty object literal is a value, not a slot for any.
        !isObjectLiteralType(only)
    );
}

/** Whether `type` is an object literal's type (or a spread of them). */
export function isObjectLiteralType(type: ts.Type): boolean {
    return (
        (type.flags & ts.TypeFlags.Object) !== 0 &&
        ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.ObjectLiteral) !==
            0
    );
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

/** The texts a string literal type, or a union of them, admits; undefined for any other type. */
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
