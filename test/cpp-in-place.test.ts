import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    RECORD_TYPES,
    chainedLiteral,
    inPlaceCpp,
    inPlaceDeclaration,
    inPlaceStatements,
    namesStorage,
    readOften,
    recordCpp,
    renamed,
} from "../src/cpp-in-place.js";
import {
    cppRecord,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

test("a lambda that runs no statement is the conditional expression that gives its value", () => {
    assert.equal(
        inPlaceCpp({
            type: "double",
            body: {
                test: "x",
                then: { value: "a" },
                otherwise: { throws: "Error()" },
            },
        }),
        "(x ? double(a) : throw Error())",
    );
    assert.equal(
        inPlaceCpp({ type: "double", body: { run: "f();", value: "a" } }),
        "[&]() -> double { f(); return a; }()",
    );
});

test("a branch that gives no value does not run the other one after it", () => {
    const handled = {
        test: "a",
        then: { run: "f();" },
        otherwise: {
            test: "b",
            then: { run: "g();" },
            otherwise: { throws: "Error()" },
        },
    };
    const spaced = (cpp: string): string => cpp.replace(/\s+/g, " ");
    assert.equal(
        spaced(inPlaceCpp({ body: handled })),
        "[&]() { if (a) { f(); } else { if (b) { g(); } else { throw Error(); } } }()",
    );
    assert.equal(
        spaced(
            inPlaceCpp({
                body: {
                    test: "a",
                    then: { run: "f();", value: "1" },
                    otherwise: { run: "g();", value: "2" },
                },
            }),
        ),
        "[&]() { if (a) { f(); return 1; } g(); return 2; }()",
    );
});

test("the statements of a lambda stay a block, and only what may outlive it is declared around", () => {
    const place = (value: string): string => `x = ${value};`;
    const closed = inPlaceCpp({
        type: "double",
        body: { run: "auto t = f();", value: "t.v" },
    });
    assert.deepEqual(inPlaceStatements(closed, place), [
        "{",
        "    auto t = f();",
        "    x = t.v;",
        "}",
    ]);
    assert.equal(inPlaceDeclaration(closed), undefined);
    const open = inPlaceCpp({
        type: "double",
        body: { run: "auto& t = g;", open: true, value: "t.v" },
    });
    assert.deepEqual(inPlaceDeclaration(open), {
        run: "auto& t = g;",
        value: "t.v",
        type: "double",
    });
    assert.equal(inPlaceStatements("f()", place), undefined);
});

test("a parameter an argument names is not declared as a statement", () => {
    const shadowing = inPlaceCpp({
        type: "double",
        parameters: [
            { type: "auto", name: "a", argument: "b" },
            { type: "auto", name: "b", argument: "c" },
        ],
        body: { run: "f();", value: "a + b" },
    });
    assert.equal(
        inPlaceStatements(shadowing, (value) => `return ${value};`),
        undefined,
    );
});

test("only what names storage is read more than once", () => {
    for (const cpp of ["x", "x->y.z", "(*x).y", 'g.ref("g")->y'])
        assert.ok(namesStorage(cpp), cpp);
    for (const cpp of ["f()", "x->y()", "x + 1", "x[0]", 'g.ref("g").y()'])
        assert.ok(!namesStorage(cpp), cpp);
    const twice = (value: string): string => `${value} * ${value}`;
    assert.equal(readOften("x->y", "v", twice), "(x->y * x->y)");
    assert.equal(
        readOften("f()", "v", twice),
        "[&](const auto& v) { return v * v; }(f())",
    );
    assert.equal(
        readOften("f()", "v", (v) => `${v}.is<T>()`, "const U&"),
        "[&](const U& v) { return v.is<T>(); }(f())",
    );
});

test("a variable is renamed in the code, not in its texts", () => {
    assert.equal(
        renamed(`v + av + "v \\" v" + 'v' + R"(v")" + v.x`, "v", "g"),
        `g + av + "v \\" v" + 'v' + R"(v")" + g.x`,
    );
});

test("the fields of a record evaluate in the order they are written", () => {
    const declared = ["a", "b", "c"];
    assert.equal(
        recordCpp(
            "bbl::FogVolumeOptions",
            [
                ["c", "true"],
                ["a", "f()"],
                ["b", "g()"],
            ],
            declared,
        ),
        "bbl::FogVolumeOptions{.a = f(), .b = g(), .c = true}",
    );
    assert.match(
        recordCpp(
            "bbl::FogVolumeOptions",
            [
                ["b", "g()"],
                ["a", "f()"],
            ],
            declared,
        ),
        /FogVolumeOptions record; record\.b = g\(\); record\.a = f\(\); return record;/,
    );
    // A read may see what the call before it wrote.
    assert.match(
        recordCpp(
            "bbl::FogVolumeOptions",
            [
                ["b", "g()"],
                ["a", "x"],
            ],
            declared,
        ),
        /FogVolumeOptions record;/,
    );
});

test("a literal of many calls, or with an item that takes statements, is not chained", () => {
    assert.equal(
        chainedLiteral("L()", [".with(a)", ".with(b)"]),
        "L().with(a).with(b).made()",
    );
    assert.equal(chainedLiteral("L()", [".with(a)", undefined]), undefined);
    assert.equal(
        chainedLiteral("L()", Array<string>(65).fill(".with(a)")),
        undefined,
    );
});

test(
    "a record made of one of its fields compiles, the others left to their declarations",
    { skip: !tools },
    () => {
        const headers = [
            "runtime.hpp",
            "pal_compute_binding.hpp",
            "pal_compute_dispatch.hpp",
        ];
        const declarations = headers
            .map((header) =>
                readFileSync(`native/include/bblite/${header}`, "utf8"),
            )
            .join("\n");
        const made = RECORD_TYPES.map((type) => {
            const declaration = cppRecord(
                declarations,
                `struct ${type.replace("bbl::", "")} {`,
            ).replace(/\/\*[^]*?\*\/|\/\/.*/g, "");
            const field = /^\s+[\w:<>, ]+ (\w+)\s*(?:=|\{|;)/m.exec(
                declaration,
            )?.[1];
            assert.ok(field, type);
            return `static_cast<void>(${recordCpp(type, [[field, "{}"]])});`;
        });
        assert.equal(
            runGeneratedProgram(
                tools!,
                "record-types-check",
                `${headers.map((header) => `#include <bblite/${header}>\n`).join("")}#include <cstdio>
int main() {
    ${made.join("\n    ")}
    std::puts("ok");
}
`,
                { flags: ["/DBBLITE_SCENE_NODE_TRANSFORMS=1"] },
            ).trim(),
            "ok",
        );
    },
);
