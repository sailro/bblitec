/**
 * A shader stage's builder call run at generation: a module-scope function the program calls
 * for a `createShaderMaterial` source, run closed
 * (`executeApplicationFunction`) over the arguments generation knows
 * (`shaderSourceValue`), and one taking a number only the run knows run
 * twice through the shared owner (`runShaderSourceBuilder`), its formatted
 * holes read from lifted material uniforms the creation writes
 * (`liftShaderSourceBuilders`).
 */
import ts from "typescript";
import {
    executeApplicationFunction,
    type ExecutedArgument,
    type ExecutedFunctionContext,
} from "../compiler/executed-application-function.js";
import {
    isPureNumberFormatter,
    liftShaderSourceHoles,
    runShaderSourceBuilder,
    shaderSourceHoleSpellings,
    shaderSourceUniformName,
    type ShaderSourceContext,
    type ShaderSourceHole,
    type ShaderSourceRun,
} from "../compiler/shader-source-builder.js";
import {
    foldNumberFormat,
    numberFormatOf,
    type NumberFormat,
} from "../compiler/number-intrinsics.js";
import { CompilerSymbols } from "../compiler/symbols.js";
import { variableKind, type SupportedFunction } from "../compiler/syntax.js";
import { valueKindOf } from "../compiler/type-facts.js";
import { hasEffects } from "./effects.js";
import { liftWgslNumberHoles, type ShaderStage } from "../shader-ir.js";
import { CompileError } from "../compiler/compile-error.js";
import { frozenArgument } from "./model.js";
import {
    dropUnreachedFunctions,
    engineCallName,
    generationValue,
    hasPathValues,
    heldValue,
    isChangedLiteral,
    isGenerationList,
    isGenerationRecord,
    isPartialRecord,
    knownMethodCall,
    literalBound,
    localInitializer,
    markPartialRecord,
    objectFields,
    pathMember,
    pinnedWgslTemplate,
    programCallee,
    regExpOf,
    returnedLast,
    rewriteBlocks,
    settledTest,
    unview,
    withPathValues,
    UNKNOWN_AT_GENERATION,
    type GenerationValue,
} from "./engine.js";
import type {
    IrArgument,
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
} from "./model.js";
import { IrRefusal, refuse } from "./refusal.js";
import {
    rewriteFunction,
    substituteLocals,
    walker,
    walkFunction,
} from "./walk.js";

/** The source options a builder call spells, by stage. */
const STAGE_SOURCES: readonly (readonly [ShaderStage, string])[] = [
    ["vertex", "vertexSource"],
    ["fragment", "fragmentSource"],
];

/** The lifted uniform each value a lifted stage's creation writes is, by the value (`liftShaderSourceBuilders`). */
const liftedUniforms = new WeakMap<IrExpression, string>();

/**
 * The lifted uniform a `uniforms` entry of a creation is
 * (`liftShaderSourceBuilders`): the value it writes is the entry itself.
 */
export function liftedUniformName(entry: IrExpression): string | undefined {
    return liftedUniforms.get(entry);
}

/** Registers `entry` as the runtime value initializing lifted material uniform `name`. */
export function registerLiftedUniform(entry: IrExpression, name: string): void {
    liftedUniforms.set(entry, name);
}

/**
 * What a builder's run reads the program through: refusals name the node,
 * and a binding of an enclosing function, which a module-scope builder
 * has none of, folds to nothing.
 */
function builderContext(checker: ts.TypeChecker): ShaderSourceContext & {
    readonly run: (
        more?: Pick<ExecutedFunctionContext, "standInText" | "unreadNumbers">,
    ) => ExecutedFunctionContext;
} {
    return {
        checker,
        symbols: new CompilerSymbols(checker),
        fail: (node, message) => refuse(node, message),
        run: (more) => ({ ...closedRunContext(checker), ...more }),
    };
}

/** Source files registered per TypeChecker so closed runs can check read-only RegExp calls. */
const checkerSourceFiles = new WeakMap<
    ts.TypeChecker,
    readonly ts.SourceFile[]
>();

export function registerSourceFiles(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
): void {
    checkerSourceFiles.set(checker, sourceFiles);
}

/**
 * What a closed run at generation reads the program through
 * (`executeApplicationFunction`): refusals name the node, and a binding of
 * an enclosing function, which a module-scope function has none of, folds
 * to nothing.
 */
export function closedRunContext(
    checker: ts.TypeChecker,
): ExecutedFunctionContext {
    const sourceFiles = checkerSourceFiles.get(checker);
    return {
        checker,
        fail: (node, message) => refuse(node, message),
        foldEnclosing: () => undefined,
        ...(sourceFiles ? { sourceFiles } : {}),
    };
}

/**
 * A call of a module-scope function of the program, its parameters plain
 * identifiers and no more arguments than them: a builder a closed run
 * evaluates whole.
 */
export function closedBuilder(value: IrExpression):
    | {
          readonly call: ts.CallExpression;
          readonly arguments: readonly IrArgument[];
          readonly declaration: SupportedFunction;
          readonly function: IrFunction;
          readonly label: string;
      }
    | undefined {
    const call = unview(value);
    const fn = programCallee(call);
    if (
        !fn ||
        call.kind !== "call" ||
        (call.callee.kind === "function" && call.callee.receiver) ||
        !ts.isCallExpression(call.node) ||
        call.arguments.some((argument) => argument.spread)
    )
        return undefined;
    const declaration = moduleScopeFunction(ts.getOriginalNode(fn.declaration));
    if (
        !declaration ||
        fn.async ||
        fn.generator ||
        !declaration.body ||
        call.arguments.length > declaration.parameters.length ||
        declaration.parameters.some(
            (parameter) =>
                !ts.isIdentifier(parameter.name) || parameter.dotDotDotToken,
        )
    )
        return undefined;
    return {
        call: call.node,
        arguments: call.arguments,
        declaration,
        function: fn,
        label: `Builder '${fn.name}'`,
    };
}

/** A function declared at module scope, or a module-scope `const`'s function literal. */
function moduleScopeFunction(node: ts.Node): SupportedFunction | undefined {
    if (ts.isFunctionDeclaration(node))
        return ts.isSourceFile(node.parent) ? node : undefined;
    if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node))
        return undefined;
    const binding = node.parent;
    return ts.isVariableDeclaration(binding) &&
        binding.initializer === node &&
        ts.isVariableDeclarationList(binding.parent) &&
        variableKind(binding.parent) === "const" &&
        ts.isVariableStatement(binding.parent.parent) &&
        ts.isSourceFile(binding.parent.parent.parent)
        ? node
        : undefined;
}

/** Not plain data a closed run takes (`executedArgument`). */
const NOT_PLAIN = Symbol("not plain");

/** A value generation knows as the plain data a closed run takes; undefined only at the top. */
function executedArgument(
    value: GenerationValue,
): ExecutedArgument | typeof NOT_PLAIN {
    if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" &&
            Number.isFinite(value) &&
            !Object.is(value, -0))
    )
        return value;
    if (isGenerationList(value)) {
        const elements: ExecutedArgument[] = [];
        for (const element of value) {
            const plain =
                element === undefined ? NOT_PLAIN : executedArgument(element);
            if (plain === NOT_PLAIN) return NOT_PLAIN;
            elements.push(plain);
        }
        return elements;
    }
    if (typeof value !== "object") return NOT_PLAIN;
    const record: { [name: string]: ExecutedArgument } = {};
    for (const [name, member] of Object.entries(value)) {
        if (name === "__proto__") return NOT_PLAIN;
        if (member === undefined) continue;
        const plain = executedArgument(member);
        if (plain === NOT_PLAIN) return NOT_PLAIN;
        record[name] = plain;
    }
    return record;
}

function partialExecutedArgument(
    record: Record<string, GenerationValue>,
    type: ts.Type,
    checker: ts.TypeChecker,
    sourceType?: ts.Type,
):
    | {
          readonly arg: { [name: string]: ExecutedArgument };
          readonly unreadLanes: readonly (readonly string[])[];
          readonly allMissingAreNumbers: boolean;
      }
    | undefined {
    const nonNull = checker.getNonNullableType(type);
    if (
        (nonNull.flags & ts.TypeFlags.Object) === 0 ||
        checker.isArrayType(nonNull) ||
        checker.isTupleType(nonNull)
    )
        return undefined;
    const arg: { [name: string]: ExecutedArgument } = {};
    const unreadLanes: (readonly string[])[] = [];
    let allMissingAreNumbers = true;
    const knownKeys = new Set<string>();
    for (const [name, member] of Object.entries(record)) {
        if (name === "__proto__") return undefined;
        knownKeys.add(name);
        if (member === undefined) continue;
        if (isPartialRecord(member)) {
            if (isGenerationRecord(member)) {
                const propSym = nonNull.getProperty(name);
                const propType = propSym && checker.getTypeOfSymbol(propSym);
                const nested = propType
                    ? partialExecutedArgument(member, propType, checker)
                    : undefined;
                if (nested) {
                    arg[name] = nested.arg;
                    for (const lane of nested.unreadLanes)
                        unreadLanes.push([name, ...lane]);
                    if (!nested.allMissingAreNumbers)
                        allMissingAreNumbers = false;
                    continue;
                }
            }
            unreadLanes.push([name]);
            allMissingAreNumbers = false;
            continue;
        }
        const plain = executedArgument(member);
        if (plain === NOT_PLAIN) {
            unreadLanes.push([name]);
            allMissingAreNumbers = false;
            continue;
        }
        arg[name] = plain;
    }
    const sourceNonNull = sourceType
        ? checker.getNonNullableType(sourceType)
        : undefined;
    const closedSource =
        sourceNonNull &&
        (sourceNonNull.flags & ts.TypeFlags.Object) !== 0 &&
        !checker.isArrayType(sourceNonNull) &&
        !checker.isTupleType(sourceNonNull) &&
        checker.getIndexTypeOfType(sourceNonNull, ts.IndexKind.String) ===
            undefined &&
        checker.getIndexTypeOfType(sourceNonNull, ts.IndexKind.Number) ===
            undefined
            ? sourceNonNull
            : undefined;
    for (const prop of checker.getPropertiesOfType(nonNull)) {
        if (knownKeys.has(prop.name)) continue;
        if (closedSource && !closedSource.getProperty(prop.name)) continue;
        unreadLanes.push([prop.name]);
        const propType = checker.getTypeOfSymbol(prop);
        if (valueKindOf(propType) !== "number") allMissingAreNumbers = false;
    }
    return { arg, unreadLanes, allMissingAreNumbers };
}

/** The text a builder's run returned; refuses anything else. */
function builtText(node: ts.Node, label: string, value: unknown): string {
    return typeof value === "string"
        ? value
        : refuse(node, `${label} returned ${typeof value}, not text.`);
}

