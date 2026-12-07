import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";
import {
    apiHash,
    diffApi,
    extractApi,
    readApiSnapshot,
} from "../src/api-surface.js";
import { scanApiUsage } from "../src/api-usage.js";
import {
    assessApiCases,
    readApiReceipt,
    staleApiCases,
    type ApiCase,
} from "../src/api-evidence.js";
import { apiCoverageReport, apiReportHtml } from "../src/api-report.js";
import { loadApiSurface } from "../src/api-surface.js";
import { inspectApiBindings } from "../src/api-bindings.js";

const pin = {
    package: "@babylonjs/lite",
    version: "fixture",
    sourceVersion: "fixture",
};

test("API usage resolves named option bags and metrics exclude type containers", () => {
    const data = fixture(
        `export interface Options { used?: number; unused?: number }
        export declare function f(options: Options): void;`,
        `import { f } from './index';
        const options = { used: 3 }; f(options);`,
    );
    const file = data.program.getSourceFile(join(data.root, "consumer.ts"))!;
    const reached = new Set<ts.Node>();
    const visit = (node: ts.Node): void => {
        reached.add(node);
        ts.forEachChild(node, visit);
    };
    visit(file);
    const usage = scanApiUsage(data.program, data, data.root, reached);
    assert.ok(
        usage.uses.some((use) => use.id === "Options:interface.used:property"),
    );
    const report = apiCoverageReport(data.snapshot, usage, []);
    assert.equal(report.total, 4);
    assert.deepEqual(report.metrics.surface, {
        covered: 0,
        total: 3,
        percent: 0,
    });
});

test("API entry routing tells an export with an engine operation from one without", () => {
    const snapshot = loadApiSurface().snapshot;
    const selected = {
        ...snapshot,
        exports: {
            createEngine: "createEngine",
            activateSignal: "activateSignal",
        },
    };
    const bindings = inspectApiBindings(selected);
    assert.equal(
        bindings.find((binding) => binding.name === "createEngine")?.status,
        "route-found",
    );
    assert.equal(
        bindings.find((binding) => binding.name === "activateSignal")?.status,
        "no-route-observed",
    );
    const data = fixture("export declare function createEngine(): void;");
    const report = apiCoverageReport(
        data.snapshot,
        scanApiUsage(data.program, data, data.root),
        [],
        "",
        bindings,
    );
    assert.equal(report.adapters.routed, 1);
    assert.equal(report.adapters.exercised, 0);
});

function fixture(declarations: string, consumer = "") {
    const root = resolve("artifacts/api-inventory-unit");
    const entry = join(root, "index.d.ts");
    const use = join(root, "consumer.ts");
    const sources = new Map([
        [entry, declarations],
        [use, consumer],
    ]);
    const options: ts.CompilerOptions = {
        strict: true,
        noLib: true,
        noEmit: true,
        target: ts.ScriptTarget.ES2022,
    };
    const host = ts.createCompilerHost(options, true);
    host.fileExists = (path) => sources.has(resolve(path));
    host.directoryExists = (path) => resolve(path).startsWith(root);
    host.readFile = (path) => sources.get(resolve(path));
    host.getSourceFile = (path, version) => {
        const text = sources.get(resolve(path));
        return text === undefined
            ? undefined
            : ts.createSourceFile(path, text, version, true);
    };
    const program = ts.createProgram([entry, use], options, host);
    const surface = extractApi(program, program.getSourceFile(entry)!, pin);
    return { ...surface, program, root };
}

