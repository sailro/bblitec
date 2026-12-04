import { writable } from "./emission-transaction.js";
import { knownCondition, presentCopy } from "./values/model.js";
import { type ShaderMaterialViewContext } from "./shader-material-views.js";
import ts from "typescript";
import {
    argumentAt,
    propertyKey,
    outermostWrapper,
    statementsBeside,
    unwrapExpression,
    writeSites,
    isConstDeclaration,
    isMemberAccess,
    writeSiteOf,
    preorder,
} from "./syntax.js";
import { identifiersByName, someAnalysisNode } from "./analysis-walk.js";
import { undeclaredMembersObservable } from "./record-observations.js";
import type { LoweringServices } from "./lowering-services.js";
import { scalarFacts, type Value } from "./types.js";
import {
    type DataStructField,
    type DataType,
    type OwnPresence,
} from "./data-types.js";
import { ownKeyOrder, type CreatedKeys } from "./record-key-orders.js";
import { refuseErrorReflection } from "./error-values.js";
import {
    isLibraryStatic,
    isSymbolPropertyKey,
    resolvedSymbol,
} from "./symbols.js";
import { nullability, unionMembers } from "./type-facts.js";

type ObjectStaticContext = Pick<
    LoweringServices,
    | "checker"
    | "compileValue"
    | "compileStoredDataFunction"
    | "callbacks"
    | "compileCallbackWithValues"
    | "captureManagedClosureLines"
    | "registerNativeBinding"
    | "activeThis"
    | "withThis"
    | "defineThis"
    | "moduleNamespaces"
    | "captureEmittedLines"
    | "probeEmission"
    | "dataLowerer"
    | "dataTypes"
    | "cppString"
    | "reachJsData"
    | "reachJson"
    | "expectArgumentCount"
    | "allocateTemporaryCppName"
    | "emit"
    | "emitDiscardedValue"
    | "isInRuntimeControlFlow"
    | "bindings"
    | "dynamicBindings"
    | "parameterObjects"
    | "storageTakenDuringAttempt"
    | "program"
    | "evaluationOrder"
    | "useNativeValue"
    | "resolveRecordValue"
    | "unwrap"
    | "libraryGlobal"
    | "options"
    | "fail"
    | "emitUiDatasetProperty"
    | "emitUiElementProperty"
    | "emitUiStyleValue"
    | "registerNativeConstBinding"
    | "registerNativeBindingType"
> &
    ShaderMaterialViewContext;

/** What the own-entry walks read. */
type OwnEntryContext = Pick<
    ObjectStaticContext,
    "checker" | "dataTypes" | "dataLowerer" | "fail" | "program"
>;

/**
 * Whether a generation-known member `key` of the value `node` copies into
 * struct `structName` is dropped: the struct declares no such field and
 * nothing could see a member the source's type does not declare
 * (`undeclaredMembersObservable`). A declared key, or an observable one, is
 * read as a field (refused where the struct lacks it).
 */
export function undeclaredMemberDropped(
    context: Pick<OwnEntryContext, "checker" | "dataTypes" | "program">,
    structName: string,
    key: string,
    node: ts.Node,
): boolean {
    return (
        context.dataTypes.findStructField(structName, key, node) ===
            undefined &&
        !undeclaredMembersObservable(
            context.program,
            context.checker,
            context.checker.getTypeAtLocation(
                ts.isSpreadAssignment(node) || ts.isSpreadElement(node)
                    ? node.expression
                    : node,
            ),
        )
    );
}

/** Raw descriptor order, with JavaScript's integer keys first. */
export function recordPropertyKeys(owner: Value): string[] {
    return ownKeyOrder(
        owner.recordPropertyOrder ?? [
            ...Object.keys(owner.recordProperties ?? {}),
            ...Object.keys(owner.recordMethods ?? {}),
            ...Object.keys(owner.recordGetters ?? {}),
            ...Object.keys(owner.recordSetters ?? {}),
        ],
    );
}

/**
 * A compile-time record's own keys as a creation copying it makes them own
 * (`RecordKeyOrders`): one a conditional spread wrote only maybe, and the
 * keys a spread of a struct's record made own in that record's order.
 */
