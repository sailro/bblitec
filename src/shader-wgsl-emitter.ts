import {
    emitShaderWgslPrelude,
    type ShaderWgslPreludeSpec,
} from "./shader-material-programs.js";
import type { CompiledBlendState } from "./compiler/types.js";
import { mapShaderModule, shaderSystemUniformType } from "./shader-ir.js";
import type {
    ShaderConstant,
    ShaderEntryPoint,
    ShaderExpression,
    ShaderFunction,
    ShaderIrProgram,
    ShaderPrivate,
    ShaderStage,
    ShaderStatement,
    ShaderStruct,
    ShaderModule,
    ShaderUniformBlockReflection,
} from "./shader-ir.js";

function emitExpression(expression: ShaderExpression): string {
    switch (expression.kind) {
        case "binary":
            return `(${emitExpression(expression.left)} ${expression.operator} ${emitExpression(expression.right)})`;
        case "unary": {
            // A nested unary operand is parenthesized so `-(-x)` never
            // prints as the `--` token.
            const operand = emitExpression(expression.operand);
            return expression.operand.kind === "unary"
                ? `${expression.operator}(${operand})`
                : `${expression.operator}${operand}`;
        }
        case "call":
            return `${expression.name}(${expression.arguments
                .map(emitExpression)
                .join(", ")})`;
        case "construct":
            return `${expression.type}(${expression.arguments
                .map(emitExpression)
                .join(", ")})`;
        case "index": {
            // Indexing binds tighter than a unary operator: `(*p)[0]`.
            const base = emitExpression(expression.expression);
            return `${expression.expression.kind === "unary" ? `(${base})` : base}[${emitExpression(expression.index)}]`;
        }
        case "member":
            return `(${emitExpression(expression.expression)}).${expression.member}`;
        case "number":
            return expression.value;
        case "path":
            return expression.parts.join(".");
    }
}

function emitBlock(
    head: string,
    statements: ShaderStatement[],
    indent: string,
): string[] {
    return [
        `${indent}${head ? `${head} ` : ""}{`,
        ...emitStatements(statements, `${indent}    `),
        `${indent}}`,
    ];
}

function emitIf(
    statement: Extract<ShaderStatement, { kind: "if" }>,
    indent: string,
    head = "if",
): string[] {
    const lines = emitBlock(
        `${head} (${emitExpression(statement.condition)})`,
        statement.statements,
        indent,
    );
    const alternative = statement.alternative;
    if (!alternative) return lines;
    lines.pop();
    const [nested] = alternative;
    if (alternative.length === 1 && nested?.kind === "if") {
        const chained = emitIf(nested, indent, "} else if");
        return [...lines, ...chained];
    }
    return [...lines, ...emitBlock("} else", alternative, indent)];
}

function emitStatements(
    statements: ShaderStatement[],
    indent: string,
): string[] {
    const lines: string[] = [];
    for (const statement of statements) {
        switch (statement.kind) {
            case "assign":
            case "increment":
            case "let":
            case "const":
            case "var":
            case "expression":
                lines.push(`${indent}${emitSimpleStatement(statement)};`);
                break;
            case "discard":
            case "break":
            case "continue":
                lines.push(`${indent}${statement.kind};`);
                break;
            case "if":
                lines.push(...emitIf(statement, indent));
                break;
            case "for":
                lines.push(
                    ...emitBlock(
                        `for (${statement.initializer ? emitSimpleStatement(statement.initializer) : ""}; ${statement.condition ? emitExpression(statement.condition) : ""}; ${statement.update ? emitSimpleStatement(statement.update) : ""})`,
                        statement.statements,
                        indent,
                    ),
                );
                break;
            case "while":
                lines.push(
                    ...emitBlock(
                        `while (${emitExpression(statement.condition)})`,
                        statement.statements,
                        indent,
                    ),
                );
                break;
            case "loop": {
                const body = [...statement.statements];
                const loop = emitBlock("loop", body, indent);
                if (statement.continuing || statement.breakIf) {
                    const inner = `${indent}    `;
                    loop.splice(
                        loop.length - 1,
                        0,
                        `${inner}continuing {`,
                        ...emitStatements(
                            statement.continuing ?? [],
                            `${inner}    `,
                        ),
                        ...(statement.breakIf
                            ? [
                                  `${inner}    break if ${emitExpression(statement.breakIf)};`,
                              ]
                            : []),
                        `${inner}}`,
                    );
                }
                lines.push(...loop);
                break;
            }
            case "switch":
                lines.push(
                    `${indent}switch (${emitExpression(statement.selector)}) {`,
                    ...statement.clauses.flatMap((clause) =>
                        emitBlock(
                            clause.selectors.length === 1 &&
                                clause.selectors[0] === "default"
                                ? "default:"
                                : `case ${clause.selectors
                                      .map((selector) =>
                                          selector === "default"
                                              ? selector
                                              : emitExpression(selector),
                                      )
                                      .join(", ")}:`,
                            clause.statements,
                            `${indent}    `,
                        ),
                    ),
                    `${indent}}`,
                );
                break;
            case "block":
                lines.push(...emitBlock("", statement.statements, indent));
                break;
            case "return":
                lines.push(
                    `${indent}return${statement.value ? ` ${emitExpression(statement.value)}` : ""};`,
                );
                break;
            case "assert":
                lines.push(
                    `${indent}const_assert ${emitExpression(statement.value)};`,
                );
                break;
        }
    }
    return lines;
}

/** A statement a `for` header can carry, without its `;`. */
function emitSimpleStatement(statement: ShaderStatement): string {
    switch (statement.kind) {
        case "let":
        case "const":
        case "var":
            return `${statement.kind} ${statement.name}${statement.type ? `: ${statement.type}` : ""}${statement.value ? ` = ${emitExpression(statement.value)}` : ""}`;
        case "assign":
            return `${emitExpression(statement.target)} ${statement.operator ?? "="} ${emitExpression(statement.value)}`;
        case "increment":
            return `${emitExpression(statement.target)}${statement.operator}`;
        case "expression":
            return emitExpression(statement.value);
        default:
            throw new Error(
                `WGSL ${statement.kind} statement cannot stand in a for header.`,
            );
    }
}

export function emitWgslStatements(
    statements: ShaderStatement[],
    indent = "    ",
): string {
    return emitStatements(statements, indent).join("\n");
}

export function emitWgslFunction(fn: ShaderFunction): string {
    return [
        `fn ${fn.name}(${fn.parameters.map((parameter) => `${parameter.name}: ${parameter.type}`).join(", ")})${fn.returnType ? ` -> ${fn.returnType}` : ""} {`,
        ...emitStatements(fn.statements, "    "),
        "}",
    ].join("\n");
}

function emitConstant(constant: ShaderConstant): string {
    return `const ${constant.name}${constant.type ? `: ${constant.type}` : ""} = ${emitExpression(constant.value)};`;
}

function emitPrivate(variable: ShaderPrivate): string {
    return `var<private> ${variable.name}: ${variable.type}${variable.value ? ` = ${emitExpression(variable.value)}` : ""};`;
}

/** A module's constants, private variables and helper functions, each block followed by a blank line. */
function emitHelpers(module: ShaderModule): string[] {
    return [
        ...(module.constants?.length
            ? [...module.constants.map(emitConstant), ""]
            : []),
        ...(module.privates?.length
            ? [...module.privates.map(emitPrivate), ""]
            : []),
        ...(module.functions ?? []).flatMap((fn) => [emitWgslFunction(fn), ""]),
    ];
}

function emitStruct(structure: ShaderStruct): string {
    return [
        `struct ${structure.name} {`,
        ...structure.members.map(
            (member) =>
                `    ${memberAttribute(member)}${member.name}: ${member.type},`,
        ),
        "}",
    ].join("\n");
}

function emitEntryPoint(entry: ShaderEntryPoint): string {
    const result = entry.returnType
        ? ` -> ${memberAttribute({ attribute: entry.returnAttribute })}${entry.returnType}`
        : "";
    return [
        `@${entry.stage}`,
        `fn ${entry.name}(${entry.parameters
            .map(
                (parameter) =>
                    `${memberAttribute(parameter)}${parameter.name}: ${parameter.type}`,
            )
            .join(", ")})${result} {`,
        ...emitStatements(entry.statements, "    "),
        "}",
    ].join("\n");
}

/** Emit a complete typed module without inventing or specializing bindings. */
export function emitWgslModule(module: ShaderModule, helpers = ""): string {
    return [
        ...module.structs.map(emitStruct),
        ...(module.bindings ?? []).map(
            (binding) =>
                `@group(${binding.group}) @binding(${binding.binding}) var${binding.addressSpace ? `<${binding.addressSpace}>` : ""} ${binding.name}: ${binding.type};`,
        ),
        helpers,
        ...emitHelpers(module),
        emitEntryPoint(module.entryPoint),
        "",
    ].join("\n");
}

function memberAttribute(member: {
    attribute?: ShaderStruct["members"][number]["attribute"];
}): string {
    if (!member.attribute) return "";
    const location =
        member.attribute.kind === "builtin"
            ? `@builtin(${member.attribute.value}) `
            : `@location(${member.attribute.value}) `;
    return (
        location +
        (member.attribute.interpolation
            ? `@interpolate(${member.attribute.interpolation.join(", ")}) `
            : "")
    );
}

function nativeUniformBlock(
    block: ShaderUniformBlockReflection | undefined,
): ShaderWgslPreludeSpec["uniformBlocks"] {
    if (!block) return [];
    const group = block.stage === "vertex" ? 1 : 3;
    // The caller's own WGSL names these fields, so the struct is written in
    // the order the uniforms were declared rather than in any order of this
    // port's choosing.
    const systemFields = block.systemMatrices.map((name) => ({
        name,
        type: shaderSystemUniformType(name),
    }));
    if (systemFields.length > 0 && block.members.length === 0) {
        return [
            {
                structName: "ShaderSystemUniforms",
                varName: "shaderSystem",
                group,
                binding: 0,
                fields: systemFields,
            },
        ];
    }
    return [
        {
            structName: "ShaderUniforms",
            varName: "shaderUniforms",
            group,
            binding: 0,
            fields: [...systemFields, ...block.members],
        },
    ];
}

/**
 * The native PAL deliberately packs one stage block. Preserve the pin's
 * declaration order in that block and address both of the pin's logical
 * roots -- `shaderSystem.x` and `shaderUniforms.y` -- through the one native
 * binding.
 */
function specializeMixedUniformRoot(
    module: ShaderModule,
    block: ShaderUniformBlockReflection | undefined,
): ShaderModule {
    if (
        !block ||
        block.systemMatrices.length === 0 ||
        block.members.length === 0
    ) {
        return module;
    }
    return mapShaderModule(module, (expression) =>
        expression.kind === "path" && expression.parts[0] === "shaderSystem"
            ? {
                  kind: "path",
                  parts: ["shaderUniforms", ...expression.parts.slice(1)],
              }
            : expression,
    );
}

/**
 * `textureLoad` on an external texture takes no level; on the 2D texture a
 * baked frame binds as, level 0 is the one the frame has.
 */
function specializeExternalTextureLoads(
    module: ShaderModule,
    program: ShaderIrProgram,
): ShaderModule {
    const external = new Set(
        program.reflection.samplerDeclarations
            .filter((decl) => decl.external)
            .map((decl) => decl.name),
    );
    if (external.size === 0) return module;
    return mapShaderModule(module, (expression) => {
        const texture = expression.kind === "call" && expression.arguments[0];
        return expression.kind === "call" &&
            expression.name === "textureLoad" &&
            expression.arguments.length === 2 &&
            texture &&
            texture.kind === "path" &&
            texture.parts.length === 1 &&
            external.has(texture.parts[0]!)
            ? {
                  ...expression,
                  arguments: [
                      ...expression.arguments,
                      { kind: "number", value: "0" },
                  ],
              }
            : expression;
    });
}

/**
 * D3D12 links separately compiled vertex and fragment stages by signature
 * register, and DXC packs interstage rows across all declared outputs. Strip
 * vertex `@location` outputs that the paired fragment stage does not read into
 * a thin stage-output struct so both stages declare identical interstage rows.
 */
