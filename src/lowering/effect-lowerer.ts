import { renderingContextKind } from "./rendering-context-kind.js";
/**
 * The fullscreen-effect family, lowered from `src/effect/effect-renderer.ts`.
 *
 * There is very little to compose here and that is the point: the pin builds
 * one shader module as `vertexWGSL ?? DEFAULT_VERTEX_WGSL` concatenated with
 * the caller's fragment, so what this port owns is the concatenation and the
 * vertex stage is *lifted* out of the pinned module rather than written down.
 * A pin that changes the fullscreen triangle, the varying it carries, or the
 * entry-point name changes what deploys here, and one that stops declaring the
 * constant fails generation instead.
 *
 * Everything else the pin decides about the pass — the three-vertex draw, the
 * `triangle-list` topology, culling off, no depth attachment, and the sample
 * count coming from the *output target* — is fixed-function state each PAL
 * sets, and is asserted here so it is checked in one place rather than twice.
 */
import ts from "typescript";
import type { LoweredSource, LoweringContext } from "./context.js";
import { recordAt } from "../compiler/record-access.js";
import { lowerEffectWrapperDisposal } from "./effect-wrapper-disposal.js";
import { lowerEffectTaskDisposal } from "./frame-graph-task-disposal.js";
import { effectTaskRecordBody } from "./frame-graph-task-build.js";
import {
    pinnedErrorCode,
    pinnedErrorCodeOf,
    pinnedErrorMessageCpp,
} from "./pinned-error.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";

const effectModule = "src/effect/effect-renderer.ts";
const uniformEffectModule = "src/effect/uniform-effect-renderer.ts";

interface FullscreenEffectContract {
    modulePath: string;
    pipelineSymbol: string;
    taskSymbol: string;
    label: string;
}

/** Contract shared by the pin's classic and uniform fullscreen effects. */
function assertFullscreenEffectContract(
    context: LoweringContext,
    contract: FullscreenEffectContract,
): void {
    const pipeline = context.functionDeclaration(
        contract.modulePath,
        contract.pipelineSymbol,
    ).declaration;
    const argument = context.callObjectArgument(
        pipeline,
        "createRenderPipeline",
    );
    context.assertExpressionShape(
        context.propertyInitializer(argument, "primitive"),
        '{ topology: "triangle-list" }',
        `${contract.label} pipeline primitive state`,
    );
    context.assertExpressionShape(
        context.propertyInitializer(argument, "multisample"),
        "{ count: targetSignature._sampleCount }",
        `${contract.label} pipeline sample count`,
    );
    for (const [stage, entryPoint] of [
        ["vertex", "effectFullscreenVertex"],
        ["fragment", "effectFragment"],
    ] as const) {
        const state = context.propertyInitializer(argument, stage);
        if (!ts.isObjectLiteralExpression(state)) {
            context.contractError(
                state,
                `Pinned ${contract.label} pipeline '${stage}' is no longer an object literal.`,
            );
        }
        context.assertExpressionShape(
            context.propertyInitializer(state, "entryPoint"),
            `"${entryPoint}"`,
            `${contract.label} ${stage} entry point`,
        );
    }
    context.assertExpressionShape(
        context.propertyInitializer(
            context.callObjectArgument(
                context.functionDeclaration(
                    contract.modulePath,
                    "getShaderModule",
                ).declaration,
                "createShaderModule",
            ),
            "code",
        ),
        "`${wrapper.options.vertexWGSL ?? DEFAULT_VERTEX_WGSL}\\n" +
            "${wrapper.options.fragmentWGSL}`",
        `${contract.label} shader module template`,
    );
    context.assertExpressionShape(
        context.returnedExpression(contract.modulePath, "align4"),
        "(value + 3) & ~3",
        `${contract.label} uniform alignment`,
    );
    const task = context.functionDeclaration(
        contract.modulePath,
        contract.taskSymbol,
    ).declaration;
    const draw = context.findNodes(
        task,
        (node): node is ts.CallExpression =>
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === "draw",
    )[0];
    if (!draw || draw.arguments.length !== 1) {
        context.contractError(
            task,
            `Pinned ${contract.label} task no longer records one draw call.`,
        );
    }
    context.assertExpressionShape(
        draw.arguments[0]!,
        "3",
        `${contract.label} fullscreen vertex count`,
    );
}

