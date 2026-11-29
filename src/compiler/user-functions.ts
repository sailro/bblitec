import {
    booleanValue,
    commonResourceValue,
    isBooleanValue,
    isStringValue,
    optionalPresentCpp,
    scalarFacts,
    statedTruthinessCpp,
    valueForKind,
    withNativeMetadata,
} from "./types.js";
import { armSpecializesCall, fixedByCaseSplit } from "./runtime-case-split.js";
import { materialKeyedMapRead } from "./shader-derivations.js";
import { metadataFieldsForKind } from "./values/metadata.js";
import { isJsonValue } from "./json-bridge.js";
import { activeSurvey } from "./survey.js";
import { emptyStorage } from "./empty-storage.js";
import { onlyDirectCalls } from "./written-holders.js";
import { shaderViewCall } from "./shader-material-views.js";
import {
    someAnalysisNode,
    forEachAnalysisNode,
    findAnalysisNodeWithState,
    findAnalysisNode,
    sourceFileNodes,
} from "./analysis-walk.js";
import { EmissionSet, EmissionMap, writable } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import {
    bindingIsOnlyCalledDirectly,
    bindingRebinds,
} from "./binding-rebinds.js";
import {
    absenceOf,
    bindsPresent,
    hasScalarFacts,
    holdsUnreadable,
    knownCondition,
    ownKeysKnown,
    presenceFlagCpp,
    undefinedValue,
    valueDataType,
} from "./values/model.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { pinOperand } from "./evaluation-order.js";
import { returnsOnlyNewArrays } from "./fresh-records.js";
import { CompileError } from "./compile-error.js";
import {
    nullability,
    presentLiteralKeys,
    typeCanCarryReference,
    holdsOnly,
    isNullable,
    erasedParameterType,
    holdsNoPayload,
    isVoid,
    valueKindOf,
    unionMembers,
    boundedTupleElements,
    fixedTupleElements,
    arrayElementType,
    admitsUndefined,
    holdsUnknownMember,
} from "./type-facts.js";
import {
    requireAbsenceTag,
    requireDeclarationAbsenceTag,
    storedSignatureParameter,
} from "./absence-tag-storage.js";
import { arrayReturnStorage } from "./array-return-storage.js";
import { settlesNever } from "./promises.js";
import {
    functionBodyPrologue,
    type RecentStringsParameter,
} from "./recent-strings.js";
import {
    cppIdentifierPattern,
    sanitizeCppIdentifier,
} from "../cpp-literals.js";
import {
    passesByReference,
    dataTypesEqual,
    isNativeStructuralView,
    isHandleKind,
    isTypedArrayType,
    type DataStructField,
    type DataType,
    type DataTypeRegistry,
} from "./data-types.js";
import { holdsEngineObject } from "./document-read-closure.js";
import type { Value } from "./types.js";
import {
    isEngineScopedHandleKind,
    isRuntimeIdentityHandleKind,
} from "./data-types/handles.js";
import { dataTypeKey } from "./data-types/operations.js";
import { nativeStructuralViewType } from "./native-owner-carrier.js";
import {
    renderClosure,
    renderAsyncClosure,
    type CapturedClosure,
} from "./closure-captures.js";
import { readOnlyDataMethods } from "./receiver-methods.js";
import { isReadOnlyRegExpCall } from "./regexp-call-effects.js";
import {
    callArgumentIsReadOnly,
    callWritesReceiver,
    isEffectFunction,
    libraryWrittenArgument,
    parameterIsReadOnly,
    parameterIsRebound,
    parameterOnlyRead,
    parameterPresenceTested,
} from "./parameter-effects.js";
import { nativeReturnTsType } from "./native-return-type.js";
import { programObservations } from "./program-observations.js";
import { sourceTypeHasObservedIdentity } from "./storage-demand-index.js";
import { parameterProjectionIsReadOnly } from "./parameter-projection-effects.js";
import { recordFieldIsWritten } from "./record-observations.js";
import {
    hasProvenUndefinedCompletion,
    hasNonThenableCompletion,
    provenVoidAsUndefined,
    readsErasedVoid,
} from "./undefined-values.js";
import {
    staticNumberValue,
    type PositiveIntegerContext,
} from "./option-helpers.js";
import {
    aliasTarget,
    CompilerSymbols,
    declaredSymbol,
    isGlobalUndefined,
    libraryGlobal,
    resolvedSymbol,
    libraryName,
    calledDeclaration,
    calledFunction,
    memberAccessors,
    namedMember,
    namesWithin,
    type MemberReader,
    type SymbolNames,
} from "./symbols.js";
import {
    isDeclaredInside,
    isOperandSelection,
    mutatingCallTarget,
    outermostWrapper,
    requiredParameterCount,
    ownParameters,
    restParameterIndex,
    rootIdentifier,
    sourceFunctionName,
    unwrapExpression,
    yieldedOperands,
    valueOperands,
    argumentAt,
    writeSites,
    referenceSite,
    accessKey,
    bindingNameIdentifiers,
    objectLiteralMembers,
    plainDataMembers,
    positionalParameter,
    isAsyncFunction,
    isGeneratorFunction,
    isSuspensionPoint,
    isSupportedFunction,
    functionOfDeclaration,
    type SupportedFunction,
    variableKind,
    jumpBinding,
    expressionHasEffects,
    isParsedSource,
} from "./syntax.js";
import {
    emitReachableStatements,
    finalReturn,
    firstReturn,
    forEachReturn,
    returnsNever,
} from "./loop-control.js";
import {
    FunctionSpecializations,
    functionDependencies,
} from "./function-specializations.js";
import {
    callTypeArguments,
    mentionsTypeParameter,
    requiredArgumentCount,
    acceptsOmittedVoid,
} from "./type-arguments.js";
import { emitSharedCell, sharedCellCpp } from "./shared-cells.js";
import { isStaticMember } from "./class-members.js";
import { returnsOnlyConstructedEvents } from "./uninitialized-handle.js";

export interface CallbackInvocationOptions {
    coroutine?: true;
    frameDriven?: true;
    /** The arguments have no native storage: the body runs inline, never shared. */
    inline?: true;
    generator?: DataType<"iterator">;
    /** A concrete collection sink can retain its mapper's declared result model. */
    resultType?: DataType;
}

/**
 * The argument counts a call of `parameters` takes, from the `minimum` its
 * signature requires: up to the parameters it declares, or any more past
 * a rest parameter.
 */
function argumentCountRange(
    minimum: number,
    parameters: readonly ts.ParameterDeclaration[],
): string {
    if (parameters.some((parameter) => parameter.dotDotDotToken))
        return `at least ${minimum}`;
    return minimum >= parameters.length
        ? `${minimum}`
        : `${minimum}-${parameters.length}`;
}

function generationKnownPrimitive(value: Value): boolean {
    return (
        value.kind === "json-null" ||
        value.staticNumber !== undefined ||
        value.staticString !== undefined ||
        value.staticBoolean !== undefined
    );
}

/** Array snapshots copy scalars or keep plain record values and their aliases. */
export function snapshotArrayLiteral(
    expression: ts.Expression,
    type: DataType,
): ts.ArrayLiteralExpression | undefined {
    const literal = unwrapExpression(expression);
    if (type.kind !== "vector" || !ts.isArrayLiteralExpression(literal))
        return undefined;
    if (["number", "boolean", "string", "enum"].includes(type.element.kind))
        return literal;
    if (
        type.element.kind === "struct" &&
        literal.elements.every((element) => {
            const record = unwrapExpression(element);
            return (
                ts.isIdentifier(record) ||
                (ts.isObjectLiteralExpression(record) &&
                    plainDataMembers(record) !== undefined)
            );
        })
    )
        return literal;
    return undefined;
}

export function generationKnownStringArgument(value: Value): boolean {
    const completed = new Map<Value, boolean>();
    const known = (candidate: Value): boolean => {
        if (generationKnownPrimitive(candidate)) return true;
        const cached = completed.get(candidate);
        if (cached !== undefined) return cached;
        const entries =
            candidate.kind === "tuple"
                ? candidate.tupleElements
                : (candidate.kind === "record" ||
                        (candidate.kind === "data" &&
                            candidate.dataType?.kind === "struct")) &&
                    candidate.recordProperties
                  ? Object.values(candidate.recordProperties)
                  : undefined;
        if (!entries) return false;
        // An in-progress record is unknown; this also rejects cycles.
        completed.set(candidate, false);
        const result = entries.every(known);
        completed.set(candidate, result);
        return result;
    };
    return known(value);
}

/** Raw resource handles need their captured engine beside a returned value. */
function carriesCapturedEngineOwner(
    value: Value,
    completed: Map<Value, boolean>,
): boolean {
    const seen = new Set<Value>();
    const visit = (current: Value): boolean => {
        const known = completed.get(current);
        if (known !== undefined) return known;
        if (seen.has(current)) return false;
        seen.add(current);
        const result =
            (isHandleKind(current.kind) &&
                isEngineScopedHandleKind(current.kind) &&
                current.engineCpp !== undefined) ||
            [
                ...Object.values(current.recordProperties ?? {}),
                ...(current.tupleElements ?? []),
                ...(current.staticElements ?? []),
            ].some(visit);
        if (result) completed.set(current, true);
        return result;
    };
    const result = visit(value);
    // A backedge is not a negative proof. Publish negatives only once the
    // complete reachable query has ruled out every owner.
    if (!result) for (const current of seen) completed.set(current, false);
    return result;
}

/**
 * Every returned engine-scoped handle must have a matching owned storage
 * lane. One replay takes the engine owner of every field carrying one, at
 * every level of the returned value (`requireEngineFieldsStorage`), before
 * any is checked.
 */
function storesReturnedOwners(
    context: UserFunctionContext,
    value: Value,
    type: DataType,
    node: ts.Node,
): boolean {
    const fields: DataStructField[] = [];
    const stored = returnedOwnersStored(
        context,
        value,
        type,
        node,
        fields,
        new Map(),
        new Map(),
    );
    context.dataTypes.requireEngineFieldsStorage(fields, () => node);
    return stored;
}

/**
 * Whether the returned `value` stores each engine-scoped handle it carries
 * in an owned lane of `type`, adding to `fields` every struct field
 * carrying one: a level whose members are all stored walks each of them,
 * so the fields of every level are found in one walk.
 */
function returnedOwnersStored(
    context: UserFunctionContext,
    value: Value,
    type: DataType,
    node: ts.Node,
    fields: DataStructField[],
    seen: Map<Value, Set<string>>,
    owners: Map<Value, boolean>,
): boolean {
    if (!carriesCapturedEngineOwner(value, owners)) return true;
    const key = dataTypeKey(type);
    const types = seen.get(value) ?? new Set<string>();
    if (types.has(key)) return true;
    types.add(key);
    seen.set(value, types);
    const stores = (member: Value, memberType: DataType): boolean =>
        returnedOwnersStored(
            context,
            member,
            memberType,
            node,
            fields,
            seen,
            owners,
        );
    // Each member is walked, one not stored included, for its fields.
    const all = (answers: readonly boolean[]): boolean =>
        answers.every(Boolean);
    switch (type.kind) {
        case "handle":
            return type.ownedEngine === true && type.handle === value.kind;
        case "optional":
        case "tagged":
            return stores(value, type.inner);
        case "union":
            return (
                isHandleKind(value.kind) &&
                type.members.some((member) => stores(value, member))
            );
        case "struct": {
            if (!value.recordProperties) return false;
            const declared = context.dataTypes.structFields(
                type.name,
                node,
                "accessors",
            );
            // The members carrying an owner, up to the first without a
            // stored field.
            const stored: [Value, DataStructField][] = [];
            let unstored = false;
            for (const [name, member] of Object.entries(
                value.recordProperties,
            )) {
                if (!carriesCapturedEngineOwner(member, owners)) continue;
                const field = declared.find(
                    (field) => field.sourceName === name,
                );
                if (!field || field.accessor) {
                    unstored = true;
                    break;
                }
                stored.push([member, field]);
            }
            fields.push(...stored.map(([, field]) => field));
            return (
                !unstored &&
                all(stored.map(([member, field]) => stores(member, field.type)))
            );
        }
        case "product":
            return (
                value.tupleElements !== undefined &&
                all(
                    value.tupleElements.map((member, index) => {
                        const element = type.elements[index];
                        return element !== undefined && stores(member, element);
                    }),
                )
            );
        case "vector":
        case "span": {
            const elements = value.tupleElements ?? value.staticElements;
            return (
                elements !== undefined &&
                all(elements.map((member) => stores(member, type.element)))
            );
        }
        default:
            return false;
    }
}

/**
 * Whether a function only spreads its rest parameter as the last argument
 * of calls: its length, which native lanes do not carry, is then never
 * read, and each lane lands where the argument it stands for would.
 */
function restOnlyForwarded(
    checker: ts.TypeChecker,
    parameter: ts.ParameterDeclaration,
    declaration: ts.SignatureDeclaration,
): boolean {
    if (!ts.isIdentifier(parameter.name)) return false;
    const symbol = declaredSymbol(checker, parameter.name);
    const body = "body" in declaration ? declaration.body : undefined;
    return (
        !!symbol &&
        !!body &&
        !someAnalysisNode(body, (node) => {
            if (
                !ts.isIdentifier(node) ||
                declaredSymbol(checker, node) !== symbol
            )
                return false;
            const spread = node.parent;
            const call = spread.parent;
            return !(
                ts.isSpreadElement(spread) &&
                ts.isCallExpression(call) &&
                call.arguments.at(-1) === spread
            );
        })
    );
}

/** Plain-data field reads cannot invoke accessors; preserve real getter effects. */
function dataArgumentMayRunCode(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    return someAnalysisNode(
        expression,
        (node) => {
            if (
                ts.isCallExpression(node) ||
                ts.isNewExpression(node) ||
                ts.isElementAccessExpression(node) ||
                writeSites(node).length > 0
            ) {
                return true;
            }
            if (!ts.isPropertyAccessExpression(node)) return false;
            return (
                !resolvedSymbol(checker, node) ||
                memberAccessors(checker, node, "get").length > 0
            );
        },
        { functions: "skip", types: "skip" },
    );
}

export function borrowsReferenceParameter(
    context: Pick<LoweringServices, "dataTypes" | "sharedClosures">,
    parameter: ts.BindingName,
    type: DataType,
): boolean {
    return (
        type.kind === "struct" &&
        context.dataTypes.isReferenceStruct(type.name) &&
        ts.isIdentifier(parameter) &&
        !context.sharedClosures.identifierIsRebound(parameter)
    );
}

const defaultBindingByChecker = new WeakMap<
    ts.TypeChecker,
    WeakMap<SupportedFunction, WeakMap<ts.CallExpression, boolean>>
>();

/** Defaults execute in parameter scope after all actual arguments have run. */
export function requiresDefaultParameterBinding(
    checker: ts.TypeChecker,
    declaration: SupportedFunction,
    call: ts.CallExpression,
): boolean {
    let declarations = defaultBindingByChecker.get(checker);
    if (!declarations)
        defaultBindingByChecker.set(checker, (declarations = new WeakMap()));
    let calls = declarations.get(declaration);
    if (!calls) declarations.set(declaration, (calls = new WeakMap()));
    const cached = calls.get(call);
    if (cached !== undefined) return cached;
    const required = declaration.parameters.some((parameter, index) => {
        if (!parameter.initializer) return false;
        const argument = call.arguments[index];
        const initializer = unwrapExpression(parameter.initializer);
        if (!argument && ts.isIdentifier(initializer)) {
            const binding = resolvedSymbol(
                checker,
                initializer,
            )?.valueDeclaration;
            const type = checker.getTypeAtLocation(initializer);
            if (
                binding &&
                ts.isVariableDeclaration(binding) &&
                ts.isVariableDeclarationList(binding.parent) &&
                variableKind(binding.parent) === "const" &&
                (type.flags &
                    (ts.TypeFlags.StringLiteral |
                        ts.TypeFlags.NumberLiteral |
                        ts.TypeFlags.BooleanLiteral)) !==
                    0
            )
                return false;
        }
        if (!argument)
            return someAnalysisNode(
                unwrapExpression(parameter.initializer),
                (node) =>
                    ts.isIdentifier(node) ||
                    ts.isCallExpression(node) ||
                    ts.isNewExpression(node) ||
                    node.kind === ts.SyntaxKind.ThisKeyword,
                { skip: ts.isTypeNode },
            );
        return nullability(checker.getTypeAtLocation(argument)).undefined;
    });
    calls.set(call, required);
    return required;
}

type Fail = (node: ts.Node, message: string) => never;

/** A syntactic fact of each declaration, so it outlives any emission transaction. */
const dynamicThisUses = new WeakMap<
    SupportedFunction | ts.AccessorDeclaration,
    boolean
>();

/** Dynamic `this` belongs to the nearest non-arrow function. */
export function functionUsesDynamicThis(
    declaration: SupportedFunction | ts.AccessorDeclaration,
): boolean {
    let uses = dynamicThisUses.get(declaration);
    if (uses === undefined) {
        uses =
            !ts.isArrowFunction(declaration) &&
            !!declaration.body &&
            someAnalysisNode(
                declaration.body,
                (node) => node.kind === ts.SyntaxKind.ThisKeyword,
                {
                    skip: (node) =>
                        ts.isFunctionLike(node) && !ts.isArrowFunction(node),
                },
            );
        dynamicThisUses.set(declaration, uses);
    }
    return uses;
}

/**
 * The three shapes that write through a target this walk is tracking: an
 * assignment, an increment, and a method call that mutates.
 *
 * `parameterIsReadOnly` and `returnedValueCanMove` ask different questions of
 * the root — "is it this parameter" and "does it outlive the call" — but they
 * recognize a write the same way, so a family added here has to reach one
 * place rather than several.
 *
 * `mutatesVia` decides which method calls write their receiver; a `typed`
 * walk defaults to {@link callWritesReceiver} and skips primitive targets,
 * an untyped one counts every method not known to only read.
 *
 * `isTarget` learns whether the target is assigned or is a mutated
 * receiver: assigning a bare name rebinds it, which a caller tracking the
 * object rather than the name does not count.
 */
function writesThroughRoot(
    node: ts.Node,
    isTarget: (
        expression: ts.Expression,
        via: "assignment" | "receiver",
    ) => boolean,
    options: TrackedWriteOptions,
): boolean {
    const { mutatesVia, sourceFiles } = options;
    const checker = options.typed ? options.checker : undefined;
    const member: MemberReader = (callee) =>
        namedMember(options.checker, callee);
    const writes = writeSites(node);
    if (writes.length > 0)
        return writes.some(({ target }) => isTarget(target, "assignment"));
    if (
        checker &&
        sourceFiles &&
        isReadOnlyRegExpCall(checker, node, sourceFiles)
    )
        return false;
    const writesReceiver =
        mutatesVia ??
        (checker
            ? (
                  method: string,
                  receiver: ts.Expression,
                  call: ts.CallExpression,
              ) => callWritesReceiver(checker, method, receiver, call)
            : (method: string) => !readOnlyDataMethods.has(method));
    const target = mutatingCallTarget(
        node,
        member,
        // Only a tracked receiver asks whether the method writes it.
        (method, receiver, call) =>
            isTarget(receiver, "receiver") &&
            writesReceiver(method, receiver, call),
        checker && ((call) => libraryWrittenArgument(checker, call)),
    );
    // Calling a method on a primitive field cannot write through its owner.
    // Argument and callback effects remain the enclosing analysis's concern.
    return (
        target !== undefined &&
        (!checker ||
            typeCanCarryReference(checker.getTypeAtLocation(target))) &&
        isTarget(target, "receiver")
    );
}

/** What a write walk reads beside its node and target test. */
export interface TrackedWriteOptions {
    /** Reads each call's member. */
    readonly checker: ts.TypeChecker;
    /** Receiver writes and targets by type (otherwise by method name). */
    readonly typed?: boolean;
    readonly mutatesVia?: (
        method: string,
        receiver: ts.Expression,
        call: ts.CallExpression,
    ) => boolean;
    /** Where a RegExp's `lastIndex` may be read (a typed walk's read-only RegExp calls). */
    readonly sourceFiles?: readonly ts.SourceFile[];
}

/** `writesThroughRoot`, for a caller outside this module. */
export const writesThroughTrackedRoot = writesThroughRoot;

/** The tracked-alias queries a mutation walk's per-kind clauses consult. */
export interface AliasedMutationScan {
    /** Whether `node` is an identifier naming a tracked alias. */
    readonly namesAlias: (node: ts.Node) => boolean;
    /** Whether any identifier in the subtree names a tracked alias. */
    readonly containsAlias: (node: ts.Node) => boolean;
    /** Whether a symbol is tracked. */
    readonly holds: (symbol: ts.Symbol) => boolean;
    /** Track one more alias; a new symbol queues another pass. */
    readonly addAlias: (symbol: ts.Symbol | undefined) => void;
}

/** The name of the function declaration a `return` leaves, if it has one. */
export function returningFunctionName(
    statement: ts.ReturnStatement,
): ts.Identifier | undefined {
    const owner = jumpBinding(statement);
    return owner && ts.isFunctionDeclaration(owner) ? owner.name : undefined;
}

/** A native API that retains an object and writes it after the call returns. */
export function retainedNativeMutationTarget(
    symbols: CompilerSymbols,
    node: ts.Node,
): ts.Expression | undefined {
    return ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        symbols.importedName(node.expression) === "createPropertyAnimationGroup"
        ? node.arguments[1]
        : undefined;
}

/** A name one node binds to what an expression yields. */
export interface AliasSite {
    readonly name: ts.Identifier;
    readonly source: ts.Expression;
    /**
     * What the name holds: the source's value (a declaration or an
     * assignment), a member of it (a destructured leaf, an assigned pattern
     * or loop target), an element it iterates (a declared loop name), or what
     * a named function's `return` yields (its calls hold it).
     */
    readonly holds: "value" | "member" | "element" | "returned";
}

const NO_ALIAS_SITES: readonly AliasSite[] = [];

/** The names `node` binds to values: every alias an identity can gain there. */
export function aliasSites(node: ts.Node): readonly AliasSite[] {
    if (
        !ts.isReturnStatement(node) &&
        !ts.isVariableDeclaration(node) &&
        !ts.isForOfStatement(node) &&
        writeSites(node).length === 0
    )
        return NO_ALIAS_SITES;
    const sites: AliasSite[] = [];
    if (ts.isReturnStatement(node) && node.expression) {
        const owner = returningFunctionName(node);
        if (owner)
            sites.push({
                name: owner,
                source: node.expression,
                holds: "returned",
            });
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name))
            sites.push({
                name: node.name,
                source: node.initializer,
                holds: "value",
            });
        else
            for (const leaf of bindingNameIdentifiers(node.name))
                sites.push({
                    name: leaf,
                    source: node.initializer,
                    holds: "member",
                });
    }
    // `for (const v of source)` binds a member of the source.
    if (
        ts.isForOfStatement(node) &&
        ts.isVariableDeclarationList(node.initializer)
    )
        for (const declaration of node.initializer.declarations)
            for (const leaf of bindingNameIdentifiers(declaration.name))
                sites.push({
                    name: leaf,
                    source: node.expression,
                    holds: "element",
                });
    for (const { target, stored, from } of writeSites(node)) {
        if (!ts.isIdentifier(target)) continue;
        if (stored)
            sites.push({ name: target, source: stored, holds: "value" });
        // A pattern leaf takes a member of what the assignment reads.
        else if (from)
            sites.push({ name: target, source: from, holds: "member" });
    }
    return sites;
}

/** One parsed file's alias sites, by node and in walk order. */
interface FileAliasSites {
    readonly byNode: ReadonlyMap<ts.Node, readonly AliasSite[]>;
    readonly ordered: readonly (readonly [ts.Node, readonly AliasSite[]])[];
}

/** @unjournaled Parsed syntax is immutable: each file's alias sites, kept. */
const fileAliasSites = new WeakMap<ts.SourceFile, FileAliasSites>();

/** The nodes of `file` (`sourceFileNodes`) that bind names, with their alias sites. */
function aliasSitesOf(file: ts.SourceFile): FileAliasSites {
    let sites = fileAliasSites.get(file);
    if (!sites) {
        const ordered: [ts.Node, readonly AliasSite[]][] = [];
        for (const node of sourceFileNodes(file)) {
            const found = aliasSites(node);
            if (found.length > 0) ordered.push([node, found]);
        }
        sites = { byNode: new Map(ordered), ordered };
        fileAliasSites.set(file, sites);
    }
    return sites;
}

/** The aliases one reached-node walk settled, and the files it read. */
interface SettledAliases {
    readonly aliases: Set<ts.Symbol>;
    readonly walked: ReadonlySet<ts.SourceFile>;
}

/**
 * @unjournaled Settled from the program alone (`programAliases`): by the
 * tracked symbol, then by the walk's clauses and starting files.
 */
const settledAliases = new WeakMap<ts.Symbol, Map<string, SettledAliases>>();

/** @unjournaled Parsed syntax is immutable: each file's node set, kept. */
const fileNodeSets = new WeakMap<ts.SourceFile, ReadonlySet<ts.Node>>();

function sourceFileNodeSet(file: ts.SourceFile): ReadonlySet<ts.Node> {
    let nodes = fileNodeSets.get(file);
    if (!nodes) {
        nodes = new Set(sourceFileNodes(file));
        fileNodeSets.set(file, nodes);
    }
    return nodes;
}

/** A reached set's analysis nodes (`sourceFileNodes`) grouped by file. */
interface ReachedByFile {
    readonly size: number;
    readonly nodes: ReadonlyMap<ts.SourceFile, readonly ts.Node[]>;
}

/**
 * @unjournaled One question's reached set, asked about each binding in
 * scope: grouped once, regrouped if it grew.
 */
const reachedGroups = new WeakMap<ReadonlySet<ts.Node>, ReachedByFile>();

function reachedByFile(
    reached: ReadonlySet<ts.Node>,
): ReadonlyMap<ts.SourceFile, readonly ts.Node[]> {
    const known = reachedGroups.get(reached);
    if (known?.size === reached.size) return known.nodes;
    const nodes = new Map<ts.SourceFile, ts.Node[]>();
    for (const node of reached) {
        const file = node.getSourceFile();
        if (!sourceFileNodeSet(file).has(node)) continue;
        let inFile = nodes.get(file);
        if (!inFile) nodes.set(file, (inFile = []));
        inFile.push(node);
    }
    reachedGroups.set(reached, { size: reached.size, nodes });
    return nodes;
}

/**
 * Visits, innermost first, each node enclosing one of `alias`'s names that
 * `seen` has not; true when `visit` answers true for one.
 */
function visitEnclosing(
    named: ReadonlyMap<ts.Symbol, readonly ts.Node[]>,
    alias: ts.Symbol,
    seen: Set<ts.Node>,
    visit: (node: ts.Node) => boolean,
): boolean {
    for (const occurrence of named.get(alias) ?? [])
        for (
            let node: ts.Node | undefined = occurrence;
            node && !seen.has(node);
            node = node.parent
        ) {
            seen.add(node);
            if (visit(node)) return true;
        }
    return false;
}

/**
 * The alias-set + fixed-point skeleton every inferred-mutation walk shares.
 *
 * Seeds the tracked set with the declared identifier's symbol, then rewalks
 * the whole source file until a pass adds no alias: a declaration or assignment
 * whose initializer `aliasingInitializer` accepts extends the set (queueing
 * another pass), and the first node `mutates` accepts ends the scan. What
 * counts as an alias-creating initializer and as a mutation site is the
 * per-kind half the callers keep — arrays and plain objects recognize
 * writes differently — and `mutates` may itself extend the set through
 * `addAlias` (the object walk follows call arguments into parameters).
 * A walk that tracks members too says through `aliasingMember` which name
 * a destructuring binds out of `source` (`const { b } = record`,
 * `[, s] = values`) holds one. A cross-file walk names its `files` and the
 * files each new alias adds; `aliasingReturn` makes a named function whose
 * `return` carries an alias one more alias (its calls hold the identity).
 * A walk whose `mutates` accepts only `reached` nodes, or only nodes naming
 * an alias (`occurrences`), and adds no alias settles the aliases from the
 * alias sites alone, then tests just those nodes: mutation is monotone in
 * the alias set, so the answer is the same.
 * When its aliasing clauses read only the program, `programAliases` names
 * them and the settled aliases are kept for the program's later scans.
 */
export function aliasedMutationScan(
    identifier: ts.Identifier,
    symbols: SymbolNames,
    walk: {
        readonly files?: {
            readonly initial: readonly ts.SourceFile[];
            readonly referencing: (
                symbol: ts.Symbol,
            ) => readonly ts.SourceFile[];
        };
        readonly aliasingReturn?: (
            expression: ts.Expression,
            scan: AliasedMutationScan,
        ) => boolean;
        readonly aliasingInitializer: (
            initializer: ts.Expression,
            scan: AliasedMutationScan,
        ) => boolean;
        readonly mutates: (node: ts.Node, scan: AliasedMutationScan) => boolean;
        readonly aliasingMember?: (
            source: ts.Expression,
            leaf: ts.Identifier,
            scan: AliasedMutationScan,
        ) => boolean;
        /**
         * `for (const leaf of source)`: whether the loop name holds a tracked
         * member. A walk whose aliases stand for the container itself (the
         * array walk) leaves it out: a loop over an array reads its elements.
         */
        readonly aliasingIteration?: (
            source: ts.Expression,
            leaf: ts.Identifier,
            scan: AliasedMutationScan,
        ) => boolean;
        /** The only nodes `mutates` accepts; it then adds no alias. */
        readonly reached?: ReadonlySet<ts.Node>;
        /**
         * The nodes naming each symbol in a file, for a walk whose `mutates`
         * accepts only a node whose subtree names an alias and adds no alias,
         * and whose aliasing clauses accept only a source naming one: the
         * aliases settle from the sites enclosing their names, then only the
         * nodes enclosing them are tested.
         */
        readonly occurrences?: (
            file: ts.SourceFile,
        ) => ReadonlyMap<ts.Symbol, readonly ts.Node[]>;
        /** Names aliasing clauses that read only the program (`reached` walks). */
        readonly programAliases?: string;
        /**
         * The only nodes `mutates` can accept, by their syntax alone (one
         * function for every walk of a kind): a whole-file walk tests those
         * and the alias sites, not every node.
         */
        readonly candidates?: (node: ts.Node) => boolean;
    },
): boolean {
    const initial = symbols.valueSymbol(identifier);
    if (!initial) return false;
    let aliases: Set<ts.Symbol> = new EmissionSet<ts.Symbol>([initial]);
    const source = identifier.getSourceFile();
    // The files the next pass reads: every one at first, then those that
    // reference an alias the last pass added.
    let pending = new Set(walk.files?.initial ?? [source]);
    let next = new Set<ts.SourceFile>();
    let settled = false;
    const scan: AliasedMutationScan = {
        namesAlias: (node) =>
            ts.isIdentifier(node) && aliases.has(symbols.valueSymbol(node)!),
        // A name answers itself; parsed source answers from its file's
        // names, and only a factory node, which no file holds, is walked.
        containsAlias: (node) => {
            if (ts.isIdentifier(node)) return scan.namesAlias(node);
            if (!isParsedSource(node))
                return someAnalysisNode(node, scan.namesAlias);
            const names = symbols.valueSymbolNames(node.getSourceFile());
            for (const alias of aliases)
                if (namesWithin(names.get(alias), node)) return true;
            return false;
        },
        holds: (symbol) => aliases.has(symbol),
        addAlias: (symbol) => {
            if (symbol && !aliases.has(symbol)) {
                if (settled)
                    throw new Error(
                        "A reached-node mutation walk added an alias after its aliases settled.",
                    );
                aliases.add(symbol);
                for (const file of walk.files?.referencing(symbol) ?? [source])
                    next.add(file);
            }
        },
    };
    const extend = (sites: readonly AliasSite[]): void => {
        for (const { name, source, holds } of sites) {
            const aliasing =
                holds === "value"
                    ? walk.aliasingInitializer(source, scan)
                    : holds === "member"
                      ? walk.aliasingMember?.(source, name, scan)
                      : holds === "element"
                        ? walk.aliasingIteration?.(source, name, scan)
                        : walk.aliasingReturn?.(source, scan);
            if (aliasing) scan.addAlias(symbols.valueSymbol(name));
        }
    };
    const { reached } = walk;
    const occurrences = reached ? undefined : walk.occurrences;
    if (reached || occurrences) {
        const key =
            walk.programAliases === undefined
                ? undefined
                : [
                      walk.programAliases,
                      ...[...pending].map((file) => file.fileName),
                  ].join("\0");
        const known =
            key === undefined
                ? undefined
                : settledAliases.get(initial)?.get(key);
        let walked: ReadonlySet<ts.SourceFile>;
        if (known) {
            aliases = known.aliases;
            walked = known.walked;
        } else {
            const files = new Set<ts.SourceFile>();
            // With `occurrences`, the sites read are those enclosing each
            // alias's names, once per alias and file; iterating the set
            // reaches the aliases its sites add.
            const read = new Map<ts.SourceFile, Set<ts.Symbol>>();
            const settleNamed = (
                file: ts.SourceFile,
                named: ReadonlyMap<ts.Symbol, readonly ts.Node[]>,
            ): void => {
                const { byNode } = aliasSitesOf(file);
                let done = read.get(file);
                if (!done) read.set(file, (done = new Set()));
                for (const alias of aliases) {
                    if (done.has(alias)) continue;
                    done.add(alias);
                    visitEnclosing(named, alias, new Set(), (node) => {
                        const sites = byNode.get(node);
                        if (sites) extend(sites);
                        return false;
                    });
                }
            };
            while (pending.size > 0) {
                for (const file of pending) {
                    files.add(file);
                    if (occurrences) settleNamed(file, occurrences(file));
                    else
                        for (const [, sites] of aliasSitesOf(file).ordered)
                            extend(sites);
                }
                pending = next;
                next = new Set();
            }
            walked = files;
            if (key !== undefined) {
                let byWalk = settledAliases.get(initial);
                if (!byWalk)
                    settledAliases.set(
                        initial,
                        (byWalk = new Map<string, SettledAliases>()),
                    );
                byWalk.set(key, { aliases: new Set(aliases), walked });
            }
        }
        settled = true;
        if (reached) {
            const byFile = reachedByFile(reached);
            for (const file of walked)
                for (const node of byFile.get(file) ?? [])
                    if (walk.mutates(node, scan)) return true;
            return false;
        }
        for (const file of walked) {
            const scanned = sourceFileNodeSet(file);
            const named = occurrences!(file);
            const tested = new Set<ts.Node>();
            for (const alias of aliases)
                if (
                    visitEnclosing(
                        named,
                        alias,
                        tested,
                        (node) => scanned.has(node) && walk.mutates(node, scan),
                    )
                )
                    return true;
        }
        return false;
    }
    while (pending.size > 0) {
        for (const file of pending) {
            const { byNode } = aliasSitesOf(file);
            for (const node of walk.candidates
                ? candidateNodes(file, walk.candidates)
                : sourceFileNodes(file)) {
                if (walk.mutates(node, scan)) return true;
                const sites = byNode.get(node);
                if (sites) extend(sites);
            }
        }
        pending = next;
        next = new Set();
    }
    return false;
}

