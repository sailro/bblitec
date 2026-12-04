// Shader materials derived at run time from another material's own creation
// options, looked up by that material's identity.
//
// A program keeps the options a material was created from in a map keyed by
// the material (`recipes.set(material, { options, ... })`) and later creates
// another material from them (`createShaderMaterial({ ...recipe.options,
// fragmentSource, ... })`, `recipe = recipes.get(source)`). The source is a
// run-time value there, but each store names the variant its key was created
// with and the options generation read to create it, so the derived material
// compiles once per source variant and selects its variant at run time from
// the source's (`derived_shader_variant_<site>`).
//
// Every variant keeps the options it was created from, so a material of a
// known variant answers the fields the pin's `createShaderMaterial` builds
// from them (`pinnedShaderMaterialField`).
import ts from "typescript";
import {
    emissionArray,
    EmissionMap,
    EmissionSet,
} from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import { sourceFilesWalk } from "./analysis-walk.js";
import {
    isSuspensionPoint,
    outermostWrapper,
    unwrapExpression,
} from "./syntax.js";
import { isPinnedType } from "./data-types.js";
import type { ShaderStage } from "../shader-ir.js";
import type { CompiledShaderProgram } from "./types.js";
import { type ShaderSideTableFact } from "./shader-side-tables.js";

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
    readonly sideTables?: Map<ts.Symbol, ShaderSideTableFact>;
}

/** A `get` of a recipe map: the map, and the material key as spelled there. */
export interface ShaderRecipeLookup {
    readonly map: ts.Symbol;
    readonly materialCpp: string;
    readonly engineCpp: string;
}

/** One store of a recipe map whose key's creation options are known. */
interface RecipeStore {
    /** The key material's shader variant. */
    readonly variant: number;
    /** The member holding the key's creation options. */
    readonly member: string;
    readonly options: RecordFacts;
    /** The record's other own keys. */
    readonly members: RecordFacts;
}

/**
 * The programs `createShaderMaterial` created in a compile attempt, with
 * their options and side-table facts: what the next attempt's run-time
 * variant splits take as the whole program's creations.
 */
export type ShaderCreationLedger = readonly {
    readonly program: CompiledShaderProgram;
    readonly creations: readonly (readonly [string, RecordFact])[][];
    readonly sideTables?: readonly (readonly [
        ts.Symbol,
        ShaderSideTableFact,
    ])[];
}[];

export type ShaderDerivationContext = Pick<
    LoweringServices,
    | "captureEmittedLines"
    | "checker"
    | "compileValue"
    | "cppString"
    | "evaluationOrder"
    | "fail"
    | "hasStableNativeBinding"
    | "memberLiteral"
    | "objectProperties"
    | "objectProperty"
    | "probeEmission"
    | "program"
    | "propertyName"
    | "resolveStaticLiteral"
    | "sceneManifest"
    | "staticListItems"
    | "staticLiteralData"
    | "symbols"
    | "unwrap"
>;

/**
 * Creation-owned side-table facts and recipe stores, by material and map.
 * Side-table read snapshots join the creation ledger when later creations
 * change them. A recipe store compiled after a derivation of its map
 * refuses: the recipe derivation's variant table is closed by then.
 */
export class ShaderDerivationRecorder {
    private readonly materials = emissionArray<{
        readonly variant: string;
        readonly creation: ShaderCreation;
    }>();
    private readonly sideTableSeeds = new EmissionMap<
        string,
        ReadonlyMap<ts.Symbol, ShaderSideTableFact>
    >();
    private readonly sideTableReads = new EmissionMap<
        ts.Symbol,
        ReadonlyMap<string, ShaderSideTableFact>
    >();

    public recordMaterial(variant: string, creation: ShaderCreation): void {
        this.materials.push({ variant, creation });
    }

    public seedSideTables(
        variant: string,
        facts: readonly (readonly [ts.Symbol, ShaderSideTableFact])[],
    ): void {
        this.sideTableSeeds.set(variant, new Map(facts));
    }

    private materialSideTable(
        map: ts.Symbol,
        variant: string,
    ): ShaderSideTableFact {
        const facts = this.materials
            .filter((material) => material.variant === variant)
            .map(
                ({ creation }) =>
                    creation.sideTables?.get(map) ?? { absent: true as const },
            );
        const first = facts[0] ?? { absent: true as const };
        return facts.some(
            (fact) => JSON.stringify(fact) !== JSON.stringify(first),
        )
            ? {
                  refusal: `materials of shader variant '${variant}' have different side-table entries (including absence)`,
              }
            : first;
    }

    public readSideTable(map: ts.Symbol, variant: string): ShaderSideTableFact {
        const fact =
            this.sideTableSeeds.get(variant)?.get(map) ??
            this.materialSideTable(map, variant);
        this.sideTableReads.set(
            map,
            new Map([...(this.sideTableReads.get(map) ?? []), [variant, fact]]),
        );
        return fact;
    }
    private readonly stores = new EmissionMap<
        ts.Symbol,
        readonly RecipeStore[]
    >();
    private readonly opaque = new EmissionMap<ts.Symbol, string>();
    private readonly derived = new EmissionSet<ts.Symbol>();
    /** Each derivation site's source variant to derived variant. */
    private readonly sites = emissionArray<ReadonlyMap<number, number>>();
    /** The distinct options each shader variant was compiled from, by variant name. */
    private readonly creations = new EmissionMap<
        string,
        readonly RecordFacts[]
    >();

    /** The JSON identity of each reading `creations` (by variant) and `stores` (by map) hold. */
    private readonly identities = new EmissionMap<
        string | ts.Symbol,
        EmissionSet<string>
    >();