/** Convert a plain JSON-like closed-builder return value to a `GenerationValue`. */
export function toGenerationValue(
    value: unknown,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (
        value === null ||
        value === undefined ||
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean" ||
        typeof value === "bigint"
    )
        return value;
    if (Array.isArray(value)) {
        const out: GenerationValue[] = [];
        for (const item of value) {
            const converted = toGenerationValue(item);
            if (converted === UNKNOWN_AT_GENERATION)
                return UNKNOWN_AT_GENERATION;
            out.push(converted);
        }
        return out;
    }
    if (typeof value === "object") {
        const proto = Object.getPrototypeOf(value) as unknown;
        if (proto !== Object.prototype && proto !== null)
            return UNKNOWN_AT_GENERATION;
        const out: Record<string, GenerationValue> = {};
        for (const [key, item] of Object.entries(value)) {
            if (typeof item === "function") continue;
            const converted = toGenerationValue(item);
            if (converted === UNKNOWN_AT_GENERATION)
                return UNKNOWN_AT_GENERATION;
            out[key] = converted;
        }
        return out;
    }
    return UNKNOWN_AT_GENERATION;
}

/** Cache of recursively folded closed-builder locals (e.g. `const X = buildWgsl()`). */
const foldedSourceLocals = new WeakMap<
    IrLocal,
    GenerationValue | typeof UNKNOWN_AT_GENERATION
>();
const activeSourceLocals = new Set<IrLocal>();
/** The expressions `withClosedLiteral` is reading for the locals they give a value, so a cycle is unknown. */
const followedExpressions = new Set<IrExpression>();
/**
 * Whether only the value of what `closedGenerationValue` reads is wanted,
 * the program still evaluating the expression (`closedPropertyOf`): what a
 * function does beside returning is then no part of the answer.
 */
let valueOnly = false;

/**
 * Binds `fn.parameters` from `args` (or parameter initializers) into a generation-value
 * map using `evalArg`. Returns `undefined` when `fn` has a rest parameter.
 */
export function bindCallArguments(
    fn: IrFunction,
    args: readonly {
        readonly value: IrExpression;
        readonly spread?: boolean;
    }[],
    evalArg: (
        expr: IrExpression,
        param: IrLocal,
        bound: Map<IrLocal, GenerationValue>,
    ) => GenerationValue | typeof UNKNOWN_AT_GENERATION,
    onBind?: (
        param: IrLocal,
        arg: IrExpression | undefined,
        initializer: IrExpression | undefined,
    ) => void,
): Map<IrLocal, GenerationValue> | undefined {
    const bound = new Map<IrLocal, GenerationValue>();
    for (let i = 0; i < fn.parameters.length; i++) {
        const param = fn.parameters[i]!;
        if (param.rest) return undefined;
        const arg = args[i]?.value;
        onBind?.(param.local, arg, param.initializer);
        if (arg) {
            const val = evalArg(arg, param.local, bound);
            if (val !== UNKNOWN_AT_GENERATION) bound.set(param.local, val);
        } else if (param.initializer) {
            const val = withPathValues(bound, () =>
                evalArg(param.initializer!, param.local, bound),
            );
            if (val !== UNKNOWN_AT_GENERATION) bound.set(param.local, val);
        } else {
            bound.set(param.local, undefined);
        }
    }
    return bound;
}

export type PureCalleeResult<T> =
    | { readonly returned: true; readonly value: T }
    | { readonly returned: false }
    | undefined;

/**
 * Evaluates a pure, branch-settled function block (`return` / `if` / `block` /
 * non-reassigned `declare`) under `bound`.
 */
export function evalPureCallee<T>(
    block: IrBlock,
    bound: Map<IrLocal, GenerationValue>,
    ops: {
        readonly onReturn: (value: IrExpression | undefined) => T;
        readonly evalTest: (test: IrExpression) => boolean | undefined;
        readonly evalDeclare: (
            local: IrLocal,
            initializer: IrExpression | undefined,
        ) => boolean;
    },
): PureCalleeResult<T> {
    for (const stmt of block.statements) {
        if (stmt.kind === "return") {
            return { returned: true, value: ops.onReturn(stmt.value) };
        }
        if (stmt.kind === "if") {
            const taken = ops.evalTest(stmt.test);
            if (taken === undefined) return undefined;
            const branch = taken ? stmt.then : stmt.otherwise;
            if (branch) {
                const res = evalPureCallee(branch, bound, ops);
                if (!res || res.returned) return res;
            }
            continue;
        }
        if (stmt.kind === "block") {
            const res = evalPureCallee(stmt.body, bound, ops);
            if (!res || res.returned) return res;
            continue;
        }
        if (stmt.kind === "declare" && !stmt.local.reassigned) {
            if (!ops.evalDeclare(stmt.local, stmt.initializer))
                return undefined;
            continue;
        }
        return undefined;
    }
    return { returned: false };
}

function closedEvalTest(
    test: IrExpression,
    checker: ts.TypeChecker,
): boolean | undefined {
    const value = closedGenerationValue(test, checker);
    if (value !== UNKNOWN_AT_GENERATION) return Boolean(value);
    const settled = settledTest(test, false);
    if (settled !== undefined || !valueOnly) return settled;
    // An object is truthy whatever its members.
    const object = withClosedLiteral(test, checker, () => true);
    return object === true ? true : undefined;
}

function closedArgValue(
    expr: IrExpression,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const val = closedGenerationValue(expr, checker);
    if (val !== UNKNOWN_AT_GENERATION) return val;
    const onPath = pathMember(expr);
    return onPath ? onPath.value : UNKNOWN_AT_GENERATION;
}

/**
 * Evaluates a pure closure `(item, index) => ...` (with optional `const` prefix
 * declarations) over `items` at generation time.
 */
function mapClosureOver(
    mapper: IrExpression,
    items: readonly GenerationValue[],
    checker: ts.TypeChecker,
    maxStatements: number,
): GenerationValue[] | undefined {
    if (
        items.length > 64 ||
        mapper.kind !== "closure" ||
        mapper.function.async ||
        mapper.function.generator ||
        mapper.function.body.statements.length === 0 ||
        mapper.function.body.statements.length > maxStatements
    )
        return undefined;
    const stmts = mapper.function.body.statements;
    const last = stmts[stmts.length - 1]!;
    const prefix = stmts.slice(0, -1);
    if (
        last.kind !== "return" ||
        !last.value ||
        !prefix.every(
            (s) =>
                s.kind === "declare" &&
                !s.local.reassigned &&
                s.initializer !== undefined,
        )
    )
        return undefined;
    const bodyExpr = last.value;
    const elemParam = mapper.function.parameters[0]?.local;
    const indexParam = mapper.function.parameters[1]?.local;
    const out: GenerationValue[] = [];
    for (let i = 0; i < items.length; i++) {
        const bound = new Map<IrLocal, GenerationValue>();
        if (elemParam) bound.set(elemParam, items[i]);
        if (indexParam) bound.set(indexParam, i);
        for (const stmt of prefix) {
            if (stmt.kind === "declare" && stmt.initializer) {
                const v = withPathValues(bound, () =>
                    closedGenerationValue(stmt.initializer!, checker),
                );
                if (v === UNKNOWN_AT_GENERATION) return undefined;
                bound.set(stmt.local, v);
            }
        }
        const item = withPathValues(bound, () =>
            closedGenerationValue(bodyExpr, checker),
        );
        if (item === UNKNOWN_AT_GENERATION) return undefined;
        out.push(item);
    }
    return out;
}

/**
 * Runs `use` with the object literal `source` evaluates to, reading under
 * the parameters of the program functions that return it: their sibling
 * fields may hold non-data values such as runtime callbacks. Followed are
 * locals never reassigned nor changed in place, fields of such literals,
 * tests generation settles, and functions that return one value at their
 * end or whose branches generation settles.
 */
function withClosedLiteral<T>(
    source: IrExpression,
    checker: ts.TypeChecker,
    use: (
        literal: Extract<IrExpression, { kind: "object" | "object-members" }>,
    ) => T | typeof UNKNOWN_AT_GENERATION,
    depth = 0,
): T | typeof UNKNOWN_AT_GENERATION {
    if (depth > 24) return UNKNOWN_AT_GENERATION;
    const follow = (next: IrExpression) =>
        withClosedLiteral(next, checker, use, depth + 1);
    const read = unview(source);
    if (read.kind === "object" || read.kind === "object-members")
        return use(read);
    if (
        read.kind === "local" &&
        !read.local.reassigned &&
        !isChangedLiteral(read.local)
    ) {
        const held = literalBound(read.local) ?? localInitializer(read.local);
        if (!held || followedExpressions.has(held))
            return UNKNOWN_AT_GENERATION;
        followedExpressions.add(held);
        try {
            return follow(held);
        } finally {
            followedExpressions.delete(held);
        }
    }
    if (read.kind === "conditional") {
        const test = closedEvalTest(read.test, checker);
        return test === undefined
            ? UNKNOWN_AT_GENERATION
            : follow(test ? read.then : read.otherwise);
    }
    if (read.kind === "property")
        return withClosedLiteral(
            read.object,
            checker,
            (literal) =>
                withLiteralField(literal, read.name, checker, (value) =>
                    value ? follow(value) : UNKNOWN_AT_GENERATION,
                ),
            depth + 1,
        );
    const frozen = frozenArgument(read);
    if (frozen) return follow(frozen);
    if (read.kind === "call" && !read.arguments.some((arg) => arg.spread)) {
        const fn = programCallee(read);
        if (
            !fn ||
            fn.async ||
            fn.generator ||
            fn.parameters.some(
                ({ local }) => local.reassigned || isChangedLiteral(local),
            )
        )
            return UNKNOWN_AT_GENERATION;
        // An argument generation knows in part is read through its literal.
        const literals = new Map<IrLocal, IrExpression>();
        const bound = bindCallArguments(fn, read.arguments, (expr, param) => {
            const value = closedArgValue(expr, checker);
            if (value === UNKNOWN_AT_GENERATION) literals.set(param, expr);
            return value;
        });
        if (!bound) return UNKNOWN_AT_GENERATION;
        return withPathValues(
            bound,
            () => {
                // What runs before the only return changes no local the
                // returned value may read here (`localInitializer`,
                // `isChangedLiteral`).
                const shape = valueOnly ? returnedLast(fn) : undefined;
                if (shape) return follow(shape.returned);
                const result = evalPureCallee(fn.body, bound, {
                    onReturn: (value) =>
                        value ? follow(value) : UNKNOWN_AT_GENERATION,
                    evalTest: (test) => closedEvalTest(test, checker),
                    evalDeclare: (_local, initializer) =>
                        valueOnly ||
                        !initializer ||
                        closedGenerationValue(initializer, checker) !==
                            UNKNOWN_AT_GENERATION,
                });
                return result?.returned ? result.value : UNKNOWN_AT_GENERATION;
            },
            literals,
        );
    }
    return UNKNOWN_AT_GENERATION;
}

/** Runs `use` with the value `literal` gives its field `name`, or with undefined where it has no such field. */
function withLiteralField<T>(
    literal: Extract<IrExpression, { kind: "object" | "object-members" }>,
    name: string,
    checker: ts.TypeChecker,
    use: (value: IrExpression | undefined) => T | typeof UNKNOWN_AT_GENERATION,
): T | typeof UNKNOWN_AT_GENERATION {
    if (literal.kind === "object")
        return use(
            literal.fields[
                literal.layout.fields.findIndex((field) => field.name === name)
            ],
        );
    const before = (end: number): T | typeof UNKNOWN_AT_GENERATION => {
        const member = literal.members[end];
        if (!member) return use(undefined);
        if (member.kind === "field")
            return literal.layout.fields[member.field]!.name === name
                ? use(member.value)
                : before(end - 1);
        return member.kind === "spread"
            ? withClosedLiteral(member.value, checker, (copied) =>
                  withLiteralField(copied, name, checker, (value) =>
                      value ? use(value) : before(end - 1),
                  ),
              )
            : UNKNOWN_AT_GENERATION;
    };
    return before(literal.members.length - 1);
}

