import ts from "typescript";
import { LoweringContext } from "../context.js";
import {
    gltfMaterialReturn,
    lowerGltfMaterialObjectFunction,
} from "./material-object-lowerer.js";
import { gpuSamplerDescriptorMembers } from "../gpu-schema.js";

/** Project the source upload sampler through the native descriptor boundary. */
export function lowerGltfDefaultSampler(
    context: LoweringContext,
    variant = false,
): string {
    const module = variant
        ? "src/loader-gltf/gltf-variants.ts"
        : "src/loader-gltf/load-gltf.ts";
    const owner = variant ? "loadVariantMaterials" : "uploadMeshes";
    const prefix = variant ? "gltf_variant_sampler" : "gltf_default_sampler";
    const { file, declaration } = context.functionDeclaration(module, owner);
    const sampler = declaration
        .body!.statements.flatMap((statement) =>
            ts.isVariableStatement(statement)
                ? [...statement.declarationList.declarations]
                : [],
        )
        .find(
            (variable) =>
                ts.isIdentifier(variable.name) &&
                variable.name.text === "sampler",
        );
    const call = sampler?.initializer;
    if (
        !call ||
        !ts.isCallExpression(call) ||
        !context.expressionMatchesShape(
            call.expression,
            "getOrCreateSampler",
        ) ||
        call.arguments.length !== 2
    )
        context.contractError(
            declaration,
            "Expected the loader's shared sampler creation.",
        );
    const descriptor = call.arguments[1]!;
    if (!ts.isObjectLiteralExpression(descriptor))
        context.contractError(
            descriptor,
            "Expected a shared sampler descriptor.",
        );
    for (const property of descriptor.properties) {
        const name =
            ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)
                ? property.name.text
                : undefined;
        if (!gpuSamplerDescriptorMembers.has(name ?? ""))
            context.contractError(
                property,
                "Unrepresented shared sampler field.",
            );
    }
    context.assertExpressionShape(
        call.arguments[0]!,
        "engine",
        "Shared sampler engine",
    );
    return (
        lowerGltfMaterialObjectFunction(
            context,
            {
                module,
                name: `${prefix}_descriptor`,
                cpp: `${prefix}_descriptor`,
                file,
                statements: gltfMaterialReturn(descriptor),
                parameters: [],
                sourceSymbol: owner,
            },
            () => undefined,
        ) +
        `
TextureSamplerState gltf_project_sampler(const GltfPbrValue& descriptor);
[[maybe_unused]] TextureSamplerState ${prefix}_state() {
    return gltf_project_sampler(${prefix}_descriptor());
}`
    );
}
