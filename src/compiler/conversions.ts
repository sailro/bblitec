import ts from "typescript";
import { sourceFileNodes } from "./analysis-walk.js";
import { libraryName } from "./symbols.js";
import {
    isAssignmentExpression,
    propertyKey,
    unwrapExpression,
} from "./syntax.js";
import {
    libraryDeclaredType,
    reachedTypes,
    tellsNothing,
} from "./type-facts.js";

/** The methods the language calls to make a primitive of an object. */
export const TO_PRIMITIVE_METHODS: ReadonlySet<string> = new Set([
    "toLocaleString",
    "toString",
    "valueOf",
]);

/** The method `JSON.stringify` calls of an object. */
export const TO_JSON_METHODS: ReadonlySet<string> = new Set(["toJSON"]);

/** The binary operators that make primitives of both operands, compound assignments' included. */
const CONVERTING_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
    ts.SyntaxKind.PlusToken,
    ts.SyntaxKind.MinusToken,
    ts.SyntaxKind.AsteriskToken,
    ts.SyntaxKind.AsteriskAsteriskToken,
    ts.SyntaxKind.SlashToken,
    ts.SyntaxKind.PercentToken,
    ts.SyntaxKind.AmpersandToken,
    ts.SyntaxKind.BarToken,
    ts.SyntaxKind.CaretToken,
    ts.SyntaxKind.LessThanLessThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.PlusEqualsToken,
    ts.SyntaxKind.MinusEqualsToken,
    ts.SyntaxKind.AsteriskEqualsToken,
    ts.SyntaxKind.AsteriskAsteriskEqualsToken,
    ts.SyntaxKind.SlashEqualsToken,
    ts.SyntaxKind.PercentEqualsToken,
    ts.SyntaxKind.AmpersandEqualsToken,
    ts.SyntaxKind.BarEqualsToken,
    ts.SyntaxKind.CaretEqualsToken,
    ts.SyntaxKind.LessThanLessThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
]);

const CONVERTING_PREFIXES: ReadonlySet<ts.SyntaxKind> = new Set([
    ts.SyntaxKind.PlusToken,
    ts.SyntaxKind.MinusToken,
    ts.SyntaxKind.TildeToken,
]);

/** The operands `node` itself makes primitives of where they are objects: a template's span its value, an access its key. */
export function convertedOperands(node: ts.Node): readonly ts.Expression[] {
    if (ts.isTemplateSpan(node))
        return ts.isTaggedTemplateExpression(node.parent.parent)
            ? []
            : [node.expression];
    if (ts.isPrefixUnaryExpression(node))
        return CONVERTING_PREFIXES.has(node.operator) ? [node.operand] : [];
    if (ts.isBinaryExpression(node)) {
        const { kind } = node.operatorToken;
        if (kind === ts.SyntaxKind.InKeyword) return [node.left];
        return CONVERTING_OPERATORS.has(kind) ? [node.left, node.right] : [];
    }
    if (ts.isElementAccessExpression(node)) return [node.argumentExpression];
    return ts.isComputedPropertyName(node) ? [node.expression] : [];
}

/** Whether a value of `type` may be, or hold, an object the program gave methods of its own. */
export const mayHoldProgramObject = (
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean =>
    reachedTypes(checker, type).some(
        (each) =>
            tellsNothing(checker, each) ||
            // One an instantiation decides.
            (each.flags & ts.TypeFlags.InstantiableNonPrimitive) !== 0 ||
            // One of a class of the program that extends it.
            libraryName(each) === "Error" ||
            ((each.flags & ts.TypeFlags.Object) !== 0 &&
                !libraryDeclaredType(each)),
    );

/** A method of the program the language calls by `name`; no `body` for one only the run knows. */
export interface ConversionMethod {
    readonly name: string;
    readonly body: ts.FunctionLikeDeclaration | undefined;
}

const byProgram = new WeakMap<ts.Program, readonly ConversionMethod[]>();

/** The methods of the program a conversion of one of its objects may call: a class's, a literal's, or one stored later. */
export function conversionMethods(
    program: ts.Program,
): readonly ConversionMethod[] {
    let methods = byProgram.get(program);
    if (!methods)
        byProgram.set(
            program,
            (methods = program
                .getSourceFiles()
                .filter(
                    (file) =>
                        !file.isDeclarationFile &&
                        !program.isSourceFileFromExternalLibrary(file),
                )
                .flatMap((file) =>
                    sourceFileNodes(file).flatMap(conversionMethod),
                )),
        );
    return methods;
}

function conversionMethod(node: ts.Node): readonly ConversionMethod[] {
    const of = (
        name: string | undefined,
        value: ts.Node | undefined,
    ): readonly ConversionMethod[] => {
        if (
            name === undefined ||
            !(TO_PRIMITIVE_METHODS.has(name) || TO_JSON_METHODS.has(name))
        )
            return [];
        const held =
            value && ts.isExpression(value) ? unwrapExpression(value) : value;
        return [
            {
                name,
                body:
                    held &&
                    (ts.isMethodDeclaration(held) ||
                        ts.isArrowFunction(held) ||
                        ts.isFunctionExpression(held))
                        ? held
                        : undefined,
            },
        ];
    };
    if (ts.isMethodDeclaration(node))
        return node.body ? of(propertyKey(node.name), node) : [];
    if (ts.isAccessor(node)) return of(propertyKey(node.name), undefined);
    if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node))
        return of(propertyKey(node.name), node.initializer);
    if (ts.isShorthandPropertyAssignment(node))
        return of(node.name.text, undefined);
    if (!isAssignmentExpression(node)) return [];
    const target = unwrapExpression(node.left);
    return ts.isPropertyAccessExpression(target)
        ? of(target.name.text, node.right)
        : [];
}
