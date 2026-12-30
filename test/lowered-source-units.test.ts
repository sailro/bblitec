import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { renderLoweredSourceUnits } from "../src/compiler/lowered-source-units.js";
import { cppTokens } from "../src/compiler/cpp-identifiers.js";
import { scanCode } from "../src/compiler/source-units.js";
import { outlineLoweredBody } from "../src/compiler/lowered-body.js";
import { LoweringContext } from "../src/lowering/context.js";
import { GltfLowerer } from "../src/lowering/gltf-lowerer.js";
import {
    buildNativeFixture,
    optionalNativeFixtureTools,
} from "./native-fixture.js";

test("unit weights count repeated names, not quoted data, comments or numeric suffixes", () => {
    const source = String.raw`a::b->c(a, 1'000ULL, "foo\"bar", '\''); // other
        /* ignored */ d = u8R"tag(a "quoted" b)tag"; e.template f<T>();`;
    const names = [...cppTokens(source)]
        .filter((token) => token.kind === "identifier")
        .map((token) => token.text);
    assert.deepEqual(names, [
        "a",
        "b",
        "c",
        "a",
        "d",
        "e",
        "template",
        "f",
        "T",
    ]);
    assert.deepEqual([...cppTokens(source, "names")], names);
    const { identifiers, weight } = scanCode(source);
    assert.deepEqual([...identifiers], [...new Set(names)]);
    assert.equal(weight, names.length);
});

test("the glTF loader is one unit: its frame code inlines its own helpers", () => {
    const path = "upstream/src/gltf_loader.cpp";
    const loader = new GltfLowerer(new LoweringContext()).lowerLoaderAdapter({
        animationPointer: true,
    });
    assert.deepEqual(
        [...renderLoweredSourceUnits(path, loader.source, loader.whole)],
        [[path, loader.source]],
    );
    assert.ok(renderLoweredSourceUnits(path, loader.source).size > 1);
});

test("packed lowered modules share private records, globals, statics and default arguments", (t) => {
    const steps = "    state.value += advance();\n".repeat(3400);
    const first = outlineLoweredBody("first", "fixture", [
        "int delta = 0;\n",
        {
            code: `{\n${steps}++delta;\n}`,
            captures: [{ name: "delta", type: "int" }],
        },
        "\nreturn state.read() + delta - 1;",
    ]);
    assert.match(first.body, /first_segment_0\(delta\)/);
    const source = `#include <cstddef>
namespace fixture {
namespace {
template<class T> T identity(T value) { return value; }
struct State { State(); long long value; long long read() const; };
State::State() : value{0} {}
long long State::read() const { return value; }
}
[[maybe_unused]] static State state;
[[maybe_unused]] static int values[] = {1};
[[maybe_unused]] static int advance(int delta = identity((1 < 2) ? 1 : 0)) {
    static int calls = 0;
#if defined(__cplusplus)
    return delta * values[0] + ++calls;
#endif
}
namespace { ${first.definitions} }
long long first() {
${first.body}
}
namespace { long long current() { return state.read(); } }
long long second() {
${steps}
return current();
}
}
`;
    const files = renderLoweredSourceUnits("upstream/src/fixture.cpp", source);
    assert.ok(
        [...files.keys()].filter((path) => path.endsWith(".cpp")).length >= 2,
    );
    assert.deepEqual(
        [...renderLoweredSourceUnits("upstream/src/fixture.cpp", source)],
        [...files],
    );
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("A native compiler is required.");
        return;
    }
    const directory = resolve("artifacts/test-lowered-source-units");
    for (const [path, text] of files) {
        const full = resolve(directory, path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
    }
    const main = resolve(directory, "main.cpp");
    writeFileSync(
        main,
        `#include <cassert>
namespace fixture { long long first(); long long second(); }
int main() { assert(fixture::first() == 5785100); assert(fixture::second() == 23130200); }
`,
    );
    const executable = resolve(directory, "check.exe");
    buildNativeFixture(
        tools,
        [...files.keys()]
            .filter((path) => path.endsWith(".cpp"))
            .map((path) => resolve(directory, path))
            .concat(main),
        executable,
        [`/I${resolve(directory, "upstream/include")}`],
    );
    execFileSync(executable, { timeout: 10000 });
});

test("small lowered modules retain their original unit and bytes", () => {
    const path = "upstream/src/small.cpp",
        source = "namespace bbl { int value() { return 4; } }";
    assert.deepEqual(
        [...renderLoweredSourceUnits(path, source)],
        [[path, source]],
    );
});

test("the native bodies closing a split module compile once, in a part of their own", () => {
    const path = "upstream/src/bodies.cpp";
    const work = (name: string): string =>
        `void ${name}() { ${"call();".repeat(13000)} }\n`;
    const module = `namespace fixture {\nvoid call();\n${work("first")}${work("second")}}\n`;
    const include = "#include <bblite/detail/fixture_impl.inl>\n";
    const whole = [...renderLoweredSourceUnits(path, module)];
    const files = [...renderLoweredSourceUnits(path, module + include)];
    assert.ok(whole.length > 2);
    assert.deepEqual(files.slice(0, -1), whole);
    const [part, text] = files.at(-1)!;
    assert.equal(part, `upstream/src/bodies.part${whole.length - 1}.cpp`);
    assert.equal(
        text,
        `// Generated by bblitec. Do not edit.\n#include <bblite/upstream/units/bodies.hpp>\n${include}`,
    );
    const small = `namespace fixture {}\n${include}`;
    assert.deepEqual(
        [...renderLoweredSourceUnits(path, small)],
        [[path, small]],
    );
});

test("conditional namespace declarations retain their original module", () => {
    const path = "upstream/src/conditional.cpp";
    const source = `namespace fixture {
#if defined(__cplusplus)
void work() { ${"call();".repeat(13000)} }
#endif
}`;
    assert.deepEqual(
        [...renderLoweredSourceUnits(path, source)],
        [[path, source]],
    );
});
