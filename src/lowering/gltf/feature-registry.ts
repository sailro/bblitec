import ts from "typescript";
import type { LoweringContext } from "../context.js";

/** One `[trigger, load]` row of the pin's optional glTF feature table. */
interface GltfRegistryRow {
    readonly row: ts.ArrayLiteralExpression;
    /** An `extensionsUsed` name or a predicate over the parsed JSON. */
    readonly trigger: ts.Expression;
    /** The pinned module the row imports. */
    readonly module: string;
}

export interface GltfFeatureRegistry {
    readonly module: string;
    readonly file: ts.SourceFile;
    /** The module's string constants, which its triggers name. */
    readonly constants: Map<string, string>;
    readonly rows: readonly GltfRegistryRow[];
}

/** The strings a module's own variables hold, by name. */
export function moduleStringConstants(
    file: ts.SourceFile,
): Map<string, string> {
    const constants = new Map<string, string>();
    for (const statement of file.statements)
        if (ts.isVariableStatement(statement))
            for (const variable of statement.declarationList.declarations)
                if (
                    ts.isIdentifier(variable.name) &&
                    variable.initializer &&
                    ts.isStringLiteralLike(variable.initializer)
                )
                    constants.set(
                        variable.name.text,
                        variable.initializer.text,
                    );
    return constants;
}

/** `gltf-feature-registry.ts#_features`: every optional glTF capability. */
export function gltfFeatureRegistry(
    context: LoweringContext,
): GltfFeatureRegistry {
    const module = "src/loader-gltf/gltf-feature-registry.ts";
    const file = context.sourceFile(module);
    const constants = moduleStringConstants(file);
    const table = context.findNodes(
        file,
        (node): node is ts.VariableDeclaration =>
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === "_features",
    )[0];
    if (!table?.initializer || !ts.isArrayLiteralExpression(table.initializer))
        context.contractError(file, "Expected a glTF feature registry.");
    const rows = table.initializer.elements.map((row): GltfRegistryRow => {
        if (!ts.isArrayLiteralExpression(row) || row.elements.length !== 2)
            context.contractError(row, "Expected a glTF feature row.");
        const [trigger, load] = [row.elements[0]!, row.elements[1]!];
        const imports = context.findNodes(
            load,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword,
        );
        let importPath: string;
        if (
            imports.length === 1 &&
            imports[0]!.arguments.length === 1 &&
            ts.isStringLiteralLike(imports[0]!.arguments[0]!)
        ) {
            importPath = imports[0]!.arguments[0].text;
            context.assertExpressionShape(
                load,
                `() => import(${JSON.stringify(importPath)})`,
                "glTF feature loader",
            );
        } else if (imports.length === 2) {
            context.assertExpressionShape(
                load,
                '(used) => (used.includes(BASISU) ? import("./gltf-ext-spec-gloss-ktx2.js") : import("./gltf-ext-spec-gloss.js"))',
                "glTF spec-gloss BasisU feature selector",
            );
            // Packaging already transcoded BasisU images, so native material
            // lowering routes the shared spec-gloss handler.
            importPath = "./gltf-ext-spec-gloss.js";
        } else {
            context.contractError(row, "Expected one glTF feature import.");
        }
        return {
            row,
            trigger,
            module: `src/loader-gltf/${importPath.replace(/^\.\//, "").replace(/\.js$/, ".ts")}`,
        };
    });
    return { module, file, constants, rows };
}

/** The `extensionsUsed` name a string trigger spells, or undefined for a predicate. */
export function gltfTriggerExtension(
    context: LoweringContext,
    trigger: ts.Expression,
    constants: ReadonlyMap<string, string>,
): string | undefined {
    const node = context.unwrapExpression(trigger);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node)) return constants.get(node.text);
    if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
        const left = gltfTriggerExtension(context, node.left, constants);
        const right = gltfTriggerExtension(context, node.right, constants);
        if (left !== undefined && right !== undefined) return left + right;
    }
    return undefined;
}