function pruneUnusedVertexOutputs(
    vertex: ShaderModule,
    fragment: ShaderModule,
): ShaderModule {
    const returnType = vertex.entryPoint.returnType;
    if (!returnType || vertex.entryPoint.returnAttribute) return vertex;
    const returnStruct = vertex.structs.find(
        (structure) => structure.name === returnType,
    );
    if (!returnStruct) return vertex;
    const fragmentLocations = new Set<number>();
    for (const parameter of fragment.entryPoint.parameters) {
        if (parameter.attribute?.kind === "location") {
            fragmentLocations.add(Number(parameter.attribute.value));
            continue;
        }
        const structure = fragment.structs.find(
            (candidate) => candidate.name === parameter.type,
        );
        for (const member of structure?.members ?? []) {
            if (member.attribute?.kind === "location")
                fragmentLocations.add(Number(member.attribute.value));
        }
    }
    const keptMembers = returnStruct.members.filter(
        (member) =>
            member.attribute?.kind !== "location" ||
            fragmentLocations.has(Number(member.attribute.value)),
    );
    if (keptMembers.length === returnStruct.members.length) return vertex;
    const structNames = new Set(
        vertex.structs.map((structure) => structure.name),
    );
    let stageOutName = "BblStageVertexOutput";
    while (structNames.has(stageOutName)) stageOutName += "_";
    const localName = "bbl_stage_out";
    const rewriteStatements = (
        statements: ShaderStatement[],
    ): ShaderStatement[] =>
        statements.map((statement): ShaderStatement => {
            switch (statement.kind) {
                case "return":
                    if (!statement.value) return statement;
                    return {
                        kind: "block",
                        statements: [
                            {
                                kind: "let",
                                name: localName,
                                value: statement.value,
                            },
                            {
                                kind: "return",
                                value: {
                                    kind: "call",
                                    name: stageOutName,
                                    arguments: keptMembers.map((member) => ({
                                        kind: "member",
                                        expression: {
                                            kind: "path",
                                            parts: [localName],
                                        },
                                        member: member.name,
                                    })),
                                },
                            },
                        ],
                    };
                case "block":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "if":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                        ...(statement.alternative
                            ? {
                                  alternative: rewriteStatements(
                                      statement.alternative,
                                  ),
                              }
                            : {}),
                    };
                case "for":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "while":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "loop":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                        ...(statement.continuing
                            ? {
                                  continuing: rewriteStatements(
                                      statement.continuing,
                                  ),
                              }
                            : {}),
                    };
                case "switch":
                    return {
                        ...statement,
                        clauses: statement.clauses.map((clause) => ({
                            ...clause,
                            statements: rewriteStatements(clause.statements),
                        })),
                    };
                default:
                    return statement;
            }
        });
    const structs: ShaderStruct[] = [
        ...vertex.structs.map((structure) =>
            structure.name === returnStruct.name
                ? {
                      ...structure,
                      members: structure.members.map((member) => ({
                          name: member.name,
                          type: member.type,
                      })),
                  }
                : structure,
        ),
        { name: stageOutName, members: keptMembers },
    ];
    return {
        ...vertex,
        structs,
        entryPoint: {
            ...vertex.entryPoint,
            returnType: stageOutName,
            statements: rewriteStatements(vertex.entryPoint.statements),
        },
    };
}

function statementsHaveDiscard(statements: readonly ShaderStatement[]): boolean {
    for (const statement of statements) {
        switch (statement.kind) {
            case "discard":
                return true;
            case "block":
                if (statementsHaveDiscard(statement.statements)) return true;
                break;
            case "if":
                if (
                    statementsHaveDiscard(statement.statements) ||
                    (statement.alternative &&
                        statementsHaveDiscard(statement.alternative))
                )
                    return true;
                break;
            case "for":
            case "while":
                if (statementsHaveDiscard(statement.statements)) return true;
                break;
            case "loop":
                if (
                    statementsHaveDiscard(statement.statements) ||
                    (statement.continuing &&
                        statementsHaveDiscard(statement.continuing))
                )
                    return true;
                break;
            case "switch":
                if (
                    statement.clauses.some((clause) =>
                        statementsHaveDiscard(clause.statements),
                    )
                )
                    return true;
                break;
            default:
                break;
        }
    }
    return false;
}

function expressionHasSideEffect(expression: ShaderExpression): boolean {
    switch (expression.kind) {
        case "call":
            if (
                expression.name === "textureStore" ||
                expression.name === "storageBarrier" ||
                expression.name === "workgroupBarrier" ||
                expression.name === "textureBarrier" ||
                expression.name.startsWith("atomic")
            )
                return true;
            return expression.arguments.some(expressionHasSideEffect);
        case "construct":
            return expression.arguments.some(expressionHasSideEffect);
        case "binary":
            return (
                expressionHasSideEffect(expression.left) ||
                expressionHasSideEffect(expression.right)
            );
        case "unary":
            return expressionHasSideEffect(expression.operand);
        case "index":
            return (
                expressionHasSideEffect(expression.expression) ||
                expressionHasSideEffect(expression.index)
            );
        case "member":
            return expressionHasSideEffect(expression.expression);
        default:
            return false;
    }
}

function rootPathName(expression: ShaderExpression): string | undefined {
    switch (expression.kind) {
        case "path":
            return expression.parts[0];
        case "member":
            return rootPathName(expression.expression);
        case "index":
            return rootPathName(expression.expression);
        case "unary":
            return rootPathName(expression.operand);
        default:
            return undefined;
    }
}

function statementsHaveSideEffect(
    statements: readonly ShaderStatement[],
    storageBufferNames: ReadonlySet<string>,
): boolean {
    for (const statement of statements) {
        switch (statement.kind) {
            case "assign": {
                const targetRoot = rootPathName(statement.target);
                if (
                    (targetRoot !== undefined &&
                        storageBufferNames.has(targetRoot)) ||
                    expressionHasSideEffect(statement.target) ||
                    expressionHasSideEffect(statement.value)
                )
                    return true;
                break;
            }
            case "increment": {
                const targetRoot = rootPathName(statement.target);
                if (
                    (targetRoot !== undefined &&
                        storageBufferNames.has(targetRoot)) ||
                    expressionHasSideEffect(statement.target)
                )
                    return true;
                break;
            }
            case "expression":
            case "assert":
                if (expressionHasSideEffect(statement.value)) return true;
                break;
            case "let":
            case "const":
                if (expressionHasSideEffect(statement.value)) return true;
                break;
            case "var":
            case "return":
                if (statement.value && expressionHasSideEffect(statement.value))
                    return true;
                break;
            case "block":
                if (
                    statementsHaveSideEffect(
                        statement.statements,
                        storageBufferNames,
                    )
                )
                    return true;
                break;
            case "if":
                if (
                    expressionHasSideEffect(statement.condition) ||
                    statementsHaveSideEffect(
                        statement.statements,
                        storageBufferNames,
                    ) ||
                    (statement.alternative &&
                        statementsHaveSideEffect(
                            statement.alternative,
                            storageBufferNames,
                        ))
                )
                    return true;
                break;
            case "for":
                if (
                    (statement.initializer &&
                        statementsHaveSideEffect(
                            [statement.initializer],
                            storageBufferNames,
                        )) ||
                    (statement.condition &&
                        expressionHasSideEffect(statement.condition)) ||
                    (statement.update &&
                        statementsHaveSideEffect(
                            [statement.update],
                            storageBufferNames,
                        )) ||
                    statementsHaveSideEffect(
                        statement.statements,
                        storageBufferNames,
                    )
                )
                    return true;
                break;
            case "while":
                if (
                    expressionHasSideEffect(statement.condition) ||
                    statementsHaveSideEffect(
                        statement.statements,
                        storageBufferNames,
                    )
                )
                    return true;
                break;
            case "loop":
                if (
                    statementsHaveSideEffect(
                        statement.statements,
                        storageBufferNames,
                    ) ||
                    (statement.continuing &&
                        statementsHaveSideEffect(
                            statement.continuing,
                            storageBufferNames,
                        )) ||
                    (statement.breakIf &&
                        expressionHasSideEffect(statement.breakIf))
                )
                    return true;
                break;
            case "switch":
                if (
                    expressionHasSideEffect(statement.selector) ||
                    statement.clauses.some((clause) =>
                        statementsHaveSideEffect(
                            clause.statements,
                            storageBufferNames,
                        ),
                    )
                )
                    return true;
                break;
            default:
                break;
        }
    }
    return false;
}

/** True when the fragment stage writes `@builtin(frag_depth)`. */
export function fragmentWritesDepth(fragment: ShaderModule): boolean {
    const entry = fragment.entryPoint;
    if (
        entry.returnAttribute?.kind === "builtin" &&
        entry.returnAttribute.value === "frag_depth"
    )
        return true;
    if (!entry.returnType) return false;
    const returnStruct = fragment.structs.find(
        (structure) => structure.name === entry.returnType,
    );
    return (
        returnStruct?.members.some(
            (member) =>
                member.attribute?.kind === "builtin" &&
                member.attribute.value === "frag_depth",
        ) ?? false
    );
}

/** True when the fragment stage can execute a `discard` statement. */
export function fragmentDiscards(fragment: ShaderModule): boolean {
    return (
        statementsHaveDiscard(fragment.entryPoint.statements) ||
        (fragment.functions ?? []).some((helper) =>
            statementsHaveDiscard(helper.statements),
        )
    );
}

export type NoDiscardGuardOp = "gt" | "ge" | "lt" | "le" | "ne" | "eq";

export interface NoDiscardGuard {
    /** Byte offset of the scalar `f32` lane in the fragment uniform block. */
    readonly byteOffset: number;
    /** Comparison under which `discard;` MAY execute (`val <op> value` or `isnan(val)`). */
    readonly op: NoDiscardGuardOp;
    /** Clause index (`0..3`): guards sharing a clause are AND-ed; all clauses must be dead. */
    readonly clause: number;
    /** Finite numeric literal compared against the uniform lane. */
    readonly value: number;
}

export interface NoDiscardSpecialization {
    /** Specialized program whose fragment stage contains no `discard;`. */
    readonly program: ShaderIrProgram;
    /** Compact DNF guard table (0..4 entries) proving `discard;` cannot execute. */
    readonly guards: readonly NoDiscardGuard[];
}

interface GuardPredicate {
    readonly byteOffset: number;
    readonly op: NoDiscardGuardOp;
    readonly value: number;
    /** When set, refers to a helper parameter index rather than the fragment uniform block. */
    readonly paramIndex?: number;
}

type GuardCondition =
    | { readonly kind: "never" }
    | { readonly kind: "any" }
    | {
          readonly kind: "clauses";
          readonly clauses: readonly (readonly GuardPredicate[])[];
      };

type ScalarVectorType = "f32" | "vec2<f32>" | "vec3<f32>" | "vec4<f32>";

type LocalBinding =
    | {
          readonly kind: "uniform";
          readonly byteOffset: number;
          readonly type: ScalarVectorType;
          readonly paramIndex?: number;
      }
    | {
          readonly kind: "clampedUniform";
          readonly byteOffset: number;
          readonly min: number;
          readonly max: number;
          readonly paramIndex?: number;
      }
    | {
          readonly kind: "intCastUniform";
          readonly byteOffset: number;
          readonly paramIndex?: number;
      }
    | {
          readonly kind: "unitInterval";
      }
    | {
          readonly kind: "number";
          readonly value: number;
      }
    | {
          readonly kind: "bool";
          readonly mayBeTrue: GuardCondition;
          readonly mayBeFalse: GuardCondition;
      };

interface HelperAnalysis {
    readonly hasSideEffect: boolean;
    readonly isVoid: boolean;
    readonly discardCond: GuardCondition;
    readonly returnsUnitInterval?: boolean;
    readonly boolResult?: {
        readonly mayBeTrue: GuardCondition;
        readonly mayBeFalse: GuardCondition;
    };
}

const MAX_NO_DISCARD_GUARDS = 4;

const NEVER_GUARD: GuardCondition = { kind: "never" };
const ANY_GUARD: GuardCondition = { kind: "any" };

function guardPredicateKey(predicate: GuardPredicate): string {
    const normalizedValue = Object.is(predicate.value, -0)
        ? 0
        : predicate.value;
    const owner =
        predicate.paramIndex !== undefined ? `p${predicate.paramIndex}` : "u";
    return `${owner}:${predicate.byteOffset}:${predicate.op}:${normalizedValue}`;
}

function sameGuardPredicate(a: GuardPredicate, b: GuardPredicate): boolean {
    return (
        a.paramIndex === b.paramIndex &&
        a.byteOffset === b.byteOffset &&
        a.op === b.op &&
        (Object.is(a.value, -0) ? 0 : a.value) ===
            (Object.is(b.value, -0) ? 0 : b.value)
    );
}

function singleGuardCondition(predicate: GuardPredicate): GuardCondition {
    return { kind: "clauses", clauses: [[predicate]] };
}

function clauseIsSubset(
    smaller: readonly GuardPredicate[],
    larger: readonly GuardPredicate[],
): boolean {
    return smaller.every((predicate) =>
        larger.some((candidate) => sameGuardPredicate(predicate, candidate)),
    );
}

function simplifyClauses(
    rawClauses: readonly (readonly GuardPredicate[])[],
): GuardCondition {
    const deduped: GuardPredicate[][] = [];
    for (const clause of rawClauses) {
        if (clause.length === 0) return ANY_GUARD;
        const unique: GuardPredicate[] = [];
        const seen = new Set<string>();
        for (const predicate of clause) {
            const key = guardPredicateKey(predicate);
            if (!seen.has(key)) {
                seen.add(key);
                unique.push(predicate);
            }
        }
        deduped.push(unique);
    }
    if (deduped.length === 0) return NEVER_GUARD;
    // Drop any clause subsumed by a strictly smaller (or identical earlier) clause:
    // A || (A && B) === A.
    const minimal: GuardPredicate[][] = [];
    for (let i = 0; i < deduped.length; ++i) {
        const candidate = deduped[i]!;
        let subsumed = false;
        for (let j = 0; j < deduped.length; ++j) {
            if (i === j) continue;
            const other = deduped[j]!;
            if (
                (other.length < candidate.length ||
                    (other.length === candidate.length && j < i)) &&
                clauseIsSubset(other, candidate)
            ) {
                subsumed = true;
                break;
            }
        }
        if (!subsumed) minimal.push(candidate);
    }
    return minimal.length === 0
        ? NEVER_GUARD
        : { kind: "clauses", clauses: minimal };
}

function orGuard(a: GuardCondition, b: GuardCondition): GuardCondition {
    if (a.kind === "never") return b;
    if (b.kind === "never") return a;
    if (a.kind === "any" || b.kind === "any") return ANY_GUARD;
    return simplifyClauses([...a.clauses, ...b.clauses]);
}

