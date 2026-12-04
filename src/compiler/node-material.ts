import { EmissionSet } from "./emission-transaction.js";
// Node graphs are specialized from inline objects, executed graph modules,
// or immutable packaged text with statically known local JSON edits. Native
// asset reads and source mutations remain in the generated startup code.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { pinnedLibraryRoot } from "../pinned-shader-composer.js";
import { pinnedNodeBlockDescriptor } from "../pinned-node-block-loader.js";
import { babylonPackages, declaredSymbol } from "./symbols.js";
import {
    argumentAt,
    stringLiteralText,
    unwrapExpression as unwrapLoaderExpression,
    type SupportedFunction,
} from "./syntax.js";
import type {
    CompiledNodeMaterial,
    NodeMaterialBlockEmitter,
    NodeShadowLight,
} from "./types.js";




/** How a recorded graph is compared, so two reaches of one share an index. */
function nodeMaterialKey(material: CompiledNodeMaterial): string {
    const document =
        material.kind === "literal"
            ? `literal:${JSON.stringify(material.graph)}`
            : `module:${material.module}#${material.exportName}`;
    return (
        `${document}|emitters:${JSON.stringify(material.blockEmitters ?? [])}` +
        `|loader:${material.pinnedBlockLoader ?? "default"}|instances:${material.hasInstances ?? false}`
    );
}

const nodeBlockModulePrefixes = babylonPackages.map(
    (packageName) => `${packageName}/`,
);
const nodeBlockModuleDirectory = "material/node/blocks";
let pinnedNodeBlockModules: ReadonlySet<string> | undefined;

/** The actual block modules shipped by the installed pinned package. */
function pinnedNodeBlockModuleInventory(): ReadonlySet<string> {
    pinnedNodeBlockModules ??= new EmissionSet(
        readdirSync(join(pinnedLibraryRoot(), nodeBlockModuleDirectory), {
            withFileTypes: true,
        })
            .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
            .map((entry) => `${nodeBlockModuleDirectory}/${entry.name}`),
    );
    return pinnedNodeBlockModules;
}

/**
 * A `createNodeMaterialBlockLoader` selection, by the block descriptors it
 * names: each one's pinned emitter, a class selected once. The entry
 * compiler's and the IR's engine reach alike.
 */
export function selectedBlockEmitters(
    names: readonly string[],
    fail: (message: string) => never,
): NodeMaterialBlockEmitter[] {
    const emitters = names.map((name) => pinnedNodeBlockDescriptor(name));
    const classes = new Set(emitters.map((emitter) => emitter.className));
    if (classes.size !== emitters.length)
        fail("A node block loader cannot select a class twice.");
    return emitters;
}

/** The pin's geometry block loader, which owns its registry fallback: a node material's `blockLoader` both pipelines take whole. */
export const PINNED_GEOMETRY_BLOCK_LOADER = "loadNodeBlockEmitterWithGeometry";


/**
 * A closed switch block loader's emitters: one class-name parameter and
 * one switch on it, each case returning one pinned `material/node/blocks`
 * module's awaited `emitter` export, its default throwing. The entry
 * compiler's and the IR's engine reach alike.
 */
