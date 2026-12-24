import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedErrorCodeOf } from "../src/lowering/pinned-error.js";
import { pinnedError } from "./pinned-errors.js";

test("SSAO and TAA native error codes match pinned @babylonjs/lite codes", () => {
    const ssaoTaskHeader = readFileSync(
        "native/include/bblite/ssao_task.hpp",
        "utf8",
    );
    const temporalSharedHeader = readFileSync(
        "native/src/pal_temporal_shared.hpp",
        "utf8",
    );

    const expectedTaskCodes = [
        pinnedError("SSAO and TAA must use the same scene and engine."),
        pinnedError("Link SSAO to TAA once, before registering the scene."),
        pinnedError("Linked SSAO and TAA do not support floating origin."),
        pinnedError(
            "Link SSAO to TAA after adding geometry, SSAO, color, and TAA in that order.",
        ),
        pinnedError(
            "Linked SSAO must use depth and any velocity from its geometry pass.",
        ),
        pinnedError("Enable PBR SSAO before linking its TAA pass."),
    ];
    for (const code of expectedTaskCodes) {
        assert.ok(
            ssaoTaskHeader.includes(`throw std::runtime_error("${code}");`),
            `expected native/include/bblite/ssao_task.hpp to throw ${code}`,
        );
    }

    const expectedTaaGeometryCode = pinnedError(
        "Geometry passes cannot share a view with multiple active TAA tasks.",
    );
    assert.ok(
        temporalSharedHeader.includes(
            `throw std::runtime_error("${expectedTaaGeometryCode}");`,
        ),
        `expected native/src/pal_temporal_shared.hpp to throw ${expectedTaaGeometryCode}`,
    );

    // Verify ssao-lowerer's dynamic lookup resolves to the pinned code.
    const context = new LoweringContext();
    const enabler = context.functionDeclaration(
        "src/post-process/ssao/ssao-taa.ts",
        "enableSsaoTaa",
    ).declaration;
    assert.equal(
        `#${pinnedErrorCodeOf(
            context,
            "Linked SSAO requires a geometry pass rendered first with the same TAA camera and projection.",
            enabler,
        )}`,
        pinnedError(
            "Linked SSAO requires a geometry pass rendered first with the same TAA camera and projection.",
        ),
    );
});
