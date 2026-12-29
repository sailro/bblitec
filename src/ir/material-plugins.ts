/**
 * A material's `plugins` list folded directly from the IR pipeline
 * (`foldMaterialPluginList`): plugins are object literals written inline,
 * returned by a local factory, held by module constants only plugin stores
 * read, or resolved through `pluginSite` on a creation's `plugins` list.
 * Custom code runs closed (`closedRunContext`), textures and uniform writers
 * are validated directly against the TypeChecker and IR generation values,
 * and the run calls `bindTextures` and `writeUbo` on the plugin object itself
 * (`pluginListAttachCpp`).
 */
import ts from "typescript";
import {
    executeApplicationFunction,
    type ExecutedArgument,
} from "../compiler/executed-application-function.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { LIBRARY_CALL_FACTS } from "../compiler/library-call-facts.js";
import type { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import {
    declaredSymbol,
    namedMember,
    resolvedSymbol,
    sameReference,
} from "../compiler/symbols.js";
import {
    isConstDeclaration,
    isSuspensionPoint,
    objectProperty,
    propertyKey,
    unwrapExpression,
    yieldedOperands,
} from "../compiler/syntax.js";
import { holdsOnly, unionMembers } from "../compiler/type-facts.js";
import type { ObjectFacts } from "../compiler/types.js";
import { tryResolveFunctionDeclaration } from "../compiler/user-functions.js";
import { isPbrMaterialValue } from "../compiler/values/model.js";
import { writable } from "../compiler/writable.js";
import { stringLiteral } from "../cpp-literals.js";
import { LoweringContext, sharedPinnedContext } from "../lowering/context.js";
import {
    materialPluginOrder,
    type MaterialPluginManifest,
    type MaterialPluginSamplerManifest,
    type MaterialPluginUniformManifest,
    type MaterialPluginVaryingManifest,
} from "../pinned-material-plugins.js";
import { standardBuiltinBindingNames } from "../pinned-standard-variants.js";
import {
    generationValue,
    jsonArgument,
    localInitializer,
    objectField,
    programCallee,
    returnedLast,
    unview,
    UNKNOWN_AT_GENERATION,
    withPathValues,
    type GenerationValue,
} from "./engine.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";
import { refuse } from "./refusal.js";
import { closedRunContext } from "./shader-builders.js";
import { walker, walkFunction } from "./walk.js";

/** Which family's bind path the material a plugin attaches to takes. */
export type MaterialPluginFamily = "standard" | "pbr";

/**
 * The family whose bridge reads a material's `plugins`, or undefined
 * (`MATERIAL_PLUGIN_FAMILY_REFUSAL`).
 */
export function materialPluginFamily(
    target: ObjectFacts,
): MaterialPluginFamily | undefined {
    if (isPbrMaterialValue(target)) return "pbr";
    return target.standardMaterial ? "standard" : undefined;
}

export const MATERIAL_PLUGIN_FAMILY_REFUSAL =
    "Material plugins attach to a PBR or a Standard " +
    "material: the pin's two bridges are the only " +
    "readers, and its Standard one filters on the " +
    "material's own group builder, so a plugin on any " +
    "other family composes nothing upstream either.";

/** A folded `material.plugins = [...]` right-hand side. */
export interface FoldedMaterialPlugins {
    /** The plugin list, in the order the scene wrote it. */
    manifests: readonly MaterialPluginManifest[];
    /** Whether each plugin, in the scene's order, has a uniform writer. */
    writesUniforms: readonly boolean[];
}

/**
 * `material.plugins = [...]` of a folded list: the records the list
 * composes (a PBR material's signature, on its scene row or as a state
 * write; a Standard material's plugin index, which the material then
 * carries to its meshes), and the signature or index its native attach
 * (`materialPluginsAttachCpp`) names. The target keeps the list, which a
 * later append grows.
 */
export function recordMaterialPluginList(
    sceneManifest: Pick<
        SceneManifestRecorder,
        | "pbrPluginSignature"
        | "recordScenePbrPlugins"
        | "recordPbrStateWrite"
        | "recordStandardMaterialPlugins"
    >,
    target: ObjectFacts,
    plugins: FoldedMaterialPlugins,
): number {
    writable(target).pluginList = plugins;
    if (isPbrMaterialValue(target)) {
        const signature = sceneManifest.pbrPluginSignature(plugins.manifests);
        // A scene material's list composes into its own row; another
        // material's moves it to the row composed for that list.
        if (target.scenePbrMaterialIndex !== undefined)
            sceneManifest.recordScenePbrPlugins(
                plugins.manifests,
                target.scenePbrMaterialIndex,
            );
        else
            sceneManifest.recordPbrStateWrite(target, {
                pluginSignature: signature,
            });
        return signature;
    }
    const index = sceneManifest.recordStandardMaterialPlugins(
        plugins.manifests,
        target.standardMaterialInput ?? {},
    );
    writable(target).standardMaterialPluginIndex = index;
    return index;
}

/**
 * The native attach of a material's plugin list: its signature or index. A
 * list appended to the material's own keeps what its earlier plugins bound.
 */
export function materialPluginsAttachCpp(
    engine: string,
    material: string,
    signature: number,
    appended = false,
): string {
    return `bbl::${appended ? "set_material_plugin_signature" : "set_material_plugins"}(${engine}, ${material}, static_cast<std::uint8_t>(${signature}));`;
}

/**
 * The plugin object a list element is: an object literal, and the factory
 * call whose function declares it, if any.
 */
export interface PluginSite {
    readonly object: IrExpression & { kind: "object" };
    readonly factory?: {
        readonly fn: IrFunction;
        readonly call: IrExpression & { kind: "call" };
    };
}

/**
 * The plugin object a value is: through locals never reassigned (a
 * parameter at what `argumentOf` binds it), record fields, and the one
 * value a program function returns last; undefined for another value.
 */
export function pluginSite(
    element: IrExpression,
    argumentOf: (parameter: IrLocal) => IrExpression | undefined,
): PluginSite | undefined {
    const calls: (IrExpression & { kind: "call" })[] = [];
    const seen = new Set<IrExpression>();
    const objectOf = (
        expression: IrExpression,
    ): (IrExpression & { kind: "object" }) | undefined => {
        const value = unview(expression);
        if (seen.has(value)) return undefined;
        seen.add(value);
        switch (value.kind) {
            case "object":
                return value;
            case "local": {
                if (value.local.reassigned) return undefined;
                const held =
                    argumentOf(value.local) ?? localInitializer(value.local);
                return held && objectOf(held);
            }
            case "property": {
                const holder = objectOf(value.object);
                const field = holder && objectField(holder, value.name);
                return field && objectOf(field);
            }
            case "call": {
                const fn = programCallee(value);
                const shape =
                    fn && !fn.async && !fn.generator
                        ? returnedLast(fn)
                        : undefined;
                if (!shape) return undefined;
                calls.push(value);
                return objectOf(shape.returned);
            }
            default:
                return undefined;
        }
    };
    const object = objectOf(element);
    if (!object) return undefined;
    // The call whose function declares the object binds its parameters.
    const call = calls.find((each) => {
        const fn = programCallee(each);
        return fn !== undefined && declares(fn, object);
    });
    const fn = call && programCallee(call);
    return fn && call ? { object, factory: { fn, call } } : { object };
}

/**
 * A plugin of a folded list whose members the run calls on its object: its
 * index in the list, the sampler pairs its `bindTextures` fills, and
 * whether it writes uniforms (`writeUbo`).
 */
export interface RunTimePluginMember {
    readonly index: number;
    readonly samplers: readonly {
        readonly texture: string;
        readonly sampler: string;
    }[];
    readonly writes: boolean;
    /**
     * Of a plugin appended ahead of the material's own in the pin's plugin
     * order: the textures and the uniform writers before its own.
     */
    readonly before?: { readonly textures: number; readonly writers: number };
}

/** The plugins of a folded list whose members the run calls, in the pin's plugin order. */
export function runTimePluginMembers(
    folded: Pick<FoldedMaterialPlugins, "manifests" | "writesUniforms">,
): readonly RunTimePluginMember[] {
    return materialPluginOrder(folded.manifests).flatMap((index) => {
        const samplers = folded.manifests[index]?.samplers ?? [];
        const writes = folded.writesUniforms[index] === true;
        return samplers.length > 0 || writes
            ? [{ index, samplers, writes }]
            : [];
    });
}

/**
 * The members the run calls of the plugins `added` appends to `existing`, by
 * their index in `added`, each placed where the pin's order of the whole list
 * puts it.
 */
export function appendedPluginMembers(
    existing: FoldedMaterialPlugins,
    added: FoldedMaterialPlugins,
): readonly RunTimePluginMember[] {
    const own = existing.manifests.length;
    const members = runTimePluginMembers(appendedPlugins(existing, added));
    const last = members.reduce(
        (found, { index }, position) => (index < own ? position : found),
        -1,
    );
    let textures = 0;
    let writers = 0;
    return members.flatMap((member, position) => {
        const before = { textures, writers };
        textures += member.samplers.length;
        writers += member.writes ? 1 : 0;
        return member.index < own
            ? []
            : [
                  {
                      ...member,
                      index: member.index - own,
                      ...(position < last ? { before } : {}),
                  },
              ];
    });
}

/** The list `added` appended to `existing` makes. */
export function appendedPlugins(
    existing: FoldedMaterialPlugins,
    added: FoldedMaterialPlugins,
): FoldedMaterialPlugins {
    return {
        manifests: [...existing.manifests, ...added.manifests],
        writesUniforms: [...existing.writesUniforms, ...added.writesUniforms],
    };
}

/**
 * A folded list's native attach on `material` (`materialPluginsAttachCpp`),
 * then each member the run calls on the plugin objects the list `list`
 * (a `bbl::ir::Value`) holds: the textures its `bindTextures` binds,
 * each filling the sampler pair declared at its position, and its uniform
 * writer.
 */
export function pluginListAttachCpp(
    engine: string,
    material: string,
    signature: number,
    members: readonly RunTimePluginMember[],
    list: string,
    appended = false,
): string {
    return [
        materialPluginsAttachCpp(engine, material, signature, appended),
        ...members.flatMap(({ index, samplers, writes, before }) => {
            const plugin = `bbl::ir::element(${list}, ${index}.0)`;
            return [
                ...(samplers.length > 0
                    ? [
                          `bbl::ir::add_material_plugin_bound_textures(${engine}, ${material}, ${plugin}, {${samplers
                              .map(
                                  (each) =>
                                      `{${stringLiteral(each.texture)}, ${stringLiteral(each.sampler)}}`,
                              )
                              .join(
                                  ", ",
                              )}}${before ? `, ${before.textures}` : ""});`,
                      ]
                    : []),
                ...(writes
                    ? [
                          `bbl::ir::add_material_plugin_writer(${engine}, ${material}, ${plugin}${before ? `, ${before.writers}` : ""});`,
                      ]
                    : []),
            ];
        }),
    ].join(" ");
}

/** IR-native context for folding a material's plugin list. */
export interface MaterialPluginFold {
    readonly checker: ts.TypeChecker;
    readonly program: IrProgram;
    resolve(expression: ts.Expression): ts.Expression;
    knownValue(
        expression: ts.Expression,
    ): GenerationValue | typeof UNKNOWN_AT_GENERATION;
    inPluginSite(): boolean;
    runCustomCode(
        declaration: ts.FunctionLikeDeclaration,
        shaderType: "fragment" | "vertex",
    ): unknown;
}

/** Whether `fn`'s own body evaluates `expression`. */
function declares(fn: IrFunction, expression: IrExpression): boolean {
    let found = false;
    walkFunction(fn, (each) => {
        if (each === expression) found = true;
    });
    return found;
}

/**
 * Runs `run` with each parameter of a site's factory at the value its call
 * passes, where generation knows it (`withPathValues`).
 */
function atSite<T>(site: PluginSite, run: () => T): T {
    if (!site.factory) return run();
    const { fn, call } = site.factory;
    const bound = new Map<IrLocal, GenerationValue>();
    for (const [index, parameter] of fn.parameters.entries()) {
        const argument = call.arguments[index];
        const known =
            argument && !argument.spread && !parameter.rest
                ? generationValue(argument.value)
                : UNKNOWN_AT_GENERATION;
        if (known !== UNKNOWN_AT_GENERATION && !parameter.local.reassigned)
            bound.set(parameter.local, known);
    }
    return withPathValues(bound, run);
}

/** The IR expressions of a site's object literal, by their source node. */
function siteExpressions(site: PluginSite): ReadonlyMap<ts.Node, IrExpression> {
    const expressions = new Map<ts.Node, IrExpression>();
    walker((each) => {
        if (!expressions.has(each.node)) expressions.set(each.node, each);
    }).expression(site.object);
    return expressions;
}

/** What a plugin member the IR pipeline does not fold refuses with. */
const UNFOLDED =
    "A MaterialPlugin read as a value other than a texture or a factory's argument (a plugin held elsewhere, a priority or its defines) is not reached by the IR pipeline yet.";

/** A literal's value (`true`, `2`, `"name"`); undefined for another expression. */
function literalValue(expression: ts.Expression): GenerationValue | undefined {
    const node = unwrapExpression(expression);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        return node.text;
    return undefined;
}

/**
 * Builds the IR-direct fold context for a plugin list stored on a material
 * or passed to a material creation: `sites` maps each creation list element's
 * node to its resolved `PluginSite`.
 */
export function materialPluginFold(
    checker: ts.TypeChecker,
    program: IrProgram,
    sites?: ReadonlyMap<ts.Node, PluginSite>,
): MaterialPluginFold {
    // The site the fold reads now: the one its last element resolved to,
    // which the fold folds whole before the next.
    let current:
        | { site: PluginSite; expressions: ReadonlyMap<ts.Node, IrExpression> }
        | undefined;
    /** The value generation knows an expression of the current site's object at. */
    const known = (
        expression: ts.Expression,
    ): GenerationValue | typeof UNKNOWN_AT_GENERATION => {
        const value = current?.expressions.get(unwrapExpression(expression));
        return current && value
            ? atSite(current.site, () => generationValue(value))
            : UNKNOWN_AT_GENERATION;
    };
    /**
     * A binding the current site's custom code closes over: a parameter or
     * a local of its factory, at the value generation knows on its call.
     */
    const enclosing = (
        identifier: ts.Identifier,
    ): ExecutedArgument | undefined => {
        const factory = current?.site.factory;
        const declaration = resolvedSymbol(
            checker,
            identifier,
        )?.valueDeclaration;
        const local =
            factory &&
            declaration &&
            [
                ...factory.fn.parameters.map((each) => each.local),
                ...factory.fn.locals,
            ].find(
                (each) => ts.getOriginalNode(each.declaration) === declaration,
            );
        if (!current || !local) {
            if (
                declaration &&
                isConstDeclaration(declaration) &&
                declaration.initializer
            ) {
                const lit = literalValue(declaration.initializer);
                if (lit !== undefined) return jsonArgument(lit)?.argument;
            }
            return undefined;
        }
        const value = atSite(current.site, () =>
            generationValue({
                kind: "local",
                local,
                node: identifier,
                type: local.type,
            }),
        );
        return value === UNKNOWN_AT_GENERATION
            ? undefined
            : jsonArgument(value)?.argument;
    };
    /**
     * Whether a module's own constant is referenced only as a plugin list
     * a `plugins` store writes, or as an element of one: nothing else holds
     * its object, so nothing writes through it.
     */
    const heldOnlyByPluginStores = (
        symbol: ts.Symbol,
        declaration: ts.VariableDeclaration,
    ): boolean => {
        const statement = declaration.parent.parent;
        if (
            !ts.isVariableStatement(statement) ||
            (!ts.isSourceFile(statement.parent) &&
                !ts.isBlock(statement.parent)) ||
            ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export
        )
            return false;
        const storedList = (node: ts.Node): boolean => {
            const parent = node.parent;
            return (
                ts.isBinaryExpression(parent) &&
                parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                parent.right === node &&
                ts.isPropertyAccessExpression(parent.left) &&
                parent.left.name.text === "plugins"
            );
        };
        let held = true;
        const visit = (node: ts.Node): void => {
            if (
                held &&
                ts.isIdentifier(node) &&
                node !== declaration.name &&
                resolvedSymbol(checker, node) === symbol &&
                !storedList(node) &&
                !(
                    ts.isArrayLiteralExpression(node.parent) &&
                    storedList(node.parent)
                )
            )
                held = false;
            if (held) ts.forEachChild(node, visit);
        };
        visit(statement.parent);
        return held;
    };
    /**
     * A module constant's initializer, where its declaration is the
     * symbol's only one and an object or a list it holds is held only by
     * plugin stores (`heldOnlyByPluginStores`).
     */
    const resolve = (expression: ts.Expression): ts.Expression => {
        const unwrapped = unwrapExpression(expression);
        const site = sites?.get(unwrapped);
        if (site && ts.isObjectLiteralExpression(site.object.node)) {
            current = { site, expressions: siteExpressions(site) };
            return site.object.node;
        }
        if (!ts.isIdentifier(unwrapped)) return unwrapped;
        const symbol = resolvedSymbol(checker, unwrapped);
        const [declaration, ...more] = symbol?.declarations ?? [];
        if (
            !symbol ||
            !declaration ||
            more.length > 0 ||
            !isConstDeclaration(declaration) ||
            !declaration.initializer
        )
            return unwrapped;
        const initializer = unwrapExpression(declaration.initializer);
        if (
            (ts.isObjectLiteralExpression(initializer) ||
                ts.isArrayLiteralExpression(initializer)) &&
            !heldOnlyByPluginStores(symbol, declaration)
        )
            return unwrapped;
        return resolve(initializer);
    };
    return {
        checker,
        program,
        resolve,
        knownValue: (expression) =>
            literalValue(expression) ?? known(expression),
        inPluginSite: () => current !== undefined,
        runCustomCode: (declaration, shaderType) =>
            executeApplicationFunction(
                { ...closedRunContext(checker), foldEnclosing: enclosing },
                declaration,
                [shaderType],
                "getCustomCode",
            ),
    };
}

/**
 * The plugins `[...(material.plugins ?? []), ...plugins]` appends to the
 * list the assigned material holds, or undefined for another list: the
 * spread must read the target's own `plugins`.
 */
export function appendedMaterialPlugins(
    fold: Pick<MaterialPluginFold, "checker">,
    list: ts.Expression,
    target: ts.Expression,
): readonly ts.Expression[] | undefined {
    const array = unwrapExpression(list);
    if (!ts.isArrayLiteralExpression(array)) return undefined;
    const [first, ...rest] = array.elements;
    if (!first || !ts.isSpreadElement(first)) return undefined;
    // The list spread is the material's own, or nothing in its place.
    const spread = yieldedOperands(first.expression).map(
        ({ operand }) => operand,
    );
    const holds = (operand: ts.Expression): boolean => {
        const member = namedMember(fold.checker, operand);
        return (
            member?.name === "plugins" &&
            sameReference(fold.checker, member.expression, target)
        );
    };
    const empty = (operand: ts.Expression): boolean =>
        ts.isArrayLiteralExpression(operand) && operand.elements.length === 0;
    return spread.some(holds) &&
        spread.every((operand) => holds(operand) || empty(operand)) &&
        !rest.some(ts.isSpreadElement)
        ? rest
        : undefined;
}

/**
 * What a plain texture reference names, independent of how it lowers:
 * equal roots and equal property paths name one texture and nothing else does.
 */
interface ResolvedTextureIdentity {
    /**
     * The declaration the root resolves to. A `this` root is the plugin
     * object itself, which is one object for both members, so it resolves to
     * the shared marker rather than to a symbol.
     */
    root: ts.Symbol | "this";
    /** The properties read off that root, outermost last. */
    path: readonly string[];
}

interface CheckedTextureReference {
    readonly node: ts.Expression;
    readonly identity: ResolvedTextureIdentity;
}

function sameResolvedTexture(
    left: ResolvedTextureIdentity,
    right: ResolvedTextureIdentity,
): boolean {
    return (
        left.root === right.root &&
        left.path.length === right.path.length &&
        left.path.every((name, index) => name === right.path[index])
    );
}

function resolveTextureIdentity(
    checker: ts.TypeChecker,
    member: string,
    expression: ts.Expression,
): ResolvedTextureIdentity {
    const path: string[] = [];
    let node = unwrapExpression(expression);
    while (ts.isPropertyAccessExpression(node)) {
        path.unshift(node.name.text);
        node = unwrapExpression(node.expression);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
        return { root: "this", path };
    }
    const symbol = ts.isIdentifier(node)
        ? resolvedSymbol(checker, node)
        : undefined;
    if (!symbol) {
        refuse(
            expression,
            `MaterialPlugin.${member} names a texture the fold cannot ` +
                "resolve to a declaration, so it cannot prove the same " +
                "texture is bound and kept alive.",
        );
    }
    return { root: symbol, path };
}

/** The plugin members whose presence reaches machinery this port lacks. */
const refusedMembers: Readonly<Record<string, string>> = {
    isEnabled:
        "is the pin's toggle; a disabled plugin still takes an index, and " +
        "the toggle is a run-time rebuild",
};

interface PinnedPluginContract {
    fragmentPoints: ReadonlySet<string>;
    vertexPoints: ReadonlySet<string>;
    textureType: string;
    samplerType: string;
}

const PLUGIN_BRIDGE = "src/material/plugin/plugin-bridge-shared.ts";

let contract: PinnedPluginContract | undefined;

function pinnedPluginContract(): PinnedPluginContract {
    if (contract) return contract;
    const context = sharedPinnedContext();
    const file = context.sourceFile(PLUGIN_BRIDGE);
    const { declaration } = context.functionDeclaration(
        PLUGIN_BRIDGE,
        "buildPluginFragment",
    );
    const names = (constant: string): string[] =>
        context.objectInitializer(file, constant).properties.map((property) => {
            const name = property.name && context.propertyName(property.name);
            if (name === undefined) {
                return context.contractError(
                    property,
                    `Pinned ${constant} carries an entry that is not a ` +
                        "plain named injection point.",
                );
            }
            return name;
        });
    contract = {
        fragmentPoints: new Set([
            ...names("FRAG_POINT_TO_SLOTS"),
            definitionsPoint(context, declaration),
        ]),
        vertexPoints: new Set(names("VERT_POINT_TO_SLOT")),
        textureType: samplerTypeDefault(context, declaration, "textureType"),
        samplerType: samplerTypeDefault(context, declaration, "samplerType"),
    };
    return contract;
}

function definitionsPoint(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
): string {
    const [comparison] = context.findNodes(
        declaration,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
            ts.isStringLiteral(node.right),
    );
    if (!comparison) {
        return context.contractError(
            declaration,
            "Pinned buildPluginFragment no longer compares an injection " +
                "point against a string literal, so the helper-function " +
                "point cannot be read from it.",
        );
    }
    return (comparison.right as ts.StringLiteral).text;
}

function samplerTypeDefault(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
    field: "textureType" | "samplerType",
): string {
    const [defaulted] = context.findNodes(
        declaration,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
            ts.isPropertyAccessExpression(node.left) &&
            node.left.name.text === field &&
            ts.isStringLiteral(node.right),
    );
    if (!defaulted) {
        return context.contractError(
            declaration,
            `Pinned buildPluginFragment no longer defaults ${field} to a ` +
                "string literal, so the composed binding's type cannot be " +
                "read from it.",
        );
    }
    return (defaulted.right as ts.StringLiteral).text;
}

function probeStaticArrayLiteral(
    fold: MaterialPluginFold,
    expression: ts.Expression,
): ts.ArrayLiteralExpression | undefined {
    const resolved = fold.resolve(expression);
    return ts.isArrayLiteralExpression(resolved) ? resolved : undefined;
}

function expectStaticArrayElements(
    fold: MaterialPluginFold,
    expression: ts.Expression,
): readonly ts.Expression[] {
    const array = probeStaticArrayLiteral(fold, expression);
    if (!array || array.elements.some(ts.isSpreadElement)) {
        return refuse(
            expression,
            "A MaterialPlugin's list other than an array literal generation knows is not reached by the IR pipeline yet.",
        );
    }
    return [...array.elements];
}

function foldStaticString(
    fold: MaterialPluginFold,
    expression: ts.Expression,
): string {
    const resolved = fold.resolve(expression);
    if (
        ts.isStringLiteral(resolved) ||
        ts.isNoSubstitutionTemplateLiteral(resolved)
    ) {
        return resolved.text;
    }
    const value = fold.knownValue(expression);
    return typeof value === "string"
        ? value
        : refuse(
              expression,
              "A MaterialPlugin's string other than one generation knows is not reached by the IR pipeline yet.",
          );
}

/**
 * Folds `material.plugins = [...]`'s right-hand side or a creation's `plugins`
 * array directly from IR + TypeChecker.
 */
export function foldMaterialPluginElements(
    fold: MaterialPluginFold,
    elements: readonly ts.Expression[],
    family: MaterialPluginFamily,
): FoldedMaterialPlugins {
    const declared = new Map<string, string>();
    const folded = elements.map((element) =>
        foldMaterialPlugin(fold, element, family, declared),
    );
    return {
        manifests: folded.map((plugin) => plugin.manifest),
        writesUniforms: folded.map((plugin) => plugin.writesUniforms),
    };
}

export function foldMaterialPluginList(
    fold: MaterialPluginFold,
    expression: ts.Expression,
    family: MaterialPluginFamily,
): FoldedMaterialPlugins {
    const array = probeStaticArrayLiteral(fold, expression);
    if (!array) {
        refuse(
            expression,
            "material.plugins takes a static array of MaterialPlugin " +
                "objects; the pin reads the list once and keys its " +
                "per-signature index on the values it finds.",
        );
    }
    if (array.elements.length === 0) {
        refuse(
            expression,
            "material.plugins is empty, which composes nothing and still " +
                "takes a signature index upstream; drop the assignment.",
        );
    }
    return foldMaterialPluginElements(fold, array.elements, family);
}

interface FoldedMaterialPlugin {
    manifest: MaterialPluginManifest;
    writesUniforms: boolean;
}

function pluginObjectLiteral(
    fold: MaterialPluginFold,
    expression: ts.Expression,
): ts.ObjectLiteralExpression {
    const resolved = unwrapExpression(fold.resolve(expression));
    if (ts.isObjectLiteralExpression(resolved)) {
        return resolved;
    }
    if (ts.isCallExpression(resolved)) {
        return pluginFactoryObjectLiteral(fold, resolved);
    }
    return refuse(expression, UNFOLDED);
}

/** The bounded local factory call shape, validated at the call site. */
function pluginFactoryObjectLiteral(
    fold: MaterialPluginFold,
    call: ts.CallExpression,
): ts.ObjectLiteralExpression {
    const callee = unwrapExpression(call.expression);
    if (!ts.isIdentifier(callee)) {
        refuse(
            call.expression,
            "A MaterialPlugin factory is named by a plain identifier; a " +
                "call through a property or an expression names a target " +
                "this fold cannot resolve to one declaration.",
        );
    }
    const declaration = tryResolveFunctionDeclaration(fold.checker, callee);
    if (!declaration?.body) {
        refuse(
            call.expression,
            `'${callee.text}' does not resolve to a function with a body, ` +
                "so the MaterialPlugin it returns cannot be folded.",
        );
    }
    const returned = foldSingleReturn(
        declaration,
        `The MaterialPlugin factory ${callee.text}'s body`,
    );
    const object = unwrapExpression(returned);
    if (!ts.isObjectLiteralExpression(object)) {
        refuse(
            returned,
            `'${callee.text}' returns a MaterialPlugin the pin reads as a ` +
                "plain object; a value assembled another way is refused.",
        );
    }
    if (call.arguments.length !== declaration.parameters.length) {
        refuse(
            call,
            `'${callee.text}' takes ${declaration.parameters.length} ` +
                `argument(s) and the call passes ${call.arguments.length}; ` +
                "a defaulted or missing one would bind a value the fold " +
                "never saw.",
        );
    }
    for (const parameter of declaration.parameters) {
        if (
            !ts.isIdentifier(parameter.name) ||
            parameter.dotDotDotToken ||
            parameter.initializer
        ) {
            refuse(
                parameter,
                `'${callee.text}' binds its MaterialPlugin through a plain ` +
                    "named parameter; a destructured, defaulted or rest " +
                    "parameter is not folded.",
            );
        }
    }
    return object;
}

/**
 * Whether a store of the program may give a plugin object another `member`:
 * one naming it, or whose names only the run knows, on a value whose type
 * can hold the plugin. A store on a local declared with another object
 * literal is not on the plugin.
 */
function pluginMemberIsStored(
    { checker, program }: MaterialPluginFold,
    plugin: ts.ObjectLiteralExpression,
    member: string,
): boolean {
    const type = checker.getTypeAtLocation(plugin);
    const mayBePlugin = (object: IrExpression): boolean => {
        const holder = unview(object);
        const declared =
            holder.kind === "local" && !holder.local.reassigned
                ? localInitializer(holder.local)
                : undefined;
        const literal = declared && unview(declared);
        if (literal?.kind === "object" && literal.node !== plugin) return false;
        return unionMembers(
            checker.getBaseConstraintOfType(holder.type) ??
                checker.getUnknownType(),
        ).some(
            (held) =>
                checker.isTypeAssignableTo(type, held) ||
                checker.isTypeAssignableTo(held, type),
        );
    };
    let stored = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (stored) return;
            if (
                expression.kind === "assign" ||
                expression.kind === "update" ||
                expression.kind === "delete"
            ) {
                const { target } = expression;
                if (target.kind === "property")
                    stored =
                        target.name === member && mayBePlugin(target.object);
                else if (target.kind === "element") {
                    const key = generationValue(target.index);
                    stored =
                        (key === UNKNOWN_AT_GENERATION ||
                        (typeof key === "object" && key !== null)
                            ? !holdsOnly(target.index.type, ["number"])
                            : String(key) === member) &&
                        mayBePlugin(target.object);
                }
            } else if (
                expression.kind === "call" &&
                expression.callee.kind === "intrinsic" &&
                LIBRARY_CALL_FACTS.get(expression.callee.name)?.arguments ===
                    "writes-first"
            ) {
                const [target] = expression.arguments;
                stored =
                    target !== undefined &&
                    (target.spread === true || mayBePlugin(target.value));
            }
        });
    return stored;
}

