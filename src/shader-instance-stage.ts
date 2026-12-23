/**
 * The instance-invariant stage of an instanced vertex shader.
 *
 * A vertex stage that draws thin instances runs once per vertex of every
 * instance, and repeats there whatever it derives from the instance alone:
 * the instance attributes, the uniforms, read-only textures and storage,
 * constants. This module splits such a stage by taint. Per-vertex attributes
 * taint what they reach; the rest is evaluated once per instance by a stage
 * function a compute pass runs beside the instance cull, which also drops an
 * instance the vertex stage would collapse to one point. The values that
 * cross into tainted work are the cut: packed into `vec4<f32>` records the
 * staged vertex stage reads back as instance-rate attributes.
 *
 * Everything here is decided from the typed shader IR. A stage the analysis
 * cannot split soundly is refused with the reason, and keeps its one
 * vertex stage.
 */
import {
    declaredLocalNames,
    expressionSome,
    forEachShaderStatement,
    mapShaderExpression,
    reflectWgslModule,
    rootPathName,
    statementExpressions,
    statementsSome,
    writtenNames,
    wgslAttributeInteger,
    wgslEntryPoints,
    wgslWorkgroupSize,
} from "./shader-ir.js";
import type {
    ShaderExpression,
    ShaderFunction,
    ShaderModule,
    ShaderStatement,
    ShaderStruct,
} from "./shader-ir.js";

type WgslFunctionDeclaration = ReturnType<typeof wgslEntryPoints>[number];

/** SDL_GPU binds at most this many vertex attributes to one pipeline. */
export const instanceStageAttributeLimit = 16;
/** The widest payload one instance carries, in `vec4<f32>` records. */
export const instanceStagePayloadLimit = 8;
/** Arithmetic a stage repeats per vertex rather than carrying its result. */
const cheapArithmeticLimit = 4;
/** Without a texture fetch, the transcendental calls a split has to hoist to pay. */
const hoistedTranscendentalThreshold = 8;

/** A module-scope value the vertex stage reads, by what it is. */
export type InstanceStageGlobal =
    | { kind: "uniform"; members: ReadonlyMap<string, string> }
    | { kind: "storage"; type: string }
    | { kind: "texture"; sampled: "f32" | "vec4<f32>" }
    | { kind: "sampler" }
    | { kind: "constant"; type?: string };

export interface InstanceStageSource {
    /** The native vertex module: the stage every other draw keeps. */
    module: ShaderModule;
    /** The members of the entry's input struct delivered once per instance. */
    instanceAttributes: ReadonlySet<string>;
    /** The prelude's module-scope names: blocks, resources and define constants. */
    globals: ReadonlyMap<string, InstanceStageGlobal>;
    /** A collapsed instance rasterizes nothing only as triangles. */
    triangleList: boolean;
    /** How many vertex attributes the stage already reads. */
    attributeCount: number;
    /** The attribute locations a payload record may not take. */
    reservedLocations: readonly number[];
}

/** Statically counted operations, helper bodies and constant loops included. */
export interface InstanceStageCost {
    textureFetches: number;
    transcendentals: number;
    arithmetic: number;
}

/** One value the instance stage computes and the staged vertex stage reads. */
export interface InstanceStageCut {
    /** The expression as the vertex stage wrote it. */
    source: string;
    /** Float lanes it takes; a boolean rides one lane as 0 or 1. */
    width: number;
    /** The payload record and the first lane it occupies there. */
    record: number;
    lane: number;
}

export interface InstanceStagePlan {
    /** `K`: the `vec4<f32>` records one instance carries. */
    payloadCount: number;
    /** The vertex attribute location of each record. */
    payloadLocations: number[];
    /** The input-struct member each record is read through. */
    payloadMembers: string[];
    cuts: InstanceStageCut[];
    /** Untainted-guarded returns of a collapsed position the stage drops the instance at. */
    culledReturns: number;
    /** The entry body of the staged vertex stage and the helpers it reaches. */
    vertexStatements: ShaderStatement[];
    vertexFunctions: ShaderFunction[];
    /** The stage function, its parameter and result structs, and its helpers. */
    stageFunction: ShaderFunction;
    stageInput: ShaderStruct;
    stageResult: ShaderStruct;
    stageFunctions: ShaderFunction[];
    /** The member of the result that says whether the instance is drawn. */
    keepMember: string;
    /** The members of the result that carry the payload records, in order. */
    recordMembers: string[];
    /** The module-scope names the stage function and its helpers read. */
    stageGlobals: string[];
    /** Names free in the stage's module: the payload's storage array and the compute entry. */
    recordsName: string;
    entryName: string;
    /** What one instance now computes once, and what each vertex still does. */
    hoisted: InstanceStageCost;
    residual: InstanceStageCost;
}

export type InstanceStageResult =
    | { plan: InstanceStagePlan; refusal?: undefined }
    | { plan?: undefined; refusal: string };

type Statements = readonly ShaderStatement[];

const zeroCost = (): InstanceStageCost => ({
    textureFetches: 0,
    transcendentals: 0,
    arithmetic: 0,
});

function addCost(into: InstanceStageCost, cost: InstanceStageCost, times = 1) {
    into.textureFetches += cost.textureFetches * times;
    into.transcendentals += cost.transcendentals * times;
    into.arithmetic += cost.arithmetic * times;
}

const transcendentalBuiltins = new Set([
    "acos",
    "acosh",
    "asin",
    "asinh",
    "atan",
    "atan2",
    "atanh",
    "cos",
    "cosh",
    "distance",
    "exp",
    "exp2",
    "inverseSqrt",
    "length",
    "log",
    "log2",
    "normalize",
    "pow",
    "sin",
    "sinh",
    "sqrt",
    "tan",
    "tanh",
]);

/** Explicit-level texture reads: the ones both a vertex and a compute stage may make. */
const textureFetchBuiltins = new Set([
    "textureLoad",
    "textureSampleCompareLevel",
    "textureSampleGrad",
    "textureSampleLevel",
]);

/** Builtins that only map their operands to a value. Any other call taints. */
const pureBuiltins = new Set([
    ...transcendentalBuiltins,
    ...textureFetchBuiltins,
    "abs",
    "all",
    "any",
    "ceil",
    "clamp",
    "cross",
    "degrees",
    "determinant",
    "dot",
    "faceForward",
    "floor",
    "fma",
    "fract",
    "max",
    "min",
    "mix",
    "radians",
    "reflect",
    "refract",
    "round",
    "saturate",
    "select",
    "sign",
    "smoothstep",
    "step",
    "textureDimensions",
    "textureNumLayers",
    "textureNumLevels",
    "transpose",
    "trunc",
]);

/** Builtins whose result is the product of their last operation. */
const productBuiltins = new Set([
    "degrees",
    "normalize",
    "radians",
    "smoothstep",
]);

/** Builtins that add or subtract an operand as it arrives. */
const additiveBuiltins = new Set([
    "distance",
    "faceForward",
    "fma",
    "fract",
    "mix",
    "reflect",
    "refract",
    "smoothstep",
]);

const typeShorthands: Readonly<Record<string, string>> = {
    vec2f: "vec2<f32>",
    vec3f: "vec3<f32>",
    vec4f: "vec4<f32>",
    vec2i: "vec2<i32>",
    vec3i: "vec3<i32>",
    vec4i: "vec4<i32>",
    vec2u: "vec2<u32>",
    vec3u: "vec3<u32>",
    vec4u: "vec4<u32>",
    mat2x2f: "mat2x2<f32>",
    mat3x3f: "mat3x3<f32>",
    mat4x4f: "mat4x4<f32>",
};

function normalizeType(type: string): string {
    const text = type.replace(/\s+/g, "");
    return typeShorthands[text] ?? text;
}

function isTypeConstructor(name: string): boolean {
    const type = normalizeType(name);
    return /^(?:f32|i32|u32|bool|vec[234]<(?:f32|i32|u32|bool)>|mat[234]x[234]<f32>|array(?:<.+>)?)$/.test(
        type,
    );
}

function vectorType(
    type: string | undefined,
): { size: number; element: string } | undefined {
    const match = type ? /^vec([234])<(\w+)>$/.exec(type) : null;
    return match ? { size: Number(match[1]), element: match[2]! } : undefined;
}

function matrixType(
    type: string | undefined,
): { columns: number; rows: number } | undefined {
    const match = type ? /^mat([234])x([234])<f32>$/.exec(type) : null;
    return match
        ? { columns: Number(match[1]), rows: Number(match[2]) }
        : undefined;
}

/** Float lanes a value takes in the payload; zero when it cannot ride one. */
function payloadWidth(type: string | undefined): number {
    if (type === "f32" || type === "abstract-float" || type === "bool")
        return 1;
    const vector = vectorType(type);
    return vector?.element === "f32" ? vector.size : 0;
}

const number = (value: string): ShaderExpression => ({ kind: "number", value });
const path = (...parts: string[]): ShaderExpression => ({
    kind: "path",
    parts,
});

/** The names of a bare member chain (`a`, `a.b`, `(a).b.c`); undefined for anything else. */
function memberPath(expression: ShaderExpression): string[] | undefined {
    if (expression.kind === "path") return expression.parts;
    if (expression.kind !== "member") return undefined;
    const parent = memberPath(expression.expression);
    return parent ? [...parent, expression.member] : undefined;
}

/**
 * Gives every local of an entry a name of its own. WGSL lets sibling blocks
 * and inner scopes declare one name again, and lets a local shadow a
 * module-scope name; the analysis follows values by name, so each such
 * declaration and the reads in its scope take a fresh name.
 */
function nameLocalsOnce(
    statements: Statements,
    /** The names in scope around the entry; fresh names are added. */
    reserved: Set<string>,
): ShaderStatement[] {
    type Names = Map<string, string>;
    const declared = new Set<string>();
    const all = new Set(declaredLocalNames(statements));
    const rename = (
        expression: ShaderExpression,
        names: Names,
    ): ShaderExpression =>
        names.size === 0
            ? expression
            : mapShaderExpression(expression, (node) => {
                  const renamed =
                      node.kind === "path"
                          ? names.get(node.parts[0]!)
                          : undefined;
                  return node.kind === "path" && renamed !== undefined
                      ? { ...node, parts: [renamed, ...node.parts.slice(1)] }
                      : node;
              });
    const declare = (name: string, names: Names): string => {
        if (!declared.has(name) && !reserved.has(name)) {
            declared.add(name);
            names.delete(name);
            return name;
        }
        let index = 1;
        let fresh = `${name}_${index}`;
        while (reserved.has(fresh) || all.has(fresh))
            fresh = `${name}_${++index}`;
        reserved.add(fresh);
        names.set(name, fresh);
        return fresh;
    };
    const block = (list: Statements, outer: Names): ShaderStatement[] => {
        const names: Names = new Map(outer);
        return list.map((statement) => one(statement, names));
    };
    const one = (statement: ShaderStatement, names: Names): ShaderStatement => {
        switch (statement.kind) {
            case "let":
            case "const": {
                // The value is read before the name it declares is in scope.
                const value = rename(statement.value, names);
                return {
                    ...statement,
                    value,
                    name: declare(statement.name, names),
                };
            }
            case "var": {
                const value = statement.value
                    ? { value: rename(statement.value, names) }
                    : {};
                return {
                    ...statement,
                    ...value,
                    name: declare(statement.name, names),
                };
            }
            case "assign":
                return {
                    ...statement,
                    target: rename(statement.target, names),
                    value: rename(statement.value, names),
                };
            case "increment":
                return {
                    ...statement,
                    target: rename(statement.target, names),
                };
            case "expression":
            case "assert":
                return { ...statement, value: rename(statement.value, names) };
            case "return":
                return statement.value
                    ? { ...statement, value: rename(statement.value, names) }
                    : statement;
            case "discard":
            case "break":
            case "continue":
                return statement;
            case "block":
                return {
                    ...statement,
                    statements: block(statement.statements, names),
                };
            case "if":
                return {
                    ...statement,
                    condition: rename(statement.condition, names),
                    statements: block(statement.statements, names),
                    ...(statement.alternative
                        ? { alternative: block(statement.alternative, names) }
                        : {}),
                };
            case "for": {
                // The header's declaration is in scope for the whole loop.
                const scope: Names = new Map(names);
                const initializer = statement.initializer
                    ? { initializer: one(statement.initializer, scope) }
                    : {};
                return {
                    ...statement,
                    ...initializer,
                    ...(statement.condition
                        ? { condition: rename(statement.condition, scope) }
                        : {}),
                    ...(statement.update
                        ? { update: one(statement.update, scope) }
                        : {}),
                    statements: block(statement.statements, scope),
                };
            }
            case "while":
                return {
                    ...statement,
                    condition: rename(statement.condition, names),
                    statements: block(statement.statements, names),
                };
            case "loop": {
                // A continuing block reads the body's declarations.
                const scope: Names = new Map(names);
                const body = statement.statements.map((nested) =>
                    one(nested, scope),
                );
                return {
                    ...statement,
                    statements: body,
                    ...(statement.continuing
                        ? {
                              continuing: statement.continuing.map((nested) =>
                                  one(nested, scope),
                              ),
                          }
                        : {}),
                    ...(statement.breakIf
                        ? { breakIf: rename(statement.breakIf, scope) }
                        : {}),
                };
            }
            case "switch":
                return {
                    ...statement,
                    selector: rename(statement.selector, names),
                    clauses: statement.clauses.map((clause) => ({
                        selectors: clause.selectors.map((selector) =>
                            selector === "default"
                                ? selector
                                : rename(selector, names),
                        ),
                        statements: block(clause.statements, names),
                    })),
                };
        }
    };
    return block(statements, new Map());
}

