import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import {
    jsArrayFromIterable,
    jsArrayJoin,
    jsBufferViewIndex,
    jsConcat,
    jsMakeGcShared,
    jsNamedError,
    jsNumberAt,
    jsNumberPart,
    jsNumberToString,
    jsNumberTruthy,
    jsPresentPointee,
    jsRegExp,
    jsSameValue,
    jsStringArraySort,
    jsStringLength,
    jsStringPositionSearch,
    jsToUint8,
    jsTypedArraySet,
} from "../src/compiler/js-cpp-spelling.js";
import { LoweringContext } from "../src/lowering/context.js";
import { EnvironmentLowerer } from "../src/lowering/environment-lowerer.js";
import { FlowGraphLowerer } from "../src/lowering/flow-graph-lowerer.js";
import {
    classifyEqualityOperator,
    findDisallowedFinallyExit,
    flattenSwitchClause,
    foldConstantBinary,
    foldStaticNumber,
    isPrimitiveLiteral,
    jsTypeofValue,
    matchTypeofComparison,
    stripTrailingBreak,
} from "../src/lowering/pinned-constant-eval.js";
import { UpstreamSourceStore } from "../src/upstream-source.js";
import { doctoredContext } from "./doctored-store.js";

/** A doctored store replacing every occurrence in each listed module. */
class ReplaceAllStore extends UpstreamSourceStore {
    private edits: ReadonlyMap<string, readonly [string, string]> | undefined;
    private readonly doctoredFiles = new Map<string, ts.SourceFile>();

    public withEdits(
        edits: ReadonlyMap<string, readonly [string, string]>,
    ): this {
        this.edits = edits;
        return this;
    }

    public override getSource(modulePath: string): string {
        const source = super.getSource(modulePath);
        const edit = this.edits?.get(modulePath.replace(/\\/g, "/"));
        if (!edit) return source;
        assert.ok(
            source.includes(edit[0]),
            `the pinned source ${modulePath} no longer contains '${edit[0]}'`,
        );
        return source.replaceAll(edit[0], edit[1]);
    }

