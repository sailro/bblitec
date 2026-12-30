import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { emissionReport, emittedConstructs } from "../src/emission-report.js";

test("counts the captures a call copies, not those it passes by reference", () => {
    const copied = emittedConstructs(
        'f1(env_2(t1.c0), bbl::js::Map<double, bbl::js::Ref<native_1>>(g1_at.ref("at").c1), std::string(t1.c2), t1.c3);',
    );
    assert.equal(copied.get("copied capture"), 3);
    const passed = emittedConstructs("f1(t1.c0, t1.c1, std::string(name));");
    assert.equal(passed.get("copied capture"), undefined);
});

test("reports the constructs a generation adds and removes, the largest growth first", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-emission-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [name, cpp] of [
        ["before", "auto t1 = [&]() { return bbl::js::at(a); }();"],
        ["after", "f(env_1(t2.c0), env_1(t2.c1)); bbl::js::item(a);"],
    ] as const) {
        mkdirSync(join(root, name, "sources"), { recursive: true });
        writeFileSync(join(root, name, "sources", "main.cpp"), cpp);
    }
    assert.deepEqual(
        emissionReport(join(root, "before"), join(root, "after")),
        [
            "+2\t0 -> 2\tcopied capture",
            "+1\t0 -> 1\tbbl::js::item",
            "-1\t1 -> 0\t[&] lambda",
            "-1\t1 -> 0\tbbl::js::at",
            "-1\t1 -> 0\ttemporary by value",
        ],
    );
    assert.throws(
        () => emissionReport(join(root, "missing"), join(root, "after")),
        /no generated program at/,
    );
});