/** A literal's value when it is a plain integer, through a leading minus. */
function integerValue(expression: ShaderExpression): number | undefined {
    if (expression.kind === "unary" && expression.operator === "-") {
        const value = integerValue(expression.operand);
        return value === undefined ? undefined : -value;
    }
    return expression.kind === "number" && /^\d+[iu]?$/.test(expression.value)
        ? Number.parseInt(expression.value, 10)
        : undefined;
}

/** How often a `for` over an integer literal range runs; once when it cannot be read. */
function loopTripCount(
    statement: Extract<ShaderStatement, { kind: "for" }>,
): number {
    const { initializer, condition, update } = statement;
    if (
        initializer?.kind !== "var" ||
        !initializer.value ||
        condition?.kind !== "binary" ||
        (condition.operator !== "<" && condition.operator !== "<=") ||
        condition.left.kind !== "path" ||
        condition.left.parts.length !== 1 ||
        condition.left.parts[0] !== initializer.name
    )
        return 1;
    const first = integerValue(initializer.value);
    const last = integerValue(condition.right);
    const counter = initializer.name;
    const steps =
        update?.kind === "increment"
            ? update.operator === "++" &&
              rootPathName(update.target) === counter
            : update?.kind === "assign" &&
              rootPathName(update.target) === counter &&
              (update.operator === "+="
                  ? integerValue(update.value) === 1
                  : update.operator === undefined &&
                    update.value.kind === "binary" &&
                    update.value.operator === "+" &&
                    rootPathName(update.value.left) === counter &&
                    integerValue(update.value.right) === 1);
    if (first === undefined || last === undefined || !steps) return 1;
    return Math.max(0, last - first + (condition.operator === "<=" ? 1 : 0));
}

const isDiscard = ({ kind }: ShaderStatement): boolean => kind === "discard";
const isReturn = ({ kind }: ShaderStatement): boolean => kind === "return";

/** Every expression a statement list states, nested bodies and `for` headers included. */
function statementListExpressions(statements: Statements): ShaderExpression[] {
    const expressions: ShaderExpression[] = [];
    forEachShaderStatement(statements, (statement) => {
        expressions.push(...statementExpressions(statement));
    });
    return expressions;
}

/** The helper functions `statements` reach through calls, in declaration order. */
function reachedFunctions(
    statements: Statements,
    functions: readonly ShaderFunction[],
): ShaderFunction[] {
    const byName = new Map(functions.map((fn) => [fn.name, fn]));
    const reached = new Set<string>();
    const visit = (list: Statements): void => {
        for (const expression of statementListExpressions(list))
            expressionSome(expression, (node) => {
                if (node.kind === "call" && !reached.has(node.name)) {
                    const callee = byName.get(node.name);
                    if (callee) {
                        reached.add(node.name);
                        visit(callee.statements);
                    }
                }
                return false;
            });
    };
    visit(statements);
    return functions.filter((fn) => reached.has(fn.name));
}

/** How a kept operation consumes an untainted operand. */
type Use =
    /** Added to or subtracted from something: a product here could fuse with it. */
    | "additive"
    /** Any other consumer, which reads the operand's rounded value. */
    | "value";

interface Capture {
    key: string;
    /** The expression the instance stage evaluates, where the vertex stage read it. */
    expression: ShaderExpression;
    type: string;
    width: number;
    /** The node the capture is evaluated before. */
    at: StageNode;
    /** The names the expression reads. */
    reads: Set<string>;
    /** What the staged vertex stage reads in its place; its path is set once packed. */
    read: Extract<ShaderExpression, { kind: "path" }>;
    variable: string;
    record: number;
    lane: number;
}

interface StageNode {
    statement: ShaderStatement;
    /** Position in source order among the classified nodes. */
    order: number;
    /** The branch or scope whose statements hold the node; none at the top level. */
    parent: StageNode | undefined;
    /** The arm or body the node is a statement of. */
    siblings: StageNode[];
    /**
     * `pure`: reads and writes only untainted locals. `vertex`: per-vertex
     * work, nested bodies included. `branch`: an `if` on an untainted
     * condition, whose arms are classified in turn. `scope`: a block, whose
     * statements (in `then`) are classified in turn. `return`: an exit the
     * entry reaches through untainted conditions only.
     */
    kind: "pure" | "vertex" | "branch" | "scope" | "return";
    then: StageNode[];
    otherwise: StageNode[] | undefined;
    /** For a return: where the instance stage ends. */
    exit: "final" | "cull" | "keep" | undefined;
    /** The statement the staged vertex stage keeps in the node's place. */
    kept: ShaderStatement | undefined;
    /** For a kept branch: its condition as the staged vertex stage evaluates it. */
    keptCondition: ShaderExpression | undefined;
    captures: Capture[];
    /** Whether the instance stage evaluates it. */
    live: boolean;
}

interface Definition {
    node: StageNode;
    /** Absent for a declaration without a value and for a loop that writes the local. */
    value: ShaderExpression | undefined;
}

class Refusal extends Error {}

function refuse(reason: string): never {
    throw new Refusal(reason);
}

class InstanceStagePlanner {
    private readonly entry: ShaderModule["entryPoint"];
    private readonly functions: ReadonlyMap<string, ShaderFunction>;
    private readonly structs: ReadonlyMap<string, ShaderStruct>;
    private readonly constants: ReadonlyMap<string, string | undefined>;
    private readonly inputName: string;
    private readonly inputStruct: ShaderStruct;
    /** The struct the entry returns, and where its position sits in it. */
    private readonly resultStruct: ShaderStruct;
    private readonly positionMember: string;
    private readonly locals = new Set<string>();
    private readonly tainted = new Set<string>();
    private readonly definitions = new Map<string, Definition[]>();
    private readonly localTypes = new Map<string, string | undefined>();
    private readonly functionCosts = new Map<string, InstanceStageCost>();
    private readonly functionPurity = new Map<string, boolean>();
    private readonly coneCosts = new Map<string, InstanceStageCost>();
    private readonly productLocals = new Map<string, boolean>();
    private readonly replicated = new Set<string>();
    private readonly captures: Capture[] = [];
    private readonly nodes: StageNode[] = [];
    private readonly prefix: string;
    /** `let` locals that stand for another local's whole value. */
    private readonly aliases = new Map<string, string>();
    /** The locals read whole, and the `local.member` fields read, other than to be returned as they are. */
    private readonly wholeReads = new Set<string>();
    private readonly memberReads = new Set<string>();
    private root: StageNode[] = [];
    private culledReturns = 0;
    /**
     * The parameters and locals of the helper whose body is being typed, by
     * their types; they hide the entry's own names. Unset in the entry.
     */
    private helperTypes: Map<string, string | undefined> | undefined;

    constructor(private readonly source: InstanceStageSource) {
        const { module } = source;
        this.functions = new Map(
            (module.functions ?? []).map((fn) => [fn.name, fn]),
        );
        this.structs = new Map(
            module.structs.map((structure) => [structure.name, structure]),
        );
        this.constants = new Map(
            (module.constants ?? []).map((constant) => [
                constant.name,
                constant.type,
            ]),
        );
        if (!source.triangleList)
            refuse("the stage does not draw a triangle list");
        if (module.privates?.length)
            refuse("the module keeps private module-scope state");
        const [input, ...others] = module.entryPoint.parameters;
        const inputStruct = input && this.structType(input.type);
        if (!input || others.length > 0 || input.attribute || !inputStruct)
            refuse("the entry does not take one vertex input struct");
        this.inputName = input.name;
        this.inputStruct = inputStruct;
        if (
            ![...source.instanceAttributes].some((name) =>
                inputStruct.members.some((member) => member.name === name),
            )
        )
            refuse("the stage reads no per-instance attribute");
        const result = module.entryPoint.returnType
            ? this.structType(module.entryPoint.returnType)
            : undefined;
        const position = result?.members.find(
            ({ attribute }) =>
                attribute?.kind === "builtin" && attribute.value === "position",
        );
        if (!result || !position)
            refuse("the entry does not return a struct with a position");
        this.resultStruct = result;
        this.positionMember = position.name;
        if (statementsSome(module.entryPoint.statements, isDiscard))
            refuse("the vertex stage discards");
        const taken = new Set([
            this.inputName,
            ...inputStruct.members.map((member) => member.name),
            ...source.globals.keys(),
            ...this.constants.keys(),
            ...this.functions.keys(),
            ...this.structs.keys(),
        ]);
        this.entry = {
            ...module.entryPoint,
            statements: nameLocalsOnce(module.entryPoint.statements, taken),
        };
        for (const name of declaredLocalNames(this.entry.statements)) {
            this.locals.add(name);
            taken.add(name);
        }
        let prefix = "bblStage";
        while ([...taken].some((name) => name.startsWith(prefix)))
            prefix = `${prefix}_`;
        this.prefix = prefix;
        this.readLocals();
    }

    /** The local a name stands for, through whole-value `let` aliases. */
    private aliased(name: string): string {
        let local = name;
        for (
            let next = this.aliases.get(local);
            next !== undefined && next !== name;
            next = this.aliases.get(local)
        )
            local = next;
        return local;
    }

    /**
     * Records which locals, and which fields of them, the entry computes
     * with. A value that is only handed on -- returned as it is, or as an
     * argument of the returned struct -- is not computed with.
     */
    private readLocals(): void {
        const { statements } = this.entry;
        forEachShaderStatement(statements, (statement) => {
            const [local, ...members] =
                statement.kind === "let"
                    ? (memberPath(statement.value) ?? [])
                    : [];
            if (
                statement.kind === "let" &&
                local !== undefined &&
                members.length === 0 &&
                this.locals.has(local)
            )
                this.aliases.set(statement.name, local);
        });
        const read = (expression: ShaderExpression): void => {
            const chain = memberPath(expression);
            if (chain) {
                const [root, member] = chain;
                if (root === undefined || !this.locals.has(root)) return;
                const local = this.aliased(root);
                if (member === undefined) this.wholeReads.add(local);
                else this.memberReads.add(`${local}.${member}`);
                return;
            }
            switch (expression.kind) {
                case "binary":
                    read(expression.left);
                    read(expression.right);
                    break;
                case "unary":
                    read(expression.operand);
                    break;
                case "call":
                case "construct":
                    expression.arguments.forEach(read);
                    break;
                case "member":
                    read(expression.expression);
                    break;
                case "index":
                    read(expression.expression);
                    read(expression.index);
                    break;
                default:
                    break;
            }
        };
        const target = (expression: ShaderExpression): void => {
            // The indices a target is addressed by are read; its root is not.
            if (expression.kind === "index") {
                read(expression.index);
                target(expression.expression);
            } else if (expression.kind === "member")
                target(expression.expression);
            else if (expression.kind !== "path") read(expression);
        };
        forEachShaderStatement(statements, (statement) => {
            switch (statement.kind) {
                case "let":
                    if (!this.aliases.has(statement.name))
                        read(statement.value);
                    break;
                case "assign":
                    // A compound assignment reads what it writes.
                    if (statement.operator === undefined)
                        target(statement.target);
                    else read(statement.target);
                    read(statement.value);
                    break;
                case "return": {
                    const { value } = statement;
                    if (!value || memberPath(value)) break;
                    if (value.kind === "call" && this.structs.has(value.name)) {
                        for (const argument of value.arguments)
                            if (!memberPath(argument)) read(argument);
                    } else read(value);
                    break;
                }
                default:
                    statementExpressions(statement).forEach(read);
                    break;
            }
        });
    }

