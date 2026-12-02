import ts from "typescript";
import { declaredSymbol, libraryName, calledDeclaration } from "./symbols.js";
import {
    nonNullOperand,
    outermostWrapper,
    truthinessSelection,
    unwrapExpression,
    valueConsumer,
    wrappedParent,
    objectLiteralMembers,
    optionalChainReceivers,
} from "./syntax.js";
import { presenceFlagCpp, type Value } from "./values/model.js";

/** Includes auto-typed JavaScript bindings whose checker type is `any`. */
export function isAnyTyped(type: ts.Type): boolean {
    return (type.flags & ts.TypeFlags.Any) !== 0;
}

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

/**
 * The operands a string `+` joins, left to right, or undefined when `node`
 * is no `+` whose type is a string. Every nested `+` whose own type is a
 * string joins the same concatenation; a nested numeric `+` -- `1 + 2 + "x"`
 * -- stays one operand, because its sum is what JavaScript spells.
 */
export function stringPlusOperands(
    checker: ts.TypeChecker,
    node: ts.Expression,
    unwrap: (expression: ts.Expression) => ts.Expression,
): ts.Expression[] | undefined {
    const joins = (expression: ts.Expression): boolean => {
        const unwrapped = unwrap(expression);
        return (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken &&
            valueKindOf(checker.getTypeAtLocation(unwrapped)) === "string"
        );
    };
    if (!joins(node)) return undefined;
    const operands: ts.Expression[] = [];
    const collect = (expression: ts.Expression): void => {
        const unwrapped = unwrap(expression);
        if (joins(unwrapped) && ts.isBinaryExpression(unwrapped)) {
            collect(unwrapped.left);
            collect(unwrapped.right);
        } else operands.push(expression);
    };
    collect(node);
    return operands;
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

/**
 * Whether a value of `type` may be `data`, plain data a generation run
 * holds: a primitive of a kind a member of the type is; an object where a
 * member is no primitive and each element, or each member it declares (by
 * name or index signature), may hold what the data holds there. An open
 * type admits any.
 */
export function typeAdmitsData(
    checker: ts.TypeChecker,
    type: ts.Type,
    data: unknown,
): boolean {
    const kind = data === null ? "null" : typeof data;
    return unionMembers(type).some((member) => {
        const memberKind = valueKindOf(member);
        if (memberKind === "unknown") return true;
        if (typeof data !== "object" || data === null)
            return memberKind === kind;
        if (PRIMITIVE_KINDS.includes(memberKind)) return false;
        if (Array.isArray(data)) {
            const element = arrayElementType(checker, member);
            return (
                element === undefined ||
                data.every((item: unknown) =>
                    typeAdmitsData(checker, element, item),
                )
            );
        }
        return Object.entries(data).every(([key, value]) => {
            const property = member.getProperty(key);
            const declared = property
                ? checker.getTypeOfSymbol(property)
                : stringIndexType(checker, member);
            return (
                declared === undefined ||
                typeAdmitsData(checker, declared, value)
            );
        });
    });
}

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

/**
 * The name a record type is declared under: its alias's, or its own
 * symbol's. Undefined for the anonymous type of a type literal or of an
 * object literal.
 */
export function declaredRecordName(type: ts.Type): string | undefined {
    return (
        type.aliasSymbol?.name ??
        (type.symbol &&
        type.symbol.name !== "__type" &&
        type.symbol.name !== "__object"
            ? type.symbol.name
            : undefined)
    );
}

/** A union's members, or the type itself. */
export function unionMembers(type: ts.Type): readonly ts.Type[] {
    return type.isUnion() ? type.types : [type];
}

/**
 * A type's properties in an order its source fixes. The checker lists
 * declared properties as they are declared, but the properties a mapped
 * type makes of a union of literal keys (`Record<"a" | "b", T>`, and a
 * `Partial` of one) carry no declaration and follow the union's members,
 * whose order is the order the checker happened to create the key literals
 * in. Those take the order an alias the type is spelled with declares the
 * key union in (`type Key = "b" | "a"`), else the keys' names.
 */
export function sourceOrderedProperties(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ts.Symbol[] {
    const properties = checker.getPropertiesOfType(type);
    if (
        properties.length < 2 ||
        properties.some((property) => property.declarations?.length)
    )
        return properties;
    const names = new Set(properties.map((property) => property.name));
    const declared = declaredKeyOrder(type, names);
    const at = (name: string): number => declared?.indexOf(name) ?? -1;
    return [...properties].sort((left, right) =>
        declared
            ? at(left.name) - at(right.name)
            : left.name < right.name
              ? -1
              : left.name > right.name
                ? 1
                : 0,
    );
}

/**
 * The keys of `names` in the order an alias of the union of exactly their
 * literals declares them, found among `type`'s alias arguments (`ToolId`
 * in `Partial<Record<ToolId, Tool>>`); undefined where none spells them.
 */
function declaredKeyOrder(
    type: ts.Type,
    names: ReadonlySet<string>,
    depth = 0,
): readonly string[] | undefined {
    const declaration = type.aliasSymbol?.declarations?.find(
        ts.isTypeAliasDeclaration,
    );
    if (declaration && ts.isUnionTypeNode(declaration.type)) {
        const keys = declaration.type.types.map((member) =>
            ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)
                ? member.literal.text
                : undefined,
        );
        if (
            keys.length === names.size &&
            keys.every((key) => key !== undefined && names.has(key))
        )
            return keys as string[];
    }
    if (depth >= 2) return undefined;
    for (const argument of type.aliasTypeArguments ?? []) {
        const order = declaredKeyOrder(argument, names, depth + 1);
        if (order) return order;
    }
    return undefined;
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

/**
 * Whether a slot of this type -- a Map value, an array element, an object
 * field -- can hold `null` but never `undefined`: its absent content is
 * then `null`, so a missing slot is the only `undefined` a read yields.
 */
export function slotHoldsOnlyNull(type: ts.Type): boolean {
    const absent = nullability(type);
    return absent.null && !absent.undefined;
}

/**
 * Which JavaScript absent value a native absence is ({@link absenceKind}):
 * one of the two, a run-time answer from whether the read's slot existed
 * (a missing slot is `undefined`, a stored absence `null`), "either",
 * which the caller refuses because nothing says which one it is, or
 * "unconstrained" when the type names neither (`any`, or narrowed past
 * both), so only the native representation can say.
 */
export type Absence =
    AbsentValueKind | "unconstrained" | { readonly slotFoundCpp: string };

/** Which JavaScript absent values a type admits: one of the two, or "either". */
export type AbsentValueKind = "undefined" | "null" | "either";

/** The absent values `absent` admits; undefined when it admits neither. */
export function absentValueKind(
    absent: Pick<Nullability, "null" | "undefined">,
): AbsentValueKind | undefined {
    if (absent.null) return absent.undefined ? "either" : "null";
    return absent.undefined ? "undefined" : undefined;
}

/** Whether a `?.` link of an optional chain has a receiver that may be nullish. */
function shortCircuits(
    checker: ts.TypeChecker,
    chain: ts.OptionalChain,
): boolean {
    return optionalChainReceivers(chain).some((linked) => {
        const receiver = checker.getTypeAtLocation(linked);
        const { null: isNull, undefined: isUndefined } = nullability(receiver);
        return (
            isNull ||
            isUndefined ||
            (receiver.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
        );
    });
}

/**
 * The one rule for which absent value `value`, read at `node`, is when it
 * is absent -- for strict comparisons, text and `typeof` alike. The native
 * storage has one absent state, so the answer comes from what the value
 * records and what its type admits, in order:
 * - a read that records whether its slot existed (`Value.slotFoundCpp`)
 *   answers at run time;
 * - an unchecked lookup (`Value.preserveUncheckedLookup`) misses as
 *   `undefined`, unless its values may be `null` too ("either");
 * - a type that admits only `undefined` is `undefined`, only `null` is
 *   `null`, both is "either" unless the storage knows its absent state is
 *   `undefined` (`undefinedOnly`: a function stored in a slot whose
 *   signature admits `null` too returns none) and what it holds has no
 *   absent state of its own (an iterator's completion around a yielded
 *   tagged, optional or dynamic value is not); an optional chain that can short-circuit (a `?.`
 *   receiver that may be nullish) admits `undefined`, and so does one whose
 *   type names neither: it is absent only where a receiver's storage is;
 * - a type that names neither leaves the representation to say: a
 *   presence flag marks a slot that is not there (`undefined`); otherwise
 *   "unconstrained" -- a comparison keeps its absence test, text spells
 *   what the optional holds, `typeof` answers "undefined".
 */
export function absenceKind(
    checker: ts.TypeChecker,
    value: Value,
    node: ts.Node,
): Absence {
    if (value.slotFoundCpp) return { slotFoundCpp: value.slotFoundCpp };
    if (value.absence) return value.absence;
    // A non-null assertion is erased: an absence the value still holds is
    // one its operand's type admits.
    let absent = nullability(checker.getTypeAtLocation(nonNullOperand(node)));
    // An optional chain that can short-circuit is undefined, whatever its
    // type names; one whose `?.` receivers are all present cannot, so an
    // absence its type does not name is a receiver's storage short-circuiting.
    const unwrapped = ts.isExpression(node) ? unwrapExpression(node) : node;
    if (
        ts.isOptionalChain(unwrapped) &&
        (shortCircuits(checker, unwrapped) ||
            (!absent.null && !absent.undefined))
    )
        absent = { ...absent, undefined: true };
    if (
        !absent.null &&
        !absent.undefined &&
        presenceFlagCpp(value) !== undefined
    ) {
        // A write through an alias can invalidate TypeScript's flow narrowing.
        // The native slot still carries its declared kind of absence.
        const symbol = declaredSymbol(checker, node);
        if (symbol?.valueDeclaration)
            absent = nullability(
                checker.getTypeOfSymbolAtLocation(
                    symbol,
                    symbol.valueDeclaration,
                ),
            );
    }
    if (value.preserveUncheckedLookup)
        return absent.null ? "either" : "undefined";
    if (
        absent.null &&
        absent.undefined &&
        value.dataType?.kind === "optional" &&
        value.dataType.undefinedOnly &&
        !["optional", "tagged", "json"].includes(value.dataType.inner.kind)
    )
        return "undefined";
    return (
        absentValueKind(absent) ??
        (presenceFlagCpp(value) !== undefined ? "undefined" : "unconstrained")
    );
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

/** The value type of a type's string index signature, or undefined without one. */
export function stringIndexType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    return checker.getIndexTypeOfType(type, ts.IndexKind.String);
}

/** A tuple type's elements: each one's type and its required/optional/rest/variadic flags. */
export function tupleElements(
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
export function signatureParameterTypes(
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

/** An array or tuple type: its element type, whether writes through it are allowed, and whether it is a tuple. */
/**
 * Whether the record type `type` is, or the array it is holds, declares a
 * member typed `unknown` (`readonly { material?: unknown }[]`): storage
 * the values written to it settle.
 */
export function holdsUnknownMember(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const present = checker.getNonNullableType(type);
    const record = arrayShape(checker, present)?.element ?? present;
    return record
        .getProperties()
        .some(
            (member) =>
                (checker.getTypeOfSymbol(member).flags &
                    ts.TypeFlags.Unknown) !==
                0,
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
 * Whether a slot of this type is typed `object` (`null` and `undefined`
 * aside): it holds any non-primitive value, as a dynamic value whose
 * records keep their identity.
 */
export function holdsObjectKeyword(type: ts.Type): boolean {
    const present = presentMembers(type);
    return (
        present.length === 1 &&
        (present[0]!.flags & ts.TypeFlags.NonPrimitive) !== 0
    );
}

/**
 * Whether a slot of this type may view a record of any declared type:
 * `any`, `unknown`, `object`, an object type with no member (`{}`, an opaque
 * interface), a type with a string index signature, or an intersection with
 * such a part (`object & Record<"texture", unknown>`, what an `in` test
 * narrows `unknown` to).
 */
export function viewsAnyRecord(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    return unionMembers(type).some(
        (member) =>
            (member.isIntersection() &&
                member.types.some((part) => viewsAnyRecord(checker, part))) ||
            (member.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
            holdsObjectKeyword(member) ||
            ((member.flags & ts.TypeFlags.Object) !== 0 &&
                checker.getPropertiesOfType(member).length === 0 &&
                member.getCallSignatures().length === 0 &&
                member.getConstructSignatures().length === 0) ||
            checker
                .getIndexInfosOfType(member)
                .some(
                    (info) => (info.keyType.flags & ts.TypeFlags.String) !== 0,
                ),
    );
}

/**
 * Whether `type` is an empty object type such as `{}`: anonymous, with no
 * properties, signatures or index signatures of its own.
 */
export function isEmptyObjectType(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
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
 * Whether a slot of this type holds no payload: `void` or `never`. Such a
 * parameter only fills a position; its argument is erased.
 */
export function holdsNoPayload(type: ts.Type): boolean {
    return isVoid(type) || (type.flags & ts.TypeFlags.Never) !== 0;
}

/**
 * Whether a parameter declared as this type is erased: it holds no payload,
 * or only `undefined` (`founder?: undefined`), its one value.
 */
export function erasedParameterType(type: ts.Type): boolean {
    return holdsNoPayload(type) || (type.flags & ts.TypeFlags.Undefined) !== 0;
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
export function objectLikeType(type: ts.Type): boolean {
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

/**
 * An intersection a union keeps although the checker reduced it to
 * `never` (`B & { ok: true }` of `(A | B) & { ok: true }`, whose `ok` is
 * `false & true`): it holds no value, and lists none of its members'
 * properties.
 */
export function impossibleIntersection(type: ts.Type): boolean {
    return (
        type.isIntersection() &&
        type.getProperties().length === 0 &&
        type.types.some((member) => member.getProperties().length > 0)
    );
}

/** The texts a string literal type, or a union of them, admits; undefined for any other type. */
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

/**
 * The literal's named keys whose value types admit neither `null` nor
 * `undefined`: each is present on the object the literal builds.
 */
export function presentLiteralKeys(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
): string[] {
    const keys: string[] = [];
    for (const member of objectLiteralMembers(literal)) {
        if (
            (member.kind !== "property" && member.kind !== "shorthand") ||
            member.key === undefined
        )
            continue;
        const absent = nullability(checker.getTypeAtLocation(member.value));
        if (!absent.null && !absent.undefined) keys.push(member.key);
    }
    return keys;
}

/**
 * Whether the slot `expression` is stored into is typed so that nothing can
 * change an array's length through it: its contextual type is known and
 * holds no growable array (`readonlyArrayType`).
 */
export function storedAsReadonlyArray(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    const type = checker.getContextualType(expression);
    return type !== undefined && readonlyArrayType(checker, type);
}

/**
 * Whether nothing can change an array's length through a slot of `type`:
 * no present member is a growable array (`readonly number[]`, `ArrayLike`,
 * primitives).
 */
export function readonlyArrayType(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const members = presentMembers(type);
    return (
        members.length > 0 &&
        members.every(
            (member) =>
                (member.flags &
                    (ts.TypeFlags.Any |
                        ts.TypeFlags.Unknown |
                        ts.TypeFlags.TypeParameter |
                        ts.TypeFlags.Index |
                        ts.TypeFlags.IndexedAccess)) ===
                    0 &&
                checker.getPropertyOfType(member, "push") === undefined,
        )
    );
}

/** Whether a value of `type` may be `undefined`: it names it, or it is `unknown` or `any`. */
export function admitsUndefined(type: ts.Type): boolean {
    return (
        nullability(type).undefined ||
        (type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0
    );
}

/**
 * Whether the type a position expects rules out a colour written as an
 * object of named channels (`{ r, g, b[, a] }`): the type is known (not
 * `any` or `unknown`) and no present member has an `r`. The pin types every
 * RGB option and field and `baseColorFactor` as number tuples, and only its
 * Color4 dictionaries (a `GPUColorDict` clear colour, line colours) as
 * objects, so the checker's contextual type at the use decides -- the same
 * fact an assignability diagnostic reports there.
 */
export function excludesObjectColour(expected: ts.Type | undefined): boolean {
    if (
        expected === undefined ||
        (expected.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
    )
        return false;
    return !presentMembers(expected).some(
        (member) => member.getProperty("r") !== undefined,
    );
}

/**
 * Whether every present value of a type is truthy: objects, non-empty string
 * and non-zero number literals, and `true`. Its absent values are then its
 * only falsy ones.
 */
export function presentValuesTruthy(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    return presentMembers(type).every((member) => {
        if (member.isStringLiteral()) return member.value !== "";
        if (member.isNumberLiteral()) return member.value !== 0;
        if ((member.flags & ts.TypeFlags.BooleanLiteral) !== 0)
            return member === checker.getTrueType();
        return (
            (member.flags &
                (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) !==
            0
        );
    });
}

/** Whether a type admits `null`, `undefined` or `void`. */
export function isNullable(type: ts.Type): boolean {
    const absent = nullability(type);
    return absent.null || absent.undefined;
}

/** The operators whose operands ToNumeric reads, `undefined` as NaN. */
const numericOperators: ReadonlySet<ts.SyntaxKind> = new Set([
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.MinusToken,
    ts.SyntaxKind.AsteriskToken,
    ts.SyntaxKind.SlashToken,
    ts.SyntaxKind.PercentToken,
    ts.SyntaxKind.AsteriskAsteriskToken,
    ts.SyntaxKind.AmpersandToken,
    ts.SyntaxKind.BarToken,
    ts.SyntaxKind.CaretToken,
    ts.SyntaxKind.LessThanLessThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
    ts.SyntaxKind.MinusEqualsToken,
    ts.SyntaxKind.AsteriskEqualsToken,
    ts.SyntaxKind.SlashEqualsToken,
    ts.SyntaxKind.PercentEqualsToken,
    ts.SyntaxKind.AsteriskAsteriskEqualsToken,
    ts.SyntaxKind.AmpersandEqualsToken,
    ts.SyntaxKind.BarEqualsToken,
    ts.SyntaxKind.CaretEqualsToken,
    ts.SyntaxKind.LessThanLessThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
]);

/**
 * Whether JavaScript's `undefined` and NaN give one result wherever the
 * number `read` yields goes, so a read that misses its element may yield
 * NaN for `undefined`: an operand of an arithmetic, bitwise or relational
 * operator, of `+` beside a number, of an equality with a number that is no
 * other element read (two missed reads are equal `undefined`s but unequal
 * NaNs), of `-`, `+`, `~` or `!`, a condition, or the left of `||`.
 */
export function readsUndefinedAsNaN(
    checker: ts.TypeChecker,
    read: ts.Expression,
): boolean {
    const at = outermostWrapper(read);
    // A synthesized read has no consumer in the source.
    const consumed: ts.Node | undefined = at.parent;
    if (!consumed) return false;
    const isNumber = (other: ts.Expression): boolean =>
        holdsOnly(checker.getTypeAtLocation(other), ["number"]);
    const consumer = valueConsumer(at);
    switch (consumer.kind) {
        case "tested":
            return !ts.isTypeOfExpression(consumed);
        case "operand":
            return (
                consumer.yielded === undefined ||
                (truthinessSelection(consumer.selection) === "||" &&
                    ts.isBinaryExpression(consumer.selection) &&
                    consumer.selection.left === at)
            );
        case "compared": {
            const { left, right } = consumer.comparison;
            const other = left === at ? right : left;
            return (
                isNumber(other) &&
                !ts.isElementAccessExpression(unwrapExpression(other))
            );
        }
        case "operator": {
            const { left, right, operatorToken } = consumer.operator;
            return operatorToken.kind === ts.SyntaxKind.PlusToken
                ? isNumber(left === at ? right : left)
                : numericOperators.has(operatorToken.kind);
        }
        case "assigned": {
            const { left, operatorToken } = consumer.assignment;
            return operatorToken.kind === ts.SyntaxKind.PlusEqualsToken
                ? isNumber(left)
                : numericOperators.has(operatorToken.kind);
        }
        default:
            return false;
    }
}

/** A type the checker's flow narrowed to exclude null and undefined. */
export function provenPresent(type: ts.Type): boolean {
    return (
        (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0 &&
        !isNullable(type)
    );
}

/**
 * The type an expression's position declares for it: its contextual type,
 * except as an argument of a generic call or construction, whose parameter
 * type TypeScript inferred from the argument itself.
 */
export function declaredContextualType(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): ts.Type | undefined {
    const parent = wrappedParent(expression);
    const callee =
        (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
        parent.arguments?.some(
            (argument) => unwrapExpression(argument) === expression,
        )
            ? calledDeclaration(checker, parent)
            : undefined;
    // A constructor's signature carries its class's type parameters.
    return callee &&
        checker.getSignatureFromDeclaration(callee)?.typeParameters?.length
        ? undefined
        : checker.getContextualType(expression);
}

/**
 * The property `name` of the type an object literal is stored as: its
 * contextual type, absent members aside.
 */
export function contextualProperty(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
    name: string,
): ts.Symbol | undefined {
    const owner = checker.getContextualType(literal);
    return (
        owner &&
        checker.getPropertyOfType(checker.getNonNullableType(owner), name)
    );
}
