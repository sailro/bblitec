/**
 * A CSG source mesh as generation replays it: the builder call that made the
 * mesh, and its options as numbers. The entry compiler and the IR's engine
 * reach both decide a CSG solid's source here, each over its own reading of
 * the syntax (`CsgSourceServices`) and of the options' numbers
 * (`CsgBuilderOptions`).
 */
import ts from "typescript";
import { BOX_OPTIONS, SPHERE_OPTIONS } from "../engine-operations.js";
import {
    bakeCsgMesh,
    type BakedCsgMesh,
    type CsgSolidPlan,
    type CsgSourceMesh,
} from "../pinned-csg.js";
import {
    bakeCsg2Meshes,
    csg2MaterialSlotCount,
    type Csg2SolidPlan,
} from "../pinned-csg2.js";
import { stringLiteral } from "../cpp-literals.js";
import { recordAt } from "./record-access.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";

/** The syntax services the builder-call proof reads. */
export interface CsgSourceServices {
    readonly unwrap: (node: ts.Expression) => ts.Expression;
    readonly valueSymbol: (node: ts.Identifier) => ts.Symbol | undefined;
}

/**
 * The builder call a CSG source mesh came from, wherever the scene spelled
 * it.
 *
 * `createCsgFromMesh` reads a mesh's retained CPU geometry and bakes its
 * world matrix into every polygon, so generation has to replay the pinned
 * factory that built it AND know the mesh still stands where that factory
 * left it. One question decides both: which call produced this argument.
 *
 * Two spellings answer it. The argument may BE the builder call, which
 * nothing can have moved yet. Or it may name a local binding whose
 * initializer is that call and whose only prior uses assign its material.
 * Material setters do not alter geometry or the world transform; a `position` write, a
 * helper handed the mesh, or a callback closing over it all mention the
 * binding earlier. Naming the builder CALL rather than reading a
 * descriptor off the mesh's own value is what closes the other direction:
 * a helper that creates a mesh, moves it and returns it hands back a value
 * whose builder call this never sees.
 *
 * Everything else -- a parameter, a helper's return, a collection element
 * -- refuses by name rather than being baked at a transform generation
 * would have had to track.
 */
export function csgSourceCall(
    services: CsgSourceServices,
    argument: ts.Expression,
): ts.CallExpression | undefined {
    const expression = services.unwrap(argument);
    if (ts.isCallExpression(expression)) return expression;
    if (!ts.isIdentifier(expression)) return undefined;
    const source = expression.getSourceFile();
    const limit = expression.getStart(source);
    const symbol = services.valueSymbol(expression);
    if (!symbol) return undefined;
    const earlier: ts.Identifier[] = [];
    const visit = (node: ts.Node): void => {
        // A subtree starting at or after this argument can hold no
        // earlier occurrence, so the walk stops at the call.
        if (node.getStart(source) >= limit) return;
        if (
            ts.isIdentifier(node) &&
            node.text === expression.text &&
            services.valueSymbol(node) === symbol
        ) {
            // Material writes cannot change retained geometry or the world
            // transform. Every other previous use still withdraws the proof.
            const property = node.parent;
            const assignment = property?.parent;
            if (!(
                ts.isPropertyAccessExpression(property) &&
                property.expression === node &&
                property.name.text === "material" &&
                ts.isBinaryExpression(assignment) &&
                assignment.left === property &&
                assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken
            )) {
                earlier.push(node);
            }
        }
        node.forEachChild(visit);
    };
    visit(source);
    const declaration = earlier[0]?.parent;
    if (
        earlier.length !== 1 ||
        !declaration ||
        !ts.isVariableDeclaration(declaration) ||
        declaration.name !== earlier[0] ||
        !declaration.initializer
    ) {
        return undefined;
    }
    const initializer = services.unwrap(declaration.initializer);
    return ts.isCallExpression(initializer) ? initializer : undefined;
}

/**
 * A builder call's options as generation reads them: none, a number (the
 * pin's `createBox(engine, size)` shorthand), a bag whose options each read
 * as a number (`undefined` where one does not settle, `"absent"` where the
 * bag holds none), or anything else.
 */
export type CsgBuilderOptions =
    | { readonly kind: "absent" }
    | { readonly kind: "scalar"; readonly value: number | undefined }
    | {
          readonly kind: "bag";
          readonly option: (name: string) => number | undefined | "absent";
      }
    | { readonly kind: "other" };

/**
 * The descriptor a builder call carries, by its factory's imported name.
 *
 * The bake replays the pinned factory with these values, so an option that
 * does not settle to a number leaves the descriptor unbuilt and the CSG
 * call refuses by name. The names come from the one list the native
 * builder validates against, so an option this reader silently ignored
 * could not stop reaching the geometry.
 */
export function csgSourceMesh(
    factory: string | undefined,
    options: CsgBuilderOptions,
): CsgSourceMesh | undefined {
    const bag = <Name extends string>(
        names: readonly Name[],
    ): Partial<Record<Name, number>> | undefined => {
        if (options.kind !== "bag") return undefined;
        const values: Partial<Record<Name, number>> = {};
        for (const name of names) {
            const value = options.option(name);
            if (value === "absent") continue;
            if (value === undefined) return undefined;
            values[name] = value;
        }
        return values;
    };
    if (factory === "createBox") {
        if (options.kind === "absent") return { factory, options: 1 };
        if (options.kind === "scalar")
            return options.value === undefined
                ? undefined
                : { factory, options: options.value };
        const values = bag(BOX_OPTIONS.names);
        return values && { factory, options: values };
    }
    if (factory === "createSphere") {
        if (options.kind === "absent") return { factory, options: {} };
        const values = bag(SPHERE_OPTIONS.names);
        return values && { factory, options: values };
    }
    return undefined;
}

