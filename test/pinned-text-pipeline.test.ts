import assert from "node:assert/strict";
import test from "node:test";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { composeTextPipeline } from "../src/pinned-text-pipeline.js";
import {
    composeDefaultTextPipelines,
    composeStandaloneTextPipelines,
    mergeTextPipelines,
    textPipelineHeader,
} from "../src/pinned-text-pipeline-cpp.js";

test("text pipeline composition retains pin shaders, packed instance layout and target-dependent A2C", async () => {
    const { composeSlugShader } = await importPinnedModule<{
        composeSlugShader(
            this: void,
            fragment: null,
        ): { _vert: string; _frag: string };
    }>("text/shaders/slug-shader.js");
    const shaders = composeSlugShader(null);
    for (const sampleCount of [1, 4]) {
        for (const depthWrite of [false, true]) {
            for (const alphaToCoverage of [false, true]) {
                const actual = await composeTextPipeline({
                    format: "bgra8unorm",
                    sampleCount,
                    depthStencilFormat: "depth24plus-stencil8",
                    depthWrite,
                    alphaToCoverage,
                });
                const effective =
                    sampleCount > 1 && depthWrite && alphaToCoverage;
                const descriptor = actual.descriptor;
                assert.equal(descriptor.vertex.module.code, shaders._vert);
                assert.equal(descriptor.fragment.module.code, shaders._frag);
                assert.equal(descriptor.vertex.entryPoint, "main");
                assert.equal(descriptor.fragment.entryPoint, "main");
                assert.deepEqual(actual.vertexConstants, []);
                assert.deepEqual(
                    actual.fragmentConstants,
                    effective ? [{ id: 0, value: 1 }] : [],
                );
                assert.deepEqual(
                    actual.quadCorners,
                    [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1],
                );
                assert.deepEqual(descriptor.vertex.buffers, [
                    {
                        arrayStride: 8,
                        stepMode: "vertex",
                        attributes: [
                            {
                                shaderLocation: 0,
                                offset: 0,
                                format: "float32x2",
                            },
                        ],
                    },
                    {
                        arrayStride: 12,
                        stepMode: "instance",
                        attributes: [
                            {
                                shaderLocation: 1,
                                offset: 0,
                                format: "float32x2",
                            },
                            { shaderLocation: 2, offset: 8, format: "uint32" },
                        ],
                    },
                ]);
                assert.deepEqual(
                    descriptor.layout.bindGroupLayouts[0]!.entries,
                    [
                        {
                            binding: 0,
                            visibility: 3,
                            buffer: { type: "uniform" },
                        },
                        {
                            binding: 1,
                            visibility: 2,
                            texture: { sampleType: "unfilterable-float" },
                        },
                        {
                            binding: 2,
                            visibility: 2,
                            texture: { sampleType: "uint" },
                        },
                        {
                            binding: 3,
                            visibility: 1,
                            buffer: { type: "read-only-storage" },
                        },
                        {
                            binding: 4,
                            visibility: 1,
                            buffer: { type: "read-only-storage" },
                        },
                    ],
                );
                assert.deepEqual(descriptor.primitive, {
                    topology: "triangle-list",
                    cullMode: "none",
                    frontFace: "ccw",
                });
                assert.deepEqual(descriptor.depthStencil, {
                    format: "depth24plus-stencil8",
                    depthCompare: "greater-equal",
                    depthWriteEnabled: depthWrite,
                });
                assert.equal(descriptor.multisample.count, sampleCount);
                assert.equal(
                    descriptor.multisample.alphaToCoverageEnabled ?? false,
                    effective,
                );
                const target = descriptor.fragment.targets[0]!;
                assert.equal(target.format, "bgra8unorm");
                assert.deepEqual(
                    target.blend,
                    effective
                        ? undefined
                        : {
                              color: {
                                  srcFactor: "one",
                                  dstFactor: "one-minus-src-alpha",
                                  operation: "add",
                              },
                              alpha: {
                                  srcFactor: "one",
                                  dstFactor: "one-minus-src-alpha",
                                  operation: "add",
                              },
                          },
                );
            }
        }
    }
    const noDepth = await composeTextPipeline({
        format: "rgba16float",
        sampleCount: 1,
        depthWrite: false,
        alphaToCoverage: true,
    });
    assert.equal(noDepth.descriptor.depthStencil, undefined);
    assert.equal(noDepth.descriptor.fragment.targets[0]!.format, "rgba16float");
});

test("standalone text weights compose the pinned incremental shader and preserve the base descriptor", async () => {
    const plain = await composeStandaloneTextPipelines(false),
        weighted = await composeStandaloneTextPipelines(true);
    assert.equal(plain.length, 1);
    assert.equal(weighted.length, 2);
    assert.deepEqual(weighted[0], plain[0]);
    const { WEIGHT_SHADER_FRAGMENT } = await importPinnedModule<{
        WEIGHT_SHADER_FRAGMENT: unknown;
    }>("text/shaders/weight-shader-fragment.js");
    const { composeSlugShader } = await importPinnedModule<{
        composeSlugShader(
            this: void,
            fragment: unknown,
        ): { _vert: string; _frag: string };
    }>("text/shaders/slug-shader.js");
    const expected = composeSlugShader(WEIGHT_SHADER_FRAGMENT),
        actual = weighted[1]!;
    assert.equal(actual.descriptor.vertex.module.code, expected._vert);
    assert.equal(actual.descriptor.fragment.module.code, expected._frag);
    assert.equal(actual.weighted, true);
    assert.equal(actual.descriptor.depthStencil, undefined);
    assert.equal(actual.descriptor.multisample.count, 1);
    assert.deepEqual(actual.descriptor.layout, plain[0]!.descriptor.layout);
    assert.match(textPipelineHeader(weighted), /1u, false, false, false, true/);
    assert.deepEqual(
        await composeStandaloneTextPipelines(false),
        plain,
        "opt-in composition restores the previous resolver",
    );
});

test("default text pipelines thread text:weight and merge cleanly with standalone pipelines", async () => {
    const unweighted = await composeDefaultTextPipelines(false);
    const weighted = await composeDefaultTextPipelines(true);
    const standalone = await composeStandaloneTextPipelines(true);
    // Five states with depth, and three without: one sample, four, four to coverage.
    assert.equal(unweighted.length, 8);
    assert.equal(weighted.length, 16);
    assert.deepEqual(weighted.slice(0, 8), unweighted);
    assert.equal(weighted.filter((entry) => entry.weighted === true).length, 8);
    assert.match(textPipelineHeader(weighted), /4u, true, true, true, true/);

    const merged = mergeTextPipelines(weighted, standalone, standalone);
    assert.equal(merged.length, 16);
    // Every (sampleCount, hasDepth, depthWrite, alphaToCoverage, weighted) key is unique.
    const keys = new Set(
        merged.map((entry) =>
            JSON.stringify([
                entry.descriptor.multisample.count,
                entry.descriptor.depthStencil !== undefined,
                entry.descriptor.depthStencil?.depthWriteEnabled ?? false,
                entry.descriptor.multisample.alphaToCoverageEnabled ?? false,
                entry.weighted ?? false,
            ]),
        ),
    );
    assert.equal(keys.size, 16);
    assert.ok(
        merged.some(
            (entry) =>
                entry.descriptor.depthStencil !== undefined &&
                entry.weighted === true,
        ),
    );
    assert.ok(
        merged.some(
            (entry) =>
                entry.descriptor.depthStencil === undefined &&
                entry.weighted === true,
        ),
    );
});