function andGuard(a: GuardCondition, b: GuardCondition): GuardCondition {
    if (a.kind === "never" || b.kind === "never") return NEVER_GUARD;
    if (a.kind === "any") return b;
    if (b.kind === "any") return a;
    // Distributing a conjunction across DNF clauses is exact while small;
    // if expansion would blow past the guard cap, keeping either operand is
    // still 100% sound because (A && B) => A and (A && B) => B.
    if (a.clauses.length * b.clauses.length > MAX_NO_DISCARD_GUARDS) {
        return a.clauses.length <= b.clauses.length ? a : b;
    }
    const combined: GuardPredicate[][] = [];
    for (const left of a.clauses) {
        for (const right of b.clauses) {
            combined.push([...left, ...right]);
        }
    }
    return simplifyClauses(combined);
}

function flipGuardOp(op: NoDiscardGuardOp): NoDiscardGuardOp {
    switch (op) {
        case "gt":
            return "lt";
        case "ge":
            return "le";
        case "lt":
            return "gt";
        case "le":
            return "ge";
        case "ne":
            return "ne";
        case "eq":
            return "eq";
    }
}

function negateGuardOp(op: NoDiscardGuardOp): NoDiscardGuardOp {
    switch (op) {
        case "gt":
            return "le";
        case "ge":
            return "lt";
        case "lt":
            return "ge";
        case "le":
            return "gt";
        case "ne":
            return "eq";
        case "eq":
            return "ne";
    }
}

function binaryToGuardOp(operator: string): NoDiscardGuardOp | undefined {
    switch (operator) {
        case ">":
            return "gt";
        case ">=":
            return "ge";
        case "<":
            return "lt";
        case "<=":
            return "le";
        case "!=":
            return "ne";
        case "==":
            return "eq";
        default:
            return undefined;
    }
}

function isScalarVectorType(type: string): type is ScalarVectorType {
    return (
        type === "f32" ||
        type === "vec2<f32>" ||
        type === "vec3<f32>" ||
        type === "vec4<f32>"
    );
}

function vectorWidth(type: ScalarVectorType): number {
    switch (type) {
        case "f32":
            return 1;
        case "vec2<f32>":
            return 2;
        case "vec3<f32>":
            return 3;
        case "vec4<f32>":
            return 4;
    }
}

function vectorTypeOfWidth(width: number): ScalarVectorType | undefined {
    switch (width) {
        case 1:
            return "f32";
        case 2:
            return "vec2<f32>";
        case 3:
            return "vec3<f32>";
        case 4:
            return "vec4<f32>";
        default:
            return undefined;
    }
}

function swizzleComponentIndex(ch: string): number {
    switch (ch) {
        case "x":
        case "r":
            return 0;
        case "y":
        case "g":
            return 1;
        case "z":
        case "b":
            return 2;
        case "w":
        case "a":
            return 3;
        default:
            return -1;
    }
}

function applyUniformSwizzle(
    ref: Extract<LocalBinding, { kind: "uniform" }>,
    member: string,
): Extract<LocalBinding, { kind: "uniform" }> | undefined {
    const maxWidth = vectorWidth(ref.type);
    if (member.length === 0 || member.length > 4) return undefined;
    const indices: number[] = [];
    for (let i = 0; i < member.length; ++i) {
        const idx = swizzleComponentIndex(member[i]!);
        if (idx < 0 || idx >= maxWidth) return undefined;
        indices.push(idx);
    }
    // Single lane or contiguous lane slice (e.g. `.xy`, `.zw`).
    for (let i = 1; i < indices.length; ++i) {
        if (indices[i] !== indices[i - 1]! + 1) return undefined;
    }
    const nextType = vectorTypeOfWidth(indices.length);
    if (!nextType) return undefined;
    return {
        kind: "uniform",
        byteOffset: ref.byteOffset + indices[0]! * 4,
        type: nextType,
        ...(ref.paramIndex !== undefined ? { paramIndex: ref.paramIndex } : {}),
    };
}

function parseWgslNumericLiteral(raw: string): number | undefined {
    let text = raw.trim();
    if (text.length === 0) return undefined;
    if (/^0[xX]/.test(text)) {
        if (/[iu]$/.test(text)) text = text.slice(0, -1);
    } else if (/[fhiu]$/.test(text)) {
        text = text.slice(0, -1);
    }
    const value = Number(text);
    return Number.isFinite(value) ? value : undefined;
}

function collectMutatedLocals(
    statements: readonly ShaderStatement[],
    mutated: Set<string>,
): void {
    const inspectExpression = (expression: ShaderExpression): void => {
        switch (expression.kind) {
            case "unary":
                if (expression.operator === "&") {
                    const root = rootPathName(expression.operand);
                    if (root !== undefined) mutated.add(root);
                }
                inspectExpression(expression.operand);
                break;
            case "binary":
                inspectExpression(expression.left);
                inspectExpression(expression.right);
                break;
            case "call":
            case "construct":
                for (const arg of expression.arguments) inspectExpression(arg);
                break;
            case "index":
                inspectExpression(expression.expression);
                inspectExpression(expression.index);
                break;
            case "member":
                inspectExpression(expression.expression);
                break;
            default:
                break;
        }
    };
    for (const statement of statements) {
        switch (statement.kind) {
            case "assign": {
                const root = rootPathName(statement.target);
                if (root !== undefined) mutated.add(root);
                inspectExpression(statement.target);
                inspectExpression(statement.value);
                break;
            }
            case "increment": {
                const root = rootPathName(statement.target);
                if (root !== undefined) mutated.add(root);
                inspectExpression(statement.target);
                break;
            }
            case "let":
            case "const":
                inspectExpression(statement.value);
                break;
            case "var":
            case "return":
                if (statement.value) inspectExpression(statement.value);
                break;
            case "expression":
            case "assert":
                inspectExpression(statement.value);
                break;
            case "block":
                collectMutatedLocals(statement.statements, mutated);
                break;
            case "if":
                inspectExpression(statement.condition);
                collectMutatedLocals(statement.statements, mutated);
                if (statement.alternative)
                    collectMutatedLocals(statement.alternative, mutated);
                break;
            case "for":
                if (statement.initializer)
                    collectMutatedLocals([statement.initializer], mutated);
                if (statement.condition) inspectExpression(statement.condition);
                if (statement.update)
                    collectMutatedLocals([statement.update], mutated);
                collectMutatedLocals(statement.statements, mutated);
                break;
            case "while":
                inspectExpression(statement.condition);
                collectMutatedLocals(statement.statements, mutated);
                break;
            case "loop":
                collectMutatedLocals(statement.statements, mutated);
                if (statement.continuing)
                    collectMutatedLocals(statement.continuing, mutated);
                if (statement.breakIf) inspectExpression(statement.breakIf);
                break;
            case "switch":
                inspectExpression(statement.selector);
                for (const clause of statement.clauses)
                    collectMutatedLocals(clause.statements, mutated);
                break;
            default:
                break;
        }
    }
}

function expressionCallsSideEffectHelper(
    expression: ShaderExpression,
    helpers: ReadonlyMap<string, HelperAnalysis>,
): boolean {
    if (expressionHasSideEffect(expression)) return true;
    switch (expression.kind) {
        case "call":
            if (helpers.get(expression.name)?.hasSideEffect) return true;
            return expression.arguments.some((arg) =>
                expressionCallsSideEffectHelper(arg, helpers),
            );
        case "construct":
            return expression.arguments.some((arg) =>
                expressionCallsSideEffectHelper(arg, helpers),
            );
        case "binary":
            return (
                expressionCallsSideEffectHelper(expression.left, helpers) ||
                expressionCallsSideEffectHelper(expression.right, helpers)
            );
        case "unary":
            return expressionCallsSideEffectHelper(expression.operand, helpers);
        case "index":
            return (
                expressionCallsSideEffectHelper(
                    expression.expression,
                    helpers,
                ) || expressionCallsSideEffectHelper(expression.index, helpers)
            );
        case "member":
            return expressionCallsSideEffectHelper(
                expression.expression,
                helpers,
            );
        default:
            return false;
    }
}

function statementsCallSideEffectHelperOrWritePrivate(
    statements: readonly ShaderStatement[],
    privateNames: ReadonlySet<string>,
    helpers: ReadonlyMap<string, HelperAnalysis>,
): boolean {
    for (const statement of statements) {
        switch (statement.kind) {
            case "assign": {
                const root = rootPathName(statement.target);
                if (
                    (root !== undefined && privateNames.has(root)) ||
                    expressionCallsSideEffectHelper(
                        statement.target,
                        helpers,
                    ) ||
                    expressionCallsSideEffectHelper(statement.value, helpers)
                )
                    return true;
                break;
            }
            case "increment": {
                const root = rootPathName(statement.target);
                if (
                    (root !== undefined && privateNames.has(root)) ||
                    expressionCallsSideEffectHelper(statement.target, helpers)
                )
                    return true;
                break;
            }
            case "let":
            case "const":
            case "expression":
            case "assert":
                if (expressionCallsSideEffectHelper(statement.value, helpers))
                    return true;
                break;
            case "var":
            case "return":
                if (
                    statement.value &&
                    expressionCallsSideEffectHelper(statement.value, helpers)
                )
                    return true;
                break;
            case "block":
                if (
                    statementsCallSideEffectHelperOrWritePrivate(
                        statement.statements,
                        privateNames,
                        helpers,
                    )
                )
                    return true;
                break;
            case "if":
                if (
                    expressionCallsSideEffectHelper(
                        statement.condition,
                        helpers,
                    ) ||
                    statementsCallSideEffectHelperOrWritePrivate(
                        statement.statements,
                        privateNames,
                        helpers,
                    ) ||
                    (statement.alternative &&
                        statementsCallSideEffectHelperOrWritePrivate(
                            statement.alternative,
                            privateNames,
                            helpers,
                        ))
                )
                    return true;
                break;
            case "for":
                if (
                    (statement.initializer &&
                        statementsCallSideEffectHelperOrWritePrivate(
                            [statement.initializer],
                            privateNames,
                            helpers,
                        )) ||
                    (statement.condition &&
                        expressionCallsSideEffectHelper(
                            statement.condition,
                            helpers,
                        )) ||
                    (statement.update &&
                        statementsCallSideEffectHelperOrWritePrivate(
                            [statement.update],
                            privateNames,
                            helpers,
                        )) ||
                    statementsCallSideEffectHelperOrWritePrivate(
                        statement.statements,
                        privateNames,
                        helpers,
                    )
                )
                    return true;
                break;
            case "while":
                if (
                    expressionCallsSideEffectHelper(
                        statement.condition,
                        helpers,
                    ) ||
                    statementsCallSideEffectHelperOrWritePrivate(
                        statement.statements,
                        privateNames,
                        helpers,
                    )
                )
                    return true;
                break;
            case "loop":
                if (
                    statementsCallSideEffectHelperOrWritePrivate(
                        statement.statements,
                        privateNames,
                        helpers,
                    ) ||
                    (statement.continuing &&
                        statementsCallSideEffectHelperOrWritePrivate(
                            statement.continuing,
                            privateNames,
                            helpers,
                        )) ||
                    (statement.breakIf &&
                        expressionCallsSideEffectHelper(
                            statement.breakIf,
                            helpers,
                        ))
                )
                    return true;
                break;
            case "switch":
                if (
                    expressionCallsSideEffectHelper(
                        statement.selector,
                        helpers,
                    ) ||
                    statement.clauses.some((clause) =>
                        statementsCallSideEffectHelperOrWritePrivate(
                            clause.statements,
                            privateNames,
                            helpers,
                        ),
                    )
                )
                    return true;
                break;
            default:
                break;
        }
    }
    return false;
}

/** True when executing `statements` is guaranteed to return from the enclosing function. */
function alwaysReturns(statements: readonly ShaderStatement[]): boolean {
    for (const statement of statements) {
        switch (statement.kind) {
            case "return":
                return true;
            case "block":
                if (alwaysReturns(statement.statements)) return true;
                break;
            case "if":
                if (
                    statement.alternative &&
                    alwaysReturns(statement.statements) &&
                    alwaysReturns(statement.alternative)
                )
                    return true;
                break;
            default:
                break;
        }
    }
    return false;
}

function isProvablyFalseUnderClauses(
    condition: GuardCondition,
    activeClauses: readonly (readonly GuardPredicate[])[],
): boolean {
    if (condition.kind === "never") return true;
    if (condition.kind === "any") return false;
    return condition.clauses.every((clause) =>
        activeClauses.some((active) => clauseIsSubset(active, clause)),
    );
}

function flattenClausesToGuards(
    condition: GuardCondition,
):
    | {
          readonly activeClauses: readonly (readonly GuardPredicate[])[];
          readonly guards: readonly NoDiscardGuard[];
      }
    | undefined {
    if (condition.kind === "any") return undefined;
    if (condition.kind === "never") {
        return { activeClauses: [], guards: [] };
    }
    if (condition.clauses.length > MAX_NO_DISCARD_GUARDS) return undefined;
    // Trim overly long conjunction clauses (dropping conjuncts is always sound:
    // keeping fewer guards in a clause only makes the runtime check slightly
    // more conservative) so total guards never exceed MAX_NO_DISCARD_GUARDS.
    const trimmed: GuardPredicate[][] = condition.clauses.map((clause) => [
        ...clause,
    ]);
    let total = trimmed.reduce((sum, clause) => sum + clause.length, 0);
    while (total > MAX_NO_DISCARD_GUARDS) {
        let longestIndex = -1;
        let longestLength = 1;
        for (let i = 0; i < trimmed.length; ++i) {
            if (trimmed[i]!.length > longestLength) {
                longestLength = trimmed[i]!.length;
                longestIndex = i;
            }
        }
        if (longestIndex < 0) return undefined;
        trimmed[longestIndex]!.pop();
        total--;
    }
    const guards: NoDiscardGuard[] = [];
    for (let clauseIndex = 0; clauseIndex < trimmed.length; ++clauseIndex) {
        for (const predicate of trimmed[clauseIndex]!) {
            if (predicate.paramIndex !== undefined) return undefined;
            guards.push({
                byteOffset: predicate.byteOffset,
                op: predicate.op,
                clause: clauseIndex,
                value: Object.is(predicate.value, -0) ? 0 : predicate.value,
            });
        }
    }
    return { activeClauses: trimmed, guards };
}

