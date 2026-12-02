/**
 * A material's `plugins` list folded at generation for the IR pipeline,
 * through the entry compiler's own fold (`foldMaterialPluginList`): its
 * plugins are object literals, written in place or held by module constants
 * only plugin stores read, their custom code run closed
 * (`closedRunContext`). What the fold would compile as a value (a
 * uniform writer, a priority) refuses, but a factory's argument and the
 * textures its members name, which the engine reach reads at run time off
 * the arguments (`pluginTextureReads`).
 */
import ts from "typescript";
import { executeApplicationFunction } from "../compiler/executed-application-function.js";
import type { MaterialPluginFoldContext } from "../compiler/material-plugin.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { resolvedSymbol } from "../compiler/symbols.js";
import {
    isConstDeclaration,
    objectProperty,
    propertyKey,
    unwrapExpression,
} from "../compiler/syntax.js";
import { refuse } from "./refusal.js";
import { closedRunContext } from "./shader-builders.js";

/** What a plugin member the IR pipeline does not fold refuses with. */
const UNFOLDED =
    "A MaterialPlugin read as a value other than a texture or a factory's argument (a plugin held elsewhere, a priority, its defines or a uniform writer) is not reached by the IR pipeline yet.";

/** The fold's compiler for a plugin list stored at `store`. */
export function materialPluginFold(
    checker: ts.TypeChecker,
    program: ts.Program,
    store: ts.Node,
): MaterialPluginFoldContext {
    /**
     * Whether a module's own constant is referenced only as a plugin list
     * a `plugins` store writes, or as an element of one: nothing else holds
     * its object, so nothing writes through it.
     */
    const heldOnlyByPluginStores = (
        symbol: ts.Symbol,
        declaration: ts.VariableDeclaration,
    ): boolean => {
        const statement = declaration.parent.parent;
        if (
            !ts.isVariableStatement(statement) ||
            !ts.isSourceFile(statement.parent) ||
            ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export
        )
            return false;
        const storedList = (node: ts.Node): boolean => {
            const parent = node.parent;
            return (
                ts.isBinaryExpression(parent) &&
                parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                parent.right === node &&
                ts.isPropertyAccessExpression(parent.left) &&
                parent.left.name.text === "plugins"
            );
        };
        let held = true;
        const visit = (node: ts.Node): void => {
            if (
                held &&
                ts.isIdentifier(node) &&
                node !== declaration.name &&
                resolvedSymbol(checker, node) === symbol &&
                !storedList(node) &&
                !(
                    ts.isArrayLiteralExpression(node.parent) &&
                    storedList(node.parent)
                )
            )
                held = false;
            if (held) ts.forEachChild(node, visit);
        };
        visit(statement.parent);
        return held;
    };
    /**
     * A module constant's initializer, where its declaration is the
     * symbol's only one and an object or a list it holds is held only by
     * plugin stores (`heldOnlyByPluginStores`).
     */
    const resolve = (expression: ts.Expression): ts.Expression => {
        const unwrapped = unwrapExpression(expression);
        if (!ts.isIdentifier(unwrapped)) return unwrapped;
        const symbol = resolvedSymbol(checker, unwrapped);
        const [declaration, ...more] = symbol?.declarations ?? [];
        if (
            !symbol ||
            !declaration ||
            more.length > 0 ||
            !isConstDeclaration(declaration) ||
            !declaration.initializer
        )
            return unwrapped;
        const initializer = unwrapExpression(declaration.initializer);
        if (
            (ts.isObjectLiteralExpression(initializer) ||
                ts.isArrayLiteralExpression(initializer)) &&
            !heldOnlyByPluginStores(symbol, declaration)
        )
            return unwrapped;
        return resolve(initializer);
    };
    const probeStaticArrayLiteral = (
        expression: ts.Expression,
    ): ts.ArrayLiteralExpression | undefined => {
        const resolved = resolve(expression);
        return ts.isArrayLiteralExpression(resolved) ? resolved : undefined;
    };
    return {
        checker,
        program,
        unwrap: unwrapExpression,
        resolveStaticExpression: resolve,
        propertyName: propertyKey,
        objectProperty,
        probeStaticArrayLiteral,
        expectStaticArrayElements: (expression) => {
            const array = probeStaticArrayLiteral(expression);
            if (!array || array.elements.some(ts.isSpreadElement))
                return refuse(
                    expression,
                    "A MaterialPlugin's list other than an array literal generation knows is not reached by the IR pipeline yet.",
                );
            return [...array.elements];
        },
        compileStaticString: (expression) => {
            const resolved = resolve(expression);
            return ts.isStringLiteral(resolved) ||
                ts.isNoSubstitutionTemplateLiteral(resolved)
                ? resolved.text
                : refuse(
                      expression,
                      "A MaterialPlugin's string other than a literal is not reached by the IR pipeline yet.",
                  );
        },
        // A texture a member names, as the pin's stored texture, and a
        // factory's argument: the reach reads them at run time.
        compileValue: (expression) =>
            pinnedHandleKind(checker.getTypeAtLocation(expression)) ===
            "texture"
                ? {
                      kind: "texture",
                      cpp: "",
                      textureStorage: "stored",
                      dataType: { kind: "handle", handle: "texture" },
                  }
                : ts.isCallExpression(expression.parent) &&
                    expression.parent.arguments.some(
                        (argument) => argument === expression,
                    )
                  ? { kind: "record", cpp: "", recordProperties: {} }
                  : refuse(expression, UNFOLDED),
        withRecordScopes: (_owner, _work, method) =>
            refuse(method ?? store, UNFOLDED),
        compileStoredDataFunction: (expression) => refuse(expression, UNFOLDED),
        dataValue: () => refuse(store, UNFOLDED),
        runGenerationFunction: (declaration, args, label) =>
            executeApplicationFunction(
                closedRunContext(checker),
                declaration,
                args,
                label,
            ),
        fail: (node, message) => refuse(node, message),
        bindings: {
            withBoundParameters: (_parameters, work) => work(),
        },
        dataLowerer: {
            fixedTupleElement: (_value, _index, node) => refuse(node, UNFOLDED),
        },
    };
}
