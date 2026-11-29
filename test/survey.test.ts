import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { jsonArray, jsonObject } from "./json.js";
import { compileSource, surveySource } from "../src/compiler.js";
import { refusalClass } from "../src/compiler/compile-error.js";
import { publishedSurvey, type SurveyReport } from "../src/compiler/survey.js";
import {
    getScene,
    registrySceneCompileOptions,
} from "../src/scene-registry.js";

// Three refusals in two functions, each followed by a statement that still
// lowers: the survey must reach all of them and continue past each.
const refusing = `
class Base { value = 1; }
let total = 0;
function first(): void {
    class Derived extends Map<string, number> { }
    total += new Derived().size + new Base().value;
    total += 1;
}
function second(): void {
    const p = new FinalizationRegistry(() => {});
    if (p) total += 2;
    total += 3;
}
function third(): void {
    total += 4;
}
first();
second();
third();
localStorage.setItem("total", String(total));
`;

const listed = (report: SurveyReport): string =>
    report.refusals
        .map((refusal) => `${refusal.site.line}: ${refusal.message}`)
        .join("\n");

test("a survey records every refusal it reaches and continues past each", () => {
    const { report, result } = surveySource(refusing, {
        fileName: resolve("survey-refusals.ts"),
    });
    assert.equal(report.complete, true);
    assert.equal(report.terminal, undefined);
    assert.ok(result, "every realm lowered to the end");
    assert.equal(report.refusals.length, 3, listed(report));
    assert.equal(report.statements.refused, 3);
    assert.ok(report.statements.attempted > report.statements.refused);
    // The class refuses where it is declared; the statement rolled back is
    // the construction that reached it.
    const inheritance = report.refusals.find((refusal) =>
        /inheritance/i.test(refusal.message),
    );
    assert.ok(inheritance, listed(report));
    assert.equal(inheritance.site.line, 5);
    assert.equal(inheritance.statement.line, 6);
    assert.equal(inheritance.statement.kind, "ExpressionStatement");
    assert.equal(inheritance.statement.function, "first");
    assert.equal(inheritance.cascade, undefined);
    assert.deepEqual(
        inheritance.rolledBackAt.map((site) => site.split(":").at(-1)),
        ["6"],
    );
    const unsupported = report.refusals.find(
        (refusal) => refusal.message === "Unsupported constructor expression.",
    );
    assert.ok(unsupported, listed(report));
    assert.equal(unsupported.statement.function, "second");
    assert.equal(unsupported.statement.kind, "VariableStatement");
    assert.equal(unsupported.cascade, undefined);
    // `p` was declared by the refused statement: its later read is a cascade
    // of that refusal, not a gap of its own.
    const cascade = report.refusals.find(
        (refusal) => refusal.cascade !== undefined,
    );
    assert.ok(cascade, listed(report));
    assert.match(cascade.message, /^Unknown or unsupported variable 'p'\./);
    assert.deepEqual(cascade.cascade, unsupported.site);
    assert.equal(cascade.statement.line, 11);
    assert.equal(cascade.statement.kind, "IfStatement");
    assert.equal(cascade.class, refusalClass(cascade.message));
    // Classes group by message shape and count sites, not lowerings.
    const classes = Object.fromEntries(
        report.classes.map((entry) => [entry.class, entry]),
    );
    assert.equal(classes[unsupported.class]?.sites, 1);
    assert.equal(classes[unsupported.class]?.cascades, 0);
    assert.equal(classes[cascade.class]?.example, cascade.message);
    assert.equal(classes[cascade.class]?.cascades, 1);
    for (const refusal of report.refusals) assert.equal(refusal.occurrences, 1);
});

test("a shared body a statement refuses lowers inline, as a compile lowers it", () => {
    // Shared, `css` is the body's parameter, whose text a stylesheet must
    // know; a compile refuses the shared body and lowers each call inline,
    // where it is the caller's literal. The survey reports what that meets.
    const source = `
    function installUiStyle(id: string, css: string): HTMLStyleElement {
        let style = document.getElementById(id) as HTMLStyleElement | null;
        if (!style) {
            style = document.createElement("style");
            style.id = id;
            style.textContent = css;
            document.head.appendChild(style);
        }
        return style;
    }
    installUiStyle("a", ".a { color: red; }");
    installUiStyle("b", ".b { color: blue; }");
    installUiStyle("c", ".c { color: green; }");`;
    const fileName = resolve("survey-shared-inline.ts");
    compileSource(source, { fileName });
    for (const roots of [true, false]) {
        const { report } = surveySource(source, { fileName }, { roots });
        assert.equal(report.refusals.length, 0, listed(report));
    }
});

test("a later call of a text helper gives the text a compile gives", () => {
    // The second call's result is a decoder URL generation must know: empty
    // storage in its place would refuse what a compile lowers.
    const source = `
    import { setDracoBaseUrl } from "@babylonjs/lite";
    const BASE = "/app/";
    const appUrl = (path: string): string => BASE + path.replace(/^\\/+/, "");
    console.log(appUrl(location.hash));
    setDracoBaseUrl(appUrl("/decoders/draco/"));`;
    const options = {
        fileName: resolve("survey-repeated-text.ts"),
        publicUrl: "https://cdn.example.invalid/",
    };
    compileSource(source, options);
    for (const roots of [true, false]) {
        const { report } = surveySource(source, options, { roots });
        assert.equal(report.refusals.length, 0, listed(report));
    }
});

test("a later call of another argument shape lowers its body again", () => {
    // The first, argument-less call lowers the body with `label` absent, its
    // branch dead; the second supplies it, and a compile refuses there.
    const source = `
    let total = 0;
    function track(label?: string): void {
        if (label !== undefined) {
            const registry = new FinalizationRegistry(() => {});
            if (registry) total += label.length;
        }
        total += 1;
    }
    track();
    track("named");
    localStorage.setItem("t", String(total));`;
    const fileName = resolve("survey-argument-shape.ts");
    assert.throws(
        () => compileSource(source, { fileName }),
        /Unsupported constructor expression/,
    );
    const { report } = surveySource(source, { fileName }, { roots: false });
    assert.match(
        listed(report),
        /^5: Unsupported constructor expression\./m,
        listed(report),
    );
});

test("an entry-only survey lowers a body its probes reach, which no root lowers later", () => {
    // `defaults` is called only from a conditional arm and a catch block, which
    // the survey lowers inside probes; with roots a later root lowers its body,
    // without them the probe must, or its refusal (and its storage demands)
    // waits for the compile.
    const helper = `
    function defaults(): number {
        const registry = new FinalizationRegistry(() => {});
        return registry ? 1 : 0;
    }`;
    const sources = [
        `${helper}
    function load(): number {
        const raw = localStorage.getItem("k");
        return raw ? Number(raw) : defaults();
    }
    localStorage.setItem("t", String(load()));`,
        `${helper}
    function load(): number {
        try { return Number(JSON.parse(localStorage.getItem("k") ?? "0")); } catch { return defaults(); }
    }
    localStorage.setItem("t", String(load()));`,
    ];
    for (const source of sources) {
        const { report } = surveySource(
            source,
            { fileName: resolve("survey-probe-body.ts") },
            { roots: false },
        );
        assert.match(
            listed(report),
            /^3: Unsupported constructor expression\./m,
            listed(report),
        );
    }
});

test("an entry-only survey reports the entry's own refusals, without roots", () => {
    // `unused` is never called: only a root reaches its refusal.
    const source = `${refusing}
    function unused(): void { const q = new FinalizationRegistry(() => {}); if (q) total += 5; }
    console.log(typeof unused);`;
    const fileName = resolve("survey-entry-only.ts");
    const unusedLine =
        source
            .split("\n")
            .findIndex((line) => line.includes("function unused")) + 1;
    const sites = (report: SurveyReport): number[] =>
        report.refusals.map((refusal) => refusal.site.line).sort();
    const rooted = surveySource(source, { fileName }).report;
    const entry = surveySource(source, { fileName }, { roots: false }).report;
    assert.ok(sites(rooted).includes(unusedLine), listed(rooted));
    assert.deepEqual(
        sites(entry),
        sites(rooted).filter((line) => line !== unusedLine),
        listed(entry),
    );
});

test("a survey reports its progress and the statement it lowers", () => {
    const lines: string[] = [];
    const { report } = surveySource(
        refusing,
        { fileName: resolve("survey-progress.ts") },
        { progress: { report: (line) => lines.push(line), intervalMs: 0 } },
    );
    // A pass ends with the time and lowerings of each of its phases, and
    // the time of its outermost probes.
    assert.match(
        lines.at(-1)!,
        /^Survey phases, pass 1: entry \d+ s \/ \d+, module roots \d+ s \/ \d+, function roots \d+ s \/ \d+, statement roots \d+ s \/ \d+; probes kept \d+ s, rolled back \d+ s$/,
    );
    const progress = lines.filter((line) =>
        line.startsWith("Survey progress: "),
    );
    assert.equal(progress.length, report.statements.attempted);
    // The last line counts every refusal recorded before that statement.
    assert.match(
        progress.at(-1)!,
        /^Survey progress: attempt 1, \d+ statement lowerings, [0-3] refused; lowering .*survey-progress\.ts:\d+ \(.+\)$/,
    );
    assert.ok(
        lines.some((line) => / \(second\)$/.test(line)),
        lines.join(" | "),
    );
});

test("a survey pass rolls back a storage demand's statement and the next pass replays with it", () => {
    // Rebinding a literal record to a parsed one demands document storage
    // for the record type (line 2) at the assignment (line 5).
    const lines: string[] = [];
    const { report } = surveySource(
        `
        interface Settings { gain: number }
        function parsed(text: string): Settings { return JSON.parse(text); }
        let active: Settings = { gain: 2 };
        active = parsed('{"gain":3}');
        console.log(active.gain);
    `,
        { fileName: resolve("survey-restart.ts") },
        { progress: { report: (line) => lines.push(line), intervalMs: 0 } },
    );
    // The pass names the demand it took and the site it rose at.
    const passes = lines.filter((line) => line.startsWith("Survey pass"));
    assert.equal(passes.length, 1, passes.join(" | "));
    assert.match(
        passes[0]!,
        /^Survey pass 1: 1 demand added for the next pass: record \(Settings: document\) at \S*survey-restart\.ts:2$/,
    );
    assert.match(
        lines.filter((line) => line.startsWith("Survey progress: ")).at(-1)!,
        /^Survey progress: attempt 2, /,
    );
    // The last pass lowered every statement with the demand held.
    assert.equal(report.complete, true);
    assert.deepEqual(report.demands, []);
    assert.equal(report.statements.demanded, 0);
});