export function recordCreatedKeys(owner: Value): CreatedKeys[] {
    const created: CreatedKeys[] = [];
    const spread = new Set<string>();
    for (const key of recordPropertyKeys(owner)) {
        const struct = owner.recordKeyStructs?.[key];
        if (struct === undefined)
            created.push(
                owner.recordProperties?.[key]?.conditionalOwnKey
                    ? { key, maybe: true }
                    : { key },
            );
        else if (!spread.has(struct)) {
            spread.add(struct);
            created.push({ struct });
        }
    }
    return created;
}

/** Change a raw data property without replacing the alias-shared tables. */
export function setRecordProperty(
    owner: Value,
    key: string,
    value: Value,
): void {
    if (owner.recordPropertyOrder && !owner.recordPropertyOrder.includes(key))
        writable(owner.recordPropertyOrder).push(key);
    writable((writable(owner).recordProperties ??= {}))[key] = value;
}

export function deleteRecordProperty(owner: Value, key: string): void {
    if (owner.recordProperties) delete writable(owner.recordProperties)[key];
    if (owner.recordMethods) delete writable(owner.recordMethods)[key];
    if (owner.recordGetters) delete writable(owner.recordGetters)[key];
    if (owner.recordSetters) delete writable(owner.recordSetters)[key];
    const index = owner.recordPropertyOrder?.indexOf(key) ?? -1;
    if (index !== -1) writable(owner.recordPropertyOrder!).splice(index, 1);
    // A key created again is own where that creation puts it.
    if (owner.recordKeyStructs?.[key] !== undefined) {
        const { [key]: _deleted, ...kept } = owner.recordKeyStructs;
        writable(owner).recordKeyStructs = kept;
    }
}

/**
 * One own property of a compile-time record or a struct: its key, its
 * value and, for a key whose storage or tags decide whether it is own, its
 * presence; the value of such a key is the one it holds while it is own.
 */
export interface OwnEntry {
    key: string;
    value: Value;
    presence?: OwnPresence;
    /**
     * The slot of a key own exactly while it holds a value: a member a
     * compile-time record holds as a conditionally own key
     * (`Value.conditionalOwnKey`).
     */
    slot?: Value;
}

/**
 * Read current field storage, using proven own keys when a record snapshot
 * names them. Without such a snapshot the walk lists the keys in the
 * struct's field order, an enumeration `RecordKeyOrders` checks; a copy
 * into another struct's fields (`intoStruct`) takes that struct's order.
 */
