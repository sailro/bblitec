import ts from "typescript";
import {
    outermostWrapper,
    writeSiteOf,
    testsTruthinessOnly,
} from "./syntax.js";

/**
 * Every use of the binding reads one of its fields or tests its presence:
 * the object itself is never compared, handed on, enumerated, written or
 * called through.
 */
export function onlyReadsFields(
    symbolOf: (identifier: ts.Identifier) => ts.Symbol | undefined,
    declaration: ts.VariableDeclaration,
): boolean {
    const name = declaration.name as ts.Identifier;
    const symbol = symbolOf(name);
    const scope = ts.findAncestor(
        declaration,
        (node) => ts.isBlock(node) || ts.isSourceFile(node),
    );
    if (!scope || !symbol) return false;
    let escapes = false;
    const visit = (node: ts.Node): void => {
        if (escapes) return;
        if (
            ts.isIdentifier(node) &&
            node !== name &&
            node.text === name.text &&
            symbolOf(node) === symbol &&
            !isFieldReadOrTest(node)
        ) {
            escapes = true;
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(scope);
    return !escapes;
}

function isFieldReadOrTest(identifier: ts.Identifier): boolean {
    const use = outermostWrapper(identifier);
    const parent = use.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === use) {
        const access = outermostWrapper(parent);
        const target = access.parent;
        // A method call may write its receiver; a write names the field.
        return !(
            (ts.isCallExpression(target) && target.expression === access) ||
            writeSiteOf(parent) !== undefined
        );
    }
    return testsTruthinessOnly(use);
}
