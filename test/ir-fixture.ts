/** The IR pipeline's stages over one source, as the IR tests read them. */
import assert from "node:assert/strict";
import type ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import { engineStage, irPrimaryCanvasContext } from "../src/ir/engine.js";
import { lowerProgram } from "../src/ir/frontend.js";
import type { IrProgram } from "../src/ir/model.js";
import { printProgram } from "../src/ir/print.js";

/** The printed IR the frontend lowers `source` to. */
export function lowered(source: string, fileName = "ir-frontend.ts"): string {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    return printProgram(lowerProgram(program, checker, sourceFile), checker);
}

/** The IR of `source` after the engine stage: its facts and its printed form. */
export function staged(
    source: string,
    fileName = "ir-engine.ts",
): {
    ir: IrProgram;
    checker: ts.TypeChecker;
    facts: ReturnType<typeof engineStage>;
    dump: string;
} {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const facts = engineStage(
        ir,
        checker,
        irPrimaryCanvasContext(program, checker, sourceFile),
    );
    return { ir, checker, facts, dump: printProgram(ir, checker) };
}

/**
 * Every expected entry is a whole line of `text`, or matches one where it
 * is a pattern; `trim` compares the lines without their indentation.
 */
export function assertLines(
    text: string,
    expected: readonly (string | RegExp)[],
    options: { trim?: boolean } = {},
): void {
    const lines = text
        .split("\n")
        .map((line) => (options.trim ? line.trim() : line));
    for (const entry of expected)
        assert.ok(
            typeof entry === "string"
                ? lines.includes(entry)
                : lines.some((line) => entry.test(line)),
            `missing line:\n${entry}\nin:\n${text}`,
        );
}

/**
 * An engine program whose `main` runs `body` once its scene exists;
 * `imports` names what else it imports from the package (`type T` for a
 * type).
 */
export function engineProgram(
    body: string,
    options: { readonly imports?: readonly string[] } = {},
): string {
    const imports = [
        "createEngine",
        "createSceneContext",
        "registerScene",
        "startEngine",
        ...(options.imports ?? []),
    ].join(", ");
    return `import { ${imports} } from "babylon-lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
${body}
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
}
