/**
 * Whether the modules a dynamic import loads evaluate closed: their top
 * levels, and every program function those call, read no name the
 * document, the engine or WebGPU declares but the page's origin, which
 * nothing changes, and call only program functions and the default library. Their evaluation then reaches nothing but their
 * own state, which no code reads before the import resolves, so the IR
 * evaluates them with the program's modules, before the importer
 * (`Frontend.moduleOrder`).
 */
import ts from "typescript";
import { aliasTarget, declarationOrigin } from "../compiler/symbols.js";

/** The members of `location` that say where the page is served from. */
const ORIGIN_MEMBERS: ReadonlySet<string> = new Set([
    "origin",
    "protocol",
    "host",
    "hostname",
    "port",
]);

/** The first node of `files`' evaluation that is not closed; undefined where it is. */
export function openEvaluationSite(
    checker: ts.TypeChecker,
    files: readonly ts.SourceFile[],
): ts.Node | undefined {
    const checked = new Set<ts.Node>();
    const resolved = (node: ts.Node): ts.Declaration | undefined => {
        const symbol = checker.getSymbolAtLocation(node);
        const target = symbol && aliasTarget(checker, symbol);
        return target?.valueDeclaration ?? target?.declarations?.[0];
    };
    const fromDocument = (node: ts.Node): boolean => {
        const declaration = resolved(node);
        return (
            declaration !== undefined &&
            declarationOrigin(declaration) === "dom"
        );
    };
    // A function body the evaluation runs (a declaration's, or a variable's
    // function literal's): checked once.
    const body = (declaration: ts.Node): ts.Node | undefined => {
        const fn =
            ts.isVariableDeclaration(declaration) && declaration.initializer
                ? declaration.initializer
                : declaration;
        if (checked.has(fn)) return undefined;
        checked.add(fn);
        // A construction runs its class's field initializers, its
        // constructor and its base's.
        if (ts.isClassLike(fn)) {
            for (const member of fn.members) {
                const site = ts.isConstructorDeclaration(member)
                    ? body(member)
                    : ts.isPropertyDeclaration(member) && member.initializer
                      ? open(member.initializer)
                      : undefined;
                if (site) return site;
            }
            const base = fn.heritageClauses?.find(
                (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
            )?.types[0]?.expression;
            const declaration = base && resolved(base);
            return declaration && body(declaration);
        }
        const block = ts.isFunctionLike(fn)
            ? (fn as ts.FunctionLikeDeclaration).body
            : undefined;
        return block && open(block);
    };
    // A function literal the evaluation runs: called where it is written,
    // or handed to a call, which may call it.
    const runs = (node: ts.Node): boolean => {
        let at = node;
        while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
        const call = at.parent;
        return (
            (ts.isCallExpression(call) || ts.isNewExpression(call)) &&
            (call.expression === at ||
                (call.arguments ?? []).some((argument) => argument === at))
        );
    };
    const open = (root: ts.Node): ts.Node | undefined => {
        let found: ts.Node | undefined;
        const visit = (node: ts.Node): void => {
            if (found) return;
            // A function literal runs only where it is called (`runs`).
            if (ts.isFunctionLike(node) && node !== root && !runs(node)) return;
            if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node)) return;
            if (
                ts.isPropertyAccessExpression(node) &&
                ts.isIdentifier(node.expression) &&
                node.expression.text === "location" &&
                ORIGIN_MEMBERS.has(node.name.text) &&
                fromDocument(node.expression)
            )
                return;
            if (ts.isIdentifier(node)) {
                const declaration = resolved(node);
                const origin = declaration && declarationOrigin(declaration);
                if (
                    origin === "dom" ||
                    origin === "babylon" ||
                    origin === "webgpu"
                )
                    found = node;
                return;
            }
            if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
                let callee: ts.Expression = node.expression;
                while (ts.isParenthesizedExpression(callee))
                    callee = callee.expression;
                // A literal's body is visited where it is written.
                if (
                    !ts.isFunctionExpression(callee) &&
                    !ts.isArrowFunction(callee)
                ) {
                    const declaration = resolved(
                        ts.isPropertyAccessExpression(callee)
                            ? callee.name
                            : callee,
                    );
                    if (!declaration) {
                        found = node;
                        return;
                    }
                    if (
                        declarationOrigin(declaration) === "program" &&
                        !declaration.getSourceFile().isDeclarationFile
                    )
                        found = body(declaration);
                    if (found) return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(root);
        return found;
    };
    for (const file of files)
        for (const statement of file.statements) {
            if (
                ts.isFunctionDeclaration(statement) ||
                ts.isInterfaceDeclaration(statement) ||
                ts.isTypeAliasDeclaration(statement) ||
                ts.isImportDeclaration(statement) ||
                ts.isExportDeclaration(statement)
            )
                continue;
            const site = open(statement);
            if (site) return site;
        }
    return undefined;
}