/** @unjournaled Parsed syntax is immutable: each file's candidate nodes and alias sites per candidate rule, kept. */
const fileCandidates = new WeakMap<
    (node: ts.Node) => boolean,
    WeakMap<ts.SourceFile, readonly ts.Node[]>
>();

/** A file's nodes `candidates` accepts or an alias site sits at, in source order. */
function candidateNodes(
    file: ts.SourceFile,
    candidates: (node: ts.Node) => boolean,
): readonly ts.Node[] {
    let byFile = fileCandidates.get(candidates);
    if (!byFile) fileCandidates.set(candidates, (byFile = new WeakMap()));
    let nodes = byFile.get(file);
    if (!nodes) {
        const { byNode } = aliasSitesOf(file);
        nodes = sourceFileNodes(file).filter(
            (node) => candidates(node) || byNode.has(node),
        );
        byFile.set(file, nodes);
    }
    return nodes;
}

/**
 * The expression a supported function's own final `return` yields, if any.
 *
 * The one definition of "what this function returns": `irFor` reads it for the
 * IR's `returnExpression` and the snapshot predicate reads it for the value it
 * has to protect, so the two cannot drift apart.
 */
function finalReturnExpression(
    declaration: SupportedFunction,
): ts.Expression | undefined {
    const body = declaration.body;
    if (!body) return undefined;
    return ts.isBlock(body) ? finalReturn(body)?.expression : body;
}

/**
 * Conservatively determines whether an inlined call's returned value can be
 * moved by a later call in the same expression.
 *
 * The inline lowerer splices a call's returned expression at its use site while
 * emitting the body's statements where the call was, so the two are separated:
 * `set(next(), next(), next())` emits three counter advances and then reads the
 * counter three times, and every component takes the LAST state. Two conditions
 * have to hold together for that, and both are checked here, because either one
 * alone covers most reached functions:
 *
 * - the returned expression READS state that outlives one call — a binding the
 *   module declares above the function (what a returned closure keeps), or one
 *   of its own parameters, which passes by native reference; and
 * - the body WRITES such a binding.
 *
 * A return over the function's own locals is already snapshotted, because the
 * inline frame gives each call its own native storage for them. That is the
 * difference between the two PRNGs the corpus carries: mulberry32 returns an
 * expression over its own `t`, while scene 179's `seededRandom` returns one
 * over the captured `s`, and only the second needs the temporary.
 *
 * The read half is checked first: it walks one expression where the write half
 * walks the whole body and every callee's body, and it answers false often
 * enough to skip a fifth of those walks on doom and two thirds on racer.
 */
function returnedValueCanMove(
    checker: ts.TypeChecker,
    declaration: SupportedFunction,
    active: Set<SupportedFunction> = new EmissionSet<SupportedFunction>(),
): boolean {
    const body = declaration.body;
    const returnExpression = finalReturnExpression(declaration);
    if (!body || !returnExpression) return false;
    if (active.has(declaration)) return false;
    // State that outlives one inline frame. A name from outside the module --
    // `Math`, an imported intrinsic -- is not state this compiler can move at
    // all, which is what keeps `Math.hypot(x, y)` from reading as a write.
    const ownFile = declaration.getSourceFile();
    const namesSharedBinding = (identifier: ts.Identifier): boolean => {
        const declarations = resolvedSymbol(checker, identifier)?.declarations;
        if (!declarations || declarations.length === 0) return false;
        return declarations.some(
            (node) =>
                (ts.isVariableDeclaration(node) ||
                    ts.isBindingElement(node) ||
                    ts.isParameter(node)) &&
                node.getSourceFile() === ownFile &&
                ts.findAncestor(node, (n) => n === body) === undefined,
        );
    };
    if (!readsSharedBinding(returnExpression, namesSharedBinding)) {
        return false;
    }
    active.add(declaration);
    try {
        return writesSharedBinding(
            checker,
            body,
            (expression) => {
                const root = rootIdentifier(expression);
                // A computed target this walk cannot resolve is assumed shared.
                return !root || namesSharedBinding(root);
            },
            active,
        );
    } finally {
        active.delete(declaration);
    }
}

/** Whether an expression reads a binding `namesShared` recognizes. */
function readsSharedBinding(
    expression: ts.Expression,
    namesShared: (identifier: ts.Identifier) => boolean,
): boolean {
    return someAnalysisNode(
        expression,
        (node) => ts.isIdentifier(node) && namesShared(node),
        { names: "references" },
    );
}

/** Whether a function body writes through a root `isShared` recognizes. */
function writesSharedBinding(
    checker: ts.TypeChecker,
    body: ts.Node,
    isShared: (expression: ts.Expression) => boolean,
    active: Set<SupportedFunction>,
): boolean {
    const writes = someAnalysisNode(body, (node) => {
        if (writesThroughRoot(node, isShared, { checker, typed: true })) {
            return true;
        }
        if (ts.isCallExpression(node)) {
            const called = calledFunction(checker, node);
            if (called && returnedValueCanMove(checker, called, active)) {
                return true;
            }
        }
        return false;
    });

    return writes;
}

/**
 * Resolves an identifier to a reachable local function declaration and
 * validates the shared structural constraints (no generators, generics, or
 * rest parameters). Both the inline lowerer and the native data-function
 * lowerer resolve through this helper.
 */
export function resolveFunctionDeclaration(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
    fail: Fail,
): SupportedFunction | undefined {
    // A record property written in shorthand (`{ sync }`) resolves at
    // its own identifier to the literal's property symbol, so the
    // shorthand's value symbol is what names the function it refers to.
    const target = resolvedSymbol(checker, identifier);
    if (!target) {
        return undefined;
    }
    let declaration: SupportedFunction | undefined;
    for (const candidate of target.declarations ?? []) {
        declaration = functionOfDeclaration(candidate);
        if (declaration) break;
    }
    if (!declaration) {
        return undefined;
    }
    for (const parameter of declaration.parameters) {
        if (
            !ts.isIdentifier(parameter.name) &&
            !ts.isArrayBindingPattern(parameter.name) &&
            !ts.isObjectBindingPattern(parameter.name)
        ) {
            fail(
                parameter,
                "User-function parameters must be identifiers or binding patterns.",
            );
        }
        if (
            parameter.dotDotDotToken &&
            (ts.isObjectBindingPattern(parameter.name) ||
                parameter !==
                    declaration.parameters[declaration.parameters.length - 1])
        ) {
            fail(
                parameter,
                "A rest parameter is the last parameter and an identifier or array pattern.",
            );
        }
    }
    return declaration;
}

/**
 * The lanes a function's tuple rest parameter is, each an ordinary
 * trailing parameter of a signature that spells them rather than a packed
 * array: a fixed tuple's elements always, one with optional elements' when
 * the body only forwards it (`restOnlyForwarded`). Undefined for any other
 * final parameter.
 */
function tupleRestLanes(
    checker: ts.TypeChecker,
    dataTypes: TypeParameterResolver,
    declaration: ts.SignatureDeclaration,
): readonly unknown[] | undefined {
    const last = declaration.parameters.at(-1);
    if (!last?.dotDotDotToken) return undefined;
    // A generic rest (`...args: Args`) is the tuple its type argument names.
    const type = dataTypes.resolveTypeParameter(
        checker.getTypeAtLocation(last),
    );
    return (
        fixedTupleElements(checker, type) ??
        (restOnlyForwarded(checker, last, declaration)
            ? boundedTupleElements(checker, type)
            : undefined)
    );
}

/** Whether a function literal's final parameter is a rest parameter of tuple lanes (`tupleRestLanes`). */
export function hasTupleRestLanes(
    checker: ts.TypeChecker,
    dataTypes: TypeParameterResolver,
    declaration: ts.Node,
): boolean {
    return (
        isSupportedFunction(declaration) &&
        tupleRestLanes(checker, dataTypes, declaration) !== undefined
    );
}

/** The type arguments in force (`DataTypeRegistry.resolveTypeParameter`). */
type TypeParameterResolver = Pick<DataTypeRegistry, "resolveTypeParameter">;

/**
 * Resolve only a function this lowerer could call directly, without turning a
 * speculative probe into the diagnostic site.
 *
 * Some local calls are consumed by an earlier source-shape lowerer (compressed
 * JSON is one); those declarations may deliberately use language outside the
 * generic user-function surface.  Recursive-group discovery needs to ignore
 * them and let the real call dispatch decide, while an actually reached
 * unsupported call still fails through `resolveFunctionDeclaration` itself.
 * The generation-time Canvas2D probe asks the same question — "is this a
 * declaration the lowerers could accept?" — so it resolves through here too.
 * The strict form's fail contract stays `never`; this wrapper is the one
 * probe shape, converting the refusal into an undefined result.
 */
export function tryResolveFunctionDeclaration(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): SupportedFunction | undefined {
    const unsupported = {};
    try {
        return resolveFunctionDeclaration(checker, identifier, () => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- Private identity sentinel for this speculative probe, not an emitted error.
            throw unsupported;
        });
    } catch (error) {
        if (error === unsupported) return undefined;
        throw error;
    }
}

/** The function a callback value runs: its literal, or the one its name resolves to. */
export function callbackFunction(
    checker: ts.TypeChecker,
    value: Value,
):
    | Exclude<NonNullable<Value["callbackDeclaration"]>, ts.Identifier>
    | SupportedFunction
    | undefined {
    const declaration = value.callbackDeclaration;
    return declaration && ts.isIdentifier(declaration)
        ? tryResolveFunctionDeclaration(checker, declaration)
        : declaration;
}

/**
 * A function the program only runs in place, synchronously: invoked where
 * it is written, or only ever called by name.
 */
function runsOnlyInPlace(
    program: ts.Program,
    checker: ts.TypeChecker,
    fn: SupportedFunction,
): boolean {
    if (isAsyncFunction(fn) || isGeneratorFunction(fn)) return false;
    const site = outermostWrapper(fn);
    return (
        (ts.isCallExpression(site.parent) && site.parent.expression === site) ||
        onlyDirectCalls(program, checker, fn) !== undefined
    );
}

/**
 * @unjournaled Whether a function's recursive group lets storage escape
 * (`recursiveStorageEscapes`): a function of the checked program, kept
 * across replays and rollbacks.
 */
const groupEscapes = new WeakMap<
    ts.Program,
    WeakMap<SupportedFunction, boolean>
>();

/**
 * Whether a recursive callback's heap `std::function` object can be
 * referenced after the scope that emitted its storage returns.
 *
 * The storage is reachable only through the bindings that exist while the
 * recursive bodies are generated, so the escape surface is the members'
 * own bodies plus every function or constructor inlined into them (an
 * inlined body resolves the same canonical symbol the binding was made
 * under). Within that surface, a reference that is the callee of a direct
 * call runs while the emitting scope is still on the stack, so the owner
 * local already covers it. Any other reference can outlive the scope: a
 * member passed as a value (`setTimeout(tick, 700)` invokes the object
 * after the scope returned) or any reference inside a nested closure,
 * which may itself be retained.
 *
 * A function nested there that the program only calls in place, and
 * synchronously, runs at its calls: its body is scanned where each call
 * is, not where it is declared.
 *
 * Member references resolve through `tryResolveFunctionDeclaration` -- the
 * resolver `directCalls` builds recursive groups with -- so this walk
 * cannot disagree with group discovery about what a member reference is,
 * and inlined callees follow `getResolvedSignature` exactly as
 * `returnedValueCanMove` follows them. Resolution only runs for
 * identifiers whose position is not already safe.
 */
function recursiveStorageEscapes(
    program: ts.Program,
    checker: ts.TypeChecker,
    members: ReadonlySet<SupportedFunction>,
    regions: readonly ts.Node[],
): boolean {
    const visited = [
        new EmissionSet<ts.Node>(),
        new EmissionSet<ts.Node>(),
    ] as const;
    let escapes = false;
    const scan = (root: ts.Node, foreign: boolean): void => {
        const seen = visited[foreign ? 1 : 0];
        if (escapes || seen.has(root)) return;
        seen.add(root);
        const found = findAnalysisNodeWithState(
            root,
            foreign,
            (node, nested) => {
                if (
                    node !== root &&
                    isSupportedFunction(node) &&
                    !members.has(node) &&
                    runsOnlyInPlace(program, checker, node)
                )
                    return "skip";
                if (ts.isIdentifier(node)) {
                    const parent = node.parent;
                    const directCallee =
                        !nested &&
                        ts.isCallExpression(parent) &&
                        parent.expression === node;
                    if (!referenceSite(node) || directCallee) return false;
                    const resolved = tryResolveFunctionDeclaration(
                        checker,
                        node,
                    );
                    return resolved !== undefined && members.has(resolved);
                }
                if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
                    const called = ts.isNewExpression(node)
                        ? calledDeclaration(checker, node)
                        : calledFunction(checker, node);
                    if (
                        called &&
                        (ts.isConstructorDeclaration(called) ||
                            (isSupportedFunction(called) &&
                                !members.has(called))) &&
                        called.body !== undefined
                    ) {
                        scan(called.body, nested);
                    }
                }
                return escapes;
            },
            (node, nested) =>
                nested ||
                (node !== root &&
                    ts.isFunctionLike(node) &&
                    !(isSupportedFunction(node) && members.has(node))),
        );
        if (found) escapes = true;
    };
    for (const region of regions) {
        scan(region, false);
        if (escapes) break;
    }
    return escapes;
}

/**
 * @unjournaled Whether a recursive callback lets storage escape the
 * function body that declares it (`recursiveCallbackStorageEscapes`): a
 * function of the checked program, kept across replays and rollbacks.
 */
const callbackEscapes = new WeakMap<
    ts.Program,
    WeakMap<ts.ArrowFunction | ts.FunctionExpression, boolean>
>();

/**
 * {@link recursiveStorageEscapes} of a recursive callback over `body`, the
 * function body that declares it: the verdict depends only on source
 * shape, so it is computed once per program.
 */
export function recursiveCallbackStorageEscapes(
    program: ts.Program,
    checker: ts.TypeChecker,
    callback: ts.ArrowFunction | ts.FunctionExpression,
    body: ts.Node,
): boolean {
    let known = callbackEscapes.get(program);
    if (!known) callbackEscapes.set(program, (known = new WeakMap()));
    let escapes = known.get(callback);
    if (escapes === undefined) {
        escapes = recursiveStorageEscapes(
            program,
            checker,
            new EmissionSet<SupportedFunction>([callback]),
            [body],
        );
        known.set(callback, escapes);
    }
    return escapes;
}

interface UserFunctionParameterIr {
    declaration: ts.ParameterDeclaration;
    name: ts.BindingName;
    type: ts.Type;
}

interface UserFunctionIr {
    declaration: SupportedFunction;
    name: string;
    parameters: UserFunctionParameterIr[];
    statements: readonly ts.Statement[];
    returnExpression?: ts.Expression | undefined;
    needsWrapper: boolean;
    needsValueLambda: boolean;
    needsLocalNative: boolean;
    /**
     * The call's returned scalar must be pinned before the next call moves it.
     *
     * It rides the IR rather than being recomputed in `lower()` because
     * `irFor` caches per declaration while `lower()` runs per call site: the
     * walk behind it then runs once per function (measured: 356 walks for 356
     * distinct declarations across the corpus) instead of once per call. A
     * recursive group omits it -- those lower to real native functions whose
     * return already lands in a local.
     */
    returnNeedsSnapshot?: boolean;
}

/** The function a refusal names: its source name, else the lowering's hint (`callback`). */
function refusalName(ir: UserFunctionIr): string {
    return sourceFunctionName(ir.declaration) ?? ir.name;
}

/**
 * A shared native body cannot represent this call, so its caller lowers it
 * inline. The message names why, for a caller that has no inline form.
 */
class SharedCallRequiresInline extends Error {}

const reflectingObjectMethods = new EmissionSet([
    "assign",
    "defineProperty",
    "defineProperties",
    "setPrototypeOf",
]);

/**
 * The record fields a shared callee's reached code may reassign, by
 * property name, or undefined when it reaches a callee whose writes this
 * walk cannot see. Calls through the argument's own callback fields
 * (`fieldCallbacks`) reach those callbacks, walked as `roots`.
 */
function reassignedRecordFields(
    checker: ts.TypeChecker,
    roots: readonly SupportedFunction[],
    fieldCallbacks: ReadonlySet<string>,
): ReadonlySet<string> | undefined {
    const fields = new EmissionSet<string>();
    const walked = new EmissionSet<ts.Node>();
    const pending: ts.FunctionLikeDeclaration[] = [...roots];
    let opaque = false;
    const reassigns = (target: ts.Expression): void => {
        const node = unwrapExpression(target);
        if (
            !ts.isPropertyAccessExpression(node) &&
            !ts.isElementAccessExpression(node)
        )
            return;
        const key = accessKey(node);
        if (key !== undefined) {
            fields.add(key);
            return;
        }
        // An indexed collection write changes contents, not a field.
        const owner = checker.getNonNullableType(
            checker.getTypeAtLocation(node.expression),
        );
        if (
            checker.getIndexInfoOfType(owner, ts.IndexKind.String) ||
            !checker.getIndexInfoOfType(owner, ts.IndexKind.Number)
        )
            opaque = true;
    };
    const follow = (declaration: ts.Declaration | undefined): void => {
        if (
            declaration &&
            ts.isFunctionLike(declaration) &&
            "body" in declaration &&
            declaration.body
        )
            pending.push(declaration);
    };
    while (pending.length > 0 && !opaque) {
        const declaration = pending.pop()!;
        if (walked.has(declaration) || !declaration.body) continue;
        walked.add(declaration);
        forEachAnalysisNode(
            declaration.body,
            (node) => {
                const writes = writeSites(node);
                for (const { target } of writes) reassigns(target);
                if (
                    writes.length === 0 &&
                    ts.isPropertyAccessExpression(node)
                ) {
                    for (const accessor of memberAccessors(
                        checker,
                        node,
                        "either",
                    ))
                        follow(accessor);
                }
                if (!ts.isCallExpression(node) && !ts.isNewExpression(node))
                    return;
                const callee = namedMember(
                    checker,
                    unwrapExpression(node.expression),
                );
                const called = calledDeclaration(checker, node);
                if (called && called.getSourceFile().isDeclarationFile) {
                    if (
                        callee &&
                        reflectingObjectMethods.has(callee.name) &&
                        libraryGlobal(checker, callee.expression) === "Object"
                    )
                        opaque = true;
                    return;
                }
                if (
                    called &&
                    ts.isFunctionLike(called) &&
                    "body" in called &&
                    called.body
                ) {
                    follow(called);
                    return;
                }
                if (!callee || !fieldCallbacks.has(callee.name)) opaque = true;
            },
            { types: "skip" },
        );
    }
    return opaque ? undefined : fields;
}

/** A represented dynamic result must keep its storage across every return path. */
class DynamicReturnRequiresStorage extends Error {}

export interface UserFunctionContext
    extends
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "valueOverrides"
            | "conditionOverrides"
            | "absenceTags"
            | "requireDefaultEngine"
            | "sourceFile"
            | "speculating"
            | "classLowerer"
            | "callbacks"
            | "evaluationOrder"
            | "cppString"
            | "options"
            | "asyncActivations"
            | "withOwnedCallbackBody"
            | "checker"
            | "symbols"
            | "program"
            | "dataTypes"
            | "dataLowerer"
            | "useNativeValue"
            | "hasNativeBinding"
            | "compileValue"
            | "unwrap"
            | "emitExpressionAsStatement"
            | "emitDiscardedValue"
            | "sharedClosures"
            | "functionEmissionScope"
            | "activeThis"
            | "canShareFunctionBody"
            | "canReplaySharedCallEffects"
            | "emitReusableNativeBody"
            | "reachesOpaqueCallee"
            | "reachesOnlyClosedEffects"
            | "requiresStaticDataIteration"
            | "probeEmission"
            | "keptEmission"
            | "transaction"
            | "runGenerationFunction"
            | "conditions"
            | "withRecordScopes"
            | "browserErasure"
            | "isInFrameCallback"
            | "compileForDataSink"
            | "compileStoredDataFunction"
            | "dataValue"
            | "emitStatement"
            | "statementTerminatesAfterLowering"
            | "emitFallOffEnd"
            | "bindings"
            | "platformDocumentHidden"
            | "declarations"
            | "allocateUserFunctionPrefix"
            | "allocateTemporaryCppName"
            | "reachJsData"
            | "captureEmittedLines"
            | "enterRuntimeControlFlow"
            | "leaveRuntimeControlFlow"
            | "emitNativeCallbackStorage"
            | "emitInlinedBody"
            | "emitUnderJumpOwners"
            | "beginNativeFunctionBody"
            | "endNativeFunctionBody"
            | "registerNativeBinding"
            | "registerNativeBindingType"
            | "registerNativeConstBinding"
            | "registerNativeTemporary"
            | "nativeEmission"
            | "captureManagedClosureLines"
            | "capturedEngineOwnerIdentity"
            | "sourceProfileScopeDeclarations"
            | "callbackIdentity"
            | "hasCallbackIdentity"
            | "emit"
            | "increaseIndent"
            | "decreaseIndent"
            | "fail"
        > {
    /** The document-hidden flag platform callbacks read, while one is lowered. */
    platformDocumentHiddenCpp: string | undefined;
}

/**
 * The browser-only nullable fallback shape two success-path matchers share:
 * a body that is one `try` whose catch is `return null` and whose try block
 * ends in a `return <expression>`. What each matcher then checks is only its
 * own returned expression.
 */
function nullFallbackTryShape(
    declaration: ts.FunctionLikeDeclaration,
):
    | { tryStatements: readonly ts.Statement[]; returned: ts.Expression }
    | undefined {
    const body = declaration.body;
    if (!body || !ts.isBlock(body) || body.statements.length !== 1) {
        return undefined;
    }
    const statement = body.statements[0];
    if (
        !statement ||
        !ts.isTryStatement(statement) ||
        statement.finallyBlock ||
        !statement.catchClause
    ) {
        return undefined;
    }
    const catchStatements = statement.catchClause.block.statements;
    const catchReturn = catchStatements[0];
    if (
        catchStatements.length !== 1 ||
        !catchReturn ||
        !ts.isReturnStatement(catchReturn) ||
        catchReturn.expression?.kind !== ts.SyntaxKind.NullKeyword
    ) {
        return undefined;
    }
    const returned = statement.tryBlock.statements.at(-1);
    if (!returned || !ts.isReturnStatement(returned) || !returned.expression) {
        return undefined;
    }
    return {
        tryStatements: statement.tryBlock.statements,
        returned: returned.expression,
    };
}

/** The primitives generation knows of a record's fields, by source name. */
type KnownPrimitives = Readonly<
    Record<
        string,
        Pick<Value, "staticNumber" | "staticBoolean" | "staticString">
    >
>;

/**
 * The shape a survey tells calls of one body apart by (`loweredBefore`): how
 * many arguments a call supplies and each one's kind of value and data.
 */
function argumentShape(argumentValues: readonly Value[]): string {
    return argumentValues
        .map((value) =>
            value.kind === "data"
                ? `data:${value.dataType?.kind ?? ""}`
                : value.kind,
        )
        .join(",");
}

/**
 * What a strict compile keys a shared body's specialization by, that a
 * survey's probe compares to reuse an earlier probe's lowering of it
 * (`probedSharedBodies`): its parameter types, and by identity its
 * compile-time arguments, the bindings it reads and its receiver. Identical
 * inputs are equal ones, so a reuse is one a strict compile makes.
 */
interface ProbedSpecialization {
    readonly parameterTypes: readonly (DataType | undefined)[];
    readonly captured: readonly (Value | undefined)[];
    readonly dependencies: readonly unknown[];
    readonly receiver: unknown;
}

/** A shared body a survey's probe lowered: its specialization, and the statements its lowering began. */
interface ProbedSharedBody {
    readonly inputs: ProbedSpecialization;
    readonly value: Value;
    readonly returnMetadata: Value | undefined;
    readonly statements: readonly ts.Statement[];
}

function sameProbedSpecialization(
    left: ProbedSpecialization,
    right: ProbedSpecialization,
): boolean {
    const same = (a: unknown, b: unknown): boolean =>
        Array.isArray(a) && Array.isArray(b)
            ? a.length === b.length &&
              a.every((part, index) => part === b[index])
            : a === b;
    return (
        left.receiver === right.receiver &&
        left.captured.length === right.captured.length &&
        left.captured.every(
            (value, index) => value === right.captured[index],
        ) &&
        left.parameterTypes.length === right.parameterTypes.length &&
        left.parameterTypes.every((type, index) => {
            const other = right.parameterTypes[index];
            return type && other ? dataTypesEqual(type, other) : type === other;
        }) &&
        left.dependencies.length === right.dependencies.length &&
        left.dependencies.every((dependency, index) =>
            same(dependency, right.dependencies[index]),
        )
    );
}

export class UserFunctionLowerer {
    /**
     * Whether a recursive node parameter takes the runtime SceneNode slot.
     * @unjournaled Set around one retried recursive group's compile.
     */
    private nodeSlots = false;
    /**
     * Per recursive group root, the argument kinds whose plain form refused,
     * so later calls try node slots first.
     * @unjournaled An attempt order only; both forms stay checked.
     */
    private readonly plainGroupRefusals = new WeakMap<
        SupportedFunction,
        Set<string>
    >();
    /** @unjournaled Immutable source references; independent of emitted bindings and replay. */
    private readonly argumentsReferences = new WeakMap<
        SupportedFunction,
        ts.Identifier | null
    >();
    private readonly invocations = new EmissionMap<
        SupportedFunction,
        {
            call: ts.CallExpression;
            arguments: readonly Value[];
            /** The scope binding the call's parameters. */
            scope: object;
        }
    >();

    public invocationFor(
        declaration: SupportedFunction,
    ): { call: ts.CallExpression; arguments: readonly Value[] } | undefined {
        return this.invocations.get(declaration);
    }

    /**
     * The argument the innermost active inlined call of a function passed
     * the read-only parameter an identifier reads, when the identifier sits
     * in that function's own body and reads that call's binding. The
     * argument is the call site's expression: it is returned only when it
     * names nothing the function declares and no invocation context, so it
     * reads the same bindings from inside the body. With `held` `"object"`
     * the parameter may be written through: it is only never rebound, so
     * the name still holds the argument's object.
     */
    public inlinedArgument(
        identifier: ts.Identifier,
        scopeOf: (identifier: ts.Identifier) => object | undefined,
        held: "value" | "object" = "value",
    ): ts.Expression | undefined {
        const parameter = resolvedSymbol(
            this.checker,
            identifier,
        )?.valueDeclaration;
        const declaration = parameter?.parent;
        if (
            !parameter ||
            !ts.isParameter(parameter) ||
            !ts.isIdentifier(parameter.name) ||
            parameter.dotDotDotToken ||
            !isSupportedFunction(declaration) ||
            ts.findAncestor(identifier.parent, ts.isFunctionLike) !==
                declaration
        )
            return undefined;
        const invocation = this.invocations.get(declaration);
        const index = declaration.parameters.indexOf(parameter);
        const argument = invocation?.call.arguments[index];
        if (
            !invocation ||
            !argument ||
            scopeOf(identifier) !== invocation.scope ||
            calledDeclaration(this.checker, invocation.call) !== declaration ||
            invocation.call.arguments
                .slice(0, index + 1)
                .some(ts.isSpreadElement) ||
            (held === "object"
                ? parameterIsRebound(this.checker, declaration, parameter.name)
                : !parameterIsReadOnly(
                      this.checker,
                      declaration,
                      parameter.name,
                  ))
        )
            return undefined;
        const foreign = someAnalysisNode(
            argument,
            (node) => {
                if (
                    node.kind === ts.SyntaxKind.ThisKeyword ||
                    node.kind === ts.SyntaxKind.SuperKeyword ||
                    (ts.isMetaProperty(node) &&
                        node.keywordToken === ts.SyntaxKind.NewKeyword)
                )
                    return true;
                if (!ts.isIdentifier(node)) return false;
                const binding = resolvedSymbol(
                    this.checker,
                    node,
                )?.valueDeclaration;
                return binding
                    ? ts.findAncestor(
                          binding,
                          (owner) => owner === declaration,
                      ) !== undefined
                    : node.text === "arguments";
            },
            { types: "skip", names: "references" },
        );
        return foreign ? undefined : argument;
    }

    private readonly directCallCache = new EmissionMap<
        SupportedFunction,
        ReadonlySet<SupportedFunction>
    >();
    private readonly recursiveGroupCache = new EmissionMap<
        SupportedFunction,
        readonly SupportedFunction[] | null
    >();
    private readonly emittedRecursiveGroups = new FunctionSpecializations<{
        value: Value;
        returnMetadata: Value | undefined;
    }>();
    /** @unjournaled An identity token; never written. */
    private readonly sharedBodyScope = {};
    /**
     * Specializations whose shared body declined.
     * @unjournaled The decline outlives the rolled-back probe that discovered it.
     */
    private readonly declinedSharedBodies = new Map<ts.Node, Set<string>>();
    /**
     * The shared bodies a survey's probes lowered, by the survey's epoch
     * (`speculativeEpoch`) and body, each with its specialization's inputs
     * and the statements its lowering began.
     * @unjournaled A probe that rolls back leaves what it lowered for a
     * later probe on the same storage, as a strict lowering's specialization
     * leaves it for a later call.
     */
    private readonly probedSharedBodies = new WeakMap<
        object,
        Map<ts.Node, ProbedSharedBody[]>
    >();
    private readonly readsReceiverCache = new EmissionMap<
        SupportedFunction,
        boolean
    >();

    private readsReceiver(root: SupportedFunction): boolean {
        const cached = this.readsReceiverCache.get(root);
        if (cached !== undefined) return cached;
        const seen = new Set<SupportedFunction>();
        const visit = (declaration: SupportedFunction): boolean => {
            if (seen.has(declaration)) return false;
            seen.add(declaration);
            return (
                (declaration.body !== undefined &&
                    someAnalysisNode(
                        declaration.body,
                        // `super.m()` runs on the receiver as `this.m()` does.
                        (node) =>
                            node.kind === ts.SyntaxKind.ThisKeyword ||
                            node.kind === ts.SyntaxKind.SuperKeyword,
                        { types: "skip" },
                    )) ||
                [...this.directCalls(declaration)].some(visit)
            );
        };
        const result = visit(root);
        this.readsReceiverCache.set(root, result);
        return result;
    }

    private readonly cache = new EmissionMap<
        SupportedFunction,
        UserFunctionIr
    >();
    /**
     * Declarations whose stored lowering is in progress. A use inside
     * their own body that lowers them again -- a stored value reaching a
     * sink its storage cannot serve -- would never end, so it refuses.
     */
    private readonly loweringStoredDataFunctions =
        new EmissionSet<SupportedFunction>();

    private readonly activeStoredDataFunctions = new EmissionMap<
        SupportedFunction,
        {
            cpp: string;
            dataType: DataType & { kind: "function" };
        }
    >();
    private readonly active = new EmissionSet<SupportedFunction>();
    /**
     * Call sites whose inlined bodies are being lowered in the native body
     * being emitted.
     * @unjournaled Replaced and restored around one stored function's lowering.
     */
    private activeCallSites = new EmissionSet<ts.Node>();
    private readonly scalarResults = new FunctionSpecializations<
        Pick<Value, "staticNumber" | "staticBoolean" | "staticString">
    >();

    public constructor(private readonly checker: ts.TypeChecker) {}

    /**
     * A call's native result with the fields generation knows of the record
     * literal the body returns: a probe of the body's inline lowering with
     * the call's arguments, captured at the return expression's evaluation,
     * before mutable storage erases them. Only primitives are copied, of the
     * record and of a current record one of its fields holds, and a field
     * holding one is present, as is the result; every read still uses the
     * call's own result, held once. Unchanged where the body can return
     * early or writes storage, its record has accessors, or the probe knows
     * nothing.
     */
    public withReturnedRecordFacts(
        context: UserFunctionContext,
        ir: UserFunctionIr | SupportedFunction,
        call: ts.Node,
        argumentValues: readonly Value[] | undefined,
        returnType: DataType | undefined,
        result: Value,
    ): Value {
        if (!("statements" in ir)) {
            const name =
                ir.name && ts.isIdentifier(ir.name) ? ir.name.text : "";
            ir = this.irFor(ir, name, (node, message) =>
                context.fail(node, message),
            );
        }
        const recordReturn =
            ir.returnExpression && context.unwrap(ir.returnExpression);
        if (
            returnType?.kind !== "struct" ||
            !recordReturn ||
            !ts.isObjectLiteralExpression(recordReturn) ||
            firstReturn(ir.statements) ||
            [...ir.statements, recordReturn].some((node) =>
                context.evaluationOrder.writesStorage(node),
            )
        )
            return result;
        const fields = context.dataTypes.structFields(
            returnType.name,
            call,
            "accessors",
        );
        if (fields.some((field) => field.accessor)) return result;
        const declared = ir;
        const primitivesOf = (record: Value): KnownPrimitives =>
            Object.fromEntries(
                Object.entries(record.recordProperties ?? {})
                    .filter(([, field]) => !field.parameterBinding)
                    .map(([name, field]) => [name, scalarFacts(field)]),
            );
        let facts: KnownPrimitives | undefined;
        // The primitives of a current record a field holds, by field.
        let nestedFacts: Readonly<Record<string, KnownPrimitives>> = {};
        let ownKeys: readonly string[] | undefined;
        try {
            context.probeEmission(() => {
                const values =
                    argumentValues ??
                    (ts.isCallExpression(call)
                        ? call.arguments.map((argument) =>
                              context.compileValue(argument),
                          )
                        : []);
                this.lower(
                    context,
                    declared,
                    values,
                    call,
                    false,
                    undefined,
                    (value) => {
                        if (!context.bindings.recordPropertiesAreCurrent(value))
                            return;
                        ownKeys = Object.keys(value.recordProperties ?? {});
                        facts = primitivesOf(value);
                        nestedFacts = Object.fromEntries(
                            Object.entries(value.recordProperties ?? {})
                                .filter(
                                    ([, field]) =>
                                        field.recordProperties !== undefined &&
                                        !field.parameterBinding &&
                                        context.bindings.recordPropertiesAreCurrent(
                                            field,
                                        ),
                                )
                                .map(([name, field]) => [
                                    name,
                                    primitivesOf(field),
                                ]),
                        );
                    },
                );
                return undefined;
            });
        } catch (error) {
            if (!(error instanceof CompileError)) throw error;
            return result;
        }
        const captured = facts;
        // A key the literal states with a value that cannot be absent is
        // present, as is a field holding a known primitive.
        const stated = new Set(presentLiteralKeys(this.checker, recordReturn));
        const knownPresent = (name: string): boolean =>
            stated.has(name) || Object.keys(captured?.[name] ?? {}).length > 0;
        if (!captured || !ownKeys || !ownKeys.some(knownPresent)) return result;
        const present = new Set(ownKeys);
        // The result is read once per field: a call expression is held.
        const held = cppIdentifierPattern.test(result.cpp)
            ? result
            : context.bindings.pinValueToTemporary(
                  result,
                  "function_result",
                  ts.isExpression(call) ? call : undefined,
              );
        // The body's one return is its literal, so the result holds an object.
        if (presenceFlagCpp(held) !== undefined)
            writable(held).optionalFoundCpp = "true";
        // A record a field holds knows the fields holding a primitive, each
        // present.
        const knownLeaves = (
            cpp: string,
            struct: string,
            known: KnownPrimitives,
        ): Record<string, Value> => {
            const fieldAccess = context.dataTypes.memberAccess(struct);
            return Object.fromEntries(
                context.dataTypes
                    .structFields(struct, call, "accessors")
                    .filter(
                        (field) =>
                            !field.accessor &&
                            Object.keys(known[field.sourceName] ?? {}).length >
                                0,
                    )
                    .map((field) => [
                        field.sourceName,
                        {
                            ...context.dataLowerer.leafValue(
                                `${cpp}${fieldAccess}${field.name}`,
                                field.type,
                            ),
                            ...known[field.sourceName],
                            optionalFoundCpp: "true",
                        },
                    ]),
            );
        };
        const access = context.dataTypes.memberAccess(returnType.name);
        writable(held).recordProperties = Object.fromEntries(
            fields
                .filter((field) => present.has(field.sourceName))
                .map((field) => {
                    const cpp = `${held.cpp}${access}${field.name}`;
                    const value: Value = {
                        ...context.dataLowerer.leafValue(cpp, field.type),
                        ...captured[field.sourceName],
                        ...(knownPresent(field.sourceName)
                            ? { optionalFoundCpp: "true" }
                            : {}),
                    };
                    const nested = nestedFacts[field.sourceName];
                    if (nested && field.type.kind === "struct")
                        writable(value).recordProperties = knownLeaves(
                            cpp,
                            field.type.name,
                            nested,
                        );
                    return [field.sourceName, value];
                }),
        );
        // The literal's keys are the record's whole key set only where no
        // spread or prototype member may add one or leave one out.
        if (
            objectLiteralMembers(recordReturn).every(
                (member) => member.kind !== "spread" && member.kind !== "proto",
            )
        )
            writable(held).recordOwnKeys = ownKeys;
        return held;
    }

