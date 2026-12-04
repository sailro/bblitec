import {
    isGlobalUndefined,
    libraryGlobal,
    namedMember,
    type NamedMember,
} from "./symbols.js";
// Generation-time lowering for source-owned compressed JSON documents.
//
// Babylon Lite keeps large NME graphs out of its browser bundles by storing
// gzip/base64 text in a scene-adjacent module.  The module's decoder uses the
// browser Compression Streams surface, but its result is immutable input to a
// generated graph, not runtime scene state.  Recognize that source shape and
// carry the parsed JSON through the compiler's existing record/tuple values.
// The match is structural so this is a format capability rather than a scene
// or export-name special case.
import { gunzipSync } from "node:zlib";
import ts from "typescript";

import {
    argumentAt,
    identifierText,
    unwrapExpression,
    functionKind,
    isAsyncFunction,
    isSuspensionPoint,
    variableKind,
} from "./syntax.js";

function identifierIs(
    expression: ts.Expression | undefined,
    expected: string,
): expression is ts.Identifier {
    return (
        !!expression &&
        identifierText(unwrapExpression(expression)) === expected
    );
}

function propertyCall(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    property: string,
): { call: ts.CallExpression; member: NamedMember } | undefined {
    const call = unwrapExpression(expression);
    if (
        !ts.isCallExpression(call) ||
        // Any `?.` in the chain may skip the call (`a?.b.decode()` too).
        ts.isOptionalChain(call) ||
        (call.typeArguments?.length ?? 0) !== 0
    )
        return undefined;
    const member = namedMember(checker, call.expression);
    return member?.name === property ? { call, member } : undefined;
}

function constBinding(
    statement: ts.Statement,
): { name: string; initializer: ts.Expression } | undefined {
    if (
        !ts.isVariableStatement(statement) ||
        variableKind(statement.declarationList) !== "const" ||
        statement.declarationList.declarations.length !== 1
    ) {
        return undefined;
    }
    const declaration = statement.declarationList.declarations[0]!;
    return ts.isIdentifier(declaration.name) && declaration.initializer
        ? {
              name: declaration.name.text,
              initializer: declaration.initializer,
          }
        : undefined;
}

function singleStatement(statement: ts.Statement): ts.Statement | undefined {
    return ts.isBlock(statement)
        ? statement.statements.length === 1
            ? statement.statements[0]
            : undefined
        : statement;
}

function isReturnOf(statement: ts.Statement, name: string): boolean {
    const only = singleStatement(statement);
    return (
        !!only &&
        ts.isReturnStatement(only) &&
        identifierIs(only.expression, name)
    );
}

function isContinue(statement: ts.Statement): boolean {
    const only = singleStatement(statement);
    return !!only && ts.isContinueStatement(only);
}

function isStringLiteral(expression: ts.Expression, expected: string): boolean {
    const unwrapped = unwrapExpression(expression);
    return ts.isStringLiteralLike(unwrapped) && unwrapped.text === expected;
}

function isPropertyRead(
    expression: ts.Expression,
    owner: string,
    property: string,
): boolean {
    const unwrapped = unwrapExpression(expression);
    return (
        ts.isPropertyAccessExpression(unwrapped) &&
        !unwrapped.questionDotToken &&
        unwrapped.name.text === property &&
        identifierIs(unwrapped.expression, owner)
    );
}

function plainIdentifierParameter(
    parameter: ts.ParameterDeclaration,
): parameter is ts.ParameterDeclaration & { name: ts.Identifier } {
    return (
        ts.isIdentifier(parameter.name) &&
        !parameter.dotDotDotToken &&
        !parameter.questionToken &&
        !parameter.initializer
    );
}

function isArrayCheck(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    value: string,
): boolean {
    const found = propertyCall(checker, expression, "isArray");
    return (
        !!found &&
        found.call.arguments.length === 1 &&
        libraryGlobal(checker, found.member.expression) === "Array" &&
        identifierIs(found.call.arguments[0], value)
    );
}