/**
 * The value of property `name` of the object literal `source` evaluates to
 * (`withClosedLiteral`); undefined where it has none. The program still
 * evaluates `source` (`valueOnly`).
 */
export function closedPropertyOf(
    source: IrExpression,
    name: string,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const outer = valueOnly;
    valueOnly = true;
    try {
        return closedLiteralProperty(source, name, checker);
    } finally {
        valueOnly = outer;
    }
}

function closedLiteralProperty(
    source: IrExpression,
    name: string,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    return withClosedLiteral<GenerationValue>(source, checker, (literal) =>
        withLiteralField<GenerationValue>(literal, name, checker, (value) =>
            value ? closedGenerationValue(value, checker) : undefined,
        ),
    );
}

/** The element count `new Float32Array(count)` and its siblings give the typed array `source` holds, which no write changes. */
function typedArrayCount(source: IrExpression): IrExpression | undefined {
    const made = heldValue(source);
    const count = made.kind === "new-intrinsic" ? made.arguments[0] : undefined;
    return made.kind === "new-intrinsic" &&
        /^(?:Float|Uint|Int)\d+Array$/u.test(made.name) &&
        count &&
        !count.spread &&
        valueKindOf(count.value.type) === "number"
        ? count.value
        : undefined;
}

/**
 * Evaluate `source` at generation, extending `generationValue` recursively
 * through non-reassigned locals, property/element reads, templates,
 * expressions, arrays/objects (with spreads), pure string/join methods, and
 * closed application builders (`closedCallValue`).
 */
