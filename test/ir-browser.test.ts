import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const native = optionalNativeFixtureTools(false);

// The browser host's operations through the IR pipeline, spelled by the
// owners the entry compiler spells them with.

test("performance.now reads the IR event loop's clock in a program without an engine", (t) => {
    const source = `const start = performance.now();
let sum = 0;
for (let i = 0; i < 1000; i++) sum += i;
const end = performance.now();
console.log(start >= 0, end >= start, sum);
`;
    const { cpp } = compileIrSource(source, { fileName: "performance-now.ts" });
    assert.ok(
        cpp.includes("g0_start.init(bbl::pal::EventLoop::current().now());"),
        cpp,
    );
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-browser/performance-now", cpp, {
            expectedOutput: "true true 499500\n",
        });
    });
});

test("performance.now reads the platform clock the entry compiler reads in an engine program", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    console.log(performance.now() >= 0);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`,
        { fileName: "performance-now-engine.ts" },
    );
    assert.match(cpp, /bbl::pal::performance_milliseconds\(\) >= 0/);
});