function collectDirectHelperCallsInExpression(
    expression: ShaderExpression,
    helperNames: ReadonlySet<string>,
    out: Set<string>,
): void {
    switch (expression.kind) {
        case "call":
            if (helperNames.has(expression.name)) {
                out.add(expression.name);
            }
            for (const arg of expression.arguments) {
                collectDirectHelperCallsInExpression(arg, helperNames, out);
            }
            break;
        case "construct":
            for (const arg of expression.arguments) {
                collectDirectHelperCallsInExpression(arg, helperNames, out);
            }
            break;
        case "binary":
            collectDirectHelperCallsInExpression(
                expression.left,
                helperNames,
                out,
            );
            collectDirectHelperCallsInExpression(
                expression.right,
                helperNames,
                out,
            );
            break;
        case "unary":
            collectDirectHelperCallsInExpression(
                expression.operand,
                helperNames,
                out,
            );
            break;
        case "index":
            collectDirectHelperCallsInExpression(
                expression.expression,
                helperNames,
                out,
            );
            collectDirectHelperCallsInExpression(
                expression.index,
                helperNames,
                out,
            );
            break;
        case "member":
            collectDirectHelperCallsInExpression(
                expression.expression,
                helperNames,
                out,
            );
            break;
        default:
            break;
    }
}

function collectDirectHelperCallsInStatements(
    statements: readonly ShaderStatement[],
    helperNames: ReadonlySet<string>,
    out: Set<string>,
): void {
    for (const statement of statements) {
        switch (statement.kind) {
            case "assign":
                collectDirectHelperCallsInExpression(
                    statement.target,
                    helperNames,
                    out,
                );
                collectDirectHelperCallsInExpression(
                    statement.value,
                    helperNames,
                    out,
                );
                break;
            case "increment":
                collectDirectHelperCallsInExpression(
                    statement.target,
                    helperNames,
                    out,
                );
                break;
            case "let":
            case "const":
            case "expression":
            case "assert":
                collectDirectHelperCallsInExpression(
                    statement.value,
                    helperNames,
                    out,
                );
                break;
            case "var":
            case "return":
                if (statement.value) {
                    collectDirectHelperCallsInExpression(
                        statement.value,
                        helperNames,
                        out,
                    );
                }
                break;
            case "block":
                collectDirectHelperCallsInStatements(
                    statement.statements,
                    helperNames,
                    out,
                );
                break;
            case "if":
                collectDirectHelperCallsInExpression(
                    statement.condition,
                    helperNames,
                    out,
                );
                collectDirectHelperCallsInStatements(
                    statement.statements,
                    helperNames,
                    out,
                );
                if (statement.alternative) {
                    collectDirectHelperCallsInStatements(
                        statement.alternative,
                        helperNames,
                        out,
                    );
                }
                break;
            case "for":
                if (statement.initializer) {
                    collectDirectHelperCallsInStatements(
                        [statement.initializer],
                        helperNames,
                        out,
                    );
                }
                if (statement.condition) {
                    collectDirectHelperCallsInExpression(
                        statement.condition,
                        helperNames,
                        out,
                    );
                }
                if (statement.update) {
                    collectDirectHelperCallsInStatements(
                        [statement.update],
                        helperNames,
                        out,
                    );
                }
                collectDirectHelperCallsInStatements(
                    statement.statements,
                    helperNames,
                    out,
                );
                break;
            case "while":
                collectDirectHelperCallsInExpression(
                    statement.condition,
                    helperNames,
                    out,
                );
                collectDirectHelperCallsInStatements(
                    statement.statements,
                    helperNames,
                    out,
                );
                break;
            case "loop":
                collectDirectHelperCallsInStatements(
                    statement.statements,
                    helperNames,
                    out,
                );
                if (statement.continuing) {
                    collectDirectHelperCallsInStatements(
                        statement.continuing,
                        helperNames,
                        out,
                    );
                }
                if (statement.breakIf) {
                    collectDirectHelperCallsInExpression(
                        statement.breakIf,
                        helperNames,
                        out,
                    );
                }
                break;
            case "switch":
                collectDirectHelperCallsInExpression(
                    statement.selector,
                    helperNames,
                    out,
                );
                for (const clause of statement.clauses) {
                    for (const selector of clause.selectors) {
                        if (selector !== "default") {
                            collectDirectHelperCallsInExpression(
                                selector,
                                helperNames,
                                out,
                            );
                        }
                    }
                    collectDirectHelperCallsInStatements(
                        clause.statements,
                        helperNames,
                        out,
                    );
                }
                break;
            default:
                break;
        }
    }
}

function sortFunctionsByCallGraph(functions: readonly ShaderFunction[]): {
    readonly sorted: readonly ShaderFunction[];
    readonly cyclic: readonly ShaderFunction[];
} {
    const byName = new Map<string, ShaderFunction>();
    for (const fn of functions) byName.set(fn.name, fn);
    const helperNames = new Set(byName.keys());
    const callers = new Map<string, Set<string>>();
    const remainingCallees = new Map<string, number>();
    for (const fn of functions) {
        callers.set(fn.name, new Set());
    }
    for (const fn of functions) {
        const directCallees = new Set<string>();
        collectDirectHelperCallsInStatements(
            fn.statements,
            helperNames,
            directCallees,
        );
        remainingCallees.set(fn.name, directCallees.size);
        for (const callee of directCallees) {
            callers.get(callee)!.add(fn.name);
        }
    }
    const queue: string[] = [];
    for (const fn of functions) {
        if ((remainingCallees.get(fn.name) ?? 0) === 0) {
            queue.push(fn.name);
        }
    }
    const sorted: ShaderFunction[] = [];
    const sortedNames = new Set<string>();
    for (let head = 0; head < queue.length; ++head) {
        const name = queue[head]!;
        if (sortedNames.has(name)) continue;
        sortedNames.add(name);
        sorted.push(byName.get(name)!);
        for (const caller of callers.get(name) ?? []) {
            const next = (remainingCallees.get(caller) ?? 0) - 1;
            remainingCallees.set(caller, next);
            if (next === 0) queue.push(caller);
        }
    }
    const cyclic = functions.filter((fn) => !sortedNames.has(fn.name));
    return { sorted, cyclic };
}

function collectReferencedHelperNames(
    module: ShaderModule,
): ReadonlySet<string> {
    const helperByName = new Map(
        (module.functions ?? []).map((fn) => [fn.name, fn]),
    );
    const helperNames = new Set(helperByName.keys());
    const reachable = new Set<string>();
    for (const constant of module.constants ?? []) {
        collectDirectHelperCallsInExpression(
            constant.value,
            helperNames,
            reachable,
        );
    }
    for (const variable of module.privates ?? []) {
        if (variable.value) {
            collectDirectHelperCallsInExpression(
                variable.value,
                helperNames,
                reachable,
            );
        }
    }
    collectDirectHelperCallsInStatements(
        module.entryPoint.statements,
        helperNames,
        reachable,
    );
    const queue = [...reachable];
    for (let head = 0; head < queue.length; ++head) {
        const fn = helperByName.get(queue[head]!);
        if (!fn) continue;
        const callees = new Set<string>();
        collectDirectHelperCallsInStatements(
            fn.statements,
            helperNames,
            callees,
        );
        for (const callee of callees) {
            if (!reachable.has(callee)) {
                reachable.add(callee);
                queue.push(callee);
            }
        }
    }
    return reachable;
}

/**
 * Generic uniform-guarded no-discard fragment specialization.
 *
 * Proves from the fragment stage's typed WGSL AST and reflected uniform-block
 * byte offsets whether every reachable `discard;` is guarded by scalar uniform
 * comparisons (directly, via local aliases, or through boolean/void helpers).
 * When all `discard;` sites are soundly covered within 4 guards, emits a
 * discard-free fragment specialization with provably dead guards folded so
 * downstream Tint/DXC IR DCE strips dead helpers and storage bindings.
 */
