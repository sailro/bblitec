import {
    emitShaderWgslPrelude,
    shaderSamplerName,
    shaderVertexInputStruct,
    type ShaderWgslPreludeSpec,
} from "./shader-material-programs.js";
import type { CompiledBlendState } from "./compiler/types.js";
import { GPU_VERTEX_ATTRIBUTES } from "./gpu-vertex-attributes.js";
import {
    composeInstanceCull,
    planInstanceStage,
    type InstanceRecordSource,
    type InstanceStageGlobal,
    type InstanceStagePlan,
} from "./shader-instance-stage.js";
import {
    expressionSome,
    forEachShaderStatement,
    mapShaderExpression,
    mapShaderModule,
    mapShaderStatements,
    reflectWgslModule,
    shaderInstanceLanes,
    shaderSystemUniformType,
    statementExpressions,
    statementSome,
    statementUsesPath,
} from "./shader-ir.js";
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

type ShaderAssignment = Extract<ShaderStatement, { kind: "assign" }>;

/** Whether the statements, nested bodies included, hold one that satisfies `test`. */
function statementsSome(
    statements: readonly ShaderStatement[],
    test: (statement: ShaderStatement) => boolean,
): boolean {
    let found = false;
    forEachShaderStatement(statements, (statement) => {
        found ||= test(statement);
    });
    return found;
}

/** Whether any expression the module states satisfies `test`. */
function moduleExpressionSome(
    module: ShaderModule,
    test: (expression: ShaderExpression) => boolean,
): boolean {
    return (
        (module.constants ?? []).some(({ value }) =>
            expressionSome(value, test),
        ) ||
        (module.privates ?? []).some(
            ({ value }) => value !== undefined && expressionSome(value, test),
        ) ||
        [...(module.functions ?? []), module.entryPoint].some((fn) =>
            fn.statements.some((statement) => statementSome(statement, test)),
        )
    );
}

/** Every name the statements declare, nested scopes and `for` initializers included. */
function declaredLocalNames(
    statements: readonly ShaderStatement[],
): Set<string> {
    const names = new Set<string>();
    forEachShaderStatement(statements, (statement) => {
        if (
            statement.kind === "let" ||
            statement.kind === "const" ||
            statement.kind === "var"
        )
            names.add(statement.name);
    });
    return names;
}

/** Whether a WGSL type spells the named type, alone or as a template argument. */
function typeSpellsName(type: string | undefined, name: string): boolean {
    return type !== undefined && type.split(/[^A-Za-z0-9_]+/).includes(name);
}

/** A fragment `@location` input: a direct entry parameter, or a member of an entry input struct. */
interface FragmentStageInput {
    readonly location: number;
    readonly name: string;
    readonly type: string;
    /** The entry parameter that carries it; a direct input is its own. */
    readonly parameter: string;
    /** The struct that declares it, for a member. */
    readonly structName?: string;
}

function fragmentStageInputs(fragment: ShaderModule): FragmentStageInput[] {
    const inputs: FragmentStageInput[] = [];
    for (const parameter of fragment.entryPoint.parameters) {
        if (parameter.attribute) {
            if (parameter.attribute.kind === "location")
                inputs.push({
                    location: Number(parameter.attribute.value),
                    name: parameter.name,
                    type: parameter.type,
                    parameter: parameter.name,
                });
            continue;
        }
        const structure = fragment.structs.find(
            (candidate) => candidate.name === parameter.type,
        );
        for (const member of structure?.members ?? []) {
            if (member.attribute?.kind === "location")
                inputs.push({
                    location: Number(member.attribute.value),
                    name: member.name,
                    type: member.type,
                    parameter: parameter.name,
                    structName: parameter.type,
                });
        }
    }
    return inputs;
}

/**
 * Whether the fragment can read a stage input. A direct parameter is read by
 * its name in the entry body. A struct member is read by its field name
 * anywhere in the module, since the struct value can travel to a helper; a
 * field of another struct with that name keeps the input too.
 */
function fragmentMentionsInput(
    fragment: ShaderModule,
    input: FragmentStageInput,
    entryLocals: ReadonlySet<string>,
): boolean {
    if (input.structName === undefined) {
        return (
            entryLocals.has(input.name) ||
            fragment.entryPoint.statements.some((statement) =>
                statementUsesPath(
                    statement,
                    (parts) => parts[0] === input.name,
                ),
            )
        );
    }
    return moduleExpressionSome(fragment, (node) =>
        node.kind === "member"
            ? node.member === input.name
            : node.kind === "path" && node.parts.includes(input.name, 1),
    );
}

/** Whether the struct is more than a stage-input carrier: built by value, returned by the entry, or nested in another declaration. */
function structHasOtherRoles(module: ShaderModule, name: string): boolean {
    return (
        typeSpellsName(module.entryPoint.returnType, name) ||
        module.structs.some(
            (structure) =>
                structure.name !== name &&
                structure.members.some((member) =>
                    typeSpellsName(member.type, name),
                ),
        ) ||
        (module.bindings ?? []).some((binding) =>
            typeSpellsName(binding.type, name),
        ) ||
        moduleExpressionSome(
            module,
            (node) => node.kind === "call" && node.name === name,
        )
    );
}

/** Whether anything but an entry parameter of exactly that type spells the struct's name. */
function structTypeIsSpelled(module: ShaderModule, name: string): boolean {
    return (
        (module.functions ?? []).some(
            (fn) =>
                typeSpellsName(fn.returnType, name) ||
                fn.parameters.some((parameter) =>
                    typeSpellsName(parameter.type, name),
                ),
        ) ||
        module.entryPoint.parameters.some(
            (parameter) =>
                parameter.type !== name && typeSpellsName(parameter.type, name),
        ) ||
        (module.privates ?? []).some((variable) =>
            typeSpellsName(variable.type, name),
        ) ||
        (module.constants ?? []).some((constant) =>
            typeSpellsName(constant.type, name),
        ) ||
        [...(module.functions ?? []), module.entryPoint].some((fn) =>
            statementsSome(
                fn.statements,
                (statement) =>
                    (statement.kind === "let" ||
                        statement.kind === "const" ||
                        statement.kind === "var") &&
                    typeSpellsName(statement.type, name),
            ),
        )
    );
}

/** The long spelling of a scalar or vector interstage type; nothing for any other type. */
function interstageValueType(type: string): string | undefined {
    const compact = type.replace(/\s+/g, "");
    const short = /^vec([234])([fiu])$/.exec(compact);
    const long = short ? `vec${short[1] ?? ""}<${short[2] ?? ""}32>` : compact;
    return /^(?:[fiu]32|vec[234]<[fiu]32>)$/.test(long) ? long : undefined;
}

/** A scalar or vector value written with literals alone. */
function isInterstageLiteral(expression: ShaderExpression): boolean {
    switch (expression.kind) {
        case "number":
            return true;
        case "unary":
            return (
                expression.operator === "-" &&
                expression.operand.kind === "number"
            );
        case "construct":
        case "call": {
            const type =
                expression.kind === "call" ? expression.name : expression.type;
            return (
                (interstageValueType(type) !== undefined ||
                    /^vec[234]$/.test(type)) &&
                expression.arguments.every(isInterstageLiteral)
            );
        }
        default:
            return false;
    }
}

/** The struct a vertex entry returns its stage outputs in; a directly attributed return has none. */
function vertexOutputStruct(vertex: ShaderModule): ShaderStruct | undefined {
    const returnType = vertex.entryPoint.returnType;
    if (!returnType || vertex.entryPoint.returnAttribute) return undefined;
    return vertex.structs.find((structure) => structure.name === returnType);
}

/** How a vertex entry writes the one variable it returns its outputs in. */
interface VertexOutputUse {
    /** Assigned or read whole outside a `return`, or its address taken: no per-field fact holds. */
    readonly opaque: boolean;
    /** The plain `variable.field = value` statements, by field. */
    readonly stores: ReadonlyMap<string, readonly ShaderAssignment[]>;
    /** Fields read, or written any other way (a component, a compound assignment). */
    readonly touched: ReadonlySet<string>;
    /** Fields a top-level store writes before any `return` can run. */
    readonly always: ReadonlySet<string>;
}

/**
 * The per-field writes of a vertex entry whose every `return` names one
 * variable, declared once at the top of the body as an uninitialized `var` of
 * the output struct. Any other shape has no answer.
 */
function vertexOutputUse(
    vertex: ShaderModule,
    returnStruct: ShaderStruct,
): VertexOutputUse | undefined {
    const entry = vertex.entryPoint;
    const returned: Array<string | undefined> = [];
    forEachShaderStatement(entry.statements, (statement) => {
        if (statement.kind !== "return") return;
        const value = statement.value;
        returned.push(
            value?.kind === "path" && value.parts.length === 1
                ? value.parts[0]
                : undefined,
        );
    });
    const variable = returned[0];
    if (
        variable === undefined ||
        returned.some((other) => other !== variable) ||
        entry.parameters.some((parameter) => parameter.name === variable)
    )
        return undefined;
    const declarations: ShaderStatement[] = [];
    forEachShaderStatement(entry.statements, (statement) => {
        if (
            (statement.kind === "let" ||
                statement.kind === "const" ||
                statement.kind === "var") &&
            statement.name === variable
        )
            declarations.push(statement);
    });
    const [declaration] = declarations;
    if (
        declarations.length !== 1 ||
        declaration?.kind !== "var" ||
        declaration.type !== returnStruct.name ||
        declaration.value !== undefined ||
        !entry.statements.includes(declaration)
    )
        return undefined;

    const storedField = (statement: ShaderStatement): string | undefined =>
        statement.kind === "assign" &&
        statement.operator === undefined &&
        statement.target.kind === "path" &&
        statement.target.parts.length === 2 &&
        statement.target.parts[0] === variable
            ? statement.target.parts[1]
            : undefined;
    const facts = { opaque: false };
    const stores = new Map<string, ShaderAssignment[]>();
    const touched = new Set<string>();
    const inspect = (expression: ShaderExpression): void => {
        expressionSome(expression, (node) => {
            if (node.kind === "path" && node.parts[0] === variable) {
                const field = node.parts[1];
                if (field === undefined) facts.opaque = true;
                else touched.add(field);
            }
            return false;
        });
    };
    forEachShaderStatement(entry.statements, (statement) => {
        // Every `return` names the variable whole, by the shape checked above.
        if (statement.kind === "return") return;
        const field = storedField(statement);
        if (field !== undefined && statement.kind === "assign") {
            const fieldStores = stores.get(field) ?? [];
            fieldStores.push(statement);
            stores.set(field, fieldStores);
            inspect(statement.value);
            return;
        }
        statementExpressions(statement).forEach(inspect);
    });
    const always = new Set<string>();
    for (const statement of entry.statements) {
        const field = storedField(statement);
        if (field !== undefined) always.add(field);
        if (statementsSome([statement], (nested) => nested.kind === "return"))
            break;
    }
    return { opaque: facts.opaque, stores, touched, always };
}

/**
 * The output fields the vertex stage always writes one literal to: a store at
 * the top of the body before any `return`, and every other store of the field,
 * on any branch, writing that same literal.
 */
function vertexConstantOutputs(
    use: VertexOutputUse | undefined,
): Map<string, ShaderExpression> {
    const constants = new Map<string, ShaderExpression>();
    if (!use || use.opaque) return constants;
    for (const field of use.always) {
        if (use.touched.has(field)) continue;
        const values = (use.stores.get(field) ?? []).map(({ value }) => value);
        const [first] = values;
        if (first === undefined || !values.every(isInterstageLiteral)) continue;
        const text = emitExpression(first);
        if (values.every((value) => emitExpression(value) === text))
            constants.set(field, first);
    }
    return constants;
}

/** What a paired vertex + fragment program leaves out of its interstage signature. */
interface InterstagePlan {
    /** Fragment-declared locations that no stage needs interpolated. */
    readonly dropped: ReadonlySet<number>;
    /** The dropped locations a fragment still reads, with the literal the vertex stage always writes. */
    readonly constants: ReadonlyMap<number, ShaderExpression>;
}

/**
 * The fragment without the plan's dropped inputs, each read of a constant one
 * replaced by its literal. Nothing when the fragment cannot lose them: it
 * still reads one, rebinds the parameter that carries one, or uses the input
 * struct for more than its stage inputs.
 */
function fragmentWithoutInterstageInputs(
    fragment: ShaderModule,
    plan: InterstagePlan,
): ShaderModule | undefined {
    const dropped = fragmentStageInputs(fragment).filter((input) =>
        plan.dropped.has(input.location),
    );
    if (dropped.length === 0) return fragment;
    const entry = fragment.entryPoint;
    const entryLocals = declaredLocalNames(entry.statements);
    const constantReads = dropped.flatMap((input) => {
        const literal = plan.constants.get(input.location);
        if (!literal) return [];
        const typed =
            (literal.kind === "call" && literal.name === input.type) ||
            (literal.kind === "construct" && literal.type === input.type);
        // The input's own type, whatever the literal's spelling infers.
        const value: ShaderExpression = typed
            ? literal
            : { kind: "call", name: input.type, arguments: [literal] };
        return [{ input, value }];
    });
    if (constantReads.some(({ input }) => entryLocals.has(input.parameter)))
        return undefined;
    const statements =
        constantReads.length === 0
            ? entry.statements
            : mapShaderStatements(entry.statements, (expression) => {
                  if (expression.kind !== "path") return expression;
                  for (const { input, value } of constantReads) {
                      const depth = input.structName === undefined ? 1 : 2;
                      if (
                          expression.parts[0] !== input.parameter ||
                          expression.parts[depth - 1] !== input.name
                      )
                          continue;
                      return expression.parts
                          .slice(depth)
                          .reduce<ShaderExpression>(
                              (inner, member) => ({
                                  kind: "member",
                                  expression: inner,
                                  member,
                              }),
                              value,
                          );
                  }
                  return expression;
              });
    const reduced: ShaderModule = {
        ...fragment,
        entryPoint: { ...entry, statements },
    };
    if (
        dropped.some((input) =>
            fragmentMentionsInput(reduced, input, entryLocals),
        )
    )
        return undefined;

    const droppedParameters = new Set<string>();
    const droppedMembers = new Map<string, Set<string>>();
    for (const input of dropped) {
        if (input.structName === undefined) {
            droppedParameters.add(input.name);
            continue;
        }
        const names = droppedMembers.get(input.structName) ?? new Set<string>();
        names.add(input.name);
        droppedMembers.set(input.structName, names);
    }
    const structs: ShaderStruct[] = [];
    for (const structure of reduced.structs) {
        const names = droppedMembers.get(structure.name);
        if (!names) {
            structs.push(structure);
            continue;
        }
        if (structHasOtherRoles(reduced, structure.name)) return undefined;
        const members = structure.members.filter(
            (member) => !names.has(member.name),
        );
        if (members.length > 0) {
            structs.push({ ...structure, members });
            continue;
        }
        // WGSL has no empty struct: its parameters leave with it, when
        // nothing else names either.
        const carriers = new Set(
            entry.parameters
                .filter((parameter) => parameter.type === structure.name)
                .map((parameter) => parameter.name),
        );
        if (
            structTypeIsSpelled(reduced, structure.name) ||
            [...carriers].some((carrier) => entryLocals.has(carrier)) ||
            statements.some((statement) =>
                statementUsesPath(
                    statement,
                    ([root]) => root !== undefined && carriers.has(root),
                ),
            )
        )
            return undefined;
        for (const carrier of carriers) droppedParameters.add(carrier);
    }
    return {
        ...reduced,
        structs,
        entryPoint: {
            ...reduced.entryPoint,
            parameters: entry.parameters.filter(
                (parameter) => !droppedParameters.has(parameter.name),
            ),
        },
    };
}

/**
 * The interstage inputs a program drops from every stage it emits: the ones
 * its fragment never reads, and the ones its vertex stage always writes one
 * literal to, which the fragment reads as that literal instead. A constant
 * the fragment cannot take in place of its reads stays an input.
 *
 * `fragment` is the program's discarding fragment. Its discard-free
 * specialization pairs with the same vertex stage and takes the same plan
 * (`specializeNoDiscardFragment`), so an input only that one would not read
 * stays in all three stages.
 */
function planInterstage(
    vertex: ShaderModule,
    fragment: ShaderModule,
): InterstagePlan {
    const none: InterstagePlan = { dropped: new Set(), constants: new Map() };
    const returnStruct = vertexOutputStruct(vertex);
    if (!returnStruct) return none;
    const inputs = fragmentStageInputs(fragment);
    const entryLocals = declaredLocalNames(fragment.entryPoint.statements);
    const dead = new Set(
        inputs
            .filter(
                (input) => !fragmentMentionsInput(fragment, input, entryLocals),
            )
            .map(({ location }) => location),
    );
    const literals = vertexConstantOutputs(
        vertexOutputUse(vertex, returnStruct),
    );
    const constants = new Map<number, ShaderExpression>();
    for (const input of inputs) {
        if (dead.has(input.location)) continue;
        const output = returnStruct.members.find(
            (member) =>
                member.attribute?.kind === "location" &&
                Number(member.attribute.value) === input.location,
        );
        const literal = output && literals.get(output.name);
        const type = output && interstageValueType(output.type);
        if (
            literal &&
            type !== undefined &&
            type === interstageValueType(input.type)
        )
            constants.set(input.location, literal);
    }
    const candidates: InterstagePlan[] = [
        { dropped: new Set([...dead, ...constants.keys()]), constants },
        { dropped: dead, constants: new Map() },
    ];
    return (
        candidates.find(
            (plan) =>
                fragmentWithoutInterstageInputs(fragment, plan) !== undefined,
        ) ?? none
    );
}

/**
 * The discarding fragment each discard-free specialization was derived from.
 * The two pair with one vertex stage, so the discarding fragment's interstage
 * plan is the one a specialization is emitted with.
 */
const noDiscardSourceFragments = new WeakMap<ShaderModule, ShaderModule>();

/**
 * D3D12 links separately compiled vertex and fragment stages by signature
 * register, and DXC packs interstage rows across all declared outputs. Strip
 * the vertex `@location` outputs the paired fragment stage does not declare,
 * or that the interstage plan drops from it, into a thin stage-output struct
 * so both stages declare identical interstage rows. A top-level store of a
 * stripped output that nothing reads back leaves the body too, when its value
 * reads locals alone: the stage keeps every resource it names.
 */
function pruneUnusedVertexOutputs(
    vertex: ShaderModule,
    fragment: ShaderModule,
    plan: InterstagePlan,
): ShaderModule {
    const returnStruct = vertexOutputStruct(vertex);
    if (!returnStruct) return vertex;
    const fragmentLocations = new Set(
        fragmentStageInputs(fragment)
            .map(({ location }) => location)
            .filter((location) => !plan.dropped.has(location)),
    );
    const keptMembers = returnStruct.members.filter(
        (member) =>
            member.attribute?.kind !== "location" ||
            fragmentLocations.has(Number(member.attribute.value)),
    );
    if (keptMembers.length === returnStruct.members.length) return vertex;
    const strippedNames = new Set(
        returnStruct.members
            .filter((member) => !keptMembers.includes(member))
            .map((member) => member.name),
    );
    const use = vertexOutputUse(vertex, returnStruct);
    const helperNames = new Set(
        (vertex.functions ?? []).map((helper) => helper.name),
    );
    const visibleLocals = new Set(
        vertex.entryPoint.parameters.map((parameter) => parameter.name),
    );
    const liveStatements = vertex.entryPoint.statements.filter((statement) => {
        if (
            statement.kind === "let" ||
            statement.kind === "const" ||
            statement.kind === "var"
        )
            visibleLocals.add(statement.name);
        if (!use || use.opaque || statement.kind !== "assign") return true;
        const field = [...use.stores].find(([, stores]) =>
            stores.includes(statement),
        )?.[0];
        return (
            field === undefined ||
            !strippedNames.has(field) ||
            use.touched.has(field) ||
            expressionHasSideEffect(statement.value) ||
            expressionSome(statement.value, (node) =>
                node.kind === "call"
                    ? helperNames.has(node.name)
                    : node.kind === "path" &&
                      !(
                          node.parts[0] !== undefined &&
                          visibleLocals.has(node.parts[0])
                      ),
            )
        );
    });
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
            statements: rewriteStatements(liveStatements),
        },
    };
}

