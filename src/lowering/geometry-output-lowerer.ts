import { pixelViewportResolverCpp } from "./pixel-viewport.js";
import { lowerFrameGraphTaskActions } from "./frame-graph-task-actions.js";
import { pinnedHeader } from "./pinned-header.js";
import ts from "typescript";
import { LoweredSource, LoweringContext } from "./context.js";
import { renderTaskMeshRefreshCpp } from "./render-task-mesh-refresh.js";
import { assertRenderTaskMeshRemoval } from "./render-task-removal.js";
import { assertRenderTaskDisposal } from "./frame-graph-task-disposal.js";
import { assertGeometryTaskSync } from "./geometry-task-sync.js";
import { shaderUniformPublication } from "./shader-uniforms.js";
import { pinnedErrorCode } from "./pinned-error.js";

/** The reached task features a scene's task records lower with; each defaults to off. */
export interface TaskRecordOptions {
    readonly thinBindings?: boolean;
    readonly meshRemoval?: boolean;
    readonly refreshedOverrides?: boolean;
    readonly taskDisposal?: boolean;
    /** `setMeshOpacity`: an add after the record resolves its binding then. */
    readonly meshOpacity?: boolean;
}

export class GeometryOutputLowerer {
    public constructor(private readonly context: LoweringContext) {}

