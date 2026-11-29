import { someAnalysisNode } from "./analysis-walk.js";
import { traceSourceNode } from "./source-trace.js";
import { refuseEitherAbsence } from "./absence-tag-storage.js";

/**
 * The `Object` statics that return their argument unchanged: freezing,
 * sealing and closing an object change what later writes may do, which
 * the checker's readonly view already decides, and never what the value
 * is.
 */
const OBJECT_IDENTITY_CALLS: ReadonlySet<string> = new Set([
    "freeze",
    "seal",
    "preventExtensions",
]);

/** The checked Object identity functions also retain their input as callbacks. */
export function isObjectIdentityFunction(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    const member = libraryStaticMember(checker, unwrapExpression(expression));
    return member?.owner === "Object" && OBJECT_IDENTITY_CALLS.has(member.name);
}

/** The argument an identity `Object.*` call evaluates to, when `expression` is one. */
/** `isWrittenThrough` answers: a function of the checked program. */
const writtenLiteralBags = new WeakMap<ts.VariableDeclaration, boolean>();

export function objectIdentityCallArgument(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): ts.Expression | undefined {
    if (
        !ts.isCallExpression(expression) ||
        expression.arguments.length !== 1 ||
        !isObjectIdentityFunction(checker, expression.expression)
    ) {
        return undefined;
    }
    return expression.arguments[0];
}

/**
 * The expression whose identity a reader sees: wrappers stripped (`await`
 * too when asked), and `Object.freeze(x)` is `x`.
 */
export function unwrapObjectIdentity(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    options: { readonly await?: boolean } = {},
): ts.Expression {
    let current = unwrapExpression(expression, options);
    for (
        let frozen = objectIdentityCallArgument(checker, current);
        frozen;
        frozen = objectIdentityCallArgument(checker, current)
    )
        current = unwrapExpression(frozen, options);
    return current;
}
import { EmissionSet, writable } from "./emission-transaction.js";
import ts from "typescript";
import { isStringValue, presenceCpp, type Value } from "./types.js";
import { CompileError } from "./compile-error.js";
import {
    foldNumberFormat,
    numberConstant,
    numberConstantValue,
    numberFormatOf,
} from "./number-intrinsics.js";
import {
    declaredSymbol,
    isGlobalUndefined,
    libraryGlobal,
    type LibraryGlobal,
    calledDeclaration,
    calledFunction,
    namedMember,
    type MemberReader,
    libraryStaticMember,
} from "./symbols.js";
import {
    isDataStruct,
    isDataTuple,
    tupleComponents,
    type DataType,
} from "./data-types.js";
import {
    doubleCpp,
    doubleLiteral as cppDoubleLiteral,
    floatLiteral as cppFloatLiteral,
} from "../cpp-literals.js";
import {
    selectedStaticExpression,
    selectedStaticNumberValue,
    staticNumberValue,
    type StaticFoldContext,
} from "./option-helpers.js";
import {
    aliasedMutationScan,
    type AliasedMutationScan,
} from "./user-functions.js";
import { heldReferenceBases, keptArguments } from "./kept-values.js";
import { isJsonValue } from "./json-bridge.js";
import {
    absenceKind,
    excludesObjectColour,
    fixedTupleElements,
    holdsOnly,
    isAnyTyped,
    isNullable,
    nullability,
    stringPlusOperands,
    typeCanCarryReference,
    valueKindOf,
} from "./type-facts.js";
import { conditionComparison } from "./comparisons.js";
import {
    callArgumentEffect,
    libraryWrittenArgument,
    parameterIsReadOnly,
} from "./parameter-effects.js";
import type { EvaluationOrder } from "./evaluation-order.js";
import type { LoweringServices } from "./lowering-services.js";
import type { DataLowerer } from "./data-lowering.js";
import {
    isAssignmentExpression,
    isUpdateExpression,
    objectProperty,
    hasNonNullAssertion,
    unwrapExpression,
    argumentAt,
    isMemberAccess,
    referenceBases,
    isTypeAssertion,
    wrappersUnder,
    writeSites,
    expressionHasEffects,
    functionKind,
    isConstDeclaration,
    isModuleConstDeclaration,
    isModuleScopeFunction,
    regularExpressionParts,
    jsonScalarLiteral,
    notJson,
    variableKind,
    type FunctionWithBody,
} from "./syntax.js";
import {
    JS_BITWISE_FUNCTIONS,
    PINNED_ARITHMETIC_OPERATORS,
    exponentiationCall,
    jsBitwiseCall,
    jsBitwiseNotCall,
    pinnedRemainderCall,
} from "../lowering/pinned-operators.js";
import {
    MATH_MEMBERS,
    mathConstantAccess,
    mathMemberCall,
} from "./math-intrinsics.js";
import { knownAbsent, knownCondition } from "./values/model.js";

/**
 * What a local function's call returns, read at generation without running
 * it (`StaticEvaluator.returnedExpression`): the returned expression, read
 * `within` the scope binding the callee's parameters, and the callee's own
 * `const` names with the initializers that stand for them.
 */
export interface ReturnedExpression {
    readonly returned: ts.Expression;
    readonly within: <T>(read: () => T) => T;
    readonly aliases: ReadonlyMap<ts.Symbol, ts.Expression>;
}

/** Whether a symbol names a module constant (`isModuleConstDeclaration`). */
function isModuleConstant(symbol: ts.Symbol): boolean {
    return isModuleConstDeclaration(
        symbol.declarations?.find(ts.isVariableDeclaration),
    );
}

/** Whether an expression reads its function's `this`, `arguments` or `new.target`. */
function readsInvocationContext(expression: ts.Expression): boolean {
    return someAnalysisNode(
        expression,
        (node) =>
            node.kind === ts.SyntaxKind.ThisKeyword ||
            node.kind === ts.SyntaxKind.SuperKeyword ||
            ts.isMetaProperty(node) ||
            (ts.isIdentifier(node) && node.text === "arguments"),
    );
}

/** A literal a static position reads directly. */
function isStaticLiteral(expression: ts.Expression): boolean {
    return (
        ts.isArrayLiteralExpression(expression) ||
        ts.isObjectLiteralExpression(expression) ||
        jsonScalarLiteral(expression) !== notJson
    );
}

type Fail = (
    node: ts.Node,
    message: string,
    reason?: CompileError["reason"],
) => never;
type Lookup = (identifier: ts.Identifier) => Value;
type LookupOptional = (identifier: ts.Identifier) => Value | undefined;
type OnAwait = (expression: ts.AwaitExpression) => void;
interface InitializerProof {
    /** Local proof supplements collected constants; all bindings must pass an all-scope proof. */
    readonly scope: "local" | "all";
    readOnly(declaration: ts.VariableDeclaration): boolean;
}
type ResolveSymbol = (identifier: ts.Identifier) => ts.Symbol | undefined;
type ResolveProperty = (
    expression: ts.PropertyAccessExpression,
) => Value | undefined;
type ResolveElement = (
    expression: ts.ElementAccessExpression,
) => Value | undefined;
type ResolveCall = (expression: ts.CallExpression) => Value;
type ResolveValue = (expression: ts.Expression) => Value;
type CompileCondition = (expression: ts.Expression) => string;
type EvaluateBrowserValue = (
    expression: ts.Expression,
) => Value["browserValue"] | undefined;
type IsBrowserOnlyExpression = (expression: ts.Expression) => boolean;
/**
 * A nullable the source guarded, as the value it narrowed to; unchanged
 * when it did not. `DataLowerer.narrowOptional` owns the rule.
 */
type NarrowOptional = (
    value: Value,
    expression: ts.Expression,
    assertedNonNull?: boolean,
    expectedType?: DataType,
) => Value;
/**
 * A plain-data tuple given a native home, as the name of the local it
 * landed in. `Compiler.bindDataTuple` owns the rule.
 */
type BindDataTuple = (value: Value, arity: number) => string;

/**
 * A value a number sink accepts: a native number, and a parsed document,
 * which JavaScript coerces at the same sink rather than earlier.
 */
function isNumericValue(value: Value | undefined): boolean {
    return (
        value?.kind === "number" ||
        (value?.kind === "data" && value.dataType?.kind === "number") ||
        isJsonValue(value)
    );
}

/**
 * ToNumber of an optional number, read at `node`, through
 * `bbl::js::number_from_optional`: a present value reads itself, an absent
 * `null` reads 0 and an absent `undefined` reads `undefinedReads` -- NaN in
 * arithmetic, an omitted argument's default where one is defaulted.
 * Undefined when the storage cannot say which absence it holds and the two
 * read differently; the caller refuses. The caller reaches JS data.
 */
export function numberFromOptionalCpp(
    checker: ts.TypeChecker,
    value: Value,
    node: ts.Node,
    undefinedReads = NaN,
): string | undefined {
    const absence = absenceKind(checker, value, node);
    const fallback =
        absence === "null" ||
        (absence === "either" && Object.is(undefinedReads, 0))
            ? "0.0"
            : absence === "either"
              ? undefined
              : typeof absence === "object"
                ? `(${absence.slotFoundCpp} ? 0.0 : ${doubleCpp(undefinedReads)})`
                : Number.isNaN(undefinedReads)
                  ? ""
                  : doubleCpp(undefinedReads);
    if (fallback === undefined) return undefined;
    return `bbl::js::number_from_optional(${value.cpp}${fallback ? `, ${fallback}` : ""})`;
}

/** Read text facts after evaluation without repeating effects or retaining speculative state. */
export function retainedStaticText(
    context: Pick<
        LoweringServices,
        "evaluationOrder" | "probeEmission" | "evaluator" | "impureReadCount"
    >,
    expression: ts.Expression,
): string | undefined {
    if (context.evaluationOrder.writesStorage(expression)) return undefined;
    return context.probeEmission(
        () => {
            const reads = context.impureReadCount;
            try {
                const text = context.evaluator.staticTextValue(expression);
                return context.impureReadCount === reads ? text : undefined;
            } catch (error) {
                if (!(error instanceof CompileError)) throw error;
                return undefined;
            }
        },
        () => false,
    );
}

/** String methods whose result depends only on their receiver and arguments. */
const PURE_STRING_METHODS: ReadonlySet<string> = new Set([
    "at",
    "charAt",
    "concat",
    "normalize",
    "padEnd",
    "padStart",
    "repeat",
    "replace",
    "replaceAll",
    "slice",
    "substring",
    "toLowerCase",
    "toUpperCase",
    "trim",
    "trimEnd",
    "trimStart",
]);

/**
 * A fixed-size numeric vector a sink builds, and the source forms it reads
 * (`StaticEvaluator.compileVector`).
 */
interface VectorSink {
    /** The vector's name: in refusals, and its native type's (`builtVector`). */
    name: string;
    /** The lane names in order; their count is the vector's size. */
    lanes: readonly string[];
    precision: "float" | "double";
    /**
     * Whether a record of the named lanes is this vector: always
     * (`vector`), where the position's own type admits one (`colour`), or
     * never, where the pin types a tuple only.
     */
    records?: "vector" | "colour";
    /** The value kind a property already holding this vector has. */
    native?: Value["kind"];
}

/** The refusal a source of none of a vector sink's forms takes. */
function expectedVector(sink: VectorSink): string {
    const lanes = sink.lanes.join(", ");
    return `Expected a ${sink.name} array [${lanes}]${sink.records ? ` or object { ${lanes} }` : ""}.`;
}

/** The native vector a sink builds from its lanes, each already at the sink's width. */
function builtVector(sink: VectorSink, lanes: readonly string[]): string {
    return `bbl::${sink.name}${sink.precision === "double" ? "d" : ""}{${lanes.join(", ")}}`;
}