    public override getSourceFile(modulePath: string): ts.SourceFile {
        const normalized = modulePath.replace(/\\/g, "/");
        if (!this.edits?.has(normalized)) {
            return super.getSourceFile(modulePath);
        }
        const cached = this.doctoredFiles.get(normalized);
        if (cached) return cached;
        const file = ts.createSourceFile(
            normalized,
            this.getSource(normalized),
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        this.doctoredFiles.set(normalized, file);
        return file;
    }
}

function replaceAllContext(
    edits: readonly (readonly [
        modulePath: string,
        needle: string,
        replacement: string,
    ])[],
): LoweringContext {
    return new LoweringContext(
        new ReplaceAllStore().withEdits(
            new Map(edits.map(([mod, a, b]) => [mod, [a, b] as const])),
        ),
    );
}

// ---------------------------------------------------------------------------
// FT-7: EnvironmentState defaults lowered from pinned Babylon Lite
// ---------------------------------------------------------------------------

test("FT-7: EnvironmentLowerer extracts pinned defaults and emits environment_defaults.hpp", () => {
    const lowerer = new EnvironmentLowerer(new LoweringContext());
    const defaults = lowerer.extractDefaults();
    assert.equal(defaults.enableNoise, true);
    assert.equal(defaults.groundSize, 15);
    assert.equal(defaults.skyboxSize, 20);
    assert.ok(Math.abs(defaults.primaryColor[0] - 0.08697355964132344) < 1e-12);
    assert.ok(Math.abs(defaults.primaryColor[1] - 0.08697355964132344) < 1e-12);
    assert.ok(Math.abs(defaults.primaryColor[2] - 0.2122208331110881) < 1e-12);

    const header = lowerer.lowerDefaultsHeader();
    assert.match(header, /struct EnvironmentDefaults \{/);
    assert.match(header, /bool enable_noise = true;/);
    assert.match(header, /double ground_size = 15\.0;/);
    assert.match(header, /double skybox_size = 20\.0;/);
    assert.match(header, /void apply_environment_defaults\(/);

    const envAdapter = lowerer.lowerLoaderAdapter({
        loadEnvironment: true,
        ddsBackground: true,
    }).source;
    assert.match(
        envAdapter,
        /#include <bblite\/upstream\/environment_defaults\.hpp>/,
    );
    assert.match(envAdapter, /apply_environment_defaults\(/);

    const hdrAdapter = lowerer.lowerHdrLoaderAdapter().source;
    assert.match(
        hdrAdapter,
        /#include <bblite\/upstream\/environment_defaults\.hpp>/,
    );
    assert.match(hdrAdapter, /apply_environment_defaults\(/);
});

test("FT-7: doctored pinned environment defaults flow into environment_defaults.hpp and refuse divergence", () => {
    // 1. enableNoise across all 3 modules
    const noNoiseHeader = new EnvironmentLowerer(
        replaceAllContext([
            [
                "src/material/pbr/background-ground.ts",
                "enableNoise = true",
                "enableNoise = false",
            ],
            [
                "src/material/pbr/background-dds-skybox.ts",
                "enableNoise = true",
                "enableNoise = false",
            ],
            [
                "src/material/pbr/background-dds-environment.ts",
                "const enableNoise = options.enableNoise ?? true;",
                "const enableNoise = options.enableNoise ?? false;",
            ],
        ]),
    ).lowerDefaultsHeader();
    assert.match(noNoiseHeader, /bool enable_noise = false;/);

    assert.throws(
        () =>
            new EnvironmentLowerer(
                doctoredContext(
                    "src/material/pbr/background-ground.ts",
                    "enableNoise = true",
                    "enableNoise = false",
                ),
            ).extractDefaults(),
        /diverged/i,
    );

    // 2. groundSize and skyboxSize in scene-size.ts
    const resizedHeader = new EnvironmentLowerer(
        replaceAllContext([
            [
                "src/material/pbr/scene-size.ts",
                "groundSize: 15",
                "groundSize: 24",
            ],
        ]),
    );
    assert.throws(() => resizedHeader.extractDefaults(), /diverged/i);

    const syncedSizes = new EnvironmentLowerer(
        new LoweringContext(
            new (class extends UpstreamSourceStore {
                public override getSource(modulePath: string): string {
                    const source = super.getSource(modulePath);
                    if (modulePath !== "src/material/pbr/scene-size.ts") {
                        return source;
                    }
                    return source
                        .replaceAll("groundSize: 15", "groundSize: 24")
                        .replaceAll(
                            "let groundSize = 15;",
                            "let groundSize = 24;",
                        )
                        .replaceAll(
                            "userSkyboxSize ?? 20",
                            "userSkyboxSize ?? 32",
                        );
                }
                public override getSourceFile(
                    modulePath: string,
                ): ts.SourceFile {
                    if (modulePath !== "src/material/pbr/scene-size.ts") {
                        return super.getSourceFile(modulePath);
                    }
                    return ts.createSourceFile(
                        modulePath,
                        this.getSource(modulePath),
                        ts.ScriptTarget.Latest,
                        true,
                        ts.ScriptKind.TS,
                    );
                }
            })(),
        ),
    ).lowerDefaultsHeader();
    assert.match(syncedSizes, /double ground_size = 24\.0;/);
    assert.match(syncedSizes, /double skybox_size = 32\.0;/);

    // 3. primaryColor across load-env.ts, load-hdr.ts, and background-dds-environment.ts
    const oldRgb =
        "[0.08697355964132344, 0.08697355964132344, 0.2122208331110881]";
    const newRgb = "[0.25, 0.5, 0.75]";
    const recolored = new EnvironmentLowerer(
        replaceAllContext([
            ["src/loader-env/load-env.ts", oldRgb, newRgb],
            ["src/loader-hdr/load-hdr.ts", oldRgb, newRgb],
            ["src/material/pbr/background-dds-environment.ts", oldRgb, newRgb],
        ]),
    ).lowerDefaultsHeader();
    assert.match(recolored, /0\.25f,\s*0\.5f,\s*0\.75f/);

    assert.throws(
        () =>
            new EnvironmentLowerer(
                doctoredContext("src/loader-env/load-env.ts", oldRgb, newRgb),
            ).extractDefaults(),
        /diverged/i,
    );
});

test("FT-7: runtime.hpp EnvironmentState carries no hardcoded Babylon Lite background defaults", () => {
    const runtime = readFileSync(
        resolve("native/include/bblite/runtime.hpp"),
        "utf8",
    );
    const start = runtime.indexOf("struct EnvironmentState {");
    assert.ok(start >= 0, "expected struct EnvironmentState in runtime.hpp");
    const end = runtime.indexOf("\n};", start);
    assert.ok(end > start, "expected terminated struct EnvironmentState");
    const block = runtime.slice(start, end);
    assert.match(block, /bool enable_noise = false;/);
    assert.match(block, /double ground_size = 0\.0;/);
    assert.match(block, /double skybox_size = 0\.0;/);
    assert.match(block, /Color3 primary_color\{\};/);
    assert.doesNotMatch(block, /15\.0/);
    assert.doesNotMatch(block, /20\.0/);
    assert.doesNotMatch(block, /0\.08697/);
});

// ---------------------------------------------------------------------------
// TR-1: Shared JS-to-C++ spelling and constant-eval/control-flow helpers
// ---------------------------------------------------------------------------

test("TR-1: js-cpp-spelling emits canonical bbl::js:: calls", () => {
    assert.equal(jsSameValue("a", "b"), "bbl::js::same_value(a, b)");
    assert.equal(jsStringLength("s"), "bbl::js::string_length(s)");
    assert.equal(jsNumberToString("x"), "bbl::js::number_to_string(x)");
    assert.equal(jsNumberAt("a", "i"), "bbl::js::number_at(a, i)");
    assert.equal(
        jsTypedArraySet("a", "b", "2"),
        "bbl::js::typed_array_set(a, b, 2)",
    );
    assert.equal(
        jsArrayFromIterable("double", "xs"),
        "bbl::js::array_from_iterable<double>(xs)",
    );
    assert.equal(
        jsArrayFromIterable("double", "xs", "fn"),
        "bbl::js::array_from_iterable<double>(xs, fn)",
    );
    assert.equal(jsArrayJoin("xs", "sep"), "bbl::js::array_join(xs, sep)");
    assert.equal(
        jsStringPositionSearch("string_index_of", "s", "sub"),
        "bbl::js::string_index_of(s, sub)",
    );
    assert.equal(
        jsStringPositionSearch("string_last_index_of", "s", "sub", "3"),
        "bbl::js::string_last_index_of(s, sub, 3)",
    );
    assert.equal(jsNumberTruthy("n"), "bbl::js::number_truthy(n)");
    assert.equal(jsStringArraySort("xs"), "bbl::js::string_array_sort(xs)");
    assert.equal(jsToUint8("v"), "bbl::js::to_uint8(v)");
    assert.equal(jsPresentPointee("p"), "bbl::js::present_pointee(p)");
    assert.equal(
        jsNamedError('"TypeError"', '"bad"'),
        'bbl::js::NamedError("TypeError", "bad")',
    );
    assert.equal(jsConcat(["a", "b"]), "bbl::js::concat(a, b)");
    assert.equal(jsNumberPart("n"), "bbl::js::NumberPart(n)");
    assert.equal(jsBufferViewIndex("i"), "bbl::js::buffer_view_index(i)");
    assert.equal(jsMakeGcShared("Foo"), "bbl::js::make_gc_shared<Foo>()");
    assert.equal(
        jsRegExp('"a"', true, false),
        'bbl::js::RegExp("a", true, false)',
    );
});

test("TR-1: pinned-constant-eval classifies operators, folds constants, and checks control flow", () => {
    assert.deepEqual(
        classifyEqualityOperator(ts.SyntaxKind.EqualsEqualsEqualsToken),
        { equal: true, loose: false },
    );
    assert.deepEqual(
        classifyEqualityOperator(ts.SyntaxKind.ExclamationEqualsToken),
        { equal: false, loose: true },
    );
    assert.equal(classifyEqualityOperator(ts.SyntaxKind.PlusToken), undefined);

    const unwrap = (expression: ts.Expression): ts.Expression =>
        ts.isParenthesizedExpression(expression)
            ? unwrap(expression.expression)
            : expression;

    const parseExpr = (code: string): ts.Expression => {
        const sf = ts.createSourceFile(
            "expr.ts",
            `(${code});`,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const stmt = sf.statements[0]!;
        assert.ok(ts.isExpressionStatement(stmt));
        return (stmt.expression as ts.ParenthesizedExpression).expression;
    };

    const typeofCmp = matchTypeofComparison(
        parseExpr('typeof x !== "number"') as ts.BinaryExpression,
        unwrap,
    );
    assert.ok(typeofCmp);
    assert.ok(ts.isStringLiteral(typeofCmp.expected));
    assert.equal(typeofCmp.expected.text, "number");
    assert.deepEqual(typeofCmp.equality, { equal: false, loose: false });
    assert.equal(jsTypeofValue(42), "number");
    assert.equal(jsTypeofValue(null), "object");
    assert.equal(jsTypeofValue(undefined), "undefined");

    assert.equal(isPrimitiveLiteral(parseExpr("42")), true);
    assert.equal(isPrimitiveLiteral(parseExpr("foo")), false);

    assert.equal(foldConstantBinary(ts.SyntaxKind.PlusToken, 2, 3), 5);
    assert.equal(foldConstantBinary(ts.SyntaxKind.PlusToken, "a", 1), "a1");
    assert.equal(foldConstantBinary(ts.SyntaxKind.LessThanToken, 1, 2), true);
    assert.equal(
        foldStaticNumber(parseExpr("-(2 + 3) * 4"), unwrap, () => undefined),
        -20,
    );

    const parseBlock = (code: string): ts.Block => {
        const sf = ts.createSourceFile(
            "block.ts",
            code,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const stmt = sf.statements[0]!;
        assert.ok(ts.isBlock(stmt));
        return stmt;
    };
    // Break inside a nested loop is allowed in a finally block; bare return is disallowed.
    assert.equal(
        findDisallowedFinallyExit(parseBlock("{ while (x) { break; } }")),
        undefined,
    );
    assert.ok(findDisallowedFinallyExit(parseBlock("{ if (x) return 1; }")));

    const switchSf = ts.createSourceFile(
        "sw.ts",
        "switch (x) { case 1: { a(); break; } }",
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    const clause = (switchSf.statements[0] as ts.SwitchStatement).caseBlock
        .clauses[0]!;
    const flat = flattenSwitchClause(clause);
    assert.equal(flat.length, 2);
    const stripped = stripTrailingBreak(flat);
    assert.equal(stripped.length, 1);
});

// ---------------------------------------------------------------------------
// FT-9b: FlowGraphLowerer pointer guards & dispatch payload flow from AST
// ---------------------------------------------------------------------------

test("FT-9b: FlowGraphLowerer lowers pointer button, tap threshold, and controllerIndex from pinned AST", () => {
    const pointerModule = "src/flow-graph/scene-flow-graph-pointer.ts";
    const lowerEmpty = (context: LoweringContext) =>
        new FlowGraphLowerer(context, []).lower();

    const baseline = lowerEmpty(new LoweringContext());
    assert.match(baseline.header, /double controller_index = 0\.0;/);
    assert.match(baseline.source, /event\.button == 0\.0/);
    assert.match(
        baseline.source,
        /bbl::js::hypot_js\(\{\(event\.client_x - start->x\), \(event\.client_y - start->y\)\}\) > 5\.0/,
    );

    const doctoredButton = lowerEmpty(
        doctoredContext(
            pointerModule,
            "if (pointer.button === 0) {",
            "if (pointer.button === 2) {",
        ),
    );
    assert.match(doctoredButton.source, /event\.button == 2\.0/);

    const doctoredTap = lowerEmpty(
        doctoredContext(pointerModule, ") > 5)", ") > 12)"),
    );
    assert.match(doctoredTap.source, /> 12\.0/);

    const doctoredController = lowerEmpty(
        doctoredContext(
            pointerModule,
            "controllerIndex: 0,",
            "controllerIndex: 3,",
        ),
    );
    assert.match(doctoredController.header, /double controller_index = 3\.0;/);
    assert.match(
        doctoredController.source,
        /FlowGraphPointerEvent\{static_cast<double>\(owner->node\), 3\.0\}/,
    );
});
