import ts from "typescript";
import { LoweringContext } from "../context.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import type { PinnedBinding } from "../pinned-numeric-lowerer.js";

/** Source activation, image fetch and wrapping for the loader's material extension context. */
export function lowerGltfExtensionImages(
    context: LoweringContext,
    variant = false,
): string {
    const module = variant
        ? "src/loader-gltf/gltf-variants.ts"
        : "src/loader-gltf/load-gltf.ts";
    const owner = variant ? "loadVariantMaterials" : "uploadMeshes";
    const fetchName = variant ? "fetchImg" : "extFetchImg";
    const { file, declaration } = context.functionDeclaration(module, owner);
    const statements = declaration.body!.statements;
    let setup: string;
    if (variant) {
        const first = statements.findIndex(
            (statement) =>
                ts.isVariableStatement(statement) &&
                statement.declarationList.declarations.some(
                    (variable) =>
                        ts.isIdentifier(variable.name) &&
                        variable.name.text === "imageCache",
                ),
        );
        if (first < 0)
            context.contractError(
                declaration,
                "Expected extension image cache initialization.",
            );
        setup = lowerPinnedBody(file, statements.slice(first, first + 2), {
            bindings: new Map(),
            calls: new Map(),
            statement(statement, _lowerer, indent) {
                if (
                    !ts.isVariableStatement(statement) ||
                    statement.declarationList.declarations.length !== 1
                )
                    context.contractError(
                        statement,
                        "Expected extension image state.",
                    );
                const variable = statement.declarationList.declarations[0]!;
                if (!ts.isIdentifier(variable.name) || !variable.initializer)
                    context.contractError(
                        variable,
                        "Expected named extension image state.",
                    );
                const name = variable.name.text,
                    initializer = context.unwrapExpression(
                        variable.initializer,
                    );
                if (name === "imageCache") {
                    if (
                        !ts.isArrayLiteralExpression(initializer) ||
                        initializer.elements.length
                    )
                        context.contractError(
                            initializer,
                            "Expected an empty variant image cache.",
                        );
                    return [];
                }
                if (name !== fetchName)
                    context.contractError(
                        variable,
                        "Expected variant image fetch state.",
                    );
                context.assertExpressionShape(
                    initializer,
                    "makeImageFetcher(json, binChunk, baseUrl, imageCache)",
                    "Variant image environment",
                );
                return [
                    `${indent}return [&textures, &imageCache, resolve_image](const std::optional<ts::JsonValue>& info) {
                    return make_gltf_image_fetcher(textures, imageCache, resolve_image)(info);
                };`,
                ];
            },
        });
    } else {
        const decl = statements.find(
            (statement): statement is ts.VariableStatement =>
                ts.isVariableStatement(statement) &&
                statement.declarationList.declarations.length === 1 &&
                ts.isIdentifier(
                    statement.declarationList.declarations[0]!.name,
                ) &&
                statement.declarationList.declarations[0]!.name.text ===
                    fetchName,
        );
        if (!decl || decl.declarationList.declarations[0]!.initializer)
            context.contractError(
                declaration,
                "Expected lazy extension image fetcher declaration.",
            );
        setup = `    auto cache = std::make_shared<GltfMaterialImageCache>();
    return [&textures, cache = std::move(cache), resolve_image](const std::optional<ts::JsonValue>& info) {
        return make_gltf_image_fetcher(textures, *cache, resolve_image)(info);
    };`;
    }
    const variables = context.findNodes(
        declaration,
        (node): node is ts.VariableDeclaration =>
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === "extCtx",
    );
    const object =
        variables[0]?.initializer &&
        context.unwrapExpression(variables[0].initializer);
    if (
        variables.length !== 1 ||
        !object ||
        !ts.isObjectLiteralExpression(object)
    )
        context.contractError(
            declaration,
            "Expected one material extension context.",
        );
    const methods = object.properties.filter(
        (property): property is ts.MethodDeclaration =>
            ts.isMethodDeclaration(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === "_texture",
    );
    const method = methods[0];
    if (methods.length !== 1 || !method?.body || method.parameters.length !== 2)
        context.contractError(object, "Expected the extension texture method.");
    const textureBindings = new Map<string, PinnedBinding>([
        [
            fetchName,
            { cpp: "fetch_image", type: "opaque", absentCpp: "!fetch_image" },
        ],
    ]);
    method.parameters.forEach((parameter, index) => {
        if (!ts.isIdentifier(parameter.name))
            context.contractError(
                parameter,
                "Expected a named extension texture parameter.",
            );
        textureBindings.set(
            parameter.name.text,
            index
                ? { cpp: "srgb", type: "bool" }
                : { cpp: "info", type: "opaque", absentCpp: "!info.truthy()" },
        );
    });
    const body = lowerPinnedBody(file, method.body.statements, {
        bindings: textureBindings,
        calls: new Map([
            [
                "getCachedTexture",
                (args) => `cached_texture(${args.join(", ")})`,
            ],
            ["wrapTex", (args) => `wrap_texture(${args.join(", ")})`],
        ]),

        foldConditions: false,
        expression(node, lowerer) {
            if (ts.isIdentifier(node) && node.text === "undefined")
                return "GltfPbrValue{}";
            if (ts.isAwaitExpression(node))
                return `(${lowerer.expression(node.expression)}).get()`;
            if (
                ts.isCallExpression(node) &&
                (context.expressionMatchesShape(node.expression, fetchName) ||
                    (!variant &&
                        context.expressionMatchesShape(
                            node.expression,
                            `${fetchName} ??= makeImageFetcher(json, binChunk, baseUrl, [])`,
                        ))) &&
                node.arguments.length === 1
            )
                return `fetch_image((${lowerer.expression(node.arguments[0]!)}).source())`;
            if (
                variant &&
                ts.isCallExpression(node) &&
                context.expressionMatchesShape(node.expression, "uploadTex")
            ) {
                if (node.arguments.length !== 5)
                    context.contractError(
                        node,
                        "Expected variant image upload arguments.",
                    );
                for (const [index, shape] of [
                    [0, "engine"],
                    [3, "sampler"],
                    [4, "generateMipmaps"],
                ] as const)
                    context.assertExpressionShape(
                        node.arguments[index]!,
                        shape,
                        "Variant image upload environment",
                    );
                return `cached_texture(${lowerer.expression(node.arguments[1]!)}, ${lowerer.expression(node.arguments[2]!)})`;
            }
            return undefined;
        },
        statement(statement, lowerer, indent) {
            if (!ts.isVariableStatement(statement)) return undefined;
            return statement.declarationList.declarations.map((variable) => {
                if (!ts.isIdentifier(variable.name) || !variable.initializer)
                    context.contractError(
                        variable,
                        "Expected an extension image result.",
                    );
                const name = variable.name.text,
                    initial = lowerer.expression(variable.initializer);
                lowerer.bindPorts(
                    [
                        [
                            name,
                            {
                                cpp: name,
                                type: "opaque",
                                absentCpp: `!${name}`,
                            },
                        ],
                    ],
                    statement,
                );
                return `${indent}const auto ${name} = ${initial};`;
            });
        },
        returnValue: (expression, lowerer) => lowerer.expression(expression!),
    });
    const uploads = object.properties.filter(
        (property): property is ts.MethodDeclaration =>
            ts.isMethodDeclaration(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === "_uploadImage",
    );
    const upload = uploads[0];
    if (uploads.length !== 1 || !upload?.body || upload.parameters.length !== 3)
        context.contractError(
            object,
            "Expected the extension bitmap upload method.",
        );
    const uploadBindings = new Map<string, PinnedBinding>();
    const uploadNames = upload.parameters.map((parameter, index) => {
        if (!ts.isIdentifier(parameter.name))
            context.contractError(
                parameter,
                "Expected a named bitmap upload parameter.",
            );
        uploadBindings.set(
            parameter.name.text,
            index === 1
                ? { cpp: "srgb", type: "bool" }
                : {
                      cpp: index === 0 ? "bitmap" : "info",
                      type: "opaque",
                      absentCpp: `!${index === 0 ? "bitmap" : "info"}.truthy()`,
                  },
        );
        return parameter.name.text;
    });
    const uploadBody = lowerPinnedBody(file, upload.body.statements, {
        bindings: uploadBindings,
        calls: new Map([
            ["wrapTex", (args) => `wrap_texture(${args.join(", ")})`],
        ]),
        expression(node, lowerer) {
            if (
                !ts.isCallExpression(node) ||
                !context.expressionMatchesShape(node.expression, "uploadTex")
            )
                return undefined;
            if (node.arguments.length !== 5)
                context.contractError(
                    node,
                    "Expected the bitmap upload boundary.",
                );
            for (const [index, shape] of [
                [0, "engine"],
                [3, `samplerFor?.(${uploadNames[2]!}) ?? sampler`],
                [4, variant ? "generateMipmaps" : "_generateMipmaps!"],
            ] as const)
                context.assertExpressionShape(
                    node.arguments[index]!,
                    shape,
                    "Bitmap upload environment",
                );
            return `upload_image((${lowerer.expression(node.arguments[1]!)}).image(), ${lowerer.expression(node.arguments[2]!)}, sampler_for ? sampler_for(info.source()) : default_sampler)`;
        },
        returnValue: (expression, lowerer) => lowerer.expression(expression!),
    });
    const prefix = variant ? "gltf_variant" : "gltf_extension";
    return `${variant ? "" : "using GltfImageFetcher = std::function<GltfMaterialImagePromise(const std::optional<ts::JsonValue>&)>;"}
// ${context.provenance(module, owner)}
template<class ResolveImage> GltfImageFetcher make_${prefix}_image_fetcher(
    const JsonArray& textures, ${variant ? "GltfMaterialImageCache& imageCache, " : ""}ResolveImage resolve_image) {
${setup}
}
// ${context.provenance(module, owner)}
template<class CachedTexture, class WrapTexture> GltfPbrValue ${prefix}_texture(
    GltfPbrValue info, bool srgb, const GltfImageFetcher& fetch_image, CachedTexture cached_texture, WrapTexture wrap_texture) {
${body}
}
// ${context.provenance(module, owner)}
template<class SamplerFor, class UploadImage, class WrapTexture> GltfPbrValue ${prefix}_upload_image(
    GltfPbrValue bitmap, bool srgb, GltfPbrValue info,
    SamplerFor sampler_for, GltfMaterialSampler default_sampler,
    UploadImage upload_image, WrapTexture wrap_texture) {
${uploadBody}
}`;
}
