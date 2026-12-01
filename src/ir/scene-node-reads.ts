import ts from "typescript";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import {
    declaredSymbol,
    nullishComparison,
    resolvedSymbol,
} from "../compiler/symbols.js";
import {
    isExpressionWrapper,
    valueConsumer,
    type MemberAccess,
} from "../compiler/syntax.js";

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
 * `children`, `name`, `_gpu`, `material` and `skeleton`, the `in` tests of
 * all but `skeleton`, `typeof`, a test against null, truthiness,
 * `Array.isArray` of their children; or a use where the checker holds the
 * node as an engine object type, which emission spells through the engine.
 * A node is followed through the locals it is bound or assigned to, the
 * loops over a list of them, and the parameters of the program functions it
 * is passed to.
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
                declaredSymbol(checker, node) === symbol
            )
                found.push(node);
            ts.forEachChild(node, visit);
        };
        visit(declaration.getSourceFile());
        return found;
    };
    const follow = (
        name: ts.Node,
        into: Set<ts.Symbol>,
        use: (expression: ts.Expression) => boolean,
    ): boolean => {
        const symbol = declaredSymbol(checker, name);
        if (!symbol) return false;
        if (into.has(symbol)) return true;
        into.add(symbol);
        return references(symbol).every(
            (reference) =>
                valueConsumer(outer(reference)).kind === "written" ||
                use(reference),
        );
    };
    /** Where a node or a list of them is bound, assigned or passed: followed there. */
    const bound = (
        site: ts.Expression,
        into: Set<ts.Symbol>,
        use: (expression: ts.Expression) => boolean,
    ): boolean => {
        const consumer = valueConsumer(site);
        if (consumer.kind === "initializer")
            return (
                ts.isIdentifier(consumer.declaration.name) &&
                follow(consumer.declaration.name, into, use)
            );
        if (consumer.kind === "assigned")
            return (
                ts.isIdentifier(consumer.assignment.left) &&
                follow(consumer.assignment.left, into, use)
            );
        if (consumer.kind !== "argument") return false;
        const callee = resolvedSymbol(checker, consumer.call.expression);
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
            return false;
        const parameter = declaration.parameters[consumer.index];
        return (
            parameter !== undefined &&
            !parameter.dotDotDotToken &&
            ts.isIdentifier(parameter.name) &&
            follow(parameter.name, into, use)
        );
    };
    /**
     * A value the program only tests (`typeof`, `!`, a condition, against
     * null) or discards; an object is truthy, so `node && x` never yields
     * the node.
     */
    const tested = (site: ts.Expression): boolean => {
        const consumer = valueConsumer(site);
        switch (consumer.kind) {
            case "tested":
            case "discarded":
                return true;
            case "operand":
                return !consumer.yielded?.has("truthy");
            case "compared":
                return (
                    nullishComparison(checker, consumer.comparison) !==
                    undefined
                );
            default:
                return false;
        }
    };
    const isArrayTest = (site: ts.Expression): boolean => {
        const consumer = valueConsumer(site);
        if (consumer.kind !== "argument") return false;
        const callee = resolvedSymbol(checker, consumer.call.expression);
        return (
            callee?.name === "isArray" &&
            callee.declarations?.some(
                (each) => each.getSourceFile().isDeclarationFile,
            ) === true
        );
    };
    /** The literal key a member access names. */
    const keyOf = (access: MemberAccess): string | undefined =>
        ts.isPropertyAccessExpression(access)
            ? access.name.text
            : ts.isStringLiteralLike(access.argumentExpression)
              ? access.argumentExpression.text
              : undefined;
    const nodeUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site)) return true;
        const consumer = valueConsumer(site);
        if (consumer.kind === "operator")
            return (
                consumer.operator.operatorToken.kind ===
                    ts.SyntaxKind.InKeyword &&
                consumer.operator.right === site &&
                ts.isStringLiteralLike(consumer.operator.left) &&
                TESTED_KEYS.has(consumer.operator.left.text)
            );
        if (consumer.kind === "member") {
            const key = keyOf(consumer.access);
            if (key === "children") return listUse(consumer.access);
            if (key === "name") return true;
            return (
                key !== undefined &&
                READ_KEYS.has(key) &&
                opaqueUse(consumer.access)
            );
        }
        return bound(site, nodes, nodeUse);
    };
    /** A value the runtime answers whose own members it does not: `_gpu`, `material`, `skeleton`. */
    const opaqueUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        return held(site) || tested(site);
    };
    const listUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site) || isArrayTest(site)) return true;
        const consumer = valueConsumer(site);
        if (consumer.kind === "iterated") {
            const list = consumer.loop.initializer;
            const declaration =
                ts.isVariableDeclarationList(list) &&
                list.declarations.length === 1
                    ? list.declarations[0]!
                    : undefined;
            return (
                declaration !== undefined &&
                ts.isIdentifier(declaration.name) &&
                follow(declaration.name, nodes, nodeUse)
            );
        }
        if (consumer.kind === "member") {
            if (ts.isElementAccessExpression(consumer.access))
                return nodeUse(consumer.access);
            return keyOf(consumer.access) === "length";
        }
        return bound(site, lists, listUse);
    };
    return listUse(entities);
}