/** One `MaterialPlugin` object literal, inline or from a bounded factory. */
function foldMaterialPlugin(
    fold: MaterialPluginFold,
    expression: ts.Expression,
    family: MaterialPluginFamily,
    declared: Map<string, string>,
): FoldedMaterialPlugin {
    const object = pluginObjectLiteral(fold, expression);
    let name: string | undefined;
    let priority: number | undefined;
    let getCustomCode: ts.FunctionLikeDeclaration | undefined;
    let getSamplers: ts.FunctionLikeDeclaration | undefined;
    let bindTextures: ts.FunctionLikeDeclaration | undefined;
    let getActiveTextures: ts.FunctionLikeDeclaration | undefined;
    let uniforms: readonly MaterialPluginUniformManifest[] | undefined;
    let varyings: readonly MaterialPluginVaryingManifest[] | undefined;
    let defines:
        Readonly<Record<string, string | number | boolean>> | undefined;
    let writesUniforms = false;

    const method = (
        property: ts.ObjectLiteralElementLike,
        member: string,
    ): ts.FunctionLikeDeclaration => {
        if (ts.isMethodDeclaration(property)) return property;
        if (
            ts.isPropertyAssignment(property) &&
            (ts.isArrowFunction(property.initializer) ||
                ts.isFunctionExpression(property.initializer))
        ) {
            return property.initializer;
        }
        return refuse(
            property,
            `MaterialPlugin.${member} is a function upstream; this port ` +
                "folds its body, so it has to be written as one here.",
        );
    };

    for (const property of object.properties) {
        const member = property.name && propertyKey(property.name);
        if (member === undefined) {
            refuse(
                property,
                "A MaterialPlugin member has to be a plain named property.",
            );
        }
        const refusal = refusedMembers[member];
        if (refusal !== undefined) {
            refuse(
                property,
                `MaterialPlugin.${member} ${refusal}, which is not lowered yet.`,
            );
        }
        if (member === "name") {
            if (!ts.isPropertyAssignment(property)) {
                refuse(property, "MaterialPlugin.name has no value.");
            }
            name = foldStaticString(fold, property.initializer);
            continue;
        }
        if (member === "priority") {
            if (!ts.isPropertyAssignment(property)) {
                refuse(property, "MaterialPlugin.priority must be constant.");
            }
            const known = fold.knownValue(property.initializer);
            if (known === UNKNOWN_AT_GENERATION) {
                refuse(property.initializer, UNFOLDED);
            }
            if (typeof known !== "number" || !Number.isFinite(known)) {
                refuse(
                    property,
                    "MaterialPlugin.priority must be a finite constant number.",
                );
            }
            priority = known;
            if (pluginMemberIsStored(fold, object, member)) {
                refuse(property, "MaterialPlugin.priority must be constant.");
            }
            continue;
        }
        if (member === "getCustomCode") {
            getCustomCode = method(property, member);
            continue;
        }
        if (member === "getSamplers") {
            getSamplers = method(property, member);
            continue;
        }
        if (member === "defines") {
            if (!ts.isPropertyAssignment(property)) {
                refuse(property, "Plugin defines require a constant record.");
            }
            const known = fold.knownValue(property.initializer);
            if (known === UNKNOWN_AT_GENERATION) {
                refuse(property.initializer, UNFOLDED);
            }
            if (
                known === null ||
                typeof known !== "object" ||
                Array.isArray(known)
            ) {
                refuse(property, "Plugin defines require a constant record.");
            }
            const entries: [string, string | number | boolean][] = [];
            for (const [key, value] of Object.entries(known)) {
                if (
                    typeof value !== "boolean" &&
                    typeof value !== "number" &&
                    typeof value !== "string"
                ) {
                    refuse(property, `Plugin define ${key} must be constant.`);
                }
                entries.push([key, value]);
            }
            defines = Object.fromEntries(entries);
            continue;
        }
        if (member === "getUniforms" || member === "getVaryings") {
            if (family !== "pbr") {
                refuse(
                    property,
                    "Standard plugin UBO and varying transport is not admitted.",
                );
            }
            const declaration = method(property, member);
            let returned = foldSingleReturn(
                declaration,
                `MaterialPlugin.${member}`,
            );
            if (member === "getUniforms") {
                const container = unwrapExpression(returned);
                if (
                    !ts.isObjectLiteralExpression(container) ||
                    container.properties.length !== 1
                ) {
                    refuse(
                        returned,
                        "Plugin uniforms require exactly the ubo declaration array.",
                    );
                }
                const ubo = objectProperty(container, "ubo");
                if (!ubo) {
                    refuse(
                        returned,
                        "Plugin uniforms require a ubo declaration array.",
                    );
                }
                returned = ubo;
            }
            const fields = foldPluginFieldDeclarations(
                fold,
                returned,
                member === "getUniforms",
            );
            if (member === "getUniforms") uniforms = fields;
            else varyings = fields;
            continue;
        }
        if (member === "writeUbo") {
            if (family !== "pbr") {
                refuse(
                    property,
                    "Standard plugin UBO transport is not admitted.",
                );
            }
            method(property, member);
            writesUniforms = true;
            continue;
        }
        if (member === "bindTextures") {
            bindTextures = method(property, member);
            continue;
        }
        if (member === "getActiveTextures") {
            getActiveTextures = method(property, member);
            continue;
        }
        refuse(
            property,
            `MaterialPlugin.${member} is not part of the pinned plugin ` +
                "surface.",
        );
    }

    if (name === undefined) {
        refuse(
            expression,
            "A MaterialPlugin declares a name; the pin's signature starts " +
                "with it.",
        );
    }
    if (!getCustomCode) {
        refuse(
            expression,
            "A MaterialPlugin with no getCustomCode composes no WGSL and " +
                "still takes a signature index upstream.",
        );
    }
    const pinned = pinnedPluginContract();
    const fragment = foldCustomCode(
        fold,
        getCustomCode,
        "fragment",
        pinned.fragmentPoints,
    );
    const vertex = foldCustomCode(
        fold,
        getCustomCode,
        "vertex",
        pinned.vertexPoints,
    );
    if (!fragment && !vertex) {
        refuse(
            expression,
            `MaterialPlugin "${name}" returns no custom code for either ` +
                "shader type, so it composes nothing.",
        );
    }
    const samplers = getSamplers
        ? foldSamplerDeclarations(fold, name, getSamplers, declared, family)
        : undefined;
    validatePluginTextures(
        fold,
        expression,
        name,
        samplers,
        bindTextures,
        getActiveTextures,
    );
    return {
        manifest: {
            name,
            ...(priority !== undefined ? { priority } : {}),
            ...(fragment ? { fragment } : {}),
            ...(vertex ? { vertex } : {}),
            ...(samplers ? { samplers } : {}),
            ...(defines ? { defines } : {}),
            ...(uniforms ? { uniforms } : {}),
            ...(varyings ? { varyings } : {}),
        },
        writesUniforms,
    };
}

