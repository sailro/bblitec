/**
 * The uniform blocks of the screen-space reflections, their composite and the
 * cube prefilter, translated from the pinned tasks' own uploads. Both backends
 * read them through `pal_gpu_ssr.hpp`.
 */
import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import type { LoweringContext } from "./context.js";
import { lowerPinnedFunction } from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";

const ssrModule = "src/post-process/screen-space-reflections.ts";
const ssrFactory = "createScreenSpaceReflectionTask";
const wgslModule = "src/post-process/screen-space-reflection-wgsl.ts";
const compositeModule = "src/post-process/screen-space-reflection-composite.ts";
const compositeFactory = "createScreenSpaceReflectionCompositeTask";
const prefilterModule = "src/texture/prefilter-cube-texture.ts";
const prefilterFactory = "prefilterCubeTexture";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const count = (cpp: string): PinnedBinding =>
    scalar(`static_cast<double>(${cpp})`);
const bool = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });
const floats = (cpp: string): PinnedBinding => ({ cpp, type: "f32" });

const calls: ReadonlyMap<string, (args: readonly string[]) => string> = new Map(
    [
        ["getEffectiveAspectRatio", "effective_aspect_ratio"],
        ["getProjectionMatrix", "build_scene_projection"],
        ["getViewMatrix", "build_camera_view_matrix"],
        ["invertMat4", "mat4_invert_storage"],
        ["packMat4IntoF32", "pack_ssr_matrix"],
        ["mipLevelCount", "mip_level_count"],
    ].map(([pinned, cpp]) => [
        pinned!,
        (args: readonly string[]) => `${cpp!}(${args.join(", ")})`,
    ]),
);

/**
 * An `upload()` as the block it writes. A frame packs its block whole, so the
 * pin's memo of the last projection starts unset, and the queue write is the
 * backend's.
 */
function uploadStatement(
    cameraOwner: string,
): NonNullable<PinnedNumericScope["statement"]> {
    return (node) => {
        const dropped = ts.isVariableStatement(node)
            ? node.declarationList.declarations.length === 1 &&
              sameSource(
                  node.declarationList.declarations[0]!,
                  `camera = ${cameraOwner}.camera`,
              )
            : ts.isExpressionStatement(node) &&
              (sameSource(node.expression, "projectionReady = true") ||
                  sameSource(
                      node.expression,
                      "device!.queue.writeBuffer(uniform!, 0, data as Float32Array<ArrayBuffer>)",
                  ));
        return dropped ? [] : undefined;
    };
}

function reflectionWriter(context: LoweringContext): string {
    return lowerPinnedFunction(context, ssrModule, "upload", [], {
        cppName: "write_ssr_uniforms",
        enclosing: ssrFactory,
        returns: "void",
        inline: true,
        leadingParameters: [
            "const SsrTaskOptions& task",
            "const SsrFrame& frame",
            "std::array<float, ssr_uniform_floats>& data",
        ],
        calls,
        matrixCalls: new Set(["getProjectionMatrix", "getViewMatrix"]),
        nullableMatrixCalls: new Set(["invertMat4"]),
        statement: uploadStatement("task"),
        memberBindings: new Map([
            ["data", floats("data")],
            ["name", { cpp: "task.name", type: "string" }],
            ["projectionReady", bool("false")],
            ["camera", { cpp: "frame.camera", type: "opaque" }],
            ["camera.ortho", bool("frame.camera.orthographic")],
            ["task.sourceTexture._width", count("frame.width")],
            ["task.sourceTexture._height", count("frame.height")],
            [
                "task.sourceTexture._colorTexture!.mipLevelCount",
                count("frame.color_mips"),
            ],
            ["tracedWidth", count("frame.traced_width")],
            ["tracedHeight", count("frame.traced_height")],
            ["layoutMipmapped", bool("(frame.color_mips > 1u)")],
            ["environmentScale", scalar("frame.environment_scale")],
            ["environmentOffset", scalar("frame.environment_offset")],
            ["task.environment", bool("frame.has_environment")],
            ...(
                [
                    ["maxDistance", "max_distance"],
                    ["maxSteps", "max_steps"],
                    ["thickness", "thickness"],
                    ["bias", "bias"],
                    ["edgeFade", "edge_fade"],
                    ["maxRoughness", "max_roughness"],
                    ["roughnessFadeStart", "roughness_fade_start"],
                    ["roughnessBlur", "roughness_blur"],
                    ["environmentIntensity", "environment_intensity"],
                    ["environmentRotationY", "environment_rotation_y"],
                    ["minReflectance", "min_reflectance"],
                ] as const
            ).map(([pinned, cpp]): [string, PinnedBinding] => [
                `task.${pinned}`,
                scalar(`task.${cpp}`),
            ]),
        ]),
    });
}

function compositeWriter(context: LoweringContext): string {
    return lowerPinnedFunction(context, compositeModule, "upload", [], {
        cppName: "write_ssr_composite_uniforms",
        enclosing: compositeFactory,
        returns: "void",
        inline: true,
        leadingParameters: [
            "const SsrCompositeTaskOptions& task",
            "const SsrTaskOptions& reflections",
            "const SsrFrame& frame",
            "std::array<float, 16>& projection_data",
            "std::array<float, 20>& data",
        ],
        calls,
        matrixCalls: new Set(["getProjectionMatrix"]),
        nullableMatrixCalls: new Set(["invertMat4"]),
        statement: uploadStatement("reflections"),
        memberBindings: new Map([
            ["data", floats("data")],
            ["name", { cpp: "task.name", type: "string" }],
            ["projectionReady", bool("false")],
            ["projectionData", floats("projection_data")],
            ["camera", { cpp: "frame.camera", type: "opaque" }],
            ["camera.ortho", bool("frame.camera.orthographic")],
            ["colorTexture._width", count("frame.width")],
            ["colorTexture._height", count("frame.height")],
            ["reflections.enabled", bool("reflections.enabled")],
            ["reflections.environment", bool("frame.has_environment")],
            [
                "reflections.environmentIntensity",
                scalar("reflections.environment_intensity"),
            ],
            ["task.strength", scalar("task.strength")],
        ]),
    });
}

