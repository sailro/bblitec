import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    runHeaderFixture,
} from "./native-fixture.js";
import { nodeSettled } from "./language-construct-programs.js";

test("IR memory safety fixture covers realm isolation, weak collections, weak engine, bounded shapes, slot recycling, coroutines and Value teardown", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runHeaderFixture(tools, "ir-memory-safety-check", [
        "/DBBLITE_WORKERS=1",
        "/DBBLITE_OFFSCREEN_SURFACES=1",
        "/DBBLITE_SCENE_NODE_TRANSFORMS=0",
        "/DBBLITE_WEB_OBJECTS=1",
    ]);
});

test("emitted globals, inline caches and lazy globals are realm-isolated and reset on realm exit", () => {
    const source = `
let count = 0;
const items: number[] = [];
const dyn = { v: 3 };
if (Math.random() > 2) Object.defineProperty(dyn, String(dyn), { value: 1 });
function bump(box: { v: number }): number {
    count += box.v;
    items.push(count);
    return count;
}
console.log(bump(dyn), items.length);
`;
    const { cpp } = compileIrSource(source, { fileName: "realm-globals.ts" });
    assert.match(cpp, /thread_local bbl::ir::Binding<double> \w+_count;/);
    assert.match(cpp, /bbl::js::realm_scratch<Slot>\(\)\.value/);
    assert.match(cpp, /bbl::ir::SiteCaches<caches_\w+_sites, \d+, \d+>/);
    assert.match(cpp, /caches_\w+::reset\(\);/);
    assert.match(cpp, /bbl::ir::on_realm_exit\(\[\] \{/);
});

test("non-local Value arguments copy before binding to const Value& when callee mutates source storage", (t) => {
    const source = `
interface Holder {
    payload: unknown;
}
const holder: Holder = { payload: "initial-value-longer-than-sso-buffer" };
const list: unknown[] = ["element-zero-longer-than-sso-buffer"];

function readAfterHolderOverwrite(x: unknown): string {
    holder.payload = "overwritten-string-content-here";
    return String(x);
}

function readAfterListOverwrite(x: unknown): string {
    for (let i = 0; i < 64; i++) {
        list.push("grow-" + i);
    }
    list[0] = "replaced-element-zero";
    return String(x);
}

const a = readAfterHolderOverwrite(holder.payload);
const b = readAfterListOverwrite(list[0]);
console.log(a);
console.log(b);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "reference-arg-aliasing.ts",
    });
    assert.match(cpp, /bbl::ir::Value\(/);
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runGeneratedProgram(tools, "ir-memory-safety/reference-arg-aliasing", cpp, {
        expectedOutput:
            "initial-value-longer-than-sso-buffer\nelement-zero-longer-than-sso-buffer\n",
        flags: [...OBSERVE_CONSOLE_FLAGS],
    });
});

for (const { program, keeps } of [
    {
        program: "replaced-closures",
        keeps: "a closure keeps its captures while a call it makes replaces what holds it",
    },
    {
        program: "removed-members",
        keeps: "a loop keeps the member its body removes or replaces in the container",
    },
])
    test(`${keeps}, under AddressSanitizer`, async (t) => {
        const tools = optionalNativeFixtureTools(false);
        if (!tools) {
            t.skip("Requires the Windows native fixture compiler.");
            return;
        }
        const fileName = resolve(`test/fixtures/memory-programs/${program}.ts`);
        const source = readFileSync(fileName, "utf8");
        const { stdout, uncaught } = await nodeSettled(source);
        assert.equal(uncaught, undefined);
        runGeneratedProgram(
            tools,
            `ir-memory-safety/${program}`,
            compileIrSource(source, { fileName }).cpp,
            {
                flags: OBSERVE_CONSOLE_FLAGS,
                expectedOutput: stdout,
                asan: true,
            },
        );
    });

test("a terminated realm unwinds its program without running finally blocks or closing iterators", (t) => {
    const { cpp } = compileIrSource(
        `
function* steps() { try { yield 1; yield 2; } finally { console.log("closed"); } }
const custom: Iterable<number> = { [Symbol.iterator]() { return { next() { return { value: 1, done: false }; }, return() { console.log("returned"); return { value: 0, done: true }; } }; } };
const work = (): void => { console.log("work"); queueMicrotask(() => {}); console.log("ran on"); };
function attempt(run: () => void): void { try { run(); } catch (error) { console.log("caught", error); } finally { console.log("finally"); } }
attempt(() => { for (const _step of steps()) for (const _value of custom) work(); });
`,
        { fileName: "terminated-realm.ts" },
    );
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    // The program runs in a realm already told to end: it unwinds at the
    // first host call that checks.
    const main = "int main() { return bbl::ir::run(&bbl_program::entry); }";
    assert.ok(cpp.includes(main));
    runGeneratedProgram(
        tools,
        "ir-memory-safety/terminated-realm",
        cpp.replace(
            main,
            `int main() {
    const bbl::js::RealmScope realm;
    bbl::pal::EventLoop loop;
    loop.run([&] {
        loop.inbox()->terminate();
        bbl_program::entry();
    });
    return 0;
}`,
        ),
        { expectedOutput: "work\n", flags: [...OBSERVE_CONSOLE_FLAGS] },
    );
});

test("native/CMakePresets.json defines ASan+UBSan, TSan and Windows ASan presets", () => {
    const presets = JSON.parse(
        readFileSync(resolve("native/CMakePresets.json"), "utf8"),
    ) as {
        readonly configurePresets: readonly { readonly name: string }[];
        readonly buildPresets: readonly { readonly name: string }[];
    };
    const configureNames = new Set(presets.configurePresets.map((p) => p.name));
    const buildNames = new Set(presets.buildPresets.map((p) => p.name));
    for (const name of [
        "dev-asan-ubsan-posix",
        "dev-tsan-posix",
        "dev-asan-win",
    ]) {
        assert.ok(configureNames.has(name), `missing configure preset ${name}`);
        assert.ok(buildNames.has(name), `missing build preset ${name}`);
    }
});