function isNegated(
    expression: ts.Expression,
    predicate: (operand: ts.Expression) => boolean,
): boolean {
    const unwrapped = unwrapExpression(expression);
    return (
        ts.isPrefixUnaryExpression(unwrapped) &&
        unwrapped.operator === ts.SyntaxKind.ExclamationToken &&
        predicate(unwrapped.operand)
    );
}

function isTypeOfComparison(
    expression: ts.Expression,
    owner: string,
    property: string | undefined,
    operator:
        | ts.SyntaxKind.EqualsEqualsEqualsToken
        | ts.SyntaxKind.ExclamationEqualsEqualsToken,
    expected: string,
): boolean {
    const comparison = unwrapExpression(expression);
    if (
        !ts.isBinaryExpression(comparison) ||
        comparison.operatorToken.kind !== operator ||
        !ts.isTypeOfExpression(unwrapExpression(comparison.left)) ||
        !isStringLiteral(comparison.right, expected)
    ) {
        return false;
    }
    const operand = unwrapExpression(
        (unwrapExpression(comparison.left) as ts.TypeOfExpression).expression,
    );
    return property === undefined
        ? identifierIs(operand, owner)
        : isPropertyRead(operand, owner, property);
}

function isMissingOrNonObjectGuard(
    statement: ts.Statement,
    value: string,
): boolean {
    if (
        !ts.isIfStatement(statement) ||
        statement.elseStatement ||
        !isContinue(statement.thenStatement)
    ) {
        return false;
    }
    const condition = unwrapExpression(statement.expression);
    return (
        ts.isBinaryExpression(condition) &&
        condition.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
        isNegated(condition.left, (operand) => identifierIs(operand, value)) &&
        isTypeOfComparison(
            condition.right,
            value,
            undefined,
            ts.SyntaxKind.ExclamationEqualsEqualsToken,
            "object",
        )
    );
}

function forOfBinding(
    statement: ts.Statement,
    collection: string,
): { name: string; statements: readonly ts.Statement[] } | undefined {
    if (
        !ts.isForOfStatement(statement) ||
        !ts.isVariableDeclarationList(statement.initializer) ||
        isSuspensionPoint(statement) ||
        variableKind(statement.initializer) !== "const" ||
        statement.initializer.declarations.length !== 1 ||
        !identifierIs(statement.expression, collection) ||
        !ts.isBlock(statement.statement)
    ) {
        return undefined;
    }
    const declaration = statement.initializer.declarations[0]!;
    return ts.isIdentifier(declaration.name) && !declaration.initializer
        ? {
              name: declaration.name.text,
              statements: statement.statement.statements,
          }
        : undefined;
}