export function closedGenerationValue(
    source: IrExpression,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const known = generationValue(source);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    const read = unview(source);
    if (
        read.kind === "local" &&
        !read.local.reassigned &&
        !isChangedLiteral(read.local)
    ) {
        const cacheable = !hasPathValues() && !valueOnly;
        if (cacheable && foldedSourceLocals.has(read.local))
            return foldedSourceLocals.get(read.local)!;
        if (activeSourceLocals.has(read.local)) return UNKNOWN_AT_GENERATION;
        const init = localInitializer(read.local);
        if (!init) {
            if (cacheable)
                foldedSourceLocals.set(read.local, UNKNOWN_AT_GENERATION);
            return UNKNOWN_AT_GENERATION;
        }
        activeSourceLocals.add(read.local);
        try {
            const value = closedGenerationValue(init, checker);
            if (cacheable) foldedSourceLocals.set(read.local, value);
            return value;
        } finally {
            activeSourceLocals.delete(read.local);
        }
    }
    if (read.kind === "optional-chain") {
        return closedGenerationValue(read.value, checker);
    }
    if (read.kind === "property") {
        // `material.vertexSource` / `material.fragmentSource` read from a
        // `createShaderMaterial({ ... })` local: resolve from its options literal.
        if (read.name === "vertexSource" || read.name === "fragmentSource") {
            const target = unview(read.object);
            const init =
                target.kind === "local" && !target.local.reassigned
                    ? localInitializer(target.local)
                    : target;
            const call = init && unview(init);
            if (
                call?.kind === "call" &&
                engineCallName(call) === "createShaderMaterial"
            ) {
                const optionsArg = call.arguments[0];
                const fields =
                    optionsArg && !optionsArg.spread
                        ? objectFields(optionsArg.value)
                        : undefined;
                const stageExpr = fields?.get(read.name);
                if (stageExpr) return closedGenerationValue(stageExpr, checker);
            }
        }
        if (read.name === "length") {
            const count = typedArrayCount(read.object);
            if (count) return closedGenerationValue(count, checker);
        }
        const direct = closedLiteralProperty(read.object, read.name, checker);
        if (direct !== UNKNOWN_AT_GENERATION) return direct;
        const objOnPath = pathMember(read.object);
        if (
            objOnPath &&
            isPartialRecord(objOnPath.value) &&
            isGenerationRecord(objOnPath.value) &&
            !Object.hasOwn(objOnPath.value, read.name)
        ) {
            const objAt = unview(read.object);
            const objType =
                objAt.kind === "local" ? objAt.local.type : objAt.type;
            const objNonNull = checker.getNonNullableType(objType);
            if (
                (objNonNull.flags & ts.TypeFlags.Object) !== 0 &&
                !checker.isArrayType(objNonNull) &&
                !checker.isTupleType(objNonNull) &&
                checker.getIndexTypeOfType(objNonNull, ts.IndexKind.String) ===
                    undefined &&
                checker.getIndexTypeOfType(objNonNull, ts.IndexKind.Number) ===
                    undefined &&
                !objNonNull.getProperty(read.name)
            )
                return undefined;
        }
        const owner = closedGenerationValue(read.object, checker);
        if (read.optional && (owner === null || owner === undefined))
            return undefined;
        if (isGenerationRecord(owner)) {
            if (Object.hasOwn(owner, read.name)) {
                const member = owner[read.name];
                return isPartialRecord(member) ? UNKNOWN_AT_GENERATION : member;
            }
            return isPartialRecord(owner) ? UNKNOWN_AT_GENERATION : undefined;
        }
        if (Array.isArray(owner) && read.name === "length") return owner.length;
        if (typeof owner === "string" && read.name === "length")
            return owner.length;
        return UNKNOWN_AT_GENERATION;
    }
    if (read.kind === "element") {
        const owner = closedGenerationValue(read.object, checker);
        if (read.optional && (owner === null || owner === undefined))
            return undefined;
        const index = closedGenerationValue(read.index, checker);
        if (
            (isGenerationList(owner) || typeof owner === "string") &&
            typeof index === "number" &&
            Number.isInteger(index) &&
            index >= 0
        )
            return owner[index];
        if (isGenerationRecord(owner) && typeof index === "string") {
            if (Object.hasOwn(owner, index)) {
                const member = owner[index];
                return isPartialRecord(member) ? UNKNOWN_AT_GENERATION : member;
            }
            return isPartialRecord(owner) ? UNKNOWN_AT_GENERATION : undefined;
        }
        return UNKNOWN_AT_GENERATION;
    }
    if (
        read.kind === "template" ||
        (read.kind === "tagged-template" && pinnedWgslTemplate(read))
    ) {
        let out = read.strings[0] ?? "";
        for (let i = 0; i < read.values.length; i++) {
            const part = closedGenerationValue(read.values[i]!, checker);
            if (
                part === UNKNOWN_AT_GENERATION ||
                (typeof part !== "string" &&
                    typeof part !== "number" &&
                    typeof part !== "boolean")
            )
                return UNKNOWN_AT_GENERATION;
            out += String(part) + (read.strings[i + 1] ?? "");
        }
        return out;
    }
    if (read.kind === "unary") {
        if (read.operator === "!") {
            const truthy = closedEvalTest(read.operand, checker);
            return truthy === undefined ? UNKNOWN_AT_GENERATION : !truthy;
        }
        const operand = closedGenerationValue(read.operand, checker);
        if (operand === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        if (read.operator === "typeof") return typeof operand;
        if (read.operator === "-" && typeof operand === "number")
            return -operand;
        if (read.operator === "+" && typeof operand === "number")
            return +operand;
        return UNKNOWN_AT_GENERATION;
    }
    if (read.kind === "binary") {
        const left = closedGenerationValue(read.left, checker);
        const right = closedGenerationValue(read.right, checker);
        if (left === UNKNOWN_AT_GENERATION || right === UNKNOWN_AT_GENERATION)
            return UNKNOWN_AT_GENERATION;
        if (read.operator === "+") {
            if (typeof left === "number" && typeof right === "number")
                return left + right;
            if (
                (typeof left === "string" || typeof right === "string") &&
                (typeof left === "string" ||
                    typeof left === "number" ||
                    typeof left === "boolean") &&
                (typeof right === "string" ||
                    typeof right === "number" ||
                    typeof right === "boolean")
            )
                return String(left) + String(right);
            return UNKNOWN_AT_GENERATION;
        }
        if (read.operator === "===") return left === right;
        if (read.operator === "!==") return left !== right;
        if (typeof left === "number" && typeof right === "number") {
            switch (read.operator) {
                case "-":
                    return left - right;
                case "*":
                    return left * right;
                case "/":
                    return left / right;
                case "<":
                    return left < right;
                case "<=":
                    return left <= right;
                case ">":
                    return left > right;
                case ">=":
                    return left >= right;
            }
        }
        return UNKNOWN_AT_GENERATION;
    }
    if (read.kind === "logical") {
        const left = closedGenerationValue(read.left, checker);
        if (left === UNKNOWN_AT_GENERATION) {
            const settled = closedEvalTest(read.left, checker);
            if (settled !== undefined) {
                if (read.operator === "&&")
                    return settled
                        ? closedGenerationValue(read.right, checker)
                        : false;
                if (read.operator === "||" && !settled)
                    return closedGenerationValue(read.right, checker);
            }
            return UNKNOWN_AT_GENERATION;
        }
        if (read.operator === "??")
            return left !== null && left !== undefined
                ? left
                : closedGenerationValue(read.right, checker);
        if (read.operator === "||")
            return left ? left : closedGenerationValue(read.right, checker);
        if (read.operator === "&&")
            return left ? closedGenerationValue(read.right, checker) : left;
        return UNKNOWN_AT_GENERATION;
    }
    if (read.kind === "conditional") {
        const test = closedEvalTest(read.test, checker);
        return test === undefined
            ? UNKNOWN_AT_GENERATION
            : closedGenerationValue(test ? read.then : read.otherwise, checker);
    }
    if (read.kind === "array") {
        const out: GenerationValue[] = [];
        for (const element of read.elements) {
            const val = closedGenerationValue(element.value, checker);
            if (element.spread) {
                if (!isGenerationList(val)) return UNKNOWN_AT_GENERATION;
                out.push(...val);
            } else {
                if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
                out.push(val);
            }
        }
        return out;
    }
    if (read.kind === "object") {
        const out: Record<string, GenerationValue> = {};
        for (const [index, field] of read.layout.fields.entries()) {
            const val = closedGenerationValue(read.fields[index]!, checker);
            if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
            out[field.name] = val;
        }
        return out;
    }
    if (read.kind === "object-members") {
        const out: Record<string, GenerationValue> = {};
        for (const member of read.members) {
            if (member.kind === "field") {
                const val = closedGenerationValue(member.value, checker);
                if (val === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
                out[read.layout.fields[member.field]!.name] = val;
            } else if (member.kind === "spread") {
                const val = closedGenerationValue(member.value, checker);
                if (!isGenerationRecord(val)) return UNKNOWN_AT_GENERATION;
                Object.assign(out, val);
            } else {
                return UNKNOWN_AT_GENERATION;
            }
        }
        return out;
    }
    const frozen = frozenArgument(read);
    if (frozen) return closedGenerationValue(frozen, checker);
    if (
        read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        read.callee.name === "Array.from" &&
        !read.arguments.some((argument) => argument.spread) &&
        read.arguments.length === 2
    ) {
        const spec = closedGenerationValue(read.arguments[0]!.value, checker);
        const mapper = unview(read.arguments[1]!.value);
        if (
            isGenerationRecord(spec) &&
            typeof spec.length === "number" &&
            Number.isInteger(spec.length) &&
            spec.length >= 0 &&
            spec.length <= 64
        ) {
            const out = mapClosureOver(
                mapper,
                Array<GenerationValue>(spec.length).fill(undefined),
                checker,
                1,
            );
            if (out) return out;
        }
    }
    if (
        read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        !read.callee.receiver &&
        read.callee.name === "String" &&
        read.arguments.length === 1 &&
        !read.arguments[0]!.spread
    ) {
        const val = closedGenerationValue(read.arguments[0]!.value, checker);
        if (
            typeof val === "string" ||
            typeof val === "number" ||
            typeof val === "boolean" ||
            val === null ||
            val === undefined
        )
            return String(val);
    }
    if (
        read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        !read.callee.receiver &&
        !read.arguments.some((argument) => argument.spread)
    ) {
        const nums = read.arguments.map((arg) =>
            closedGenerationValue(arg.value, checker),
        );
        if (nums.every((n): n is number => typeof n === "number")) {
            switch (read.callee.name) {
                case "Math.round":
                    if (nums.length === 1) return Math.round(nums[0]!);
                    break;
                case "Math.floor":
                    if (nums.length === 1) return Math.floor(nums[0]!);
                    break;
                case "Math.ceil":
                    if (nums.length === 1) return Math.ceil(nums[0]!);
                    break;
                case "Math.abs":
                    if (nums.length === 1) return Math.abs(nums[0]!);
                    break;
                case "Math.trunc":
                    if (nums.length === 1) return Math.trunc(nums[0]!);
                    break;
                case "Math.sqrt":
                    if (nums.length === 1) return Math.sqrt(nums[0]!);
                    break;
                case "Math.min":
                    if (nums.length > 0) return Math.min(...nums);
                    break;
                case "Math.max":
                    if (nums.length > 0) return Math.max(...nums);
                    break;
                case "Math.pow":
                    if (nums.length === 2) return Math.pow(nums[0]!, nums[1]!);
                    break;
                case "Number.isInteger":
                    if (nums.length === 1) return Number.isInteger(nums[0]!);
                    break;
                case "Number.isFinite":
                    if (nums.length === 1) return Number.isFinite(nums[0]!);
                    break;
                case "Number.isNaN":
                    if (nums.length === 1) return Number.isNaN(nums[0]!);
                    break;
            }
        }
    }
    if (
        read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        read.callee.receiver &&
        !read.arguments.some((argument) => argument.spread)
    ) {
        if (
            read.callee.name === "Array.prototype.map" &&
            read.arguments.length === 1
        ) {
            const list = closedGenerationValue(read.callee.receiver, checker);
            const rawMapper = unview(read.arguments[0]!.value);
            const mapper =
                rawMapper.kind === "local" && !rawMapper.local.reassigned
                    ? unview(localInitializer(rawMapper.local) ?? rawMapper)
                    : rawMapper;
            if (isGenerationList(list)) {
                const out = mapClosureOver(mapper, list, checker, 8);
                if (out) return out;
            }
        }
        if (read.callee.name === "Array.prototype.join") {
            const list = closedGenerationValue(read.callee.receiver, checker);
            const sep = read.arguments[0]
                ? closedGenerationValue(read.arguments[0].value, checker)
                : ",";
            if (
                Array.isArray(list) &&
                typeof sep === "string" &&
                read.arguments.length <= 1 &&
                list.every(
                    (item) =>
                        typeof item === "string" ||
                        typeof item === "number" ||
                        typeof item === "boolean",
                )
            )
                return list.map(String).join(sep);
        }
        if (read.callee.name === "Number.prototype.toFixed") {
            const receiver = closedGenerationValue(
                read.callee.receiver,
                checker,
            );
            const digits = read.arguments[0]
                ? closedGenerationValue(read.arguments[0].value, checker)
                : 0;
            if (
                typeof receiver === "number" &&
                Number.isFinite(receiver) &&
                (digits === undefined ||
                    (typeof digits === "number" &&
                        Number.isInteger(digits) &&
                        digits >= 0 &&
                        digits <= 20))
            )
                return receiver.toFixed(digits ?? 0);
        }
        if (read.callee.name === "Number.prototype.toString") {
            const receiver = closedGenerationValue(
                read.callee.receiver,
                checker,
            );
            const radix = read.arguments[0]
                ? closedGenerationValue(read.arguments[0].value, checker)
                : undefined;
            if (
                typeof receiver === "number" &&
                Number.isFinite(receiver) &&
                (radix === undefined ||
                    (typeof radix === "number" &&
                        Number.isInteger(radix) &&
                        radix >= 2 &&
                        radix <= 36))
            )
                return receiver.toString(radix);
        }
        if (read.callee.name.startsWith("String.prototype.")) {
            const method = read.callee.name.slice("String.prototype.".length);
            const receiver = closedGenerationValue(
                read.callee.receiver,
                checker,
            );
            const argValues = read.arguments.map((arg) =>
                closedGenerationValue(arg.value, checker),
            );
            const first = read.arguments[0] && unview(read.arguments[0].value);
            const pattern =
                first?.kind === "regexp" ? regExpOf(first) : undefined;
            return knownMethodCall(receiver, method, argValues, pattern);
        }
    }
    // Direct call to a single-return function (local closure or constant-returning helper).
    if (read.kind === "call" && !read.arguments.some((a) => a.spread)) {
        const localFn = programCallee(read);
        if (
            localFn &&
            !localFn.async &&
            !localFn.generator &&
            localFn.body.statements.length === 1 &&
            localFn.body.statements[0]!.kind === "return" &&
            localFn.body.statements[0].value &&
            !localFn.parameters.some((p) => p.rest) &&
            read.arguments.every((a) => !hasEffects(a.value, false))
        ) {
            const bound = new Map<IrLocal, GenerationValue>();
            for (let i = 0; i < localFn.parameters.length; i++) {
                const param = localFn.parameters[i]!;
                const arg = read.arguments[i];
                let val: GenerationValue | typeof UNKNOWN_AT_GENERATION =
                    undefined;
                if (arg) {
                    val = closedGenerationValue(arg.value, checker);
                }
                if (val === undefined && param.initializer) {
                    val = withPathValues(bound, () =>
                        closedGenerationValue(param.initializer!, checker),
                    );
                }
                if (val !== UNKNOWN_AT_GENERATION) bound.set(param.local, val);
            }
            const res = withPathValues(bound, () =>
                closedGenerationValue(
                    localFn.body.statements[0]!.kind === "return"
                        ? localFn.body.statements[0].value!
                        : read,
                    checker,
                ),
            );
            if (res !== UNKNOWN_AT_GENERATION) return res;
        }
    }
    const builder = closedBuilder(read);
    if (!builder) return UNKNOWN_AT_GENERATION;
    const argValues: GenerationValue[] = [];
    let partialUnread: Map<number, readonly (readonly string[])[]> | undefined;
    for (const [index, argument] of builder.arguments.entries()) {
        const val = closedGenerationValue(argument.value, checker);
        if (val !== UNKNOWN_AT_GENERATION) {
            argValues.push(val);
            continue;
        }
        const onPath = pathMember(argument.value);
        if (
            onPath &&
            isPartialRecord(onPath.value) &&
            isGenerationRecord(onPath.value)
        ) {
            const argAt = unview(argument.value);
            const partial = partialExecutedArgument(
                onPath.value,
                argument.value.type,
                checker,
                argAt.kind === "local" ? argAt.local.type : argAt.type,
            );
            if (partial) {
                argValues.push(partial.arg);
                if (partial.unreadLanes.length > 0) {
                    partialUnread ??= new Map();
                    partialUnread.set(index, partial.unreadLanes);
                }
                continue;
            }
        }
        return UNKNOWN_AT_GENERATION;
    }
    try {
        const value = closedCallValue(read, checker, argValues, partialUnread);
        if (value === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        return toGenerationValue(value);
    } catch (error) {
        if (error instanceof CompileError || error instanceof IrRefusal)
            return UNKNOWN_AT_GENERATION;
        throw error;
    }
}

/**
 * A shader source's value at generation: what generation knows of it, or
 * else the text a closed builder (`closedBuilder`) returns over arguments
 * generation knows (`closedGenerationValue`); `UNKNOWN_AT_GENERATION` otherwise.
 */
export function shaderSourceValue(
    source: IrExpression,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    return closedGenerationValue(source, checker);
}

/**
 * What a closed builder (`closedBuilder`) returns over arguments generation
 * knows, or over `values`, one for each argument (a value one path takes),
 * run once per builder and arguments; `UNKNOWN_AT_GENERATION` for another
 * expression.
 */
export function closedCallValue(
    source: IrExpression,
    checker: ts.TypeChecker,
    values?: readonly GenerationValue[],
    unreadByIndex?: ReadonlyMap<number, readonly (readonly string[])[]>,
): unknown {
    const builder = closedBuilder(source);
    if (!builder) return UNKNOWN_AT_GENERATION;
    const args: (ExecutedArgument | undefined)[] = [];
    for (const [index, argument] of builder.arguments.entries()) {
        const value = values ? values[index] : generationValue(argument.value);
        if (value === UNKNOWN_AT_GENERATION) return value;
        const plain = value === undefined ? undefined : executedArgument(value);
        if (plain === NOT_PLAIN) return UNKNOWN_AT_GENERATION;
        args.push(plain);
    }
    const unreadKey = unreadByIndex
        ? JSON.stringify([...unreadByIndex.entries()])
        : "";
    const key = unreadKey
        ? `${JSON.stringify(args)}::${unreadKey}`
        : JSON.stringify(args);
    let runs = builderRuns.get(builder.declaration);
    if (!runs)
        builderRuns.set(
            builder.declaration,
            (runs = new Map<string, BuilderRunResult>()),
        );
    if (!runs.has(key)) {
        try {
            const unreadNumbers =
                unreadByIndex && unreadByIndex.size > 0
                    ? new Map(
                          [...unreadByIndex].map(([index, lanes]) => [
                              index,
                              {
                                  lanes,
                                  message:
                                      "a run-time field of a partial argument",
                              },
                          ]),
                      )
                    : undefined;
            runs.set(key, {
                ok: true,
                value: executeApplicationFunction(
                    builderContext(checker).run(
                        unreadNumbers ? { unreadNumbers } : undefined,
                    ),
                    builder.declaration,
                    args,
                    builder.label,
                ),
            });
        } catch (error) {
            if (error instanceof CompileError || error instanceof IrRefusal) {
                runs.set(key, { ok: false, error });
            } else {
                throw error;
            }
        }
    }
    const cached = runs.get(key)!;
    if (!cached.ok) throw cached.error;
    return cached.value;
}

type BuilderRunResult =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: unknown };

/** A closed builder's result (or refusal), by declaration and arguments: the realm is fresh, so one run is every run. */
const builderRuns = new WeakMap<ts.Node, Map<string, BuilderRunResult>>();

/**
 * Each `createShaderMaterial` stage that is a closed builder's call
 * becomes its text: the text the builder returns over arguments generation
 * knows (`shaderSourceValue`), or, where it passes as a local never
 * reassigned a number only the run knows, the text of two runs through the
 * shared owner (`runShaderSourceBuilder`) whose holes read lifted uniforms
 * (`liftShaderSourceHoles`); each lifted uniform's value, the number its
 * formatted text denotes, joins the creation's `uniforms` literal
 * (`liftedUniformName`), which the creation writes. A builder whose
 * argument generation knows only per call stays as written.
 */
export function liftShaderSourceBuilders(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const builders = new Set<IrFunction>();
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (expression.kind !== "call") return undefined;
            const opName = engineCallName(expression);
            const isEffect =
                opName === "createEffectWrapper" ||
                opName === "createUniformEffectWrapper";
            if (opName !== "createShaderMaterial" && !isEffect)
                return undefined;
            const argIndex = isEffect ? 1 : 0;
            const argument = expression.arguments[argIndex];
            if (!argument || argument.spread) return undefined;
            const options = unview(argument.value);
            if (options.kind !== "object" && options.kind !== "object-members")
                return undefined;
            const stageNames: readonly (readonly [ShaderStage, string])[] =
                isEffect ? [["fragment", "fragmentWGSL"]] : STAGE_SOURCES;
            const values: IrExpression[] = [];
            let folded = false;
            const foldField = (
                stage: ShaderStage,
                source: IrExpression,
            ): IrExpression | undefined => {
                if (generationValue(source) !== UNKNOWN_AT_GENERATION)
                    return undefined;
                const builder = closedBuilder(source);
                const known = shaderSourceValue(source, checker);
                const lifted =
                    known === UNKNOWN_AT_GENERATION && builder && !isEffect
                        ? liftedStage(builder, stage, checker)
                        : undefined;
                const templateLifted =
                    known === UNKNOWN_AT_GENERATION && !lifted && !isEffect
                        ? liftedTemplateStage(source, stage, checker, builders)
                        : undefined;
                const text =
                    lifted?.source ??
                    templateLifted?.source ??
                    (typeof known === "string" ? known : undefined);
                if (text === undefined && !templateLifted?.expr)
                    return undefined;
                values.push(
                    ...(lifted?.values ?? []),
                    ...(templateLifted?.values ?? []),
                );
                if (builder) builders.add(builder.function);
                folded = true;
                if (text !== undefined) {
                    return {
                        node: source.node,
                        type: source.type,
                        kind: "constant",
                        value: text,
                    };
                }
                return templateLifted!.expr!;
            };
            let nextOptions: IrExpression;
            if (options.kind === "object") {
                const fields = [...options.fields];
                for (const [stage, name] of stageNames) {
                    const index = options.layout.fields.findIndex(
                        (field) => field.name === name,
                    );
                    const source = options.fields[index];
                    if (!source) continue;
                    const replacement = foldField(stage, source);
                    if (replacement) fields[index] = replacement;
                }
                if (!folded) return undefined;
                if (values.length > 0) {
                    const at = options.layout.fields.findIndex(
                        (field) => field.name === "uniforms",
                    );
                    const uniforms = options.fields[at];
                    const list = uniforms && unview(uniforms);
                    if (list?.kind !== "array")
                        return refuse(
                            uniforms?.node ?? options.node,
                            "A shader stage spelling a run-time number lifts it into the material's uniforms, which are an array literal here.",
                        );
                    fields[at] = {
                        ...list,
                        elements: [
                            ...list.elements,
                            ...values.map((value) => ({
                                spread: false,
                                value,
                            })),
                        ],
                    };
                }
                nextOptions = { ...options, fields };
            } else {
                const members = options.members.map((member) => {
                    if (member.kind !== "field") return member;
                    const fieldName = options.layout.fields[member.field]?.name;
                    const stage = stageNames.find(
                        ([, name]) => name === fieldName,
                    )?.[0];
                    if (!stage) return member;
                    const replacement = foldField(stage, member.value);
                    return replacement
                        ? { ...member, value: replacement }
                        : member;
                });
                if (!folded) return undefined;
                if (values.length > 0) {
                    const at = members.findIndex(
                        (m) =>
                            m.kind === "field" &&
                            options.layout.fields[m.field]?.name === "uniforms",
                    );
                    const uniformMember = at >= 0 ? members[at] : undefined;
                    const list =
                        uniformMember?.kind === "field"
                            ? unview(uniformMember.value)
                            : undefined;
                    if (list?.kind !== "array")
                        return refuse(
                            (uniformMember?.kind === "field"
                                ? uniformMember.value.node
                                : undefined) ?? options.node,
                            "A shader stage spelling a run-time number lifts it into the material's uniforms, which are an array literal here.",
                        );
                    members[at] = {
                        ...uniformMember!,
                        kind: "field",
                        field: (
                            uniformMember as { kind: "field"; field: number }
                        ).field,
                        value: {
                            ...list,
                            elements: [
                                ...list.elements,
                                ...values.map((value) => ({
                                    spread: false,
                                    value,
                                })),
                            ],
                        },
                    };
                }
                nextOptions = { ...options, members };
            }
            const value =
                argument.value.kind === "view"
                    ? { ...argument.value, value: nextOptions }
                    : nextOptions;
            const args = [...expression.arguments];
            args[argIndex] = { spread: false, value };
            return { ...expression, arguments: args };
        });
    dropUnreadBuilders(program, builders);
}