test("API inventory closes public declarations over private named types, inherited fields, aliases and nested options", () => {
    const { snapshot } = fixture(`
        interface Base { inherited?: number; }
        interface Hidden { unusedOption?: boolean; nested: { leaf: string }; }
        interface Unreachable { nope: string; }
        export interface Child extends Base { callback?: (value: Hidden) => void; }
        export type Selected = Pick<Hidden, 'nested'>;
        export declare function make(options: Hidden): Child;
        export { make as alias };
    `);
    assert.equal(snapshot.exports.alias, "make");
    assert.ok(
        snapshot.items.some(
            (item) => item.id === "Base:interface.inherited:property",
        ),
    );
    assert.ok(
        snapshot.items.some(
            (item) => item.id === "Hidden:interface.unusedOption:property",
        ),
    );
    assert.ok(
        snapshot.items.some((item) =>
            item.id.endsWith("nested:property.leaf:property"),
        ),
    );
    assert.ok(snapshot.items.some((item) => item.kind === "call"));
    assert.ok(!snapshot.items.some((item) => item.owner === "Unreachable"));
});

test("API overload identities survive formatting, comments, export ordering and overload insertion", () => {
    const before = fixture(
        `export declare function f(x: number): number; export declare function f(x: string): string;`,
    ).snapshot;
    const after =
        fixture(`/** new docs */ export declare function f( x : string ) : string;
        export declare function f(x: boolean): boolean; export declare function f(x: number): number;`).snapshot;
    const delta = diffApi(before, after);
    assert.equal(delta.added.length, 1);
    assert.deepEqual(delta.removed, []);
    assert.deepEqual(delta.changed, []);
});

test("API signatures retain generic constraints, optional and rest parameters, indexers and distinct accessors", () => {
    const { snapshot } = fixture(`export declare class C {
        private secret: number; protected hidden(): void;
        constructor(x?: number); static create<T extends C>(x: T, ...rest: T[]): C;
        get value(): number; set value(x: number);
        [key: string]: unknown;
    }`);
    assert.ok(
        !snapshot.items.some((item) =>
            /secret:property|hidden:method/.test(item.id),
        ),
    );
    for (const kind of ["constructor", "method", "get", "set", "index"])
        assert.ok(snapshot.items.some((item) => item.kind === kind));
    assert.match(
        snapshot.items.find((item) => item.kind === "method")!.declaration,
        /< T extends C >.*\.\.\. rest/,
    );
});

test("API changes to referenced option types invalidate callers and aliases transitively", () => {
    const source = (
        type: string,
    ) => `interface Nested { width: ${type} } export interface Options { nested: Nested }
        export type Alias = Options; export declare function f(options: Alias): void;`;
    const before = fixture(source("number")).snapshot;
    const after = fixture(source("string")).snapshot;
    const delta = diffApi(before, after);
    assert.deepEqual(delta.added, []);
    assert.ok(delta.changed.some((id) => id.startsWith("f:function:")));
    assert.ok(delta.changed.includes("Alias:type"));
});

test("API usage resolves overloads through imported aliases and separates option fields and read/write forms", () => {
    const data = fixture(
        `export interface Options { width?: number; depth?: number; }
        export interface Result { value: number; reset(x: number): void; reset(x: string): void; }
        export declare function create(x: number): Result;
        export declare function create(x: Options): Result;`,
        `
        import { create as alias } from './index';
        const saved = alias; const result = saved({ width: 3 });
        result.value += 1; result.reset('yes');
        const { value } = result;
        function neverCalled() { alias(5); }
    `,
    );
    const usage = scanApiUsage(data.program, data, data.root);
    assert.equal(
        usage.uses.filter(
            (use) => use.operation === "call" && use.id.startsWith("create:"),
        ).length,
        2,
    );
    const methodCalls = usage.uses.filter(
        (use) => use.operation === "call" && use.id.includes("reset"),
    );
    assert.equal(methodCalls.length, 1);
    assert.match(
        data.snapshot.items.find((item) => item.id === methodCalls[0]!.id)!
            .declaration,
        /string/,
    );
    assert.ok(
        usage.uses.some(
            (use) =>
                use.id.endsWith("width:property") &&
                use.operation === "provide",
        ),
    );
    assert.ok(!usage.uses.some((use) => use.id.endsWith("depth:property")));
    assert.ok(usage.uses.some((use) => use.operation === "read-write"));
    assert.ok(
        usage.uses.some(
            (use) =>
                use.operation === "read" && use.id.endsWith("value:property"),
        ),
    );
});