    private structType(type: string): ShaderStruct | undefined {
        return this.structs.get(normalizeType(type));
    }

    // ---------------------------------------------------------------- taint

    private functionIsPure(name: string): boolean {
        const known = this.functionPurity.get(name);
        if (known !== undefined) return known;
        const fn = this.functions.get(name)!;
        // A recursive reach cannot be WGSL; refuse it rather than loop.
        this.functionPurity.set(name, false);
        const pure =
            fn.parameters.every(
                (parameter) => !parameter.type.startsWith("ptr"),
            ) &&
            !statementsSome(fn.statements, isDiscard) &&
            statementListExpressions(fn.statements).every(
                (expression) =>
                    !expressionSome(
                        expression,
                        (node) =>
                            (node.kind === "call" &&
                                !this.callIsPure(node.name)) ||
                            (node.kind === "unary" &&
                                (node.operator === "&" ||
                                    node.operator === "*")),
                    ),
            );
        this.functionPurity.set(name, pure);
        return pure;
    }

    private callIsPure(name: string): boolean {
        if (this.functions.has(name)) return this.functionIsPure(name);
        return (
            pureBuiltins.has(name) ||
            isTypeConstructor(name) ||
            this.structs.has(name)
        );
    }

    /** Whether a value depends on anything but the instance and the frame. */
    private isTainted(expression: ShaderExpression): boolean {
        return expressionSome(expression, (node) => {
            switch (node.kind) {
                case "path": {
                    const [root, member] = node.parts;
                    if (root === undefined) return true;
                    if (root === this.inputName)
                        return (
                            member === undefined ||
                            !this.source.instanceAttributes.has(member)
                        );
                    if (this.locals.has(root)) return this.tainted.has(root);
                    return !(
                        this.source.globals.has(root) ||
                        this.constants.has(root) ||
                        root === "true" ||
                        root === "false"
                    );
                }
                case "call":
                    return !this.callIsPure(node.name);
                case "unary":
                    return node.operator === "&" || node.operator === "*";
                default:
                    return false;
            }
        });
    }

    /** Whether a compound statement cannot run as a whole in the instance stage. */
    private touchesTaint(statement: ShaderStatement): boolean {
        if (
            statementsSome(
                [statement],
                ({ kind }) =>
                    kind === "return" ||
                    kind === "discard" ||
                    kind === "expression" ||
                    kind === "assert",
            )
        )
            return true;
        if (
            statementListExpressions([statement]).some((expression) =>
                this.isTainted(expression),
            )
        )
            return true;
        return [...writtenNames([statement])].some((name) =>
            this.tainted.has(name),
        );
    }

    private computeTaint(): void {
        // Whatever a call is handed a pointer to is no longer the instance's alone.
        for (const expression of statementListExpressions(
            this.entry.statements,
        ))
            expressionSome(expression, (node) => {
                if (node.kind === "unary" && node.operator === "&") {
                    const root = rootPathName(node.operand);
                    if (root !== undefined) this.tainted.add(root);
                }
                return false;
            });
        let changed = true;
        const taint = (name: string | undefined): void => {
            if (name !== undefined && !this.tainted.has(name)) {
                this.tainted.add(name);
                changed = true;
            }
        };
        const walk = (statements: Statements, control: boolean): void => {
            for (const statement of statements) {
                switch (statement.kind) {
                    case "let":
                    case "const":
                    case "var":
                        if (
                            control ||
                            (statement.value && this.isTainted(statement.value))
                        )
                            taint(statement.name);
                        break;
                    case "assign":
                        if (
                            control ||
                            this.isTainted(statement.value) ||
                            this.targetIndexIsTainted(statement.target)
                        )
                            taint(rootPathName(statement.target));
                        break;
                    case "increment":
                        if (
                            control ||
                            this.targetIndexIsTainted(statement.target)
                        )
                            taint(rootPathName(statement.target));
                        break;
                    case "if": {
                        const guarded =
                            control || this.isTainted(statement.condition);
                        walk(statement.statements, guarded);
                        if (statement.alternative)
                            walk(statement.alternative, guarded);
                        break;
                    }
                    case "block":
                        walk(statement.statements, control);
                        break;
                    case "for":
                    case "while":
                    case "loop":
                    case "switch":
                        if (control || this.touchesTaint(statement))
                            for (const name of writtenNames([statement]))
                                taint(name);
                        break;
                    default:
                        break;
                }
            }
        };
        while (changed) {
            changed = false;
            walk(this.entry.statements, false);
        }
    }

    private targetIndexIsTainted(target: ShaderExpression): boolean {
        return expressionSome(
            target,
            (node) => node.kind === "index" && this.isTainted(node.index),
        );
    }

    // ------------------------------------------------------- classification

    private classify(
        statements: Statements,
        parent: StageNode | undefined,
    ): StageNode[] {
        const siblings: StageNode[] = [];
        for (const statement of statements) {
            const node: StageNode = {
                statement,
                order: this.nodes.length,
                parent,
                siblings,
                kind: "vertex",
                then: [],
                otherwise: undefined,
                exit: undefined,
                kept: undefined,
                keptCondition: undefined,
                captures: [],
                live: false,
            };
            this.nodes.push(node);
            siblings.push(node);
            switch (statement.kind) {
                case "return":
                    node.kind = "return";
                    break;
                case "if":
                    if (!this.isTainted(statement.condition)) {
                        node.kind = "branch";
                        node.then = this.classify(statement.statements, node);
                        if (statement.alternative)
                            node.otherwise = this.classify(
                                statement.alternative,
                                node,
                            );
                    }
                    break;
                case "let":
                case "const":
                case "var":
                    if (!this.tainted.has(statement.name)) {
                        node.kind = "pure";
                        this.define(statement.name, node, statement.value);
                    }
                    break;
                case "assign":
                case "increment": {
                    const name = rootPathName(statement.target);
                    if (
                        name !== undefined &&
                        this.locals.has(name) &&
                        !this.tainted.has(name)
                    ) {
                        node.kind = "pure";
                        // Only a plain whole assignment states the value.
                        this.define(
                            name,
                            node,
                            statement.kind === "assign" &&
                                statement.operator === undefined &&
                                statement.target.kind === "path" &&
                                statement.target.parts.length === 1
                                ? statement.value
                                : undefined,
                        );
                    }
                    break;
                }
                case "for":
                case "while":
                case "loop":
                case "switch":
                case "block":
                    if (!this.touchesTaint(statement)) {
                        node.kind = "pure";
                        const inner = new Set(declaredLocalNames([statement]));
                        for (const name of writtenNames([statement]))
                            if (!inner.has(name))
                                this.define(name, node, undefined);
                    } else if (statement.kind === "block") {
                        node.kind = "scope";
                        node.then = this.classify(statement.statements, node);
                    }
                    break;
                case "break":
                case "continue":
                case "discard":
                    refuse(`a stray '${statement.kind}' leaves the entry`);
                    break;
                default:
                    break;
            }
        }
        return siblings;
    }

    private define(
        name: string,
        node: StageNode,
        value: ShaderExpression | undefined,
    ): void {
        const definitions = this.definitions.get(name) ?? [];
        definitions.push({ node, value });
        this.definitions.set(name, definitions);
    }

    /**
     * Where the instance stage ends. A return behind untainted conditions
     * whose position the instance alone decides collapses every triangle of
     * the instance to one point, so the instance is dropped -- unless a
     * per-vertex exit before it could have left some vertices elsewhere.
     */
    private classifyExits(): void {
        let vertexExit = false;
        for (const node of this.nodes) {
            if (node.kind === "vertex") {
                vertexExit ||= statementsSome([node.statement], isReturn);
                continue;
            }
            if (node.kind !== "return") continue;
            // The exit ends its arm when it, and each scope around it, is the
            // last statement up to the branch.
            let last = node.siblings.at(-1) === node;
            let holder = node.parent;
            for (; holder?.kind === "scope"; holder = holder.parent)
                last &&= holder.siblings.at(-1) === holder;
            if (!holder) {
                node.exit = "final";
                continue;
            }
            node.exit =
                last && !vertexExit && this.positionIsInstanceOwn(node)
                    ? "cull"
                    : "keep";
            if (node.exit === "cull") ++this.culledReturns;
        }
    }

    /** The position a return yields: a field of the returned local, or an argument of the returned struct. */
    private returnedPosition(
        value: ShaderExpression | undefined,
    ): ShaderExpression | undefined {
        if (!value) return undefined;
        const chain = memberPath(value);
        if (chain)
            return this.typeOf(value) === this.resultStruct.name
                ? path(...chain, this.positionMember)
                : undefined;
        if (value.kind !== "call" || value.name !== this.resultStruct.name)
            return undefined;
        return value.arguments[
            this.resultStruct.members.findIndex(
                ({ name }) => name === this.positionMember,
            )
        ];
    }

    /**
     * What a statement before an exit does to `local.member`: writes it whole
     * from the instance alone (`own`), leaves it as it was (`skip`), or may
     * have changed it in a way this does not follow (`other`).
     */
    private fieldWrite(
        node: StageNode,
        local: string,
        member: string,
    ): "own" | "skip" | "other" {
        if (node.kind === "pure") return "skip";
        const { statement } = node;
        if (
            node.kind !== "vertex" ||
            statementExpressions(statement).some((expression) =>
                expressionSome(
                    expression,
                    (nested) =>
                        nested.kind === "unary" && nested.operator === "&",
                ),
            )
        )
            return "other";
        if (
            statement.kind === "let" ||
            statement.kind === "const" ||
            statement.kind === "var"
        )
            return "skip";
        if (statement.kind !== "assign") return "other";
        const target = memberPath(statement.target);
        if (!target) return "other";
        if (target[0] !== local) return "skip";
        if (target.length === 1) return "other";
        if (target[1] !== member) return "skip";
        return target.length === 2 &&
            statement.operator === undefined &&
            !this.isTainted(statement.value)
            ? "own"
            : "other";
    }

    /** Whether the position `exit` yields was last written, in its arm, from the instance alone. */
    private positionIsInstanceOwn(exit: StageNode): boolean {
        const position =
            exit.statement.kind === "return"
                ? this.returnedPosition(exit.statement.value)
                : undefined;
        if (!position) return false;
        const chain = memberPath(position);
        const root = chain?.[0];
        if (!chain || root === undefined || !this.tainted.has(root))
            return !this.isTainted(position);
        if (chain.length !== 2) return false;
        // The statements before the exit, innermost first, out to its branch.
        const before: StageNode[] = [];
        for (
            let node: StageNode | undefined = exit;
            node && node.kind !== "branch";
            node = node.parent
        )
            before.push(
                ...node.siblings
                    .slice(0, node.siblings.indexOf(node))
                    .reverse(),
            );
        // An alias holds the value its local had where the alias was declared.
        let local = root;
        let from = 0;
        for (
            let alias = this.aliases.get(local);
            alias !== undefined;
            alias = this.aliases.get(local)
        ) {
            const declared = before.findIndex(
                ({ statement }, index) =>
                    index >= from &&
                    statement.kind === "let" &&
                    statement.name === local,
            );
            if (declared < 0) return false;
            from = declared + 1;
            local = alias;
        }
        for (const node of before.slice(from)) {
            const write = this.fieldWrite(node, local, chain[1]!);
            if (write !== "skip") return write === "own";
        }
        return false;
    }

    /** Whether an arm's last statement, through the scopes that end it, drops the instance. */
    private endsInCull(arm: StageNode[]): boolean {
        const last = arm.at(-1);
        return (
            last?.exit === "cull" ||
            (last?.kind === "scope" && this.endsInCull(last.then))
        );
    }

    /** Whether an exit among `nodes`, nested arms included, leaves the instance drawn. */
    private exitsDrawn(nodes: StageNode[]): boolean {
        return nodes.some(
            (node) =>
                node.exit === "keep" ||
                (node.kind === "vertex" &&
                    statementsSome([node.statement], isReturn)) ||
                this.exitsDrawn(node.then) ||
                (node.otherwise !== undefined &&
                    this.exitsDrawn(node.otherwise)),
        );
    }

    /**
     * Whether every instance that enters an arm is dropped: the arm ends by
     * dropping the instance, and no exit before that leaves it drawn.
     */
    private alwaysCulls(arm: StageNode[] | undefined): boolean {
        return (
            arm !== undefined && this.endsInCull(arm) && !this.exitsDrawn(arm)
        );
    }

