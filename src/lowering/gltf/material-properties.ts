import ts from "typescript";
import { LoweringContext } from "../context.js";
import { moduleCppStem } from "../../cpp-literals.js";
import {
    gltfMaterialBody,
    gltfMaterialReturn,
    lowerGltfMaterialObjectFunction,
    type GltfMaterialFunction,
} from "./material-object-lowerer.js";
import {
    gltfFeatureRegistry,
    gltfTriggerExtension,
} from "./feature-registry.js";
import { gltfMaterialValueRuntime } from "./material-value-runtime.js";
import { gltfCoreMaterialFields } from "./material-assembly.js";
import { lowerGltfMaterialSetup } from "./material-setup.js";
import { lowerGltfSamplers } from "./sampler-resolver.js";
import { lowerGltfExtensionImages } from "./extension-images.js";
import { lowerGltfOrmComposition } from "./orm-composition.js";
import { lowerPbrSceneHookRegistry } from "../pbr-scene-hooks.js";

/** Shared refusal for spec-gloss materials that repack a UV0 AO-only texture. */
export const SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED =
    "glTF spec-gloss AO-only occlusion repacking is unsupported.";

const setters = [
    ["set-clearcoat", "setPbrClearCoat"],
    ["set-sheen", "setPbrSheen"],
    ["set-iridescence", "setPbrIridescence"],
    ["set-unlit", "setPbrUnlit"],
    ["set-emissive", "setPbrEmissive"],
    ["set-alpha-cutoff", "setPbrAlphaCutoff"],
    ["set-transmission", "setPbrTransmission"],
    ["set-dispersion", "setPbrDispersion"],
    ["set-metallic-reflectance", "setPbrMetallicReflectance"],
    ["enable-material-uv-transform", "enableMaterialUvTransform"],
    ["set-anisotropy", "setPbrAnisotropy"],
    ["set-subsurface", "setPbrSubsurface"],
] as const;

/** `loadGltfFeatures`'s test of a registry row whose trigger names an extension. */
function extensionMembership(context: LoweringContext, module: string) {
    const { declaration } = context.functionDeclaration(
        module,
        "loadGltfFeatures",
    );
    const loader = gltfMaterialBody(context, declaration);
    const [test] = context.findNodes(
        declaration,
        (node): node is ts.ConditionalExpression =>
            ts.isConditionalExpression(node) &&
            ts.isBinaryExpression(node.condition) &&
            ts.isTypeOfExpression(node.condition.left),
    );
    const operand =
        test &&
        ts.isBinaryExpression(test.condition) &&
        ts.isTypeOfExpression(test.condition.left)
            ? test.condition.left.expression
            : undefined;
    const used = loader.statements[0];
    if (!test || !used || !operand || !ts.isIdentifier(operand))
        return context.contractError(
            declaration,
            "Expected the glTF feature trigger test.",
        );
    context.assertExpressionShape(
        test.condition,
        `typeof ${operand.text} === "string"`,
        "glTF feature trigger kind",
    );
    const call = context.unwrapExpression(test.whenTrue);
    if (
        !ts.isCallExpression(call) ||
        !ts.isPropertyAccessExpression(call.expression) ||
        !context.expressionMatchesShape(call, `used.includes(${operand.text})`)
    )
        return context.contractError(
            test.whenTrue,
            "Expected the glTF extension membership test.",
        );
    return {
        trigger: operand.text,
        test: call,
        used: call.expression.expression,
        body: {
            file: loader.file,
            parameters: loader.parameters,
            statements: [used, ...gltfMaterialReturn(test.whenTrue)],
        },
    };
}