/** The browser decoder's exact observable operations, independent of names. */
export function isGzipBase64JsonDecoder(
    checker: ts.TypeChecker,
    declaration: ts.FunctionDeclaration,
): boolean {
    if (
        !declaration.body ||
        functionKind(declaration) !== "async" ||
        declaration.parameters.length !== 1 ||
        !plainIdentifierParameter(declaration.parameters[0]!) ||
        declaration.body.statements.length !== 3
    ) {
        return false;
    }
    const encoded = declaration.parameters[0].name.text;
    const bytes = constBinding(declaration.body.statements[0]!);
    const stream = constBinding(declaration.body.statements[1]!);
    const returned = declaration.body.statements[2]!;
    if (
        !bytes ||
        !stream ||
        !ts.isReturnStatement(returned) ||
        !returned.expression
    ) {
        return false;
    }

    const byteFactory = propertyCall(checker, bytes.initializer, "from");
    if (
        !byteFactory ||
        byteFactory.call.arguments.length !== 2 ||
        libraryGlobal(checker, byteFactory.member.expression) !== "Uint8Array"
    ) {
        return false;
    }
    const decoded = unwrapExpression(argumentAt(byteFactory.call, 0));
    const mapper = unwrapExpression(argumentAt(byteFactory.call, 1));
    if (
        !ts.isCallExpression(decoded) ||
        decoded.questionDotToken ||
        (decoded.typeArguments?.length ?? 0) !== 0 ||
        libraryGlobal(checker, decoded.expression) !== "atob" ||
        decoded.arguments.length !== 1 ||
        !identifierIs(decoded.arguments[0], encoded) ||
        !ts.isArrowFunction(mapper) ||
        isAsyncFunction(mapper) ||
        mapper.parameters.length !== 1 ||
        !plainIdentifierParameter(mapper.parameters[0]!) ||
        ts.isBlock(mapper.body)
    ) {
        return false;
    }
    const char = mapper.parameters[0].name.text;
    const charCodeAt = propertyCall(checker, mapper.body, "charCodeAt");
    if (
        !charCodeAt ||
        charCodeAt.call.arguments.length !== 1 ||
        !ts.isNumericLiteral(
            unwrapExpression(argumentAt(charCodeAt.call, 0)),
        ) ||
        Number(
            (
                unwrapExpression(
                    argumentAt(charCodeAt.call, 0),
                ) as ts.NumericLiteral
            ).text,
        ) !== 0 ||
        !identifierIs(charCodeAt.member.expression, char)
    ) {
        return false;
    }

    const pipeThrough = propertyCall(
        checker,
        stream.initializer,
        "pipeThrough",
    );
    if (!pipeThrough || pipeThrough.call.arguments.length !== 1) return false;
    const streamCall = propertyCall(
        checker,
        pipeThrough.member.expression,
        "stream",
    );
    const decompressor = unwrapExpression(argumentAt(pipeThrough.call, 0));
    if (
        !streamCall ||
        streamCall.call.arguments.length !== 0 ||
        !ts.isNewExpression(unwrapExpression(streamCall.member.expression)) ||
        !ts.isNewExpression(decompressor)
    ) {
        return false;
    }
    const blob = unwrapExpression(
        streamCall.member.expression,
    ) as ts.NewExpression;
    if (
        libraryGlobal(checker, blob.expression) !== "Blob" ||
        (blob.typeArguments?.length ?? 0) !== 0 ||
        blob.arguments?.length !== 1 ||
        !ts.isArrayLiteralExpression(unwrapExpression(argumentAt(blob, 0))) ||
        (unwrapExpression(argumentAt(blob, 0)) as ts.ArrayLiteralExpression)
            .elements.length !== 1 ||
        !identifierIs(
            (unwrapExpression(argumentAt(blob, 0)) as ts.ArrayLiteralExpression)
                .elements[0],
            bytes.name,
        ) ||
        libraryGlobal(checker, decompressor.expression) !==
            "DecompressionStream" ||
        (decompressor.typeArguments?.length ?? 0) !== 0 ||
        decompressor.arguments?.length !== 1 ||
        !isStringLiteral(argumentAt(decompressor, 0), "gzip")
    ) {
        return false;
    }

    const awaited = unwrapExpression(returned.expression);
    if (!ts.isAwaitExpression(awaited)) return false;
    const jsonCall = propertyCall(checker, awaited.expression, "json");
    if (
        !jsonCall ||
        jsonCall.call.arguments.length !== 0 ||
        !ts.isNewExpression(unwrapExpression(jsonCall.member.expression))
    ) {
        return false;
    }
    const response = unwrapExpression(
        jsonCall.member.expression,
    ) as ts.NewExpression;
    return (
        libraryGlobal(checker, response.expression) === "Response" &&
        (response.typeArguments?.length ?? 0) === 0 &&
        response.arguments?.length === 1 &&
        identifierIs(response.arguments[0], stream.name)
    );
}

function isArrayGuard(
    checker: ts.TypeChecker,
    statement: ts.Statement,
    array: string,
    miss: (statement: ts.Statement) => boolean,
): boolean {
    return (
        ts.isIfStatement(statement) &&
        !statement.elseStatement &&
        isNegated(statement.expression, (operand) =>
            isArrayCheck(checker, operand, array),
        ) &&
        miss(statement.thenStatement)
    );
}