    // ---------------------------------------------------------------- types

    private localType(name: string): string | undefined {
        if (this.localTypes.has(name)) return this.localTypes.get(name);
        this.localTypes.set(name, undefined);
        let type: string | undefined;
        forEachShaderStatement(this.entry.statements, (statement) => {
            if (
                type !== undefined ||
                (statement.kind !== "let" &&
                    statement.kind !== "const" &&
                    statement.kind !== "var") ||
                statement.name !== name
            )
                return;
            type = statement.type
                ? normalizeType(statement.type)
                : statement.value
                  ? this.concrete(this.typeOf(statement.value))
                  : undefined;
        });
        this.localTypes.set(name, type);
        return type;
    }

    /** The type a declaration gives an abstract literal's value. */
    private concrete(type: string | undefined): string | undefined {
        return type === "abstract-float"
            ? "f32"
            : type === "abstract-int"
              ? "i32"
              : type;
    }

    private memberType(
        type: string | undefined,
        member: string,
    ): string | undefined {
        if (type === undefined) return undefined;
        const vector = vectorType(type);
        if (vector) {
            if (!/^(?:[xyzw]{1,4}|[rgba]{1,4})$/.test(member)) return undefined;
            return member.length === 1
                ? vector.element
                : `vec${member.length}<${vector.element}>`;
        }
        const field = this.structs
            .get(type)
            ?.members.find((candidate) => candidate.name === member);
        return field ? normalizeType(field.type) : undefined;
    }

    private typeOf(expression: ShaderExpression): string | undefined {
        switch (expression.kind) {
            case "number": {
                const { value } = expression;
                if (/^0[xX]/.test(value)) return undefined;
                if (value.endsWith("u")) return "u32";
                if (value.endsWith("i")) return "i32";
                if (value.endsWith("f")) return "f32";
                return /[.eE]/.test(value) ? "abstract-float" : "abstract-int";
            }
            case "path": {
                const [root, ...members] = expression.parts;
                if (root === undefined) return undefined;
                const helper = this.helperTypes;
                let type: string | undefined;
                if (root === "true" || root === "false") type = "bool";
                else if (helper?.has(root)) type = helper.get(root);
                else if (!helper && root === this.inputName)
                    type = this.inputStruct.name;
                else if (!helper && this.locals.has(root))
                    type = this.localType(root);
                else if (this.constants.has(root)) {
                    const declared = this.constants.get(root);
                    type = declared ? normalizeType(declared) : undefined;
                } else {
                    const global = this.source.globals.get(root);
                    if (global?.kind === "uniform") {
                        const [field, ...rest] = members;
                        const fieldType =
                            field === undefined
                                ? undefined
                                : global.members.get(field);
                        return rest.reduce<string | undefined>(
                            (current, member) =>
                                this.memberType(current, member),
                            fieldType ? normalizeType(fieldType) : undefined,
                        );
                    }
                    type =
                        global?.kind === "storage"
                            ? normalizeType(global.type)
                            : global?.kind === "constant" && global.type
                              ? normalizeType(global.type)
                              : undefined;
                }
                return members.reduce<string | undefined>(
                    (current, member) => this.memberType(current, member),
                    type,
                );
            }
            case "member":
                return this.memberType(
                    this.typeOf(expression.expression),
                    expression.member,
                );
            case "index": {
                const base = this.typeOf(expression.expression);
                const vector = vectorType(base);
                if (vector) return vector.element;
                const matrix = matrixType(base);
                if (matrix) return `vec${matrix.rows}<f32>`;
                const array = base
                    ? /^array<(.+?)(?:,[^<>]+)?>$/.exec(base)
                    : null;
                return array ? array[1] : undefined;
            }
            case "unary":
                return expression.operator === "&" ||
                    expression.operator === "*"
                    ? undefined
                    : this.typeOf(expression.operand);
            case "binary":
                return this.binaryType(expression);
            case "construct":
                return normalizeType(expression.type);
            case "call":
                return this.callType(expression);
        }
    }

    private binaryType(
        expression: Extract<ShaderExpression, { kind: "binary" }>,
    ): string | undefined {
        const { operator } = expression;
        if (operator === "&&" || operator === "||") return "bool";
        const left = this.typeOf(expression.left);
        const right = this.typeOf(expression.right);
        if (left === undefined || right === undefined) return undefined;
        const leftVector = vectorType(left);
        const rightVector = vectorType(right);
        if (["<", ">", "<=", ">=", "==", "!="].includes(operator)) {
            const size = leftVector?.size ?? rightVector?.size;
            return size ? `vec${size}<bool>` : "bool";
        }
        const leftMatrix = matrixType(left);
        const rightMatrix = matrixType(right);
        if (leftMatrix || rightMatrix) {
            if (operator !== "*") return leftMatrix ? left : right;
            if (leftMatrix && rightVector) return `vec${leftMatrix.rows}<f32>`;
            if (leftVector && rightMatrix)
                return `vec${rightMatrix.columns}<f32>`;
            if (leftMatrix && rightMatrix)
                return `mat${rightMatrix.columns}x${leftMatrix.rows}<f32>`;
            return leftMatrix ? left : right;
        }
        if (leftVector) return left;
        if (rightVector) return right;
        for (const scalar of ["f32", "i32", "u32", "abstract-float"])
            if (left === scalar || right === scalar) return scalar;
        return left === right ? left : undefined;
    }

    private callType(
        expression: Extract<ShaderExpression, { kind: "call" }>,
    ): string | undefined {
        const { name } = expression;
        const helper = this.functions.get(name);
        if (helper)
            return helper.returnType
                ? normalizeType(helper.returnType)
                : undefined;
        if (this.structs.has(name)) return name;
        if (isTypeConstructor(name)) {
            const type = normalizeType(name);
            return type.startsWith("array") ? undefined : type;
        }
        if (textureFetchBuiltins.has(name)) {
            if (name === "textureSampleCompareLevel") return "f32";
            const texture = expression.arguments[0];
            const global =
                texture?.kind === "path" && texture.parts.length === 1
                    ? this.source.globals.get(texture.parts[0]!)
                    : undefined;
            return global?.kind === "texture" ? global.sampled : undefined;
        }
        switch (name) {
            case "length":
            case "distance":
            case "determinant":
                return "f32";
            case "dot": {
                const [vector] = expression.arguments;
                return vector
                    ? vectorType(this.typeOf(vector))?.element
                    : undefined;
            }
            case "all":
            case "any":
                return "bool";
            case "cross":
                return "vec3<f32>";
            case "textureDimensions":
            case "textureNumLayers":
            case "textureNumLevels":
            case "transpose":
                return undefined;
            default:
                break;
        }
        if (!pureBuiltins.has(name)) return undefined;
        // The component-wise builtins: the widest operand's type, `select`'s
        // condition aside.
        const operands = (
            name === "select"
                ? expression.arguments.slice(0, 2)
                : expression.arguments
        ).map((argument) => this.typeOf(argument));
        if (operands.some((type) => type === undefined)) return undefined;
        return (
            operands.find((type) => vectorType(type)) ??
            (operands.every((type) => type === "abstract-int")
                ? "abstract-int"
                : operands.every(
                        (type) =>
                            type === "abstract-int" ||
                            type === "abstract-float",
                    )
                  ? "abstract-float"
                  : operands.find(
                        (type) =>
                            type !== "abstract-int" &&
                            type !== "abstract-float",
                    ))
        );
    }

    // ----------------------------------------------------------------- cost

    private functionCost(name: string): InstanceStageCost {
        const known = this.functionCosts.get(name);
        if (known) return known;
        this.functionCosts.set(name, zeroCost());
        const cost = this.statementsCost(this.functions.get(name)!.statements);
        this.functionCosts.set(name, cost);
        return cost;
    }

    private expressionCost(expression: ShaderExpression): InstanceStageCost {
        const cost = zeroCost();
        expressionSome(expression, (node) => {
            if (node.kind === "binary") ++cost.arithmetic;
            else if (node.kind === "unary") {
                if (node.operator === "-" || node.operator === "!")
                    ++cost.arithmetic;
            } else if (node.kind === "call") {
                if (this.functions.has(node.name))
                    addCost(cost, this.functionCost(node.name));
                else if (textureFetchBuiltins.has(node.name))
                    ++cost.textureFetches;
                else if (transcendentalBuiltins.has(node.name))
                    ++cost.transcendentals;
                else if (
                    !isTypeConstructor(node.name) &&
                    !this.structs.has(node.name)
                )
                    ++cost.arithmetic;
            }
            return false;
        });
        return cost;
    }

    private statementsCost(statements: Statements): InstanceStageCost {
        const cost = zeroCost();
        for (const statement of statements) {
            // A `const` is evaluated when the shader is compiled.
            if (statement.kind === "const") continue;
            const own = zeroCost();
            for (const expression of statementExpressions(statement))
                addCost(own, this.expressionCost(expression));
            switch (statement.kind) {
                case "if":
                    addCost(own, this.statementsCost(statement.statements));
                    if (statement.alternative)
                        addCost(
                            own,
                            this.statementsCost(statement.alternative),
                        );
                    break;
                case "for": {
                    const body = this.statementsCost([
                        ...statement.statements,
                        ...(statement.update ? [statement.update] : []),
                    ]);
                    const header = own;
                    const times = loopTripCount(statement);
                    const total = zeroCost();
                    if (statement.initializer)
                        addCost(
                            total,
                            this.statementsCost([statement.initializer]),
                        );
                    addCost(total, header, times);
                    addCost(total, body, times);
                    addCost(cost, total);
                    continue;
                }
                case "while":
                case "block":
                    addCost(own, this.statementsCost(statement.statements));
                    break;
                case "loop":
                    addCost(own, this.statementsCost(statement.statements));
                    if (statement.continuing)
                        addCost(own, this.statementsCost(statement.continuing));
                    break;
                case "switch":
                    for (const clause of statement.clauses)
                        addCost(own, this.statementsCost(clause.statements));
                    break;
                default:
                    break;
            }
            addCost(cost, own);
        }
        return cost;
    }

    /** The untainted locals an expression reads. */
    private localsRead(expressions: readonly ShaderExpression[]): Set<string> {
        const names = new Set<string>();
        for (const expression of expressions)
            expressionSome(expression, (node) => {
                const root = node.kind === "path" ? node.parts[0] : undefined;
                if (
                    root !== undefined &&
                    this.locals.has(root) &&
                    !this.tainted.has(root)
                )
                    names.add(root);
                return false;
            });
        return names;
    }

    /** What computing a local costs from the instance's inputs up. */
    private coneCost(name: string): InstanceStageCost {
        const known = this.coneCosts.get(name);
        if (known) return known;
        // A local that feeds itself is paid for where it is first reached.
        this.coneCosts.set(name, zeroCost());
        const cost = zeroCost();
        const reads = new Set<string>();
        const read = (expressions: readonly ShaderExpression[]): void => {
            for (const expression of expressions)
                addCost(cost, this.expressionCost(expression));
            for (const local of this.localsRead(expressions)) reads.add(local);
        };
        for (const { node, value } of this.definitions.get(name) ?? []) {
            // A `const` costs neither stage anything: see `statementsCost`.
            if (node.statement.kind === "const") continue;
            if (value) read([value]);
            else if (
                node.statement.kind !== "var" &&
                node.statement.kind !== "let"
            ) {
                addCost(cost, this.statementsCost([node.statement]));
                for (const local of this.localsRead(
                    statementListExpressions([node.statement]),
                ))
                    reads.add(local);
            }
            for (let guard = node.parent; guard; guard = guard.parent)
                if (guard.statement.kind === "if")
                    read([guard.statement.condition]);
        }
        reads.delete(name);
        for (const local of reads) addCost(cost, this.coneCost(local));
        this.coneCosts.set(name, cost);
        return cost;
    }

    private isCheap(cost: InstanceStageCost): boolean {
        return (
            cost.textureFetches === 0 &&
            cost.transcendentals === 0 &&
            cost.arithmetic <= cheapArithmeticLimit
        );
    }

    /** Whether the vertex stage repeats an expression rather than carrying its value. */
    private isFree(expression: ShaderExpression): boolean {
        return (
            this.isCheap(this.expressionCost(expression)) &&
            [...this.localsRead([expression])].every((name) =>
                this.isCheap(this.coneCost(name)),
            )
        );
    }

    // ------------------------------------------------------------- rounding