export function structOwnEntries(
    context: OwnEntryContext,
    owner: Value,
    dataType: DataType & { kind: "struct" },
    node: ts.Node,
    options: {
        readonly excludedKeys?: ReadonlySet<string>;
        readonly intoStruct?: true;
    } = {},
): OwnEntry[] {
    const { excludedKeys } = options;
    if (!owner.recordOwnKeys && !options.intoStruct)
        context.dataTypes.keyOrders.noteEnumeration(dataType.name, node);
    refuseErrorReflection(context, owner, node);
    const access = context.dataTypes.memberAccess(dataType.name);
    const ownKeys = owner.recordOwnKeys?.filter(
        (key) => !undeclaredMemberDropped(context, dataType.name, key, node),
    );
    const sourceFields = ownKeys
        ? ownKeys.map((key) =>
              context.dataTypes.structField(
                  dataType.name,
                  key,
                  node,
                  "accessors",
              ),
          )
        : context.dataTypes.structFields(dataType.name, node, "accessors");
    const fields = excludedKeys?.size
        ? sourceFields.filter((field) => !excludedKeys.has(field.sourceName))
        : sourceFields;
    if (
        !owner.recordOwnKeys &&
        context.dataTypes.structCall(dataType.name) &&
        fields.length > 1
    )
        context.fail(
            node,
            "Enumerating multiple callable properties requires their runtime insertion order.",
        );
    // Accessor slots are own and enumerable (a getter runs as its key is
    // read) unless they may hold a class's prototype accessor.
    const accessor = fields.find(
        (field) => field.accessor && !field.accessorReceiver,
    );
    if (accessor && context.dataTypes.holdsPrototypeAccessors(dataType.name))
        context.dataTypes.structField(dataType.name, accessor.sourceName, node);
    // The union arms the checker narrowed a spread operand to decide the
    // keys the record's tags would: own where every arm declares the key
    // present, absent where none declares it. An instance's class tag is
    // its own: a value typed as a class may be of any class extending it.
    const arms =
        ts.isSpreadAssignment(node) || ts.isSpreadElement(node)
            ? unionMembers(context.checker.getTypeAtLocation(node.expression))
            : undefined;
    const armPresence = (
        field: DataStructField,
    ): "present" | "absent" | undefined => {
        if (
            !arms ||
            field.ownForClassTags !== undefined ||
            !context.dataTypes.presenceByTags(dataType.name, field)
        )
            return undefined;
        const declared = arms.map((arm) =>
            context.checker.getPropertyOfType(arm, field.sourceName),
        );
        if (declared.every((property) => property === undefined))
            return "absent";
        return declared.every(
            (property) =>
                property !== undefined &&
                (property.flags & ts.SymbolFlags.Optional) === 0 &&
                !nullability(
                    context.checker.getTypeOfSymbolAtLocation(property, node),
                ).undefined,
        )
            ? "present"
            : undefined;
    };
    const armKeys = new Map(
        fields.map((field) => [
            field,
            owner.recordOwnKeys ? undefined : armPresence(field),
        ]),
    );
    const owned = fields.filter((field) => armKeys.get(field) !== "absent");
    return owned.map((field) => {
        const key = field.sourceName;
        const arm = armKeys.get(field);
        const slot = `${owner.cpp}${access}${field.name}`;
        const value = context.dataLowerer.leafValue(
            `${slot}${field.accessor ? ".get()" : ""}`,
            field.type,
        );
        const presence =
            owner.recordOwnKeys || arm
                ? undefined
                : context.dataTypes.ownPresence(
                      dataType.name,
                      field,
                      owner.cpp,
                      access,
                      node,
                  );
        const original = owner.recordProperties?.[key];
        // A key own by tags alone may hold an empty slot while own.
        const definitelyPresent =
            arm === "present" ||
            (presence !== undefined && presence.holdsValueCpp === undefined) ||
            (original &&
                original.kind !== "json-null" &&
                original.dataType?.kind !== "optional");
        const read: Value = {
            ...(!field.accessorReceiver &&
            definitelyPresent &&
            field.type.kind === "optional"
                ? context.dataLowerer.leafValue(
                      `(*${value.cpp})`,
                      field.type.inner,
                  )
                : value),
            ...(original && !original.parameterBinding && !field.accessor
                ? scalarFacts(original)
                : {}),
            ...(field.declarations
                ? { slotDeclarations: field.declarations }
                : {}),
            nativeCaptures: owner.nativeCaptures ?? [],
        };
        return {
            key,
            // A member the record knows present is present in the copy.
            value:
                original &&
                !field.accessor &&
                knownCondition(original.optionalFoundCpp) === true
                    ? presentCopy(read, original)
                    : read,
            ...(presence ? { presence } : {}),
            ...(presence?.emptySlot === "absent"
                ? {
                      slot: {
                          ...value,
                          nativeCaptures: owner.nativeCaptures ?? [],
                      },
                  }
                : {}),
        };
    });
}

/**
 * The string-keyed own entries of a compile-time record or a struct, in key
 * order; undefined for another owner. A record's methods and accessors are
 * not among them, nor are symbol-keyed properties.
 */
export function ownEntries(
    context: OwnEntryContext,
    owner: Value,
    node: ts.Node,
): OwnEntry[] | undefined {
    if (owner.kind === "record")
        return Object.entries(owner.recordProperties ?? {})
            .filter(([key]) => !isSymbolPropertyKey(key))
            .map(([key, member]) =>
                context.dataLowerer.recordMemberEntry(key, member, node),
            );
    if (owner.kind === "data" && owner.dataType?.kind === "struct") {
        return structOwnEntries(context, owner, owner.dataType, node).filter(
            (entry) => !isSymbolPropertyKey(entry.key),
        );
    }
    return undefined;
}