function foldPluginFieldDeclarations(
    fold: MaterialPluginFold,
    expression: ts.Expression,
    uniform: boolean,
): readonly MaterialPluginUniformManifest[] {
    return expectStaticArrayElements(fold, expression).map((element) => {
        const object = unwrapExpression(element);
        if (!ts.isObjectLiteralExpression(object)) {
            refuse(element, "Plugin shader fields require named records.");
        }
        const fields: {
            name?: string;
            type?: string;
            visibility?: "vertex" | "fragment" | "vertex-fragment";
        } = {};
        for (const property of object.properties) {
            if (!ts.isPropertyAssignment(property)) {
                refuse(property, "Plugin shader fields require named values.");
            }
            const key = propertyKey(property.name);
            const value = foldStaticString(fold, property.initializer);
            if (key === "name" || key === "type") fields[key] = value;
            else if (
                key === "visibility" &&
                uniform &&
                (value === "vertex" ||
                    value === "fragment" ||
                    value === "vertex-fragment")
            )
                fields.visibility = value;
            else refuse(property, "Unrepresented plugin shader field.");
        }
        if (!fields.name || !fields.type) {
            refuse(element, "Plugin shader fields require name and type.");
        }
        return {
            name: fields.name,
            type: fields.type,
            ...(fields.visibility ? { visibility: fields.visibility } : {}),
        };
    });
}