    /** Preserve closed scalar results before hoisting would discard their value. */
    public tryCompileStaticResult(
        context: UserFunctionContext,
        call: ts.CallExpression,
        identifier: ts.Identifier,
    ): Value | undefined {
        const declaration = resolveFunctionDeclaration(
            this.checker,
            identifier,
            (node, message) => context.fail(node, message),
        );
        if (
            !declaration ||
            this.active.has(declaration) ||
            declaration.typeParameters?.length ||
            restParameterIndex(declaration) !== undefined
        )
            return undefined;
        const signature = this.checker.getSignatureFromDeclaration(declaration);
        const returned =
            signature && this.checker.getReturnTypeOfSignature(signature);
        const flags = returned?.flags;
        const stringResult =
            returned !== undefined && holdsOnly(returned, ["string"]);
        const nullableScalarResult =
            returned?.isUnion() === true &&
            isNullable(returned) &&
            holdsOnly(returned, [
                "string",
                "number",
                "boolean",
                "null",
                "undefined",
            ]);
        if (
            flags === undefined ||
            (!stringResult &&
                !nullableScalarResult &&
                valueKindOf(returned!) !== "boolean")
        )
            return undefined;
        const knownArgument = (value: Value): boolean =>
            stringResult
                ? generationKnownStringArgument(value) ||
                  (value.kind === "record" &&
                      context.bindings.recordPropertiesAreCurrent(value) &&
                      Object.values(value.recordProperties ?? {}).some(
                          generationKnownPrimitive,
                      ))
                : generationKnownPrimitive(value);
        if (
            call.arguments.some((argument) => {
                const node = unwrapExpression(argument);
                const bound = ts.isIdentifier(node)
                    ? context.bindings.lookupOptional(node)
                    : undefined;
                return bound !== undefined && !knownArgument(bound);
            })
        )
            return undefined;
        try {
            return context.probeEmission(() => {
                const ir = this.irFor(
                    declaration,
                    identifier.text,
                    (node, message) => context.fail(node, message),
                );
                this.validateCall(context, call, ir, (node, message) =>
                    context.fail(node, message),
                );
                const values = this.argumentValues(context, call, ir);
                if (!values.every((value) => knownArgument(value)))
                    return undefined;
                const value = this.lower(context, ir, values, call);
                if (
                    value.staticBoolean !== undefined ||
                    value.staticString !== undefined ||
                    (nullableScalarResult &&
                        (value.kind === "json-null" ||
                            value.staticNumber !== undefined))
                )
                    return value;
                if (
                    stringResult &&
                    this.canExecuteStringHelper(context, declaration)
                ) {
                    // The native lowering above owns argument effects. A pure
                    // builder can recover text lost through its local storage.
                    const scalars = values.map((argument) =>
                        argument.parameterBinding
                            ? undefined
                            : (argument.staticString ??
                              argument.staticNumber ??
                              argument.staticBoolean),
                    );
                    if (scalars.every((argument) => argument !== undefined)) {
                        const text = context.runGenerationFunction(
                            declaration,
                            scalars,
                            `String helper '${identifier.text}'`,
                        );
                        if (typeof text === "string")
                            return { ...value, staticString: text };
                    }
                }
                return undefined;
            });
        } catch (error) {
            // Declining this optional specialization leaves the ordinary native
            // or inline path responsible for reached-source diagnostics.
            if (!(error instanceof CompileError)) throw error;
            return undefined;
        }
    }

    /** Optional eager folding runs frame-local code, without loops or recursion. */
    private canExecuteStringHelper(
        context: UserFunctionContext,
        declaration: SupportedFunction,
    ): boolean {
        if (!context.evaluationOrder.isPure(declaration)) return false;
        const reached = context.evaluationOrder.reachedCode(declaration);
        return (
            !reached.opaque &&
            [declaration, ...reached.units].every(
                (unit) =>
                    !someAnalysisNode(unit, (node) => {
                        if (ts.isIterationStatement(node, false)) return true;
                        if (!ts.isIdentifier(node)) return false;
                        const binding = resolvedSymbol(
                            this.checker,
                            node,
                        )?.valueDeclaration;
                        return (
                            binding !== undefined &&
                            !binding.getSourceFile().isDeclarationFile &&
                            (ts.isVariableDeclaration(binding) ||
                                ts.isBindingElement(binding) ||
                                ts.isParameter(binding)) &&
                            !ts.findAncestor(binding, (owner) => owner === unit)
                        );
                    }) &&
                    (!isSupportedFunction(unit) || !this.recursiveGroup(unit)),
            )
        );
    }

    /**
     * A survey lowers each function's body in full once per attempt and
     * argument shape: a later plain call of a shape already lowered, its
     * arguments already lowered, returns empty storage of the declared result
     * (nothing when discarded), so every statement lowers about once per
     * shape. Undefined when the call lowers its body: the first one, a
     * callback invocation, or a result whose type has no storage.
     */
    private repeatedSurveyCall(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        argumentValues: readonly Value[],
        discardReturn = false,
        body?: CallbackInvocationOptions,
    ): Value | undefined {
        if (
            !activeSurvey()?.loweredBefore(
                ir.declaration,
                context.speculating,
                argumentShape(argumentValues),
            ) ||
            body
        )
            return undefined;
        return this.emptyCallResult(context, ir, argumentValues, discardReturn);
    }

    /**
     * Lowers `declaration`'s body once with `arguments_` for its parameters,
     * its result discarded: a function the program never reached, which a
     * survey lowers as a root.
     */
    public compileSurveyRoot(
        context: UserFunctionContext,
        declaration: SupportedFunction,
        arguments_: readonly Value[],
    ): void {
        // An async function runs as its activation, as a call would run it.
        if (
            context.asyncActivations.compileAsyncCall(
                declaration,
                arguments_,
                declaration,
            )
        )
            return;
        const ir = this.irFor(
            declaration,
            sourceFunctionName(declaration) ?? "root",
            (node, message) => context.fail(node, message),
        );
        this.lower(context, ir, arguments_, declaration, true);
    }

    /**
     * Lowers `statements` of a function's body -- ones no lowering began (an
     * arm its generation-known condition left, what follows an exit) -- in
     * a body of their own, their names already bound: a return leaves it,
     * its value discarded, and a jump the construct it binds to. Those of an
     * async function run as an activation does, in a coroutine body their
     * awaits suspend.
     */
    public compileSurveyStatements(
        context: UserFunctionContext,
        statements: readonly ts.Statement[],
    ): void {
        const holders: ts.Node[] = [];
        let owner = statements[0]!.parent;
        for (; !ts.isFunctionLike(owner); owner = owner.parent)
            holders.unshift(owner);
        const lower = (coroutine: boolean) =>
            this.emitValueLambdaResult(
                context,
                statements,
                undefined,
                true,
                holders,
                coroutine,
            );
        if (context.options.workers && isAsyncFunction(owner))
            context.asyncActivations.withAsyncActivation(() => lower(true));
        else lower(false);
    }

    public compileSharedMethod(
        context: UserFunctionContext,
        declaration: ts.MethodDeclaration,
        call: ts.CallExpression,
        arguments_: readonly Value[],
    ): Value | undefined {
        const ir = this.irFor(
            declaration,
            declaration.name.getText(),
            (node, message) => context.fail(node, message),
        );
        try {
            return context.probeEmission(() =>
                this.lowerRecursiveGroup(
                    context,
                    ir,
                    call,
                    arguments_,
                    [declaration],
                    false,
                ),
            );
        } catch (error) {
            // A body that needs this call's generation facts specializes
            // inline, where the same lowering owns its diagnostics.
            if (
                !(error instanceof SharedCallRequiresInline) &&
                !(error instanceof CompileError)
            )
                throw error;
            return undefined;
        }
    }

    /** Bind one reached parameter, including callback tuple destructuring. */
    private bindParameter(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        value: Value,
        argument?: ts.Expression,
    ): void {
        if (ts.isIdentifier(parameter.name)) {
            context.bindings.bindParameterValue(
                parameter.name,
                value,
                argument,
            );
            return;
        }
        // `({ a, b = 1 }: Options)`, `([x, y = 0]: Pair)`: the pattern
        // binds from the argument exactly as a destructuring declaration
        // would. A tuple's lanes read this owner inside the callee; in an
        // async activation it must survive with the callee's other captures.
        if (ts.isArrayBindingPattern(parameter.name))
            context.useNativeValue(value);
        context.declarations.bindPattern(parameter.name, value);
    }

    /**
     * Keep a generation-known scalar at the call site when this inlined body
     * cannot mutate it. A normal parameter still gets native storage: this is
     * specialization only where the existing mutation walk proves that
     * rebinding or writing through the parameter is impossible.
     */
    private bindSpecializedParameter(
        context: UserFunctionContext,
        declaration: SupportedFunction,
        parameter: UserFunctionParameterIr,
        value: Value,
        argument?: ts.Expression,
    ): void {
        if (
            generationKnownPrimitive(value) &&
            ts.isIdentifier(parameter.name) &&
            parameterIsReadOnly(this.checker, declaration, parameter.name)
        ) {
            context.bindings.bindCompileTimeValue(parameter.name, value);
            return;
        }
        this.bindParameter(context, parameter, value, argument);
    }

    /**
     * `inBodyScope` wraps only the body lowering. A record method
     * closes over the scope that built the record, but its arguments
     * are written at the call site and belong to the scope there, so
     * they are evaluated before the wrapper takes effect.
     */
    public compile(
        context: UserFunctionContext,
        call: ts.CallExpression,
        identifier: ts.Identifier,
        inBodyScope: <T>(work: () => T) => T = (work) => work(),
    ): Value | undefined {
        const ir = this.resolve(identifier, (node, message) =>
            context.fail(node, message),
        );
        if (!ir) {
            return undefined;
        }
        this.validateCall(context, call, ir, (node, message) =>
            context.fail(node, message),
        );
        const argumentValues = this.argumentValues(context, call, ir);
        this.materializeCyclicRecordCallbacks(
            context,
            ir.declaration,
            argumentValues,
        );
        return this.withCallTypeArguments(context, call, ir.declaration, () => {
            if (isGeneratorFunction(ir.declaration))
                return inBodyScope(() =>
                    this.lowerGenerator(context, ir, argumentValues, call),
                );
            const asynchronous = inBodyScope(() =>
                context.asyncActivations.compileAsyncCall(
                    ir.declaration,
                    argumentValues,
                    call,
                ),
            );
            if (asynchronous) return asynchronous;
            const recursiveGroup = this.reachedRecursiveGroup(
                context,
                ir.declaration,
            );
            if (recursiveGroup) {
                const group = (): Value =>
                    this.lowerRecursiveGroup(
                        context,
                        ir,
                        call,
                        argumentValues,
                        recursiveGroup,
                    );
                // A walk the group lowers with its node arguments as they are
                // keeps that form; one it refuses takes runtime node slots.
                const slotted = (): Value => {
                    this.nodeSlots = true;
                    try {
                        return context.probeEmission(group, () => true);
                    } finally {
                        this.nodeSlots = false;
                    }
                };
                const shape = argumentValues
                    .map((value) => value.kind)
                    .join(",");
                let refused = this.plainGroupRefusals.get(ir.declaration);
                let slottedRefusal: CompileError | undefined;
                if (!this.nodeSlots && refused?.has(shape)) {
                    try {
                        return slotted();
                    } catch (error) {
                        if (!(error instanceof CompileError)) throw error;
                        slottedRefusal = error;
                    }
                }
                try {
                    return context.probeEmission(group, () => true);
                } catch (error) {
                    if (!(error instanceof CompileError) || this.nodeSlots)
                        throw error;
                    if (!refused)
                        this.plainGroupRefusals.set(
                            ir.declaration,
                            (refused = new Set()),
                        );
                    refused.add(shape);
                    // Both refuse: the first form's refusal names the walk.
                    if (slottedRefusal) throw error;
                    try {
                        return slotted();
                    } catch (retried) {
                        throw retried instanceof CompileError ? error : retried;
                    }
                }
            }
            if (ir.needsLocalNative) {
                return this.lowerRecursiveGroup(
                    context,
                    ir,
                    call,
                    argumentValues,
                    [ir.declaration],
                );
            }
            return inBodyScope(
                () =>
                    this.deferredSurveyCall(
                        context,
                        ir,
                        argumentValues,
                        ts.isExpressionStatement(call.parent),
                    ) ??
                    this.trySharedCall(context, ir, call, argumentValues) ??
                    this.lower(
                        context,
                        ir,
                        argumentValues,
                        call,
                        ts.isExpressionStatement(call.parent),
                    ),
            );
        });
    }

    /**
     * A callback an operation invokes already runs in its own native body;
     * it shares only a body whose effects are closed (`closedEffectsOnly`),
     * so its invocation never probes open-ended work it cannot keep.
     */
    private trySharedCall(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        call: ts.Node,
        argumentValues: readonly Value[],
        pinArguments = true,
        closedEffectsOnly = false,
    ): Value | undefined {
        if (isGeneratorFunction(ir.declaration)) return undefined;
        if (
            closedEffectsOnly &&
            ir.declaration.body &&
            !context.reachesOnlyClosedEffects(ir.declaration.body)
        )
            return undefined;
        // A survey tries a body's shared form once: a body it could not
        // keep lowers inline.
        const survey = activeSurvey();
        if (survey?.sharedBodyRefused(ir.declaration)) return undefined;
        const shared = (): Value | undefined =>
            this.compileSharedCall(
                context,
                ir,
                call,
                argumentValues,
                pinArguments,
            );
        // Outside a probe a survey lowers the shared body where its
        // statements recover: a storage demand one meets is that
        // statement's, not the whole call's. A refusal refuses the shared
        // body, as in a strict compile: its lowering is dropped and the call
        // lowers inline, where the statements that still refuse count.
        const recovering = survey !== undefined && !context.speculating;
        let ended = false;
        try {
            if (recovering) {
                let refused = false;
                const result = context.keptEmission(
                    () => {
                        const kept = survey.withholdingRefusals(shared);
                        refused = kept.refused;
                        return kept.result;
                    },
                    (value) => value !== undefined && !refused,
                );
                if (refused) {
                    survey.sharedBodyRefused(ir.declaration, true);
                    return undefined;
                }
                ended = true;
                return result;
            }
            const result = context.probeEmission(shared);
            ended = true;
            return result;
        } catch (error) {
            if (
                !(error instanceof SharedCallRequiresInline) &&
                !(error instanceof CompileError)
            )
                throw error;
            survey?.sharedBodyRefused(ir.declaration, true);
            return undefined;
        } finally {
            // A body whose shared lowering did not end lowers again.
            if (recovering && !ended) survey.leftUnfinished(ir.declaration);
        }
    }

    /**
     * A plain call a survey's probe reaches before the function's body
     * lowered: the probe does not lower the body, which lowers where its
     * statements recover (a call outside a probe, or a root); the call
     * returns empty storage of the declared result as a later call does.
     * Undefined outside a survey's probe, for a body already lowered (the
     * call's own lowering answers), for a result with no storage, and in a
     * survey that lowers no roots: no later root would lower the body, and
     * the storage demands it meets would wait for the compile.
     */
    private deferredSurveyCall(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        argumentValues: readonly Value[],
        discardReturn: boolean,
    ): Value | undefined {
        const survey = context.speculating ? activeSurvey() : undefined;
        if (!survey?.lowersRoots || survey.lowers(ir.declaration))
            return undefined;
        return this.emptyCallResult(context, ir, argumentValues, discardReturn);
    }

    /**
     * Empty storage of `ir`'s declared result, an event the body constructs
     * being the event it owns (`ownedEventResult`); nothing for a discarded or
     * void one. A scalar result of arguments generation knows lowers its
     * call instead, unless its body already refused this attempt (that
     * refusal counted once): such a call can give text or a number that a
     * reader generation must know reads (a URL, a stylesheet, a key), and
     * empty storage carries none of it.
     */
    private emptyCallResult(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        argumentValues: readonly Value[],
        discardReturn: boolean,
    ): Value | undefined {
        const signature = this.checker.getSignatureFromDeclaration(
            ir.declaration,
        );
        const returned =
            signature && this.checker.getReturnTypeOfSignature(signature);
        if (discardReturn || !returned || isVoid(returned))
            return { kind: "void", cpp: "" };
        // A returned array keeps its storage, a readonly one too.
        const result = this.ownedEventResult(
            context.dataTypes.fromTsType(returned, ir.declaration),
            ir.declaration,
        );
        if (
            (result?.kind === "string" ||
                result?.kind === "number" ||
                result?.kind === "boolean" ||
                result?.kind === "enum") &&
            argumentValues.every(
                (value) =>
                    value.staticString !== undefined ||
                    value.staticNumber !== undefined ||
                    value.staticBoolean !== undefined,
            ) &&
            !activeSurvey()?.sharedBodyRefused(ir.declaration)
        )
            return undefined;
        return emptyStorage(
            context,
            result && context.dataTypes.ownReturnedArray(result),
            "result",
        );
    }

    /**
     * `mapped`, the storage of a function's declared result, unless the
     * function returns only events it constructed: it returns the event it
     * owns, whatever DOM event interface declares its result.
     */
    private ownedEventResult(
        mapped: DataType | undefined,
        node: ts.Node,
    ): DataType | undefined {
        return mapped?.kind === "platform-event" &&
            ts.isFunctionLike(node) &&
            returnsOnlyConstructedEvents(node, this.checker, (expression) =>
                libraryGlobal(this.checker, expression),
            )
            ? { kind: "handle", handle: "dom-event" }
            : mapped;
    }

    /**
     * The storage a shared body of `declaration` returns `type` in: tagged
     * where a caller tells its returned `null` from `undefined`
     * (`absenceTaggedStorage`).
     */
    private sharedReturnType(
        context: UserFunctionContext,
        type: ts.Type,
        declaration: SupportedFunction,
    ): DataType | undefined {
        const mapped = this.ownedEventResult(
            context.dataTypes.fromSharedReturnType(type, declaration),
            declaration,
        );
        const stored =
            mapped?.kind === "struct" &&
            sourceTypeHasObservedIdentity(
                this.checker,
                type,
                programObservations(context.program).identities,
            )
                ? context.dataTypes.markStoredObjectReferences(mapped)
                : mapped;
        return (
            stored &&
            context.dataTypes.absenceTaggedStorage(declaration, stored)
        );
    }

    private compileSharedCall(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        call: ts.Node,
        argumentValues: readonly Value[],
        pinArguments: boolean,
    ): Value | undefined {
        // A side-table read specializes with the material's creation variant;
        // a shared native return would drop that entry's generation facts.
        if (
            ts.isCallExpression(call) &&
            argumentValues.some(
                (value) => value.sceneShaderVariant !== undefined,
            ) &&
            materialKeyedMapRead(context, call)
        )
            return undefined;
        if (
            argumentValues.some(
                (value) =>
                    (value.staticJson !== undefined &&
                        (value.kind === "record" || value.kind === "tuple")) ||
                    holdsUnreadable(value) ||
                    value.browserValue?.kind === "search-params" ||
                    (value.browserValue?.kind === "object" &&
                        value.browserValue.moduleUrl === true),
            )
        )
            return undefined;
        if (
            ts.isCallExpression(call) &&
            requiresDefaultParameterBinding(this.checker, ir.declaration, call)
        )
            return undefined;
        if (ts.isCallExpression(call) && fixedByCaseSplit(context, call))
            return undefined;
        if (
            ir.parameters.some((parameter, index) => {
                const value = argumentValues[index];
                const kind =
                    value &&
                    (value.staticString !== undefined ||
                        value.staticNumber !== undefined ||
                        value.staticBoolean !== undefined)
                        ? context.dataTypes.fromTsType(
                              this.checker.getTypeAtLocation(parameter.name),
                              parameter.name,
                          )?.kind
                        : undefined;
                // In a run-time case split's arm, a key a string union's
                // enum takes specializes the body too.
                return (
                    kind === "union" ||
                    (kind === "enum" &&
                        (context.valueOverrides.size > 0 ||
                            context.conditionOverrides.size > 0))
                );
            })
        )
            return undefined;
        // A generic body is spelled once per instantiation and a rest
        // parameter's arguments are packed per call, so both stay inline.
        if (
            !ir.declaration.body ||
            !ir.parameters.every((parameter) =>
                ts.isIdentifier(parameter.name),
            ) ||
            ir.declaration.typeParameters?.length ||
            restParameterIndex(ir.declaration) !== undefined ||
            !context.canShareFunctionBody(ir.declaration.body)
        )
            return undefined;
        const signature = this.checker.getSignatureFromDeclaration(
            ir.declaration,
        );
        const returned =
            signature &&
            nativeReturnTsType(
                this.checker,
                this.checker.getReturnTypeOfSignature(signature),
                ir.declaration,
                { unwrapPromise: !context.options.workers },
            );
        const returnType =
            returned &&
            this.sharedReturnType(context, returned, ir.declaration);
        if (returnType && context.dataTypes.carriesOpaqueIterator(returnType))
            return undefined;
        if (
            armSpecializesCall(
                context,
                returnType,
                ir.declaration,
                argumentValues,
            )
        )
            return undefined;
        if (
            !returned ||
            (returnType && !context.dataTypes.carriesFunction(returnType))
        ) {
            const repeated = this.repeatedSurveyCall(
                context,
                ir,
                argumentValues,
            );
            if (repeated) return repeated;
            const group = this.reachedRecursiveGroup(context, ir.declaration);
            let result = this.lowerRecursiveGroup(
                context,
                ir,
                call,
                argumentValues,
                group ?? [ir.declaration],
                group !== undefined,
                pinArguments,
            );
            if (result.kind !== "void" && !result.nativeBinding)
                result = context.bindings.pinValueToTemporary(
                    result,
                    "shared_result",
                    ts.isExpression(call) ? call : undefined,
                    true,
                );
            const arrayReturn =
                ir.returnExpression && returnType
                    ? snapshotArrayLiteral(ir.returnExpression, returnType)
                    : undefined;
            const recordReturn =
                ir.returnExpression && context.unwrap(ir.returnExpression);
            if (!group)
                result = this.withReturnedRecordFacts(
                    context,
                    ir,
                    call,
                    argumentValues,
                    returnType,
                    result,
                );
            if (
                !group &&
                returnType?.kind === "struct" &&
                !result.recordProperties &&
                recordReturn &&
                ts.isObjectLiteralExpression(recordReturn) &&
                !firstReturn(ir.statements) &&
                plainDataMembers(recordReturn) !== undefined
            ) {
                const fields = context.dataTypes.structFields(
                    returnType.name,
                    call,
                    "accessors",
                );
                const access = context.dataTypes.memberAccess(returnType.name);
                const presentProperties: Record<string, Value> = {};
                for (const key of presentLiteralKeys(
                    this.checker,
                    recordReturn,
                )) {
                    const field = fields.find(
                        (candidate) =>
                            !candidate.accessor && candidate.sourceName === key,
                    );
                    if (field) {
                        presentProperties[key] = {
                            ...context.dataLowerer.leafValue(
                                `${result.cpp}${access}${field.name}`,
                                field.type,
                            ),
                            optionalFoundCpp: "true",
                        };
                    }
                }
                if (Object.keys(presentProperties).length > 0) {
                    writable(result).recordProperties = presentProperties;
                }
            }
            // A fresh literal array can keep its scalar field facts across a
            // shared native call. Project them onto that call's own storage;
            // the probe's temporary expressions never escape its transaction.
            if (
                !group &&
                returnType?.kind === "vector" &&
                ir.statements.length === 0 &&
                arrayReturn &&
                !ir.returnNeedsSnapshot &&
                arrayReturn.elements.every(
                    (element) =>
                        ts.isIdentifier(context.unwrap(element)) ||
                        context.evaluationOrder.isPureExpression(element),
                ) &&
                argumentValues.every(generationKnownStringArgument)
            ) {
                let folded: Value | undefined;
                try {
                    context.probeEmission(() => {
                        folded = this.lower(context, ir, argumentValues, call);
                        return undefined;
                    });
                } catch (error) {
                    if (!(error instanceof CompileError)) throw error;
                }
                if (folded) {
                    context.dataLowerer.retainArrayLiteralFacts(
                        result,
                        folded,
                        arrayReturn,
                    );
                    if (result.staticElements) {
                        context.dataLowerer.registerFixedLength(
                            result.cpp,
                            result.staticElements.length,
                        );
                    }
                }
            }
            // An argument JavaScript formats is known to a body formatting it.
            if (
                returnType &&
                ["number", "boolean", "string"].includes(returnType.kind) &&
                argumentValues.every(
                    (value) =>
                        generationKnownStringArgument(value) ||
                        value.formattedNumber !== undefined,
                )
            ) {
                const key = this.scalarResults.key(
                    context.functionEmissionScope(),
                    [
                        context.dataTypes.captureTypeArguments(),
                        argumentValues,
                        functionDependencies(context, [ir.declaration]),
                        this.readsReceiver(ir.declaration)
                            ? context.activeThis()
                            : undefined,
                    ],
                    context,
                );
                let facts = this.scalarResults.get(ir.declaration, key);
                if (!facts) {
                    let folded: Value | undefined;
                    try {
                        context.probeEmission(() => {
                            folded = this.lower(
                                context,
                                ir,
                                argumentValues,
                                call,
                            );
                            return undefined;
                        });
                    } catch (error) {
                        if (!(error instanceof CompileError)) throw error;
                    }
                    facts = {
                        ...(folded?.staticNumber !== undefined
                            ? { staticNumber: folded.staticNumber }
                            : {}),
                        ...(folded?.staticBoolean !== undefined
                            ? { staticBoolean: folded.staticBoolean }
                            : {}),
                        ...(folded?.staticString !== undefined
                            ? { staticString: folded.staticString }
                            : {}),
                    };
                    this.scalarResults.set(ir.declaration, key, facts);
                }
                return { ...result, ...facts };
            }
            return result;
        }
        return undefined;
    }

    private materializeCyclicRecordCallbacks(
        context: UserFunctionContext,
        target: SupportedFunction,
        arguments_: readonly Value[],
    ): void {
        const reachesTarget = (
            declaration: SupportedFunction,
            seen = new EmissionSet<SupportedFunction>(),
        ): boolean => {
            if (seen.has(declaration)) return false;
            seen.add(declaration);
            for (const callee of this.directCalls(declaration)) {
                if (callee === target || reachesTarget(callee, seen)) {
                    return true;
                }
            }
            return false;
        };
        for (const argument of arguments_) {
            if (argument.kind !== "record") {
                continue;
            }
            const properties =
                argument.recordProperties ??
                (writable(argument).recordProperties = {});
            for (const [name, property] of Object.entries(properties)) {
                const callback = property.callbackDeclaration;
                const declaration =
                    callback && ts.isIdentifier(callback)
                        ? tryResolveFunctionDeclaration(this.checker, callback)
                        : callback;
                if (
                    property.kind !== "callback" ||
                    !declaration ||
                    !reachesTarget(declaration)
                ) {
                    continue;
                }
                const dataType = context.dataTypes.fromTsType(
                    this.checker.getTypeAtLocation(declaration),
                    declaration,
                );
                if (dataType?.kind !== "function") continue;
                const active = this.activeStoredDataFunctions.get(declaration);
                if (active) {
                    writable(properties)[name] = {
                        kind: "data",
                        cpp: active.cpp,
                        dataType: active.dataType,
                    };
                    continue;
                }
                const cpp = context.compileStoredDataFunction(
                    declaration,
                    dataType,
                    property.callbackRecordOwner,
                );
                writable(properties)[name] = {
                    kind: "data",
                    cpp,
                    dataType,
                };
            }
            for (const [name, method] of Object.entries(
                argument.recordMethods ?? {},
            )) {
                const declaration = ts.isIdentifier(method)
                    ? tryResolveFunctionDeclaration(this.checker, method)
                    : method;
                if (!declaration || !reachesTarget(declaration)) continue;
                const dataType = context.dataTypes.fromTsType(
                    this.checker.getTypeAtLocation(method),
                    method,
                );
                if (dataType?.kind !== "function") continue;
                const active = this.activeStoredDataFunctions.get(declaration);
                if (active) {
                    writable(properties)[name] = {
                        kind: "data",
                        cpp: active.cpp,
                        dataType: active.dataType,
                    };
                    delete writable(argument.recordMethods!)[name];
                    continue;
                }
                const cpp = context.compileStoredDataFunction(
                    declaration,
                    dataType,
                    argument,
                );
                writable(properties)[name] = {
                    kind: "data",
                    cpp,
                    dataType,
                };
                delete writable(argument.recordMethods!)[name];
            }
        }
    }

    /**
     * Inline function-literal arguments and local names bound to function
     * declarations bind as callback values; every other argument compiles
     * normally.
     */
    private argumentValue(
        context: UserFunctionContext,
        argument: ts.Expression,
        expected?: ts.Type,
        parameter?: ts.ParameterDeclaration,
    ): Value {
        if (
            context.browserErasure.isBrowserOnlyExpression(argument) &&
            !ts.isCallExpression(argument) &&
            !ts.isIdentifier(argument)
        ) {
            const browserValue =
                context.browserErasure.evaluateBrowserValue(argument);
            return {
                kind: "browser",
                cpp: "",
                ...(browserValue ? { browserValue } : {}),
            };
        }
        // A call whose completion is proven undefined runs here, where its
        // operands resolve, and passes that `undefined`.
        const raw = context.compileValue(argument);
        const compiled = provenVoidAsUndefined(context, raw, argument) ?? raw;
        // An unchecked lookup may miss whatever the checker says of the
        // read: a parameter that admits `undefined` receives the miss.
        const value =
            compiled.preserveUncheckedLookup &&
            (parameter?.questionToken !== undefined ||
                (expected !== undefined && nullability(expected).undefined))
                ? compiled
                : context.dataLowerer.presentReference(
                      context.dataLowerer.narrowOptional(compiled, argument),
                      argument,
                  );
        if (
            value.kind === "record" &&
            expected &&
            parameter &&
            ts.isObjectLiteralExpression(context.unwrap(argument))
        ) {
            return context.bindings.materializeDeclaredRecordContainers(
                value,
                expected,
                argument,
                "argument_container",
                undefined,
                parameter,
            );
        }
        if (
            value.kind === "callback" &&
            value.callbackRecordOwner?.repeatedCallbackEvaluation &&
            !(
                parameter &&
                ts.isIdentifier(parameter.name) &&
                bindingIsOnlyCalledDirectly(
                    this.checker,
                    parameter.name,
                    parameter.parent,
                )
            )
        ) {
            const type = expected
                ? context.dataTypes.fromTsType(expected, argument)
                : context.dataLowerer.dataTypeAt(argument);
            if (type?.kind === "function") {
                const identityType = { ...type, identity: true as const };
                return context.dataValue(
                    context.dataLowerer.compileKnownValueForSink(
                        value,
                        identityType,
                        argument,
                    ),
                    identityType,
                );
            }
        }
        if (
            value.kind === "number" &&
            value.staticNumber === undefined &&
            !value.parameterBinding
        ) {
            const staticNumber = staticNumberValue(context, argument);
            if (staticNumber !== undefined && Number.isFinite(staticNumber))
                return { ...value, staticNumber };
        }
        return value;
    }

    /** Compile a call through a bound callback in its lexical scope. */
    public compileCallbackCall(
        context: UserFunctionContext,
        call: ts.CallExpression,
        declaration: SupportedFunction,
        inBodyScope: <T>(work: () => T) => T = (work) => work(),
    ): Value {
        const ir = this.irFor(declaration, "callback", (node, message) =>
            context.fail(node, message),
        );
        this.validateCall(context, call, ir, (node, message) =>
            context.fail(node, message),
        );
        // As in `compile`: the arguments were written at the call site
        // and resolve in the scope there, so only the body runs in the
        // scope the callback closed over.
        const argumentValues = this.argumentValues(context, call, ir);
        return this.withCallTypeArguments(context, call, ir.declaration, () =>
            inBodyScope(
                () =>
                    context.asyncActivations.compileAsyncCall(
                        ir.declaration,
                        argumentValues,
                        call,
                    ) ??
                    this.deferredSurveyCall(
                        context,
                        ir,
                        argumentValues,
                        ts.isExpressionStatement(call.parent),
                    ) ??
                    this.trySharedCall(context, ir, call, argumentValues) ??
                    this.lower(
                        context,
                        ir,
                        argumentValues,
                        call,
                        ts.isExpressionStatement(call.parent),
                    ),
            ),
        );
    }

