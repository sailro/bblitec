/**
 * A shader stage's builder run at generation over arguments with numbers
 * generation does not know.
 *
 * Native pipelines are generated before the program runs, so a stage
 * spelling a run-time number is one pipeline whose material block receives
 * each number when the material is created. The builder runs twice
 * (`runShaderSourceBuilder`), each formatter of such a number spelling a
 * different representative (`shaderSourceSpelling`); the two texts locate
 * the holes (`liftShaderSourceHoles`), each read from the material uniform
 * `shaderSourceUniformName` names, which holds the number its formatted text
 * denotes.
 */
import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { CompileError } from "./compile-error.js";
import {
    executeApplicationFunction,
    type ExecutedArgument,
    type ExecutedFunctionContext,
} from "./executed-application-function.js";
import {
    foldNumberFormat,
    numberFormatOf,
    type NumberFormat,
} from "./number-intrinsics.js";
import {
    isLibraryNumberFormatter,
    namedMember,
    nullishComparison,
    type CompilerSymbols,
} from "./symbols.js";
import {
    sameKeys,
    unwrapExpression,
    type SupportedFunction,
} from "./syntax.js";
import { resolveFunctionDeclaration } from "./user-functions.js";
import { liftWgslNumberHoles, type ShaderStage } from "../shader-ir.js";

/**
 * A run-time number a shader stage's text spells: the builder call, the
 * formatter call of its body that spells the number, and the argument lane
 * the formatter reads.
 */
export interface ShaderSourceHole {
    readonly call: ts.CallExpression;
    readonly formatter: ts.CallExpression;
    readonly parameter: number;
    readonly lane: readonly string[];
    readonly format: NumberFormat;
    readonly digits: number | undefined;
    readonly affine?: { readonly scale: number; readonly offset: number };
}

/**
 * The argument lanes of a builder call generation does not know the
 * numbers of, by argument index: key paths into each argument.
 */
export type UnreadLanes = ReadonlyMap<number, ReadonlyArray<readonly string[]>>;

/**
 * One fold of a shader stage's text: which run, the holes found so far, and
 * whether a builder ran over an argument with holes.
 */
export interface ShaderSourceRun {
    run: 0 | 1;
    readonly holes: ShaderSourceHole[];
    admitted: boolean;
    /** The call whose known numbers are holes too. */
    readonly every?: ts.CallExpression;
}

/** What a builder's run reads the program through. */
export interface ShaderSourceContext {
    readonly checker: ts.TypeChecker;
    readonly symbols: CompilerSymbols;
    fail(node: ts.Node, message: string): never;
}

/**
 * What each run spells a hole's number as before formatting it: distinct
 * per hole and per run, as the two spellings locate holes by.
 */
const SHADER_SOURCE_REPRESENTATIVES = [1.2109375, 3804.6875] as const;

/** The two run spellings locating a hole at `index` (`liftWgslNumberHoles`). */
export function shaderSourceHoleSpellings(
    format: NumberFormat,
    digits: number | undefined,
    index: number,
): readonly [string, string] {
    return [
        foldNumberFormat(
            format,
            SHADER_SOURCE_REPRESENTATIVES[0] * 10 ** index,
            digits,
        )!,
        foldNumberFormat(
            format,
            SHADER_SOURCE_REPRESENTATIVES[1] * 10 ** index,
            digits,
        )!,
    ];
}

/** The literal run `run` spells the hole at `index` with. */
function shaderSourceSpelling(
    hole: ShaderSourceHole,
    index: number,
    run: 0 | 1,
): string {
    return shaderSourceHoleSpellings(hole.format, hole.digits, index)[run];
}

/** The material uniform a stage's hole at `index` reads. */
export function shaderSourceUniformName(
    stage: ShaderStage,
    index: number,
): string {
    return `bblDynamic${stage === "vertex" ? "Vertex" : "Fragment"}${index}`;
}

/**
 * A shader stage's builder run over arguments with numbers generation does
 * not know: each formatter call spelling one, in its body or a local
 * function it hands the number to (`shaderSourceReads`), runs as this run's
 * spelling of that hole, and any other read of such a number refuses.
 * `runContext` is the caller's generation run context with these stand-ins.
 */
