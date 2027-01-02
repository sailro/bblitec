import ts from "typescript";
import { LoweringContext } from "../context.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import { gltfJsonPath } from "./shared.js";

/** JSON storage bridges and the pin's alternate texture-source selection. */
export function lowerGltfParserJson(context: LoweringContext): string {
    const module = "src/loader-gltf/gltf-parser.ts";
    const { file, declaration } = context.functionDeclaration(
        module,
        "getTextureImageIndex",
    );
    const parameter = declaration.parameters[0]?.name;
    if (
        declaration.parameters.length !== 1 ||
        !parameter ||
        !ts.isIdentifier(parameter)
    )
        context.contractError(
            declaration,
            "Expected the glTF texture parameter.",
        );
    const path = (expression: ts.Expression): string | undefined =>
        gltfJsonPath(expression, (name) =>
            name === parameter.text ? "texture" : undefined,
        );
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map(),
        calls: new Map(),
        expression(node, lowerer) {
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
            ) {
                const left = path(node.left);
                if (left)
                    return `(${left} ? ${lowerer.expression(node.left)} : ${lowerer.expression(node.right)})`;
            }
            const property = path(node);
            return property ? `gltf_json_number(${property})` : undefined;
        },
        returnValue: (value, lowerer) =>
            `gltf_checked_index(${lowerer.expression(value!)})`,
    });
    return `// ${context.provenance(module, "getTextureImageIndex")}
std::size_t texture_image_index(const ts::JsonValue& texture) {
${body}
}`;
}
