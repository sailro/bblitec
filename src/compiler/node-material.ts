import { EmissionSet } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
// Node graphs are specialized from inline objects, executed graph modules,
// or immutable packaged text with statically known local JSON edits. Native
// asset reads and source mutations remain in the generated startup code.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { pinnedLibraryRoot } from "../pinned-shader-composer.js";
import { pinnedNodeBlockDescriptor } from "../pinned-node-block-loader.js";
import { staticDocumentText } from "./static-document.js";
import { isRecord } from "../json-fields.js";
import {
    staticGraphDocument,
    type ExecutedModuleReferenceContext,
} from "./assets.js";
import {
    staticNumberValue,
    compileOptionalStaticBoolean,
    validateObjectProperties,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "./option-helpers.js";
import { babylonPackages, declaredSymbol } from "./symbols.js";
import { resolveFunctionDeclaration } from "./user-functions.js";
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
    Value,
} from "./types.js";

export interface NodeMaterialContext
    extends
        ObjectValidationContext,
        PositiveIntegerContext,
        ExecutedModuleReferenceContext,
        Pick<
            LoweringServices,
            | "checker"
            | "sceneManifest"
            | "expectObjectLiteral"
            | "objectProperty"
            | "resolveStaticExpression"
            | "compileStaticString"
            | "compileValue"
            | "dataLowerer"
            | "dataTypes"
            | "useNativeValue"
            | "compileBoolean"
            | "probeEmission"
            | "libraryGlobal"
            | "unwrap"
            | "knownValueWithoutEvaluation"
            | "expectKind"
            | "expectStaticArrayLiteral"
        > {}

/** One entry of a call's `textures`, under the binding name it is keyed by. */
interface NodeMaterialTexture {
    /** The pin's own binding name -- `options.textures` is keyed by it. */
    name: string;
    /** The `loadTexture2D` value the scene supplied for that binding. */
    texture: Value;
}

/** What one reached `parseNodeMaterialFromSnippet` call resolved to. */
export interface CompiledNodeMaterialCall {
    /** The graph's index in the composed variant table. */
    index: number;
    /** The textures the call named, in the source's own order. */
    textures: readonly NodeMaterialTexture[];
}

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
 * Resolve the pinned geometry loader or the closed custom-loader shape.
 *
 * A caller may close its bundle over a switch of block class names, with
 * each case returning only one pinned `material/node/blocks/*` module's
 * `emitter` export and the default throwing. The map, rather than executable
 * scene code, then travels to composition. Anything wider would let an
 * arbitrary callback choose graph semantics at generation and therefore
 * remains refused.
 */
export function compileBlockLoader(
    context: NodeMaterialContext,
    expression: ts.Expression | undefined,
    active: ReadonlySet<ts.Node> = new Set(),
): Pick<CompiledNodeMaterial, "blockEmitters" | "pinnedBlockLoader"> {
    if (!expression) return {};
    const known =
        context.knownValueWithoutEvaluation(expression)?.nodeBlockLoader;
    if (known) return known;
    const loader = unwrapLoaderExpression(
        context.resolveStaticExpression(expression),
    );
    if (ts.isCallExpression(loader) && ts.isIdentifier(loader.expression)) {
        if (
            context.symbols.babylonImportName(loader.expression) ===
            "createNodeMaterialBlockLoader"
        ) {
            if (loader.arguments.length !== 1)
                context.fail(
                    loader,
                    "A node block loader requires one selection array.",
                );
            const blocks = context.expectStaticArrayLiteral(
                argumentAt(loader, 0),
            );
            const names = blocks.elements.map((element) => {
                const name = ts.isIdentifier(element)
                    ? context.symbols.babylonImportName(element)
                    : undefined;
                if (!name)
                    context.fail(
                        element,
                        "A node block selection must name an exported block descriptor.",
                    );
                return name;
            });
            return {
                blockEmitters: selectedBlockEmitters(names, (message) =>
                    context.fail(loader, message),
                ),
            };
        }
        const factory = resolveFunctionDeclaration(
            context.checker,
            loader.expression,
            (node, message) => context.fail(node, message),
        );
        if (
            factory &&
            loader.arguments.length === 0 &&
            factory.parameters.length === 0 &&
            factory.body &&
            ts.isBlock(factory.body) &&
            factory.body.statements.length === 1
        ) {
            const returned = factory.body.statements[0];
            if (
                returned &&
                ts.isReturnStatement(returned) &&
                returned.expression
            ) {
                if (active.has(factory))
                    context.fail(
                        loader,
                        "Recursive node block loader factories are unsupported.",
                    );
                return compileBlockLoader(
                    context,
                    returned.expression,
                    new Set([...active, factory]),
                );
            }
        }
    }
    if (
        ts.isIdentifier(loader) &&
        context.symbols.babylonImportName(loader) ===
            PINNED_GEOMETRY_BLOCK_LOADER
    ) {
        // The pin owns both its geometry case and the registry fallback. Do
        // not turn that delegation into a scene-authored closed switch.
        return { pinnedBlockLoader: "geometry" };
    }
    const declaration = ts.isIdentifier(loader)
        ? resolveFunctionDeclaration(context.checker, loader, (node, message) =>
              context.fail(node, message),
          )
        : undefined;
    if (!declaration) {
        context.fail(
            expression,
            "A node material blockLoader must name the pinned " +
                "loadNodeBlockEmitterWithGeometry or a local closed switch " +
                "over pinned block emitter modules.",
        );
    }
    return {
        blockEmitters: closedSwitchBlockEmitters(
            context.checker,
            declaration,
            (node, message) => context.fail(node, message),
        ),
    };
}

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
 * Lower one `parseNodeMaterialFromSnippet` call to the index of the graph it
 * reached. Graphs are recorded in reach order, which is the generated node
 * variant table's index order.
 */