    /**
     * Invokes a local `std::function` produced for a recursive function
     * specialization. Data arguments remain runtime parameters; values
     * outside the data model are captured and must stay identical for every
     * call in the specialization.
     */
    public compileNativeCallbackCall(
        context: UserFunctionContext,
        call: ts.CallExpression,
        bound: Value,
        evaluatedArguments?: readonly Value[],
    ): Value | undefined {
        context.useNativeValue(bound);
        if (bound.nativePromiseSettlement) {
            if (call.arguments.length > 1)
                context.fail(
                    call,
                    "Promise resolving functions accept at most one represented argument.",
                );
            const values =
                evaluatedArguments ??
                call.arguments.map((argument) =>
                    context.compileValue(argument),
                );
            return context.dataLowerer.compilePromiseSettlement(
                bound,
                values,
                call,
            );
        }
        const parameterTypes = bound.nativeCallbackParameterTypes;
        const declaration = bound.callbackDeclaration;
        if (!declaration) {
            if (!parameterTypes || bound.cpp.length === 0) {
                return undefined;
            }
            if (call.arguments.length !== parameterTypes.length) {
                context.fail(
                    call,
                    "Forward native callback received the wrong number of arguments.",
                );
            }
            const argumentsCpp = parameterTypes.map((type, index) => {
                if (!type) {
                    context.fail(
                        call,
                        "Forward native callback parameters must be plain data.",
                    );
                }
                return context.compileForDataSink(
                    argumentAt(call, index),
                    type,
                );
            });
            const cpp = `${bound.cpp}(${argumentsCpp.join(", ")})`;
            return bound.nativeCallbackReturnType
                ? context.dataLowerer.storedCallResult(
                      cpp,
                      bound.nativeCallbackReturnType,
                      "shared_result",
                  )
                : { kind: "void", cpp };
        }
        if (ts.isIdentifier(declaration)) {
            if (bound.cpp.length > 0) {
                context.fail(
                    declaration,
                    "Native callback is missing its function signature.",
                );
            }
            return undefined;
        }
        if (!parameterTypes) {
            if (bound.cpp.length === 0) {
                return undefined;
            }
            const signature =
                this.checker.getSignatureFromDeclaration(declaration);
            if (!signature) {
                context.fail(
                    declaration,
                    "Native callback is missing its function signature.",
                );
            }
            if (call.arguments.length > declaration.parameters.length) {
                context.fail(
                    call,
                    "Native callback received too many arguments.",
                );
            }
            const argumentsCpp = declaration.parameters.map(
                (parameter, index) => {
                    const argument =
                        call.arguments[index] ?? parameter.initializer;
                    if (!argument) {
                        context.fail(
                            call,
                            `Native callback requires argument ${index + 1}.`,
                        );
                    }
                    const type = context.dataTypes.fromTsType(
                        this.checker.getTypeAtLocation(parameter),
                        parameter,
                    );
                    if (!type) {
                        context.fail(
                            parameter,
                            "Native callback parameters must have plain-data types.",
                        );
                    }
                    return context.compileForDataSink(argument, type);
                },
            );
            const cpp = `${bound.cpp}(${argumentsCpp.join(", ")})`;
            const returnTsType = nativeReturnTsType(
                this.checker,
                this.checker.getReturnTypeOfSignature(signature),
                declaration,
                { unwrapPromise: !context.options.workers },
            );
            if (!returnTsType) {
                return { kind: "void", cpp };
            }
            const returnType = context.dataTypes.fromTsType(
                returnTsType,
                declaration,
            );
            if (!returnType) {
                context.fail(
                    declaration,
                    "Native callback return type must be plain data or void.",
                );
            }
            return context.dataValue(cpp, returnType);
        }
        return this.compileSpecializedCallbackCall(
            context,
            call,
            bound,
            evaluatedArguments,
            call.arguments,
        );
    }

    private compileSpecializedCallbackCall(
        context: UserFunctionContext,
        call: ts.Node,
        bound: Value,
        evaluatedArguments?: readonly Value[],
        expressions: readonly ts.Expression[] = [],
        keepsArgumentFacts = false,
    ): Value {
        context.useNativeValue(bound);
        const declaration = bound.callbackDeclaration;
        const parameterTypes = bound.nativeCallbackParameterTypes;
        if (!declaration || ts.isIdentifier(declaration) || !parameterTypes) {
            context.fail(
                call,
                "A specialized callback requires its declaration and parameter types.",
            );
        }
        if (
            (evaluatedArguments?.length ?? expressions.length) >
            declaration.parameters.length
        ) {
            context.fail(
                call,
                "Recursive function received too many arguments.",
            );
        }
        const captured = bound.nativeCallbackStaticArguments;
        if (!captured) {
            context.fail(
                call,
                "Recursive function is missing its captured arguments.",
            );
        }
        const runtimeArguments: string[] = [];
        let lastEffectfulArgument: number | undefined;
        declaration.parameters.forEach((parameter, index) => {
            const argument = expressions[index] ?? parameter.initializer;
            const evaluated =
                evaluatedArguments?.[index] ??
                (!argument && parameter.questionToken
                    ? undefinedValue()
                    : undefined);
            if (!argument && !evaluated) {
                context.fail(
                    call,
                    `Recursive function requires argument ${index + 1}.`,
                );
            }
            const type = parameterTypes[index];
            if (type) {
                if (
                    type.kind === "struct" &&
                    evaluated?.kind === "data" &&
                    ts.isIdentifier(parameter.name) &&
                    !parameterIsReadOnly(
                        this.checker,
                        declaration,
                        parameter.name,
                    )
                )
                    this.invalidateArgumentFacts(
                        context,
                        declaration,
                        evaluated,
                        type,
                        call,
                        keepsArgumentFacts,
                    );
                // The callee may grow or clear a collection it receives,
                // so the caller no longer knows its elements.
                if (
                    evaluated?.kind === "data" &&
                    ts.isIdentifier(parameter.name) &&
                    !parameterIsReadOnly(
                        this.checker,
                        declaration,
                        parameter.name,
                    )
                )
                    context.dataLowerer.invalidateEscapingCollection(evaluated);
                const borrowedReference = borrowsReferenceParameter(
                    context,
                    parameter.name,
                    type,
                );
                let cpp: string;
                if (borrowedReference) {
                    const rawValue =
                        evaluated ??
                        context.dataLowerer.compileDataPath(
                            argument!,
                            "read",
                        ) ??
                        context.compileValue(argument!);
                    const value =
                        rawValue.kind === "data" && argument
                            ? context.dataLowerer.narrowOptional(
                                  rawValue,
                                  argument,
                              )
                            : rawValue;
                    context.dataLowerer.markEscaped(value);
                    cpp =
                        value.kind === "data" &&
                        value.dataType &&
                        dataTypesEqual(value.dataType, type)
                            ? (() => {
                                  if (
                                      evaluatedArguments === undefined &&
                                      lastEffectfulArgument === undefined
                                  ) {
                                      lastEffectfulArgument =
                                          expressions.length - 1;
                                      while (
                                          lastEffectfulArgument >= 0 &&
                                          !dataArgumentMayRunCode(
                                              context.checker,
                                              expressions[
                                                  lastEffectfulArgument
                                              ]!,
                                          )
                                      )
                                          --lastEffectfulArgument;
                                  }
                                  const laterEffect =
                                      index < (lastEffectfulArgument ?? -1);
                                  if (!laterEffect) {
                                      context.useNativeValue(value);
                                      return value.cpp;
                                  }
                                  return context.bindings.pinValueToTemporary(
                                      value,
                                      "function_argument",
                                      argument,
                                  ).cpp;
                              })()
                            : evaluated
                              ? context.dataLowerer.compileKnownValueForSink(
                                    evaluated,
                                    type,
                                    argument ?? parameter,
                                )
                              : context.compileForDataSink(argument!, type);
                } else {
                    cpp = evaluated
                        ? context.dataLowerer.compileKnownValueForSink(
                              evaluated,
                              type,
                              argument ?? parameter,
                          )
                        : context.compileForDataSink(argument!, type);
                }
                if (
                    passesByReference(context.dataTypes, type) ||
                    borrowedReference
                ) {
                    // Bind both lvalues and temporary identity-bearing containers.
                    const name =
                        context.allocateTemporaryCppName("call_argument");
                    context.emit({
                        kind: "declaration",
                        type: "auto&&",
                        name: name,
                        initializer: cpp,
                    });
                    runtimeArguments.push(name);
                } else runtimeArguments.push(cpp);
                return;
            }
            const value =
                evaluated ??
                (evaluatedArguments ? captured[index] : undefined) ??
                this.argumentValue(context, argument!);
            const existing = captured[index];
            if (
                existing &&
                !evaluatedArguments &&
                !this.sameCapturedValue(existing, value) &&
                !this.passesOwnParameter(declaration, parameter, argument)
            ) {
                context.fail(
                    argument ?? parameter,
                    "A recursive function was called with a different compile-time argument; separate runtime class/resource specializations are not supported at one call site.",
                );
            }
            writable(captured)[index] = existing ?? value;
        });
        const cpp = `${bound.cpp}(${runtimeArguments.join(", ")})`;
        return bound.nativeCallbackReturnType
            ? context.dataLowerer.storedCallResult(
                  cpp,
                  bound.nativeCallbackReturnType,
                  "shared_result",
              )
            : { kind: "void", cpp };
    }

    /**
     * A shared callee may write through a record argument, so the caller's
     * generation facts about it no longer hold. A primitive or callback
     * field that no reached code reassigns keeps its binding; any other
     * field reads the native struct again, since its contents may change.
     * A shared call that would lose a static fact of a field it cannot prove
     * unchanged specializes inline instead (`keepsFacts`).
     */
    private invalidateArgumentFacts(
        context: UserFunctionContext,
        callee: SupportedFunction,
        argument: Value,
        type: DataType & { kind: "struct" },
        call: ts.Node,
        keepsFacts: boolean,
    ): void {
        const properties = argument.recordProperties;
        if (!properties) return;
        const callbacks: SupportedFunction[] = [callee];
        const fieldCallbacks = new EmissionSet<string>();
        for (const [key, value] of Object.entries(properties)) {
            const declaration = callbackFunction(this.checker, value);
            if (value.kind === "callback" && isSupportedFunction(declaration)) {
                callbacks.push(declaration);
                fieldCallbacks.add(key);
            }
        }
        const reassigned = cppIdentifierPattern.test(argument.cpp)
            ? reassignedRecordFields(this.checker, callbacks, fieldCallbacks)
            : undefined;
        const struct =
            argument.dataType?.kind === "struct" ? argument.dataType : type;
        const fields = context.dataTypes.structFields(
            struct.name,
            call,
            "accessors",
        );
        const member = context.dataTypes.memberAccess(struct.name);
        const refreshed: Array<[string, Value]> = [];
        for (const [key, value] of Object.entries(properties)) {
            const stable =
                reassigned !== undefined &&
                !reassigned.has(key) &&
                (value.kind === "number" ||
                    value.kind === "string" ||
                    value.kind === "boolean" ||
                    (value.kind === "callback" && fieldCallbacks.has(key)) ||
                    (value.kind === "data" &&
                        (value.dataType?.kind === "number" ||
                            value.dataType?.kind === "string" ||
                            value.dataType?.kind === "boolean" ||
                            value.dataType?.kind === "enum")));
            if (stable) continue;
            // A field the callee reassigns loses its fact either way; one
            // this walk cannot clear keeps it only on the inline path.
            if (
                keepsFacts &&
                !reassigned?.has(key) &&
                (value.staticNumber !== undefined ||
                    value.staticString !== undefined ||
                    value.staticBoolean !== undefined)
            )
                throw new SharedCallRequiresInline(
                    `A shared body could change field '${key}', whose value this call knows.`,
                );
            const field = fields.find((field) => field.sourceName === key);
            // An accessor-backed slot stores no value a refreshed fact
            // could read; the record keeps no facts across the call.
            if (!reassigned || !field || field.accessor) {
                context.bindings.invalidateRecordProperties(argument);
                return;
            }
            refreshed.push([
                key,
                {
                    ...context.dataValue(
                        `${argument.cpp}${member}${field.name}`,
                        field.type,
                    ),
                    nativeLvalue: true,
                    ...(argument.nativeCaptures
                        ? { nativeCaptures: argument.nativeCaptures }
                        : {}),
                },
            ]);
        }
        // Aliases share this properties object, so each sees the refresh.
        for (const [key, value] of refreshed) writable(properties)[key] = value;
    }

    /**
     * Whether a call inside a recursive group passes its root, at
     * `index`, anything but the generation-known scalar `argument` the
     * entry call passes: another literal, or any expression other than
     * that parameter itself. Such a parameter keeps its runtime storage,
     * so each invocation reads the value it was called with.
     */
    private recursiveArgumentVaries(
        declarations: readonly SupportedFunction[],
        root: SupportedFunction,
        parameter: ts.BindingName,
        index: number,
        argument: Value,
    ): boolean {
        const own = ts.isIdentifier(parameter)
            ? declaredSymbol(this.checker, parameter)
            : undefined;
        const same = (passed: ts.Expression | undefined): boolean => {
            const expression = passed && unwrapExpression(passed);
            if (!expression) return false;
            if (ts.isIdentifier(expression))
                return (
                    own !== undefined &&
                    declaredSymbol(this.checker, expression) === own
                );
            if (expression.kind === ts.SyntaxKind.TrueKeyword)
                return argument.staticBoolean === true;
            if (expression.kind === ts.SyntaxKind.FalseKeyword)
                return argument.staticBoolean === false;
            if (ts.isStringLiteralLike(expression))
                return argument.staticString === expression.text;
            if (ts.isNumericLiteral(expression))
                return argument.staticNumber === Number(expression.text);
            return false;
        };
        let varies = false;
        for (const declaration of declarations) {
            if (!declaration.body) continue;
            forEachAnalysisNode(declaration.body, (node) => {
                if (
                    !varies &&
                    ts.isCallExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    tryResolveFunctionDeclaration(
                        this.checker,
                        node.expression,
                    ) === root
                )
                    varies = !same(node.arguments[index]);
            });
        }
        return varies;
    }

    /** Whether a recursive call of the group supplies argument `index` itself. */
    private recursionPassesArgument(
        declarations: readonly SupportedFunction[],
        root: SupportedFunction,
        index: number,
    ): boolean {
        return declarations.some(
            (declaration) =>
                declaration.body !== undefined &&
                someAnalysisNode(
                    declaration.body,
                    (node) =>
                        ts.isCallExpression(node) &&
                        ts.isIdentifier(node.expression) &&
                        node.arguments[index] !== undefined &&
                        tryResolveFunctionDeclaration(
                            this.checker,
                            node.expression,
                        ) === root,
                ),
        );
    }

    /**
     * A parameter default a caller can evaluate as the callee would: a
     * literal, a fresh empty container, or a constant declared outside the
     * function.
     */
    private callerIndependentDefault(
        initializer: ts.Expression,
        declaration: SupportedFunction,
    ): boolean {
        const node = unwrapExpression(initializer);
        if (
            ts.isNumericLiteral(node) ||
            ts.isStringLiteralLike(node) ||
            node.kind === ts.SyntaxKind.TrueKeyword ||
            node.kind === ts.SyntaxKind.FalseKeyword ||
            node.kind === ts.SyntaxKind.NullKeyword ||
            (ts.isArrayLiteralExpression(node) && node.elements.length === 0) ||
            (ts.isObjectLiteralExpression(node) && node.properties.length === 0)
        )
            return true;
        if (ts.isNewExpression(node) && (node.arguments?.length ?? 0) === 0)
            return ["Array", "Map", "Set"].includes(
                libraryGlobal(this.checker, node.expression) ?? "",
            );
        if (!ts.isIdentifier(node)) return false;
        const symbol = declaredSymbol(this.checker, node);
        const target = symbol && aliasTarget(this.checker, symbol);
        const constant = target?.valueDeclaration;
        return (
            constant !== undefined &&
            !isDeclaredInside(constant, declaration) &&
            ts.isVariableDeclaration(constant) &&
            ts.isVariableDeclarationList(constant.parent) &&
            variableKind(constant.parent) === "const"
        );
    }

    /**
     * A recursive call that hands a parameter on as itself: the body never
     * rebinds it, so it is the captured value the call was entered with.
     */
    private passesOwnParameter(
        declaration: SupportedFunction,
        parameter: ts.ParameterDeclaration,
        argument: ts.Expression | undefined,
    ): boolean {
        const passed = argument && unwrapExpression(argument);
        if (
            !passed ||
            !ts.isIdentifier(passed) ||
            !ts.isIdentifier(parameter.name) ||
            !declaration.body
        )
            return false;
        const symbol = declaredSymbol(this.checker, parameter.name);
        if (!symbol || declaredSymbol(this.checker, passed) !== symbol)
            return false;
        const body = declaration.body;
        return !bindingRebinds(
            this.checker,
            [declaration.getSourceFile()],
            symbol,
        ).some(({ target }) => isDeclaredInside(target, body));
    }

    private sameCapturedValue(left: Value, right: Value): boolean {
        return (
            left === right ||
            (left.kind === right.kind &&
                left.cpp === right.cpp &&
                left.objectIdentityCpp === right.objectIdentityCpp &&
                left.recordProperties === right.recordProperties)
        );
    }

    /**
     * Whether `call` of `callee`, whose argument `index` binds its
     * parameter present (`present`, `bindsPresent`), has the shared body
     * answer that parameter's presence test (`presenceTested`). Only the
     * root of a group no call re-enters specializes: a recursive group, and
     * a body that needs a local native, share one body for every presence.
     * The native-function router asks it before any group lowers, to leave
     * such a call to this owner. A default the argument leaves unused is
     * the native function's too: it evaluates the default only for an
     * absent argument, as JavaScript does.
     */
    public specializesOnPresence(
        context: Pick<UserFunctionContext, "bindings" | "dataTypes" | "fail">,
        call: ts.CallExpression,
        callee: ts.Identifier,
        declaration: SupportedFunction,
        index: number,
        present: () => boolean,
    ): boolean {
        const parameter = positionalParameter(call, declaration, index);
        if (!parameter) return false;
        const type = this.checker.getTypeAtLocation(parameter);
        return (
            this.presenceTested(
                parameter,
                declaration,
                context.dataTypes.dynamicJsonType(type) ??
                    context.dataTypes.fromTsType(type, parameter),
            ) &&
            present() &&
            !this.irFor(declaration, callee.text, (node, message) =>
                context.fail(node, message),
            ).needsLocalNative &&
            this.reachedRecursiveGroup(context, declaration) === undefined
        );
    }

    /**
     * Whether a body tests the presence of `parameter`, held in `storage`,
     * which an argument that binds it present answers in a specialized
     * body: a parameter a call may leave absent (optional storage, or a
     * default), and a test of it in the body.
     */
    private presenceTested(
        parameter: ts.ParameterDeclaration,
        declaration: SupportedFunction,
        storage: DataType | undefined,
    ): boolean {
        return (
            (storage?.kind === "optional" ||
                parameter.initializer !== undefined) &&
            parameterPresenceTested(this.checker, parameter, declaration)
        );
    }

    /**
     * The recursive group a call reaches. Calls through an existing sibling's
     * storage no longer need a shared group: the cycle is recomputed without
     * crossing those bindings, keeping their captures and the identities of
     * nonrecursive siblings. A cycle that dissolves leaves an ordinary call.
     */
    private reachedRecursiveGroup(
        context: Pick<UserFunctionContext, "bindings">,
        root: SupportedFunction,
    ): readonly SupportedFunction[] | undefined {
        const represented = (declaration: SupportedFunction): boolean => {
            if (declaration === root) return false;
            const symbol = declaredSymbol(
                this.checker,
                this.declarationIdentifier(declaration),
            );
            const bound = symbol
                ? context.bindings.peekBinding(symbol)?.value
                : undefined;
            return !!(
                bound?.cpp &&
                ((bound.kind === "callback" &&
                    bound.nativeCallbackParameterTypes) ||
                    (bound.kind === "data" &&
                        bound.dataType?.kind === "function"))
            );
        };
        const group = this.recursiveGroup(root);
        return group?.some(represented)
            ? this.recursiveGroup(root, represented)
            : group;
    }

    /** Finds the strongly connected call-graph component containing root. */
    private recursiveGroup(
        root: SupportedFunction,
        represented?: (declaration: SupportedFunction) => boolean,
    ): readonly SupportedFunction[] | undefined {
        const cached = represented
            ? undefined
            : this.recursiveGroupCache.get(root);
        if (cached !== undefined) return cached ?? undefined;
        const direct = (declaration: SupportedFunction) =>
            represented
                ? new Set(
                      [...this.directCalls(declaration)].filter(
                          (callee) => !represented(callee),
                      ),
                  )
                : this.directCalls(declaration);
        const reachable = new EmissionSet<SupportedFunction>();
        const collect = (declaration: SupportedFunction): void => {
            if (reachable.has(declaration)) return;
            reachable.add(declaration);
            for (const called of direct(declaration)) collect(called);
        };
        collect(root);
        const callers = new EmissionMap<
            SupportedFunction,
            Set<SupportedFunction>
        >();
        for (const declaration of reachable) {
            for (const called of direct(declaration)) {
                if (!reachable.has(called)) continue;
                const entries = callers.get(called) ?? new EmissionSet();
                entries.add(declaration);
                callers.set(called, entries);
            }
        }
        const reachesRoot = new EmissionSet<SupportedFunction>([root]);
        const pending = [root];
        while (pending.length > 0) {
            const current = pending.pop()!;
            for (const caller of callers.get(current) ?? []) {
                if (reachesRoot.has(caller)) continue;
                reachesRoot.add(caller);
                pending.push(caller);
            }
        }
        const group = [...reachable].filter((declaration) =>
            reachesRoot.has(declaration),
        );
        if (group.length === 1 && !direct(root).has(root)) {
            if (!represented) this.recursiveGroupCache.set(root, null);
            return undefined;
        }
        const ordered = [
            root,
            ...group.filter((declaration) => declaration !== root),
        ];
        if (!represented) this.recursiveGroupCache.set(root, ordered);
        return ordered;
    }

    private directCalls(
        declaration: SupportedFunction,
    ): ReadonlySet<SupportedFunction> {
        const cached = this.directCallCache.get(declaration);
        if (cached) return cached;
        const callees = new EmissionSet<SupportedFunction>();
        const body = declaration.body;
        if (body)
            forEachAnalysisNode(
                body,
                (node) => {
                    if (ts.isCallExpression(node)) {
                        // Callback arguments can call back into this function,
                        // including through an anonymous scheduler body or a
                        // function literal in a record or array the callee
                        // keeps. A named function in such a literal is a
                        // value it passes (stored storage reuses itself),
                        // unless async: each activation lowers its body, so
                        // only a group bounds a cycle through it.
                        const visitArgument = (
                            argument: ts.Expression,
                            nested: boolean,
                        ): void => {
                            const value = unwrapExpression(argument);
                            if (
                                ts.isArrowFunction(value) ||
                                ts.isFunctionExpression(value)
                            ) {
                                for (const called of this.directCalls(value))
                                    callees.add(called);
                            }
                            const callback = ts.isIdentifier(value)
                                ? tryResolveFunctionDeclaration(
                                      this.checker,
                                      value,
                                  )
                                : undefined;
                            if (
                                callback &&
                                (!nested || isAsyncFunction(callback))
                            )
                                callees.add(callback);
                            if (ts.isArrayLiteralExpression(value))
                                for (const element of value.elements)
                                    visitArgument(
                                        ts.isSpreadElement(element)
                                            ? element.expression
                                            : element,
                                        true,
                                    );
                            if (ts.isObjectLiteralExpression(value))
                                for (const property of value.properties) {
                                    if (ts.isPropertyAssignment(property))
                                        visitArgument(
                                            property.initializer,
                                            true,
                                        );
                                    else if (
                                        ts.isShorthandPropertyAssignment(
                                            property,
                                        )
                                    )
                                        visitArgument(property.name, true);
                                    else if (ts.isMethodDeclaration(property))
                                        for (const called of this.directCalls(
                                            property,
                                        ))
                                            callees.add(called);
                                }
                        };
                        for (const argument of node.arguments)
                            visitArgument(argument, false);
                    }
                    if (
                        ts.isCallExpression(node) &&
                        ts.isIdentifier(node.expression)
                    ) {
                        const called = tryResolveFunctionDeclaration(
                            this.checker,
                            node.expression,
                        );
                        if (called) callees.add(called);
                    }
                    // An immediately invoked function runs here.
                    if (ts.isCallExpression(node)) {
                        const invoked = unwrapExpression(node.expression);
                        if (
                            ts.isArrowFunction(invoked) ||
                            ts.isFunctionExpression(invoked)
                        )
                            callees.add(invoked);
                    }
                },
                { skip: (node) => node !== body && ts.isFunctionLike(node) },
            );
        // A function nested in this one lowers inside its body, where what
        // it captures is in scope: its calls are this function's, never a
        // group sibling lowered beside it.
        const own = new EmissionSet<SupportedFunction>();
        const expanded = new EmissionSet<SupportedFunction>();
        const add = (called: SupportedFunction): void => {
            if (
                called === declaration ||
                !ts.findAncestor(called.parent, (node) => node === declaration)
            ) {
                own.add(called);
                return;
            }
            if (expanded.has(called)) return;
            expanded.add(called);
            for (const inner of this.directCalls(called)) add(inner);
        };
        for (const called of callees) add(called);
        this.directCallCache.set(declaration, own);
        return own;
    }

    /**
     * Whether this group's callback storage must outlive the emitting
     * scope. One verdict covers every member: an escaping member's body
     * reaches its siblings through their `[&]`-captured references, so if
     * any member survives the scope, every member's object must. The
     * verdict depends only on source shape, so it is cached per root the
     * way the group itself is.
     */
    private groupStorageEscapes(
        program: ts.Program,
        declarations: readonly SupportedFunction[],
    ): boolean {
        const root = declarations[0]!;
        let known = groupEscapes.get(program);
        if (!known) groupEscapes.set(program, (known = new WeakMap()));
        const cached = known.get(root);
        if (cached !== undefined) return cached;
        // This source-only cache must not depend on which siblings already
        // have storage at one call site.
        const group = this.recursiveGroup(root) ?? declarations;
        const escapes = recursiveStorageEscapes(
            program,
            this.checker,
            new EmissionSet(group),
            group.flatMap((declaration) =>
                declaration.body ? [declaration.body] : [],
            ),
        );
        known.set(root, escapes);
        return escapes;
    }

    /** An assertion to T does not convert an unknown runtime value into T's
     * native storage. Retain its dynamic kind and source object identity. */
    private hasDynamicReturnSource(
        context: UserFunctionContext,
        declaration: SupportedFunction,
    ): boolean {
        const dynamic = (expression: ts.Expression): boolean => {
            const value = unwrapExpression(expression);
            if (isOperandSelection(value))
                return yieldedOperands(value).some(({ operand }) =>
                    dynamic(operand),
                );
            if (
                ts.isObjectLiteralExpression(value) &&
                value.properties.some(
                    (property) =>
                        ts.isSpreadAssignment(property) &&
                        dynamic(property.expression),
                )
            )
                return true;
            const type = this.checker.getTypeAtLocation(value);
            return (
                (type.flags & ts.TypeFlags.TypeParameter) === 0 &&
                context.dataTypes.dynamicJsonType(type) !== undefined
            );
        };
        if (!declaration.body) return false;
        if (!ts.isBlock(declaration.body)) return dynamic(declaration.body);
        let found = false;
        forEachReturn(declaration.body.statements, (statement) => {
            if (statement.expression && dynamic(statement.expression))
                found = true;
        });
        return found;
    }

    /**
     * `record` with each member, nested records' included, that names a
     * native temporary no binding tracks (`walls.filter(...)` in a record
     * literal argument) pinned to a tracked caller binding; the record
     * itself when none does.
     */
    private pinUntrackedMembers(
        context: UserFunctionContext,
        record: Value,
        seen = new Set<Value>(),
    ): Value {
        const properties = record.recordProperties;
        // A record graph may hold itself: each record is pinned once.
        if (!properties || seen.has(record)) return record;
        seen.add(record);
        let changed = false;
        const pinned: Record<string, Value> = {};
        for (const [key, member] of Object.entries(properties)) {
            const next =
                member.kind === "record"
                    ? this.pinUntrackedMembers(context, member, seen)
                    : member.kind === "data" &&
                        cppIdentifierPattern.test(member.cpp) &&
                        !context.hasNativeBinding(member.cpp)
                      ? context.bindings.pinValueToTemporary(
                            member,
                            "shared_member",
                        )
                      : member;
            changed ||= next !== member;
            pinned[key] = next;
        }
        return changed ? { ...record, recordProperties: pinned } : record;
    }

    private lowerRecursiveGroup(
        context: UserFunctionContext,
        root: UserFunctionIr,
        call: ts.Node,
        rootArguments: readonly Value[],
        declarations: readonly SupportedFunction[],
        recursive = true,
        pinArguments = true,
        reuseCallSite = false,
    ): Value {
        try {
            return this.lowerGroup(
                context,
                root,
                call,
                rootArguments,
                declarations,
                recursive,
                pinArguments,
                reuseCallSite,
            );
        } catch (error) {
            // A recursive group has no inline form: a body it cannot share
            // refuses here.
            if (recursive && error instanceof SharedCallRequiresInline)
                context.fail(call, error.message);
            throw error;
        }
    }

