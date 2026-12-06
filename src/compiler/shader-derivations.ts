// Shader materials a program derives from another material's creation
// options (`createShaderMaterial({ ...recipe.options, ... })`), and the
// fields the pin's `createShaderMaterial` builds from its options
// (`pinnedShaderMaterialField`): whether generation must keep a creation's
// options (`keepsShaderCreations`).
import ts from "typescript";
import type { LoweringServices } from "./lowering-services.js";
import { sourceFilesWalk } from "./analysis-walk.js";
import {
    isSuspensionPoint,
    outermostWrapper,
    unwrapExpression,
} from "./syntax.js";
import { isPinnedType } from "./data-types.js";
import type { ShaderStage } from "../shader-ir.js";

/**
 * One own key of a record: plain data generation knows, plain data some of
 * whose leaves only the run time holds (`RuntimeLeaf`), `undefined`, or a
 * value only the run time holds.
 */
export type RecordFact =
    | { readonly json: unknown }
    | { readonly partial: unknown }
    | "undefined"
    | "runtime";

/** A record's own keys in order, with what each holds. */
export type RecordFacts = ReadonlyMap<string, RecordFact>;

/** What `createShaderMaterial` read its options as, carried by the material. */
export interface ShaderCreation {
    readonly options: RecordFacts;
    /** The binding that named the options object, in the scope that read it. */
    readonly binding?: { readonly symbol: ts.Symbol; readonly scope: object };
    /** The creation expression, and its per-material immutable side-table facts. */
    readonly site?: ts.CallExpression;
}

/** A `get` of a recipe map: the map, and the material key as spelled there. */
export interface ShaderRecipeLookup {
    readonly map: ts.Symbol;
    readonly engineCpp: string;
}

export type ShaderDerivationContext = Pick<
    LoweringServices,
    | "checker"
    | "compileValue"
    | "cppString"
    | "evaluationOrder"
    | "fail"
    | "objectProperty"
    | "program"
    | "propertyName"
    | "sceneManifest"
    | "symbols"
    | "unwrap"
>;

/** `createShaderMaterial` calls whose options spread a member chain. */
const derivationSites = sourceFilesWalk(
    (node: ts.Node, symbols: ShaderDerivationContext["symbols"]) =>
        ts.isCallExpression(node) &&
        node.arguments.length === 1 &&
        ts.isObjectLiteralExpression(node.arguments[0]!) &&
        node.arguments[0].properties.some(
            (property) =>
                ts.isSpreadAssignment(property) &&
                ts.isPropertyAccessExpression(
                    unwrapExpression(property.expression),
                ),
        ) &&
        symbols.importedName(node.expression) === "createShaderMaterial"
            ? node
            : undefined,
);

/**
 * Whether the program derives a shader material from a recipe's options:
 * only then do recipe maps keep their stores.
 */
function derivesShaderMaterials(
    context: Pick<ShaderDerivationContext, "program" | "symbols">,
): boolean {
    return (
        derivationSites(context.program.getSourceFiles(), context.symbols)
            .length > 0
    );
}

/** A ShaderMaterial field the pin's `createShaderMaterial` builds from its options. */
interface ShaderMaterialField {
    /** The option the field is built from. */
    readonly option: string;
    /** Every option the pin's value of the field reads, where it reads others too. */
    readonly reads?: readonly string[];
    /** An option `createShaderMaterial` validates whatever it builds. */
    readonly required?: true;
    /** A WGSL source: the stage `createShaderMaterial` compiles it as. */
    readonly stage?: ShaderStage;
    /** An option holding a declaration list, read item by item. */
    readonly items?: true;
    /** Generation reads the field as the plain data the pin builds (`pinnedShaderMaterialField`). */
    readonly built?: true;
    /**
     * The member of each option item the pin copies into the field's item
     * at the same index, reading it otherwise only in checks the creation
     * made (`compileShaderUniformComponents`): its run-time leaves are the
     * field's.
     */
    readonly copies?: string;
    /**
     * The native list holding the field's names (`bbl::ShaderDeclarationList`);
     * `names` where its entries are the names themselves.
     */
    readonly nativeList?: { readonly cpp: string; readonly names?: true };
}

/**
 * The ShaderMaterial fields `createShaderMaterial` builds from its options.
 * A material view redefines the public ones; the pin's own (`_`-prefixed)
 * stay its source's.
 */