/**
 * Removes each folded builder a module-scope `const` holds that nothing
 * reads any more: its declaration and the function. A function
 * declaration nothing calls goes with the others (`dropUncalledDeclarations`).
 */
function dropUnreadBuilders(
    program: IrProgram,
    builders: ReadonlySet<IrFunction>,
): void {
    const holders = new Map<IrLocal, IrFunction>();
    const reads = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "local") reads.add(expression.local);
            },
            (statement) => {
                const closure =
                    statement.kind === "declare" && statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                if (
                    statement.kind === "declare" &&
                    closure?.kind === "closure" &&
                    builders.has(closure.function) &&
                    !statement.local.reassigned
                )
                    holders.set(statement.local, closure.function);
            },
        );
    const unread = new Set(
        [...holders.keys()].filter((local) => !reads.has(local)),
    );
    for (const fn of program.functions) {
        for (const local of unread) {
            const at = fn.captures.indexOf(local);
            if (at >= 0) fn.captures.splice(at, 1);
        }
        const dropped: IrExpression[] = [];
        for (const removed of rewriteBlocks(fn.body, (statement) =>
            statement.kind === "declare" && unread.has(statement.local)
                ? null
                : undefined,
        ))
            if (removed.kind === "declare" && removed.initializer) {
                fn.locals.splice(fn.locals.indexOf(removed.local), 1);
                dropped.push(removed.initializer);
            }
        dropUnreachedFunctions(program, dropped);
    }
}

/**
 * A stage's closed builder run over its arguments, the numbers generation
 * does not know (a local never reassigned) as holes: its lifted text and,
 * per uniform it reads, the value the creation writes. Undefined for a
 * stage that is no such call.
 */
/**
 * Lifts a template literal (or `wgsl` tagged template) whose interpolations
 * are statically known strings/primitives or closed builders taking pure
 * run-time number arguments (lifted via `liftedStage`).
 */
let activeReachingExpressions: ReadonlyMap<IrLocal, IrExpression> | undefined;

/**
 * Exposes the reaching IR expressions of locals (including reassigned `let`
 * locals whose control flow settled before a creation site) to shader-stage
 * lifting within `run`.
 */
export function withReachingExpressions<T>(
    expressions: ReadonlyMap<IrLocal, IrExpression>,
    run: () => T,
): T {
    const previous = activeReachingExpressions;
    activeReachingExpressions = previous
        ? new Map([...previous, ...expressions])
        : expressions;
    try {
        return run();
    } finally {
        activeReachingExpressions = previous;
    }
}

function reachingExpression(local: IrLocal): IrExpression | undefined {
    return (
        activeReachingExpressions?.get(local) ??
        (!local.reassigned ? localInitializer(local) : undefined)
    );
}

/**
 * Extracts the IR expression returned for property `name` of a call to a pure
 * record-returning helper (e.g. `lane.instanceSeedPrelude` where
 * `const lane = glbSurfaceInstanceLaneSources(...)`), substituting the helper's
 * parameters/locals with the call's arguments so runtime shader builders inside
 * the returned field can be lifted.
 */
function returnedPropertyExpression(
    source: IrExpression,
    name: string,
    checker: ts.TypeChecker,
    depth = 0,
): IrExpression | undefined {
    if (depth > 4) return undefined;
    const read = unview(source);
    if (read.kind === "local") {
        const init = reachingExpression(read.local);
        if (init)
            return returnedPropertyExpression(init, name, checker, depth + 1);
    }
    if (read.kind === "object") {
        const idx = read.layout.fields.findIndex((f) => f.name === name);
        return idx >= 0 ? read.fields[idx] : undefined;
    }
    if (read.kind === "object-members") {
        let found: IrExpression | undefined;
        for (const m of read.members) {
            if (
                m.kind === "field" &&
                read.layout.fields[m.field]?.name === name
            )
                found = m.value;
            else if (m.kind === "spread") found = undefined;
        }
        if (found) return found;
    }
    if (read.kind === "call" && !read.arguments.some((a) => a.spread)) {
        const fn = programCallee(read);
        if (!fn || fn.async || fn.generator || fn.body.statements.length > 24)
            return undefined;
        const exprSubs = new Map<IrLocal, IrExpression>();
        const boundVals = bindCallArguments(
            fn,
            read.arguments,
            (expr) => closedArgValue(expr, checker),
            (param, arg, initializer) => {
                if (arg) exprSubs.set(param, arg);
                else if (initializer)
                    exprSubs.set(
                        param,
                        substituteLocals(initializer, exprSubs),
                    );
            },
        );
        if (!boundVals) return undefined;
        const res = withPathValues(boundVals, () =>
            evalPureCallee(fn.body, boundVals, {
                onReturn: (value) => {
                    const fieldExpr = value
                        ? returnedPropertyExpression(
                              value,
                              name,
                              checker,
                              depth + 1,
                          )
                        : undefined;
                    return fieldExpr
                        ? substituteLocals(fieldExpr, exprSubs)
                        : undefined;
                },
                evalTest: (test) => closedEvalTest(test, checker),
                evalDeclare: (local, initializer) => {
                    if (!initializer) return false;
                    const initVal = closedGenerationValue(initializer, checker);
                    if (initVal !== UNKNOWN_AT_GENERATION)
                        boundVals.set(local, initVal);
                    exprSubs.set(
                        local,
                        substituteLocals(initializer, exprSubs),
                    );
                    return true;
                },
            }),
        );
        if (res?.returned) return res.value;
    }
    return undefined;
}

