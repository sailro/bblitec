/**
 * The line-system family: `createLineSystem`, `createLineMaterial` and
 * `updateLineSystem`.
 *
 * A line system is not a new renderable. Upstream concatenates the polylines
 * into one indexed mesh, records `_topology = 2` on it, and draws it with an
 * ordinary `ShaderMaterial` whose `_topology` is `"line-list"` — so the port
 * reaches it through the two mechanisms it already owns, the plain-data mesh
 * (`createMeshFromData`) and the scene-local shader variant, and the only
 * genuinely new quantity is the primitive topology the pipeline is built at.
 *
 * Both halves come from the pin rather than from here: the **material's
 * WGSL** is what `line-material.ts`'s own `vertexSource`/`fragmentSource`
 * builders return, executed at generation (`PinnedShaderBuilders`), and the
 * **geometry** is `create-line-system.ts`'s own bodies, lowered whole over
 * native points, colours and meshes.
 */
import ts from "typescript";
import { containsPinnedErrorMessage } from "./pinned-error.js";
import type { LoweredSource, LoweringContext } from "./context.js";
import { PinnedShaderBuilders } from "./pinned-shader-builders.js";
import {
    type CallAdapter,
    PinnedRecordModel,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    arrayOf,
    descriptor,
    matrixValues,
    optionalOf,
    reads,
    recordOf,
    recordScalars,
    tupleOf,
    typedF32,
} from "./record-shapes.js";
import type { CompiledShaderProgram } from "../compiler/types.js";
import { recordAt } from "../compiler/record-access.js";

const lineMaterialModule = "src/material/line/line-material.ts";
const lineSystemModule = "src/mesh/create-line-system.ts";
const meshFactoriesModule = "src/mesh/mesh-factories.ts";

const { number } = recordScalars;
const XYZ = tupleOf([number, number, number]);

/** A native vector's lanes under the names the pin gives them. */
const lanes = (
    pinned: string,
    cpp: string,
    names: readonly (readonly [string, string])[],
): RecordSpec =>
    descriptor(
        pinned,
        cpp,
        names.map(([name, lane]) => [
            name,
            reads(number, (owner) => `static_cast<double>(${owner}.${lane})`),
        ]),
    );

const LINE_VIEWS: readonly RecordSpec[] = [
    lanes("Vec3", "Vec3", [
        ["x", "x"],
        ["y", "y"],
        ["z", "z"],
    ]),
    lanes("Color4", "Vec4", [
        ["r", "x"],
        ["g", "y"],
        ["b", "z"],
        ["a", "w"],
    ]),
    descriptor("EngineContext", "LineMeshView", []),
    descriptor("Mesh", "LineMeshView", [
        [
            "_linePointCounts",
            reads(
                optionalOf({ kind: "typed", element: "u32array" }),
                (owner) => `${owner}.record().line_point_counts`,
            ),
        ],
        ["_gpu", reads(recordOf("MeshGPU"), (owner) => owner)],
        ...(
            [
                ["boundMin", "bounds_min"],
                ["boundMax", "bounds_max"],
            ] as const
        ).map(
            ([name, field]) =>
                [
                    name,
                    {
                        shape: XYZ,
                        access: () => "",
                        assign: (owner: string, value: string) =>
                            `${owner}.store_bound(&ModelGeometry::${field}, ${value})`,
                    },
                ] as const,
        ),
        ...(
            [
                ["_cpuPositions", "positions"],
                ["_cpuColors", "colors"],
            ] as const
        ).map(
            ([name, stream]) =>
                [
                    name,
                    {
                        shape: typedF32,
                        access: () => "",
                        assign: (owner: string, value: string) =>
                            `${owner}.store_${stream}(${value})`,
                    },
                ] as const,
        ),
    ]),
    descriptor("MeshGPU", "LineMeshView", [
        [
            "colorBuffer",
            reads(recordScalars.boolean, (owner) => `${owner}.has_colors()`),
        ],
    ]),
];

