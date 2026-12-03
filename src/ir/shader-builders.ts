/**
 * A shader stage's builder call run at generation, as the entry compiler's
 * `compileShaderSource` runs it: a module-scope function the program calls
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
    liftShaderSourceHoles,
    runShaderSourceBuilder,
    shaderSourceUniformName,
    type ShaderSourceContext,
    type ShaderSourceHole,
    type ShaderSourceRun,
} from "../compiler/shader-source-builder.js";
import { CompilerSymbols } from "../compiler/symbols.js";
import { variableKind, type SupportedFunction } from "../compiler/syntax.js";
import { valueKindOf } from "../compiler/type-facts.js";
import type { ShaderStage } from "../shader-ir.js";
import {
    dropUnreachedFunctions,
    engineCallName,
    generationValue,
    rewriteBlocks,
    isGenerationList,
    programCallee,
    unview,
    UNKNOWN_AT_GENERATION,
    type GenerationValue,
} from "./engine.js";
import type {
    IrArgument,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
} from "./model.js";
import { refuse } from "./refusal.js";
import { rewriteFunction, walkFunction } from "./walk.js";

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

/**
 * What a closed run at generation reads the program through
 * (`executeApplicationFunction`): refusals name the node, and a binding of
 * an enclosing function, which a module-scope function has none of, folds
 * to nothing.
 */
export function closedRunContext(
    checker: ts.TypeChecker,
): ExecutedFunctionContext {
    return {
        checker,
        fail: (node, message) => refuse(node, message),
        foldEnclosing: () => undefined,
    };
}

/**
 * A call of a module-scope function of the program, its parameters plain
 * identifiers and no more arguments than them: a builder a closed run
 * evaluates whole (the entry compiler's `runGenerationCall`).
 */
function closedBuilder(value: IrExpression):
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
    const declaration = moduleScopeFunction(fn.declaration);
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
        const plain =
            member === undefined || name === "__proto__"
                ? NOT_PLAIN
                : executedArgument(member);
        if (plain === NOT_PLAIN) return NOT_PLAIN;
        record[name] = plain;
    }
    return record;
}

/** The text a builder's run returned; refuses anything else. */
function builtText(node: ts.Node, label: string, value: unknown): string {
    return typeof value === "string"
        ? value
        : refuse(node, `${label} returned ${typeof value}, not text.`);
}

/**
 * A shader source's value at generation: what generation knows of it, or
 * else the text a closed builder (`closedBuilder`) returns over arguments
 * generation knows (`closedCallValue`); `UNKNOWN_AT_GENERATION` otherwise.
 */
export function shaderSourceValue(
    source: IrExpression,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const known = generationValue(source);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    const value = closedCallValue(source, checker);
    const builder = closedBuilder(source);
    return value === UNKNOWN_AT_GENERATION || !builder
        ? UNKNOWN_AT_GENERATION
        : builtText(builder.call, builder.label, value);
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
    const key = JSON.stringify(args);
    let runs = builderRuns.get(builder.declaration);
    if (!runs)
        builderRuns.set(
            builder.declaration,
            (runs = new Map<string, unknown>()),
        );
    if (!runs.has(key))
        runs.set(
            key,
            executeApplicationFunction(
                builderContext(checker).run(),
                builder.declaration,
                args,
                builder.label,
            ),
        );
    return runs.get(key);
}

/** A closed builder's result, by declaration and arguments: the realm is fresh, so one run is every run. */
const builderRuns = new WeakMap<ts.Node, Map<string, unknown>>();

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
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "createShaderMaterial" ||
                expression.arguments.length !== 1
            )
                return undefined;
            const [argument] = expression.arguments;
            if (!argument || argument.spread) return undefined;
            const options = unview(argument.value);
            if (options.kind !== "object") return undefined;
            const fields = [...options.fields];
            const values: IrExpression[] = [];
            let folded = false;
            for (const [stage, name] of STAGE_SOURCES) {
                const index = options.layout.fields.findIndex(
                    (field) => field.name === name,
                );
                const source = options.fields[index];
                const builder = source && closedBuilder(source);
                if (
                    !source ||
                    !builder ||
                    generationValue(source) !== UNKNOWN_AT_GENERATION
                )
                    continue;
                const known = shaderSourceValue(source, checker);
                const lifted =
                    known === UNKNOWN_AT_GENERATION
                        ? liftedStage(builder, stage, checker)
                        : undefined;
                const text =
                    lifted?.source ??
                    (typeof known === "string" ? known : undefined);
                if (text === undefined) continue;
                fields[index] = {
                    node: source.node,
                    type: source.type,
                    kind: "constant",
                    value: text,
                };
                values.push(...(lifted?.values ?? []));
                builders.add(builder.function);
                folded = true;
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
                        ...values.map((value) => ({ spread: false, value })),
                    ],
                };
            }
            const object: IrExpression = { ...options, fields };
            const value =
                argument.value.kind === "view"
                    ? { ...argument.value, value: object }
                    : object;
            return { ...expression, arguments: [{ spread: false, value }] };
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
        for (const removed of rewriteBlocks(fn.body, (statement) =>
            statement.kind === "declare" && unread.has(statement.local)
                ? null
                : undefined,
        ))
            if (removed.kind === "declare" && removed.initializer) {
                fn.locals.splice(fn.locals.indexOf(removed.local), 1);
                dropUnreachedFunctions(program, removed.initializer);
            }
    }
}

/**
 * A stage's closed builder run over its arguments, the numbers generation
 * does not know (a local never reassigned) as holes: its lifted text and,
 * per uniform it reads, the value the creation writes. Undefined for a
 * stage that is no such call.
 */
function liftedStage(
    builder: NonNullable<ReturnType<typeof closedBuilder>>,
    stage: ShaderStage,
    checker: ts.TypeChecker,
):
    | { readonly source: string; readonly values: readonly IrExpression[] }
    | undefined {
    const args: (ExecutedArgument | undefined)[] = [];
    const unread = new Map<number, readonly (readonly string[])[]>();
    for (const [index, argument] of builder.arguments.entries()) {
        const value = generationValue(argument.value);
        if (value === UNKNOWN_AT_GENERATION) {
            const read = unview(argument.value);
            if (
                read.kind !== "local" ||
                read.local.reassigned ||
                valueKindOf(argument.value.type) !== "number"
            )
                return undefined;
            args.push(0);
            unread.set(index, [[]]);
            continue;
        }
        const plain = value === undefined ? undefined : executedArgument(value);
        if (plain === NOT_PLAIN) return undefined;
        args.push(plain);
    }
    if (unread.size === 0) return undefined;
    const context = builderContext(checker);
    const state: ShaderSourceRun = { run: 0, holes: [], admitted: false };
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
    const lifted = liftShaderSourceHoles(
        context,
        builder.call,
        stage,
        [spelled[0]!, spelled[1]!],
        state.holes,
    );
    return {
        source: lifted.source,
        values: lifted.holes.map((index) => {
            const hole = state.holes[index]!;
            const value = formattedNumber(
                builder.arguments[hole.parameter]!.value,
                hole,
                checker,
            );
            liftedUniforms.set(value, shaderSourceUniformName(stage, index));
            return value;
        }),
    };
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
    if (hole.digits === undefined) return { ...argument };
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
                        receiver: { ...argument },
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
