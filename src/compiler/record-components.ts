import ts from "typescript";
import {
    declarationOrigin,
    declaredInDefaultLibrary,
    type DeclarationOrigin,
} from "./symbols.js";
import { TYPED_ARRAY_KINDS } from "./data-types/typed-arrays.js";
import {
    holdsOnly,
    arrayElementType,
    callSignatures,
    classInstanceDeclaration,
    isObjectLiteralType,
    unionMembers,
} from "./type-facts.js";

/**
 * The identity a record type keeps across the program: its declared name,
 * or the type itself where a name is shared by several types -- an
 * instantiated generic alias (`Record<K, T>` and `Record<string, U>`
 * share `Record`), an instantiated generic interface or class, an
 * instantiated type literal (every instantiation carries the literal's
 * one symbol) -- or where there is no name. Every checker type of one
 * generic alias instantiation is one identity (`aliasInstantiationType`).
 */
function recordIdentity(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Symbol | ts.Type {
    const aliased = aliasInstantiationType(checker, type);
    if (aliased) return aliased;
    const object = type as ts.ObjectType;
    const instantiated =
        (type.aliasSymbol !== undefined &&
            (type.aliasTypeArguments?.length ?? 0) > 0) ||
        ((object.objectFlags & ts.ObjectFlags.Reference) !== 0 &&
            checker.getTypeArguments(type as ts.TypeReference).length > 0) ||
        (object.objectFlags &
            (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Instantiated)) ===
            (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Instantiated);
    return instantiated
        ? type
        : (type.aliasSymbol ?? type.symbol ?? unionIdentity(checker, type));
}

/**
 * @unjournaled Pure functions of the checked program, kept across replays:
 * a number for each member identity a union identity names, per checker,
 * the first union seen of each set of member shapes, and each union type's
 * identity once found.
 */
const memberNumbers = new WeakMap<ts.Symbol | ts.Type, number>();
let nextMemberNumber = 0;
const unionsByMembers = new WeakMap<ts.TypeChecker, Map<string, ts.Type>>();
const unionIdentities = new WeakMap<ts.Type, ts.Type>();

/**
 * An unnamed type's identity: the type itself, but for a union, one union
 * per set of its members' shapes (each member's identity and property
 * names). The checker types an object literal afresh each time it is
 * asked, so a union of literals is a new checker type at each ask.
 */
function unionIdentity(checker: ts.TypeChecker, type: ts.Type): ts.Type {
    const found = unionIdentities.get(type);
    if (found) return found;
    const members = unionMembers(type);
    if (members.length < 2) return type;
    const key = members
        .map((member) => {
            const identity = recordIdentity(checker, member);
            let number = memberNumbers.get(identity);
            if (number === undefined) {
                number = nextMemberNumber++;
                memberNumbers.set(identity, number);
            }
            const names = checker
                .getPropertiesOfType(member)
                .map((property) => property.name)
                .sort();
            return `${number}:${names.join(".")}`;
        })
        .sort()
        .join(",");
    let byMembers = unionsByMembers.get(checker);
    if (!byMembers)
        unionsByMembers.set(checker, (byMembers = new Map<string, ts.Type>()));
    let known = byMembers.get(key);
    if (!known) byMembers.set(key, (known = type));
    unionIdentities.set(type, known);
    return known;
}

/**
 * A generic record type as one instantiation in force -- its generic
 * declaration (a generic interface's or class's type, an alias's symbol)
 * and the concrete arguments it takes there -- where its checker type
 * still names the type parameters: one identity per instantiation.
 */
export interface InstantiatedRecord {
    readonly generic: ts.Symbol | ts.Type;
    /** Each argument's concrete type, or a generic one's instantiation. */
    readonly arguments: readonly (ts.Type | InstantiatedRecord)[];
}

/** @unjournaled Canonical identities of the checked program's types, kept across replays. */
const instantiatedRecords = new WeakMap<
    ts.Symbol | ts.Type,
    InstantiatedRecord[]
>();

/** The one identity of a generic record type's instantiation. */
function instantiatedRecord(
    generic: ts.Symbol | ts.Type,
    arguments_: readonly (ts.Type | InstantiatedRecord)[],
): InstantiatedRecord {
    let known = instantiatedRecords.get(generic);
    if (!known) instantiatedRecords.set(generic, (known = []));
    const existing = known.find(
        (candidate) =>
            candidate.arguments.length === arguments_.length &&
            candidate.arguments.every(
                (argument, index) => argument === arguments_[index],
            ),
    );
    if (existing) return existing;
    const created = { generic, arguments: [...arguments_] };
    known.push(created);
    return created;
}

/**
 * @unjournaled The checker type each generic alias instantiation is
 * identified by, the first one met, kept across replays.
 */
const aliasInstantiationTypes = new WeakMap<InstantiatedRecord, ts.Type>();

/**
 * The one checker type standing for every checker type of a generic alias
 * under one complete argument list. A reference through an import that
 * omits defaulted arguments is a checker type apart from the one a
 * complete reference names, carrying only the arguments it spells; each
 * argument it omits is its parameter's default as declared.
 */
function aliasInstantiationType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    const alias = type.aliasSymbol;
    const parameters = alias?.declarations?.find(
        ts.isTypeAliasDeclaration,
    )?.typeParameters;
    if (!alias || !parameters) return undefined;
    const spelled = type.aliasTypeArguments ?? [];
    const arguments_: ts.Type[] = [];
    for (const [index, parameter] of parameters.entries()) {
        const argument =
            spelled[index] ??
            checker.getDefaultFromTypeParameter(
                checker.getTypeAtLocation(parameter),
            );
        if (!argument) return undefined;
        arguments_.push(argument);
    }
    const instantiation = instantiatedRecord(alias, arguments_);
    const identified = aliasInstantiationTypes.get(instantiation);
    if (identified) return identified;
    aliasInstantiationTypes.set(instantiation, type);
    return type;
}

