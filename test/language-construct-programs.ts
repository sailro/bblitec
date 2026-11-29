import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Every `check(...)` / `checkInRealm(...)` program of the
 * language-constructs tests whose source is a literal: the corpus the IR
 * pipeline is measured on.
 */
export function languageConstructPrograms(): {
    name: string;
    source: string;
}[] {
    const programs: { name: string; source: string }[] = [];
    for (const file of readdirSync("test")
        .filter((name) => /^language-constructs-.+\.test\.ts$/.test(name))
        .sort()) {
        const parsed = ts.createSourceFile(
            file,
            readFileSync(join("test", file), "utf8"),
            ts.ScriptTarget.Latest,
            true,
        );
        const visit = (node: ts.Node): void => {
            if (
                ts.isCallExpression(node) &&
                ts.isIdentifier(node.expression) &&
                (node.expression.text === "check" ||
                    node.expression.text === "checkInRealm")
            ) {
                const [name, source] = node.arguments;
                if (
                    name &&
                    source &&
                    ts.isStringLiteralLike(name) &&
                    ts.isStringLiteralLike(source)
                )
                    programs.push({ name: name.text, source: source.text });
            }
            ts.forEachChild(node, visit);
        };
        visit(parsed);
    }
    return programs;
}
