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
 * Strip a fragment module down to a void-return depth-prepass entry point:
 * move the original entry body into a non-entry helper and invoke it from
 * `@fragment fn mainFragment(...)` with no color output. Preserves all
 * `discard` paths and exact interstage `@location`/`@builtin` input signatures
 * so Tint + DXC dead-code-eliminate color-only lighting, shadows, and textures.
 */
export function stripDepthPrepassFragment(
    fragment: ShaderModule,
): ShaderModule {
    const entry = fragment.entryPoint;
    const usedFnNames = new Set([
        ...(fragment.functions ?? []).map((fn) => fn.name),
        entry.name,
    ]);
    let innerName = "bbl_depth_prepass_inner";
    while (usedFnNames.has(innerName)) innerName += "_";

    const paramNames = new Set(entry.parameters.map((param) => param.name));
    let unusedName = "_bbl_unused";
    while (paramNames.has(unusedName)) unusedName += "_";

    const inputStructNames = new Set(
        entry.parameters
            .filter((param) => !param.attribute)
            .map((param) => param.type),
    );
    const structs =
        entry.returnType && !inputStructNames.has(entry.returnType)
            ? fragment.structs.map((structure) =>
                  structure.name === entry.returnType
                      ? {
                            ...structure,
                            members: structure.members.map((member) => ({
                                name: member.name,
                                type: member.type,
                            })),
                        }
                      : structure,
              )
            : fragment.structs;

    const innerFunction: ShaderFunction = {
        name: innerName,
        parameters: entry.parameters.map((param) => ({
            name: param.name,
            type: param.type,
        })),
        ...(entry.returnType ? { returnType: entry.returnType } : {}),
        statements: entry.statements,
    };

    const callInner: ShaderExpression = {
        kind: "call",
        name: innerName,
        arguments: entry.parameters.map((param) => ({
            kind: "path",
            parts: [param.name],
        })),
    };
    const wrapperStatement: ShaderStatement = entry.returnType
        ? { kind: "let", name: unusedName, value: callInner }
        : { kind: "expression", value: callInner };

    return {
        ...fragment,
        structs,
        functions: [...(fragment.functions ?? []), innerFunction],
        entryPoint: {
            stage: entry.stage,
            name: entry.name,
            parameters: entry.parameters,
            statements: [wrapperStatement],
        },
    };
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
