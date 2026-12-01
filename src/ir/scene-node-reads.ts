import ts from "typescript";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { isExpressionWrapper } from "../compiler/syntax.js";

/** The keys of a scene node whose `in` test the IR runtime answers (`ir_engine.hpp`). */
const TESTED_KEYS: ReadonlySet<string> = new Set([
    "children",
    "_gpu",
    "material",
    "name",
]);

/** The keys of a scene node the IR runtime reads (`ir_engine.hpp`). */
const READ_KEYS: ReadonlySet<string> = new Set([...TESTED_KEYS, "skeleton"]);

/**
 * Whether the scene nodes a container's `entities` read hands the program
 * reach only what the IR runtime answers of them (`ir_engine.hpp`): their
 * `children`, `name`, `_gpu`, `material` and `skeleton`, the `in`
 * tests of all but `skeleton`,
 * `typeof`, a test against null, truthiness, `Array.isArray` of their
 * children; or a use where the checker holds the node as an engine object
 * type, which emission spells through the engine. A node is followed
 * through the locals it is bound or assigned to, the loops over a list of
 * them, and the parameters of the program functions it is passed to.
 */
export function readsOnlyAnsweredSceneNodes(
    entities: ts.Expression,
    checker: ts.TypeChecker,
): boolean {
    const nodes = new Set<ts.Symbol>();
    const lists = new Set<ts.Symbol>();
    const held = (expression: ts.Expression): boolean =>
        pinnedHandleKind(checker.getTypeAtLocation(expression)) !== undefined;
    /** The expression an operand's value passes to, past its wrappers. */
    const outer = (expression: ts.Expression): ts.Expression => {
        let current: ts.Expression = expression;
        while (isExpressionWrapper(current.parent)) current = current.parent;
        return current;
    };
    const references = (symbol: ts.Symbol): ts.Identifier[] => {
        const declaration = symbol.valueDeclaration;
        if (!declaration) return [];
        const found: ts.Identifier[] = [];
        const visit = (node: ts.Node): void => {
            // A type predicate names the parameter, which is no read.
            if (
                ts.isIdentifier(node) &&
                node !== ts.getNameOfDeclaration(declaration) &&
                !ts.isTypePredicateNode(node.parent) &&
                checker.getSymbolAtLocation(node) === symbol
            )
                found.push(node);
            ts.forEachChild(node, visit);
        };
        visit(declaration.getSourceFile());
        return found;
    };
    /** Whether `reference` is the target an assignment writes. */
    const written = (reference: ts.Identifier): boolean => {
        const site = outer(reference);
        return (
            ts.isBinaryExpression(site.parent) &&
            site.parent.left === site &&
            site.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        );
    };
    const follow = (
        symbol: ts.Symbol | undefined,
        into: Set<ts.Symbol>,
        use: (expression: ts.Expression) => boolean,
    ): boolean => {
        if (!symbol) return false;
        if (into.has(symbol)) return true;
        into.add(symbol);
        return references(symbol).every(
            (reference) => written(reference) || use(reference),
        );
    };
    /** The symbol of a binding a declaration or an assignment names. */
    const boundSymbol = (site: ts.Expression): ts.Symbol | undefined => {
        const parent = site.parent;
        if (
            ts.isVariableDeclaration(parent) &&
            parent.initializer === site &&
            ts.isIdentifier(parent.name)
        )
            return checker.getSymbolAtLocation(parent.name);
        if (
            ts.isBinaryExpression(parent) &&
            parent.right === site &&
            parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isIdentifier(parent.left)
        )
            return checker.getSymbolAtLocation(parent.left);
        return undefined;
    };
    /** The parameter of a program function an argument binds. */
    const parameterSymbol = (site: ts.Expression): ts.Symbol | undefined => {
        const call = site.parent;
        if (!ts.isCallExpression(call) || call.expression === site)
            return undefined;
        let callee = checker.getSymbolAtLocation(call.expression);
        if (callee && callee.flags & ts.SymbolFlags.Alias)
            callee = checker.getAliasedSymbol(callee);
        let declaration: ts.Node | undefined = callee?.valueDeclaration;
        if (
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer
        )
            declaration = declaration.initializer;
        if (
            !declaration ||
            !ts.isFunctionLike(declaration) ||
            !("body" in declaration) ||
            !declaration.body ||
            declaration.getSourceFile().isDeclarationFile
        )
            return undefined;
        const parameter =
            declaration.parameters[call.arguments.indexOf(site)];
        return parameter &&
            !parameter.dotDotDotToken &&
            ts.isIdentifier(parameter.name)
            ? checker.getSymbolAtLocation(parameter.name)
            : undefined;
    };
    const isArrayTest = (site: ts.Expression): boolean => {
        const call = site.parent;
        if (!ts.isCallExpression(call) || call.expression === site)
            return false;
        const callee = checker.getSymbolAtLocation(call.expression);
        return (
            callee?.name === "isArray" &&
            callee.declarations?.some(
                (each) => each.getSourceFile().isDeclarationFile,
            ) === true
        );
    };
    /** A value the program only tests: truthiness, `typeof`, against null. */
    const tested = (site: ts.Expression): boolean => {
        const parent = site.parent;
        if (ts.isTypeOfExpression(parent)) return true;
        if (
            ts.isPrefixUnaryExpression(parent) &&
            parent.operator === ts.SyntaxKind.ExclamationToken
        )
            return true;
        if (
            (ts.isIfStatement(parent) && parent.expression === site) ||
            (ts.isConditionalExpression(parent) && parent.condition === site)
        )
            return true;
        if (!ts.isBinaryExpression(parent)) return false;
        const other = parent.left === site ? parent.right : parent.left;
        switch (parent.operatorToken.kind) {
            case ts.SyntaxKind.EqualsEqualsEqualsToken:
            case ts.SyntaxKind.ExclamationEqualsEqualsToken:
            case ts.SyntaxKind.EqualsEqualsToken:
            case ts.SyntaxKind.ExclamationEqualsToken:
                return (
                    other.kind === ts.SyntaxKind.NullKeyword ||
                    (ts.isIdentifier(other) && other.text === "undefined")
                );
            // An object is truthy: `node && x` never yields the node.
            case ts.SyntaxKind.AmpersandAmpersandToken:
                return parent.left === site;
            default:
                return false;
        }
    };
    /** The key a member read names, where it is a literal one. */
    const memberKey = (
        site: ts.Expression,
    ): ts.PropertyAccessExpression | ts.ElementAccessExpression | undefined => {
        const parent = site.parent;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === site)
            return parent;
        if (
            ts.isElementAccessExpression(parent) &&
            parent.expression === site &&
            ts.isStringLiteral(parent.argumentExpression)
        )
            return parent;
        return undefined;
    };
    const keyOf = (
        member: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): string =>
        ts.isPropertyAccessExpression(member)
            ? member.name.text
            : (member.argumentExpression as ts.StringLiteral).text;
    const nodeUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site)) return true;
        const parent = site.parent;
        if (ts.isExpressionStatement(parent)) return true;
        if (
            ts.isBinaryExpression(parent) &&
            parent.right === site &&
            parent.operatorToken.kind === ts.SyntaxKind.InKeyword
        )
            return (
                ts.isStringLiteralLike(parent.left) &&
                TESTED_KEYS.has(parent.left.text)
            );
        const member = memberKey(site);
        if (member) {
            const key = keyOf(member);
            if (key === "children") return listUse(member);
            if (key === "name") return true;
            return READ_KEYS.has(key) && opaqueUse(member);
        }
        const bound = boundSymbol(site);
        if (bound) return follow(bound, nodes, nodeUse);
        const parameter = parameterSymbol(site);
        return parameter !== undefined && follow(parameter, nodes, nodeUse);
    };
    /** A value the runtime answers whose own members it does not: `_gpu`, `material`, `skeleton`. */
    const opaqueUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        return held(site) || tested(site);
    };
    const listUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site) || isArrayTest(site)) return true;
        const parent = site.parent;
        if (ts.isForOfStatement(parent) && parent.expression === site) {
            const list = parent.initializer;
            const declaration =
                ts.isVariableDeclarationList(list) &&
                list.declarations.length === 1
                    ? list.declarations[0]!
                    : undefined;
            return (
                declaration !== undefined &&
                ts.isIdentifier(declaration.name) &&
                follow(
                    checker.getSymbolAtLocation(declaration.name),
                    nodes,
                    nodeUse,
                )
            );
        }
        const member = memberKey(site);
        if (member && ts.isElementAccessExpression(member)) return false;
        if (member) return keyOf(member) === "length";
        if (ts.isElementAccessExpression(parent) && parent.expression === site)
            return nodeUse(parent);
        const bound = boundSymbol(site);
        if (bound) return follow(bound, lists, listUse);
        const parameter = parameterSymbol(site);
        return parameter !== undefined && follow(parameter, lists, listUse);
    };
    return listUse(entities);
}