const VEC3_SINKS: Readonly<Record<VectorSink["precision"], VectorSink>> = {
    float: {
        name: "Vec3",
        lanes: ["x", "y", "z"],
        precision: "float",
        records: "vector",
    },
    double: {
        name: "Vec3",
        lanes: ["x", "y", "z"],
        precision: "double",
        records: "vector",
    },
};

const VEC2_SINK: VectorSink = {
    name: "Vec2",
    lanes: ["x", "y"],
    precision: "float",
};

const VEC4_SINK: VectorSink = {
    name: "Vec4",
    lanes: ["x", "y", "z", "w"],
    precision: "float",
};

const COLOR3_SINK: VectorSink = {
    name: "Color3",
    lanes: ["r", "g", "b"],
    precision: "float",
    records: "colour",
};

const COLOR4_SINK: VectorSink = {
    name: "Color4",
    lanes: ["r", "g", "b", "a"],
    precision: "float",
    records: "colour",
    native: "color4",
};

/** Whether a value holds named lanes: a compile-time record or a data struct. */
function holdsLanes(value: Value): boolean {
    return value.kind === "record" || isDataStruct(value);
}

export class StaticEvaluator {
    public constructor(
        private readonly staticConstants: ReadonlyMap<ts.Symbol, ts.Expression>,
        private readonly checker: ts.TypeChecker,
        private readonly resolveSymbol: ResolveSymbol,
        private readonly resolveProperty: ResolveProperty,
        private readonly resolveElement: ResolveElement,
        private readonly resolveCall: ResolveCall,
        private readonly resolveValue: ResolveValue,
        private readonly compileCondition: CompileCondition,
        private readonly evaluateBrowserValue: EvaluateBrowserValue,
        private readonly isBrowserOnlyExpression: IsBrowserOnlyExpression,
        private readonly narrowOptional: NarrowOptional,
        private readonly lookup: Lookup,
        private readonly lookupOptional: LookupOptional,
        private readonly fail: Fail,
        private readonly onAwait: OnAwait,
        private readonly onJsData: () => void,
        private readonly bindDataTuple: BindDataTuple,
        private readonly pinnedWgslTemplate: (
            expression: ts.Expression,
        ) => ts.TemplateLiteral | undefined,
        /** `DataLowerer.truthinessCondition`: a compiled value's truthiness. */
        private readonly truthinessCondition: (
            value: Value,
        ) => string | undefined,
        /** Reads a compiled number into a temporary where it stands. */
        private readonly pinNumber: (cpp: string) => string,
        private readonly evaluationOrder: EvaluationOrder,
        /** Short-circuit arms whose preparation stays inside the arm. */
        private readonly arms: Pick<
            DataLowerer,
            "compileArm" | "armExpression"
        >,
        /**
         * The text an expression's value carries at generation, or the text
         * an application function call returns when run there; undefined
         * otherwise. `Compiler.generationText` owns the rule.
         */
        private readonly generationText: (
            expression: ts.Expression,
        ) => string | undefined,
        /** `Compiler.objectProperties`: spreads generation settles, expanded. */
        private readonly objectProperties: (
            object: ts.ObjectLiteralExpression,
        ) => readonly ts.ObjectLiteralElementLike[],
        /**
         * The text an inlined call's argument folds to for the read-only
         * parameter an identifier reads. `Compiler.inlinedArgumentText`
         * owns the rule.
         */
        private readonly inlinedArgumentText: (
            identifier: ts.Identifier,
        ) => string | undefined,
        /**
         * `DataLowerer.compileGuardableElementAccess`: an element read whose
         * absence the source tests, past the end a falsy value.
         */
        private readonly testedElement: (
            access: ts.ElementAccessExpression,
        ) => Value | undefined,
        /** `Compiler.probeEmission`: a declined compile leaves no trace. */
        private readonly probeEmission: LoweringServices["probeEmission"],
        /** `Compiler.keptEmission`: the same, without speculating. */
        private readonly keptEmission: LoweringServices["keptEmission"],
        /** `DataLowerer.compileKnownValueForSink`: a value as a data sink stores it. */
        private readonly valueForSink: (
            value: Value,
            dataType: DataType,
            node: ts.Node,
        ) => string,
        /**
         * `Compiler.structNumber`: a data struct's numeric field read where
         * the struct stands; undefined when the field holds no number.
         */
        private readonly structNumber: (
            value: Value,
            name: string,
            node: ts.Node,
        ) => Value | undefined,
        /** The storages already tagged to tell `null` from `undefined`. */
        private readonly absenceTags: ReadonlySet<ts.Declaration>,
        /**
         * `Compiler.bindReturnedParameters`: a scope binding `callee`'s
         * parameters to `values`, `call`'s arguments, for reads within it.
         */
        private readonly bindParameters: (
            callee: FunctionWithBody,
            call: ts.CallExpression,
            values: readonly Value[],
        ) => ReturnedExpression["within"],
    ) {}

    /**
     * The number an optional number coerces to (`numberFromOptionalCpp`).
     * Where its one empty state holds both absent values, which read 0 and
     * NaN, its storage is demanded tagged; only an untaggable one refuses.
     */
    public numberFromOptional(value: Value, node: ts.Node): string {
        return (
            numberFromOptionalCpp(this.checker, value, node) ??
            refuseEitherAbsence(
                {
                    checker: this.checker,
                    absenceTags: this.absenceTags,
                    fail: this.fail,
                },
                node,
                value,
                "Numeric coercion requires distinguishable null and undefined storage.",
            )
        );
    }

    /** @unjournaled A module constant's required text, fixed when first read: JS evaluates it once. */
    private readonly constantTexts = new Map<ts.Symbol, string>();

    /**
     * The two operands of a numeric binary operator, compiled in order. The
     * left one is read into a temporary first when the right one touches
     * its storage, either one writing it (see `evaluation-order.ts`).
     */
    private numericOperands(
        expression: ts.BinaryExpression,
    ): readonly [string, string] {
        const [pinLeft] = this.evaluationOrder.operandsToPin([
            expression.left,
            expression.right,
        ]);
        const left = this.compileNumber(expression.left, "double");
        return [
            pinLeft ? this.pinNumber(left) : left,
            this.compileNumber(expression.right, "double"),
        ];
    }

    /** See `libraryGlobal` (symbols.ts). */
    private readonly libraryGlobal: LibraryGlobal = (expression) =>
        libraryGlobal(this.checker, expression);

    /** See `namedMember` (symbols.ts). */
    private readonly member: MemberReader = (node) =>
        namedMember(this.checker, node);

    /**
     * The native vector a sink builds from `expression`, read in the one
     * order every vector sink shares: a property already holding the
     * sink's native value, a copy of a record (`{ ...record }`), a record's
     * named lanes, a data tuple's lanes, a compile-time tuple, an array
     * literal (its tuple spreads expanded) and an object literal of the
     * named lanes. A module constant passed by name is the literal it
     * initializes to, so the binding is followed before any of them is
     * matched.
     */
    private compileVector(expression: ts.Expression, sink: VectorSink): string {
        const unwrapped = this.unwrap(this.resolveStaticExpression(expression));
        if (sink.native && ts.isPropertyAccessExpression(unwrapped)) {
            const property = this.resolveProperty(unwrapped);
            if (property?.kind === sink.native) return property.cpp;
        }
        const copied =
            sink.records &&
            ts.isObjectLiteralExpression(unwrapped) &&
            unwrapped.properties.length === 1 &&
            ts.isSpreadAssignment(unwrapped.properties[0]!)
                ? unwrapped.properties[0].expression
                : undefined;
        if (copied) {
            this.requireLaneRecord(expression, unwrapped, sink);
            return this.vectorFromRecord(
                this.resolveValue(copied),
                copied,
                sink,
            );
        }
        const size = sink.lanes.length;
        const built = (lanes: readonly string[]): string =>
            builtVector(sink, lanes);
        const resolved = this.vectorValue(expression, unwrapped);
        // A record reaching a vector sink is read lane by lane where it
        // stands: a navmesh query's snapped point handed to the next query
        // by its local, a clear colour a module constant holds.
        if (sink.records && resolved && holdsLanes(resolved)) {
            this.requireLaneRecord(expression, unwrapped, sink);
            return this.vectorFromRecord(resolved, unwrapped, sink);
        }
        // A tuple local whose elements are computed is a data tuple rather
        // than a compile-time one, so its lanes are read by index at the
        // sink's own width rather than folded.
        const data = this.dataTupleComponents(
            unwrapped,
            resolved,
            sink.precision,
            size,
        );
        if (data) return built(data);
        const tuple =
            this.tupleElements(unwrapped, size, resolved) ??
            this.spreadTupleElements(unwrapped, size);
        if (tuple) {
            return built(
                tuple.map((element) =>
                    this.numberValue(element, unwrapped, sink.precision),
                ),
            );
        }
        if (
            ts.isArrayLiteralExpression(unwrapped) &&
            unwrapped.elements.length === size
        ) {
            return built(
                unwrapped.elements.map((element) =>
                    this.compileNumber(element, sink.precision),
                ),
            );
        }
        if (sink.records && ts.isObjectLiteralExpression(unwrapped)) {
            this.requireLaneRecord(expression, unwrapped, sink);
            return built(
                sink.lanes.map((lane) =>
                    this.requiredObjectNumber(unwrapped, lane, sink.precision),
                ),
            );
        }
        this.fail(unwrapped, expectedVector(sink));
    }

    /**
     * A record of named channels is not a colour where the position's own
     * type rules it out (`excludesObjectColour`, from the checker's
     * contextual type at the use). Where the pin types a number tuple --
     * every RGB option and field, `baseColorFactor` -- the browser would
     * read the record as undefined channels, so it refuses.
     */
    private requireLaneRecord(
        expression: ts.Expression,
        record: ts.Node,
        sink: VectorSink,
    ): void {
        if (
            sink.records !== "colour" ||
            !excludesObjectColour(this.checker.getContextualType(expression))
        )
            return;
        const names = sink.lanes.join(", ");
        this.fail(
            record,
            `This colour is the pin's [${names}] number tuple; a { ${names} } object is not the pinned API.`,
        );
    }

    /**
     * A native vector from a record's named lanes, each written at the
     * sink's own width by `castNumber`: a data struct's fields read where
     * they stand, a compile-time record's properties.
     */
    private vectorFromRecord(
        value: Value,
        node: ts.Node,
        sink: VectorSink,
    ): string {
        const struct = isDataStruct(value);
        const lanes = sink.lanes.map((name) => {
            const lane = struct
                ? this.structNumber(value, name, node)
                : value.recordProperties?.[name];
            if (!lane || (lane.kind !== "number" && !isJsonValue(lane))) {
                this.fail(
                    node,
                    struct
                        ? `${sink.name} data field '${name}' must be numeric.`
                        : `${sink.name} record is missing numeric '${name}'.`,
                );
            }
            return this.castNumber(lane, sink.precision);
        });
        return builtVector(sink, lanes);
    }

    /**
     * `precision` selects the native vector the components land in. The
     * camera is the one sink that asks for `double`: upstream keeps its
     * position and target as plain JavaScript numbers and rounds only at
     * the `Float32Array` matrix caches, so a float literal here would
     * round a scene's own target a step early.
     */
    public compileVec3(
        expression: ts.Expression,
        precision: "float" | "double",
    ): string {
        return this.compileVector(expression, VEC3_SINKS[precision]);
    }

    /** A native Vec3 from a record's x/y/z lanes (`vectorFromRecord`). */
    public vec3FromRecord(
        value: Value,
        node: ts.Node,
        precision: "float" | "double",
    ): string {
        return this.vectorFromRecord(value, node, VEC3_SINKS[precision]);
    }