export function runShaderSourceBuilder(
    context: ShaderSourceContext,
    runContext: (
        more: Pick<ExecutedFunctionContext, "standInText" | "unreadNumbers">,
    ) => ExecutedFunctionContext,
    call: ts.CallExpression,
    declaration: SupportedFunction,
    args: readonly (ExecutedArgument | undefined)[],
    unread: UnreadLanes,
    state: ShaderSourceRun,
    label: string,
    keys?: readonly string[],
): unknown {
    state.admitted = true;
    const spellings = new Map<ts.Node, string>();
    const reads = shaderSourceReads(context, runContext, declaration, unread);
    for (const found of reads.formatters) {
        let index = state.holes.findIndex(
            (hole) => hole.call === call && hole.formatter === found.formatter,
        );
        if (index < 0) index = state.holes.push({ call, ...found }) - 1;
        spellings.set(
            found.formatter,
            shaderSourceSpelling(state.holes[index]!, index, state.run),
        );
    }
    const message = (index: number): string => {
        const parameter = declaration.parameters[index]!.name;
        return `it reads the run-time number '${parameter.getText()}' other than through a number formatter with literal digits, whose text a shader source's uniform replaces`;
    };
    // A number passed whole has no accessor to refuse a read through:
    // only the formatters it stands in for, the calls it is handed on
    // to and its presence tests may read its parameter.
    if (reads.stray)
        context.fail(
            reads.stray.node,
            `${label} cannot run at generation: ${message(reads.stray.parameter)}.`,
        );
    return executeApplicationFunction(
        runContext({
            standInText: (node) => spellings.get(node),
            unreadNumbers: new Map(
                [...unread].map(([index, lanes]) => [
                    index,
                    {
                        lanes: lanes.filter((lane) => lane.length > 0),
                        message: message(index),
                    },
                ]),
            ),
        }),
        declaration,
        args,
        label,
        keys,
    );
}

/**
 * Where a builder's run reads the run-time numbers of its arguments
 * (`runShaderSourceBuilder`), through its own body and the local
 * functions it hands one of its arguments whole (whose parameter then
 * stands for that argument): each number formatter spelling such a number
 * (`shaderSourceFormatter`), and the first other read of a number passed
 * whole. A presence test of one against `null` or `undefined` is no such
 * read: a lane is a number, present at every run.
 */
function shaderSourceReads(
    context: ShaderSourceContext,
    runContext: (
        more: Pick<ExecutedFunctionContext, "standInText" | "unreadNumbers">,
    ) => ExecutedFunctionContext,
    declaration: SupportedFunction,
    unread: UnreadLanes,
): {
    readonly formatters: Array<Omit<ShaderSourceHole, "call">>;
    readonly stray?: { readonly node: ts.Node; readonly parameter: number };
} {
    const formatters: Array<Omit<ShaderSourceHole, "call">> = [];
    let stray: { node: ts.Node; parameter: number } | undefined;
    const followed = new Map<ts.Node, Set<string>>();
    const whole = (parameter: number): boolean =>
        unread.get(parameter)?.some((lane) => lane.length === 0) ?? false;
    const walk = (
        unit: SupportedFunction,
        bound: ReadonlyMap<ts.Symbol, number>,
    ): void => {
        const key = [...bound.values()].join(",");
        const seen = followed.get(unit) ?? new Set<string>();
        if (!unit.body || seen.has(key)) return;
        followed.set(unit, seen.add(key));
        const boundOf = (node: ts.Node): number | undefined => {
            const symbol = ts.isIdentifier(node)
                ? context.symbols.valueSymbol(node)
                : undefined;
            return symbol === undefined ? undefined : bound.get(symbol);
        };
        // Reads that pass a number on whole or test its presence.
        const allowed = new Set<ts.Node>();
        forEachAnalysisNode(
            unit.body,
            (node) => {
                if (ts.isCallExpression(node)) {
                    const found = shaderSourceFormatter(
                        context,
                        runContext,
                        node,
                        boundOf,
                        unread,
                    );
                    if (found) {
                        formatters.push(found);
                        return "skip";
                    }
                    const callee = unwrapExpression(node.expression);
                    const target = ts.isIdentifier(callee)
                        ? resolveFunctionDeclaration(
                              context.checker,
                              callee,
                              (at, message) => context.fail(at, message),
                          )
                        : undefined;
                    const passed = new Map<ts.Symbol, number>();
                    if (target?.body)
                        node.arguments.forEach((argument, index) => {
                            const read = unwrapExpression(argument);
                            const parameter = boundOf(read);
                            const name = target.parameters[index]?.name;
                            const symbol =
                                name && ts.isIdentifier(name)
                                    ? context.symbols.valueSymbol(name)
                                    : undefined;
                            if (parameter === undefined || !symbol) return;
                            passed.set(symbol, parameter);
                            allowed.add(read);
                        });
                    if (target && passed.size > 0) walk(target, passed);
                }
                const comparison = ts.isBinaryExpression(node)
                    ? nullishComparison(context.checker, node)
                    : undefined;
                const tested =
                    comparison && unwrapExpression(comparison.tested);
                if (tested && boundOf(tested) !== undefined)
                    allowed.add(tested);
                const parameter = boundOf(node);
                if (
                    !stray &&
                    parameter !== undefined &&
                    whole(parameter) &&
                    !allowed.has(node)
                )
                    stray = { node, parameter };
            },
            { types: "skip" },
        );
    };
    walk(
        declaration,
        new Map(
            declaration.parameters.flatMap((parameter, index) => {
                const symbol =
                    unread.has(index) && ts.isIdentifier(parameter.name)
                        ? context.symbols.valueSymbol(parameter.name)
                        : undefined;
                return symbol ? [[symbol, index] as const] : [];
            }),
        ),
    );
    return { formatters, ...(stray ? { stray } : {}) };
}