/**
 * Validates one `PluginSamplerDecl` against the pinned contract and declares
 * its WGSL texture/sampler identifiers in `declared`. Shared by static AST
 * folding and generation-time executed plugin factories.
 */
function validateSamplerManifest(
    folded: {
        texture?: string;
        sampler?: string;
        textureType?: string;
        samplerType?: string;
        visibility?: "vertex" | "fragment" | "vertex-fragment";
        depthTexture?: boolean;
    },
    node: ts.Node,
    plugin: string,
    family: MaterialPluginFamily,
    declared: Map<string, string>,
    pinned: ReturnType<typeof pinnedPluginContract>,
    builtins: ReadonlySet<string>,
): MaterialPluginSamplerManifest {
    if (folded.texture === undefined || folded.sampler === undefined) {
        refuse(
            node,
            "A PluginSamplerDecl names both its texture and its " +
                "sampler; the pin declares one binding for each.",
        );
    }
    if (
        folded.textureType !== undefined &&
        folded.textureType !== pinned.textureType
    ) {
        refuse(
            node,
            `PluginSamplerDecl.textureType '${folded.textureType}' is not the ` +
                `pin's own '${pinned.textureType}'; a plugin ` +
                "texture binds through the sampled-2D path both " +
                "backends upload, and nothing measures another.",
        );
    }
    if (
        folded.samplerType !== undefined &&
        folded.samplerType !== pinned.samplerType &&
        folded.samplerType !== "sampler_non_filtering"
    ) {
        refuse(
            node,
            `PluginSamplerDecl.samplerType '${folded.samplerType}' is not the ` +
                `pin's own '${pinned.samplerType}'; a ` +
                "non-filtering sampler is a bind-group layout " +
                "entry of its own and no measurement covers it.",
        );
    }
    if (
        family === "standard" &&
        (folded.depthTexture ||
            (folded.visibility && folded.visibility !== "fragment") ||
            folded.samplerType === "sampler_non_filtering")
    ) {
        refuse(
            node,
            "Standard plugin stage/depth transport is not admitted; a non-filtering sampler is a bind-group layout entry of its own.",
        );
    }
    for (const wgslName of [folded.texture, folded.sampler]) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(wgslName)) {
            refuse(
                node,
                `'${wgslName}' is not a WGSL identifier, and the pin ` +
                    "declares the binding under exactly this spelling.",
            );
        }
        if (builtins.has(wgslName)) {
            refuse(
                node,
                `'${wgslName}' is a name the pin's own Standard ` +
                    "bindings are declared under " +
                    "(standard_binding_resources), so a plugin " +
                    "declaring it composes a second binding for a " +
                    "name the variant already resolves.",
            );
        }
        const owner = declared.get(wgslName);
        if (owner !== undefined) {
            refuse(
                node,
                `'${wgslName}' is declared twice by this material's ` +
                    `plugins (already by "${owner}"); the composed ` +
                    "fragment would declare one WGSL name for two " +
                    "bindings.",
            );
        }
        declared.set(wgslName, plugin);
    }
    return {
        texture: folded.texture,
        sampler: folded.sampler,
        ...(folded.textureType !== undefined
            ? { textureType: folded.textureType }
            : {}),
        ...(folded.samplerType !== undefined
            ? { samplerType: folded.samplerType }
            : {}),
        ...(folded.visibility !== undefined
            ? { visibility: folded.visibility }
            : {}),
        ...(folded.depthTexture !== undefined
            ? { depthTexture: folded.depthTexture }
            : {}),
    };
}