    /**
     * Whether a value is a product no later operation has rounded on its
     * own: one an addition consuming it could fuse into a multiply-add. The
     * stage that computes such a product and the stage that adds to it must
     * be the same one, or the fused and the separate rounding differ.
     */
    private endsInProduct(
        expression: ShaderExpression,
        locals: (name: string) => boolean,
    ): boolean {
        switch (expression.kind) {
            case "binary":
                return expression.operator === "*";
            case "unary":
                return (
                    expression.operator === "-" &&
                    this.endsInProduct(expression.operand, locals)
                );
            case "member":
            case "index":
                return this.endsInProduct(expression.expression, locals);
            case "construct":
                return (
                    vectorType(expression.type) !== undefined &&
                    expression.arguments.some((argument) =>
                        this.endsInProduct(argument, locals),
                    )
                );
            case "path":
                return locals(expression.parts[0]!);
            case "call": {
                if (productBuiltins.has(expression.name)) return true;
                const helper = this.functions.get(expression.name);
                return helper ? this.functionEndsInProduct(helper) : false;
            }
            case "number":
                return false;
        }
    }

    private readonly productFunctions = new Map<string, boolean>();

    private functionEndsInProduct(fn: ShaderFunction): boolean {
        const known = this.productFunctions.get(fn.name);
        if (known !== undefined) return known;
        this.productFunctions.set(fn.name, true);
        const values = new Map<string, ShaderExpression[]>();
        const returned: ShaderExpression[] = [];
        forEachShaderStatement(fn.statements, (statement) => {
            if (
                (statement.kind === "let" ||
                    statement.kind === "const" ||
                    statement.kind === "var") &&
                statement.value
            )
                values.set(statement.name, [
                    ...(values.get(statement.name) ?? []),
                    statement.value,
                ]);
            else if (statement.kind === "assign") {
                const root = rootPathName(statement.target);
                if (root !== undefined)
                    values.set(root, [
                        ...(values.get(root) ?? []),
                        statement.operator === undefined
                            ? statement.value
                            : // A compound product assignment ends in one too.
                              {
                                  kind: "binary",
                                  operator:
                                      statement.operator === "*=" ? "*" : "+",
                                  left: statement.target,
                                  right: statement.value,
                              },
                    ]);
            } else if (statement.kind === "return" && statement.value)
                returned.push(statement.value);
        });
        const visiting = new Set<string>();
        const local = (name: string): boolean => {
            const defined = values.get(name);
            // A parameter passes its argument through unseen.
            if (!defined)
                return fn.parameters.some(
                    (parameter) => parameter.name === name,
                );
            if (visiting.has(name)) return false;
            visiting.add(name);
            const product = defined.some((value) =>
                this.endsInProduct(value, local),
            );
            visiting.delete(name);
            return product;
        };
        const product = returned.some((value) =>
            this.endsInProduct(value, local),
        );
        this.productFunctions.set(fn.name, product);
        return product;
    }

    private localEndsInProduct = (name: string): boolean => {
        const known = this.productLocals.get(name);
        if (known !== undefined) return known;
        this.productLocals.set(name, false);
        const product = (this.definitions.get(name) ?? []).some(({ value }) =>
            // A write that states no whole value may have multiplied.
            value === undefined
                ? false
                : this.endsInProduct(value, this.localEndsInProduct),
        );
        const compound = (this.definitions.get(name) ?? []).some(
            ({ node, value }) =>
                value === undefined &&
                node.statement.kind !== "var" &&
                node.statement.kind !== "let" &&
                node.statement.kind !== "const",
        );
        this.productLocals.set(name, product || compound);
        return product || compound;
    };

    // ------------------------------------------------------------- the cut

    private keepBranches(node: StageNode): void {
        for (let branch = node.parent; branch; branch = branch.parent) {
            // Past a branch that drops the instance, only its other arm is drawn.
            if (
                branch.keptCondition ||
                branch.statement.kind !== "if" ||
                this.alwaysCulls(branch.then) ||
                this.alwaysCulls(branch.otherwise)
            )
                continue;
            branch.keptCondition = this.cut(
                branch.statement.condition,
                "value",
                branch,
                false,
            );
        }
    }

    /**
     * Keeps a local's own statements in the staged vertex stage. A cheap
     * local is repeated whole; any other keeps its last operation there and
     * takes that operation's operands from the instance stage.
     */
    private replicate(name: string): void {
        if (this.replicated.has(name)) return;
        this.replicated.add(name);
        for (const { node, value } of this.definitions.get(name) ?? []) {
            if (node.kept) continue;
            const { statement } = node;
            if (
                value &&
                (statement.kind === "let" ||
                    statement.kind === "var" ||
                    statement.kind === "assign")
            ) {
                node.kept = {
                    ...statement,
                    value: this.cut(value, "additive", node, false),
                };
            } else {
                // A `const`, whose value no payload record can state, a
                // declaration without a value, a partial write or a loop:
                // kept as written, with every local it reads kept beside it.
                node.kept = statement;
                for (const local of this.localsRead(
                    statementListExpressions([statement]),
                ))
                    this.replicate(local);
            }
            this.keepBranches(node);
        }
    }

    /**
     * An untainted operand of work the staged vertex stage keeps, as that
     * stage reads it: repeated when it costs next to nothing, otherwise
     * captured from the instance stage -- at the operand itself, or at its
     * own operands where its type cannot ride the payload, its product
     * would lose the addition that may fuse with it, or it may fault ahead
     * of the per-vertex control flow that guards it.
     */
    private cut(
        expression: ShaderExpression,
        use: Use,
        at: StageNode,
        /** Per-vertex control flow decides whether the operand is evaluated. */
        guarded: boolean,
    ): ShaderExpression {
        if (this.isFree(expression)) {
            for (const name of this.localsRead([expression]))
                this.replicate(name);
            return expression;
        }
        // A vector built from parts carries no more than its parts do.
        if (
            expression.kind === "construct" &&
            vectorType(expression.type) !== undefined
        )
            return {
                ...expression,
                arguments: expression.arguments.map((argument) =>
                    this.cut(argument, use, at, guarded),
                ),
            };
        const type = this.typeOf(expression);
        const width = payloadWidth(type);
        const fuses =
            use === "additive" &&
            this.endsInProduct(expression, this.localEndsInProduct);
        // The instance stage evaluates a capture for every instance that
        // reaches `at`, whatever a vertex of it would have decided.
        const speculative = guarded && this.mayFault(expression);
        if (width > 0 && !fuses && !speculative)
            return this.capture(expression, type!, at);
        return this.descend(expression, use, at, guarded);
    }

    /** Keeps an operation in the vertex stage and cuts at its operands. */
    private descend(
        expression: ShaderExpression,
        use: Use,
        at: StageNode,
        guarded: boolean,
    ): ShaderExpression {
        switch (expression.kind) {
            case "number":
                return expression;
            case "path": {
                const root = expression.parts[0]!;
                if (this.locals.has(root)) this.replicate(root);
                return expression;
            }
            case "member":
                return {
                    ...expression,
                    expression: this.cut(
                        expression.expression,
                        use,
                        at,
                        guarded,
                    ),
                };
            case "index":
                return {
                    ...expression,
                    expression: this.cut(
                        expression.expression,
                        use,
                        at,
                        guarded,
                    ),
                    index: this.cut(expression.index, "value", at, guarded),
                };
            case "unary":
                return {
                    ...expression,
                    operand: this.cut(
                        expression.operand,
                        expression.operator === "-" ? use : "value",
                        at,
                        guarded,
                    ),
                };
            case "binary": {
                const operand = this.operandUse(expression.operator);
                const shortCircuit =
                    expression.operator === "&&" ||
                    expression.operator === "||";
                return {
                    ...expression,
                    left: this.cut(expression.left, operand, at, guarded),
                    right: this.cut(
                        expression.right,
                        operand,
                        at,
                        guarded || shortCircuit,
                    ),
                };
            }
            case "construct":
            case "call": {
                const operand = this.argumentUse(expression);
                return {
                    ...expression,
                    arguments: expression.arguments.map((argument) =>
                        this.cut(argument, operand, at, guarded),
                    ),
                };
            }
        }
    }

    /**
     * Whether evaluating an expression can fault where the source did not
     * reach it: an index the source may have bounded -- any into a storage
     * buffer, any other that is not a literal -- or an integer division
     * whose divisor it may have tested. Native stages run without the
     * bounds checks WGSL otherwise implies.
     */
    private mayFault(expression: ShaderExpression): boolean {
        return expressionSome(expression, (node) => {
            switch (node.kind) {
                case "index":
                    return (
                        integerValue(node.index) === undefined ||
                        this.source.globals.get(
                            rootPathName(node.expression) ?? "",
                        )?.kind === "storage"
                    );
                case "binary":
                    // Either operand being a float makes the division one.
                    return (
                        (node.operator === "/" || node.operator === "%") &&
                        !this.isFloat(node.left) &&
                        !this.isFloat(node.right) &&
                        !((integerValue(node.right) ?? 0) > 0)
                    );
                case "call":
                    return (
                        this.functions.has(node.name) &&
                        this.functionMayFault(node.name)
                    );
                default:
                    return false;
            }
        });
    }

    private readonly faultingFunctions = new Map<string, boolean>();

    private functionMayFault(name: string): boolean {
        const known = this.faultingFunctions.get(name);
        if (known !== undefined) return known;
        // A recursive reach cannot be WGSL; read it as faulting rather than loop.
        this.faultingFunctions.set(name, true);
        const fn = this.functions.get(name)!;
        const outer = this.helperTypes;
        const types = new Map<string, string | undefined>(
            fn.parameters.map((parameter) => [
                parameter.name,
                normalizeType(parameter.type),
            ]),
        );
        this.helperTypes = types;
        let faults = false;
        forEachShaderStatement(fn.statements, (statement) => {
            faults ||= statementExpressions(statement).some((expression) =>
                this.mayFault(expression),
            );
            if (
                statement.kind !== "let" &&
                statement.kind !== "const" &&
                statement.kind !== "var"
            )
                return;
            const type = statement.type
                ? normalizeType(statement.type)
                : statement.value
                  ? this.concrete(this.typeOf(statement.value))
                  : undefined;
            // A name the helper declares twice has no one type here.
            types.set(
                statement.name,
                types.has(statement.name) ? undefined : type,
            );
        });
        this.helperTypes = outer;
        this.faultingFunctions.set(name, faults);
        return faults;
    }

    private isFloat(expression: ShaderExpression): boolean {
        const type = this.typeOf(expression);
        const element =
            vectorType(type)?.element ?? (matrixType(type) ? "f32" : type);
        return element === "f32" || element === "abstract-float";
    }

    private operandUse(operator: string): Use {
        return operator === "+" || operator === "-" || operator === "%"
            ? "additive"
            : "value";
    }

    private argumentUse(
        expression: Extract<ShaderExpression, { kind: "call" | "construct" }>,
    ): Use {
        if (expression.kind === "construct") return "value";
        return this.functions.has(expression.name) ||
            additiveBuiltins.has(expression.name)
            ? "additive"
            : "value";
    }

    /** The capture of `expression` before `at`, shared with an earlier one that still holds. */
    private capture(
        expression: ShaderExpression,
        type: string,
        at: StageNode,
    ): ShaderExpression {
        const key = expressionKey(expression);
        const reads = this.localsRead([expression]);
        const existing = this.captures.find(
            (candidate) =>
                candidate.key === key && this.stillHolds(candidate, at),
        );
        const capture =
            existing ??
            (() => {
                const created: Capture = {
                    key,
                    expression,
                    type,
                    width: payloadWidth(type),
                    at,
                    reads,
                    read: { kind: "path", parts: [] },
                    variable: `${this.prefix}Cut${this.captures.length}`,
                    record: 0,
                    lane: 0,
                };
                this.captures.push(created);
                at.captures.push(created);
                return created;
            })();
        return type === "bool"
            ? {
                  kind: "binary",
                  operator: ">",
                  left: capture.read,
                  right: number("0.5"),
              }
            : capture.read;
    }

    /**
     * Whether a capture taken before `capture.at` is still the value at
     * `at`: taken on every path that reaches `at`, with nothing it reads
     * written in between.
     */
    private stillHolds(capture: Capture, at: StageNode): boolean {
        if (capture.at.order > at.order) return false;
        let scope: StageNode | undefined = at;
        while (scope && scope.siblings !== capture.at.siblings)
            scope = scope.parent;
        if (!scope) return false;
        for (const name of capture.reads)
            for (const { node } of this.definitions.get(name) ?? [])
                if (node.order >= capture.at.order && node.order < at.order)
                    return false;
        return true;
    }

