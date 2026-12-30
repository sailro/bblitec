import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import { discoverWindowsBuildTools } from "../src/development-tools.js";
import {
    lowerGltfMaterialProperties,
    SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED,
} from "../src/lowering/gltf/material-properties.js";
import { packageGltfLoadPlan } from "../src/gltf-load-plan.js";
import { packageGltfMeshPlan } from "../src/gltf-mesh-plan.js";
import { materialSubjects } from "../src/pinned-material-arms.js";
import { buildGlb } from "./glb-fixture.js";
import { meshPlanFixture } from "./gltf-mesh-fixture.js";
import {
    gltfCoreMaterialFields,
    lowerGltfMaterialAssembly,
} from "../src/lowering/gltf/material-assembly.js";
import { GltfLowerer } from "../src/lowering/gltf/loader.js";
import { lowerGltfParserJson } from "../src/lowering/gltf/parser-json.js";
import { lowerGltfMaterialTextures } from "../src/lowering/gltf/material-textures.js";
import { lowerGltfFactorBake } from "../src/lowering/gltf/factor-bake.js";
import { gltfMaterialProjection } from "../src/lowering/gltf/material-projection.js";
import type { GltfMaterialFunction } from "../src/lowering/gltf/material-object-lowerer.js";
import {
    transpileCommonJs,
    createJavaScriptFunction,
} from "../src/typescript-transpile.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runFixtureExecutable,
    runNativeFixtureCompiler,
} from "./native-fixture.js";
import { doctoredContext } from "./doctored-store.js";

type RecordValue = Record<string, unknown>;
type MaterialFunction = (...args: unknown[]) => unknown;

test(
    "ORM decoding preserves order and refusals under MSVC LTCG",
    { skip: process.platform !== "win32" },
    () => {
        const source = lowerGltfMaterialProperties(
            new LoweringContext(),
        ).source;
        const directory = resolve("artifacts", "gltf-orm-ltcg");
        mkdirSync(directory, { recursive: true });
        const file = join(directory, "check.cpp");
        const executable = join(directory, "check.exe");
        writeFileSync(
            file,
            `#include <bblite/features/has_image_decoder.hpp>
#include <bblite/pal_image.hpp>
#include <array>
#include <cassert>
#include <memory>
#include <stdexcept>
#include <string>
namespace bbl::pal {
${cppFunction(readFileSync("native/src/pal_image.cpp", "utf8"), "DecodedImage decode_image(")}
}
namespace bbl {
int compositions = 0;
pal::DecodedImage gltf_composite_orm(const pal::DecodedImage& mr, const pal::DecodedImage& occ) {
    ++compositions;
    return {mr.width, occ.height, {}};
}
template<typename Decode, typename Image>
${cppFunction(source, "std::shared_ptr<const pal::DecodedImage> gltf_orm_composite(")}
}
int main() {
    using namespace bbl;
    std::vector<int> order;
    const auto decode = [&](int image) { order.push_back(image); return pal::DecodedImage{image, image, {}}; };
    const auto result = gltf_orm_composite(decode, 2, 3);
    assert((order == std::vector<int>{2, 3}) && compositions == 1);
    assert(result->width == 2 && result->height == 3);
    for (int failure : {2, 3}) {
        order.clear();
        bool rejected = false;
        try {
            (void)gltf_orm_composite([&](int image) {
                order.push_back(image);
                if (image == failure) throw std::runtime_error("decode failed");
                return pal::DecodedImage{};
            }, 2, 3);
        } catch (const std::runtime_error& error) { rejected = std::string(error.what()) == "decode failed"; }
        assert(rejected && compositions == 1);
        assert((order == (failure == 2 ? std::vector<int>{2} : std::vector<int>{2, 3})));
    }
    bool rejected = false;
    try {
        (void)gltf_orm_composite([](int) { return pal::decode_image(std::span<const std::uint8_t>{}); }, 2, 3);
    } catch (const std::runtime_error& error) {
        rejected = std::string(error.what()) == "This scene was built without image decoding.";
    }
    assert(rejected && compositions == 1);
}
`,
        );
        runNativeFixtureCompiler(discoverWindowsBuildTools("msvc"), [
            "/DBBLITE_HAS_IMAGE_DECODER=0",
            "/O1",
            "/Ob1",
            "/GL",
            `/Fo:${directory}/`,
            `/Fe:${executable}`,
            file,
            "/link",
            "/LTCG",
        ]);
        runFixtureExecutable(executable);
    },
);

test("animated base-color target groups refuse uses beyond captured membership", () => {
    const context = doctoredContext(
        "src/loader-gltf/animation-pointer-basecolor.ts",
        "if (!targets) {",
        "if (!targets || targets.length === 0) {",
    );
    assert.throws(
        () => lowerGltfMaterialProperties(context),
        /Source base-color target membership/,
    );
});

test("a refusal inside a selected loader fragment names its pinned line", () => {
    for (const [module, needle] of [
        ["src/loader-gltf/load-gltf.ts", "maxAnisotropy: 4"],
        ["src/loader-gltf/gltf-variants.ts", "maxAnisotropy: 4"],
        ["src/loader-gltf/gltf-feature-registry.ts", "j.extensionsUsed?."],
    ] as const) {
        const unsupported = needle.startsWith("j")
            ? "new Map(j).extensionsUsed?."
            : "maxAnisotropy: new Map(4)";
        const context = doctoredContext(module, needle, unsupported);
        const text = context.sourceFile(module).text;
        const line = text
            .slice(0, text.indexOf(unsupported))
            .split("\n").length;
        assert.throws(
            () => lowerGltfMaterialProperties(context),
            (error: Error) => error.message.includes(`${module}:${line}:`),
        );
    }
});

function reversedMaterialRegistry(): LoweringContext {
    const module = "src/loader-gltf/gltf-feature-registry.ts";
    const source = new LoweringContext().sourceFile(module).getFullText();
    const rows = source
        .split("\n")
        .filter(
            (line) =>
                line.includes('import("./gltf-ext-diffuse-transmission.js")') ||
                line.includes('import("./gltf-ext-dielectric.js")'),
        );
    assert.equal(rows.length, 2);
    return doctoredContext(
        module,
        source,
        source
            .replace(rows[0]!, "MATERIAL_ROW")
            .replace(rows[1]!, rows[0]!)
            .replace("MATERIAL_ROW", rows[1]!),
    );
}

function alteredMaterialSetup(): LoweringContext {
    const module = "src/loader-gltf/load-gltf.ts";
    const source = new LoweringContext().sourceFile(module).getFullText();
    return doctoredContext(
        module,
        source,
        source
            .replace(`includes('"texCoord":1')`, `includes('"texCoord":2')`)
            .replace("s.wrapS > 10497", "s.wrapS > 33071")
            .replace("s.magFilter === 9728", "s.magFilter === 9729")
            .replace("maxAnisotropy: 4,", "maxAnisotropy: 2,"),
    );
}

function reboundMaterialReceiver(
    operation = "return Object.assign(selected, (selected = {...selected})) === original;",
): LoweringContext {
    const module = "src/loader-gltf/gltf-pbr-builder-ext.ts";
    const { declaration } = new LoweringContext().functionDeclaration(
        module,
        "needsGltfUvTransform",
    );
    const parameter = declaration.parameters[0]!.name;
    assert.ok(ts.isIdentifier(parameter));
    const body = `{ let selected = {...${parameter.text}}; const original = selected;
        ${operation} }`;
    return doctoredContext(
        module,
        declaration.getText(),
        declaration.getText().replace(declaration.body!.getText(), body),
    );
}