/** The stems the two deployed stages of one effect take. */
export function effectStageStems(index: number): {
    vertexStem: string;
    fragmentStem: string;
} {
    return {
        vertexStem: `effect-${index}.vert`,
        fragmentStem: `effect-${index}.frag`,
    };
}

/** The reached effect-wrapper features its factory lowers with; each defaults to off. */
export interface EffectFactoryOptions {
    readonly disposal?: boolean;
    readonly taskBuild?: boolean;
    readonly taskDisposal?: boolean;
    readonly taskMethodSlots?: boolean;
    readonly taskScissor?: boolean;
}

/**
 * `EffectRenderTask.execute`'s `task.scissor`, lowered from the pinned body:
 * the rectangle the fullscreen draw rasterizes over a target's extent, or
 * none when the pass ends undrawn. The pin reads it after `beginRenderPass`,
 * so the pass clears the whole target either way. The rectangle is the
 * `setScissorRect` arguments as WebGPU integer coordinates (`gpu_size`).
 */
export function lowerEffectTaskScissor(context: LoweringContext): string {
    const { file, declaration: execute } = context.propertyFunction(
        effectModule,
        "createEffectRenderTask",
        "execute",
        { unique: true },
    );
    const statements = execute.body.statements;
    const read = statements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (declaration) =>
                    ts.isIdentifier(declaration.name) &&
                    declaration.name.text === "scissor",
            ),
    );
    const guard = statements[read + 1];
    const draw = statements[read + 2];
    if (
        read < 1 ||
        !guard ||
        !ts.isIfStatement(guard) ||
        guard.elseStatement ||
        !ts.isBlock(guard.thenStatement) ||
        !context.expressionMatchesShape(guard.expression, "scissor") ||
        !draw ||
        !ts.isExpressionStatement(draw) ||
        !context.expressionMatchesShape(
            draw.expression,
            "pass.setPipeline(pipeline)",
        )
    ) {
        context.contractError(
            execute,
            "Expected EffectRenderTask.execute to narrow its pass under `if (scissor)` between beginning it and drawing.",
        );
    }
    context.assertExpressionShape(
        context.variableInitializer(statements[read]!, "scissor"),
        "task.scissor",
        "Effect task scissor",
    );
    context.assertExpressionShape(
        context.variableInitializer(statements[read - 1]!, "pass"),
        "eng._currentEncoder.beginRenderPass(task._renderPassDescriptor)",
        "Effect task pass",
    );
    const body = guard.thenStatement.statements;
    const corners = ["x0", "x1", "y0", "y1"] as const;
    const empty = body[corners.length];
    const narrow = body[corners.length + 1];
    if (
        body.length !== corners.length + 2 ||
        !empty ||
        !ts.isIfStatement(empty) ||
        empty.elseStatement ||
        !ts.isBlock(empty.thenStatement) ||
        !narrow ||
        !ts.isExpressionStatement(narrow) ||
        !ts.isCallExpression(narrow.expression) ||
        !context.expressionMatchesShape(
            narrow.expression.expression,
            "pass.setScissorRect",
        ) ||
        narrow.expression.arguments.length !== 4
    ) {
        context.contractError(
            guard,
            "Expected the effect task scissor to compute x0, x1, y0 and y1, end an empty pass undrawn, then set the scissor rectangle.",
        );
    }
    context.assertStatementShapes(
        empty.thenStatement,
        empty.thenStatement.statements,
        "pass.end(); return 0;",
        "Effect task empty scissor",
    );
    const lane = (member: string): [string, PinnedBinding] => [
        `scissor.${member}`,
        { cpp: `scissor.${member}`, type: "scalar" },
    ];
    const lowerer = new PinnedNumericLowerer(file, {
        bindings: new Map<string, PinnedBinding>([
            lane("x"),
            lane("y"),
            lane("width"),
            lane("height"),
            ["rt._width", { cpp: "target_width", type: "scalar" }],
            ["rt._height", { cpp: "target_height", type: "scalar" }],
        ]),
        calls: new Map(),
    });
    const declared = body.slice(0, corners.length);
    const lanes = corners.map(
        (name) =>
            `    const double ${name} = ${lowerer.expression(context.variableInitializer(declared, name))};`,
    );
    lowerer.bindPorts(
        corners.map((name) => [name, { cpp: name, type: "scalar" }]),
        empty,
    );
    const rectangle = narrow.expression.arguments.map(
        (argument) =>
            `static_cast<std::int32_t>(gpu_u32(gpu_size(${lowerer.expression(argument)})))`,
    );
    return `// ${context.provenance(effectModule, "createEffectRenderTask execute")}
std::optional<PixelViewport> effect_task_scissor(
    const NormalizedViewport& scissor,
    double target_width,
    double target_height) {
${lanes.join("\n")}
    if (${lowerer.expression(empty.expression)}) return std::nullopt;
    return PixelViewport{
        ${rectangle.join(",\n        ")}};
}
`;
}

