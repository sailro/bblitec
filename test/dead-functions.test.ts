import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { writtenOnlyInDeadFunctions } from "../src/compiler/dead-functions.js";
import { createCompilerProgram } from "../src/compiler/program.js";
import { declaredSymbol } from "../src/compiler/symbols.js";

/** Whether a program assigns its module-scope `profile` only in functions that never run. */
function keepsInitializer(rest: string): boolean {
    const { checker, sourceFile } = createCompilerProgram(
        `let profile = "low";\n${rest}`,
        "dead-functions.ts",
    );
    const statement = sourceFile.statements.find(ts.isVariableStatement)!;
    const name = statement.declarationList.declarations[0]!.name;
    assert.ok(ts.isIdentifier(name));
    return writtenOnlyInDeadFunctions(
        checker,
        [sourceFile],
        declaredSymbol(checker, name)!,
    );
}

const setter = "function set(next: string): void { profile = next; }\n";

test("a binding only never-run functions assign keeps its initializer", () => {
    for (const rest of [
        `export ${setter}`,
        "export const set = (next: string): void => { profile = next; };",
        // Held in a typed member no code calls.
        `interface Api { set(next: string): void }\n${setter}export const api: Api = { set };`,
        // A binding of a function type no code calls.
        "export let set: (next: string) => void = (next) => { profile = next; };",
    ])
        assert.equal(keepsInitializer(rest), true, rest);
});

test("a binding a function the program can run assigns does not", () => {
    for (const rest of [
        // Never assigned: a runtime binding all the same.
        "export const read = () => profile;",
        // Assigned as the module runs.
        'profile = "high";',
        `${setter}set("high");`,
        'const set = (next: string): void => { profile = next; };\nset("high");',
        // Handed out as a value.
        `${setter}window.addEventListener("click", () => ["high"].forEach(set));`,
        `interface Api { set(next: string): void }\n${setter}const api: Api = Object.freeze({ set });\napi.set("high");`,
        // Held by a const of a function type, then by a call through it.
        `${setter}const held: (next: string) => void = set;\nheld("high");`,
        'let set: (next: string) => void = (next) => { profile = next; };\nset("high");',
        // The same, where the binding also holds what no literal spells.
        'declare const other: (next: string) => void;\nlet set: (next: string) => void = (next) => { profile = next; };\nset("high");\nset = other;',
        // An unnamed function's runs are not followed.
        '[1].forEach(() => { profile = "high"; });',
        // One of two assigning functions runs.
        `${setter}export function reset(): void { profile = "low"; }\nset("high");`,
    ])
        assert.equal(keepsInitializer(rest), false, rest);
});