test("one survey pass meets every independent demand", () => {
    // Three record types each demand document storage: the first pass
    // meets all three at their statements, the second lowers with them.
    const lines: string[] = [];
    const source = `
        interface A { a: number }
        interface B { b: number }
        interface C { c: number }
        function a(text: string): A { return JSON.parse(text); }
        function b(text: string): B { return JSON.parse(text); }
        function c(text: string): C { return JSON.parse(text); }
        let first: A = { a: 1 };
        first = a('{"a":2}');
        let second: B = { b: 1 };
        second = b('{"b":2}');
        let third: C = { c: 1 };
        third = c('{"c":2}');
        console.log(first.a + second.b + third.c);
    `;
    const { report } = surveySource(
        source,
        { fileName: resolve("survey-plan.ts") },
        { progress: { report: (line) => lines.push(line), intervalMs: 0 } },
    );
    assert.equal(report.complete, true);
    const passes = lines.filter((line) => line.startsWith("Survey pass"));
    assert.equal(passes.length, 1, passes.join(" | "));
    assert.match(
        passes[0]!,
        /^Survey pass 1: 3 demands added for the next pass: record \(A: document\) at \S*survey-plan\.ts:2; record \(B: document\) at \S*survey-plan\.ts:3; record \(C: document\) at \S*survey-plan\.ts:4$/,
    );
    assert.equal(report.statements.demanded, 0);
    assert.equal(report.passes, 2);
    // The history names what each pass took, where it was first met and
    // how the pass before treated that statement, and what it deferred.
    assert.deepEqual(
        report.passHistory?.map(({ pass, taken, deferred }) => ({
            pass,
            taken: taken.map(({ demand, statement, reached }) => [
                demand,
                Number(statement?.split(":").at(-1)),
                reached,
            ]),
            deferred: deferred.map(({ demand, statements }) => [
                demand,
                statements,
            ]),
        })),
        [
            {
                pass: 1,
                taken: [
                    ["record (A: document)", 9, "new"],
                    ["record (B: document)", 11, "new"],
                    ["record (C: document)", 13, "new"],
                ],
                deferred: [
                    ["record (A: document)", 1],
                    ["record (B: document)", 1],
                    ["record (C: document)", 1],
                ],
            },
            { pass: 2, taken: [], deferred: [] },
        ],
    );
    // A pass limit of one ends there, the three demands left in the census.
    const capped = surveySource(
        source,
        { fileName: resolve("survey-plan.ts") },
        { passLimit: 1 },
    ).report;
    assert.equal(capped.passes, 1);
    assert.equal(capped.statements.demanded, 3);
    // Each demand names the assignment it rolled back.
    assert.deepEqual(
        capped.demands
            .flatMap((demand) =>
                demand.rolledBackAt.map((site) =>
                    Number(site.split(":").at(-1)),
                ),
            )
            .sort((a, b) => a - b),
        [9, 11, 13],
    );
});

test("a survey pass meets every demand and refusal of an awaited call a run-time test splits", () => {
    // `wide ? 2 : 3` is a run-time test the call could split on, so a
    // compile probes the unsplit call; a survey lowers it where `build`'s
    // statements recover: both document demands are met in the first pass,
    // and the refusal stands at its own statement, not at the call's.
    const lines: string[] = [];
    const { report } = surveySource(
        `
        interface A { a: number }
        interface B { b: number }
        function a(text: string): A { return JSON.parse(text); }
        function b(text: string): B { return JSON.parse(text); }
        async function build(scale: number): Promise<number> {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            let first: A = { a: 1 };
            first = a('{"a":2}');
            let second: B = { b: 1 };
            second = b('{"b":2}');
            const registry = new FinalizationRegistry(() => {});
            return first.a + second.b + scale;
        }
        async function main(): Promise<void> {
            const wide = localStorage.getItem("wide") === "1";
            const total = await build(wide ? 2 : 3);
            localStorage.setItem("total", String(total));
        }
        void main();
    `,
        { fileName: resolve("survey-case-split.ts") },
        {
            roots: false,
            progress: { report: (line) => lines.push(line), intervalMs: 0 },
        },
    );
    assert.equal(report.complete, true);
    const passes = lines.filter((line) => line.startsWith("Survey pass"));
    assert.equal(passes.length, 1, passes.join(" | "));
    assert.match(
        passes[0]!,
        /^Survey pass 1: 2 demands added for the next pass: record \(A: document\) at \S*survey-case-split\.ts:2; record \(B: document\) at \S*survey-case-split\.ts:3$/,
    );
    assert.equal(report.passes, 2);
    const [refusal, ...others] = report.refusals;
    assert.equal(others.length, 0, listed(report));
    assert.equal(refusal?.message, "Unsupported constructor expression.");
    assert.equal(refusal.statement.line, 12);
    assert.equal(refusal.statement.function, "build");
});

test("a root's refusal through a parameter it holds empty cascades from the parameter", () => {
    // No call passes `base`: the root holds it as empty storage, so the
    // URL generation must know is a caller's, not a gap of the function.
    const { report } = surveySource(
        `
        import { setDracoBaseUrl } from "@babylonjs/lite";
        function configure(base: { url: string }): void {
            setDracoBaseUrl(base.url);
        }
        console.log(typeof configure);
    `,
        {
            fileName: resolve("survey-root-parameter.ts"),
            publicUrl: "https://cdn.example.invalid/",
        },
    );
    const [refusal, ...others] = report.refusals;
    assert.equal(others.length, 0, listed(report));
    assert.ok(refusal, listed(report));
    assert.match(refusal.message, /Asset decoder URLs must be known/);
    assert.equal(refusal.rootOccurrences, refusal.occurrences);
    assert.ok(refusal.cascade, listed(report));
    assert.deepEqual([refusal.cascade.line, refusal.cascade.column], [3, 28]);
});

test("a read of a refused loop's binding cascades from the loop's refusal", () => {
    // The iterable refuses through the root's empty `identity`: the body's
    // reads of `reference` are that refusal's, not gaps of their own.
    const { report } = surveySource(
        `
        function references(identity: { kin?: unknown }): unknown[] {
            return [...(Array.isArray(identity.kin) ? identity.kin : [])];
        }
        function reserved(items: { lc?: { kin?: unknown } }[]): number {
            const ids = new Set<number>();
            for (const item of items) {
                if (!item.lc) continue;
                for (const reference of references(item.lc)) {
                    if (typeof reference === "number" && !ids.has(reference)) ids.add(reference);
                }
            }
            return ids.size;
        }
        console.log(typeof reserved);
    `,
        { fileName: resolve("survey-loop-cascade.ts") },
    );
    const reads = report.refusals.filter((refusal) =>
        /^Unknown or unsupported variable 'reference'\./.test(refusal.message),
    );
    assert.ok(reads.length > 0, listed(report));
    for (const read of reads) assert.ok(read.cascade, listed(report));
});

test("a binding a demand left without storage cascades from its declaration", () => {
    // The destructuring reads a record that demands document storage: the
    // capped survey rolls it back for the next pass, and `rest`, whose
    // type has no empty storage yet, is unbound where it is read.
    const { report } = surveySource(
        `
        interface A { a: number }
        function parsed(text: string): A { return JSON.parse(text); }
        let held: A = { a: 1 };
        function run(text: string): number {
            held = parsed(text);
            const { a, ...rest } = held;
            return a + Object.keys(rest).length;
        }
        localStorage.setItem("t", String(run('{"a":2}')));
    `,
        { fileName: resolve("survey-demand-cascade.ts") },
        { passLimit: 1 },
    );
    assert.equal(report.statements.demanded, 2);
    const [read, ...others] = report.refusals;
    assert.equal(others.length, 0, listed(report));
    assert.ok(read, listed(report));
    assert.match(read.message, /^Unknown or unsupported variable 'rest'\./);
    assert.equal(read.site.line, 8);
    // The site the read cascades from is the name its declaration binds.
    assert.ok(read.cascade, listed(report));
    assert.match(read.cascade.file, /survey-demand-cascade\.ts$/);
    assert.deepEqual([read.cascade.line, read.cascade.column], [7, 27]);
});

test("a member call through a refused binding is a cascade of its declaration", () => {
    // FinalizationRegistry is deliberately outside the supported runtime.
    const create = `
        let total = 0;
        function create(name: string): { ready: number; add(value: number): void } {
            const raw = { name };
            return { ready: new FinalizationRegistry<string>(() => {}).unregister(raw) ? 1 : 0, add(value: number): void { total += value; } };
        }`;
    // A local `handle` is never bound: its member calls name it, not a gap
    // of their own.
    const { report } = surveySource(
        `${create}
        function run(): void {
            const handle = create("mode");
            handle.add(2);
            (handle!).add(3);
        }
        run();
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-member-cascade.ts") },
    );
    assert.equal(report.complete, true);
    const [declaration, ...members] = report.refusals;
    assert.ok(declaration, listed(report));
    assert.equal(declaration.statement.line, 8);
    assert.equal(declaration.cascade, undefined);
    assert.equal(members.length, 2, listed(report));
    for (const member of members) {
        assert.match(member.message, /handle!?\)?\.add/);
        assert.deepEqual(member.cascade, declaration.site);
    }
    // A module constant's member call reads its initializer, as a read of
    // it does: each use reaches the declaration's refusal again.
    const module = surveySource(
        `${create}
        const handle = create("mode");
        handle.add(2);
        (handle!).add(3);
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-member-cascade.ts") },
    ).report;
    assert.equal(module.refusals.length, 1, listed(module));
    assert.equal(module.refusals[0]!.statement.line, 7);
    assert.equal(module.refusals[0]!.occurrences, 3);
    assert.equal(module.refusals[0]!.statements, 3);
});

