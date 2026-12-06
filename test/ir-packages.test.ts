import assert from "node:assert/strict";
import test from "node:test";
import { lowered, staged } from "./ir-fixture.js";

// The packages a program imports that a native build replaces.

test("the physics engine module's import and load reach nothing, and need no event loop", () => {
    const source = `import HavokPhysics from "@babylonjs/havok";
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
`;
    // The frontend's IR, before the engine stage reads it.
    const lines = lowered(source, "ir-physics-module.ts").split("\n");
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
    assert.equal(staged(source, "ir-physics-module.ts").facts.realm, false);
});
