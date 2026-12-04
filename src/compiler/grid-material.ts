/**
 * `createGridMaterial`, folded at generation.
 *
 * The pin's grid is a ShaderMaterial: `createGridMaterial` resolves its
 * options, builds its two stages from pure template functions at the
 * resolved option set, and hands them to `createShaderMaterial` with the
 * three system matrices and the five typed uniforms it computes from the
 * options. Generation runs that factory over the scene's own static options
 * and registers the ShaderMaterial it returned as a reached shader program,
 * one per source and state permutation; each material then carries the
 * uniform values the pin computed and normalized. The native shader-material
 * family draws it, so nothing here restates the grid: its sources, uniform
 * layout, blend, culling and depth state are the factory's own.
 */
import { createHash } from "node:crypto";
import ts from "typescript";
import { pinnedModuleFunction } from "../lowering/pinned-shader-builders.js";
import { isShaderSystemMatrix } from "../shader-ir.js";
import { shaderUniformValueLayout } from "../shader-material-programs.js";
import {
    reachFoldedShaderProgram,
    type ShaderMaterialContext,
} from "./shader-material.js";
import type { CompiledShaderProgram } from "./types.js";

const gridModule = "src/material/grid/grid-material.ts";

/** One grid material as the scene reached it. */
export interface ReachedGridMaterial {
    name: string;
    id: number;
    /** Each custom uniform's normalized value, at its value-layout offset. */
    uniforms: ReadonlyArray<{ offset: number; values: readonly number[] }>;
}

/** The option keys whose values are numbers, booleans and triples. */
export const numberOptions = [
    "gridRatio",
    "majorUnitFrequency",
    "minorUnitVisibility",
    "opacity",
    "visibility",
] as const;
export const booleanOptions = [
    "antialias",
    "preMultiplyAlpha",
    "useMaxLine",
    "backFaceCulling",
] as const;
export const tripleOptions = ["mainColor", "lineColor", "gridOffset"] as const;

/** A grid options bag naming another option. */
export const GRID_MATERIAL_OPTIONS_REFUSAL =
    "Grid material options fold at generation: name, colors, spacing, offset, line frequency and visibility, opacity, antialiasing, premultiplication, max-line composition, visibility and culling, each static; an opacity texture is not supported.";



function member(value: unknown, key: string): unknown {
    return typeof value === "object" && value !== null
        ? Reflect.get(value, key)
        : undefined;
}

function refuse(what: string): never {
    throw new Error(`Pinned createGridMaterial ${what}.`);
}

function stringMember(value: unknown, key: string): string {
    const found = member(value, key);
    if (typeof found !== "string") refuse(`no longer returns a string ${key}`);
    return found;
}

function booleanMember(value: unknown, key: string): boolean {
    const found = member(value, key);
    if (typeof found !== "boolean") {
        refuse(`no longer returns a boolean ${key}`);
    }
    return found;
}

function emptyList(value: unknown, key: string): void {
    const found = member(value, key);
    if (!Array.isArray(found) || found.length !== 0) {
        refuse(`returns ${key}, which the fold does not carry`);
    }
}

interface FoldedUniform {
    signature: string;
    name: string;
    values?: readonly number[];
}

/**
 * The ShaderMaterial's uniforms as the program declares them -- a system
 * matrix by its bare name, a typed uniform as `name:type` -- with each typed
 * one's value from the material's own normalized slot.
 */
function foldedUniforms(material: unknown): FoldedUniform[] {
    const declarations = member(material, "uniformDecls");
    const slots = member(material, "_uniformValues");
    if (!Array.isArray(declarations) || !(slots instanceof Map)) {
        refuse("no longer returns its uniform declarations and values");
    }
    return declarations.map((declaration: unknown) => {
        const name = stringMember(declaration, "name");
        const type = stringMember(declaration, "type");
        if (
            isShaderSystemMatrix(name) &&
            member(declaration, "defaultValue") === undefined
        ) {
            return { signature: name, name };
        }
        const value = member(slots.get(name), "value");
        if (!(value instanceof Float32Array)) {
            refuse(`no longer normalizes a value for '${name}'`);
        }
        return { signature: `${name}:${type}`, name, values: [...value] };
    });
}

/** Runs the pinned factory and reads back the ShaderMaterial it built. */
function foldGridMaterial(options: Record<string, unknown>): {
    program: Omit<CompiledShaderProgram, "name">;
    uniforms: FoldedUniform[];
} {
    const material = pinnedModuleFunction(
        gridModule,
        "createGridMaterial",
    )(options);
    for (const key of ["samplerDecls", "storageBufferDecls", "defines"]) {
        emptyList(material, key);
    }
    const attributes = member(material, "attributes");
    if (
        !Array.isArray(attributes) ||
        !attributes.every(
            (attribute): attribute is string => typeof attribute === "string",
        )
    ) {
        refuse("no longer returns its attribute list");
    }
    const blendMode = stringMember(material, "blendMode");
    if (blendMode !== "alpha" && blendMode !== "additive") {
        refuse(`blends in mode '${blendMode}'`);
    }
    // The factory passes no compare, so the material carries the pin's own
    // pass default -- which is what an absent compare means here.
    if (stringMember(material, "depthCompare") !== "greater-equal") {
        refuse("no longer takes the pass's default depth compare");
    }
    if (
        booleanMember(material, "transmissive") ||
        member(material, "_topology") !== undefined
    ) {
        refuse("no longer builds a plain triangle-list material");
    }
    const uniforms = foldedUniforms(material);
    return {
        program: {
            vertexSource: stringMember(material, "vertexSource"),
            fragmentSource: stringMember(material, "fragmentSource"),
            attributes,
            uniforms: uniforms.map(({ signature }) => signature),
            uniformDefaults: [],
            samplers: [],
            samplerDeclarations: [],
            storageBuffers: [],
            defines: [],
            needAlphaBlending: booleanMember(material, "needAlphaBlending"),
            blendMode,
            needAlphaTesting: booleanMember(material, "needAlphaTesting"),
            backFaceCulling: booleanMember(material, "backFaceCulling"),
            depthWrite: booleanMember(material, "depthWrite"),
        },
        uniforms,
    };
}


/** The grid a `createGridMaterial` call built from its options, each one generation knows (`reachGridMaterial`). */
export function reachFoldedGridMaterial(
    context: Pick<ShaderMaterialContext, "sceneManifest" | "fail">,
    call: ts.Node,
    options: Record<string, unknown>,
): ReachedGridMaterial {
    let folded: ReturnType<typeof foldGridMaterial>;
    try {
        folded = foldGridMaterial(options);
    } catch (error: unknown) {
        context.fail(
            call,
            error instanceof Error ? error.message : String(error),
        );
    }
    const name = `grid-material-${createHash("sha256")
        .update(JSON.stringify(folded.program))
        .digest("hex")
        .slice(0, 12)}`;
    const reached = reachFoldedShaderProgram(
        context,
        call,
        name,
        "grid",
        () => ({
            name,
            ...folded.program,
        }),
    );
    const layout = shaderUniformValueLayout(folded.program.uniforms);
    return {
        ...reached,
        uniforms: folded.uniforms.flatMap(({ name: uniform, values }) => {
            const entry = layout.get(uniform);
            return values && entry ? [{ offset: entry.offset, values }] : [];
        }),
    };
}