test("roots a pass's demand leaves stale lower again in that pass, unless a limit ends the survey there", () => {
    // `chain` is the only root: its statements meet the demands of two
    // assignments, and it lowers once more in the pass that took them.
    const source = `
        interface T { a: number }
        interface U { b: number; t: T }
        function parsedT(text: string): T { return JSON.parse(text); }
        function parsedU(text: string): U { return JSON.parse(text); }
        function chain(): number {
            let t: T = { a: 1 };
            t = parsedT('{"a":2}');
            let u: U = { b: 1, t };
            u = parsedU('{"b":2,"t":{"a":3}}');
            return t.a + u.b;
        }
        console.log(1);
    `;
    const rounds = (settings: { passLimit?: number }): string[] => {
        const lines: string[] = [];
        surveySource(
            source,
            { fileName: resolve("survey-rounds.ts") },
            {
                ...settings,
                progress: {
                    report: (line) => lines.push(line),
                    intervalMs: 1e9,
                },
            },
        );
        return lines.filter((line) => / round \d+: /.test(line));
    };
    const [round, ...others] = rounds({});
    assert.match(
        round ?? "",
        /^Survey pass 1 round 1: \d+ demands? taken lowering 1 root again \(\d+ s \/ \d+\)$/,
    );
    assert.deepEqual(others, []);
    assert.deepEqual(rounds({ passLimit: 1 }), []);
});

test("arrays a pass built before it gave a literal union string storage read as the strings it stores", () => {
    // The record (line 5) stores both unions' members as tags before either
    // demand. The first read meets A's demand, then the record's A array
    // reads as strings and the read goes on to B's demand: one pass takes
    // both, and the second read converts nothing a compile with both
    // demands would not.
    const source = `
        type A = "a1" | "a2";
        type B = "b1" | "b2";
        interface Plate { a: A[]; b: B[] }
        const plate: Plate = { a: ["a1"], b: ["b1"] };
        plate.a.push("a2");
        plate.b.push("b2");
        const pick = Math.random() < 0.5;
        const first: readonly string[] = pick ? plate.a : plate.b;
        const second: readonly string[] = pick ? plate.a : plate.b;
        console.log(first.length + second.length);
    `;
    const survey = (passLimit?: number): SurveyReport =>
        surveySource(
            source,
            { fileName: resolve("survey-late-union-storage.ts") },
            passLimit === undefined ? {} : { passLimit },
        ).report;
    const first = survey(1);
    assert.deepEqual(first.refusals, [], listed(first));
    assert.equal(first.statements.demanded, 0);
    const settled = survey();
    assert.equal(settled.complete, true);
    assert.equal(settled.passes, 2);
    assert.deepEqual(settled.refusals, [], listed(settled));
});

test("a store into a layout built before the pass took its field's engine owner is that demand's", () => {
    // `first` takes the engine owner of `panel`; `second` stores into the
    // layout the pass built before it, which the pass a limit ends at rolls
    // back for the demand: the next pass lowers both with it.
    const source = `
        interface Layer { readonly panel: HTMLElement; readonly count: number }
        const layers: Layer[] = [];
        export function first(panel: HTMLElement): void { layers.push({ panel, count: 1 }); }
        export function second(panel: HTMLElement): void { layers.push({ panel, count: 2 }); }
        console.log(layers.length);
    `;
    const fileName = resolve("survey-stale-owner.ts");
    const limited = surveySource(source, { fileName }, { passLimit: 1 }).report;
    assert.deepEqual(limited.refusals, [], listed(limited));
    assert.deepEqual(
        limited.demands.map((demand) => [
            demand.demand,
            demand.rolledBackAt.map((site) => site.split(":").at(-1)),
        ]),
        [["engine-owner", ["4", "5"]]],
    );
    const { report } = surveySource(source, { fileName });
    assert.deepEqual(report.refusals, [], listed(report));
    assert.deepEqual(report.demands, []);
});

test("a read of a record bound before the pass took its storage is that demand's", () => {
    // The module binds `B` as a record; the third pass's `layout` root
    // takes its storage, and `capacity`, lowered later in that pass, reads
    // the record bound before it: the pass a limit ends at rolls it back
    // for the demand, as the next pass lowers both with it.
    const source = `
        type Kind = "a" | "b";
        const A = { capacity: 2, slots: [1, 2] } as const;
        const B = { capacity: 3, slots: [1, 2, 3] } as const;
        const LAYOUTS = { a: A, b: B };
        export function layout(kind: Kind) { return LAYOUTS[kind]; }
        export function capacity(kind: Kind): number { return layout(kind).capacity; }
        console.log(LAYOUTS.a.capacity);
    `;
    const fileName = resolve("survey-stale-record.ts");
    const limited = surveySource(source, { fileName }, { passLimit: 3 }).report;
    assert.deepEqual(limited.refusals, [], listed(limited));
    assert.deepEqual(
        limited.demands.map((demand) => [
            demand.demand,
            demand.rolledBackAt.map((site) => site.split(":").at(-1)),
        ]),
        [["dynamic", ["7"]]],
    );
    const { report } = surveySource(source, { fileName });
    assert.deepEqual(report.refusals, [], listed(report));
    assert.deepEqual(report.demands, []);
});

