import {
    emitShaderWgslPrelude,
    type ShaderWgslPreludeSpec,
} from "./shader-material-programs.js";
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