export function specializeNoDiscardFragment(
    program: ShaderIrProgram,
    defines: readonly { name: string; value: boolean | number }[] = [],
): NoDiscardSpecialization | undefined {
    const fragment = program.fragment;
    if (fragmentWritesDepth(fragment) || !fragmentDiscards(fragment))
        return undefined;

    const block = program.reflection.uniformBlocks.find(
        (candidate) => candidate.stage === "fragment",
    );
    const customFields = new Map<
        string,
        Extract<LocalBinding, { kind: "uniform" }>
    >();
    const systemFields = new Map<
        string,
        Extract<LocalBinding, { kind: "uniform" }>
    >();
    if (block) {
        for (const member of block.members) {
            if (isScalarVectorType(member.type)) {
                customFields.set(member.name, {
                    kind: "uniform",
                    byteOffset: member.offset,
                    type: member.type,
                });
            }
        }
        for (let i = 0; i < block.systemMatrices.length; ++i) {
            const name = block.systemMatrices[i]!;
            const sysType = shaderSystemUniformType(name);
            const offset = block.systemOffsets[i];
            if (offset !== undefined && isScalarVectorType(sysType)) {
                systemFields.set(name, {
                    kind: "uniform",
                    byteOffset: offset,
                    type: sysType,
                });
            }
        }
    }

    const storageBufferNames = new Set(
        program.reflection.storageBuffers
            .filter((buffer) => buffer.fragment)
            .map((buffer) => buffer.name),
    );
    const privateNames = new Set(
        (fragment.privates ?? []).map((variable) => variable.name),
    );
    const helpers = new Map<string, HelperAnalysis>();

    const evalNumber = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): number | undefined => {
        switch (expression.kind) {
            case "number":
                return parseWgslNumericLiteral(expression.value);
            case "unary": {
                if (expression.operator !== "-") return undefined;
                const inner = evalNumber(expression.operand, env);
                return inner === undefined ? undefined : -inner;
            }
            case "call": {
                if (expression.arguments.length !== 1) return undefined;
                const inner = evalNumber(expression.arguments[0]!, env);
                if (inner === undefined) return undefined;
                if (expression.name === "f32") return inner;
                if (expression.name === "i32" && Number.isInteger(inner))
                    return inner;
                if (
                    expression.name === "u32" &&
                    Number.isInteger(inner) &&
                    inner >= 0
                )
                    return inner;
                return undefined;
            }
            case "path": {
                if (expression.parts.length !== 1) return undefined;
                const bound = env.get(expression.parts[0]!);
                return bound?.kind === "number" ? bound.value : undefined;
            }
            case "binary": {
                const left = evalNumber(expression.left, env);
                const right = evalNumber(expression.right, env);
                if (left === undefined || right === undefined) return undefined;
                let value: number;
                switch (expression.operator) {
                    case "+":
                        value = left + right;
                        break;
                    case "-":
                        value = left - right;
                        break;
                    case "*":
                        value = left * right;
                        break;
                    // Never fold `/`: WGSL integer division (`1 / 2`, `1i / 2i`,
                    // `1u / 2u`) truncates toward zero while float division rounds
                    // in f32, so JS f64 division is unsound.
                    default:
                        return undefined;
                }
                return Number.isFinite(value) ? value : undefined;
            }
            default:
                return undefined;
        }
    };

    const resolveUniform = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ):
        | Extract<LocalBinding, { kind: "uniform" | "intCastUniform" }>
        | undefined => {
        switch (expression.kind) {
            case "path": {
                const [head, ...rest] = expression.parts;
                if (!head) return undefined;
                if (head === "shaderUniforms" || head === "shaderSystem") {
                    const fieldName = rest[0];
                    if (!fieldName) return undefined;
                    let current =
                        head === "shaderUniforms"
                            ? (customFields.get(fieldName) ??
                              systemFields.get(fieldName))
                            : systemFields.get(fieldName);
                    for (let i = 1; i < rest.length && current; ++i) {
                        current = applyUniformSwizzle(current, rest[i]!);
                    }
                    return current;
                }
                const bound = env.get(head);
                if (!bound) return undefined;
                if (bound.kind === "intCastUniform") {
                    return rest.length === 0 ? bound : undefined;
                }
                if (bound.kind === "uniform") {
                    let current:
                        | Extract<LocalBinding, { kind: "uniform" }>
                        | undefined = bound;
                    for (const part of rest) {
                        current = applyUniformSwizzle(current, part);
                        if (!current) return undefined;
                    }
                    return current;
                }
                return undefined;
            }
            case "member": {
                const base = resolveUniform(expression.expression, env);
                if (!base || base.kind !== "uniform") return undefined;
                return applyUniformSwizzle(base, expression.member);
            }
            case "index": {
                const base = resolveUniform(expression.expression, env);
                if (!base || base.kind !== "uniform") return undefined;
                const idx = evalNumber(expression.index, env);
                if (
                    idx === undefined ||
                    !Number.isInteger(idx) ||
                    idx < 0 ||
                    idx >= vectorWidth(base.type)
                )
                    return undefined;
                return {
                    kind: "uniform",
                    byteOffset: base.byteOffset + idx * 4,
                    type: "f32",
                    ...(base.paramIndex !== undefined
                        ? { paramIndex: base.paramIndex }
                        : {}),
                };
            }
            case "call": {
                if (expression.arguments.length !== 1) return undefined;
                const inner = resolveUniform(expression.arguments[0]!, env);
                if (!inner || inner.kind !== "uniform" || inner.type !== "f32")
                    return undefined;
                if (expression.name === "f32") return inner;
                if (expression.name === "u32" || expression.name === "i32") {
                    return {
                        kind: "intCastUniform",
                        byteOffset: inner.byteOffset,
                        ...(inner.paramIndex !== undefined
                            ? { paramIndex: inner.paramIndex }
                            : {}),
                    };
                }
                return undefined;
            }
            default:
                return undefined;
        }
    };

    const evalNumericComparison = (
        left: number,
        op: NoDiscardGuardOp,
        right: number,
    ): boolean => {
        switch (op) {
            case "gt":
                return left > right;
            case "ge":
                return left >= right;
            case "lt":
                return left < right;
            case "le":
                return left <= right;
            case "ne":
                return left !== right;
            case "eq":
                return left === right;
        }
    };

    const validPredicateOffset = (
        byteOffset: number,
        paramIndex: number | undefined,
    ): boolean =>
        byteOffset >= 0 &&
        byteOffset % 4 === 0 &&
        (paramIndex !== undefined || byteOffset <= 0xffff);

    const makePredicateCondition = (
        byteOffset: number,
        op: NoDiscardGuardOp,
        value: number,
        paramIndex: number | undefined,
    ): GuardCondition =>
        singleGuardCondition({
            byteOffset,
            op,
            value,
            ...(paramIndex !== undefined ? { paramIndex } : {}),
        });

    const applyClampToUniform = (
        innerExpr: ShaderExpression,
        lo: number,
        hi: number,
        env: ReadonlyMap<string, LocalBinding>,
    ): Extract<LocalBinding, { kind: "clampedUniform" }> | undefined => {
        const raw = resolveUniform(innerExpr, env);
        if (raw && raw.kind === "uniform" && raw.type === "f32") {
            return {
                kind: "clampedUniform",
                byteOffset: raw.byteOffset,
                min: lo,
                max: hi,
                ...(raw.paramIndex !== undefined
                    ? { paramIndex: raw.paramIndex }
                    : {}),
            };
        }
        const clamped = resolveClampedUniform(innerExpr, env);
        if (clamped) {
            const min = Math.max(clamped.min, lo);
            const max = Math.min(clamped.max, hi);
            if (min <= max) {
                return {
                    kind: "clampedUniform",
                    byteOffset: clamped.byteOffset,
                    min,
                    max,
                    ...(clamped.paramIndex !== undefined
                        ? { paramIndex: clamped.paramIndex }
                        : {}),
                };
            }
        }
        return undefined;
    };

    const resolveClampedUniform = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): Extract<LocalBinding, { kind: "clampedUniform" }> | undefined => {
        switch (expression.kind) {
            case "path": {
                if (expression.parts.length !== 1) return undefined;
                const bound = env.get(expression.parts[0]!);
                return bound?.kind === "clampedUniform" ? bound : undefined;
            }
            case "call": {
                if (
                    expression.name === "f32" &&
                    expression.arguments.length === 1
                ) {
                    return resolveClampedUniform(expression.arguments[0]!, env);
                }
                if (
                    expression.name === "saturate" &&
                    expression.arguments.length === 1
                ) {
                    return applyClampToUniform(
                        expression.arguments[0]!,
                        0,
                        1,
                        env,
                    );
                }
                if (
                    expression.name === "clamp" &&
                    expression.arguments.length === 3
                ) {
                    const lo = evalNumber(expression.arguments[1]!, env);
                    const hi = evalNumber(expression.arguments[2]!, env);
                    if (lo === undefined || hi === undefined || lo > hi)
                        return undefined;
                    return applyClampToUniform(
                        expression.arguments[0]!,
                        lo,
                        hi,
                        env,
                    );
                }
                return undefined;
            }
            default:
                return undefined;
        }
    };

    const isUnitIntervalComponentwise = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): boolean => {
        if (expression.kind !== "call") return false;
        if (
            (expression.name === "fract" || expression.name === "saturate") &&
            expression.arguments.length === 1
        ) {
            return true;
        }
        if (expression.name === "clamp" && expression.arguments.length === 3) {
            const lo = evalNumber(expression.arguments[1]!, env);
            const hi = evalNumber(expression.arguments[2]!, env);
            return (
                lo !== undefined &&
                hi !== undefined &&
                lo >= 0 &&
                hi <= 1 &&
                lo <= hi
            );
        }
        return false;
    };

    /** True when `expression` is provably either `NaN` or in closed `[0.0, 1.0]`. */
    const isUnitIntervalExpr = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): boolean => {
        const numeric = evalNumber(expression, env);
        if (numeric !== undefined) return numeric >= 0 && numeric <= 1;
        switch (expression.kind) {
            case "path": {
                if (expression.parts.length === 1) {
                    const bound = env.get(expression.parts[0]!);
                    if (!bound) return false;
                    if (bound.kind === "unitInterval") return true;
                    if (bound.kind === "clampedUniform")
                        return bound.min >= 0 && bound.max <= 1;
                    if (bound.kind === "number")
                        return bound.value >= 0 && bound.value <= 1;
                    return false;
                }
                if (
                    expression.parts.length === 2 &&
                    expression.parts[1]!.length === 1 &&
                    swizzleComponentIndex(expression.parts[1]!) >= 0
                ) {
                    return env.get(expression.parts[0]!)?.kind === "unitInterval";
                }
                return false;
            }
            case "member":
                return (
                    expression.member.length === 1 &&
                    swizzleComponentIndex(expression.member) >= 0 &&
                    isUnitIntervalExpr(expression.expression, env)
                );
            case "index":
                return isUnitIntervalComponentwise(expression.expression, env);
            case "call": {
                if (isUnitIntervalComponentwise(expression, env)) return true;
                if (
                    expression.name === "f32" &&
                    expression.arguments.length === 1
                ) {
                    return isUnitIntervalExpr(expression.arguments[0]!, env);
                }
                if (
                    (expression.name === "min" || expression.name === "max") &&
                    expression.arguments.length === 2
                ) {
                    return (
                        isUnitIntervalExpr(expression.arguments[0]!, env) &&
                        isUnitIntervalExpr(expression.arguments[1]!, env)
                    );
                }
                return helpers.get(expression.name)?.returnsUnitInterval === true;
            }
            case "binary":
                return (
                    expression.operator === "*" &&
                    isUnitIntervalExpr(expression.left, env) &&
                    isUnitIntervalExpr(expression.right, env)
                );
            default:
                return false;
        }
    };

    const compareClampedUniformToConstant = (
        clamped: Extract<LocalBinding, { kind: "clampedUniform" }>,
        op: NoDiscardGuardOp,
        value: number,
    ):
        | {
              readonly mayBeTrue: GuardCondition;
              readonly mayBeFalse: GuardCondition;
          }
        | undefined => {
        if (!validPredicateOffset(clamped.byteOffset, clamped.paramIndex))
            return undefined;
        const { min: lo, max: hi, byteOffset, paramIndex } = clamped;
        const pred = (pOp: NoDiscardGuardOp, pVal: number): GuardCondition =>
            makePredicateCondition(byteOffset, pOp, pVal, paramIndex);
        switch (op) {
            case "gt":
                if (lo <= value && value < hi)
                    return {
                        mayBeTrue: pred("gt", value),
                        mayBeFalse: pred("le", value),
                    };
                return undefined;
            case "ge":
                if (lo < value && value <= hi)
                    return {
                        mayBeTrue: pred("ge", value),
                        mayBeFalse: pred("lt", value),
                    };
                return undefined;
            case "lt":
                if (lo < value && value <= hi)
                    return {
                        mayBeTrue: pred("lt", value),
                        mayBeFalse: pred("ge", value),
                    };
                return undefined;
            case "le":
                if (lo <= value && value < hi)
                    return {
                        mayBeTrue: pred("le", value),
                        mayBeFalse: pred("gt", value),
                    };
                return undefined;
            case "eq":
                if (lo < value && value < hi)
                    return {
                        mayBeTrue: pred("eq", value),
                        mayBeFalse: pred("ne", value),
                    };
                if (value === lo && lo < hi)
                    return {
                        mayBeTrue: pred("le", lo),
                        mayBeFalse: pred("gt", lo),
                    };
                if (value === hi && lo < hi)
                    return {
                        mayBeTrue: pred("ge", hi),
                        mayBeFalse: pred("lt", hi),
                    };
                return undefined;
            case "ne":
                if (lo < value && value < hi)
                    return {
                        mayBeTrue: pred("ne", value),
                        mayBeFalse: pred("eq", value),
                    };
                if (value === lo && lo < hi)
                    return {
                        mayBeTrue: pred("gt", lo),
                        mayBeFalse: pred("le", lo),
                    };
                if (value === hi && lo < hi)
                    return {
                        mayBeTrue: pred("lt", hi),
                        mayBeFalse: pred("ge", hi),
                    };
                return undefined;
        }
    };

    const resolveScalarUniformOrClamped = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ):
        | Extract<LocalBinding, { kind: "uniform" | "clampedUniform" }>
        | undefined => {
        const uniform = resolveUniform(expression, env);
        if (uniform && uniform.kind === "uniform" && uniform.type === "f32")
            return uniform;
        return resolveClampedUniform(expression, env);
    };

    /**
     * Sound strict-inequality bound against a `[0.0, 1.0]` (or `NaN`) RHS:
     * - `u < [0, 1]` (or `clamp(u, lo, hi) < [0, 1]` with `hi >= 1`) is always
     *   `false` when `u >= 1.0` -> guard `u < 1.0`.
     * - `u > [0, 1]` (or `clamp(u, lo, hi) > [0, 1]` with `lo <= 0`) is always
     *   `false` when `u <= 0.0` -> guard `u > 0.0`.
     * Non-strict `<=` / `>=` are refused because `1.0 <= 1.0` and `0.0 >= 0.0` can be true.
     */
    const compareScalarUniformToUnitInterval = (
        candidate: Extract<LocalBinding, { kind: "uniform" | "clampedUniform" }>,
        op: NoDiscardGuardOp,
    ): GuardCondition | undefined => {
        if (!validPredicateOffset(candidate.byteOffset, candidate.paramIndex))
            return undefined;
        if (op === "lt") {
            if (candidate.kind === "uniform" || candidate.max >= 1) {
                return makePredicateCondition(
                    candidate.byteOffset,
                    "lt",
                    1,
                    candidate.paramIndex,
                );
            }
            return undefined;
        }
        if (op === "gt") {
            if (candidate.kind === "uniform" || candidate.min <= 0) {
                return makePredicateCondition(
                    candidate.byteOffset,
                    "gt",
                    0,
                    candidate.paramIndex,
                );
            }
            return undefined;
        }
        return undefined;
    };

    const instantiateGuardCondition = (
        condition: GuardCondition,
        callArgs: readonly ShaderExpression[],
        env: ReadonlyMap<string, LocalBinding>,
    ): GuardCondition => {
        if (condition.kind !== "clauses") return condition;
        const resultClauses: GuardPredicate[][] = [];
        for (const clause of condition.clauses) {
            const nextClause: GuardPredicate[] = [];
            let clauseImpossible = false;
            for (const predicate of clause) {
                if (predicate.paramIndex === undefined) {
                    nextClause.push(predicate);
                    continue;
                }
                const arg = callArgs[predicate.paramIndex];
                if (!arg) continue;
                const argNum = evalNumber(arg, env);
                if (argNum !== undefined && predicate.byteOffset === 0) {
                    if (!evalNumericComparison(argNum, predicate.op, predicate.value)) {
                        clauseImpossible = true;
                        break;
                    }
                    continue;
                }
                const argUniform = resolveUniform(arg, env);
                if (
                    argUniform &&
                    argUniform.kind === "uniform" &&
                    predicate.byteOffset >= 0 &&
                    predicate.byteOffset % 4 === 0 &&
                    predicate.byteOffset + 4 <=
                        vectorWidth(argUniform.type) * 4
                ) {
                    const nextOffset =
                        argUniform.byteOffset + predicate.byteOffset;
                    if (
                        validPredicateOffset(
                            nextOffset,
                            argUniform.paramIndex,
                        )
                    ) {
                        nextClause.push({
                            byteOffset: nextOffset,
                            op: predicate.op,
                            value: predicate.value,
                            ...(argUniform.paramIndex !== undefined
                                ? { paramIndex: argUniform.paramIndex }
                                : {}),
                        });
                    }
                    continue;
                }
                if (predicate.byteOffset === 0) {
                    const argClamped = resolveClampedUniform(arg, env);
                    if (argClamped) {
                        const compared = compareClampedUniformToConstant(
                            argClamped,
                            predicate.op,
                            predicate.value,
                        );
                        if (compared) {
                            if (compared.mayBeTrue.kind === "never") {
                                clauseImpossible = true;
                                break;
                            }
                            if (
                                compared.mayBeTrue.kind === "clauses" &&
                                compared.mayBeTrue.clauses.length === 1 &&
                                compared.mayBeTrue.clauses[0]!.length === 1
                            ) {
                                nextClause.push(
                                    compared.mayBeTrue.clauses[0]![0]!,
                                );
                            }
                        }
                    }
                }
            }
            if (!clauseImpossible) {
                if (nextClause.length === 0) return ANY_GUARD;
                resultClauses.push(nextClause);
            }
        }
        return simplifyClauses(resultClauses);
    };

    const analyzeBoolExpr = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): {
        readonly mayBeTrue: GuardCondition;
        readonly mayBeFalse: GuardCondition;
    } => {
        const alwaysTrue = { mayBeTrue: ANY_GUARD, mayBeFalse: NEVER_GUARD };
        const alwaysFalse = { mayBeTrue: NEVER_GUARD, mayBeFalse: ANY_GUARD };
        const unknown = { mayBeTrue: ANY_GUARD, mayBeFalse: ANY_GUARD };

        switch (expression.kind) {
            case "path": {
                if (expression.parts.length !== 1) return unknown;
                const name = expression.parts[0]!;
                if (name === "true") return alwaysTrue;
                if (name === "false") return alwaysFalse;
                const bound = env.get(name);
                if (bound?.kind === "bool") {
                    return {
                        mayBeTrue: bound.mayBeTrue,
                        mayBeFalse: bound.mayBeFalse,
                    };
                }
                return unknown;
            }
            case "unary": {
                if (expression.operator !== "!") return unknown;
                const inner = analyzeBoolExpr(expression.operand, env);
                return {
                    mayBeTrue: inner.mayBeFalse,
                    mayBeFalse: inner.mayBeTrue,
                };
            }
            case "call": {
                const helper = helpers.get(expression.name);
                if (helper?.boolResult) {
                    return {
                        mayBeTrue: instantiateGuardCondition(
                            helper.boolResult.mayBeTrue,
                            expression.arguments,
                            env,
                        ),
                        mayBeFalse: instantiateGuardCondition(
                            helper.boolResult.mayBeFalse,
                            expression.arguments,
                            env,
                        ),
                    };
                }
                return unknown;
            }
            case "binary": {
                if (expression.operator === "&&") {
                    const left = analyzeBoolExpr(expression.left, env);
                    const right = analyzeBoolExpr(expression.right, env);
                    return {
                        mayBeTrue: andGuard(left.mayBeTrue, right.mayBeTrue),
                        mayBeFalse: orGuard(left.mayBeFalse, right.mayBeFalse),
                    };
                }
                if (expression.operator === "||") {
                    const left = analyzeBoolExpr(expression.left, env);
                    const right = analyzeBoolExpr(expression.right, env);
                    return {
                        mayBeTrue: orGuard(left.mayBeTrue, right.mayBeTrue),
                        mayBeFalse: andGuard(left.mayBeFalse, right.mayBeFalse),
                    };
                }
                const op = binaryToGuardOp(expression.operator);
                if (!op) return unknown;

                // Constant numeric comparison.
                const leftNum = evalNumber(expression.left, env);
                const rightNum = evalNumber(expression.right, env);
                if (leftNum !== undefined && rightNum !== undefined) {
                    return evalNumericComparison(leftNum, op, rightNum)
                        ? alwaysTrue
                        : alwaysFalse;
                }

                // Boolean equality against true/false literals (e.g. `helper() == true`).
                if (op === "eq" || op === "ne") {
                    const leftBool = analyzeBoolExpr(expression.left, env);
                    const rightBool = analyzeBoolExpr(expression.right, env);
                    const isConstTrue = (b: typeof leftBool): boolean =>
                        b.mayBeFalse.kind === "never" &&
                        b.mayBeTrue.kind === "any";
                    const isConstFalse = (b: typeof leftBool): boolean =>
                        b.mayBeTrue.kind === "never" &&
                        b.mayBeFalse.kind === "any";
                    if (isConstTrue(rightBool)) {
                        return op === "eq"
                            ? leftBool
                            : {
                                  mayBeTrue: leftBool.mayBeFalse,
                                  mayBeFalse: leftBool.mayBeTrue,
                              };
                    }
                    if (isConstFalse(rightBool)) {
                        return op === "eq"
                            ? {
                                  mayBeTrue: leftBool.mayBeFalse,
                                  mayBeFalse: leftBool.mayBeTrue,
                              }
                            : leftBool;
                    }
                    if (isConstTrue(leftBool)) {
                        return op === "eq"
                            ? rightBool
                            : {
                                  mayBeTrue: rightBool.mayBeFalse,
                                  mayBeFalse: rightBool.mayBeTrue,
                              };
                    }
                    if (isConstFalse(leftBool)) {
                        return op === "eq"
                            ? {
                                  mayBeTrue: rightBool.mayBeFalse,
                                  mayBeFalse: rightBool.mayBeTrue,
                              }
                            : rightBool;
                    }
                }

                // Pure or clamped uniform scalar vs finite numeric constant comparison.
                const leftUniform = resolveUniform(expression.left, env);
                const rightUniform = resolveUniform(expression.right, env);
                const leftClamped = resolveClampedUniform(expression.left, env);
                const rightClamped = resolveClampedUniform(
                    expression.right,
                    env,
                );
                let uniformRef:
                    | Extract<
                          LocalBinding,
                          {
                              kind:
                                  | "uniform"
                                  | "intCastUniform"
                                  | "clampedUniform";
                          }
                      >
                    | undefined;
                let constantValue: number | undefined;
                let normalizedOp = op;
                if ((leftUniform ?? leftClamped) && rightNum !== undefined) {
                    uniformRef = leftUniform ?? leftClamped;
                    constantValue = rightNum;
                } else if (
                    (rightUniform ?? rightClamped) &&
                    leftNum !== undefined
                ) {
                    uniformRef = rightUniform ?? rightClamped;
                    constantValue = leftNum;
                    normalizedOp = flipGuardOp(op);
                }
                if (uniformRef && constantValue !== undefined) {
                    if (uniformRef.kind === "clampedUniform") {
                        return (
                            compareClampedUniformToConstant(
                                uniformRef,
                                normalizedOp,
                                constantValue,
                            ) ?? unknown
                        );
                    }
                    if (
                        !validPredicateOffset(
                            uniformRef.byteOffset,
                            uniformRef.paramIndex,
                        )
                    ) {
                        return unknown;
                    }
                    if (uniformRef.kind === "uniform") {
                        if (uniformRef.type !== "f32") return unknown;
                        return {
                            mayBeTrue: makePredicateCondition(
                                uniformRef.byteOffset,
                                normalizedOp,
                                constantValue,
                                uniformRef.paramIndex,
                            ),
                            mayBeFalse: makePredicateCondition(
                                uniformRef.byteOffset,
                                negateGuardOp(normalizedOp),
                                constantValue,
                                uniformRef.paramIndex,
                            ),
                        };
                    }
                    // Sound zero checks over `u32(u)` / `i32(u)`: when `!(u != 0.0)`
                    // (and non-NaN), `u == 0.0`, so `u32(0.0) == 0u` is guaranteed.
                    const neZero = makePredicateCondition(
                        uniformRef.byteOffset,
                        "ne",
                        0,
                        uniformRef.paramIndex,
                    );
                    if (constantValue === 0) {
                        if (normalizedOp === "eq" || normalizedOp === "le") {
                            return { mayBeTrue: ANY_GUARD, mayBeFalse: neZero };
                        }
                        if (normalizedOp === "ne" || normalizedOp === "gt") {
                            return { mayBeTrue: neZero, mayBeFalse: ANY_GUARD };
                        }
                    } else if (constantValue === 1) {
                        if (normalizedOp === "ge") {
                            return { mayBeTrue: neZero, mayBeFalse: ANY_GUARD };
                        }
                        if (normalizedOp === "lt") {
                            return { mayBeTrue: ANY_GUARD, mayBeFalse: neZero };
                        }
                    }
                    return unknown;
                }

                // Strict comparison between a scalar/clamped uniform and a `[0, 1]`-bounded expression.
                const leftScalar = resolveScalarUniformOrClamped(
                    expression.left,
                    env,
                );
                const rightScalar = resolveScalarUniformOrClamped(
                    expression.right,
                    env,
                );
                let unitBoundTrue: GuardCondition | undefined;
                if (leftScalar && isUnitIntervalExpr(expression.right, env)) {
                    const bound = compareScalarUniformToUnitInterval(
                        leftScalar,
                        op,
                    );
                    if (bound) unitBoundTrue = bound;
                }
                if (rightScalar && isUnitIntervalExpr(expression.left, env)) {
                    const bound = compareScalarUniformToUnitInterval(
                        rightScalar,
                        flipGuardOp(op),
                    );
                    if (bound) {
                        unitBoundTrue = unitBoundTrue
                            ? andGuard(unitBoundTrue, bound)
                            : bound;
                    }
                }
                if (unitBoundTrue) {
                    return {
                        mayBeTrue: unitBoundTrue,
                        mayBeFalse: ANY_GUARD,
                    };
                }
                return unknown;
            }
            default:
                return unknown;
        }
    };

    const bindingForInitializer = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): LocalBinding | undefined => {
        const uniform = resolveUniform(expression, env);
        if (uniform) return uniform;
        const clampedUniform = resolveClampedUniform(expression, env);
        if (clampedUniform) return clampedUniform;
        const numberValue = evalNumber(expression, env);
        if (numberValue !== undefined)
            return { kind: "number", value: numberValue };
        if (isUnitIntervalExpr(expression, env))
            return { kind: "unitInterval" };
        const boolSummary = analyzeBoolExpr(expression, env);
        if (
            boolSummary.mayBeTrue.kind !== "any" ||
            boolSummary.mayBeFalse.kind !== "any"
        ) {
            return {
                kind: "bool",
                mayBeTrue: boolSummary.mayBeTrue,
                mayBeFalse: boolSummary.mayBeFalse,
            };
        }
        return undefined;
    };

    const collectExpressionDiscards = (
        expression: ShaderExpression,
        reach: GuardCondition,
        env: ReadonlyMap<string, LocalBinding>,
    ): GuardCondition => {
        let result = NEVER_GUARD;
        switch (expression.kind) {
            case "call": {
                const helper = helpers.get(expression.name);
                if (helper && helper.discardCond.kind !== "never") {
                    result = orGuard(
                        result,
                        andGuard(
                            reach,
                            instantiateGuardCondition(
                                helper.discardCond,
                                expression.arguments,
                                env,
                            ),
                        ),
                    );
                }
                for (const arg of expression.arguments) {
                    result = orGuard(
                        result,
                        collectExpressionDiscards(arg, reach, env),
                    );
                }
                return result;
            }
            case "construct":
                for (const arg of expression.arguments) {
                    result = orGuard(
                        result,
                        collectExpressionDiscards(arg, reach, env),
                    );
                }
                return result;
            case "binary":
                return orGuard(
                    collectExpressionDiscards(expression.left, reach, env),
                    collectExpressionDiscards(expression.right, reach, env),
                );
            case "unary":
                return collectExpressionDiscards(
                    expression.operand,
                    reach,
                    env,
                );
            case "index":
                return orGuard(
                    collectExpressionDiscards(
                        expression.expression,
                        reach,
                        env,
                    ),
                    collectExpressionDiscards(expression.index, reach, env),
                );
            case "member":
                return collectExpressionDiscards(
                    expression.expression,
                    reach,
                    env,
                );
            default:
                return NEVER_GUARD;
        }
    };

    const moduleEnv = new Map<string, LocalBinding>();
    for (const define of defines) {
        if (typeof define.value === "boolean") {
            moduleEnv.set(define.name, {
                kind: "bool",
                mayBeTrue: define.value ? ANY_GUARD : NEVER_GUARD,
                mayBeFalse: define.value ? NEVER_GUARD : ANY_GUARD,
            });
        } else if (Number.isFinite(define.value)) {
            moduleEnv.set(define.name, {
                kind: "number",
                value: define.value,
            });
        }
    }
    for (const constant of fragment.constants ?? []) {
        const binding = bindingForInitializer(constant.value, moduleEnv);
        if (binding) moduleEnv.set(constant.name, binding);
    }

    const analyzeBody = (
        statements: readonly ShaderStatement[],
        parameters: readonly { readonly name: string; readonly type: string }[],
        bindSymbolicParams: boolean,
        trackBoolReturns: boolean,
        trackUnitIntervalReturns: boolean,
    ): {
        readonly discardCond: GuardCondition;
        readonly returnTrue: GuardCondition;
        readonly returnFalse: GuardCondition;
        readonly returnsUnitInterval: boolean;
    } => {
        const mutated = new Set<string>();
        collectMutatedLocals(statements, mutated);
        let discardCond: GuardCondition = NEVER_GUARD;
        let returnTrue: GuardCondition = NEVER_GUARD;
        let returnFalse: GuardCondition = NEVER_GUARD;
        let sawReturn = false;
        let allReturnsUnitInterval = true;

        const walk = (
            list: readonly ShaderStatement[],
            initialReach: GuardCondition,
            parentEnv: ReadonlyMap<string, LocalBinding>,
        ): void => {
            const env = new Map(parentEnv);
            let reach = initialReach;
            for (const statement of list) {
                if (reach.kind === "never") break;
                switch (statement.kind) {
                    case "discard":
                        discardCond = orGuard(discardCond, reach);
                        break;
                    case "let":
                    case "const": {
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.value,
                                reach,
                                env,
                            ),
                        );
                        const binding = bindingForInitializer(
                            statement.value,
                            env,
                        );
                        if (binding) env.set(statement.name, binding);
                        else env.delete(statement.name);
                        break;
                    }
                    case "var": {
                        if (statement.value) {
                            discardCond = orGuard(
                                discardCond,
                                collectExpressionDiscards(
                                    statement.value,
                                    reach,
                                    env,
                                ),
                            );
                        }
                        if (!mutated.has(statement.name) && statement.value) {
                            const binding = bindingForInitializer(
                                statement.value,
                                env,
                            );
                            if (binding) env.set(statement.name, binding);
                            else env.delete(statement.name);
                        } else {
                            env.delete(statement.name);
                        }
                        break;
                    }
                    case "assign":
                        discardCond = orGuard(
                            discardCond,
                            orGuard(
                                collectExpressionDiscards(
                                    statement.target,
                                    reach,
                                    env,
                                ),
                                collectExpressionDiscards(
                                    statement.value,
                                    reach,
                                    env,
                                ),
                            ),
                        );
                        break;
                    case "increment":
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.target,
                                reach,
                                env,
                            ),
                        );
                        break;
                    case "expression":
                    case "assert":
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.value,
                                reach,
                                env,
                            ),
                        );
                        break;
                    case "return":
                        if (trackUnitIntervalReturns) {
                            sawReturn = true;
                            if (
                                !statement.value ||
                                !isUnitIntervalExpr(statement.value, env)
                            ) {
                                allReturnsUnitInterval = false;
                            }
                        }
                        if (statement.value) {
                            discardCond = orGuard(
                                discardCond,
                                collectExpressionDiscards(
                                    statement.value,
                                    reach,
                                    env,
                                ),
                            );
                            if (trackBoolReturns) {
                                const returned = analyzeBoolExpr(
                                    statement.value,
                                    env,
                                );
                                returnTrue = orGuard(
                                    returnTrue,
                                    andGuard(reach, returned.mayBeTrue),
                                );
                                returnFalse = orGuard(
                                    returnFalse,
                                    andGuard(reach, returned.mayBeFalse),
                                );
                            }
                        }
                        reach = NEVER_GUARD;
                        break;
                    case "block":
                        walk(statement.statements, reach, env);
                        if (alwaysReturns(statement.statements))
                            reach = NEVER_GUARD;
                        break;
                    case "if": {
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.condition,
                                reach,
                                env,
                            ),
                        );
                        const cond = analyzeBoolExpr(statement.condition, env);
                        const thenReach = andGuard(reach, cond.mayBeTrue);
                        const elseReach = andGuard(reach, cond.mayBeFalse);
                        walk(statement.statements, thenReach, env);
                        if (statement.alternative)
                            walk(statement.alternative, elseReach, env);
                        const thenExits = alwaysReturns(statement.statements);
                        const elseExits = statement.alternative
                            ? alwaysReturns(statement.alternative)
                            : false;
                        if (thenExits && elseExits) {
                            reach = NEVER_GUARD;
                        } else if (thenExits) {
                            reach = elseReach;
                        } else if (elseExits) {
                            reach = thenReach;
                        }
                        break;
                    }
                    case "for": {
                        const loopEnv = new Map(env);
                        if (statement.initializer) {
                            walk([statement.initializer], reach, loopEnv);
                            if (
                                statement.initializer.kind === "let" ||
                                statement.initializer.kind === "const"
                            ) {
                                const binding = bindingForInitializer(
                                    statement.initializer.value,
                                    loopEnv,
                                );
                                if (binding)
                                    loopEnv.set(
                                        statement.initializer.name,
                                        binding,
                                    );
                                else loopEnv.delete(statement.initializer.name);
                            } else if (statement.initializer.kind === "var") {
                                loopEnv.delete(statement.initializer.name);
                            }
                        }
                        if (statement.condition) {
                            discardCond = orGuard(
                                discardCond,
                                collectExpressionDiscards(
                                    statement.condition,
                                    reach,
                                    loopEnv,
                                ),
                            );
                        }
                        const bodyReach = statement.condition
                            ? andGuard(
                                  reach,
                                  analyzeBoolExpr(statement.condition, loopEnv)
                                      .mayBeTrue,
                              )
                            : reach;
                        walk(statement.statements, bodyReach, loopEnv);
                        if (statement.update)
                            walk([statement.update], bodyReach, loopEnv);
                        break;
                    }
                    case "while": {
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.condition,
                                reach,
                                env,
                            ),
                        );
                        const bodyReach = andGuard(
                            reach,
                            analyzeBoolExpr(statement.condition, env).mayBeTrue,
                        );
                        walk(statement.statements, bodyReach, env);
                        break;
                    }
                    case "loop":
                        walk(statement.statements, reach, env);
                        if (statement.continuing)
                            walk(statement.continuing, reach, env);
                        if (statement.breakIf) {
                            discardCond = orGuard(
                                discardCond,
                                collectExpressionDiscards(
                                    statement.breakIf,
                                    reach,
                                    env,
                                ),
                            );
                        }
                        break;
                    case "switch":
                        discardCond = orGuard(
                            discardCond,
                            collectExpressionDiscards(
                                statement.selector,
                                reach,
                                env,
                            ),
                        );
                        for (const clause of statement.clauses) {
                            walk(clause.statements, reach, env);
                        }
                        break;
                    default:
                        break;
                }
            }
        };

        const rootEnv = new Map(moduleEnv);
        for (let i = 0; i < parameters.length; ++i) {
            const parameter = parameters[i]!;
            if (
                bindSymbolicParams &&
                isScalarVectorType(parameter.type) &&
                !mutated.has(parameter.name)
            ) {
                rootEnv.set(parameter.name, {
                    kind: "uniform",
                    paramIndex: i,
                    byteOffset: 0,
                    type: parameter.type,
                });
            } else {
                rootEnv.delete(parameter.name);
            }
        }
        walk(statements, ANY_GUARD, rootEnv);
        return {
            discardCond,
            returnTrue,
            returnFalse,
            returnsUnitInterval:
                trackUnitIntervalReturns && sawReturn && allReturnsUnitInterval,
        };
    };

    const { sorted: sortedFunctions, cyclic: cyclicFunctions } =
        sortFunctionsByCallGraph(fragment.functions ?? []);
    for (const fn of cyclicFunctions) {
        helpers.set(fn.name, {
            hasSideEffect: true,
            isVoid: !fn.returnType,
            discardCond: ANY_GUARD,
        });
    }
    for (const fn of sortedFunctions) {
        const hasPointerParam = fn.parameters.some((parameter) =>
            parameter.type.includes("ptr<"),
        );
        const hasSideEffect =
            hasPointerParam ||
            statementsHaveSideEffect(fn.statements, storageBufferNames) ||
            statementsCallSideEffectHelperOrWritePrivate(
                fn.statements,
                privateNames,
                helpers,
            );
        const isBoolHelper = fn.returnType === "bool";
        const isScalarFloatHelper = fn.returnType === "f32";
        const body = analyzeBody(
            fn.statements,
            fn.parameters,
            true,
            isBoolHelper,
            isScalarFloatHelper && !hasSideEffect,
        );
        helpers.set(fn.name, {
            hasSideEffect,
            isVoid: !fn.returnType,
            discardCond: body.discardCond,
            ...(isScalarFloatHelper &&
            !hasSideEffect &&
            body.discardCond.kind === "never" &&
            body.returnsUnitInterval
                ? { returnsUnitInterval: true }
                : {}),
            ...(isBoolHelper && body.discardCond.kind === "never"
                ? {
                      boolResult: {
                          mayBeTrue: body.returnTrue,
                          mayBeFalse: body.returnFalse,
                      },
                  }
                : {}),
        });
    }

    const entryAnalysis = analyzeBody(
        fragment.entryPoint.statements,
        fragment.entryPoint.parameters,
        false,
        false,
        false,
    );
    const flattened = flattenClausesToGuards(entryAnalysis.discardCond);
    if (!flattened) return undefined;
    const { activeClauses, guards } = flattened;

    const falseLit: ShaderExpression = { kind: "path", parts: ["false"] };
    const trueLit: ShaderExpression = { kind: "path", parts: ["true"] };
    const noopVoidHelpers = new Set<string>();

    const rewriteExpr = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
    ): ShaderExpression => {
        if (!expressionCallsSideEffectHelper(expression, helpers)) {
            const boolSummary = analyzeBoolExpr(expression, env);
            if (
                boolSummary.mayBeTrue.kind !== "any" &&
                isProvablyFalseUnderClauses(
                    boolSummary.mayBeTrue,
                    activeClauses,
                )
            ) {
                return falseLit;
            }
            if (
                boolSummary.mayBeFalse.kind !== "any" &&
                isProvablyFalseUnderClauses(
                    boolSummary.mayBeFalse,
                    activeClauses,
                )
            ) {
                return trueLit;
            }
        }
        switch (expression.kind) {
            case "binary":
                return {
                    ...expression,
                    left: rewriteExpr(expression.left, env),
                    right: rewriteExpr(expression.right, env),
                };
            case "unary":
                return {
                    ...expression,
                    operand: rewriteExpr(expression.operand, env),
                };
            case "call":
            case "construct":
                return {
                    ...expression,
                    arguments: expression.arguments.map((arg) =>
                        rewriteExpr(arg, env),
                    ),
                };
            case "index":
                return {
                    ...expression,
                    expression: rewriteExpr(expression.expression, env),
                    index: rewriteExpr(expression.index, env),
                };
            case "member":
                return {
                    ...expression,
                    expression: rewriteExpr(expression.expression, env),
                };
            default:
                return expression;
        }
    };

    const rewriteBody = (
        statements: readonly ShaderStatement[],
        parameterNames: readonly string[],
    ): ShaderStatement[] => {
        const mutated = new Set<string>();
        collectMutatedLocals(statements, mutated);

        const rewriteList = (
            list: readonly ShaderStatement[],
            parentEnv: ReadonlyMap<string, LocalBinding>,
        ): ShaderStatement[] => {
            const env = new Map(parentEnv);
            const out: ShaderStatement[] = [];
            for (const statement of list) {
                switch (statement.kind) {
                    case "discard":
                        // Provably unreachable under `activeClauses`.
                        break;
                    case "expression": {
                        if (
                            statement.value.kind === "call" &&
                            !statement.value.arguments.some((arg) =>
                                expressionCallsSideEffectHelper(arg, helpers),
                            )
                        ) {
                            const callee = helpers.get(statement.value.name);
                            const callIsNoop =
                                noopVoidHelpers.has(statement.value.name) ||
                                (callee !== undefined &&
                                    callee.isVoid &&
                                    !callee.hasSideEffect &&
                                    isProvablyFalseUnderClauses(
                                        instantiateGuardCondition(
                                            callee.discardCond,
                                            statement.value.arguments,
                                            env,
                                        ),
                                        activeClauses,
                                    ));
                            if (callIsNoop) break;
                        }
                        out.push({
                            ...statement,
                            value: rewriteExpr(statement.value, env),
                        });
                        break;
                    }
                    case "let":
                    case "const": {
                        const binding = bindingForInitializer(
                            statement.value,
                            env,
                        );
                        const value = rewriteExpr(statement.value, env);
                        if (binding) env.set(statement.name, binding);
                        else env.delete(statement.name);
                        out.push({ ...statement, value });
                        break;
                    }
                    case "var": {
                        const binding =
                            !mutated.has(statement.name) && statement.value
                                ? bindingForInitializer(statement.value, env)
                                : undefined;
                        const value = statement.value
                            ? rewriteExpr(statement.value, env)
                            : undefined;
                        if (binding) env.set(statement.name, binding);
                        else env.delete(statement.name);
                        out.push(
                            value ? { ...statement, value } : { ...statement },
                        );
                        break;
                    }
                    case "assign":
                        out.push({
                            ...statement,
                            target: rewriteExpr(statement.target, env),
                            value: rewriteExpr(statement.value, env),
                        });
                        break;
                    case "increment":
                        out.push({
                            ...statement,
                            target: rewriteExpr(statement.target, env),
                        });
                        break;
                    case "assert":
                        out.push({
                            ...statement,
                            value: rewriteExpr(statement.value, env),
                        });
                        break;
                    case "return":
                        out.push(
                            statement.value
                                ? {
                                      ...statement,
                                      value: rewriteExpr(statement.value, env),
                                  }
                                : statement,
                        );
                        // Stop after an unconditional return to avoid dead statements.
                        return out;
                    case "block": {
                        const rewritten = rewriteList(
                            statement.statements,
                            env,
                        );
                        if (rewritten.length > 0) {
                            out.push({ kind: "block", statements: rewritten });
                        }
                        if (alwaysReturns(rewritten)) return out;
                        break;
                    }
                    case "if": {
                        const pureCond = !expressionCallsSideEffectHelper(
                            statement.condition,
                            helpers,
                        );
                        const condSummary = analyzeBoolExpr(
                            statement.condition,
                            env,
                        );
                        if (
                            pureCond &&
                            isProvablyFalseUnderClauses(
                                condSummary.mayBeTrue,
                                activeClauses,
                            )
                        ) {
                            if (statement.alternative) {
                                const alt = rewriteList(
                                    statement.alternative,
                                    env,
                                );
                                if (alt.length > 0) {
                                    out.push({ kind: "block", statements: alt });
                                }
                                if (alwaysReturns(alt)) return out;
                            }
                            break;
                        }
                        if (
                            pureCond &&
                            isProvablyFalseUnderClauses(
                                condSummary.mayBeFalse,
                                activeClauses,
                            )
                        ) {
                            const thenBranch = rewriteList(
                                statement.statements,
                                env,
                            );
                            if (thenBranch.length > 0) {
                                out.push({
                                    kind: "block",
                                    statements: thenBranch,
                                });
                            }
                            if (alwaysReturns(thenBranch)) return out;
                            break;
                        }
                        const condition = rewriteExpr(statement.condition, env);
                        const thenBranch = rewriteList(
                            statement.statements,
                            env,
                        );
                        const altBranch = statement.alternative
                            ? rewriteList(statement.alternative, env)
                            : undefined;
                        out.push({
                            kind: "if",
                            condition,
                            statements: thenBranch,
                            ...(altBranch ? { alternative: altBranch } : {}),
                        });
                        if (
                            altBranch &&
                            alwaysReturns(thenBranch) &&
                            alwaysReturns(altBranch)
                        ) {
                            return out;
                        }
                        break;
                    }
                    case "for": {
                        const loopEnv = new Map(env);
                        const initializer = statement.initializer
                            ? rewriteList([statement.initializer], loopEnv)[0]
                            : undefined;
                        if (statement.initializer) {
                            if (
                                statement.initializer.kind === "let" ||
                                statement.initializer.kind === "const"
                            ) {
                                const binding = bindingForInitializer(
                                    statement.initializer.value,
                                    loopEnv,
                                );
                                if (binding)
                                    loopEnv.set(
                                        statement.initializer.name,
                                        binding,
                                    );
                                else loopEnv.delete(statement.initializer.name);
                            } else if (statement.initializer.kind === "var") {
                                loopEnv.delete(statement.initializer.name);
                            }
                        }
                        const condition = statement.condition
                            ? rewriteExpr(statement.condition, loopEnv)
                            : undefined;
                        const update = statement.update
                            ? rewriteList([statement.update], loopEnv)[0]
                            : undefined;
                        out.push({
                            kind: "for",
                            ...(initializer ? { initializer } : {}),
                            ...(condition ? { condition } : {}),
                            ...(update ? { update } : {}),
                            statements: rewriteList(
                                statement.statements,
                                loopEnv,
                            ),
                        });
                        break;
                    }
                    case "while":
                        out.push({
                            kind: "while",
                            condition: rewriteExpr(statement.condition, env),
                            statements: rewriteList(statement.statements, env),
                        });
                        break;
                    case "loop":
                        out.push({
                            kind: "loop",
                            statements: rewriteList(statement.statements, env),
                            ...(statement.continuing
                                ? {
                                      continuing: rewriteList(
                                          statement.continuing,
                                          env,
                                      ),
                                  }
                                : {}),
                            ...(statement.breakIf
                                ? {
                                      breakIf: rewriteExpr(
                                          statement.breakIf,
                                          env,
                                      ),
                                  }
                                : {}),
                        });
                        break;
                    case "switch":
                        out.push({
                            kind: "switch",
                            selector: rewriteExpr(statement.selector, env),
                            clauses: statement.clauses.map((clause) => ({
                                ...clause,
                                statements: rewriteList(clause.statements, env),
                            })),
                        });
                        break;
                    default:
                        out.push(statement);
                        break;
                }
            }
            return out;
        };

        const rootEnv = new Map(moduleEnv);
        for (const parameterName of parameterNames) {
            rootEnv.delete(parameterName);
        }
        return rewriteList(statements, rootEnv);
    };

    const isNoopVoidStatement = (statement: ShaderStatement): boolean => {
        switch (statement.kind) {
            case "return":
                return !statement.value;
            case "let":
            case "const":
                return !expressionCallsSideEffectHelper(
                    statement.value,
                    helpers,
                );
            case "var":
                return (
                    !statement.value ||
                    !expressionCallsSideEffectHelper(statement.value, helpers)
                );
            case "block":
                return statement.statements.every(isNoopVoidStatement);
            default:
                return false;
        }
    };

    const rewrittenStatementsByName = new Map<string, ShaderStatement[]>();
    const rewrittenDiscardingHelpers = new Set<string>();
    for (const fn of sortedFunctions) {
        const analysis = helpers.get(fn.name);
        const rewrittenStatements = rewriteBody(
            fn.statements,
            fn.parameters.map((parameter) => parameter.name),
        );
        const calledDiscarding = new Set<string>();
        collectDirectHelperCallsInStatements(
            rewrittenStatements,
            rewrittenDiscardingHelpers,
            calledDiscarding,
        );
        const stillDiscards =
            statementsHaveDiscard(rewrittenStatements) ||
            calledDiscarding.size > 0;
        if (stillDiscards) {
            rewrittenDiscardingHelpers.add(fn.name);
        }
        if (
            !fn.returnType &&
            analysis &&
            !analysis.hasSideEffect &&
            !stillDiscards &&
            rewrittenStatements.every(isNoopVoidStatement)
        ) {
            noopVoidHelpers.add(fn.name);
        }
        rewrittenStatementsByName.set(fn.name, rewrittenStatements);
    }
    const rewrittenFunctions: ShaderFunction[] = (fragment.functions ?? []).map(
        (fn) => ({
            ...fn,
            statements:
                rewrittenStatementsByName.get(fn.name) ?? fn.statements,
        }),
    );

    const rewrittenEntryStatements = rewriteBody(
        fragment.entryPoint.statements,
        fragment.entryPoint.parameters.map((parameter) => parameter.name),
    );
    const provisionalFragment: ShaderModule = {
        ...fragment,
        ...(fragment.functions ? { functions: rewrittenFunctions } : {}),
        entryPoint: {
            ...fragment.entryPoint,
            statements: rewrittenEntryStatements,
        },
    };
    const reachableHelpers = collectReferencedHelperNames(provisionalFragment);
    const prunedFunctions = rewrittenFunctions.filter((fn) =>
        reachableHelpers.has(fn.name),
    );
    const specializedFragment: ShaderModule = {
        ...provisionalFragment,
        ...(fragment.functions ? { functions: prunedFunctions } : {}),
    };
    if (fragmentDiscards(specializedFragment)) return undefined;

    return {
        program: {
            ...program,
            fragment: specializedFragment,
        },
        guards,
    };
}