/**
 * Whether the statements state a `discard`, outside the `if` bodies that
 * never run: `constant` tells what a condition holds in every invocation.
 */
function statementsHaveDiscard(
    statements: readonly ShaderStatement[],
    constant: (condition: ShaderExpression) => boolean | undefined = () =>
        undefined,
): boolean {
    const has = (nested: readonly ShaderStatement[]): boolean =>
        statementsHaveDiscard(nested, constant);
    for (const statement of statements) {
        switch (statement.kind) {
            case "discard":
                return true;
            case "block":
                if (has(statement.statements)) return true;
                break;
            case "if": {
                const holds = constant(statement.condition);
                if (
                    (holds !== false && has(statement.statements)) ||
                    (holds !== true &&
                        statement.alternative &&
                        has(statement.alternative))
                )
                    return true;
                break;
            }
            case "for":
            case "while":
                if (has(statement.statements)) return true;
                break;
            case "loop":
                if (
                    has(statement.statements) ||
                    (statement.continuing && has(statement.continuing))
                )
                    return true;
                break;
            case "switch":
                if (statement.clauses.some((clause) => has(clause.statements)))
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

export type NoDiscardGuardSource = "uniform" | "storage_scalar" | "storage_all";

export interface NoDiscardGuard {
    /** Byte offset of the scalar `f32` lane in the fragment uniform block or storage buffer (0 for `storage_all`). */
    readonly byteOffset: number;
    /** Comparison under which `discard;` MAY execute (`val <op> value` or `isnan(val)`). */
    readonly op: NoDiscardGuardOp;
    /** Clause index (`0..7`): guards sharing a clause are AND-ed; all clauses must be dead. */
    readonly clause: number;
    /** Finite numeric literal compared against the guarded lane(s). */
    readonly value: number;
    /** Data source (omitted / `"uniform"` for fragment uniform block). */
    readonly source?: NoDiscardGuardSource;
    /** Declared storage-buffer slot index when `source` is `"storage_scalar"` or `"storage_all"`. */
    readonly storageSlot?: number;
}

export interface NoDiscardSpecialization {
    /** Specialized program whose fragment stage contains no `discard;`. */
    readonly program: ShaderIrProgram;
    /** Compact DNF guard table (0..8 entries) proving `discard;` cannot execute. */
    readonly guards: readonly NoDiscardGuard[];
}

interface ScalarSourceOrigin {
    readonly source: NoDiscardGuardSource;
    readonly byteOffset: number;
    readonly storageSlot?: number;
    /** When set, refers to a helper parameter index rather than a uniform or storage buffer. */
    readonly paramIndex?: number;
}

interface GuardPredicate extends ScalarSourceOrigin {
    readonly op: NoDiscardGuardOp;
    readonly value: number;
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
    | (ScalarSourceOrigin & {
          readonly kind: "scalarSource";
          readonly type: ScalarVectorType;
      })
    | (ScalarSourceOrigin & {
          readonly kind: "clampedSource";
          readonly min: number;
          readonly max: number;
      })
    | (ScalarSourceOrigin & {
          readonly kind: "intCastSource";
          readonly castKind: "i32" | "u32";
          /** True when the cast wraps `x + c` with `0 <= fround(c) < 1`, so only `x == 0 => cast == 0` holds. */
          readonly hasUnitBias?: boolean;
      })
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

type VertexFlatValue =
    | (ScalarSourceOrigin & {
          readonly kind: "scalarSource";
          readonly type: ScalarVectorType;
      })
    | (ScalarSourceOrigin & {
          readonly kind: "clampedSource";
          readonly min: number;
          readonly max: number;
      })
    | {
          readonly kind: "number";
          readonly value: number;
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

const MAX_NO_DISCARD_GUARDS = 8;

const NEVER_GUARD: GuardCondition = { kind: "never" };
const ANY_GUARD: GuardCondition = { kind: "any" };

function parseFloatStorageArrayType(type: string):
    | { readonly elementType: ScalarVectorType; readonly stride: number }
    | undefined {
    const trimmed = type.replace(/\s+/g, "");
    switch (trimmed) {
        case "array<f32>":
            return { elementType: "f32", stride: 4 };
        case "array<vec2<f32>>":
        case "array<vec2f>":
            return { elementType: "vec2<f32>", stride: 8 };
        case "array<vec3<f32>>":
        case "array<vec3f>":
            return { elementType: "vec3<f32>", stride: 16 };
        case "array<vec4<f32>>":
        case "array<vec4f>":
            return { elementType: "vec4<f32>", stride: 16 };
        default:
            return undefined;
    }
}

function sameScalarSourceOrigin(
    a: ScalarSourceOrigin,
    b: ScalarSourceOrigin,
): boolean {
    return (
        a.source === b.source &&
        a.paramIndex === b.paramIndex &&
        a.storageSlot === b.storageSlot &&
        a.byteOffset === b.byteOffset
    );
}

function guardPredicateKey(predicate: GuardPredicate): string {
    const normalizedValue = Object.is(predicate.value, -0)
        ? 0
        : predicate.value;
    const owner =
        predicate.paramIndex !== undefined
            ? `p${predicate.paramIndex}`
            : predicate.source === "uniform"
              ? "u"
              : `${predicate.source}:${predicate.storageSlot ?? 0}`;
    return `${owner}:${predicate.byteOffset}:${predicate.op}:${normalizedValue}`;
}

function sameGuardPredicate(a: GuardPredicate, b: GuardPredicate): boolean {
    return (
        sameScalarSourceOrigin(a, b) &&
        a.op === b.op &&
        (Object.is(a.value, -0) ? 0 : a.value) ===
            (Object.is(b.value, -0) ? 0 : b.value)
    );
}

/**
 * True when predicate `stronger` logically implies predicate `weaker` for all
 * non-NaN values (so `stronger && weaker === stronger` and `¬weaker => ¬stronger`).
 */
function predicateImplies(
    stronger: GuardPredicate,
    weaker: GuardPredicate,
): boolean {
    if (!sameScalarSourceOrigin(stronger, weaker)) return false;
    if (sameGuardPredicate(stronger, weaker)) return true;
    const p = Object.is(stronger.value, -0) ? 0 : stronger.value;
    const q = Object.is(weaker.value, -0) ? 0 : weaker.value;
    switch (stronger.op) {
        case "gt":
            return (
                (weaker.op === "gt" ||
                    weaker.op === "ge" ||
                    weaker.op === "ne") &&
                p >= q
            );
        case "ge":
            if (weaker.op === "ge") return p >= q;
            return (weaker.op === "gt" || weaker.op === "ne") && p > q;
        case "lt":
            return (
                (weaker.op === "lt" ||
                    weaker.op === "le" ||
                    weaker.op === "ne") &&
                p <= q
            );
        case "le":
            if (weaker.op === "le") return p <= q;
            return (weaker.op === "lt" || weaker.op === "ne") && p < q;
        case "eq":
            switch (weaker.op) {
                case "eq":
                    return p === q;
                case "ne":
                    return p !== q;
                case "gt":
                    return p > q;
                case "ge":
                    return p >= q;
                case "lt":
                    return p < q;
                case "le":
                    return p <= q;
            }
        case "ne":
            return weaker.op === "ne" && p === q;
    }
}

function singleGuardCondition(predicate: GuardPredicate): GuardCondition {
    return { kind: "clauses", clauses: [[predicate]] };
}

/**
 * True when every predicate in `weakerClause` is implied by at least one
 * predicate in `strongerClause`, so `strongerClause => weakerClause` (and
 * therefore `¬weakerClause => ¬strongerClause`).
 */
function clauseImplies(
    strongerClause: readonly GuardPredicate[],
    weakerClause: readonly GuardPredicate[],
): boolean {
    return weakerClause.every((weaker) =>
        strongerClause.some((stronger) => predicateImplies(stronger, weaker)),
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
        // Within a conjunction, drop any predicate implied by a strictly
        // stronger sibling on the same source (e.g. `x > 0.001 && x > 0.0`
        // simplifies to `x > 0.001`).
        const tightened: GuardPredicate[] = [];
        for (let i = 0; i < unique.length; ++i) {
            const candidate = unique[i]!;
            let impliedByOther = false;
            for (let j = 0; j < unique.length; ++j) {
                if (i === j) continue;
                if (predicateImplies(unique[j]!, candidate)) {
                    impliedByOther = true;
                    break;
                }
            }
            if (!impliedByOther) tightened.push(candidate);
        }
        deduped.push(tightened);
    }
    if (deduped.length === 0) return NEVER_GUARD;
    // Drop any clause subsumed by a weaker (or identical earlier) clause:
    // A || B === A whenever B => A.
    const minimal: GuardPredicate[][] = [];
    for (let i = 0; i < deduped.length; ++i) {
        const candidate = deduped[i]!;
        let subsumed = false;
        for (let j = 0; j < deduped.length; ++j) {
            if (i === j) continue;
            const other = deduped[j]!;
            const candidateImpliesOther = clauseImplies(candidate, other);
            if (!candidateImpliesOther) continue;
            const otherImpliesCandidate = clauseImplies(other, candidate);
            if (!otherImpliesCandidate || j < i) {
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

function evalNumericComparison(
    left: number,
    op: NoDiscardGuardOp,
    right: number,
): boolean {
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

function applyScalarSourceSwizzle(
    ref: Extract<LocalBinding, { kind: "scalarSource" }>,
    member: string,
): Extract<LocalBinding, { kind: "scalarSource" }> | undefined {
    const maxWidth = vectorWidth(ref.type);
    if (member.length === 0 || member.length > 4) return undefined;
    const indices: number[] = [];
    for (let i = 0; i < member.length; ++i) {
        const idx = swizzleComponentIndex(member[i]!);
        if (idx < 0 || idx >= maxWidth) return undefined;
        indices.push(idx);
    }
    const nextType = vectorTypeOfWidth(indices.length);
    if (!nextType) return undefined;
    if (ref.source === "storage_all") {
        return {
            kind: "scalarSource",
            source: "storage_all",
            byteOffset: 0,
            ...(ref.storageSlot !== undefined
                ? { storageSlot: ref.storageSlot }
                : {}),
            type: nextType,
        };
    }
    // Single lane or contiguous lane slice (e.g. `.xy`, `.zw`).
    for (let i = 1; i < indices.length; ++i) {
        if (indices[i] !== indices[i - 1]! + 1) return undefined;
    }
    return {
        kind: "scalarSource",
        source: ref.source,
        byteOffset: ref.byteOffset + indices[0]! * 4,
        type: nextType,
        ...(ref.storageSlot !== undefined
            ? { storageSlot: ref.storageSlot }
            : {}),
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
        activeClauses.some((active) => clauseImplies(clause, active)),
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
            if (
                predicate.source !== "uniform" &&
                (predicate.storageSlot === undefined ||
                    predicate.storageSlot < 0 ||
                    predicate.storageSlot > 0xff)
            ) {
                return undefined;
            }
            guards.push({
                byteOffset:
                    predicate.source === "storage_all"
                        ? 0
                        : predicate.byteOffset,
                op: predicate.op,
                clause: clauseIndex,
                value: Object.is(predicate.value, -0) ? 0 : predicate.value,
                ...(predicate.source !== "uniform"
                    ? {
                          source: predicate.source,
                          storageSlot: predicate.storageSlot!,
                      }
                    : {}),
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

function sameVertexFlatValue(
    a: VertexFlatValue | undefined,
    b: VertexFlatValue | undefined,
): boolean {
    if (!a || !b || a.kind !== b.kind) return false;
    switch (a.kind) {
        case "number":
            return (
                b.kind === "number" &&
                (Object.is(a.value, -0) ? 0 : a.value) ===
                    (Object.is(b.value, -0) ? 0 : b.value)
            );
        case "scalarSource":
            return (
                b.kind === "scalarSource" &&
                a.type === b.type &&
                sameScalarSourceOrigin(a, b)
            );
        case "clampedSource":
            return (
                b.kind === "clampedSource" &&
                a.min === b.min &&
                a.max === b.max &&
                sameScalarSourceOrigin(a, b)
            );
    }
}

interface FlatVaryingBindings {
    readonly directParams: ReadonlyMap<string, VertexFlatValue>;
    readonly structFields: ReadonlyMap<string, VertexFlatValue>;
}

/**
 * Traces `@interpolate(flat)` vertex-to-fragment varyings back to compile-time
 * constants or read-only float storage buffers in the paired vertex stage.
 * Non-flat varyings, unassigned paths, or disagreeing branches return nothing.
 */
function analyzeFlatVertexVaryings(
    program: ShaderIrProgram,
    defines: readonly { name: string; value: boolean | number }[],
): FlatVaryingBindings {
    const directParams = new Map<string, VertexFlatValue>();
    const structFields = new Map<string, VertexFlatValue>();

    interface FragmentFlatTarget {
        readonly location: number;
        readonly paramName: string;
        readonly memberName?: string;
        readonly type: ScalarVectorType;
    }
    const fragmentTargets: FragmentFlatTarget[] = [];
    for (const parameter of program.fragment.entryPoint.parameters) {
        if (
            parameter.attribute?.kind === "location" &&
            parameter.attribute.interpolation?.includes("flat") &&
            isScalarVectorType(parameter.type)
        ) {
            fragmentTargets.push({
                location: Number(parameter.attribute.value),
                paramName: parameter.name,
                type: parameter.type,
            });
            continue;
        }
        if (parameter.attribute) continue;
        const structure = program.fragment.structs.find(
            (candidate) => candidate.name === parameter.type,
        );
        for (const member of structure?.members ?? []) {
            if (
                member.attribute?.kind === "location" &&
                member.attribute.interpolation?.includes("flat") &&
                isScalarVectorType(member.type)
            ) {
                fragmentTargets.push({
                    location: Number(member.attribute.value),
                    paramName: parameter.name,
                    memberName: member.name,
                    type: member.type,
                });
            }
        }
    }
    if (fragmentTargets.length === 0) {
        return { directParams, structFields };
    }

    const vertex = program.vertex;
    const returnType = vertex.entryPoint.returnType;
    if (!returnType) return { directParams, structFields };

    interface VertexLocationOutput {
        readonly direct: boolean;
        readonly memberName?: string;
        readonly memberIndex?: number;
        readonly type: ScalarVectorType;
    }
    const vertexOutputs = new Map<number, VertexLocationOutput>();
    if (
        vertex.entryPoint.returnAttribute?.kind === "location" &&
        isScalarVectorType(returnType)
    ) {
        const interp = vertex.entryPoint.returnAttribute.interpolation;
        if (!interp || interp.includes("flat")) {
            vertexOutputs.set(Number(vertex.entryPoint.returnAttribute.value), {
                direct: true,
                type: returnType,
            });
        }
    } else if (!vertex.entryPoint.returnAttribute) {
        const returnStruct = vertex.structs.find(
            (candidate) => candidate.name === returnType,
        );
        if (returnStruct) {
            returnStruct.members.forEach((member, memberIndex) => {
                if (
                    member.attribute?.kind === "location" &&
                    isScalarVectorType(member.type) &&
                    (!member.attribute.interpolation ||
                        member.attribute.interpolation.includes("flat"))
                ) {
                    vertexOutputs.set(Number(member.attribute.value), {
                        direct: false,
                        memberName: member.name,
                        memberIndex,
                        type: member.type,
                    });
                }
            });
        }
    }
    const wantedLocations = new Set<number>();
    for (const target of fragmentTargets) {
        const vOut = vertexOutputs.get(target.location);
        if (vOut && vOut.type === target.type) {
            wantedLocations.add(target.location);
        }
    }
    if (wantedLocations.size === 0) {
        return { directParams, structFields };
    }

    const vertexStorageBuffers = new Map<
        string,
        {
            readonly storageSlot: number;
            readonly elementType: ScalarVectorType;
            readonly stride: number;
        }
    >();
    program.reflection.storageBuffers.forEach((buffer, slotIndex) => {
        if (!buffer.vertex || slotIndex > 0xff) return;
        const parsed = parseFloatStorageArrayType(buffer.type);
        if (parsed) {
            vertexStorageBuffers.set(buffer.name, {
                storageSlot: slotIndex,
                elementType: parsed.elementType,
                stride: parsed.stride,
            });
        }
    });

    interface VertexFlowState {
        readonly vars: Map<string, VertexFlatValue>;
        readonly fields: Map<string, VertexFlatValue>;
    }

    const cloneState = (state: VertexFlowState): VertexFlowState => ({
        vars: new Map(state.vars),
        fields: new Map(state.fields),
    });

    const clearRoot = (state: VertexFlowState, root: string): void => {
        state.vars.delete(root);
        const prefix = `${root}.`;
        for (const key of [...state.fields.keys()]) {
            if (key.startsWith(prefix)) state.fields.delete(key);
        }
    };

    const joinStates = (
        a: VertexFlowState,
        b: VertexFlowState,
    ): VertexFlowState => {
        const vars = new Map<string, VertexFlatValue>();
        for (const [key, val] of a.vars) {
            if (sameVertexFlatValue(val, b.vars.get(key))) vars.set(key, val);
        }
        const fields = new Map<string, VertexFlatValue>();
        for (const [key, val] of a.fields) {
            if (sameVertexFlatValue(val, b.fields.get(key)))
                fields.set(key, val);
        }
        return { vars, fields };
    };

    const vertexHelpers = new Map<string, VertexFlatValue>();

    const evalVertexNumber = (
        expression: ShaderExpression,
        state: VertexFlowState,
    ): number | undefined => {
        switch (expression.kind) {
            case "number":
                return parseWgslNumericLiteral(expression.value);
            case "unary": {
                if (expression.operator !== "-") return undefined;
                const inner = evalVertexNumber(expression.operand, state);
                return inner === undefined ? undefined : -inner;
            }
            case "call": {
                if (expression.arguments.length !== 1) return undefined;
                const inner = evalVertexNumber(expression.arguments[0]!, state);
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
                const bound = state.vars.get(expression.parts[0]!);
                return bound?.kind === "number" ? bound.value : undefined;
            }
            case "binary": {
                const left = evalVertexNumber(expression.left, state);
                const right = evalVertexNumber(expression.right, state);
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
                    default:
                        return undefined;
                }
                return Number.isFinite(value) ? value : undefined;
            }
            default:
                return undefined;
        }
    };

    const evalVertexValue = (
        expression: ShaderExpression,
        state: VertexFlowState,
    ): VertexFlatValue | undefined => {
        const num = evalVertexNumber(expression, state);
        if (num !== undefined) return { kind: "number", value: num };
        switch (expression.kind) {
            case "path": {
                const [head, ...rest] = expression.parts;
                if (!head) return undefined;
                if (rest.length === 0) return state.vars.get(head);
                const fieldVal = state.fields.get(`${head}.${rest[0]!}`);
                if (fieldVal) {
                    if (rest.length === 1) return fieldVal;
                    if (fieldVal.kind !== "scalarSource") return undefined;
                    let current:
                        | Extract<LocalBinding, { kind: "scalarSource" }>
                        | undefined = fieldVal;
                    for (let i = 1; i < rest.length && current; ++i) {
                        current = applyScalarSourceSwizzle(current, rest[i]!);
                    }
                    return current;
                }
                const varVal = state.vars.get(head);
                if (varVal?.kind === "scalarSource") {
                    let current:
                        | Extract<LocalBinding, { kind: "scalarSource" }>
                        | undefined = varVal;
                    for (const part of rest) {
                        current = applyScalarSourceSwizzle(current, part);
                        if (!current) return undefined;
                    }
                    return current;
                }
                return undefined;
            }
            case "member": {
                if (
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const fieldVal = state.fields.get(
                        `${expression.expression.parts[0]!}.${expression.member}`,
                    );
                    if (fieldVal) return fieldVal;
                }
                const base = evalVertexValue(expression.expression, state);
                if (!base || base.kind !== "scalarSource") return undefined;
                return applyScalarSourceSwizzle(base, expression.member);
            }
            case "index": {
                if (
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const buf = vertexStorageBuffers.get(
                        expression.expression.parts[0]!,
                    );
                    if (buf) {
                        const idx = evalVertexNumber(expression.index, state);
                        if (
                            idx !== undefined &&
                            Number.isInteger(idx) &&
                            idx >= 0 &&
                            idx * buf.stride <= 0xffff
                        ) {
                            return {
                                kind: "scalarSource",
                                source: "storage_scalar",
                                storageSlot: buf.storageSlot,
                                byteOffset: idx * buf.stride,
                                type: buf.elementType,
                            };
                        }
                        return {
                            kind: "scalarSource",
                            source: "storage_all",
                            storageSlot: buf.storageSlot,
                            byteOffset: 0,
                            type: buf.elementType,
                        };
                    }
                }
                const base = evalVertexValue(expression.expression, state);
                if (!base || base.kind !== "scalarSource") return undefined;
                const width = vectorWidth(base.type);
                if (width <= 1) return undefined;
                const idx = evalVertexNumber(expression.index, state);
                if (
                    base.source === "storage_scalar" &&
                    idx !== undefined &&
                    Number.isInteger(idx) &&
                    idx >= 0 &&
                    idx < width &&
                    base.byteOffset + idx * 4 <= 0xffff
                ) {
                    return {
                        kind: "scalarSource",
                        source: "storage_scalar",
                        byteOffset: base.byteOffset + idx * 4,
                        type: "f32",
                        ...(base.storageSlot !== undefined
                            ? { storageSlot: base.storageSlot }
                            : {}),
                    };
                }
                if (
                    base.source === "storage_all" ||
                    base.source === "storage_scalar"
                ) {
                    return {
                        kind: "scalarSource",
                        source: "storage_all",
                        byteOffset: 0,
                        type: "f32",
                        ...(base.storageSlot !== undefined
                            ? { storageSlot: base.storageSlot }
                            : {}),
                    };
                }
                return undefined;
            }
            case "call": {
                if (
                    expression.name === "f32" &&
                    expression.arguments.length === 1
                ) {
                    return evalVertexValue(expression.arguments[0]!, state);
                }
                if (
                    expression.name === "saturate" &&
                    expression.arguments.length === 1
                ) {
                    const inner = evalVertexValue(
                        expression.arguments[0]!,
                        state,
                    );
                    if (inner?.kind === "scalarSource" && inner.type === "f32") {
                        return {
                            kind: "clampedSource",
                            source: inner.source,
                            byteOffset: inner.byteOffset,
                            min: 0,
                            max: 1,
                            ...(inner.storageSlot !== undefined
                                ? { storageSlot: inner.storageSlot }
                                : {}),
                        };
                    }
                    if (inner?.kind === "clampedSource") {
                        const min = Math.max(inner.min, 0);
                        const max = Math.min(inner.max, 1);
                        if (min <= max) return { ...inner, min, max };
                    }
                    return undefined;
                }
                if (
                    expression.name === "clamp" &&
                    expression.arguments.length === 3
                ) {
                    const lo = evalVertexNumber(expression.arguments[1]!, state);
                    const hi = evalVertexNumber(expression.arguments[2]!, state);
                    if (lo === undefined || hi === undefined || lo > hi)
                        return undefined;
                    const inner = evalVertexValue(
                        expression.arguments[0]!,
                        state,
                    );
                    if (inner?.kind === "scalarSource" && inner.type === "f32") {
                        return {
                            kind: "clampedSource",
                            source: inner.source,
                            byteOffset: inner.byteOffset,
                            min: lo,
                            max: hi,
                            ...(inner.storageSlot !== undefined
                                ? { storageSlot: inner.storageSlot }
                                : {}),
                        };
                    }
                    if (inner?.kind === "clampedSource") {
                        const min = Math.max(inner.min, lo);
                        const max = Math.min(inner.max, hi);
                        if (min <= max) return { ...inner, min, max };
                    }
                    return undefined;
                }
                return vertexHelpers.get(expression.name);
            }
            default:
                return undefined;
        }
    };

    const invalidatePointerArgs = (
        expression: ShaderExpression,
        state: VertexFlowState,
    ): void => {
        switch (expression.kind) {
            case "unary":
                if (expression.operator === "&") {
                    const root = rootPathName(expression.operand);
                    if (root !== undefined) clearRoot(state, root);
                }
                invalidatePointerArgs(expression.operand, state);
                break;
            case "binary":
                invalidatePointerArgs(expression.left, state);
                invalidatePointerArgs(expression.right, state);
                break;
            case "call":
            case "construct":
                for (const arg of expression.arguments)
                    invalidatePointerArgs(arg, state);
                break;
            case "index":
                invalidatePointerArgs(expression.expression, state);
                invalidatePointerArgs(expression.index, state);
                break;
            case "member":
                invalidatePointerArgs(expression.expression, state);
                break;
            default:
                break;
        }
    };

    const walkVertexStatements = (
        statements: readonly ShaderStatement[],
        initialState: VertexFlowState,
        onReturn: (
            value: ShaderExpression | undefined,
            state: VertexFlowState,
        ) => void,
    ): { readonly state: VertexFlowState; readonly exited: boolean } => {
        let state = cloneState(initialState);
        for (const statement of statements) {
            switch (statement.kind) {
                case "let":
                case "const": {
                    invalidatePointerArgs(statement.value, state);
                    const val = evalVertexValue(statement.value, state);
                    clearRoot(state, statement.name);
                    if (val) state.vars.set(statement.name, val);
                    break;
                }
                case "var": {
                    if (statement.value)
                        invalidatePointerArgs(statement.value, state);
                    const val = statement.value
                        ? evalVertexValue(statement.value, state)
                        : undefined;
                    clearRoot(state, statement.name);
                    if (val) state.vars.set(statement.name, val);
                    break;
                }
                case "assign": {
                    invalidatePointerArgs(statement.target, state);
                    invalidatePointerArgs(statement.value, state);
                    if (
                        !statement.operator &&
                        statement.target.kind === "path" &&
                        statement.target.parts.length === 1
                    ) {
                        const targetName = statement.target.parts[0]!;
                        const val = evalVertexValue(statement.value, state);
                        clearRoot(state, targetName);
                        if (val) state.vars.set(targetName, val);
                    } else if (
                        !statement.operator &&
                        statement.target.kind === "path" &&
                        statement.target.parts.length === 2
                    ) {
                        const [base, field] = statement.target.parts;
                        const val = evalVertexValue(statement.value, state);
                        state.vars.delete(base!);
                        const key = `${base!}.${field!}`;
                        if (val) state.fields.set(key, val);
                        else state.fields.delete(key);
                    } else if (
                        !statement.operator &&
                        statement.target.kind === "member" &&
                        statement.target.expression.kind === "path" &&
                        statement.target.expression.parts.length === 1
                    ) {
                        const base = statement.target.expression.parts[0]!;
                        const val = evalVertexValue(statement.value, state);
                        state.vars.delete(base);
                        const key = `${base}.${statement.target.member}`;
                        if (val) state.fields.set(key, val);
                        else state.fields.delete(key);
                    } else {
                        const root = rootPathName(statement.target);
                        if (root !== undefined) clearRoot(state, root);
                    }
                    break;
                }
                case "increment": {
                    invalidatePointerArgs(statement.target, state);
                    const root = rootPathName(statement.target);
                    if (root !== undefined) clearRoot(state, root);
                    break;
                }
                case "expression":
                case "assert":
                    invalidatePointerArgs(statement.value, state);
                    break;
                case "return":
                    if (statement.value)
                        invalidatePointerArgs(statement.value, state);
                    onReturn(statement.value, state);
                    return { state, exited: true };
                case "block": {
                    const inner = walkVertexStatements(
                        statement.statements,
                        state,
                        onReturn,
                    );
                    state = inner.state;
                    if (inner.exited) return { state, exited: true };
                    break;
                }
                case "if": {
                    invalidatePointerArgs(statement.condition, state);
                    const thenRes = walkVertexStatements(
                        statement.statements,
                        state,
                        onReturn,
                    );
                    const elseRes = statement.alternative
                        ? walkVertexStatements(
                              statement.alternative,
                              state,
                              onReturn,
                          )
                        : { state: cloneState(state), exited: false };
                    if (thenRes.exited && elseRes.exited) {
                        return { state, exited: true };
                    }
                    if (thenRes.exited) {
                        state = elseRes.state;
                    } else if (elseRes.exited) {
                        state = thenRes.state;
                    } else {
                        state = joinStates(thenRes.state, elseRes.state);
                    }
                    break;
                }
                case "for":
                case "while":
                case "loop":
                case "switch": {
                    const mutatedInControl = new Set<string>();
                    collectMutatedLocals([statement], mutatedInControl);
                    for (const name of mutatedInControl) {
                        clearRoot(state, name);
                    }
                    if (statement.kind === "for") {
                        walkVertexStatements(
                            statement.statements,
                            state,
                            onReturn,
                        );
                    } else if (statement.kind === "while") {
                        walkVertexStatements(
                            statement.statements,
                            state,
                            onReturn,
                        );
                    } else if (statement.kind === "loop") {
                        walkVertexStatements(
                            statement.statements,
                            state,
                            onReturn,
                        );
                    } else {
                        for (const clause of statement.clauses) {
                            walkVertexStatements(
                                clause.statements,
                                state,
                                onReturn,
                            );
                        }
                    }
                    break;
                }
                default:
                    break;
            }
        }
        return { state, exited: false };
    };

    const vertexModuleState: VertexFlowState = {
        vars: new Map(),
        fields: new Map(),
    };
    for (const define of defines) {
        if (typeof define.value === "number" && Number.isFinite(define.value)) {
            vertexModuleState.vars.set(define.name, {
                kind: "number",
                value: define.value,
            });
        }
    }
    for (const constant of vertex.constants ?? []) {
        const val = evalVertexValue(constant.value, vertexModuleState);
        if (val) vertexModuleState.vars.set(constant.name, val);
    }

    const { sorted: sortedVertexFunctions } = sortFunctionsByCallGraph(
        vertex.functions ?? [],
    );
    for (const fn of sortedVertexFunctions) {
        if (!fn.returnType || !isScalarVectorType(fn.returnType)) continue;
        const fnStart = cloneState(vertexModuleState);
        for (const parameter of fn.parameters) {
            clearRoot(fnStart, parameter.name);
        }
        let sawReturn = false;
        let commonReturn: VertexFlatValue | undefined;
        let consistent = true;
        walkVertexStatements(fn.statements, fnStart, (retExpr, retState) => {
            const val = retExpr
                ? evalVertexValue(retExpr, retState)
                : undefined;
            if (!sawReturn) {
                sawReturn = true;
                commonReturn = val;
                if (!val) consistent = false;
            } else if (!sameVertexFlatValue(commonReturn, val)) {
                consistent = false;
                commonReturn = undefined;
            }
        });
        if (sawReturn && consistent && commonReturn) {
            vertexHelpers.set(fn.name, commonReturn);
        }
    }

    const entryStart = cloneState(vertexModuleState);
    for (const parameter of vertex.entryPoint.parameters) {
        clearRoot(entryStart, parameter.name);
    }
    let sawEntryReturn = false;
    const commonOutputs = new Map<number, VertexFlatValue>();
    walkVertexStatements(
        vertex.entryPoint.statements,
        entryStart,
        (retExpr, retState) => {
            const currentOutputs = new Map<number, VertexFlatValue>();
            if (retExpr) {
                for (const location of wantedLocations) {
                    const vOut = vertexOutputs.get(location)!;
                    let resolved: VertexFlatValue | undefined;
                    if (vOut.direct) {
                        resolved = evalVertexValue(retExpr, retState);
                    } else if (
                        retExpr.kind === "path" &&
                        retExpr.parts.length === 1 &&
                        vOut.memberName !== undefined
                    ) {
                        resolved = retState.fields.get(
                            `${retExpr.parts[0]!}.${vOut.memberName}`,
                        );
                    } else if (
                        retExpr.kind === "call" &&
                        retExpr.name === returnType &&
                        vOut.memberIndex !== undefined &&
                        vOut.memberIndex < retExpr.arguments.length
                    ) {
                        resolved = evalVertexValue(
                            retExpr.arguments[vOut.memberIndex]!,
                            retState,
                        );
                    }
                    if (resolved) currentOutputs.set(location, resolved);
                }
            }
            if (!sawEntryReturn) {
                sawEntryReturn = true;
                for (const [loc, val] of currentOutputs) {
                    commonOutputs.set(loc, val);
                }
            } else {
                for (const [loc, prev] of [...commonOutputs.entries()]) {
                    if (!sameVertexFlatValue(prev, currentOutputs.get(loc))) {
                        commonOutputs.delete(loc);
                    }
                }
            }
        },
    );

    if (!sawEntryReturn) return { directParams, structFields };
    for (const target of fragmentTargets) {
        const value = commonOutputs.get(target.location);
        if (!value) continue;
        if (target.memberName !== undefined) {
            structFields.set(`${target.paramName}.${target.memberName}`, value);
        } else {
            directParams.set(target.paramName, value);
        }
    }
    return { directParams, structFields };
}

/**
 * Generic uniform- and read-only-storage-guarded no-discard fragment specialization.
 *
 * Proves from the shader program's typed WGSL AST and reflected uniform-block /
 * storage-buffer layout whether every reachable `discard;` is guarded by scalar
 * uniform comparisons, read-only storage-buffer scalar/range checks (directly or
 * through `@interpolate(flat)` vertex varyings), local aliases, `for`-loop entry
 * bounds, or boolean/void helpers. When all `discard;` sites are soundly covered
 * within 8 guards, emits a discard-free fragment specialization with provably
 * dead guards folded so downstream Tint/DXC IR DCE strips dead helpers and
 * storage bindings.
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
        Extract<LocalBinding, { kind: "scalarSource" }>
    >();
    const systemFields = new Map<
        string,
        Extract<LocalBinding, { kind: "scalarSource" }>
    >();
    if (block) {
        for (const member of block.members) {
            if (isScalarVectorType(member.type)) {
                customFields.set(member.name, {
                    kind: "scalarSource",
                    source: "uniform",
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
                    kind: "scalarSource",
                    source: "uniform",
                    byteOffset: offset,
                    type: sysType,
                });
            }
        }
    }

    const fragmentStorageBuffers = new Map<
        string,
        {
            readonly storageSlot: number;
            readonly elementType: ScalarVectorType;
            readonly stride: number;
        }
    >();
    program.reflection.storageBuffers.forEach((buffer, slotIndex) => {
        if (!buffer.fragment || slotIndex > 0xff) return;
        const parsed = parseFloatStorageArrayType(buffer.type);
        if (parsed) {
            fragmentStorageBuffers.set(buffer.name, {
                storageSlot: slotIndex,
                elementType: parsed.elementType,
                stride: parsed.stride,
            });
        }
    });

    const flatVaryings = analyzeFlatVertexVaryings(program, defines);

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
        allowEntryVaryings: boolean,
    ): number | undefined => {
        switch (expression.kind) {
            case "number":
                return parseWgslNumericLiteral(expression.value);
            case "unary": {
                if (expression.operator !== "-") return undefined;
                const inner = evalNumber(
                    expression.operand,
                    env,
                    allowEntryVaryings,
                );
                return inner === undefined ? undefined : -inner;
            }
            case "call": {
                if (expression.arguments.length !== 1) return undefined;
                const inner = evalNumber(
                    expression.arguments[0]!,
                    env,
                    allowEntryVaryings,
                );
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
                if (expression.parts.length === 1) {
                    const bound = env.get(expression.parts[0]!);
                    return bound?.kind === "number" ? bound.value : undefined;
                }
                if (allowEntryVaryings && expression.parts.length === 2) {
                    const fieldVal = flatVaryings.structFields.get(
                        `${expression.parts[0]!}.${expression.parts[1]!}`,
                    );
                    return fieldVal?.kind === "number"
                        ? fieldVal.value
                        : undefined;
                }
                return undefined;
            }
            case "member": {
                if (
                    allowEntryVaryings &&
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const fieldVal = flatVaryings.structFields.get(
                        `${expression.expression.parts[0]!}.${expression.member}`,
                    );
                    return fieldVal?.kind === "number"
                        ? fieldVal.value
                        : undefined;
                }
                return undefined;
            }
            case "binary": {
                const left = evalNumber(
                    expression.left,
                    env,
                    allowEntryVaryings,
                );
                const right = evalNumber(
                    expression.right,
                    env,
                    allowEntryVaryings,
                );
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

    const resolveScalarSource = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
    ):
        | Extract<LocalBinding, { kind: "scalarSource" | "intCastSource" }>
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
                        current = applyScalarSourceSwizzle(current, rest[i]!);
                    }
                    return current;
                }
                if (allowEntryVaryings && rest.length >= 1) {
                    const varying = flatVaryings.structFields.get(
                        `${head}.${rest[0]!}`,
                    );
                    if (varying?.kind === "scalarSource") {
                        let current:
                            | Extract<LocalBinding, { kind: "scalarSource" }>
                            | undefined = varying;
                        for (let i = 1; i < rest.length && current; ++i) {
                            current = applyScalarSourceSwizzle(
                                current,
                                rest[i]!,
                            );
                        }
                        return current;
                    }
                }
                const bound = env.get(head);
                if (!bound) return undefined;
                if (bound.kind === "intCastSource") {
                    return rest.length === 0 ? bound : undefined;
                }
                if (bound.kind === "scalarSource") {
                    let current:
                        | Extract<LocalBinding, { kind: "scalarSource" }>
                        | undefined = bound;
                    for (const part of rest) {
                        current = applyScalarSourceSwizzle(current, part);
                        if (!current) return undefined;
                    }
                    return current;
                }
                return undefined;
            }
            case "member": {
                if (
                    allowEntryVaryings &&
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const varying = flatVaryings.structFields.get(
                        `${expression.expression.parts[0]!}.${expression.member}`,
                    );
                    if (varying?.kind === "scalarSource") return varying;
                }
                const base = resolveScalarSource(
                    expression.expression,
                    env,
                    allowEntryVaryings,
                );
                if (!base || base.kind !== "scalarSource") return undefined;
                return applyScalarSourceSwizzle(base, expression.member);
            }
            case "index": {
                if (
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const buf = fragmentStorageBuffers.get(
                        expression.expression.parts[0]!,
                    );
                    if (buf) {
                        const idx = evalNumber(
                            expression.index,
                            env,
                            allowEntryVaryings,
                        );
                        if (
                            idx !== undefined &&
                            Number.isInteger(idx) &&
                            idx >= 0 &&
                            idx * buf.stride <= 0xffff
                        ) {
                            return {
                                kind: "scalarSource",
                                source: "storage_scalar",
                                storageSlot: buf.storageSlot,
                                byteOffset: idx * buf.stride,
                                type: buf.elementType,
                            };
                        }
                        return {
                            kind: "scalarSource",
                            source: "storage_all",
                            storageSlot: buf.storageSlot,
                            byteOffset: 0,
                            type: buf.elementType,
                        };
                    }
                }
                const base = resolveScalarSource(
                    expression.expression,
                    env,
                    allowEntryVaryings,
                );
                if (!base || base.kind !== "scalarSource") return undefined;
                const width = vectorWidth(base.type);
                if (width <= 1) return undefined;
                const idx = evalNumber(
                    expression.index,
                    env,
                    allowEntryVaryings,
                );
                if (base.source === "storage_all") {
                    return {
                        kind: "scalarSource",
                        source: "storage_all",
                        byteOffset: 0,
                        type: "f32",
                        ...(base.storageSlot !== undefined
                            ? { storageSlot: base.storageSlot }
                            : {}),
                    };
                }
                if (
                    idx !== undefined &&
                    Number.isInteger(idx) &&
                    idx >= 0 &&
                    idx < width
                ) {
                    return {
                        kind: "scalarSource",
                        source: base.source,
                        byteOffset: base.byteOffset + idx * 4,
                        type: "f32",
                        ...(base.storageSlot !== undefined
                            ? { storageSlot: base.storageSlot }
                            : {}),
                        ...(base.paramIndex !== undefined
                            ? { paramIndex: base.paramIndex }
                            : {}),
                    };
                }
                if (base.source === "storage_scalar") {
                    return {
                        kind: "scalarSource",
                        source: "storage_all",
                        byteOffset: 0,
                        type: "f32",
                        ...(base.storageSlot !== undefined
                            ? { storageSlot: base.storageSlot }
                            : {}),
                    };
                }
                return undefined;
            }
            case "call": {
                if (expression.arguments.length !== 1) return undefined;
                const arg = expression.arguments[0]!;
                const inner = resolveScalarSource(arg, env, allowEntryVaryings);
                if (
                    inner &&
                    inner.kind === "scalarSource" &&
                    inner.type === "f32"
                ) {
                    if (expression.name === "f32") return inner;
                    if (expression.name === "u32" || expression.name === "i32") {
                        return {
                            kind: "intCastSource",
                            castKind: expression.name,
                            source: inner.source,
                            byteOffset: inner.byteOffset,
                            ...(inner.storageSlot !== undefined
                                ? { storageSlot: inner.storageSlot }
                                : {}),
                            ...(inner.paramIndex !== undefined
                                ? { paramIndex: inner.paramIndex }
                                : {}),
                        };
                    }
                    return undefined;
                }
                // Sound rounding bias `i32(x + c)` / `u32(x + c)` with `0 <= fround(c) < 1`:
                // when `x == 0.0`, `0.0 + c < 1.0`, so `i32(x + c) == 0` and `u32(x + c) == 0u`.
                if (
                    (expression.name === "u32" || expression.name === "i32") &&
                    arg.kind === "binary" &&
                    arg.operator === "+"
                ) {
                    const leftSrc = resolveScalarSource(
                        arg.left,
                        env,
                        allowEntryVaryings,
                    );
                    const rightSrc = resolveScalarSource(
                        arg.right,
                        env,
                        allowEntryVaryings,
                    );
                    const leftNum = evalNumber(
                        arg.left,
                        env,
                        allowEntryVaryings,
                    );
                    const rightNum = evalNumber(
                        arg.right,
                        env,
                        allowEntryVaryings,
                    );
                    const src =
                        leftSrc?.kind === "scalarSource" &&
                        leftSrc.type === "f32" &&
                        rightNum !== undefined
                            ? { sourceRef: leftSrc, bias: rightNum }
                            : rightSrc?.kind === "scalarSource" &&
                                rightSrc.type === "f32" &&
                                leftNum !== undefined
                              ? { sourceRef: rightSrc, bias: leftNum }
                              : undefined;
                    if (
                        src &&
                        src.bias >= 0 &&
                        Math.fround(src.bias) < 1
                    ) {
                        return {
                            kind: "intCastSource",
                            castKind: expression.name,
                            hasUnitBias: true,
                            source: src.sourceRef.source,
                            byteOffset: src.sourceRef.byteOffset,
                            ...(src.sourceRef.storageSlot !== undefined
                                ? { storageSlot: src.sourceRef.storageSlot }
                                : {}),
                            ...(src.sourceRef.paramIndex !== undefined
                                ? { paramIndex: src.sourceRef.paramIndex }
                                : {}),
                        };
                    }
                }
                return undefined;
            }
            default:
                return undefined;
        }
    };

    const validOrigin = (origin: ScalarSourceOrigin): boolean => {
        if (origin.source === "storage_all") {
            return (
                origin.paramIndex === undefined &&
                origin.storageSlot !== undefined &&
                origin.storageSlot >= 0 &&
                origin.storageSlot <= 0xff
            );
        }
        if (
            origin.source === "storage_scalar" &&
            (origin.storageSlot === undefined ||
                origin.storageSlot < 0 ||
                origin.storageSlot > 0xff)
        ) {
            return false;
        }
        return (
            origin.byteOffset >= 0 &&
            origin.byteOffset % 4 === 0 &&
            (origin.paramIndex !== undefined || origin.byteOffset <= 0xffff)
        );
    };

    const makePredicateCondition = (
        origin: ScalarSourceOrigin,
        op: NoDiscardGuardOp,
        value: number,
    ): GuardCondition =>
        singleGuardCondition({
            source: origin.source,
            byteOffset: origin.source === "storage_all" ? 0 : origin.byteOffset,
            op,
            value,
            ...(origin.storageSlot !== undefined
                ? { storageSlot: origin.storageSlot }
                : {}),
            ...(origin.paramIndex !== undefined
                ? { paramIndex: origin.paramIndex }
                : {}),
        });

    const applyClampToSource = (
        innerExpr: ShaderExpression,
        lo: number,
        hi: number,
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
    ): Extract<LocalBinding, { kind: "clampedSource" }> | undefined => {
        const raw = resolveScalarSource(innerExpr, env, allowEntryVaryings);
        if (raw && raw.kind === "scalarSource" && raw.type === "f32") {
            return {
                kind: "clampedSource",
                source: raw.source,
                byteOffset: raw.byteOffset,
                min: lo,
                max: hi,
                ...(raw.storageSlot !== undefined
                    ? { storageSlot: raw.storageSlot }
                    : {}),
                ...(raw.paramIndex !== undefined
                    ? { paramIndex: raw.paramIndex }
                    : {}),
            };
        }
        const clamped = resolveClampedSource(
            innerExpr,
            env,
            allowEntryVaryings,
        );
        if (clamped) {
            const min = Math.max(clamped.min, lo);
            const max = Math.min(clamped.max, hi);
            if (min <= max) {
                return {
                    ...clamped,
                    min,
                    max,
                };
            }
        }
        return undefined;
    };

    const resolveClampedSource = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
    ): Extract<LocalBinding, { kind: "clampedSource" }> | undefined => {
        switch (expression.kind) {
            case "path": {
                if (expression.parts.length === 1) {
                    const bound = env.get(expression.parts[0]!);
                    return bound?.kind === "clampedSource" ? bound : undefined;
                }
                if (allowEntryVaryings && expression.parts.length === 2) {
                    const varying = flatVaryings.structFields.get(
                        `${expression.parts[0]!}.${expression.parts[1]!}`,
                    );
                    return varying?.kind === "clampedSource"
                        ? varying
                        : undefined;
                }
                return undefined;
            }
            case "member": {
                if (
                    allowEntryVaryings &&
                    expression.expression.kind === "path" &&
                    expression.expression.parts.length === 1
                ) {
                    const varying = flatVaryings.structFields.get(
                        `${expression.expression.parts[0]!}.${expression.member}`,
                    );
                    return varying?.kind === "clampedSource"
                        ? varying
                        : undefined;
                }
                return undefined;
            }
            case "call": {
                if (
                    expression.name === "f32" &&
                    expression.arguments.length === 1
                ) {
                    return resolveClampedSource(
                        expression.arguments[0]!,
                        env,
                        allowEntryVaryings,
                    );
                }
                if (
                    expression.name === "saturate" &&
                    expression.arguments.length === 1
                ) {
                    return applyClampToSource(
                        expression.arguments[0]!,
                        0,
                        1,
                        env,
                        allowEntryVaryings,
                    );
                }
                if (
                    expression.name === "clamp" &&
                    expression.arguments.length === 3
                ) {
                    const lo = evalNumber(
                        expression.arguments[1]!,
                        env,
                        allowEntryVaryings,
                    );
                    const hi = evalNumber(
                        expression.arguments[2]!,
                        env,
                        allowEntryVaryings,
                    );
                    if (lo === undefined || hi === undefined || lo > hi)
                        return undefined;
                    return applyClampToSource(
                        expression.arguments[0]!,
                        lo,
                        hi,
                        env,
                        allowEntryVaryings,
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
        allowEntryVaryings: boolean,
    ): boolean => {
        if (expression.kind !== "call") return false;
        if (
            (expression.name === "fract" || expression.name === "saturate") &&
            expression.arguments.length === 1
        ) {
            return true;
        }
        if (expression.name === "clamp" && expression.arguments.length === 3) {
            const lo = evalNumber(
                expression.arguments[1]!,
                env,
                allowEntryVaryings,
            );
            const hi = evalNumber(
                expression.arguments[2]!,
                env,
                allowEntryVaryings,
            );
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
        allowEntryVaryings: boolean,
    ): boolean => {
        const numeric = evalNumber(expression, env, allowEntryVaryings);
        if (numeric !== undefined) return numeric >= 0 && numeric <= 1;
        switch (expression.kind) {
            case "path": {
                if (expression.parts.length === 1) {
                    const bound = env.get(expression.parts[0]!);
                    if (!bound) return false;
                    if (bound.kind === "unitInterval") return true;
                    if (bound.kind === "clampedSource")
                        return bound.min >= 0 && bound.max <= 1;
                    if (bound.kind === "number")
                        return bound.value >= 0 && bound.value <= 1;
                    return false;
                }
                if (allowEntryVaryings && expression.parts.length === 2) {
                    const varying = flatVaryings.structFields.get(
                        `${expression.parts[0]!}.${expression.parts[1]!}`,
                    );
                    if (varying?.kind === "clampedSource")
                        return varying.min >= 0 && varying.max <= 1;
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
                    isUnitIntervalExpr(
                        expression.expression,
                        env,
                        allowEntryVaryings,
                    )
                );
            case "index":
                return isUnitIntervalComponentwise(
                    expression.expression,
                    env,
                    allowEntryVaryings,
                );
            case "call": {
                if (
                    isUnitIntervalComponentwise(
                        expression,
                        env,
                        allowEntryVaryings,
                    )
                )
                    return true;
                if (
                    expression.name === "f32" &&
                    expression.arguments.length === 1
                ) {
                    return isUnitIntervalExpr(
                        expression.arguments[0]!,
                        env,
                        allowEntryVaryings,
                    );
                }
                if (
                    (expression.name === "min" || expression.name === "max") &&
                    expression.arguments.length === 2
                ) {
                    return (
                        isUnitIntervalExpr(
                            expression.arguments[0]!,
                            env,
                            allowEntryVaryings,
                        ) &&
                        isUnitIntervalExpr(
                            expression.arguments[1]!,
                            env,
                            allowEntryVaryings,
                        )
                    );
                }
                return helpers.get(expression.name)?.returnsUnitInterval === true;
            }
            case "binary":
                return (
                    expression.operator === "*" &&
                    isUnitIntervalExpr(
                        expression.left,
                        env,
                        allowEntryVaryings,
                    ) &&
                    isUnitIntervalExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    )
                );
            default:
                return false;
        }
    };

    const compareClampedSourceToConstant = (
        clamped: Extract<LocalBinding, { kind: "clampedSource" }>,
        op: NoDiscardGuardOp,
        value: number,
    ):
        | {
              readonly mayBeTrue: GuardCondition;
              readonly mayBeFalse: GuardCondition;
          }
        | undefined => {
        if (!validOrigin(clamped)) return undefined;
        const { min: lo, max: hi } = clamped;
        const pred = (pOp: NoDiscardGuardOp, pVal: number): GuardCondition =>
            makePredicateCondition(clamped, pOp, pVal);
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

    const resolveScalarOrClamped = (
        expression: ShaderExpression,
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
    ):
        | Extract<LocalBinding, { kind: "scalarSource" | "clampedSource" }>
        | undefined => {
        const src = resolveScalarSource(expression, env, allowEntryVaryings);
        if (src && src.kind === "scalarSource" && src.type === "f32")
            return src;
        return resolveClampedSource(expression, env, allowEntryVaryings);
    };

    /**
     * Sound strict-inequality bound against a `[0.0, 1.0]` (or `NaN`) RHS:
     * - `u < [0, 1]` (or `clamp(u, lo, hi) < [0, 1]` with `hi >= 1`) is always
     *   `false` when `u >= 1.0` -> guard `u < 1.0`.
     * - `u > [0, 1]` (or `clamp(u, lo, hi) > [0, 1]` with `lo <= 0`) is always
     *   `false` when `u <= 0.0` -> guard `u > 0.0`.
     * Non-strict `<=` / `>=` are refused because `1.0 <= 1.0` and `0.0 >= 0.0` can be true.
     */
    const compareScalarSourceToUnitInterval = (
        candidate: Extract<
            LocalBinding,
            { kind: "scalarSource" | "clampedSource" }
        >,
        op: NoDiscardGuardOp,
    ): GuardCondition | undefined => {
        if (!validOrigin(candidate)) return undefined;
        if (op === "lt") {
            if (candidate.kind === "scalarSource" || candidate.max >= 1) {
                return makePredicateCondition(candidate, "lt", 1);
            }
            return undefined;
        }
        if (op === "gt") {
            if (candidate.kind === "scalarSource" || candidate.min <= 0) {
                return makePredicateCondition(candidate, "gt", 0);
            }
            return undefined;
        }
        return undefined;
    };

    const instantiateGuardCondition = (
        condition: GuardCondition,
        callArgs: readonly ShaderExpression[],
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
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
                const argNum = evalNumber(arg, env, allowEntryVaryings);
                if (argNum !== undefined && predicate.byteOffset === 0) {
                    if (
                        !evalNumericComparison(
                            argNum,
                            predicate.op,
                            predicate.value,
                        )
                    ) {
                        clauseImpossible = true;
                        break;
                    }
                    continue;
                }
                const argSource = resolveScalarSource(
                    arg,
                    env,
                    allowEntryVaryings,
                );
                if (
                    argSource &&
                    argSource.kind === "scalarSource" &&
                    predicate.byteOffset >= 0 &&
                    predicate.byteOffset % 4 === 0 &&
                    predicate.byteOffset + 4 <=
                        vectorWidth(argSource.type) * 4
                ) {
                    const nextOrigin: ScalarSourceOrigin = {
                        source: argSource.source,
                        byteOffset:
                            argSource.source === "storage_all"
                                ? 0
                                : argSource.byteOffset + predicate.byteOffset,
                        ...(argSource.storageSlot !== undefined
                            ? { storageSlot: argSource.storageSlot }
                            : {}),
                        ...(argSource.paramIndex !== undefined
                            ? { paramIndex: argSource.paramIndex }
                            : {}),
                    };
                    if (validOrigin(nextOrigin)) {
                        nextClause.push({
                            ...nextOrigin,
                            op: predicate.op,
                            value: predicate.value,
                        });
                    }
                    continue;
                }
                if (predicate.byteOffset === 0) {
                    const argClamped = resolveClampedSource(
                        arg,
                        env,
                        allowEntryVaryings,
                    );
                    if (argClamped) {
                        const compared = compareClampedSourceToConstant(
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
        allowEntryVaryings: boolean,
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
                const inner = analyzeBoolExpr(
                    expression.operand,
                    env,
                    allowEntryVaryings,
                );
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
                            allowEntryVaryings,
                        ),
                        mayBeFalse: instantiateGuardCondition(
                            helper.boolResult.mayBeFalse,
                            expression.arguments,
                            env,
                            allowEntryVaryings,
                        ),
                    };
                }
                return unknown;
            }
            case "binary": {
                if (expression.operator === "&&") {
                    const left = analyzeBoolExpr(
                        expression.left,
                        env,
                        allowEntryVaryings,
                    );
                    const right = analyzeBoolExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    );
                    return {
                        mayBeTrue: andGuard(left.mayBeTrue, right.mayBeTrue),
                        mayBeFalse: orGuard(left.mayBeFalse, right.mayBeFalse),
                    };
                }
                if (expression.operator === "||") {
                    const left = analyzeBoolExpr(
                        expression.left,
                        env,
                        allowEntryVaryings,
                    );
                    const right = analyzeBoolExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    );
                    return {
                        mayBeTrue: orGuard(left.mayBeTrue, right.mayBeTrue),
                        mayBeFalse: andGuard(left.mayBeFalse, right.mayBeFalse),
                    };
                }
                const op = binaryToGuardOp(expression.operator);
                if (!op) return unknown;

                // Constant numeric comparison.
                const leftNum = evalNumber(
                    expression.left,
                    env,
                    allowEntryVaryings,
                );
                const rightNum = evalNumber(
                    expression.right,
                    env,
                    allowEntryVaryings,
                );
                if (leftNum !== undefined && rightNum !== undefined) {
                    return evalNumericComparison(leftNum, op, rightNum)
                        ? alwaysTrue
                        : alwaysFalse;
                }

                // Boolean equality against true/false literals (e.g. `helper() == true`).
                if (op === "eq" || op === "ne") {
                    const leftBool = analyzeBoolExpr(
                        expression.left,
                        env,
                        allowEntryVaryings,
                    );
                    const rightBool = analyzeBoolExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    );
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

                // Pure, clamped, or integer-cast scalar source vs finite numeric constant comparison.
                const leftSource = resolveScalarSource(
                    expression.left,
                    env,
                    allowEntryVaryings,
                );
                const rightSource = resolveScalarSource(
                    expression.right,
                    env,
                    allowEntryVaryings,
                );
                const leftClamped = resolveClampedSource(
                    expression.left,
                    env,
                    allowEntryVaryings,
                );
                const rightClamped = resolveClampedSource(
                    expression.right,
                    env,
                    allowEntryVaryings,
                );
                let sourceRef:
                    | Extract<
                          LocalBinding,
                          {
                              kind:
                                  | "scalarSource"
                                  | "intCastSource"
                                  | "clampedSource";
                          }
                      >
                    | undefined;
                let constantValue: number | undefined;
                let normalizedOp = op;
                if ((leftSource ?? leftClamped) && rightNum !== undefined) {
                    sourceRef = leftSource ?? leftClamped;
                    constantValue = rightNum;
                } else if (
                    (rightSource ?? rightClamped) &&
                    leftNum !== undefined
                ) {
                    sourceRef = rightSource ?? rightClamped;
                    constantValue = leftNum;
                    normalizedOp = flipGuardOp(op);
                }
                if (sourceRef && constantValue !== undefined) {
                    if (sourceRef.kind === "clampedSource") {
                        return (
                            compareClampedSourceToConstant(
                                sourceRef,
                                normalizedOp,
                                constantValue,
                            ) ?? unknown
                        );
                    }
                    if (!validOrigin(sourceRef)) {
                        return unknown;
                    }
                    if (sourceRef.kind === "scalarSource") {
                        if (sourceRef.type !== "f32") return unknown;
                        return {
                            mayBeTrue: makePredicateCondition(
                                sourceRef,
                                normalizedOp,
                                constantValue,
                            ),
                            mayBeFalse: makePredicateCondition(
                                sourceRef,
                                negateGuardOp(normalizedOp),
                                constantValue,
                            ),
                        };
                    }
                    // Integer-cast comparisons over `i32(x)` / `u32(x)` (and biased `x + c`).
                    const neZero = makePredicateCondition(sourceRef, "ne", 0);
                    if (!sourceRef.hasUnitBias && sourceRef.castKind === "i32") {
                        // In WGSL, `i32(f32)` is only defined for finite inputs in
                        // `[-2147483648.0, 2147483648.0)` (`[-2^31, 2^31)`, both exact f32s);
                        // out-of-range values and `±Inf` produce an indeterminate `i32`, so
                        // each range inequality includes the opposite out-of-range tail clause.
                        const I32_MIN_F32 = -2147483648;
                        const I32_MAX_EXCL_F32 = 2147483648;
                        const intSource = sourceRef;
                        const i32RangeGuard = (
                            rangeOp: NoDiscardGuardOp,
                            value: number,
                            outOfRangeOp: "lt" | "ge",
                        ): GuardCondition =>
                            orGuard(
                                makePredicateCondition(
                                    intSource,
                                    rangeOp,
                                    value,
                                ),
                                makePredicateCondition(
                                    intSource,
                                    outOfRangeOp,
                                    outOfRangeOp === "lt"
                                        ? I32_MIN_F32
                                        : I32_MAX_EXCL_F32,
                                ),
                            );
                        if (
                            (constantValue === 0 && normalizedOp === "gt") ||
                            (constantValue === 1 && normalizedOp === "ge")
                        ) {
                            return {
                                mayBeTrue: i32RangeGuard("ge", 1, "lt"),
                                mayBeFalse: i32RangeGuard("lt", 1, "ge"),
                            };
                        }
                        if (
                            (constantValue === 0 && normalizedOp === "le") ||
                            (constantValue === 1 && normalizedOp === "lt")
                        ) {
                            return {
                                mayBeTrue: i32RangeGuard("lt", 1, "ge"),
                                mayBeFalse: i32RangeGuard("ge", 1, "lt"),
                            };
                        }
                        if (constantValue === 0) {
                            if (normalizedOp === "lt") {
                                return {
                                    mayBeTrue: i32RangeGuard("le", -1, "ge"),
                                    mayBeFalse: i32RangeGuard("gt", -1, "lt"),
                                };
                            }
                            if (normalizedOp === "ge") {
                                return {
                                    mayBeTrue: i32RangeGuard("gt", -1, "lt"),
                                    mayBeFalse: i32RangeGuard("le", -1, "ge"),
                                };
                            }
                            if (normalizedOp === "eq") {
                                return {
                                    mayBeTrue: ANY_GUARD,
                                    mayBeFalse: neZero,
                                };
                            }
                            if (normalizedOp === "ne") {
                                return {
                                    mayBeTrue: neZero,
                                    mayBeFalse: ANY_GUARD,
                                };
                            }
                        }
                        return unknown;
                    }
                    // Sound zero checks over `u32(x)` or biased `i32/u32(x + c)`: when
                    // `!(x != 0.0)` (and non-NaN), `x == 0.0`, so the cast is guaranteed 0.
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

                // Strict comparison between a scalar/clamped source and a `[0, 1]`-bounded expression.
                const leftScalar = resolveScalarOrClamped(
                    expression.left,
                    env,
                    allowEntryVaryings,
                );
                const rightScalar = resolveScalarOrClamped(
                    expression.right,
                    env,
                    allowEntryVaryings,
                );
                let unitBoundTrue: GuardCondition | undefined;
                if (
                    leftScalar &&
                    isUnitIntervalExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    )
                ) {
                    const bound = compareScalarSourceToUnitInterval(
                        leftScalar,
                        op,
                    );
                    if (bound) unitBoundTrue = bound;
                }
                if (
                    rightScalar &&
                    isUnitIntervalExpr(
                        expression.left,
                        env,
                        allowEntryVaryings,
                    )
                ) {
                    const bound = compareScalarSourceToUnitInterval(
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
        allowEntryVaryings: boolean,
    ): LocalBinding | undefined => {
        const src = resolveScalarSource(expression, env, allowEntryVaryings);
        if (src) return src;
        const clamped = resolveClampedSource(
            expression,
            env,
            allowEntryVaryings,
        );
        if (clamped) return clamped;
        const numberValue = evalNumber(expression, env, allowEntryVaryings);
        if (numberValue !== undefined)
            return { kind: "number", value: numberValue };
        if (isUnitIntervalExpr(expression, env, allowEntryVaryings))
            return { kind: "unitInterval" };
        const boolSummary = analyzeBoolExpr(
            expression,
            env,
            allowEntryVaryings,
        );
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
        allowEntryVaryings: boolean,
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
                                allowEntryVaryings,
                            ),
                        ),
                    );
                }
                for (const arg of expression.arguments) {
                    result = orGuard(
                        result,
                        collectExpressionDiscards(
                            arg,
                            reach,
                            env,
                            allowEntryVaryings,
                        ),
                    );
                }
                return result;
            }
            case "construct":
                for (const arg of expression.arguments) {
                    result = orGuard(
                        result,
                        collectExpressionDiscards(
                            arg,
                            reach,
                            env,
                            allowEntryVaryings,
                        ),
                    );
                }
                return result;
            case "binary":
                return orGuard(
                    collectExpressionDiscards(
                        expression.left,
                        reach,
                        env,
                        allowEntryVaryings,
                    ),
                    collectExpressionDiscards(
                        expression.right,
                        reach,
                        env,
                        allowEntryVaryings,
                    ),
                );
            case "unary":
                return collectExpressionDiscards(
                    expression.operand,
                    reach,
                    env,
                    allowEntryVaryings,
                );
            case "index":
                return orGuard(
                    collectExpressionDiscards(
                        expression.expression,
                        reach,
                        env,
                        allowEntryVaryings,
                    ),
                    collectExpressionDiscards(
                        expression.index,
                        reach,
                        env,
                        allowEntryVaryings,
                    ),
                );
            case "member":
                return collectExpressionDiscards(
                    expression.expression,
                    reach,
                    env,
                    allowEntryVaryings,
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
        const binding = bindingForInitializer(constant.value, moduleEnv, false);
        if (binding) moduleEnv.set(constant.name, binding);
    }

    const extractForEntryBinding = (
        initializer: ShaderStatement | undefined,
        env: ReadonlyMap<string, LocalBinding>,
        allowEntryVaryings: boolean,
    ):
        | { readonly name: string; readonly binding: LocalBinding }
        | undefined => {
        if (!initializer) return undefined;
        if (initializer.kind === "var" && initializer.value) {
            const binding = bindingForInitializer(
                initializer.value,
                env,
                allowEntryVaryings,
            );
            return binding ? { name: initializer.name, binding } : undefined;
        }
        if (
            initializer.kind === "assign" &&
            !initializer.operator &&
            initializer.target.kind === "path" &&
            initializer.target.parts.length === 1 &&
            !privateNames.has(initializer.target.parts[0]!)
        ) {
            const binding = bindingForInitializer(
                initializer.value,
                env,
                allowEntryVaryings,
            );
            return binding
                ? { name: initializer.target.parts[0]!, binding }
                : undefined;
        }
        return undefined;
    };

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
        const allowEntryVaryings = !bindSymbolicParams;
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
                                allowEntryVaryings,
                            ),
                        );
                        const binding = bindingForInitializer(
                            statement.value,
                            env,
                            allowEntryVaryings,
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
                                    allowEntryVaryings,
                                ),
                            );
                        }
                        if (!mutated.has(statement.name) && statement.value) {
                            const binding = bindingForInitializer(
                                statement.value,
                                env,
                                allowEntryVaryings,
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
                                    allowEntryVaryings,
                                ),
                                collectExpressionDiscards(
                                    statement.value,
                                    reach,
                                    env,
                                    allowEntryVaryings,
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
                                allowEntryVaryings,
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
                                allowEntryVaryings,
                            ),
                        );
                        break;
                    case "return":
                        if (trackUnitIntervalReturns) {
                            sawReturn = true;
                            if (
                                !statement.value ||
                                !isUnitIntervalExpr(
                                    statement.value,
                                    env,
                                    allowEntryVaryings,
                                )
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
                                    allowEntryVaryings,
                                ),
                            );
                            if (trackBoolReturns) {
                                const returned = analyzeBoolExpr(
                                    statement.value,
                                    env,
                                    allowEntryVaryings,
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
                                allowEntryVaryings,
                            ),
                        );
                        const cond = analyzeBoolExpr(
                            statement.condition,
                            env,
                            allowEntryVaryings,
                        );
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
                        const initEntryBinding = extractForEntryBinding(
                            statement.initializer,
                            loopEnv,
                            allowEntryVaryings,
                        );
                        if (statement.initializer) {
                            walk([statement.initializer], reach, loopEnv);
                            if (
                                statement.initializer.kind === "let" ||
                                statement.initializer.kind === "const"
                            ) {
                                const binding = bindingForInitializer(
                                    statement.initializer.value,
                                    loopEnv,
                                    allowEntryVaryings,
                                );
                                if (binding)
                                    loopEnv.set(
                                        statement.initializer.name,
                                        binding,
                                    );
                                else loopEnv.delete(statement.initializer.name);
                            } else if (statement.initializer.kind === "var") {
                                loopEnv.delete(statement.initializer.name);
                            } else if (
                                statement.initializer.kind === "assign" &&
                                statement.initializer.target.kind === "path" &&
                                statement.initializer.target.parts.length === 1
                            ) {
                                loopEnv.delete(
                                    statement.initializer.target.parts[0]!,
                                );
                            }
                        }
                        if (statement.condition) {
                            discardCond = orGuard(
                                discardCond,
                                collectExpressionDiscards(
                                    statement.condition,
                                    reach,
                                    loopEnv,
                                    allowEntryVaryings,
                                ),
                            );
                        }
                        // The loop body can execute at least once only if `condition`
                        // holds on the first iteration (with the initializer's value).
                        const condPure =
                            statement.condition !== undefined &&
                            !expressionCallsSideEffectHelper(
                                statement.condition,
                                helpers,
                            );
                        const firstIterEnv =
                            condPure && initEntryBinding
                                ? new Map(loopEnv).set(
                                      initEntryBinding.name,
                                      initEntryBinding.binding,
                                  )
                                : loopEnv;
                        const bodyReach = statement.condition
                            ? andGuard(
                                  reach,
                                  analyzeBoolExpr(
                                      statement.condition,
                                      firstIterEnv,
                                      allowEntryVaryings,
                                  ).mayBeTrue,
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
                                allowEntryVaryings,
                            ),
                        );
                        const bodyReach = andGuard(
                            reach,
                            analyzeBoolExpr(
                                statement.condition,
                                env,
                                allowEntryVaryings,
                            ).mayBeTrue,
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
                                    allowEntryVaryings,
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
                                allowEntryVaryings,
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
                    kind: "scalarSource",
                    source: "uniform",
                    paramIndex: i,
                    byteOffset: 0,
                    type: parameter.type,
                });
            } else if (allowEntryVaryings) {
                const flatParam = flatVaryings.directParams.get(parameter.name);
                if (flatParam && !mutated.has(parameter.name)) {
                    rootEnv.set(parameter.name, flatParam);
                } else {
                    rootEnv.delete(parameter.name);
                }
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
        allowEntryVaryings: boolean,
    ): ShaderExpression => {
        if (!expressionCallsSideEffectHelper(expression, helpers)) {
            const boolSummary = analyzeBoolExpr(
                expression,
                env,
                allowEntryVaryings,
            );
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
                    left: rewriteExpr(expression.left, env, allowEntryVaryings),
                    right: rewriteExpr(
                        expression.right,
                        env,
                        allowEntryVaryings,
                    ),
                };
            case "unary":
                return {
                    ...expression,
                    operand: rewriteExpr(
                        expression.operand,
                        env,
                        allowEntryVaryings,
                    ),
                };
            case "call":
            case "construct":
                return {
                    ...expression,
                    arguments: expression.arguments.map((arg) =>
                        rewriteExpr(arg, env, allowEntryVaryings),
                    ),
                };
            case "index":
                return {
                    ...expression,
                    expression: rewriteExpr(
                        expression.expression,
                        env,
                        allowEntryVaryings,
                    ),
                    index: rewriteExpr(
                        expression.index,
                        env,
                        allowEntryVaryings,
                    ),
                };
            case "member":
                return {
                    ...expression,
                    expression: rewriteExpr(
                        expression.expression,
                        env,
                        allowEntryVaryings,
                    ),
                };
            default:
                return expression;
        }
    };

    const rewriteBody = (
        statements: readonly ShaderStatement[],
        parameterNames: readonly string[],
        allowEntryVaryings: boolean,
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
                                            allowEntryVaryings,
                                        ),
                                        activeClauses,
                                    ));
                            if (callIsNoop) break;
                        }
                        out.push({
                            ...statement,
                            value: rewriteExpr(
                                statement.value,
                                env,
                                allowEntryVaryings,
                            ),
                        });
                        break;
                    }
                    case "let":
                    case "const": {
                        const binding = bindingForInitializer(
                            statement.value,
                            env,
                            allowEntryVaryings,
                        );
                        const value = rewriteExpr(
                            statement.value,
                            env,
                            allowEntryVaryings,
                        );
                        if (binding) env.set(statement.name, binding);
                        else env.delete(statement.name);
                        out.push({ ...statement, value });
                        break;
                    }
                    case "var": {
                        const binding =
                            !mutated.has(statement.name) && statement.value
                                ? bindingForInitializer(
                                      statement.value,
                                      env,
                                      allowEntryVaryings,
                                  )
                                : undefined;
                        const value = statement.value
                            ? rewriteExpr(
                                  statement.value,
                                  env,
                                  allowEntryVaryings,
                              )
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
                            target: rewriteExpr(
                                statement.target,
                                env,
                                allowEntryVaryings,
                            ),
                            value: rewriteExpr(
                                statement.value,
                                env,
                                allowEntryVaryings,
                            ),
                        });
                        break;
                    case "increment":
                        out.push({
                            ...statement,
                            target: rewriteExpr(
                                statement.target,
                                env,
                                allowEntryVaryings,
                            ),
                        });
                        break;
                    case "assert":
                        out.push({
                            ...statement,
                            value: rewriteExpr(
                                statement.value,
                                env,
                                allowEntryVaryings,
                            ),
                        });
                        break;
                    case "return":
                        out.push(
                            statement.value
                                ? {
                                      ...statement,
                                      value: rewriteExpr(
                                          statement.value,
                                          env,
                                          allowEntryVaryings,
                                      ),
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
                            allowEntryVaryings,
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
                        const condition = rewriteExpr(
                            statement.condition,
                            env,
                            allowEntryVaryings,
                        );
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
                        const initEntryBinding = extractForEntryBinding(
                            statement.initializer,
                            loopEnv,
                            allowEntryVaryings,
                        );
                        if (statement.initializer) {
                            if (
                                statement.initializer.kind === "let" ||
                                statement.initializer.kind === "const"
                            ) {
                                const binding = bindingForInitializer(
                                    statement.initializer.value,
                                    loopEnv,
                                    allowEntryVaryings,
                                );
                                if (binding)
                                    loopEnv.set(
                                        statement.initializer.name,
                                        binding,
                                    );
                                else loopEnv.delete(statement.initializer.name);
                            } else if (statement.initializer.kind === "var") {
                                loopEnv.delete(statement.initializer.name);
                            } else if (
                                statement.initializer.kind === "assign" &&
                                statement.initializer.target.kind === "path" &&
                                statement.initializer.target.parts.length === 1
                            ) {
                                loopEnv.delete(
                                    statement.initializer.target.parts[0]!,
                                );
                            }
                        }
                        const condPure =
                            statement.condition !== undefined &&
                            !expressionCallsSideEffectHelper(
                                statement.condition,
                                helpers,
                            );
                        const firstIterEnv =
                            condPure && initEntryBinding
                                ? new Map(loopEnv).set(
                                      initEntryBinding.name,
                                      initEntryBinding.binding,
                                  )
                                : loopEnv;
                        if (
                            statement.condition &&
                            condPure &&
                            isProvablyFalseUnderClauses(
                                analyzeBoolExpr(
                                    statement.condition,
                                    firstIterEnv,
                                    allowEntryVaryings,
                                ).mayBeTrue,
                                activeClauses,
                            )
                        ) {
                            if (statement.initializer) {
                                const initIsLocalDecl =
                                    statement.initializer.kind === "var" ||
                                    statement.initializer.kind === "let" ||
                                    statement.initializer.kind === "const";
                                if (!initIsLocalDecl) {
                                    out.push(
                                        ...rewriteList(
                                            [statement.initializer],
                                            env,
                                        ),
                                    );
                                } else if (
                                    statementsCallSideEffectHelperOrWritePrivate(
                                        [statement.initializer],
                                        privateNames,
                                        helpers,
                                    )
                                ) {
                                    out.push({
                                        kind: "block",
                                        statements: rewriteList(
                                            [statement.initializer],
                                            env,
                                        ),
                                    });
                                }
                            }
                            break;
                        }
                        const initializer = statement.initializer
                            ? rewriteList([statement.initializer], env)[0]
                            : undefined;
                        const condition = statement.condition
                            ? rewriteExpr(
                                  statement.condition,
                                  loopEnv,
                                  allowEntryVaryings,
                              )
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
                            condition: rewriteExpr(
                                statement.condition,
                                env,
                                allowEntryVaryings,
                            ),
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
                                          allowEntryVaryings,
                                      ),
                                  }
                                : {}),
                        });
                        break;
                    case "switch":
                        out.push({
                            kind: "switch",
                            selector: rewriteExpr(
                                statement.selector,
                                env,
                                allowEntryVaryings,
                            ),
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
            if (allowEntryVaryings) {
                const flatParam = flatVaryings.directParams.get(parameterName);
                if (flatParam && !mutated.has(parameterName)) {
                    rootEnv.set(parameterName, flatParam);
                    continue;
                }
            }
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
            false,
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
        true,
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
    // One vertex stage serves both fragments, so the specialization is
    // emitted with the discarding fragment's interstage plan or not at all.
    if (
        !fragmentWithoutInterstageInputs(
            specializedFragment,
            planInterstage(program.vertex, fragment),
        )
    )
        return undefined;
    noDiscardSourceFragments.set(specializedFragment, fragment);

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

/** A `textureSampleLevel` value a statement list can still read from its binding. */
interface TextureSampleReuse {
    /** Every name the call reads: a write or a redeclaration of one ends the reuse. */
    readonly roots: ReadonlySet<string>;
    /** The names its key states, which mean nothing outside the list that declares them. */
    readonly stated: ReadonlySet<string>;
    /** The call's first evaluation, in walk order. */
    readonly site: number;
    /** The binding; absent while the walk only counts, and for a call nothing repeats. */
    readonly name: string | undefined;
    /** The inlined helper call that evaluates it; absent for a call the function states. */
    readonly call: number | undefined;
    /** The type of the value; absent where no declaration of the texture tells it. */
    readonly type: string | undefined;
    /** Whether an earlier body under the reader's condition evaluates it, not a statement in front of the reader. */
    readonly guarded: boolean;
}

/** The samples the earlier bodies of one condition always evaluate. */
interface GuardedSamples {
    /** Every name the condition reads: a write or a redeclaration of one ends the reuse. */
    readonly roots: ReadonlySet<string>;
    /** The samples, by key. */
    readonly samples: Map<string, TextureSampleReuse>;
}

/** A `let` whose value the names it reads still determine. */
interface LetAlias {
    /** What stands for the name in a sample's key: the declaration, with its type and value. */
    readonly value: ShaderExpression;
    /** Every name the value reads, the aliases it reads and their own roots included. */
    readonly roots: ReadonlySet<string>;
}

/** One spelling of a value, which equals every value of the same spelling while its roots mean the same. */
interface ValueKey {
    readonly key: string;
    /** Every name the value reads. */
    readonly roots: ReadonlySet<string>;
    /** The names the spelling states. */
    readonly stated: ReadonlySet<string>;
}

/** What a statement list knows at one of its statements. */
interface TextureSampleScope {
    /** The reusable samples, by key. */
    readonly samples: Map<string, TextureSampleReuse>;
    /** The aliases, by name. */
    readonly aliases: Map<string, LetAlias>;
    /** The samples of the earlier `if` bodies, by the key of their condition. */
    readonly guarded: Map<string, GuardedSamples>;
}

/** The most statements a helper may have for its calls to be inlined. */
const MAX_INLINED_HELPER_STATEMENTS = 8;

/** A helper whose call is a value of its arguments and of names nothing writes. */
interface PureHelper {
    readonly fn: ShaderFunction;
    /** The `let` declarations its body is, in order. */
    readonly locals: ReadonlyArray<Extract<ShaderStatement, { kind: "let" }>>;
    /** The value it returns. */
    readonly result: ShaderExpression;
    /** The names its body reads from outside, the functions it calls among them. */
    readonly free: ReadonlySet<string>;
    /** Whether a call evaluates `textureSampleLevel`, in its body or in a pure helper's. */
    readonly samples: boolean;
}

/**
 * The helpers that are `let` declarations and one `return`, of values without
 * a side effect or a pointer, that read none of the `unstable` names and call
 * only builtins and each other, without recursion.
 */
function pureHelpers(
    helpers: readonly ShaderFunction[],
    unstable: ReadonlySet<string>,
): Map<string, PureHelper> {
    const byName = new Map(helpers.map((fn) => [fn.name, fn]));
    // Absent while a helper is analysed, which refuses a recursive call.
    const analysed = new Map<string, PureHelper | undefined>();
    const analyse = (fn: ShaderFunction): PureHelper | undefined => {
        if (analysed.has(fn.name)) return analysed.get(fn.name);
        analysed.set(fn.name, undefined);
        const last = fn.statements.at(-1);
        if (
            fn.returnType === undefined ||
            fn.statements.length > MAX_INLINED_HELPER_STATEMENTS ||
            last?.kind !== "return" ||
            last.value === undefined ||
            // A `let` cannot hold what these parameters take.
            fn.parameters.some(({ type }) =>
                /^(ptr<|texture|sampler)/.test(type),
            )
        )
            return undefined;
        const bound = new Set(fn.parameters.map(({ name }) => name));
        const free = new Set<string>();
        const locals: Array<Extract<ShaderStatement, { kind: "let" }>> = [];
        let samples = false;
        const impure = (value: ShaderExpression): boolean =>
            expressionHasSideEffect(value) ||
            expressionSome(value, (node) => {
                if (node.kind === "unary")
                    return node.operator === "&" || node.operator === "*";
                if (node.kind === "path") {
                    const root = node.parts[0];
                    if (root === undefined || bound.has(root)) return false;
                    free.add(root);
                    return unstable.has(root);
                }
                if (node.kind !== "call") return false;
                free.add(node.name);
                if (node.name === "textureSampleLevel") samples = true;
                const callee = byName.get(node.name);
                if (!callee) return false;
                const pure = analyse(callee);
                if (!pure) return true;
                for (const name of pure.free) free.add(name);
                if (pure.samples) samples = true;
                return false;
            });
        for (const statement of fn.statements.slice(0, -1)) {
            if (statement.kind !== "let" || impure(statement.value))
                return undefined;
            locals.push(statement);
            bound.add(statement.name);
        }
        if (impure(last.value)) return undefined;
        const pure = { fn, locals, result: last.value, free, samples };
        analysed.set(fn.name, pure);
        return pure;
    };
    const pure = new Map<string, PureHelper>();
    for (const fn of helpers) {
        const analysis = analyse(fn);
        if (analysis) pure.set(fn.name, analysis);
    }
    return pure;
}

/** A prefix none of the `declared` texts contains, so a name that starts with it is new. */
function freshNamePrefix(declared: readonly string[], base: string): string {
    let prefix = base;
    while (declared.some((text) => text.includes(prefix))) prefix += "_";
    return prefix;
}

/** Every name a module declares, and the text declared around it. */
function declaredModuleNames(
    module: ShaderModule,
    reservedText: readonly string[],
): string[] {
    return [
        ...reservedText,
        ...(module.constants ?? []).map(({ name }) => name),
        ...(module.privates ?? []).map(({ name }) => name),
        ...(module.bindings ?? []).map(({ name }) => name),
        ...module.structs.map(({ name }) => name),
        ...[...(module.functions ?? []), module.entryPoint].flatMap((fn) => [
            fn.name,
            ...fn.parameters.map(({ name }) => name),
            ...declaredLocalNames(fn.statements),
        ]),
    ];
}

/** The module-scope names whose value can change without an assignment the walk of one function sees. */
function sharedMutableNames(
    module: ShaderModule,
    storageNames: readonly string[],
): Set<string> {
    return new Set([
        ...storageNames,
        ...(module.privates ?? []).map(({ name }) => name),
        ...(module.bindings ?? [])
            .filter(({ addressSpace }) => addressSpace?.startsWith("storage"))
            .map(({ name }) => name),
    ]);
}

/**
 * Whether a run of the statements can end before the last of them: a
 * `return`, a `break` or a `continue`, at any depth, and a `discard`, which
 * `returnAfterDiscards` returns after.
 */
function statementsCanLeave(statements: readonly ShaderStatement[]): boolean {
    let leaves = false;
    forEachShaderStatement(statements, (statement) => {
        leaves ||=
            statement.kind === "return" ||
            statement.kind === "break" ||
            statement.kind === "continue" ||
            statement.kind === "discard";
    });
    return leaves;
}

/** The names the statements can change the meaning of: assigned, incremented or declared, at any depth. */
function changedNames(statements: readonly ShaderStatement[]): Set<string> {
    const names = new Set<string>();
    forEachShaderStatement(statements, (statement) => {
        if (statement.kind === "assign" || statement.kind === "increment") {
            const root = rootPathName(statement.target);
            if (root !== undefined) names.add(root);
        } else if (
            statement.kind === "let" ||
            statement.kind === "const" ||
            statement.kind === "var"
        ) {
            names.add(statement.name);
        }
    });
    return names;
}

/**
 * Binds a `textureSampleLevel` call that a function evaluates again with the
 * same arguments to one `let`, which DXC does not do across statements.
 *
 * The call has an explicit level, so its value depends on its arguments
 * alone. The binding sits right before the statement that evaluates the call
 * first, in a position that statement always evaluates, and serves the
 * identical calls of the statements after it in the same list and of their
 * nested bodies, which it dominates. It stops serving at the first statement
 * that assigns or redeclares a name the arguments read; a loop does so for its
 * whole body when any of its statements does. Calls whose arguments call a
 * helper that is not pure (`pureHelpers`), dereference a pointer, or read a
 * name whose value can change unseen (a private, a storage buffer, a pointer,
 * a variable whose address is taken) are left alone.
 *
 * Two calls are identical when their arguments are, with each `let` they name
 * standing for its declaration while the names that one reads are unchanged:
 * two declarations of one type and one value hold one value.
 *
 * A pure helper that samples hides its call from the statement that calls it.
 * Where that call is always evaluated and its sample serves or reads a
 * binding, the call is inlined in front of the statement: one typed `let` per
 * parameter, the helper's own declarations, and one `let` of the return type
 * for the value, which is what a call converts its arguments and its result
 * to. The other calls stay.
 *
 * A sample the body of an `if` without an `else` always evaluates, in front
 * of every statement of that body that can leave it, also serves the
 * identical calls of the later bodies under the same condition: those of the
 * statements after the `if` in the same list, and of their nested bodies. The
 * condition is a value, without an implicit derivative, of names that mean
 * the same from the first `if` to the reader, so the reader runs only where
 * the first body ran. The binding is then a `var` of the sample's type,
 * declared right before the first `if` and assigned where the call was:
 * nothing is evaluated where the condition does not hold.
 */
function reuseTextureSamples(
    module: ShaderModule,
    /** The type of a `textureSampleLevel` of each texture the prelude declares. */
    sampleTypes: ReadonlyMap<string, string>,
    /** Module-scope names the prelude declares that a stage can write. */
    storageNames: readonly string[],
    /** Text declared outside the module, where a binding's name must not appear. */
    reservedText: readonly string[],
): ShaderModule {
    const functions = [...(module.functions ?? []), module.entryPoint];
    if (
        !moduleExpressionSome(
            module,
            (node) =>
                node.kind === "call" && node.name === "textureSampleLevel",
        )
    )
        return module;
    const helperNames = new Set(functions.map((fn) => fn.name));
    const shared = sharedMutableNames(module, storageNames);
    const pure = pureHelpers(module.functions ?? [], shared);
    const declared = declaredModuleNames(module, reservedText);
    const prefix = freshNamePrefix(declared, "_bbl_cse_");
    const inlinePrefix = freshNamePrefix(declared, "_bbl_inl_");
    let bindings = 0;

    const rewriteFunction = <T extends ShaderFunction>(fn: T): T => {
        // Names whose value can change without an assignment this walk sees.
        const unstable = new Set([
            ...shared,
            ...fn.parameters
                .filter(({ type }) => type.startsWith("ptr<"))
                .map(({ name }) => name),
        ]);
        // An inlined body must not read one of these in place of a module name.
        const locals = new Set([
            ...fn.parameters.map(({ name }) => name),
            ...declaredLocalNames(fn.statements),
        ]);
        forEachShaderStatement(fn.statements, (statement) => {
            if (
                statement.kind === "let" ||
                statement.kind === "const" ||
                statement.kind === "var"
            ) {
                const value = statement.value;
                const copied =
                    value?.kind === "path" && value.parts.length === 1
                        ? value.parts[0]
                        : undefined;
                if (
                    statement.type?.startsWith("ptr<") ||
                    (value?.kind === "unary" && value.operator === "&") ||
                    (copied !== undefined && unstable.has(copied))
                )
                    unstable.add(statement.name);
            }
            for (const expression of statementExpressions(statement)) {
                expressionSome(expression, (node) => {
                    if (node.kind === "unary" && node.operator === "&") {
                        const root = rootPathName(node.operand);
                        if (root !== undefined) unstable.add(root);
                    }
                    return false;
                });
            }
        });

        /** The names the values read, when those names alone determine them; nothing otherwise. */
        const stableRoots = (
            values: readonly ShaderExpression[],
        ): Set<string> | undefined => {
            if (values.some(expressionHasSideEffect)) return undefined;
            const roots = new Set<string>();
            const opaque = values.some((value) =>
                expressionSome(value, (node) => {
                    if (node.kind === "path" && node.parts[0] !== undefined)
                        roots.add(node.parts[0]);
                    return (
                        (node.kind === "call" &&
                            helperNames.has(node.name) &&
                            !pure.has(node.name)) ||
                        (node.kind === "unary" &&
                            (node.operator === "*" || node.operator === "&"))
                    );
                }),
            );
            if (opaque || [...roots].some((root) => unstable.has(root)))
                return undefined;
            return roots;
        };

        /** The expression with each alias it names replaced by that alias's value; `roots` takes what those read. */
        const canonical = (
            expression: ShaderExpression,
            aliases: ReadonlyMap<string, LetAlias>,
            roots: Set<string>,
        ): ShaderExpression =>
            mapShaderExpression(expression, (node) => {
                const alias =
                    node.kind === "path" && node.parts[0] !== undefined
                        ? aliases.get(node.parts[0])
                        : undefined;
                if (node.kind !== "path" || !alias) return node;
                for (const root of alias.roots) roots.add(root);
                return node.parts.slice(1).reduce<ShaderExpression>(
                    (base, member) => ({
                        kind: "member",
                        expression: base,
                        member,
                    }),
                    alias.value,
                );
            });

        /**
         * A reusable call's keys, each with the names it reads; nothing for
         * any other expression. The call as written outlives a change of what
         * a `let` it names read; the call with its aliases replaced equals
         * the same call through other declarations.
         */
        const sampleKeys = (
            expression: ShaderExpression,
            scope: TextureSampleScope,
        ): ValueKey[] | undefined => {
            if (
                expression.kind !== "call" ||
                expression.name !== "textureSampleLevel"
            )
                return undefined;
            const written = stableRoots(expression.arguments);
            return written && valueKeys(expression, written, scope);
        };

        /** The keys of a value of the `written` names: as written, and with its aliases replaced. */
        const valueKeys = (
            expression: ShaderExpression,
            written: Set<string>,
            scope: TextureSampleScope,
        ): ValueKey[] => {
            const key = emitExpression(expression);
            const roots = new Set(written);
            const replaced = canonical(expression, scope.aliases, roots);
            const replacedKey = emitExpression(replaced);
            if (replacedKey === key)
                return [{ key, roots: written, stated: written }];
            const stated = new Set<string>();
            expressionSome(replaced, (node) => {
                if (node.kind === "path" && node.parts[0] !== undefined)
                    stated.add(node.parts[0]);
                return false;
            });
            return [
                { key: replacedKey, roots, stated },
                { key, roots: written, stated: written },
            ];
        };

        /**
         * The keys of an `if` condition whose value the names it reads
         * determine wherever it is evaluated; none for any other condition.
         */
        const guardKeys = (
            condition: ShaderExpression,
            scope: TextureSampleScope,
        ): ValueKey[] => {
            const written = stableRoots([condition]);
            return written &&
                !expressionSome(
                    condition,
                    (node) =>
                        node.kind === "call" &&
                        implicitDerivativeBuiltins.has(node.name),
                )
                ? valueKeys(condition, written, scope)
                : [];
        };

        /** The type of a sample's value, where the prelude declares its texture. */
        const sampleType = (
            expression: ShaderExpression,
        ): string | undefined => {
            const texture =
                expression.kind === "call"
                    ? expression.arguments[0]
                    : undefined;
            const name =
                texture?.kind === "path" && texture.parts.length === 1
                    ? texture.parts[0]
                    : undefined;
            return name === undefined || locals.has(name)
                ? undefined
                : sampleTypes.get(name);
        };

        /** What a `let` of this type and value stands for in a key; nothing when names do not determine it. */
        const letAlias = (
            scope: TextureSampleScope,
            type: string | undefined,
            value: ShaderExpression,
        ): LetAlias | undefined => {
            const roots = stableRoots([value]);
            if (!roots) return undefined;
            const stated = canonical(value, scope.aliases, roots);
            // A declaration of another declaration's value is that value: it
            // has one type already, which no declaration converts.
            if (
                value.kind === "path" &&
                value.parts.length === 1 &&
                stated !== value
            )
                return { value: stated, roots };
            // `let` is a keyword, so no function a key names is spelled so.
            // The type is part of it: a declaration converts its value.
            return {
                value: {
                    kind: "call",
                    name: type === undefined ? "let" : `let<${type}>`,
                    arguments: [stated],
                },
                roots,
            };
        };

        /**
         * One walk of the body, which inlines the sampling helper calls
         * `inline` holds, by their order among those the function states, or
         * all of them without it. Without `bound` it only counts, per first
         * evaluation, the later calls that evaluation can serve; with it, the
         * same walk binds the evaluations that serve at least one: to a `let`,
         * or to a `var` where a later body under the same condition reads it.
         */
        const walk = (
            inline: ReadonlySet<number> | undefined,
            bound: ReadonlyArray<"let" | "var" | undefined> | undefined,
        ): {
            statements: ShaderStatement[];
            served: number[];
            /** The first evaluations a later body under the same condition reads. */
            guarded: Set<number>;
            /** The sampling helper calls the function states that can be inlined. */
            calls: number;
            /** Those whose samples serve or read a binding. */
            merged: Set<number>;
        } => {
            const served: number[] = [];
            const guarded = new Set<number>();
            const merged = new Set<number>();
            let calls = 0;
            let inlined = 0;
            /** The call whose body is being inlined. */
            let current: number | undefined;
            /** `pending` takes a new binding; absent where the expression may not be evaluated. */
            const rewriteExpression = (
                expression: ShaderExpression,
                available: TextureSampleScope,
                pending: ShaderStatement[] | undefined,
            ): ShaderExpression => {
                const value =
                    pending && inlineCall(expression, available, pending);
                if (value) return value;
                const sample = sampleKeys(expression, available);
                const known = sample
                    ?.map(({ key }) => available.samples.get(key))
                    .find((reuse) => reuse !== undefined);
                if (known) {
                    served[known.site] = (served[known.site] ?? 0) + 1;
                    if (known.guarded) guarded.add(known.site);
                    for (const call of [known.call, current])
                        if (call !== undefined) merged.add(call);
                    return known.name === undefined
                        ? expression
                        : { kind: "path", parts: [known.name] };
                }
                // Inside a first evaluation, earlier bindings still serve.
                const inner = rewriteOperands(
                    expression,
                    available,
                    sample ? undefined : pending,
                );
                if (!sample || !pending) return inner;
                const site = served.length;
                served.push(0);
                const binding = bound?.[site];
                const name = binding ? `${prefix}${bindings++}` : undefined;
                const type = sampleType(expression);
                for (const { key, roots, stated } of sample)
                    available.samples.set(key, {
                        roots,
                        stated,
                        site,
                        name,
                        call: current,
                        type,
                        guarded: false,
                    });
                if (name === undefined) return inner;
                const read: ShaderExpression = { kind: "path", parts: [name] };
                // The `if` whose body this is declares the `var`.
                pending.push(
                    binding === "var"
                        ? { kind: "assign", target: read, value: inner }
                        : { kind: "let", name, value: inner },
                );
                return read;
            };
            /** The value of a sampling helper's call, its body bound in `pending`; nothing where the call stays. */
            const inlineCall = (
                expression: ShaderExpression,
                available: TextureSampleScope,
                pending: ShaderStatement[],
            ): ShaderExpression | undefined => {
                const helper =
                    expression.kind === "call"
                        ? pure.get(expression.name)
                        : undefined;
                if (
                    expression.kind !== "call" ||
                    !helper?.samples ||
                    expression.arguments.length !==
                        helper.fn.parameters.length ||
                    [...helper.free].some((name) => locals.has(name)) ||
                    // The body is evaluated in front of the statement.
                    !stableRoots(expression.arguments)
                )
                    return undefined;
                // A call of an inlined body goes with the call that body is of.
                const call = current ?? calls++;
                if (current === undefined && inline && !inline.has(call))
                    return undefined;
                const bind = (
                    type: string | undefined,
                    stated: ShaderExpression,
                ): string => {
                    const name = `${inlinePrefix}${inlined++}`;
                    const alias = letAlias(available, type, stated);
                    const bound = rewriteExpression(stated, available, pending);
                    pending.push({
                        kind: "let",
                        name,
                        ...(type === undefined ? {} : { type }),
                        value: bound,
                    });
                    if (alias) available.aliases.set(name, alias);
                    return name;
                };
                const names = new Map<string, string>();
                const renamed = (stated: ShaderExpression): ShaderExpression =>
                    mapShaderExpression(stated, (node) => {
                        const name =
                            node.kind === "path" && node.parts[0] !== undefined
                                ? names.get(node.parts[0])
                                : undefined;
                        return node.kind === "path" && name !== undefined
                            ? {
                                  kind: "path",
                                  parts: [name, ...node.parts.slice(1)],
                              }
                            : node;
                    });
                // The arguments are the caller's own text: none reads a parameter.
                const parameters = expression.arguments.map((argument, index) =>
                    bind(helper.fn.parameters[index]?.type, argument),
                );
                helper.fn.parameters.forEach(({ name }, index) => {
                    const parameter = parameters[index];
                    if (parameter !== undefined) names.set(name, parameter);
                });
                const outer = current;
                current = call;
                for (const local of helper.locals) {
                    const name = bind(local.type, renamed(local.value));
                    names.set(local.name, name);
                }
                const result = bind(
                    helper.fn.returnType,
                    renamed(helper.result),
                );
                current = outer;
                return { kind: "path", parts: [result] };
            };
            const rewriteOperands = (
                expression: ShaderExpression,
                available: TextureSampleScope,
                pending: ShaderStatement[] | undefined,
            ): ShaderExpression => {
                const rewrite = (
                    operand: ShaderExpression,
                    always = true,
                ): ShaderExpression =>
                    rewriteExpression(
                        operand,
                        available,
                        always ? pending : undefined,
                    );
                switch (expression.kind) {
                    case "binary": {
                        const left = rewrite(expression.left);
                        // A short-circuit operator may skip its right operand.
                        const right = rewrite(
                            expression.right,
                            expression.operator !== "&&" &&
                                expression.operator !== "||",
                        );
                        return { ...expression, left, right };
                    }
                    case "unary":
                        return {
                            ...expression,
                            operand: rewrite(expression.operand),
                        };
                    case "call":
                    case "construct":
                        return {
                            ...expression,
                            arguments: expression.arguments.map((argument) =>
                                rewrite(argument),
                            ),
                        };
                    case "index": {
                        const base = rewrite(expression.expression);
                        return {
                            ...expression,
                            expression: base,
                            index: rewrite(expression.index),
                        };
                    }
                    case "member":
                        return {
                            ...expression,
                            expression: rewrite(expression.expression),
                        };
                    case "number":
                    case "path":
                        return expression;
                }
            };
            const forget = (
                available: TextureSampleScope,
                statement: ShaderStatement,
            ): void => {
                const names = changedNames([statement]);
                const changed = (roots: ReadonlySet<string>): boolean =>
                    [...roots].some((root) => names.has(root));
                for (const [key, reuse] of available.samples) {
                    if (changed(reuse.roots)) available.samples.delete(key);
                }
                for (const [name, alias] of available.aliases) {
                    if (names.has(name) || changed(alias.roots))
                        available.aliases.delete(name);
                }
                for (const [key, guard] of available.guarded) {
                    if (changed(guard.roots)) {
                        available.guarded.delete(key);
                        continue;
                    }
                    for (const [sample, reuse] of guard.samples) {
                        if (changed(reuse.roots)) guard.samples.delete(sample);
                    }
                }
            };
            const rewriteList = (
                statements: readonly ShaderStatement[],
                inherited: TextureSampleScope,
                /** Takes the samples every run of the list evaluates that mean the same outside it. */
                exported?: Map<string, TextureSampleReuse>,
            ): ShaderStatement[] => {
                const available: TextureSampleScope = {
                    samples: new Map(inherited.samples),
                    aliases: new Map(inherited.aliases),
                    guarded: new Map(
                        [...inherited.guarded].map(([key, guard]) => [
                            key,
                            { ...guard, samples: new Map(guard.samples) },
                        ]),
                    ),
                };
                const result: ShaderStatement[] = [];
                const first = served.length;
                /** The first evaluations from this one on follow a statement that can leave the list. */
                let left: number | undefined;
                for (const statement of statements) {
                    const pending: ShaderStatement[] = [];
                    // The value reads the names as they are before the declaration.
                    const alias =
                        statement.kind === "let"
                            ? letAlias(
                                  available,
                                  statement.type,
                                  statement.value,
                              )
                            : undefined;
                    const rewritten = rewriteStatement(
                        statement,
                        available,
                        pending,
                    );
                    result.push(...pending, rewritten);
                    forget(available, statement);
                    if (
                        statement.kind === "let" &&
                        alias &&
                        !alias.roots.has(statement.name)
                    )
                        available.aliases.set(statement.name, alias);
                    if (
                        exported &&
                        left === undefined &&
                        statementsCanLeave([statement])
                    )
                        left = served.length;
                }
                if (!exported) return result;
                // The bindings in front of the statements are declared here too.
                const declared = declaredLocalNames(result);
                for (const [key, reuse] of available.samples) {
                    // An evaluation of a nested body is not in this map.
                    if (
                        reuse.site < first ||
                        reuse.site >= (left ?? served.length) ||
                        reuse.type === undefined ||
                        [...reuse.stated].some((name) => declared.has(name))
                    )
                        continue;
                    exported.set(key, {
                        ...reuse,
                        // Those the list declares are aliases the key
                        // replaced, whose own roots are among the others.
                        roots: new Set(
                            [...reuse.roots].filter(
                                (root) => !declared.has(root),
                            ),
                        ),
                        guarded: true,
                    });
                }
                return result;
            };
            const rewriteStatement = (
                statement: ShaderStatement,
                available: TextureSampleScope,
                pending: ShaderStatement[] | undefined,
            ): ShaderStatement => {
                const rewrite = (
                    expression: ShaderExpression,
                ): ShaderExpression =>
                    rewriteExpression(expression, available, pending);
                switch (statement.kind) {
                    case "let":
                        return {
                            ...statement,
                            value: rewrite(statement.value),
                        };
                    case "var":
                        return statement.value
                            ? { ...statement, value: rewrite(statement.value) }
                            : statement;
                    case "assign": {
                        const target = rewrite(statement.target);
                        return {
                            ...statement,
                            target,
                            value: rewrite(statement.value),
                        };
                    }
                    case "increment":
                        return {
                            ...statement,
                            target: rewrite(statement.target),
                        };
                    case "expression":
                        return {
                            ...statement,
                            value: rewrite(statement.value),
                        };
                    case "return":
                        return statement.value
                            ? { ...statement, value: rewrite(statement.value) }
                            : statement;
                    case "if": {
                        const guards = pending
                            ? guardKeys(statement.condition, available)
                            : [];
                        const condition = rewrite(statement.condition);
                        // What the earlier bodies under this condition
                        // evaluated, behind what a statement in front holds.
                        const earlier = guards.flatMap(({ key }) => [
                            ...(available.guarded.get(key)?.samples ?? []),
                        ]);
                        const exported = new Map<string, TextureSampleReuse>();
                        const statements = rewriteList(
                            statement.statements,
                            earlier.length > 0
                                ? {
                                      ...available,
                                      samples: new Map([
                                          ...earlier,
                                          ...available.samples,
                                      ]),
                                  }
                                : available,
                            guards.length > 0 && !statement.alternative
                                ? exported
                                : undefined,
                        );
                        const declared = new Set<number>();
                        for (const { name, type, site } of exported.values()) {
                            if (
                                name === undefined ||
                                type === undefined ||
                                bound?.[site] !== "var" ||
                                declared.has(site)
                            )
                                continue;
                            declared.add(site);
                            pending?.push({ kind: "var", name, type });
                        }
                        // The `forget` of this statement drops what its body changed.
                        for (const { key, roots } of exported.size > 0
                            ? guards
                            : []) {
                            const guard = available.guarded.get(key) ?? {
                                roots,
                                samples: new Map<string, TextureSampleReuse>(),
                            };
                            for (const [sample, reuse] of exported) {
                                if (!guard.samples.has(sample))
                                    guard.samples.set(sample, reuse);
                            }
                            available.guarded.set(key, guard);
                        }
                        return {
                            ...statement,
                            condition,
                            statements,
                            ...(statement.alternative
                                ? {
                                      alternative: rewriteList(
                                          statement.alternative,
                                          available,
                                      ),
                                  }
                                : {}),
                        };
                    }
                    case "switch": {
                        const selector = rewrite(statement.selector);
                        return {
                            ...statement,
                            selector,
                            clauses: statement.clauses.map((clause) => ({
                                ...clause,
                                statements: rewriteList(
                                    clause.statements,
                                    available,
                                ),
                            })),
                        };
                    }
                    case "block":
                        return {
                            ...statement,
                            statements: rewriteList(
                                statement.statements,
                                available,
                            ),
                        };
                    case "for": {
                        // An iteration runs after everything the loop changes.
                        forget(available, statement);
                        const initializer = statement.initializer
                            ? rewriteStatement(
                                  statement.initializer,
                                  available,
                                  undefined,
                              )
                            : undefined;
                        const condition = statement.condition
                            ? rewriteExpression(
                                  statement.condition,
                                  available,
                                  undefined,
                              )
                            : undefined;
                        const update = statement.update
                            ? rewriteStatement(
                                  statement.update,
                                  available,
                                  undefined,
                              )
                            : undefined;
                        return {
                            ...statement,
                            ...(initializer ? { initializer } : {}),
                            ...(condition ? { condition } : {}),
                            ...(update ? { update } : {}),
                            statements: rewriteList(
                                statement.statements,
                                available,
                            ),
                        };
                    }
                    case "while":
                        forget(available, statement);
                        return {
                            ...statement,
                            condition: rewriteExpression(
                                statement.condition,
                                available,
                                undefined,
                            ),
                            statements: rewriteList(
                                statement.statements,
                                available,
                            ),
                        };
                    case "loop":
                        forget(available, statement);
                        return {
                            ...statement,
                            statements: rewriteList(
                                statement.statements,
                                available,
                            ),
                            // A `continue` may skip a binding of the body.
                            ...(statement.continuing
                                ? {
                                      continuing: rewriteList(
                                          statement.continuing,
                                          available,
                                      ),
                                  }
                                : {}),
                            ...(statement.breakIf
                                ? {
                                      breakIf: rewriteExpression(
                                          statement.breakIf,
                                          available,
                                          undefined,
                                      ),
                                  }
                                : {}),
                        };
                    // A const-expression reads no texture.
                    case "const":
                    case "assert":
                    case "discard":
                    case "break":
                    case "continue":
                        return statement;
                }
            };
            const statements = rewriteList(fn.statements, {
                samples: new Map(),
                aliases: new Map(),
                guarded: new Map(),
            });
            return { statements, served, guarded, calls, merged };
        };

        // Only the calls whose samples serve or read a binding are inlined.
        const all = walk(undefined, undefined);
        const inline = all.merged;
        const counted =
            inline.size === all.calls ? all : walk(inline, undefined);
        const bound = counted.served.map((count, site) =>
            count === 0 ? undefined : counted.guarded.has(site) ? "var" : "let",
        );
        return bound.some((binding) => binding !== undefined)
            ? { ...fn, statements: walk(inline, bound).statements }
            : fn;
    };

    return {
        ...module,
        ...(module.functions
            ? { functions: module.functions.map(rewriteFunction) }
            : {}),
        entryPoint: rewriteFunction(module.entryPoint),
    };
}

/** The builtins whose value takes screen-space derivatives from the neighbouring invocations. */
const implicitDerivativeBuiltins: ReadonlySet<string> = new Set([
    "textureSample",
    "textureSampleBias",
    "textureSampleCompare",
    "dpdx",
    "dpdxCoarse",
    "dpdxFine",
    "dpdy",
    "dpdyCoarse",
    "dpdyFine",
    "fwidth",
    "fwidthCoarse",
    "fwidthFine",
]);

/** The helpers `direct` holds for, and the helpers that call one of those. */
function helpersReaching(
    helpers: readonly ShaderFunction[],
    direct: (fn: ShaderFunction) => boolean,
): Set<string> {
    const names = new Set(helpers.map(({ name }) => name));
    const callees = new Map(
        helpers.map((fn) => {
            const called = new Set<string>();
            collectDirectHelperCallsInStatements(fn.statements, names, called);
            return [fn.name, called] as const;
        }),
    );
    const reaching = new Set(helpers.filter(direct).map(({ name }) => name));
    for (let grown = true; grown;) {
        grown = false;
        for (const [name, called] of callees) {
            if (
                reaching.has(name) ||
                ![...called].some((callee) => reaching.has(callee))
            )
                continue;
            reaching.add(name);
            grown = true;
        }
    }
    return reaching;
}

/**
 * What a condition a function states holds in every invocation: a `true` or
 * `false` literal, a comparison of two number literals that `f32` and
 * `f64` agree on, a module constant of one of these that no name of the
 * function hides, a call of a helper whose `return` statements all state
 * one such value, and `!`, `&&` and `||` of them. Nothing for any other
 * condition.
 */
function constantConditions(
    module: ShaderModule,
): (
    fn: ShaderFunction,
) => (condition: ShaderExpression) => boolean | undefined {
    const constants = new Map(
        (module.constants ?? []).map(({ name, value }) => [name, value]),
    );
    const helpers = new Map(
        (module.functions ?? []).map((fn) => [fn.name, fn]),
    );
    const hidden = new Map<ShaderFunction, ReadonlySet<string>>();
    const hiddenBy = (fn: ShaderFunction): ReadonlySet<string> => {
        let names = hidden.get(fn);
        if (!names) {
            names = new Set([
                ...fn.parameters.map(({ name }) => name),
                ...declaredLocalNames(fn.statements),
            ]);
            hidden.set(fn, names);
        }
        return names;
    };
    // Absent while a helper is analysed, which leaves a recursive call unknown.
    const results = new Map<string, boolean | undefined>();
    const result = (name: string): boolean | undefined => {
        if (results.has(name)) return results.get(name);
        const fn = helpers.get(name);
        if (fn?.returnType !== "bool") return undefined;
        results.set(name, undefined);
        const values = new Set<boolean | undefined>();
        forEachShaderStatement(fn.statements, (statement) => {
            if (statement.kind === "return")
                values.add(
                    statement.value && fold(statement.value, hiddenBy(fn)),
                );
        });
        const [value] = values;
        const constant = values.size === 1 ? value : undefined;
        results.set(name, constant);
        return constant;
    };
    const number = (expression: ShaderExpression): number | undefined => {
        if (expression.kind === "number")
            return parseWgslNumericLiteral(expression.value);
        const operand =
            expression.kind === "unary" && expression.operator === "-"
                ? number(expression.operand)
                : undefined;
        return operand === undefined ? undefined : -operand;
    };
    const fold = (
        expression: ShaderExpression,
        names: ReadonlySet<string>,
    ): boolean | undefined => {
        switch (expression.kind) {
            case "path": {
                const [name, ...members] = expression.parts;
                if (name === undefined || members.length > 0) return undefined;
                if (name === "true" || name === "false") return name === "true";
                const value = names.has(name) ? undefined : constants.get(name);
                // A module constant reads module names alone.
                return value && fold(value, new Set());
            }
            case "unary": {
                const operand =
                    expression.operator === "!"
                        ? fold(expression.operand, names)
                        : undefined;
                return operand === undefined ? undefined : !operand;
            }
            case "binary": {
                if (
                    expression.operator === "&&" ||
                    expression.operator === "||"
                ) {
                    // The value that decides the result alone.
                    const deciding = expression.operator === "||";
                    const left = fold(expression.left, names);
                    const right = fold(expression.right, names);
                    if (left === deciding || right === deciding)
                        return deciding;
                    return left === undefined || right === undefined
                        ? undefined
                        : !deciding;
                }
                const op = binaryToGuardOp(expression.operator);
                const left = number(expression.left);
                const right = number(expression.right);
                if (
                    op === undefined ||
                    left === undefined ||
                    right === undefined
                )
                    return undefined;
                const holds = evalNumericComparison(left, op, right);
                return holds ===
                    evalNumericComparison(
                        Math.fround(left),
                        op,
                        Math.fround(right),
                    )
                    ? holds
                    : undefined;
            }
            case "call":
                return names.has(expression.name)
                    ? undefined
                    : result(expression.name);
            default:
                return undefined;
        }
    };
    return (fn) => {
        const names = hiddenBy(fn);
        return (condition) => fold(condition, names);
    };
}

/** What an invocation still evaluates after a point of a function. */
interface EvaluatedAfter {
    /** An implicit derivative, which reads what the neighbouring invocations evaluate. */
    readonly blocked: boolean;
    /** The coordinates, as emitted, of the `textureSample` calls an explicit gradient can replace. */
    readonly coordinates: ReadonlySet<string>;
}

const NOTHING_AFTER: EvaluatedAfter = {
    blocked: false,
    coordinates: new Set(),
};

function evaluatedAfterEither(
    a: EvaluatedAfter,
    b: EvaluatedAfter,
): EvaluatedAfter {
    if (a === NOTHING_AFTER) return b;
    if (b === NOTHING_AFTER) return a;
    return {
        blocked: a.blocked || b.blocked,
        coordinates: new Set([...a.coordinates, ...b.coordinates]),
    };
}

/** How one function returns after a `discard`. */
interface ReturnAfterDiscard {
    /** The `return` that follows a `discard`. */
    readonly exit: ShaderStatement;
    /** What a `return` without a value becomes; absent where it stays. */
    readonly bare?: ShaderStatement;
    /** Whether an explicit gradient can replace a `textureSample` of the function. */
    readonly gradients: boolean;
    /** The helpers whose call tells whether they discarded. */
    readonly telling: ReadonlySet<string>;
}

/**
 * Returns from a fragment entry point right after its `discard`.
 *
 * A `discard` only demotes the invocation: it goes on to the end of the entry
 * point, because the implicit derivatives of its neighbours read what it
 * evaluates. Where it evaluates no implicit derivative after the `discard`,
 * nothing reads the rest, and a `return` of the zero value ends it.
 *
 * A `return` under a condition leaves the control flow after it non-uniform,
 * where an implicit derivative is refused. So a `discard` keeps the rest of
 * the entry point when an implicit derivative follows it, in the entry point
 * or in a helper it calls. One kind is replaced instead: a `textureSample` of
 * the entry point, of a texture `textureSampleGrad` takes with the same
 * arguments, whose coordinates are a value of names that mean the same from
 * the first statement that can discard on. Those coordinates and their `dpdx`
 * and `dpdy` are bound in front of that statement, which the control flow
 * reaches as uniformly as it reaches the call, and the call takes them as its
 * gradient.
 *
 * A helper that returns nothing, discards, and that only statements of the
 * entry point call returns whether it discarded, when each of these
 * statements can return on it.
 *
 * A `discard` in a body whose condition never holds (`constantConditions`)
 * is none of these: no invocation runs it, so it is not the first statement
 * that can discard, no `return` follows it, and a helper that only states
 * such ones does not discard.
 */
function returnAfterDiscards(
    module: ShaderModule,
    /** The view dimension of each texture `textureSampleGrad` samples as `textureSample` does. */
    gradientTextures: ReadonlyMap<string, "2d" | "2d-array">,
    /** Module-scope names the prelude declares that a stage can write. */
    storageNames: readonly string[],
    /** Text declared outside the module, where a binding's name must not appear. */
    reservedText: readonly string[],
): ShaderModule {
    const entry = module.entryPoint;
    const helpers = module.functions ?? [];
    const helperNames = new Set(helpers.map(({ name }) => name));
    const callsOneOf =
        (names: ReadonlySet<string>) =>
        (node: ShaderExpression): boolean =>
            node.kind === "call" && names.has(node.name);
    const constants = constantConditions(module);
    /** Whether an invocation of the function can run a `discard` it states. */
    const discards = (fn: ShaderFunction): boolean =>
        statementsHaveDiscard(fn.statements, constants(fn));
    const discarding = helpersReaching(helpers, discards);
    // Every statement in front of this one runs before any `discard`.
    const first = entry.statements.findIndex(
        (statement) =>
            statementsHaveDiscard([statement], constants(entry)) ||
            statementSome(statement, callsOneOf(discarding)),
    );
    if (first < 0) return module;
    const derivative = helpersReaching(helpers, (fn) =>
        fn.statements.some((statement) =>
            statementSome(statement, callsOneOf(implicitDerivativeBuiltins)),
        ),
    );

    const declarations = new Map<string, number>();
    forEachShaderStatement(entry.statements, (statement) => {
        if (
            statement.kind === "let" ||
            statement.kind === "const" ||
            statement.kind === "var"
        )
            declarations.set(
                statement.name,
                (declarations.get(statement.name) ?? 0) + 1,
            );
    });
    const parameters = new Set(entry.parameters.map(({ name }) => name));
    const early = new Set(
        entry.statements
            .slice(0, first)
            .flatMap((statement) =>
                statement.kind === "let" ? [statement.name] : [],
            ),
    );
    const shared = sharedMutableNames(module, storageNames);
    /** Whether the name means one value from the first statement that can discard on. */
    const fixed = (name: string): boolean => {
        const declared = declarations.get(name);
        return declared === undefined
            ? !shared.has(name)
            : declared === 1 && early.has(name);
    };
    /** The coordinates of a `textureSample` an explicit gradient can replace; nothing for any other expression. */
    const gradientCoordinates = (
        node: ShaderExpression,
    ): ShaderExpression | undefined => {
        if (node.kind !== "call" || node.name !== "textureSample")
            return undefined;
        const [texture, , coordinates] = node.arguments;
        const name =
            texture?.kind === "path" && texture.parts.length === 1
                ? texture.parts[0]
                : undefined;
        const dimension =
            name === undefined || declarations.has(name) || parameters.has(name)
                ? undefined
                : gradientTextures.get(name);
        if (
            coordinates === undefined ||
            dimension === undefined ||
            // Neither form takes an offset here; the array one takes its layer.
            node.arguments.length !== (dimension === "2d" ? 3 : 4) ||
            expressionHasSideEffect(coordinates) ||
            expressionSome(
                coordinates,
                (part) =>
                    (part.kind === "path" &&
                        (part.parts[0] === undefined ||
                            !fixed(part.parts[0]))) ||
                    (part.kind === "call" &&
                        (helperNames.has(part.name) ||
                            part.name === entry.name ||
                            implicitDerivativeBuiltins.has(part.name))) ||
                    (part.kind === "unary" &&
                        (part.operator === "&" || part.operator === "*")),
            )
        )
            return undefined;
        return coordinates;
    };
    /** What evaluating the expressions adds to what follows them. */
    const evaluated = (
        expressions: readonly ShaderExpression[],
        gradients: boolean,
    ): EvaluatedAfter => {
        const coordinates = new Set<string>();
        const blocked = expressions.some((expression) =>
            expressionSome(expression, (node) => {
                if (node.kind !== "call") return false;
                const replaced = gradients
                    ? gradientCoordinates(node)
                    : undefined;
                if (replaced) {
                    coordinates.add(emitExpression(replaced));
                    return false;
                }
                return (
                    implicitDerivativeBuiltins.has(node.name) ||
                    derivative.has(node.name)
                );
            }),
        );
        return blocked || coordinates.size > 0
            ? { blocked, coordinates }
            : NOTHING_AFTER;
    };

    /**
     * One walk of a function's body, last statement first, so that each
     * statement knows what follows it.
     */
    const walk = (
        fn: ShaderFunction,
        how: ReturnAfterDiscard,
    ): {
        statements: ShaderStatement[];
        /** The `return` statements the walk added. */
        exits: number;
        /** The coordinates that follow one of them. */
        coordinates: Set<string>;
        /** Per telling helper, the statements that return on its call. */
        told: Map<string, number>;
    } => {
        const coordinates = new Set<string>();
        const told = new Map<string, number>();
        let exits = 0;
        const exitBefore = (after: EvaluatedAfter): void => {
            exits += 1;
            for (const key of after.coordinates) coordinates.add(key);
        };
        const constant = constants(fn);
        const own = (statement: ShaderStatement): EvaluatedAfter =>
            evaluated(statementExpressions(statement), how.gradients);
        /** What the statements state, nested bodies included, wherever control goes among them. */
        const everything = (
            statements: readonly ShaderStatement[],
        ): EvaluatedAfter => {
            const stated: ShaderExpression[] = [];
            forEachShaderStatement(statements, (nested) => {
                stated.push(...statementExpressions(nested));
            });
            return evaluated(stated, how.gradients);
        };
        const walkList = (
            statements: readonly ShaderStatement[],
            after: EvaluatedAfter,
        ): { statements: ShaderStatement[]; before: EvaluatedAfter } => {
            let before = after;
            let result: ShaderStatement[] = [];
            for (const statement of [...statements].reverse()) {
                if (statement.kind === "discard" && !before.blocked) {
                    exitBefore(before);
                    // The `return` ends the list: nothing after it runs.
                    result = [statement, how.exit];
                    before = NOTHING_AFTER;
                    continue;
                }
                const walked = walkStatement(statement, before);
                result.unshift(walked.statement);
                before = walked.before;
            }
            return { statements: result, before };
        };
        const walkStatement = (
            statement: ShaderStatement,
            after: EvaluatedAfter,
        ): { statement: ShaderStatement; before: EvaluatedAfter } => {
            switch (statement.kind) {
                case "if": {
                    const holds = constant(statement.condition);
                    // A body that never runs stays as it is. A compiler that
                    // does not fold the condition still checks what it states
                    // against the `return` statements in front of it.
                    const arm = (
                        statements: ShaderStatement[],
                        runs: boolean,
                    ): ReturnType<typeof walkList> =>
                        runs
                            ? walkList(statements, after)
                            : {
                                  statements,
                                  before: evaluatedAfterEither(
                                      everything(statements),
                                      after,
                                  ),
                              };
                    const then = arm(statement.statements, holds !== false);
                    const otherwise = statement.alternative
                        ? arm(statement.alternative, holds !== true)
                        : undefined;
                    return {
                        statement: {
                            ...statement,
                            statements: then.statements,
                            ...(otherwise
                                ? { alternative: otherwise.statements }
                                : {}),
                        },
                        before: evaluatedAfterEither(
                            own(statement),
                            evaluatedAfterEither(
                                then.before,
                                otherwise?.before ?? after,
                            ),
                        ),
                    };
                }
                case "block": {
                    const inner = walkList(statement.statements, after);
                    return {
                        statement: {
                            ...statement,
                            statements: inner.statements,
                        },
                        before: inner.before,
                    };
                }
                case "switch": {
                    const clauses = statement.clauses.map((clause) =>
                        walkList(clause.statements, after),
                    );
                    return {
                        statement: {
                            ...statement,
                            clauses: statement.clauses.map((clause, index) => ({
                                ...clause,
                                statements:
                                    clauses[index]?.statements ??
                                    clause.statements,
                            })),
                        },
                        before: clauses.reduce(
                            (before, clause) =>
                                evaluatedAfterEither(before, clause.before),
                            evaluatedAfterEither(own(statement), after),
                        ),
                    };
                }
                case "for":
                case "while":
                case "loop": {
                    // Another iteration can follow any statement of the loop.
                    const inside = evaluatedAfterEither(
                        everything([statement]),
                        after,
                    );
                    const statements = walkList(
                        statement.statements,
                        inside,
                    ).statements;
                    return {
                        statement:
                            statement.kind === "loop" && statement.continuing
                                ? {
                                      ...statement,
                                      statements,
                                      continuing: walkList(
                                          statement.continuing,
                                          inside,
                                      ).statements,
                                  }
                                : { ...statement, statements },
                        before: inside,
                    };
                }
                case "return":
                    // Nothing follows a `return`.
                    return {
                        statement:
                            statement.value === undefined && how.bare
                                ? how.bare
                                : statement,
                        before: own(statement),
                    };
                case "expression": {
                    const before = evaluatedAfterEither(own(statement), after);
                    const name =
                        statement.value.kind === "call" &&
                        how.telling.has(statement.value.name)
                            ? statement.value.name
                            : undefined;
                    if (name === undefined || after.blocked)
                        return { statement, before };
                    exitBefore(after);
                    told.set(name, (told.get(name) ?? 0) + 1);
                    return {
                        statement: {
                            kind: "if",
                            condition: statement.value,
                            statements: [how.exit],
                        },
                        before,
                    };
                }
                default:
                    return {
                        statement,
                        before: evaluatedAfterEither(own(statement), after),
                    };
            }
        };
        const statements = walkList(fn.statements, NOTHING_AFTER).statements;
        return { statements, exits, coordinates, told };
    };

    const boolean = (value: boolean): ShaderStatement => ({
        kind: "return",
        value: { kind: "path", parts: [String(value)] },
    });
    /** The helpers that can tell their caller they discarded, as they then read. */
    const telling = new Map<string, ShaderFunction>();
    for (const fn of helpers) {
        if (
            fn.returnType !== undefined ||
            !discards(fn) ||
            helpers.some((caller) =>
                caller.statements.some((statement) =>
                    statementSome(statement, callsOneOf(new Set([fn.name]))),
                ),
            )
        )
            continue;
        const walked = walk(fn, {
            exit: boolean(true),
            bare: boolean(false),
            gradients: false,
            telling: new Set(),
        });
        if (walked.exits === 0) continue;
        telling.set(fn.name, {
            ...fn,
            returnType: "bool",
            statements: alwaysReturns(walked.statements)
                ? walked.statements
                : [...walked.statements, boolean(false)],
        });
    }
    /** The calls of each telling helper the entry point states. */
    const stated = new Map<string, number>();
    for (const statement of entry.statements) {
        statementSome(statement, (node) => {
            if (node.kind === "call" && telling.has(node.name))
                stated.set(node.name, (stated.get(node.name) ?? 0) + 1);
            return false;
        });
    }

    const exit: ShaderStatement =
        entry.returnType === undefined
            ? { kind: "return" }
            : {
                  kind: "return",
                  // The zero value: nothing reads what a discarded invocation returns.
                  value: {
                      kind: "call",
                      name: entry.returnType,
                      arguments: [],
                  },
              };
    const walkEntry = (names: ReadonlySet<string>): ReturnType<typeof walk> =>
        walk(entry, { exit, gradients: true, telling: names });
    let walked = walkEntry(new Set(telling.keys()));
    // A helper that returns after its `discard` skips what it did next, so
    // every statement that calls it returns on it, or it stays as it is.
    const complete = [...walked.told.keys()].filter(
        (name) => walked.told.get(name) === stated.get(name),
    );
    if (complete.length < walked.told.size)
        walked = walkEntry(new Set(complete));
    if (walked.exits === 0) return module;

    const prefix = freshNamePrefix(
        declaredModuleNames(module, reservedText),
        "_bbl_grad_",
    );
    const bindings = new Map<string, string>();
    const hoisted: ShaderStatement[] = [];
    const named = (name: string): ShaderExpression => ({
        kind: "path",
        parts: [name],
    });
    const rest = mapShaderStatements(walked.statements.slice(first), (node) => {
        const coordinates = gradientCoordinates(node);
        const key = coordinates && emitExpression(coordinates);
        if (
            node.kind !== "call" ||
            coordinates === undefined ||
            key === undefined ||
            !walked.coordinates.has(key)
        )
            return node;
        const bound = bindings.get(key);
        const name = bound ?? `${prefix}${bindings.size}`;
        if (bound === undefined) {
            bindings.set(key, name);
            hoisted.push(
                // Stated, so that abstract numbers do not make it integer.
                { kind: "let", name, type: "vec2<f32>", value: coordinates },
                ...["x", "y"].map((axis): ShaderStatement => ({
                    kind: "let",
                    name: `${name}${axis}`,
                    value: {
                        kind: "call",
                        name: `dpd${axis}`,
                        arguments: [named(name)],
                    },
                })),
            );
        }
        return {
            ...node,
            name: "textureSampleGrad",
            arguments: [
                ...node.arguments.slice(0, 2),
                named(name),
                ...node.arguments.slice(3),
                named(`${name}x`),
                named(`${name}y`),
            ],
        };
    });
    return {
        ...module,
        ...(module.functions
            ? {
                  functions: module.functions.map((fn) =>
                      walked.told.has(fn.name)
                          ? (telling.get(fn.name) ?? fn)
                          : fn,
                  ),
              }
            : {}),
        entryPoint: {
            ...entry,
            statements: [
                ...walked.statements.slice(0, first),
                ...hoisted,
                ...rest,
            ],
        },
    };
}

/** One stage of a program as the native backends compile it: its module and the prelude that addresses it. */
function nativeStage(
    program: ShaderIrProgram,
    stage: ShaderStage,
    defineText: string,
): { module: ShaderModule; prelude: ShaderWgslPreludeSpec } {
    const block = program.reflection.uniformBlocks.find(
        (candidate) => candidate.stage === stage,
    );
    const interstageFragment =
        noDiscardSourceFragments.get(program.fragment) ?? program.fragment;
    const interstage = planInterstage(program.vertex, interstageFragment);
    const stageModule =
        stage === "vertex"
            ? pruneUnusedVertexOutputs(
                  program.vertex,
                  interstageFragment,
                  interstage,
              )
            : fragmentWithoutInterstageInputs(program.fragment, interstage);
    if (!stageModule)
        throw new Error(
            `Shader '${program.name}' fragment cannot take the interstage inputs its vertex stage emits.`,
        );
    const storageNames = program.reflection.storageBuffers.map(
        ({ name }) => name,
    );
    const reservedText = [
        defineText,
        ...program.reflection.samplerDeclarations.map(({ name }) => name),
        ...storageNames,
    ];
    const reused = reuseTextureSamples(
        specializeExternalTextureLoads(
            specializeMixedUniformRoot(stageModule, block),
            program,
        ),
        new Map(
            program.reflection.samplerDeclarations.map((declaration) => [
                declaration.name,
                declaration.comparison || declaration.sampleType === "depth"
                    ? "f32"
                    : "vec4<f32>",
            ]),
        ),
        storageNames,
        reservedText,
    );
    const module =
        stage === "fragment"
            ? returnAfterDiscards(
                  reused,
                  new Map(
                      program.reflection.samplerDeclarations
                          .filter(
                              (declaration) =>
                                  declaration.sampleType === "float" &&
                                  !declaration.comparison &&
                                  !declaration.external,
                          )
                          .map(({ name, viewDimension }) => [
                              name,
                              viewDimension,
                          ]),
                  ),
                  storageNames,
                  reservedText,
              )
            : reused;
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
    return { module, prelude: preludeSpec };
}

const nativeWgslHeader =
    "// Native-specialized WGSL generated from the bblitec typed shader IR.";

function emitNativeModule(
    prelude: ShaderWgslPreludeSpec,
    module: ShaderModule,
    stage: ShaderStage,
): string {
    // Struct members and direct entry parameters both carry authored stage IO.
    const entry: ShaderEntryPoint = {
        ...module.entryPoint,
        stage,
    };
    return [
        nativeWgslHeader,
        ...emitShaderWgslPrelude(prelude),
        ...module.structs.map((structure) => `${emitStruct(structure)};`),
        "",
        ...emitHelpers(module),
        emitEntryPoint(entry),
        "",
    ].join("\n");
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
    const { module, prelude } = nativeStage(program, stage, defineText);
    return emitNativeModule(prelude, module, stage);
}

/**
 * Where the instance stage's own resources sit in the compute module, in the
 * bind group the cull module leaves free. A compute stage's compiled slots
 * carry no names, so each binding states what it is by its number: the
 * program's vertex uniform block, the payload records, then the program's
 * declared samplers and storage buffers in declaration order.
 */
export interface InstanceStageBindings {
    group: number;
    uniformBlock: number;
    records: number;
    /** The texture of declared sampler `n` is at `firstSampler + 2n`, its sampler one after. */
    firstSampler: number;
    /** Declared storage buffer `m` is at `firstStorage + m`. */
    firstStorage: number;
}

/** What SDL_GPU binds to one compute stage, by resource class. */
const computeStageLimits = {
    samplers: 16,
    readOnlyBuffers: 8,
    writableBuffers: 8,
    uniformBuffers: 4,
} as const;

/** A program's instanced vertex stage, split for the instance cull pass. */
export interface NativeInstanceStage {
    /** The staged vertex stage: the program's, reading the payload records. */
    vertex: string;
    /** The cull module, its entry extended to run the instance stage. */
    compute: string;
    computeEntryPoint: string;
    /** Whether the cull entry copies the instances' colour records. */
    colors: boolean;
    /** The locations the staged vertex stage declares: the program's, then the payload's. */
    attributeLocations: number[];
    bindings: InstanceStageBindings;
    plan: InstanceStagePlan;
}

/**
 * Splits a thin-instance program's vertex stage into the instance stage a
 * cull pass runs and the staged vertex stage that reads its payload, or says
 * why the program keeps its one vertex stage. `cullSource` yields the pinned
 * cull module for instances with or without colour records.
 */
export function emitNativeInstanceStage(
    program: ShaderIrProgram,
    defineText: string,
    triangleList: boolean,
    cullSource: (colors: boolean) => string,
): NativeInstanceStage | { refusal: string } {
    const { attributes } = program.reflection;
    const lanes = shaderInstanceLanes.filter((lane) =>
        attributes.some(
            ({ name, location }) =>
                name === lane.name && location === lane.location,
        ),
    );
    if (lanes.length === 0)
        return { refusal: "the program draws no thin instances" };
    const { module, prelude } = nativeStage(program, "vertex", defineText);
    const [input] = module.entryPoint.parameters;
    if (
        input?.type !== shaderVertexInputStruct ||
        module.structs.some(({ name }) => name === shaderVertexInputStruct)
    )
        return {
            refusal: "the entry does not take the prelude's vertex input",
        };
    const globals = new Map<string, InstanceStageGlobal>();
    for (const block of prelude.uniformBlocks)
        globals.set(block.varName, {
            kind: "uniform",
            members: new Map(block.fields.map(({ name, type }) => [name, type])),
        });
    for (const declaration of prelude.samplers?.declarations ?? []) {
        globals.set(declaration.name, {
            kind: "texture",
            sampled:
                declaration.comparison || declaration.sampleType === "depth"
                    ? "f32"
                    : "vec4<f32>",
        });
        globals.set(shaderSamplerName(declaration.name), { kind: "sampler" });
    }
    for (const buffer of prelude.storageBuffers?.buffers ?? [])
        globals.set(buffer.name, { kind: "storage", type: buffer.type });
    const defines = reflectWgslModule(defineText).declarations.flatMap(
        (declaration) => (declaration.kind === "const" ? [declaration] : []),
    );
    for (const { name, type } of defines)
        globals.set(name, {
            kind: "constant",
            ...(type ? { type: type.text } : {}),
        });
    const planned = planInstanceStage({
        module: {
            ...module,
            structs: [
                {
                    name: shaderVertexInputStruct,
                    members: attributes.map(({ name, location, type }) => ({
                        name,
                        type,
                        attribute: { kind: "location", value: location },
                    })),
                },
                ...module.structs,
            ],
        },
        instanceAttributes: new Set(lanes.map(({ name }) => name)),
        globals,
        triangleList,
        attributeCount: attributes.length,
        reservedLocations: [
            ...Object.values(GPU_VERTEX_ATTRIBUTES),
            ...shaderInstanceLanes,
        ].map(({ location }) => location),
    });
    if (planned.refusal !== undefined) return planned;
    const { plan } = planned;
    const colors = lanes.some(({ record }) => record === "color");
    const cull = composeInstanceCull(
        cullSource(colors),
        plan,
        new Map(
            lanes.map(({ name, record, column }): [
                string,
                InstanceRecordSource,
            ] => [
                name,
                record === "matrix" ? { record, column } : { record },
            ]),
        ),
        colors,
    );
    if (cull.refusal !== undefined) return cull;
    const stageStructs = module.structs.filter(
        ({ name }) => name !== module.entryPoint.returnType,
    );
    const stageNames = new Set([
        ...globals.keys(),
        // The cull entry declares every buffer, the fragment stage's included.
        ...program.reflection.storageBuffers.map(({ name }) => name),
        ...prelude.uniformBlocks.map(({ structName }) => structName),
        ...stageStructs.map(({ name }) => name),
        ...(module.constants ?? []).map(({ name }) => name),
        ...plan.stageFunctions.map(({ name }) => name),
        plan.stageFunction.name,
        plan.stageInput.name,
        plan.stageResult.name,
        plan.recordsName,
        plan.entryName,
    ]);
    const shared = cull.entry.names.find((name) => stageNames.has(name));
    if (shared !== undefined)
        return {
            refusal: `the program and the cull module both declare '${shared}'`,
        };
    const reads = (kind: InstanceStageGlobal["kind"]): number =>
        plan.stageGlobals.filter((name) => globals.get(name)?.kind === kind)
            .length;
    const bound = {
        samplers: reads("texture"),
        readOnlyBuffers: cull.entry.buffers.readOnly + reads("storage"),
        writableBuffers: cull.entry.buffers.writable + 1,
        uniformBuffers: cull.entry.buffers.uniform + reads("uniform"),
    };
    for (const resource of [
        "samplers",
        "readOnlyBuffers",
        "writableBuffers",
        "uniformBuffers",
    ] as const)
        if (bound[resource] > computeStageLimits[resource])
            return {
                refusal: `the cull entry would bind ${bound[resource]} ${resource}; a compute stage binds at most ${computeStageLimits[resource]}`,
            };
    const samplers = program.reflection.samplerDeclarations;
    const bindings: InstanceStageBindings = {
        group: cull.entry.freeGroup,
        uniformBlock: 0,
        records: 1,
        firstSampler: 2,
        firstStorage: 2 + samplers.length * 2,
    };
    const vertex = emitNativeModule(
        {
            ...prelude,
            vertexAttributes: [
                ...attributes,
                ...plan.payloadMembers.map((name, record) => ({
                    name,
                    location: plan.payloadLocations[record]!,
                    type: "vec4<f32>",
                })),
            ],
        },
        {
            ...module,
            functions: plan.vertexFunctions,
            entryPoint: {
                ...module.entryPoint,
                statements: plan.vertexStatements,
            },
        },
        "vertex",
    );
    const compute = [
        nativeWgslHeader,
        cull.entry.declarations,
        ...emitShaderWgslPrelude({
            uniformBlocks: prelude.uniformBlocks.map((block) => ({
                ...block,
                group: bindings.group,
                binding: bindings.uniformBlock,
            })),
            samplers: {
                group: bindings.group,
                firstBinding: bindings.firstSampler,
                declarations: samplers,
                externalAs2d: true,
            },
            // Every declared buffer, so a binding is its declaration index.
            storageBuffers: {
                group: bindings.group,
                firstBinding: bindings.firstStorage,
                buffers: program.reflection.storageBuffers,
            },
            storageBeforeSamplers: true,
            defineText,
        }),
        `@group(${bindings.group}) @binding(${bindings.records}) var<storage, read_write> ${plan.recordsName}: array<vec4<f32>>;`,
        ...[...stageStructs, plan.stageInput, plan.stageResult].map(
            (structure) => `${emitStruct(structure)};`,
        ),
        "",
        ...emitHelpers({
            ...module,
            functions: [...plan.stageFunctions, plan.stageFunction],
        }),
        `@compute @workgroup_size(${cull.entry.workgroupSize.join(", ")})`,
        `fn ${plan.entryName}(${cull.entry.parameters}) {`,
        ...emitStatements(cull.entry.statements, "    "),
        "}",
        "",
    ].join("\n");
    return {
        vertex,
        compute,
        computeEntryPoint: plan.entryName,
        colors,
        attributeLocations: [
            ...attributes.map(({ location }) => location),
            ...plan.payloadLocations,
        ],
        bindings,
        plan,
    };
}