/** The records emitted from the pin's own declarations. */
const LINE_RECORDS: readonly RecordSpec[] = [
    {
        pinned: ["LineSystemDataOptions", "LineSystemUpdateOptions"],
        cpp: "LineSystemDataOptions",
        reference: false,
    },
    { pinned: ["LineSystemData"], cpp: "LineSystemData", reference: false },
];

/** The permutation a `createLineMaterial` call settles at generation. */
export interface LineMaterialOptions {
    readonly useVertexColor: boolean;
    readonly useVertexAlpha: boolean;
    readonly useThinInstances: boolean;
    readonly useThinInstanceColors: boolean;
    /** The `lineColor` RGBA, already resolved through the pin's own default. */
    readonly color: readonly [number, number, number, number];
    /** `options.depthWrite`, when the caller named one. */
    readonly depthWrite?: boolean;
}

export class LineLowerer {
    private readonly shaderText: PinnedShaderBuilders;

    public constructor(private readonly context: LoweringContext) {
        this.shaderText = new PinnedShaderBuilders(context);
    }

    // -----------------------------------------------------------------
    // The material
    // -----------------------------------------------------------------

    /**
     * The pin's own default for `createLineMaterial`'s `color`, read from the
     * `options.color ?? { ... }` it resolves rather than restated.
     */
    public defaultColor(): [number, number, number, number] {
        const { declaration } = this.context.functionDeclaration(
            lineMaterialModule,
            "createLineMaterial",
        );
        const initializer = this.context.variableInitializer(
            declaration,
            "sourceColor",
        );
        if (
            !ts.isBinaryExpression(initializer) ||
            initializer.operatorToken.kind !==
                ts.SyntaxKind.QuestionQuestionToken ||
            !ts.isObjectLiteralExpression(initializer.right)
        ) {
            this.context.contractError(
                initializer,
                "Expected createLineMaterial to default its color through `options.color ?? { ... }`.",
            );
        }
        const file = this.context.sourceFile(lineMaterialModule);
        return ["r", "g", "b", "a"].map((channel) =>
            this.context.numericValue(
                this.context.propertyInitializer(
                    initializer.right as ts.ObjectLiteralExpression,
                    channel,
                ),
                file,
            ),
        ) as [number, number, number, number];
    }

    /**
     * The `ShaderMaterial` `createLineMaterial` builds, as this port's own
     * variant record.
     *
     * Everything in it is read out of the pinned factory: the two stages from
     * its text builders, the attribute list and the uniform list from the
     * `createShaderMaterial` call it makes, and the fixed-function state from
     * the arguments beside them.
     */
    public materialProgram(
        options: LineMaterialOptions,
    ): CompiledShaderProgram & { topology: "line-list" } {
        const call = this.createShaderMaterialCall();
        this.assertMaterialState(call);
        this.context.assertExpressionShape(
            this.context.propertyInitializer(call, "useThinInstanceColors"),
            "useThinInstanceColors",
            "Line material thin-instance color option",
        );
        const hasColorVarying =
            options.useVertexColor || options.useThinInstanceColors;
        const parameters = new Map<string, boolean>([
            ["useVertexColor", options.useVertexColor],
            ["useThinInstances", options.useThinInstances],
            ["useThinInstanceColors", options.useThinInstanceColors],
        ]);
        const vertexSource = this.shaderText.evaluate(
            lineMaterialModule,
            "vertexSource",
            parameters,
        );
        const fragmentSource = this.shaderText.evaluate(
            lineMaterialModule,
            "fragmentSource",
            new Map<string, boolean>([["hasColor", hasColorVarying]]),
        );
        const attributes = this.assertAttributes(call, options.useVertexColor);
        const uniforms = this.assertUniforms(call, hasColorVarying);
        const needAlphaBlending = options.useVertexAlpha;
        return {
            name: variantName(options),
            vertexSource,
            fragmentSource,
            attributes,
            uniforms,
            uniformDefaults: hasColorVarying
                ? []
                : [{ name: "lineColor", values: [...options.color] }],
            samplers: [],
            samplerDeclarations: [],
            storageBuffers: [],
            defines: [],
            needAlphaBlending,
            blendMode: "alpha",
            needAlphaTesting: false,
            backFaceCulling: false,
            useThinInstances: options.useThinInstances,
            useThinInstanceColors: options.useThinInstanceColors,
            thinInstanceColorOption: options.useThinInstanceColors,
            // `createShaderMaterial`'s own resolution: an explicit option
            // always wins, and a blended material otherwise reads depth
            // without writing it.
            depthWrite: options.depthWrite ?? !needAlphaBlending,
            topology: this.assertLineTopology(),
        };
    }