/** True when the fragment stage can discard pixels or write `@builtin(frag_depth)`. */
export function fragmentModifiesDepthOrDiscards(
    fragment: ShaderModule,
): boolean {
    return fragmentWritesDepth(fragment) || fragmentDiscards(fragment);
}

/** True when the fragment stage writes storage buffers/textures or atomics. */
export function fragmentHasSideEffects(
    fragment: ShaderModule,
    storageBuffers: readonly { name: string; fragment: boolean }[],
): boolean {
    const storageBufferNames = new Set(
        storageBuffers
            .filter((buffer) => buffer.fragment)
            .map((buffer) => buffer.name),
    );
    return (
        statementsHaveSideEffect(
            fragment.entryPoint.statements,
            storageBufferNames,
        ) ||
        (fragment.functions ?? []).some((helper) =>
            statementsHaveSideEffect(helper.statements, storageBufferNames),
        )
    );
}

/**
 * Strip fragment output channels that a custom additive blend state provably
 * multiplies by zero and never references through destination factors, so
 * Tint and DXC dead-code-eliminate unreachable lighting, shadow and texture
 * work (and `pruneUnusedVertexOutputs` drops now-unused vertex outputs).
 */
export function stripDeadBlendFragment(
    program: ShaderIrProgram,
    blend: CompiledBlendState | undefined,
): ShaderIrProgram {
    if (!blend) return program;
    const [srcColor, dstColor, srcAlpha, dstAlpha] = blend;
    const usesSrcColor = (factor: string): boolean =>
        factor === "src" || factor === "one-minus-src";
    const usesSrcAlpha = (factor: string): boolean =>
        factor === "src-alpha" ||
        factor === "one-minus-src-alpha" ||
        factor === "src-alpha-saturated";
    const rgbDead =
        srcColor === "zero" &&
        !usesSrcColor(dstColor) &&
        !usesSrcColor(srcAlpha) &&
        !usesSrcColor(dstAlpha);
    const alphaDead =
        srcAlpha === "zero" &&
        !usesSrcAlpha(srcColor) &&
        !usesSrcAlpha(dstColor) &&
        !usesSrcAlpha(dstAlpha);
    if (!rgbDead && !alphaDead) return program;

    const fragment = program.fragment;
    const entry = fragment.entryPoint;
    // Only strip single-RT `@location(0) vec4<f32>` fragments (never MRT or `frag_depth`).
    if (
        entry.returnType !== "vec4<f32>" ||
        entry.returnAttribute?.kind !== "location" ||
        String(entry.returnAttribute.value) !== "0" ||
        fragmentWritesDepth(fragment)
    )
        return program;
    // Preserve any fragment that writes storage buffers/textures or atomics.
    if (fragmentHasSideEffects(fragment, program.reflection.storageBuffers))
        return program;

    const zeroLit: ShaderExpression = { kind: "number", value: "0.0" };
    const zeroVec4: ShaderExpression = {
        kind: "construct",
        type: "vec4<f32>",
        arguments: [zeroLit, zeroLit, zeroLit, zeroLit],
    };
    const entryHasDiscard = statementsHaveDiscard(entry.statements);
    const helpersHaveDiscard = (fragment.functions ?? []).some((helper) =>
        statementsHaveDiscard(helper.statements),
    );

    if (rgbDead && alphaDead && !entryHasDiscard && !helpersHaveDiscard) {
        return {
            ...program,
            fragment: {
                ...fragment,
                structs: [],
                functions: [],
                entryPoint: {
                    ...entry,
                    parameters: [],
                    statements: [{ kind: "return", value: zeroVec4 }],
                },
            },
        };
    }

    const localName = "bbl_blend_out";
    const rewriteReturn = (value: ShaderExpression): ShaderStatement => {
        if (rgbDead && alphaDead) {
            if (!helpersHaveDiscard) {
                return { kind: "return", value: zeroVec4 };
            }
            return {
                kind: "block",
                statements: [
                    { kind: "let", name: localName, value },
                    { kind: "return", value: zeroVec4 },
                ],
            };
        }
        const masked: ShaderExpression = rgbDead
            ? {
                  kind: "construct",
                  type: "vec4<f32>",
                  arguments: [
                      zeroLit,
                      zeroLit,
                      zeroLit,
                      {
                          kind: "member",
                          expression: { kind: "path", parts: [localName] },
                          member: "a",
                      },
                  ],
              }
            : {
                  kind: "construct",
                  type: "vec4<f32>",
                  arguments: [
                      {
                          kind: "member",
                          expression: { kind: "path", parts: [localName] },
                          member: "rgb",
                      },
                      zeroLit,
                  ],
              };
        return {
            kind: "block",
            statements: [
                { kind: "let", name: localName, value },
                { kind: "return", value: masked },
            ],
        };
    };

    const rewriteStatements = (
        statements: ShaderStatement[],
    ): ShaderStatement[] =>
        statements.map((statement): ShaderStatement => {
            switch (statement.kind) {
                case "return":
                    return statement.value
                        ? rewriteReturn(statement.value)
                        : statement;
                case "block":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "if":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                        ...(statement.alternative
                            ? {
                                  alternative: rewriteStatements(
                                      statement.alternative,
                                  ),
                              }
                            : {}),
                    };
                case "for":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "while":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                    };
                case "loop":
                    return {
                        ...statement,
                        statements: rewriteStatements(statement.statements),
                        ...(statement.continuing
                            ? {
                                  continuing: rewriteStatements(
                                      statement.continuing,
                                  ),
                              }
                            : {}),
                    };
                case "switch":
                    return {
                        ...statement,
                        clauses: statement.clauses.map((clause) => ({
                            ...clause,
                            statements: rewriteStatements(clause.statements),
                        })),
                    };
                default:
                    return statement;
            }
        });

    return {
        ...program,
        fragment: {
            ...fragment,
            entryPoint: {
                ...entry,
                statements: rewriteStatements(entry.statements),
            },
        },
    };
}