function liftedTemplateStage(
    source: IrExpression,
    stage: ShaderStage,
    checker: ts.TypeChecker,
    builders: Set<IrFunction>,
    seenLocals: Set<IrLocal> = new Set(),
    startIndex = 0,
):
    | {
          readonly source?: string;
          readonly expr?: IrExpression;
          readonly values: readonly IrExpression[];
      }
    | undefined {
    const read = unview(source);
    if (read.kind === "property" && !read.optional) {
        const resolved = returnedPropertyExpression(
            read.object,
            read.name,
            checker,
        );
        if (resolved)
            return liftedTemplateStage(
                resolved,
                stage,
                checker,
                builders,
                seenLocals,
            );
    }
    if (read.kind === "local" && !seenLocals.has(read.local)) {
        const init = reachingExpression(read.local);
        if (init) {
            seenLocals.add(read.local);
            try {
                return liftedTemplateStage(
                    init,
                    stage,
                    checker,
                    builders,
                    seenLocals,
                    startIndex,
                );
            } finally {
                seenLocals.delete(read.local);
            }
        }
    }
    if (read.kind === "conditional") {
        const taken = settledTest(read.test, false);
        if (taken !== undefined)
            return liftedTemplateStage(
                taken ? read.then : read.otherwise,
                stage,
                checker,
                builders,
                seenLocals,
            );
        return undefined;
    }
    if (
        read.kind !== "template" &&
        !(read.kind === "tagged-template" && pinnedWgslTemplate(read))
    )
        return undefined;
    let out = read.strings[0] ?? "";
    let allKnown = true;
    const nextValues: IrExpression[] = [];
    const values: IrExpression[] = [];
    for (let i = 0; i < read.values.length; i++) {
        const part = read.values[i]!;
        const known = closedGenerationValue(part, checker);
        if (
            typeof known === "string" ||
            typeof known === "number" ||
            typeof known === "boolean"
        ) {
            const text = String(known);
            if (allKnown) out += text + (read.strings[i + 1] ?? "");
            nextValues.push({
                node: part.node,
                type: checker.getStringType(),
                kind: "constant",
                value: text,
            });
            continue;
        }
        const nested = liftedTemplateStage(
            part,
            stage,
            checker,
            builders,
            seenLocals,
            startIndex + values.length,
        );
        if (nested) {
            values.push(...nested.values);
            if (nested.source !== undefined) {
                if (allKnown)
                    out += nested.source + (read.strings[i + 1] ?? "");
                nextValues.push({
                    node: part.node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: nested.source,
                });
            } else {
                allKnown = false;
                nextValues.push(nested.expr!);
            }
            continue;
        }
        const partAt = unview(part);
        let unwrappedPart =
            partAt.kind === "local"
                ? (reachingExpression(partAt.local) ?? part)
                : part;
        const unwrappedAt = unview(unwrappedPart);
        if (unwrappedAt.kind === "property" && !unwrappedAt.optional) {
            const propExpr = returnedPropertyExpression(
                unwrappedAt.object,
                unwrappedAt.name,
                checker,
            );
            if (propExpr) unwrappedPart = propExpr;
        }
        const builder = closedBuilder(unwrappedPart);
        const lifted = builder
            ? liftedStage(builder, stage, checker, startIndex + values.length)
            : undefined;
        if (lifted) {
            builders.add(builder!.function);
            values.push(...lifted.values);
            if (allKnown) out += lifted.source + (read.strings[i + 1] ?? "");
            nextValues.push({
                node: part.node,
                type: checker.getStringType(),
                kind: "constant",
                value: lifted.source,
            });
            continue;
        }
        // Single-variant (0-guard) symbolic builder lifting (e.g. `woodPlankToneWgsl(1 - d, 1 + d)`).
        const symbolic = liftedBuilderVariants(unwrappedPart, checker, 1);
        if (
            symbolic?.length === 1 &&
            symbolic[0]!.guards.length === 0 &&
            symbolic[0]!.holes.length > 0
        ) {
            const v = symbolic[0]!;
            const variantLifted = liftVariantWgslHoles(
                stage,
                v.run0,
                v.run1,
                v.holes,
                startIndex + values.length,
            );
            if (variantLifted) {
                const holeValues = variantLifted.uniformNames.map(
                    (uName, hi) => {
                        const hole = v.holes[variantLifted.holeIndices[hi]!]!;
                        const val = formattedLiftedHoleValue(hole, checker);
                        registerLiftedUniform(val, uName);
                        return val;
                    },
                );
                if (builder) builders.add(builder.function);
                values.push(...holeValues);
                if (allKnown)
                    out += variantLifted.source + (read.strings[i + 1] ?? "");
                nextValues.push({
                    node: part.node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: variantLifted.source,
                });
                continue;
            }
        }
        allKnown = false;
        nextValues.push(part);
    }
    if (values.length === 0) return undefined;
    if (allKnown) return { source: out, values };
    const rewritten: IrExpression = { ...read, values: nextValues };
    return {
        expr:
            source.kind === "view"
                ? { ...source, value: rewritten }
                : rewritten,
        values,
    };
}

/**
 * Lifts a stage expression (`vertexSource` or `fragmentSource`) whose runtime
 * numeric parameters or partial-record numeric lanes are formatted into WGSL,
 * under the current `pathValues`, returning the static WGSL text and lifted
 * uniform value expressions (already registered via `liftedUniforms`).
 */
export function liftShaderStageExpression(
    source: IrExpression,
    stage: ShaderStage,
    checker: ts.TypeChecker,
    startIndex = 0,
):
    | { readonly source: string; readonly values: readonly IrExpression[] }
    | undefined {
    const builder = closedBuilder(source);
    if (builder) return liftedStage(builder, stage, checker, startIndex);
    const lifted = liftedTemplateStage(
        source,
        stage,
        checker,
        new Set(),
        new Set(),
        startIndex,
    );
    if (lifted?.source !== undefined)
        return { source: lifted.source, values: lifted.values };
    return undefined;
}

export interface LiftedStageVariant {
    readonly guards: readonly {
        readonly test: IrExpression;
        readonly truthy: boolean;
    }[];
    readonly source: string;
    readonly values: readonly IrExpression[];
}

/**
 * Lifts a shader stage expression (`vertexSource` or `fragmentSource`) that may
 * contain multi-variant guarded shader builders (e.g. `deckVertexSource(cfg)` or
 * `swayPrelude`), returning one static WGSL string + lifted uniform values per
 * guard combination.
 */
export function liftedTemplateStageVariants(
    source: IrExpression,
    stage: ShaderStage,
    checker: ts.TypeChecker,
    maxVariants = 8,
): readonly LiftedStageVariant[] | undefined {
    const single = liftShaderStageExpression(source, stage, checker);
    if (single)
        return [{ guards: [], source: single.source, values: single.values }];

    interface StagePiece {
        readonly guards: readonly {
            readonly test: IrExpression;
            readonly truthy: boolean;
        }[];
        readonly text: string;
        readonly values: readonly IrExpression[];
    }
    let uniformBase = 0;
    const resolveExpr = (
        expr: IrExpression,
        seen: Set<IrLocal>,
        depth: number,
    ): readonly StagePiece[] | undefined => {
        if (depth > 16) return undefined;
        const known = closedGenerationValue(expr, checker);
        if (
            typeof known === "string" ||
            typeof known === "number" ||
            typeof known === "boolean"
        )
            return [{ guards: [], text: String(known), values: [] }];
        const read = unview(expr);
        if (read.kind === "property" && !read.optional) {
            const propExpr = returnedPropertyExpression(
                read.object,
                read.name,
                checker,
            );
            if (propExpr) return resolveExpr(propExpr, seen, depth + 1);
        }
        if (read.kind === "local" && !seen.has(read.local)) {
            const init = reachingExpression(read.local);
            if (init) {
                seen.add(read.local);
                try {
                    return resolveExpr(init, seen, depth + 1);
                } finally {
                    seen.delete(read.local);
                }
            }
        }
        if (read.kind === "conditional") {
            const taken = settledTest(read.test, false);
            if (taken !== undefined)
                return resolveExpr(
                    taken ? read.then : read.otherwise,
                    seen,
                    depth + 1,
                );
            return undefined;
        }
        if (
            read.kind === "template" ||
            (read.kind === "tagged-template" && pinnedWgslTemplate(read))
        ) {
            let acc: StagePiece[] = [
                { guards: [], text: read.strings[0] ?? "", values: [] },
            ];
            for (let i = 0; i < read.values.length; i++) {
                const sub = resolveExpr(read.values[i]!, seen, depth + 1);
                if (!sub || acc.length * sub.length > maxVariants)
                    return undefined;
                const tail = read.strings[i + 1] ?? "";
                const next: StagePiece[] = [];
                for (const a of acc) {
                    for (const b of sub) {
                        next.push({
                            guards: [...a.guards, ...b.guards],
                            text: a.text + b.text + tail,
                            values: [...a.values, ...b.values],
                        });
                    }
                }
                acc = next;
            }
            return acc;
        }
        if (read.kind === "binary" && read.operator === "+") {
            const left = resolveExpr(read.left, seen, depth + 1);
            const right = resolveExpr(read.right, seen, depth + 1);
            if (!left || !right || left.length * right.length > maxVariants)
                return undefined;
            const next: StagePiece[] = [];
            for (const a of left) {
                for (const b of right) {
                    next.push({
                        guards: [...a.guards, ...b.guards],
                        text: a.text + b.text,
                        values: [...a.values, ...b.values],
                    });
                }
            }
            return next;
        }
        const directSingle = liftShaderStageExpression(
            read,
            stage,
            checker,
            uniformBase,
        );
        if (directSingle) {
            uniformBase += directSingle.values.length;
            return [
                {
                    guards: [],
                    text: directSingle.source,
                    values: directSingle.values,
                },
            ];
        }
        const variants = liftedBuilderVariants(read, checker, maxVariants);
        if (variants && variants.length > 0 && variants.length <= maxVariants) {
            const out: StagePiece[] = [];
            const base = uniformBase;
            let maxUsed = 0;
            for (const v of variants) {
                if (v.holes.length === 0) {
                    out.push({ guards: v.guards, text: v.run0, values: [] });
                    continue;
                }
                const lifted = liftVariantWgslHoles(
                    stage,
                    v.run0,
                    v.run1,
                    v.holes,
                    base,
                );
                if (!lifted) return undefined;
                maxUsed = Math.max(maxUsed, v.holes.length);
                const vals = lifted.uniformNames.map((uName, hi) => {
                    const hole = v.holes[lifted.holeIndices[hi]!]!;
                    const val = formattedLiftedHoleValue(hole, checker);
                    registerLiftedUniform(val, uName);
                    return val;
                });
                out.push({
                    guards: v.guards,
                    text: lifted.source,
                    values: vals,
                });
            }
            uniformBase = base + maxUsed;
            return out;
        }
        return undefined;
    };

    const pieces = resolveExpr(source, new Set(), 0);
    if (!pieces || pieces.length === 0) return undefined;
    return pieces.map((p) => ({
        guards: p.guards,
        source: p.text,
        values: p.values,
    }));
}