/** Numeric literal (with optional unary +/-). */
function numericLiteralValue(node: ts.Expression): number | undefined {
    const at = unwrapExpression(node);
    if (ts.isNumericLiteral(at)) return Number(at.text);
    if (
        ts.isPrefixUnaryExpression(at) &&
        (at.operator === ts.SyntaxKind.MinusToken ||
            at.operator === ts.SyntaxKind.PlusToken)
    ) {
        const inner = numericLiteralValue(at.operand);
        if (inner === undefined) return undefined;
        return at.operator === ts.SyntaxKind.MinusToken ? -inner : inner;
    }
    return undefined;
}

/**
 * Matches `<param>[.<key>]*` or a simple affine expression (`c +/- x`, `c * x`, `-x`, `x / c`)
 * over an unread parameter lane.
 */
function linearParameterExpr(
    context: ShaderSourceContext,
    node: ts.Expression,
    boundOf: (node: ts.Node) => number | undefined,
    unread: UnreadLanes,
):
    | {
          readonly parameter: number;
          readonly lane: readonly string[];
          readonly scale: number;
          readonly offset: number;
      }
    | undefined {
    const at = unwrapExpression(node);
    if (ts.isPrefixUnaryExpression(at)) {
        if (at.operator === ts.SyntaxKind.PlusToken)
            return linearParameterExpr(context, at.operand, boundOf, unread);
        if (at.operator === ts.SyntaxKind.MinusToken) {
            const inner = linearParameterExpr(
                context,
                at.operand,
                boundOf,
                unread,
            );
            return (
                inner && {
                    ...inner,
                    scale: -inner.scale,
                    offset: -inner.offset,
                }
            );
        }
        return undefined;
    }
    if (ts.isBinaryExpression(at)) {
        const op = at.operatorToken.kind;
        const lc = numericLiteralValue(at.left);
        const rc = numericLiteralValue(at.right);
        if (op === ts.SyntaxKind.PlusToken) {
            if (lc !== undefined) {
                const r = linearParameterExpr(
                    context,
                    at.right,
                    boundOf,
                    unread,
                );
                return r && { ...r, offset: r.offset + lc };
            }
            if (rc !== undefined) {
                const l = linearParameterExpr(
                    context,
                    at.left,
                    boundOf,
                    unread,
                );
                return l && { ...l, offset: l.offset + rc };
            }
            return undefined;
        }
        if (op === ts.SyntaxKind.MinusToken) {
            if (lc !== undefined) {
                const r = linearParameterExpr(
                    context,
                    at.right,
                    boundOf,
                    unread,
                );
                return r && { ...r, scale: -r.scale, offset: lc - r.offset };
            }
            if (rc !== undefined) {
                const l = linearParameterExpr(
                    context,
                    at.left,
                    boundOf,
                    unread,
                );
                return l && { ...l, offset: l.offset - rc };
            }
            return undefined;
        }
        if (op === ts.SyntaxKind.AsteriskToken) {
            if (lc !== undefined && lc !== 0) {
                const r = linearParameterExpr(
                    context,
                    at.right,
                    boundOf,
                    unread,
                );
                return (
                    r && {
                        ...r,
                        scale: r.scale * lc,
                        offset: r.offset * lc,
                    }
                );
            }
            if (rc !== undefined && rc !== 0) {
                const l = linearParameterExpr(
                    context,
                    at.left,
                    boundOf,
                    unread,
                );
                return (
                    l && {
                        ...l,
                        scale: l.scale * rc,
                        offset: l.offset * rc,
                    }
                );
            }
            return undefined;
        }
        if (op === ts.SyntaxKind.SlashToken && rc !== undefined && rc !== 0) {
            const l = linearParameterExpr(context, at.left, boundOf, unread);
            return l && { ...l, scale: l.scale / rc, offset: l.offset / rc };
        }
        return undefined;
    }
    const lane: string[] = [];
    let receiver = at;
    for (
        let access = namedMember(context.checker, receiver);
        access && !ts.isOptionalChain(access.access);
        access = namedMember(context.checker, receiver)
    ) {
        lane.unshift(access.name);
        receiver = unwrapExpression(access.expression);
    }
    const parameter = boundOf(receiver);
    if (
        parameter === undefined ||
        !unread.get(parameter)?.some((known) => sameKeys(known, lane))
    )
        return undefined;
    return { parameter, lane, scale: 1, offset: 0 };
}

