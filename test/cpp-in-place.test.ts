import assert from "node:assert/strict";
import test from "node:test";
import {
    chainedLiteral,
    inPlaceCpp,
    inPlaceDeclaration,
    inPlaceStatements,
    namesStorage,
    readOften,
    recordCpp,
    renamed,
} from "../src/cpp-in-place.js";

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
            "R",
            [
                ["c", "true"],
                ["a", "f()"],
                ["b", "g()"],
            ],
            declared,
        ),
        "R{.a = f(), .b = g(), .c = true}",
    );
    assert.match(
        recordCpp(
            "R",
            [
                ["b", "g()"],
                ["a", "f()"],
            ],
            declared,
        ),
        /R record; record\.b = g\(\); record\.a = f\(\); return record;/,
    );
    // A read may see what the call before it wrote.
    assert.match(
        recordCpp(
            "R",
            [
                ["b", "g()"],
                ["a", "x"],
            ],
            declared,
        ),
        /R record;/,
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