    private lowerGroup(
        context: UserFunctionContext,
        root: UserFunctionIr,
        call: ts.Node,
        rootArguments: readonly Value[],
        declarations: readonly SupportedFunction[],
        recursive: boolean,
        pinArguments: boolean,
        reuseCallSite: boolean,
    ): Value {
        if (
            recursive &&
            context.options.workers &&
            declarations.some(isAsyncFunction)
        ) {
            // Every sibling must survive suspension. Materialize the group with
            // the stored-function body/ownership protocol, including sync peers.
            context.reachJsData();
            context.bindings.pushScope(context.allocateUserFunctionPrefix());
            try {
                const entries = declarations.map((declaration) => {
                    const type = context.dataTypes.fromTsType(
                        this.checker.getTypeAtLocation(declaration),
                        declaration,
                    );
                    if (type?.kind !== "function")
                        context.fail(
                            declaration,
                            "Async recursive groups require owned function signatures.",
                        );
                    const cell = emitSharedCell(
                        context,
                        context.allocateTemporaryCppName("recursive_callback"),
                        { type: context.dataTypes.cppType(type) },
                    );
                    const value = {
                        ...context.dataValue(cell.cpp, type),
                        sharedStorageCpp: cell.sharedStorageCpp,
                    };
                    context.bindings.bindCompileTimeValue(
                        this.declarationIdentifier(declaration),
                        value,
                    );
                    return { declaration, type, value };
                });
                for (const entry of entries) {
                    const cpp = context.compileStoredDataFunction(
                        entry.declaration,
                        entry.type,
                    );
                    context.emit({
                        kind: "expression",
                        code: `${entry.value.cpp} = ${cpp};`,
                    });
                }
                const entry = entries.find(
                    (entry) => entry.declaration === root.declaration,
                )!;
                return context.dataLowerer.compileFunctionValueCall(
                    entry.value,
                    rootArguments,
                    call,
                );
            } finally {
                context.bindings.popScope();
            }
        }
        const argumentExpressions =
            pinArguments && ts.isCallExpression(call) ? call.arguments : [];
        const callSiteEffects =
            !recursive &&
            root.declaration.body !== undefined &&
            context.canReplaySharedCallEffects(root.declaration.body);
        if (callSiteEffects && !reuseCallSite) {
            // Reached factories do not necessarily record a construction on
            // every call: a runtime queue may invoke them conditionally. The
            // existing reusable-body checkpoint proves that distinction and
            // keeps its native definition in the ordinary specialization cache.
            try {
                return context.probeEmission(() =>
                    this.lowerRecursiveGroup(
                        context,
                        root,
                        call,
                        rootArguments,
                        declarations,
                        recursive,
                        pinArguments,
                        true,
                    ),
                );
            } catch (error) {
                if (
                    !(error instanceof SharedCallRequiresInline) &&
                    !(error instanceof CompileError)
                )
                    throw error;
            }
        }
        // A replayed call records its constructions at this site; one that
        // reaches them through a callback keeps the callback's iteration
        // facts only inline.
        if (
            callSiteEffects &&
            context.reachesOpaqueCallee(root.declaration.body!)
        )
            throw new SharedCallRequiresInline(
                "A shared body reaches its constructions through a callback.",
            );
        rootArguments = rootArguments.map((value, index) => {
            const expression = argumentExpressions[index];
            return isHandleKind(value.kind) &&
                ((expression !== undefined &&
                    !ts.isIdentifier(unwrapExpression(expression))) ||
                    !cppIdentifierPattern.test(value.cpp))
                ? context.bindings.pinValueToTemporary(
                      value,
                      "resource_argument",
                      expression ?? (ts.isExpression(call) ? call : undefined),
                  )
                : value;
        });
        const entries = declarations.map((declaration) => {
            const name = recursive
                ? this.declarationName(declaration)
                : root.name;
            const ir = this.recursiveIrFor(declaration, name, (node, message) =>
                context.fail(node, message),
            );
            const signature =
                this.checker.getSignatureFromDeclaration(declaration);
            if (!signature) {
                context.fail(
                    declaration,
                    "Recursive function has no callable signature.",
                );
            }
            // An expression body returns its value.
            const asyncWithoutValueReturn =
                isAsyncFunction(declaration) &&
                (!declaration.body ||
                    (ts.isBlock(declaration.body) &&
                        !this.containsValueReturn(
                            declaration.body.statements,
                        )));
            const returnTsType = asyncWithoutValueReturn
                ? undefined
                : nativeReturnTsType(
                      this.checker,
                      this.checker.getReturnTypeOfSignature(signature),
                      declaration,
                      { unwrapPromise: !context.options.workers },
                  );
            const dynamicReturn =
                returnTsType &&
                this.hasDynamicReturnSource(context, declaration);
            const mappedReturnType = dynamicReturn
                ? ({ kind: "json" } as const)
                : returnTsType
                  ? (context.dataTypes.dynamicJsonType(returnTsType) ??
                    this.sharedReturnType(context, returnTsType, declaration))
                  : undefined;
            const returnType =
                mappedReturnType?.kind === "struct" &&
                context.dataTypes.carriesHandle(mappedReturnType)
                    ? context.dataTypes.markStoredObjectReferences(
                          mappedReturnType,
                      )
                    : mappedReturnType;
            if (returnTsType && !returnType) {
                context.fail(
                    declaration,
                    "Recursive function return type must be plain data or void.",
                );
            }
            if (
                returnTsType &&
                (returnTsType.flags & ts.TypeFlags.TypeParameter) !== 0 &&
                returnType?.kind === "struct" &&
                !context.dataTypes.isReferenceStruct(returnType.name)
            ) {
                context.fail(
                    declaration,
                    "Generic recursive record returns require owned object storage to preserve source aliases.",
                );
            }
            const returnsArray = context.dataTypes.returnsArray(returnType);
            const arrayStorage = returnsArray
                ? arrayReturnStorage(this.checker, declaration)
                : undefined;
            // The root's parameters whose argument binds them present
            // (`bindsPresent`) and whose presence the body tests: the body
            // specializes on that presence, each holding its present type.
            const presentParameters: number[] = [];
            const parameterTypes = ir.parameters.map(
                ({ type, declaration: parameter }, index) => {
                    let mapped =
                        dynamicReturn && type === returnTsType
                            ? ({ kind: "json" } as const)
                            : (context.dataTypes.dynamicJsonType(type) ??
                              context.dataTypes.fromTsType(type, parameter));
                    const presentArgument =
                        declaration === root.declaration && !recursive
                            ? rootArguments[index]
                            : undefined;
                    // A default tests its parameter too.
                    if (
                        presentArgument &&
                        (parameter.initializer !== undefined ||
                            this.presenceTested(
                                parameter,
                                declaration,
                                mapped,
                            )) &&
                        bindsPresent(presentArgument)
                    ) {
                        if (mapped?.kind === "optional") mapped = mapped.inner;
                        presentParameters.push(index);
                    }
                    const supplied =
                        declaration === root.declaration
                            ? rootArguments[index]?.dataType
                            : undefined;
                    // Iterable is a protocol; the reached collection supplies
                    // its storage. Retaining the expression as a static argument
                    // would leave separately emitted bodies naming caller locals.
                    if (!mapped && supplied && libraryName(type) === "Iterable")
                        mapped = supplied;
                    // A concrete typed view remains a live object when passed
                    // through ArrayLike<number>; widening into a double span
                    // would sever aliases and cannot read buffer-backed views.
                    if (
                        mapped?.kind === "span" &&
                        mapped.element.kind === "number" &&
                        supplied &&
                        (isTypedArrayType(supplied) ||
                            supplied.kind === "numberindex")
                    )
                        mapped = supplied;
                    const freshMatchingArray =
                        arrayStorage === "fresh" &&
                        mapped?.kind === "span" &&
                        returnType?.kind === "vector" &&
                        dataTypesEqual(mapped.element, returnType.element);
                    if (mapped && returnsArray && !freshMatchingArray) {
                        mapped = context.dataTypes.ownReturnedArray(mapped);
                    }
                    // A readonly array the function compares, keeps or hands
                    // on is its caller's array object; one it only reads is
                    // lent as a borrowed view.
                    if (
                        mapped &&
                        ts.isIdentifier(parameter.name) &&
                        !parameterOnlyRead(
                            this.checker,
                            declaration,
                            parameter.name,
                        )
                    )
                        mapped = context.dataTypes.ownReadonlyArray(
                            mapped,
                            type,
                        );
                    // A node parameter its recursion hands other nodes (a
                    // hierarchy walk over `children`) holds runtime handles:
                    // the SceneNode slot every node kind converts to.
                    const rootArgument =
                        declaration === root.declaration
                            ? rootArguments[index]
                            : undefined;
                    if (
                        this.nodeSlots &&
                        mapped?.kind === "handle" &&
                        (mapped.handle === "scene-node" ||
                            mapped.handle === "transform-node") &&
                        rootArgument &&
                        recursive &&
                        this.recursiveArgumentVaries(
                            declarations,
                            root.declaration,
                            parameter.name,
                            index,
                            rootArgument,
                        )
                    )
                        return {
                            kind: "handle",
                            handle: "scene-node",
                        } as const;
                    // A recursion hands its parameter other values at run
                    // time: a handle storing its engine, or naming a run-time
                    // identity, is one runtime value of every frame. A body
                    // no call re-enters specializes on each caller's handles
                    // (a material an API reads at generation), run-time
                    // identities aside.
                    const inner =
                        mapped?.kind === "optional" ? mapped.inner : mapped;
                    const compileTime =
                        mapped !== undefined &&
                        (recursive
                            ? context.dataTypes.carriesEngineBoundHandle(mapped)
                            : context.dataTypes.carriesHandle(mapped) &&
                              !(
                                  inner?.kind === "handle" &&
                                  isRuntimeIdentityHandleKind(inner.handle)
                              ));
                    return mapped && mapped.kind !== "function" && !compileTime
                        ? mapped
                        : undefined;
                },
            );
            const parameterReadOnly = ir.parameters.map(
                ({ name: parameter }) => {
                    if (!ts.isIdentifier(parameter))
                        context.fail(
                            parameter,
                            "Recursive function parameters require identifiers.",
                        );
                    return parameterIsReadOnly(
                        this.checker,
                        declaration,
                        parameter,
                    );
                },
            );
            const cppName =
                `bbl_recursive_${context.allocateUserFunctionPrefix()}` +
                sanitizeCppIdentifier(name);
            const captured = new Array<Value | undefined>(
                parameterTypes.length,
            );
            const value: Value = {
                kind: "callback",
                cpp: cppName,
                callbackDeclaration: declaration,
                nativeCallbackParameterTypes: parameterTypes,
                nativeCallbackStaticArguments: captured,
                ...(returnType ? { nativeCallbackReturnType: returnType } : {}),
            };
            return {
                ir,
                declaration,
                returnType,
                parameterTypes,
                presentParameters,
                parameterReadOnly,
                cppName,
                captured,
                value,
                returnMetadata: undefined as Value | undefined,
                callSiteEffects,
                argumentFacts:
                    callSiteEffects &&
                    declaration.body &&
                    context.requiresStaticDataIteration(declaration.body)
                        ? rootArguments
                        : [],
            };
        });
        const entryByDeclaration = new EmissionMap(
            entries.map((entry) => [entry.declaration, entry]),
        );
        const rootEntry = entryByDeclaration.get(root.declaration)!;
        root.parameters.forEach((parameter, index) => {
            const argument = rootArguments[index];
            if (
                parameter.declaration.initializer &&
                (!argument || absenceOf(argument) === "undefined")
            ) {
                // A default the recursion overrides (`walk(child, world)` under
                // `walk(root)`) or hands on as itself (`walk(child, into)`)
                // is a runtime parameter: the entry passes the default it
                // evaluated once, as the recursive calls pass theirs, when it
                // reads nothing of the callee. A captured parameter that the
                // recursion only hands on captures that one evaluation.
                const absent = argument ?? undefinedValue();
                const independent =
                    recursive &&
                    this.callerIndependentDefault(
                        parameter.declaration.initializer,
                        root.declaration,
                    );
                const passes =
                    recursive &&
                    this.recursionPassesArgument(
                        declarations,
                        root.declaration,
                        index,
                    );
                let variesAnswer: boolean | undefined;
                const varies = (): boolean =>
                    (variesAnswer ??= this.recursiveArgumentVaries(
                        declarations,
                        root.declaration,
                        parameter.name,
                        index,
                        absent,
                    ));
                if (
                    independent &&
                    !rootEntry.parameterTypes[index] &&
                    passes &&
                    !varies()
                ) {
                    // Native storage of the declared type: the recursion
                    // grows the one object every frame captures.
                    const declared = context.dataTypes.fromTsType(
                        this.checker.getTypeAtLocation(parameter.declaration),
                        parameter.declaration,
                    );
                    const initializer = parameter.declaration.initializer;
                    const supplied = declared
                        ? context.bindings.pinValueToTemporary(
                              context.dataLowerer.leafValue(
                                  context.dataLowerer.compileForSink(
                                      initializer,
                                      declared,
                                  ),
                                  declared,
                              ),
                              "recursive_default",
                              initializer,
                          )
                        : context.compileValue(initializer);
                    rootArguments = rootArguments.map((value, position) =>
                        position === index ? supplied : value,
                    );
                    rootEntry.captured[index] = supplied;
                    return;
                }
                if (
                    independent &&
                    rootEntry.parameterTypes[index] &&
                    (passes || varies())
                ) {
                    const supplied = context.compileValue(
                        parameter.declaration.initializer,
                    );
                    rootArguments = rootArguments.map((value, position) =>
                        position === index ? supplied : value,
                    );
                    // As the mapping above keeps a typed view an
                    // ArrayLike<number> parameter is supplied with.
                    const declared = rootEntry.parameterTypes[index];
                    if (
                        declared?.kind === "span" &&
                        declared.element.kind === "number" &&
                        supplied.dataType &&
                        (isTypedArrayType(supplied.dataType) ||
                            supplied.dataType.kind === "numberindex")
                    )
                        rootEntry.parameterTypes[index] = supplied.dataType;
                    return;
                }
                // Keep omission until the callee binds its parameters: defaults
                // can read earlier parameters and must run on every invocation.
                // A recursive call that hands the parameter on passes the
                // root's evaluated default, which omission would re-evaluate.
                if (passes)
                    context.fail(
                        parameter.declaration,
                        "A recursive call hands on a parameter whose default reads the callee; the root's one evaluation is not represented.",
                    );
                rootEntry.parameterTypes[index] = undefined;
                rootEntry.captured[index] = absent;
                return;
            }
            // Engine objects an argument holds where the parameter's type
            // declares none settle that storage first: the record type that
            // views them (`requireArgumentRecordView`), and an `unknown`
            // member their conversion fills. Lowered after, the body reads
            // those objects, not documents.
            const expression = argumentExpressions[index];
            const parameterStorage = rootEntry.parameterTypes[index];
            if (
                argument &&
                expression &&
                parameterStorage &&
                holdsEngineObject(
                    this.checker,
                    context.program,
                    this.checker.getTypeAtLocation(expression),
                ) &&
                !holdsEngineObject(
                    this.checker,
                    context.program,
                    parameter.type,
                )
            ) {
                if (argument.dataType)
                    context.dataTypes.requireArgumentRecordView(
                        parameterStorage,
                        argument.dataType,
                        expression,
                    );
                if (holdsUnknownMember(this.checker, parameter.type))
                    try {
                        context.probeEmission(() =>
                            context.dataLowerer.compileKnownValueForSink(
                                argument,
                                parameterStorage,
                                expression,
                            ),
                        );
                    } catch (error) {
                        // A conversion that refuses leaves the body to decide.
                        if (!(error instanceof CompileError)) throw error;
                    }
            }
            const represented = argument
                ? (nativeStructuralViewType(argument) ?? argument.dataType)
                : undefined;
            const argumentType =
                represented?.kind === "optional"
                    ? represented.inner
                    : represented;
            const declared = rootEntry.parameterTypes[index];
            const parameterType =
                declared?.kind === "optional" ? declared.inner : declared;
            if (
                !recursive &&
                argumentType?.kind === "struct" &&
                parameterType?.kind === "map" &&
                parameterType.dictionary
            )
                throw new SharedCallRequiresInline(
                    "A record argument would bind a dictionary parameter of a shared body.",
                );
            // A structural projection allocates a new record. Both shared
            // methods and functions must retain the caller's object identity.
            if (
                !recursive &&
                parameterType?.kind === "struct" &&
                (argumentType?.kind === "struct" ||
                    isNativeStructuralView(argumentType) ||
                    (argument &&
                        context.bindings.containsPlatformEvent(argument))) &&
                (!argumentType || !dataTypesEqual(argumentType, parameterType))
            )
                throw new SharedCallRequiresInline(
                    "A shared body parameter would copy a record of another type.",
                );
            if (
                rootEntry.returnType?.kind === "json" &&
                argument?.kind === "record" &&
                rootEntry.parameterTypes[index]?.kind !== "json"
            ) {
                // A captured record may be returned through the dynamic boundary.
                // Give its view a caller-owned home before emitting the callee.
                try {
                    context.probeEmission(() =>
                        context.dataLowerer.compileKnownValueForSink(
                            argument,
                            { kind: "json" },
                            argumentExpressions[index] ?? call,
                        ),
                    );
                } catch (error) {
                    // A function may only return a scalar from an otherwise
                    // unrepresentable record. Its reached return still decides.
                    if (!(error instanceof CompileError)) throw error;
                }
            }
            const symbol = ts.isIdentifier(parameter.name)
                ? declaredSymbol(this.checker, parameter.name)
                : undefined;
            const loopBound =
                callSiteEffects &&
                argument?.staticNumber !== undefined &&
                symbol &&
                root.declaration.body &&
                someAnalysisNode(
                    root.declaration.body,
                    (node) =>
                        ts.isForStatement(node) &&
                        node.condition !== undefined &&
                        someAnalysisNode(
                            node.condition,
                            (part) =>
                                ts.isIdentifier(part) &&
                                declaredSymbol(this.checker, part) === symbol,
                        ),
                );
            const tupleFacts =
                argument &&
                rootEntry.argumentFacts.length > 0 &&
                rootEntry.parameterTypes[index]?.kind === "tuple" &&
                (argument.tupleElements ||
                    argument.staticElementsOwner?.staticElements ||
                    argument.staticElements);
            // A run-time document is the body's argument, not a value it
            // captures: its parameter holds the document.
            if (
                argument?.kind !== "record" &&
                argument?.dataType?.kind === "json" &&
                rootEntry.parameterTypes[index]?.kind !== "json"
            ) {
                rootEntry.parameterTypes[index] = { kind: "json" };
                return;
            }
            if (
                (argument?.kind === "record" &&
                    !(
                        recursive &&
                        rootEntry.parameterTypes[index]?.kind === "struct"
                    ) &&
                    rootEntry.parameterTypes[index]?.kind !== "json") ||
                tupleFacts ||
                (argument &&
                    rootEntry.parameterReadOnly[index] &&
                    (argument.staticString !== undefined ||
                        argument.staticBoolean !== undefined ||
                        argument.kind === "json-null" ||
                        loopBound) &&
                    !(
                        recursive &&
                        rootEntry.parameterTypes[index] &&
                        this.recursiveArgumentVaries(
                            declarations,
                            root.declaration,
                            parameter.name,
                            index,
                            argument,
                        )
                    ))
            ) {
                rootEntry.parameterTypes[index] = undefined;
                rootEntry.captured[index] = argument;
                return;
            }
            if (rootEntry.parameterTypes[index]) return;
            const value =
                argument ??
                (parameter.declaration.questionToken
                    ? undefinedValue()
                    : context.fail(
                          parameter.declaration,
                          `Recursive function requires argument '${parameter.name.getText()}'.`,
                      ));
            rootEntry.captured[index] = value;
        });

        // Resource containers and JSON arguments are specialized through their
        // values. Give expressions caller-side storage so the emitted body's
        // closure captures their value, including any temporary dependencies.
        // A shared body is emitted apart from its caller: a captured record's
        // member that names a caller temporary no binding tracks gets
        // caller-side storage too.
        rootEntry.captured.forEach((value, index) => {
            if (
                value?.kind === "data" &&
                value.dataType &&
                (value.dataType.kind === "json" ||
                    context.dataTypes.carriesHandle(value.dataType))
            )
                rootEntry.captured[index] =
                    context.bindings.pinValueToTemporary(
                        value,
                        "shared_argument",
                        argumentExpressions[index],
                    );
            else if (value?.kind === "record" && !recursive)
                rootEntry.captured[index] = this.pinUntrackedMembers(
                    context,
                    value,
                );
        });

        // A platform event is a local of the listener body that received
        // it; a separate native body cannot name it.
        if (
            !recursive &&
            rootEntry.captured.some(
                (value) =>
                    value !== undefined &&
                    context.bindings.containsPlatformEvent(value),
            )
        )
            throw new SharedCallRequiresInline(
                "A shared body would capture a platform event.",
            );
        const escapes = this.groupStorageEscapes(context.program, declarations);
        const sharedBody = !recursive;
        const scope = sharedBody
            ? {
                  lexical: this.sharedBodyScope,
                  emission: 0,
                  block: 0,
                  continuation: -1,
              }
            : context.functionEmissionScope();
        // A survey lowers a shared body once per attempt (`repeatedSurveyCall`):
        // it keys no specialization to find again.
        const specialization =
            (callSiteEffects && !reuseCallSite) ||
            (sharedBody && activeSurvey() !== undefined)
                ? undefined
                : this.emittedRecursiveGroups.key(
                      scope,
                      [
                          context.dataTypes.captureTypeArguments(),
                          rootEntry.captured,
                          rootEntry.presentParameters,
                          reuseCallSite ? rootEntry.argumentFacts : undefined,
                          reuseCallSite,
                          declarations.some((declaration) =>
                              this.readsReceiver(declaration),
                          )
                              ? context.activeThis()
                              : undefined,
                          functionDependencies(context, declarations),
                          // A body calling a method whose recursive group is being
                          // emitted calls that group, which the next group is not.
                          context.classLowerer.activeRecursion(),
                      ],
                      context,
                  );
        // A survey's probe calls the body an earlier probe lowered on the
        // same storage, with the same inputs, as the specialization it
        // emitted, beginning its statements again.
        const survey =
            sharedBody &&
            context.speculating &&
            !context.dataTypes.captureTypeArguments()
                ? activeSurvey()
                : undefined;
        const epoch = survey?.speculativeEpoch();
        const inputs: ProbedSpecialization | undefined = epoch && {
            parameterTypes: [...rootEntry.parameterTypes],
            captured: [...rootEntry.captured],
            dependencies: functionDependencies(context, declarations),
            receiver: declarations.some((declaration) =>
                this.readsReceiver(declaration),
            )
                ? context.activeThis()
                : undefined,
        };
        const probed =
            epoch && inputs
                ? this.probedSharedBodies
                      .get(epoch)
                      ?.get(root.declaration)
                      ?.find((entry) =>
                          sameProbedSpecialization(entry.inputs, inputs),
                      )
                : undefined;
        if (probed) survey?.touchProbed(probed.statements);
        const previous =
            specialization === undefined
                ? probed
                : this.emittedRecursiveGroups.get(
                      root.declaration,
                      specialization,
                  );
        if (previous) {
            const result = this.compileSpecializedCallbackCall(
                context,
                call,
                previous.value,
                rootArguments,
                argumentExpressions,
                !recursive,
            );
            return this.sharedReturnValue(
                context,
                result,
                previous.returnMetadata,
                call,
            );
        }
        // A specialization that could not be shared is not probed again.
        const declineKey =
            sharedBody && specialization !== undefined
                ? specialization
                : undefined;
        if (
            declineKey !== undefined &&
            this.declinedSharedBodies.get(root.declaration)?.has(declineKey)
        )
            throw new SharedCallRequiresInline(
                "This specialization declined a shared body.",
            );
        try {
            context.reachJsData();
            const localGroup =
                escapes && recursive
                    ? undefined
                    : {
                          cpp: `bbl_recursive_${context.allocateUserFunctionPrefix()}group`,
                          bodies: new Map<SupportedFunction, string>(),
                      };
            for (const entry of entries) {
                if (localGroup) {
                    if (!recursive) writable(entry.value).cpp = localGroup.cpp;
                    continue;
                }
                const returnCpp = entry.returnType
                    ? context.dataTypes.cppType(entry.returnType)
                    : "void";
                const parametersCpp = entry.parameterTypes
                    .map((type, index) =>
                        type
                            ? this.recursiveParameterCpp(
                                  context.dataTypes,
                                  type,
                                  entry.parameterReadOnly[index]!,
                                  type.kind === "struct" &&
                                      context.dataTypes.isReferenceStruct(
                                          type.name,
                                      ) &&
                                      borrowsReferenceParameter(
                                          context,
                                          entry.ir.parameters[index]!.name,
                                          type,
                                      ),
                              )
                            : undefined,
                    )
                    .filter((type): type is string => type !== undefined);
                const storage = context.emitNativeCallbackStorage(
                    entry.cppName,
                    `${returnCpp}(${parametersCpp.join(", ")})`,
                    escapes,
                );
                Object.assign(writable(entry.value), storage);
                entry.cppName = storage.cpp;
            }

            // These symbol bindings exist only while the specialized bodies are
            // generated. A later source call may observe different compile-time
            // class/resource arguments and receives its own local specialization.
            const emitBodies = (): void => {
                const recursiveValues =
                    localGroup && recursive
                        ? entries.map((member) => member.value)
                        : undefined;
                for (const entry of recursive ? entries : []) {
                    const identifier = this.declarationIdentifier(
                        entry.declaration,
                    );
                    context.bindings.bindLocalValue(identifier, entry.value);
                }
                const pending = new EmissionSet(entries);
                while (pending.size > 0) {
                    const entry = [...pending].find((candidate) =>
                        candidate.parameterTypes.every(
                            (type, index) =>
                                type !== undefined ||
                                candidate.captured[index] !== undefined,
                        ),
                    );
                    if (!entry) {
                        context.fail(
                            call,
                            "Recursive function group has a compile-time parameter that no reached call supplies.",
                        );
                    }
                    pending.delete(entry);
                    entry.returnMetadata = this.emitRecursiveFunctionBody(
                        context,
                        entry,
                        escapes,
                        localGroup && {
                            ...(recursiveValues
                                ? {
                                      self: {
                                          name: `bbl_recursive_${context.allocateUserFunctionPrefix()}self`,
                                          values: recursiveValues,
                                      },
                                  }
                                : {}),
                            ...(sharedBody
                                ? { sharedName: localGroup.cpp }
                                : {}),
                            accept: (body) =>
                                localGroup.bodies.set(entry.declaration, body),
                        },
                    );
                }
            };
            const emitted = (): void => {
                context.bindings.pushScope(
                    context.allocateUserFunctionPrefix(),
                );
                try {
                    if (sharedBody && (!callSiteEffects || reuseCallSite))
                        context.emitReusableNativeBody(
                            root.declaration,
                            emitBodies,
                            reuseCallSite,
                        );
                    else emitBodies();
                } finally {
                    context.bindings.popScope();
                }
            };
            let begun: readonly ts.Statement[] | undefined;
            if (survey) begun = survey.beganInProbe(emitted).statements;
            else emitted();
            if (localGroup) {
                const bodies = entries
                    .map((entry) => localGroup.bodies.get(entry.declaration)!)
                    .join(",\n");
                if (sharedBody) writable(rootEntry.value).cpp = bodies;
                else {
                    context.emit({
                        kind: "declaration",
                        type: "auto",
                        name: localGroup.cpp,
                        initializer: recursive
                            ? `bbl::js::make_recursive_group(\n${bodies}\n)`
                            : bodies,
                    });
                    const binding = context.registerNativeBinding(
                        localGroup.cpp,
                        false,
                        true,
                    );
                    for (const [index, entry] of entries.entries()) {
                        writable(entry.value).cpp = recursive
                            ? `${localGroup.cpp}.template call<${index}>`
                            : localGroup.cpp;
                        writable(entry.value).nativeCaptures = [binding];
                    }
                }
            }
            if (
                epoch &&
                inputs &&
                begun &&
                survey?.speculativeEpoch() === epoch
            ) {
                let bodies = this.probedSharedBodies.get(epoch);
                if (!bodies)
                    this.probedSharedBodies.set(
                        epoch,
                        (bodies = new Map<ts.Node, ProbedSharedBody[]>()),
                    );
                let lowered = bodies.get(root.declaration);
                if (!lowered) bodies.set(root.declaration, (lowered = []));
                lowered.push({
                    inputs,
                    value: rootEntry.value,
                    returnMetadata: rootEntry.returnMetadata,
                    statements: begun,
                });
            }
            if (specialization !== undefined) {
                this.emittedRecursiveGroups.set(
                    root.declaration,
                    specialization,
                    {
                        value: rootEntry.value,
                        returnMetadata: rootEntry.returnMetadata,
                    },
                );
            }
            const result = this.compileSpecializedCallbackCall(
                context,
                call,
                rootEntry.value,
                rootArguments,
                argumentExpressions,
                !recursive,
            );
            return this.sharedReturnValue(
                context,
                result,
                rootEntry.returnMetadata,
                call,
            );
        } catch (error) {
            if (
                declineKey !== undefined &&
                (error instanceof SharedCallRequiresInline ||
                    error instanceof CompileError)
            ) {
                let declined = this.declinedSharedBodies.get(root.declaration);
                if (!declined) {
                    declined = new Set();
                    this.declinedSharedBodies.set(root.declaration, declined);
                }
                declined.add(declineKey);
            }
            throw error;
        }
    }

    private sharedReturnValue(
        context: UserFunctionContext,
        result: Value,
        metadata: Value | undefined,
        call: ts.Node,
    ): Value {
        if (result.kind !== "void") {
            result = { ...result, nativeOwnedRvalue: true };
        }
        if (!metadata) return result;
        if (isHandleKind(result.kind))
            return withNativeMetadata(result, metadata);
        if (result.kind !== "data") return result;
        if (metadata.recordProperties && result.dataType?.kind === "struct")
            result = context.bindings.pinValueToTemporary(
                result,
                "shared_return",
                ts.isExpression(call) ? call : undefined,
                true,
            );
        const projected = { ...result };
        if (knownCondition(statedTruthinessCpp(metadata)) === true)
            Object.assign(projected, {
                truthinessCpp: "true",
                optionalFoundCpp: "true",
            });
        if (metadata.recordProperties && result.dataType?.kind === "struct") {
            if (metadata.recordOwnKeys)
                projected.recordOwnKeys = metadata.recordOwnKeys;
            const fields = context.dataTypes.structFields(
                result.dataType.name,
                call,
                "accessors",
            );
            const member = context.dataTypes.memberAccess(result.dataType.name);
            const resultType = context.checker.getTypeAtLocation(call);
            projected.recordProperties = Object.fromEntries(
                Object.keys(metadata.recordProperties).map((key) => {
                    const field = fields.find(
                        (field) => field.sourceName === key,
                    );
                    if (!field || field.accessor)
                        throw new SharedCallRequiresInline(
                            `The returned record's property '${key}' has no stored field.`,
                        );
                    const property = context.dataValue(
                        `(${result.cpp})${member}${field.name}`,
                        field.type,
                    );
                    const returned = metadata.recordProperties![key];
                    const identity = returned?.engineIdentity;
                    if (
                        field.readOnly &&
                        property.kind === "engine" &&
                        identity
                    )
                        writable(property).engineIdentity = identity;
                    // The scalar every return gave a field no write in the
                    // program replaces is the field's.
                    if (
                        returned &&
                        hasScalarFacts(returned) &&
                        !recordFieldIsWritten(context, resultType, key)
                    )
                        return [key, { ...property, ...scalarFacts(returned) }];
                    return [key, property];
                }),
            );
        }
        return projected;
    }

    /** Recursive bodies run as real lambdas, so all return statements stay. */
    private recursiveIrFor(
        declaration: SupportedFunction,
        name: string,
        fail: Fail,
    ): UserFunctionIr {
        const body = declaration.body;
        if (!body) {
            fail(declaration, "Recursive function requires a body.");
        }
        const parameters = declaration.parameters.map(
            (parameter): UserFunctionParameterIr => {
                if (!ts.isIdentifier(parameter.name)) {
                    fail(
                        parameter,
                        "Recursive function parameters must be identifiers.",
                    );
                }
                return {
                    declaration: parameter,
                    name: parameter.name,
                    type: this.checker.getTypeAtLocation(parameter),
                };
            },
        );
        return {
            declaration,
            name,
            parameters,
            statements: ts.isBlock(body) ? body.statements : [],
            needsWrapper: false,
            needsValueLambda: false,
            needsLocalNative: false,
            ...(!ts.isBlock(body) ? { returnExpression: body } : {}),
        };
    }

