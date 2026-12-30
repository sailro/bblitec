import ts from "typescript";
import {
    assignmentTargets,
    isAssignmentExpression,
    isUpdateExpression,
    bindingElementKey,
} from "../../compiler/syntax.js";
import { LoweringContext } from "../context.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import type {
    PinnedBinding,
    PinnedNumericLowerer,
} from "../pinned-numeric-lowerer.js";
import {
    PINNED_ARITHMETIC_OPERATORS,
    PINNED_RELATIONAL_OPERATORS,
    exponentiationCall,
    jsBitwiseCall,
    pinnedRemainderCall,
} from "../pinned-operators.js";

/**
 * A dynamic glTF value: absent when it is not truthy, and iterated as its
 * array elements, each one such a value again.
 */
function gltfValue(cpp: string, absent = true): PinnedBinding {
    return {
        cpp,
        type: "opaque",
        ...(absent ? { absentCpp: `!${cpp}.truthy()` } : {}),
        elements: {
            range: `${cpp}.elements()`,
            element: (name) => new Map([[name, gltfValue(name)]]),
        },
    };
}

/** The feature modules the loader imports on demand, whose lowering this file holds. */
const materialFeatureModules: ReadonlySet<string> = new Set([
    ...[
        "set-transmission",
        "set-dispersion",
        "set-metallic-reflectance",
        "set-emissive",
        "set-alpha-cutoff",
        "enable-material-uv-transform",
    ].map((name) => `../material/pbr/${name}.js`),
    "./gltf-spec-gloss-occlusion.js",
]);

const numericOperators = new Map([
    ...PINNED_ARITHMETIC_OPERATORS,
    ...PINNED_RELATIONAL_OPERATORS,
]);

/** The pinned nodes a generated material function runs. */
export interface GltfMaterialBody {
    file: ts.SourceFile;
    statements: readonly ts.Statement[];
    parameters: readonly { name: string; optional?: boolean }[];
    /** Falling off the end returns `undefined`. */
    returnsVoid?: boolean;
}

export interface GltfMaterialFunction extends GltfMaterialBody {
    module: string;
    name: string;
    cpp: string;
    contextParameter?: string;
    contextType?: string;
    constants?: ReadonlyMap<string, string>;
    sourceSymbol?: string;
}

/** `return expression;` over a pinned expression that is not one of its module's own returns. */
export function gltfMaterialReturn(
    expression: ts.Expression,
): readonly ts.Statement[] {
    return [ts.factory.createReturnStatement(expression)];
}

/** The body and parameters of a pinned function, method or arrow. */
export function gltfMaterialBody(
    context: LoweringContext,
    callable: ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction,
): GltfMaterialBody {
    const { body, type } = callable;
    if (!body)
        return context.contractError(
            callable,
            "Expected a material function body.",
        );
    const returned =
        type && ts.isTypeReferenceNode(type) ? type.typeArguments?.[0] : type;
    return {
        file: callable.getSourceFile(),
        statements: ts.isBlock(body)
            ? body.statements
            : gltfMaterialReturn(body),
        parameters: callable.parameters.map((parameter) => {
            if (!ts.isIdentifier(parameter.name))
                context.contractError(
                    parameter,
                    "Expected named material parameters.",
                );
            return {
                name: parameter.name.text,
                optional: parameter.questionToken !== undefined,
            };
        }),
        returnsVoid: returned?.kind === ts.SyntaxKind.VoidKeyword,
    };
}