    /** Rewrites per-vertex work: every maximal untainted operand is cut. */
    private keepExpression(
        expression: ShaderExpression,
        use: Use,
        at: StageNode,
        /** Per-vertex control flow decides whether the expression is evaluated. */
        guarded: boolean,
    ): ShaderExpression {
        if (!this.isTainted(expression))
            return this.cut(expression, use, at, guarded);
        switch (expression.kind) {
            case "number":
            case "path":
                return expression;
            case "member":
                return {
                    ...expression,
                    expression: this.keepExpression(
                        expression.expression,
                        use,
                        at,
                        guarded,
                    ),
                };
            case "index":
                return {
                    ...expression,
                    expression: this.keepExpression(
                        expression.expression,
                        use,
                        at,
                        guarded,
                    ),
                    index: this.keepExpression(
                        expression.index,
                        "value",
                        at,
                        guarded,
                    ),
                };
            case "unary":
                return {
                    ...expression,
                    operand: this.keepExpression(
                        expression.operand,
                        expression.operator === "-" ? use : "value",
                        at,
                        guarded,
                    ),
                };
            case "binary": {
                const operand = this.operandUse(expression.operator);
                // A short circuit evaluates its right operand only where its
                // left one, read per vertex here, lets it.
                const shortCircuit =
                    expression.operator === "&&" ||
                    expression.operator === "||";
                return {
                    ...expression,
                    left: this.keepExpression(
                        expression.left,
                        operand,
                        at,
                        guarded,
                    ),
                    right: this.keepExpression(
                        expression.right,
                        operand,
                        at,
                        guarded || shortCircuit,
                    ),
                };
            }
            case "construct":
            case "call": {
                // A constructor moves its operands on to its own consumer.
                const operand =
                    expression.kind === "construct" &&
                    vectorType(expression.type) !== undefined
                        ? use
                        : this.argumentUse(expression);
                return {
                    ...expression,
                    arguments: expression.arguments.map((argument) =>
                        this.keepExpression(argument, operand, at, guarded),
                    ),
                };
            }
        }
    }

    /** How a statement's target consumes the value written to it. */
    private targetUse(
        target: ShaderExpression,
        operator: string | undefined,
    ): Use {
        if (operator === "+=" || operator === "-=" || operator === "%=")
            return "additive";
        if (operator !== undefined) return "value";
        // A struct's field nothing computes with leaves the stage as written;
        // a local, or a field read again, may be added to by anything after.
        const [local, member] = memberPath(target) ?? [];
        return local !== undefined &&
            member !== undefined &&
            this.locals.has(local) &&
            this.structs.has(this.localType(local) ?? "") &&
            !this.wholeReads.has(local) &&
            !this.memberReads.has(`${local}.${member}`)
            ? "value"
            : "additive";
    }

    private keepStatements(
        statements: Statements,
        at: StageNode,
        guarded: boolean,
    ): ShaderStatement[] {
        return statements.map((statement) =>
            this.keepStatement(statement, at, guarded),
        );
    }

    private keepStatement(
        statement: ShaderStatement,
        at: StageNode,
        /** Per-vertex control flow decides whether the statement runs. */
        guarded: boolean,
    ): ShaderStatement {
        const value = (expression: ShaderExpression, use: Use = "value") =>
            this.keepExpression(expression, use, at, guarded);
        // The body of per-vertex control flow runs only where a vertex lets it.
        const body = (statements: Statements) =>
            this.keepStatements(statements, at, true);
        switch (statement.kind) {
            case "const":
                // A const-expression cannot read a payload record: it stays
                // as written, beside the `const` locals it reads.
                for (const name of this.localsRead([statement.value]))
                    this.replicate(name);
                return statement;
            case "let":
                return {
                    ...statement,
                    value: value(statement.value, "additive"),
                };
            case "var":
                return statement.value
                    ? {
                          ...statement,
                          value: value(statement.value, "additive"),
                      }
                    : statement;
            case "assign":
                return {
                    ...statement,
                    target: this.keepTarget(statement.target, at, guarded),
                    value: value(
                        statement.value,
                        this.targetUse(statement.target, statement.operator),
                    ),
                };
            case "increment":
                return {
                    ...statement,
                    target: this.keepTarget(statement.target, at, guarded),
                };
            case "expression":
                // A call statement stays a call: only its operands are values.
                return {
                    ...statement,
                    value:
                        statement.value.kind === "call"
                            ? {
                                  ...statement.value,
                                  arguments: statement.value.arguments.map(
                                      (argument) => value(argument, "additive"),
                                  ),
                              }
                            : statement.value,
                };
            case "assert":
                return { ...statement, value: value(statement.value) };
            case "return":
                return statement.value
                    ? { ...statement, value: value(statement.value) }
                    : statement;
            case "discard":
            case "break":
            case "continue":
                return statement;
            case "block":
                return {
                    ...statement,
                    statements: this.keepStatements(
                        statement.statements,
                        at,
                        guarded,
                    ),
                };
            case "if":
                return {
                    ...statement,
                    condition: value(statement.condition),
                    statements: body(statement.statements),
                    ...(statement.alternative
                        ? { alternative: body(statement.alternative) }
                        : {}),
                };
            case "for":
                // The header's condition is evaluated once whatever it yields.
                return {
                    ...statement,
                    ...(statement.initializer
                        ? {
                              initializer: this.keepStatement(
                                  statement.initializer,
                                  at,
                                  guarded,
                              ),
                          }
                        : {}),
                    ...(statement.condition
                        ? { condition: value(statement.condition) }
                        : {}),
                    ...(statement.update
                        ? {
                              update: this.keepStatement(
                                  statement.update,
                                  at,
                                  true,
                              ),
                          }
                        : {}),
                    statements: body(statement.statements),
                };
            case "while":
                return {
                    ...statement,
                    condition: value(statement.condition),
                    statements: body(statement.statements),
                };
            case "loop":
                return {
                    ...statement,
                    statements: body(statement.statements),
                    ...(statement.continuing
                        ? { continuing: body(statement.continuing) }
                        : {}),
                    ...(statement.breakIf
                        ? {
                              breakIf: this.keepExpression(
                                  statement.breakIf,
                                  "value",
                                  at,
                                  true,
                              ),
                          }
                        : {}),
                };
            case "switch":
                return {
                    ...statement,
                    selector: value(statement.selector),
                    clauses: statement.clauses.map((clause) => ({
                        ...clause,
                        statements: body(clause.statements),
                    })),
                };
        }
    }

    /** A target keeps its shape; only the indices it is addressed by are values. */
    private keepTarget(
        target: ShaderExpression,
        at: StageNode,
        guarded: boolean,
    ): ShaderExpression {
        switch (target.kind) {
            case "index":
                return {
                    ...target,
                    expression: this.keepTarget(target.expression, at, guarded),
                    index: this.keepExpression(
                        target.index,
                        "value",
                        at,
                        guarded,
                    ),
                };
            case "member":
                return {
                    ...target,
                    expression: this.keepTarget(target.expression, at, guarded),
                };
            default:
                return target;
        }
    }

    /** Decides what the staged vertex stage keeps, in source order. */
    private keepVertexWork(nodes: StageNode[]): void {
        for (const node of nodes) {
            switch (node.kind) {
                case "vertex":
                    node.kept = this.keepStatement(node.statement, node, false);
                    this.keepBranches(node);
                    break;
                case "return":
                    if (node.exit !== "cull") {
                        node.kept = this.keepStatement(
                            node.statement,
                            node,
                            false,
                        );
                        this.keepBranches(node);
                    } else if (this.root.at(-1)?.exit !== "final")
                        // The drop shares its arm with an exit that draws the
                        // instance. The arm is kept without the drop, which no
                        // drawn instance reaches, so the staged vertex stage
                        // falls through there to the entry's last return.
                        refuse(
                            "an arm both drops and draws the instance, and the entry does not end in a return",
                        );
                    break;
                case "scope":
                    this.keepVertexWork(node.then);
                    break;
                case "branch":
                    // An arm that drops every instance never runs for one
                    // the staged vertex stage draws.
                    if (!this.alwaysCulls(node.then))
                        this.keepVertexWork(node.then);
                    if (node.otherwise && !this.alwaysCulls(node.otherwise))
                        this.keepVertexWork(node.otherwise);
                    break;
                case "pure":
                    break;
            }
        }
    }

    private vertexStatements(nodes: StageNode[]): ShaderStatement[] {
        const statements: ShaderStatement[] = [];
        for (const node of nodes) {
            if (node.kind === "scope") {
                const nested = this.vertexStatements(node.then);
                if (nested.length > 0)
                    statements.push({ kind: "block", statements: nested });
                continue;
            }
            if (node.kind !== "branch") {
                if (node.kept) statements.push(node.kept);
                continue;
            }
            const thenCulls = this.alwaysCulls(node.then);
            const otherwiseCulls = this.alwaysCulls(node.otherwise);
            const then = thenCulls ? [] : this.vertexStatements(node.then);
            const otherwise =
                node.otherwise && !otherwiseCulls
                    ? this.vertexStatements(node.otherwise)
                    : [];
            if (thenCulls || otherwiseCulls) {
                // The surviving arm is the one every drawn instance took.
                const taken = thenCulls ? otherwise : then;
                if (taken.length > 0)
                    statements.push({ kind: "block", statements: taken });
                continue;
            }
            if (then.length === 0 && otherwise.length === 0) continue;
            if (!node.keptCondition || node.statement.kind !== "if")
                refuse("a kept branch lost its condition");
            statements.push({
                kind: "if",
                condition: node.keptCondition,
                statements: then,
                ...(otherwise.length > 0 ? { alternative: otherwise } : {}),
            });
        }
        return statements;
    }

    // ------------------------------------------------------ instance stage

    /** Marks what the instance stage has to evaluate: captures, exits and what they read. */
    private markLive(): void {
        const needed = new Set<string>();
        for (const capture of this.captures)
            for (const name of capture.reads) needed.add(name);
        const relevant = (node: StageNode): boolean =>
            node.captures.length > 0 ||
            (node.kind === "return" && node.exit !== "final") ||
            (node.kind === "pure" && node.live) ||
            ((node.kind === "branch" || node.kind === "scope") &&
                (node.then.some(relevant) ||
                    (node.otherwise?.some(relevant) ?? false)));
        let changed = true;
        const need = (expressions: readonly ShaderExpression[]): void => {
            for (const name of this.localsRead(expressions))
                if (!needed.has(name)) {
                    needed.add(name);
                    changed = true;
                }
        };
        while (changed) {
            changed = false;
            for (const node of this.nodes) {
                if (node.kind === "pure" && !node.live) {
                    const { statement } = node;
                    const writes =
                        statement.kind === "let" ||
                        statement.kind === "const" ||
                        statement.kind === "var"
                            ? [statement.name]
                            : [...writtenNames([statement])];
                    if (writes.some((name) => needed.has(name))) {
                        node.live = true;
                        changed = true;
                        need(statementListExpressions([statement]));
                    }
                } else if (
                    node.kind === "branch" &&
                    !node.live &&
                    relevant(node) &&
                    node.statement.kind === "if"
                ) {
                    node.live = true;
                    changed = true;
                    need([node.statement.condition]);
                }
            }
        }
    }

    private resultExpression(keep: boolean): ShaderExpression {
        const records: ShaderExpression[] = [];
        for (let record = 0; record < this.payloadCount; ++record) {
            const lanes = this.captures
                .filter((capture) => capture.record === record)
                .sort((left, right) => left.lane - right.lane);
            const used = lanes.reduce((sum, { width }) => sum + width, 0);
            records.push({
                kind: "construct",
                type: "vec4<f32>",
                arguments: [
                    ...lanes.map((capture) => path(capture.variable)),
                    ...Array.from({ length: 4 - used }, () => number("0.0")),
                ],
            });
        }
        return {
            kind: "call",
            name: this.resultName,
            arguments: [path(keep ? "true" : "false"), ...records],
        };
    }

