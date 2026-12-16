import assert from "node:assert/strict";
import test from "node:test";
import {
    composeDetailedThinInstancePickingShader,
    composePickDiscardShaders,
    composeVatPickingShaders,
    pickDiscardHeader,
    vatPickingHeader,
} from "../src/pinned-picking-shaders.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";

interface Projection {
    key: string;
    shader: object;
}

test("VAT picking composes each reached pin projection arm through the advanced builder", async () => {
    const pin = await importPinnedModule<{
        getVatPickingProjection(
            this: void,
            engine: unknown,
            mesh: unknown,
        ): Projection | null;
    }>("picking/vat-picking-pipeline.js");
    const advanced = await importPinnedModule<{
        pickingShaderVariantSource(
            this: void,
            thin: boolean,
            options: { _vertexProjection: object },
        ): string;
    }>("picking/picking-advanced-shader.js");
    const variants = await composeVatPickingShaders({
        regular: true,
        thinTexture: true,
        thinStorage: true,
    });
    assert.deepEqual(
        variants.map(({ thin, instanceStorage }) => [thin, instanceStorage]),
        [
            [false, false],
            [true, false],
            [true, true],
        ],
    );
    for (const variant of variants) {
        const layouts: Array<{ entries: unknown[] }> = [];
        const engine = {
            _device: {
                createBindGroupLayout: (layout: { entries: unknown[] }) => {
                    layouts.push(layout);
                    return layout;
                },
            },
        };
        const vat = {
            joints1Buffer: null,
            weights1Buffer: null,
            _instanceStorage: variant.instanceStorage ? {} : undefined,
            instanceTexture:
                variant.thin && !variant.instanceStorage ? {} : null,
        };
        const projection = pin.getVatPickingProjection(engine, {
            vat,
            thinInstances: variant.thin ? {} : null,
        })!;
        assert.equal(
            variant.module,
            advanced.pickingShaderVariantSource(variant.thin, {
                _vertexProjection: projection.shader,
            }),
        );
        // Regular group 3: bake and settings; thin adds the clip params.
        assert.deepEqual(
            layouts.map((layout) => layout.entries.length),
            [2, 3],
        );
        assert.equal(variant.module.includes("vatSampler"), true);
        assert.equal(
            variant.module.includes("vatInstanceStorage"),
            variant.instanceStorage,
        );
        assert.equal(
            variant.module.includes("vatInstanceTex"),
            variant.thin && !variant.instanceStorage,
        );
        // A thin candidate with neither clip source takes no projection.
        assert.equal(
            pin.getVatPickingProjection(engine, {
                vat: {
                    ...vat,
                    _instanceStorage: undefined,
                    instanceTexture: null,
                },
                thinInstances: {},
            }),
            null,
        );
    }
    assert.match(
        vatPickingHeader(variants),
        /PickVatVariant, 3>[\s\S]*\{true, true, "picking-vat-2.vert", "picking-vat-2.frag", nullptr, nullptr\}/,
    );
    const detailedVariants = await composeVatPickingShaders({
        regular: true,
        thinTexture: true,
        thinStorage: true,
        detailed: true,
    });
    assert.match(
        vatPickingHeader(detailedVariants),
        /PickVatVariant, 3>[\s\S]*\{true, true, "picking-vat-2.vert", "picking-vat-2.frag", "picking-vat-detailed-2.vert", "picking-vat-detailed-2.frag"\}/,
    );
    for (const variant of detailedVariants) {
        assert.ok(
            variant.detailedModule,
            "detailed VAT variant emits a detailed module",
        );
        assert.equal(
            variant.detailedModule.includes("@builtin(primitive_index)"),
            true,
        );
        assert.equal(
            variant.detailedModule.includes("@location(2) detail"),
            true,
        );
    }
    const detailedThin = await composeDetailedThinInstancePickingShader();
    assert.equal(detailedThin.includes("@builtin(primitive_index)"), true);
    assert.equal(detailedThin.includes("tiMesh"), true);
    assert.deepEqual(
        await composeVatPickingShaders({
            regular: false,
            thinTexture: false,
            thinStorage: false,
        }),
        [],
    );
});

test("live rules compose with the exact VAT pose, attribute and detail mode", async () => {
    const vat = await composeVatPickingShaders({
        regular: true,
        thinTexture: true,
        thinStorage: true,
        detailed: true,
    });
    const simple = {
        key: "coverage",
        wgsl: "fn shouldDiscardPick(input: PickDiscardInput) -> bool { return mask[0] == input.pickId; }",
        storage: [{ name: "mask", type: "array<u32>", vertex: false }],
    };
    const adjusted = {
        key: "offset",
        wgsl: "fn shouldDiscardPick(input: PickDiscardInput) -> bool { return mask[0] == input.pickId && input.vertexData.x > 0.0; }",
        vertexData: "uv",
        worldAdjustWgsl:
            "fn adjustPickWorld(input: PickWorldInput) -> vec3f { return input.worldPos + offsets[0].xyz; }",
        storage: [
            ...simple.storage,
            { name: "offsets", type: "array<vec4f>", vertex: true },
        ],
    };
    const options = { thin: true, detailed: true, vat };
    assert.deepEqual(await composePickDiscardShaders([], options), []);
    const rules = await composePickDiscardShaders([simple, adjusted], options);
    const advanced = await importPinnedModule<{
        pickingShaderVariantSource(thin: boolean, options: object): string;
    }>("picking/picking-advanced-shader.js");
    const header = pickDiscardHeader(rules);
    const stems = new Set<string>();
    for (const { rule, pipelines } of rules) {
        const payload = rule.vertexData !== undefined;
        for (const arm of pipelines) {
            assert.ok(!stems.has(arm.stem));
            stems.add(arm.stem);
            assert.ok(header.includes(JSON.stringify(arm.stem)));
            assert.equal(arm.advanced, payload || arm.thin || arm.vat >= 0);
            assert.equal(arm.wgsl.includes("vatSampler"), arm.vat >= 0);
        }
        for (const [index, projection] of vat.entries()) {
            const arms = pipelines.filter((arm) => arm.vat === index);
            assert.equal(arms.length, payload && !projection.thin ? 4 : 2);
            for (const arm of arms) {
                assert.equal(arm.thin, projection.thin);
                if (arm.thin) assert.equal(arm.vertexData, false);
                assert.equal(
                    arm.wgsl,
                    advanced.pickingShaderVariantSource(projection.thin, {
                        discardWgsl: rule.wgsl,
                        worldAdjustWgsl: rule.worldAdjustWgsl,
                        storage: rule.storage,
                        vertexDataComponents: arm.vertexData ? 2 : 0,
                        exposeVertexData: payload,
                        detailed: arm.detailed,
                        _vertexProjection: projection.projection,
                    }),
                );
            }
        }
    }
    assert.match(header, /"fv", 2/);
    const affine = await composePickDiscardShaders([simple], {
        thin: false,
        detailed: false,
    });
    assert.deepEqual(
        affine.flatMap(({ pipelines }) => pipelines.map(({ stem }) => stem)),
        ["picking-discard-0"],
    );
});