    public lowerTaskRecords({
        thinBindings = false,
        meshRemoval = false,
        refreshedOverrides = false,
        taskDisposal = false,
        meshOpacity = false,
    }: TaskRecordOptions = {}): LoweredSource {
        const geometryModule = "src/frame-graph/geometry-renderer-task.ts";
        const copyModule = "src/frame-graph/copy-to-texture-task.ts";
        const actionsModule = "src/frame-graph/frame-graph-actions.ts";
        const renderModule = "src/frame-graph/render-task.ts";
        const geometryFile = this.context.sourceFile(geometryModule);
        assertGeometryTaskSync(this.context);
        const { declaration: createGeometryTask } =
            this.context.functionDeclaration(
                geometryModule,
                "createGeometryRendererTask",
            );
        if (
            !this.context.hasNode(
                createGeometryTask,
                (node) =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind ===
                        ts.SyntaxKind.GreaterThanToken &&
                    ts.isNumericLiteral(node.right) &&
                    Number(node.right.text) === 8 &&
                    this.context.expressionMatchesShape(
                        node.left,
                        "config.textureDescriptions.length + (config.targetTexture ? 1 : 0)",
                    ),
            )
        ) {
            this.context.contractError(
                createGeometryTask,
                "Expected the eight-attachment geometry limit.",
            );
        }
        const hasNamedProperty = (root: ts.Node, name: string): boolean =>
            this.context.hasNode(
                root,
                (node) =>
                    (ts.isPropertySignature(node) ||
                        ts.isPropertyAssignment(node)) &&
                    this.context.propertyName(node.name) === name,
            );
        for (const property of [
            "targetTextureClearColor",
            "geometryLinearVelocityTexture",
        ]) {
            if (!hasNamedProperty(geometryFile, property)) {
                this.context.contractError(
                    geometryFile,
                    `Expected geometry task property '${property}'.`,
                );
            }
        }

        const copyFile = this.context.sourceFile(copyModule);
        for (const property of [
            "resolveTexture",
            "viewport",
            "sourceTexture",
        ]) {
            if (!hasNamedProperty(copyFile, property)) {
                this.context.contractError(
                    copyFile,
                    `Expected copy task property '${property}'.`,
                );
            }
        }
        const { declaration: buildBlitPath } = this.context.functionDeclaration(
            copyModule,
            "buildBlitPath",
        );
        // The composed rectangle converts the BJS-space viewport (y = 0 at the
        // visual bottom) to a top-origin pixel row, in target space.
        const viewportCompositions = this.context
            .findNodes(buildBlitPath, (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node),
            )
            .filter(
                (expression) =>
                    expression.operatorToken.kind ===
                        ts.SyntaxKind.EqualsToken &&
                    ts.isIdentifier(expression.left) &&
                    expression.left.text === "viewportRect" &&
                    ts.isObjectLiteralExpression(
                        this.context.unwrapExpression(expression.right),
                    ),
            );
        if (viewportCompositions.length !== 1) {
            this.context.contractError(
                buildBlitPath,
                "Expected one composed pixel viewport.",
            );
        }
        const viewportRect = this.context.unwrapExpression(
            viewportCompositions[0]!.right,
        ) as ts.ObjectLiteralExpression;
        const { declaration: createCopyTask } =
            this.context.functionDeclaration(
                copyModule,
                "createCopyToTextureTask",
            );
        if (
            !this.context.hasNode(
                createCopyTask,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "setScissorRect",
            )
        ) {
            this.context.contractError(
                createCopyTask,
                "Expected the copy viewport scissor.",
            );
        }

        const { declaration: addTaskAtStart } =
            this.context.functionDeclaration(actionsModule, "addTaskAtStart");
        if (
            !this.context.hasNode(
                addTaskAtStart,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "splice" &&
                    node.arguments.length === 3 &&
                    ts.isIdentifier(node.arguments[0]!) &&
                    node.arguments[0].text === "firstUserTask" &&
                    ts.isNumericLiteral(node.arguments[1]!) &&
                    Number(node.arguments[1].text) === 0 &&
                    ts.isIdentifier(node.arguments[2]!) &&
                    node.arguments[2].text === "task",
            )
        ) {
            this.context.contractError(
                addTaskAtStart,
                "Expected insertion before the first user task.",
            );
        }

        const path = (expression: ts.Expression): string[] | undefined => {
            if (ts.isIdentifier(expression)) {
                return [expression.text];
            }
            if (ts.isPropertyAccessExpression(expression)) {
                const owner = path(expression.expression);
                return owner ? [...owner, expression.name.text] : undefined;
            }
            return undefined;
        };
        const hasNullishFallback = (
            declaration: ts.FunctionDeclaration,
            left: string,
            right: string,
        ): boolean =>
            this.context.hasNode(
                declaration,
                (node) =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind ===
                        ts.SyntaxKind.QuestionQuestionToken &&
                    path(node.left)?.join(".") === left &&
                    path(node.right)?.join(".") === right,
            );
        const { declaration: createRenderTask } =
            this.context.functionDeclaration(renderModule, "queueMesh");
        // A disposed task's queueMesh throws the pin's code.
        const disposedQueue = pinnedErrorCode(this.context, createRenderTask);
        if (
            !hasNullishFallback(
                createRenderTask,
                "opts.material",
                "mesh.material",
            )
        ) {
            this.context.contractError(
                createRenderTask,
                "Expected task material override fallback.",
            );
        }
        const { declaration: prepareRenderTaskPass } =
            this.context.functionDeclaration(
                "src/frame-graph/render-task-base.ts",
                "prepareRenderTaskPass",
            );
        if (
            !hasNullishFallback(
                prepareRenderTaskPass,
                "task._config.cam",
                "sc.camera",
            )
        ) {
            this.context.contractError(
                prepareRenderTaskPass,
                "Expected task camera fallback.",
            );
        }
        const { declaration: writePassSceneUbo } =
            this.context.functionDeclaration(
                "src/frame-graph/render-task-base.ts",
                "_writePassSceneUBO",
            );
        if (
            !this.context.hasNode(
                writePassSceneUbo,
                (node) =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind === ts.SyntaxKind.SlashToken &&
                    path(node.left)?.join(".") === "eng.canvas.width" &&
                    path(node.right)?.join(".") === "eng.canvas.height",
            )
        ) {
            this.context.contractError(
                writePassSceneUbo,
                "Expected canvas aspect selection.",
            );
        }

        if (meshRemoval) assertRenderTaskMeshRemoval(this.context);
        if (taskDisposal) assertRenderTaskDisposal(this.context);
        return {
            modulePath: geometryModule,
            symbolName:
                "createGeometryRendererTask,createRenderTask,createCopyToTextureTask,addTask,addTaskAtStart,addTaskAfter,RenderTask.addMesh",
            header: pinnedHeader(
                ["<bblite/runtime.hpp>", "", "<cstdint>"],
                `
PixelViewport resolve_copy_viewport(
    const NormalizedViewport& viewport,
    std::uint32_t target_width,
    std::uint32_t target_height);
`,
            ),
            source: `// ${this.context.provenance(
                geometryModule,
                "createGeometryRendererTask",
                `${renderModule}#createRenderTask,RenderTask.addMesh, ${copyModule}#createCopyToTextureTask, and ${actionsModule}#addTask,addTaskAtStart,addTaskAfter`,
            )}
#include <bblite/units/frame_graph_geometry.hpp>
#include <bblite/upstream/frame_graph_geometry.hpp>
${meshRemoval ? "#include <bblite/upstream/render_task_removal.hpp>\n" : ""}#include <bblite/js_data.hpp>

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace bbl::upstream {

${pixelViewportResolverCpp(this.context, {
    cppName: "resolve_copy_viewport",
    scope: buildBlitPath,
    viewport: "v",
    target: "target",
    locals: ["w", "h", "x", "vw", "yTop", "vh"],
    rectangle: ["x", "y", "w", "h"].map((lane) =>
        this.context.propertyInitializer(viewportRect, lane),
    ),
})}

} // namespace bbl::upstream

namespace bbl {
using namespace frame_graph_geometry_detail;

static void initialize_render_task_shader_material(Engine& engine, FrameTaskRecord& task,
                                                   const RenderTaskMesh& entry) {
    const auto material = render_task_mesh_material(engine, entry);
    if (material.value == invalid_handle) return;
    auto task_scene = Scene::from_state(task.source_scene);
    const auto& record = handle_at(engine.materials, material);
    ${shaderUniformPublication(this.context, "record", "task_scene")}
${thinBindings ? "    entry.thin_binding = create_thin_material_binding(engine, entry.mesh, material);" : ""}
}

static void initialize_refreshed_render_task_shader_materials(Engine& engine, FrameTaskRecord& task) {
    for (const auto& entry : task.render_meshes)
        if (entry.follows_material)
            initialize_render_task_shader_material(engine, task, entry);
    task.shader_packet_rebuild_pending = true;
    ++engine.draw_list_epoch;
}

${renderTaskMeshRefreshCpp(this.context, { overrides: refreshedOverrides, thinBindings, taskDisposal })}

${lowerFrameGraphTaskActions(this.context)}

void add_render_task_mesh(
    Engine& engine,
    TaskHandle task,
    MeshHandle mesh,
    MaterialHandle material,
    bool material_override) {
    FrameTaskRecord& record = task_record(engine, task);
    if (record.kind != FrameTaskKind::render) {
        throw std::runtime_error("addMesh requires a render task.");
    }
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Render task mesh is invalid.");
    }
    if (material_override && material.value >= engine.materials.size()) {
        throw std::runtime_error("Render task material override is invalid.");
    }
    if (record.render_mesh_refresh) {
        add_refreshed_render_task_mesh(engine, record, mesh, material, material_override);
    } else if (material.value != invalid_handle) {
${taskDisposal ? `        // queueMesh: a disposed task throws.\n        if (record.disposed) throw std::runtime_error("#${disposedQueue}");\n` : ""}\
        RenderTaskMesh entry{mesh, material};
        const bool recorded = record.record_state == FrameTaskRecordState::recorded;
        if (recorded) initialize_render_task_shader_material(engine, record, entry);
        record.render_meshes.push_back(std::move(entry));
${meshOpacity ? "        if (recorded) resolve_render_task_mesh_extras(engine, record);\n" : ""}\
        if (recorded) ++engine.draw_list_epoch;
    }
}
} // namespace bbl
#include <bblite/detail/frame_graph_geometry_impl.inl>
${meshRemoval ? "#include <bblite/detail/render_task_removal_impl.inl>\n" : ""}${taskDisposal ? "#include <bblite/detail/render_task_disposal_impl.inl>\n" : ""}`,
        };
    }
}