    private stageStatements(nodes: StageNode[]): ShaderStatement[] {
        const statements: ShaderStatement[] = [];
        for (const node of nodes) {
            for (const capture of node.captures)
                statements.push({
                    kind: "assign",
                    target: path(capture.variable),
                    value:
                        capture.type === "bool"
                            ? {
                                  kind: "call",
                                  name: "select",
                                  arguments: [
                                      number("0.0"),
                                      number("1.0"),
                                      capture.expression,
                                  ],
                              }
                            : capture.expression,
                });
            switch (node.kind) {
                case "pure":
                    if (node.live) statements.push(node.statement);
                    break;
                case "return":
                    if (node.exit !== "final")
                        statements.push({
                            kind: "return",
                            value: this.resultExpression(node.exit === "keep"),
                        });
                    break;
                case "branch": {
                    if (!node.live || node.statement.kind !== "if") break;
                    const then = this.stageStatements(node.then);
                    const otherwise = node.otherwise
                        ? this.stageStatements(node.otherwise)
                        : [];
                    statements.push({
                        kind: "if",
                        condition: node.statement.condition,
                        statements: then,
                        ...(otherwise.length > 0
                            ? { alternative: otherwise }
                            : {}),
                    });
                    break;
                }
                case "scope": {
                    const nested = this.stageStatements(node.then);
                    if (nested.length > 0)
                        statements.push({ kind: "block", statements: nested });
                    break;
                }
                case "vertex":
                    break;
            }
        }
        return statements;
    }

    // ---------------------------------------------------------------- plan

    private payloadCount = 0;

    private get resultName(): string {
        return `${this.prefix}Result`;
    }

    /** First-fit by decreasing width: lanes of one value stay in one record. */
    private pack(): void {
        const free: number[] = [];
        const order = [...this.captures].sort(
            (left, right) => right.width - left.width,
        );
        for (const capture of order) {
            let record = free.findIndex((lanes) => lanes >= capture.width);
            if (record < 0) {
                record = free.length;
                free.push(4);
            }
            capture.record = record;
            capture.lane = 4 - free[record]!;
            free[record]! -= capture.width;
        }
        this.payloadCount = free.length;
    }

    plan(): InstanceStagePlan {
        this.computeTaint();
        this.root = this.classify(this.entry.statements, undefined);
        this.classifyExits();
        this.keepVertexWork(this.root);
        if (this.captures.length === 0)
            refuse("no instance-invariant value crosses into per-vertex work");
        this.pack();
        if (this.payloadCount > instanceStagePayloadLimit)
            refuse(
                `the cut takes ${this.payloadCount} payload records; a stage carries at most ${instanceStagePayloadLimit}`,
            );
        const attributes = this.source.attributeCount + this.payloadCount;
        if (attributes > instanceStageAttributeLimit)
            refuse(
                `the staged vertex stage would read ${attributes} attributes; a pipeline binds at most ${instanceStageAttributeLimit}`,
            );
        const reserved = new Set(this.source.reservedLocations);
        const payloadLocations: number[] = [];
        for (
            let location = 0;
            payloadLocations.length < this.payloadCount;
            ++location
        )
            if (!reserved.has(location)) payloadLocations.push(location);
        const payloadMembers = payloadLocations.map(
            (_, record) => `${this.prefix}${record}`,
        );
        for (const capture of this.captures)
            capture.read.parts = [
                this.inputName,
                payloadMembers[capture.record]!,
                ...(capture.width === 4
                    ? []
                    : [
                          "xyzw".slice(
                              capture.lane,
                              capture.lane + capture.width,
                          ),
                      ]),
            ];
        const vertexStatements = this.vertexStatements(this.root);
        this.markLive();
        const functions = this.source.module.functions ?? [];
        const body: ShaderStatement[] = [
            ...this.captures.map((capture): ShaderStatement => ({
                kind: "var",
                name: capture.variable,
                type: payloadWidth(capture.type) === 1 ? "f32" : capture.type,
            })),
            ...this.stageStatements(this.root),
            { kind: "return", value: this.resultExpression(true) },
        ];
        const hoisted = this.statementsCost(body);
        if (
            hoisted.textureFetches === 0 &&
            hoisted.transcendentals < hoistedTranscendentalThreshold
        )
            refuse(
                `the instance stage would hoist ${hoisted.transcendentals} transcendental calls and no texture fetch`,
            );
        // A stage that still fetches per vertex keeps the cost a split removes
        // and pays the payload records on top of it.
        const residual = this.statementsCost(vertexStatements);
        if (residual.textureFetches > 0)
            refuse(
                `the staged vertex stage would keep ${residual.textureFetches} of its texture fetches per vertex`,
            );
        const instanceMembers = this.inputStruct.members.filter(
            (member) =>
                this.source.instanceAttributes.has(member.name) &&
                statementListExpressions(body).some((expression) =>
                    expressionSome(
                        expression,
                        (node) =>
                            node.kind === "path" &&
                            node.parts[0] === this.inputName &&
                            node.parts[1] === member.name,
                    ),
                ),
        );
        const recordMembers = payloadMembers.map(
            (_, record) => `record${record}`,
        );
        const stageFunctions = reachedFunctions(body, functions);
        const stageGlobals = new Set<string>();
        for (const statements of [
            body,
            ...stageFunctions.map((fn) => fn.statements),
        ])
            for (const expression of statementListExpressions(statements))
                expressionSome(expression, (node) => {
                    if (
                        node.kind === "path" &&
                        this.source.globals.has(node.parts[0]!)
                    )
                        stageGlobals.add(node.parts[0]!);
                    return false;
                });
        return {
            payloadCount: this.payloadCount,
            payloadLocations,
            payloadMembers,
            cuts: this.captures.map((capture) => ({
                source: capture.key,
                width: capture.width,
                record: capture.record,
                lane: capture.lane,
            })),
            culledReturns: this.culledReturns,
            vertexStatements,
            vertexFunctions: reachedFunctions(vertexStatements, functions),
            stageFunction: {
                name: `${this.prefix}Evaluate`,
                parameters: [
                    { name: this.inputName, type: `${this.prefix}Input` },
                ],
                returnType: this.resultName,
                statements: body,
            },
            stageInput: {
                name: `${this.prefix}Input`,
                members: instanceMembers.map(({ name, type }) => ({
                    name,
                    type,
                })),
            },
            stageResult: {
                name: this.resultName,
                members: [
                    { name: "keep", type: "bool" },
                    ...recordMembers.map((name) => ({
                        name,
                        type: "vec4<f32>",
                    })),
                ],
            },
            stageFunctions,
            stageGlobals: [...stageGlobals],
            keepMember: "keep",
            recordMembers,
            recordsName: `${this.prefix}Records`,
            entryName: `${this.prefix}Main`,
            hoisted,
            residual,
        };
    }
}

/** A structural key for an expression: equal keys evaluate alike from equal locals. */
function expressionKey(expression: ShaderExpression): string {
    switch (expression.kind) {
        case "number":
            return expression.value;
        case "path":
            return expression.parts.join(".");
        case "member":
            return `(${expressionKey(expression.expression)}).${expression.member}`;
        case "index":
            return `${expressionKey(expression.expression)}[${expressionKey(expression.index)}]`;
        case "unary":
            return `${expression.operator}(${expressionKey(expression.operand)})`;
        case "binary":
            return `(${expressionKey(expression.left)} ${expression.operator} ${expressionKey(expression.right)})`;
        case "construct":
            return `${expression.type}(${expression.arguments.map(expressionKey).join(", ")})`;
        case "call":
            return `${expression.name}(${expression.arguments.map(expressionKey).join(", ")})`;
    }
}

/**
 * Splits an instanced vertex stage into its instance stage and its staged
 * vertex stage, or says why the stage keeps its one vertex stage.
 */
export function planInstanceStage(
    source: InstanceStageSource,
): InstanceStageResult {
    try {
        return { plan: new InstanceStagePlanner(source).plan() };
    } catch (error) {
        if (error instanceof Refusal) return { refusal: error.message };
        throw error;
    }
}

/** Where one instance attribute's value lives in the instance records a cull pass reads. */
export type InstanceRecordSource =
    { record: "matrix"; column: number } | { record: "color" };

/** A cull module's compute entry, extended to run the instance stage. */
export interface InstanceCullEntry {
    /** The cull module without its compute entry points, as it was written. */
    declarations: string;
    /** The module-scope names those declarations take. */
    names: string[];
    /** The first bind group the cull module leaves free. */
    freeGroup: number;
    /** The buffers the cull module declares, by the class a compute stage binds them in. */
    buffers: { uniform: number; readOnly: number; writable: number };
    /** The entry's parameter list, as it was written. */
    parameters: string;
    workgroupSize: number[];
    statements: ShaderStatement[];
}

export type InstanceCullResult =
    | { entry: InstanceCullEntry; refusal?: undefined }
    | { entry?: undefined; refusal: string };

type InstanceRecord = InstanceRecordSource["record"];

/** Whether `expression` reads `member` of the bare name `name`. */
function readsMember(
    expression: ShaderExpression,
    name: string,
    member: string,
): boolean {
    return expression.kind === "path"
        ? expression.parts.length === 2 &&
              expression.parts[0] === name &&
              expression.parts[1] === member
        : expression.kind === "member" &&
              expression.member === member &&
              readsName(expression.expression, name);
}

function readsName(expression: ShaderExpression, name: string): boolean {
    return (
        expression.kind === "path" &&
        expression.parts.length === 1 &&
        expression.parts[0] === name
    );
}

/**
 * Rewrites every identifier reference in `statements` through `rename`.
 * Returns `undefined` when an unhandled statement kind (e.g. a loop) would
 * leave nested references unrenamed.
 */
function renameCullIdentifiers(
    statements: readonly ShaderStatement[],
    rename: ReadonlyMap<string, string>,
): ShaderStatement[] | undefined {
    if (rename.size === 0) return [...statements];
    const mapExpr = (expression: ShaderExpression): ShaderExpression =>
        mapShaderExpression(expression, (node) => {
            if (node.kind !== "path" || node.parts.length === 0) return node;
            const mapped = rename.get(node.parts[0]!);
            return mapped === undefined
                ? node
                : { kind: "path", parts: [mapped, ...node.parts.slice(1)] };
        });
    const mapList = (
        list: readonly ShaderStatement[],
    ): ShaderStatement[] | undefined => {
        const out: ShaderStatement[] = [];
        for (const item of list) {
            const mapped = mapStmt(item);
            if (!mapped) return undefined;
            out.push(mapped);
        }
        return out;
    };
    const mapStmt = (
        statement: ShaderStatement,
    ): ShaderStatement | undefined => {
        switch (statement.kind) {
            case "let":
            case "const":
                return { ...statement, value: mapExpr(statement.value) };
            case "var":
                return statement.value
                    ? { ...statement, value: mapExpr(statement.value) }
                    : statement;
            case "assign":
                return {
                    ...statement,
                    target: mapExpr(statement.target),
                    value: mapExpr(statement.value),
                };
            case "increment":
                return { ...statement, target: mapExpr(statement.target) };
            case "expression":
                return { ...statement, value: mapExpr(statement.value) };
            case "return":
                return statement.value
                    ? { ...statement, value: mapExpr(statement.value) }
                    : statement;
            case "block": {
                const body = mapList(statement.statements);
                return body ? { ...statement, statements: body } : undefined;
            }
            case "if": {
                const thenArm = mapList(statement.statements);
                const elseArm = statement.alternative
                    ? mapList(statement.alternative)
                    : undefined;
                if (!thenArm || (statement.alternative && !elseArm))
                    return undefined;
                return {
                    ...statement,
                    condition: mapExpr(statement.condition),
                    statements: thenArm,
                    ...(elseArm ? { alternative: elseArm } : {}),
                };
            }
            default:
                return undefined;
        }
    };
    return mapList(statements);
}

/**
 * Replaces sentinel returns (`return <sentinel>;`) inside a helper's pre-append
 * statements with void `return;` statements for entry-point inlining. Returns
 * `undefined` if any return carries a value other than `sentinel`.
 */
function rewriteSentinelReturns(
    statements: readonly ShaderStatement[],
    sentinel: string | undefined,
): { statements: ShaderStatement[]; sentinel: string | undefined } | undefined {
    let matchedSentinel = sentinel;
    const visit = (
        list: readonly ShaderStatement[],
    ): ShaderStatement[] | undefined => {
        const out: ShaderStatement[] = [];
        for (const statement of list) {
            if (statement.kind === "return") {
                if (statement.value?.kind !== "number") return undefined;
                if (
                    matchedSentinel !== undefined &&
                    statement.value.value !== matchedSentinel
                )
                    return undefined;
                matchedSentinel = statement.value.value;
                out.push({ kind: "return" });
            } else if (statement.kind === "if") {
                const thenArm = visit(statement.statements);
                const elseArm = statement.alternative
                    ? visit(statement.alternative)
                    : undefined;
                if (!thenArm || (statement.alternative && !elseArm))
                    return undefined;
                out.push({
                    ...statement,
                    statements: thenArm,
                    ...(elseArm ? { alternative: elseArm } : {}),
                });
            } else if (statement.kind === "block") {
                const body = visit(statement.statements);
                if (!body) return undefined;
                out.push({ ...statement, statements: body });
            } else if (
                statementsSome([statement], (s) => s.kind === "return")
            ) {
                return undefined;
            } else {
                out.push(statement);
            }
        }
        return out;
    };
    const rewritten = visit(statements);
    return rewritten
        ? { statements: rewritten, sentinel: matchedSentinel }
        : undefined;
}