function liftedStage(
    builder: NonNullable<ReturnType<typeof closedBuilder>>,
    stage: ShaderStage,
    checker: ts.TypeChecker,
    startIndex = 0,
):
    | { readonly source: string; readonly values: readonly IrExpression[] }
    | undefined {
    const args: (ExecutedArgument | undefined)[] = [];
    const unread = new Map<number, readonly (readonly string[])[]>();
    for (const [index, argument] of builder.arguments.entries()) {
        const value = closedGenerationValue(argument.value, checker);
        if (value === UNKNOWN_AT_GENERATION) {
            const read = unview(argument.value);
            const pureLocal = read.kind === "local" && !read.local.reassigned;
            const pureExpr = !hasEffects(argument.value, false);
            if (
                (pureLocal || pureExpr) &&
                valueKindOf(argument.value.type) === "number"
            ) {
                args.push(0);
                unread.set(index, [[]]);
                continue;
            }
            const onPath = pathMember(argument.value);
            if (
                (pureLocal || pureExpr) &&
                onPath &&
                isPartialRecord(onPath.value) &&
                isGenerationRecord(onPath.value)
            ) {
                const argAt = unview(argument.value);
                const partial = partialExecutedArgument(
                    onPath.value,
                    argument.value.type,
                    checker,
                    argAt.kind === "local" ? argAt.local.type : argAt.type,
                );
                if (
                    partial &&
                    partial.unreadLanes.length > 0 &&
                    partial.allMissingAreNumbers
                ) {
                    const filled: { [name: string]: ExecutedArgument } = {
                        ...partial.arg,
                    };
                    for (const lane of partial.unreadLanes) {
                        if (lane.length === 1) filled[lane[0]!] = 0;
                    }
                    args.push(filled);
                    unread.set(index, partial.unreadLanes);
                    continue;
                }
            }
            return undefined;
        }
        const plain = value === undefined ? undefined : executedArgument(value);
        if (plain === NOT_PLAIN) return undefined;
        args.push(plain);
    }
    if (unread.size === 0) return undefined;
    const context = builderContext(checker);
    const state: ShaderSourceRun = { run: 0, holes: [], admitted: false };
    try {
        const spelled: string[] = [];
        for (const run of [0, 1] as const) {
            state.run = run;
            // The runs spell differently only at holes.
            spelled.push(
                run === 1 && state.holes.length === 0
                    ? spelled[0]!
                    : builtText(
                          builder.call,
                          builder.label,
                          runShaderSourceBuilder(
                              context,
                              context.run,
                              builder.call,
                              builder.declaration,
                              args,
                              unread,
                              state,
                              builder.label,
                          ),
                      ),
            );
        }
        let liftedSource: string;
        let liftedHoles: readonly number[];
        if (startIndex === 0) {
            const lifted = liftShaderSourceHoles(
                context,
                builder.call,
                stage,
                [spelled[0]!, spelled[1]!],
                state.holes,
            );
            liftedSource = lifted.source;
            liftedHoles = lifted.holes;
        } else {
            const lifted = liftWgslNumberHoles(
                [spelled[0]!, spelled[1]!],
                state.holes.map((hole, index) =>
                    shaderSourceHoleSpellings(hole.format, hole.digits, index),
                ),
                (hole) =>
                    `shaderUniforms.${shaderSourceUniformName(stage, startIndex + hole)}`,
            );
            if ("refusal" in lifted) return undefined;
            liftedSource = lifted.source;
            liftedHoles = lifted.holes;
        }
        return {
            source: liftedSource,
            values: liftedHoles.map((index) => {
                const hole = state.holes[index]!;
                const value = formattedNumber(
                    builder.arguments[hole.parameter]!.value,
                    hole,
                    checker,
                );
                liftedUniforms.set(
                    value,
                    shaderSourceUniformName(stage, startIndex + index),
                );
                return value;
            }),
        };
    } catch (error) {
        if (error instanceof CompileError || error instanceof IrRefusal)
            return undefined;
        throw error;
    }
}

/**
 * The number a hole's formatted text denotes: `Number(x.toFixed(d))` or
 * `Number(x.toExponential(d))`, or the number itself where
 * `toExponential()` spells the shortest text that reads back as it.
 */
function formattedNumber(
    argument: IrExpression,
    hole: ShaderSourceHole,
    checker: ts.TypeChecker,
): IrExpression {
    const node = argument.node;
    const number = checker.getNumberType();
    let valueExpr: IrExpression = { ...argument };
    for (const key of hole.lane) {
        valueExpr = {
            node,
            type: number,
            kind: "property",
            object: valueExpr,
            name: key,
            optional: false,
        };
    }
    if (hole.affine) {
        const { scale, offset } = hole.affine;
        const num = (v: number): IrExpression => ({
            node,
            type: number,
            kind: "constant",
            value: v,
        });
        if (scale === -1 && offset !== 0) {
            valueExpr = {
                node,
                type: number,
                kind: "binary",
                operator: "-",
                left: num(offset),
                right: valueExpr,
            };
        } else {
            if (scale === -1) {
                valueExpr = {
                    node,
                    type: number,
                    kind: "unary",
                    operator: "-",
                    operand: valueExpr,
                };
            } else if (scale !== 1) {
                valueExpr = {
                    node,
                    type: number,
                    kind: "binary",
                    operator: "*",
                    left: num(scale),
                    right: valueExpr,
                };
            }
            if (offset !== 0) {
                valueExpr = {
                    node,
                    type: number,
                    kind: "binary",
                    operator: "+",
                    left: valueExpr,
                    right: num(offset),
                };
            }
        }
    }
    if (hole.digits === undefined) return valueExpr;
    return {
        node,
        type: number,
        kind: "call",
        callee: { kind: "intrinsic", name: "Number", optional: false },
        optional: false,
        arguments: [
            {
                spread: false,
                value: {
                    node,
                    type: checker.getStringType(),
                    kind: "call",
                    callee: {
                        kind: "intrinsic",
                        name: `Number.prototype.${hole.format}`,
                        receiver: valueExpr,
                        optional: false,
                    },
                    optional: false,
                    arguments: [
                        {
                            spread: false,
                            value: {
                                node,
                                type: number,
                                kind: "constant",
                                value: hole.digits,
                            },
                        },
                    ],
                },
            },
        ],
    };
}

export interface LiftedHoleSpec {
    readonly expr: IrExpression;
    readonly format: NumberFormat;
    readonly digits: number | undefined;
}

export interface LiftedBuilderVariant {
    readonly guards: readonly {
        readonly test: IrExpression;
        readonly truthy: boolean;
    }[];
    readonly run0: string;
    readonly run1: string;
    readonly holes: readonly LiftedHoleSpec[];
}

function isPureBuilderIntrinsic(name: string): boolean {
    return (
        name.startsWith("Math.") ||
        name.startsWith("Number.") ||
        name === "Number" ||
        name === "String" ||
        name === "Boolean" ||
        name === "isFinite" ||
        name === "isNaN"
    );
}

function isPureUserFunction(
    fn: IrFunction,
    seen: Set<IrFunction> = new Set(),
): boolean {
    if (fn.async || fn.generator) return false;
    if (seen.has(fn)) return false;
    seen.add(fn);
    let pure = true;
    walker(
        (expression) => {
            if (!pure) return;
            if (
                expression.kind === "assign" ||
                expression.kind === "update" ||
                expression.kind === "delete" ||
                expression.kind === "await" ||
                expression.kind === "yield" ||
                expression.kind === "new" ||
                expression.kind === "construct"
            ) {
                pure = false;
                return;
            }
            if (expression.kind === "call") {
                if (engineCallName(expression)) {
                    pure = false;
                    return;
                }
                if (expression.callee.kind === "intrinsic") {
                    if (!isPureBuilderIntrinsic(expression.callee.name))
                        pure = false;
                    return;
                }
                const target = programCallee(expression);
                if (!target || !isPureUserFunction(target, seen)) pure = false;
            }
        },
        (statement) => {
            if (statement.kind === "throw") pure = false;
        },
    ).block(fn.body);
    return pure;
}

function isPureSubstitutedExpr(
    expression: IrExpression,
    forbidden: ReadonlySet<IrLocal>,
): boolean {
    let ok = true;
    walker((node) => {
        if (!ok) return;
        if (node.kind === "local" && forbidden.has(node.local)) {
            ok = false;
            return;
        }
        if (
            node.kind === "assign" ||
            node.kind === "update" ||
            node.kind === "delete" ||
            node.kind === "await" ||
            node.kind === "yield" ||
            node.kind === "new" ||
            node.kind === "construct"
        ) {
            ok = false;
            return;
        }
        if (node.kind === "call") {
            if (engineCallName(node)) {
                ok = false;
                return;
            }
            if (node.callee.kind === "intrinsic") {
                if (!isPureBuilderIntrinsic(node.callee.name)) ok = false;
                return;
            }
            const target = programCallee(node);
            if (!target || !isPureUserFunction(target)) ok = false;
        }
    }).expression(expression);
    return ok;
}

/**
 * Symbolically evaluates a pure straight-line shader source builder call
 * (whose arguments may be runtime objects/numbers) into a finite list of
 * guarded WGSL templates with numeric formatter holes (`wgslFloat`,
 * `toFixed`, `toExponential`).
 */