function foldSamplerDeclarations(
    fold: MaterialPluginFold,
    plugin: string,
    declaration: ts.FunctionLikeDeclaration,
    declared: Map<string, string>,
    family: MaterialPluginFamily,
): readonly MaterialPluginSamplerManifest[] {
    const returned = foldSingleReturn(
        declaration,
        `MaterialPlugin "${plugin}"'s getSamplers`,
    );
    const elements = expectStaticArrayElements(fold, returned);
    const pinned = pinnedPluginContract();
    const builtins = standardBuiltinBindingNames();
    return elements.map((element) => {
        const object = unwrapExpression(fold.resolve(element));
        if (!ts.isObjectLiteralExpression(object)) {
            refuse(
                element,
                "A PluginSamplerDecl is a plain object of WGSL names.",
            );
        }
        const folded: {
            texture?: string;
            sampler?: string;
            textureType?: string;
            samplerType?: string;
            visibility?: "vertex" | "fragment" | "vertex-fragment";
            depthTexture?: boolean;
        } = {};
        for (const property of object.properties) {
            const field = property.name && propertyKey(property.name);
            if (field === undefined || !ts.isPropertyAssignment(property)) {
                refuse(
                    property,
                    "A PluginSamplerDecl field is a plain named property " +
                        "with a value.",
                );
            }
            if (
                field !== "texture" &&
                field !== "sampler" &&
                field !== "textureType" &&
                field !== "samplerType" &&
                field !== "visibility" &&
                field !== "depthTexture"
            ) {
                refuse(
                    property,
                    `PluginSamplerDecl.${field} is not part of the pinned ` +
                        "declaration.",
                );
            }
            if (field === "depthTexture") {
                const value = fold.knownValue(property.initializer);
                if (value === UNKNOWN_AT_GENERATION) {
                    refuse(property.initializer, UNFOLDED);
                }
                if (typeof value !== "boolean") {
                    refuse(
                        property,
                        "Plugin texture depth type must be constant.",
                    );
                }
                folded.depthTexture = value;
                continue;
            }
            const value = foldStaticString(fold, property.initializer);
            if (field === "visibility") {
                if (
                    value !== "vertex" &&
                    value !== "fragment" &&
                    value !== "vertex-fragment"
                ) {
                    refuse(
                        property,
                        "Unrepresented plugin sampler visibility.",
                    );
                }
                folded.visibility = value;
                continue;
            }
            folded[field] = value;
        }
        return validateSamplerManifest(
            folded,
            element,
            plugin,
            family,
            declared,
            pinned,
            builtins,
        );
    });
}

