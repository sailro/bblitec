import type { ValueBase, ValueKind } from "../types.js";
import type { ValuePayloads } from "./payloads.js";

type PayloadKey = {
    [K in keyof ValuePayloads]: keyof ValuePayloads[K];
}[keyof ValuePayloads];
type PayloadValue<K extends keyof ValuePayloads> = {
    [P in K]: ValueBase & { kind: P } & ValuePayloads[P] &
        Partial<Record<Exclude<PayloadKey, keyof ValuePayloads[P]>, never>>;
}[K];

/**
 * The value kind determines which compile-time payload it may carry. A value
 * is compiler state: its fields are written in place only through
 * `writable()`.
 */
export type Value<K extends ValueKind = ValueKind> = Readonly<
    | PayloadValue<Extract<K, keyof ValuePayloads>>
    | (ValueBase & { kind: Exclude<K, keyof ValuePayloads> } & Partial<
              Record<PayloadKey, never>
          >)
>;

/** The shader variants a material may draw, when generation knows them. */
export function shaderVariantsOf(value: Value): readonly string[] | undefined {
    if (value.sceneShaderVariant !== undefined)
        return [value.sceneShaderVariant];
    return value.possibleSceneShaderVariants?.length
        ? value.possibleSceneShaderVariants
        : undefined;
}

/**
 * The variant facts of a material drawing one of `variants`: the one
 * variant it draws, or the variants it may draw.
 */
export function shaderVariantFacts(
    variants: readonly string[],
): Pick<
    Value,
    "shaderVariant" | "sceneShaderVariant" | "possibleSceneShaderVariants"
> {
    const distinct = [...new Set(variants)].sort();
    if (distinct.length === 1)
        return {
            shaderVariant: distinct[0]!,
            sceneShaderVariant: distinct[0]!,
        };
    return distinct.length > 1 ? { possibleSceneShaderVariants: distinct } : {};
}

/**
 * The boolean a compiled condition is known to be: the `true` / `false`
 * spelling a condition, presence or truthiness lowering folds to.
 */
export function knownCondition(cpp: string | undefined): boolean | undefined {
    return cpp === "true" ? true : cpp === "false" ? false : undefined;
}

/** A JsonValue holding an absence: `undefined` is the empty value, `null` JSON null. */
export function jsonAbsenceCpp(
    absence: "undefined" | "null",
    namespace = "bbl::js",
): string {
    return absence === "undefined"
        ? `${namespace}::JsonValue{}`
        : `${namespace}::JsonValue::null_value()`;
}

/** The native test that an optional expression holds a value. */
export function optionalPresentCpp(cpp: string): string {
    return `${cpp}.has_value()`;
}

/** Whether a material value is a PBR material's: a scene creation or a loaded asset's. */
export function isPbrMaterialValue(value: {
    readonly scenePbrMaterialIndex?: number | undefined;
    readonly assetPbrMaterial?: true | undefined;
}): boolean {
    return (
        value.scenePbrMaterialIndex !== undefined ||
        value.assetPbrMaterial === true
    );
}

/** The material family generation knows for a material value, or undefined where it does not. */
export type MaterialFamily = "pbr" | "standard" | "shader" | "node";

export function knownMaterialFamily(value: {
    readonly scenePbrMaterialIndex?: number | undefined;
    readonly assetPbrMaterial?: true | undefined;
    readonly standardMaterial?: unknown;
    readonly nodeMaterialIndex?: number | undefined;
    readonly shaderVariant?: string | undefined;
    readonly sceneShaderVariant?: string | undefined;
    readonly possibleSceneShaderVariants?: readonly string[] | undefined;
}): MaterialFamily | undefined {
    if (isPbrMaterialValue(value)) return "pbr";
    if (value.standardMaterial) return "standard";
    if (value.nodeMaterialIndex !== undefined) return "node";
    if (
        value.shaderVariant !== undefined ||
        value.sceneShaderVariant !== undefined ||
        (value.possibleSceneShaderVariants?.length ?? 0) > 0
    )
        return "shader";
    return undefined;
}