    public compileVec2(expression: ts.Expression): string {
        return this.compileVector(expression, VEC2_SINK);
    }

    public compileVec4(expression: ts.Expression): string {
        return this.compileVector(expression, VEC4_SINK);
    }

    public compileColor3(expression: ts.Expression): string {
        return this.compileVector(expression, COLOR3_SINK);
    }

    public compileColor4(expression: ts.Expression): string {
        return this.compileVector(expression, COLOR4_SINK);
    }

    public compileBoolean(expression: ts.Expression): string {
        traceSourceNode(expression);
        const unwrapped = this.resolveStaticExpression(expression);
        if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) {
            return "true";
        }
        if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) {
            return "false";
        }
        if (ts.isConditionalExpression(unwrapped)) {
            const condition = this.compileCondition(unwrapped.condition);
            if (knownCondition(condition) !== undefined)
                return this.compileBoolean(
                    knownCondition(condition) === true
                        ? unwrapped.whenTrue
                        : unwrapped.whenFalse,
                );
        }
        if (
            ts.isPrefixUnaryExpression(unwrapped) &&
            unwrapped.operator === ts.SyntaxKind.ExclamationToken
        ) {
            return `!(${this.compileBoolean(unwrapped.operand)})`;
        }
        if (ts.isIdentifier(unwrapped)) {
            const value = this.lookup(unwrapped);
            if (value.kind === "node-particle-system") {
                // `set.systems[i]` is typed optional upstream, so the corpus
                // guards it. This compiler has already resolved the index:
                // the element access refuses a non-static one and the bake
                // refuses an index the graph built no system for, so by the
                // time generation succeeds the guard is settled.
                return "true";
            }
            // A boolean position reads its operand's JavaScript truthiness
            // (`!!count`): a handle a search produced is truthy when found,
            // and a boolean an unchecked element read produced is truthy
            // when present AND true -- the one truthiness rule's answers.
            const truthiness = this.truthinessCondition(value);
            if (truthiness !== undefined) return truthiness;
            this.fail(unwrapped, `Expected boolean, received ${value.kind}.`);
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            const value = this.resolveProperty(unwrapped);
            if (value?.staticBoolean !== undefined) {
                return value.staticBoolean ? "true" : "false";
            }
            if (value?.kind === "boolean") {
                return value.cpp;
            }
        }
        // A comparison is one lowerer's job, and this file already reaches
        // it for a conditional's own test: `compileCondition` folds the
        // static string, number and boolean arms alike, so asking it here
        // is what keeps an option position and an `if` reading the same
        // expression the same way.
        //
        // Only a SETTLED answer is taken. Callers here read the returned
        // text as a decision -- the line family selects a variant on its
        // knownCondition -- so handing one an unsettled comparison would
        // read as a silent `false` where the refusal below names it.
        if (ts.isBinaryExpression(unwrapped)) {
            const condition = this.compileCondition(unwrapped);
            if (knownCondition(condition) !== undefined) {
                return condition;
            }
        }
        this.fail(unwrapped, "Expected a boolean literal.");
    }

    public compileNumber(
        expression: ts.Expression,
        precision: "float" | "double",
    ): string {
        traceSourceNode(expression);
        let nonNullAssertion: boolean | undefined;
        const isAssertedNonNull = (): boolean =>
            (nonNullAssertion ??= hasNonNullAssertion(expression));
        const narrowNumeric = (
            value: Value,
            node: ts.Expression,
            assertedNonNull = false,
        ): Value => {
            // A non-null assertion is erased by JavaScript. Keep represented
            // absence until numeric coercion instead of asserting presence.
            if (
                value.dataType?.kind === "optional" &&
                value.dataType.inner.kind === "number" &&
                isAssertedNonNull()
            )
                return value;
            // A mutable tuple can hold a number where its declared fixed lane was
            // a string. TypeScript calls the guarded numeric branch never; native
            // storage still has the number member selected by the runtime guard.
            const expected =
                (this.checker.getTypeAtLocation(node).flags &
                    ts.TypeFlags.Never) !==
                0
                    ? { kind: "number" as const }
                    : undefined;
            // A slot holding a number generation knows is present: the
            // static `??` fold selects it on that same fact.
            return this.narrowOptional(
                value,
                node,
                assertedNonNull || value.staticNumber !== undefined,
                expected,
            );
        };
        const castOptionalNumber = (
            value: Value,
            uncheckedElement = false,
            node: ts.Expression = unwrapExpression(expression),
        ): string | undefined => {
            if (
                value.kind !== "data" ||
                value.dataType?.kind !== "optional" ||
                value.dataType.inner.kind !== "number" ||
                (!value.preserveUncheckedLookup &&
                    !uncheckedElement &&
                    !isAssertedNonNull())
            ) {
                return undefined;
            }
            this.onJsData();
            const compiled = this.numberFromOptional(value, node);
            return precision === "float"
                ? `static_cast<float>(${compiled})`
                : compiled;
        };
        const assertion = wrappersUnder(expression).find(isTypeAssertion);
        if (assertion) {
            // JavaScript erases the assertion: a value that may be absent
            // reads as ToNumber reads it, NaN for undefined and 0 for null.
            if (
                isNullable(this.checker.getTypeAtLocation(assertion.expression))
            ) {
                const value = this.resolveValue(assertion.expression);
                const optional = castOptionalNumber(value, true);
                if (optional !== undefined) return optional;
                if (!isNumericValue(value))
                    this.fail(
                        assertion,
                        `Expected number, received ${value.kind}.`,
                    );
                return this.castNumber(value, precision);
            }
            // A number or a parsed document, which the numeric sink coerces,
            // or an optional number slot behind a type the checker cannot
            // see through (`unknown`), which reads as ToNumber reads it too.
            // Any other value is the operand's to read below: what reading
            // it here emitted is rolled back, or the operand would run twice.
            const asserted = this.keptEmission(() => {
                const value = this.resolveValue(assertion);
                return isNumericValue(value)
                    ? this.castNumber(value, precision)
                    : castOptionalNumber(value, true);
            });
            if (asserted !== undefined) return asserted;
        }
        const awaited = unwrapExpression(expression);
        if (ts.isAwaitExpression(awaited)) {
            const value = narrowNumeric(this.resolveValue(awaited), awaited);
            if (
                value.kind !== "number" &&
                !(value.kind === "data" && value.dataType?.kind === "number")
            )
                this.fail(awaited, `Expected number, received ${value.kind}.`);
            return this.castNumber(value, precision);
        }
        const unwrapped = this.resolveStaticExpression(expression);
        const browserValue = this.isBrowserOnlyExpression(unwrapped)
            ? this.evaluateBrowserValue(unwrapped)
            : undefined;
        if (browserValue?.kind === "number") {
            const type = precision === "float" ? "float" : "double";
            if (Number.isNaN(browserValue.value)) {
                return `std::numeric_limits<${type}>::quiet_NaN()`;
            }
            if (browserValue.value === Infinity) {
                return `std::numeric_limits<${type}>::infinity()`;
            }
            if (browserValue.value === -Infinity) {
                return `-std::numeric_limits<${type}>::infinity()`;
            }
            return precision === "float"
                ? cppFloatLiteral(browserValue.value)
                : cppDoubleLiteral(browserValue.value);
        }
        if (ts.isNumericLiteral(unwrapped)) {
            const value = Number(unwrapped.text);
            if (!Number.isFinite(value)) {
                this.fail(
                    unwrapped,
                    `Invalid numeric literal '${unwrapped.text}'.`,
                );
            }
            return precision === "float"
                ? cppFloatLiteral(value)
                : cppDoubleLiteral(value);
        }
        const numericGlobal = this.libraryGlobal(unwrapped);
        if (numericGlobal === "Infinity" || numericGlobal === "NaN") {
            const type = precision === "float" ? "float" : "double";
            return numericGlobal === "Infinity"
                ? `std::numeric_limits<${type}>::infinity()`
                : `std::numeric_limits<${type}>::quiet_NaN()`;
        }
        if (
            numericGlobal &&
            valueKindOf(this.checker.getTypeAtLocation(unwrapped)) === "number"
        )
            return this.castNumber(this.resolveValue(unwrapped), precision);
        if (ts.isPostfixUnaryExpression(unwrapped)) {
            const value = this.resolveValue(unwrapped);
            if (value.kind === "number") {
                return this.castNumber(value, precision);
            }
            this.fail(
                unwrapped,
                `Postfix numeric expression produced ${value.kind}.`,
            );
        }
        if (ts.isPrefixUnaryExpression(unwrapped)) {
            if (isUpdateExpression(unwrapped)) {
                const value = this.resolveValue(unwrapped);
                if (value.kind === "number") {
                    return this.castNumber(value, precision);
                }
                this.fail(
                    unwrapped,
                    `Prefix numeric expression produced ${value.kind}.`,
                );
            }
            if (unwrapped.operator === ts.SyntaxKind.TildeToken) {
                const compiled = jsBitwiseNotCall(
                    this.compileNumber(unwrapped.operand, "double"),
                );
                this.onJsData();
                return precision === "float"
                    ? `static_cast<float>(${compiled})`
                    : compiled;
            }
            if (
                unwrapped.operator !== ts.SyntaxKind.MinusToken &&
                unwrapped.operator !== ts.SyntaxKind.PlusToken
            ) {
                this.fail(
                    unwrapped,
                    "Only unary plus and minus are supported in numeric expressions.",
                );
            }
            const operator =
                unwrapped.operator === ts.SyntaxKind.MinusToken ? "-" : "+";
            const operand = this.resolveValue(unwrapped.operand);
            if (isStringValue(operand)) {
                this.onJsData();
                const converted = `bbl::js::number_from_string(${operand.cpp})`;
                return `(${operator}${precision === "float" ? `static_cast<float>(${converted})` : converted})`;
            }
            // An optional number's absence reads NaN for undefined, 0 for null.
            if (
                operand.kind === "data" &&
                operand.dataType?.kind === "optional" &&
                operand.dataType.inner.kind === "number"
            ) {
                this.onJsData();
                const converted = this.numberFromOptional(
                    operand,
                    unwrapExpression(unwrapped.operand),
                );
                return `(${operator}${precision === "float" ? `static_cast<float>(${converted})` : converted})`;
            }
            // Unary plus and minus apply ToNumber, which `castNumber` is for
            // typed numeric data and dynamic JSON alike; an unchecked lookup
            // that misses reads NaN.
            const unchecked = castOptionalNumber(
                operand,
                false,
                unwrapped.operand,
            );
            if (unchecked === undefined && !isNumericValue(operand))
                this.fail(
                    unwrapped.operand,
                    `Unary numeric input requires a number or string, received ${operand.kind}.`,
                );
            const cast = unchecked ?? this.castNumber(operand, precision);
            // `-` before a negative spelling must not read as a decrement.
            return `(${operator}${cast.startsWith(operator) ? " " : ""}${cast})`;
        }
        if (ts.isBinaryExpression(unwrapped)) {
            if (isAssignmentExpression(unwrapped)) {
                const value = this.resolveValue(unwrapped);
                if (isNumericValue(value)) {
                    return this.castNumber(value, precision);
                }
                this.fail(
                    unwrapped,
                    `Numeric assignment expression produced ${value.kind}.`,
                );
            }
            if (
                unwrapped.operatorToken.kind ===
                ts.SyntaxKind.QuestionQuestionToken
            ) {
                // The general `??` in a numeric position, through the one
                // dispatch every value position owns — the
                // delegate-and-kind-check shape `resolveCall` uses below.
                // The static record fold already ran inside
                // `resolveStaticExpression` above, so this resolves the
                // run-time arms; a rung added to the value dispatch
                // reaches numeric positions without a second copy here.
                const value = this.resolveValue(unwrapped);
                if (isNumericValue(value)) {
                    return this.castNumber(value, precision);
                }
                this.fail(
                    unwrapped.operatorToken,
                    "'??' in a numeric position must select a number, " +
                        `received ${value.kind}.`,
                );
            }
            if (
                unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
                isNullable(this.checker.getTypeAtLocation(unwrapped.left))
            ) {
                // `maybe || fallback`: absent falls through too, through the
                // value dispatch that tests the left's presence.
                const value = this.resolveValue(unwrapped);
                if (isNumericValue(value))
                    return this.castNumber(value, precision);
                this.fail(
                    unwrapped.operatorToken,
                    `'||' in a numeric position must select a number, received ${value.kind}.`,
                );
            }
            const logical = unwrapped.operatorToken.kind;
            if (
                logical === ts.SyntaxKind.BarBarToken ||
                logical === ts.SyntaxKind.AmpersandAmpersandToken
            ) {
                // Numeric `a || b` and `a && b`: 0 and NaN are falsy, and
                // JavaScript evaluates the right operand only when the left
                // is falsy (`||`) or truthy (`&&`). An element past the end
                // is undefined, so the left reads guarded.
                const or = logical === ts.SyntaxKind.BarBarToken;
                const leftNode = this.unwrap(unwrapped.left);
                const tested = ts.isElementAccessExpression(leftNode)
                    ? this.testedElement(leftNode)
                    : undefined;
                const left =
                    tested && isNumericValue(tested)
                        ? this.castNumber(tested, "double")
                        : this.compileNumber(unwrapped.left, "double");
                const right = this.arms.compileArm(() =>
                    this.compileNumber(unwrapped.right, "double"),
                );
                const compiled =
                    or &&
                    right.lines.length === 0 &&
                    !expressionHasEffects(unwrapped.right)
                        ? `bbl::js::or_number(${left}, ${right.value})`
                        : this.arms.armExpression(
                              unwrapped.right,
                              [
                                  `const double left = ${left};`,
                                  `if (${or ? "" : "!"}bbl::js::number_truthy(left)) return left;`,
                                  ...right.lines,
                              ],
                              right.value,
                              { kind: "number" },
                          );
                this.onJsData();
                return precision === "float"
                    ? `static_cast<float>(${compiled})`
                    : compiled;
            }
            if (unwrapped.operatorToken.kind === ts.SyntaxKind.PercentToken) {
                const [left, right] = this.numericOperands(unwrapped);
                const compiled = pinnedRemainderCall(left, right);
                return precision === "float"
                    ? `static_cast<float>(${compiled})`
                    : compiled;
            }
            if (
                unwrapped.operatorToken.kind ===
                ts.SyntaxKind.AsteriskAsteriskToken
            ) {
                const [left, right] = this.numericOperands(unwrapped);
                const power = exponentiationCall(
                    left,
                    right,
                    this.staticNumberValue(unwrapped.right),
                );
                if (power.jsData) this.onJsData();
                return precision === "float"
                    ? `static_cast<float>(${power.cpp})`
                    : power.cpp;
            }
            if (JS_BITWISE_FUNCTIONS.has(unwrapped.operatorToken.kind)) {
                const [left, right] = this.numericOperands(unwrapped);
                const compiled = jsBitwiseCall(
                    unwrapped.operatorToken.kind,
                    left,
                    right,
                )!;
                this.onJsData();
                return precision === "float"
                    ? `static_cast<float>(${compiled})`
                    : compiled;
            }
            const operator = PINNED_ARITHMETIC_OPERATORS.get(
                unwrapped.operatorToken.kind,
            );
            if (!operator) {
                this.fail(
                    unwrapped.operatorToken,
                    "Unsupported operator in numeric expression.",
                );
            }
            const [left, right] = this.numericOperands(unwrapped);
            const compiled = `(${left} ${operator} ${right})`;
            return precision === "float"
                ? `static_cast<float>(${compiled})`
                : compiled;
        }
        // A `Math` constant is its double; a float sink takes the
        // single-precision spelling where the runtime has one.
        const numericConstant = numberConstant(unwrapped, this.libraryGlobal);
        if (numericConstant !== undefined) {
            const cpp = numberConstantValue(numericConstant).cpp;
            return precision === "float" ? `static_cast<float>(${cpp})` : cpp;
        }
        const constant = mathConstantAccess(
            unwrapped,
            this.libraryGlobal,
            this.member,
        );
        if (constant) {
            return precision === "float"
                ? (constant.floatCpp ?? cppFloatLiteral(constant.value))
                : cppDoubleLiteral(constant.value);
        }
        const mathCall = mathMemberCall(
            unwrapped,
            this.libraryGlobal,
            this.member,
        );
        const sqrt =
            mathCall?.name === "sqrt" ? MATH_MEMBERS.get("sqrt") : undefined;
        if (mathCall && sqrt && mathCall.call.arguments.length === 1) {
            const compiled = sqrt.cpp([
                this.compileNumber(argumentAt(mathCall.call, 0), "double"),
            ]);
            return precision === "float"
                ? `static_cast<float>(${compiled})`
                : compiled;
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            const resolved = this.resolveProperty(unwrapped);
            const value = resolved
                ? narrowNumeric(resolved, unwrapped)
                : undefined;
            const optionalNumber = value
                ? castOptionalNumber(value)
                : undefined;
            if (optionalNumber !== undefined) {
                return optionalNumber;
            }
            if (value && isNumericValue(value)) {
                return this.castNumber(value, precision);
            }
        }
        if (ts.isElementAccessExpression(unwrapped)) {
            const resolved = this.resolveElement(unwrapped);
            const value = resolved
                ? narrowNumeric(resolved, unwrapped)
                : undefined;
            const optionalNumber = value
                ? castOptionalNumber(value, true)
                : undefined;
            if (optionalNumber !== undefined) {
                return optionalNumber;
            }
            if (value && isNumericValue(value)) {
                return this.castNumber(value, precision);
            }
        }
        if (ts.isCallExpression(unwrapped)) {
            const resolved = this.resolveCall(unwrapped);
            const value = narrowNumeric(
                resolved,
                expression,
                isAssertedNonNull(),
            );
            const optionalNumber = castOptionalNumber(value);
            if (optionalNumber !== undefined) {
                return optionalNumber;
            }
            if (!isNumericValue(value)) {
                this.fail(
                    unwrapped,
                    `Expected number, received ${value.kind}.`,
                );
            }
            if (isJsonValue(value)) {
                return this.castNumber(value, precision);
            }
            return precision === "float"
                ? `static_cast<float>(${value.cpp})`
                : value.cpp;
        }
        if (ts.isConditionalExpression(unwrapped)) {
            return this.castNumber(this.resolveValue(unwrapped), precision);
        }
        // A function's number receiver (`f.call(2)`, `f.bind(2)`).
        if (unwrapped.kind === ts.SyntaxKind.ThisKeyword) {
            const value = this.resolveValue(unwrapped);
            if (isNumericValue(value)) return this.castNumber(value, precision);
        }
        if (ts.isIdentifier(unwrapped)) {
            const value = this.lookup(unwrapped);
            // A nullable number the source has already guarded reads as
            // the number it was narrowed to -- the unwrap, not a refusal.
            // An UNguarded read narrows to nothing and still fails by
            // name below rather than dereferencing an empty optional.
            const narrowed = narrowNumeric(value, unwrapped);
            const optionalNumber = castOptionalNumber(narrowed);
            if (optionalNumber !== undefined) {
                return optionalNumber;
            }
            if (narrowed !== value && narrowed.dataType?.kind === "number") {
                return this.castNumber(narrowed, precision);
            }
            if (!isNumericValue(value)) {
                this.fail(
                    unwrapped,
                    `Expected number, received ${value.kind}.`,
                );
            }
            if (isJsonValue(value)) {
                return this.castNumber(value, precision);
            }
            return precision === "float"
                ? `static_cast<float>(${value.cpp})`
                : value.cpp;
        }
        this.fail(
            unwrapped,
            `Expected a compileable number, received '${unwrapped.getText()}'.`,
        );
    }

    /**
     * Data-model numbers are native doubles; float contexts insert an
     * explicit cast. Legacy engine-record numbers keep their own float
     * expressions untouched.
     */
    public castNumber(value: Value, precision: "float" | "double"): string {
        if (
            value.dataType?.kind === "optional" &&
            value.dataType.inner.kind === "number" &&
            value.preserveUncheckedLookup
        ) {
            this.onJsData();
            const compiled = `bbl::js::number_from_optional(${value.cpp})`;
            return precision === "float"
                ? `static_cast<float>(${compiled})`
                : compiled;
        }
        if (isJsonValue(value)) {
            // `Number(document)` at the sink, which is where JavaScript
            // coerces one: an absent property is NaN, exactly as reading
            // `undefined` into arithmetic is.
            const compiled = `${value.cpp}.to_number()`;
            return precision === "float"
                ? `static_cast<float>(${compiled})`
                : compiled;
        }
        // A static lane re-formats from its own value at the sink's
        // width. Its stored cpp was formatted for whichever sink
        // materialized it -- an array literal's lanes compile at the
        // default float width -- so handing that text to a double sink
        // rounds a step early, which at large-world coordinates is half
        // a unit and moves a silhouette. The static number IS the pin's
        // JavaScript double, so writing it out is the same value the pin
        // holds, and a float sink then gets the one rounding the pinned
        // `Float32Array` store performs.
        // A materialized binding reads through its native variable, as the
        // identifier arm of `compileNumber` already does: folding its
        // static value here would leave the emitted local unread, which the
        // warning-as-error native build refuses.
        if (
            value.staticNumber !== undefined &&
            !value.parameterBinding &&
            !value.nativeBinding
        ) {
            if (!Number.isFinite(value.staticNumber)) {
                const cpp = numberConstantValue(value.staticNumber).cpp;
                return precision === "float"
                    ? `static_cast<float>(${cpp})`
                    : cpp;
            }
            return precision === "float"
                ? cppFloatLiteral(value.staticNumber)
                : cppDoubleLiteral(value.staticNumber);
        }
        // Every runtime number is a JS double and narrows exactly at the
        // float sink, the way that same store rounds it.
        return precision === "float"
            ? `static_cast<float>(${value.cpp})`
            : value.cpp;
    }

    /**
     * A comparison produces a boolean, not a number. `||` stays out: the
     * numeric fall-through form above owns it, and no reached source writes
     * a logical `||` where a value is expected.
     */
    public isComparisonExpression(expression: ts.Expression): boolean {
        const unwrapped = this.unwrap(expression);
        return (
            ts.isBinaryExpression(unwrapped) &&
            conditionComparison(this.checker, unwrapped) !== undefined
        );
    }

    public isNumberExpression(expression: ts.Expression): boolean {
        const unwrapped = this.unwrap(expression);
        if (
            this.isComparisonExpression(unwrapped) ||
            (ts.isBinaryExpression(unwrapped) &&
                unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken)
        ) {
            return false;
        }
        const mathCall = mathMemberCall(
            unwrapped,
            this.libraryGlobal,
            this.member,
        );
        return (
            ts.isNumericLiteral(unwrapped) ||
            ["Infinity", "NaN"].includes(this.libraryGlobal(unwrapped) ?? "") ||
            (ts.isPrefixUnaryExpression(unwrapped) &&
                (unwrapped.operator === ts.SyntaxKind.PlusToken ||
                    unwrapped.operator === ts.SyntaxKind.MinusToken ||
                    unwrapped.operator === ts.SyntaxKind.TildeToken ||
                    unwrapped.operator === ts.SyntaxKind.PlusPlusToken ||
                    unwrapped.operator === ts.SyntaxKind.MinusMinusToken)) ||
            (ts.isBinaryExpression(unwrapped) &&
                [
                    ts.SyntaxKind.PlusToken,
                    ts.SyntaxKind.MinusToken,
                    ts.SyntaxKind.AsteriskToken,
                    ts.SyntaxKind.AsteriskAsteriskToken,
                    ts.SyntaxKind.SlashToken,
                    ts.SyntaxKind.PercentToken,
                    ts.SyntaxKind.AmpersandToken,
                    ts.SyntaxKind.BarToken,
                    ts.SyntaxKind.CaretToken,
                    ts.SyntaxKind.LessThanLessThanToken,
                    ts.SyntaxKind.GreaterThanGreaterThanToken,
                    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
                    // Reached value-position `a || b` is the JavaScript
                    // numeric fallback form compiled by compileNumber.
                    ts.SyntaxKind.BarBarToken,
                ].includes(unwrapped.operatorToken.kind) &&
                !this.isBooleanExpression(unwrapped) &&
                (unwrapped.operatorToken.kind !== ts.SyntaxKind.BarBarToken ||
                    !this.yieldsNonNumber(unwrapped))) ||
            mathConstantAccess(unwrapped, this.libraryGlobal, this.member) !==
                undefined ||
            (mathCall?.name === "sqrt" && mathCall.call.arguments.length === 1)
        );
    }

    /**
     * Whether a value-position `a || b` can yield something other than a
     * number: an operand the checker types as a string, bigint, object or
     * symbol is the value the expression yields when it is truthy.
     */
    private yieldsNonNumber(expression: ts.BinaryExpression): boolean {
        const type = this.checker.getTypeAtLocation(expression);
        return (
            !isAnyTyped(type) &&
            !holdsOnly(type, [
                "number",
                "boolean",
                "null",
                "undefined",
                "void",
                "unknown",
            ])
        );
    }

    public isBooleanExpression(expression: ts.Expression): boolean {
        const unwrapped = this.unwrap(expression);
        const type = this.checker.getTypeAtLocation(unwrapped);
        const booleanType = (candidate: ts.Type): boolean =>
            (candidate.flags &
                (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !==
                0 ||
            ((candidate.flags & ts.TypeFlags.Union) !== 0 &&
                (candidate as ts.UnionType).types.every(booleanType));
        if (booleanType(type)) {
            return true;
        }
        if (this.isComparisonExpression(unwrapped)) {
            return true;
        }
        if (ts.isIdentifier(unwrapped)) {
            return this.lookupOptional(unwrapped)?.kind === "boolean";
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            return this.resolveProperty(unwrapped)?.kind === "boolean";
        }
        return (
            unwrapped.kind === ts.SyntaxKind.TrueKeyword ||
            unwrapped.kind === ts.SyntaxKind.FalseKeyword ||
            (ts.isPrefixUnaryExpression(unwrapped) &&
                unwrapped.operator === ts.SyntaxKind.ExclamationToken) ||
            (ts.isBinaryExpression(unwrapped) &&
                (unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandAmpersandToken ||
                    unwrapped.operatorToken.kind ===
                        ts.SyntaxKind.BarBarToken) &&
                this.isBooleanExpression(unwrapped.left) &&
                this.isBooleanExpression(unwrapped.right))
        );
    }

    public expectStaticArrayLiteral(
        expression: ts.Expression,
    ): ts.ArrayLiteralExpression {
        const resolved = this.staticArrayExpression(expression);
        if (!ts.isArrayLiteralExpression(resolved)) {
            this.fail(resolved, "Expected a static array literal.");
        }
        return resolved;
    }

    /** The array literal `expectStaticArrayLiteral` reads, or undefined. */
    public staticArrayLiteral(
        expression: ts.Expression,
    ): ts.ArrayLiteralExpression | undefined {
        const resolved = this.staticArrayExpression(expression);
        return ts.isArrayLiteralExpression(resolved) ? resolved : undefined;
    }

    /** The expression a static list reads, through selections generation settles. */
    public staticArrayExpression(expression: ts.Expression): ts.Expression {
        // Same selection the array probe makes, through the same helper:
        // a list a scene chooses with a generation-known condition is
        // still a static list. Scene 140 writes `sg ? [sg] : undefined`
        // for its shadow lights, behind a query flag that folds. A live
        // condition selects nothing and falls to this position's own
        // refusal, which names an array rather than a condition.
        return (
            selectedStaticExpression(
                {
                    // The two members the fold reads, handed over
                    // explicitly because this evaluator keeps its
                    // condition compiler private.
                    conditions: {
                        compileCondition: (node) => this.compileCondition(node),
                    },
                    probeEmission: this.probeEmission,
                    resolveStaticExpression: (node) =>
                        this.resolveStaticLiteral(node),
                },
                expression,
            ) ?? this.resolveStaticLiteral(expression)
        );
    }

    public compileStringLiteral(expression: ts.Expression): string {
        const unwrapped = this.resolveStaticExpression(expression);
        const named = this.unwrap(expression);
        if (unwrapped === named || !ts.isIdentifier(named))
            return this.foldStringLiteral(unwrapped);
        // A module constant whose initializer this fold cannot read runs at
        // generation, once, as `staticText` reads it.
        try {
            return this.foldStringLiteral(unwrapped);
        } catch (error) {
            if (!(error instanceof CompileError)) throw error;
            let text: string | undefined;
            try {
                text = this.generationText(named);
            } catch (declined) {
                if (!(declined instanceof CompileError)) throw declined;
            }
            if (text === undefined) throw error;
            return text;
        }
    }

    private foldStringLiteral(unwrapped: ts.Expression): string {
        if (ts.isStringLiteralLike(unwrapped)) {
            return unwrapped.text;
        }
        if (ts.isIdentifier(unwrapped)) {
            const value = this.lookup(unwrapped);
            if (value.lexicalStaticString !== undefined) {
                return this.resolveValue(unwrapped).staticString!;
            }
            if (value.staticString !== undefined && !value.parameterBinding) {
                return value.staticString;
            }
            const folded = value.parameterBinding
                ? this.inlinedArgumentText(unwrapped)
                : this.generationText(unwrapped);
            if (folded !== undefined) return folded;
            this.fail(
                unwrapped,
                `Expected a string literal; '${unwrapped.text}' is bound as ${value.kind} without a static string.`,
                "static-value-required",
            );
        }
        if (ts.isPropertyAccessExpression(unwrapped)) {
            const value = this.resolveProperty(unwrapped);
            if (value?.staticString !== undefined && !value.parameterBinding) {
                return value.staticString;
            }
        }
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
        ) {
            // A string `+` joins its operands' texts; a numeric `+` -- one
            // operand of it, or the whole -- is its sum's text.
            const operands = stringPlusOperands(
                this.checker,
                unwrapped,
                (expression) => this.unwrap(expression),
            );
            return operands
                ? operands
                      .map((operand) =>
                          valueKindOf(
                              this.checker.getTypeAtLocation(operand),
                          ) === "string"
                              ? this.compileStringLiteral(operand)
                              : this.staticText(operand),
                      )
                      .join("")
                : this.staticText(unwrapped);
        }
        if (ts.isTemplateExpression(unwrapped)) {
            let result = unwrapped.head.text;
            for (const span of unwrapped.templateSpans) {
                const value = this.staticText(span.expression);
                result += value;
                result += span.literal.text;
            }
            return result;
        }
        const join = ts.isCallExpression(unwrapped)
            ? this.member(unwrapped.expression)
            : undefined;
        if (
            ts.isCallExpression(unwrapped) &&
            join?.name === "join" &&
            unwrapped.arguments.length <= 1
        ) {
            const owner = this.resolveStaticExpression(join.expression);
            if (ts.isArrayLiteralExpression(owner)) {
                const separator = unwrapped.arguments[0]
                    ? this.compileStringLiteral(unwrapped.arguments[0])
                    : ",";
                return owner.elements
                    .map((element) => {
                        if (ts.isOmittedExpression(element)) return "";
                        if (ts.isSpreadElement(element)) {
                            this.fail(
                                element,
                                "A static string array join does not support spread elements.",
                            );
                        }
                        return this.compileStringLiteral(element);
                    })
                    .join(separator);
            }
        }
        const folded = this.generationText(unwrapped);
        if (folded !== undefined) return folded;
        if (ts.isConditionalExpression(unwrapped)) {
            // A conditional pure conditions settle is the arm it selects;
            // a condition with effects runs where the text is built.
            const arm = this.selectedArm(unwrapped);
            if (arm) return this.compileStringLiteral(arm);
        }
        this.fail(
            unwrapped,
            "Expected a string literal.",
            "static-value-required",
        );
    }

    /**
     * `options.x ?? fallback` over a static record, an inlined parameter
     * whose call site settled its presence, or undefined.
     *
     * Babylon Lite reads its option records this way throughout, and a
     * record literal settles the question at compile time: the property
     * is either written in the literal, in which case the left operand is
     * the value and the fallback is dead, or it is absent, in which case
     * the property is `undefined` and the fallback is the value. Neither
     * arm needs a native null, and resolving to the winning *expression*
     * rather than to a value keeps its precision for whichever consumer
     * asked. A `??` over anything else returns undefined: the value path
     * lowers it over the data model instead, and a genuinely static
     * position that then needs a compile-time answer fails as that
     * position, naming what it needed.
     */
    public tryResolveNullish(
        expression: ts.BinaryExpression,
        allowMaterializedOptional = false,
    ): ts.Expression | undefined {
        const left = this.unwrap(expression.left);
        // A value only the browser holds (a URL parameter's parse) that
        // erasure evaluates to null or undefined.
        const browserAbsent = (): boolean => {
            if (!this.isBrowserOnlyExpression(left)) return false;
            const kind = this.evaluateBrowserValue(left)?.kind;
            return kind === "null" || kind === "undefined";
        };
        if (ts.isIdentifier(left)) {
            const value = this.lookupOptional(left);
            if (!value) {
                return undefined;
            }
            if (
                value.kind === "json-null" ||
                (value.kind === "browser" && browserAbsent())
            ) {
                return expression.right;
            }
            if (isJsonValue(value) || presenceCpp(value) !== undefined) {
                return undefined;
            }
            // A stored callback or shared object spells its absence inside
            // the value (an empty callback, a null reference): the operator
            // tests it where it runs.
            if (
                value.kind === "data" &&
                isNullable(this.checker.getTypeAtLocation(left))
            )
                return undefined;
            return expression.left;
        }
        if (ts.isPropertyAccessExpression(left)) {
            // A global member no host installs reads undefined.
            if (browserAbsent()) return expression.right;
            // Records are identifier-bound, so only those owners and the
            // compile-time records their member chains reach are probed:
            // the probe is a full value compile with emit authority, and an
            // owner shape whose compilation emits statements (a call's
            // arguments) must not emit them here first and again on the
            // value path.
            const path: string[] = [];
            let ownerNode = this.unwrap(left.expression);
            while (
                ts.isPropertyAccessExpression(ownerNode) &&
                !ownerNode.questionDotToken
            ) {
                path.unshift(ownerNode.name.text);
                ownerNode = this.unwrap(ownerNode.expression);
            }
            if (
                !ts.isIdentifier(ownerNode) &&
                ownerNode.kind !== ts.SyntaxKind.ThisKeyword
            ) {
                return undefined;
            }
            let owner: Value | undefined =
                path.length === 0
                    ? this.resolveValue(left.expression)
                    : ts.isIdentifier(ownerNode)
                      ? this.lookupOptional(ownerNode)
                      : undefined;
            for (const key of path)
                owner =
                    owner?.kind === "record"
                        ? owner.recordProperties?.[key]
                        : undefined;
            if (!owner || (path.length > 0 && owner.kind !== "record"))
                return undefined;
            // Initializer metadata does not settle the current contents of a
            // materialized field unless whole-program observation proved that
            // field is never written.
            if (owner.kind === "data") {
                if (
                    owner.recordProperties === undefined &&
                    owner.recordOwnKeys === undefined
                ) {
                    return undefined;
                }
                const resolvedField = this.resolveProperty(left);
                if (knownAbsent(resolvedField)) {
                    return expression.right;
                }
                if (
                    resolvedField &&
                    (allowMaterializedOptional ||
                        resolvedField.dataType?.kind !== "optional") &&
                    (resolvedField.staticString !== undefined ||
                        resolvedField.staticNumber !== undefined ||
                        resolvedField.staticBoolean !== undefined ||
                        resolvedField.staticElements !== undefined ||
                        resolvedField.tupleElements !== undefined)
                ) {
                    return expression.left;
                }
                return undefined;
            }
            const name = left.name.text;
            const property = owner.recordProperties?.[name];
            if (property) {
                if (property.kind === "json-null") {
                    return expression.right;
                }
                if (
                    isJsonValue(property) ||
                    presenceCpp(property) !== undefined
                ) {
                    return undefined;
                }
                return expression.left;
            }
            if (owner.recordGetters?.[name] || owner.recordMethods?.[name]) {
                return expression.left;
            }
            if (owner.kind === "record") {
                return expression.right;
            }
        }
        return undefined;
    }

    /**
     * The literal a `const` binding was declared with, when that is all it
     * is.
     *
     * The pre-pass collects module-scope declarations; a bag or list a
     * function names before passing it -- `const agentParams = {...}`
     * inside `main()` -- is the same spelling one scope down, and refusing
     * it refuses a spelling rather than a feature. Read off the SYMBOL's
     * own declaration rather than a second pre-pass, because the checker
     * can hand back distinct symbol instances for a declaration name and a
     * use of it, and a map keyed by identity then misses.
     *
     * Ordinary resolution is deliberately narrow:
     *   - `const` only, so no later assignment reseated the binding.
     *   - an object literal only. Resolution hands the INITIALIZER to the
     *     use site, so a `const n = expensive()` would move the call and
     *     two use sites would run it twice; a literal has no such body.
     *   - and only one nothing writes through; see `isWrittenThrough`.
     * A generation-only reader may supply a proof for other initializers.
     * Ordinary value lowering must not move calls to their use sites or
     * restore a module initializer superseded by materialized storage.
     */
    private constLiteralInitializer(
        symbol: ts.Symbol,
        proof?: InitializerProof,
    ): ts.Expression | undefined {
        const declarations = symbol.declarations ?? [];
        if (declarations.length !== 1) {
            return undefined;
        }
        const declaration = declarations[0]!;
        if (
            !isConstDeclaration(declaration) ||
            (proof?.scope !== "all" &&
                ts.isSourceFile(declaration.parent.parent.parent))
        )
            return undefined;
        const readOnly = proof
            ? proof.readOnly(declaration)
            : ts.isObjectLiteralExpression(declaration.initializer) &&
              !this.isWrittenThrough(declaration);
        return readOnly ? declaration.initializer : undefined;
    }

    /**
     * Whether anything writes through the binding or a name holding its
     * object or a member of it (`aliasedMutationScan`).
     *
     * `const` freezes the BINDING, not the object: `const p = {n: 1}`
     * followed by `p.n = 2`, `p.n++`, `delete p.n` or `reset(p)` all leave
     * the initializer stale, and answering it would hand back the declared
     * contents rather than the current ones.
     *
     * The compiler's own `inferredObjectIsMutated` looks like the right
     * thing to call and is NOT: it answers "is this object's identity
     * observable", so it counts storing anything reachable from the name
     * into a container -- `scaling.set(params.radius * 2, ...)` marks
     * `params` mutated, because `set` is a storing method and the alias
     * test scans the whole argument subtree. That is correct for reference
     * storage and wrong for this question.
     *
     * The call arm below is the load-bearing one: this compiler inlines
     * every reached function and binds an object parameter by reference,
     * so a bag handed to scene-local code can come back changed. A bag
     * handed to an INTRINSIC cannot -- those declare no body to inline --
     * which is what makes `addAgent(crowd, spawn, params)` still foldable.
     */
    public isWrittenThrough(declaration: ts.VariableDeclaration): boolean {
        let written = writtenLiteralBags.get(declaration);
        if (written === undefined)
            writtenLiteralBags.set(
                declaration,
                (written = this.scanWritesThrough(declaration)),
            );
        return written;
    }

    /**
     * Whether anything may write through `declaration`'s object before
     * `read`: a write that source order places earlier in the declaring
     * function, one in a loop of that function enclosing the read (a later
     * iteration reads after it), or one a function nested in it makes,
     * which may run before. A write the read precedes cannot change what it
     * reads.
     */
    public isWrittenThroughBefore(
        declaration: ts.VariableDeclaration,
        read: ts.Node,
    ): boolean {
        return this.scanWritesThrough(declaration, read);
    }

    private scanWritesThrough(
        declaration: ts.VariableDeclaration,
        before?: ts.Node,
    ): boolean {
        if (!ts.isIdentifier(declaration.name)) return true;
        const owner = ts.findAncestor(declaration, ts.isFunctionLike);
        // The outermost loop of the declaring function enclosing the read.
        let loop: ts.Node | undefined;
        for (
            let node = before?.parent;
            node && node !== owner;
            node = node.parent
        )
            if (ts.isIterationStatement(node, false)) loop = node;
        const within = (node: ts.Node, ancestor: ts.Node): boolean =>
            ts.findAncestor(node, (candidate) => candidate === ancestor) !==
            undefined;
        const reaches = (node: ts.Node): boolean =>
            before === undefined ||
            node.getStart() < before.getStart() ||
            (loop !== undefined && within(node, loop)) ||
            ts.findAncestor(node, ts.isFunctionLike) !== owner;
        // A scalar is copied wherever it goes: it holds no object to write.
        if (
            !typeCanCarryReference(
                this.checker.getTypeAtLocation(declaration.name),
            )
        )
            return false;
        // A member at any depth: `p.a.b = 1`, `[p.n] = v`, `p.list.push(x)`,
        // `f(p).n = 1` through a call that may return the object.
        const throughAlias = (
            expression: ts.Expression,
            scan: AliasedMutationScan,
        ): boolean => {
            const target = unwrapExpression(expression);
            return (
                isMemberAccess(target) &&
                referenceBases(target).some(
                    (base) =>
                        scan.namesAlias(base) ||
                        (ts.isCallExpression(base) &&
                            handed(base, scan).includes("returned")),
                )
            );
        };
        // The arguments of a program call that hold the object or one of its
        // objects (`holds`: a scalar member is copied in), with what the call
        // does to each (`callArgumentEffect`).
        const handed = (
            call: ts.CallExpression,
            scan: AliasedMutationScan,
        ): ReturnType<typeof callArgumentEffect>[] =>
            this.callReachesABody(call)
                ? call.arguments.flatMap((argument, index) =>
                      holds(argument, scan)
                          ? [callArgumentEffect(this.checker, call, index, [])]
                          : [],
                  )
                : [];
        // A name holding the object or a member of it: the binding, an
        // alias, a destructured or iterated leaf, a literal holding one, or
        // a call that may return one it is handed.
        const holds = (
            expression: ts.Expression,
            scan: AliasedMutationScan,
        ): boolean => {
            const unwrapped = unwrapExpression(expression);
            return (
                heldReferenceBases(this.checker, expression).some(
                    scan.namesAlias,
                ) ||
                (ts.isCallExpression(unwrapped) &&
                    handed(unwrapped, scan).includes("returned"))
            );
        };
        const holdsWritten = (
            argument: ts.Expression | undefined,
            scan: AliasedMutationScan,
        ): boolean => argument !== undefined && holds(argument, scan);
        return aliasedMutationScan(
            declaration.name,
            {
                valueSymbol: (identifier) =>
                    declaredSymbol(this.checker, identifier),
            },
            {
                aliasingInitializer: holds,
                aliasingMember: (source, _leaf, scan) => holds(source, scan),
                aliasingIteration: (source, _leaf, scan) => holds(source, scan),
                mutates: (node, scan) =>
                    reaches(node) &&
                    (writeSites(node).some(({ target }) =>
                        throughAlias(target, scan),
                    ) ||
                        // A call or construction keeping the object where the
                        // scan does not follow it (`keptArguments`), or a
                        // library call writing into it (`Object.assign`).
                        ((ts.isCallExpression(node) ||
                            ts.isNewExpression(node)) &&
                            keptArguments(this.checker, node).some((argument) =>
                                holds(argument, scan),
                            )) ||
                        (ts.isCallExpression(node) &&
                            holdsWritten(
                                libraryWrittenArgument(this.checker, node),
                                scan,
                            )) ||
                        (ts.isCallExpression(node) &&
                            (throughAlias(node.expression, scan) ||
                                handed(node, scan).includes("changed")))),
            },
        );
    }

    /**
     * Whether a call could run scene-local code over its arguments.
     *
     * An intrinsic resolves to a declaration in a `.d.ts`, which has no
     * body for the inliner to reach; anything declared in source does.
     */
    private callReachesABody(call: ts.CallExpression): boolean {
        const declaration = calledDeclaration(this.checker, call);
        return (
            declaration !== undefined &&
            !declaration.getSourceFile().isDeclarationFile
        );
    }

    public resolveStaticExpression(
        expression: ts.Expression,
        resolving: ReadonlySet<ts.Symbol> = new EmissionSet(),
        proof?: InitializerProof,
    ): ts.Expression {
        const unwrapped = this.unwrap(expression);
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ) {
            // A static record settles the `??` here; anything else stays
            // unresolved so the value path can lower it over the data
            // model. A position that genuinely needs a compile-time
            // number then fails as that position, naming what it needed.
            const resolved = this.tryResolveNullish(unwrapped, true);
            if (resolved) {
                return this.resolveStaticExpression(resolved, resolving, proof);
            }
            return unwrapped;
        }
        if (!ts.isIdentifier(unwrapped)) {
            return unwrapped;
        }
        const symbol = this.resolveSymbol(unwrapped);
        if (!symbol) {
            return unwrapped;
        }
        const initializer =
            (proof?.scope === "all"
                ? undefined
                : this.staticConstants.get(symbol)) ??
            this.constLiteralInitializer(symbol, proof);
        if (!initializer) {
            return unwrapped;
        }
        if (resolving.has(symbol)) {
            this.fail(
                unwrapped,
                `Circular static constant '${unwrapped.text}'.`,
            );
        }
        return this.resolveStaticExpression(
            initializer,
            new EmissionSet([...resolving, symbol]),
            proof,
        );
    }

    /**
     * `resolveStaticExpression` for a position that requires a literal: a
     * call it reaches resolves to the literal it returns, when it has one.
     */
    public resolveStaticLiteral(
        expression: ts.Expression,
        proof?: InitializerProof,
        resolving: ReadonlySet<ts.Symbol> = new EmissionSet(),
    ): ts.Expression {
        const resolved = this.resolveStaticExpression(
            expression,
            resolving,
            proof,
        );
        return (
            (ts.isCallExpression(resolved)
                ? this.returnedLiteral(resolved, resolving, proof)
                : undefined) ?? resolved
        );
    }

    /**
     * What a call of a local function generation cannot run returns, read
     * without running it: `values`, given the callee's parameter names,
     * evaluates its arguments once (undefined declines them), and the body
     * is read `within` a scope binding the callee's parameters to those
     * values. Its body is `return`s, `if`
     * statements whose pure conditions generation knows over those bindings
     * (a known-false one skipped, a known-true one entered), and `const`
     * declarations, whose initializers stand for their names (`aliases`). A
     * parameter the callee writes, a rest parameter, a default an argument
     * may leave in use, or a spread argument keeps the call unspelled.
     */
    public returnedExpression(
        call: ts.CallExpression,
        values: (
            callee: FunctionWithBody,
            names: readonly ts.Identifier[],
        ) => readonly Value[] | undefined,
    ): ReturnedExpression | undefined {
        if (call.questionDotToken) return undefined;
        const callee = calledFunction(this.checker, call);
        const body = callee?.body;
        const names =
            callee?.parameters
                .map(({ name }) => name)
                .filter(ts.isIdentifier) ?? [];
        if (
            !callee ||
            !body ||
            callee.getSourceFile().isDeclarationFile ||
            call.arguments.length !== callee.parameters.length ||
            names.length !== callee.parameters.length ||
            call.arguments.some(ts.isSpreadElement) ||
            !callee.parameters.every(
                (parameter, index) =>
                    !parameter.dotDotDotToken &&
                    (!parameter.initializer ||
                        !nullability(
                            this.checker.getTypeAtLocation(
                                call.arguments[index]!,
                            ),
                        ).undefined) &&
                    parameterIsReadOnly(this.checker, callee, names[index]!),
            )
        )
            return undefined;
        const bound = values(callee, names);
        if (!bound) return undefined;
        const within = this.bindParameters(callee, call, bound);
        if (!ts.isBlock(body))
            return { returned: body, within, aliases: new Map() };
        const aliases = new Map<ts.Symbol, ts.Expression>();
        // The expression the statements return, or "none" when they fall
        // through; undefined where generation cannot tell.
        const returned = (
            statements: readonly ts.Statement[],
        ): ts.Expression | "none" | undefined => {
            for (const statement of statements) {
                if (ts.isReturnStatement(statement))
                    return statement.expression;
                if (ts.isVariableStatement(statement)) {
                    if (variableKind(statement.declarationList) !== "const")
                        return undefined;
                    for (const declaration of statement.declarationList
                        .declarations) {
                        const symbol = ts.isIdentifier(declaration.name)
                            ? this.resolveSymbol(declaration.name)
                            : undefined;
                        if (!symbol || !declaration.initializer)
                            return undefined;
                        aliases.set(symbol, declaration.initializer);
                    }
                    continue;
                }
                if (
                    !ts.isIfStatement(statement) ||
                    !this.evaluationOrder.isPureExpression(statement.expression)
                )
                    return undefined;
                const known = within(
                    () => this.resolveValue(statement.expression).staticBoolean,
                );
                if (known === undefined) return undefined;
                const branch = known
                    ? statement.thenStatement
                    : statement.elseStatement;
                if (!branch) continue;
                const inner = returned(
                    ts.isBlock(branch) ? branch.statements : [branch],
                );
                if (inner !== "none") return inner;
            }
            return "none";
        };
        const found = returned(body.statements);
        return found === undefined || found === "none"
            ? undefined
            : { returned: found, within, aliases };
    }

    /**
     * The literal a call of a module-scope function returns
     * (`returnedExpression`), as syntax standing for the call: read-only
     * scalar arguments substitute their known values and the callee's own
     * `const` names their initializers; other entries retain their source
     * bindings and are evaluated by the consuming native lowering.
     *
     * The returned expression replaces the call at the use site, which is
     * exactly what the call evaluates: no remaining parameters or locals, and
     * module-scope free names resolve to the same bindings wherever the call
     * is. A body reading `this`, `arguments` or `new.target`, an async or
     * generator function, a recursive chain and a result that is not a
     * literal leave the call to the ordinary call path.
     */
    private returnedLiteral(
        call: ts.CallExpression,
        resolving: ReadonlySet<ts.Symbol>,
        proof?: InitializerProof,
    ): ts.Expression | undefined {
        const callee = this.unwrap(call.expression);
        const symbol = ts.isIdentifier(callee)
            ? this.resolveSymbol(callee)
            : undefined;
        if (!symbol || resolving.has(symbol)) return undefined;
        const substitutions = new Map<ts.Symbol, ts.Expression>();
        const site = this.returnedExpression(call, (declaration, names) => {
            if (
                functionKind(declaration) !== "plain" ||
                !isModuleScopeFunction(declaration)
            )
                return undefined;
            const values: Value[] = [];
            for (const [index, name] of names.entries()) {
                const argument = call.arguments[index]!;
                if (
                    this.evaluationOrder.writesStorage(argument) ||
                    this.evaluationOrder.hasModuleEffects(argument)
                )
                    return undefined;
                const value = this.resolveValue(argument);
                const scalar = value.parameterBinding
                    ? undefined
                    : (value.staticString ??
                      value.staticBoolean ??
                      value.staticNumber);
                const binding = this.resolveSymbol(name);
                if (
                    !binding ||
                    scalar === undefined ||
                    (typeof scalar === "number" && !Number.isFinite(scalar))
                )
                    return undefined;
                const file = ts.createSourceFile(
                    `${argument.getSourceFile().fileName}.scalar-literal.ts`,
                    `(${Object.is(scalar, -0) ? "-0" : JSON.stringify(scalar)});`,
                    ts.ScriptTarget.ESNext,
                    true,
                );
                const statement = file.statements[0];
                if (!statement || !ts.isExpressionStatement(statement))
                    return undefined;
                substitutions.set(binding, this.unwrap(statement.expression));
                values.push(value);
            }
            return values;
        });
        if (
            !site ||
            readsInvocationContext(site.returned) ||
            [...site.aliases.values()].some(readsInvocationContext)
        )
            return undefined;
        for (const [alias, initializer] of site.aliases)
            substitutions.set(alias, initializer);
        const transformed = ts.transform(site.returned, [
            (context) => {
                const visit: ts.Visitor = (node) => {
                    if (ts.isShorthandPropertyAssignment(node)) {
                        const binding = this.resolveSymbol(node.name);
                        const value = binding && substitutions.get(binding);
                        if (value) {
                            const property =
                                ts.factory.createPropertyAssignment(
                                    node.name,
                                    ts.visitNode(
                                        value,
                                        visit,
                                        ts.isExpression,
                                    )!,
                                );
                            ts.setOriginalNode(property, node);
                            writable(property).parent = node.parent;
                            return property;
                        }
                    }
                    if (ts.isIdentifier(node)) {
                        const binding = this.resolveSymbol(node);
                        const value = binding && substitutions.get(binding);
                        // A `const` initializer reads the parameters and
                        // earlier names it stands over.
                        if (value) return ts.visitNode(value, visit);
                    }
                    const updated = ts.visitEachChild(node, visit, context);
                    if (updated !== node)
                        writable(updated).parent = node.parent;
                    return updated;
                };
                return (root) => ts.visitNode(root, visit, ts.isExpression)!;
            },
        ]);
        const substituted = transformed.transformed[0]!;
        transformed.dispose();
        const resolved = this.resolveStaticLiteral(
            substituted,
            proof,
            new EmissionSet([...resolving, symbol]),
        );
        return isStaticLiteral(resolved) ? resolved : undefined;
    }

    private tupleElements(
        expression: ts.Expression,
        length: number,
        resolved?: Value,
    ): readonly Value[] | undefined {
        // An identifier binds, or resolves through a module-level
        // initializer; an element or property access reaches an entry of
        // a static table, which is how an indexed color table feeds a
        // Color3 sink. A non-tuple result leaves the caller's remaining
        // literal branches to run.
        const value =
            resolved ??
            (ts.isIdentifier(expression) ||
            ts.isElementAccessExpression(expression) ||
            ts.isPropertyAccessExpression(expression)
                ? this.resolveValue(expression)
                : undefined);
        if (value?.kind !== "tuple") {
            return undefined;
        }
        if (value.tupleElements?.length !== length) {
            this.fail(expression, `Expected a ${length}-element tuple.`);
        }
        return value.tupleElements;
    }

    /** Flatten a numeric tuple spread inside a fixed-size array literal. */
    private spreadTupleElements(
        expression: ts.Expression,
        length: number,
    ): Value[] | undefined {
        if (
            !ts.isArrayLiteralExpression(expression) ||
            !expression.elements.some(ts.isSpreadElement)
        ) {
            return undefined;
        }
        const values: Value[] = [];
        for (const element of expression.elements) {
            if (!ts.isSpreadElement(element)) {
                values.push(this.resolveValue(element));
                continue;
            }
            const spread = this.resolveValue(element.expression);
            if (spread.kind === "tuple" && spread.tupleElements) {
                values.push(...spread.tupleElements);
                continue;
            }
            if (spread.kind === "data" && spread.dataType?.kind === "tuple") {
                for (let index = 0; index < spread.dataType.arity; ++index) {
                    values.push({
                        kind: "number",
                        cpp: `${spread.cpp}[${index}]`,
                        dataType: { kind: "number" },
                    });
                }
                continue;
            }
            this.fail(
                element,
                "A fixed-size vector spread must contain a numeric tuple.",
            );
        }
        if (values.length !== length) {
            this.fail(
                expression,
                `Expected a ${length}-element tuple after spread expansion.`,
            );
        }
        return values;
    }

    private vectorValue(
        expression: ts.Expression,
        unwrapped: ts.Expression,
    ): Value | undefined {
        if (
            !ts.isCallExpression(unwrapped) &&
            !ts.isConditionalExpression(unwrapped) &&
            !ts.isIdentifier(unwrapped) &&
            !ts.isElementAccessExpression(unwrapped) &&
            !ts.isPropertyAccessExpression(unwrapped)
        ) {
            return undefined;
        }
        return this.narrowOptional(this.resolveValue(unwrapped), expression);
    }

    /** Read a numeric tuple once; round its components at the vector sink. */
    private dataTupleComponents(
        expression: ts.Expression,
        value: Value | undefined,
        precision: "float" | "double",
        length = 3,
    ): string[] | undefined {
        // A parsed array the source asserts as a numeric tuple stores as the
        // tuple sink stores it: each lane is Number(element).
        if (
            isJsonValue(value) &&
            this.numberTupleArity(expression) === length
        ) {
            const dataType: DataType = { kind: "tuple", arity: length };
            const tuple: Value = {
                kind: "data",
                cpp: this.valueForSink(value, dataType, expression),
                dataType,
            };
            return tupleComponents(
                this.bindDataTuple(tuple, length),
                length,
                precision,
            );
        }
        if (!value || !isDataTuple(value, length)) {
            return undefined;
        }
        return tupleComponents(
            ts.isIdentifier(expression)
                ? value.cpp
                : this.bindDataTuple(value, length),
            length,
            precision,
        );
    }

    /**
     * A pure String method of generation-known text with generation-known
     * arguments (text, numbers, regular-expression literals), run as
     * JavaScript runs it.
     */
    private stringMethodText(call: ts.CallExpression): string | undefined {
        const callee = namedMember(this.checker, this.unwrap(call.expression));
        if (
            !callee ||
            call.questionDotToken ||
            (ts.isPropertyAccessExpression(callee.access) &&
                callee.access.questionDotToken) ||
            !PURE_STRING_METHODS.has(callee.name) ||
            valueKindOf(this.checker.getTypeAtLocation(callee.expression)) !==
                "string"
        )
            return undefined;
        const receiver = this.staticTextValue(callee.expression);
        if (receiver === undefined) return undefined;
        const args: (string | number | RegExp)[] = [];
        for (const argument of call.arguments) {
            const unwrapped = this.unwrap(argument);
            if (ts.isRegularExpressionLiteral(unwrapped)) {
                const parts = regularExpressionParts(unwrapped);
                if (!parts) return undefined;
                args.push(new RegExp(parts.pattern, parts.flags));
                continue;
            }
            const kind = valueKindOf(this.checker.getTypeAtLocation(unwrapped));
            const passed =
                kind === "number"
                    ? this.staticNumberValue(unwrapped)
                    : kind === "string"
                      ? this.staticTextValue(unwrapped)
                      : undefined;
            if (passed === undefined) return undefined;
            args.push(passed);
        }
        // Called on the text itself, as the program calls it.
        const methods = receiver as unknown as Readonly<
            Record<string, (...values: (string | number | RegExp)[]) => unknown>
        >;
        const result = methods[callee.name]!(...args);
        return typeof result === "string" ? result : undefined;
    }

    /** The arity of an expression's tuple type when every element is a required number. */
    private numberTupleArity(expression: ts.Expression): number | undefined {
        const elements = fixedTupleElements(
            this.checker,
            this.checker.getTypeAtLocation(expression),
        );
        return elements?.every((type) => valueKindOf(type) === "number")
            ? elements.length
            : undefined;
    }

    private numberValue(
        value: Value,
        node: ts.Node,
        precision: "float" | "double",
    ): string {
        if (value.kind !== "number") {
            this.fail(
                node,
                `Expected numeric tuple element, received ${value.kind}.`,
            );
        }
        return this.castNumber(value, precision);
    }

    /** Fold current numeric facts without treating live canvas size as constant. */
    public staticNumberValue(expression: ts.Expression): number | undefined {
        return staticNumberValue(this.staticFoldContext(), expression);
    }

    /**
     * `staticNumberValue`, also reading the numbers a named record's fields
     * hold. Only the text folds ask: reading a field may compile a getter.
     */
    public staticNumberThroughRecords(
        expression: ts.Expression,
    ): number | undefined {
        return staticNumberValue(
            {
                ...this.staticFoldContext(),
                staticProperty: (access) => this.staticPropertyNumber(access),
            },
            expression,
        );
    }

    /** The number a named record's field holds at generation, when its value is known. */
    public staticPropertyNumber(
        access: ts.PropertyAccessExpression,
    ): number | undefined {
        // Resolving an owner that is not a plain path would inline, and so
        // emit, the calls that build it.
        if (!this.isNamedPath(access.expression)) return undefined;
        const value = this.resolveProperty(access);
        if (value?.kind === "number" && !value.parameterBinding)
            if (value.staticNumber !== undefined) return value.staticNumber;
        // A field of plain data generation runs (the record an awaited
        // helper's call settles to) reads the number that run holds.
        if (valueKindOf(this.checker.getTypeAtLocation(access)) !== "number")
            return undefined;
        const text = this.generationText(access);
        return text === undefined ? undefined : Number(text);
    }

    private isNamedPath(expression: ts.Expression): boolean {
        const unwrapped = this.unwrap(expression);
        return (
            ts.isIdentifier(unwrapped) ||
            (ts.isPropertyAccessExpression(unwrapped) &&
                this.isNamedPath(unwrapped.expression))
        );
    }

    private staticFoldContext(): StaticFoldContext {
        return {
            checker: this.checker,
            libraryGlobal: this.libraryGlobal,
            resolveStaticExpression: (value: ts.Expression) =>
                this.resolveStaticExpression(value),
            bindings: {
                lookup: (identifier: ts.Identifier) => this.lookup(identifier),
                lookupOptional: (identifier: ts.Identifier) =>
                    this.lookupOptional(identifier),
            },
            fail: (node: ts.Node, message: string): never =>
                this.fail(node, message),
        };
    }

    /**
     * The conditions a selection settles: every one, or with `pure` only
     * those compiling one can never repeat an effect of (another stays live).
     */
    private selection(pure: boolean) {
        return {
            ...this.staticFoldContext(),
            probeEmission: this.probeEmission,
            conditions: {
                compileCondition: (node: ts.Expression) =>
                    !pure || this.evaluationOrder.isPureExpression(node)
                        ? this.compileCondition(node)
                        : "",
            },
        };
    }

    /** The arm of `expression` its pure conditions settle (`selectedStaticExpression`). */
    private selectedArm(expression: ts.Expression): ts.Expression | undefined {
        return selectedStaticExpression(this.selection(true), expression);
    }

    /** The number of the arm pure conditions select (`selectedStaticNumberValue`). */
    public staticSelectedNumber(expression: ts.Expression): number | undefined {
        return selectedStaticNumberValue(this.selection(true), expression);
    }

    public staticTextValue(expression: ts.Expression): string | undefined {
        const unwrapped = this.selectedArm(expression);
        if (!unwrapped) return undefined;
        if (unwrapped.kind === ts.SyntaxKind.NullKeyword) return "null";
        if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) return "true";
        if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) return "false";
        if (isGlobalUndefined(this.checker, unwrapped)) return "undefined";
        if (ts.isStringLiteralLike(unwrapped)) {
            return unwrapped.text;
        }
        if (ts.isNumericLiteral(unwrapped)) {
            return String(Number(unwrapped.text));
        }
        if (ts.isTemplateExpression(unwrapped)) {
            let text = unwrapped.head.text;
            for (const span of unwrapped.templateSpans) {
                const value = this.staticTextValue(span.expression);
                if (value === undefined) return undefined;
                text += value + span.literal.text;
            }
            return text;
        }
        const numeric = this.staticNumberThroughRecords(unwrapped);
        if (numeric !== undefined) return String(numeric);
        const formatter =
            ts.isCallExpression(unwrapped) && unwrapped.arguments.length <= 1
                ? this.member(unwrapped.expression)
                : undefined;
        const format = formatter && numberFormatOf(formatter.name);
        if (format && formatter && ts.isCallExpression(unwrapped)) {
            const number = this.staticNumberValue(formatter.expression);
            const digits = unwrapped.arguments[0]
                ? this.staticNumberValue(unwrapped.arguments[0])
                : undefined;
            const text =
                number === undefined ||
                (unwrapped.arguments.length > 0 && digits === undefined)
                    ? undefined
                    : foldNumberFormat(format, number, digits);
            if (text !== undefined) return text;
        }
        if (
            ts.isIdentifier(unwrapped) ||
            ts.isPropertyAccessExpression(unwrapped)
        ) {
            const value = ts.isIdentifier(unwrapped)
                ? this.lookup(unwrapped)
                : this.resolveProperty(unwrapped);
            if (value?.lexicalStaticString !== undefined) {
                return this.resolveValue(unwrapped).staticString;
            }
            if (value?.staticString !== undefined && !value.parameterBinding) {
                return value.staticString;
            }
            // An inlined call's read-only parameter reads its argument's text.
            if (ts.isIdentifier(unwrapped) && value?.parameterBinding) {
                const text = this.inlinedArgumentText(unwrapped);
                if (text !== undefined) return text;
            }
            if (value?.staticBoolean !== undefined && !value.parameterBinding) {
                return String(value.staticBoolean);
            }
            if (
                ts.isIdentifier(unwrapped) &&
                value &&
                isStringValue(value) &&
                !value.parameterBinding
            ) {
                const symbol = this.resolveSymbol(unwrapped);
                if (symbol && isModuleConstant(symbol)) {
                    const known = this.constantTexts.get(symbol);
                    if (known !== undefined) return known;
                    // A materialized module string may come from a closed
                    // builder. Use the same immutable-module execution as a
                    // required shader string while this template is evaluated.
                    const text = this.generationText(unwrapped);
                    if (text !== undefined) {
                        this.constantTexts.set(symbol, text);
                        return text;
                    }
                }
            }
            if (
                value?.kind === "number" &&
                value.staticNumber !== undefined &&
                !value.parameterBinding
            ) {
                return String(value.staticNumber);
            }
        }
        if (
            ts.isCallExpression(unwrapped) &&
            valueKindOf(this.checker.getTypeAtLocation(unwrapped)) === "string"
        ) {
            const method = this.stringMethodText(unwrapped);
            if (method !== undefined) return method;
            try {
                return this.generationText(unwrapped);
            } catch (error) {
                if (!(error instanceof CompileError)) throw error;
                return undefined;
            }
        }
        return undefined;
    }

    private staticText(expression: ts.Expression): string {
        const value = this.staticTextValue(expression);
        if (value !== undefined) return value;
        // A module constant (`const HEADER = headerWgsl()`) is read once, as
        // JS evaluates it once: run at generation (`generationText`), or
        // through its own binding's initializer.
        const unwrapped = this.unwrap(expression);
        const symbol = ts.isIdentifier(unwrapped)
            ? this.resolveSymbol(unwrapped)
            : undefined;
        const constant =
            symbol &&
            (this.staticConstants.has(symbol) || isModuleConstant(symbol))
                ? symbol
                : undefined;
        if (!constant) return this.requiredText(expression);
        const known = this.constantTexts.get(constant);
        if (known !== undefined) return known;
        const text =
            (isModuleConstant(constant)
                ? this.generationText(unwrapped)
                : undefined) ?? this.requiredText(expression);
        this.constantTexts.set(constant, text);
        return text;
    }

    /**
     * What a template substitution that needs text reads past the probe
     * above: a settled conditional, a static number (record fields
     * included), the string forms `compileStringLiteral` reads, and a value
     * or builder call `generationText` folds.
     */
    private requiredText(expression: ts.Expression): string {
        const resolved =
            selectedStaticExpression(this.selection(false), expression) ??
            this.resolveStaticExpression(expression);
        const number = this.staticNumberThroughRecords(resolved);
        if (number !== undefined) return String(number);
        if (
            valueKindOf(this.checker.getTypeAtLocation(resolved)) === "string"
        ) {
            return this.compileStringLiteral(resolved);
        }
        const folded = this.generationText(resolved);
        if (folded !== undefined) return folded;
        this.fail(
            expression,
            "Template substitutions must have generation-known primitive values.",
            "static-value-required",
        );
    }

    private requiredObjectNumber(
        object: ts.ObjectLiteralExpression,
        name: string,
        precision: "float" | "double",
    ): string {
        const value = objectProperty(this.objectProperties(object), name);
        if (!value) {
            this.fail(
                object,
                `Object literal is missing numeric property '${name}'.`,
            );
        }
        return this.compileNumber(value, precision);
    }

    /** `onAwait` also hears each `await` passed (a caller replaying them later). */
    public unwrap(
        expression: ts.Expression,
        options: { readonly await?: boolean; readonly onAwait?: OnAwait } = {},
    ): ts.Expression {
        const heard = options.onAwait;
        const onAwait = heard
            ? (node: ts.AwaitExpression) => {
                  this.onAwait(node);
                  heard(node);
              }
            : this.onAwait;
        let current = expression;
        for (;;) {
            current = unwrapExpression(current, {
                await: options.await ?? true,
                onAwait,
            });
            // The pin's `wgsl` tag is the identity over its template.
            const template = this.pinnedWgslTemplate(current);
            if (template) {
                current = template;
                continue;
            }
            // `Object.freeze(x)` evaluates to `x` itself: the immutability
            // it adds is the checker's `Readonly<T>`, which every reader
            // already honours, so the call is the identity over its
            // argument exactly as the tag above is over its template.
            const frozen = objectIdentityCallArgument(this.checker, current);
            if (frozen) {
                current = frozen;
                continue;
            }
            return current;
        }
    }
}