test("API observation never earns support, and evidence expires on source, case or declaration changes", () => {
    const data = fixture(
        `export declare function f(x: number): void;`,
        `import { f } from './index'; f(1);`,
    );
    const item = data.snapshot.items[0]!;
    const entry: ApiCase = {
        id: "f",
        level: "native",
        scope: "number 1",
        limitations: "other numbers untested",
        test: { file: "test/f.test.ts", name: "f" },
        targets: [{ id: item.id, fingerprint: item.fingerprint }],
    };
    const receipt = {
        schemaVersion: 1 as const,
        inputs: "current",
        cases: [
            {
                id: "f",
                definition: apiHash(JSON.stringify(entry)),
                status: "passed" as const,
            },
        ],
    };
    assert.equal(
        assessApiCases([entry], data.snapshot, receipt, "current")[0]!.status,
        "passed",
    );
    assert.equal(
        assessApiCases([entry], data.snapshot, receipt, "changed")[0]!.status,
        "stale",
    );
    assert.equal(
        assessApiCases(
            [{ ...entry, scope: "different" }],
            data.snapshot,
            receipt,
            "current",
        )[0]!.status,
        "stale",
    );
    assert.deepEqual(
        staleApiCases(
            [entry],
            fixture(`export declare function f(x: string): void;`).snapshot,
        ),
        ["f"],
    );
    const usage = scanApiUsage(data.program, data, data.root);
    assert.equal(
        apiCoverageReport(data.snapshot, usage, []).rows[0]!.status,
        "observed",
    );
    const assessed = assessApiCases([entry], data.snapshot, receipt, "current");
    assert.equal(
        apiCoverageReport(data.snapshot, usage, assessed).rows[0]!.status,
        "native-tested",
    );
    const refusal = {
        ...assessed[0]!,
        id: "refused-form",
        level: "refusal" as const,
    };
    assert.equal(
        apiCoverageReport(data.snapshot, usage, [...assessed, refusal]).rows[0]!
            .status,
        "partial",
    );
    assert.equal(
        apiCoverageReport(data.snapshot, usage, [refusal]).rows[0]!.status,
        "known-refusal",
    );
});

test("API usage does not credit a setter for reads or a getter for writes", () => {
    const data = fixture(
        `export declare class Counter { get value(): number; set value(value: number); }`,
        `
        import { Counter } from './index'; const counter = new Counter();
        counter.value = 2; const value = counter.value;
    `,
    );
    const uses = scanApiUsage(data.program, data, data.root).uses;
    assert.deepEqual(
        uses
            .filter((use) => use.id === "Counter:class.value:get")
            .map((use) => use.operation),
        ["read"],
    );
    assert.deepEqual(
        uses
            .filter((use) => use.id === "Counter:class.value:set")
            .map((use) => use.operation),
        ["write"],
    );
});

test("API snapshots reject malformed and duplicated baseline items", () => {
    const data = fixture(`export declare function f(): void;`);
    mkdirSync(data.root, { recursive: true });
    const path = join(data.root, "invalid.json");
    writeFileSync(
        path,
        JSON.stringify({
            ...data.snapshot,
            items: [data.snapshot.items[0], data.snapshot.items[0]],
        }),
    );
    assert.throws(() => readApiSnapshot(path), /Duplicate API items/);
    writeFileSync(
        path,
        JSON.stringify({ ...data.snapshot, items: [{ id: "f" }] }),
    );
    assert.throws(() => readApiSnapshot(path), /Invalid API item/);
});