export function closedSwitchBlockEmitters(
    checker: ts.TypeChecker,
    declaration: SupportedFunction,
    fail: (node: ts.Node, message: string) => never,
): NodeMaterialBlockEmitter[] {
    if (
        declaration.parameters.length !== 1 ||
        !ts.isIdentifier(declaration.parameters[0]!.name) ||
        !declaration.body ||
        !ts.isBlock(declaration.body) ||
        declaration.body.statements.length !== 1 ||
        !ts.isSwitchStatement(declaration.body.statements[0]!)
    ) {
        fail(
            declaration,
            "A node material blockLoader is one parameter and one closed " +
                "switch statement.",
        );
    }
    const parameter = declaration.parameters[0]!.name;
    const statement = declaration.body.statements[0];
    const discriminant = unwrapLoaderExpression(statement.expression);
    if (
        !ts.isIdentifier(discriminant) ||
        declaredSymbol(checker, discriminant) !==
            declaredSymbol(checker, parameter)
    ) {
        fail(
            statement.expression,
            "A node material blockLoader switch must dispatch on its class " +
                "name parameter.",
        );
    }

    const emitters: NodeMaterialBlockEmitter[] = [];
    const classNames = new EmissionSet<string>();
    let hasRefusingDefault = false;
    for (const clause of statement.caseBlock.clauses) {
        if (ts.isDefaultClause(clause)) {
            if (
                hasRefusingDefault ||
                clause.statements.length !== 1 ||
                !ts.isThrowStatement(clause.statements[0]!)
            ) {
                fail(
                    clause,
                    "A node material blockLoader default arm must contain " +
                        "one throw statement.",
                );
            }
            hasRefusingDefault = true;
            continue;
        }
        if (
            !ts.isStringLiteralLike(clause.expression) ||
            clause.statements.length !== 1 ||
            !ts.isReturnStatement(clause.statements[0]!) ||
            !clause.statements[0].expression
        ) {
            fail(
                clause,
                "Each node material blockLoader case must return one pinned " +
                    "block emitter.",
            );
        }
        const className = clause.expression.text;
        if (classNames.has(className)) {
            fail(
                clause.expression,
                `A node material blockLoader repeats '${className}'.`,
            );
        }
        classNames.add(className);

        const returned = unwrapLoaderExpression(
            clause.statements[0].expression,
        );
        if (
            !ts.isPropertyAccessExpression(returned) ||
            returned.name.text !== "emitter"
        ) {
            fail(
                returned,
                "A node material blockLoader case returns only a pinned " +
                    "material/node/blocks module's emitter export.",
            );
        }
        const awaited = unwrapLoaderExpression(returned.expression);
        if (!ts.isAwaitExpression(awaited)) {
            fail(
                awaited,
                "A node material blockLoader case must await its pinned " +
                    "block module import.",
            );
        }
        const imported = unwrapLoaderExpression(awaited.expression);
        const specifierNode =
            ts.isCallExpression(imported) &&
            imported.expression.kind === ts.SyntaxKind.ImportKeyword &&
            imported.arguments.length === 1
                ? argumentAt(imported, 0)
                : undefined;
        const specifier = specifierNode && stringLiteralText(specifierNode);
        if (specifierNode === undefined || specifier === undefined) {
            fail(
                imported,
                "A node material blockLoader case must dynamically import " +
                    "one pinned block module.",
            );
        }
        const prefix = nodeBlockModulePrefixes.find((candidate) =>
            specifier.startsWith(candidate),
        );
        const module = prefix ? specifier.slice(prefix.length) : "";
        if (!/^material\/node\/blocks\/[a-z0-9][a-z0-9-]*\.js$/.test(module)) {
            fail(
                specifierNode,
                "A node material blockLoader may import only the pinned " +
                    "material/node/blocks emitter modules.",
            );
        }
        if (!pinnedNodeBlockModuleInventory().has(module)) {
            fail(
                specifierNode,
                `A node material blockLoader module '${specifier}' does ` +
                    "not exist in the pinned material/node/blocks inventory.",
            );
        }
        emitters.push({ className, module });
    }
    if (!hasRefusingDefault) {
        fail(
            statement.caseBlock,
            "A node material blockLoader switch requires a refusing default " +
                "arm.",
        );
    }
    if (emitters.length === 0) {
        fail(
            statement.caseBlock,
            "A node material blockLoader switch must map at least one class " +
                "to a pinned block emitter.",
        );
    }
    return emitters;
}


/**
 * A reached node material's index in the composed variant table: the
 * entry compiler's and the IR's engine reach alike. Two calls naming the
 * same document compose one module and one variant, so a repeat reach
 * returns the first index; inputs belong to each material owner, and the
 * graph's shader can be shared even when callers initialize different
 * subsets of its slots. Linear over the reached list, which no scene grows
 * past a handful.
 */
export function registerNodeMaterial(
    manifest: { readonly reachedNodeMaterials: CompiledNodeMaterial[] },
    material: CompiledNodeMaterial,
): number {
    const key = nodeMaterialKey(material);
    const existing = manifest.reachedNodeMaterials.findIndex(
        (candidate) => nodeMaterialKey(candidate) === key,
    );
    if (existing >= 0) return existing;
    manifest.reachedNodeMaterials.push(material);
    return manifest.reachedNodeMaterials.length - 1;
}


/**
 * A node material's shadow generator, paired with the `scene.lights` slot
 * of its light. A call that names the slot (`named`) is checked against
 * the one the generator was built on; a call that omits the list takes the
 * pin's own `[0, 1, ...]` default, which for a reached scene IS that slot
 * -- so only a stated disagreement can fail here. The entry compiler's and
 * the IR's engine reach alike.
 */
export function nodeShadowLight(
    sceneManifest: {
        shadowGeneratorLight(
            index: number,
            node: ts.Node,
        ): { lightIndex: number };
    },
    generatorIndex: number,
    site: ts.Node,
    named: number | undefined,
    fail: (message: string) => never,
): NodeShadowLight {
    const { lightIndex } = sceneManifest.shadowGeneratorLight(
        generatorIndex,
        site,
    );
    if (named !== undefined && named !== lightIndex)
        fail(
            `A node material names light ${named} for a shadow generator ` +
                `built on light ${lightIndex}; the composed fragment binds ` +
                "by that slot.",
        );
    return { lightIndex, generatorIndex };
}