export function compileNodeMaterialOptions(
    context: NodeMaterialContext,
    snippetExpression: ts.Expression,
    optionsExpression: ts.Expression | undefined,
): CompiledNodeMaterialCall {
    const snippetId = context.compileStaticString(snippetExpression);
    if (snippetId !== "") {
        context.fail(
            snippetExpression,
            "A node material snippet id fetches the graph from the snippet " +
                "server at load; pass the graph through 'json' instead.",
        );
    }
    if (!optionsExpression) {
        context.fail(
            snippetExpression,
            "A node material requires its graph through 'json'.",
        );
    }
    const object = context.expectObjectLiteral(optionsExpression);
    validateObjectProperties(
        context,
        object,
        [
            "json",
            "textures",
            "shadowGenerators",
            "shadowLightIndices",
            "blockLoader",
            "hasInstances",
        ],
        "Reached node materials take an inline 'json' graph, its " +
            "'textures', its 'shadowGenerators', and a pinned geometry or " +
            "closed blockLoader, and static hasInstances flag only; skinning is not lowered.",
    );
    const jsonExpression = context.objectProperty(object, "json");
    if (!jsonExpression) {
        context.fail(
            object,
            "A node material requires its graph through 'json'.",
        );
    }
    const textures = compileTextures(
        context,
        context.objectProperty(object, "textures"),
    );
    const textureNames = textures.map((entry) => entry.name);
    const shadowLights = compileShadowLights(
        context,
        context.objectProperty(object, "shadowGenerators"),
        context.objectProperty(object, "shadowLightIndices"),
    );
    const blockLoader = compileBlockLoader(
        context,
        context.objectProperty(object, "blockLoader"),
    );
    const text = staticDocumentText(context, jsonExpression);
    const parsed: unknown = text === undefined ? undefined : JSON.parse(text);
    if (text !== undefined && !isRecord(parsed))
        context.fail(
            jsonExpression,
            "A node material JSON document must be an object.",
        );
    const document = isRecord(parsed)
        ? { kind: "literal" as const, graph: parsed }
        : staticGraphDocument(
              context,
              jsonExpression,
              "node material",
              "export-only",
          );
    const instancesExpression = context.objectProperty(object, "hasInstances");
    const hasInstances = instancesExpression
        ? compileOptionalStaticBoolean(
              context,
              instancesExpression,
              false,
              "A node material's hasInstances flag",
          )
        : undefined;
    const material: CompiledNodeMaterial =
        document.kind === "literal"
            ? {
                  kind: "literal",
                  graph: document.graph,
                  textureNames,
                  shadowLights,
                  ...blockLoader,
                  ...(hasInstances === undefined ? {} : { hasInstances }),
              }
            : {
                  kind: "module",
                  module: document.module,
                  exportName: document.exportName,
                  textureNames,
                  shadowLights,
                  ...blockLoader,
                  ...(hasInstances === undefined ? {} : { hasInstances }),
              };
    return {
        index: registerNodeMaterial(context.sceneManifest, material),
        textures,
    };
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
 * The `shadowGenerators` a call named, paired with the `scene.lights` slot
 * of each one's light.
 *
 * The pin defaults the indices to `[0, 1, ...]` when the caller omits them,
 * so a call that supplies the list is checked against the slot the generator
 * was built on and a call that omits it takes that slot. What the FILTER is
 * stays composition's to answer, off the pinned factory the generator's kind
 * names.
 */
function compileShadowLights(
    context: NodeMaterialContext,
    generatorsExpression: ts.Expression | undefined,
    indicesExpression: ts.Expression | undefined,
): NodeShadowLight[] {
    if (!generatorsExpression) {
        if (indicesExpression) {
            context.fail(
                indicesExpression,
                "A node material's shadowLightIndices names the lights of " +
                    "its shadowGenerators, which this call does not pass.",
            );
        }
        return [];
    }
    const generatorsValue = context.compileValue(generatorsExpression);
    const generators =
        generatorsValue.tupleElements ??
        generatorsValue.staticElementsOwner?.staticElements ??
        generatorsValue.staticElements;
    if (!generators)
        context.fail(
            generatorsExpression,
            "A node material's shadowGenerators requires a generation-known generator list.",
        );
    const indices = indicesExpression
        ? context.expectStaticArrayLiteral(indicesExpression).elements
        : undefined;
    if (indices && indices.length !== generators.length) {
        context.fail(
            indicesExpression!,
            "A node material's shadowLightIndices must name one light per " +
                "shadow generator.",
        );
    }
    return generators.map((value, position) => {
        context.expectKind(value, "shadow-generator", generatorsExpression);
        if (value.shadowGeneratorIndex === undefined) {
            context.fail(
                generatorsExpression,
                "A node material's shadowGenerators takes the generator a " +
                    "filter factory returned.",
            );
        }
        const named = indices?.[position];
        const lightIndex = named && staticNumberValue(context, named);
        if (named && lightIndex === undefined) {
            context.fail(
                named,
                "A node material's shadowLightIndices are compile-time " +
                    "numbers: the composed fragment names its bindings " +
                    "by the light's slot.",
            );
        }
        return nodeShadowLight(
            context.sceneManifest,
            value.shadowGeneratorIndex,
            generatorsExpression,
            lightIndex,
            (message) => context.fail(named ?? generatorsExpression, message),
        );
    });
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

/**
 * The `textures` record, read as the pin reads it: a binding name to the
 * texture that binding samples.
 *
 * The pin looks each declared binding up in this record by name
 * (`options.textures?.[tb._name]`), so what the compiler has to carry is the
 * key beside the value; which pair a name lands on is the composition's
 * answer, not this call's. A binding the graph declares and the record omits
 * is the pin's own render-time error, raised at generation here instead --
 * `src/compose-pipeline.ts` holds that check, because only the composed
 * graph knows what it declared.
 */
function compileTextures(
    context: NodeMaterialContext,
    expression: ts.Expression | undefined,
): readonly NodeMaterialTexture[] {
    if (!expression) return [];
    const record = context.compileValue(expression);
    if (record.kind === "data" && record.dataType?.kind === "struct") {
        context.useNativeValue(record);
        const access = context.dataTypes.memberAccess(record.dataType.name);
        return context.dataTypes
            .structFields(record.dataType.name, expression)
            .map((field) => {
                const texture = context.dataLowerer.leafValue(
                    `${record.cpp}${access}${field.name}`,
                    field.type,
                );
                context.expectKind(texture, "texture", expression);
                return { name: field.sourceName, texture };
            });
    }
    if (
        record.recordProperties === undefined ||
        Object.keys(record.recordMethods ?? {}).length > 0 ||
        Object.keys(record.recordGetters ?? {}).length > 0
    ) {
        context.fail(
            expression,
            "A node material's 'textures' value must be a static record of named texture properties.",
        );
    }
    return Object.entries(record.recordProperties).map(([name, texture]) => {
        context.expectKind(texture, "texture", expression);
        // File-backed images and the pin's 1x1 solid factory both normalize
        // to the FileTexture record the native node-material slots upload.
        // Pixel buffers and render attachments have independent lifetimes
        // and still refuse rather than falling into a neighbouring overload.
        if (
            texture.textureStorage !== "file" &&
            texture.textureStorage !== "solid" &&
            texture.textureStorage !== "stored" &&
            !(
                texture.dataType?.kind === "handle" &&
                texture.dataType.handle === "texture"
            )
        ) {
            context.fail(
                expression,
                "Reached node-material textures come from loadTexture2D " +
                    "or createSolidTexture2D.",
            );
        }
        return { name, texture };
    });
}
