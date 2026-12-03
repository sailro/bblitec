import ts from "typescript";
import { isRecord } from "../json-fields.js";
import { readAssetTextSync } from "./asset-bytes-sync.js";
import { resolveBundledAsset } from "./assets.js";
import type { DeploymentOptions } from "./deployment.js";
import { someAnalysisNode } from "./analysis-walk.js";
import type { LoweringServices } from "./lowering-services.js";
import { staticJsonValue } from "./option-helpers.js";
import { notJson } from "./syntax.js";
import { resolvedSymbol } from "./symbols.js";
import { valueKindOf } from "./type-facts.js";
import { knownCondition } from "./values/model.js";

interface StaticDocumentContext extends Pick<
    LoweringServices,
    | "checker"
    | "bindings"
    | "compileValue"
    | "compileBoolean"
    | "probeEmission"
    | "resolveStaticExpression"
    | "unwrap"
    | "libraryGlobal"
    | "options"
    | "fail"
> {}

/** The text a packaged fetch of `logicalSource` serves, read at generation. */
export function packagedBodyText(
    options: DeploymentOptions & { readonly fileName: string },
    logicalSource: string,
): string {
    const asset = resolveBundledAsset(logicalSource, options.fileName, options);
    return readAssetTextSync(asset, options.fileName);
}

