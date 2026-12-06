import ts from "typescript";
import { writeGuardRejects } from "./value-guards.js";
import { isOpaqueEngineObject, pinnedSourceHandleKind } from "./data-types.js";
import type { EvaluationOrder } from "./evaluation-order.js";
import { nullability, unionMembers, weakTypeProperties } from "./type-facts.js";
import {
    programObservations,
    type ObservedWrite,
    type ProgramObservations,
} from "./program-observations.js";
import { OPEN_HOLDER_FLAGS } from "./written-holders.js";
import { isGeneratorFunction } from "./syntax.js";

/** What a record-observation question reads: the program and the code its calls run. */
interface RecordObservationContext {
    readonly program: ts.Program;
    readonly checker: ts.TypeChecker;
    readonly evaluationOrder: EvaluationOrder;
}

/** What asking whether a field is written needs: the program alone. */
export type FieldWriteContext = Pick<
    RecordObservationContext,
    "program" | "checker"
>;

/**
 * Whether any write in the program can replace `property` on a record of
 * `source` type: one through a holder that can hold such a record, or through
 * a more specific type whose records the program can also view as `source`.
 * Asking only whether the field stays present, a plain assignment of a value
 * that is neither null nor undefined cannot remove it. A record whose object
 * an `origin` literal creates is reached by no write through a `const` holding
 * another literal's object (`ObservedWrite.freshObject`). With `holding`, the
 * value the field is known to hold, a write that runs only when its slot
 * holds another value (`writeGuardRejects`) is not counted.
 */
export function recordFieldIsWritten(
    context: FieldWriteContext,
    source: ts.Type,
    property: string,
    keepsPresent = false,
    origin?: ts.Node,
    holding?: { readonly value: unknown },
): boolean {
    return cachedFieldWrite(
        context,
        source,
        property,
        keepsPresent,
        origin,
        false,
        holding,
    );
}

/** {@link recordFieldIsWritten} or {@link builtRecordFieldIsWritten}, kept per type and question. */
function cachedFieldWrite(
    context: FieldWriteContext,
    source: ts.Type,
    property: string,
    keepsPresent: boolean,
    origin: ts.Node | undefined,
    built: boolean,
    holding?: { readonly value: unknown },
): boolean {
    const site = origin
        ? `${origin.getSourceFile().fileName}:${origin.pos}:${origin.end}:${origin.kind}`
        : "";
    const held = holding
        ? `${typeof holding.value}:${String(holding.value)}`
        : "";
    const key = `${property}|${keepsPresent}|${site}|${built}|${held}`;
    let byKey = writtenFields.get(source);
    if (!byKey) writtenFields.set(source, (byKey = new Map<string, boolean>()));
    let written = byKey.get(key);
    if (written === undefined) {
        written = fieldWriteFound(
            context,
            source,
            property,
            keepsPresent,
            origin,
            built,
            holding,
        );
        byKey.set(key, written);
    }
    return written;
}

/**
 * Whether `write` goes through a function's own `const` holding a fresh
 * literal's object, in that function's own body: it builds that
 * invocation's object, before the function hands it out.
 */
function buildsFreshObject(write: ObservedWrite): boolean {
    const literal = write.freshObject;
    if (!literal) return false;
    const owner = ts.findAncestor(literal.parent, ts.isFunctionLike);
    return (
        owner !== undefined &&
        !isGeneratorFunction(owner) &&
        ts.findAncestor(write.node.parent, ts.isFunctionLike) === owner
    );
}

/**
 * {@link recordFieldIsWritten}'s answers by record type and
 * question: pure functions of the checked program.
 */
const writtenFields = new WeakMap<ts.Type, Map<string, boolean>>();