/**
 * Validates `bindTextures(out)` and `getActiveTextures(out)` and proves they
 * push the same ordered texture identities.
 */
function validatePluginTextures(
    fold: MaterialPluginFold,
    expression: ts.Expression,
    plugin: string,
    samplers: readonly MaterialPluginSamplerManifest[] | undefined,
    bindTextures: ts.FunctionLikeDeclaration | undefined,
    getActiveTextures: ts.FunctionLikeDeclaration | undefined,
): void {
    const unbound = bindTextures ?? getActiveTextures;
    if (!samplers) {
        if (unbound) {
            refuse(
                unbound,
                `MaterialPlugin "${plugin}" names textures but declares no ` +
                    "samplers, so the pin composes no binding for them.",
            );
        }
        return;
    }
    if (!bindTextures) {
        refuse(
            expression,
            `MaterialPlugin "${plugin}" declares samplers with no ` +
                "bindTextures, so the composed fragment would sample a " +
                "binding nothing fills.",
        );
    }
    const bound = foldTexturePushes(
        fold,
        bindTextures,
        "bindTextures",
        pluginTextureBindingTexture,
    );
    if (bound.length !== samplers.length) {
        refuse(
            bindTextures,
            `MaterialPlugin "${plugin}" declares ${samplers.length} ` +
                `sampler pair(s) and binds ${bound.length} texture(s); ` +
                "the pin fills the declared bindings positionally, so the " +
                "two lists are the same length.",
        );
    }
    if (!getActiveTextures) {
        refuse(
            expression,
            `MaterialPlugin "${plugin}" binds textures without ` +
                "getActiveTextures, which is what the pin's own _textures " +
                "hook enumerates for acquire and release.",
        );
    }
    const active = foldTexturePushes(
        fold,
        getActiveTextures,
        "getActiveTextures",
        (argument) => argument,
    );
    if (active.length !== bound.length) {
        refuse(
            getActiveTextures,
            `MaterialPlugin "${plugin}" binds ${bound.length} texture(s) ` +
                `and reports ${active.length} active; the two name the ` +
                "same textures upstream, one for the bind group and one " +
                "for the lifetime.",
        );
    }
    active.forEach((entry, index) => {
        const expected = bound[index]!;
        if (!sameResolvedTexture(entry.identity, expected.identity)) {
            refuse(
                entry.node,
                `MaterialPlugin "${plugin}" reports a different texture at ` +
                    `position ${index} than it binds there; the pin binds ` +
                    "by position and keeps alive by identity, so a " +
                    "disagreement retires a texture a draw still samples.",
            );
        }
    });
}