    /** Whether `identity` is a reading `owner` does not hold yet, which it then holds. */
    private firstReading(owner: string | ts.Symbol, identity: string): boolean {
        const known = this.identities.get(owner);
        if (known?.has(identity)) return false;
        if (known) known.add(identity);
        else this.identities.set(owner, new EmissionSet([identity]));
        return true;
    }

    /** The variants `createShaderMaterial` created, as opposed to derived ones. */
    private readonly created = new EmissionSet<string>();
    /** The created variants each run-time variant split compiled arms for. */
    private readonly splits = emissionArray<ReadonlySet<string>>();
    /** The refusals of the sites that met no created variant. */
    private readonly uncreated = emissionArray<() => never>();

    /**
     * Records the options a variant compiled from, once per distinct
     * reading; `created` when `createShaderMaterial` created it.
     */
    public recordCreation(
        variant: string,
        options: RecordFacts,
        created = false,
    ): void {
        if (created) this.created.add(variant);
        if (!this.firstReading(variant, JSON.stringify([...options]))) return;
        this.creations.set(variant, [
            ...(this.creations.get(variant) ?? []),
            options,
        ]);
    }

    /** The variants `createShaderMaterial` created, in reach order of their records. */
    public createdVariants(): readonly string[] {
        return [...this.created];
    }

    /** Records the created variants a run-time variant split compiled arms for. */
    public recordSplit(variants: readonly string[]): void {
        this.splits.push(new Set(variants));
    }

    /**
     * Records the refusal of a site a run-time variant split compiled
     * before any variant was created: a later creation compiles it again
     * (`splitLedger`), and it stands where the program creates none.
     */
    public refuseWithoutCreations(refuse: () => never): void {
        this.uncreated.push(refuse);
    }

    /** Refuses as the first site that met no created variant, where the program creates none. */
    public refuseUncreated(): void {
        if (this.created.size === 0) this.uncreated[0]?.();
    }

    /**
     * The whole program's created variants, when a run-time variant split
     * compiled before some of them were created: the next attempt splits on
     * all of them (`ShaderCreationsRequired`).
     */
    public splitLedger(
        programs: readonly CompiledShaderProgram[],
    ): ShaderCreationLedger | undefined {
        const created = this.createdVariants();
        const changedSideTables = [...this.sideTableReads].some(
            ([map, variants]) =>
                [...variants].some(
                    ([variant, read]) =>
                        JSON.stringify(read) !==
                        JSON.stringify(this.materialSideTable(map, variant)),
                ),
        );
        if (
            !changedSideTables &&
            !this.splits.some((split) =>
                created.some((variant) => !split.has(variant)),
            )
        )
            return undefined;
        return created.map((variant) => ({
            program: programs.find((program) => program.name === variant)!,
            creations: this.creationsOf(variant).map((facts) => [...facts]),
            sideTables: [...this.sideTableReads.keys()].map((map) => [
                map,
                this.materialSideTable(map, variant),
            ]),
        }));
    }

    /** The options a variant compiled from: one entry per distinct reading. */
    public creationsOf(variant: string): readonly RecordFacts[] {
        return this.creations.get(variant) ?? [];
    }

    public recordStore(
        map: ts.Symbol,
        store: RecipeStore | string,
        node: ts.Node,
        context: Pick<LoweringServices, "fail">,
    ): void {
        if (this.derived.has(map))
            context.fail(
                node,
                "A shader material recipe is stored after a material derived from this map compiled; the derivation's variants are closed by then.",
            );
        if (typeof store === "string") {
            if (!this.opaque.has(map)) this.opaque.set(map, store);
            return;
        }
        if (
            !this.firstReading(
                map,
                JSON.stringify([
                    store.variant,
                    store.member,
                    [...store.options],
                    [...store.members],
                ]),
            )
        )
            return;
        this.stores.set(map, [...(this.stores.get(map) ?? []), store]);
    }

    /** The stores a derivation reads, or why the map's recipes are unknown. */
    public recipes(map: ts.Symbol): readonly RecipeStore[] | string {
        return this.opaque.get(map) ?? this.stores.get(map) ?? [];
    }

    /**
     * The variant a derivation site creates from its source's, `source`
     * spelling the source's variant and `variants` the site's table; a
     * recipe map's stores close once one derives from it.
     */
    public derivedVariantCpp(
        map: ts.Symbol | undefined,
        variants: ReadonlyMap<number, number>,
        source: string,
    ): string {
        if (map) this.derived.add(map);
        const site = this.sites.push(variants) - 1;
        return `bblscene::${derivedVariantFunction(site)}(${source})`;
    }

    /** One function per derivation site, from source variant to derived variant. */
    public functionsCpp(): string[] {
        return this.sites.flatMap((variants, site) => [
            ...(site > 0 ? [""] : []),
            `// The shader variant derivation site ${site} creates from its source material's variant.`,
            `[[maybe_unused]] inline std::uint32_t ${derivedVariantFunction(site)}(std::uint32_t source) {`,
            "    switch (source) {",
            ...[...variants]
                .sort(([left], [right]) => left - right)
                .map(
                    ([source, derived]) =>
                        `        case ${source}u: return ${derived}u;`,
                ),
            '        default: throw std::runtime_error("A material derivation reached a source shader variant generation did not derive from.");',
            "    }",
            "}",
        ]);
    }
}

/** The function a derivation site's table compiles to. */
function derivedVariantFunction(site: number): string {
    return `derived_shader_variant_${site}`;
}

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