/**
 * An effect task's `record` and `dispose` as scene code reads and replaces
 * them: the frame graph's record (`recordTask`) and `dispose()` call the
 * replacement when there is one, and the pin's own method is the default a
 * replacement typically wraps (`const record = task.record.bind(task)`).
 */
function lowerEffectTaskMethods(context: LoweringContext): string {
    const task = recordAt("engine.frame_tasks", "handle");
    return `
// The pin's EffectRenderTask.record: it builds the wrapper's bind group and
// restores the pipeline dispose cleared.
static void record_effect_task_default(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = ${task};
${effectTaskRecordBody(context)
    .map((line) => `    ${line}`)
    .join("\n")}
}

js::Callback<void()> effect_task_method(Engine& engine, TaskHandle handle, bool dispose) {
    FrameTaskRecord& task = ${task};
    if (task.kind != FrameTaskKind::effect)
        throw std::runtime_error("Effect task methods require an effect render task.");
    const js::Callback<void()>& replaced = dispose ? task.dispose_override : task.record_override;
    if (replaced) return replaced;
    Engine* owner = &engine;
    if (dispose)
        return js::Callback<void()>([owner, handle] { dispose_effect_render_task_default(*owner, handle); });
    return js::Callback<void()>([owner, handle] { record_effect_task_default(*owner, handle); });
}

void set_effect_task_method(Engine& engine, TaskHandle handle, bool dispose, js::Callback<void()> method) {
    FrameTaskRecord& task = ${task};
    if (task.kind != FrameTaskKind::effect)
        throw std::runtime_error("Effect task methods require an effect render task.");
    (dispose ? task.dispose_override : task.record_override) = std::move(method);
}

void record_effect_task(Engine& engine, TaskHandle handle) {
    if (run_frame_task_record_override(engine, handle)) return;
    record_effect_task_default(engine, handle);
}
`;
}

export class EffectLowerer {
    /**
     * The pin's own fullscreen-triangle stage, lifted once.
     *
     * Both it and the pass contract belong to the pinned module rather than
     * to any one descriptor, so a scene building three effects reads and
     * checks them once between the three.
     */
    private readonly vertexWgsl: string;

    public constructor(private readonly context: LoweringContext) {
        this.assertPassContract();
        this.vertexWgsl = this.context.pinnedString(
            effectModule,
            "DEFAULT_VERTEX_WGSL",
        );
    }