function isInputAliasLoop(
    checker: ts.TypeChecker,
    statement: ts.Statement,
    inputs: string,
): boolean {
    const loop = forOfBinding(statement, inputs);
    if (!loop || loop.statements.length !== 3) return false;
    const [guard, entryStatement, assignmentGuard] = loop.statements;
    const entry = constBinding(entryStatement!);
    if (
        !isMissingOrNonObjectGuard(guard!, loop.name) ||
        !entry ||
        !identifierIs(entry.initializer, loop.name) ||
        !ts.isIfStatement(assignmentGuard!) ||
        assignmentGuard.elseStatement
    ) {
        return false;
    }
    const condition = unwrapExpression(assignmentGuard.expression);
    if (
        !ts.isBinaryExpression(condition) ||
        condition.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken
    ) {
        return false;
    }
    const missing = unwrapExpression(condition.left);
    if (
        !ts.isBinaryExpression(missing) ||
        missing.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken ||
        !isPropertyRead(missing.left, entry.name, "inputName") ||
        !isGlobalUndefined(checker, missing.right) ||
        !isTypeOfComparison(
            condition.right,
            entry.name,
            "name",
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            "string",
        )
    ) {
        return false;
    }
    const assignment = singleStatement(assignmentGuard.thenStatement);
    if (!assignment || !ts.isExpressionStatement(assignment)) return false;
    const binary = unwrapExpression(assignment.expression);
    return (
        ts.isBinaryExpression(binary) &&
        binary.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isPropertyRead(binary.left, entry.name, "inputName") &&
        isPropertyRead(binary.right, entry.name, "name")
    );
}

/** The compatibility pass the compressed NME modules apply after decoding. */
export function isInputNameAliasRestorer(
    checker: ts.TypeChecker,
    declaration: ts.FunctionDeclaration,
): boolean {
    if (
        !declaration.body ||
        functionKind(declaration) !== "plain" ||
        declaration.parameters.length !== 1 ||
        !plainIdentifierParameter(declaration.parameters[0]!) ||
        declaration.body.statements.length !== 4
    ) {
        return false;
    }
    const json = declaration.parameters[0].name.text;
    const [blocksStatement, blocksGuard, blockLoopStatement, returned] =
        declaration.body.statements;
    const blocks = constBinding(blocksStatement!);
    const blockLoop = blocks
        ? forOfBinding(blockLoopStatement!, blocks.name)
        : undefined;
    if (
        !blocks ||
        !isPropertyRead(blocks.initializer, json, "blocks") ||
        !isArrayGuard(checker, blocksGuard!, blocks.name, (statement) =>
            isReturnOf(statement, json),
        ) ||
        !blockLoop ||
        blockLoop.statements.length !== 4 ||
        !isReturnOf(returned!, json)
    ) {
        return false;
    }
    const [blockGuard, inputsStatement, inputsGuard, inputLoop] =
        blockLoop.statements;
    const inputs = constBinding(inputsStatement!);
    return (
        isMissingOrNonObjectGuard(blockGuard!, blockLoop.name) &&
        !!inputs &&
        isPropertyRead(inputs.initializer, blockLoop.name, "inputs") &&
        isArrayGuard(checker, inputsGuard!, inputs.name, isContinue) &&
        isInputAliasLoop(checker, inputLoop!, inputs.name)
    );
}

/** The input-name alias restorer's effect (`isInputNameAliasRestorer`), on a copy. */
export function restoreInputNameAliases(json: unknown): unknown {
    const clone = structuredClone(json);
    if (!clone || typeof clone !== "object" || Array.isArray(clone)) {
        return clone;
    }
    const blocks = (clone as { blocks?: unknown }).blocks;
    if (!Array.isArray(blocks)) return clone;
    for (const block of blocks) {
        if (!block || typeof block !== "object") continue;
        const inputs = (block as { inputs?: unknown }).inputs;
        if (!Array.isArray(inputs)) continue;
        for (const input of inputs) {
            if (!input || typeof input !== "object") continue;
            const entry = input as { name?: unknown; inputName?: unknown };
            if (
                entry.inputName === undefined &&
                typeof entry.name === "string"
            ) {
                entry.inputName = entry.name;
            }
        }
    }
    return clone;
}

/** The gzip/base64 JSON decoder's result (`isGzipBase64JsonDecoder`); throws on bad input. */
export function decodedGzipBase64Json(encoded: string): unknown {
    return JSON.parse(
        gunzipSync(Buffer.from(encoded, "base64")).toString("utf8"),
    );
}