/**
 * The keys the statements right after a literal's declaration define on its
 * binding, in definition order (`const item = {...row} as Row;
 * Object.defineProperty(item, "id", ...)`): `Object.defineProperty` and
 * `Object.defineProperties` calls on the binding whose keys are literals and
 * whose descriptors do not name it. Nothing can read the binding before
 * those definitions apply, so a key it lacks until then is unobserved.
 */
export function keysDefinedOnDeclaration(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
): readonly string[] {
    const initializer = outermostWrapper(literal);
    const declaration = initializer.parent;
    const list = declaration.parent;
    const statement = list?.parent;
    const following =
        statement && ts.isVariableStatement(statement)
            ? statementsBeside(statement, "after")
            : undefined;
    if (
        !ts.isVariableDeclaration(declaration) ||
        declaration.initializer !== initializer ||
        !ts.isIdentifier(declaration.name) ||
        !ts.isVariableDeclarationList(list) ||
        list.declarations.length !== 1 ||
        !following
    )
        return [];
    const binding = resolvedSymbol(checker, declaration.name);
    if (!binding) return [];
    const names = (node: ts.Node): boolean =>
        someAnalysisNode(
            node,
            (candidate) =>
                ts.isIdentifier(candidate) &&
                resolvedSymbol(checker, candidate) === binding,
        );
    const keys: string[] = [];
    for (const next of following) {
        const call = ts.isExpressionStatement(next)
            ? unwrapExpression(next.expression)
            : undefined;
        if (!call || !ts.isCallExpression(call) || call.arguments.length < 2)
            break;
        const single = isLibraryStatic(
            checker,
            call.expression,
            "Object",
            "defineProperty",
        );
        const target = unwrapExpression(argumentAt(call, 0));
        if (
            (!single &&
                !isLibraryStatic(
                    checker,
                    call.expression,
                    "Object",
                    "defineProperties",
                )) ||
            !ts.isIdentifier(target) ||
            resolvedSymbol(checker, target) !== binding ||
            call.arguments.slice(1).some(names)
        )
            break;
        const key = unwrapExpression(argumentAt(call, 1));
        const defined = single
            ? [ts.isStringLiteralLike(key) ? key.text : undefined]
            : ts.isObjectLiteralExpression(key)
              ? key.properties.map((property) =>
                    ts.isPropertyAssignment(property)
                        ? propertyKey(property.name)
                        : undefined,
                )
              : [undefined];
        const named = defined.filter(
            (name): name is string => name !== undefined,
        );
        if (named.length !== defined.length) break;
        keys.push(...named);
    }
    return keys;
}

/**
 * The `const` declaration a literal initializes, alone in its list: the
 * binding it declares, and its statement in the statement list it stands in.
 */
function literalDeclaration(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
):
    | {
          binding: ts.Symbol;
          name: ts.Identifier;
          statement: ts.VariableStatement;
          scope: ts.Node;
      }
    | undefined {
    const initializer = outermostWrapper(literal);
    const declaration = initializer.parent;
    if (
        !isConstDeclaration(declaration) ||
        declaration.initializer !== initializer ||
        declaration.parent.declarations.length !== 1
    )
        return undefined;
    const statement = declaration.parent.parent;
    const binding = resolvedSymbol(checker, declaration.name);
    return binding
        ? {
              binding,
              name: declaration.name,
              statement,
              scope: statement.parent,
          }
        : undefined;
}

/**
 * The records a node writes a property of (`record.key = ...`,
 * `record[key] += ...`, a destructuring leaf, `record.key++`), each
 * with the literal key it names; no key for one only the run time names.
 * A `delete` removes a key rather than creating one.
 */
export function propertyWrites(
    node: ts.Node,
): { owner: ts.Expression; key: string | undefined }[] {
    return writeSites(node).flatMap(({ target, kind }) => {
        if (kind === "delete") return [];
        if (ts.isPropertyAccessExpression(target))
            return [
                {
                    owner: unwrapExpression(target.expression),
                    key: target.name.text,
                },
            ];
        if (!ts.isElementAccessExpression(target)) return [];
        const argument = unwrapExpression(target.argumentExpression);
        return [
            {
                owner: unwrapExpression(target.expression),
                key: ts.isStringLiteralLike(argument)
                    ? argument.text
                    : undefined,
            },
        ];
    });
}