    /**
     * The pin's own module text for one descriptor's fragment body:
     * `getShaderModule`'s own template, evaluated — the vertex stage, one
     * newline, then the caller's fragment.
     */
    public composeModule(fragmentWgsl: string): string {
        return `${this.vertexWgsl}\n${fragmentWgsl}`;
    }

    /**
     * The runtime half: the two records a scene fills after creation, and the
     * two ways it schedules the draw.
     *
     * There is no shader work and no layout work here, because both were
     * settled at generation. What survives is the pin's own state: which
     * wrapper a renderer or task draws, its clear state, and the uniform and
     * texture slots the setters write.
     */
    public lowerFactory({
        disposal = false,
        taskBuild = false,
        taskDisposal = false,
        taskMethodSlots = false,
        taskScissor = false,
    }: EffectFactoryOptions = {}): LoweredSource {
        return {
            modulePath: effectModule,
            symbolName: "createEffectWrapper,createEffectRenderer",
            header: "",
            source: `// ${this.provenance()}
#include <bblite/runtime.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/upstream/effect_variants.hpp>

#include <stdexcept>
#include <string>
#include <variant>
#include <utility>

namespace bbl {

${this.lowerTextureSampler()}
// createEffectWrapper: a pure-state handle. createBindingSlots allocates one
// slot per declared binding, which generation already resolved into the
// variant table, so creating the record is filling the texture slots the
// descriptor named.
EffectWrapperHandle create_effect_wrapper(
    Engine& engine,
    std::uint32_t variant) {
    const upstream::EffectVariantEntry& entry =
        upstream::effect_variants.at(variant);
    EffectWrapperRecord wrapper;
    wrapper.variant = variant;
    for (std::size_t index = 0; index < entry.binding_count; ++index) {
        const upstream::EffectVariantBinding& binding =
            upstream::effect_variant_bindings.at(entry.first_binding + index);
        if (binding.kind != upstream::EffectBindingKind::texture) continue;
        EffectTextureSlot slot;
        slot.name = std::string(binding.name);
        slot.binding = binding.binding;
        slot.depth_texture = binding.depth_texture;
        slot.view_dimension = binding.view_dimension;
        wrapper.textures.push_back(std::move(slot));
    }
    engine.effect_wrappers.push_back(std::move(wrapper));
    return EffectWrapperHandle{
        static_cast<std::uint32_t>(engine.effect_wrappers.size() - 1)};
}

// setEffectUniforms: the single-payload arm, which writes the wrapper's
// first uniform slot. The pin refuses a wrapper with no uniform binding and
// so does this.
void set_effect_uniforms(
    Engine& engine,
    EffectWrapperHandle effect,
    const std::vector<float>& values) {
    EffectWrapperRecord& wrapper = ${recordAt("engine.effect_wrappers", "effect")};
    const upstream::EffectVariantEntry& entry =
        upstream::effect_variants.at(wrapper.variant);
    std::uint32_t bytes = 0;
    for (std::size_t index = 0; index < entry.binding_count; ++index) {
        const upstream::EffectVariantBinding& binding =
            upstream::effect_variant_bindings.at(entry.first_binding + index);
        if (binding.kind != upstream::EffectBindingKind::uniform) continue;
        bytes = binding.uniform_bytes;
        break;
    }
    if (bytes == 0${disposal ? " || wrapper.uniform_slots_released" : ""}) {
        throw std::runtime_error(
            "setEffectUniforms: wrapper has no uniform binding.");
    }
    if (values.size() * sizeof(float) > bytes) {
        throw std::runtime_error(
            "setEffectUniforms: payload exceeds the uniform binding size.");
    }
    wrapper.uniform_values = values;
    wrapper.uniform_values.resize(bytes / sizeof(float), 0.0f);
    wrapper.uniforms_dirty = true;
}

${this.lowerTextureSlotLookup()}
// The layout's view dimension: \`"3d"\` exactly for a Texture3D, whose view is
// \`dimension: "3d"\`, and \`"2d-array"\` exactly for a CSM receiver texture.
static void require_effect_view_dimension(const EffectTextureSlot& slot,
                                          EffectViewDimension dimension) {
    if (slot.view_dimension != dimension)
        throw std::runtime_error("Effect texture view dimension does not match its binding layout.");
}

// setEffectTexture: the slot findTextureSlot matches, by name or binding.
void set_effect_texture(
    Engine& engine,
    EffectWrapperHandle effect,
    const EffectBindingKey& key,
    SolidTexture texture) {
    EffectTextureSlot& slot =
        find_effect_texture_slot(${recordAt("engine.effect_wrappers", "effect")}, key);
    if (slot.depth_texture)
        throw std::runtime_error("Effect depth bindings require a depth texture.");
    require_effect_view_dimension(slot, EffectViewDimension::texture_2d);
    slot.texture = texture;
    slot.pixels_texture.reset();
    slot.render_texture.reset();
    slot.csm_texture.reset();
    slot.set = true;
}

void set_effect_texture(
    Engine& engine,
    EffectWrapperHandle effect,
    const EffectBindingKey& key,
    PixelsTexture texture) {
    EffectTextureSlot& slot =
        find_effect_texture_slot(${recordAt("engine.effect_wrappers", "effect")}, key);
    if (slot.depth_texture)
        throw std::runtime_error("Effect depth bindings require a depth texture.");
    require_effect_view_dimension(slot, texture.depth ? EffectViewDimension::texture_3d
                                                      : EffectViewDimension::texture_2d);
    slot.pixels_texture = std::move(texture);
    slot.render_texture.reset();
    slot.csm_texture.reset();
    slot.set = true;
}

void set_effect_texture(
    Engine& engine,
    EffectWrapperHandle effect,
    const EffectBindingKey& key,
    const StoredTexture& texture) {
    // A render-target or solid texture facade that passed through plain
    // data keeps its source.
    if (const auto* target = stored_render_texture(texture)) {
        set_effect_texture(engine, effect, key, *target);
        return;
    }
    if (const auto* solid = stored_solid_texture(texture)) {
        set_effect_texture(engine, effect, key, *solid);
        return;
    }
#if BBLITE_SHADOWS_CSM
    if (const auto* csm = stored_csm_receiver_texture(texture)) {
        set_effect_csm_texture(engine, effect, key, *csm);
        return;
    }
#endif
    const auto* pixels = std::get_if<PixelsTexture>(&texture);
    if (!pixels)
        throw std::runtime_error("Effect file-texture bindings are not represented.");
    set_effect_texture(engine, effect, key, *pixels);
}

void set_effect_texture(
    Engine& engine,
    EffectWrapperHandle effect,
    const EffectBindingKey& key,
    RenderTextureRef texture) {
    EffectTextureSlot& slot =
        find_effect_texture_slot(${recordAt("engine.effect_wrappers", "effect")}, key);
    if (texture.source != RenderTextureSource::render_target)
        throw std::runtime_error("setEffectTexture requires a render-target texture.");
    if (texture.depth_only != slot.depth_texture)
        throw std::runtime_error("Effect texture sample type does not match its binding layout.");
    require_effect_view_dimension(slot, EffectViewDimension::texture_2d);
    slot.render_texture = texture;
    slot.pixels_texture.reset();
    slot.csm_texture.reset();
    slot.set = true;
}

#if BBLITE_SHADOWS_CSM
// A CSM receiver texture: the generator's depth array (\`dimension: "2d-array"\`)
// with its comparison sampler, which the pass binds when the scene records it.
void set_effect_csm_texture(
    Engine& engine,
    EffectWrapperHandle effect,
    const EffectBindingKey& key,
    ShadowGeneratorHandle generator) {
    EffectTextureSlot& slot =
        find_effect_texture_slot(${recordAt("engine.effect_wrappers", "effect")}, key);
    require_csm_receiver_generator(engine, generator);
    if (!slot.depth_texture)
        throw std::runtime_error("Effect texture sample type does not match its binding layout.");
    require_effect_view_dimension(slot, EffectViewDimension::texture_2d_array);
    slot.csm_texture = generator;
    slot.pixels_texture.reset();
    slot.render_texture.reset();
    slot.set = true;
}
#endif

EffectRendererHandle create_effect_renderer(
    Engine& engine,
    EffectWrapperHandle effect,
    EffectRendererOptions options) {
    EffectRendererRecord renderer;
    renderer.effect = effect;
    renderer.clear = options.clear;
    renderer.clear_color = options.clear_color;
    engine.effect_renderers.push_back(renderer);
    return EffectRendererHandle{
        static_cast<std::uint32_t>(engine.effect_renderers.size() - 1)};
}

// registerEffectRenderer: registration order is draw order across rendering
// contexts, as it is for the sprite half.
void register_effect_renderer(
    Engine& engine,
    EffectRendererHandle renderer) {
${
    disposal
        ? `    // prepareEffectRenderer builds the wrapper's bind group first.
    require_effect_bind_group(engine, ${recordAt("engine.effect_renderers", "renderer")}.effect);
`
        : ""
}    for (const EffectRendererHandle& registered :
         engine.effect_renderer_contexts()) {
        if (registered.value == renderer.value) return;
    }
    engine.rendering_contexts.push_back(${renderingContextKind(this.context, "src/effect/effect-renderer.ts")}, renderer);
}

TaskHandle create_effect_render_task(
    Engine& engine,
    EffectTaskOptions options) {
    if (options.target.value >= engine.render_targets.size()) {
        throw std::runtime_error("Effect render task target is invalid.");
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::effect;
    task.effect = std::move(options);
    return append_frame_task(engine, std::move(task));
}
${taskScissor ? `\n${lowerEffectTaskScissor(this.context)}` : ""}${disposal || taskBuild || taskMethodSlots ? lowerEffectWrapperDisposal(this.context, disposal) : ""}${taskDisposal || taskMethodSlots ? lowerEffectTaskDisposal(this.context, taskMethodSlots) : ""}${taskMethodSlots ? lowerEffectTaskMethods(this.context) : ""}
} // namespace bbl
`,
        };
    }