    /** The `createShaderMaterial({ ... })` argument `createLineMaterial` passes. */
    private createShaderMaterialCall(): ts.ObjectLiteralExpression {
        return this.context.pinnedShaderMaterialCall(
            lineMaterialModule,
            "createLineMaterial",
        );
    }

    /**
     * The pinned material state this port folds, each read from the property
     * that states it: a line material blends when its vertex alpha is on,
     * takes the pin's own `"alpha"` equation, and never culls.
     */
    private assertMaterialState(call: ts.ObjectLiteralExpression): void {
        const blending = this.context.propertyInitializer(
            call,
            "needAlphaBlending",
        );
        if (!ts.isIdentifier(blending) || blending.text !== "useVertexAlpha") {
            this.context.contractError(
                blending,
                "Expected a line material to blend on `useVertexAlpha`.",
            );
        }
        const blendMode = this.context.propertyInitializer(call, "blendMode");
        if (!ts.isStringLiteral(blendMode) || blendMode.text !== "alpha") {
            this.context.contractError(
                blendMode,
                "Expected a line material to take the pin's `alpha` blend equation.",
            );
        }
        const culling = this.context.propertyInitializer(
            call,
            "backFaceCulling",
        );
        if (culling.kind !== ts.SyntaxKind.FalseKeyword) {
            this.context.contractError(
                culling,
                "Expected a line material to disable back-face culling.",
            );
        }
    }

    /** `attributes: useVertexColor ? ["position", "color"] : ["position"]`. */
    private assertAttributes(
        call: ts.ObjectLiteralExpression,
        useVertexColor: boolean,
    ): string[] {
        const attributes = this.context.propertyInitializer(call, "attributes");
        if (
            !ts.isConditionalExpression(attributes) ||
            !ts.isIdentifier(attributes.condition) ||
            attributes.condition.text !== "useVertexColor"
        ) {
            this.context.contractError(
                attributes,
                "Expected a line material's attributes to fork on `useVertexColor`.",
            );
        }
        const branch = useVertexColor
            ? attributes.whenTrue
            : attributes.whenFalse;
        return this.context.stringArrayValue(
            branch,
            this.context.sourceFile(lineMaterialModule),
        );
    }

    /**
     * The `uniforms` list, in the pin's own order: the two system matrices
     * every line stage reads, then the `lineColor` slot a stage without a
     * colour varying declares instead.
     */
    private assertUniforms(
        call: ts.ObjectLiteralExpression,
        hasColorVarying: boolean,
    ): string[] {
        const uniforms = this.context.propertyInitializer(call, "uniforms");
        if (!ts.isArrayLiteralExpression(uniforms)) {
            this.context.contractError(
                uniforms,
                "Expected a line material's uniforms to be an array literal.",
            );
        }
        const names: string[] = [];
        let spread: ts.SpreadElement | undefined;
        for (const element of uniforms.elements) {
            if (ts.isStringLiteral(element)) {
                names.push(element.text);
                continue;
            }
            if (ts.isSpreadElement(element) && !spread) {
                spread = element;
                continue;
            }
            this.context.contractError(
                element,
                "Expected a line material's uniforms to be system names plus one conditional spread.",
            );
        }
        if (!spread) {
            this.context.contractError(
                uniforms,
                "Expected a line material to spread its `lineColor` declaration conditionally.",
            );
        }
        if (hasColorVarying) {
            return names;
        }
        const declaration = this.spreadUniformDeclaration(spread);
        return [...names, declaration];
    }