/** Execute source bodies with imports bound to the same selected setter declarations. */
function executableFunctions(
    functions: readonly GltfMaterialFunction[],
): Map<string, MaterialFunction> {
    const result = new Map<string, MaterialFunction>();
    const modules: Record<string, Record<string, MaterialFunction>> = {};
    const textures = () => ({ baseColorTexture: {}, ormTexture: {} });
    const boundaries: Record<string, unknown> = {
        _animBaseColorDefs: null,
        _baseColorMod: null,
        _registerPbrExt() {},
        _registerPbrSceneHook() {},
        _setDispersionSampleWgsl() {},
        pbrExt: {},
        stdUvTransformExt: {},
        registerPbrTransmission: {},
        DISPERSION_SAMPLE_WGSL: {},
        getPbrGroupBuilder: () => true,
        cloneTexture2D: (texture: object, fields: object) => ({
            ...texture,
            ...fields,
        }),
        engine: {},
        sampler: {},
        _generateMipmaps() {},
        getCachedTexture() {},
        wrapTex() {},
        uvTransform: {
            wrapTexture: (...args: unknown[]) =>
                modules["src/loader-gltf/gltf-ext-uv-transform.ts"]!
                    .wrapTexture!(...args),
        },
        samplerFor() {},
        generateMipmaps() {},
        getCachedTex() {},
        runMatExts: (...args: unknown[]) =>
            modules["src/loader-gltf/gltf-feature-registry.ts"]!
                .runGltfMaterialFeatures!(...args),
        buildDefaultPbrTexturesExt: textures,
        buildDefaultPbrTextures: textures,
        _ensurePbrExt: () => ({
            ...modules["src/loader-gltf/gltf-pbr-builder-ext.ts"],
            buildDefaultPbrTexturesExt: textures,
        }),
        ctx: {
            _runMatExts: (...args: unknown[]) =>
                modules["src/loader-gltf/gltf-feature-registry.ts"]!
                    .runGltfMaterialFeatures!(...args),
        },
    };
    const printer = ts.createPrinter();
    for (const target of functions) {
        const body = target.statements
            .map((statement) =>
                printer.printNode(
                    ts.EmitHint.Unspecified,
                    statement,
                    target.file,
                ),
            )
            .join("\n");
        const parameters = target.parameters.map(
            ({ name, optional }) => `${name}${optional ? "?" : ""}: any`,
        );
        const async = target.statements.some((statement) =>
            new LoweringContext().hasNode(statement, ts.isAwaitExpression),
        );
        const source = `exports.selected = ${async ? "async " : ""}function (${parameters.join(", ")}) { ${body} };`;
        const file = ts.createSourceFile(
            target.module,
            source,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const transformed = ts.transform(file, [
            (context) => {
                const visit: ts.Visitor = (node) => {
                    if (
                        ts.isCallExpression(node) &&
                        node.expression.kind === ts.SyntaxKind.ImportKeyword
                    ) {
                        const path = node.arguments[0];
                        assert.ok(path && ts.isStringLiteralLike(path));
                        const module = posix
                            .normalize(
                                posix.join(
                                    posix.dirname(target.module),
                                    path.text,
                                ),
                            )
                            .replace(/\.js$/, ".ts");
                        return context.factory.createElementAccessExpression(
                            context.factory.createIdentifier("runtimeImports"),
                            context.factory.createStringLiteral(module),
                        );
                    }
                    return ts.visitEachChild(node, visit, context);
                };
                return (node) => ts.visitNode(node, visit, ts.isSourceFile)!;
            },
        ]);
        const text = ts.createPrinter().printFile(transformed.transformed[0]!);
        transformed.dispose();
        const imports: Record<string, unknown> = {
            ...boundaries,
            runtimeImports: modules,
            ...Object.fromEntries(target.constants ?? []),
        };
        for (const candidate of functions) {
            const executed = result.get(candidate.cpp);
            if (executed) imports[candidate.name] = executed;
        }
        for (const candidate of functions.filter(
            (candidate) => candidate.module === target.module,
        )) {
            const executed = result.get(candidate.cpp);
            if (executed) imports[candidate.name] = executed;
        }
        const exported: { selected?: MaterialFunction } = {};
        createJavaScriptFunction(
            "exports",
            ...Object.keys(imports),
            transpileCommonJs(text, target.module),
        )(exported, ...Object.values(imports));
        assert.ok(exported.selected);
        result.set(target.cpp, exported.selected);
        (modules[target.module] ??= {})[target.name] = exported.selected;
    }
    return result;
}

for (const [variant, context] of [
    ["pinned", new LoweringContext()],
    [
        "dielectric",
        doctoredContext(
            "src/loader-gltf/gltf-ext-dielectric.ts",
            "((ior - 1) / (ior + 1)) ** 2 / 0.04",
            "((ior - 1) / (ior + 1)) ** 2 / 0.08",
        ),
    ],
    [
        "sheen",
        doctoredContext(
            "src/loader-gltf/gltf-ext-sheen.ts",
            "intensity: 1,",
            "intensity: 0.25,",
        ),
    ],
    ["registry", reversedMaterialRegistry()],
    ["setup", alteredMaterialSetup()],
    ["receiver-rebinding", reboundMaterialReceiver()],
    [
        "property-write-rebinding",
        reboundMaterialReceiver(
            "selected.marker = (selected = {...selected}); return original.marker === selected && original !== selected;",
        ),
    ],
    [
        "callback-array-mutation",
        reboundMaterialReceiver(
            "const values = [1, 2, 3]; let calls = 0; const mapped = values.map(value => ((calls = calls + 1) === 1 ? (values[1] = 20) : value)); return original === selected && mapped[1] === 20 && calls === 3;",
        ),
    ],
    [
        "construction",
        doctoredContext(
            "src/loader-gltf/load-gltf.ts",
            "await applyGltfOptInPbrFeatures(props, mat);",
            "await applyGltfOptInPbrFeatures(props, mat); props.reflectance = 0.125;",
        ),
    ],
    [
        "variant-construction",
        doctoredContext(
            "src/loader-gltf/gltf-variants.ts",
            "await applyGltfOptInPbrFeatures(props, gltfMat);",
            "await applyGltfOptInPbrFeatures(props, gltfMat); props.reflectance = 0.375;",
        ),
    ],
    [
        "variant-sampler",
        doctoredContext(
            "src/loader-gltf/gltf-variants.ts",
            "maxAnisotropy: 4,",
            "maxAnisotropy: 2,",
        ),
    ],
] as const)
    test(`native material handlers and projection follow ${variant} source`, async (t) => {
        const native = optionalNativeFixtureTools();
        if (!native) {
            t.skip("Native fixture compiler unavailable.");
            return;
        }
        const lowered = lowerGltfMaterialProperties(context);
        const execute = executableFunctions(lowered.functions);
        const upload = context.functionDeclaration(
            "src/loader-gltf/load-gltf.ts",
            "uploadMeshes",
        ).declaration;
        const samplerCall = context.findNodes(
            upload,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                context.expressionMatchesShape(
                    node.expression,
                    "getOrCreateSampler",
                ),
        )[0]!;
        const samplerDefaults = createJavaScriptFunction(
            `return (${samplerCall.arguments[1]!.getText()});`,
        )() as Record<string, number | string>;
        const variantUpload = context.functionDeclaration(
            "src/loader-gltf/gltf-variants.ts",
            "loadVariantMaterials",
        ).declaration;
        const variantSamplerCall = context.findNodes(
            variantUpload,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                context.expressionMatchesShape(
                    node.expression,
                    "getOrCreateSampler",
                ),
        )[0]!;
        const variantSamplerDefaults = createJavaScriptFunction(
            `return (${variantSamplerCall.arguments[1]!.getText()});`,
        )() as Record<string, number | string>;
        const setupCases = [
            {},
            { materials: null },
            { materials: [] },
            { materials: [{}] },
            ...[0, 1, 2, 10, 1.25, 1e-7, -1, null].map((texCoord) => ({
                materials: [{ normalTexture: { texCoord } }],
            })),
            { materials: [{ extras: { text: '"texCoord":1' } }] },
            ...[
                [],
                [{}],
                [
                    {
                        wrapS: 10497,
                        wrapT: 10497,
                        magFilter: 9729,
                        minFilter: 9987,
                    },
                ],
                [{ wrapS: 33071 }],
                [{ wrapT: 33648 }],
                [{ magFilter: 9728 }],
                [{ minFilter: null }],
                ...[9728, 9729, 9984, 9985, 9986, 9987].map((minFilter) => [
                    { minFilter },
                ]),
            ].map((samplers) => ({ samplers })),
        ].flatMap((document) =>
            [false, true].map((wrap) => {
                const input = {
                    ...document,
                    extensionsUsed: wrap ? ["KHR_texture_transform"] : [],
                };
                return {
                    document: input,
                    wrap,
                    extended: !!execute.get("gltf_pbr_needs_extended")!(
                        input,
                        wrap,
                        false,
                    ),
                    sampled: !!execute.get("gltf_pbr_needs_sampler")!(input),
                };
            }),
        );
        const materials: RecordValue[] = [
            {},
            { extensions: {} },
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
            {
                extensions: {
                    KHR_materials_clearcoat: {
                        clearcoatFactor: 0.3,
                        clearcoatTexture: { index: 0 },
                        clearcoatNormalTexture: { index: 1, scale: 0.4 },
                    },
                    KHR_materials_sheen: {
                        sheenColorFactor: [0.1, 0.2, 0.3],
                        sheenRoughnessFactor: 0.4,
                        sheenColorTexture: { index: 2 },
                        sheenRoughnessTexture: { index: 2 },
                    },
                    KHR_materials_iridescence: {
                        iridescenceFactor: 0.6,
                        iridescenceTexture: { index: 3 },
                        iridescenceThicknessTexture: { index: 4 },
                    },
                    KHR_materials_emissive_strength: { emissiveStrength: 4 },
                    KHR_materials_unlit: {},
                    KHR_materials_anisotropy: {
                        anisotropyStrength: 0.65,
                        anisotropyRotation: Math.PI / 2,
                        anisotropyTexture: {
                            index: 0,
                            extensions: {
                                KHR_texture_transform: {
                                    offset: [0.2, 0.7],
                                    scale: [2, 3],
                                    rotation: 0.25,
                                },
                            },
                        },
                    },
                    KHR_materials_diffuse_transmission: {
                        diffuseTransmissionFactor: 0.7,
                        diffuseTransmissionColorTexture: { index: 2 },
                        diffuseTransmissionTexture: { index: 3 },
                    },
                    KHR_materials_pbrSpecularGlossiness: {
                        diffuseTexture: { index: 5 },
                        specularGlossinessTexture: { index: 6 },
                        specularFactor: [0.8, 0.2, 0.4],
                        glossinessFactor: 0.7,
                    },
                },
            },
        ];
        materials.push(
            {
                extensions: {
                    KHR_materials_diffuse_transmission: {},
                    KHR_materials_anisotropy: {},
                },
            },
            {
                extensions: {
                    KHR_materials_diffuse_transmission: {
                        diffuseTransmissionTexture: { index: 0 },
                        diffuseTransmissionColorFactor: [0.2, 0.4],
                    },
                },
            },
        );
        for (const ior of [1.5, 1.2])
            for (const specular of [undefined, 1, 0.25])
                for (const transmission of [0, 0.5])
                    for (const volume of [false, true]) {
                        materials.push({
                            extensions: {
                                KHR_materials_ior: { ior },
                                KHR_materials_specular: {
                                    specularFactor: specular,
                                    specularColorFactor: [0.4, 0.5, 0.6],
                                    specularTexture: { index: 1 },
                                },
                                KHR_materials_transmission: {
                                    transmissionFactor: transmission,
                                },
                                KHR_materials_dispersion: { dispersion: 2 },
                                KHR_materials_diffuse_transmission: {
                                    diffuseTransmissionFactor: 0.6,
                                },
                                ...(volume
                                    ? {
                                          KHR_materials_volume: {
                                              thicknessFactor: 0.2,
                                              thicknessTexture: { index: 2 },
                                          },
                                      }
                                    : {}),
                            },
                        });
                    }
        const fixtures: object[] = [];
        for (const raw of materials) {
            const mat = JSON.parse(
                JSON.stringify({
                    _rawMatDef: raw,
                    _baseColorFactor: [0.2, 0.3, 0.4, 0.5],
                    _emissiveFactor: [0.1, 0.2, 0.3],
                    _baseColorImage: {},
                    _metallicRoughnessImage: {},
                    _normalScale: 0.6,
                    _metallicFactor: 0.7,
                    _roughnessFactor: 0.8,
                    _occlusionImage: null,
                    _occlusionTexCoord: 0,
                    _doubleSided: true,
                    _alphaMode: "MASK",
                    _alphaCutoff: 0.45,
                }),
            ) as RecordValue;
            const layers: RecordValue = {};
            const expected: RecordValue = {};
            const ctx = {
                _texture: (
                    info: { index: number } | undefined,
                    srgb: boolean,
                ) =>
                    info
                        ? execute.get(
                              lowered.functions.find(
                                  (target) => target.name === "wrapTexture",
                              )!.cpp,
                          )!({ _textureIndex: info.index, _srgb: srgb }, info)
                        : undefined,
            };
            for (const target of lowered.functions.filter(
                (target) => target.name === "applyMaterial",
            )) {
                const value = await execute.get(target.cpp)!(mat, ctx);
                expected[target.cpp] = value;
                Object.assign(layers, value);
            }
            const tex = { baseColorTexture: {}, ormTexture: {} };
            const propsTarget = lowered.functions.find(
                (target) => target.name === "assemblePbrPropsExt",
            )!;
            const props = execute.get(propsTarget.cpp)!(
                mat,
                tex,
                layers,
            ) as RecordValue;
            const optIn = lowered.functions.find(
                (target) => target.name === "applyGltfOptInPbrFeatures",
            )!;
            const uv = lowered.functions.find(
                (target) => target.name === "applyGltfUvTransform",
            )!;
            await execute.get(uv.cpp)!(props);
            await execute.get(optIn.cpp)!(props, mat);
            expected.props = props;
            for (const used of [Object.keys(raw.extensions ?? {}), []])
                for (const withWrap of [false, true])
                    for (const withSampler of [false, true]) {
                        const document = {
                            materials: [raw],
                            extensionsUsed: [
                                ...used,
                                ...(withWrap ? ["KHR_texture_transform"] : []),
                            ],
                            samplers: [
                                { magFilter: 9729, minFilter: 9729 },
                                ...(withSampler ? [{ magFilter: 9728 }] : []),
                            ],
                        };
                        const wrap = lowered.textureWrapTriggers.some(
                            (target) => execute.get(target.cpp)!(document),
                        );
                        const extended = !!execute.get(
                            "gltf_pbr_needs_extended",
                        )!(document, wrap, false);
                        const sampled = !!execute.get(
                            "gltf_pbr_needs_sampler",
                        )!(document);
                        const selectedContext = {
                            _texture: (
                                info: { index: number } | undefined,
                                srgb: boolean,
                            ) =>
                                info
                                    ? wrap
                                        ? ctx._texture(info, srgb)
                                        : {
                                              _textureIndex: info.index,
                                              _srgb: srgb,
                                          }
                                    : undefined,
                        };
                        const selected = lowered.features.flatMap(
                            (feature, index) =>
                                execute.get(feature.trigger.cpp)!(document)
                                    ? [index]
                                    : [],
                        );
                        const run = lowered.functions.find(
                            (target) =>
                                target.name === "runGltfMaterialFeatures",
                        )!;
                        const selectedLayers = await execute.get(run.cpp)!(
                            mat,
                            selected.map((index) => ({
                                applyMaterial: execute.get(
                                    lowered.features[index]!.handler.cpp,
                                )!,
                            })),
                            selectedContext,
                        );
                        const selectedProps = (await execute.get(
                            "gltf_pbr_build_material",
                        )!(
                            mat,
                            selected.map((index) => ({
                                applyMaterial: execute.get(
                                    lowered.features[index]!.handler.cpp,
                                )!,
                            })),
                            selectedContext,
                            extended,
                            sampled ? () => tex : undefined,
                        )) as RecordValue;
                        const variantProps = await execute.get(
                            "gltf_pbr_build_variant",
                        )!(
                            mat,
                            selected.map((index) => ({
                                applyMaterial: execute.get(
                                    lowered.features[index]!.handler.cpp,
                                )!,
                            })),
                            selectedContext,
                        );
                        fixtures.push({
                            mat,
                            tex,
                            document,
                            selected,
                            wrap,
                            extended,
                            sampled,
                            expected: {
                                ...expected,
                                layers: selectedLayers,
                                selectedProps,
                                variantProps,
                            },
                        });
                    }
        }
        const directory = resolve(
            `artifacts/gltf-material-properties-${variant}`,
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(
            join(directory, "cases.json"),
            JSON.stringify(
                { materials: fixtures, setup: setupCases },
                (_key, value: unknown) =>
                    value === undefined ? { __undefined: true } : value,
            ),
        );
        const source = join(directory, "check.cpp"),
            executable = join(directory, "check.exe");
        const named = (name: string) =>
            lowered.functions.find((target) => target.name === name)!.cpp;
        const loader = new GltfLowerer(context).lowerLoaderAdapter({
            animationPointerMaterials: true,
        }).source;
        writeFileSync(
            source,
            `#include <bblite/ts_runtime.hpp>
        #include <allocation-tracker.hpp>
        #include <bblite/js_data.hpp>
        #include <bblite/pal_image_canvas.hpp>
        #include <bblite/runtime.hpp>
        #include <array>
        #include <cassert>
        #include <fstream>
        #include <functional>
        #include <map>
        #include <optional>
        #include <set>
        #include <type_traits>
        namespace bbl {
            void enable_scene_transmission(Scene& scene) { scene.transmission_enabled = true; }
            using JsonArray = ts::JsonValue::Array;
            namespace upstream { struct ParsedGlbContainer {}; }
            ${cppRecord(loader, "struct BufferViewInfo {")}
            ${[
                "ts::JsonValue required(",
                "std::optional<ts::JsonValue> optional(",
                "std::size_t unsigned_value(",
                "std::string string_or(",
                "std::vector<double> double_array(",
                "std::optional<ts::JsonValue> texture_transform_value(",
                "template <typename Prepared, typename Compute> auto take_prepared(Prepared* prepared,",
                "template <typename Prepared, typename Compute> auto take_prepared(std::vector<Prepared>* prepared,",
                "template <typename Prepared, typename Compute> auto read_prepared(const Prepared* prepared,",
                "template <typename Prepared, typename Compute> auto read_prepared(const std::vector<Prepared>* prepared,",
            ]
                .map((signature) => cppFunction(loader, signature))
                .join("\n")}
            ${lowerGltfParserJson(context)}
            ${lowerGltfMaterialAssembly(context)}
            ${lowerGltfFactorBake(context.sourceFile("src/math/color.ts"))}
            ${lowerGltfMaterialTextures(context)}
            ${lowered.source}
            TextureData image_data(const ts::ArrayBuffer&, const upstream::ParsedGlbContainer&, const std::vector<BufferViewInfo>&, const JsonArray&, std::size_t index) {
                TextureData result; result.bytes = {static_cast<std::uint8_t>(index + 1)}; return result;
            }
            ${gltfMaterialProjection(true)}
            void compare(const GltfPbrValue& actual, const nlohmann::json& expected) {
                if (expected.is_object() && expected.contains("__undefined")) { assert(actual.undefined()); return; }
                assert(!actual.undefined());
                if (expected.is_null()) { assert(actual.nullish()); return; }
                if (expected.is_boolean()) { assert(actual.truthy() == expected.get<bool>()); return; }
                if (expected.is_number()) { assert(std::abs(actual.number() - expected.get<double>()) < 1e-12); return; }
                if (expected.is_string()) { assert(actual.string() == expected.get<std::string>()); return; }
                assert(actual.size() == expected.size());
                if (expected.is_array()) {
                    assert(actual.is_array());
                    for (std::size_t index = 0; index < expected.size(); ++index) compare(actual.at(double(index)), expected[index]);
                } else for (const auto& [key, value] : expected.items()) compare(actual.get(key), value);
            }
        }
        int main() {
            using namespace bbl;
            static_assert(std::is_nothrow_move_constructible_v<GltfPbrValue>);
            static_assert(std::is_nothrow_move_assignable_v<GltfPbrValue>);
            {
                auto object = GltfPbrValue::object();
                object.set("long_material_property_name", GltfPbrValue{1.0});
                const auto document = ts::json_parse(R"({"long_material_property_name":4})");
                const GltfPbrValue source{document};
                const auto before = allocation_count;
                assert(object.get("long_material_property_name").number() == 1.0);
                object.set("long_material_property_name", GltfPbrValue{2.0});
                assert(object.get("long_material_property_name").number() == 2.0);
                assert(source.get("long_material_property_name").number() == 4.0);
                object.erase("missing_long_material_property");
                object.erase("long_material_property_name");
                assert(object.get("long_material_property_name").undefined());
                assert(allocation_count == before);
            }
            {
                auto object = GltfPbrValue::object();
                object.assign("text", GltfPbrValue{});
                const GltfPbrValue text{std::string(64, 'x')};
                const auto before = allocation_count;
                object.assign("text", text);
                assert(allocation_count == before + 1);
                const auto selected = object.set("text", text);
                object.assign("text", GltfPbrValue{"replacement"});
                assert(selected.string() == text.string());
                for (std::size_t allowed = 0; allowed < 3; ++allowed) {
                    auto empty = GltfPbrValue::object();
                    const auto live = outstanding_allocations;
                    allocation_failure_at = allocation_count + allowed;
                    bool caught = false;
                    try { (void)empty.set("new", text); }
                    catch (const std::bad_alloc&) { caught = true; }
                    allocation_failure_at = std::numeric_limits<std::size_t>::max();
                    assert(caught && empty.size() == 0 && outstanding_allocations == live);
                }
            }
            {
                const auto array = GltfPbrValue::array({GltfPbrValue{1.0}, GltfPbrValue{2.0}, GltfPbrValue{3.0}});
                const auto document = ts::json_parse("[1,2,3]");
                const GltfPbrValue source{document};
                const auto storage = std::make_shared<bbl::js::NumberStorage>(std::initializer_list<double>{1.0, 2.0, 3.0});
                const GltfPbrValue native{storage};
                const auto before = allocation_count;
                for (const auto& values : {array, source, native}) {
                    assert(gltf_pbr_includes(values, GltfPbrValue{2.0}).truthy());
                    assert(!gltf_pbr_includes(values, GltfPbrValue{4.0}).truthy());
                }
                assert(allocation_count == before);
                for (const auto& values : {array, source}) {
                    const auto conversion = allocation_count;
                    const auto numbers = values.numeric_array();
                    assert(numbers->size() == 3 && (*numbers)[0] == 1.0 && (*numbers)[2] == 3.0);
                    assert(allocation_count == conversion + 2);
                }
                const auto retained = allocation_count;
                assert(native.numeric_array() == storage);
                assert(allocation_count == retained);
                const auto nan = GltfPbrValue{std::numeric_limits<double>::quiet_NaN()};
                assert(gltf_pbr_includes(GltfPbrValue::array({nan}), nan).truthy());
                const GltfPbrValue text{std::string(64, 'x')};
                const auto strings = GltfPbrValue::array({text});
                const auto scan = allocation_count;
                assert(gltf_pbr_includes(strings, text).truthy());
                assert(allocation_count == scan);
                unsigned calls = 0;
                const auto some_allocations = allocation_count;
                assert(gltf_pbr_some(array, [&](const GltfPbrValue&) { ++calls; return GltfPbrValue{true}; }).truthy());
                assert(calls == 1 && allocation_count == some_allocations);
                auto mutable_array = GltfPbrValue::array({GltfPbrValue{1.0}, GltfPbrValue{2.0}, GltfPbrValue{3.0}});
                const auto retained_array = mutable_array;
                calls = 0;
                const auto mapped = gltf_pbr_map(mutable_array, [&](GltfPbrValue value) {
                    if (++calls == 1) {
                        retained_array.set_at(1.0, GltfPbrValue{20.0});
                        retained_array.push(GltfPbrValue{99.0});
                        mutable_array = GltfPbrValue{};
                    }
                    return value;
                });
                assert(calls == 3 && mapped.size() == 3 && mapped.at(1.0).number() == 20.0);
                assert(mutable_array.undefined() && retained_array.size() == 4);
            }
            {
                const auto storage = std::make_shared<bbl::js::NumberStorage>();
                storage->push_back(1.0);
                const GltfPbrValue numbers{storage};
                numbers.set_at(0.0, GltfPbrValue{2.0});
                numbers.set_at(3.0, GltfPbrValue{4.0});
                assert(numbers.size() == 4 && numbers.at(0.0).number() == 2.0 && numbers.at(3.0).number() == 4.0);
                assert(numbers.at(1.0).undefined() && numbers.at(2.0).undefined());
                assert(numbers.elements()[1].undefined() && numbers.elements()[3].number() == 4.0);
            }
            {
                const auto live = outstanding_allocations;
                {
                    auto owner = GltfPbrValue::array({GltfPbrValue{1.0}});
                    const auto alias = owner;
                    owner = GltfPbrValue{};
                    assert(alias.at(0.0).number() == 1.0);
                }
                assert(outstanding_allocations == live);
            }
            const auto unlit_lifetime = [] {
                auto material = GltfPbrValue::object();
                auto raw = GltfPbrValue::object();
                auto extensions = GltfPbrValue::object();
                extensions.set("KHR_materials_unlit", GltfPbrValue::object());
                raw.set("extensions", extensions);
                material.set("_rawMatDef", raw);
                material.set("_baseColorFactor", GltfPbrValue::array({GltfPbrValue{0.2}, GltfPbrValue{0.3}, GltfPbrValue{0.4}, GltfPbrValue{1.0}}));
                material.set("_baseColorImage", GltfPbrValue{std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{0})});
                const auto result = ${lowered.features.find((feature) => feature.handler.module.endsWith("/gltf-ext-unlit.ts"))!.handler.cpp}(material);
                assert(result.get("_unlit").truthy());
                assert(result.get("_unlitColor").undefined());
            };
            unlit_lifetime();
            const auto live_allocations = outstanding_allocations;
            for (unsigned iteration = 0; iteration < 1000; ++iteration) unlit_lifetime();
            assert(outstanding_allocations == live_allocations);
            {
                GltfTextureCache cache;
                const auto image = std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{3});
                const auto texture = gltf_cached_material_texture(cache, image, true);
                GltfPbrValue first{texture};
                const GltfPbrValue second{gltf_cached_material_texture(cache, image, true)};
                assert(first.equals(second));
                GltfCoreMaterial supplied_core;
                supplied_core._baseColorImage = image;
                GltfPbrTextures supplied_layers;
                supplied_layers.baseColorTexture = texture;
                const GltfPbrValue default_supplied{gltf_default_pbr_textures(supplied_core, supplied_layers).baseColorTexture};
                assert(default_supplied.undefined());
                const GltfPbrValue extended_supplied{gltf_default_pbr_textures_ext(supplied_core, supplied_layers).baseColorTexture};
                assert(extended_supplied.equals(first));
                assert(extended_supplied.texture().image == image);
                GltfPbrContext upload_context;
                upload_context.upload_image = [](const GltfPbrValue& bitmap, bool srgb, const GltfPbrValue&) {
                    return GltfPbrValue{GltfMaterialTexture{bitmap.image(), srgb, std::nullopt, std::nullopt}};
                };
                const auto variant_first = gltf_pbr_variant_texture(GltfPbrValue{image}, GltfPbrValue{true}, upload_context);
                const auto variant_second = gltf_pbr_variant_texture(GltfPbrValue{image}, GltfPbrValue{true}, upload_context);
                assert(!variant_first.equals(variant_second) && !variant_first.equals(first));
                assert(variant_first.texture().image == variant_second.texture().image);
                const auto variant_textures = json_array(ts::json_parse(R"([{"source":0}])"));
                const auto texture_info = ts::json_parse(R"({"index":0})");
                GltfMaterialImageCache variant_images;
                int image_resolutions = 0;
                const auto resolve_image = [&](std::size_t index) -> GltfMaterialImage {
                    ++image_resolutions;
                    return std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{index});
                };
                const auto variant_fetch = make_gltf_variant_image_fetcher(variant_textures, variant_images, resolve_image);
                const auto core_image = make_gltf_image_fetcher(variant_textures, variant_images, resolve_image)(texture_info).get();
                assert(variant_fetch(texture_info).get() == core_image && image_resolutions == 1);
                const auto direct = [](GltfMaterialImage bitmap, bool srgb) { return GltfMaterialTexture{std::move(bitmap), srgb, std::nullopt, std::nullopt}; };
                const auto wrap = [](GltfMaterialTexture tex, const GltfPbrValue& info) { return GltfPbrValue{gltf_wrap_material_texture(std::move(tex), info.source())}; };
                const auto extension_first = gltf_variant_texture(GltfPbrValue{texture_info}, true, variant_fetch, direct, wrap);
                const auto extension_second = gltf_variant_texture(GltfPbrValue{texture_info}, true, variant_fetch, direct, wrap);
                assert(!extension_first.equals(extension_second) && image_resolutions == 1);
                assert(gltf_variant_texture({}, true, variant_fetch, direct, wrap).undefined());
                GltfSamplerContext variant_sampler(std::make_shared<const TextureSamplerState>(gltf_variant_sampler_state()));
                bool refused_sampler_lookup = false;
                try { variant_sampler.resolve(texture_info); } catch (const std::runtime_error&) { refused_sampler_lookup = true; }
                assert(refused_sampler_lookup);
                first.set("uOffset", GltfPbrValue{0.25});
                assert(second.get("uOffset").number() == 0.25);
                const GltfPbrValue linear{gltf_cached_material_texture(cache, image, false)};
                assert(!first.equals(linear));
                const auto cloned = first.clone();
                assert(!first.equals(cloned));
                cloned.set("uOffset", GltfPbrValue{0.5});
                assert(first.get("uOffset").number() == 0.25);
                assert(GltfPbrValue{cloned.texture()}.equals(cloned));
                const GltfPbrValue sampled{texture.clone()};
                assert(!sampled.equals(first));
                const GltfPbrValue factorA{gltf_base_factor_texture({1,1,1,1})};
                const GltfPbrValue factorB{gltf_base_factor_texture({1,1,1,1})};
                assert(!factorA.equals(factorB));
                auto independent = texture.clone();
                { const GltfPbrValue temporary{independent}; assert(!independent.identity->value.expired()); }
                assert(independent.identity->value.expired());
            }
            {
                const auto document = ts::json_parse(R"({"materials":[{"pbrMetallicRoughness":{"metallicRoughnessTexture":{"index":0}},"occlusionTexture":{"index":1}}],"textures":[{"source":0},{"source":1}],"images":[{},{}]})");
                GltfMaterialImageCache cache;
                const auto resolve_image = [](std::size_t index) -> GltfMaterialImage { return std::make_shared<GltfMaterialImageSource>(index); };
                const auto images = gltf_array_or_empty(document, "images");
                const auto textures = gltf_array_or_empty(document, "textures");
                const auto materials = gltf_array_or_empty(document, "materials");
                const auto core = assemble_gltf_material(materials, textures, 0, cache, resolve_image);
                const auto features = gltf_pbr_material_features(GltfPbrValue{document});
                assert(features.size() == 1);
                const auto fetcher = make_gltf_extension_image_fetcher(textures, resolve_image);
                Engine engine;
                unsigned decodes = 0;
                store_material_record(engine, build_gltf_material(core, {}, {}, {}, images, textures,
                    {}, fetcher, false, features, false, false, false, nullptr, nullptr,
                    [&](const TextureData& texture) {
                        ++decodes;
                        return texture.bytes[0] == 1 ? pal::DecodedImage{2, 1, {10,40,60,255, 14,44,66,255}}
                            : pal::DecodedImage{2, 1, {20,3,5,255, 35,9,8,255}};
                    }));
                assert(decodes == 2);
                const auto& orm = engine.materials.back().metallic_roughness_texture;
                assert(orm.rgba_width == 2 && orm.rgba_height == 1);
                assert((std::vector<std::uint8_t>(orm.bytes.begin(), orm.bytes.end()) == std::vector<std::uint8_t>{20,40,60,255, 35,44,66,255}));
                // A realm load's job composes the pairs ahead, keyed by their
                // images; the material takes the composite without decoding,
                // and a failed composition raises its own error there.
                using Pairs = std::set<std::pair<std::size_t, std::size_t>>;
                const auto document_pairs = [](const ts::JsonValue& json) {
                    return gltf_orm_composite_pairs(gltf_array_or_empty(json, "materials"), gltf_array_or_empty(json, "textures"), gltf_array_or_empty(json, "images"));
                };
                assert((document_pairs(document) == Pairs{{0, 1}}));
                const auto shared = ts::json_parse(R"({"materials":[{"pbrMetallicRoughness":{"metallicRoughnessTexture":{"index":0}},"occlusionTexture":{"index":1}}],"textures":[{"source":0},{"source":0}],"images":[{}]})");
                assert(document_pairs(shared).empty());
                const auto unassembled = ts::json_parse(R"({"materials":[{"pbrMetallicRoughness":{"metallicRoughnessTexture":{"index":0}},"occlusionTexture":{"index":1}}],"textures":[{"source":0},{"source":1}],"images":[{}]})");
                assert(document_pairs(unassembled).empty());
                const auto load_prepared = [&](GltfPreparedMaterials& prepared) {
                    store_material_record(engine, build_gltf_material(core, {}, {}, {}, images, textures,
                        {}, fetcher, false, features, false, false, false, nullptr, nullptr,
                        [&](const TextureData&) { ++decodes; return pal::DecodedImage{}; }, false, nullptr, false, &prepared));
                };
                GltfPreparedMaterials prepared;
                prepared.orm_composites[{0, 1}] = GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>{
                    std::make_shared<const pal::DecodedImage>(pal::DecodedImage{1, 1, {7, 8, 9, 255}})};
                load_prepared(prepared);
                const auto& taken = engine.materials.back().metallic_roughness_texture;
                assert(decodes == 2 && taken.rgba_width == 1 && taken.rgba_height == 1);
                assert((std::vector<std::uint8_t>(taken.bytes.begin(), taken.bytes.end()) == std::vector<std::uint8_t>{7, 8, 9, 255}));
                prepared.orm_composites[{0, 1}] = GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>::settle(
                    []() -> std::shared_ptr<const pal::DecodedImage> { throw std::runtime_error("Canvas2D composition of compressed glTF images is unsupported."); });
                std::string raised;
                try { load_prepared(prepared); } catch (const std::runtime_error& error) { raised = error.what(); }
                assert(raised == "Canvas2D composition of compressed glTF images is unsupported." && decodes == 2);
                const auto bitmap = GltfPbrValue{core._metallicRoughnessImage};
                unsigned uploads = 0;
                const auto upload = [&](GltfMaterialImage image, bool srgb, GltfMaterialSampler sampler) { ++uploads; return GltfMaterialTexture{std::move(image), srgb, std::nullopt, std::nullopt, std::move(sampler)}; };
                const auto wrap_upload = [](GltfMaterialTexture tex, const GltfPbrValue&) { return GltfPbrValue{std::move(tex)}; };
                const std::function<GltfMaterialSampler(const std::optional<ts::JsonValue>&)> no_sampler;
                const auto first = gltf_extension_upload_image(bitmap, false, GltfPbrValue{}, no_sampler, GltfMaterialSampler{}, upload, wrap_upload);
                const auto second = gltf_extension_upload_image(bitmap, false, GltfPbrValue{}, no_sampler, GltfMaterialSampler{}, upload, wrap_upload);
                assert(uploads == 2 && !first.equals(second));
                assert(first.texture().image == second.texture().image && !first.texture().srgb);
                const auto absent = GltfPbrValue::object();
                absent.set("_metallicRoughnessImage", bitmap);
                absent.set("_occlusionImage", bitmap);
                const GltfPbrContext unused_context;
                assert(gltf_pbr_gltf_ext_orm_applyMaterial(absent, unused_context).nullish());
                absent.erase("_occlusionImage");
                assert(gltf_pbr_gltf_ext_orm_applyMaterial(absent, unused_context).nullish());
            }
            nlohmann::json cases;
            std::ifstream("cases.json") >> cases;
            GltfPbrContext context;
            context.texture = [](const GltfPbrValue& info, bool srgb) {
                if (info.nullish()) return GltfPbrValue{};
                auto texture = GltfPbrValue::object();
                texture.set("_textureIndex", info.get("index"));
                texture.set("_srgb", GltfPbrValue{srgb});
                return ${named("wrapTexture")}(texture, info);
            };
            for (const auto& row : cases.at("setup")) {
                const auto document = ts::JsonValue::from_native(row.at("document"));
                const GltfPbrValue value{document};
                const auto wrap = gltf_pbr_has_texture_wrap(value);
                assert(wrap == row.at("wrap").get<bool>());
                assert(gltf_pbr_needs_extended(value, GltfPbrValue{wrap}, GltfPbrValue{false}).truthy() == row.at("extended").get<bool>());
                assert(gltf_pbr_needs_sampler(value).truthy() == row.at("sampled").get<bool>());
            }
            for (const auto& row : cases.at("materials")) {
                const auto input = ts::JsonValue::from_native(row.at("mat"));
                const auto texture_input = ts::JsonValue::from_native(row.at("tex"));
                const GltfPbrValue mat{input}, textures{texture_input};
                auto layers = GltfPbrValue::object();
                ${lowered.functions
                    .filter((target) => target.name === "applyMaterial")
                    .map(
                        (target) => `{
                    const auto value = ${target.cpp}(mat${target.contextParameter ? ", context" : ""});
                    compare(value, row.at("expected").at("${target.cpp}"));
                    layers.merge(value);
                }`,
                    )
                    .join("\n")}
                auto props = ${named("assemblePbrPropsExt")}(mat, textures, layers);
                ${named("applyGltfUvTransform")}(props);
                ${named("applyGltfOptInPbrFeatures")}(props, mat);
                compare(props, row.at("expected").at("props"));
                const auto document = ts::JsonValue::from_native(row.at("document"));
                const GltfPbrValue document_value{document};
                const auto features = gltf_pbr_material_features(document_value);
                const auto wrap = gltf_pbr_has_texture_wrap(document_value);
                const auto extended = gltf_pbr_needs_extended(document_value, GltfPbrValue{wrap}, GltfPbrValue{false}).truthy();
                const auto sampled = gltf_pbr_needs_sampler(document_value).truthy();
                assert(wrap == row.at("wrap").get<bool>() && extended == row.at("extended").get<bool>() && sampled == row.at("sampled").get<bool>());
                GltfPbrContext selected_context;
                selected_context.texture = [&](const GltfPbrValue& info, bool srgb) {
                    if (wrap || info.nullish()) return context.texture(info, srgb);
                    auto texture = GltfPbrValue::object();
                    texture.set("_textureIndex", info.get("index"));
                    texture.set("_srgb", GltfPbrValue{srgb});
                    return texture;
                };
                compare(features, row.at("selected"));
                compare(${named("runGltfMaterialFeatures")}(mat, features, selected_context), row.at("expected").at("layers"));
                selected_context.default_textures = [&](const GltfPbrValue& input_mat, const GltfPbrValue&) { assert(input_mat.equals(mat)); return textures; };
                selected_context.sampled_textures = selected_context.default_textures;
                selected_context.extended_textures = selected_context.default_textures;
                compare(gltf_pbr_build_material(mat, features, selected_context, GltfPbrValue{extended}, GltfPbrValue{sampled}),
                    row.at("expected").at("selectedProps"));
                compare(gltf_pbr_build_variant(mat, features, selected_context), row.at("expected").at("variantProps"));
                GltfCoreMaterial core;
                ${[...gltfCoreMaterialFields]
                    .map(([name, type]) => {
                        const value = `mat.get("${name}")`;
                        const expression =
                            type === "GltfMaterialImage"
                                ? `${value}.truthy() ? std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{7}) : GltfMaterialImage{}`
                                : type === "std::optional<ts::JsonValue>"
                                  ? `${value}.source()`
                                  : type === "std::vector<double>"
                                    ? `double_array(${value}.source())`
                                    : type === "std::string"
                                      ? `${value}.string()`
                                      : type === "bool"
                                        ? `${value}.truthy()`
                                        : `${value}.number()`;
                        return `core.${name} = ${expression};`;
                    })
                    .join("\n")}
                Engine engine;
                const auto source_textures = ts::JsonValue::from_native(nlohmann::json::parse(R"([{ "source": 0, "sampler": 0 },{ "source": 1, "sampler": 0 },{ "source": 2 },{ "source": 3 },{ "source": 4 },{ "source": 5 },{ "source": 6 }])"));
                const auto extension_fetcher = make_gltf_extension_image_fetcher(source_textures.as_array(),
                    [](std::size_t index) -> GltfMaterialImage { return std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{index}); });
                GltfMaterialImageCache variant_cache;
                const auto variant_fetcher = make_gltf_variant_image_fetcher(source_textures.as_array(), variant_cache,
                    [](std::size_t index) -> GltfMaterialImage { return std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{index}); });
                const auto source_samplers = gltf_array_or_empty(document, "samplers");
                for (const bool variant_material : {false, true}) {
                const bool use_sampled = variant_material ? (sampled || gltf_pbr_variant_needs_sampler(document_value, GltfPbrValue{sampled}).truthy()) : sampled;
                GltfSamplerContext sampler_context(source_textures.as_array(), source_samplers);
                if (variant_material) sampler_context.default_sampler = std::make_shared<const TextureSamplerState>(gltf_variant_sampler_state());
                store_material_record(engine, build_gltf_material(core, {}, {}, {}, JsonArray(8), source_textures.as_array(),
                    source_samplers, variant_material ? variant_fetcher : extension_fetcher, false,
                    features, extended, wrap, use_sampled, nullptr, &sampler_context, {}, variant_material));
                const auto& record = engine.materials.back();
                const auto wanted_input = ts::JsonValue::from_native(row.at("expected").at(variant_material ? "variantProps" : "selectedProps"));
                const GltfPbrValue wanted{wanted_input};
                const auto numeric = [&](const GltfPbrValue& object, const char* key, float actual, float fallback) {
                    const auto expected = object.get(key, true);
                    assert(std::abs(actual - (expected.nullish() ? fallback : static_cast<float>(expected.number()))) < 1e-6f);
                };
                numeric(wanted, "metallicFactor", static_cast<float>(record.metallic_factor), 1);
                numeric(wanted, "roughnessFactor", static_cast<float>(record.roughness_factor), 1);
                numeric(wanted, "reflectance", record.reflectance, .04f);
                numeric(wanted, "_metallicF0Factor", record.metallic_f0_factor, 1);
                numeric(wanted, "_specularWeight", record.specular_weight, 1);
                // A layer is present as the pin's own isEnabled; an absent one
                // keeps the writer defaults the record was seeded with.
                assert(record.has_clearcoat == wanted.get("_clearCoat", true).get("isEnabled", true).truthy());
                assert(record.has_sheen == wanted.get("_sheen", true).get("isEnabled", true).truthy());
                assert(record.has_iridescence == wanted.get("_iridescence", true).get("isEnabled", true).truthy());
                numeric(wanted.get("_clearCoat", true), "intensity", record.clearcoat_intensity, 1);
                numeric(wanted.get("_sheen", true), "intensity", record.sheen_intensity, 1);
                numeric(wanted.get("_iridescence", true), "indexOfRefraction", record.iridescence_index_of_refraction, 1.3f);
                numeric(wanted.get("_anisotropy", true), "intensity", record.anisotropy_intensity, 1);
                const auto anisotropy = wanted.get("_anisotropy", true).get("texture", true);
                numeric(anisotropy, "uOffset", record.anisotropy_transform.u_offset, 0);
                numeric(anisotropy, "vOffset", record.anisotropy_transform.v_offset, 0);
                numeric(anisotropy, "uScale", record.anisotropy_transform.u_scale, 1);
                numeric(anisotropy, "vScale", record.anisotropy_transform.v_scale, 1);
                numeric(anisotropy, "uAng", record.anisotropy_transform.rotation, 0);
                const auto subsurface = wanted.get("_subsurface", true);
                numeric(subsurface.get("refraction", true), "intensity", record.transmission_factor, 0);
                numeric(subsurface.get("refraction", true), "dispersion", record.dispersion, 0);
                numeric(subsurface.get("thickness", true), "max", record.thickness, 0);
                assert(record.has_subsurface == subsurface.get("translucency", true).truthy());
                if (record.has_subsurface) numeric(subsurface.get("translucency", true), "intensity", record.subsurface_intensity, 1);
                assert(record.alpha_mode == MaterialAlphaMode::mask && record.alpha_cutoff == .45f);
                const auto emission = wanted.get("_emissiveColor");
                assert(std::abs(record.emissive_factor.r - static_cast<float>(emission.at(0).number())) < 1e-6f);
                assert(std::abs(record.emissive_base_factor.r * record.emissive_strength - record.emissive_factor.r) < 1e-6f);
                if (mat.get("_rawMatDef").get("pbrMetallicRoughness").truthy()) {
                    assert(record.base_color_texture.has_image());
                    assert(record.base_color_texture.sampler.max_lod == (use_sampled ? 0.0f : texture_sampler_state(GpuSamplerDescriptor{}).max_lod));
                    assert(record.base_color_texture.sampler.max_anisotropy == (use_sampled ? 1.0f : variant_material ? ${Number(variantSamplerDefaults.maxAnisotropy)}.0f : ${Number(samplerDefaults.maxAnisotropy)}.0f));
                }
                if (record.metallic_reflectance_texture.has_image()) {
                    assert(record.metallic_reflectance_texture.sampler.max_lod == texture_sampler_state(GpuSamplerDescriptor{}).max_lod);
                    assert(record.metallic_reflectance_texture.sampler.max_anisotropy == (variant_material ? ${Number(variantSamplerDefaults.maxAnisotropy)}.0f : ${Number(samplerDefaults.maxAnisotropy)}.0f));
                }
                }
            }
        }`,
        );
        runNativeFixtureCompiler(native, [
            `/Fo:${directory}\\`,
            `/Fe:${executable}`,
            "/I",
            "test/fixtures",
            source,
        ]);
        execFileSync(executable, { cwd: directory, stdio: "pipe" });
    });

test("spec-gloss AO-only UV0 occlusion refuses cleanly during packaging and material projection", async () => {
    const specGlossFixture = (material: Record<string, unknown>) =>
        meshPlanFixture({
            asset: { version: "2.0" },
            extensionsUsed: ["KHR_materials_pbrSpecularGlossiness"],
            images: [{ uri: "ao.png" }, { uri: "sg.png" }],
            textures: [{ source: 0 }, { source: 1 }],
            materials: [material],
            nodes: [{ mesh: 0 }],
            meshes: [{ primitives: [{ material: 0 }] }],
            scenes: [{ nodes: [0] }],
        });

    const aoOnlyUv0 = specGlossFixture({
        name: "ao-only-uv0",
        occlusionTexture: { index: 0 },
        extensions: {
            KHR_materials_pbrSpecularGlossiness: {
                diffuseFactor: [1, 1, 1, 1],
                specularFactor: [0.5, 0.5, 0.5],
                glossinessFactor: 0.8,
            },
        },
    });
    const glbBytes = buildGlb(
        aoOnlyUv0.document,
        Buffer.from(
            aoOnlyUv0.bin.buffer,
            aoOnlyUv0.bin.byteOffset,
            aoOnlyUv0.bin.byteLength,
        ),
    );
    await assert.rejects(
        () => packageGltfLoadPlan(glbBytes, "spec-gloss-ao.glb"),
        (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.match(error.message, /spec-gloss-ao\.glb/);
            assert.ok(
                error.message.includes(SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED),
            );
            assert.doesNotMatch(error.message, /_device/);
            return true;
        },
    );

    // Direct materialSubjects without packageGltfLoadPlan also refuses cleanly instead of crashing on _device.
    await packageGltfMeshPlan(aoOnlyUv0.document, aoOnlyUv0.bin);
    await assert.rejects(
        () => materialSubjects(aoOnlyUv0.document),
        (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.ok(
                error.message.includes(SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED),
            );
            assert.doesNotMatch(error.message, /_device/);
            return true;
        },
    );

    // Spec-gloss with occlusion on UV1 does not repack and packages cleanly.
    const aoUv1 = specGlossFixture({
        name: "ao-uv1",
        occlusionTexture: { index: 0, texCoord: 1 },
        extensions: {
            KHR_materials_pbrSpecularGlossiness: {
                diffuseFactor: [1, 1, 1, 1],
            },
        },
    });
    const uv1Glb = buildGlb(
        aoUv1.document,
        Buffer.from(
            aoUv1.bin.buffer,
            aoUv1.bin.byteOffset,
            aoUv1.bin.byteLength,
        ),
    );
    await assert.doesNotReject(() =>
        packageGltfLoadPlan(uv1Glb, "spec-gloss-ao-uv1.glb"),
    );

    // Spec-gloss with an explicit specularGlossinessTexture does not repack and packages cleanly.
    const withSpecGlossTex = specGlossFixture({
        name: "with-sg-tex",
        occlusionTexture: { index: 0 },
        extensions: {
            KHR_materials_pbrSpecularGlossiness: {
                specularGlossinessTexture: { index: 1 },
            },
        },
    });
    const withSgGlb = buildGlb(
        withSpecGlossTex.document,
        Buffer.from(
            withSpecGlossTex.bin.buffer,
            withSpecGlossTex.bin.byteOffset,
            withSpecGlossTex.bin.byteLength,
        ),
    );
    await assert.doesNotReject(() =>
        packageGltfLoadPlan(withSgGlb, "spec-gloss-with-sg.glb"),
    );
});