    public provenance(): string {
        return this.context.provenance(
            effectModule,
            "createEffectWrapper",
            "DEFAULT_VERTEX_WGSL",
        );
    }

    /** `findTextureSlot`/`matchesBinding`: a number names a binding, a string its name or number. */
    private lowerTextureSlotLookup(): string {
        const { declaration: setter } = this.context.functionDeclaration(
            effectModule,
            "setEffectTexture",
        );
        this.context.assertStatementShapes(
            setter,
            setter.body!.statements,
            `const internal = wrapper as EffectWrapperInternal; const slot = findTextureSlot(internal, bindingNameOrIndex); if (!slot) { ThrowLiteError(${pinnedErrorCodeOf(this.context, 'setEffectTexture: unknown texture binding "${a0}".')}, String(bindingNameOrIndex)); } slot.texture = texture; internal._bindGroupDirty = true;`,
            "setEffectTexture slot lookup",
        );
        const { declaration: find } = this.context.functionDeclaration(
            effectModule,
            "findTextureSlot",
        );
        this.context.assertStatementShapes(
            find,
            find.body!.statements,
            "return wrapper._textures.find((slot) => matchesBinding(slot.layout, bindingNameOrIndex));",
            "Effect texture slot search",
        );
        const { declaration: matches } = this.context.functionDeclaration(
            effectModule,
            "matchesBinding",
        );
        this.context.assertStatementShapes(
            matches,
            matches.body!.statements,
            'if (typeof bindingNameOrIndex === "number") { return layout.binding === bindingNameOrIndex; } return layout.name === bindingNameOrIndex || String(layout.binding) === bindingNameOrIndex;',
            "Effect binding match",
        );
        const message = pinnedErrorMessageCpp(
            this.context,
            pinnedErrorCode(this.context, setter),
            [{ cpp: "key_text" }],
        );
        return `// ${this.context.provenance(effectModule, "setEffectTexture, findTextureSlot, matchesBinding")}
static EffectTextureSlot& find_effect_texture_slot(
    EffectWrapperRecord& wrapper,
    const EffectBindingKey& key) {
    const double* index = std::get_if<double>(&key);
    for (EffectTextureSlot& slot : wrapper.textures) {
        if (index ? static_cast<double>(slot.binding) == *index
                  : slot.name == std::get<std::string>(key) ||
                        std::to_string(slot.binding) == std::get<std::string>(key))
            return slot;
    }
    const std::string key_text = index ? js::number_to_string(*index) : std::get<std::string>(key);
    throw std::runtime_error(${message});
}
`;
    }

