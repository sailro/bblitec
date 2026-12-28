import ts from "typescript";
import type { JsonObject } from "./json-fields.js";
import { gltfFeatureModules, pinnedGltfFeatureId } from "./gltf-mesh-plan.js";
import {
    type LoweringContext,
    sharedPinnedContext,
    unexportedDeclarationText,
} from "./lowering/context.js";
import { gltfFeatureRegistry } from "./lowering/gltf/feature-registry.js";
import {
    createJavaScriptFunction,
    stripAsyncAndAwait,
    transpileCommonJs,
} from "./typescript-transpile.js";

type GltfFeatureSelection = (document: JsonObject) => boolean;
let thinInstances: GltfFeatureSelection | undefined;

/** Run the pinned loader gate and registry selection before entry projection. */
export function pinnedGltfThinInstanceSelection(
    source?: LoweringContext,
): GltfFeatureSelection {
    if (!source && thinInstances) return thinInstances;
    const context: LoweringContext = source ?? sharedPinnedContext();
    const { module, file, rows } = gltfFeatureRegistry(context);
    const [row, repeated] = rows.filter(
        (candidate) => candidate.module === gltfFeatureModules.gpuInstancing,
    );
    if (!row || repeated)
        context.contractError(
            repeated?.row ?? file,
            "Expected one glTF thin-instance registry row.",
        );
    const { trigger } = row;
    if (!ts.isStringLiteralLike(trigger))
        context.contractError(
            trigger,
            "Expected the pinned glTF thin-instance extension trigger.",
        );
    const id = pinnedGltfFeatureId(context, gltfFeatureModules.gpuInstancing);
    const loaderModule = "src/loader-gltf/load-gltf.ts";
    const loader = context.sourceFile(loaderModule);
    const load = context.functionDeclaration(
        loaderModule,
        "loadGltf",
    ).declaration;
    const statements = load.body!.statements;
    const discovery = statements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (declaration) =>
                    ts.isIdentifier(declaration.name) &&
                    declaration.name.text === "featureRegistry",
            ),
    );
    const features = statements[discovery + 1];
    if (
        discovery < 0 ||
        !features ||
        !ts.isVariableStatement(features) ||
        features.declarationList.declarations.length !== 1 ||
        features.declarationList.declarations[0]!.name.getText(loader) !==
            "features"
    )
        context.contractError(
            load,
            "Expected the glTF registry discovery boundary.",
        );
    const declarations = [
        [loaderModule, "assetUsesGltfFeatures"],
        ["src/loader-gltf/gltf-parser.ts", "anyPrimitive"],
        ["src/loader-gltf/gltf-parser.ts", "needsOrmComposite"],
        ["src/loader-gltf/gltf-parser.ts", "getTextureImageIndex"],
        ["src/math/mat4-determinant3.ts", "mat4Determinant3"],
        [module, "loadGltfFeatures"],
    ] as const;
    // Imports carry only feature identity here. Promise.all transports this
    // already available row synchronously; both source predicates run intact.
    const selection = createJavaScriptFunction(
        "Promise",
        stripAsyncAndAwait(
            transpileCommonJs(
                [
                    `const _features = [[${trigger.getText(file)}, () => ({default: {id: ${JSON.stringify(id)}}})]];`,
                    ...declarations.map(([path, name]) =>
                        unexportedDeclarationText(
                            context.functionDeclaration(path, name).declaration,
                        ),
                    ),
                    "function importGltfFeatureRegistry() { return {loadGltfFeatures}; }",
                    "return function select(json) {",
                    ...statements
                        .slice(discovery, discovery + 2)
                        .map((statement) => statement.getText(loader)),
                    `return features.some(feature => feature.id === ${JSON.stringify(id)});`,
                    "};",
                ].join("\n"),
                module,
            ),
        ),
    )({ all: (values: unknown[]) => values });
    if (typeof selection !== "function")
        context.contractError(
            load,
            "Expected a callable glTF feature selection.",
        );
    const result = selection as GltfFeatureSelection;
    if (!source) thinInstances = result;
    return result;
}