    private emitRecursiveFunctionBody(
        context: UserFunctionContext,
        entry: {
            ir: UserFunctionIr;
            declaration: SupportedFunction;
            value: Value;
            returnType: DataType | undefined;
            parameterTypes: readonly (DataType | undefined)[];
            /** Parameters the body specializes as present (`bindsPresent`). */
            presentParameters: readonly number[];
            parameterReadOnly: readonly boolean[];
            cppName: string;
            captured: readonly (Value | undefined)[];
            callSiteEffects: boolean;
            argumentFacts: readonly Value[];
        },
        escapes: boolean,
        localGroup?: {
            self?: { name: string; values: readonly Value[] };
            sharedName?: string;
            accept: (body: string) => void;
        },
    ): Value | undefined {
        const returnCpp = entry.returnType
            ? context.dataTypes.cppType(entry.returnType)
            : "void";
        let returnMetadata: Value | undefined;
        // A separately emitted body cannot read an enclosing visibility
        // callback's argument.
        const documentHidden = context.platformDocumentHiddenCpp;
        context.platformDocumentHiddenCpp = undefined;
        context.bindings.pushScope(context.allocateUserFunctionPrefix());
        try {
            const parameterDeclarations: string[] = [];
            const runtimeParameters: RecentStringsParameter[] = [];
            const parameterBindings: Array<{
                parameter: UserFunctionParameterIr;
                value: Value;
                compileTime?: boolean;
            }> = [];
            let runtimeIndex = 0;
            const parameterPrefix = context.allocateUserFunctionPrefix();
            entry.ir.parameters.forEach((parameter, index) => {
                const type = entry.parameterTypes[index];
                if (!type) {
                    const value = entry.captured[index]!;
                    const symbol = ts.isIdentifier(parameter.name)
                        ? declaredSymbol(this.checker, parameter.name)
                        : undefined;
                    const stableHandle =
                        isHandleKind(value.kind) &&
                        symbol &&
                        entry.declaration.body &&
                        !someAnalysisNode(entry.declaration.body, (node) =>
                            writeSites(node).some(
                                ({ target }) =>
                                    ts.isIdentifier(target) &&
                                    declaredSymbol(this.checker, target) ===
                                        symbol,
                            ),
                        );
                    parameterBindings.push({
                        parameter,
                        value,
                        compileTime:
                            entry.parameterReadOnly[index] === true ||
                            stableHandle === true,
                    });
                    return;
                }
                const cppName = `${parameterPrefix}recursive_arg_${runtimeIndex++}`;
                const borrowedReference = borrowsReferenceParameter(
                    context,
                    parameter.name,
                    type,
                );
                runtimeParameters.push({
                    name: cppName,
                    type,
                    byReference:
                        passesByReference(context.dataTypes, type) ||
                        borrowedReference,
                });
                const parameterType = this.recursiveParameterCpp(
                    context.dataTypes,
                    type,
                    entry.parameterReadOnly[index]!,
                    borrowedReference,
                );
                parameterDeclarations.push(
                    `[[maybe_unused]] ${parameterType} ${cppName}`,
                );
                context.registerNativeBindingType(
                    cppName,
                    parameterType.replace(/&+$/, "").trim(),
                );
                parameterBindings.push({
                    parameter,
                    value: {
                        ...this.nativeParameterValue(
                            context,
                            parameter.name,
                            cppName,
                            type,
                        ),
                        ...(entry.parameterReadOnly[index]
                            ? { readOnly: true as const }
                            : {}),
                        ...(entry.presentParameters.includes(index)
                            ? { neverNullish: true as const }
                            : {}),
                        ...(entry.parameterReadOnly[index] &&
                        entry.argumentFacts[index]?.staticNumber !== undefined
                            ? {
                                  staticNumber:
                                      entry.argumentFacts[index].staticNumber,
                                  nativeBinding: true as const,
                              }
                            : {}),
                    },
                });
            });
            const returnedValues: Value[] = [];
            const compileReturn =
                localGroup &&
                !localGroup.self &&
                entry.returnType &&
                (context.dataTypes.carriesHandle(entry.returnType) ||
                    entry.returnType.kind === "struct")
                    ? (expression: ts.Expression, type: DataType): string => {
                          const value = context.compileValue(expression);
                          const resourceType =
                              type.kind === "optional" ? type.inner : type;
                          if (
                              resourceType.kind === "handle" &&
                              !resourceType.ownedEngine &&
                              value.kind !== resourceType.handle &&
                              value.kind !== "json-null"
                          ) {
                              throw new SharedCallRequiresInline(
                                  "A shared body would return a handle of another engine kind.",
                              );
                          }
                          if (
                              value.retainedNativeRecord ||
                              value.cameraVector ||
                              value.sceneNodeVector ||
                              value.borrowedData ||
                              value.materialUboArrayFields?.size ||
                              !storesReturnedOwners(
                                  context,
                                  value,
                                  type,
                                  expression,
                              )
                          ) {
                              throw new SharedCallRequiresInline(
                                  "A shared body would return storage it does not own.",
                              );
                          }
                          if (
                              !dataTypesEqual(
                                  context.dataLowerer.retainedResultType(
                                      value,
                                      type,
                                      expression,
                                  ),
                                  type,
                              )
                          )
                              throw new SharedCallRequiresInline(
                                  "A shared body would return a value of another retained type.",
                              );
                          returnedValues.push(value);
                          return context.dataLowerer.compileKnownValueForSink(
                              value,
                              type,
                              expression,
                          );
                      }
                    : undefined;
            context.beginNativeFunctionBody(entry.returnType, false, {
                runtimeDataLoops:
                    localGroup !== undefined && localGroup.self === undefined,
                callSiteEffects: entry.callSiteEffects,
                ...(compileReturn ? { compileReturn } : {}),
            });
            let captured: CapturedClosure;
            try {
                captured = context.dataTypes.withDynamicJsonTypes(
                    entry.returnType?.kind === "json" ||
                        entry.parameterTypes.some(
                            (type) => type?.kind === "json",
                        ),
                    () =>
                        context.captureManagedClosureLines(
                            () => {
                                if (localGroup?.self) {
                                    const binding =
                                        context.registerNativeBinding(
                                            localGroup.self.name,
                                            true,
                                        );
                                    for (const [
                                        index,
                                        value,
                                    ] of localGroup.self.values.entries()) {
                                        writable(value).cpp =
                                            `${localGroup.self.name}.template call<${index}>`;
                                        writable(value).nativeCaptures = [
                                            binding,
                                        ];
                                    }
                                }
                                for (const {
                                    parameter,
                                    value,
                                    compileTime,
                                } of parameterBindings) {
                                    if (
                                        value.nativeBinding &&
                                        runtimeParameters.some(
                                            (parameter) =>
                                                parameter.name === value.cpp,
                                        )
                                    ) {
                                        writable(value).nativeCaptures = [
                                            context.registerNativeBinding(
                                                value.cpp,
                                                true,
                                            ),
                                        ];
                                    }
                                    const initialized = this.parameterValue(
                                        context,
                                        parameter,
                                        value,
                                        undefined,
                                    );
                                    if (
                                        compileTime &&
                                        initialized === value &&
                                        ts.isIdentifier(parameter.name)
                                    ) {
                                        context.bindings.bindCompileTimeValue(
                                            parameter.name,
                                            value,
                                        );
                                        continue;
                                    }
                                    this.bindSpecializedParameter(
                                        context,
                                        entry.declaration,
                                        parameter,
                                        initialized,
                                    );
                                }
                                const body = entry.declaration.body;
                                if (!body) {
                                    context.fail(
                                        entry.declaration,
                                        "Recursive function requires a body.",
                                    );
                                }
                                if (ts.isBlock(body)) {
                                    const terminated = emitReachableStatements(
                                        {
                                            emitStatement: (statement) => {
                                                if (
                                                    ts.isReturnStatement(
                                                        statement,
                                                    ) &&
                                                    statement.expression &&
                                                    ts.isIdentifier(
                                                        statement.expression,
                                                    )
                                                )
                                                    returnMetadata =
                                                        context.bindings.lookupOptional(
                                                            statement.expression,
                                                        );
                                                context.emitStatement(
                                                    statement,
                                                );
                                            },
                                            statementTerminatesAfterLowering: (
                                                statement,
                                            ) =>
                                                context.statementTerminatesAfterLowering(
                                                    statement,
                                                ),
                                        },
                                        body.statements,
                                    );
                                    if (!terminated) context.emitFallOffEnd();
                                } else {
                                    if (!entry.returnType) {
                                        context.asyncActivations.emitDiscardedReturn(
                                            body,
                                        );
                                    } else {
                                        context.asyncActivations.refuseThenableReturn(
                                            body,
                                        );
                                        context.emit({
                                            kind: "control",
                                            code: `return ${compileReturn ? compileReturn(body, entry.returnType) : context.compileForDataSink(body, entry.returnType)};`,
                                            transfer: "return",
                                        });
                                    }
                                }
                                // A shared body's environment is built at each
                                // call and released when it returns, unless a
                                // member escapes as a value: a stored closure
                                // would outlive the caller's bindings.
                            },
                            localGroup?.sharedName !== undefined && !escapes
                                ? "call"
                                : !escapes,
                        ),
                );
                // A body closing over nothing, with no generation-time
                // parameter, answers from its runtime parameters alone.
                const prologue = functionBodyPrologue(
                    context,
                    entry.declaration,
                    entry.returnType,
                    captured.nativeCaptures.length === 0 &&
                        runtimeParameters.length === entry.ir.parameters.length
                        ? runtimeParameters
                        : undefined,
                    captured.lines,
                );
                if (prologue.locals.length > 0)
                    captured = {
                        ...captured,
                        lines: prologue.lines,
                        localBindings: [
                            ...captured.localBindings,
                            ...prologue.locals,
                        ],
                    };
                if (
                    returnedValues.length > 0 &&
                    isHandleKind(returnedValues[0]!.kind)
                ) {
                    const common = commonResourceValue(
                        returnedValues[0]!,
                        returnedValues,
                    );
                    const ownerIdentities = returnedValues.map((value) =>
                        context.capturedEngineOwnerIdentity(
                            value,
                            captured.nativeCaptures,
                        ),
                    );
                    const engineOwnerIdentity = ownerIdentities[0];
                    // The caller owns its result storage and presence test. Callee
                    // locals and capture expressions cannot cross this boundary.
                    returnMetadata = valueForKind(common.kind, {
                        cpp: "",
                        ...(engineOwnerIdentity &&
                        ownerIdentities.every(
                            (identity) => identity === engineOwnerIdentity,
                        )
                            ? { engineOwnerIdentity }
                            : {}),
                        ...(returnedValues.every(
                            (value) =>
                                value.handleIdentity === common.handleIdentity,
                        )
                            ? { handleIdentity: common.handleIdentity }
                            : {}),
                        ...Object.fromEntries(
                            metadataFieldsForKind(common.kind).map((key) => [
                                key,
                                common[key],
                            ]),
                        ),
                    });
                } else if (
                    returnedValues.length > 0 &&
                    returnedValues.every(
                        (value) =>
                            value.kind === "record" ||
                            knownCondition(statedTruthinessCpp(value)) === true,
                    )
                ) {
                    const properties = returnedValues[0]!.recordProperties;
                    const keys = properties && Object.keys(properties);
                    const sameKeys =
                        keys &&
                        returnedValues.every((value) => {
                            const current = Object.keys(
                                value.recordProperties ?? {},
                            );
                            return (
                                current.length === keys.length &&
                                current.every(
                                    (key, index) => key === keys[index],
                                )
                            );
                        });
                    returnMetadata = {
                        kind: "record",
                        cpp: "",
                        truthinessCpp: "true",
                        ...(sameKeys
                            ? {
                                  recordProperties: Object.fromEntries(
                                      Object.entries(properties).map(
                                          ([key, property]) => {
                                              const common = { ...property };
                                              const every = (
                                                  same: (
                                                      other: Value,
                                                  ) => boolean,
                                              ): boolean =>
                                                  returnedValues.every(
                                                      (value) => {
                                                          const other =
                                                              value
                                                                  .recordProperties?.[
                                                                  key
                                                              ];
                                                          return (
                                                              other !==
                                                                  undefined &&
                                                              same(other)
                                                          );
                                                      },
                                                  );
                                              if (
                                                  property.engineIdentity &&
                                                  !every(
                                                      (other) =>
                                                          other.engineIdentity ===
                                                          property.engineIdentity,
                                                  )
                                              )
                                                  delete common.engineIdentity;
                                              // A scalar every return gives
                                              // the property is the call's.
                                              if (
                                                  !every(
                                                      (other) =>
                                                          other.staticString ===
                                                              property.staticString &&
                                                          other.staticNumber ===
                                                              property.staticNumber &&
                                                          other.staticBoolean ===
                                                              property.staticBoolean,
                                                  )
                                              ) {
                                                  delete common.staticString;
                                                  delete common.staticNumber;
                                                  delete common.staticBoolean;
                                              }
                                              return [key, common];
                                          },
                                      ),
                                  ),
                                  // Records every return builds with these
                                  // keys own are the caller's own keys too.
                                  ...(returnedValues.every(
                                      (value) =>
                                          value.kind === "record" &&
                                          ownKeysKnown(
                                              context,
                                              value,
                                              entry.declaration,
                                          ),
                                  )
                                      ? { recordOwnKeys: keys }
                                      : {}),
                              }
                            : {}),
                    };
                }
            } finally {
                context.endNativeFunctionBody();
            }
            let closure: string;
            if (localGroup?.self) {
                // MSVC fails to instantiate nested generic lambdas with these
                // environments. A named invoker keeps the same traced captures.
                const name = context.allocateTemporaryCppName("recursive_body");
                const parameters = [
                    `[[maybe_unused]] Environment& ${captured.environment}`,
                    `[[maybe_unused]] Self& ${localGroup.self.name}`,
                    ...parameterDeclarations,
                ];
                const sharedName =
                    context.nativeEmission.registerSharedNativeFunction(
                        name,
                        [
                            `struct ${name} {`,
                            `    template<typename Environment, typename Self>`,
                            `    ${returnCpp} operator()(${parameters.join(", ")}) const {`,
                            ...captured.lines.map((line) => `        ${line}`),
                            "    }",
                            "};",
                        ],
                        [
                            ...captured.localBindings,
                            ...runtimeParameters.map(
                                (parameter) => parameter.name,
                            ),
                            captured.environment,
                            localGroup.self.name,
                        ],
                    );
                closure = `bbl::js::make_closure(${captured.initializer}, bblscene::${sharedName}{})`;
                writable(entry.value).nativeCaptures = captured.nativeCaptures;
            } else if (localGroup?.sharedName) {
                closure = context.nativeEmission.renderSharedClosure(
                    captured,
                    returnCpp,
                    entry.declaration,
                    parameterDeclarations.join(", "),
                    runtimeParameters.map((parameter) => parameter.name),
                    localGroup.sharedName,
                );
                writable(entry.value).nativeCaptures = captured.nativeCaptures;
            } else
                closure = renderClosure(
                    captured,
                    parameterDeclarations.join(", "),
                    returnCpp,
                );
            if (localGroup) localGroup.accept(closure);
            else
                context.emit({
                    kind: "expression",
                    // Every materialization of a named function whose closure
                    // names its function object is that object: the group's
                    // cell carries the identity every other read of the
                    // declaration carries (`callbackIdentity`), not a fresh
                    // one per group.
                    code: context.hasCallbackIdentity(
                        entry.declaration,
                        undefined,
                    )
                        ? `${entry.cppName} = {${context.callbackIdentity(entry.declaration, undefined)}u, ${closure}};`
                        : `${entry.cppName} = ${closure};`,
                });
        } finally {
            context.bindings.popScope();
            context.platformDocumentHiddenCpp = documentHidden;
        }
        return returnMetadata;
    }

    private recursiveParameterCpp(
        dataTypes: DataTypeRegistry,
        type: DataType,
        readOnly: boolean,
        borrowedReference: boolean,
    ): string {
        const cpp = dataTypes.cppType(type);
        return passesByReference(dataTypes, type) || borrowedReference
            ? `${readOnly || borrowedReference ? "const " : ""}${cpp}&`
            : cpp;
    }

    private nativeParameterValue(
        context: UserFunctionContext,
        parameter: ts.BindingName,
        name: string,
        type: DataType,
    ): Value {
        const value = context.dataValue(
            type.kind === "string" && ts.isIdentifier(parameter)
                ? `std::move(${name})`
                : name,
            type,
        );
        if (
            ts.isParameter(parameter.parent) &&
            !dataTypesEqual(type, context.dataTypes.collectionKeyStorage(type))
        )
            writable(value).engineOwnerParameter = parameter.parent;
        return value;
    }