/** Libraries whose record types keep the layout their declarations give them. */
const FIXED_LAYOUT_ORIGINS: ReadonlySet<DeclarationOrigin> = new Set([
    "default-lib",
    "dom",
    "webgpu",
]);

/**
 * Whether a type is a plain record a component can hold: an object type,
 * or an intersection of them, with properties and no call, construct or
 * index signature, that is not an array or a class instance, every
 * property declared by the program or the engine, and declared by a class
 * only in an object literal's type (a spread's copy of an instance).
 */
function isPlainRecord(checker: ts.TypeChecker, type: ts.Type): boolean {
    return recordShape(checker, type, false);
}

function recordShape(
    checker: ts.TypeChecker,
    type: ts.Type,
    callable: boolean,
): boolean {
    const parts = type.isIntersection() ? type.types : [type];
    if (
        parts.some(
            (part) =>
                (part.flags & ts.TypeFlags.Object) === 0 ||
                classInstanceDeclaration(part) !== undefined,
        ) ||
        checker.isArrayLikeType(type) ||
        callSignatures(checker, type, "exact").length > 0 !== callable ||
        type.getConstructSignatures().length > 0 ||
        checker.getIndexInfosOfType(type).length > 0
    )
        return false;
    const properties = checker.getPropertiesOfType(type);
    const literal = parts.every(isObjectLiteralType);
    return (
        properties.length > 0 &&
        properties.every(
            ({ declarations }) =>
                declarations !== undefined &&
                declarations.length > 0 &&
                declarations.every(
                    (declaration) =>
                        (literal || !ts.isClassLike(declaration.parent)) &&
                        !FIXED_LAYOUT_ORIGINS.has(
                            declarationOrigin(declaration),
                        ),
                ),
        )
    );
}