function foldTexturePushes(
    fold: MaterialPluginFold,
    declaration: ts.FunctionLikeDeclaration,
    member: string,
    pushedTexture: (argument: ts.Expression) => ts.Expression,
): readonly CheckedTextureReference[] {
    const parameter = declaration.parameters[0];
    if (
        declaration.parameters.length !== 1 ||
        !parameter ||
        !ts.isIdentifier(parameter.name)
    ) {
        refuse(
            declaration,
            `MaterialPlugin.${member} takes the pin's own output array as ` +
                "its one parameter.",
        );
    }
    const outName = parameter.name.text;
    const body = declaration.body;
    if (!body || !ts.isBlock(body)) {
        refuse(
            declaration,
            `MaterialPlugin.${member} pushes onto its output array, so its ` +
                "body is a block of push statements.",
        );
    }
    const textures: CheckedTextureReference[] = [];
    const aliases = new Map<ts.Symbol, ResolvedTextureIdentity>();
    const identityFor = (node: ts.Expression): ResolvedTextureIdentity => {
        const identity = resolveTextureIdentity(fold.checker, member, node);
        const alias =
            identity.root === "this" ? undefined : aliases.get(identity.root);
        return alias
            ? { root: alias.root, path: [...alias.path, ...identity.path] }
            : identity;
    };
    const tupleLengthFor = (node: ts.Expression): number => {
        if (!isPlainReference(node)) {
            refuse(
                node,
                "Plugin texture lists require an existing array reference.",
            );
        }
        const type = fold.checker.getTypeAtLocation(node);
        const elements = fold.checker.isTupleType(type)
            ? fold.checker.getTypeArguments(type as ts.TypeReference)
            : undefined;
        if (
            fold.inPluginSite() &&
            elements?.every(
                (element) => pinnedHandleKind(element) === "texture",
            )
        ) {
            return elements.length;
        }
        return refuse(node, UNFOLDED);
    };
    const walk = (statements: readonly ts.Statement[]): void => {
        for (const statement of statements) {
            if (ts.isForOfStatement(statement)) {
                if (
                    isSuspensionPoint(statement) ||
                    !ts.isVariableDeclarationList(statement.initializer) ||
                    statement.initializer.declarations.length !== 1
                ) {
                    refuse(
                        statement,
                        "Plugin texture iteration requires one local binding.",
                    );
                }
                const variable = statement.initializer.declarations[0]!;
                if (!ts.isIdentifier(variable.name)) {
                    refuse(
                        variable,
                        "Plugin texture iteration requires a named local.",
                    );
                }
                const symbol = declaredSymbol(fold.checker, variable.name);
                if (!symbol) {
                    refuse(
                        variable,
                        "Plugin texture iteration has no source binding.",
                    );
                }
                const identity = identityFor(statement.expression);
                const count = tupleLengthFor(statement.expression);
                for (let index = 0; index < count; index++) {
                    aliases.set(symbol, {
                        root: identity.root,
                        path: [...identity.path, `[${index}]`],
                    });
                    walk(
                        ts.isBlock(statement.statement)
                            ? statement.statement.statements
                            : [statement.statement],
                    );
                }
                aliases.delete(symbol);
                continue;
            }
            if (!ts.isExpressionStatement(statement)) {
                refuse(
                    statement,
                    `MaterialPlugin.${member}'s reached body is a sequence of ` +
                        `${outName}.push(...) calls; a statement that computes ` +
                        "would decide at run time what the pin reads once.",
                );
            }
            const call = unwrapExpression(statement.expression);
            const push = ts.isCallExpression(call)
                ? namedMember(fold.checker, call.expression)
                : undefined;
            if (
                !ts.isCallExpression(call) ||
                push?.name !== "push" ||
                !ts.isIdentifier(push.expression) ||
                push.expression.text !== outName
            ) {
                refuse(
                    statement,
                    `MaterialPlugin.${member} fills the pin's output array ` +
                        `through ${outName}.push(...).`,
                );
            }
            for (const argument of call.arguments) {
                if (ts.isSpreadElement(argument)) {
                    if (member !== "getActiveTextures") {
                        refuse(
                            argument,
                            "Plugin binding records require explicit texture properties.",
                        );
                    }
                    const identity = identityFor(argument.expression);
                    const count = tupleLengthFor(argument.expression);
                    for (let index = 0; index < count; index++) {
                        textures.push({
                            node: argument.expression,
                            identity: {
                                root: identity.root,
                                path: [...identity.path, `[${index}]`],
                            },
                        });
                    }
                    continue;
                }
                const node = pushedTexture(argument);
                validatePluginTexture(fold, member, node);
                textures.push({
                    node,
                    identity: identityFor(node),
                });
            }
        }
    };
    walk(body.statements);
    return textures;
}

function pluginTextureBindingTexture(argument: ts.Expression): ts.Expression {
    const object = unwrapExpression(argument);
    const [property, ...rest] = ts.isObjectLiteralExpression(object)
        ? object.properties
        : [];
    if (
        !property ||
        rest.length > 0 ||
        (!ts.isPropertyAssignment(property) &&
            !ts.isShorthandPropertyAssignment(property)) ||
        !property.name ||
        propertyKey(property.name) !== "texture"
    ) {
        refuse(
            argument,
            "bindTextures pushes the pin's own PluginTextureBinding, an " +
                "object carrying exactly one property, `texture`; the pin " +
                "reads no GPU handle off it.",
        );
    }
    return ts.isShorthandPropertyAssignment(property)
        ? property.name
        : property.initializer;
}

function validatePluginTexture(
    fold: MaterialPluginFold,
    member: string,
    node: ts.Expression,
): void {
    if (!isPlainReference(node)) {
        refuse(
            node,
            `MaterialPlugin.${member} names a texture the scene already ` +
                "made, through a plain reference; an expression that " +
                "produces one runs per bind-group build upstream and would " +
                "be lowered once per member here.",
        );
    }
    if (pinnedHandleKind(fold.checker.getTypeAtLocation(node)) !== "texture") {
        refuse(node, UNFOLDED);
    }
}

function isPlainReference(expression: ts.Expression): boolean {
    let node = unwrapExpression(expression);
    while (ts.isPropertyAccessExpression(node)) {
        node = unwrapExpression(node.expression);
    }
    return ts.isIdentifier(node) || node.kind === ts.SyntaxKind.ThisKeyword;
}

function foldSingleReturn(
    declaration: ts.FunctionLikeDeclaration,
    subject: string,
): ts.Expression {
    const body = declaration.body;
    if (!body) {
        refuse(declaration, `${subject} is missing.`);
    }
    if (!ts.isBlock(body)) return body;
    const [statement, ...rest] = body.statements;
    if (
        !statement ||
        rest.length > 0 ||
        !ts.isReturnStatement(statement) ||
        !statement.expression
    ) {
        refuse(
            body,
            `${subject} is one return of a value; the pin reads it once at ` +
                "composition, so a statement that computes is not folded.",
        );
    }
    return statement.expression;
}

function validateCustomCodeResult(
    value: unknown,
    site: ts.Node,
    accepted: ReadonlySet<string>,
): Readonly<Record<string, string>> | undefined {
    if (value === null || value === undefined) return undefined;
    if (typeof value !== "object" || Array.isArray(value)) {
        return refuse(
            site,
            "getCustomCode returns null or a record keyed by the pin's " +
                "injection points.",
        );
    }
    const code: Record<string, string> = {};
    for (const [point, text] of Object.entries(value)) {
        if (!accepted.has(point)) {
            refuse(
                site,
                `${point} is not an injection point the pin maps onto a ` +
                    `template slot; it accepts ${[...accepted]
                        .sort()
                        .join(", ")}.`,
            );
        }
        if (typeof text !== "string") {
            refuse(
                site,
                `getCustomCode maps ${point} to ${typeof text}, not WGSL text.`,
            );
        }
        code[point] = text;
    }
    return Object.keys(code).length > 0 ? code : undefined;
}

function foldCustomCode(
    fold: MaterialPluginFold,
    declaration: ts.FunctionLikeDeclaration,
    shaderType: "fragment" | "vertex",
    accepted: ReadonlySet<string>,
): Readonly<Record<string, string>> | undefined {
    const value = fold.runCustomCode(declaration, shaderType);
    if (value === null) return undefined;
    return validateCustomCodeResult(value, declaration, accepted);
}

