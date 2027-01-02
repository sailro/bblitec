import assert from "node:assert/strict";
import { test } from "node:test";
import {
    blendStateCpp,
    blendStateOf,
    type BlendComponentLiterals,
} from "../src/compiler/blend-state.js";

const stateOf = (
    color: BlendComponentLiterals,
    alpha: BlendComponentLiterals = {},
) =>
    blendStateOf(
        (side) => (side === "color" ? color : alpha),
        (message) => {
            throw new Error(message);
        },
    );

test("a blend component's operation and factors default as WebGPU's do", () => {
    assert.deepEqual(stateOf({}), {
        color: { operation: "add", srcFactor: "one", dstFactor: "zero" },
        alpha: { operation: "add", srcFactor: "one", dstFactor: "zero" },
    });
});

test("a blend state keeps each component's operation", () => {
    assert.equal(
        blendStateCpp(
            stateOf(
                {
                    operation: "reverse-subtract",
                    srcFactor: "src-alpha",
                    dstFactor: "one",
                },
                { operation: "max", srcFactor: "one", dstFactor: "one" },
            ),
        ),
        "BlendFactors{BlendFactor::src_alpha, BlendFactor::one, BlendFactor::one, BlendFactor::one, BlendOperation::reverse_subtract, BlendOperation::max}",
    );
});

test("a blend WebGPU refuses, or this runtime cannot name, refuses", () => {
    assert.throws(
        () => stateOf({ operation: "max", srcFactor: "src-alpha" }),
        /The blend operation 'max' takes the factors 'one'\./,
    );
    assert.throws(
        () => stateOf({ operation: "multiply" }),
        /'multiply' is no GPUBlendOperation\./,
    );
    assert.throws(
        () => stateOf({ srcFactor: "one-minus-src" }),
        /Pinned blend uses factor 'one-minus-src'/,
    );
});