test("a retained record result demands every field's engine owner in one replay", (t) => {
    // `measure` lays out `Parts` before `build` returns one: once the
    // first pass shares the record, the next meets its three meshes'
    // owners as one demand, not one pass each.
    const directory = mkdtempSync(join(tmpdir(), "bblite-retained-owners-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(join(directory, "worker.ts"), "self.close();");
    const source = `
        const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }); worker.terminate();
        import { createBox, type EngineContext, type Mesh } from "@babylonjs/lite";
        interface Parts { readonly a: Mesh; readonly b: Mesh; readonly c: Mesh; readonly size: number }
        let total = 0;
        export function measure(parts: Parts): void { total += parts.size; }
        export async function build(engine: EngineContext): Promise<Parts> {
            await Promise.resolve(engine);
            return { a: createBox(engine), b: createBox(engine), c: createBox(engine), size: 1 };
        }
        localStorage.setItem("total", String(total));
    `;
    const fileName = join(directory, "entry.ts");
    const limited = surveySource(source, { fileName }, { passLimit: 2 }).report;
    assert.deepEqual(
        limited.demands.map((demand) => demand.demand),
        ["engine-owner x3"],
    );
    const { report } = surveySource(source, { fileName });
    assert.deepEqual(report.refusals, [], listed(report));
    assert.deepEqual(report.demands, []);
});

test("a shared body's returned record demands every field's engine owner in one replay", () => {
    // `show` lays out `Section` before `makeSection` returns one: the
    // shared body's return check takes its four elements' owners at once,
    // not one field per pass.
    const source = `
        type Section = ReturnType<typeof makeSection>;
        let shown = 0;
        export function show(section: Section): void { if (section.root.isConnected) shown++; }
        export function makeSection(key: string): { root: HTMLElement; content: HTMLElement; actions: HTMLElement; label: HTMLElement } {
            const section = document.createElement("section");
            const label = document.createElement("h3");
            const content = document.createElement("div");
            const actions = document.createElement("div");
            content.appendChild(actions);
            section.append(label, content);
            label.textContent = key;
            return { root: section, content, actions, label };
        }
        export function mount(host: HTMLElement): void {
            const video = makeSection("video");
            const path = makeSection("path");
            host.append(video.root, path.root);
            show(video);
        }
        mount(document.body);
        console.log(shown);
    `;
    const { report } = surveySource(source, {
        fileName: resolve("survey-returned-owners.ts"),
    });
    assert.deepEqual(report.refusals, [], listed(report));
    assert.equal(report.complete, true);
    assert.equal(report.passes, 2);
});

test("a shared body's returned record demands its nested records' engine owners in one replay", () => {
    // `makeSection` returns records whose fields are records of elements:
    // the return check takes every level's owners at once, not one level
    // per pass.
    const source = `
        type Section = ReturnType<typeof makeSection>;
        let shown = 0;
        export function show(section: Section): void { if (section.head.root.isConnected) shown++; }
        export function makeSection(key: string): { head: { root: HTMLElement; label: HTMLElement }; body: { content: HTMLElement; actions: HTMLElement } } {
            const root = document.createElement("section");
            const label = document.createElement("h3");
            const content = document.createElement("div");
            const actions = document.createElement("div");
            content.appendChild(actions);
            root.append(label, content);
            label.textContent = key;
            return { head: { root, label }, body: { content, actions } };
        }
        export function mount(host: HTMLElement): void {
            const video = makeSection("video");
            const path = makeSection("path");
            host.append(video.head.root, path.head.root);
            show(video);
        }
        mount(document.body);
        console.log(shown);
    `;
    const { report } = surveySource(source, {
        fileName: resolve("survey-returned-nested-owners.ts"),
    });
    assert.deepEqual(report.refusals, [], listed(report));
    assert.equal(report.complete, true);
    assert.equal(report.passes, 2);
});

test("a refused value return is the calling statement's refusal", () => {
    // `pick` refuses inside its return; the survey must not hand `chosen` a
    // hole, so its declaration refuses at the one site inside `pick`. Its
    // shared body refuses at the return (a statement begun), then the call
    // lowers it inline (`raw` attempted again); the later call takes empty
    // storage of its result.
    const { report } = surveySource(
        `
        function pick(name: string): number {
            const raw = { name };
            return new FinalizationRegistry<string>(() => {}).unregister(raw) ? 1 : 0;
        }
        const chosen = pick("mode");
        const other = pick("other");
        localStorage.setItem("chosen", String(chosen + 1));
        localStorage.setItem("other", String(other + 1));
    `,
        { fileName: resolve("survey-return.ts") },
    );
    assert.equal(report.complete, true);
    assert.equal(report.refusals.length, 1, listed(report));
    const [declaration] = report.refusals;
    assert.ok(declaration);
    assert.equal(declaration.statement.line, 6);
    assert.equal(declaration.statement.kind, "VariableStatement");
    assert.equal(declaration.site.line, 4);
    assert.equal(declaration.occurrences, 1);
    assert.equal(declaration.statements, 1);
    assert.equal(declaration.cascade, undefined);
    assert.deepEqual(report.statements, {
        attempted: 6,
        distinct: 6,
        rooted: 0,
        refused: 1,
        distinctRefused: 1,
        demanded: 0,
    });
});

test("a later binding a nested block's closure reads is no refusal of a survey", () => {
    // The closures read `casters` and `limit` ahead of their declarations:
    // the `if` statement starts over with their storage ahead of it, and
    // the one refusal left is the constructor's.
    const { report } = surveySource(
        `
        interface Follow { settled(): void; count(): number }
        function createFollow(step: number): Follow { let n = 0; return { settled: () => { n += step; }, count: () => n }; }
        function build(active: boolean): number {
            const handlers: (() => void)[] = [];
            let total = 0;
            if (active) {
                handlers.push(() => { casters.settled(); total += limit; });
                handlers.push(() => { total += new FinalizationRegistry(() => {}) ? 1 : 0; });
            }
            const casters = createFollow(2);
            const limit = 3;
            for (const handler of handlers) handler();
            return casters.count() + total;
        }
        localStorage.setItem("total", String(build(true)));
    `,
        { fileName: resolve("survey-forward.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.site.line),
        [9],
        listed(report),
    );
});

test("a refused declaration keeps its binding, so later statements lower against it", () => {
    // The initializer refuses at its own statement; the store reads the
    // binding kept with empty storage of its type instead of cascading.
    const { report } = surveySource(
        `
        // A number array stored as a wider element type is a copy the
        // program observes through the later push.
        interface Facts { id: number; values: (number | string)[] }
        const store = new Map<number, Facts>();
        export function record(id: number, values: number[]): void {
            const facts: Facts = { id, values };
            store.set(id, facts);
            values.push(4);
            if (facts.values.length !== values.length) throw new Error("alias");
        }
        const roots: Array<typeof record> = [record];
        roots[0]!(1, [1, 2]);
    `,
        { fileName: resolve("survey-refused-binding.ts") },
    );
    assert.equal(report.complete, true);
    assert.equal(report.terminal, undefined);
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.line,
            refusal.message,
        ]),
        [
            [
                7,
                "An array stored as an array of another element type is a copy, and the program changes the elements of such arrays; JavaScript keeps one array.",
            ],
        ],
        listed(report),
    );
});

test("a survey lowers every function the program never reached as a root", () => {
    // Nothing calls `unused`, `Counter.add` or `inner`: each is lowered once
    // on its own, its parameters, `this` and captured locals holding empty
    // storage of their types, so the refusal inside each is found.
    const { report } = surveySource(
        `
        let total = 0;
        export function unused(name: string, scale: number): number {
            const sum = name.length * scale;
            total += new FinalizationRegistry<string>(() => {}).unregister({ name }) ? sum : 0;
            return sum;
        }
        export function outer(start: number): () => number {
            let count = start;
            function inner(step: number): number {
                count += step;
                total += new FinalizationRegistry<string>(() => {}).unregister({ count }) ? 1 : 0;
                return count;
            }
            return () => 0;
        }
        class Counter {
            private value = 0;
            add(step: number): void {
                this.value += step;
                total += new FinalizationRegistry<string>(() => {}).unregister(this) ? this.value : 0;
            }
        }
        export const counter = new Counter();
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-roots.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.function,
            refusal.statement.line,
            refusal.message,
        ]),
        [
            ["unused", 5, "Unsupported constructor expression."],
            ["inner", 12, "Unsupported constructor expression."],
            ["Counter.add", 21, "Unsupported constructor expression."],
        ],
        listed(report),
    );
    assert.ok(
        report.refusals.every(
            (refusal) => refusal.rootOccurrences === refusal.occurrences,
        ),
    );
    assert.equal(report.statements.demanded, 0);
    // Every statement of the program was attempted.
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a repeated call's empty result is the event its body constructs", () => {
    // The second interlock's call of `keyupFor` takes empty storage of its
    // result: the event the body constructs (an owned one, which dispatch
    // takes), not the borrowed event its declared `Event` would be.
    const { report } = surveySource(
        `
        const released = new WeakSet<Event>();
        function keyupFor(key: string): Event {
            const event = new KeyboardEvent("keyup", { key, bubbles: true });
            released.add(event);
            return event;
        }
        function createInterlock(target: EventTarget) {
            let held = "";
            target.addEventListener("keydown", (event) => { held = (event as KeyboardEvent).key; });
            return {
                release(): void { if (held) target.dispatchEvent(keyupFor(held)); },
            };
        }
        const first = createInterlock(window);
        const second = createInterlock(document);
        window.addEventListener("pointerdown", () => { first.release(); second.release(); });
    `,
        { fileName: resolve("survey-repeated-event.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a root's runtime query state leaves the deployment's folds to the entry", () => {
    // The empty deployment query folds `query.has("x")` away, so only a
    // root lowers `lab`. The `strip` root mutates a bag it cannot tell from
    // the deployment's; its replay must not make the next pass lower the
    // entry with runtime query state, which would reach `lab` itself.
    const { report } = surveySource(
        `
        let total = 0;
        function lab(mode: string): void {
            total += new FinalizationRegistry<string>(() => {}).unregister({ mode }) ? 1 : 0;
        }
        export function strip(params: URLSearchParams): void {
            params.delete("q");
        }
        const query = new URLSearchParams(location.search);
        if (query.has("x")) lab(query.get("x")!);
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-root-query.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.function,
            refusal.occurrences,
            refusal.rootOccurrences,
        ]),
        [["lab", 1, 1]],
        listed(report),
    );
    assert.equal(report.passes, 1);
});

