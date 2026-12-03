/**
 * A material's `plugins` list folded at generation for the IR pipeline,
 * through the entry compiler's own fold (`foldMaterialPluginList`): its
 * plugins are object literals, written in place or held by module constants
 * only plugin stores read, their custom code run closed
 * (`closedRunContext`). What the fold would compile as a value (a
 * priority, a plugin held elsewhere) refuses, but a factory's argument and
 * the textures and the uniform writer its members name: the run calls a
 * plugin's `bindTextures` and `writeUbo` on the plugin object itself
 * (`pluginListAttachCpp`).
 *
 * A list a creation takes (`createPbrMaterial`'s `plugins`) names each
 * plugin through the program's values (`pluginSite`): an object literal a
 * factory call returns, which folds with the factory's parameters at that
 * call's arguments generation knows (its custom code closing over the
 * locals they decide, its name and defines).
 */
import ts from "typescript";
import {
    executeApplicationFunction,
    type ExecutedArgument,
} from "../compiler/executed-application-function.js";
import type { MaterialPluginFoldContext } from "../compiler/material-plugin.js";
import type { Value } from "../compiler/types.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { resolvedSymbol } from "../compiler/symbols.js";
import {
    isConstDeclaration,
    objectProperty,
    propertyKey,
    unwrapExpression,
} from "../compiler/syntax.js";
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
import type { IrExpression, IrFunction, IrLocal } from "./model.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    materialPluginsAttachCpp,
    type FoldedMaterialPlugins,
} from "../compiler/material-plugin.js";
import { materialPluginOrder } from "../pinned-material-plugins.js";
import { refuse } from "./refusal.js";
import { closedRunContext } from "./shader-builders.js";
import { walker, walkFunction } from "./walk.js";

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
): string {
    return [
        materialPluginsAttachCpp(engine, material, signature),
        ...members.flatMap(({ index, samplers, writes }) => {
            const plugin = `bbl::ir::element(${list}, ${index}.0)`;
            return [
                ...(samplers.length > 0
                    ? [
                          `bbl::ir::add_material_plugin_bound_textures(${engine}, ${material}, ${plugin}, {${samplers
                              .map(
                                  (each) =>
                                      `{${stringLiteral(each.texture)}, ${stringLiteral(each.sampler)}}`,
                              )
                              .join(", ")}});`,
                      ]
                    : []),
                ...(writes
                    ? [
                          `bbl::ir::add_material_plugin_writer(${engine}, ${material}, ${plugin});`,
                      ]
                    : []),
            ];
        }),
    ].join(" ");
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

/**
 * The fold's compiler for a plugin list stored at `store`, or a creation
 * takes there: `sites` the plugin object each element of a creation's
 * list is (`pluginSite`), by the element's node.
 */
export function materialPluginFold(
    checker: ts.TypeChecker,
    program: ts.Program,
    store: ts.Node,
    sites?: ReadonlyMap<ts.Node, PluginSite>,
): MaterialPluginFoldContext {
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
            ].find((each) => each.declaration === declaration);
        if (!current || !local) return undefined;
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
            !ts.isSourceFile(statement.parent) ||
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
    const probeStaticArrayLiteral = (
        expression: ts.Expression,
    ): ts.ArrayLiteralExpression | undefined => {
        const resolved = resolve(expression);
        return ts.isArrayLiteralExpression(resolved) ? resolved : undefined;
    };
    return {
        checker,
        program,
        unwrap: unwrapExpression,
        resolveStaticExpression: resolve,
        propertyName: propertyKey,
        objectProperty,
        probeStaticArrayLiteral,
        expectStaticArrayElements: (expression) => {
            const array = probeStaticArrayLiteral(expression);
            if (!array || array.elements.some(ts.isSpreadElement))
                return refuse(
                    expression,
                    "A MaterialPlugin's list other than an array literal generation knows is not reached by the IR pipeline yet.",
                );
            return [...array.elements];
        },
        compileStaticString: (expression) => {
            const resolved = resolve(expression);
            if (
                ts.isStringLiteral(resolved) ||
                ts.isNoSubstitutionTemplateLiteral(resolved)
            )
                return resolved.text;
            const value = known(expression);
            return typeof value === "string"
                ? value
                : refuse(
                      expression,
                      "A MaterialPlugin's string other than one generation knows is not reached by the IR pipeline yet.",
                  );
        },
        // A texture a member names, as the pin's stored texture, and a
        // factory's argument: the reach reads them at run time.
        compileValue: (expression) => {
            const type = checker.getTypeAtLocation(expression);
            if (pinnedHandleKind(type) === "texture") return STORED_TEXTURE;
            if (
                ts.isCallExpression(expression.parent) &&
                expression.parent.arguments.some(
                    (argument) => argument === expression,
                )
            )
                return { kind: "record", cpp: "", recordProperties: {} };
            // A fixed list of textures (a site's `bindTextures` walks),
            // which the plugin binds at run time.
            const elements = checker.isTupleType(type)
                ? checker.getTypeArguments(type as ts.TypeReference)
                : undefined;
            if (
                current &&
                elements?.every(
                    (element) => pinnedHandleKind(element) === "texture",
                )
            )
                return {
                    kind: "tuple",
                    cpp: "",
                    tupleElements: elements.map(() => STORED_TEXTURE),
                };
            const value = literalValue(expression) ?? known(expression);
            return (
                (value === UNKNOWN_AT_GENERATION
                    ? undefined
                    : knownFoldValue(value)) ?? refuse(expression, UNFOLDED)
            );
        },
        withRecordScopes: (_owner, _work, method) =>
            refuse(method ?? store, UNFOLDED),
        // A writer is its plugin object's, called at run time
        // (`pluginListAttachCpp`).
        compileStoredDataFunction: () => "",
        dataValue: () => refuse(store, UNFOLDED),
        runGenerationFunction: (declaration, args, label) =>
            executeApplicationFunction(
                { ...closedRunContext(checker), foldEnclosing: enclosing },
                declaration,
                args,
                label,
            ),
        fail: (node, message) => refuse(node, message),
        bindings: {
            withBoundParameters: (_parameters, work) => work(),
        },
        dataLowerer: {
            fixedTupleElement: (_value, _index, node) => refuse(node, UNFOLDED),
        },
    };
}

/** A texture a plugin member names: the pin's stored texture, read at run time. */
const STORED_TEXTURE: Value = {
    kind: "texture",
    cpp: "",
    textureStorage: "stored",
    dataType: { kind: "handle", handle: "texture" },
};

/** A value generation knows, as the fold reads a constant (a define's, a priority). */
function knownFoldValue(value: GenerationValue): Value | undefined {
    if (typeof value === "boolean")
        return { kind: "boolean", cpp: "", staticBoolean: value };
    if (typeof value === "number")
        return { kind: "number", cpp: "", staticNumber: value };
    if (typeof value === "string")
        return { kind: "string", cpp: "", staticString: value };
    if (value === null || typeof value !== "object" || Array.isArray(value))
        return undefined;
    const properties: Record<string, Value> = {};
    for (const [key, member] of Object.entries(value)) {
        const field = member === undefined ? undefined : knownFoldValue(member);
        if (!field) return undefined;
        properties[key] = field;
    }
    return { kind: "record", cpp: "", recordProperties: properties };
}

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
