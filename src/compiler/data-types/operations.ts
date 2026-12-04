import { containerKinds } from "./containers.js";
import type {
    DataKindOperations,
    StructFieldTypes,
} from "./contracts.js";
import type { DataKind, DataType } from "./model.js";
import { namedKinds } from "./named.js";
import { scalarKinds } from "./scalars.js";


const kinds: DataKindOperations = {
    ...scalarKinds,
    ...containerKinds,
    ...namedKinds,
};


export function dataTypeKey<K extends DataKind>(type: DataType<K>): string {
    return kinds[type.kind].key(type, dataTypeKey);
}

export function dataTypesEqual<K extends DataKind>(
    left: DataType<K>,
    right: DataType<K>,
): boolean {
    return (
        left.kind === right.kind &&
        kinds[left.kind].equal(left, right, dataTypesEqual)
    );
}



/** The index of a union's one member of `kind`; -1 where it has none or several. */
function soleMemberIndex(
    type: DataType<"union">,
    kind: DataType["kind"],
): number {
    const first = type.members.findIndex((member) => member.kind === kind);
    return type.members.some(
        (member, index) => index > first && member.kind === kind,
    )
        ? -1
        : first;
}

/** The completion facts a function type's declaration proves. */
const completionFacts = [
    "undefinedCompletion",
    "awaitedUndefinedCompletion",
    "nonThenableCompletion",
    "freshCompletion",
] as const;

/** A function type without its declaration site and completion facts. */
function withoutCompletionFacts(
    type: DataType<"function">,
): DataType<"function"> {
    const { signatureSite: _site, ...signature } = type;
    for (const fact of completionFacts) delete signature[fact];
    return signature;
}

/**
 * The union's one function arm, or beside others the arm with the same
 * parameter/result storage as `signature()` (asked only then). Declaration
 * sites, identity observations and completion proofs do not select an arm;
 * the function sink checks those contracts after selection. Distinct
 * parameter/result storage never matches merely by arity or assignability.
 */
export function functionArmIndex(
    type: DataType<"union">,
    signature: () => DataType | undefined,
): number {
    const arms = type.members.filter((member) => member.kind === "function");
    if (arms.length < 2) return soleMemberIndex(type, "function");
    const own = signature();
    return own?.kind === "function"
        ? type.members.findIndex(
              (member) =>
                  member.kind === "function" &&
                  dataTypesEqual(
                      { ...withoutCompletionFacts(member), identity: true },
                      { ...withoutCompletionFacts(own), identity: true },
                  ),
          )
        : -1;
}















/** Walk stored members, optionally including the types in a function signature. */
export function containsDataKind(
    type: DataType,
    target: DataKind | readonly DataKind[],
    fields: StructFieldTypes,
    signatures: boolean,
    seen: Set<string>,
    matches?: (type: DataType) => boolean,
): boolean {
    const selected =
        typeof target === "string"
            ? type.kind === target
            : target.includes(type.kind);
    if (selected && (!matches || matches(type))) return true;
    if (type.kind === "struct") {
        if (seen.has(type.name)) return false;
        seen.add(type.name);
    }
    return dataTypeChildren(type, fields, signatures).some((child) =>
        containsDataKind(child, target, fields, signatures, seen, matches),
    );
}

/** A native predicate is needed only for fields whose handle decides traceability. */
type TraceCondition = boolean | string;

function tracedEdgeCondition(
    type: DataType,
    record: (name: string) => TraceCondition,
): TraceCondition {
    if (type.kind === "struct") return record(type.name);
    return kindTraceCondition(type, record);
}

function kindTraceCondition<K extends DataKind>(
    type: DataType<K>,
    record: (name: string) => TraceCondition,
): TraceCondition {
    const traced = kinds[type.kind].tracedEdges;
    if (typeof traced === "function") return traced(type);
    if (traced !== "children") return traced === "always";
    return anyTraceCondition(
        dataTypeChildren(type, () => [], false).map((child) =>
            tracedEdgeCondition(child, record),
        ),
    );
}

function anyTraceCondition(
    conditions: readonly TraceCondition[],
): TraceCondition {
    if (conditions.includes(true)) return true;
    const predicates = [
        ...new Set(
            conditions.filter(
                (condition): condition is string =>
                    typeof condition === "string",
            ),
        ),
    ];
    return predicates.length ? predicates.join(" || ") : false;
}


/** The types a type holds: a struct's through `fields`, a callable's signature with `signatures`. */
function dataTypeChildren<K extends DataKind>(
    type: DataType<K>,
    fields: StructFieldTypes,
    signatures: boolean,
): readonly DataType[] {
    return kinds[type.kind].children(type, fields, signatures);
}

