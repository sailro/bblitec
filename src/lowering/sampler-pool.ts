import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    gltfMaterialReturn,
    type GltfMaterialBody,
} from "./gltf/material-object-lowerer.js";

const POOL_MODULE = "src/resource/texture-sampler-pool.ts";
const SAMPLER_MODULE = "src/resource/sampler-pool.ts";

/**
 * What `getOrCreateSampler` keys a pooled sampler by
 * (`resource/sampler-pool.ts` over `resource/texture-sampler-pool.ts`): the
 * comparison and LOD clamps the general boundary adds, then each
 * `textureSamplerDefaults` field. Two descriptors with one key are one
 * sampler.
 */
interface PinnedSamplerKey {
    /**
     * Every descriptor member the key reads, with the default it reads for
     * an absent one; `compare` has none.
     */
    readonly members: ReadonlyMap<string, string | number | undefined>;
    /**
     * `samplerKey(descriptor)`: the general boundary's statements and the
     * pool's key loop unrolled over its defaults, returning the key.
     */
    readonly keyBody: GltfMaterialBody;
}

const keys = new WeakMap<LoweringContext, PinnedSamplerKey>();

/** The pool's key, read from the pin once per lowering context. */
export function pinnedSamplerKey(context: LoweringContext): PinnedSamplerKey {
    let key = keys.get(context);
    if (!key) keys.set(context, (key = readPinnedSamplerKey(context)));
    return key;
}

function variableName(
    variable: ts.VariableDeclaration | undefined,
): ts.Identifier | undefined {
    return variable && ts.isIdentifier(variable.name)
        ? variable.name
        : undefined;
}