    /**
     * The state both PALs build the pipeline with, checked against the pin.
     *
     * Each is fixed-function rather than text, so nothing downstream would
     * notice the pin changing one; this is where that change stops being
     * silent.
     */
    private lowerTextureSampler(): string {
        const sampler = this.context.functionDeclaration(
            "src/resource/samplers.ts",
            "getBilinearSampler",
        );
        this.context.assertExpressionShape(
            this.context.returnedExpression(
                "src/resource/samplers.ts",
                "getBilinearSampler",
            ),
            "getOrCreateSampler(engine, _bilinearDesc)",
            "Effect texture facade sampler",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(sampler.file, "_bilinearDesc"),
            '{ magFilter: "linear", minFilter: "linear" }',
            "Effect texture bilinear descriptor",
        );
        return `// ${this.context.provenance("src/resource/samplers.ts", "getBilinearSampler")}
// Admitted colour render-target and solid facades use this descriptor;
// its omitted address and mipmap fields use WebGPU defaults.
TextureSamplerState effect_texture_sampler() {
    TextureSamplerState sampler;
    sampler.mipmap_mode = TextureMipmapMode::nearest;
    sampler.address_u = TextureAddressMode::clamp;
    sampler.address_v = TextureAddressMode::clamp;
    return sampler;
}
`;
    }