/** Property builders and extension setters share one object/array lowering. */
export function lowerGltfMaterialProperties(context: LoweringContext): {
    source: string;
    functions: readonly GltfMaterialFunction[];
    features: readonly {
        handler: GltfMaterialFunction;
        trigger: GltfMaterialFunction;
    }[];
    textureWrapTriggers: readonly GltfMaterialFunction[];
} {
    const functions: GltfMaterialFunction[] = [];
    const add = (module: string, name: string, method = false) => {
        const candidates = method
            ? context.findNodes(
                  context.sourceFile(module),
                  (node): node is ts.MethodDeclaration =>
                      ts.isMethodDeclaration(node) &&
                      ts.isIdentifier(node.name) &&
                      node.name.text === name,
              )
            : [];
        const declaration = method
            ? candidates[0]
            : context.functionDeclaration(module, name).declaration;
        if (!declaration || (method && candidates.length !== 1))
            context.contractError(
                context.sourceFile(module),
                "Expected one material method.",
            );
        const contextName =
            method && name === "applyMaterial"
                ? declaration.parameters[1]?.name
                : undefined;
        if (contextName && !ts.isIdentifier(contextName))
            context.contractError(
                contextName,
                "Expected a material texture context.",
            );
        const cpp = `gltf_pbr_${moduleCppStem(module)}_${name}`;
        const moduleConstants = new Map<string, string>();
        for (const statement of context.sourceFile(module).statements)
            if (ts.isVariableStatement(statement))
                for (const variable of statement.declarationList.declarations)
                    if (
                        ts.isIdentifier(variable.name) &&
                        variable.initializer &&
                        ts.isStringLiteralLike(variable.initializer)
                    )
                        moduleConstants.set(
                            variable.name.text,
                            variable.initializer.text,
                        );
        functions.push({
            module,
            name,
            cpp,
            ...gltfMaterialBody(context, declaration),
            ...(contextName ? { contextParameter: contextName.text } : {}),
            ...(moduleConstants.size ? { constants: moduleConstants } : {}),
        });
    };
    for (const [file, name] of setters)
        add(`src/material/pbr/${file}.ts`, name);
    add("src/loader-gltf/animation-pointer-ext.ts", "iorToF0Factor");
    add("src/loader-gltf/gltf-pbr-builder.ts", "getGltfBaseColorRgbFactor");
    add("src/loader-gltf/gltf-ext-uv-transform.ts", "wrapTexture", true);
    add("src/loader-gltf/gltf-pbr-builder-ext.ts", "wrapTexCoord");
    add("src/loader-gltf/gltf-pbr-builder.ts", "needsGltfEmissive");
    add("src/loader-gltf/gltf-pbr-builder.ts", "assemblePbrProps");
    add("src/loader-gltf/gltf-pbr-builder.ts", "applyGltfOptInPbrFeatures");
    add("src/loader-gltf/gltf-pbr-builder-ext.ts", "needsGltfUvTransform");
    add("src/loader-gltf/gltf-pbr-builder-ext.ts", "assemblePbrPropsExt");
    add("src/loader-gltf/gltf-pbr-builder-ext.ts", "applyGltfUvTransform");
    add("src/loader-gltf/gltf-parser.ts", "getTextureImageIndex");
    add("src/loader-gltf/gltf-parser.ts", "needsOrmComposite");
    for (const file of [
        "gltf-ext-clearcoat",
        "gltf-ext-iridescence",
        "gltf-ext-emissive-strength",
        "gltf-ext-sheen",
        "gltf-ext-anisotropy",
        "gltf-ext-diffuse-transmission",
        "gltf-ext-unlit",
        "gltf-ext-spec-gloss",
        "gltf-ext-dielectric",
        "gltf-ext-orm",
    ])
        add(`src/loader-gltf/${file}.ts`, "applyMaterial", true);
    add("src/loader-gltf/animation-pointer-basecolor.ts", "prepareMaterial");
    add(
        "src/loader-gltf/gltf-feature-animation-pointer.ts",
        "applyMaterial",
        true,
    );
    for (const target of functions.slice(-2)) {
        let sawPrevious = false;
        let sawRegistration = false;
        const statements = target.statements.filter((statement) => {
            if (target.name !== "prepareMaterial") return true;
            if (
                ts.isVariableStatement(statement) &&
                statement.declarationList.declarations.length === 1
            ) {
                const entry = statement.declarationList.declarations[0]!;
                if (
                    ts.isIdentifier(entry.name) &&
                    entry.name.text === "previous" &&
                    entry.initializer &&
                    context.expressionMatchesShape(
                        entry.initializer,
                        "mat._onMaterialCreated",
                    )
                ) {
                    sawPrevious = true;
                    return false;
                }
            }
            if (
                !ts.isExpressionStatement(statement) ||
                !ts.isBinaryExpression(statement.expression) ||
                !context.expressionMatchesShape(
                    statement.expression.left,
                    "mat._onMaterialCreated",
                )
            )
                return true;
            context.assertExpressionShape(
                statement.expression,
                "mat._onMaterialCreated = (material) => { previous?.(material); targets.push(material); }",
                "Recorded base-color material registration",
            );
            sawRegistration = true;
            // The recording loader captures this target group in the pointer plan.
            return false;
        });
        if (
            target.name === "prepareMaterial" &&
            (!sawPrevious || !sawRegistration)
        )
            context.contractError(
                target.file,
                "Expected recorded base-color material registration.",
            );
        target.statements = statements;
        target.parameters = [...target.parameters, { name: "pointerContext" }];
        target.contextParameter = "pointerContext";
    }
    const {
        module: registryModule,
        file: registry,
        constants,
        rows,
    } = gltfFeatureRegistry(context);
    const features: {
        handler: GltfMaterialFunction;
        trigger: GltfMaterialFunction;
    }[] = [];
    const textureWrapTriggers: GltfMaterialFunction[] = [];
    const membership = extensionMembership(context, registryModule);
    for (const { module, trigger: expression } of rows) {
        const handler = functions.find(
            (target) =>
                target.module === module && target.name === "applyMaterial",
        );
        const textureWrap = functions.some(
            (target) =>
                target.module === module && target.name === "wrapTexture",
        );
        if (!handler && !textureWrap) continue;
        // A row names a lowered predicate, spells one, or names an extension.
        let trigger = functions.find((target) => {
            const declared = ts.isIdentifier(expression)
                ? context.declarationOf(expression)
                : undefined;
            return (
                declared !== undefined &&
                ts.isFunctionDeclaration(declared) &&
                target.name === declared.name?.text &&
                target.module === declared.getSourceFile().fileName
            );
        });
        if (!trigger) {
            const extension = gltfTriggerExtension(
                context,
                expression,
                constants,
            );
            const name = handler
                ? `gltf_pbr_feature_${features.length}`
                : `gltf_pbr_texture_wrap_${textureWrapTriggers.length}`;
            if (extension === undefined && !ts.isArrowFunction(expression))
                context.contractError(
                    expression,
                    "Expected a material feature predicate.",
                );
            trigger = {
                module: registryModule,
                name,
                cpp: name,
                sourceSymbol: "_features",
                constants,
                ...(ts.isArrowFunction(expression)
                    ? gltfMaterialBody(context, expression)
                    : {
                          ...membership.body,
                          constants: new Map([
                              ...constants,
                              [membership.trigger, extension!],
                          ]),
                      }),
            };
            functions.push(trigger);
        }
        if (handler) features.push({ handler, trigger });
        if (textureWrap) textureWrapTriggers.push(trigger);
    }
    if (
        features.length !==
        functions.filter((target) => target.name === "applyMaterial").length
    )
        context.contractError(
            registry,
            "A lowered material handler is missing from the feature registry.",
        );
    add(registryModule, "runGltfMaterialFeatures");
    functions[functions.length - 1]!.contextParameter = "ctx";
    const bodies = functions.map((target) =>
        lowerGltfMaterialObjectFunction(
            context,
            target,
            (name) =>
                name === "repackSpecGlossOcclusion"
                    ? "gltf_pbr_repack_spec_gloss_occlusion"
                    : (
                          functions.find(
                              (candidate) =>
                                  candidate.module === target.module &&
                                  candidate.name === name,
                          ) ??
                          functions.find((candidate) => candidate.name === name)
                      )?.cpp,
            (call, lowerer) => {
                const extension = target.constants?.get(membership.trigger);
                if (extension !== undefined && call === membership.test)
                    return `gltf_pbr_includes(${lowerer.expression(membership.used)}, GltfPbrValue{${JSON.stringify(extension)}})`;
                if (
                    target.name === "prepareMaterial" &&
                    context.expressionMatchesShape(
                        call.expression,
                        "_animBaseColorDefs?.get",
                    )
                ) {
                    if (call.arguments.length !== 1)
                        context.contractError(
                            call,
                            "Expected source base-color definition membership.",
                        );
                    context.assertExpressionShape(
                        call.arguments[0]!,
                        "mat._rawMatDef",
                        "Source animation base-color owner",
                    );
                    // Registration is captured in the loader plan; only the
                    // source membership guard remains in this native body.
                    const owner = ts.findAncestor(call, ts.isFunctionLike)!;
                    context.expectShapeCount(
                        owner,
                        "targets",
                        "Source base-color target membership",
                        3,
                    );
                    context.expectShapeCount(
                        owner,
                        "!targets",
                        "Source base-color target membership guard",
                    );
                    return "GltfPbrValue{pointerContext.base_color_definition}";
                }
                if (
                    target.module ===
                        "src/loader-gltf/gltf-feature-animation-pointer.ts" &&
                    context.expressionMatchesShape(
                        call.expression,
                        "_baseColorMod?.prepareMaterial",
                    )
                ) {
                    if (call.arguments.length !== 1)
                        context.contractError(
                            call,
                            "Expected the source base-color material feature call.",
                        );
                    const handler = functions.find(
                        (target) => target.name === "prepareMaterial",
                    )!;
                    return `(pointerContext.base_color_module ? ${handler.cpp}(${lowerer.expression(call.arguments[0]!)}, pointerContext) : GltfPbrValue{})`;
                }
                if (
                    target.name === "applyGltfOptInPbrFeatures" &&
                    context.expressionMatchesShape(
                        call,
                        "mat._onMaterialCreated?.(props)",
                    )
                ) {
                    // Material identities in this callback are retained by the recorded pointer plan.
                    return "GltfPbrValue{}";
                }
                if (
                    target.module !== "src/loader-gltf/gltf-ext-orm.ts" ||
                    !context.expressionMatchesShape(
                        call.expression,
                        "compositeOrm",
                    )
                )
                    return undefined;
                if (call.arguments.length !== 2 || !target.contextParameter)
                    context.contractError(
                        call,
                        "Expected two ORM bitmaps and their image context.",
                    );
                return `gltf_pbr_composite_orm(${target.contextParameter}, ${call.arguments.map((argument) => lowerer.expression(argument)).join(", ")})`;
            },
        ),
    );
    const setup = lowerGltfMaterialSetup(
        context,
        (name) => functions.find((target) => target.name === name)?.cpp,
    );
    return {
        functions: [...functions, ...setup.functions],
        features,
        textureWrapTriggers,
        source: `${lowerPbrSceneHookRegistry(context)}
${gltfMaterialValueRuntime}
struct GltfPbrContext {
    bool base_color_module = false;
    bool base_color_definition = false;
    std::function<GltfPbrValue(const GltfPbrValue&, bool)> texture;
    std::function<GltfPbrValue(const GltfPbrValue&, bool, const GltfPbrValue&)> upload_image;
    /** compositeOrm's bitmap of a material's metallic-roughness and occlusion images. */
    std::function<std::shared_ptr<const pal::DecodedImage>(const GltfMaterialImage&, const GltfMaterialImage&)> composite_orm;
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> default_textures;
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> sampled_textures;
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> extended_textures;
};
${lowerGltfOrmComposition(context)}
/** compositeOrm over the two images \`decode\` turns into bitmaps, in the pin's order. */
template <typename Decode, typename Image>
std::shared_ptr<const pal::DecodedImage> gltf_orm_composite(const Decode& decode, const Image& mr, const Image& occ) {
    // Braced initialization sequences the decodes before composition, including
    // when a decoder specialization always refuses and no composite can run.
    return [](const std::array<pal::DecodedImage, 2>& images) {
        return std::make_shared<const pal::DecodedImage>(gltf_composite_orm(images[0], images[1]));
    }({decode(mr), decode(occ)});
}
GltfPbrValue gltf_pbr_composite_orm(const GltfPbrContext& context, const GltfPbrValue& mr, const GltfPbrValue& occ) {
    if (!context.composite_orm) throw std::runtime_error("Missing glTF bitmap decoder.");
    return GltfPbrValue{std::make_shared<GltfMaterialImageSource>(context.composite_orm(mr.image(), occ.image()))};
}
[[maybe_unused]] GltfPbrValue gltf_pbr_repack_spec_gloss_occlusion(GltfPbrValue, const GltfPbrContext&, GltfPbrValue) {
    throw std::runtime_error(${JSON.stringify(SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED)});
}
GltfPbrValue gltf_pbr_apply_feature(GltfPbrValue feature, GltfPbrValue material, const GltfPbrContext& context);
${lowerGltfExtensionImages(context)}
${lowerGltfExtensionImages(context, true)}
${bodies.join("\n")}
${setup.source}
${lowerGltfSamplers(context)}
bool gltf_pbr_has_texture_wrap(GltfPbrValue document) {
    return ${textureWrapTriggers.map((trigger) => `${trigger.cpp}(document).truthy()`).join(" || ") || "false"};
}
GltfPbrValue gltf_pbr_apply_feature(GltfPbrValue feature, GltfPbrValue material, const GltfPbrContext& context) {
${features.map(({ handler }, index) => `    if (feature.number() == ${index}.0) return ${handler.cpp}(material${handler.contextParameter ? ", context" : ""});`).join("\n")}
    throw std::runtime_error("Unknown glTF material feature.");
}
GltfPbrValue gltf_pbr_material_features(GltfPbrValue document) {
    auto result = GltfPbrValue::array({});
${features.map(({ trigger }, index) => `    if (${trigger.cpp}(document).truthy()) result.push(GltfPbrValue{${index}.0});`).join("\n")}
    return result;
}
GltfPbrValue gltf_pbr_core_value(const GltfCoreMaterial& core) {
    auto result = GltfPbrValue::object();
${[...gltfCoreMaterialFields.keys()].map((name) => `    result.set("${name}", GltfPbrValue{core.${name}});`).join("\n")}
    return result;
}
GltfCoreMaterial gltf_pbr_core_storage(const GltfPbrValue& value) {
    GltfCoreMaterial core;
${[...gltfCoreMaterialFields]
    .map(([name, type]) => {
        const access = `value.get(${JSON.stringify(name)})`;
        const expression =
            type === "std::vector<double>"
                ? `*${access}.numeric_array()`
                : type === "double"
                  ? `${access}.number()`
                  : type === "bool"
                    ? `${access}.truthy()`
                    : type === "std::string"
                      ? `${access}.string()`
                      : type === "GltfMaterialImage"
                        ? `${access}.nullish() ? GltfMaterialImage{} : ${access}.image()`
                        : `${access}.source()`;
        return `    core.${name} = ${expression};`;
    })
    .join("\n")}
    return core;
}
[[maybe_unused]] double gltf_pbr_emissive_strength(const GltfCoreMaterial& core, const GltfPbrValue& features) {
    if (!gltf_pbr_includes(features, GltfPbrValue{${features.findIndex(({ handler }) => handler.module.endsWith("/gltf-ext-emissive-strength.ts"))}.0}).truthy()) return 1.0;
    auto input = gltf_pbr_core_value(core);
    input.set("_emissiveFactor", GltfPbrValue::array({GltfPbrValue{1.0}, GltfPbrValue{1.0}, GltfPbrValue{1.0}}));
    const auto layer = gltf_pbr_gltf_ext_emissive_strength_applyMaterial(input);
    const auto color = layer.get("_emissiveColor", true);
    return color.nullish() ? 1.0 : color.at(0).number();
}`,
    };
}
