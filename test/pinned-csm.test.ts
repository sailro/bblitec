import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import { doctoredContext } from "./doctored-store.js";
import { lowerShadowCasterBounds } from "../src/lowering/directional-shadow-bounds.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { LightLowerer } from "../src/lowering/light-lowerer.js";
import { csmStaticCacheHeader } from "../src/lowering/csm-static-cache.js";
import {
    lowerCascadesLeavingCoverage,
    pinnedCsmFunctions,
} from "../src/lowering/pinned-csm.js";
import {
    csmShadowHeader,
    pinnedShadowHeader,
} from "../src/lowering/shadow-lowerer.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import {
    importPinnedModule,
    importPinnedModuleWithExports,
} from "../src/pinned-shader-composer.js";
import { FactoryLowerer } from "../src/lowering/factory/material-factories.js";
import { lowerShaderTextureNameBinding } from "../src/lowering/shader-texture-bindings.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    runNativeFixtureCompiler,
    cppRecord,
} from "./native-fixture.js";
import { nativeUnitSource } from "./unit-native-sources.js";

const csmModule = "src/shadow/csm-shadow-task-hooks.ts";
const context = new LoweringContext();

class ChangedCsmContext extends LoweringContext {
    private changed: ts.SourceFile | undefined;

    public constructor(private readonly change: (source: string) => string) {
        super(context.store);
    }

    public override sourceFile(modulePath: string): ts.SourceFile {
        const source = super.sourceFile(modulePath);
        if (modulePath !== csmModule) return source;
        this.changed ??= ts.createSourceFile(
            modulePath,
            this.change(source.text),
            ts.ScriptTarget.Latest,
            true,
        );
        return this.changed;
    }
}

