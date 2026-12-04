import { type LineMaterialPermutation } from "../line-material.js";
import { floatLiteral } from "../../cpp-literals.js";

/** The options a reached `createLineMaterial` may name. */
export const LINE_MATERIAL_OPTIONS = [
    "name",
    "color",
    "useVertexColor",
    "useVertexAlpha",
    "useThinInstances",
    "useThinInstanceColors",
    "depthWrite",
] as const;

/** The `createLineSystem` options that describe geometry rather than material. */
const GEOMETRY_OPTIONS = ["name", "lines", "colors", "material"] as const;

/** A line material's and a line system's refusals, in either pipeline. */
export const LINE_MATERIAL_REFUSALS = {
    options:
        "Reached line materials support name, color, vertex-colour and vertex-alpha state, thin instances and depthWrite.",
    material: "A line system's material comes from createLineMaterial.",
    update: "A line-system update supports lines and colors.",
} as const;

/** A `createLineSystem` option its material owns, given one: the first the call names too. */
export function lineSystemOwnedOption(
    names: readonly string[],
): string | undefined {
    return LINE_SYSTEM_OPTIONS.find(
        (option) =>
            !GEOMETRY_OPTIONS.includes(
                option as (typeof GEOMETRY_OPTIONS)[number],
            ) && names.includes(option),
    );
}

/** A line system given a `material` that also names `owned`. */
export function lineSystemOwnedRefusal(owned: string): string {
    return `A line system given a \`material\` cannot also set \`${owned}\`; the material owns it.`;
}

/** The options a reached `createLineSystem` may name. */
const LINE_SYSTEM_OPTIONS = [
    "name",
    "lines",
    "colors",
    "color",
    "useVertexAlpha",
    "useThinInstances",
    "useThinInstanceColors",
    "material",
] as const;

/**
 * What a line-system call names its geometry and defaults: `createLines`
 * is the pin's one polyline through `createLineSystem`, its `points` the
 * one row of `lines` and its `colors` the one row of colours.
 */
interface LineSystemShape {
    readonly options: readonly string[];
    readonly supported: string;
    readonly missing: string;
    readonly name: string;
    readonly points: boolean;
}

export const LINE_SYSTEM_SHAPE: LineSystemShape = {
    options: LINE_SYSTEM_OPTIONS,
    supported:
        "Reached line systems support name, lines, colors, color, vertex alpha, thin instances and a material.",
    missing: "A line system requires its `lines`.",
    name: "lineSystem",
    points: false,
};

export const LINES_SHAPE: LineSystemShape = {
    options: LINE_SYSTEM_OPTIONS.map((option) =>
        option === "lines" ? "points" : option,
    ),
    supported:
        "Reached lines support name, points, colors, color, vertex alpha, thin instances and a material.",
    missing: "Lines require their `points`.",
    name: "lines",
    points: true,
};

/**
 * A line material whose colour differs from its program's registered one
 * (`lineMaterialOwnColor`): created, then its `lineColor` uniform at
 * `offset` written, as both pipelines spell it.
 */
export function ownColorLineMaterialCpp(
    engine: string,
    created: string,
    offset: number,
    color: readonly number[],
): string {
    return `[&] { const auto material = ${created}; bbl::set_shader_uniform_value(${engine}, material, ${offset}u, ${color.map((component) => floatLiteral(component)).join(", ")}); return material; }()`;
}

/** A line system's creation: its mesh name, its rows of points and of colours, and its material. */
export function lineSystemCreationCpp(
    engine: string,
    name: string,
    lines: string,
    colors: string | undefined,
    material: string,
): string {
    return `bbl::create_line_system(${engine}, ${name}, ${lines}, ${colors ?? "{}"}, ${material})`;
}

/** A line material of a registered permutation (`reachLineMaterialProgram`). */
export function lineMaterialCreationCpp(
    engine: string,
    variant: number,
): string {
    return `bbl::create_shader_material(${engine}, ${variant}u)`;
}

/** A line system's geometry replaced: its rows of points and of colours. */
export function lineSystemUpdateCpp(
    engine: string,
    mesh: string,
    lines: string,
    colors: string | undefined,
): string {
    return `bbl::update_line_system(${engine}, ${mesh}, ${lines}, ${colors ?? "{}"})`;
}

/**
 * A line system's material variant checked against the colour layout of its
 * geometry, as the pin checks it at load (the compiler knows both halves,
 * so it refuses here instead): a line factory's program, its vertex colours
 * where the geometry carries colours.
 */
export function checkLineSystemPermutation(
    permutation: LineMaterialPermutation | undefined,
    hasColors: boolean,
    fail: (message: string) => never,
): void {
    if (!permutation) fail(LINE_MATERIAL_REFUSALS.material);
    if (permutation.useVertexColor !== hasColors)
        fail(
            "createLineSystem requires material.useVertexColor to match the line color-buffer layout.",
        );
}

/** A line material's thin-instance flags, as the pin requires them together. */
export function checkLineThinInstanceFlags(
    useThinInstances: boolean,
    useThinInstanceColors: boolean,
    fail: (message: string) => never,
): void {
    if (useThinInstanceColors && !useThinInstances)
        fail(
            "createLineMaterial requires useThinInstances when useThinInstanceColors is enabled.",
        );
}

/** Rows of per-point values generation knows, as the nested C++ data the generated flatten reads. */
export function lineRowsCpp(
    type: "bbl::Vec3" | "bbl::Vec4",
    rows: readonly (readonly (readonly number[])[])[],
): string {
    return `std::vector<std::vector<${type}>>{${rows
        .map(
            (row) =>
                `{${row.map((lanes) => `${type}{${lanes.map(floatLiteral).join(", ")}}`).join(", ")}}`,
        )
        .join(", ")}}`;
}