/**
 * The keys the program writes on the record a literal's `const`
 * declaration binds, after it and in source order (`const tools = {};
 * tools.resize = r; tools.move = m`), as JavaScript creates a key at its
 * first write. A write that is a statement of the declaration's own
 * statement list runs after the ones before it; any other (in a condition,
 * a loop or a callback) may run or not, in another order (`maybe`). Each
 * is `later` than the creation. A key only the run time names is no
 * creation's (`writePlacedOnDeclaration`).
 */
export function keysWrittenOnDeclaration(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
): readonly CreatedKeys[] {
    let known = declarationKeys.get(checker);
    if (!known) {
        known = new WeakMap();
        declarationKeys.set(checker, known);
    }
    let keys = known.get(literal);
    if (!keys) {
        keys = writtenDeclarationKeys(checker, literal);
        known.set(literal, keys);
    }
    return keys;
}

/**
 * @unjournaled `keysWrittenOnDeclaration` answers, by checker: a function
 * of the checked program.
 */
const declarationKeys = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.ObjectLiteralExpression, readonly CreatedKeys[]>
>();

function writtenDeclarationKeys(
    checker: ts.TypeChecker,
    literal: ts.ObjectLiteralExpression,
): readonly CreatedKeys[] {
    const declared = literalDeclaration(checker, literal);
    if (!declared) return [];
    const { binding, name, statement, scope } = declared;
    // The writes of a member through a reference after the declaration.
    const writes = new Set<ts.Node>();
    for (const reference of identifiersByName(statement.getSourceFile()).get(
        name.text,
    ) ?? []) {
        if (
            reference.pos < statement.end ||
            reference.end > scope.end ||
            resolvedSymbol(checker, reference) !== binding
        )
            continue;
        const owner = outermostWrapper(reference);
        const access = owner.parent;
        const site =
            isMemberAccess(access) && access.expression === owner
                ? writeSiteOf(access)
                : undefined;
        if (site) writes.add(site.node);
    }
    const keys: CreatedKeys[] = [];
    // In preorder, as JavaScript runs them: an enclosing write first.
    const ordered = [...writes].sort(preorder);
    for (const node of ordered) {
        const written = outermostWrapper(node);
        const runs =
            ts.isExpressionStatement(written.parent) &&
            written.parent.parent === scope;
        for (const write of propertyWrites(node)) {
            if (
                !ts.isIdentifier(write.owner) ||
                resolvedSymbol(checker, write.owner) !== binding
            )
                continue;
            if (write.key !== undefined)
                keys.push(
                    runs
                        ? { key: write.key, later: true }
                        : { key: write.key, maybe: true, later: true },
                );
        }
    }
    return keys;
}

/**
 * Whether a write of a literal `key` at `site` stores into a record whose
 * creation accounts for it (`keysWrittenOnDeclaration`): through
 * `owner`, the binding a literal's `const` declaration makes, after that
 * declaration, within its statement list. A write through any other
 * reference (an alias, a parameter, a property holding the record), or of
 * a key only the run time names, adds a key no creation places.
 */
export function writePlacedOnDeclaration(
    checker: ts.TypeChecker,
    owner: ts.Expression,
    key: string | undefined,
    site: ts.Node,
): boolean {
    if (key === undefined) return false;
    const declaration = ts.isIdentifier(owner)
        ? resolvedSymbol(checker, owner)?.valueDeclaration
        : undefined;
    const initializer =
        declaration &&
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer
            ? unwrapExpression(declaration.initializer)
            : undefined;
    const declared =
        initializer && ts.isObjectLiteralExpression(initializer)
            ? literalDeclaration(checker, initializer)
            : undefined;
    return (
        declared !== undefined &&
        site.pos >= declared.statement.end &&
        ts.findAncestor(site, (node) => node === declared.scope) !== undefined
    );
}
