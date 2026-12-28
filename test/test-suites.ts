import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, posix, resolve, sep } from "node:path";
import ts from "typescript";
import { isRelativeSpecifier } from "../src/typescript-module-specifiers.js";

export type TestSuite = "fast" | "native" | "shaders";

/** Tool-backed shader integration tests; compiler-only shader tests stay in fast/native. */
const shaderTests = new Set([
    "pinned-variant-shaders.test.ts",
    "sdl-storage-array.test.ts",
    "shader-compilation.test.ts",
    "shader-cache-publication.test.ts",
    "shader-builtins-standard.test.ts",
    "webgpu-subset.test.ts",
    "tint-stage-validation.test.ts",
]);

/** Partition every test, following local test helpers that launch subprocesses. */
export function testSuites(directory: string): Record<TestSuite, string[]> {
    const prefix = resolve(directory) + sep;
    const dependencies = new Map<string, string[]>();
    const launches = new Set<string>();
    function inspect(file: string): void {
        if (dependencies.has(file)) return;
        const imports: string[] = [];
        dependencies.set(file, imports);
        const source = ts.preProcessFile(
            readFileSync(file, "utf8"),
            true,
            false,
        );
        for (const { fileName: name } of source.importedFiles) {
            if (name === "node:child_process" || name === "child_process")
                launches.add(file);
            if (!isRelativeSpecifier(name)) continue;
            const target = resolve(dirname(file), name.replace(/\.js$/, ".ts"));
            // Production imports may contain optional tool paths; classify the test's own helpers.
            if (target.startsWith(prefix) && existsSync(target)) {
                imports.push(target);
                inspect(target);
            }
        }
    }
    function needsProcess(file: string, seen = new Set<string>()): boolean {
        if (seen.has(file)) return false;
        seen.add(file);
        return (
            launches.has(file) ||
            dependencies
                .get(file)!
                .some((dependency) => needsProcess(dependency, seen))
        );
    }
    const suites: Record<TestSuite, string[]> = {
        fast: [],
        native: [],
        shaders: [],
    };
    for (const name of readdirSync(directory)
        .filter((name) => name.endsWith(".test.ts"))
        .sort()) {
        const file = resolve(directory, name);
        inspect(file);
        const suite = shaderTests.has(name)
            ? "shaders"
            : needsProcess(file)
              ? "native"
              : "fast";
        suites[suite].push(name);
    }
    return suites;
}

/** The strings a file quotes, without their extension. */
function quotedNames(text: string): string[] {
    return [...text.matchAll(/["'`]([^"'`\s]+?)(?:\.\w+)*["'`]/g)].map(
        ([, name]) => name!,
    );
}

/**
 * The files of `directory`'s `fixtures` folder no TypeScript file there
 * reaches. A string names a fixture by its file name, its extension
 * optional, or, in a subfolder, by its path from `fixtures`; the
 * subfolder's own path names what it holds, its C++ sources only where it
 * is a CMake project, and those beside it that the project builds. Where
 * the file runs fixtures by name (a `run*Fixture(s)` helper, or a
 * `fixtures/${name}` path of its own), so does the file name without its
 * `-check`; where it composes `fixtures/<folder>/${name}`, so does the name
 * alone. A fixture reached reaches those it imports, includes or loads.
 */
export function unnamedFixtures(directory: string): string[] {
    const named = new Set<string>();
    for (const file of readdirSync(directory)) {
        if (!file.endsWith(".ts")) continue;
        const text = readFileSync(resolve(directory, file), "utf8");
        const composes = /\brun\w*Fixtures?\b|fixtures\/\$\{/.test(text);
        const folders = [...text.matchAll(/\bfixtures\/([\w/-]+)\/\$\{/g)].map(
            ([, folder]) => folder!,
        );
        for (const quoted of quotedNames(text)) {
            const name = quoted.replace(/^.*\bfixtures\//, "");
            named.add(name);
            if (composes) named.add(`${name}-check`);
            for (const folder of folders) named.add(`${folder}/${name}`);
        }
    }
    const fixtures = resolve(directory, "fixtures");
    const files = readdirSync(fixtures, { recursive: true, encoding: "utf8" })
        .filter((file) => statSync(resolve(fixtures, file)).isFile())
        .map((file) => file.replaceAll(sep, posix.sep))
        .sort();
    const stem = (file: string): string => file.replace(/(?:\.\w+)+$/, "");
    const isReached = (file: string): boolean => {
        if (named.has(stem(file))) return true;
        const folder = posix.dirname(file);
        return (
            folder !== "." &&
            named.has(folder) &&
            (!file.endsWith(".cpp") ||
                files.includes(`${folder}/CMakeLists.txt`))
        );
    };
    const reached = new Set<string>();
    for (let before = -1; before !== reached.size;) {
        before = reached.size;
        for (const file of files) {
            if (reached.has(file) || !isReached(file)) continue;
            reached.add(file);
            const text = readFileSync(resolve(fixtures, file), "utf8");
            for (const name of quotedNames(text))
                named.add(posix.join(posix.dirname(file), name));
        }
    }
    return files.filter((file) => !reached.has(file));
}