    /**
     * The `lineColor` declaration inside the conditional spread, as this
     * port's `name:type` signature. The condition is the pin's — a stage that
     * carries a colour varying reads no uniform at all — so it is checked
     * rather than assumed.
     */
    private spreadUniformDeclaration(spread: ts.SpreadElement): string {
        const parenthesized = this.context.unwrapExpression(spread.expression);
        const conditional = ts.isConditionalExpression(parenthesized)
            ? parenthesized
            : undefined;
        if (
            !conditional ||
            !ts.isPrefixUnaryExpression(conditional.condition) ||
            conditional.condition.operator !== ts.SyntaxKind.ExclamationToken ||
            !ts.isIdentifier(conditional.condition.operand) ||
            conditional.condition.operand.text !== "hasColorVarying"
        ) {
            this.context.contractError(
                spread,
                "Expected the `lineColor` uniform to be spread on `!hasColorVarying`.",
            );
        }
        const list = this.context.unwrapExpression(conditional.whenTrue);
        if (
            !ts.isArrayLiteralExpression(list) ||
            list.elements.length !== 1 ||
            !ts.isObjectLiteralExpression(list.elements[0]!)
        ) {
            this.context.contractError(
                conditional.whenTrue,
                "Expected one `lineColor` uniform declaration.",
            );
        }
        const declaration = list.elements[0];
        const name = this.context.propertyInitializer(declaration, "name");
        const type = this.context.propertyInitializer(declaration, "type");
        if (
            !ts.isStringLiteral(name) ||
            !ts.isStringLiteral(type) ||
            name.text !== "lineColor" ||
            type.text !== "vec4<f32>"
        ) {
            this.context.contractError(
                declaration,
                "Expected the pinned `lineColor: vec4<f32>` uniform declaration.",
            );
        }
        return `${name.text}:${type.text}`;
    }

    /** `Object.assign(material, { ..., _topology: "line-list" })`. */
    private assertLineTopology(): "line-list" {
        const { declaration } = this.context.functionDeclaration(
            lineMaterialModule,
            "createLineMaterial",
        );
        const assigned = this.context.findNodes(
            declaration,
            (node): node is ts.PropertyAssignment =>
                ts.isPropertyAssignment(node) &&
                this.context.propertyName(node.name) === "_topology",
        )[0];
        if (
            !assigned ||
            !ts.isStringLiteral(assigned.initializer) ||
            assigned.initializer.text !== "line-list"
        ) {
            this.context.contractError(
                declaration,
                'Expected createLineMaterial to stamp `_topology: "line-list"`.',
            );
        }
        return "line-list";
    }

    // -----------------------------------------------------------------
    // The geometry
    // -----------------------------------------------------------------

