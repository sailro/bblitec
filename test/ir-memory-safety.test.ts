import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("IR memory safety fixture covers realm isolation, weak collections, weak engine, bounded shapes, slot recycling, coroutines and Value teardown", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    const directory = resolve("artifacts/ir-memory-safety-check");
    mkdirSync(directory, { recursive: true });
    const executable = resolve(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/DBBLITE_WORKERS=1",
        "/DBBLITE_OFFSCREEN_SURFACES=1",
        "/DBBLITE_SCENE_NODE_TRANSFORMS=0",
        resolve("test/fixtures/ir-memory-safety-check.cpp"),
        `/Fo${directory}/`,
        `/Fe${executable}`,
    ]);
    const result = spawnSync(executable, {
        encoding: "utf8",
        timeout: 20000,
        env: tools.environment,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "ok");
});

test("CPP-1 emitted globals, inline caches and lazy globals are realm-isolated and reset on realm exit", () => {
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

test("CPP-3 non-local Value arguments copy before binding to const Value& when callee mutates source storage", (t) => {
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

test("CPP-7 native/CMakePresets.json defines ASan+UBSan, TSan and Windows ASan presets", () => {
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
