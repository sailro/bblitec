import assert from "node:assert/strict";
import test from "node:test";
import { createCompilerProgram } from "../src/compiler/program.js";
import { engineStage, irPrimaryCanvasContext } from "../src/ir/engine.js";
import { lowerProgram } from "../src/ir/frontend.js";
import { printProgram } from "../src/ir/print.js";

// The packages a program imports that a native build replaces.

test("the physics engine module's import and load reach nothing, and need no event loop", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `import HavokPhysics from "@babylonjs/havok";
import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    console.log(hknp === undefined);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`,
        "ir-physics-module.ts",
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const lines = printProgram(ir, checker).split("\n");
    assert.ok(
        lines.some((line) =>
            /declare hknp#\d+ = constant\(undefined\)/.test(line),
        ),
        lines.join("\n"),
    );
    // Its arguments run nothing: the locateFile closure is no function.
    assert.ok(
        !lines.some((line) => line.includes("locateFile")),
        lines.join("\n"),
    );
    assert.equal(
        engineStage(
            ir,
            checker,
            irPrimaryCanvasContext(program, checker, sourceFile),
        ).realm,
        false,
    );
});
