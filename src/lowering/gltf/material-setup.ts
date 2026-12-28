import ts from "typescript";
import { LoweringContext } from "../context.js";
import {
    gltfMaterialReturn,
    lowerGltfMaterialObjectFunction,
    type GltfMaterialFunction,
} from "./material-object-lowerer.js";
import { lowerGltfDefaultSampler } from "./sampler-mapping.js";
import { gltfVariantMaterialSource } from "./material-variants.js";
import { gltfBaseMaterialConstruction } from "./material-construction.js";

/** The top-level `if` whose arm imports the per-texture sampler module. */
function samplerImportGate(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
    message: string,
): ts.IfStatement {
    const gate = declaration.body!.statements.find(
        (statement): statement is ts.IfStatement =>
            ts.isIfStatement(statement) &&
            context.hasNode(
                statement.thenStatement,
                (node) =>
                    ts.isCallExpression(node) &&
                    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
                    node.arguments.length === 1 &&
                    ts.isStringLiteralLike(node.arguments[0]!) &&
                    node.arguments[0].text === "./gltf-sampler-desc.js",
            ),
    );
    return gate ?? context.contractError(declaration, message);
}

/** Document-wide material path selection from the loader's upload setup. */
export function lowerGltfMaterialSetup(
    context: LoweringContext,
    resolveCall: (name: string) => string | undefined,
): {
    source: string;
    functions: readonly GltfMaterialFunction[];
} {
    const module = "src/loader-gltf/load-gltf.ts";
    const { declaration, body: constructionBody } =
        gltfBaseMaterialConstruction(context);
    const statements = declaration.body!.statements;
    const extended = statements
        .flatMap((statement) =>
            ts.isVariableStatement(statement)
                ? [...statement.declarationList.declarations]
                : [],
        )
        .find(
            (
                variable,
            ): variable is ts.VariableDeclaration & { name: ts.Identifier } =>
                ts.isIdentifier(variable.name) &&
                variable.name.text === "_needsPbrExt",
        );
    const start = statements.findIndex(
        (statement) => statement === extended?.parent.parent,
    );
    const needsExtended = statements[start];
    const guard = statements[start + 1];
    if (!extended || !needsExtended || !guard || !ts.isIfStatement(guard))
        context.contractError(
            declaration,
            "Expected material path initialization and guard.",
        );
    const samplerGate = samplerImportGate(
        context,
        declaration,
        "Expected sampled material path selection.",
    );
    const variantModule = "src/loader-gltf/gltf-variants.ts";
    const { declaration: variantDeclaration } = context.functionDeclaration(
        variantModule,
        "loadVariantMaterials",
    );
    const variantSamplerGate = samplerImportGate(
        context,
        variantDeclaration,
        "Expected variant sampled material path selection.",
    );
    const setup = (
        name: string,
        parameters: readonly string[],
        body: readonly ts.Statement[],
        owner = declaration,
        ownerModule = module,
    ): GltfMaterialFunction => ({
        module: ownerModule,
        name,
        cpp: name,
        file: owner.getSourceFile(),
        statements: body,
        parameters: parameters.map((parameter) => ({ name: parameter })),
        sourceSymbol: owner.name!.text,
    });
    const targets = [
        setup(
            "gltf_pbr_needs_extended",
            ["json", "wrapTex", "identityTexWrap"],
            [needsExtended, guard, ...gltfMaterialReturn(extended.name)],
        ),
        setup(
            "gltf_pbr_needs_sampler",
            ["json"],
            gltfMaterialReturn(samplerGate.expression),
        ),
        setup(
            "gltf_pbr_variant_needs_sampler",
            ["json", "samplerFor"],
            gltfMaterialReturn(variantSamplerGate.expression),
            variantDeclaration,
            variantModule,
        ),
        {
            ...setup(
                "gltf_pbr_build_material",
                [
                    "mat",
                    "matExts",
                    "extCtx",
                    "_needsPbrExt",
                    "buildSampledPbrTextures",
                ],
                constructionBody.statements,
            ),
            contextParameter: "extCtx",
        },
    ];
    const variant = gltfVariantMaterialSource(context);
    targets.push(variant.upload, variant.build);
    return {
        functions: targets,
        source:
            lowerGltfDefaultSampler(context) +
            "\n" +
            lowerGltfDefaultSampler(context, true) +
            "\n" +
            targets
                .map((target) =>
                    lowerGltfMaterialObjectFunction(
                        context,
                        target,
                        resolveCall,
                        (call, lowerer) => {
                            if (
                                target === variant.upload &&
                                context.expressionMatchesShape(
                                    call.expression,
                                    "uploadTex",
                                )
                            ) {
                                if (call.arguments.length !== 5)
                                    context.contractError(
                                        call,
                                        "Expected variant texture upload arguments.",
                                    );
                                for (const [index, shape] of [
                                    [0, "engine"],
                                    [3, "sampler"],
                                    [4, "generateMipmaps"],
                                ] as const)
                                    context.assertExpressionShape(
                                        call.arguments[index]!,
                                        shape,
                                        "Variant texture upload environment",
                                    );
                                return `extCtx.upload_image(${lowerer.expression(call.arguments[1]!)}, GltfPbrValue{${lowerer.expression(call.arguments[2]!)}}.truthy(), GltfPbrValue{})`;
                            }
                            if (
                                context.expressionMatchesShape(
                                    call.expression,
                                    "_ensurePbrExt",
                                ) &&
                                call.arguments.length === 0
                            )
                                return "GltfPbrValue{true}";
                            if (
                                context.expressionMatchesShape(
                                    call.expression,
                                    "ctx._runMatExts",
                                ) ||
                                context.expressionMatchesShape(
                                    call.expression,
                                    "runMatExts",
                                )
                            ) {
                                const run = resolveCall(
                                    "runGltfMaterialFeatures",
                                );
                                if (!run || call.arguments.length !== 3)
                                    context.contractError(
                                        call,
                                        "Expected the material extension runner.",
                                    );
                                return `${run}(${call.arguments.map((argument) => lowerer.expression(argument)).join(", ")})`;
                            }
                            const builders = [
                                [
                                    "extMod.buildDefaultPbrTexturesExt",
                                    "extended_textures",
                                    [
                                        "engine",
                                        "mat",
                                        "sampler",
                                        "_generateMipmaps!",
                                        "getCachedTexture",
                                        "wrapTex",
                                        "extLayers",
                                        "samplerFor",
                                    ],
                                ],
                                [
                                    "buildDefaultPbrTexturesExt",
                                    "extended_textures",
                                    [
                                        "engine",
                                        "gltfMat",
                                        "sampler",
                                        "generateMipmaps",
                                        "getCachedTex",
                                        "wrapTex",
                                        "layers",
                                        "samplerFor",
                                    ],
                                ],
                                [
                                    "buildSampledPbrTextures",
                                    "sampled_textures",
                                    [
                                        "engine",
                                        "mat",
                                        "sampler",
                                        "_generateMipmaps!",
                                        "samplerFor!",
                                        "getCachedTexture",
                                        "extLayers",
                                    ],
                                ],
                                [
                                    "buildDefaultPbrTextures",
                                    "default_textures",
                                    [
                                        "engine",
                                        "mat",
                                        "sampler",
                                        "_generateMipmaps!",
                                        "getCachedTexture",
                                        "extLayers",
                                    ],
                                ],
                            ] as const;
                            for (const [name, member, parameters] of builders) {
                                if (
                                    !context.expressionMatchesShape(
                                        call.expression,
                                        name,
                                    )
                                )
                                    continue;
                                if (call.arguments.length !== parameters.length)
                                    context.contractError(
                                        call,
                                        "Expected material texture upload arguments.",
                                    );
                                call.arguments.forEach((argument, index) =>
                                    context.assertExpressionShape(
                                        argument,
                                        parameters[index]!,
                                        "Material texture boundary",
                                    ),
                                );
                                const layers = parameters.findIndex(
                                    (name) =>
                                        name === "extLayers" ||
                                        name === "layers",
                                );
                                return `extCtx.${member}(${lowerer.expression(call.arguments[1]!)}, ${lowerer.expression(call.arguments[layers]!)})`;
                            }
                            return undefined;
                        },
                    ),
                )
                .join("\n"),
    };
}