/** {@link cachedFieldWrite}, computed. */
function fieldWriteFound(
    context: FieldWriteContext,
    source: ts.Type,
    property: string,
    keepsPresent: boolean,
    origin: ts.Node | undefined,
    built: boolean,
    holding: { readonly value: unknown } | undefined,
): boolean {
    const { checker } = context;
    const observations = programObservations(context.program);
    const holds = holderTest(checker);
    const records = [source];
    const mentionsTypeParameter = (
        type: ts.Type,
        seen = new Set<ts.Type>(),
    ): boolean => {
        if (seen.has(type)) return false;
        seen.add(type);
        if ((type.flags & ts.TypeFlags.TypeParameter) !== 0) return true;
        if (type.isUnionOrIntersection())
            return type.types.some((member) =>
                mentionsTypeParameter(member, seen),
            );
        return (
            (type.flags & ts.TypeFlags.Object) !== 0 &&
            ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !==
                0 &&
            checker
                .getTypeArguments(type as ts.TypeReference)
                .some((argument) => mentionsTypeParameter(argument, seen))
        );
    };
    // A holder instantiated over a type parameter may be any concrete
    // instantiation, which assignability cannot relate to `source`; only a
    // write that names the property is attributed to it.
    // A record type whose properties are all optional takes only a value
    // that shares one of them, as the checker's weak-type rule requires of
    // every assignment; its assignability test alone admits any object.
    const weakProperties = weakTypeProperties(checker, source);
    const viewedAsSource = (holder: ts.Type): boolean =>
        unionMembers(holder).some(
            (member) =>
                checker.isTypeAssignableTo(member, source) &&
                (!weakProperties ||
                    weakProperties.some(
                        (property) =>
                            checker.getPropertyOfType(member, property.name) !==
                            undefined,
                    )),
        );
    const mayRemove = (write: ObservedWrite): boolean => {
        const assignment = write.node.parent;
        if (
            !ts.isBinaryExpression(assignment) ||
            assignment.left !== write.node ||
            assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken
        )
            return true;
        const absent = nullability(checker.getTypeAtLocation(assignment.right));
        return absent.null || absent.undefined;
    };
    const relevant = (write: ObservedWrite): boolean =>
        (!keepsPresent || mayRemove(write)) &&
        (origin === undefined ||
            write.freshObject === undefined ||
            write.freshObject === origin) &&
        !(built && buildsFreshObject(write)) &&
        !(
            holding &&
            writeGuardRejects(
                checker,
                context.program.getSourceFiles(),
                write.node,
                holding.value,
            )
        );
    return (
        writesWhere(
            observations,
            (type) => holds(type, records) || viewedAsSource(type),
            (write) =>
                (write.property === undefined || write.property === property) &&
                relevant(write),
        ) !== undefined ||
        writesWhere(
            observations,
            mentionsTypeParameter,
            (write) => write.property === property && relevant(write),
        ) !== undefined
    );
}

/**
 * The first write, in program order, of an object whose static type
 * `holds`, matching `matches`.
 */
function writesWhere(
    observations: ProgramObservations,
    holds: (type: ts.Type) => boolean,
    matches: (write: ObservedWrite) => boolean,
    index: ReadonlyMap<ts.Type, readonly ObservedWrite[]> = observations.writes,
): ObservedWrite | undefined {
    let first: ObservedWrite | undefined;
    for (const [type, writes] of index) {
        const write = writes.find(
            (candidate) =>
                (first === undefined || candidate.order < first.order) &&
                matches(candidate),
        );
        if (write && holds(type)) first = write;
    }
    return first;
}

/**
 * Whether a value of type `holder` can be a record of one of `records`, one
 * answer per holder and record list.
 */
function holderTest(
    checker: ts.TypeChecker,
): (holder: ts.Type, records: readonly ts.Type[]) => boolean {
    const known = new Map<readonly ts.Type[], Map<ts.Type, boolean>>();
    return (holder, records) => {
        let byHolder = known.get(records);
        if (!byHolder)
            known.set(records, (byHolder = new Map<ts.Type, boolean>()));
        let holds = byHolder.get(holder);
        if (holds === undefined) {
            holds = holdsRecord(checker, holder, records);
            byHolder.set(holder, holds);
        }
        return holds;
    };
}

/**
 * Whether a value of type `holder` can be a record of one of `records`.
 * Under a generic instantiation each type the walk meets is first
 * `resolve`d to the type the active call binds; {@link holderTest} caches
 * the answers outside one.
 */
function holdsRecord(
    checker: ts.TypeChecker,
    holder: ts.Type,
    records: readonly ts.Type[],
    resolve?: (type: ts.Type) => ts.Type,
): boolean {
    if (resolve) holder = resolve(holder);
    // A type parameter holds whatever its constraint admits; an
    // unconstrained one holds anything.
    if ((holder.flags & ts.TypeFlags.TypeParameter) !== 0) {
        const constraint = checker.getBaseConstraintOfType(holder);
        return (
            constraint === undefined ||
            constraint === holder ||
            holdsRecord(checker, constraint, records, resolve)
        );
    }
    if ((holder.flags & OPEN_HOLDER_FLAGS) !== 0) return true;
    if (holder.isUnion())
        return holder.types.some((member) =>
            holdsRecord(checker, member, records, resolve),
        );
    if (
        holder.isIntersection() &&
        holder.types.some((member) => (member.flags & OPEN_HOLDER_FLAGS) !== 0)
    )
        return true;
    if (
        (holder.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) ===
        0
    )
        return false;
    const holderHandle = pinnedSourceHandleKind(holder);
    const holderOpaque = isOpaqueEngineObject(checker, holder);
    // A record union's value is a record of one of its members.
    return records.some((record) =>
        unionMembers(record).some((member) => {
            const memberHandle = pinnedSourceHandleKind(member);
            if (holderHandle !== undefined || memberHandle !== undefined) {
                return holderHandle === memberHandle;
            }
            if (holderOpaque) return member.symbol === holder.symbol;
            return checker.isTypeAssignableTo(member, holder);
        }),
    );
}