test("a root held by its own storage demand lowers in the same pass", () => {
    // `Counter.add` reads `this`, whose class must be shared: the pass takes
    // that demand at the root and lowers the root again with it.
    const { report } = surveySource(
        `
        let total = 0;
        class Counter {
            private value = 0;
            add(step: number): void {
                this.value += step;
                total += new FinalizationRegistry<string>(() => {}).unregister(this) ? this.value : 0;
            }
        }
        export const counter = new Counter();
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-root-demand.ts") },
        { passLimit: 1 },
    );
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.statement.function),
        ["Counter.add"],
        listed(report),
    );
});

test("a generic root lowers at the type arguments a call in the program binds", () => {
    // `sum` is rooted before `unused`, which calls it: its `T` is the
    // call's element type, so the refusal inside it is found.
    const { report } = surveySource(
        `
        let total = 0;
        function sum<T extends { id: number }>(items: readonly T[]): number {
            let found = 0;
            for (const item of items) found += item.id;
            total += new FinalizationRegistry<string>(() => {}).unregister({ found }) ? 1 : 0;
            return found;
        }
        export function unused(): number {
            return sum([{ id: 1, name: "a" }]);
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-generic-root.ts") },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.ok(
        report.refusals.some(
            (refusal) =>
                refusal.statement.function === "sum" &&
                refusal.message === "Unsupported constructor expression.",
        ),
        listed(report),
    );
    assert.ok(
        report.refusals.every(
            (refusal) => !refusal.message.startsWith("A survey root's"),
        ),
        listed(report),
    );
});

test("a survey lowers the statements of a module the program never evaluates", (t) => {
    // The entry imports only a type from `tools.ts`, so nothing runs that
    // module: its statements lower as module roots, before the function
    // roots, so `reset` writes the `count` they declared.
    const directory = mkdtempSync(join(tmpdir(), "bblite-module-roots-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "tools.ts"),
        `
        export interface Tool { name: string }
        let count = 0;
        const REGISTRY = new FinalizationRegistry<string>(() => {});
        export function reset(): void {
            count = 0;
        }
    `,
    );
    const { report } = surveySource(
        `
        import type { Tool } from "./tools.js";
        const tool: Tool = { name: "saw" };
        localStorage.setItem("tool", tool.name);
    `,
        { fileName: join(directory, "entry.ts") },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.line,
            refusal.message,
        ]),
        [[4, "Unsupported constructor expression."]],
        listed(report),
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a survey lowers the statements a reached function's lowering left", () => {
    // `params.has("debug")` is generation-known: the arm it leaves is a
    // statement root, its loop's break bound to the block standing for the
    // loop and its return leaving the root.
    const { report } = surveySource(
        `
        let total = 0;
        function step(params: URLSearchParams): number {
            if (params.has("debug")) {
                for (let i = 0; i < 3; i++) {
                    total += i;
                    if (total > 2) break;
                }
                return total;
            }
            total += 1;
            return total;
        }
        step(new URLSearchParams(location.search));
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-statement-roots.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(report.refusals, [], listed(report));
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a survey root leaves out a trailing parameter with a default", () => {
    // The default `{}` leaves `pointProjection` unset, so the shader source
    // the root composes is generation-known.
    const { report } = surveySource(
        `
        import { createShaderMaterial, wgsl } from "@babylonjs/lite";
        interface BatchOptions { pointProjection?: boolean }
        export function makeMaterial(opts: BatchOptions = {}): unknown {
            const projection = opts.pointProjection ? "fn project() {}" : "fn flat() {}";
            return createShaderMaterial({
                name: "batch",
                vertexSource: wgsl\`\${projection + "\\n@vertex fn main() -> @builtin(position) vec4<f32> { return vec4<f32>(0.0); }"}\`,
                attributes: ["position"],
                fragmentSource: wgsl\`@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`,
            });
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-root-default.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("an evaluated module's total constants are tried; an ambient declaration is no statement", (t) => {
    // `STRIDE` folds where it is read and `UNUSED` is never read: neither
    // statement lowers, and both run as the evaluated module's folds.
    const directory = mkdtempSync(join(tmpdir(), "bblite-total-constants-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "layout.ts"),
        `
        declare const __FLAG__: boolean | undefined;
        export const STRIDE = 170;
        export const UNUSED = 42;
    `,
    );
    const { report } = surveySource(
        `
        import { STRIDE } from "./layout.js";
        localStorage.setItem("stride", String(STRIDE * 2));
    `,
        { fileName: join(directory, "entry.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.statements, 3);
    assert.equal(report.program.attempted, report.program.statements);
});

test("an evaluated module's constant no read folds lowers as a root", (t) => {
    // `LOOK` and `NEXT` are pure but not total: no read folds `LOOK`, and
    // `NEXT` folds where it is read; the roots lower `LOOK`'s initializer.
    const directory = mkdtempSync(join(tmpdir(), "bblite-module-constants-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "layout.ts"),
        `
        export const STRIDE = 170;
        export const NEXT = STRIDE + 1;
        export const LOOK = { tint: [0.9, 0.8, 0.7], brightness: 0.6 };
    `,
    );
    const { report } = surveySource(
        `
        import { NEXT } from "./layout.js";
        localStorage.setItem("next", String(NEXT * 2));
    `,
        { fileName: join(directory, "entry.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.statements, 4);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a refused statement returning from a root's body leaves the rest of the body tried", () => {
    // The root's call refuses at `a === b`, a statement returning a value:
    // the statement root then lowers the body, whose returns go nowhere,
    // and the statements after the refused one are tried.
    const { report } = surveySource(
        `
        export const sameTuple = (a?: ArrayLike<number>, b?: ArrayLike<number>): boolean => {
            if (a === b) return true;
            if (!a || !b || a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
            return true;
        };
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-refused-return.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.statement.line),
        [3],
        listed(report),
    );
});

test("a stored generic method reads the type arguments its receiver binds", () => {
    // `constrain` is generic in `T` and reads `Choice`, a parameter of
    // `Deps`: the root's `deps: Deps<Choice>` binds it to the factory's own
    // `Choice`, which the root holds at its constraint.
    const { report } = surveySource(
        `
        interface Plan { id: string; scale: number }
        interface Seat { x: number; z: number }
        interface Ground extends Seat { onDeck: boolean }
        interface Deps<Choice> {
            constrain<T extends Seat>(kind: string, choice: Choice, point: T): T | null;
            weight(choice: Choice): number;
        }
        export function createTools<Choice extends Plan = Plan>(deps: Deps<Choice>) {
            return (kind: string, choice: Choice, point: Ground): number => {
                const bounded = deps.constrain(kind, choice, point);
                const moved = deps.constrain(kind, choice, { ...point, x: point.x + 1 });
                return (bounded ? bounded.x : 0) + (moved ? moved.z : 0) + deps.weight(choice);
            };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-receiver-type-arguments.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey tries the bodies of accessors and constructors no lowering reaches", () => {
    // `Store` is never constructed and `makeObstacle` never called: each
    // accessor's and the constructor's statements lower as statement roots,
    // their returns included, `this` the class's instance.
    const { report } = surveySource(
        `
        export class Store {
            private capacityValue = 16;
            private revision = 0;
            constructor(initial = 8) {
                this.capacityValue = Math.max(initial, 1);
                this.revision++;
            }
            get capacity(): number { return this.capacityValue; }
            get doubled(): number {
                const twice = this.capacityValue * 2;
                return twice + this.revision;
            }
            set capacity(value: number) {
                if (value < 1) return;
                this.capacityValue = value;
            }
        }
        export const makeObstacle = (pose: { x: number; z: number }, radius: number) => ({
            get x() { return pose.x; },
            get z() { return pose.z; },
            radius,
        });
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-accessor-roots.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("an object literal's method root reads this as the record holding it", () => {
    // `createMover`'s record is returned but its methods never called: each
    // method body lowers as a root, `this.prepareBegin` a call through the
    // record of the type its `this` reads.
    const { report } = surveySource(
        `
        export interface Mover { carryBegin(id: number): boolean; prepareBegin(id: number): (() => void) | null }
        export function createMover(saved: Set<number>): Mover {
            const carried = new Set<number>();
            return {
                carryBegin(id) {
                    const begin = this.prepareBegin(id);
                    if (!begin) return false;
                    begin();
                    return true;
                },
                prepareBegin(id) {
                    if (!saved.has(id)) return null;
                    return () => { carried.add(id); };
                },
            };
        }
    `,
        { fileName: resolve("survey-literal-this.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root's value typed object is dynamic, as such a binding is", () => {
    // `lease` and each method's `token` are typed `object`: their root
    // values are dynamic values, as the binding's own storage is.
    const { report } = surveySource(
        `
        export function createGate(): { open(token: object): boolean; close(token: object): void } {
            let lease: object | null = null;
            return {
                open(token) { if (lease !== null && lease !== token) return false; lease = token; return true; },
                close(token) { if (lease === token) lease = null; },
            };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-object-root.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic class's method roots lower at a construction's type arguments", () => {
    // `BuildCache` is constructed at two type arguments; `retain` is never
    // called. Each method's root reads `this` as the instance the first
    // construction builds, whose fields its initializers declare.
    const { report } = surveySource(
        `
        export class BuildCache<T> {
            private readonly builds = new Map<number, { key: string; value: T }>();
            begin(seq: number): T | undefined { const build = this.builds.get(seq); return build ? build.value : undefined; }
            commit(seq: number, key: string, value: T): void { this.builds.set(seq, { key, value }); }
            retain(live: Set<number>): void { for (const seq of this.builds.keys()) if (!live.has(seq)) this.builds.delete(seq); }
        }
        const timber = new BuildCache<{ membership: string }>();
        const railing = new BuildCache<{ audit: number[] | null }>();
        timber.commit(1, "a", { membership: "m" });
        localStorage.setItem("ready", (timber.begin(1)?.membership ?? "") + String(railing.begin(2) === undefined));
    `,
        { fileName: resolve("survey-generic-class.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic root reads a read-only record of its type argument", () => {
    // No call binds `S`: the root lowers at its constraint, and `read`'s
    // `Readonly<S>` result is the record `S` names there.
    const { report } = surveySource(
        `
        interface State { wall?: string; tint?: [number, number, number] }
        export interface Deps<S extends State> { read(id: number): Readonly<S> | undefined; copy(record: Readonly<S>): S }
        export function createCommand<S extends State>(deps: Deps<S>): { plan(id: number): S | null } {
            const read = (id: number) => (Number.isSafeInteger(id) && id > 0 ? deps.read(id) : undefined);
            return { plan(id) { const current = read(id); return current ? deps.copy(current) : null; } };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-readonly-argument.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic root over an object-bound type parameter reads its callbacks", () => {
    // No call binds `T extends object`: the root lowers at `object`, so
    // `read`'s `T | undefined` result is a dynamic value, as `object` is.
    const { report } = surveySource(
        `
        export function createChange(signal?: AbortSignal) {
            return function change<T extends object, R>(read: () => T | undefined, publish: (record: T) => R, refused: R): R {
                const record = read();
                if (signal?.aborted || !record) return refused;
                return publish(record);
            };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-object-bound.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("an async factory's root results in the record its signature declares", () => {
    // No call reaches `createField`: its root runs the activation at its own
    // declaration, whose returned record is stored as `Field`, as a call's
    // result would be.
    const { report } = surveySource(
        `
        interface Field { items: number[]; winter: number; setWinter(season: number): void; count(): number }
        export async function createField(seed: number): Promise<Field> {
            const items: number[] = [];
            await Promise.resolve();
            for (let i = 0; i < seed; i++) items.push(i);
            let winter = 0;
            return { items, winter: 0, setWinter: (season: number): void => { winter = season; }, count() { return items.length + winter; } };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-async-factory.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic class no construction binds lowers its roots at a type parameter's default", () => {
    // Nothing constructs `Queue`: its roots read `this` at `T`'s default,
    // the argument an unbound use takes, whose fields its initializers
    // declare.
    const { report } = surveySource(
        `
        interface Request { key: string; priority: boolean }
        export class Queue<T = Request> {
            readonly #pending: T[] = [];
            #current: T | null = null;
            get current(): T | null { return this.#current; }
            get pendingCount(): number { return this.#pending.length; }
            push(item: T): void { if (this.#current === null) this.#current = item; else this.#pending.push(item); }
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-default-type-argument.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root's iterable parameter holds an empty array of its element", () => {
    // `Iterable<T>` is a protocol a call's collection stores: a root, which
    // no collection reaches, iterates an empty array of `T`.
    const { report } = surveySource(
        `
        interface Follower { x: number; z: number; radius: number }
        export function boundaryRadius(cx: number, cz: number, base: number, followers: Iterable<Follower>): number {
            let reach = Math.max(0, base);
            for (const follower of followers) reach = Math.max(reach, Math.hypot(follower.x - cx, follower.z - cz) + follower.radius);
            return reach;
        }
        export function blocked(candidates: Iterable<number>, wet: (i: number) => boolean): Set<number> {
            const out = new Set<number>();
            for (const i of candidates) if (wet(i)) out.add(i);
            return out;
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-iterable-root.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic method instantiating its own interface ends the survey's mapping", () => {
    // `map` returns a `Pair` again: binding its receiver's arguments would
    // unfold `Pair<B, A>` into `Pair<A, B>` without end. The survey ends with
    // the method's refusal instead of exhausting the stack.
    const { report } = surveySource(
        `
        interface Pair<A, B> { swap(): Pair<B, A>; first(): A; map<T>(f: (a: A) => T): Pair<T, B> }
        export function use<A, B>(pair: Pair<A, B>, other: Pair<B, A>): number {
            const swapped = pair.swap();
            const mapped = other.map((b) => [b]);
            return (swapped.first() === other.first() ? 1 : 0) + (mapped ? 1 : 0);
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-self-instantiating-method.ts") },
    );
    assert.equal(report.complete, true, listed(report));
});

test("an overload signature is no statement; an evaluated module's default export is tried", (t) => {
    // `pick`'s two signatures declare types; its implementation is the one
    // statement. `shader.ts` evaluates, and no read folds its default
    // export, which the roots lower.
    const directory = mkdtempSync(join(tmpdir(), "bblite-overloads-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "shader.ts"),
        `export default "void main() {}";`,
    );
    const { report } = surveySource(
        `
        import "./shader.js";
        export function pick(value: number): number;
        export function pick(value: string): string;
        export function pick(value: number | string): number | string { return value; }
        localStorage.setItem("pick", String(pick(3)));
    `,
        { fileName: join(directory, "entry.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.statements, 4);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a root's call at an unbound type refuses alone, not the stored generic family", () => {
    // `edit`'s root calls `runEdit` at `U`, which no call binds: that
    // instantiation has no native signature. The family the program's own
    // `authorities` store keeps its other instantiation, and only the
    // root's call refuses.
    const { report } = surveySource(
        `
        interface Authority { runEdit<T>(operation: () => T): T | null; failed(): boolean }
        const createAuthority = (): Authority => {
            let failures = 0;
            return {
                runEdit<T>(operation: () => T): T | null { try { return operation(); } catch { failures++; return null; } },
                failed: () => failures > 0,
            };
        };
        const authorities: Authority[] = [createAuthority()];
        let total = 0;
        for (const authority of authorities) total += authority.runEdit(() => 3) ?? 0;
        export function edit<U>(auth: Authority, make: () => U): U | null { return auth.runEdit(make); }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-generic-family-root.ts") },
    );
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.statement.line),
        [13],
        listed(report),
    );
});

test("a root of a generic function no call binds lowers at its constraints", () => {
    // `timed` is only stored, so no call binds its `T`: the root lowers at
    // `unknown`, and `work` is a function returning a document.
    const { report } = surveySource(
        `
        const timed = <T>(label: string, work: () => T): T => {
            localStorage.setItem("label", label);
            return work();
        };
        export const runner = { timed };
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-unbound-generic.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a root's capture with no storage of its type stays unbound", () => {
    // `track` is a generic function or nothing, which no storage holds, and
    // a `let` the root does not bind by its initializer: the inner root
    // lowers its other statements, the one reading `track` cascades from
    // it, and the reason rolls back no statement.
    const { report } = surveySource(
        `
        interface Options { track?: <T>(label: string, work: () => T) => T }
        export function outer(opts: Options): () => number {
            let track = opts.track ? <T>(label: string, work: () => T): T => opts.track!(label, work) : undefined;
            let total = 0;
            return () => {
                total += 1;
                track?.("x", () => total);
                return total;
            };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-unbound-capture.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    const [reason, read] = report.refusals;
    assert.ok(reason && read, listed(report));
    assert.equal(
        reason.message,
        "A survey root's track has no native storage of its type ('(<T>(label: string, work: () => T) => T) | undefined' > '() => T' > 'T': no call binds the type parameter here).",
    );
    assert.equal(reason.statements, 0);
    assert.equal(read.statement.line, 8);
    assert.deepEqual(read.cascade, reason.site);
});

test("a root's capture holding a function or nothing binds what its initializer makes", () => {
    // `perfTrack` reads a debug hook the program writes only under `?debug`,
    // so it holds nothing natively: the roots capturing `trackAppWork` bind
    // `perfTrack` to that and `trackAppWork` to the arrow it selects.
    const { report } = surveySource(
        `
        interface World { captureUndoState(): number }
        async function buildScene(): Promise<World> {
            const params = new URLSearchParams(location.search);
            const rows = params.has("debug") ? new Map<string, number>() : null;
            const trackWork = <T>(_label: string, work: () => T): T => work();
            if (rows) {
                (window as unknown as Record<string, unknown>).ccPerf = { track: trackWork };
            }
            let undo = 0;
            const report = (): number => (rows ? rows.size : 0) + (params.has("verbose") ? 1 : 0);
            (window as unknown as Record<string, unknown>).ccReport = report;
            return { captureUndoState: () => ++undo };
        }
        async function main(): Promise<void> {
            let world = await buildScene();
            const perfTrack = ((window as unknown as Record<string, unknown>).ccPerf as {
                track?: <T>(label: string, work: () => T) => T;
            } | undefined)?.track;
            const trackAppWork = perfTrack
                ? <T>(label: string, work: () => T): T => perfTrack(label, work)
                : <T>(_label: string, work: () => T): T => work();
            const captureUndo = (): number => {
                return trackAppWork("undo", () => world.captureUndoState());
            };
            const unused = (): void => { console.log(captureUndo()); };
            void unused;
            world = await buildScene();
        }
        void main();
    `,
        { fileName: resolve("survey-optional-function-capture.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root's value typed any is a document, as an untyped module's parameter is", () => {
    const { report } = surveySource(
        `
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        export function projectClips(raw: any): number {
            if (!raw || typeof raw !== "object") return 0;
            const clips = raw.clips;
            return Array.isArray(clips) ? clips.length : 0;
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-root-any.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a root's engine object no storage holds stands as its pinned base's handle", () => {
    // An ArcRotateCamera has no storage of its own; a Camera is a handle.
    const { report } = surveySource(
        `
        import { getCameraPosition, type ArcRotateCamera } from "@babylonjs/lite";
        export function follow(camera: ArcRotateCamera): number {
            const position = getCameraPosition(camera);
            return position.x;
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-root-camera.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a root's captured nullable resource is its declaration's empty slot", () => {
    // `upload` is never used, so it is a root of its own: `patchMesh` holds
    // the empty mesh slot its null-initialized declaration binds, which
    // `patchMesh!` reads as a mesh.
    const { report } = surveySource(
        `
        import { createMeshFromData, updateMeshPositions, type EngineContext, type Mesh } from "@babylonjs/lite";
        export function createGround(engine: EngineContext): void {
            let patchMesh: Mesh | null = null;
            const positions = new Float32Array(9);
            const ensure = (): void => {
                patchMesh ??= createMeshFromData(engine, "p", positions, new Float32Array(9), new Uint32Array([0, 1, 2]));
            };
            const upload = (): void => {
                updateMeshPositions(engine, patchMesh!, positions, 0);
            };
            ensure();
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-root-resource.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a root's parameter with no storage of its type stays unbound", () => {
    // `track` is a generic function or nothing: the root lowers its body as
    // statements, `scale` bound, and only the one reading `track` refuses.
    const { report } = surveySource(
        `
        let total = 0;
        export function step(track: (<T>(label: string, work: () => T) => T) | undefined, scale: number): void {
            total += scale;
            track?.("x", () => total);
            total *= 2;
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-unbound-parameter.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.line,
            refusal.statements,
            refusal.message,
        ]),
        [
            [
                4,
                0,
                "A survey root's track has no native storage of its type ('(<T>(label: string, work: () => T) => T) | undefined' > '() => T' > 'T': no call binds the type parameter here).",
            ],
            [5, 1, "Unknown or unsupported variable 'track'."],
        ],
        listed(report),
    );
});

test("a root's string parameter holds a generation-known string a call passes", () => {
    // `makeMaterial`'s one call passes a module constant: its root composes
    // the shader from it, where an empty string parameter would refuse.
    const { report } = surveySource(
        [
            'import { createShaderMaterial, wgsl } from "@babylonjs/lite";',
            'const BASE = "fn base() {}";',
            "export function makeMaterial(prelude: string): unknown {",
            "    return createShaderMaterial({",
            '        name: "batch",',
            '        vertexSource: wgsl`${prelude + "\\n@vertex fn main() -> @builtin(position) vec4<f32> { return vec4<f32>(0.0); }"}`,',
            '        attributes: ["position"],',
            "        fragmentSource: wgsl`@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }`,",
            "    });",
            "}",
            "export function later(): unknown { return makeMaterial(BASE); }",
            'localStorage.setItem("ready", "1");',
        ].join("\n"),
        { fileName: resolve("survey-root-static-argument.ts") },
    );
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a root binds a captured const function literal and what it captures", () => {
    // `send` is rooted: `post` holds an arrow reading `health` and `limit`,
    // which the root binds as the program's own bindings would hold them.
    const { report } = surveySource(
        `
        type Post = (message: { kind: string; payload: unknown }) => void;
        let sent = 0;
        export function createHost(limit: number): { send(kind: string): void } {
            const health = { failures: 0 };
            const post: Post = (message) => { if (health.failures > limit) return; sent += message.kind.length; };
            function send(kind: string): void {
                post({ kind, payload: null });
                sent += 1;
            }
            return { send };
        }
        localStorage.setItem("sent", String(sent));
    `,
        { fileName: resolve("survey-root-literal.ts") },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.deepEqual(report.refusals, [], listed(report));
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a root's array parameter is an array its caller owns", () => {
    // Capturing `items` in a stored closure keeps the array's identity:
    // a borrowed view could not, an owned array can.
    const { report } = surveySource(
        `
        let total = 0;
        const later: Array<() => number> = [];
        export function keep(items: readonly number[]): void {
            later.push(() => items.length);
            total += items.length;
        }
        localStorage.setItem("total", String(total + later.length));
    `,
        { fileName: resolve("survey-root-array.ts") },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.ok(
        report.refusals.every(
            (refusal) => !refusal.message.startsWith("A borrowed array view"),
        ),
        listed(report),
    );
});

test("the program census lists the functions holding statements no lowering tried", (t) => {
    // A class of a module only types are imported from is no root: the
    // module never evaluates its declaration or its static block, whose
    // statements stay untried, listed by the module that holds them.
    const directory = mkdtempSync(join(tmpdir(), "bblite-untried-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "box.ts"),
        `
        export let total = 0;
        export class Box {
            static seed = 1;
            static {
                total += Box.seed;
                total *= 2;
            }
        }
    `,
    );
    const { report } = surveySource(
        `
        import type { Box } from "./box.js";
        const boxes: Box[] = [];
        localStorage.setItem("boxes", String(boxes.length));
    `,
        { fileName: join(directory, "entry.ts") },
    );
    assert.ok(report.program);
    assert.deepEqual(
        report.program.untried.map((entry) => [entry.kind, entry.statements]),
        [["SourceFile", 3]],
    );
});

test("a survey lowers the statements a rolled-back compound statement holds", () => {
    // The `if` condition and the loop's iterable refuse; each body is still
    // lowered on its own, the loop variable holding empty storage, so the
    // refusal inside the loop is found too.
    const { report } = surveySource(
        `
        let total = 0;
        const registry = new FinalizationRegistry<string>(() => {});
        if (registry.unregister({})) {
            total += 1;
            total *= 2;
        }
        for (const value of registry.entries()) {
            total += value.length;
            total += new FinalizationRegistry<string>(() => {}).unregister({ value }) ? 1 : 0;
            if (total > 9) break;
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-held.ts") },
    );
    assert.equal(report.complete, true);
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.ok(
        report.refusals.some(
            (refusal) =>
                refusal.statement.line === 10 && refusal.rootOccurrences > 0,
        ),
        listed(report),
    );
    // The loop's own break binds the block that stands for the loop.
    assert.ok(
        report.refusals.every(
            (refusal) => refusal.message !== "A jump has no active target.",
        ),
        listed(report),
    );
});

test("a survey root's resources belong to the entry's engine, declared for roots when none is", () => {
    // No statement creates an engine: the roots hold one of their own, so
    // the mesh a root receives is associated with it.
    const { report } = surveySource(
        `
        import type { Mesh } from "@babylonjs/lite";
        let tinted = 0;
        export function tint(mesh: Mesh): void {
            const material = mesh.material;
            tinted += material ? 1 : 0;
        }
        localStorage.setItem("tinted", String(tinted));
    `,
        { fileName: resolve("survey-root-engine.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a PBR setter on a material no scene record stands for refuses at its call", () => {
    // A root's material is empty storage that no createPbrMaterial made:
    // the setter refuses at its call and the survey goes on past it.
    const { report } = surveySource(
        `
        import { setPbrUnlit } from "@babylonjs/lite";
        let stamped = 0;
        export function flatten(material: Parameters<typeof setPbrUnlit>[0]): void {
            setPbrUnlit(material);
            stamped += 1;
        }
        localStorage.setItem("stamped", String(stamped));
    `,
        { fileName: resolve("survey-root-pbr-setter.ts") },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.message),
        [
            "setPbrUnlit names no scene-code PBR material; only a value createPbrMaterial produced, or a mesh one was assigned to, resolves which record to stamp.",
        ],
    );
});

test("a survey root of an async function runs as its activation", () => {
    // Its awaits lower inside the activation a call would start; what the
    // survey meets is the fetch of a run-time URL, not the await.
    const { report } = surveySource(
        `
        let total = 0;
        export async function fetchLength(url: string): Promise<number> {
            const response = await fetch(url);
            const text = await response.text();
            total += text.length;
            return text.length;
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-root-async.ts") },
    );
    assert.equal(report.complete, true);
    assert.ok(
        report.refusals.every(
            (refusal) =>
                refusal.message !==
                "This await needs an asynchronous realm activation.",
        ),
        listed(report),
    );
});

test("a statement root of an async function awaits as its activation does", () => {
    // `track` has no storage, so the root lowers `step`'s body as
    // statements: they run in a coroutine body, where the await suspends,
    // and only the statement reading `track` refuses.
    const { report } = surveySource(
        `
        let total = 0;
        export async function step(track: (<T>(label: string, work: () => T) => T) | undefined, scale: number): Promise<void> {
            const late = await new Promise<number>((done) => setTimeout(() => done(3), 1));
            total += late * scale;
            track?.("x", () => total);
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-async-statement-root.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(
        report.refusals.map((refusal) => refusal.statement.line),
        [4, 6],
        listed(report),
    );
});

test("a survey root's record parameter no native layout holds is a record of its members", () => {
    // `Deps` holds a method, so no native layout stores it: the root binds
    // the record a literal of that type would be, each member empty storage.
    const { report } = surveySource(
        `
        interface Deps { count: number; label: string; notify(text: string): void }
        let total = 0;
        export function step(deps: Deps, scale: number): number {
            const next = deps.count * scale;
            total += next + deps.label.length;
            deps.notify("stepped");
            return next;
        }
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-root-record.ts") },
    );
    assert.equal(report.complete, true);
    assert.deepEqual(report.refusals, [], listed(report));
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
});

test("a generation-time bake in a program outside the repository refuses at its site", () => {
    // A zero-argument module producer runs at generation from the checkout
    // the program lies in; outside every checkout its call refuses, and the
    // survey goes on.
    const directory = mkdtempSync(join(tmpdir(), "bblite-outside-"));
    try {
        writeFileSync(
            join(directory, "pixels.ts"),
            "export function checker(): Uint8Array { return new Uint8Array(16).fill(255); }\n",
        );
        const { report } = surveySource(
            `
            import { createEngine, createTexture2DFromPixels } from "@babylonjs/lite";
            import { checker } from "./pixels.js";
            const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
            const engine = await createEngine(canvas);
            const texture = createTexture2DFromPixels(engine, checker(), 2, 2);
            localStorage.setItem("width", String(texture ? 2 : 0));
        `,
            { fileName: join(directory, "main.ts") },
        );
        assert.equal(report.complete, true, report.terminal);
        assert.ok(
            report.refusals.some(
                (refusal) =>
                    refusal.statement.line === 6 &&
                    refusal.message ===
                        "'checker' runs at generation, which needs the program inside the bblitec repository.",
            ),
            listed(report),
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("a survey leaves its census as it goes", () => {
    // Each progress line hands out the census as it stands, marked
    // incomplete; the refusal is in it before the survey ends.
    const left: SurveyReport[] = [];
    const { report } = surveySource(
        `
        let total = 0;
        total += new FinalizationRegistry<string>(() => {}).unregister({}) ? 1 : 0;
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-left.ts") },
        {
            progress: {
                report: () => {},
                intervalMs: 0,
                census: (found) => left.push(found),
            },
        },
    );
    assert.equal(report.complete, true);
    const last = left.at(-1);
    assert.ok(last);
    assert.equal(last.complete, false);
    assert.match(
        last.terminal ?? "",
        /^Survey still running: Survey progress: /,
    );
    assert.equal(last.refusals.length, report.refusals.length);
});

test("a survey ended outside statement lowering publishes its last full pass with what ended it", () => {
    const census = (
        attempted: number,
        more: Partial<SurveyReport> = {},
    ): SurveyReport => ({
        schemaVersion: 1,
        complete: false,
        statements: {
            attempted,
            distinct: attempted,
            rooted: 0,
            refused: 0,
            distinctRefused: 0,
            demanded: 0,
        },
        refusals: [],
        classes: [],
        demands: [],
        passes: 1,
        slowest: [],
        ...more,
    });
    const furthest = census(25, { terminal: "Survey still running" });
    const ended = census(0, {
        terminal: "a record layout refused",
        terminalStack: ["at setup"],
    });
    assert.deepEqual(
        publishedSurvey(ended, furthest),
        census(25, {
            terminal: "a record layout refused",
            terminalStack: ["at setup"],
        }),
    );
    // An attempt that ran to the end, or further, is its own census.
    const complete = census(30, { complete: true });
    assert.equal(publishedSurvey(complete, furthest), complete);
    assert.equal(publishedSurvey(ended, undefined), ended);
});

test("a survey names a class member's refusal by its qualified name", () => {
    // The census, refusals and `--source-profile` share one function name.
    const { report } = surveySource(
        `
        let total = 0;
        class Holder {
            run(): void {
                const p = new FinalizationRegistry(() => {});
                if (p) total += 1;
            }
        }
        new Holder().run();
        localStorage.setItem("total", String(total));
    `,
        { fileName: resolve("survey-member.ts") },
    );
    const unsupported = report.refusals.find(
        (refusal) => refusal.message === "Unsupported constructor expression.",
    );
    assert.ok(unsupported, listed(report));
    assert.equal(unsupported.statement.function, "Holder.run");
});

test("refusal classes elide names, numbers and parenthesised detail", () => {
    assert.equal(
        refusalClass("Unknown or unsupported variable 'p'."),
        "Unknown or unsupported variable '…'.",
    );
    assert.equal(
        refusalClass("Expected 1 arguments, received 0."),
        "Expected N arguments, received N.",
    );
    assert.equal(
        refusalClass(
            "Static record has no property '__hook' (fields: none; getters: none; class: none).",
        ),
        "Static record has no property '…' (…).",
    );
    assert.equal(
        refusalClass("Immediate promise catch requires an inline callback."),
        "Immediate promise catch requires an inline callback.",
    );
});

test("an error outside statement lowering ends the survey as incomplete", () => {
    // Built-in environment names refuse before any statement is lowered.
    const { report, result } = surveySource(
        `localStorage.setItem("mode", import.meta.env.MODE);`,
        {
            fileName: resolve("survey-terminal.ts"),
            environment: { DEV: "true" },
        },
    );
    assert.equal(report.complete, false);
    assert.equal(result, undefined);
    assert.match(report.terminal ?? "", /built-in/);
    assert.deepEqual(report.refusals, []);
    // The frames name the raiser of a refusal that carries no source location.
    const frames = report.terminalStack ?? [];
    assert.ok(frames.length > 0 && frames.length <= 12);
    assert.ok(frames.every((frame) => frame.startsWith("at ")));
});

test("a site refusal decided after lowering is recorded against its statement", () => {
    // Erased element writes and static class queries are checked once the
    // realm has lowered; the survey counts each site and completes.
    const source = `
document.body.append(document.createElement("div"));
const page = document.scrollingElement as HTMLElement;
page.scrollTop = 4;
const box = document.createElement("div");
box.innerHTML = '<span class="item">a</span>';
document.body.append(box);
const none = box.querySelectorAll(".missing");
page.dataset.mark = String(none.length);
localStorage.setItem("mark", "x");
`;
    const fileName = resolve("survey-after-lowering.ts");
    const { report, result } = surveySource(source, { fileName });
    assert.equal(report.complete, true, report.terminal);
    assert.ok(result, "every realm lowered to the end");
    const erased =
        "A write through a DOM element that the retained UI does not represent cannot be erased in a program with retained UI.";
    assert.deepEqual(
        report.refusals.map((refusal) => [
            refusal.statement.line,
            refusal.statement.kind,
            refusal.message,
        ]),
        [
            [4, "ExpressionStatement", erased],
            [
                8,
                "VariableStatement",
                "Retained UI querySelectorAll('.missing') requires a complete statically-known retained subtree with at least one matching retained element and no matching innerHTML-only node.",
            ],
            [9, "ExpressionStatement", erased],
        ],
    );
    // Generation still stops at the first.
    assert.throws(
        () => compileSource(source, { fileName }),
        /:4:1: A write through a DOM element that the retained UI does not represent/,
    );
});

// The survey is a measurement of generation, never a change to it: scenes
// that generate produce the same bytes under a survey and no census entries,
// which also proves that refusals decided inside speculative probes are the
// probe's and not the survey's.
for (const id of ["scene2", "scene3", "scene240", "scene10"]) {
    test(`a survey of ${id} generates identical bytes and records nothing`, () => {
        const scene = getScene(id);
        const options = registrySceneCompileOptions(scene);
        const source = readFileSync(scene.source, "utf8");
        const expected = compileSource(source, options);
        const { report, result } = surveySource(source, options);
        assert.equal(report.complete, true);
        assert.deepEqual(report.refusals, []);
        assert.equal(report.statements.refused, 0);
        assert.ok(report.statements.attempted > 0);
        assert.ok(result);
        assert.equal(result.cpp, expected.cpp);
        assert.equal(result.cmake, expected.cmake);
        assert.deepEqual(result.manifest.features, expected.manifest.features);
    });
}

test("the CLI writes the census in place of a tree and reports completion in its status", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-survey-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const entry = join(directory, "entry.ts");
    writeFileSync(entry, refusing);
    const census = join(directory, "out", "census.json");
    // The CLI locates the pinned library from the repository it runs in.
    const runCli = (...extra: string[]) =>
        spawnSync(
            process.execPath,
            [resolve("dist/src/cli.js"), entry, "--survey", census, ...extra],
            { encoding: "utf8" },
        );
    const complete = runCli();
    assert.equal(complete.status, 0, complete.stderr);
    assert.match(
        complete.stdout,
        /Survey: \d+ statement lowerings \(\d+ in roots\), 3 refused \(3 sites, 3 classes\)/,
    );
    const report = jsonObject(JSON.parse(readFileSync(census, "utf8")));
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.complete, true);
    assert.equal(jsonArray(report.refusals).length, 3);
    assert.equal(existsSync(join(directory, "out", "main.cpp")), false);
    const incomplete = runCli("--env", "DEV=true");
    assert.equal(incomplete.status, 1);
    assert.match(incomplete.stderr, /Survey incomplete:/);
    assert.equal(
        jsonObject(JSON.parse(readFileSync(census, "utf8"))).complete,
        false,
    );
});

test("a repeated survey call's readonly array result is storage its caller owns", () => {
    // The survey lowers `chainFor` once (the module's own call); later calls
    // return empty storage of its result. A returned array keeps its
    // storage, a readonly one too, so the cache holds it as its caller does.
    const { report } = surveySource(
        `
        interface Sample { c: number; y: number }
        function profileSamples(rise: number, segments: number): Sample[] {
            const out: Sample[] = [];
            for (let i = 0; i <= segments; i++) out.push({ c: i, y: rise - i });
            return out;
        }
        function chainFor(rise: number, round: number): readonly Sample[] { return profileSamples(rise, round > 0 ? 4 : 0); }
        const first = chainFor(2, 1);
        let chainKey = Number.NaN;
        let chainValue: readonly Sample[] | null = null;
        function cachedChain(rise: number, round: number): readonly Sample[] {
            if (chainValue !== null && rise === chainKey) return chainValue;
            const chain = chainFor(rise, round);
            chainKey = rise;
            chainValue = chain;
            return chain;
        }
        export function geometry(rise: number, round: number) {
            return { rise, chain: round > 0 ? cachedChain(rise, round) : null };
        }
        localStorage.setItem("ready", String(first.length));
    `,
        { fileName: resolve("survey-repeated-array.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root runs a derived constructor no construction reached", () => {
    // The constructor body is a root's body: its base call keeps nothing the
    // rolled-back root reads, so it evaluates its arguments and the body
    // goes on.
    const { report } = surveySource(
        `
        export class PathAbortError extends Error {
            constructor() {
                super("bake aborted");
            }
        }
        export class Named extends Error {
            constructor(readonly code: number) {
                super("code " + code);
                this.name = "Named";
            }
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-derived-constructor.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a generic class's method roots keep a set of its object type parameter", () => {
    // No construction binds `T`: the roots lower at its constraint, and a
    // set of `object` holds dynamic values, as an array of them does.
    const { report } = surveySource(
        `
        export class UploadBatch<T extends object> {
            private readonly dirty = new Set<T>();
            mark(material: T): void { this.dirty.add(material); }
            flush(upload: (material: T) => void): void {
                for (const material of this.dirty) upload(material);
                this.dirty.clear();
            }
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-generic-batch.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root typed by a contextual generic signature lowers at its constraint", () => {
    // `constrain` has no type parameters of its own: the signature it
    // implements does, and no call binds them.
    const { report } = surveySource(
        `
        export interface DropSeat { x: number; z: number; y?: number }
        export interface Seat {
            constrain<T extends DropSeat>(kind: string, point: T): T | null;
        }
        export function createSeat(limit: number): Seat {
            return {
                constrain(kind, point) {
                    if ((point.y ?? 0) > 0 || point.x > limit) return null;
                    return point;
                },
            };
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-contextual-generic.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root reads a class's polymorphic this as its instance", () => {
    // `const owner = this` types the capture `this`, a type parameter no
    // call binds: it stands for the class's instance.
    const { report } = surveySource(
        `
        export interface Provider { readonly version: number; readonly dirty: boolean }
        export class Bounds {
            private dirty = true;
            private version = 0;
            readonly provider: Provider;
            constructor(private readonly limit: number) {
                const owner = this;
                this.provider = {
                    get version(): number { return owner.version; },
                    get dirty(): boolean { return owner.dirty && owner.limit > 0; },
                };
            }
            touch(): void { this.version++; this.dirty = false; }
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-this-alias.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root iterates what a dependency's Iterable result holds", () => {
    // A stored function returning Iterable<T> holds the object its body
    // returns; the root's placeholder dependency has that signature.
    const { report } = surveySource(
        `
        export interface Deps {
            railedSlots(): Iterable<number>;
            railFor(slot: number): number | undefined;
            functions(): { homeIdsWithFunction(kind: "witchtower"): Iterable<number> };
        }
        export function createController(deps: Deps): { tick(): number } {
            const shipped = new Set<number>();
            return {
                tick(): number {
                    let total = 0;
                    for (const slot of deps.railedSlots()) {
                        const rail = deps.railFor(slot);
                        if (rail === undefined || shipped.has(slot)) continue;
                        shipped.add(slot);
                        total += rail;
                    }
                    for (const id of deps.functions().homeIdsWithFunction("witchtower")) total += id;
                    return total;
                },
            };
        }
    `,
        { fileName: resolve("survey-iterable-deps.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey root calls a dependency whose signature has an undefined-only parameter", () => {
    // `founder?: undefined` holds no payload: the stored signature erases
    // it, as it erases a void parameter, so the placeholder keeps `spawn`.
    const { report } = surveySource(
        `
        interface Spec { homeX: number; homeZ: number }
        interface Birth { reservationId: number }
        export interface Port {
            spawn(spec: Spec, birth?: Birth, founder?: undefined, restore?: { age: number }): number;
            despawn(index: number): void;
        }
        export function add(host: Port, x: number): number {
            const index = host.spawn({ homeX: x, homeZ: 0 }, undefined, undefined);
            if (index < 0) host.despawn(0);
            return index;
        }
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-undefined-parameter.ts") },
    );
    assert.ok(report.program);
    assert.equal(report.program.attempted, report.program.statements);
    assert.deepEqual(report.refusals, [], listed(report));
});

test("a survey records an invalid reached shader material's WGSL at the statement that reached it", () => {
    // The check of reached shader materials runs after the entry lowered: a
    // compile refuses there, and a survey's census lists it and goes on.
    const fileName = "corpus/babylon-lite/lab/lite/src/lite/scene163.ts";
    const source = readFileSync(resolve(fileName), "utf8").replace(
        "if(distance(input.uv,vec2<f32>(0.5,0.5))<0.18)",
        "if()",
    );
    const { report } = surveySource(source, { fileName }, { roots: false });
    assert.equal(report.complete, true, report.terminal);
    assert.match(
        listed(report),
        /^\d+: Invalid reached shader material WGSL:/m,
        listed(report),
    );
});

test("a survey records a deferred admission's refusal at the statement that noted it", () => {
    // TAA's tracked-camera admission is decided once the program lowered: a
    // compile refuses there, and a survey's census lists it and goes on.
    const { report } = surveySource(
        `import {createEngine,createSceneContext,createArcRotateCamera,createRenderTarget,createRenderTask,
            createTaaPostProcessTask} from "babylon-lite";
        const engine=await createEngine({}); const scene=createSceneContext(engine,{defaultRenderTask:false});
        const camera=createArcRotateCamera(0,1,5,{x:0,y:0,z:0}); scene.camera=camera;
        const rt=createRenderTarget({format:engine.format,dFormat:"depth24plus-stencil8",size:engine,samples:1});
        const source=createRenderTask({rt},engine,scene);
        const target=camera.target;Object.assign(target,{x:2});
        const taa=createTaaPostProcessTask({sourceTexture:rt,sourceRenderTask:source,targetTexture:engine.scRT},engine,scene);
        localStorage.setItem("ready", "1");
    `,
        { fileName: resolve("survey-taa-admission.ts") },
        { roots: false },
    );
    assert.equal(report.complete, true, report.terminal);
    assert.match(
        listed(report),
        /^\d+: TAA requires tracked camera mutations:/m,
        listed(report),
    );
});