/** A document's JSON text parsed at generation; `fail` refuses text that is not JSON. */
export function parsedDocument(
    text: string,
    fail: (message: string) => never,
): unknown {
    try {
        return JSON.parse(text);
    } catch (error: unknown) {
        return fail(
            `Packaged graph document is not JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

/**
 * A direct member write of a parsed document (`graph.name = value`), made
 * at generation; false where generation cannot follow it (a value other
 * than a record, a prototype write).
 */
export function writeDocumentMember(
    document: unknown,
    name: string,
    value: unknown,
): boolean {
    if (!isRecord(document) || name === "__proto__") return false;
    Object.defineProperty(document, name, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
    return true;
}

/** A document sink can specialize immutable packaged text and local JSON edits.
 * Native fetch, parsing and assignments still execute; this evaluator only
 * proves the bytes the pinned shader compiler must see before native startup.
 */
export function staticDocumentText(
    context: StaticDocumentContext,
    expression: ts.Expression,
): string | undefined {
    if (valueKindOf(context.checker.getTypeAtLocation(expression)) !== "string")
        return undefined;
    const active = new Set<ts.Node>();
    const decline = Symbol("dynamic document");
    const symbolAt = (node: ts.Node): ts.Symbol | undefined =>
        resolvedSymbol(context.checker, node);
    const globalMethod = (
        node: ts.Expression,
        object: string,
        method: string,
    ): boolean => {
        const value = context.unwrap(node);
        return (
            ts.isPropertyAccessExpression(value) &&
            value.name.text === method &&
            context.libraryGlobal(value.expression) === object
        );
    };
    const evaluate = (
        source: ts.Expression,
        before = source.getStart(),
    ): unknown => {
        const node = context.unwrap(source);
        if (active.has(node)) return decline;
        active.add(node);
        try {
            if (ts.isIdentifier(node)) {
                const symbol = symbolAt(node);
                const declaration = symbol?.valueDeclaration;
                if (
                    declaration &&
                    ts.isVariableDeclaration(declaration) &&
                    declaration.initializer &&
                    declaration.getSourceFile() === node.getSourceFile() &&
                    declaration.end < before &&
                    ts.isVariableDeclarationList(declaration.parent) &&
                    ts.isVariableStatement(declaration.parent.parent) &&
                    ts.isBlock(declaration.parent.parent.parent)
                ) {
                    let result = evaluate(
                        declaration.initializer,
                        declaration.initializer.getStart(),
                    );
                    if (result === decline) return decline;
                    const block = declaration.parent.parent.parent;
                    const refers = (root: ts.Node): boolean =>
                        someAnalysisNode(
                            root,
                            (child) =>
                                ts.isIdentifier(child) &&
                                symbolAt(child) === symbol,
                            { types: "skip", names: "references" },
                        );
                    const statements = (statement: ts.Statement): boolean => {
                        if (
                            statement.end <= declaration.parent.parent.end ||
                            statement.getStart() >= before
                        )
                            return true;
                        if (ts.isBlock(statement))
                            return statement.statements.every(statements);
                        if (ts.isIfStatement(statement)) {
                            if (!refers(statement)) return true;
                            const condition = context.probeEmission(
                                () =>
                                    context.compileBoolean(
                                        statement.expression,
                                    ),
                                () => false,
                            );
                            if (knownCondition(condition) === undefined)
                                return false;
                            const branch =
                                knownCondition(condition) === true
                                    ? statement.thenStatement
                                    : statement.elseStatement;
                            return !branch || statements(branch);
                        }
                        if (statement.end > before) return true;
                        if (
                            ts.isExpressionStatement(statement) &&
                            ts.isBinaryExpression(statement.expression)
                        ) {
                            const assignment = statement.expression;
                            const left = context.unwrap(assignment.left);
                            if (
                                ts.isIdentifier(left) &&
                                symbolAt(left) === symbol
                            ) {
                                if (
                                    assignment.operatorToken.kind !==
                                    ts.SyntaxKind.EqualsToken
                                )
                                    return false;
                                result = evaluate(
                                    assignment.right,
                                    assignment.right.getStart(),
                                );
                                return result !== decline;
                            }
                            if (
                                ts.isPropertyAccessExpression(left) &&
                                ts.isIdentifier(left.expression) &&
                                symbolAt(left.expression) === symbol
                            ) {
                                if (
                                    assignment.operatorToken.kind !==
                                    ts.SyntaxKind.EqualsToken
                                )
                                    return false;
                                const member = evaluate(
                                    assignment.right,
                                    assignment.right.getStart(),
                                );
                                return (
                                    member !== decline &&
                                    writeDocumentMember(
                                        result,
                                        left.name.text,
                                        member,
                                    )
                                );
                            }
                        }
                        // A primitive has no aliases that can mutate it. Parsed
                        // objects may only undergo the direct writes above.
                        return (
                            (!isRecord(result) && !Array.isArray(result)) ||
                            !refers(statement)
                        );
                    };
                    return block.statements.every(statements)
                        ? result
                        : decline;
                }
                const bound = context.bindings.lookupOptional(node);
                if (bound?.staticString !== undefined)
                    return bound.staticString;
                if (bound?.staticNumber !== undefined)
                    return bound.staticNumber;
                if (bound?.staticBoolean !== undefined)
                    return bound.staticBoolean;
            }
            const literal = staticJsonValue(context, node);
            if (literal !== notJson) return literal;
            if (ts.isCallExpression(node) && node.arguments.length === 1) {
                if (globalMethod(node.expression, "JSON", "parse")) {
                    const text = evaluate(node.arguments[0]!, node.getStart());
                    if (typeof text !== "string") return decline;
                    return parsedDocument(text, (message) =>
                        context.fail(node, message),
                    );
                }
                if (globalMethod(node.expression, "JSON", "stringify")) {
                    const value = evaluate(node.arguments[0]!, node.getStart());
                    return value === decline ? decline : JSON.stringify(value);
                }
            }
            const compiled = context.probeEmission(
                () => context.compileValue(source),
                () => false,
            );
            const value =
                compiled.kind === "promise" ? compiled.promiseResult : compiled;
            if (value?.staticString !== undefined) return value.staticString;
            if (value?.packagedBodySource)
                return packagedBodyText(
                    context.options,
                    value.packagedBodySource,
                );
            return decline;
        } finally {
            active.delete(node);
        }
    };
    const result = evaluate(expression);
    return typeof result === "string" ? result : undefined;
}