export function liftedBuilderVariants(
    expression: IrExpression,
    checker: ts.TypeChecker,
    maxVariants = 16,
    callDepth = 0,
): readonly LiftedBuilderVariant[] | undefined {
    if (callDepth > 3) return undefined;
    const builder = closedBuilder(expression);
    if (!builder) return undefined;
    const fn = builder.function;
    const stmts = fn.body.statements;
    if (stmts.length === 0 || stmts.length > 24) return undefined;
    const last = stmts[stmts.length - 1]!;
    if (last.kind !== "return" || !last.value) return undefined;
    const prefix = stmts.slice(0, -1);
    if (
        !prefix.every(
            (s) =>
                (s.kind === "declare" &&
                    !s.local.reassigned &&
                    s.initializer !== undefined) ||
                s.kind === "if",
        )
    )
        return undefined;

    const forbidden = new Set<IrLocal>([
        ...fn.parameters.map((p) => p.local),
        ...fn.locals,
    ]);
    const exprSubs = new Map<IrLocal, IrExpression>();
    const constSubs = new Map<IrLocal, GenerationValue>();
    for (let i = 0; i < fn.parameters.length; i++) {
        const param = fn.parameters[i]!.local;
        const arg = builder.arguments[i]?.value;
        if (arg) {
            exprSubs.set(param, arg);
            const known = closedGenerationValue(arg, checker);
            if (known !== UNKNOWN_AT_GENERATION) {
                constSubs.set(param, known);
            } else {
                const onPath = pathMember(arg);
                if (onPath && isPartialRecord(onPath.value)) {
                    constSubs.set(param, onPath.value);
                } else {
                    const argAt = unview(arg);
                    if (argAt.kind === "object") {
                        const out: Record<string, GenerationValue> = {};
                        for (
                            let fi = 0;
                            fi < argAt.layout.fields.length;
                            fi++
                        ) {
                            const fv = closedGenerationValue(
                                argAt.fields[fi]!,
                                checker,
                            );
                            if (fv !== UNKNOWN_AT_GENERATION)
                                out[argAt.layout.fields[fi]!.name] = fv;
                        }
                        const nonNull = checker.getNonNullableType(param.type);
                        if ((nonNull.flags & ts.TypeFlags.Object) !== 0) {
                            const present = new Set(
                                argAt.layout.fields.map((f) => f.name),
                            );
                            for (const prop of checker.getPropertiesOfType(
                                nonNull,
                            )) {
                                if (!present.has(prop.name))
                                    out[prop.name] = undefined;
                            }
                        }
                        constSubs.set(param, markPartialRecord(out));
                    }
                }
            }
        } else {
            exprSubs.set(param, {
                node: builder.call,
                type: checker.getUndefinedType(),
                kind: "constant",
                value: undefined,
            });
            constSubs.set(param, undefined);
        }
    }

    interface Piece {
        readonly guards: readonly {
            readonly test: IrExpression;
            readonly truthy: boolean;
        }[];
        readonly parts: readonly (string | LiftedHoleSpec)[];
    }
    const pieceSubs = new Map<IrLocal, readonly Piece[]>();
    const context = builderContext(checker);

    const evalPiece = (
        expr: IrExpression,
        depth = 0,
    ): readonly Piece[] | undefined => {
        if (depth > 8) return undefined;
        const known = withPathValues(constSubs, () =>
            closedGenerationValue(expr, checker),
        );
        if (
            typeof known === "string" ||
            typeof known === "number" ||
            typeof known === "boolean"
        )
            return [{ guards: [], parts: [String(known)] }];

        const at = unview(expr);
        if (at.kind === "local" && pieceSubs.has(at.local))
            return pieceSubs.get(at.local);

        if (at.kind === "conditional") {
            const testKnown = withPathValues(constSubs, () =>
                closedGenerationValue(at.test, checker),
            );
            const settled =
                testKnown !== UNKNOWN_AT_GENERATION
                    ? Boolean(testKnown)
                    : withPathValues(constSubs, () =>
                          settledTest(at.test, false),
                      );
            if (settled !== undefined)
                return evalPiece(settled ? at.then : at.otherwise, depth + 1);
            const testExpr = substituteLocals(at.test, exprSubs);
            if (!isPureSubstitutedExpr(testExpr, forbidden)) return undefined;
            const thenPieces = evalPiece(at.then, depth + 1);
            const elsePieces = evalPiece(at.otherwise, depth + 1);
            if (
                !thenPieces ||
                !elsePieces ||
                thenPieces.length + elsePieces.length > maxVariants
            )
                return undefined;
            return [
                ...thenPieces.map((p) => ({
                    guards: [...p.guards, { test: testExpr, truthy: true }],
                    parts: p.parts,
                })),
                ...elsePieces.map((p) => ({
                    guards: [...p.guards, { test: testExpr, truthy: false }],
                    parts: p.parts,
                })),
            ];
        }

        if (
            at.kind === "template" ||
            (at.kind === "tagged-template" && pinnedWgslTemplate(at))
        ) {
            let acc: Piece[] = [{ guards: [], parts: [at.strings[0] ?? ""] }];
            for (let i = 0; i < at.values.length; i++) {
                const sub = evalPiece(at.values[i]!, depth + 1);
                if (!sub || acc.length * sub.length > maxVariants)
                    return undefined;
                const tail = at.strings[i + 1] ?? "";
                const next: Piece[] = [];
                for (const a of acc) {
                    for (const b of sub) {
                        next.push({
                            guards: [...a.guards, ...b.guards],
                            parts: [...a.parts, ...b.parts, tail],
                        });
                    }
                }
                acc = next;
            }
            return acc;
        }

        if (at.kind === "binary" && at.operator === "+") {
            const left = evalPiece(at.left, depth + 1);
            const right = evalPiece(at.right, depth + 1);
            if (!left || !right || left.length * right.length > maxVariants)
                return undefined;
            const combined: Piece[] = [];
            for (const a of left) {
                for (const b of right) {
                    combined.push({
                        guards: [...a.guards, ...b.guards],
                        parts: [...a.parts, ...b.parts],
                    });
                }
            }
            return combined;
        }

        if (at.kind === "call" && !at.arguments.some((a) => a.spread)) {
            if (
                at.callee.kind === "intrinsic" &&
                at.callee.receiver &&
                at.callee.name.startsWith("Number.prototype.")
            ) {
                const method = at.callee.name.slice("Number.prototype.".length);
                const format = numberFormatOf(method);
                if (format === "toFixed" || format === "toExponential") {
                    const digitsArg = at.arguments[0]?.value;
                    const digitsVal = digitsArg
                        ? withPathValues(constSubs, () =>
                              closedGenerationValue(digitsArg, checker),
                          )
                        : undefined;
                    if (
                        digitsArg &&
                        (typeof digitsVal !== "number" ||
                            foldNumberFormat(format, 0, digitsVal) ===
                                undefined)
                    )
                        return undefined;
                    if (
                        format === "toFixed" &&
                        !(typeof digitsVal === "number" && digitsVal >= 1)
                    )
                        return undefined;
                    const numExpr = substituteLocals(
                        at.callee.receiver,
                        exprSubs,
                    );
                    if (
                        valueKindOf(
                            checker.getNonNullableType(at.callee.receiver.type),
                        ) !== "number" ||
                        !isPureSubstitutedExpr(numExpr, forbidden)
                    )
                        return undefined;
                    return [
                        {
                            guards: [],
                            parts: [
                                {
                                    expr: numExpr,
                                    format,
                                    digits:
                                        typeof digitsVal === "number"
                                            ? digitsVal
                                            : undefined,
                                },
                            ],
                        },
                    ];
                }
            }
            const fmtBuilder = closedBuilder(at);
            if (
                fmtBuilder &&
                fmtBuilder.arguments.length === 1 &&
                isPureNumberFormatter(context.run, fmtBuilder.declaration)
            ) {
                const rawArg = fmtBuilder.arguments[0]!.value;
                const numExpr = substituteLocals(rawArg, exprSubs);
                if (
                    valueKindOf(checker.getNonNullableType(rawArg.type)) ===
                        "number" &&
                    isPureSubstitutedExpr(numExpr, forbidden)
                ) {
                    return [
                        {
                            guards: [],
                            parts: [
                                {
                                    expr: numExpr,
                                    format: "toExponential",
                                    digits: undefined,
                                },
                            ],
                        },
                    ];
                }
            }
            if (fmtBuilder && callDepth < 3) {
                const subCall: IrExpression = {
                    ...at,
                    arguments: at.arguments.map((arg) => ({
                        ...arg,
                        value: substituteLocals(arg.value, exprSubs),
                    })),
                };
                const nested = withPathValues(constSubs, () =>
                    liftedBuilderVariants(
                        subCall,
                        checker,
                        maxVariants,
                        callDepth + 1,
                    ),
                );
                if (
                    nested &&
                    nested.length > 0 &&
                    nested.length <= maxVariants
                ) {
                    return nested.map((v) => {
                        if (v.holes.length === 0)
                            return { guards: v.guards, parts: [v.run0] };
                        const parts: (string | LiftedHoleSpec)[] = [];
                        let cursor = 0;
                        let ok = true;
                        for (let hi = 0; hi < v.holes.length; hi++) {
                            const hole = v.holes[hi]!;
                            const [s0] = shaderSourceHoleSpellings(
                                hole.format,
                                hole.digits,
                                hi,
                            );
                            const atIdx = v.run0.indexOf(s0, cursor);
                            if (atIdx < 0) {
                                ok = false;
                                break;
                            }
                            if (atIdx > cursor)
                                parts.push(v.run0.slice(cursor, atIdx));
                            parts.push(hole);
                            cursor = atIdx + s0.length;
                        }
                        if (ok) {
                            if (cursor < v.run0.length)
                                parts.push(v.run0.slice(cursor));
                            return { guards: v.guards, parts };
                        }
                        return { guards: v.guards, parts: [v.run0] };
                    });
                }
            }
        }
        return undefined;
    };

    const toVariant = (piece: Piece): LiftedBuilderVariant => {
        let run0 = "";
        let run1 = "";
        const holes: LiftedHoleSpec[] = [];
        for (const part of piece.parts) {
            if (typeof part === "string") {
                run0 += part;
                run1 += part;
            } else {
                const idx = holes.length;
                holes.push(part);
                const [s0, s1] = shaderSourceHoleSpellings(
                    part.format,
                    part.digits,
                    idx,
                );
                run0 += s0;
                run1 += s1;
            }
        }
        return { guards: piece.guards, run0, run1, holes };
    };

    for (const stmt of prefix) {
        if (stmt.kind === "if") {
            const taken = withPathValues(constSubs, () =>
                settledTest(stmt.test, false),
            );
            if (taken === undefined) return undefined;
            const branch = taken ? stmt.then : stmt.otherwise;
            if (!branch || branch.statements.length === 0) continue;
            const first = branch.statements[0];
            if (
                branch.statements.length === 1 &&
                first?.kind === "return" &&
                first.value
            ) {
                const early = evalPiece(first.value);
                if (!early || early.length === 0) return undefined;
                return early.map(toVariant);
            }
            return undefined;
        }
        if (stmt.kind !== "declare" || !stmt.initializer) return undefined;
        const known = withPathValues(constSubs, () =>
            closedGenerationValue(stmt.initializer!, checker),
        );
        if (known !== UNKNOWN_AT_GENERATION) {
            constSubs.set(stmt.local, known);
            if (
                typeof known === "string" ||
                typeof known === "number" ||
                typeof known === "boolean" ||
                known === null ||
                known === undefined
            ) {
                exprSubs.set(stmt.local, {
                    node: stmt.initializer.node,
                    type: stmt.local.type,
                    kind: "constant",
                    value: known,
                });
                continue;
            }
        }
        const pieces = evalPiece(stmt.initializer);
        if (pieces) {
            pieceSubs.set(stmt.local, pieces);
            continue;
        }
        const sub = substituteLocals(stmt.initializer, exprSubs);
        if (isPureSubstitutedExpr(sub, forbidden)) {
            exprSubs.set(stmt.local, sub);
            continue;
        }
        return undefined;
    }

    const resultPieces = evalPiece(last.value);
    if (!resultPieces || resultPieces.length === 0) return undefined;
    const hasAnyDynamic = resultPieces.some(
        (p) =>
            p.guards.length > 0 ||
            p.parts.some((part) => typeof part !== "string"),
    );
    if (!hasAnyDynamic) return undefined;

    return resultPieces.map(toVariant);
}

/**
 * Validates and lifts a variant's complete WGSL stage strings (`run0`, `run1`)
 * into one static WGSL string reading `shaderUniforms.bblDynamic*`, returning
 * the uniform names and hole indices in uniform order.
 */
export function liftVariantWgslHoles(
    stage: ShaderStage,
    run0: string,
    run1: string,
    holes: readonly LiftedHoleSpec[],
    startIndex: number,
):
    | {
          readonly source: string;
          readonly uniformNames: readonly string[];
          readonly holeIndices: readonly number[];
      }
    | undefined {
    if (holes.length === 0) {
        return { source: run0, uniformNames: [], holeIndices: [] };
    }
    let lifted: ReturnType<typeof liftWgslNumberHoles>;
    try {
        lifted = liftWgslNumberHoles(
            [run0, run1],
            holes.map((hole, index) =>
                shaderSourceHoleSpellings(hole.format, hole.digits, index),
            ),
            (hole) =>
                `shaderUniforms.${shaderSourceUniformName(stage, startIndex + hole)}`,
        );
    } catch {
        return undefined;
    }
    if ("refusal" in lifted) return undefined;
    return {
        source: lifted.source,
        uniformNames: lifted.holes.map((hole) =>
            shaderSourceUniformName(stage, startIndex + hole),
        ),
        holeIndices: lifted.holes,
    };
}

/** Wraps a lifted hole's runtime expression in its `Number(x.toFixed(d))` formatter when needed. */
export function formattedLiftedHoleValue(
    hole: LiftedHoleSpec,
    checker: ts.TypeChecker,
): IrExpression {
    return formattedNumber(
        hole.expr,
        {
            call: hole.expr.node as ts.CallExpression,
            formatter: hole.expr.node as ts.CallExpression,
            parameter: 0,
            lane: [],
            format: hole.format,
            digits: hole.digits,
        },
        checker,
    );
}