/** One edge of the traced image: the source's, times the reduced scale. */
function tracedEdge(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        ssrModule,
        ssrFactory,
    );
    const edge = (target: string, source: string): string => {
        const writes = context.findNodes(
            declaration,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                sameSource(node.left, target),
        );
        if (writes.length !== 1)
            context.contractError(
                declaration,
                `Expected one write of ${target}.`,
            );
        return new PinnedNumericLowerer(file, {
            bindings: new Map([
                [source, scalar("edge")],
                ["scale", scalar("scale")],
            ]),
            calls: new Map(),
        }).expression(writes[0]!.right);
    };
    const width = edge("tracedWidth", "width");
    if (edge("tracedHeight", "height") !== width)
        context.contractError(
            declaration,
            "Expected both traced edges to follow one rule.",
        );
    return `// ${context.provenance(ssrModule, ssrFactory, "tracedWidth/tracedHeight")}
inline double ssr_traced_edge(double edge, double scale) { return ${width}; }`;
}

/** `ssr_uniforms.hpp`, for a scene that reaches the reflections. */
export function ssrUniformsHeader(context: LoweringContext): string {
    const lanes = context.pinnedNumber(wgslModule, "SSR_UNIFORM_FLOATS");
    return pinnedHeader(
        [
            "<bblite/runtime.hpp>",
            "<bblite/upstream/pinned_mat4_invert.hpp>",
            "<bblite/upstream/pinned_texture.hpp>",
            "<bblite/upstream/renderer_plan.hpp>",
            "",
            "<algorithm>",
            "<array>",
            "<cmath>",
            "<cstddef>",
            "<cstdint>",
            "<span>",
            "<string>",
        ],
        `inline constexpr std::size_t ssr_uniform_floats = ${lanes};

/** What one frame resolved of an SSR task's inputs; the composite reads its size and environment. */
struct SsrFrame {
    const CameraRecord& camera;
    std::uint32_t width = 0, height = 0;
    std::uint32_t traced_width = 0, traced_height = 0;
    std::uint32_t color_mips = 1;
    double environment_scale = 0, environment_offset = 0;
    bool has_environment = false;
};

inline void pack_ssr_matrix(std::span<float> data, const std::array<float, 16>& matrix, double offset) {
    std::copy(matrix.begin(), matrix.end(), data.begin() + static_cast<std::ptrdiff_t>(offset));
}

${tracedEdge(context)}

${reflectionWriter(context)}

${compositeWriter(context)}
`,
    );
}

/** `prefilter_cube_params.hpp`: the uniform block of one prefiltered mip. */
export function prefilterCubeParamsHeader(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        prefilterModule,
        prefilterFactory,
    );
    const lowerer = new PinnedNumericLowerer(file, {
        bindings: new Map([
            ["size", scalar("size")],
            ["mip", scalar("mip")],
            ["source.mipLevelCount", scalar("source_mips")],
        ]),
        calls: new Map(),
        expression: (node) =>
            sameSource(node, "options?.gammaSpace === false")
                ? "(!gamma_space)"
                : undefined,
    });
    const locals = ["gamma", "samples", "mipSize", "alpha"].flatMap((name) => {
        const statements = context.findNodes(
            declaration,
            (node): node is ts.VariableStatement =>
                ts.isVariableStatement(node) &&
                node.declarationList.declarations.some(
                    (local) =>
                        ts.isIdentifier(local.name) && local.name.text === name,
                ),
        );
        if (statements.length !== 1)
            context.contractError(
                declaration,
                `Expected one local '${name}' in ${prefilterFactory}.`,
            );
        return lowerer.statement(statements[0]!, "    ");
    });
    const blocks = context.findNodes(
        declaration,
        (node): node is ts.NewExpression =>
            ts.isNewExpression(node) && sameSource(node.expression, "F32"),
    );
    const literal = blocks[0]?.arguments?.[0];
    if (
        blocks.length !== 1 ||
        !literal ||
        !ts.isArrayLiteralExpression(literal)
    )
        return context.contractError(
            declaration,
            `Expected one F32 literal in ${prefilterFactory}.`,
        );
    return pinnedHeader(
        ["<bblite/js_data.hpp>", "", "<array>", "<cmath>"],
        `inline constexpr double prefilter_lod_generation_scale = ${context.doubleLiteral(
            context.pinnedNumber(
                prefilterModule,
                "PREFILTER_LOD_GENERATION_SCALE",
            ),
        )};

// ${context.provenance(prefilterModule, prefilterFactory, "params")}
inline std::array<float, ${literal.elements.length}>
prefilter_cube_params(double size, double source_mips, double mip, bool gamma_space) {
${locals.join("\n")}
    return {${literal.elements
        .map(
            (element) =>
                `static_cast<float>(${lowerer.expression(element as ts.Expression)})`,
        )
        .join(", ")}};
}
`,
    );
}