/**
 * Expands a cull entry that delegates compaction to a single-parameter module
 * helper (`compact(i)` -> output index or sentinel), returning the flattened
 * entry statements and the inlined helper declaration.
 */
function expandCullEntry(
    statements: readonly ShaderStatement[],
    helpers: ReadonlyMap<string, WgslFunctionDeclaration>,
    instanceName: string,
): {
    statements: readonly ShaderStatement[];
    inlinedHelper?: WgslFunctionDeclaration;
} {
    if (
        statements.some(
            (statement) =>
                statement.kind === "let" &&
                expressionSome(
                    statement.value,
                    (node) => node.kind === "call" && node.name === "atomicAdd",
                ),
        )
    )
        return { statements };

    let callIndex = -1;
    let helperName: string | undefined;
    let boundOutput: string | undefined;
    let sentinel: string | undefined;
    let trailing: readonly ShaderStatement[] = [];

    const last = statements.at(-1);
    const prev = statements.at(-2);
    if (
        last?.kind === "expression" &&
        last.value.kind === "call" &&
        last.value.arguments.length === 1 &&
        readsName(last.value.arguments[0]!, instanceName)
    ) {
        callIndex = statements.length - 1;
        helperName = last.value.name;
    } else if (
        prev?.kind === "let" &&
        prev.value.kind === "call" &&
        prev.value.arguments.length === 1 &&
        readsName(prev.value.arguments[0]!, instanceName) &&
        last?.kind === "if" &&
        !last.alternative &&
        last.condition.kind === "binary" &&
        last.condition.operator === "!=" &&
        readsName(last.condition.left, prev.name) &&
        last.condition.right.kind === "number"
    ) {
        callIndex = statements.length - 2;
        helperName = prev.value.name;
        boundOutput = prev.name;
        sentinel = last.condition.right.value;
        trailing = last.statements;
    }

    const helper = helperName ? helpers.get(helperName) : undefined;
    if (!helper || helper.parameters.length !== 1) return { statements };
    const paramName = helper.parameters[0]!.name;
    const helperBody =
        paramName === instanceName
            ? helper.statements
            : renameCullIdentifiers(
                  helper.statements,
                  new Map([[paramName, instanceName]]),
              );
    if (!helperBody) return { statements };
    const append = helperBody.findIndex(
        (statement) =>
            statement.kind === "let" &&
            expressionSome(
                statement.value,
                (node) => node.kind === "call" && node.name === "atomicAdd",
            ),
    );
    const output = helperBody[append];
    const finalReturn = helperBody.at(-1);
    if (
        output?.kind !== "let" ||
        finalReturn?.kind !== "return" ||
        !finalReturn.value ||
        !readsName(finalReturn.value, output.name)
    )
        return { statements };
    const preAppend = rewriteSentinelReturns(
        helperBody.slice(0, append),
        sentinel,
    );
    if (!preAppend) return { statements };
    const postHelper = helperBody.slice(append + 1, -1);
    if (statementsSome(postHelper, (s) => s.kind === "return"))
        return { statements };
    const renamedTrailing =
        boundOutput && boundOutput !== output.name
            ? renameCullIdentifiers(
                  trailing,
                  new Map([[boundOutput, output.name]]),
              )
            : trailing;
    if (!renamedTrailing) return { statements };
    return {
        statements: [
            ...statements.slice(0, callIndex),
            ...preAppend.statements,
            output,
            ...postHelper,
            ...renamedTrailing,
        ],
        inlinedHelper: helper,
    };
}

/** Whether a post-append statement only mutates a local record alias (e.g. VAT source-slot tagging). */
function mutatesOnlyAliases(
    statement: ShaderStatement,
    aliases: ReadonlySet<string>,
): boolean {
    if (
        statement.kind === "assign" &&
        statement.target.kind === "index" &&
        rootPathName(statement.target) !== undefined &&
        aliases.has(rootPathName(statement.target)!)
    )
        return true;
    if (statement.kind === "if")
        return (
            statement.statements.every((s) => mutatesOnlyAliases(s, aliases)) &&
            (statement.alternative?.every((s) =>
                mutatesOnlyAliases(s, aliases),
            ) ??
                true)
        );
    return false;
}

/**
 * Extends the compute entry of a cull module to run an instance stage.
 *
 * The cull module stays the owner of what is visible and of how a survivor
 * is appended: its declarations are kept as written, and its entry is read
 * by shape -- the invocation index, the atomic append that yields the output
 * index, and the record copies after it (directly or through a compaction
 * helper such as `compact(i)`). The instance stage runs between the
 * visibility test and the append, so an instance it drops takes no output
 * slot, and its payload records are written beside the copied ones.
 */
export function composeInstanceCull(
    cullSource: string,
    plan: InstanceStagePlan,
    /** The record each instance attribute is read from. */
    sources: ReadonlyMap<string, InstanceRecordSource>,
    /** Whether the instances carry a colour record the entry has to copy. */
    colors: boolean,
): InstanceCullResult {
    const syntax = reflectWgslModule(cullSource);
    const entries = wgslEntryPoints(syntax, "compute");
    const helpers = new Map<string, WgslFunctionDeclaration>();
    const names: string[] = [];
    const records = new Map<string, InstanceRecord>();
    const buffers = { uniform: 0, readOnly: 0, writable: 0 };
    let freeGroup = 0;
    for (const declaration of syntax.declarations) {
        if (entries.some((entry) => entry === declaration)) continue;
        if (declaration.kind === "fn")
            helpers.set(declaration.name, declaration);
        if ("name" in declaration) names.push(declaration.name);
        if (declaration.kind !== "var") continue;
        if (declaration.addressSpace === "uniform") ++buffers.uniform;
        else if (declaration.addressSpace === "storage")
            ++buffers[
                declaration.accessMode === "read_write"
                    ? "writable"
                    : "readOnly"
            ];
        const group = wgslAttributeInteger(declaration.attributes, "group");
        if (group !== undefined) freeGroup = Math.max(freeGroup, group + 1);
        if (declaration.type?.text === "array<mat4x4<f32>>")
            records.set(declaration.name, "matrix");
        else if (declaration.type?.text === "array<vec4<f32>>")
            records.set(declaration.name, "color");
    }
    for (const entry of entries) {
        const workgroupSize = wgslWorkgroupSize(entry);
        const invocation = entry.parameters.find(({ attributes }) =>
            attributes.some(
                ({ name, arguments: [builtin] }) =>
                    name === "builtin" &&
                    builtin !== undefined &&
                    readsName(builtin, "global_invocation_id"),
            ),
        );
        const instance = entry.statements.find(
            (statement) =>
                statement.kind === "let" &&
                invocation !== undefined &&
                readsMember(statement.value, invocation.name, "x"),
        );
        if (!workgroupSize || instance?.kind !== "let") continue;
        const expanded = expandCullEntry(
            entry.statements,
            helpers,
            instance.name,
        );
        const entryStatements = expanded.statements;
        const append = entryStatements.findIndex(
            (statement) =>
                statement.kind === "let" &&
                expressionSome(
                    statement.value,
                    (node) => node.kind === "call" && node.name === "atomicAdd",
                ),
        );
        const output = entryStatements[append];
        if (output?.kind !== "let") continue;
        // Track pre-append locals initialized from a source record (`var instance = srcMatrices[i]`).
        const aliases = new Map<string, string>();
        for (const statement of entryStatements.slice(0, append)) {
            if (
                (statement.kind === "let" || statement.kind === "var") &&
                statement.value?.kind === "index" &&
                statement.value.expression.kind === "path" &&
                statement.value.expression.parts.length === 1 &&
                readsName(statement.value.index, instance.name) &&
                records.has(statement.value.expression.parts[0]!)
            )
                aliases.set(
                    statement.name,
                    statement.value.expression.parts[0]!,
                );
        }
        const aliasNames = new Set(aliases.keys());
        // Everything after the append has to be a copy of one record (directly or
        // via a pre-append alias) or a local-only transform of an aliased record.
        const copied = new Map<InstanceRecord, string>();
        const copies = entryStatements.slice(append + 1);
        const recognized = copies.every((copy) => {
            if (mutatesOnlyAliases(copy, aliasNames)) return true;
            if (
                copy.kind !== "assign" ||
                copy.operator !== undefined ||
                copy.target.kind !== "index" ||
                !readsName(copy.target.index, output.name)
            )
                return false;
            let source: string | undefined;
            if (
                copy.value.kind === "index" &&
                copy.value.expression.kind === "path" &&
                copy.value.expression.parts.length === 1 &&
                readsName(copy.value.index, instance.name)
            ) {
                source = copy.value.expression.parts[0]!;
            } else if (
                copy.value.kind === "path" &&
                copy.value.parts.length === 1
            ) {
                source = aliases.get(copy.value.parts[0]!);
            }
            const record = source ? records.get(source) : undefined;
            if (!record || !source || copied.has(record)) return false;
            copied.set(record, source);
            return true;
        });
        if (
            !recognized ||
            !copied.has("matrix") ||
            copied.has("color") !== colors
        )
            continue;
        const record = (kind: InstanceRecord): ShaderExpression => ({
            kind: "index",
            expression: path(copied.get(kind)!),
            index: path(instance.name),
        });
        const inputs: ShaderExpression[] = [];
        for (const member of plan.stageInput.members) {
            const source = sources.get(member.name);
            if (!source || !copied.has(source.record))
                return {
                    refusal: `the cull entry copies no record for instance attribute '${member.name}'`,
                };
            inputs.push(
                source.record === "matrix"
                    ? {
                          kind: "index",
                          expression: record("matrix"),
                          index: number(String(source.column)),
                      }
                    : record("color"),
            );
        }
        const keptNames = expanded.inlinedHelper
            ? names.filter((name) => name !== expanded.inlinedHelper!.name)
            : names;
        const taken = new Set([
            ...keptNames,
            ...declaredLocalNames(entryStatements),
            ...entry.parameters.map(({ name }) => name),
        ]);
        let stage = "instanceStage";
        while (taken.has(stage)) stage = `${stage}_`;
        const first = entry.parameters[0];
        return {
            entry: {
                declarations: syntax.declarations
                    .filter(
                        (declaration) =>
                            declaration !== expanded.inlinedHelper &&
                            !entries.some((entry) => entry === declaration),
                    )
                    .map(({ start, end }) => cullSource.slice(start, end))
                    .join("\n"),
                names: keptNames,
                freeGroup,
                buffers,
                parameters: first
                    ? cullSource.slice(
                          first.start,
                          entry.parameters.at(-1)!.end,
                      )
                    : "",
                workgroupSize,
                statements: [
                    ...entryStatements.slice(0, append),
                    {
                        kind: "let",
                        name: stage,
                        value: {
                            kind: "call",
                            name: plan.stageFunction.name,
                            arguments: [
                                {
                                    kind: "call",
                                    name: plan.stageInput.name,
                                    arguments: inputs,
                                },
                            ],
                        },
                    },
                    {
                        kind: "if",
                        condition: {
                            kind: "unary",
                            operator: "!",
                            operand: path(stage, plan.keepMember),
                        },
                        statements: [{ kind: "return" }],
                    },
                    output,
                    ...copies,
                    ...plan.recordMembers.map(
                        (member, index): ShaderStatement => ({
                            kind: "assign",
                            target: {
                                kind: "index",
                                expression: path(plan.recordsName),
                                index: {
                                    kind: "binary",
                                    operator: "+",
                                    left: {
                                        kind: "binary",
                                        operator: "*",
                                        left: path(output.name),
                                        right: number(`${plan.payloadCount}u`),
                                    },
                                    right: number(`${index}u`),
                                },
                            },
                            value: path(stage, member),
                        }),
                    ),
                ],
            },
        };
    }
    return {
        refusal: `the cull module has no compute entry that appends ${colors ? "matrix and colour" : "matrix"} records by an atomic index`,
    };
}