test("CSM emits the pinned fitting, coordinate, caster and receiver bodies", () => {
    const header = csmShadowHeader(context);
    for (const symbol of [
        "_computeCsmCascades",
        "transformCoordInto",
        "_castersWorldAabbInto",
        "_writeCsmUbo",
        "_biasViewProjection",
    ])
        assert.ok(header.includes(`${csmModule}#${symbol}`), symbol);
    assert.match(
        header,
        /csm_compute_cascades\(\s*aspect, camera, light, cfg, casters, scratch,/,
    );
    assert.match(
        header,
        /csm_write_ubo\(packed, columns, csm_config\(generator\)\)/,
    );
    assert.doesNotMatch(
        header,
        /const auto transform_point|caster_min_x|previous_split/,
    );
});

test("CSM lowers changed arithmetic and renamed aliases instead of asserting a transcript", () => {
    const original = pinnedCsmFunctions(context);
    const changed = pinnedCsmFunctions(
        new ChangedCsmContext((source) =>
            source
                .replace(
                    "const d = cfg._lambda * (log - uniform) + uniform;",
                    "const d = cfg._lambda * (log - uniform) + uniform + 0.125;",
                )
                .replace(/\bcorners\b/g, "frustumPoints")
                .replace(/\bnearCorner\b/g, "startPoint")
                .replace(/\bfarCorner\b/g, "endPoint"),
        ),
    );
    assert.notEqual(changed, original);
    assert.match(changed, /const double d = .*0\.125/);
    const geometry = lowerShadowCasterBounds(
        doctoredContext(
            "src/shadow/thin-instance-shadow-bounds.ts",
            "if (linearSize < 1e-9)",
            "if (linearSize < 1e-6)",
        ),
    );
    assert.notEqual(geometry, lowerShadowCasterBounds(context));
    assert.throws(
        () =>
            pinnedCsmFunctions(
                new ChangedCsmContext((source) =>
                    source.replace(
                        "const d = cfg._lambda * (log - uniform) + uniform;",
                        "const d = unloweredSplit(log, uniform);",
                    ),
                ),
            ),
        /csm-shadow-task-hooks\.ts:\d+:\d+:.*unloweredSplit/,
    );
});

test("CSM rejects changed storage widths and unlowered cache-side work", () => {
    assert.throws(
        () =>
            pinnedCsmFunctions(
                new ChangedCsmContext((source) =>
                    source.replace(
                        "_invViewProj: Float32Array;",
                        "_invViewProj: Float64Array;",
                    ),
                ),
            ),
        /Pinned CSM storage changed/,
    );
    assert.throws(
        () =>
            lowerShadowCasterBounds(
                doctoredContext(
                    "src/shadow/thin-instance-shadow-bounds.ts",
                    "cache.set(mesh, entry);",
                    "adjustBounds(mesh); cache.set(mesh, entry);",
                ),
            ),
        /Shadow cache entry/,
    );
});

interface Vector {
    x: number;
    y: number;
    z: number;
}
interface PinCamera {
    nearPlane: number;
    farPlane: number;
    viewport?: { x: number; y: number; width: number; height: number };
    _vpCache: Float32Array | Float64Array;
}
interface PinCaster {
    worldMatrix: Float64Array;
    boundMin: Float32Array;
    boundMax: Float32Array;
    worldMatrixVersion: number;
    thinInstances?: { matrices: Float32Array; count: number; _version: number };
}
interface PinConfig {
    _numCascades: number;
    _lambda: number;
    _cascadeBlendPercentage: number;
    _stabilizeCascades: boolean;
    _shadowMaxZ: number | null;
    _bias: number;
    _worldSpaceBias: number | null;
    _darkness: number;
    _frustumEdgeFalloff: number;
    _mapSize: number;
    _forceRefreshEveryFrame: boolean;
}
interface PinCascades {
    _transforms: Float32Array[];
    _views: Float32Array[];
    _near: number[];
    _far: number[];
    _viewFrustumZ: number[];
    _frustumLengths: number[];
}
interface PinScratch {
    _cascades: PinCascades;
    _corners: number[][];
    _aabb: number[];
    _view: Float32Array;
    _invViewProj: Float32Array;
}
interface PinCsm {
    _createCascadeScratch: (count: number) => PinScratch;
    _computeCsmCascades: (
        scene: { surface: { scRT: { _width: number; _height: number } } },
        camera: PinCamera,
        light: { direction: Vector; worldMatrix: Float32Array },
        config: PinConfig,
        casters: readonly PinCaster[],
        scratch: PinScratch,
        radiusScale?: number,
    ) => PinCascades;
    _castersWorldAabbInto: (
        casters: readonly PinCaster[],
        scratch: PinScratch,
    ) => boolean;
    _writeCsmUbo: (
        out: Float32Array,
        cascades: PinCascades,
        config: PinConfig,
    ) => void;
    _biasViewProjection: (matrix: Float32Array, bias: number) => void;
    csmWorldBiasClipOffset: (bias: number, near: number, far: number) => number;
    transformCoordInto: (
        out: number[],
        matrix: ArrayLike<number>,
        x: number,
        y: number,
        z: number,
    ) => void;
}

function cppNumber(value: number): string {
    const bits = new BigUint64Array(Float64Array.of(value).buffer)[0]!;
    return `std::bit_cast<double>(${bits}ull)`;
}

function cppArray(
    value: ArrayLike<number>,
    width: "float" | "double" = "double",
): string {
    const lanes = Array.from(value);
    return `std::array<${width}, ${lanes.length}>{${lanes
        .map((lane) =>
            width === "float"
                ? `std::bit_cast<float>(${new Uint32Array(Float32Array.of(lane).buffer)[0]}u)`
                : cppNumber(lane),
        )
        .join(", ")}}`;
}

function casterInput(caster: PinCaster): string {
    const ti = caster.thinInstances;
    return `{
        ShadowCaster mesh{${cppArray(caster.worldMatrix)}, ${cppArray(caster.boundMin)}, ${cppArray(caster.boundMax)}};
        ShadowBoundsCache cache;
        ${
            ti
                ? `bbl::ThinInstancePoolData pool;
        bbl::js::F32Array data(${ti.matrices.length});
        const auto values = ${cppArray(ti.matrices, "float")};
        for (std::size_t i = 0; i < values.size(); i++) data.store(i, values[i]);
        pool.matrices = data; pool.count = ${cppNumber(ti.count)};`
                : ""
        }
        if (fit_shadow_caster_world_bounds(mesh, ${ti ? "&pool" : "nullptr"}, 1.0, cache)) inputs.push_back(mesh);
    }`;
}

function casters(parked = false): PinCaster[] {
    const world = Float64Array.of(
        -1,
        0.125,
        0,
        0,
        0.3,
        0.75,
        -0.125,
        0,
        0,
        0.25,
        1.125,
        0,
        1000000.0001220703,
        -2.125,
        0.125,
        1,
    );
    const first: PinCaster = {
        worldMatrix: world,
        worldMatrixVersion: 1,
        boundMin: Float32Array.of(-0.25, -0.375, -0.75),
        boundMax: Float32Array.of(0.625, 1.375, 0.125),
    };
    const second: PinCaster = {
        ...first,
        worldMatrix: Float64Array.from(world),
        thinInstances: {
            matrices: Float32Array.of(
                parked ? 1e-9 : 0.75,
                0,
                0,
                0,
                0,
                parked ? 0 : -1.25,
                0,
                0,
                0,
                0,
                parked ? 0 : 1.5,
                0,
                -17.25,
                2.625,
                -5.125,
                1,
                parked ? 1.0000001e-9 : -0.875,
                0.125,
                0,
                0,
                0,
                0.75,
                0.25,
                0,
                0.3,
                0,
                1.125,
                0,
                3.375,
                -1.25,
                7.125,
                1,
            ),
            count: 2,
            _version: 1,
        },
    };
    if (parked) second.thinInstances!.matrices.fill(0, 17, 28);
    return [first, second];
}

const nativeTools = optionalNativeFixtureTools(false);
test(
    "compiled CSM matches the executed pin across fitting, widths and degenerate boundaries",
    {
        skip: !nativeTools,
    },
    async () => {
        const pin = await importPinnedModuleWithExports<PinCsm>(
            "shadow/csm-shadow-task-hooks.js",
            ["_castersWorldAabbInto", "transformCoordInto"],
        );
        const { createFreeCamera } = await importPinnedModule<{
            createFreeCamera: (position: Vector, target: Vector) => PinCamera;
        }>("camera/free-camera.js");
        const { getViewProjectionMatrix } = await importPinnedModule<{
            getViewProjectionMatrix: (
                camera: PinCamera,
                aspect: number,
            ) => ArrayLike<number>;
        }>("camera/camera.js");
        const { invertMat4ToRefOrIdentity } = await importPinnedModule<{
            invertMat4ToRefOrIdentity: (
                input: Float64Array,
                out: Float32Array,
            ) => void;
        }>("math/invert-mat4-to-ref-or-identity.js");
        const cases: string[] = [];
        const variants = [
            {},
            { count: 1, lambda: 0 },
            { count: 2, lambda: 1, maxZ: 25 },
            { maxZ: 1 },
            { maxZ: 1 - Number.EPSILON },
            { maxZ: 100 },
            { direction: { x: 0, y: -1, z: 0 } },
            { direction: { x: 0, y: 0, z: 0 }, empty: true },
            { stabilize: true },
            { stabilize: true, worldBias: 0.25 },
            { worldBias: 0 },
            { empty: true },
            { parked: true },
            { wide: true, viewport: true },
        ];
        for (const [index, variant] of variants.entries()) {
            const camera = createFreeCamera(
                { x: 1000002.125, y: 3.375, z: -8.25 },
                { x: 1000000.125, y: 0.25, z: 0.125 },
            );
            camera.nearPlane = 1;
            camera.farPlane = 100;
            if (variant.viewport)
                camera.viewport = { x: 0.1, y: 0, width: 0.75, height: 0.5 };
            const aspect = (1280 / 720) * (variant.viewport ? 1.5 : 1);
            let projection = getViewProjectionMatrix(camera, aspect);
            if (variant.wide) {
                camera._vpCache = Float64Array.from(
                    projection,
                    (lane, cell) => lane + (cell === 12 ? 0.0001220703125 : 0),
                );
                projection = camera._vpCache;
            }
            const config: PinConfig = {
                _numCascades: variant.count ?? 4,
                _lambda: variant.lambda ?? 0.5,
                _cascadeBlendPercentage: index % 2 ? 0 : 0.1,
                _stabilizeCascades: variant.stabilize ?? false,
                _shadowMaxZ: variant.maxZ ?? null,
                _bias: 0.00005,
                _worldSpaceBias: variant.worldBias ?? null,
                _darkness: 0.125,
                _frustumEdgeFalloff: 0.03125,
                _mapSize: 1024,
                _forceRefreshEveryFrame: false,
            };
            const direction = variant.direction ?? { x: -1, y: -2, z: -2 };
            const inputs = variant.empty ? [] : casters(variant.parked);
            const scratch = pin._createCascadeScratch(config._numCascades);
            const expected = pin._computeCsmCascades(
                { surface: { scRT: { _width: 1280, _height: 720 } } },
                camera,
                {
                    direction,
                    worldMatrix: Float32Array.of(
                        1,
                        0,
                        0,
                        0,
                        0,
                        1,
                        0,
                        0,
                        0,
                        0,
                        1,
                        0,
                        0,
                        0,
                        0,
                        1,
                    ),
                },
                config,
                inputs,
                scratch,
            );
            const ubo = new Float32Array(80);
            pin._writeCsmUbo(ubo, expected, config);
            const fitted = expected._transforms
                .map((matrix, cascade) => {
                    const biased = new Float32Array(matrix);
                    const clipBias =
                        config._worldSpaceBias === null
                            ? config._bias * 0.5
                            : pin.csmWorldBiasClipOffset(
                                  config._worldSpaceBias,
                                  expected._near[cascade]!,
                                  expected._far[cascade]!,
                              );
                    pin._biasViewProjection(biased, clipBias);
                    return `same(actual._transforms[${cascade}], ${cppArray(matrix, "float")});
    same(actual._views[${cascade}], ${cppArray(expected._views[cascade]!, "float")});
    auto biased_${cascade} = actual._transforms[${cascade}];
    csm_bias_view_projection(biased_${cascade}, csm_caster_clip_bias(cfg, actual, ${cascade}));
    same(biased_${cascade}, ${cppArray(biased, "float")});`;
                })
                .join("\n");
            cases.push(`{
    case_number = ${index};
    std::vector<ShadowCaster> inputs;
    ${inputs.map(casterInput).join("\n")}
    const CsmConfig cfg{${config._numCascades}, ${cppNumber(config._lambda)}, ${cppNumber(config._cascadeBlendPercentage)},
        ${config._stabilizeCascades}, ${config._shadowMaxZ === null ? "std::nullopt" : cppNumber(config._shadowMaxZ)},
        ${cppNumber(config._bias)}, ${config._worldSpaceBias === null ? "std::nullopt" : cppNumber(config._worldSpaceBias)},
        ${config._darkness}, ${config._frustumEdgeFalloff}, ${config._mapSize}, false};
    CsmCascadeScratch scratch(${config._numCascades});
    const Camera camera{1, 100};
    const Light light{{${[direction.x, direction.y, direction.z].map(cppNumber).join(", ")}}};
    const auto projection = ${cppArray(projection, variant.wide ? "double" : "float")};
    const auto& actual = csm_compute_cascades(${cppNumber(aspect)}, camera, light, cfg, inputs, scratch,
        [&](const Camera&, double fitted_aspect) { assert(fitted_aspect == ${cppNumber(aspect)}); return projection; });
    std::array<float, 80> ubo{};
    csm_write_ubo(ubo, actual, cfg);
    same(ubo, ${cppArray(ubo, "float")});
    same(scratch._aabb, ${cppArray(scratch._aabb)});
    close(actual._near, ${cppArray(expected._near)});
    close(actual._far, ${cppArray(expected._far)});
    close(actual._viewFrustumZ, ${cppArray(expected._viewFrustumZ)});
    close(actual._frustumLengths, ${cppArray(expected._frustumLengths)});
    ${fitted}
    ${
        index === 0
            ? `changed::CsmCascadeScratch edited_scratch(4);
    const changed::CsmConfig edited_cfg{cfg._numCascades, cfg._lambda, cfg._cascadeBlendPercentage,
        cfg._stabilizeCascades, cfg._shadowMaxZ, cfg._bias, cfg._worldSpaceBias,
        cfg._darkness, cfg._frustumEdgeFalloff, cfg._mapSize, cfg._forceRefreshEveryFrame};
    const auto& edited = changed::csm_compute_cascades(${cppNumber(aspect)}, camera, light,
        edited_cfg, inputs, edited_scratch, [&](const Camera&, double) { return projection; });
    assert(edited._viewFrustumZ[0] == actual._viewFrustumZ[0] + 0.125);`
            : ""
    }
}`);
        }
        for (const scale of [
            0,
            1e-10,
            1e-10 - Number.EPSILON * 1e-10,
            1,
            -0.125,
        ]) {
            const input = Float64Array.of(
                scale,
                0,
                0,
                0,
                0,
                1.25,
                0,
                0,
                0,
                0,
                0.75,
                0,
                1000000.0001220703,
                0.000000000125,
                -0.75,
                1,
            );
            const expected = new Float32Array(16);
            invertMat4ToRefOrIdentity(input, expected);
            cases.push(`{
    std::array<float, 16> inverse{};
    mat4_invert_to_ref_or_identity(${cppArray(input)}, inverse);
    same(inverse, ${cppArray(expected, "float")});
}`);
        }
        for (const scale of [0, 1e-12, 1e-9, 1.0000001e-9, 1]) {
            const mesh = casters()[0]!;
            const instance = new Float32Array(16);
            instance[0] = scale;
            instance[15] = 1;
            mesh.thinInstances = { matrices: instance, count: 1, _version: 1 };
            const expected = pin._castersWorldAabbInto(
                [mesh],
                pin._createCascadeScratch(1),
            );
            cases.push(
                `{ std::vector<ShadowCaster> inputs; ${casterInput(mesh)} assert(!inputs.empty() == ${expected}); }`,
            );
        }
        const point: [number, number, number] = [
            1000000.0001220703, -3.125, 0.000244140625,
        ];
        const matrix = Float32Array.of(
            1,
            0.1,
            0,
            0,
            -0.2,
            1.5,
            0,
            0,
            0,
            0,
            0.875,
            0,
            -1000000,
            0,
            0,
            1,
        );
        const transformed = [...point];
        pin.transformCoordInto(transformed, matrix, ...point);
        cases.push(`{
    auto point = ${cppArray(point)};
    csm_transform_coord_into(point, ${cppArray(matrix, "float")}, point[0], point[1], point[2]);
    same(point, ${cppArray(transformed)});
}`);
        const output = resolve("artifacts\\pinned-csm-check");
        mkdirSync(output, { recursive: true });
        writeFileSync(
            join(output, "csm_math.hpp"),
            pinnedCsmFunctions(context),
        );
        writeFileSync(
            join(output, "csm_changed.hpp"),
            pinnedCsmFunctions(
                new ChangedCsmContext((source) =>
                    source.replace(
                        "const d = cfg._lambda * (log - uniform) + uniform;",
                        "const d = cfg._lambda * (log - uniform) + uniform + 0.125;",
                    ),
                ),
            ),
        );
        const csmRecords = ["CsmConfig", "CsmCascades", "CsmCascadeScratch"]
            .map((name) =>
                cppRecord(
                    nativeUnitSource("units/csm_shadow_types.hpp"),
                    `struct ${name} {`,
                ),
            )
            .join("\n");
        const fixture = join(output, "check.cpp");
        writeFileSync(
            fixture,
            `#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <optional>
#include <span>
#include <stdexcept>
#include <vector>
#include <bblite/runtime.hpp>
struct FixtureCaster {
    std::array<double, 16> world{};
    std::array<double, 3> bounds_min{}, bounds_max{};
};
namespace bbl::upstream {
using ShadowCaster = ::FixtureCaster;
${cppRecord(nativeUnitSource("units/pinned_shadow_types.hpp"), "struct ShadowBoundsCache {")}
${lowerShadowCasterBounds(context)}
inline constexpr std::size_t csm_max_cascades = 4;
${csmRecords}
#define near
#define far
#include "csm_math.hpp"
}
namespace changed {
using ShadowCaster = ::FixtureCaster;
inline constexpr std::size_t csm_max_cascades = 4;
${csmRecords}
#include "csm_changed.hpp"
}
#undef near
#undef far
using namespace bbl::upstream;
struct Camera { double near_plane, far_plane; };
struct Vector { double x, y, z; };
struct Light { Vector direction; };
std::array<float, 16> light_world_matrix(const Light&) {
    return {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
}
int case_number = -1;
template <typename Actual, typename Expected>
void same(const Actual& actual, const Expected& expected) {
    assert(actual.size() == expected.size());
    for (std::size_t i = 0; i < actual.size(); ++i) {
        const auto a = actual[i], e = expected[i];
        const bool equal = std::isnan(e) ? std::isnan(a)
            : a == e && std::signbit(a) == std::signbit(e);
        if (!equal) { std::cerr << "case " << case_number << " lane " << i << ": " << a << " != " << e << "\\n"; std::abort(); }
    }
}
template <typename Actual, typename Expected>
void close(const Actual& actual, const Expected& expected) {
    assert(actual.size() == expected.size());
    for (std::size_t i = 0; i < actual.size(); ++i)
        assert(std::isnan(expected[i]) ? std::isnan(actual[i])
            : actual[i] == expected[i] || std::abs(actual[i] - expected[i]) <= 1e-12 * std::max(1.0, std::abs(expected[i])));
}
int main() {
    for (const std::size_t count : {std::size_t{0}, csm_max_cascades}) {
        CsmCascadeScratch scratch(count);
        assert(scratch._cascades._transforms.size() == count);
        assert(scratch._cascades._near.size() == count);
    }
    for (const std::size_t count : {csm_max_cascades + 1, std::numeric_limits<std::size_t>::max()}) {
        bool refused = false;
        try { CsmCascadeScratch scratch(count); }
        catch (const std::runtime_error&) { refused = true; }
        assert(refused);
    }
${cases.join("\n")}
    std::cout << "pinned-csm-check: ok\\n";
}
`,
        );
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(nativeTools!, [
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            fixture,
        ]);
        assert.match(
            execFileSync(executable, { encoding: "utf8" }),
            /pinned-csm-check: ok/,
        );
    },
);

test(
    "CSM full shadow header compiles and publishes pinned receiver bytes",
    {
        skip: !nativeTools,
    },
    async () => {
        const pin = await importPinnedModule<Pick<PinCsm, "_writeCsmUbo">>(
            "shadow/csm-shadow-task-hooks.js",
        );
        const matrices = [
            Float32Array.from({ length: 16 }, (_, index) => (index - 8) / 16),
            Float32Array.from({ length: 16 }, (_, index) => (index + 1) / 32),
        ];
        const splitZ = [16777217, 100.000000000125];
        const lengths = [1.000000000125, -0];
        const config: PinConfig = {
            _numCascades: 2,
            _lambda: 0.5,
            _cascadeBlendPercentage: 0.1,
            _stabilizeCascades: false,
            _shadowMaxZ: null,
            _bias: 0.00005,
            _worldSpaceBias: null,
            _darkness: 0.125,
            _frustumEdgeFalloff: 0.03125,
            _mapSize: 1024,
            _forceRefreshEveryFrame: false,
        };
        const expected = new Float32Array(80);
        pin._writeCsmUbo(
            expected,
            {
                _transforms: matrices,
                _views: [],
                _near: [],
                _far: [],
                _viewFrustumZ: splitZ,
                _frustumLengths: lengths,
            },
            config,
        );
        const output = resolve("artifacts\\pinned-csm-header-check");
        const rendererIncludes = join(output, "bblite", "upstream");
        mkdirSync(rendererIncludes, { recursive: true });
        writeFileSync(
            join(rendererIncludes, "pinned_matrix.hpp"),
            pinnedMatrixHeader(context),
        );
        writeFileSync(
            join(rendererIncludes, "light_matrix.hpp"),
            new LightLowerer(context).lowerMatrix().header,
        );
        writeFileSync(
            join(rendererIncludes, "pinned_shadow.hpp"),
            pinnedShadowHeader(context, ["shadow:csm"]),
        );
        writeFileSync(
            join(rendererIncludes, "csm_shadow.hpp"),
            csmShadowHeader(context),
        );
        // The shadow header composes a caster's local matrix through the
        // pinned TRS composition every generated tree emits.
        writeFileSync(
            join(rendererIncludes, "pinned_world_transform.hpp"),
            pinnedWorldTransformHeader(context),
        );
        // Declarations only: this fixture exercises the shadow header's own
        // receiver adapter, not the separate renderer's camera/world routines.
        writeFileSync(
            join(rendererIncludes, "renderer_plan.hpp"),
            `#pragma once
namespace bbl::upstream {
std::array<float, 16> build_view_projection(const CameraRecord&, double);
}
`,
        );
        const fixture = join(output, "check.cpp");
        writeFileSync(
            fixture,
            `#include <bblite/upstream/pinned_shadow.hpp>
#include <cassert>
#include <iostream>
int main() {
    static_assert(bbl::upstream::shadow_receiver_block_bytes == 320);
    bbl::ShadowGeneratorRecord generator;
    generator.csm_num_cascades = 2;
    generator.csm_cascade_blend_percentage = 0.1;
    generator.map_size = 1024;
    generator.darkness = 0.125;
    generator.frustum_edge_falloff = 0.03125;
    generator.csm_cascades.resize(2);
${matrices
    .map(
        (
            matrix,
            index,
        ) => `    generator.csm_cascades[${index}].transform = ${cppArray(matrix, "float")};
    generator.csm_cascades[${index}].view_frustum_z = ${cppNumber(splitZ[index]!)};
    generator.csm_cascades[${index}].frustum_length = ${cppNumber(lengths[index]!)};`,
    )
    .join("\n")}
    const auto block = bbl::upstream::csm_info_block(generator);
    const auto actual = std::bit_cast<std::array<float, 80>>(block);
    const auto expected = ${cppArray(expected, "float")};
    for (std::size_t i = 0; i < expected.size(); ++i)
        assert(std::bit_cast<std::uint32_t>(actual[i]) == std::bit_cast<std::uint32_t>(expected[i]));
    // The fit's configuration is the record's: both cascade controls too.
    assert(!bbl::upstream::csm_config(generator)._stabilizeCascades);
    assert(!bbl::upstream::csm_config(generator)._worldSpaceBias.has_value());
    generator.csm_stabilize_cascades = true;
    generator.csm_world_space_bias = 0.25;
    generator.bias = 0.5;
    const auto config = bbl::upstream::csm_config(generator);
    assert(config._stabilizeCascades && config._worldSpaceBias == 0.25 && config._bias == 0.5);
    std::cout << "pinned-csm-header-check: ok\\n";
}
`,
        );
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(nativeTools!, [
            "/DBBLITE_SHADOWS_CSM=1",
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            "/I",
            output,
            fixture,
        ]);
        assert.match(
            execFileSync(executable, { encoding: "utf8" }),
            /pinned-csm-header-check: ok/,
        );

        writeFileSync(
            join(rendererIncludes, "pinned_shadow.hpp"),
            pinnedShadowHeader(context),
        );
        writeFileSync(
            fixture,
            `#include <bblite/upstream/pinned_shadow.hpp>
#include <cassert>
template <typename T> concept HasCascades = requires(T value) { value.csm_cascades; };
template <typename T> concept HasCsmTextures = requires(T value) { value.shader_csm_textures; };
int main() {
    static_assert(HasCascades<bbl::ShadowGeneratorRecord>);
    static_assert(HasCsmTextures<bbl::MaterialRecord>);
    static_assert(bbl::upstream::shadow_receiver_block_bytes == 96);
    bbl::ShadowGeneratorRecord generator;
    const auto block = bbl::upstream::shadow_receiver_block(generator);
    assert(block.size == 96);
}
`,
        );
        runNativeFixtureCompiler(nativeTools!, [
            "/DBBLITE_SHADOWS_CSM=0",
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            "/I",
            output,
            fixture,
        ]);
        execFileSync(executable, { stdio: "pipe" });
    },
);

test(
    "the cached CSM coverage test matches the executed pin",
    {
        skip: !nativeTools,
    },
    async () => {
        const pin = await importPinnedModuleWithExports<PinCsm>(
            "shadow/csm-shadow-task-hooks.js",
            ["_castersWorldAabbInto", "transformCoordInto"],
        );
        const cache = await importPinnedModuleWithExports<{
            createCoverageState: (padding: number) => {
                _radiusScale: number;
            };
            cascadesLeavingCoverage: (
                state: {
                    _uboData: Float32Array;
                    _cameras: { length: number };
                    _publishedViews: Float32Array[];
                },
                camera: PinCamera,
                aspect: number,
                coverage: object,
            ) => number[] | null;
        }>("shadow/csm-shadow-cache.js", [
            "createCoverageState",
            "cascadesLeavingCoverage",
        ]);
        const { createFreeCamera } = await importPinnedModule<{
            createFreeCamera: (position: Vector, target: Vector) => PinCamera;
        }>("camera/free-camera.js");
        const { getViewProjectionMatrix } = await importPinnedModule<{
            getViewProjectionMatrix: (
                camera: PinCamera,
                aspect: number,
            ) => ArrayLike<number>;
        }>("camera/camera.js");
        const aspect = 1280 / 720;
        const config: PinConfig = {
            _numCascades: 4,
            _lambda: 0.5,
            _cascadeBlendPercentage: 0.1,
            _stabilizeCascades: true,
            _shadowMaxZ: null,
            _bias: 0.00005,
            _worldSpaceBias: null,
            _darkness: 0.125,
            _frustumEdgeFalloff: 0.03125,
            _mapSize: 1024,
            _forceRefreshEveryFrame: false,
        };
        const at = (dx: number, dy: number, turn: number): PinCamera => {
            const camera = createFreeCamera(
                { x: 1000002.125 + dx, y: 3.375 + dy, z: -8.25 },
                { x: 1000000.125 + dx + turn, y: 0.25 + dy, z: 0.125 },
            );
            camera.nearPlane = 1;
            camera.farPlane = 100;
            return camera;
        };
        // The published maps: a stabilized fit of the first pose, padded.
        const coverage = cache.createCoverageState(0.25);
        const fitted = pin._computeCsmCascades(
            { surface: { scRT: { _width: 1280, _height: 720 } } },
            at(0, 0, 0),
            {
                direction: { x: -1, y: -2, z: -2 },
                worldMatrix: Float32Array.of(
                    ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                ),
            },
            config,
            casters(),
            pin._createCascadeScratch(config._numCascades),
            coverage._radiusScale,
        );
        const ubo = new Float32Array(80);
        pin._writeCsmUbo(ubo, fitted, config);
        const state = {
            _uboData: ubo,
            _cameras: { length: config._numCascades },
            _publishedViews: fitted._views.map(
                (view) => new Float32Array(view),
            ),
        };
        const missed: number[][] = [];
        const cases = [
            [0, 0, 0],
            [0.25, 0, 0],
            [1, 0.5, 0],
            [4, 0, 0],
            [16, 2, 0],
            [64, 0, 0],
            [0, 0, 3],
            [0, 0, 40],
        ].map(([dx, dy, turn]) => {
            const camera = at(dx!, dy!, turn!);
            const expected =
                cache.cascadesLeavingCoverage(
                    state,
                    camera,
                    aspect,
                    coverage,
                ) ?? [];
            missed.push([...expected]);
            return `{
    const auto projection = ${cppArray(getViewProjectionMatrix(camera, aspect), "float")};
    const auto actual = csm_cascades_leaving_coverage(ubo, views, camera, ${cppNumber(aspect)},
        [&](const Camera&, double fitted_aspect) { assert(fitted_aspect == ${cppNumber(aspect)}); return projection; });
    const std::vector<double> expected{${expected.join(", ")}};
    assert(actual.has_value() == !expected.empty());
    if (actual) assert(std::equal(actual->begin(), actual->end(), expected.begin(), expected.end()));
}`;
        });
        // Every outcome is exercised: a pose every map still covers, poses
        // some cascades left, and one every cascade left.
        assert.ok(missed.some((cascades) => cascades.length === 0));
        assert.ok(
            missed.some(
                (cascades) =>
                    cascades.length > 0 &&
                    cascades.length < config._numCascades,
            ),
        );
        assert.ok(
            missed.some((cascades) => cascades.length === config._numCascades),
        );
        const output = resolve("artifacts\\pinned-csm-coverage-check");
        const rendererIncludes = join(output, "bblite", "upstream");
        mkdirSync(rendererIncludes, { recursive: true });
        writeFileSync(
            join(rendererIncludes, "pinned_matrix.hpp"),
            pinnedMatrixHeader(context),
        );
        writeFileSync(
            join(rendererIncludes, "light_matrix.hpp"),
            new LightLowerer(context).lowerMatrix().header,
        );
        writeFileSync(
            join(rendererIncludes, "pinned_shadow.hpp"),
            pinnedShadowHeader(context, ["shadow:csm"]),
        );
        writeFileSync(
            join(rendererIncludes, "csm_shadow.hpp"),
            csmShadowHeader(context),
        );
        writeFileSync(
            join(rendererIncludes, "pinned_world_transform.hpp"),
            pinnedWorldTransformHeader(context),
        );
        writeFileSync(
            join(rendererIncludes, "renderer_plan.hpp"),
            `#pragma once
namespace bbl::upstream {
std::array<float, 16> build_view_projection(const CameraRecord&, double);
}
`,
        );
        const fixture = join(output, "check.cpp");
        writeFileSync(
            fixture,
            `#include <bblite/upstream/pinned_shadow.hpp>
#include <cassert>
#include <iostream>
namespace bbl::upstream {
${lowerCascadesLeavingCoverage(context)}
}
struct Camera { double near_plane; double far_plane; };
int main() {
    using namespace bbl::upstream;
    const auto ubo = ${cppArray(ubo, "float")};
    const std::array<std::array<float, 16>, ${config._numCascades}> views{${fitted._views.map((view) => cppArray(view, "float")).join(", ")}};
    const Camera camera{1, 100};
${cases.join("\n")}
    std::cout << "pinned-csm-coverage-check: ok" << std::endl;
}
`,
        );
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(nativeTools!, [
            "/DBBLITE_SHADOWS_CSM=1",
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            "/I",
            output,
            fixture,
        ]);
        assert.match(
            execFileSync(executable, { encoding: "utf8" }),
            /pinned-csm-coverage-check: ok/,
        );
    },
);

test("the cached frame and its coverage test follow the pinned bodies", () => {
    const module = "src/shadow/csm-shadow-cache.ts";
    const header = csmStaticCacheHeader(context);
    for (const [pinned, changed] of [
        ["|| z > depth)", "|| z >= depth)"],
        ["if (!merged.includes(cascade)) {", "if (merged.includes(cascade)) {"],
        ["cached._lastCamAspect = camAspect;", ""],
    ] as const)
        assert.notEqual(
            csmStaticCacheHeader(doctoredContext(module, pinned, changed)),
            header,
            pinned,
        );
    // The copies the plan can carry: every layer, or one at its own index.
    assert.throws(
        () =>
            csmStaticCacheHeader(
                doctoredContext(
                    module,
                    "{ texture: sg._depthTexture, origin: { x: 0, y: 0, z: cascade } }",
                    "{ texture: sg._depthTexture, origin: { x: 0, y: 0, z: 0 } }",
                ),
            ),
        /Expected a static-cache copy of every layer or of one cascade's/,
    );
});

test("a cache layer that holds its static depth alone is not copied again", () => {
    const header = csmStaticCacheHeader(context);
    assert.match(
        header,
        /inline void csm_static_cache_invalidate_layers\(CsmStaticCacheState& cache\) \{[\s\S]*?cache\.cached_content_version = -1\.0;[\s\S]*?std::fill\(refit->layer_has_dynamic\.begin\(\), refit->layer_has_dynamic\.end\(\), true\);/,
    );
    assert.match(
        header,
        /if \(cache\.static_due\[cascade\] \|\| drawn \|\| refit\.layer_has_dynamic\[cascade\]\)\s*cache\.copy_layers\.push_back\(cascade\);\s*refit\.layer_has_dynamic\[cascade\] = drawn;/,
    );
});

test("a stored texture binds a shader material's slot only where its declaration takes a depth texture as the pin checks", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native compiler required");
        return;
    }
    const code = `
#include <bblite/runtime.hpp>
#include <iostream>
namespace bbl::upstream {
enum class ShaderSamplerSampleType : std::uint8_t { float_sample, unfilterable_float, depth };
struct ShaderSamplerShape { ShaderSamplerSampleType sample_type; bool comparison; };
struct ShaderVariantInfo {
    std::vector<std::string> samplers;
    std::uint32_t external_textures;
    std::vector<ShaderSamplerShape> sampler_shapes;
};
const ShaderVariantInfo& shader_variant_info(std::uint32_t) {
    static const ShaderVariantInfo info{{"color", "shadow", "compared"}, 0,
        {{ShaderSamplerSampleType::float_sample, false}, {ShaderSamplerSampleType::depth, false},
         {ShaderSamplerSampleType::float_sample, true}}};
    return info;
}
}
namespace bbl {
int bound = 0;
MaterialRecord& shader_material(Engine&, MaterialHandle) { static MaterialRecord record; return record; }
void set_shader_texture(Engine&, MaterialHandle, std::uint32_t, FileTexture) { ++bound; }
void set_shader_pixels_texture(Engine&, MaterialHandle, std::uint32_t, const PixelsTexture&) { ++bound; }
void set_shader_render_texture(Engine&, MaterialHandle, std::uint32_t, RenderTextureRef) { ++bound; }
void set_shader_csm_texture(Engine&, MaterialHandle, std::uint32_t, ShadowGeneratorHandle) { ++bound; }
${lowerShaderTextureNameBinding(context)}
${cppFunction(
    new FactoryLowerer(context).lowerShaderMaterialFactory().source,
    "void set_shader_pixels_texture( Engine& engine, MaterialHandle material, std::uint32_t slot, const StoredTexture& texture)",
)}
}
int main() {
    bbl::Engine engine;
    const bbl::StoredTexture color = bbl::FileTexture{}, shadow = bbl::CsmReceiverTexture{};
    for (const std::uint32_t slot : {0u, 1u, 2u})
        for (const auto* texture : {&color, &shadow}) {
            bbl::bound = 0;
            try { bbl::set_shader_pixels_texture(engine, {}, slot, *texture); std::cout << bbl::bound; }
            catch (const std::runtime_error& error) { std::cout << error.what(); }
            std::cout << ' ';
        }
}
`;
    assert.equal(
        runGeneratedProgram(tools, "shader-stored-texture-slot", code, {
            flags: ["/DBBLITE_SHADOWS_CSM=1"],
        }).trim(),
        "1 #621 #620 1 #620 1",
    );
});
