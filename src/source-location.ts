// The one 1-based source position every diagnostic formatter shares.
//
// Four formatters used to repeat the `getSourceFile` +
// `getLineAndCharacterOfPosition` + `+1` arithmetic — the compiler's
// `fail` and feature-site recorder, the data lowerer's checked-index
// label, and the pin lowerer's `contractError`. Each keeps its own label
// policy (what the file is called, whether the column is shown); the
// position itself is derived here once.
import ts from "typescript";

interface SourceLocation {
    file: ts.SourceFile;
    /** 1-based. */
    line: number;
    /** 1-based. */
    character: number;
}

/** Where `node` starts, as the 1-based position diagnostics print. */
export function sourceLocation(node: ts.Node): SourceLocation {
    let current: ts.Node = node;
    let original = ts.getOriginalNode(current);
    let file = original.getSourceFile();
    while (!file && current.parent) {
        current = current.parent;
        original = ts.getOriginalNode(current);
        file = original.getSourceFile();
    }
    const position = file.getLineAndCharacterOfPosition(
        original.getStart(file),
    );
    return {
        file,
        line: position.line + 1,
        character: position.character + 1,
    };
}

/** The refusal every contract states: the pinned location, then the message. */
export function contractError(node: ts.Node, message: string): never {
    const { file, line, character } = sourceLocation(node);
    throw new Error(`${file.fileName}:${line}:${character}: ${message}`);
}

let kindNames: Map<number, string> | undefined;

/**
 * The name of a syntax kind as a reader knows it. `ts.SyntaxKind[kind]`
 * answers with a range marker (`FirstStatement`, `LastLiteralToken`) for
 * the kinds that begin or end one; the first named kind for each value is
 * the one to print.
 */
export function syntaxKindName(kind: ts.SyntaxKind): string {
    if (!kindNames) {
        kindNames = new Map();
        for (const [name, value] of Object.entries(ts.SyntaxKind)) {
            if (
                typeof value !== "number" ||
                /^(?:First|Last)[A-Z]/.test(name) ||
                kindNames.has(value)
            )
                continue;
            kindNames.set(value, name);
        }
    }
    return kindNames.get(kind) ?? String(kind);
}