/** Shared statement lowering with aliased material objects and native texture boundaries. */
export function lowerGltfMaterialObjectFunction(
    context: LoweringContext,
    target: GltfMaterialFunction,
    resolveCall: (name: string) => string | undefined,
    lowerResourceCall?: (
        node: ts.CallExpression,
        lowerer: PinnedNumericLowerer,
    ) => string | undefined,
): string {
    const { module, name, cpp, file, statements, contextParameter } = target;
    const reassigned = new Set<string>();
    for (const node of statements.flatMap((statement) =>
        context.findNodes(
            statement,
            (
                node,
            ): node is
                | ts.AssignmentExpression<ts.AssignmentOperatorToken>
                | ts.PrefixUnaryExpression
                | ts.PostfixUnaryExpression =>
                isAssignmentExpression(node) || isUpdateExpression(node),
        ),
    )) {
        const targets = isAssignmentExpression(node)
            ? assignmentTargets(node.left)
            : assignmentTargets(node.operand);
        for (const target of targets) {
            const name = context.unwrapExpression(target);
            if (ts.isIdentifier(name)) reassigned.add(name.text);
        }
    }
    const snapshotType = (
        expression: ts.Expression,
    ): "const auto&" | "auto" => {
        const node = context.unwrapExpression(expression);
        return ts.isIdentifier(node) && !reassigned.has(node.text)
            ? "const auto&"
            : "auto";
    };
    const bindings = new Map<string, PinnedBinding>();
    for (const [name, value] of target.constants ?? [])
        bindings.set(
            name,
            gltfValue(`GltfPbrValue{${JSON.stringify(value)}}`, false),
        );
    const parameters = target.parameters.map(
        ({ name: sourceName, optional }) => {
            bindings.set(sourceName, gltfValue(sourceName));
            return sourceName === contextParameter
                ? `const ${target.contextType ?? "GltfPbrContext"}& ${sourceName}`
                : `GltfPbrValue ${sourceName}${optional ? " = {}" : ""}`;
        },
    );
    const calls = new Map<string, (args: readonly string[]) => string>();
    let temporary = 0;
    const value = (expression: ts.Expression, lowerer: PinnedNumericLowerer) =>
        `(${lowerer.expression(expression)})`;
    const constantStringKey = (
        expression: ts.Expression,
    ): string | undefined => {
        const node = context.unwrapExpression(expression);
        if (ts.isStringLiteralLike(node)) return node.text;
        return ts.isIdentifier(node)
            ? target.constants?.get(node.text)
            : undefined;
    };
    const member = (
        expression: ts.Expression,
        lowerer: PinnedNumericLowerer,
    ): { receiver: string; key: string; owner: ts.Expression } | undefined => {
        const node = context.unwrapExpression(expression);
        if (ts.isPropertyAccessExpression(node))
            return {
                receiver: value(node.expression, lowerer),
                key: JSON.stringify(node.name.text),
                owner: node.expression,
            };
        if (ts.isElementAccessExpression(node) && node.argumentExpression) {
            const key = constantStringKey(node.argumentExpression);
            if (key !== undefined)
                return {
                    receiver: value(node.expression, lowerer),
                    key: JSON.stringify(key),
                    owner: node.expression,
                };
        }
        return undefined;
    };
    const object = (
        node: ts.ObjectLiteralExpression,
        lowerer: PinnedNumericLowerer,
    ): string => {
        const result = `material_object_${temporary++}`;
        const statements = node.properties.map((property) => {
            if (ts.isSpreadAssignment(property))
                return `${result}.merge(${lowerer.expression(property.expression)});`;
            if (
                !ts.isPropertyAssignment(property) &&
                !ts.isShorthandPropertyAssignment(property)
            )
                context.contractError(
                    property,
                    "Unsupported material object member.",
                );
            if (
                !ts.isIdentifier(property.name) &&
                !ts.isStringLiteralLike(property.name)
            )
                context.contractError(
                    property.name,
                    "Expected a named material object member.",
                );
            const expression = ts.isShorthandPropertyAssignment(property)
                ? property.name
                : property.initializer;
            return `${result}.assign(${JSON.stringify(property.name.text)}, ${lowerer.expression(expression)});`;
        });
        return `[&]() { auto ${result} = GltfPbrValue::object(); ${statements.join(" ")} return ${result}; }()`;
    };
    const body = lowerPinnedBody(file, statements, {
        bindings,
        calls,
        mathValue: {
            argument: (cpp) => `(${cpp}).number()`,
            result: (cpp) => `GltfPbrValue{${cpp}}`,
        },
        condition: (expression, lowerer) =>
            `${value(expression, lowerer)}.truthy()`,
        foldConditions: false,
        expression(node, lowerer) {
            if (ts.isAwaitExpression(node))
                return lowerer.expression(node.expression);
            if (ts.isIdentifier(node) && node.text === "undefined")
                return "GltfPbrValue{}";
            if (node.kind === ts.SyntaxKind.NullKeyword)
                return "GltfPbrValue{nullptr}";
            if (node.kind === ts.SyntaxKind.TrueKeyword)
                return "GltfPbrValue{true}";
            if (node.kind === ts.SyntaxKind.FalseKeyword)
                return "GltfPbrValue{false}";
            if (ts.isNumericLiteral(node))
                return `GltfPbrValue{${context.doubleLiteral(Number(node.text))}}`;
            if (ts.isStringLiteralLike(node))
                return `GltfPbrValue{${JSON.stringify(node.text)}}`;
            if (ts.isTemplateExpression(node)) {
                const parts = [
                    `std::string{${JSON.stringify(node.head.text)}}`,
                ];
                for (const span of node.templateSpans)
                    parts.push(
                        `${value(span.expression, lowerer)}.text()`,
                        JSON.stringify(span.literal.text),
                    );
                return `GltfPbrValue{${parts.join(" + ")}}`;
            }
            if (ts.isArrayLiteralExpression(node))
                return `GltfPbrValue::array({${node.elements.map((element) => lowerer.expression(element)).join(", ")}})`;
            if (ts.isObjectLiteralExpression(node))
                return object(node, lowerer);
            if (ts.isArrowFunction(node)) {
                if (ts.isBlock(node.body))
                    context.contractError(
                        node,
                        "Expected an expression material callback.",
                    );
                const parameters = node.parameters.map((parameter) => {
                    if (!ts.isIdentifier(parameter.name))
                        context.contractError(
                            parameter,
                            "Expected a named material callback parameter.",
                        );
                    const name = parameter.name.text;
                    lowerer.bindLocal(parameter.name, gltfValue(name));
                    return `GltfPbrValue ${name}`;
                });
                const body = value(node.body, lowerer);
                return `[&](${parameters.join(", ")}) { return ${body}; }`;
            }
            // Each arm returns from a lambda, as the short-circuit operators
            // below do: clang's analyzer loses the owner of a class prvalue
            // selected by `?:` and reports its allocation as leaked.
            if (ts.isConditionalExpression(node))
                return `[&]() -> GltfPbrValue { if (${value(node.condition, lowerer)}.truthy()) return ${value(node.whenTrue, lowerer)}; return ${value(node.whenFalse, lowerer)}; }()`;
            if (ts.isPrefixUnaryExpression(node)) {
                const operand = value(node.operand, lowerer);
                if (node.operator === ts.SyntaxKind.ExclamationToken)
                    return `GltfPbrValue{!${operand}.truthy()}`;
                if (node.operator === ts.SyntaxKind.MinusToken)
                    return `GltfPbrValue{-${operand}.number()}`;
                if (node.operator === ts.SyntaxKind.PlusToken)
                    return `GltfPbrValue{${operand}.number()}`;
            }
            if (
                (ts.isPostfixUnaryExpression(node) ||
                    ts.isPrefixUnaryExpression(node)) &&
                (node.operator === ts.SyntaxKind.PlusPlusToken ||
                    node.operator === ts.SyntaxKind.MinusMinusToken)
            ) {
                const location = member(node.operand, lowerer);
                if (!location)
                    context.contractError(
                        node,
                        "Expected a material field increment.",
                    );
                const receiver = `material_increment_${temporary++}`,
                    previous = `material_previous_${temporary++}`;
                const sign =
                    node.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-";
                return (
                    `[&]() { ${snapshotType(location.owner)} ${receiver} = ${location.receiver}; const auto ${previous} = ${receiver}.get(${location.key}); ` +
                    `const auto updated = ${receiver}.set(${location.key}, GltfPbrValue{${previous}.number() ${sign} 1.0}); ` +
                    `return ${ts.isPostfixUnaryExpression(node) ? previous : "updated"}; }()`
                );
            }
            if (ts.isPropertyAccessExpression(node)) {
                const receiver = context.unwrapExpression(node.expression);
                if (
                    node.name.text === "length" &&
                    ts.isCallExpression(receiver) &&
                    context.expressionMatchesShape(
                        receiver.expression,
                        "Object.keys",
                    ) &&
                    receiver.arguments.length === 1
                )
                    return `GltfPbrValue{double(${value(receiver.arguments[0]!, lowerer)}.size())}`;
                return `${value(node.expression, lowerer)}.get(${JSON.stringify(node.name.text)}, ${!!node.questionDotToken})`;
            }
            if (ts.isElementAccessExpression(node) && node.argumentExpression) {
                const index = context.unwrapExpression(node.argumentExpression);
                const key = constantStringKey(index);
                return key !== undefined
                    ? `${value(node.expression, lowerer)}.get(${JSON.stringify(key)}, ${!!node.questionDotToken})`
                    : `${value(node.expression, lowerer)}.at(${value(index, lowerer)}.number(), ${!!node.questionDotToken})`;
            }
            if (ts.isBinaryExpression(node)) {
                const operator = node.operatorToken.kind;
                if (
                    [
                        ts.SyntaxKind.EqualsEqualsEqualsToken,
                        ts.SyntaxKind.ExclamationEqualsEqualsToken,
                    ].includes(operator)
                ) {
                    const left = context.unwrapExpression(node.left);
                    if (
                        ts.isTypeOfExpression(left) &&
                        ts.isStringLiteralLike(node.right) &&
                        node.right.text === "number"
                    )
                        return `GltfPbrValue{${operator === ts.SyntaxKind.ExclamationEqualsEqualsToken ? "!" : ""}${value(left.expression, lowerer)}.is_number()}`;
                    return `GltfPbrValue{${operator === ts.SyntaxKind.ExclamationEqualsEqualsToken ? "!" : ""}${value(node.left, lowerer)}.equals(${lowerer.expression(node.right)})}`;
                }
                if (
                    [
                        ts.SyntaxKind.EqualsEqualsToken,
                        ts.SyntaxKind.ExclamationEqualsToken,
                    ].includes(operator) &&
                    node.right.kind === ts.SyntaxKind.NullKeyword
                )
                    return `GltfPbrValue{${operator === ts.SyntaxKind.ExclamationEqualsToken ? "!" : ""}${value(node.left, lowerer)}.nullish()}`;
                if (
                    [
                        ts.SyntaxKind.QuestionQuestionToken,
                        ts.SyntaxKind.AmpersandAmpersandToken,
                        ts.SyntaxKind.BarBarToken,
                    ].includes(operator)
                ) {
                    const left = `material_left_${temporary++}`;
                    const condition =
                        operator === ts.SyntaxKind.QuestionQuestionToken
                            ? `${left}.nullish()`
                            : `${operator === ts.SyntaxKind.BarBarToken ? "!" : ""}${left}.truthy()`;
                    return `[&]() -> GltfPbrValue { ${snapshotType(node.left)} ${left} = ${value(node.left, lowerer)}; if (${condition}) return ${value(node.right, lowerer)}; return ${left}; }()`;
                }
                if (
                    operator === ts.SyntaxKind.EqualsToken ||
                    operator === ts.SyntaxKind.QuestionQuestionEqualsToken
                ) {
                    const target = member(node.left, lowerer);
                    const left = context.unwrapExpression(node.left);
                    const store = target
                        ? `${target.receiver}.set(${target.key}, ${value(node.right, lowerer)})`
                        : ts.isElementAccessExpression(left)
                          ? `${value(left.expression, lowerer)}.set_at(${value(left.argumentExpression, lowerer)}.number(), ${value(node.right, lowerer)})`
                          : ts.isIdentifier(left) && lowerer.binding(left)
                            ? `(${left.text} = ${value(node.right, lowerer)})`
                            : undefined;
                    if (!store)
                        context.contractError(
                            node.left,
                            "Unsupported material assignment target.",
                        );
                    if (operator === ts.SyntaxKind.EqualsToken) return store;
                    const receiver = `material_target_${temporary++}`;
                    if (target)
                        return `[&]() { ${snapshotType(target.owner)} ${receiver} = ${target.receiver}; const auto previous = ${receiver}.get(${target.key}); return previous.nullish() ? ${receiver}.set(${target.key}, ${value(node.right, lowerer)}) : previous; }()`;
                    return `(${value(node.left, lowerer)}.nullish() ? ${store} : ${value(node.left, lowerer)})`;
                }
                if (operator === ts.SyntaxKind.PlusToken)
                    return `${value(node.left, lowerer)}.add(${value(node.right, lowerer)})`;
                if (operator === ts.SyntaxKind.PercentToken)
                    return `GltfPbrValue{${pinnedRemainderCall(`${value(node.left, lowerer)}.number()`, `${value(node.right, lowerer)}.number()`)}}`;
                const token = numericOperators.get(operator);
                if (token)
                    return `GltfPbrValue{${value(node.left, lowerer)}.number() ${token} ${value(node.right, lowerer)}.number()}`;
                if (operator === ts.SyntaxKind.AsteriskAsteriskToken)
                    return `GltfPbrValue{${exponentiationCall(`${value(node.left, lowerer)}.number()`, `${value(node.right, lowerer)}.number()`, ts.isNumericLiteral(node.right) ? Number(node.right.text) : undefined)}}`;
                if (operator === ts.SyntaxKind.BarToken)
                    return `GltfPbrValue{double(${jsBitwiseCall(operator, `${value(node.left, lowerer)}.number()`, `${value(node.right, lowerer)}.number()`)})}`;
            }
            if (ts.isCallExpression(node)) {
                const resource = lowerResourceCall?.(node, lowerer);
                if (resource !== undefined) return resource;
                const callee = context.unwrapExpression(node.expression);
                const argument = (index: number) => {
                    const value = node.arguments[index];
                    if (!value)
                        context.contractError(
                            node,
                            "Missing material call argument.",
                        );
                    return lowerer.expression(value);
                };
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "Array.isArray",
                    ) &&
                    node.arguments.length === 1
                )
                    return `GltfPbrValue{GltfPbrValue{${argument(0)}}.is_array()}`;
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "JSON.stringify",
                    ) &&
                    node.arguments.length === 1
                )
                    return `gltf_pbr_stringify_source(${argument(0)})`;
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "Promise.all",
                    ) &&
                    node.arguments.length === 1
                )
                    return argument(0);
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "Promise.resolve",
                    ) &&
                    node.arguments.length === 1
                )
                    return argument(0);
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "Object.assign",
                    ) &&
                    node.arguments.length === 2
                ) {
                    const result = `material_assigned_${temporary++}`;
                    return `[&]() { ${snapshotType(node.arguments[0]!)} ${result} = ${argument(0)}; ${result}.merge(${argument(1)}); return ${result}; }()`;
                }
                if (
                    ts.isPropertyAccessExpression(callee) &&
                    ["map", "some", "includes"].includes(callee.name.text) &&
                    node.arguments.length === 1
                ) {
                    const result = `gltf_pbr_${callee.name.text}(${value(callee.expression, lowerer)}, ${argument(0)})`;
                    if (!callee.questionDotToken) return result;
                    const receiver = `material_array_${temporary++}`;
                    return `[&]() { ${snapshotType(callee.expression)} ${receiver} = ${value(callee.expression, lowerer)}; return ${receiver}.nullish() ? GltfPbrValue{} : gltf_pbr_${callee.name.text}(${receiver}, ${argument(0)}); }()`;
                }
                if (
                    ts.isPropertyAccessExpression(callee) &&
                    callee.name.text === "applyMaterial" &&
                    node.arguments.length === 2
                )
                    return `gltf_pbr_apply_feature(${value(callee.expression, lowerer)}, ${argument(0)}, ${argument(1)})`;
                if (
                    contextParameter &&
                    context.expressionMatchesShape(
                        node.expression,
                        `${contextParameter}._texture`,
                    ) &&
                    node.arguments.length === 2
                )
                    return `${contextParameter}.texture(${argument(0)}, GltfPbrValue{${argument(1)}}.truthy())`;
                if (
                    contextParameter &&
                    context.expressionMatchesShape(
                        node.expression,
                        `${contextParameter}._uploadImage`,
                    ) &&
                    (node.arguments.length === 2 || node.arguments.length === 3)
                )
                    return `${contextParameter}.upload_image(${argument(0)}, GltfPbrValue{${argument(1)}}.truthy(), ${node.arguments.length === 3 ? argument(2) : "GltfPbrValue{}"})`;
                if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                    if (
                        node.arguments.length !== 1 ||
                        !ts.isStringLiteralLike(node.arguments[0]!) ||
                        !materialFeatureModules.has(node.arguments[0].text)
                    )
                        context.contractError(
                            node,
                            "Unsupported material feature module.",
                        );
                    return "GltfPbrValue{true}";
                }
                const callName = ts.isIdentifier(callee)
                    ? callee.text
                    : ts.isPropertyAccessExpression(callee)
                      ? callee.name.text
                      : undefined;
                if (
                    callName === "getPbrGroupBuilder" &&
                    node.arguments.length === 0
                )
                    return "GltfPbrValue{true}";
                if (
                    callName === "cloneTexture2D" &&
                    node.arguments.length === 2
                ) {
                    const clone = `material_clone_${temporary++}`;
                    return `[&]() { auto ${clone} = GltfPbrValue{${argument(0)}}.clone(); ${clone}.merge(${argument(1)}); return ${clone}; }()`;
                }
                const functionName = callName && resolveCall(callName);
                if (functionName)
                    return `${functionName}(${node.arguments.map((argument) => value(argument, lowerer)).join(", ")})`;
            }
            return undefined;
        },
        statement(statement, lowerer, indent) {
            if (ts.isReturnStatement(statement) && !statement.expression)
                return [`${indent}return GltfPbrValue{};`];
            if (ts.isExpressionStatement(statement)) {
                const expression = context.unwrapExpression(
                    statement.expression,
                );
                if (
                    ts.isBinaryExpression(expression) &&
                    ts.isIdentifier(expression.left) &&
                    expression.operatorToken.kind ===
                        ts.SyntaxKind.PlusEqualsToken
                ) {
                    const target = lowerer.expression(expression.left);
                    const sum = ts.factory.createBinaryExpression(
                        expression.left,
                        ts.SyntaxKind.PlusToken,
                        expression.right,
                    );
                    return [`${indent}${target} = ${lowerer.expression(sum)};`];
                }
                if (
                    ts.isBinaryExpression(expression) &&
                    expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
                ) {
                    const target = member(expression.left, lowerer);
                    if (target) {
                        const receiver = `material_target_${temporary++}`;
                        return [
                            `${indent}{ ${snapshotType(target.owner)} ${receiver} = ${target.receiver}; ${receiver}.assign(${target.key}, ${value(expression.right, lowerer)}); }`,
                        ];
                    }
                }
                if (
                    ts.isCallExpression(expression) &&
                    context.expressionMatchesShape(
                        expression.expression,
                        "_registerPbrSceneHook",
                    )
                ) {
                    context.assertExpressionShape(
                        expression,
                        "_registerPbrSceneHook(registerPbrTransmission)",
                        "PBR transmission hook registration",
                    );
                    return [
                        `${indent}register_pbr_scene_hook(register_pbr_transmission);`,
                    ];
                }
                if (
                    ts.isCallExpression(expression) &&
                    ts.isIdentifier(expression.expression) &&
                    ["_registerPbrExt", "_setDispersionSampleWgsl"].includes(
                        expression.expression.text,
                    )
                ) {
                    // Shader fragments are resolved by material composition.
                    if (
                        expression.arguments.length !== 1 ||
                        !ts.isIdentifier(expression.arguments[0]!)
                    )
                        context.contractError(
                            expression,
                            "Unsupported material composition registration.",
                        );
                    return [];
                }
                if (ts.isDeleteExpression(expression)) {
                    const target = member(expression.expression, lowerer);
                    if (!target)
                        context.contractError(
                            expression,
                            "Unsupported material property deletion.",
                        );
                    return [
                        `${indent}${target.receiver}.erase(${target.key});`,
                    ];
                }
                return [`${indent}${lowerer.expression(expression)};`];
            }
            if (!ts.isVariableStatement(statement)) return undefined;
            return statement.declarationList.declarations.flatMap(
                (variable) => {
                    if (!variable.initializer) {
                        if (!ts.isIdentifier(variable.name))
                            context.contractError(
                                variable,
                                "Expected a named material state.",
                            );
                        const name = variable.name.text;
                        lowerer.bindLocal(variable.name, gltfValue(name));
                        return [`${indent}GltfPbrValue ${name};`];
                    }
                    const initializer = context.unwrapExpression(
                        variable.initializer,
                    );
                    if (ts.isObjectBindingPattern(variable.name)) {
                        const imported = ts.isAwaitExpression(initializer)
                            ? context.unwrapExpression(initializer.expression)
                            : initializer;
                        if (
                            !ts.isCallExpression(imported) ||
                            imported.expression.kind !==
                                ts.SyntaxKind.ImportKeyword
                        )
                            context.contractError(
                                variable,
                                "Expected a material feature import.",
                            );
                        lowerer.expression(imported);
                        for (const element of variable.name.elements) {
                            const importedName = bindingElementKey(element);
                            if (
                                importedName === undefined ||
                                !ts.isIdentifier(element.name) ||
                                element.initializer ||
                                element.dotDotDotToken
                            )
                                context.contractError(
                                    element,
                                    "Unsupported material import binding.",
                                );
                            const cpp = resolveCall(importedName);
                            if (!cpp)
                                context.contractError(
                                    element,
                                    "Unknown material feature import.",
                                );
                            calls.set(
                                element.name.text,
                                (args) => `${cpp}(${args.join(", ")})`,
                            );
                        }
                        return [];
                    }
                    if (ts.isArrayBindingPattern(variable.name)) {
                        const result = `material_values_${temporary++}`;
                        const lines = [
                            `${indent}const auto ${result} = ${value(initializer, lowerer)};`,
                        ];
                        variable.name.elements.forEach((element, index) => {
                            if (
                                !ts.isBindingElement(element) ||
                                !ts.isIdentifier(element.name) ||
                                element.dotDotDotToken ||
                                element.initializer
                            )
                                context.contractError(
                                    element,
                                    "Unsupported material result destructuring.",
                                );
                            const name = element.name.text;
                            lowerer.bindLocal(element.name, gltfValue(name));
                            lines.push(
                                `${indent}GltfPbrValue ${name} = ${result}.at(${context.doubleLiteral(index)});`,
                            );
                        });
                        return lines;
                    }
                    if (!ts.isIdentifier(variable.name))
                        context.contractError(
                            variable,
                            "Expected a material state binding.",
                        );
                    const name = variable.name.text;
                    if (ts.isArrowFunction(initializer)) {
                        const callback = lowerer.expression(initializer);
                        calls.set(
                            name,
                            (args) => `${name}(${args.join(", ")})`,
                        );
                        return [`${indent}const auto ${name} = ${callback};`];
                    }
                    const initial = value(initializer, lowerer);
                    lowerer.bindLocal(variable.name, gltfValue(name));
                    return [`${indent}GltfPbrValue ${name} = ${initial};`];
                },
            );
        },
        returnValue: (expression, lowerer) =>
            expression ? value(expression, lowerer) : "GltfPbrValue{}",
    });
    return `// ${context.provenance(module, target.sourceSymbol ?? name)}
[[maybe_unused]] GltfPbrValue ${cpp}(${parameters.join(", ")}) {
${body}
${target.returnsVoid ? "    return {};\n" : ""}}`;
}