/**
 * Validates MaterialPlugin objects returned by an executed generation-time
 * installer or factory run and lowers them into `FoldedMaterialPlugins` using
 * the same pinned contract validators as static AST folding.
 */
export function foldExecutedMaterialPlugins(
    plugins: readonly unknown[],
    site: ts.Node,
    family: MaterialPluginFamily,
): FoldedMaterialPlugins {
    if (plugins.length === 0) {
        refuse(
            site,
            "material.plugins is empty, which composes nothing and still " +
                "takes a signature index upstream; drop the assignment.",
        );
    }
    const pinned = pinnedPluginContract();
    const builtins = standardBuiltinBindingNames();
    const declared = new Map<string, string>();
    const manifests: MaterialPluginManifest[] = [];
    const writesUniforms: boolean[] = [];
    for (const raw of plugins) {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
            refuse(
                site,
                "An executed MaterialPlugin factory must return plain plugin objects.",
            );
        }
        const record = raw as Record<string, unknown>;
        for (const key of Object.keys(record)) {
            const refusal = refusedMembers[key];
            if (refusal !== undefined) {
                refuse(
                    site,
                    `MaterialPlugin.${key} ${refusal}, which is not lowered yet.`,
                );
            }
        }
        if (typeof record.name !== "string" || record.name.length === 0) {
            refuse(site, "An executed MaterialPlugin requires a string name.");
        }
        const name = record.name;
        let priority: number | undefined;
        if (record.priority !== undefined) {
            if (
                typeof record.priority !== "number" ||
                !Number.isFinite(record.priority)
            ) {
                refuse(
                    site,
                    "MaterialPlugin.priority must be a finite number.",
                );
            }
            priority = record.priority;
        }
        if (typeof record.getCustomCode !== "function") {
            refuse(
                site,
                `MaterialPlugin "${name}" requires getCustomCode to compose WGSL.`,
            );
        }
        const fragment = validateCustomCodeResult(
            (record.getCustomCode as (stage: string) => unknown)("fragment"),
            site,
            pinned.fragmentPoints,
        );
        const vertex = validateCustomCodeResult(
            (record.getCustomCode as (stage: string) => unknown)("vertex"),
            site,
            pinned.vertexPoints,
        );
        if (!fragment && !vertex) {
            refuse(
                site,
                `MaterialPlugin "${name}" returns no custom code for either shader type.`,
            );
        }
        let samplers: readonly MaterialPluginSamplerManifest[] | undefined;
        if (typeof record.getSamplers === "function") {
            const rawSamplers = (record.getSamplers as () => unknown)();
            if (!Array.isArray(rawSamplers)) {
                refuse(
                    site,
                    `MaterialPlugin "${name}"'s getSamplers must return an array.`,
                );
            }
            samplers = rawSamplers.map((item) => {
                if (
                    typeof item !== "object" ||
                    item === null ||
                    Array.isArray(item)
                ) {
                    refuse(
                        site,
                        "A PluginSamplerDecl is a plain object of WGSL names.",
                    );
                }
                const s = item as Record<string, unknown>;
                const visibility =
                    s.visibility === "vertex" ||
                    s.visibility === "fragment" ||
                    s.visibility === "vertex-fragment"
                        ? s.visibility
                        : s.visibility === undefined
                          ? undefined
                          : refuse(
                                site,
                                "Unrepresented plugin sampler visibility.",
                            );
                return validateSamplerManifest(
                    {
                        ...(typeof s.texture === "string"
                            ? { texture: s.texture }
                            : {}),
                        ...(typeof s.sampler === "string"
                            ? { sampler: s.sampler }
                            : {}),
                        ...(typeof s.textureType === "string"
                            ? { textureType: s.textureType }
                            : {}),
                        ...(typeof s.samplerType === "string"
                            ? { samplerType: s.samplerType }
                            : {}),
                        ...(visibility !== undefined ? { visibility } : {}),
                        ...(typeof s.depthTexture === "boolean"
                            ? { depthTexture: s.depthTexture }
                            : {}),
                    },
                    site,
                    name,
                    family,
                    declared,
                    pinned,
                    builtins,
                );
            });
            if (samplers.length > 0) {
                if (typeof record.bindTextures !== "function") {
                    refuse(
                        site,
                        `MaterialPlugin "${name}" declares samplers with no bindTextures.`,
                    );
                }
                const boundOut: unknown[] = [];
                (record.bindTextures as (out: unknown[]) => void)(boundOut);
                if (boundOut.length !== samplers.length) {
                    refuse(
                        site,
                        `MaterialPlugin "${name}" binds ${boundOut.length} textures for ${samplers.length} samplers.`,
                    );
                }
            }
        }
        let defines:
            Readonly<Record<string, string | number | boolean>> | undefined;
        if (record.defines !== undefined) {
            if (
                typeof record.defines !== "object" ||
                record.defines === null ||
                Array.isArray(record.defines)
            ) {
                refuse(site, "Plugin defines require a plain record.");
            }
            const entries: [string, string | number | boolean][] = [];
            for (const [k, v] of Object.entries(record.defines)) {
                if (
                    typeof v !== "boolean" &&
                    typeof v !== "number" &&
                    typeof v !== "string"
                ) {
                    refuse(site, `Plugin define ${k} must be constant.`);
                }
                entries.push([k, v]);
            }
            defines = Object.fromEntries(entries);
        }
        let uniforms: readonly MaterialPluginUniformManifest[] | undefined;
        let varyings: readonly MaterialPluginVaryingManifest[] | undefined;
        const parseExecutedFields = (
            rawList: unknown,
            uniform: boolean,
        ): readonly MaterialPluginUniformManifest[] => {
            if (!Array.isArray(rawList)) {
                refuse(site, "Plugin shader fields require an array.");
            }
            return rawList.map((item) => {
                if (
                    typeof item !== "object" ||
                    item === null ||
                    Array.isArray(item)
                ) {
                    refuse(site, "Plugin shader fields require named records.");
                }
                const f = item as Record<string, unknown>;
                if (typeof f.name !== "string" || typeof f.type !== "string") {
                    refuse(
                        site,
                        "Plugin shader fields require string name and type.",
                    );
                }
                const visibility =
                    uniform &&
                    (f.visibility === "vertex" ||
                        f.visibility === "fragment" ||
                        f.visibility === "vertex-fragment")
                        ? f.visibility
                        : f.visibility === undefined
                          ? undefined
                          : refuse(site, "Unrepresented plugin shader field.");
                return {
                    name: f.name,
                    type: f.type,
                    ...(visibility !== undefined ? { visibility } : {}),
                };
            });
        };
        if (typeof record.getUniforms === "function") {
            if (family !== "pbr") {
                refuse(
                    site,
                    "Standard plugin UBO and varying transport is not admitted.",
                );
            }
            const rawUniforms = (record.getUniforms as () => unknown)();
            if (
                typeof rawUniforms !== "object" ||
                rawUniforms === null ||
                Array.isArray(rawUniforms) ||
                !("ubo" in rawUniforms)
            ) {
                refuse(
                    site,
                    "Plugin uniforms require a ubo declaration array.",
                );
            }
            uniforms = parseExecutedFields(
                (rawUniforms as Record<string, unknown>).ubo,
                true,
            );
        }
        if (typeof record.getVaryings === "function") {
            if (family !== "pbr") {
                refuse(
                    site,
                    "Standard plugin UBO and varying transport is not admitted.",
                );
            }
            varyings = parseExecutedFields(
                (record.getVaryings as () => unknown)(),
                false,
            );
        }
        manifests.push({
            name,
            ...(priority !== undefined ? { priority } : {}),
            ...(fragment ? { fragment } : {}),
            ...(vertex ? { vertex } : {}),
            ...(samplers && samplers.length > 0 ? { samplers } : {}),
            ...(defines ? { defines } : {}),
            ...(uniforms && uniforms.length > 0 ? { uniforms } : {}),
            ...(varyings && varyings.length > 0 ? { varyings } : {}),
        });
        writesUniforms.push(typeof record.writeUbo === "function");
    }
    return { manifests, writesUniforms };
}