/** Cache of verified identity number-to-float-literal helper formatters (e.g. `wgslF`). */
const pureNumberFormatters = new WeakMap<ts.Node, boolean>();

export function isPureNumberFormatter(
    runContext: (
        more: Pick<ExecutedFunctionContext, "standInText" | "unreadNumbers">,
    ) => ExecutedFunctionContext,
    target: SupportedFunction,
): boolean {
    const cached = pureNumberFormatters.get(target);
    if (cached !== undefined) return cached;
    if (
        !target.body ||
        target.parameters.length !== 1 ||
        target.parameters[0]!.dotDotDotToken
    ) {
        pureNumberFormatters.set(target, false);
        return false;
    }
    const probes = [1.2109375, 3804.6875, -0.375, 2];
    try {
        const ctx = runContext({
            standInText: () => undefined,
            unreadNumbers: new Map(),
        });
        for (const v of probes) {
            const out = executeApplicationFunction(
                ctx,
                target,
                [v],
                "Number formatter",
            );
            if (typeof out !== "string") {
                pureNumberFormatters.set(target, false);
                return false;
            }
            const trimmed = out.trim();
            const parsed = Number(trimmed);
            if (
                !/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed) ||
                !Number.isFinite(parsed) ||
                Math.abs(parsed - v) > 1e-5 * Math.max(1, Math.abs(v))
            ) {
                pureNumberFormatters.set(target, false);
                return false;
            }
        }
        pureNumberFormatters.set(target, true);
        return true;
    } catch {
        pureNumberFormatters.set(target, false);
        return false;
    }
}

/**
 * A library number formatter call spelling a number generation does not
 * know of an argument a parameter `boundOf` stands for:
 * `<parameter>[.<key>]*.toFixed(<digits>)` or `.toExponential(<digits>?)`,
 * with literal digits, or a pure single-argument number formatter helper
 * (`isPureNumberFormatter`) called on a linear expression of an unread
 * parameter, so the text is a float literal for every number.
 */