    private assertPassContract(): void {
        assertFullscreenEffectContract(this.context, {
            modulePath: effectModule,
            pipelineSymbol: "getEffectPipeline",
            taskSymbol: "createEffectRenderTask",
            label: "effect",
        });
        const layoutEntry = this.context.returnedExpression(
            effectModule,
            "bindingLayoutEntry",
            1,
        );
        if (!ts.isObjectLiteralExpression(layoutEntry)) {
            this.context.contractError(
                layoutEntry,
                "Pinned effect texture layout is no longer an object literal.",
            );
        }
        const textureLayout = this.context.propertyInitializer(
            layoutEntry,
            "texture",
        );
        if (!ts.isObjectLiteralExpression(textureLayout)) {
            this.context.contractError(
                textureLayout,
                "Pinned effect texture layout no longer declares a texture object.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(textureLayout, "sampleType"),
            'layout.textureSampleType ?? "float"',
            "effect texture sample type default",
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(textureLayout, "viewDimension"),
            'layout.viewDimension ?? "2d"',
            "effect texture view dimension default",
        );
        const samplerEntry = this.context.returnedExpression(
            effectModule,
            "bindingLayoutEntry",
            2,
        );
        if (!ts.isObjectLiteralExpression(samplerEntry)) {
            this.context.contractError(
                samplerEntry,
                "Pinned effect sampler layout is no longer an object literal.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(samplerEntry, "sampler"),
            '{ type: layout.samplerType ?? "filtering" }',
            "effect sampler binding type default",
        );

        // The defaults the frontend restates beside the descriptor it reads.
        // Each is a value the pin can change silently -- a working build that
        // renders the wrong thing -- so the shape each one restates is
        // asserted here, exactly as the pass state above is.
        // Both arms: the frontend folds this lookup at generation, so a pin
        // that started matching on something else would silently bind a
        // sampler to a different texture.
        this.context.assertExpressionShape(
            this.context.returnedExpression(effectModule, "matchesBinding"),
            "layout.binding === bindingNameOrIndex",
            "effect binding index match",
        );
        this.context.assertExpressionShape(
            this.context.returnedExpression(effectModule, "matchesBinding", 1),
            "layout.name === bindingNameOrIndex || " +
                "String(layout.binding) === bindingNameOrIndex",
            "effect binding name match",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(
                this.context.functionDeclaration(
                    effectModule,
                    "createBindingSlots",
                ).declaration,
                "byteLength",
            ),
            "align4(layout.uniformByteLength ?? 16)",
            "effect uniform byte length default",
        );
        const renderer = this.context.functionDeclaration(
            effectModule,
            "createEffectRenderer",
        ).declaration;
        this.context.assertExpressionShape(
            this.context.variableInitializer(renderer, "clear"),
            "options?.clear !== false",
            "effect renderer clear default",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(renderer, "clearColor"),
            "options?.clearColor ?? { r: 0, g: 0, b: 0, a: 1 }",
            "effect renderer clear colour default",
        );
        // The task half states both defaults its own way: the clear colour is
        // assigned into the config, and the flag is read at the pass.
        const task = this.context.functionDeclaration(
            effectModule,
            "createEffectRenderTask",
        ).declaration;
        this.context.assertExpressionShape(
            this.context.callExpression(task, "applyColorAttachmentState")
                .arguments[3]!,
            "task._config.clear !== false",
            "effect task clear default",
        );
        this.context.assertExpressionShape(
            this.context.findNodes(
                task,
                (node): node is ts.BinaryExpression =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind ===
                        ts.SyntaxKind.QuestionQuestionEqualsToken,
            )[0]!,
            "config.clearColor ??= { r: 0, g: 0, b: 0, a: 1 }",
            "effect task clear colour default",
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(
                this.context.objectInitializer(
                    this.context.functionDeclaration(
                        effectModule,
                        "createEffectWrapper",
                    ).declaration,
                    "wrapper",
                ),
                "name",
            ),
            'options.name ?? "effect-wrapper"',
            "effect wrapper name default",
        );

        // The shared contract checks the task; the classic module also owns
        // a registered renderer with the same fullscreen draw.
        const draw = this.context.findNodes(
            renderer,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.name.text === "draw",
        )[0];
        if (!draw || draw.arguments.length !== 1) {
            this.context.contractError(
                renderer,
                "Pinned createEffectRenderer no longer records one draw call.",
            );
        }
        this.context.assertExpressionShape(
            draw.arguments[0]!,
            "3",
            "createEffectRenderer fullscreen vertex count",
        );
    }
}

/** The newer uniform-only effect API owns a separate pinned module/contract. */
export class UniformEffectLowerer {
    private readonly vertexWgsl: string;

    public constructor(private readonly context: LoweringContext) {
        this.vertexWgsl = this.context.pinnedString(
            uniformEffectModule,
            "DEFAULT_VERTEX_WGSL",
        );
        this.assertPassContract();
    }

    public composeModule(fragmentWgsl: string): string {
        return `${this.vertexWgsl}\n${fragmentWgsl}`;
    }

    public provenance(): string {
        return this.context.provenance(
            uniformEffectModule,
            "createUniformEffectWrapper",
            "DEFAULT_VERTEX_WGSL",
        );
    }

    private assertPassContract(): void {
        assertFullscreenEffectContract(this.context, {
            modulePath: uniformEffectModule,
            pipelineSymbol: "getUniformEffectPipeline",
            taskSymbol: "createUniformEffectRenderTask",
            label: "uniform effect",
        });
    }
}
