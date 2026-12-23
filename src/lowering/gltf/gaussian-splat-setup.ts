import ts from "typescript";
import type { LoweringContext } from "../context.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import {
    collectionBinding,
    type PinnedBinding,
} from "../pinned-numeric-lowerer.js";
import { recordAt } from "../../compiler/record-access.js";
import { sameSource } from "../../compiler/syntax.js";

/** Source scene setup over prepared row buffers and the synchronous native upload. */
export function lowerGltfGaussianSplatSetup(context: LoweringContext): string {
    const module = "src/loader-gltf/gltf-feature-gaussian-splatting.ts";
    const { file, declaration } = context.methodDeclaration(
        module,
        "feature.applyAsset",
    );
    const setup = context.unwrapExpression(
        context.variableInitializer(declaration, "sceneSetup"),
    );
    if (!ts.isArrowFunction(setup) || !ts.isBlock(setup.body))
        context.contractError(
            declaration,
            "Expected the Gaussian-splat scene setup body.",
        );
    const statements = setup.body.statements;
    if (statements.length < 4)
        context.contractError(
            setup,
            "Expected Gaussian-splat attachment loop and deferred async tail.",
        );
    context.assertStatementShapes(
        setup,
        [statements[0]!],
        "const pending: Promise<GaussianSplattingMesh>[] = [];",
        "Gaussian-splat pending batch declaration",
    );
    context.assertStatementShapes(
        setup,
        [statements[2]!],
        "ready.push(...pending);",
        "Gaussian-splat ready batch publication",
    );
    // The trailing statements track browser-async Promise cancellation,
    // _deferredBuilders and _beforeRender error reporting; native attachment is
    // synchronous and propagates errors directly.
    const asyncTail = statements.slice(3);
    context.assertStatementShapes(
        setup,
        [asyncTail[0]!],
        "let removed = false;",
        "Gaussian-splat async cancellation guard",
    );
    const tailHas = (shape: string) =>
        asyncTail.some((statement) =>
            context.hasNode(
                statement,
                (node) =>
                    ts.isExpression(node) &&
                    context.expressionMatchesShape(node, shape),
            ),
        );
    if (
        !tailHas("_registerAssetContainerSceneCleanup") ||
        !tailHas("scene._deferredBuilders.push(builder)")
    )
        context.contractError(
            setup,
            "Expected Gaussian-splat deferred-builder async cleanup boundary.",
        );
    const body = lowerPinnedBody(file, [statements[1]!], {
        bindings: new Map<string, PinnedBinding>([
            ["mesh", { cpp: "mesh", type: "opaque" }],
            [
                "Math.PI",
                { cpp: String(Math.PI), type: "scalar", staticNumber: Math.PI },
            ],
            ["prepared", collectionBinding("prepared")],
        ]),
        calls: new Map(),
        returnValue: (value, lowerer) =>
            value ? lowerer.expression(value) : "",
        statement(statement, lowerer, indent) {
            if (!ts.isExpressionStatement(statement)) return undefined;
            const expression = context.unwrapExpression(statement.expression);
            if (
                ts.isBinaryExpression(expression) &&
                expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(expression.left) &&
                context.expressionMatchesShape(
                    expression.left.expression,
                    "mesh.rotation",
                )
            ) {
                const lane = expression.left.name.text;
                if (!["x", "y", "z"].includes(lane))
                    context.contractError(
                        expression.left,
                        "Unrepresented splat rotation member.",
                    );
                return [
                    `${indent}${recordAt("scene.engine->splat_meshes", "mesh")}.rotation.${lane} = static_cast<float>(${lowerer.expression(expression.right)});`,
                ];
            }
            if (
                !ts.isCallExpression(expression) ||
                !context.expressionMatchesShape(
                    expression.expression,
                    "pending.push",
                )
            )
                return undefined;
            const then = expression.arguments[0];
            if (
                expression.arguments.length !== 1 ||
                !then ||
                !ts.isCallExpression(then) ||
                !ts.isPropertyAccessExpression(then.expression) ||
                then.expression.name.text !== "then" ||
                then.arguments.length !== 1
            )
                context.contractError(
                    expression,
                    "Expected one Gaussian-splat upload continuation.",
                );
            context.assertExpressionShape(
                then.expression.expression,
                "attachParsedSplat(scene, item.name, { data: item.buffer })",
                "Gaussian-splat upload boundary",
            );
            const callback = then.arguments[0]!;
            if (
                !ts.isArrowFunction(callback) ||
                callback.parameters.length !== 1 ||
                !sameSource(callback.parameters[0]!.name, "mesh") ||
                !ts.isBlock(callback.body)
            )
                context.contractError(
                    callback,
                    "Expected the Gaussian-splat rotation continuation.",
                );
            lowerer.bindPorts(
                [["mesh", { cpp: "mesh", type: "opaque" }]],
                callback.body,
            );
            return [
                `${indent}container.gaussian_splats.push_back([&] {`,
                `${indent}    const auto mesh = attach(scene, item);`,
                ...lowerer.statements(
                    callback.body.statements,
                    indent + "    ",
                ),
                `${indent}}());`,
            ];
        },
    });
    return `// ${context.provenance(module, "feature")}
template <typename Prepared, typename Attach>
void setup_gltf_gaussian_splats(Scene& scene, AssetRecord& container, const Prepared& prepared, const Attach& attach) {
${body}
}
`;
}