function shaderSourceFormatter(
    context: ShaderSourceContext,
    runContext: (
        more: Pick<ExecutedFunctionContext, "standInText" | "unreadNumbers">,
    ) => ExecutedFunctionContext,
    node: ts.CallExpression,
    boundOf: (node: ts.Node) => number | undefined,
    unread: UnreadLanes,
): Omit<ShaderSourceHole, "call"> | undefined {
    if (node.questionDotToken) return undefined;
    if (isLibraryNumberFormatter(context.checker, node)) {
        const member = namedMember(
            context.checker,
            unwrapExpression(node.expression),
        )!;
        const linear = linearParameterExpr(
            context,
            member.expression,
            boundOf,
            unread,
        );
        if (!linear) return undefined;
        const format = numberFormatOf(member.name)!;
        const written = node.arguments[0]
            ? unwrapExpression(node.arguments[0])
            : undefined;
        const digits =
            written && ts.isNumericLiteral(written)
                ? Number(written.text)
                : undefined;
        if (
            (written && digits === undefined) ||
            (digits !== undefined &&
                foldNumberFormat(format, 0, digits) === undefined)
        ) {
            context.fail(
                node,
                `A shader source's run-time number formatted by '${node.getText()}' requires literal ${format} digits.`,
            );
        }
        if (
            format === "toPrecision" ||
            (format === "toFixed" && !(digits !== undefined && digits >= 1))
        ) {
            context.fail(
                node,
                `A shader source's run-time number formatted by '${node.getText()}' spells an integer literal for some numbers, whose WGSL type its position decides; toFixed with one or more digits and toExponential spell a float.`,
            );
        }
        return {
            formatter: node,
            parameter: linear.parameter,
            lane: linear.lane,
            format,
            digits,
            ...(linear.scale !== 1 || linear.offset !== 0
                ? { affine: { scale: linear.scale, offset: linear.offset } }
                : {}),
        };
    }
    if (
        node.arguments.length === 1 &&
        !ts.isSpreadElement(node.arguments[0]!)
    ) {
        const callee = unwrapExpression(node.expression);
        if (!ts.isIdentifier(callee)) return undefined;
        const linear = linearParameterExpr(
            context,
            node.arguments[0]!,
            boundOf,
            unread,
        );
        if (!linear) return undefined;
        let target: SupportedFunction | undefined;
        try {
            target = resolveFunctionDeclaration(
                context.checker,
                callee,
                (at, message) => context.fail(at, message),
            );
        } catch {
            return undefined;
        }
        if (target && isPureNumberFormatter(runContext, target)) {
            return {
                formatter: node,
                parameter: linear.parameter,
                lane: linear.lane,
                format: "toExponential",
                digits: undefined,
                ...(linear.scale !== 1 || linear.offset !== 0
                    ? {
                          affine: {
                              scale: linear.scale,
                              offset: linear.offset,
                          },
                      }
                    : {}),
            };
        }
    }
    return undefined;
}

/**
 * A stage's two run texts (`runShaderSourceBuilder`) as one whose holes
 * read their material uniforms (`shaderSourceUniformName`): its source and
 * the index in `holes` of each uniform it reads, in uniform order. Refuses
 * a text that changes beyond the literals spelling its holes, or a hole
 * where WGSL reads no f32 value.
 */
export function liftShaderSourceHoles(
    context: Pick<ShaderSourceContext, "fail">,
    expression: ts.Node,
    stage: ShaderStage,
    spelled: readonly [string, string],
    holes: readonly ShaderSourceHole[],
): { readonly source: string; readonly holes: readonly number[] } {
    let lifted: ReturnType<typeof liftWgslNumberHoles>;
    try {
        lifted = liftWgslNumberHoles(
            spelled,
            holes.map((hole, index) => [
                shaderSourceSpelling(hole, index, 0),
                shaderSourceSpelling(hole, index, 1),
            ]),
            (hole) => `shaderUniforms.${shaderSourceUniformName(stage, hole)}`,
        );
    } catch (error) {
        if (error instanceof CompileError || !(error instanceof Error))
            throw error;
        return context.fail(
            expression,
            `A ${stage} shader source is not WGSL the compiler reads: ${error.message}`,
        );
    }
    if ("refusal" in lifted) {
        const hole = lifted.hole === undefined ? undefined : holes[lifted.hole];
        return context.fail(
            hole?.formatter ?? expression,
            hole
                ? `A ${stage} shader source spells the run-time number '${hole.formatter.getText()}' in ${lifted.refusal}; a material uniform takes its place only where WGSL reads an f32 value in a function body, or as a module-scope 'const NAME: f32 = <number>;'.`
                : `A ${stage} shader source ${lifted.refusal}.`,
        );
    }
    return lifted;
}