test("API evidence runner rejects skipped, todo, missing and failed tests", () => {
    const root = resolve("artifacts/api-evidence-unit");
    const path = join(root, "dist/test/probe.test.js");
    mkdirSync(join(root, "dist/test"), { recursive: true });
    writeFileSync(
        path,
        `import test from 'node:test';
        test('pass', () => {}); test.skip('skip', () => {}); test.todo('todo');
        test('fail', () => { throw new Error('expected failure'); });`,
    );
    const entry = (name: string): ApiCase => ({
        id: name,
        level: "generation",
        scope: "fixture",
        limitations: "fixture",
        test: { file: "test/probe.test.ts", name },
        targets: [{ id: "fixture", fingerprint: "fixture" }],
    });
    const runner = pathToFileURL(resolve("dist/src/api-evidence.js")).href;
    const execute = (names: string[]) => {
        const result = join(root, "receipt.json");
        const code = `import { runApiCases } from ${JSON.stringify(runner)};
            import { writeFileSync } from 'node:fs';
            writeFileSync(${JSON.stringify(result)}, JSON.stringify(await runApiCases(${JSON.stringify(root)},
                ${JSON.stringify(names.map(entry))}, 'inputs')));`;
        const env = { ...process.env };
        delete env.NODE_TEST_CONTEXT;
        const script = join(root, "run.mjs");
        writeFileSync(script, code);
        execFileSync(process.execPath, [script], { env, stdio: "pipe" });
        return readApiReceipt(result)!;
    };
    const receipt = execute(["pass", "skip", "todo", "missing"]);
    assert.deepEqual(
        receipt.cases.map((row) => row.status),
        ["passed", "skipped", "skipped", "missing"],
    );
    assert.equal(execute(["fail"]).cases[0]!.status, "failed");
});

test("API report safely embeds declarations containing closing script tags", () => {
    const data = fixture(
        `export type Markup = '</script><script>bad()</script>';`,
    );
    const report = apiCoverageReport(
        data.snapshot,
        scanApiUsage(data.program, data, data.root),
        [],
    );
    assert.ok(!apiReportHtml(report).includes("</script><script>bad()"));
});

test("API project report keeps referenced declarations only and states readiness, unrouted functions and pin gaps", () => {
    const data = fixture(
        `export interface Options { used?: number; unused?: number }
        export declare function f(options: Options): void;
        export declare function h(): void;
        export declare function idle(): void;`,
        `import { f, h, g } from './index';
        const options = { used: 3 }; f(options); h(); g();`,
    );
    const usage = scanApiUsage(data.program, data, data.root);
    assert.deepEqual(usage.unresolved, ["g"]);
    const bindings = [
        { name: "f", owner: "f", status: "route-found" as const },
        { name: "h", owner: "h", status: "no-route-observed" as const },
        { name: "idle", owner: "idle", status: "no-route-observed" as const },
    ];
    const report = apiCoverageReport(
        data.snapshot,
        usage,
        [],
        "",
        bindings,
        true,
    );
    assert.deepEqual(
        report.rows.map((row) => row.id.replace(/:[0-9a-f]{16}$/, "")).sort(),
        ["Options:interface.used:property", "f:function", "h:function"],
    );
    assert.deepEqual(report.metrics.surface, {
        covered: 0,
        total: 3,
        percent: 0,
    });
    assert.deepEqual(report.metrics.sites, {
        covered: 0,
        total: 3,
        percent: 0,
    });
    assert.equal(
        report.adapters.total,
        2,
        "the adapter census follows the referenced functions",
    );
    assert.ok(report.readiness);
    assert.equal(report.readiness.evidence, "current");
    assert.deepEqual(report.readiness.unrouted, ["h"]);
    assert.deepEqual(report.readiness.pinGap, ["g"]);
    assert.equal(
        apiCoverageReport(data.snapshot, usage, [], "", bindings).readiness,
        undefined,
    );
    const html = apiReportHtml(report);
    assert.ok(html.includes('"pinGap":["g"]'));
    assert.ok(!html.includes('"exports":'), "the page embeds no export table");
});
