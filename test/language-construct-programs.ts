import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** A self-checking TypeScript program of the repository's tests. */
export interface CorpusProgram {
    readonly name: string;
    readonly source: string;
}

/**
 * Every `check(...)` / `checkInRealm(...)` program of the
 * language-constructs tests whose source is a literal.
 */
export function languageConstructPrograms(): CorpusProgram[] {
    const programs: CorpusProgram[] = [];
    for (const file of testFiles().filter(isLanguageConstructs)) {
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
        visit(parsed(file));
    }
    return programs;
}

/**
 * The self-checking programs the other native tests compile and run: a
 * literal source handed to `compileSource` in a function that runs the
 * result (`runGeneratedProgram`), directly or through a file's helper
 * that does both with its parameter. A program that imports anything
 * (the engine, another module) is left out: the corpus is the language.
 */
export function nativeTestPrograms(): CorpusProgram[] {
    const programs: CorpusProgram[] = [];
    for (const file of testFiles().filter(
        (name) => !isLanguageConstructs(name),
    )) {
        const text = readFileSync(join("test", file), "utf8");
        if (!text.includes("runGeneratedProgram(")) continue;
        const root = parsed(file);
        const stem = file.replace(/\.test\.ts$/, "");
        const helpers = runningHelpers(root);
        const add = (call: ts.CallExpression, source: ts.Expression): void => {
            if (!ts.isStringLiteralLike(source) || importsAnything(source.text))
                return;
            const label = call.arguments.find(
                (argument) =>
                    argument !== source && ts.isStringLiteralLike(argument),
            );
            const { line } = root.getLineAndCharacterOfPosition(
                call.getStart(root),
            );
            programs.push({
                name: `${stem}/${label && ts.isStringLiteralLike(label) ? label.text : `line-${line + 1}`}`,
                source: source.text,
            });
        };
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
                const callee = node.expression.text;
                const first = node.arguments[0];
                const enclosing = ts.findAncestor(
                    node.parent,
                    ts.isFunctionLike,
                );
                if (
                    callee === "compileSource" &&
                    first &&
                    enclosing &&
                    !helpers.has(enclosing) &&
                    callsOwn(enclosing, "runGeneratedProgram")
                )
                    add(node, first);
                for (const helper of helpers.values())
                    if (helper.name === callee) {
                        const source = node.arguments[helper.index];
                        if (source) add(node, source);
                    }
            }
            ts.forEachChild(node, visit);
        };
        visit(root);
    }
    return programs;
}

/** The corpus the IR pipeline is measured on: both readers' programs. */
export function irCorpusPrograms(): CorpusProgram[] {
    return [...languageConstructPrograms(), ...nativeTestPrograms()];
}

function testFiles(): string[] {
    return readdirSync("test")
        .filter((name) => name.endsWith(".test.ts"))
        .sort();
}

function isLanguageConstructs(file: string): boolean {
    return /^language-constructs-.+\.test\.ts$/.test(file);
}

function parsed(file: string): ts.SourceFile {
    return ts.createSourceFile(
        file,
        readFileSync(join("test", file), "utf8"),
        ts.ScriptTarget.Latest,
        true,
    );
}

/**
 * A file's functions that compile one of their parameters and run the
 * result: each one's name and that parameter's index.
 */
function runningHelpers(
    root: ts.SourceFile,
): Map<ts.Node, { name: string; index: number }> {
    const helpers = new Map<ts.Node, { name: string; index: number }>();
    const visit = (node: ts.Node): void => {
        if (
            (ts.isFunctionDeclaration(node) ||
                ts.isArrowFunction(node) ||
                ts.isFunctionExpression(node)) &&
            callsOwn(node, "runGeneratedProgram")
        ) {
            const name = helperName(node);
            const names = node.parameters.map((parameter) =>
                ts.isIdentifier(parameter.name) ? parameter.name.text : "",
            );
            const compiled = ownCalls(node, "compileSource")
                .map((call) => call.arguments[0])
                .flatMap((argument) =>
                    argument
                        ? names.filter(
                              (name) => name !== "" && mentions(argument, name),
                          )
                        : [],
                );
            const index =
                compiled[0] === undefined ? -1 : names.indexOf(compiled[0]);
            if (name !== undefined && index >= 0)
                helpers.set(node, { name, index });
        }
        ts.forEachChild(node, visit);
    };
    visit(root);
    return helpers;
}

/** A function's own name, or the name of the variable it initializes. */
function helperName(fn: ts.FunctionLikeDeclaration): string | undefined {
    if (ts.isFunctionDeclaration(fn)) return fn.name?.text;
    const parent = fn.parent;
    return ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name.text
        : undefined;
}

/** The calls of `name` a function makes itself, not in the functions it nests. */
function ownCalls(fn: ts.Node, name: string): ts.CallExpression[] {
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
        if (node !== fn && ts.isFunctionLike(node)) return;
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === name
        )
            calls.push(node);
        ts.forEachChild(node, visit);
    };
    visit(fn);
    return calls;
}

function callsOwn(fn: ts.Node, name: string): boolean {
    return ownCalls(fn, name).length > 0;
}

function mentions(node: ts.Node, name: string): boolean {
    return (
        (ts.isIdentifier(node) && node.text === name) ||
        ts.forEachChild(node, (child) => mentions(child, name) || undefined) ===
            true
    );
}

/**
 * Whether a program reaches another module: an import or re-export (the
 * engine, another file), `import(...)`, or `import.meta` (a worker's
 * file beside it).
 */
function importsAnything(source: string): boolean {
    const file = ts.createSourceFile(
        "program.ts",
        source,
        ts.ScriptTarget.Latest,
        true,
    );
    const reaches = (node: ts.Node): boolean =>
        ts.isImportDeclaration(node) ||
        (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) ||
        (ts.isMetaProperty(node) &&
            node.keywordToken === ts.SyntaxKind.ImportKeyword) ||
        (ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        ts.forEachChild(node, (child) => reaches(child) || undefined) === true;
    return reaches(file);
}
