import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedErrorCodeOf } from "../src/lowering/pinned-error.js";
import { VatLowerer } from "../src/lowering/vat-lowerer.js";
import { lowerPreparedVatValidation } from "../src/lowering/vat-prepared.js";
import { doctoredContext } from "./doctored-store.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const modulePath = "src/vat/vat-baker.ts";

test("prepared VAT checks follow changes in the pinned validation bodies", () => {
    const ordinary = lowerPreparedVatValidation(new LoweringContext());
    for (const [before, after, expected] of [
        ["value < 1", "value < 2", /value < 2\.0/],
        [
            "boneCount * frameCount * 16",
            "boneCount * frameCount * 8",
            /\* 8\.0/,
        ],
        ["clip.fps <= 0", "clip.fps < 0", /row\.fps < 0\.0/],
        [
            "values.length !== frameCount * valuesPerFrame",
            "values.length !== frameCount * valuesPerFrame + 1",
            /\+ 1\.0/,
        ],
    ] as const) {
        const changed = lowerPreparedVatValidation(
            doctoredContext(modulePath, before, after),
        );
        assert.notEqual(changed, ordinary);
        assert.match(changed, expected);
    }
});

test("VAT clip counting executes the pinned body, including changed arithmetic and defaults", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) return t.skip("Native fixture compiler unavailable.");
    const contexts = [
        new LoweringContext(),
        doctoredContext(
            modulePath,
            "Math.round(group.duration * fps)",
            "Math.floor(group.duration * fps)",
        ),
        doctoredContext(
            modulePath,
            "group.frameRate || DEFAULT_FRAME_RATE",
            "group.frameRate ?? DEFAULT_FRAME_RATE",
        ),
    ];
    for (const [index, context] of contexts.entries()) {
        const file = context.sourceFile(modulePath);
        const constant = context.findNodes(
            file,
            (node): node is ts.VariableDeclaration =>
                ts.isVariableDeclaration(node) &&
                ts.isIdentifier(node.name) &&
                node.name.text === "DEFAULT_FRAME_RATE",
        )[0]!;
        const rate = context.numericValue(constant.initializer!, file);
        const declaration = context.functionDeclaration(
            modulePath,
            "clipFrameCount",
        ).declaration;
        const javascript = ts.transpileModule(declaration.getText(file), {
            compilerOptions: { target: ts.ScriptTarget.ES2022 },
        }).outputText;
        const groups = [0, 0.125, 1, 1.013, 2.5].flatMap((duration) =>
            [0, 24, 60].map((frameRate) => ({ duration, frameRate })),
        );
        const expected = groups.map((group): number => {
            const value: unknown = runInNewContext(
                `${javascript}\nclipFrameCount(group);`,
                { group, DEFAULT_FRAME_RATE: rate },
            );
            assert.equal(typeof value, "number");
            return value as number;
        });
        const emitted = new VatLowerer(context).lower({
            instances: false,
            baked: true,
        }).source;
        assert.match(emitted, /clipFrameCount/);
        const output = runGeneratedProgram(
            tools,
            `vat-clip-lowering-${index}`,
            `#include <bblite/js_data.hpp>
#include <bblite/pinned_records.hpp>
#include <cstdio>
namespace bbl {
struct GroupRow { double duration, frame_rate; };
struct VatGroupView {
    GroupRow row;
    [[nodiscard]] const GroupRow& record() const { return row; }
};
${cppFunction(emitted, "inline double clip_frame_count(bbl::VatGroupView group) {")}
}
int main() {
${groups.map(({ duration, frameRate }) => `    std::printf("%.17g\\n", bbl::clip_frame_count({{${context.doubleLiteral(duration)}, ${context.doubleLiteral(frameRate)}}}));`).join("\n")}
}
`,
        );
        assert.deepEqual(output.trim().split(/\s+/).map(Number), expected);
    }
});

test("VAT handle play/update and standalone helpers lower directly from pinned AST", () => {
    const lowerVat = (context: LoweringContext): string =>
        new VatLowerer(context).lower({
            instances: true,
            baked: true,
            time: true,
            instanceStorage: true,
        }).source;
    const baselineContext = new LoweringContext();
    const baseline = lowerVat(baselineContext);
    const missingVatCode = pinnedErrorCodeOf(
        baselineContext,
        "setVatTime: mesh has no VAT data.",
    );
    const alteredVatCode = missingVatCode + 1;
    for (const [before, after, expected] of [
        [
            "ubo[1] = c.fromRow + c.frameCount - 1;",
            "ubo[1] = c.fromRow + c.frameCount - 2;",
            /- 2\.0/,
        ],
        [
            "ubo[2] = opts?.offset ?? 0;",
            "ubo[2] = opts?.offset ?? 1.5;",
            /1\.5/,
        ],
        ["time += dt;", "time += dt * 2;", /\* 2\.0/],
        [
            "engine._device.queue.writeBuffer(vat.settingsBuffer, 16, time);",
            "engine._device.queue.writeBuffer(vat.settingsBuffer, 20, time);",
            /20\.0/,
        ],
        [
            `if (!vat) {\n        ThrowLiteError(${missingVatCode});\n    }`,
            `if (!vat) {\n        ThrowLiteError(${alteredVatCode});\n    }`,
            new RegExp(`set_vat_time[\\s\\S]*${alteredVatCode}`),
        ],
        [
            "if (buffer && (buffer._destroyed || buffer._engine !== engine || !engine._storageBuffers?.has(buffer))) {",
            "if (buffer && (buffer._destroyed || !engine._storageBuffers?.has(buffer))) {",
            /set_vat_instance_storage/,
        ],
    ] as const) {
        const changed = lowerVat(doctoredContext(modulePath, before, after));
        assert.notEqual(changed, baseline);
        assert.match(changed, expected);
    }
});
