/**
 * A host page's inline module script that dynamically imports the program
 * entry (`if (...) { ... } else { await import("/src/main.ts"); }`).
 *
 * The script is compiled as part of the program: its statements lower before
 * the entry's module work, with the compiler's own condition folds, and the
 * entry import evaluates the entry. That import therefore has to be the last
 * statement the script runs, reached on a path generation decides; anything
 * after it would run after the entry, which is not represented.
 */
import ts from "typescript";
import type { PageLoaderProgram } from "./types.js";
import { unwrapExpression } from "./syntax.js";
import { dynamicImportSpecifier } from "../typescript-module-specifiers.js";


/** The script's entry import: `import(entry)`, `await import(entry)` or `void import(entry)`. */
export function pageLoaderEntryImport(
    loader: PageLoaderProgram,
): ts.ExpressionStatement | undefined {
    const find = (node: ts.Node): ts.ExpressionStatement | undefined => {
        if (ts.isExpressionStatement(node)) {
            let expression = unwrapExpression(node.expression, {
                await: true,
            });
            if (ts.isVoidExpression(expression))
                expression = unwrapExpression(expression.expression);
            if (dynamicImportSpecifier(expression)?.text === loader.specifier)
                return node;
        }
        return ts.forEachChild(node, find);
    };
    return find(loader.sourceFile);
}

/**
 * Where the entry import is not the last statement its script runs,
 * through blocks and conditions only: the node that follows something;
 * undefined where it is last.
 */
export function pageEntryImportMisplaced(
    entryImport: ts.ExpressionStatement,
): ts.Node | undefined {
    for (let node: ts.Node = entryImport; !ts.isSourceFile(node);) {
        const parent = node.parent;
        const last =
            ts.isBlock(parent) || ts.isSourceFile(parent)
                ? parent.statements.at(-1) === node
                : ts.isIfStatement(parent);
        if (!last) return node;
        node = parent;
    }
    return undefined;
}

/** Why an entry import is misplaced (`pageEntryImportMisplaced`). */
export const PAGE_ENTRY_IMPORT_MISPLACED =
    "The page's entry import must be the last statement its script runs, through blocks and conditions only.";

/** Why a script that never runs its entry import refuses. */
export const PAGE_ENTRY_IMPORT_UNREACHED =
    "The page's inline module script does not reach its entry import as a statement under this deployment.";

/** Why an entry import runs under a condition the run decides. */
export const PAGE_ENTRY_IMPORT_UNDECIDED =
    "The page's entry import runs under a condition generation does not decide.";