export function emitNativeWgslProgram(
    program: ShaderIrProgram,
    stage: ShaderStage,
    /**
     * The `const` lines the pin's own prelude writes for this program's
     * defines (`pinnedShaderDefineText`). They are the one part of the
     * prelude this port does not re-address: a `const` needs no SDL
     * binding or location, so the pin's text is spliced unchanged, in the
     * pin's own position — after the uniform blocks, before `VertexInput`.
     */
    defineText = "",
): string {
    const block = program.reflection.uniformBlocks.find(
        (candidate) => candidate.stage === stage,
    );
    const stageModule =
        stage === "vertex"
            ? pruneUnusedVertexOutputs(program.vertex, program.fragment)
            : program.fragment;
    const module = specializeExternalTextureLoads(
        specializeMixedUniformRoot(stageModule, block),
        program,
    );
    // SDL_GPU's graphics binding convention puts vertex resources in group 0
    // and fragment resources in group 2. Texture/sampler pairs occupy bindings
    // `2n`/`2n + 1`, with external textures bound as plain `texture_2d<f32>`
    // over their baked RGBA8 video frame (`specializeExternalTextureLoads`).
    // Storage buffers follow every sampled texture in that same resource group.
    const resourceGroup = stage === "vertex" ? 0 : 2;
    const preludeSpec: ShaderWgslPreludeSpec = {
        uniformBlocks: nativeUniformBlock(block),
        samplers: {
            group: resourceGroup,
            firstBinding: 0,
            declarations:
                program.reflection.samplers.length > 0
                    ? program.reflection.samplerDeclarations
                    : [],
            externalAs2d: true,
        },
        storageBuffers: {
            group: resourceGroup,
            firstBinding: program.reflection.samplerDeclarations.length * 2,
            buffers: program.reflection.storageBuffers.filter(
                (buffer) => buffer[stage],
            ),
        },
        storageBeforeSamplers: true,
        defineText,
        ...(stage === "vertex"
            ? { vertexAttributes: program.reflection.attributes }
            : {}),
    };
    // Struct members and direct entry parameters both carry authored stage IO.
    const entry: ShaderEntryPoint = {
        ...module.entryPoint,
        stage,
    };
    return [
        "// Native-specialized WGSL generated from the bblitec typed shader IR.",
        ...emitShaderWgslPrelude(preludeSpec),
        ...module.structs.map((structure) => `${emitStruct(structure)};`),
        "",
        ...emitHelpers(module),
        emitEntryPoint(entry),
        "",
    ].join("\n");
}