function readPinnedSamplerKey(context: LoweringContext): PinnedSamplerKey {
    context.assertFunctionContract(
        SAMPLER_MODULE,
        "getOrCreateSampler",
        `
        export function getOrCreateSampler(engine: EngineContext, descriptor: GPUSamplerDescriptor = {}): GPUSampler {
            const compare = descriptor.compare;
            const minLod = descriptor.lodMinClamp ?? 0;
            const maxLod = descriptor.lodMaxClamp ?? 32;
            const extraKey = compare !== undefined || minLod !== 0 || maxLod !== 32 ? \`\${compare ?? ""}:\${minLod}:\${maxLod}\` : "";
            return getPooledSampler(engine, descriptor, extraKey);
        }
    `,
        "sampler pool key",
    );
    const general = context.functionDeclaration(
        SAMPLER_MODULE,
        "getOrCreateSampler",
    ).declaration;
    const [returned] = general.body!.statements.slice(-1);
    const call =
        returned && ts.isReturnStatement(returned) && returned.expression;
    if (!call || !ts.isCallExpression(call))
        return context.contractError(
            general,
            "Expected the general sampler to return the pooled one.",
        );
    const members = new Map<string, string | number | undefined>();
    // What the extra key reads: the contract spells each read as
    // `descriptor.<member>` or `descriptor.<member> ?? <default>`.
    for (const statement of general.body!.statements)
        for (const variable of ts.isVariableStatement(statement)
            ? statement.declarationList.declarations
            : []) {
            const initializer = context.unwrapExpression(variable.initializer!);
            const [read, fallback] = ts.isBinaryExpression(initializer)
                ? [initializer.left, initializer.right]
                : [initializer, undefined];
            if (
                ts.isPropertyAccessExpression(read) &&
                context.expressionMatchesShape(read.expression, "descriptor")
            )
                members.set(
                    read.name.text,
                    fallback &&
                        context.numericValue(fallback, general.getSourceFile()),
                );
        }

    const file = context.sourceFile(POOL_MODULE);
    const table = context.unwrapExpression(
        context.variableInitializer(file, "textureSamplerDefaults"),
    );
    if (!ts.isObjectLiteralExpression(table))
        return context.contractError(
            table,
            "Expected the sampler pool's defaults as an object literal.",
        );
    const literal = (expression: ts.Expression): ts.Expression => {
        const unwrapped = context.unwrapExpression(expression);
        return ts.isIdentifier(unwrapped)
            ? literal(context.variableInitializer(file, unwrapped.text))
            : unwrapped;
    };
    const defaults = table.properties.map((property) => {
        if (!ts.isPropertyAssignment(property))
            return context.contractError(
                property,
                "Expected the sampler pool's defaults as plain properties.",
            );
        const name = context.propertyName(property.name);
        if (name === undefined)
            return context.contractError(
                property,
                "Expected the sampler pool's defaults under plain names.",
            );
        const value = literal(property.initializer);
        members.set(
            name,
            ts.isNumericLiteral(value)
                ? context.numericValue(value, file)
                : context.stringValue(value, file),
        );
        return { name, value };
    });

    // The pool's key: `let key = extraKey;`, then one `key += ...` per field.
    const pool = context.functionDeclaration(
        POOL_MODULE,
        "getOrCreateSampler",
    ).declaration;
    const loop = pool.body!.statements.find(ts.isForInStatement);
    if (!loop)
        return context.contractError(
            pool,
            "Expected sampler defaults key loop.",
        );
    context.assertExpressionShape(
        loop.expression,
        "textureSamplerDefaults",
        "Sampler key fields",
    );
    const keyStatement = pool
        .body!.statements.filter(ts.isVariableStatement)
        .find(
            (statement) =>
                variableName(statement.declarationList.declarations[0])
                    ?.text === "key",
        );
    const key = variableName(keyStatement?.declarationList.declarations[0]);
    if (!keyStatement || !key)
        return context.contractError(
            pool,
            "Expected sampler key initialization.",
        );
    const loopStatements = ts.isBlock(loop.statement)
        ? loop.statement.statements
        : [loop.statement];
    const [alias, accumulation] = loopStatements;
    if (
        loopStatements.length !== 2 ||
        !alias ||
        !ts.isVariableStatement(alias) ||
        !accumulation ||
        !ts.isExpressionStatement(accumulation)
    )
        return context.contractError(
            loop,
            "Expected field alias and key accumulation.",
        );
    context.assertExpressionShape(
        alias.declarationList.declarations[0]!.initializer!,
        "property as keyof typeof textureSamplerDefaults",
        "Sampler key field alias",
    );
    context.assertExpressionShape(
        accumulation.expression,
        "key += `:${descriptor[field] ?? textureSamplerDefaults[field]}`",
        "Sampler key accumulation",
    );
    // The pool's body inlined into the boundary's: the boundary's own
    // arguments stand for the pool's parameters.
    const passed = new Map(
        (["descriptor", "extraKey"] as const).map((name) => [
            name as string,
            call.arguments[
                pool.parameters.findIndex((parameter) =>
                    context.expressionMatchesShape(
                        parameter.name as ts.Identifier,
                        name,
                    ),
                )
            ]!,
        ]),
    );
    const inlined = <T extends ts.Statement>(
        statement: T,
        field?: (typeof defaults)[number],
    ): T => {
        const { transformed } = ts.transform(statement, [
            (transformation) => (root) => {
                const visit: ts.Visitor = (node) => {
                    if (ts.isIdentifier(node))
                        return passed.get(node.text) ?? node;
                    // `descriptor[field] ?? textureSamplerDefaults[field]`.
                    if (field && ts.isElementAccessExpression(node))
                        return context.expressionMatchesShape(
                            node.expression,
                            "textureSamplerDefaults",
                        )
                            ? field.value
                            : ts.factory.updateElementAccessExpression(
                                  node,
                                  ts.visitNode(
                                      node.expression,
                                      visit,
                                      ts.isExpression,
                                  )!,
                                  ts.factory.createStringLiteral(field.name),
                              );
                    return ts.visitEachChild(node, visit, transformation);
                };
                return ts.visitEachChild(root, visit, transformation);
            },
        ]);
        return transformed[0] as T;
    };
    return {
        members,
        keyBody: {
            file,
            statements: [
                ...general.body!.statements.slice(0, -1),
                inlined(keyStatement),
                ...defaults.map((field) => inlined(accumulation, field)),
                ...gltfMaterialReturn(key),
            ],
            parameters: [{ name: "descriptor", optional: false }],
            returnsVoid: false,
        },
    };
}