/**
 * `createMeshFromCsg`: the pinned bake of a solid, one mesh from its
 * packaged streams (`CSG_OUTPUT_MESH`). Both pipelines plan, bake and
 * refuse it here; what it reaches is the rows' (`CSG_OUTPUT_FEATURES`).
 */
export const CSG_OUTPUT = {
    sourceRefusal:
        "createCsgFromMesh replays the pinned factory that built the mesh's retained CPU geometry and bakes its world matrix into every polygon, so the reached slice is createBox or createSphere with generation-known options, named here or by a local binding whose first use is this call.",
    materialSlotRefusal:
        "A CSG material slot tags every polygon the solid carries, so it is generation-known.",
    solidRefusal: "This CSG solid carries no generation-known plan.",
    nameRefusal:
        "A CSG mesh's name is generation-known: the solid is replayed at generation and the mesh it produces is named there.",
    /** `createMeshFromCsg(engine, solid, name = "csg")`. */
    defaultName: "csg",
    /** The pin's one output of `plan`, named `name`. */
    bake: (
        plan: CsgSolidPlan,
        name: string,
    ): readonly {
        readonly name: string;
        readonly geometry: BakedCsgMesh;
    }[] => [{ name, geometry: bakeCsgMesh(plan, name) }],
};

/**
 * `createMeshFromCsg2` / `createMeshesFromCsg2`: the pinned bake of a
 * solid, each output a mesh from its packaged streams (`CSG_OUTPUT_MESH`)
 * with its slot's material, which the list names among Standard
 * materials. Both pipelines bake and refuse it here; what it reaches is
 * the rows' (`CSG2_OUTPUT_FEATURES`).
 */
export const CSG2_OUTPUT = {
    materialListRefusal:
        "CSG2 material partitioning requires a generation-known material list.",
    standardRefusal:
        "CSG2 material partitioning currently requires Standard materials.",
    nameRefusal: "A CSG2 output name must be generation-known.",
    absentSlotRefusal: "The pinned CSG2 output named an absent material slot.",
    /** `createMeshFromCsg2(engine, solid, name = "csg2")`. */
    defaultName: "csg2",
    /** The pin's outputs of `plan`, partitioned by `materialCount` slots where given. */
    bake(
        plan: Csg2SolidPlan,
        name: string,
        materialCount: number | undefined,
        fail: (message: string) => never,
    ): ReturnType<typeof bakeCsg2Meshes> {
        try {
            return bakeCsg2Meshes({
                plan,
                name,
                ...(materialCount === undefined ? {} : { materialCount }),
            });
        } catch (error) {
            if (error instanceof Error) fail(error.message);
            throw error;
        }
    },
};

/**
 * A CSG output mesh of either version (`CSG_OUTPUT`, `CSG2_OUTPUT`): made
 * from its packaged streams (`bakedMeshAsset`), recorded, and given its
 * slot's material where it takes one.
 */
export const CSG_OUTPUT_MESH = {
    /** An output's mesh over its read streams (`bakedGeometryCpp`'s fields). */
    meshCpp: (
        engine: string,
        name: string,
        streams: {
            readonly positions: string;
            readonly normals: string;
            readonly indices: string;
            readonly uvs: string;
        },
    ): string =>
        `bbl::create_mesh_from_data(${engine}, ${stringLiteral(name)}, ${streams.positions}, ${streams.normals}, ${streams.indices}, ${streams.uvs}, {}, {}, {})`,
    /** An output's material, its slot's in the list. */
    materialCpp: (engine: string, mesh: string, material: string): string =>
        `${recordAt(`${engine}.meshes`, mesh)}.material = ${material};`,
    /** An output's scene mesh, with its Standard material where it takes one; its index. */
    record(
        manifest: Pick<
            SceneManifestRecorder,
            "recordSceneMesh" | "recordSceneMeshMaterial"
        >,
        material:
            | { readonly standardMaterialPluginIndex?: number | undefined }
            | undefined,
    ): number {
        const index = manifest.recordSceneMesh("from-data", {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        });
        if (material)
            manifest.recordSceneMeshMaterial(index, {
                pbrMaterial: null,
                nodeMaterial: null,
                standardMaterial: true,
                standardMaterialPluginIndex:
                    material.standardMaterialPluginIndex,
            });
        return index;
    },
};

/** Why a CSG2 solid is refused before `initializeCsg2Async`. */
export const CSG2_READY_REFUSAL =
    "CSG2 requires initializeCsg2Async before creating a solid.";

/** Why a CSG2 operation refuses a solid generation does not plan, or one disposed. */
export const CSG2_SOLID_REFUSAL =
    "CSG2 requires a live generation-known solid; this solid is absent or disposed.";

/** Why `createCsg2FromMesh` refuses a source other than `csgSourceMesh` builds. */
export const CSG2_SOURCE_REFUSAL =
    "createCsg2FromMesh requires an unchanged identity-transform createBox/createSphere with generation-known options; only preceding material assignments are permitted.";

/**
 * A CSG2 solid's material slot: the one generation knows, an integer in
 * the pin's slot range; refuses another.
 */
export function csg2MaterialSlot(
    slot: number | undefined,
    fail: (message: string) => never,
): number {
    const count = csg2MaterialSlotCount();
    if (
        slot === undefined ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        slot >= count
    )
        return fail(
            `A CSG2 material slot must be a generation-known integer in [0, ${count - 1}].`,
        );
    return slot;
}