    private declarationIdentifier(
        declaration: SupportedFunction,
    ): ts.Identifier {
        if (
            (ts.isFunctionDeclaration(declaration) ||
                ts.isFunctionExpression(declaration)) &&
            declaration.name
        ) {
            return declaration.name;
        }
        if (
            ts.isMethodDeclaration(declaration) &&
            ts.isIdentifier(declaration.name)
        ) {
            return declaration.name;
        }
        const parent = declaration.parent;
        if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
            return parent.name;
        }
        throw new Error("Recursive function must have a stable identifier.");
    }

    private declarationName(declaration: SupportedFunction): string {
        return this.declarationIdentifier(declaration).text;
    }

    /**
     * The global `Boolean` passed as a callback (`filter(Boolean)`):
     * ToBoolean of its first argument.
     */
    private booleanCallback(
        context: UserFunctionContext,
        declaration: ts.Node,
        arguments_: readonly Value[],
        callNode: ts.Node,
    ): Value | undefined {
        if (
            !ts.isIdentifier(declaration) ||
            context.bindings.lookupOptional(declaration) !== undefined ||
            libraryGlobal(this.checker, declaration) !== "Boolean"
        )
            return undefined;
        const argument = arguments_[0];
        const condition = argument
            ? context.dataLowerer.truthinessCondition(argument)
            : "false";
        if (condition === undefined)
            context.fail(
                callNode,
                "Boolean as a callback requires an argument with native truthiness.",
            );
        return booleanValue(condition);
    }

    /**
     * The global `Number` passed as a callback (`values.map(Number)`):
     * ToNumber of its first argument, `0` without one.
     */
    private numberCallback(
        context: UserFunctionContext,
        declaration: ts.Node,
        arguments_: readonly Value[],
        callNode: ts.Node,
    ): Value | undefined {
        if (
            !ts.isIdentifier(declaration) ||
            context.bindings.lookupOptional(declaration) !== undefined ||
            libraryGlobal(this.checker, declaration) !== "Number"
        )
            return undefined;
        const argument = arguments_[0];
        if (!argument) return { kind: "number", cpp: "0.0", staticNumber: 0 };
        const number = { kind: "number" } as const;
        if (argument.kind === "number" || argument.dataType?.kind === "number")
            return argument;
        context.reachJsData();
        if (isStringValue(argument))
            return {
                kind: "number",
                cpp: `bbl::js::number_from_string(${argument.cpp})`,
                dataType: number,
            };
        if (isBooleanValue(argument))
            return {
                kind: "number",
                cpp: `(${argument.cpp} ? 1.0 : 0.0)`,
                dataType: number,
            };
        if (isJsonValue(argument))
            return {
                kind: "number",
                cpp: `${argument.cpp}.to_number()`,
                dataType: number,
            };
        return context.fail(
            callNode,
            `Number as a callback supports number, string, boolean and parsed values, received ${argument.kind}.`,
        );
    }

    /** Invokes a callback over values supplied by a lowering operation. */
    /**
     * `callback`, a compile-time callback value (one a binding or a member
     * read holds, `deps.isFlorist`), called with `arguments_` as its own
     * declaration is, in the record scopes it was read with; as a predicate
     * (`predicate`), its result is the truth the declaration's result has.
     */
    public compileCallbackValueWithValues(
        context: UserFunctionContext,
        callback: Value,
        arguments_: readonly Value[],
        callNode: ts.Node,
        options: {
            discardReturn?: boolean;
            predicate?: boolean;
            body?: CallbackInvocationOptions;
        } = {},
    ): Value {
        const declaration = callback.callbackDeclaration;
        if (!declaration)
            return context.fail(
                callNode,
                "A compile-time callback value requires its declaration.",
            );
        const target = ts.isFunctionDeclaration(declaration)
            ? (declaration.name ??
              context.fail(
                  declaration,
                  "Callback function declarations require a name.",
              ))
            : declaration;
        const invoke = (): Value =>
            options.predicate
                ? this.compilePredicateWithValues(
                      context,
                      target,
                      arguments_,
                      callNode,
                  )
                : this.compileCallbackWithValues(
                      context,
                      target,
                      arguments_,
                      callNode,
                      options.discardReturn,
                      options.body,
                  );
        return callback.callbackRecordOwner
            ? context.withRecordScopes(callback.callbackRecordOwner, invoke)
            : invoke();
    }

    public compileCallbackWithValues(
        context: UserFunctionContext,
        declaration:
            | ts.Identifier
            | ts.ArrowFunction
            | ts.FunctionExpression
            | ts.MethodDeclaration,
        arguments_: readonly Value[],
        callNode: ts.Node,
        discardReturn = false,
        body?: CallbackInvocationOptions,
    ): Value {
        const truth =
            this.booleanCallback(context, declaration, arguments_, callNode) ??
            this.numberCallback(context, declaration, arguments_, callNode);
        if (truth) return truth;
        const bound = ts.isIdentifier(declaration)
            ? context.bindings.lookupOptional(declaration)
            : undefined;
        if (bound?.nativePromiseSettlement)
            return context.dataLowerer.compilePromiseSettlement(
                bound,
                arguments_,
                callNode,
            );
        if (bound?.dataType?.kind === "function") {
            const result = context.dataLowerer.compileFunctionValueCall(
                bound,
                arguments_,
                callNode,
            );
            if (!discardReturn) return result;
            context.emitDiscardedValue(result);
            return { kind: "void", cpp: "" };
        }
        if (
            bound?.callbackDeclaration &&
            bound.callbackDeclaration !== declaration
        ) {
            const target = ts.isFunctionDeclaration(bound.callbackDeclaration)
                ? (bound.callbackDeclaration.name ??
                  context.fail(
                      declaration,
                      "Callback function declarations require a name.",
                  ))
                : bound.callbackDeclaration;
            if (
                bound.nativeCallbackParameterTypes &&
                bound.cpp &&
                !ts.isIdentifier(bound.callbackDeclaration)
            ) {
                const result = this.compileSpecializedCallbackCall(
                    context,
                    callNode,
                    bound,
                    arguments_.slice(
                        0,
                        bound.callbackDeclaration.parameters.length,
                    ),
                );
                if (!discardReturn) return result;
                context.emitDiscardedValue(result);
                return { kind: "void", cpp: "" };
            }
            if (target !== declaration)
                return this.compileCallbackValueWithValues(
                    context,
                    bound,
                    arguments_,
                    callNode,
                    { discardReturn, ...(body ? { body } : {}) },
                );
        }
        const ir = ts.isIdentifier(declaration)
            ? this.resolve(declaration, (node, message) =>
                  context.fail(node, message),
              )
            : this.irFor(declaration, "callback", (node, message) =>
                  context.fail(node, message),
              );
        if (!ir) {
            context.fail(
                declaration,
                "Compile-time callback does not resolve to a local function.",
            );
        }
        if (
            ir.parameters.length > arguments_.length &&
            requiredParameterCount(
                ir.parameters
                    .slice(arguments_.length)
                    .map((parameter) => parameter.declaration),
            ) > 0
        ) {
            context.fail(
                declaration,
                `Callback '${refusalName(ir)}' declares more parameters than the operation supplies.`,
            );
        }
        const values = arguments_.slice(0, ir.parameters.length);
        if (!body?.generator && isGeneratorFunction(ir.declaration))
            return this.lowerGenerator(context, ir, values, callNode);
        if (!body?.coroutine && !body?.generator) {
            const asynchronous = context.asyncActivations.compileAsyncCall(
                ir.declaration,
                values,
                callNode,
            );
            if (asynchronous) {
                if (!discardReturn) return asynchronous;
                context.emitDiscardedValue(asynchronous);
                return { kind: "void", cpp: "" };
            }
        }
        // The frame driver already retains and invokes this callback. Its
        // self-scheduling source edge is not an immediate recursive call.
        const group = body?.frameDriven
            ? undefined
            : this.reachedRecursiveGroup(context, ir.declaration);
        const shared =
            bound?.nativeCallbackParameterTypes && bound.cpp
                ? this.compileSpecializedCallbackCall(
                      context,
                      callNode,
                      bound,
                      values,
                  )
                : group
                  ? this.lowerRecursiveGroup(
                        context,
                        ir,
                        callNode,
                        values,
                        group,
                        true,
                        false,
                    )
                  : body?.coroutine ||
                      body?.frameDriven ||
                      body?.generator ||
                      body?.inline
                    ? undefined
                    : this.trySharedCall(
                          context,
                          ir,
                          callNode,
                          values,
                          false,
                          true,
                      );
        if (shared) {
            if (!discardReturn) return shared;
            context.emitDiscardedValue(shared);
            return { kind: "void", cpp: "" };
        }
        return this.lower(context, ir, values, callNode, discardReturn, body);
    }

    /**
     * Materializes a read-only closure as a copyable native function value.
     * `receiver` is what its body reads as `this`: a literal method's home
     * object, or the thisArg `bind` gave a function.
     */
    public compileStoredDataFunction(
        context: UserFunctionContext,
        expression: ts.Identifier | SupportedFunction,
        dataType: DataType & { kind: "function" },
        owner?: Value,
        identityCpp?: string,
        receiver?: Value,
    ): string {
        const unwrapped =
            ts.isFunctionDeclaration(expression) ||
            ts.isMethodDeclaration(expression)
                ? expression
                : unwrapExpression(expression);
        const declaration = ts.isIdentifier(unwrapped)
            ? resolveFunctionDeclaration(
                  this.checker,
                  unwrapped,
                  (node, message) => context.fail(node, message),
              )
            : isSupportedFunction(unwrapped)
              ? unwrapped
              : undefined;
        if (!declaration) {
            context.fail(
                expression,
                "Stored function must resolve to a local function declaration or literal.",
            );
        }
        const sourceType = context.dataLowerer.dataTypeAt(declaration);
        if (sourceType)
            context.dataLowerer.connectFunctionStorage(
                sourceType,
                dataType,
                expression,
            );
        if (this.loweringStoredDataFunctions.has(declaration)) {
            context.fail(
                expression,
                `Stored function '${sourceFunctionName(declaration) ?? "(anonymous)"}' re-enters its own lowering; its storage cannot serve this use's signature.`,
            );
        }
        if (
            dataType.undefinedCompletion &&
            !hasProvenUndefinedCompletion(context, declaration, {
                requireFieldProofs: true,
            })
        ) {
            context.dataTypes.withdrawCompletion(dataType);
            context.fail(
                expression,
                "A stored callback requires a proven undefined completion.",
            );
        }
        if (
            dataType.awaitedUndefinedCompletion &&
            !hasProvenUndefinedCompletion(context, declaration, {
                awaited: true,
                requireFieldProofs: true,
            })
        )
            context.fail(
                expression,
                "A stored callback requires a proven undefined completion after awaiting.",
            );
        // A slot claiming fresh results takes only functions returning new arrays.
        if (
            dataType.freshCompletion &&
            !returnsOnlyNewArrays(this.checker, declaration)
        ) {
            context.dataTypes.withdrawFreshCompletion(dataType);
            context.fail(
                expression,
                "A stored callback requires a proven fresh result.",
            );
        }
        // An undefined completion or a new array, proven above, is never thenable.
        if (
            dataType.nonThenableCompletion &&
            !dataType.undefinedCompletion &&
            !dataType.freshCompletion &&
            !hasNonThenableCompletion(this.checker, declaration)
        )
            context.fail(
                expression,
                "A stored callback requires a proven nonthenable completion.",
            );
        // A stored closure may be called before the later declaration runs.
        context.callbacks.hoistForwardCallbackBindings(declaration, true);
        this.loweringStoredDataFunctions.add(declaration);
        // Its own native body: re-entering it refuses above, so its callers'
        // inlined call sites cannot recur through it.
        const callerSites = this.activeCallSites;
        this.activeCallSites = new EmissionSet();
        try {
            return this.lowerStoredDataFunction(
                context,
                declaration,
                dataType,
                owner,
                identityCpp,
                receiver,
                expression,
            );
        } finally {
            this.activeCallSites = callerSites;
            this.loweringStoredDataFunctions.delete(declaration);
        }
    }

    private lowerStoredDataFunction(
        context: UserFunctionContext,
        declaration: SupportedFunction,
        dataType: DataType & { kind: "function" },
        owner?: Value,
        identityCpp?: string,
        receiver?: Value,
        site?: ts.Node,
    ): string {
        const signatureType = dataType;
        const signature = this.checker.getSignatureFromDeclaration(declaration);
        if (
            dataType.result &&
            dataType.result.kind !== "promise" &&
            dataType.result.kind !== "optional" &&
            signature &&
            !nativeReturnTsType(
                this.checker,
                this.checker.getReturnTypeOfSignature(signature),
                declaration,
            )
        ) {
            const { result: _discarded, ...voidFunction } = dataType;
            void _discarded;
            dataType = voidFunction;
        }
        const ir = this.irFor(declaration, "stored callback", (node, message) =>
            context.fail(node, message),
        );
        const resolvedType = (parameter: { readonly type: ts.Type }) =>
            context.dataTypes.resolveTypeParameter(parameter.type);
        const runtimeParameters = ir.parameters.filter(
            (parameter) => !erasedParameterType(resolvedType(parameter)),
        );
        if (
            runtimeParameters
                .slice(dataType.parameters.length)
                .some(
                    (parameter) =>
                        !parameter.declaration.initializer &&
                        !parameter.declaration.questionToken,
                )
        ) {
            context.fail(
                declaration,
                "Stored function declares more parameters than its native data signature.",
            );
        }
        // Its optional parameters past the signature read their defaults.
        if (
            dataType.restParameter === undefined &&
            runtimeParameters.length > dataType.parameters.length
        )
            context.dataLowerer.noteArgumentsPastSignature(
                dataType,
                "reads",
                declaration,
            );
        // A rest parameter of a tuple type is the signature's trailing
        // parameters, one lane each.
        const restParameter = runtimeParameters.at(-1);
        const restLanes =
            dataType.restParameter === undefined
                ? tupleRestLanes(this.checker, context.dataTypes, declaration)
                      ?.length
                : undefined;
        const tupleRest =
            restLanes !== undefined &&
            dataType.parameters.length ===
                runtimeParameters.length - 1 + restLanes
                ? restParameter
                : undefined;
        if (
            !tupleRest &&
            restParameter?.declaration.dotDotDotToken &&
            this.checker.isTupleType(
                context.dataTypes.resolveTypeParameter(restParameter.type),
            ) &&
            dataType.parameters.length !== runtimeParameters.length
        )
            context.fail(
                declaration,
                "A stored function's tuple rest parameter is bound from lanes only when every element is required, or the body only forwards it as the last spread argument of calls, and the signature passes each one.",
            );
        const prefix = context.allocateUserFunctionPrefix();
        const cppName = `${prefix}stored_callback`;
        const parameters = dataType.parameters.map((type, index) => ({
            parameter: runtimeParameters[index],
            type,
            cppName: `${prefix}arg_${index}`,
        }));
        const asynchronous =
            !!context.options.workers && isAsyncFunction(declaration);
        const resultType =
            dataType.result?.kind === "optional"
                ? dataType.result.inner
                : dataType.result;
        // An async function stored where a value-or-promise union is
        // expected returns its promise arm.
        const settledPromise =
            asynchronous &&
            resultType?.kind === "union" &&
            resultType.members.length === 2
                ? resultType.members.find(
                      (member): member is DataType<"promise"> =>
                          member.kind === "promise",
                  )
                : undefined;
        const promiseType =
            resultType?.kind === "promise" ? resultType : settledPromise;
        const generator = isGeneratorFunction(declaration)
            ? resultType?.kind === "iterator"
                ? resultType
                : context.fail(
                      declaration,
                      "Stored generators require a typed iterator result.",
                  )
            : undefined;
        if (generator?.traced)
            context.fail(
                declaration,
                "A generator cannot declare traced collection iterator storage.",
            );
        if (
            generator &&
            declaration.parameters.some((parameter) => parameter.initializer)
        )
            context.fail(
                declaration,
                "Stored generators with default parameters require call-time initializer binding.",
            );
        const bodyResult = generator
            ? undefined
            : asynchronous
              ? promiseType?.result
              : dataType.result;
        const returnCpp = generator
            ? context.dataTypes.cppType(generator)
            : asynchronous
              ? context.dataTypes.cppType(promiseType ?? { kind: "promise" })
              : dataType.result
                ? context.dataTypes.cppType(dataType.result)
                : "void";
        const ownIdentifier = this.referencedSelfIdentifier(declaration);
        const selfIdentifier =
            ownIdentifier &&
            !context.bindings.lookupOptional(ownIdentifier)?.sharedStorageCpp
                ? ownIdentifier
                : undefined;
        const cppType = context.dataTypes.cppType(dataType);
        const selfOwnerCpp = selfIdentifier ? `${cppName}_owner` : undefined;
        const selfWeakCpp = selfIdentifier ? `${cppName}_weak` : undefined;
        let selfBinding: Value | undefined;
        if (selfIdentifier) {
            emitSharedCell(context, selfOwnerCpp!, { type: cppType });
            if (!asynchronous)
                context.emit({
                    kind: "declaration",
                    type: `std::weak_ptr<${cppType}>`,
                    name: selfWeakCpp!,
                    initializer: selfOwnerCpp!,
                });
            const selfValue: Value = {
                kind: "data",
                cpp: asynchronous
                    ? sharedCellCpp(selfOwnerCpp!)
                    : `bbl::js::retain_callback(${selfWeakCpp}.lock())`,
                dataType,
                nativeCaptures: [
                    context.registerNativeBinding(
                        asynchronous ? selfOwnerCpp! : selfWeakCpp!,
                    ),
                ],
                ...(asynchronous ? { sharedStorageCpp: selfOwnerCpp! } : {}),
            };
            this.activeStoredDataFunctions.set(declaration, {
                cpp: selfValue.cpp,
                dataType,
            });
            selfBinding = selfValue;
        }
        context.bindings.pushScope(prefix);
        // The body names itself through its weak owner; that binding ends
        // with the body, whose scope declared it, so a later use outside it
        // reads the binding the function had before.
        if (selfIdentifier && selfBinding)
            context.bindings.bindCompileTimeValue(selfIdentifier, selfBinding);
        // A function stored as a void signature discards what it returns,
        // as TypeScript's contextual void lets it.
        context.beginNativeFunctionBody(
            bodyResult,
            (asynchronous && !promiseType) ||
                (!asynchronous && !generator && !dataType.result),
            {
                coroutine: asynchronous && !generator,
                ...(generator ? { generator, runtimeDataLoops: true } : {}),
            },
        );
        let closure: CapturedClosure;
        try {
            const compileBody = () =>
                context.captureManagedClosureLines(() => {
                    // A literal method's `this` is the object its literal creates.
                    if (receiver && functionUsesDynamicThis(declaration))
                        context.useNativeValue(receiver);
                    this.bindArgumentsObject(
                        context,
                        ir,
                        () =>
                            parameters.map(({ type, cppName }) => {
                                context.registerNativeBindingType(
                                    cppName,
                                    context.dataTypes.cppType(type),
                                );
                                return context.dataLowerer.leafValue(
                                    cppName,
                                    type,
                                );
                            }),
                        declaration,
                    );
                    let runtimeIndex = 0;
                    for (const parameter of ir.parameters) {
                        if (!runtimeParameters.includes(parameter)) {
                            const initializer =
                                parameter.declaration.initializer;
                            if (initializer) {
                                const evaluated =
                                    context.compileValue(initializer);
                                context.emitDiscardedValue(evaluated);
                            }
                            // An erased parameter not declared `void` or
                            // `never` (an `undefined` one, or one whose type
                            // argument is `void`) reads its one value.
                            if (!holdsNoPayload(parameter.type))
                                this.bindSpecializedParameter(
                                    context,
                                    ir.declaration,
                                    parameter,
                                    undefinedValue(),
                                );
                            continue;
                        }
                        if (parameter === tupleRest) {
                            const lanes = parameters
                                .slice(runtimeIndex)
                                .map(({ type, cppName: lane }) => {
                                    context.registerNativeConstBinding(lane);
                                    context.registerNativeBindingType(
                                        lane,
                                        context.dataTypes.cppType(type),
                                    );
                                    return context.dataValue(lane, type);
                                });
                            runtimeIndex = parameters.length;
                            this.bindSpecializedParameter(
                                context,
                                ir.declaration,
                                parameter,
                                {
                                    kind: "tuple",
                                    cpp: "",
                                    tupleElements: lanes,
                                },
                            );
                            continue;
                        }
                        const supplied = parameters[runtimeIndex++];
                        if (!supplied) {
                            this.bindSpecializedParameter(
                                context,
                                ir.declaration,
                                parameter,
                                this.parameterValue(
                                    context,
                                    parameter,
                                    undefined,
                                    undefined,
                                ),
                            );
                            continue;
                        }
                        const { type, cppName: name } = supplied;
                        // The parameter of the signature its callers pass
                        // through to, which stores what this one demands.
                        const signatureIndex = runtimeIndex - 1;
                        const signatureParameter = () =>
                            context.dataTypes.signatureParameterDeclaration(
                                signatureType,
                                signatureIndex,
                            ) ??
                            (site &&
                                storedSignatureParameter(
                                    this.checker,
                                    site,
                                    ir.parameters.indexOf(parameter),
                                ));
                        if (
                            !dataTypesEqual(
                                type,
                                context.dataTypes.engineParameterStorage(
                                    parameter.declaration,
                                    type,
                                ),
                            )
                        )
                            context.dataTypes.requireEngineOwnerStorage(
                                signatureParameter(),
                            );
                        // A parameter that tells null from undefined needs
                        // the signature its callers pass through to as well.
                        if (
                            type.kind !== "tagged" &&
                            context.absenceTags.has(parameter.declaration)
                        )
                            requireDeclarationAbsenceTag(
                                context.absenceTags,
                                signatureParameter(),
                            );
                        // So does an erased parameter a native handle settled.
                        const asserted =
                            context.dataTypes.assertedParameterStorage(
                                parameter.declaration,
                            );
                        if (asserted && !dataTypesEqual(type, asserted)) {
                            const declared = signatureParameter();
                            if (declared)
                                context.dataTypes.requireWrittenHandleFieldStorage(
                                    declared,
                                    asserted,
                                    parameter.declaration,
                                );
                        }
                        // Stored callbacks receive owned parameters by value.
                        // Their separate source bindings can borrow that stable
                        // storage until a source assignment requires a copy.
                        context.registerNativeConstBinding(name);
                        context.registerNativeBindingType(
                            name,
                            context.dataTypes.cppType(type),
                        );
                        let value = this.nativeParameterValue(
                            context,
                            parameter.name,
                            name,
                            type,
                        );
                        value = this.parameterValue(
                            context,
                            parameter,
                            value,
                            undefined,
                            dataType.optionalParameters?.includes(
                                runtimeIndex - 1,
                            ),
                        );
                        this.bindSpecializedParameter(
                            context,
                            ir.declaration,
                            parameter,
                            value,
                        );
                    }
                    const terminated = emitReachableStatements(
                        context,
                        generator &&
                            declaration.body &&
                            ts.isBlock(declaration.body)
                            ? declaration.body.statements
                            : ir.statements,
                    );
                    if (terminated) return;
                    if (generator || !ir.returnExpression) {
                        context.emitFallOffEnd();
                        return;
                    }
                    if (asynchronous) {
                        context.emit({
                            kind: "control",
                            code: `co_return ${context.asyncActivations.compileAsyncReturn(ir.returnExpression, bodyResult)};`,
                            transfer: "suspend",
                        });
                    } else if (!bodyResult) {
                        context.asyncActivations.emitDiscardedReturn(
                            ir.returnExpression,
                        );
                    } else {
                        context.asyncActivations.refuseThenableReturn(
                            ir.returnExpression,
                        );
                        context.emit({
                            kind: "control",
                            code: `return ${context.compileForDataSink(ir.returnExpression, bodyResult)};`,
                            transfer: "return",
                        });
                    }
                });
            closure =
                asynchronous || generator
                    ? context.withOwnedCallbackBody(() =>
                          context.asyncActivations.withAsyncActivation(
                              compileBody,
                          ),
                      )
                    : compileBody();
        } finally {
            context.endNativeFunctionBody();
            context.bindings.popScope();
            if (selfIdentifier) {
                this.activeStoredDataFunctions.delete(declaration);
            }
        }
        // A callback a container compares, and every read of a named function
        // whose closure names the function object it is (one JavaScript
        // object, which an inlined callee can return to a comparison its type
        // does not mark), carry the identity of their declaration and closure,
        // brace-initialized beside the closure. A literal evaluated here, a
        // bound function (a receiver: every bind makes a new function object),
        // and a read whose evaluations nothing tells apart (a function
        // declared in another one, materialized with no closure scope) keep
        // the plain assignment's fresh identity.
        const keepsIdentity =
            dataType.identity ||
            (site !== undefined &&
                receiver === undefined &&
                ts.isExpression(site) &&
                ts.isIdentifier(unwrapExpression(site)) &&
                (identityCpp !== undefined ||
                    owner?.repeatedCallbackEvaluation === true ||
                    context.hasCallbackIdentity(declaration, owner)));
        const identity = keepsIdentity
            ? identityCpp
                ? `{${identityCpp}, `
                : owner?.repeatedCallbackEvaluation
                  ? "{bbl::js::next_callback_identity(), "
                  : `{${context.callbackIdentity(declaration, owner)}u, `
            : " = ";
        const lambda =
            asynchronous || generator
                ? renderAsyncClosure(
                      closure,
                      parameters.map(({ type, cppName: name }) => ({
                          type: context.dataTypes.cppType(type),
                          dataType: type,
                          name,
                      })),
                      returnCpp,
                      !promiseType && !generator,
                      (closure, type, declarations, args, environment) =>
                          context.nativeEmission.renderSharedCoroutine(
                              closure,
                              type,
                              declaration,
                              declarations,
                              args,
                              environment,
                              parameters.map(({ cppName }) => cppName),
                          ),
                  )
                : context.nativeEmission.renderSharedClosure(
                      closure,
                      returnCpp,
                      declaration,
                      parameters
                          .map(
                              ({ type, cppName: name }) =>
                                  `[[maybe_unused]] ${context.dataTypes.cppType(type)} ${name}`,
                          )
                          .join(", "),
                      parameters.map(({ cppName }) => cppName),
                  );
        context.emit(
            selfIdentifier
                ? keepsIdentity
                    ? `${sharedCellCpp(selfOwnerCpp!)} = ${cppType}${identity}${lambda}};`
                    : `${sharedCellCpp(selfOwnerCpp!)} = ${lambda};`
                : `${cppType} ${cppName}${identity}${lambda}${keepsIdentity ? "}" : ""};`,
        );
        if (selfIdentifier) {
            context.emit({
                kind: "declaration",
                type: cppType,
                name: cppName,
                initializer: `bbl::js::retain_callback(${selfOwnerCpp})`,
            });
        }
        context.registerNativeTemporary(cppName, dataType);
        return cppName;
    }

    private referencedSelfIdentifier(
        declaration: SupportedFunction,
    ): ts.Identifier | undefined {
        const lexicalName =
            ts.isFunctionDeclaration(declaration) ||
            ts.isFunctionExpression(declaration)
                ? declaration.name
                : undefined;
        const bindingName =
            (ts.isArrowFunction(declaration) ||
                ts.isFunctionExpression(declaration)) &&
            ts.isVariableDeclaration(declaration.parent) &&
            declaration.parent.initializer === declaration &&
            ts.isIdentifier(declaration.parent.name)
                ? declaration.parent.name
                : undefined;
        return [lexicalName, bindingName].find((identifier) => {
            const symbol = identifier
                ? resolvedSymbol(this.checker, identifier)
                : undefined;
            return (
                !!symbol &&
                !!declaration.body &&
                someAnalysisNode(
                    declaration.body,
                    (node) =>
                        ts.isIdentifier(node) &&
                        resolvedSymbol(this.checker, node) === symbol,
                )
            );
        });
    }

    /** Invokes an Array predicate with JavaScript truthiness at its return. */
    public compilePredicateWithValues(
        context: UserFunctionContext,
        declaration:
            | ts.Identifier
            | ts.ArrowFunction
            | ts.FunctionExpression
            | ts.MethodDeclaration,
        arguments_: readonly Value[],
        callNode: ts.Node,
    ): Value {
        const bound = ts.isIdentifier(declaration)
            ? context.bindings.lookupOptional(declaration)
            : undefined;
        const truth =
            this.booleanCallback(context, declaration, arguments_, callNode) ??
            this.numberCallback(context, declaration, arguments_, callNode);
        if (truth) return truth;
        if (
            bound?.kind === "callback" ||
            bound?.dataType?.kind === "function"
        ) {
            const value = this.compileCallbackWithValues(
                context,
                declaration,
                arguments_,
                callNode,
            );
            const condition = context.dataLowerer.truthinessCondition(value);
            if (condition === undefined)
                context.fail(
                    declaration,
                    "Array predicate return has no native truthiness.",
                );
            return booleanValue(condition);
        }
        const ir = ts.isIdentifier(declaration)
            ? this.resolve(declaration, (node, message) =>
                  context.fail(node, message),
              )
            : this.irFor(declaration, "callback", (node, message) =>
                  context.fail(node, message),
              );
        if (ir?.needsValueLambda) {
            const value = this.lower(context, ir, arguments_, callNode);
            const condition = context.dataLowerer.truthinessCondition(value);
            if (condition === undefined)
                context.fail(
                    declaration,
                    "Array predicate return has no native truthiness.",
                );
            return booleanValue(condition);
        }
        if (!ir?.returnExpression) {
            context.fail(
                declaration,
                "Array predicates require a final return expression without early value returns.",
            );
        }
        if (this.active.has(ir.declaration)) {
            context.fail(
                callNode,
                "Recursive Array predicates are not supported.",
            );
        }
        this.active.add(ir.declaration);
        context.bindings.pushScope(context.allocateUserFunctionPrefix());
        try {
            ir.parameters.forEach((parameter, index) => {
                const argument = arguments_[index];
                const value =
                    argument ??
                    (parameter.declaration.initializer
                        ? context.compileValue(
                              parameter.declaration.initializer,
                          )
                        : context.fail(
                              parameter.declaration,
                              "Array predicate parameter requires an argument or default.",
                          ));
                this.bindSpecializedParameter(
                    context,
                    ir.declaration,
                    parameter,
                    value,
                );
            });
            for (const statement of ir.statements) {
                context.emitStatement(statement);
            }
            const condition = context.conditions.compileCondition(
                ir.returnExpression,
            );
            return booleanValue(condition);
        } finally {
            context.bindings.popScope();
            this.active.delete(ir.declaration);
        }
    }

    private lowerGenerator(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        arguments_: readonly Value[],
        node: ts.Node,
    ): Value {
        const signature = this.checker.getSignatureFromDeclaration(
            ir.declaration,
        );
        const type =
            signature &&
            context.dataTypes.fromTsType(
                this.checker.getReturnTypeOfSignature(signature),
                ir.declaration,
            );
        if (type?.kind !== "iterator")
            return context.fail(
                node,
                "A generator requires a typed yielded value.",
            );
        if (type.traced)
            context.fail(
                node,
                "A generator cannot declare traced collection iterator storage.",
            );
        if (type.asynchronous && !context.options.workers)
            throw new ApplicationRealmRequired();
        context.reachJsData();
        const values = arguments_.map((value) =>
            context.bindings.pinValueToTemporary(value, "generator_argument"),
        );
        context.bindings.pushScope(context.allocateUserFunctionPrefix());
        try {
            this.bindCallParameters(context, ir, values, node);
            const compileBody = () =>
                context.captureManagedClosureLines(() => {
                    this.lower(context, ir, values, node, false, {
                        generator: type,
                    });
                });
            const closure = context.withOwnedCallbackBody(() =>
                type.asynchronous
                    ? context.asyncActivations.withAsyncActivation(compileBody)
                    : compileBody(),
            );
            return context.dataValue(
                context.nativeEmission.renderSharedCoroutine(
                    closure,
                    context.dataTypes.cppType(type),
                    ir.declaration,
                ),
                type,
            );
        } finally {
            context.bindings.popScope();
        }
    }

    private bindCallParameters(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        arguments_: readonly Value[],
        callNode: ts.Node,
    ): void {
        const values =
            this.bindArgumentsObject(context, ir, arguments_, callNode) ??
            arguments_;
        ir.parameters.forEach((parameter, index) => {
            const source = ts.isCallExpression(callNode)
                ? callNode.arguments[index]
                : undefined;
            const value = this.engineOwnedParameter(
                context,
                parameter,
                this.parameterValue(context, parameter, values[index], source),
                source ?? callNode,
            );
            this.bindSpecializedParameter(
                context,
                ir.declaration,
                parameter,
                this.absenceTaggedParameter(context, parameter, value, source),
                source,
            );
        });
    }

    /**
     * A parameter whose resources need their engine holds its argument in
     * engine-owned storage, which carries the argument's engine.
     */
    private engineOwnedParameter(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        value: Value,
        node: ts.Node,
    ): Value {
        if (!value.dataType) return value;
        const owned = context.dataTypes.engineParameterStorage(
            parameter.declaration,
            value.dataType,
        );
        if (dataTypesEqual(owned, value.dataType)) return value;
        return withNativeMetadata(
            context.dataLowerer.leafValue(
                context.dataLowerer.compileKnownValueForSink(
                    value,
                    owned,
                    node,
                ),
                owned,
            ),
            value,
        );
    }

    /**
     * An inlined parameter whose `null` and `undefined` the body tells apart
     * holds its argument in tagged storage, unless the argument already
     * states which absent value it is.
     */
    private absenceTaggedParameter(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        value: Value,
        source: ts.Expression | undefined,
    ): Value {
        if (value.slotFoundCpp !== undefined || value.kind === "json-null")
            return value;
        const type = context.dataTypes.taggedDeclarationStorage(
            parameter.declaration,
            parameter.type,
            parameter.declaration,
        );
        // An array argument is not copied into tagged elements.
        if (type?.kind !== "tagged") return value;
        const name = context.allocateTemporaryCppName("tagged_argument");
        context.emit({
            kind: "declaration",
            type: context.dataTypes.cppType(type),
            name,
            initializer: context.dataLowerer.compileKnownValueForSink(
                value,
                type,
                source ?? parameter.declaration,
            ),
        });
        context.registerNativeConstBinding(name);
        return context.dataValue(name, type);
    }

    /** The implicit arguments owner is shared by native storage and finite-call admission. */
    public argumentsReference(
        declaration: SupportedFunction,
    ): ts.Identifier | null {
        if (ts.isArrowFunction(declaration) || !declaration.body) return null;
        let reference = this.argumentsReferences.get(declaration);
        if (reference === undefined) {
            reference =
                findAnalysisNode(
                    declaration.body,
                    (node): node is ts.Identifier =>
                        ts.isIdentifier(node) &&
                        node.text === "arguments" &&
                        !declaredSymbol(this.checker, node)?.declarations
                            ?.length,
                    {
                        types: "skip",
                        names: "references",
                        skip: (node) =>
                            ts.isFunctionLike(node) &&
                            !ts.isArrowFunction(node),
                    },
                ) ?? null;
            this.argumentsReferences.set(declaration, reference);
        }
        return reference;
    }

    private bindArgumentsObject(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        input: readonly Value[] | (() => readonly Value[]),
        callNode: ts.Node,
    ): readonly Value[] | undefined {
        const declaration = ir.declaration;
        const reference = this.argumentsReference(declaration);
        if (!reference) return;
        const arguments_ = typeof input === "function" ? input() : input;
        const rest = restParameterIndex(declaration);
        if (
            rest === undefined ||
            declaration.parameters.some(
                (parameter) => parameter.initializer || parameter.questionToken,
            )
        )
            return context.fail(
                reference,
                "Arguments objects require an unmapped rest-parameter function without optional or defaulted parameters.",
            );
        const trailing = arguments_[rest];
        const lanes = [...arguments_.slice(0, rest)];
        if (trailing?.kind === "tuple")
            lanes.push(...(trailing.tupleElements ?? []));
        const runtimeRest =
            trailing?.dataType?.kind === "vector" ? trailing : undefined;
        if (trailing && trailing.kind !== "tuple" && !runtimeRest)
            return context.fail(
                reference,
                "Arguments objects require concrete owned argument lanes.",
            );
        const types = lanes.map(
            (value, index) =>
                valueDataType(value) ??
                (ts.isCallExpression(callNode) && callNode.arguments[index]
                    ? context.dataTypes.fromStoredTsType(
                          this.checker.getTypeAtLocation(
                              callNode.arguments[index],
                          ),
                          callNode.arguments[index],
                      )
                    : undefined),
        );
        if (types.some((type) => !type))
            return context.fail(
                reference,
                "Arguments objects require a represented type for every argument.",
            );
        const concrete = types.filter(
            (type): type is DataType => type !== undefined,
        );
        if (runtimeRest?.dataType?.kind === "vector")
            concrete.push(runtimeRest.dataType.element);
        const arrayType = context.dataTypes.ownedArrayType(concrete);
        const ownedLanes = lanes.map((value, index) => {
            if (value.dataType || value.kind !== "record") return value;
            const type = context.dataTypes.markStoredObjectReferences(
                concrete[index]!,
            );
            const source = ts.isCallExpression(callNode)
                ? (callNode.arguments[index] ?? reference)
                : reference;
            return context.bindings.pinValueToTemporary(
                withNativeMetadata(
                    context.dataLowerer.leafValue(
                        context.dataLowerer.compileKnownValueForSink(
                            value,
                            type,
                            source,
                        ),
                        type,
                    ),
                    value,
                ),
                "argument_lane",
                source,
            );
        });
        const array =
            runtimeRest && !lanes.length
                ? runtimeRest.cpp
                : context.allocateTemporaryCppName("arguments_values");
        if (!runtimeRest || lanes.length) {
            context.emit({
                kind: "declaration",
                type: context.dataTypes.cppType(arrayType),
                name: array,
                initializer: context.dataLowerer.compileKnownValueForSink(
                    { kind: "tuple", cpp: "", tupleElements: ownedLanes },
                    arrayType,
                    reference,
                ),
            });
            context.registerNativeTemporary(array, arrayType);
            if (runtimeRest?.dataType?.kind === "vector") {
                const element =
                    context.allocateTemporaryCppName("argument_value");
                const value = context.dataLowerer.leafValue(
                    element,
                    runtimeRest.dataType.element,
                );
                context.emit(
                    `for (const auto& ${element} : ${runtimeRest.cpp}) ${array}.push_back(${context.dataLowerer.compileKnownValueForSink(value, arrayType.element, reference)});`,
                );
            }
        }
        const type: DataType<"arguments"> = {
            kind: "arguments",
            element: arrayType.element,
        };
        const name = context.allocateTemporaryCppName("arguments_object");
        context.reachJsData();
        context.emit({
            kind: "declaration",
            type: context.dataTypes.cppType(type),
            name,
            initializer: `${context.dataTypes.cppType(type)}(${array})`,
        });
        context.registerNativeTemporary(name, type);
        context.bindings.bindCompileTimeValue(reference, {
            kind: "data",
            cpp: name,
            dataType: type,
        });
        const prefix = ownedLanes.slice(0, rest);
        if (runtimeRest) return [...prefix, runtimeRest];
        if (rest === 0)
            return [context.dataLowerer.leafValue(array, arrayType)];
        const restType = context.dataTypes.ownedArrayType(concrete.slice(rest));
        const restArray = context.allocateTemporaryCppName("arguments_rest");
        context.emit({
            kind: "declaration",
            type: context.dataTypes.cppType(restType),
            name: restArray,
            initializer: context.dataLowerer.compileKnownValueForSink(
                {
                    kind: "tuple",
                    cpp: "",
                    tupleElements: ownedLanes.slice(rest),
                },
                restType,
                reference,
            ),
        });
        context.registerNativeTemporary(restArray, restType);
        return [...prefix, context.dataLowerer.leafValue(restArray, restType)];
    }

    /**
     * `lowerInline`; a survey's probe lowers a call inline once, and
     * refuses at once where it reaches a call it could not lower.
     */
    private lower(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        arguments_: readonly Value[],
        callNode: ts.Node,
        discardReturn = false,
        body?: CallbackInvocationOptions,
        captureReturn?: (value: Value) => void,
    ): Value {
        const survey = context.speculating ? activeSurvey() : undefined;
        const refused = survey?.inlineBodyRefusal(callNode, ir.declaration);
        if (refused) throw refused;
        try {
            return this.lowerInline(
                context,
                ir,
                arguments_,
                callNode,
                discardReturn,
                body,
                captureReturn,
            );
        } catch (error) {
            if (error instanceof CompileError)
                survey?.inlineBodyRefusal(callNode, ir.declaration, error);
            throw error;
        }
    }

    private lowerInline(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        arguments_: readonly Value[],
        callNode: ts.Node,
        discardReturn: boolean,
        body: CallbackInvocationOptions | undefined,
        captureReturn: ((value: Value) => void) | undefined,
    ): Value {
        if (!body?.generator && isGeneratorFunction(ir.declaration))
            return this.lowerGenerator(context, ir, arguments_, callNode);
        const repeated = this.repeatedSurveyCall(
            context,
            ir,
            arguments_,
            discardReturn,
            body,
        );
        if (repeated) return repeated;
        // A function re-entered through a callback its caller passed lowers
        // again at another call site; re-entering a call site that is still
        // being lowered is recursion inlining cannot bound.
        const outermost = !this.active.has(ir.declaration);
        if (!outermost && this.activeCallSites.has(callNode)) {
            context.fail(
                callNode,
                `Recursive call to '${refusalName(ir)}' is not supported.`,
            );
        }
        const site = !this.activeCallSites.has(callNode);
        const views = shaderViewCall(
            context,
            callNode,
            ir.declaration.parameters,
            arguments_,
        );
        let failed = false;
        this.active.add(ir.declaration);
        this.activeCallSites.add(callNode);
        const enclosingInvocation = this.invocations.get(ir.declaration);
        context.bindings.pushScope(context.allocateUserFunctionPrefix());
        if (ts.isCallExpression(callNode))
            this.invocations.set(ir.declaration, {
                call: callNode,
                arguments: arguments_,
                scope: context.bindings.variableScopes.at(-1)!,
            });
        try {
            if (!body?.generator)
                this.bindCallParameters(context, ir, views.values, callNode);
            if (body?.generator) {
                context.beginNativeFunctionBody(undefined, false, {
                    generator: body.generator,
                    runtimeDataLoops: true,
                });
                try {
                    const block = ir.declaration.body;
                    if (!block || !ts.isBlock(block))
                        context.fail(
                            ir.declaration,
                            "A generator requires a statement body.",
                        );
                    if (!emitReachableStatements(context, block.statements))
                        context.emitFallOffEnd();
                    return { kind: "void", cpp: "" };
                } finally {
                    context.endNativeFunctionBody();
                }
            }
            if (
                !discardReturn &&
                !body?.coroutine &&
                !ir.returnExpression &&
                !firstReturn(ir.statements)
            ) {
                const signature = this.checker.getSignatureFromDeclaration(
                    ir.declaration,
                );
                const result = signature
                    ? nativeReturnTsType(
                          this.checker,
                          this.checker.getReturnTypeOfSignature(signature),
                          ir.declaration,
                          { unwrapPromise: !context.options.workers },
                      )
                    : undefined;
                const type =
                    result &&
                    context.dataTypes.fromTsType(result, ir.declaration);
                const inner = type?.kind === "optional" ? type.inner : type;
                if (
                    type &&
                    !isNativeStructuralView(inner) &&
                    !context.dataTypes.carriesHandle(type) &&
                    !context.dataTypes.carriesPlatformEvent(type)
                ) {
                    // A throwing body still has its declared expression type.
                    // Keep the call in a typed lambda only when lowering proves
                    // that no value must actually be produced.
                    const abrupt = context.probeEmission(
                        () =>
                            this.emitValueLambdaResult(
                                context,
                                ir.statements,
                                type,
                                false,
                            ),
                        (result) => result.abrupt,
                    );
                    if (abrupt.abrupt) return abrupt.value;
                }
            }
            if (ir.needsValueLambda) {
                if (body?.coroutine) {
                    // The caller owns this coroutine frame. Its early returns
                    // must not enter a synchronous value-function wrapper.
                    try {
                        return context.probeEmission(() =>
                            this.lowerCoroutineBody(context, ir, callNode),
                        );
                    } catch (error) {
                        if (!(error instanceof DynamicReturnRequiresStorage))
                            throw error;
                    }
                    return this.lowerCoroutineBody(context, ir, callNode, {
                        kind: "json",
                    });
                }
                const specialized = context.probeEmission(
                    () =>
                        this.lowerStaticReturnPath(
                            context,
                            ir,
                            discardReturn,
                            body?.resultType,
                        ),
                    (value) => value !== undefined,
                );
                if (specialized) return specialized;
                // A call instantiating the result at `void` (`<T>(work: () =>
                // T): T` running a void work) returns no value: its returns
                // run their expressions and leave.
                const loweredResult = this.loweredSignature(ir, callNode);
                const discarded =
                    discardReturn ||
                    (loweredResult !== undefined &&
                        isVoid(
                            this.checker.getReturnTypeOfSignature(
                                loweredResult,
                            ),
                        ));
                const returnType = discarded
                    ? undefined
                    : this.valueLambdaReturnType(
                          context,
                          ir,
                          callNode,
                          body?.resultType,
                      );
                if (this.documentReturnStorage(returnType)) {
                    try {
                        return context.probeEmission(() =>
                            this.emitValueLambda(
                                context,
                                ir.statements,
                                returnType,
                                discarded,
                            ),
                        );
                    } catch (error) {
                        if (!(error instanceof DynamicReturnRequiresStorage))
                            throw error;
                    }
                    return this.emitValueLambda(
                        context,
                        ir.statements,
                        { kind: "json" },
                        discarded,
                    );
                }
                return this.emitValueLambda(
                    context,
                    ir.statements,
                    returnType,
                    discarded,
                );
            }
            // Bare early returns break out of a wrapper around the body; ones
            // inside loops or switches leave a void body by a jump to the end
            // of its own scope.
            const returns = ir.needsWrapper
                ? "break"
                : ir.needsLocalNative && !ir.returnExpression
                  ? "label"
                  : undefined;
            const terminated = context.emitInlinedBody(
                ir.declaration,
                returns,
                () => emitReachableStatements(context, ir.statements),
            );
            if (terminated || !ir.returnExpression)
                return {
                    kind: "void",
                    cpp: "",
                    ...(terminated && !returns
                        ? { abruptCompletion: true }
                        : {}),
                };
            if (discardReturn) {
                context.asyncActivations.emitDiscardedReturn(
                    ir.returnExpression,
                );
                return { kind: "void", cpp: "" };
            }
            return this.lowerReturnedValue(
                context,
                ir,
                ir.returnExpression,
                body?.resultType,
                captureReturn,
            );
        } catch (error) {
            failed = true;
            throw error;
        } finally {
            try {
                let rebind: (() => void) | undefined;
                try {
                    if (!failed) rebind = views.capture();
                } finally {
                    context.bindings.popScope();
                }
                rebind?.();
            } finally {
                if (site) this.activeCallSites.delete(callNode);
                if (outermost) this.active.delete(ir.declaration);
                if (enclosingInvocation)
                    this.invocations.set(ir.declaration, enclosingInvocation);
                else this.invocations.delete(ir.declaration);
            }
        }
    }

    /**
     * A body with early value returns as an immediately-invoked native
     * lambda of the returned type; a body that can fall through throws.
     */
    public emitValueLambda(
        context: UserFunctionContext,
        statements: readonly ts.Statement[],
        returnType: DataType | undefined,
        discardReturn: boolean,
    ): Value {
        return this.emitValueLambdaResult(
            context,
            statements,
            returnType,
            discardReturn,
        ).value;
    }

    /**
     * `statements` in an immediately invoked native lambda returning
     * `returnType`, lowered under the constructs `holders` names
     * (`emitUnderJumpOwners`).
     */
    private emitValueLambdaResult(
        context: UserFunctionContext,
        statements: readonly ts.Statement[],
        returnType: DataType | undefined,
        discardReturn: boolean,
        holders: readonly ts.Node[] = [],
        coroutine = false,
    ): { value: Value; abrupt: boolean } {
        if (returnType?.kind === "struct")
            context.dataTypes.markStoredObjectReferences(returnType);
        const result = `bbl_fn_${context.allocateUserFunctionPrefix()}result`;
        const lambdaType = coroutine
            ? "bbl::js::Promise<bbl::js::PromiseVoid>"
            : returnType
              ? context.dataTypes.cppType(returnType)
              : "void";
        context.emit(
            `${returnType ? `[[maybe_unused]] auto ${result} = ` : ""}[&]() -> ${lambdaType} {`,
        );
        context.increaseIndent();
        context.beginNativeFunctionBody(returnType, discardReturn, {
            ...(coroutine ? { coroutine: true } : {}),
            ...(this.documentReturnStorage(returnType)
                ? {
                      compileReturn: (
                          expression: ts.Expression,
                          type: DataType,
                      ) => this.compileInlinedReturn(context, expression, type),
                  }
                : {}),
        });
        let terminated: boolean;
        try {
            terminated = context.emitUnderJumpOwners(holders, () =>
                emitReachableStatements(context, statements),
            );
            if (!terminated) context.emitFallOffEnd();
        } finally {
            context.endNativeFunctionBody();
            context.decreaseIndent();
        }
        context.emit("}();");
        if (returnType) context.registerNativeTemporary(result, returnType);
        return {
            value: returnType
                ? context.dataValue(result, returnType)
                : { kind: "void", cpp: "" },
            abrupt: terminated && !firstReturn(statements),
        };
    }

    /**
     * The value an inlined function returns, stored as its return type: a
     * parsed document demands dynamic return storage, and a value whose own
     * storage the return type cannot keep (a `map` building empty lists,
     * returned as lists of records) is lowered as that type, as a shared
     * function's return is.
     */
    private compileInlinedReturn(
        context: UserFunctionContext,
        expression: ts.Expression,
        type: DataType,
    ): string {
        let value: Value | undefined;
        let stored = "";
        try {
            context.transaction(() => {
                value = context.compileValue(expression);
                stored = this.compileNativeReturnValue(
                    context,
                    value,
                    type,
                    expression,
                );
            });
            return stored;
        } catch (error) {
            if (value === undefined || !(error instanceof CompileError))
                throw error;
            return context.dataLowerer.compileForSink(expression, type);
        }
    }

    private compileNativeReturnValue(
        context: UserFunctionContext,
        value: Value,
        type: DataType,
        node: ts.Node,
    ): string {
        const represented = value.dataType;
        if (
            represented?.kind === "json" ||
            (represented?.kind === "map" &&
                represented.dictionary &&
                represented.value.kind === "json")
        ) {
            throw new DynamicReturnRequiresStorage();
        }
        return context.dataLowerer.compileKnownValueForSink(value, type, node);
    }

    private documentReturnStorage(type: DataType | undefined): boolean {
        const inner = type?.kind === "optional" ? type.inner : type;
        return (
            inner?.kind === "struct" ||
            inner?.kind === "vector" ||
            inner?.kind === "span" ||
            inner?.kind === "tuple" ||
            inner?.kind === "enummap" ||
            (inner?.kind === "map" && inner.dictionary === true)
        );
    }

    private lowerCoroutineBody(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        callNode: ts.Node,
        resultOverride?: DataType,
    ): Value {
        const type = resultOverride
            ? { kind: "promise" as const, result: resultOverride }
            : this.valueLambdaReturnType(context, ir, callNode);
        if (type.kind !== "promise")
            context.fail(
                callNode,
                "Async control flow requires an owned promise result.",
            );
        context.beginNativeFunctionBody(type.result, false, {
            coroutine: true,
            ...(this.documentReturnStorage(type.result)
                ? {
                      compileReturn: (
                          expression: ts.Expression,
                          target: DataType,
                      ) =>
                          context.asyncActivations.compileAsyncReturn(
                              expression,
                              target,
                              (value, result, node) =>
                                  this.compileNativeReturnValue(
                                      context,
                                      value,
                                      result,
                                      node,
                                  ),
                          ),
                  }
                : {}),
        });
        try {
            if (!emitReachableStatements(context, ir.statements))
                context.emitFallOffEnd();
        } finally {
            context.endNativeFunctionBody();
        }
        const result: Value = type.result
            ? context.dataLowerer.leafValue("", type.result)
            : { kind: "void", cpp: "" };
        return {
            kind: "void",
            cpp: "",
            abruptCompletion: true,
            coroutineResult: result,
        };
    }

    /** Keep generation-known branch returns as values, including shader composition records. */
    private lowerStaticReturnPath(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        discardReturn: boolean,
        sinkResult: DataType | undefined,
    ): Value | undefined {
        type Outcome =
            | { kind: "returned"; value: Value }
            | { kind: "continue" }
            | { kind: "dynamic" };
        const walk = (statements: readonly ts.Statement[]): Outcome => {
            for (const statement of statements) {
                if (ts.isReturnStatement(statement)) {
                    if (!statement.expression) return { kind: "dynamic" };
                    if (discardReturn) {
                        context.asyncActivations.emitDiscardedReturn(
                            statement.expression,
                        );
                        return {
                            kind: "returned",
                            value: { kind: "void", cpp: "" },
                        };
                    }
                    return {
                        kind: "returned",
                        value: this.lowerReturnedValue(
                            context,
                            ir,
                            statement.expression,
                            sinkResult,
                        ),
                    };
                }
                if (ts.isBlock(statement)) {
                    context.bindings.pushScope(
                        context.allocateUserFunctionPrefix(),
                    );
                    let outcome: Outcome;
                    try {
                        outcome = walk(statement.statements);
                    } finally {
                        context.bindings.popScope();
                    }
                    if (outcome.kind !== "continue") return outcome;
                } else if (firstReturn([statement])) {
                    if (!ts.isIfStatement(statement))
                        return { kind: "dynamic" };
                    const condition = context.conditions.compileCondition(
                        statement.expression,
                    );
                    if (knownCondition(condition) === undefined)
                        return { kind: "dynamic" };
                    const branch =
                        knownCondition(condition) === true
                            ? statement.thenStatement
                            : statement.elseStatement;
                    const outcome = branch
                        ? walk([branch])
                        : ({ kind: "continue" } as const);
                    if (outcome.kind !== "continue") return outcome;
                } else {
                    context.emitStatement(statement);
                    if (context.statementTerminatesAfterLowering(statement))
                        return { kind: "dynamic" };
                }
            }
            return { kind: "continue" };
        };
        const outcome = walk(ir.statements);
        return outcome.kind === "returned" ? outcome.value : undefined;
    }

    /**
     * A returned `Array.from(...)`, `.map(...)` or `.flatMap(...)` built at
     * the array type that stores it, as a spread's source is: an annotated
     * array result's own storage (mutable arrays in returned records,
     * including empty arrays and tuple fields written through aliases), or,
     * when the call's own array type has no native representation (a record
     * literal with a `null` field infers `pending: null`), the element type
     * the invoking collection stores.
     */
    private returnedArrayProjection(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        resultType: ts.Type | undefined,
        expression: ts.Expression,
        sinkResult: DataType | undefined,
    ): Value | undefined {
        const declared =
            resultType &&
            ir.declaration.type &&
            context.checker.isArrayType(resultType)
                ? context.dataTypes.fromTsType(resultType, ir.declaration)
                : undefined;
        const owned = declared && context.dataTypes.ownReturnedArray(declared);
        const source = context.unwrap(expression);
        if (!ts.isCallExpression(source)) return undefined;
        const mapped =
            owned?.kind === "vector"
                ? context.dataLowerer.compileArrayFrom(source, owned)
                : undefined;
        const method = namedMember(context.checker, source.expression)?.name;
        if (
            mapped ||
            sinkResult?.kind !== "vector" ||
            method === undefined ||
            context.dataTypes.returnsArray(
                context.dataLowerer.dataTypeAt(source),
            )
        )
            return mapped;
        return ["map", "flatMap"].includes(method)
            ? context.dataLowerer.compileDataMethodCall(source, sinkResult)
            : context.dataLowerer.compileArrayFrom(source, sinkResult);
    }

    private lowerReturnedValue(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        expression: ts.Expression,
        sinkResult?: DataType,
        captureReturn?: (value: Value) => void,
    ): Value {
        const signature = context.checker.getSignatureFromDeclaration(
            ir.declaration,
        );
        const resultType =
            signature && context.checker.getReturnTypeOfSignature(signature);
        let returned =
            this.returnedArrayProjection(
                context,
                ir,
                resultType,
                expression,
                sinkResult,
            ) ?? context.compileValue(expression);
        captureReturn?.(returned);
        const asynchronous = isAsyncFunction(ir.declaration);
        // Resolution reads a custom thenable's `then` before the settled
        // value converts.
        if (asynchronous)
            context.asyncActivations.refuseThenable(returned, expression);
        // An async function's promise settles as its declared result: a
        // record returned as another record type is stored as that type.
        const settled =
            resultType && asynchronous
                ? context.checker.getAwaitedType(resultType)
                : undefined;
        const declaredRecord =
            settled && context.dataTypes.fromTsType(settled, expression);
        // A returned promise that only rejects settles as the declared result.
        if (
            declaredRecord &&
            returned.kind === "promise" &&
            settlesNever(
                context.checker,
                context.checker.getTypeAtLocation(expression),
            )
        ) {
            const promise: DataType = {
                kind: "promise",
                result: declaredRecord,
            };
            returned = context.dataLowerer.leafValue(
                context.dataLowerer.compileKnownValueForSink(
                    returned,
                    promise,
                    expression,
                ),
                promise,
            );
        }
        // A compile-time record keeps the engine values its fields name (an
        // imported model's root stays that root): only a native struct of
        // another type converts.
        if (
            declaredRecord?.kind === "struct" &&
            returned.dataType?.kind === "struct" &&
            returned.dataType.name !== declaredRecord.name &&
            // A field holding a parsed document keeps its document storage.
            context.dataLowerer.retainedResultType(
                returned,
                declaredRecord,
                expression,
            ) === declaredRecord
        ) {
            // A settled record is one object every await shares.
            const settledRecord =
                context.dataTypes.markStoredObjectReferences(declaredRecord);
            returned = context.dataLowerer.leafValue(
                context.dataLowerer.compileKnownValueForSink(
                    returned,
                    settledRecord,
                    expression,
                ),
                settledRecord,
            );
        }
        if (resultType) {
            returned = context.bindings.materializeDeclaredRecordContainers(
                returned,
                context.checker.getAwaitedType(resultType) ?? resultType,
                expression,
                `return_${ir.name}_array`,
            );
        }
        if (returned.kind === "number" && returned.staticNumber === undefined) {
            const staticNumber = staticNumberValue(context, expression);
            if (staticNumber !== undefined && Number.isFinite(staticNumber)) {
                returned = { ...returned, staticNumber };
            }
        }
        const label = `return_${ir.name}`;
        // The type the caller holds the result as.
        const declared = settled ?? resultType;
        const unchangedFields = this.freshReturnReadOnlyFields(
            context,
            ir,
            expression,
            returned,
        );
        return {
            // A body that wrote state outliving the frame returns an
            // expression OVER that state, so it is read here rather than
            // at the use site, where the next call would have moved it.
            ...(unchangedFields
                ? context.bindings.materializeRecordScalars(
                      returned,
                      label,
                      true,
                      undefined,
                      undefined,
                      (path) =>
                          path.length === 1 && unchangedFields.has(path[0]!),
                      false,
                      declared,
                  )
                : ir.returnNeedsSnapshot
                  ? // The snapshot is the call's own result.
                    context.bindings.pinValueToTemporary(
                        returned,
                        label,
                        expression,
                        true,
                    )
                  : context.bindings.materializeEscapingValue(
                        returned,
                        label,
                        expression,
                        this.unwrittenElementFields(context, ir, returned),
                        declared,
                    )),
            requiresExplicitDiscard: true,
        };
    }

    /**
     * The fields a returned tuple's records keep: a scalar field the
     * call's element type declares, which no write in the program replaces
     * (`recordFieldIsWritten`), keeps its value wherever the record goes.
     */
    private unwrittenElementFields(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        value: Value,
    ): ((path: readonly string[], member: Value) => boolean) | undefined {
        if (
            value.kind !== "tuple" ||
            !value.tupleElements?.some((element) => element.kind === "record")
        )
            return undefined;
        const invocation = this.invocations.get(ir.declaration)?.call;
        const element =
            invocation &&
            arrayElementType(
                context.checker,
                context.checker.getTypeAtLocation(invocation),
            );
        if (!element) return undefined;
        const declared = context.checker.getNonNullableType(element);
        return (path, member) =>
            path.length === 1 &&
            hasScalarFacts(member) &&
            !member.parameterBinding &&
            context.checker.getPropertyOfType(declared, path[0]!) !==
                undefined &&
            !recordFieldIsWritten(context, element, path[0]!);
    }

    /** Fresh argument records keep scalar facts across a read-only consumer. */
    private freshReturnReadOnlyFields(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        expression: ts.Expression,
        value: Value,
    ): ReadonlySet<string> | undefined {
        if (
            ir.returnNeedsSnapshot ||
            value.kind !== "record" ||
            // Every object it can yield is a literal: a selection of
            // literals returns a fresh one too.
            !valueOperands(expression, (node) => context.unwrap(node)).every(
                ts.isObjectLiteralExpression,
            ) ||
            Object.keys(value.recordMethods ?? {}).length > 0 ||
            Object.keys(value.recordGetters ?? {}).length > 0 ||
            Object.keys(value.recordSetters ?? {}).length > 0
        )
            return undefined;
        const invocation = this.invocations.get(ir.declaration)?.call;
        if (!invocation) return undefined;
        let argument = outermostWrapper(invocation);
        if (!ts.isExpression(argument)) return undefined;
        // A record spread into a literal hands its fields, by name, to the
        // literal's consumer (`f({ ...build(), extra })`).
        if (
            ts.isSpreadAssignment(argument.parent) &&
            ts.isObjectLiteralExpression(argument.parent.parent)
        )
            argument = outermostWrapper(argument.parent.parent);
        const consumer = argument.parent;
        if (!ts.isCallExpression(consumer)) return undefined;
        const index = consumer.arguments.indexOf(argument);
        const declaration = calledDeclaration(context.checker, consumer);
        if (index < 0 || !isSupportedFunction(declaration)) return undefined;
        const parameter = positionalParameter(consumer, declaration, index);
        if (parameter === undefined) return undefined;
        const parameterType = context.checker.getTypeAtLocation(parameter.name);
        const fields = new Set(
            Object.entries(value.recordProperties ?? {})
                .filter(
                    ([name, field]) =>
                        (field.staticString !== undefined ||
                            field.staticNumber !== undefined ||
                            field.staticBoolean !== undefined) &&
                        // A field the parameter's type declares, which no
                        // write in the program replaces, keeps its value
                        // wherever the record goes.
                        (parameterProjectionIsReadOnly(
                            context.checker,
                            declaration,
                            index,
                            [name],
                            true,
                        ) ||
                            (context.checker.getPropertyOfType(
                                context.checker.getNonNullableType(
                                    parameterType,
                                ),
                                name,
                            ) !== undefined &&
                                !recordFieldIsWritten(
                                    context,
                                    parameterType,
                                    name,
                                ))),
                )
                .map(([name]) => name),
        );
        return fields.size > 0 ? fields : undefined;
    }

    private resolve(
        identifier: ts.Identifier,
        fail: Fail,
    ): UserFunctionIr | undefined {
        const declaration = resolveFunctionDeclaration(
            this.checker,
            identifier,
            fail,
        );
        if (!declaration) {
            return undefined;
        }
        return this.irFor(declaration, identifier.text, fail);
    }

    private irFor(
        declaration: SupportedFunction,
        nameHint: string,
        fail: Fail,
    ): UserFunctionIr {
        const cached = this.cache.get(declaration);
        if (cached) {
            return cached;
        }
        const parameters = ownParameters(declaration).map(
            (parameter): UserFunctionParameterIr => {
                return {
                    declaration: parameter,
                    name: parameter.name,
                    type: this.checker.getTypeAtLocation(parameter),
                };
            },
        );
        const body = declaration.body;
        if (!body) {
            fail(declaration, "Reached user functions require a body.");
        }

        // A retained Canvas2D helper may expose an async nullable factory so
        // the browser can fall back when an optional fetched asset is absent.
        // Native packaging is closed over every reached fetch: the response is
        // present by construction, and a missing file is already a hard package
        // error. Inline the success arm of this deliberately narrow factory
        // shape, preserving the constructed class value instead of forcing it
        // through the plain-data early-return lambda model.
        const retainedCanvasFactory =
            this.retainedCanvasFactorySuccessPath(declaration) ??
            this.packagedImageBitmapSuccessPath(declaration);
        if (retainedCanvasFactory) {
            const ir: UserFunctionIr = {
                declaration,
                name:
                    (ts.isMethodDeclaration(declaration) &&
                    ts.isIdentifier(declaration.name)
                        ? declaration.name.text
                        : undefined) ?? nameHint,
                parameters,
                statements: retainedCanvasFactory.statements,
                needsWrapper: false,
                needsValueLambda: false,
                needsLocalNative: false,
                returnNeedsSnapshot: false,
                returnExpression: retainedCanvasFactory.returnExpression,
            };
            this.cache.set(declaration, ir);
            return ir;
        }
        // A concise arrow body is exactly `{ return <expression>; }`, so
        // it lowers as the final value return with no statements before
        // it. `frameForIndex: (index) => 8 + (index % 16)` is that shape.
        if (!ts.isBlock(body)) {
            const conciseIr: UserFunctionIr = {
                declaration,
                name: nameHint,
                parameters,
                statements: [],
                needsWrapper: false,
                needsValueLambda: false,
                needsLocalNative: false,
                returnNeedsSnapshot: returnedValueCanMove(
                    this.checker,
                    declaration,
                ),
                returnExpression: body,
            };
            this.cache.set(declaration, conciseIr);
            return conciseIr;
        }
        // The final statement may be a value return. An earlier value return
        // needs actual function control flow, so the call lowers through an
        // immediately-invoked native lambda. Earlier bare returns in a void
        // helper retain the lighter breakable-wrapper path.
        const trailingReturn = finalReturn(body);
        const leadingStatements = trailingReturn
            ? body.statements.slice(0, -1)
            : body.statements;
        let needsValueLambda =
            this.containsValueReturn(leadingStatements) ||
            someAnalysisNode(
                body,
                (node) =>
                    (ts.isForOfStatement(node) && isSuspensionPoint(node)) ||
                    (ts.isTryStatement(node) &&
                        !!node.finallyBlock &&
                        someAnalysisNode(
                            node.finallyBlock,
                            (child) =>
                                isSuspensionPoint(child) ||
                                ts.isReturnStatement(child),
                            { functions: "skip" },
                        )),
                { functions: "skip" },
            );
        let earlyReturns = needsValueLambda
            ? "none"
            : this.classifyEarlyReturns(leadingStatements, fail);
        // A bare early return beside a final value return returns undefined:
        // the call lowers through the native lambda, as an earlier value
        // return does.
        if (earlyReturns === "wrapper" && trailingReturn?.expression) {
            needsValueLambda = true;
            earlyReturns = "none";
        }
        const statements = needsValueLambda
            ? body.statements
            : leadingStatements;
        const needsWrapper = earlyReturns === "wrapper";
        const needsLocalNative = earlyReturns === "native";
        const ir: UserFunctionIr = {
            declaration,
            name:
                (ts.isFunctionDeclaration(declaration) ||
                ts.isFunctionExpression(declaration)
                    ? declaration.name?.text
                    : undefined) ?? nameHint,
            parameters,
            statements,
            needsWrapper,
            needsValueLambda,
            needsLocalNative,
            returnNeedsSnapshot: returnedValueCanMove(
                this.checker,
                declaration,
            ),
            ...(!needsValueLambda && trailingReturn?.expression
                ? {
                      returnExpression: trailingReturn.expression,
                  }
                : {}),
        };
        this.cache.set(declaration, ir);
        return ir;
    }

    private retainedCanvasFactorySuccessPath(declaration: SupportedFunction):
        | {
              statements: readonly ts.Statement[];
              returnExpression: ts.Expression;
          }
        | undefined {
        if (
            !ts.isMethodDeclaration(declaration) ||
            !isStaticMember(declaration) ||
            !ts.isClassLike(declaration.parent) ||
            !declaration.body ||
            declaration.body.statements.length !== 1
        ) {
            return undefined;
        }
        const owner = declaration.parent;
        const ownsRetainedCanvas = owner.members.some((member) => {
            if (!ts.isPropertyDeclaration(member)) return false;
            const type = this.checker.getTypeAtLocation(member);
            const members =
                (type.flags & ts.TypeFlags.Union) !== 0
                    ? (type as ts.UnionType).types
                    : [type];
            return members.some((candidate) => {
                const name = candidate.getSymbol()?.getName();
                return (
                    name === "HTMLCanvasElement" ||
                    name === "OffscreenCanvas" ||
                    name === "CanvasRenderingContext2D"
                );
            });
        });
        if (!ownsRetainedCanvas) return undefined;

        const shape = nullFallbackTryShape(declaration);
        if (!shape || !ts.isNewExpression(shape.returned)) {
            return undefined;
        }
        const successStatements = shape.tryStatements;
        const constructed = shape.returned;
        const constructedSymbol = declaredSymbol(
            this.checker,
            constructed.expression,
        );
        const ownerSymbol = owner.name
            ? declaredSymbol(this.checker, owner.name)
            : undefined;
        if (!constructedSymbol || constructedSymbol !== ownerSymbol) {
            return undefined;
        }

        const statements: ts.Statement[] = [];
        const packagedFetchResponses = new EmissionSet<ts.Symbol>();
        for (const current of successStatements.slice(0, -1)) {
            if (ts.isVariableStatement(current)) {
                for (const declaration of current.declarationList
                    .declarations) {
                    if (
                        !ts.isIdentifier(declaration.name) ||
                        !declaration.initializer
                    ) {
                        continue;
                    }
                    let initializer: ts.Expression = declaration.initializer;
                    while (ts.isAwaitExpression(initializer)) {
                        initializer = initializer.expression;
                    }
                    const call = unwrapExpression(initializer);
                    if (
                        ts.isCallExpression(call) &&
                        libraryGlobal(this.checker, call.expression) === "fetch"
                    ) {
                        const symbol = declaredSymbol(
                            this.checker,
                            declaration.name,
                        );
                        if (symbol) packagedFetchResponses.add(symbol);
                    }
                }
            }
            const condition = ts.isIfStatement(current)
                ? unwrapExpression(current.expression)
                : undefined;
            let packagedFetchMiss = false;
            if (
                condition &&
                ts.isPrefixUnaryExpression(condition) &&
                condition.operator === ts.SyntaxKind.ExclamationToken
            ) {
                const tested = unwrapExpression(condition.operand);
                if (
                    ts.isPropertyAccessExpression(tested) &&
                    tested.name.text === "ok"
                ) {
                    const response = unwrapExpression(tested.expression);
                    const symbol = ts.isIdentifier(response)
                        ? declaredSymbol(this.checker, response)
                        : undefined;
                    packagedFetchMiss =
                        symbol !== undefined &&
                        packagedFetchResponses.has(symbol);
                }
            }
            if (
                packagedFetchMiss &&
                ts.isIfStatement(current) &&
                !current.elseStatement &&
                ts.isReturnStatement(current.thenStatement) &&
                current.thenStatement.expression?.kind ===
                    ts.SyntaxKind.NullKeyword
            ) {
                continue;
            }
            if (firstReturn([current])) return undefined;
            statements.push(current);
        }
        return {
            statements,
            returnExpression: constructed,
        };
    }

    /**
     * A fetched ImageBitmap helper has the same browser-only nullable fallback
     * shape as the retained-canvas factory above. Native atlas packaging closes
     * over every referenced PNG, so only the successful createImageBitmap arm is
     * reachable and the fetch ceremony itself emits no native statements.
     */
    private packagedImageBitmapSuccessPath(declaration: SupportedFunction):
        | {
              statements: readonly ts.Statement[];
              returnExpression: ts.Expression;
          }
        | undefined {
        if (!ts.isFunctionDeclaration(declaration)) {
            return undefined;
        }
        const shape = nullFallbackTryShape(declaration);
        if (!shape) return undefined;
        let expression = shape.returned;
        while (ts.isAwaitExpression(expression))
            expression = expression.expression;
        const isLibraryCall = (node: ts.Node, name: string): boolean =>
            ts.isCallExpression(node) &&
            libraryGlobal(this.checker, node.expression) === name;
        if (!isLibraryCall(expression, "createImageBitmap")) {
            return undefined;
        }
        // The bytes the bitmap decodes come from the library's own `fetch`,
        // reached somewhere in the guarded body.
        if (
            !shape.tryStatements.some((node) =>
                someAnalysisNode(node, (candidate) =>
                    isLibraryCall(candidate, "fetch"),
                ),
            )
        ) {
            return undefined;
        }
        return { statements: [], returnExpression: shape.returned };
    }

    /** A value return; one of a never-typed expression only throws. */
    private containsValueReturn(statements: readonly ts.Statement[]): boolean {
        let found = false;
        forEachReturn(statements, (node) => {
            if (node.expression && !returnsNever(this.checker, node))
                found = true;
        });
        return found;
    }

    /**
     * The signature a call of `ir` lowers at: a direct generic call carries
     * its instantiated result. Callback lowering may instead name the
     * enclosing collection call, whose signature belongs to the collection
     * method, not this function.
     */
    private loweredSignature(
        ir: UserFunctionIr,
        callNode: ts.Node,
    ): ts.Signature | undefined {
        return ir.declaration.typeParameters?.length &&
            ts.isCallExpression(callNode) &&
            calledDeclaration(this.checker, callNode) === ir.declaration
            ? this.checker.getResolvedSignature(callNode)
            : this.checker.getSignatureFromDeclaration(ir.declaration);
    }

    private valueLambdaReturnType(
        context: UserFunctionContext,
        ir: UserFunctionIr,
        callNode: ts.Node,
        expectedResult?: DataType,
    ): DataType {
        const signature = this.loweredSignature(ir, callNode);
        let type = signature
            ? context.dataTypes.fromTsType(
                  this.checker.getReturnTypeOfSignature(signature),
                  ir.declaration,
              )
            : undefined;
        // A type parameter the call binds to `never` leaves the instantiated
        // result without its storage: the declared result names it under
        // the call's bindings.
        const declared =
            type || !signature
                ? undefined
                : this.checker.getSignatureFromDeclaration(ir.declaration);
        if (declared && declared !== signature)
            type = context.dataTypes.fromTsType(
                this.checker.getReturnTypeOfSignature(declared),
                ir.declaration,
            );
        if (
            !type &&
            signature &&
            this.checker.getReturnTypeOfSignature(signature).flags &
                (ts.TypeFlags.Unknown | ts.TypeFlags.Any)
        ) {
            // An erased source annotation can still carry one concrete native
            // handle family. Probe the normal body lowering so local bindings,
            // guards and return expressions determine its storage together.
            let inferred: DataType | undefined;
            let incompatible = false;
            // `undefined` makes the handle optional; a read of an erased
            // field holds what the program writes there, which the field
            // then stores as the handle (a storage demand).
            let absent = false;
            const erasedReads: ts.Expression[] = [];
            context.probeEmission(
                () => {
                    context.beginNativeFunctionBody({ kind: "number" }, false, {
                        compileReturn: (expression) => {
                            const value = context.compileValue(expression);
                            if (absenceOf(value) === "undefined") {
                                absent = true;
                                return "0.0";
                            }
                            if (
                                value.dataType?.kind === "json" &&
                                context.dataTypes.isErasedFieldRead(expression)
                            ) {
                                erasedReads.push(expression);
                                return "0.0";
                            }
                            const represented =
                                value.dataType ??
                                (isHandleKind(value.kind)
                                    ? {
                                          kind: "handle" as const,
                                          handle: value.kind,
                                      }
                                    : undefined);
                            const inner =
                                represented?.kind === "optional"
                                    ? represented.inner
                                    : represented;
                            const previous =
                                inferred?.kind === "optional"
                                    ? inferred.inner
                                    : inferred;
                            if (
                                inner?.kind !== "handle" ||
                                (previous &&
                                    (previous.kind !== "handle" ||
                                        previous.handle !== inner.handle))
                            )
                                incompatible = true;
                            else {
                                // A handle stored with its engine (an erased
                                // field's) makes the result store it so.
                                const handle =
                                    previous?.kind === "handle" &&
                                    previous.ownedEngine &&
                                    !inner.ownedEngine
                                        ? previous
                                        : inner;
                                inferred =
                                    inferred?.kind === "optional" ||
                                    represented?.kind === "optional"
                                        ? { kind: "optional", inner: handle }
                                        : handle;
                            }
                            return "0.0";
                        },
                    });
                    try {
                        emitReachableStatements(context, ir.statements);
                    } finally {
                        context.endNativeFunctionBody();
                    }
                },
                () => false,
            );
            if (!incompatible && inferred) {
                type =
                    absent || erasedReads.length > 0
                        ? {
                              kind: "optional",
                              inner:
                                  inferred.kind === "optional"
                                      ? inferred.inner
                                      : inferred,
                          }
                        : inferred;
                for (const read of erasedReads)
                    context.dataTypes.requireAssertedHandleFieldStorage(
                        read,
                        type,
                    );
            }
        }
        type ??= expectedResult;
        // Every return writes the one result: a record type reaching
        // `unknown` members stores them as dynamic values.
        if (!type && signature)
            type = context.dataTypes.storedDynamicRecordType(
                this.checker.getReturnTypeOfSignature(signature),
                ir.declaration,
            );
        if (!type) {
            context.fail(
                callNode,
                `Function '${refusalName(ir)}' uses early value returns but its return type is outside the native data model` +
                    (signature
                        ? `: ${context.dataTypes.unrepresentedPart(this.checker.getReturnTypeOfSignature(signature), callNode)}.`
                        : "."),
            );
        }
        // A caller telling the returned `null` from `undefined` tags it, as a
        // shared body's return does (`sharedReturnType`).
        return context.dataTypes.absenceTaggedStorage(
            ir.declaration,
            context.dataTypes.ownReturnedArray(type),
        );
    }

    /**
     * Validates early returns in an inlined body: bare returns are allowed
     * outside loops and switches (they lower to a breakable wrapper).
     */
    private classifyEarlyReturns(
        statements: readonly ts.Statement[],
        fail: Fail,
    ): "none" | "wrapper" | "native" {
        let found = false;
        let needsNative = false;
        forEachReturn(statements, (node, insideBreakable) => {
            // It throws where it stands, as the statement lowering emits it.
            if (returnsNever(this.checker, node)) return;
            if (node.expression) {
                fail(
                    node,
                    "Internal error: value return was not assigned to a native lambda.",
                );
            }
            if (insideBreakable) needsNative = true;
            found = true;
        });
        return needsNative ? "native" : found ? "wrapper" : "none";
    }

    /**
     * The call's arguments against the declaration's parameters. Extra
     * arguments beyond the declared list are accepted: JavaScript ignores
     * them, and the per-index loop below has no parameter to check them
     * against, so both callers hand them through unchecked.
     */
    private validateCall(
        context: Pick<UserFunctionContext, "dataTypes">,
        call: ts.CallExpression,
        ir: UserFunctionIr,
        fail: Fail,
    ): void {
        const rest = restParameterIndex(ir.declaration);
        const parameters =
            calledDeclaration(this.checker, call)?.parameters ??
            ir.parameters.map((parameter) => parameter.declaration);
        // Only a call short of the declared required parameters resolves
        // its signature for the trailing ones it may omit.
        if (
            call.arguments.length < requiredParameterCount(parameters) &&
            !call.arguments.some(ts.isSpreadElement)
        ) {
            const minimum = requiredArgumentCount(
                this.checker,
                call,
                parameters,
                (type) => context.dataTypes.resolveTypeParameter(type),
            );
            if (call.arguments.length < minimum)
                fail(
                    call,
                    `Function '${refusalName(ir)}' expects ${argumentCountRange(minimum, parameters)} arguments, received ${call.arguments.length}.`,
                );
        }
        // A returned callback can mention its factory's type parameters
        // without declaring any itself. The source call's signature carries
        // those captured substitutions as well as directly generic calls.
        call.arguments.forEach((argument, index) => {
            const parameter = ir.parameters[index];
            if (
                !parameter ||
                ts.isSpreadElement(argument) ||
                (rest !== undefined && index >= rest)
            ) {
                return;
            }
            // The resolved signature's type at the argument's position: a
            // rest tuple (`OmitThisParameter`'s `...args` of a bound
            // function) gives its element there. A position the call's
            // signature does not type checks against the declaration.
            const parameterType =
                this.checker.getContextualType(argument) ?? parameter.type;
            const argumentType = this.checker.getTypeAtLocation(argument);
            if (
                !this.checker.isTypeAssignableTo(argumentType, parameterType) &&
                !(
                    parameter.declaration.initializer &&
                    unionMembers(argumentType).every(
                        (member) =>
                            (member.flags & ts.TypeFlags.Undefined) !== 0 ||
                            this.checker.isTypeAssignableTo(
                                member,
                                parameterType,
                            ),
                    )
                ) &&
                // Inside a generic body an argument is typed by a type
                // parameter the checker cannot relate to the callee's
                // concrete type; the data model, which substitutes what
                // the enclosing call bound, decides instead. Asked only
                // then: mapping types allocates struct names, and a probe
                // that declines here must leave none behind.
                !(
                    mentionsTypeParameter(this.checker, argumentType) &&
                    this.dataModelAgrees(
                        context,
                        argumentType,
                        parameterType,
                        argument,
                    )
                )
            ) {
                fail(
                    argument,
                    `Argument ${index + 1} of '${refusalName(ir)}' is ${this.checker.typeToString(argumentType)}, not ${this.checker.typeToString(parameterType)}.`,
                );
            }
        });
    }

    /** Whether two checker types map to one data type under the active substitutions. */
    private dataModelAgrees(
        context: Pick<UserFunctionContext, "dataTypes">,
        argumentType: ts.Type,
        parameterType: ts.Type,
        node: ts.Node,
    ): boolean {
        const argument = context.dataTypes.fromTsType(argumentType, node);
        const parameter = context.dataTypes.fromTsType(parameterType, node);
        return (
            argument !== undefined &&
            parameter !== undefined &&
            dataTypesEqual(argument, parameter)
        );
    }

    /**
     * The call's arguments as values, with a rest parameter's share packed
     * into one: the compile-time tuple of the trailing arguments, a spread
     * tuple expanded into it, or a fresh copy of a spread native array when
     * it is the rest's only source.
     */
    private argumentValues(
        context: UserFunctionContext,
        call: ts.CallExpression,
        ir: UserFunctionIr,
    ): Value[] {
        const rest = restParameterIndex(ir.declaration);
        const pinArguments =
            rest !== undefined ||
            requiresDefaultParameterBinding(
                this.checker,
                ir.declaration,
                call,
            ) ||
            (context.options.workers && isAsyncFunction(ir.declaration));
        const values: Value[] = [];
        const expanded: Value[] = [];
        // An argument a later one touches the storage of, either one
        // writing it, is evaluated where JavaScript evaluates it (see
        // `evaluation-order.ts`). An argument past the parameters runs too,
        // though no parameter reads it: with one that has an effect, every
        // effectful argument is held in source order.
        const ordered = context.evaluationOrder.operandsToPin(call.arguments);
        const pinEffects =
            rest === undefined &&
            call.arguments.some(
                (argument, index) =>
                    index >= ir.parameters.length &&
                    expressionHasEffects(argument),
            );
        call.arguments.forEach((argument, index) => {
            const sink =
                rest !== undefined && index >= rest ? expanded : values;
            if (ts.isSpreadElement(argument)) {
                const spread = context.dataLowerer.tupleSpreadValue(
                    argument.expression,
                    this.argumentValue(context, argument.expression),
                );
                if (spread.kind === "tuple") {
                    sink.push(...(spread.tupleElements ?? []));
                    return;
                }
                if (
                    spread.kind === "data" &&
                    spread.dataType?.kind === "tuple"
                ) {
                    // A numeric tuple's lanes are its arguments, read off
                    // one bound evaluation of the tuple.
                    sink.push(
                        ...context.dataLowerer.spreadTupleLanes(
                            spread,
                            argument,
                        )!,
                    );
                    return;
                }
                if (
                    rest !== undefined &&
                    index === rest &&
                    index === call.arguments.length - 1 &&
                    expanded.length === 0 &&
                    spread.kind === "data" &&
                    (spread.dataType?.kind === "vector" ||
                        spread.dataType?.kind === "span")
                ) {
                    // The array is copied, but its record elements still alias
                    // the source and can be mutated by the callee.
                    context.dataLowerer.invalidateRecordArrayFacts(spread);

                    const source =
                        context.allocateTemporaryCppName("rest_source");
                    context.emit({
                        kind: "declaration",
                        type: "const auto",
                        name: source,
                        initializer: spread.cpp,
                    });
                    const copy =
                        context.allocateTemporaryCppName("rest_arguments");
                    const type: DataType<"vector"> = {
                        kind: "vector",
                        element: spread.dataType.element,
                    };
                    context.emit({
                        kind: "declaration",
                        type: context.dataTypes.cppType(type),
                        name: copy,
                        initializer: `${source}.begin(), ${source}.end()`,
                        initialization: "direct",
                    });
                    values.push(context.dataValue(copy, type));
                    return;
                }
                context.fail(
                    argument,
                    "A spread argument expands a compile-time tuple, or passes one native array as the whole rest parameter.",
                );
            }
            // A record or tuple argument holds its members as they are at
            // the call: a member the callee could change is read before it
            // runs (`settleBuiltValue`).
            const value = context.bindings.settleBuiltValue(
                this.argumentValue(
                    context,
                    argument,
                    ir.parameters[index]?.type,
                    ir.parameters[index]?.declaration,
                ),
                (built) =>
                    context.evaluationOrder.calleeChanges(
                        built,
                        ir.declaration,
                    ),
            );
            const readOnly = () =>
                callArgumentIsReadOnly(this.checker, call, index);
            if (
                value.dataType?.kind === "struct" &&
                !context.dataTypes.isClassStruct(value.dataType.name) &&
                !readOnly()
            )
                context.dataTypes.markStoredObjectReferences(value.dataType);
            if (
                pinArguments &&
                value.kind === "data" &&
                value.dataType &&
                value.cpp
            ) {
                const name = context.bindings.retainedValue(
                    value,
                    "call_argument",
                    !readOnly(),
                ).cpp;
                sink.push(
                    withNativeMetadata(
                        context.dataValue(name, value.dataType),
                        value,
                    ),
                );
            } else {
                sink.push(
                    value.kind === "callback"
                        ? value
                        : pinArguments
                          ? context.bindings.pinValueToTemporary(
                                value,
                                "call_argument",
                                argument,
                            )
                          : ordered[index] ||
                              (pinEffects && expressionHasEffects(argument))
                            ? pinOperand(
                                  context,
                                  value,
                                  argument,
                                  "call_argument",
                              )
                            : value,
                );
            }
        });
        if (rest !== undefined && values.length === rest) {
            values.push({ kind: "tuple", cpp: "", tupleElements: expanded });
        }
        // Contextual methods can implement an optional signature without a
        // question token in their own syntax. Omission is decided by the call's
        // signature; the implementation still owns default evaluation.
        const parameters = calledDeclaration(this.checker, call)?.parameters;
        while (values.length < ir.parameters.length) {
            const parameter = parameters?.[values.length];
            if (!parameter || !this.checker.isOptionalParameter(parameter))
                break;
            values.push(undefinedValue());
        }
        return values;
    }

    /**
     * An optional argument bound to a parameter that admits both `null`
     * and `undefined` (`id?: number | null`): its one absent state is the
     * one absence the argument's own type admits, so the parameter holds it
     * as a tagged document value later reads tell apart. Undefined when no
     * such conversion applies.
     */
    private taggedAbsence(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        argument: Value,
        source: ts.Expression | undefined,
    ): Value | undefined {
        if (
            !source ||
            argument.kind !== "data" ||
            argument.dataType?.kind !== "optional" ||
            context.dataTypes.fromTsType(parameter.type, parameter.declaration)
                ?.kind !== "json"
        )
            return undefined;
        const absent = nullability(this.checker.getTypeAtLocation(source));
        if (absent.null === absent.undefined) return undefined;
        return context.dataValue(
            context.dataLowerer.compileKnownValueForSink(
                argument,
                { kind: "json" },
                source,
            ),
            { kind: "json" },
        );
    }

    public parameterValue(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        argument: Value | undefined,
        source: ts.Expression | undefined,
        optionalArgument = false,
    ): Value {
        const initializer = parameter.declaration.initializer;
        // A value no run makes nullish never takes the default.
        if (initializer && argument?.neverNullish) return argument;
        if (!initializer)
            return (
                (argument &&
                    this.taggedAbsence(context, parameter, argument, source)) ??
                argument ??
                // An omitted optional, one whose type at this call accepts
                // `void`, which TypeScript lets a call omit, or one whose
                // type admits `undefined` (a method a looser signature
                // calls with fewer arguments): JavaScript binds `undefined`.
                (parameter.declaration.questionToken ||
                acceptsOmittedVoid(parameter.type, (type) =>
                    context.dataTypes.resolveTypeParameter(type),
                ) ||
                admitsUndefined(
                    context.dataTypes.resolveTypeParameter(parameter.type),
                )
                    ? undefinedValue()
                    : context.fail(
                          parameter.declaration,
                          `Parameter '${parameter.name.getText()}' requires an argument.`,
                      ))
            );
        if (
            !argument ||
            argument.kind === "void" ||
            absenceOf(argument) === "undefined"
        ) {
            // A void result takes the default only when it is undefined.
            if (argument && readsErasedVoid(context, argument, source))
                context.fail(
                    source ?? parameter.declaration,
                    "A void result bound to a defaulted parameter requires a proven undefined completion.",
                );
            if (argument?.kind === "void") context.emitDiscardedValue(argument);
            return this.defaultParameterValue(
                context,
                parameter,
                context.compileValue(initializer),
            );
        }
        const storage = argument.dataType;
        if (!storage) return argument;
        const document = isJsonValue(argument);
        const sourceType = source
            ? this.checker.getTypeAtLocation(source)
            : parameter.type;
        const absent = nullability(sourceType);
        const mayBeUndefined = optionalArgument || absent.undefined;
        const referenceAbsence =
            (mayBeUndefined || argument.preserveUncheckedLookup) &&
            (storage.kind === "function" ||
                (storage.kind === "struct" &&
                    context.dataTypes.isReferenceStruct(storage.name)));
        if (storage.kind !== "optional" && !referenceAbsence && !document)
            return argument;
        // A default of `undefined` keeps an optional argument as passed,
        // absent or not.
        if (
            (storage.kind === "optional" || document) &&
            isGlobalUndefined(this.checker, initializer)
        )
            return argument;
        // An argument that states whether it is defined takes the default
        // only when it is not: a `null` argument is the parameter's value.
        const definedCpp = absent.null ? argument.slotFoundCpp : undefined;
        if (absent.null && !document) {
            if (!mayBeUndefined) return argument;
            // A default of `null` gives an undefined argument the value a
            // null one already has: the one empty slot answers both.
            if (
                unwrapExpression(initializer).kind === ts.SyntaxKind.NullKeyword
            )
                return argument;
            if (definedCpp === undefined) {
                if (source)
                    requireAbsenceTag(
                        this.checker,
                        context.absenceTags,
                        source,
                        argument,
                    );
                else
                    requireDeclarationAbsenceTag(
                        context.absenceTags,
                        parameter.declaration,
                    );
                return context.fail(
                    source ?? parameter.declaration,
                    "A default parameter requires a distinct undefined state when its argument can also be null.",
                );
            }
        }
        // A default that may itself be undefined (`p = record.optional`)
        // leaves the parameter optional: its value is stored as the
        // parameter's own type, absent or not.
        const keepsAbsence =
            storage.kind === "optional" &&
            nullability(this.checker.getTypeAtLocation(initializer)).undefined;
        const type =
            definedCpp !== undefined ||
            storage.kind !== "optional" ||
            keepsAbsence
                ? storage
                : storage.inner;
        const input = context.allocateTemporaryCppName("default_argument");
        context.emit({
            kind: "declaration",
            type: "const auto&",
            name: input,
            initializer: argument.cpp,
        });
        let fallback = "";
        const lines = context.captureEmittedLines(() => {
            context.enterRuntimeControlFlow();
            try {
                fallback = context.compileForDataSink(initializer, type);
            } finally {
                context.leaveRuntimeControlFlow();
            }
        });
        const result = context.allocateTemporaryCppName("default_value");
        const cppType = context.dataTypes.cppType(type);
        const present =
            (document ? `!${input}.is_undefined()` : definedCpp) ??
            (storage.kind === "optional"
                ? optionalPresentCpp(input)
                : `static_cast<bool>(${input})`);
        const selected =
            definedCpp === undefined &&
            storage.kind === "optional" &&
            !keepsAbsence
                ? `*${input}`
                : input;
        context.emit({
            kind: "declaration",
            // The selected binding is stable, but object and collection
            // parameters still expose writable JavaScript storage.
            type: cppType,
            name: result,
            initializer: `[&]() -> ${cppType} {
    if (${present}) return ${selected};
${lines.map((line) => `    ${line}\n`).join("")}    return ${fallback};
}()`,
        });
        context.registerNativeConstBinding(result);
        return context.dataValue(result, type);
    }

    /**
     * A default array literal is a fresh array per call. A parameter the
     * body retains, observes by identity or writes through holds that one
     * owner in native array storage. Constructor parameter properties retain it.
     */
    private defaultParameterValue(
        context: UserFunctionContext,
        parameter: UserFunctionParameterIr,
        value: Value,
    ): Value {
        const declaration = parameter.declaration.parent;
        if (
            value.kind !== "tuple" ||
            !ts.isIdentifier(parameter.name) ||
            !isEffectFunction(declaration) ||
            (parameterOnlyRead(this.checker, declaration, parameter.name) &&
                !(
                    ts.isConstructorDeclaration(declaration) &&
                    ts.isParameterPropertyDeclaration(
                        parameter.declaration,
                        declaration,
                    )
                ))
        )
            return value;
        const mapped = context.dataTypes.fromStoredTsType(
            parameter.type,
            parameter.declaration,
        );
        const storage = mapped && context.dataTypes.ownReturnedArray(mapped);
        if (storage?.kind !== "tuple" && storage?.kind !== "vector")
            return value;
        return context.bindings.pinValueToTemporary(
            context.dataLowerer.leafValue(
                context.dataLowerer.compileKnownValueForSink(
                    value,
                    storage,
                    parameter.declaration,
                ),
                storage,
            ),
            "default_argument",
        );
    }

    /** Runs `work` with the type parameters a generic call binds in force. */
    private withCallTypeArguments<T>(
        context: UserFunctionContext,
        call: ts.CallExpression,
        declaration: SupportedFunction,
        work: () => T,
    ): T {
        const substitution = callTypeArguments(
            this.checker,
            call,
            declaration,
            (node, message) => context.fail(node, message),
        );
        return context.dataTypes.withTypeArguments(substitution, work);
    }
}
