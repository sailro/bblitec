/**
 * A module-relative asset helper: a program function `(path, moduleUrl)`
 * that builds `new URL(path, moduleUrl)`, rewrites its pathname with
 * literal `replace`s, and returns its `href`. Called against the module's
 * own URL (`import.meta.url`) with a path generation knows, it folds to the
 * package path `moduleRelativeUrl` resolves (deployment.ts), in the entry
 * compiler and in the IR's engine stage alike.
 */
import ts from "typescript";
import { libraryGlobal, namedMember } from "./symbols.js";
import {
    argumentAt,
    functionKind,
    identifierText,
    stringLiteralText,
} from "./syntax.js";

/** A helper's pathname rewrites, in order: each `[from, to]` of a `pathname.replace`. */
export type ModuleUrlPathReplacements = readonly (readonly [string, string])[];

/** Whether an expression, seen through no wrapper, is `import.meta.url`. */
export function isImportMetaUrlSyntax(expression: ts.Expression): boolean {
    return (
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === "url" &&
        ts.isMetaProperty(expression.expression) &&
        expression.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
        expression.expression.name.text === "meta"
    );
}

/** A module-relative asset helper's pathname rewrites, or undefined for another function. */
export function moduleRelativeAssetHelper(
    checker: ts.TypeChecker,
    declaration: ts.FunctionDeclaration,
): ModuleUrlPathReplacements | undefined {
    if (
        !declaration.body ||
        functionKind(declaration) !== "plain" ||
        declaration.parameters.length !== 2 ||
        declaration.parameters.some((parameter) => parameter.dotDotDotToken)
    )
        return undefined;
    const pathParameter = declaration.parameters[0]!.name;
    const moduleParameter = declaration.parameters[1]!.name;
    if (!ts.isIdentifier(pathParameter) || !ts.isIdentifier(moduleParameter))
        return undefined;
    return moduleUrlPathReplacements(
        checker,
        declaration.body,
        pathParameter.text,
        moduleParameter.text,
    );
}

function moduleUrlPathReplacements(
    checker: ts.TypeChecker,
    body: ts.Block,
    pathParameter: string,
    moduleParameter: string,
): ModuleUrlPathReplacements | undefined {
    const [declarationStatement, ...tail] = body.statements;
    const returned = tail.at(-1);
    if (
        !declarationStatement ||
        !ts.isVariableStatement(declarationStatement) ||
        declarationStatement.declarationList.declarations.length !== 1 ||
        !returned ||
        !ts.isReturnStatement(returned) ||
        !returned.expression
    ) {
        return undefined;
    }
    const declaration = declarationStatement.declarationList.declarations[0]!;
    if (
        !ts.isIdentifier(declaration.name) ||
        !declaration.initializer ||
        !ts.isNewExpression(declaration.initializer) ||
        libraryGlobal(checker, declaration.initializer.expression) !== "URL" ||
        declaration.initializer.arguments?.length !== 2 ||
        identifierText(argumentAt(declaration.initializer, 0)) !==
            pathParameter ||
        identifierText(argumentAt(declaration.initializer, 1)) !==
            moduleParameter
    ) {
        return undefined;
    }
    const urlVariable = declaration.name.text;
    if (
        !ts.isPropertyAccessExpression(returned.expression) ||
        !ts.isIdentifier(returned.expression.expression) ||
        returned.expression.expression.text !== urlVariable ||
        returned.expression.name.text !== "href"
    ) {
        return undefined;
    }
    const replacements: [string, string][] = [];
    for (const statement of tail.slice(0, -1)) {
        if (
            !ts.isExpressionStatement(statement) ||
            !ts.isBinaryExpression(statement.expression) ||
            statement.expression.operatorToken.kind !==
                ts.SyntaxKind.EqualsToken
        ) {
            return undefined;
        }
        const assignment = statement.expression;
        const left = namedMember(checker, assignment.left);
        const call = assignment.right;
        const replace = ts.isCallExpression(call)
            ? namedMember(checker, call.expression)
            : undefined;
        const read = replace && namedMember(checker, replace.expression);
        if (
            !left ||
            !ts.isIdentifier(left.expression) ||
            left.expression.text !== urlVariable ||
            left.name !== "pathname" ||
            !ts.isCallExpression(call) ||
            replace?.name !== "replace" ||
            !read ||
            !ts.isIdentifier(read.expression) ||
            read.expression.text !== urlVariable ||
            read.name !== "pathname" ||
            call.arguments.length !== 2
        ) {
            return undefined;
        }
        const from = stringLiteralText(argumentAt(call, 0));
        const to = stringLiteralText(argumentAt(call, 1));
        if (from === undefined || to === undefined) {
            return undefined;
        }
        replacements.push([from, to]);
    }
    return replacements;
}