    /**
     * The line-system geometry: `createLineSystemData` and, where
     * `updateLineSystem` is reached, its checks, attribute writes and bounds,
     * lowered whole. `createLineSystem` is the mesh made from that data with
     * the material generation settled.
     */
    public lowerLineSystem(options: { update: boolean }): LoweredSource {
        this.assertLineSystemRule();
        const adapters = new Map<string, CallAdapter>([
            ...(
                [
                    ["updateMeshPositions", "positions"],
                    ["updateMeshColors", "colors"],
                ] as const
            ).map(([name, attribute]): [string, CallAdapter] => [
                `${meshFactoriesModule}#${name}`,
                {
                    cpp: (argument) =>
                        `update_mesh_${attribute}(*${argument(0)}.engine, ${argument(1)}.mesh, ${argument(2)}, 0.0, std::nullopt, 0.0)`,
                },
            ]),
            // Device-lost recovery uploads the geometry's own CPU vertices.
            ["engine._dlr?.m", { cpp: () => null }],
        ]);
        const model = new PinnedRecordModel(
            this.context,
            this.context.store.program.modules([lineSystemModule]),
            {
                records: [...LINE_VIEWS, ...LINE_RECORDS],
                values: new Map([
                    ...matrixValues,
                    // `[min, max]`, whose module the pin ships types of alone.
                    ["Aabb", arrayOf(XYZ)],
                ]),
                adapters,
            },
        );
        const { declarations, definitions } = model.lower(
            [
                "createLineSystemData",
                ...(options.update ? ["updateLineSystem"] : []),
            ].map((name) => model.functionDeclaration(lineSystemModule, name)),
        );
        const structs = model.structs([
            ...LINE_RECORDS.map((spec) => spec.pinned[0]!),
            ...model.literalRecords(),
        ]);
        return {
            modulePath: lineSystemModule,
            symbolName: `createLineSystemData,createLineSystem${options.update ? ",updateLineSystem" : ""}`,
            header: "",
            source: `// ${this.context.provenance(
                lineSystemModule,
                `createLineSystemData, createLineSystem${options.update ? ", updateLineSystem" : ""}`,
            )}
#include <bblite/runtime.hpp>
${[...(options.update ? ["bblite/pal_mesh_attributes.hpp"] : []), "bblite/pinned_records.hpp", ...model.includes].map((path) => `#include <${path}>\n`).join("")}
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {
namespace {

${options.update ? LINE_MESH_VIEW : ""}
${structs}
${declarations}
${definitions}

template <class T> js::Array<js::Array<T>> line_rows(const std::vector<std::vector<T>>& rows) {
    js::Array<js::Array<T>> result;
    for (const std::vector<T>& row : rows) {
        js::Array<T> values;
        for (const T& value : row) values.push_back(value);
        result.push_back(std::move(values));
    }
    return result;
}

LineSystemDataOptions line_options(
    const std::vector<std::vector<Vec3>>& lines,
    const std::optional<std::vector<std::vector<Vec4>>>& colors) {
    LineSystemDataOptions options;
    options.lines = line_rows(lines);
    if (colors) options.colors = line_rows(*colors);
    return options;
}

} // namespace

// The material is the caller's or the one its factory built, whose vertex
// colour flag generation settled. \`mesh.hasVertexAlpha\` is read only by the
// Standard family, which no line mesh reaches.
MeshHandle create_line_system(
    Engine& engine,
    const std::string& name,
    const std::vector<std::vector<Vec3>>& lines,
    const std::optional<std::vector<std::vector<Vec4>>>& colors,
    MaterialHandle material) {
    const LineSystemData data = create_line_system_data(line_options(lines, colors));
    std::vector<float> vertex_colors;
    if (data.colors) vertex_colors.assign(data.colors->begin(), data.colors->end());
    const MeshHandle mesh = create_mesh_from_data(
        engine,
        name,
        {data.positions.begin(), data.positions.end()},
        {data.normals.begin(), data.normals.end()},
        {data.indices.begin(), data.indices.end()},
        {},
        {},
        {},
        vertex_colors);
    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    record.material = material;
    record.line_point_counts = data.line_point_counts;
    return mesh;
}
${
    options.update
        ? `
void update_line_system(
    Engine& engine,
    MeshHandle mesh,
    const std::vector<std::vector<Vec3>>& lines,
    const std::optional<std::vector<std::vector<Vec4>>>& colors) {
    const LineMeshView view{&engine, mesh};
    update_line_system(view, view, line_options(lines, colors));
}
`
        : ""
}
} // namespace bbl
`,
        };
    }

    /** `createLineSystem`: the mesh it builds and the stamps it makes. */
    private assertLineSystemRule(): void {
        const { declaration } = this.context.functionDeclaration(
            lineSystemModule,
            "createLineSystem",
        );
        this.assertShape(
            declaration,
            'createMeshFromData(engine, options.name ?? "lineSystem", data.positions, data.normals, data.indices, undefined, undefined, undefined, data.colors)',
            "the mesh the flatten builds",
        );
        this.assertShape(
            declaration,
            "mesh._topology = 2",
            "the line-list topology stamp",
        );
        this.assertShape(
            declaration,
            "mesh.hasVertexAlpha = !!data.colors && material.useVertexAlpha",
            "the vertex-alpha stamp the Standard family reads",
        );
        this.assertShape(
            declaration,
            "mesh._linePointCounts = data.linePointCounts",
            "the retained per-line counts",
        );
        this.assertThrow(
            declaration,
            "material.useVertexColor !== !!data.colors",
            "createLineSystem requires material.useVertexColor to match the line color-buffer layout",
        );
    }

    /**
     * One pinned expression this port folds, located by its own shape.
     *
     * The pin states several of these over different operands inside one
     * body, so the node is found by matching rather than by position, and
     * a body that no longer contains it refuses generation.
     */
    private assertShape(
        declaration: ts.FunctionDeclaration,
        expected: string,
        label: string,
    ): void {
        const found = this.context.findNodes(
            declaration,
            (node): node is ts.Expression =>
                (ts.isBinaryExpression(node) ||
                    ts.isCallExpression(node) ||
                    ts.isPrefixUnaryExpression(node)) &&
                this.context.expressionMatchesShape(node, expected),
        )[0];
        if (!found) {
            this.context.contractError(
                declaration,
                `Expected ${label} ('${expected}') in the pinned line system.`,
            );
        }
    }

    /**
     * A pinned `throw new Error("...")` the generated C++ reproduces,
     * together with the condition that guards it: a message alone would
     * still match after the pin narrowed when it fires.
     */
    private assertThrow(
        declaration: ts.FunctionDeclaration,
        condition: string,
        message: string,
    ): void {
        const guard = this.context.findNodes(
            declaration,
            (node): node is ts.IfStatement =>
                ts.isIfStatement(node) &&
                this.context.expressionMatchesShape(
                    node.expression,
                    condition,
                ) &&
                containsPinnedErrorMessage(
                    this.context,
                    node.thenStatement,
                    message,
                ),
        )[0];
        if (!guard) {
            this.context.contractError(
                declaration,
                `Expected the pinned line-system throw "${message}" guarded by '${condition}'.`,
            );
        }
    }
}

/** The line mesh `updateLineSystem` reads and writes, over its native record. */
const LINE_MESH_VIEW = `struct LineMeshView {
    Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] MeshRecord& record() const { return ${recordAt("engine->meshes", "mesh")}; }
    [[nodiscard]] ModelGeometry& geometry() const {
        return engine->geometries.at(record().geometry);
    }
    [[nodiscard]] bool has_colors() const {
        return static_cast<bool>(
            pal::MeshAttributeBuffer{&geometry(), pal::MeshAttribute::Color});
    }
    void store_bound(Vec3 ModelGeometry::* bound, const js::Tuple<3>& value) const {
        geometry().*bound = Vec3{
            static_cast<float>(value[0]),
            static_cast<float>(value[1]),
            static_cast<float>(value[2])};
    }
    /** \`mesh._cpuPositions\`: the geometry's own vertices. */
    void store_positions(const js::F32Array& values) const {
        std::size_t lane = 0;
        for (ModelVertex& vertex : geometry().vertices) {
            vertex.position = Vec3{values.load(lane), values.load(lane + 1u), values.load(lane + 2u)};
            lane += 3u;
        }
    }
    void store_colors(const js::F32Array& values) const {
        std::size_t lane = 0;
        for (ModelVertex& vertex : geometry().vertices) {
            vertex.color = Vec4{values.load(lane), values.load(lane + 1u),
                values.load(lane + 2u), values.load(lane + 3u)};
            lane += 4u;
        }
    }
};
`;

/**
 * A variant's identity is its permutation, because the pin names every line
 * material `"LineMaterial"` while composing a different program for each
 * combination of flags — one scene reaching both the uniform-colour and the
 * vertex-colour form composes two.
 */
export function variantName(options: LineMaterialOptions): string {
    const suffix = [
        options.useVertexColor ? "vc" : undefined,
        options.useThinInstances ? "ti" : undefined,
        options.useThinInstanceColors ? "tic" : undefined,
        options.useVertexAlpha ? undefined : "opaque",
        options.depthWrite === undefined
            ? undefined
            : options.depthWrite
              ? "depth-write"
              : "depth-read",
    ].filter((part): part is string => part !== undefined);
    return ["line-material", ...suffix].join("-");
}