const SHADER_MATERIAL_FIELDS: Readonly<Record<string, ShaderMaterialField>> = {
    vertexSource: {
        option: "vertexSource",
        required: true,
        stage: "vertex",
        built: true,
    },
    fragmentSource: {
        option: "fragmentSource",
        required: true,
        stage: "fragment",
        built: true,
    },
    attributes: {
        option: "attributes",
        required: true,
        nativeList: {
            cpp: "bbl::ShaderDeclarationList::attributes",
            names: true,
        },
    },
    uniformDecls: {
        option: "uniforms",
        items: true,
        built: true,
        copies: "defaultValue",
        nativeList: { cpp: "bbl::ShaderDeclarationList::uniforms" },
    },
    samplerDecls: {
        option: "samplers",
        items: true,
        built: true,
        nativeList: { cpp: "bbl::ShaderDeclarationList::samplers" },
    },
    _externalTextureDecls: { option: "externalTextures", items: true },
    storageBufferDecls: {
        option: "storageBuffers",
        items: true,
        built: true,
        nativeList: { cpp: "bbl::ShaderDeclarationList::storage_buffers" },
    },
    needAlphaBlending: {
        option: "needAlphaBlending",
        reads: ["needAlphaBlending", "blend"],
    },
    blendMode: { option: "blendMode" },
    blend: { option: "blend" },
    transmissive: { option: "transmissive" },
    needAlphaTesting: { option: "needAlphaTesting" },
    backFaceCulling: { option: "backFaceCulling" },
    depthWrite: {
        option: "depthWrite",
        reads: ["depthWrite", "needAlphaBlending", "blend"],
    },
    depthCompare: { option: "depthCompare" },
    depthOnlyFragment: { option: "depthOnlyFragment" },
    depthBias: { option: "depthBias" },
    depthBiasSlopeScale: { option: "depthBiasSlopeScale" },
};

/** The ShaderMaterial field `name` names, when `createShaderMaterial` builds one. */
function shaderMaterialField(name: string): ShaderMaterialField | undefined {
    return Object.hasOwn(SHADER_MATERIAL_FIELDS, name)
        ? SHADER_MATERIAL_FIELDS[name]
        : undefined;
}

/**
 * Whether the native declaration list of field `list` lowers `method` over
 * it (`shader-declaration-lists.ts`): `some` over any list, `includes`
 * over a list of names.
 */
function nativeListSearch(list: string, method: string): boolean {
    const native = shaderMaterialField(list)?.nativeList;
    return (
        native !== undefined &&
        (method === "some" || (method === "includes" && native.names === true))
    );
}

/**
 * Whether a field read is one the native declaration list lowers: the list
 * a `for (const <name> of ...)` walks, or the receiver of a search
 * `nativeListSearch` names.
 */
function readsNativeDeclarationList(
    read: ts.PropertyAccessExpression,
): boolean {
    if (
        ts.isOptionalChain(read) ||
        !shaderMaterialField(read.name.text)?.nativeList
    )
        return false;
    const outer = outermostWrapper(read);
    const parent = outer.parent;
    if (ts.isForOfStatement(parent)) {
        const head = parent.initializer;
        return (
            parent.expression === outer &&
            !isSuspensionPoint(parent) &&
            ts.isVariableDeclarationList(head) &&
            head.declarations.length === 1 &&
            ts.isIdentifier(head.declarations[0]!.name)
        );
    }
    return (
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === outer &&
        !parent.questionDotToken &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression === parent &&
        !parent.parent.questionDotToken &&
        nativeListSearch(read.name.text, parent.name.text)
    );
}

/** Whether a type is the pin's ShaderMaterial, or an intersection holding it. */
function isShaderMaterialType(type: ts.Type): boolean {
    return type.isIntersection()
        ? type.types.some(isShaderMaterialType)
        : isPinnedType(type, ["ShaderMaterial"]);
}

/**
 * Reads of a ShaderMaterial's built fields the native declaration lists do
 * not lower, and `createMaterialView` calls.
 */
const factReads = sourceFilesWalk(
    (
        node: ts.Node,
        symbols: ShaderDerivationContext["symbols"],
        checker: ts.TypeChecker,
    ) =>
        (ts.isCallExpression(node) &&
            symbols.importedName(node.expression) === "createMaterialView") ||
        (ts.isPropertyAccessExpression(node) &&
            shaderMaterialField(node.name.text)?.built &&
            !readsNativeDeclarationList(node) &&
            isShaderMaterialType(checker.getTypeAtLocation(node.expression)))
            ? node
            : undefined,
);

/**
 * Whether shader material creations keep the options they read: the program
 * derives a material from a recipe, reads a field the pin builds from the
 * options, or views a material.
 */
export function keepsShaderCreations(
    context: Pick<ShaderDerivationContext, "checker" | "program" | "symbols">,
): boolean {
    return (
        derivesShaderMaterials(context) ||
        factReads(
            context.program.getSourceFiles(),
            context.symbols,
            context.checker,
        ).length > 0
    );
}