/** A record type's properties; a union's, every member's. */
function recordProperties(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ts.Symbol[] {
    if (!type.isUnion()) return checker.getPropertiesOfType(type);
    const byName = new Map<string, ts.Symbol>();
    for (const member of type.types)
        for (const property of checker.getPropertiesOfType(member))
            if (!byName.has(property.name)) byName.set(property.name, property);
    return [...byName.values()];
}

/** Whether a type is a union of plain records (`isPlainRecord`). */
function isRecordUnion(
    checker: ts.TypeChecker,
    type: ts.Type,
): type is ts.UnionType {
    return (
        type.isUnion() &&
        type.types.every((member) => isPlainRecord(checker, member))
    );
}

/** Whether a type is a plain record or a union of them. */
function isRecordLike(checker: ts.TypeChecker, type: ts.Type): boolean {
    return isPlainRecord(checker, type) || isRecordUnion(checker, type);
}

/**
 * The types a record type's property holds: its own; a union's, the
 * union of its arms' where every arm declares it, and each declaring
 * arm's own, which the one layout stores in the same slot.
 */
function propertyTypes(
    checker: ts.TypeChecker,
    type: ts.Type,
    name: string,
): readonly ts.Type[] {
    const property = type.getProperty(name);
    const own = property ? [checker.getTypeOfSymbol(property)] : [];
    if (!type.isUnion()) return own;
    return [
        ...own,
        ...type.types.flatMap((member) => {
            const declared = member.getProperty(name);
            return declared ? [checker.getTypeOfSymbol(declared)] : [];
        }),
    ];
}

/**
 * Where lowering stored a record of one type as another and the copy was
 * observable: the record and the type joined into one object. `element`:
 * through an array also held as an array of the other type; `assertion`:
 * through `x as T`; `spread`: a spread copying such a record's absence.
 */
export interface RecordJoin {
    readonly source: ts.Type;
    readonly target: ts.Type;
    /** The concrete instantiation that produced a generic source record. */
    readonly sourceInstantiation?: InstantiatedRecord;
    /**
     * The instantiation of a generic `target` the record was stored as: the
     * component holds that instantiation alone, and its records take the
     * layout of the component's other shapes.
     */
    readonly targetInstantiation?: InstantiatedRecord;
    /**
     * `construction`: a fresh object literal's records, read only as the
     * target type, are built in the target's layout (the source is no shape).
     */
    readonly kind:
        "value" | "element" | "assertion" | "spread" | "construction";
}

/** One assignable stored signature on each side, with corresponding slots. */
function compatibleSignatures(
    checker: ts.TypeChecker,
    left: ts.Type,
    right: ts.Type,
): [ts.Signature, ts.Signature] | undefined {
    const [a, ...overloadsA] = callSignatures(checker, left, "exact");
    const [b, ...overloadsB] = callSignatures(checker, right, "exact");
    return a &&
        b &&
        overloadsA.length === 0 &&
        overloadsB.length === 0 &&
        a.parameters.length === b.parameters.length &&
        (checker.isTypeAssignableTo(left, right) ||
            checker.isTypeAssignableTo(right, left))
        ? [a, b]
        : undefined;
}

/**
 * Whether no write replaces `property` on records of `owner`: a pure
 * function of the checked program (`recordFieldIsWritten`).
 */
type UnwrittenField = (owner: ts.Type, property: string) => boolean;

/**
 * Whether a field `wide` types as a union with an arm held alike as the
 * other record's `narrow` field (`widensField`) and no write replaces it on
 * records of `owner`: one union slot then holds both, the other's reads
 * finding only its own arm.
 */
function widenedUnwritten(
    checker: ts.TypeChecker,
    wide: ts.Type,
    owner: ts.Type,
    narrow: ts.Type,
    name: string,
    unwritten: UnwrittenField,
): boolean {
    return widensField(checker, wide, narrow) && unwritten(owner, name);
}

/**
 * Whether a field `wide` types as a union with an arm held alike as the
 * other record's `narrow` field: a union slot then holds both.
 */
function widensField(
    checker: ts.TypeChecker,
    wide: ts.Type,
    narrow: ts.Type,
): boolean {
    const arms = unionMembers(checker.getNonNullableType(wide));
    const other = checker.getNonNullableType(narrow);
    return (
        arms.length > 1 &&
        unionMembers(other).length === 1 &&
        arms.some((arm) => layoutsHoldBoth(checker, arm, other, new Map()))
    );
}

/**
 * Whether `property`, of type `type`, is a `readonly` field typed `object`:
 * no write goes through it, so in a layout shared with records storing an
 * object there it reads the object they store.
 */
function readsHeldObject(
    checker: ts.TypeChecker,
    property: ts.Symbol,
    type: ts.Type,
): boolean {
    const declarations = property.declarations ?? [];
    return (
        (checker.getNonNullableType(type).flags & ts.TypeFlags.NonPrimitive) !==
            0 &&
        declarations.length > 0 &&
        declarations.every(
            (declaration) =>
                (ts.getCombinedModifierFlags(declaration) &
                    ts.ModifierFlags.Readonly) !==
                0,
        )
    );
}

function layoutsHoldBoth(
    checker: ts.TypeChecker,
    left: ts.Type,
    right: ts.Type,
    seen: Map<ts.Type, Set<ts.Type>>,
    unwritten?: UnwrittenField,
): boolean {
    const a = checker.getNonNullableType(left);
    const b = checker.getNonNullableType(right);
    // A field only null or undefined is the other's empty storage.
    if (
        a === b ||
        (a.flags & ts.TypeFlags.Never) !== 0 ||
        (b.flags & ts.TypeFlags.Never) !== 0
    )
        return true;
    // The native view retains its buffer, including its shared brand. The
    // library's buffer type parameter does not change a view's storage.
    const typedArray = (type: ts.Type) =>
        declaredInDefaultLibrary(type.symbol)
            ? TYPED_ARRAY_KINDS.get(type.symbol.name)
            : undefined;
    const arrayA = typedArray(a),
        arrayB = typedArray(b);
    if (arrayA && arrayB) return arrayA === arrayB;
    let compared = seen.get(a);
    if (!compared) seen.set(a, (compared = new Set()));
    if (compared.has(b)) return true;
    compared.add(b);
    if (
        (["string", "number", "boolean"] as const).some(
            (kind) => holdsOnly(a, [kind]) && holdsOnly(b, [kind]),
        )
    )
        return true;
    const element = (type: ts.Type): ts.Type | undefined =>
        checker.isArrayLikeType(type)
            ? arrayElementType(checker, type)
            : undefined;
    const elementA = element(a);
    const elementB = element(b);
    if (elementA && elementB)
        return layoutsHoldBoth(checker, elementA, elementB, seen, unwritten);
    const dictionary = (record: ts.Type, view: ts.Type): boolean => {
        if (!isPlainRecord(checker, record)) return false;
        const value = checker.getIndexTypeOfType(view, ts.IndexKind.String);
        if (!value || !holdsOnly(value, ["string", "number", "boolean"]))
            return false;
        return checker
            .getPropertiesOfType(record)
            .every((property) =>
                layoutsHoldBoth(
                    checker,
                    checker.getTypeOfSymbol(property),
                    value,
                    seen,
                ),
            );
    };
    if (dictionary(a, b) || dictionary(b, a)) return true;
    if (isRecordLike(checker, a) && isRecordLike(checker, b)) {
        const fields = (type: ts.Type, name: string): readonly ts.Type[] =>
            unionMembers(type).flatMap((arm) =>
                propertyTypes(checker, arm, name),
            );
        const widened = (
            wide: ts.Type,
            owner: ts.Type,
            narrow: ts.Type,
            name: string,
        ): boolean =>
            unwritten !== undefined &&
            widenedUnwritten(checker, wide, owner, narrow, name, unwritten);
        const viewed = (
            owner: ts.Type,
            name: string,
            other: ts.Type,
        ): boolean =>
            (checker.getNonNullableType(other).flags & ts.TypeFlags.Object) !==
                0 &&
            unionMembers(owner).every((arm) => {
                const property = checker.getPropertyOfType(arm, name);
                return (
                    property === undefined ||
                    readsHeldObject(
                        checker,
                        property,
                        checker.getTypeOfSymbol(property),
                    )
                );
            });
        return recordProperties(checker, b).every((property) =>
            fields(a, property.name).every((held) =>
                fields(b, property.name).every(
                    (field) =>
                        layoutsHoldBoth(
                            checker,
                            held,
                            field,
                            seen,
                            unwritten,
                        ) ||
                        widened(held, a, field, property.name) ||
                        widened(field, b, held, property.name) ||
                        viewed(a, property.name, field) ||
                        viewed(b, property.name, held),
                ),
            ),
        );
    }
    // A field one shape types dynamic and the other as a class instance or
    // a primitive is one dynamic field: documents hold class instances
    // boxed (`requireSharedValueViews`) and primitives by value. `unknown`
    // is tested as declared: without null and undefined it is `{}`.
    const dynamicHolds = (dynamic: ts.Type, held: ts.Type): boolean =>
        holdsOnly(dynamic, ["unknown"]) &&
        (classInstanceDeclaration(held) !== undefined ||
            holdsOnly(held, ["string", "number", "boolean"]));
    if (dynamicHolds(left, b) || dynamicHolds(right, a)) return true;
    // A function of one signature is a value of the other: one field holds
    // both where their parameters and results are held alike.
    const signatures = compatibleSignatures(checker, a, b);
    if (signatures) {
        const [signatureA, signatureB] = signatures;
        return (
            signatureA.parameters.every((parameter, index) =>
                layoutsHoldBoth(
                    checker,
                    checker.getTypeOfSymbol(parameter),
                    checker.getTypeOfSymbol(signatureB.parameters[index]!),
                    seen,
                ),
            ) &&
            layoutsHoldBoth(
                checker,
                signatureA.getReturnType(),
                signatureB.getReturnType(),
                seen,
            )
        );
    }
    return checker.isTypeAssignableTo(a, b) && checker.isTypeAssignableTo(b, a);
}
