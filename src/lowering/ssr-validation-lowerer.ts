/**
 * What the pinned screen-space reflection and composite tasks refuse: their
 * controls, their inputs' descriptors and the textures a frame hands them.
 * `pal_gpu_ssr.hpp` reads the inputs from the engine's records.
 */
import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import { snakeCase, stringLiteral } from "../cpp-literals.js";
import { type LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { pinnedErrorCodeOf } from "./pinned-error.js";
import { lowerPinnedFunction } from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";

const ssrModule = "src/post-process/screen-space-reflections.ts";
const reducedModule =
    "src/post-process/screen-space-reflections-reduced-resolution.ts";
const reducedFactory = "enableScreenSpaceReflectionReducedResolution";
const compositeModule = "src/post-process/screen-space-reflection-composite.ts";
const compositeFactory = "createScreenSpaceReflectionCompositeTask";
const mipmapModule = "src/texture/mipmap-format.ts";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const bool = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });
const text = (cpp: string): PinnedBinding => ({ cpp, type: "string" });

const SSR_CONTROLS = [
    "maxDistance",
    "maxSteps",
    "thickness",
    "bias",
    "edgeFade",
    "maxRoughness",
    "roughnessFadeStart",
    "roughnessBlur",
    "environmentIntensity",
    "environmentRotationY",
    "minReflectance",
] as const;

/** Each SSR control the pinned task holds, over the native `task`. */
export const ssrControlBindings: readonly [string, PinnedBinding][] =
    SSR_CONTROLS.map((pinned) => [
        `task.${pinned}`,
        scalar(`task.${snakeCase(pinned)}`),
    ]);

const taskParameter = {
    pinned: "task",
    kind: "record",
    annotation: "ScreenSpaceReflectionTask",
    cpp: "task",
    cppType: "SsrTaskOptions",
} as const;

/** Drops the pinned locals (name, then initializer) whose members the bindings spell whole. */
export const withoutAliases =
    (aliases: Readonly<Record<string, string>>) =>
    (node: ts.Statement): readonly string[] | undefined =>
        ts.isVariableStatement(node) &&
        node.declarationList.declarations.every(
            ({ name, initializer }) =>
                ts.isIdentifier(name) &&
                sameSource(initializer, aliases[name.text]),
        )
            ? []
            : undefined;

/** A descriptor's sample count and format, read through the pinned local `name`. */
const descriptor = (name: string, cpp: string): [string, PinnedBinding][] => [
    [`${name}.samples`, scalar(`${cpp}.samples`)],
    [`${name}.format`, text(`${cpp}.format`)],
];

/** A target's texture and extent, read through the pinned local `name`. */
const extent = (name: string, cpp: string): [string, PinnedBinding][] => [
    [`${name}._colorTexture`, bool(`${cpp}.built`)],
    [`${name}._width`, scalar(`${cpp}.width`)],
    [`${name}._height`, scalar(`${cpp}.height`)],
];

function controls(context: LoweringContext): string {
    // The packaged error exposes its code alone, so neither name is passed.
    const unused = text("std::string_view{}");
    const number = lowerPinnedFunction(
        context,
        ssrModule,
        "checkNumber",
        [
            {
                pinned: "name",
                kind: "string",
                cpp: "name",
                specialized: true,
                binding: unused,
            },
            {
                pinned: "field",
                kind: "string",
                cpp: "field",
                specialized: true,
                binding: unused,
            },
            { pinned: "value", kind: "number", cpp: "value" },
            { pinned: "min", kind: "number", cpp: "min" },
            { pinned: "max", kind: "number", cpp: "max", pinnedDefault: true },
            {
                pinned: "integer",
                kind: "boolean",
                cpp: "integer",
                pinnedDefault: true,
            },
            {
                pinned: "exclusiveMin",
                kind: "boolean",
                cpp: "exclusive_min",
                pinnedDefault: true,
            },
        ],
        { cppName: "check_ssr_number", returns: "void", inline: true },
    );
    const controls = lowerPinnedFunction(
        context,
        ssrModule,
        "validateControls",
        [taskParameter],
        {
            cppName: "validate_ssr_controls",
            returns: "void",
            inline: true,
            trailingParameters: [
                "const std::optional<NormalizedViewport>& viewport",
            ],
            calls: new Map([
                [
                    "checkNumber",
                    (args: readonly string[]) =>
                        `check_ssr_number(${args.slice(2).join(", ")})`,
                ],
            ]),
            statement: withoutAliases({ viewport: "task.camera.viewport" }),
            memberBindings: new Map([
                ["task.name", text("task.name")],
                ...ssrControlBindings,
                ["viewport", bool("viewport.has_value()")],
                ...(["x", "y", "width", "height"] as const).map(
                    (lane): [string, PinnedBinding] => [
                        `viewport.${lane}`,
                        scalar(`viewport->${lane}`),
                    ],
                ),
            ]),
        },
    );
    return `${number}\n\n${controls}`;
}

function inputs(context: LoweringContext): string {
    const filterable = lowerPinnedFunction(
        context,
        mipmapModule,
        "supportsMipmapFormat",
        [
            {
                pinned: "engine",
                kind: "record",
                annotation: "EngineContext",
                cpp: "engine",
                specialized: true,
                binding: { cpp: "", type: "opaque" },
            },
            {
                pinned: "format",
                kind: "string",
                annotation: "GPUTextureFormat",
                cpp: "format",
                cppType: "std::string_view",
            },
        ],
        {
            cppName: "supports_mipmap_format",
            returns: "bool",
            templateParameters: ["class HasFeature"],
            inline: true,
            leadingParameters: ["HasFeature&& has_feature"],
            calls: new Map([
                [
                    "engine._device.features.has",
                    (args: readonly string[]) =>
                        `has_feature(${args.join(", ")})`,
                ],
            ]),
        },
    );
    const descriptors = lowerPinnedFunction(
        context,
        ssrModule,
        "validateDescriptors",
        [taskParameter],
        {
            cppName: "validate_ssr_descriptors",
            returns: "void",
            inline: true,
            trailingParameters: ["const SsrInputs& inputs"],
            statement: withoutAliases({
                source: "task.sourceTexture._descriptor",
                normals: "task.normalTexture._descriptor",
                reflectivity: "task.reflectivityTexture._descriptor",
            }),
            memberBindings: new Map([
                ["task.name", text("task.name")],
                ...descriptor("source", "inputs.source"),
                ...descriptor("normals", "inputs.normal"),
                ...descriptor("reflectivity", "inputs.reflectivity"),
            ]),
        },
    );
    const live = lowerPinnedFunction(
        context,
        ssrModule,
        "validateLiveInputs",
        [taskParameter, { pinned: "tracing", kind: "boolean", cpp: "tracing" }],
        {
            cppName: "validate_ssr_live_inputs",
            returns: "void",
            inline: true,
            trailingParameters: ["const SsrInputs& inputs"],
            calls: new Map([
                [
                    "validateDescriptors",
                    (args: readonly string[]) =>
                        `validate_ssr_descriptors(${args.join(", ")}, inputs)`,
                ],
                [
                    "supportsMipmapFormat",
                    ([, format]: readonly string[]) =>
                        // No native target has a format a device feature decides.
                        `supports_mipmap_format([](std::string_view) { return false; }, ${format!})`,
                ],
            ]),
            statement: withoutAliases({
                source: "task.sourceTexture",
                normal: "task.normalTexture",
                reflectivity: "task.reflectivityTexture",
                color: "source._colorTexture",
                pyramid: "task.depthPyramid",
            }),
            memberBindings: new Map([
                ["task.name", text("task.name")],
                ["task.engine", { cpp: "engine", type: "opaque" }],
                ...extent("source", "inputs.source"),
                ...extent("normal", "inputs.normal"),
                ...extent("reflectivity", "inputs.reflectivity"),
                ["color", bool("inputs.source.built")],
                ["color.mipLevelCount", scalar("inputs.source.mips")],
                ["color.format", text("inputs.source.format")],
                [
                    "pyramid.texture.texture.format",
                    text("inputs.pyramid_format"),
                ],
                ["pyramid.source", bool("inputs.pyramid_built")],
                ["pyramid.width", scalar("inputs.pyramid_width")],
                ["pyramid.height", scalar("inputs.pyramid_height")],
            ]),
        },
    );
    return `${filterable}\n\n${descriptors}\n\n${live}`;
}

/** The reduced resolution's scale, 1 while its settings are disabled. */
function resolutionScale(context: LoweringContext): string {
    const { file, declaration } = context.propertyFunction(
        reducedModule,
        reducedFactory,
        "_scale",
        { unique: true },
    );
    const body = lowerPinnedBody(file, declaration.body.statements, {
        bindings: new Map([
            ["task.name", text("task.name")],
            ["state.enabled", bool("task.reduced_enabled")],
            ["state.scale", scalar("task.reduced_scale")],
        ]),
        // The backends keep their reduced target until its size changes.
        calls: new Map([["releaseTarget", () => "static_cast<void>(0)"]]),
        returnValue: (expression, lowerer) => lowerer.expression(expression!),
    });
    return `// ${context.provenance(reducedModule, reducedFactory, "_scale")}
inline double ssr_resolution_scale(const SsrTaskOptions& task) {
${body}
}`;
}

/** The one pinned guard under `owner` throwing the error spelled `message`. */
function throwingGuard(
    context: LoweringContext,
    owner: ts.Node,
    message: string,
): ts.IfStatement {
    const code = String(pinnedErrorCodeOf(context, message, owner));
    const guards = context.findNodes(
        owner,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) &&
            context.findNodes(
                node.thenStatement,
                (call): call is ts.CallExpression =>
                    ts.isCallExpression(call) &&
                    sameSource(call.expression, "ThrowLiteError") &&
                    call.arguments[0] !== undefined &&
                    sameSource(call.arguments[0], code),
            ).length === 1,
    );
    if (guards.length !== 1)
        return context.contractError(
            owner,
            `Expected one pinned guard throwing '${message}'.`,
        );
    return guards[0]!;
}

function composite(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        compositeModule,
        compositeFactory,
    );
    const target = lowerPinnedFunction(
        context,
        compositeModule,
        "validateTarget",
        [
            {
                pinned: "name",
                kind: "string",
                cpp: "name",
                cppType: "std::string",
            },
            {
                pinned: "label",
                kind: "string",
                cpp: "label",
                specialized: true,
                binding: text("std::string_view{}"),
            },
            {
                pinned: "target",
                kind: "record",
                annotation: "RenderTarget",
                cpp: "target",
                cppType: "SsrInput",
            },
            {
                pinned: "formats",
                kind: "record",
                annotation: "readonly string[]",
                cpp: "formats",
                cppType: "std::initializer_list<std::string_view>",
            },
        ],
        {
            cppName: "validate_ssr_composite_target",
            returns: "void",
            inline: true,
            statement: withoutAliases({ descriptor: "target._descriptor" }),
            memberBindings: new Map(descriptor("descriptor", "target")),
            expression: (node) =>
                sameSource(node, 'formats.includes(descriptor.format ?? "")')
                    ? "(std::find(formats.begin(), formats.end(), target.format) != formats.end())"
                    : sameSource(node, 'formats.join(" or ")')
                      ? "formats.size()"
                      : undefined,
        },
    );
    const targets = declaration.body!.statements.filter(
        (node) =>
            ts.isExpressionStatement(node) &&
            ts.isCallExpression(node.expression) &&
            sameSource(node.expression.expression, "validateTarget"),
    );
    if (targets.length !== 2)
        return context.contractError(
            declaration,
            "Expected the composite to validate its color and specular targets.",
        );
    const creation = lowerPinnedBody(file, targets, {
        bindings: new Map([
            ["name", text("task.name")],
            ["colorTexture", { cpp: "color", type: "opaque" }],
            ["specularTexture", { cpp: "specular", type: "opaque" }],
        ]),
        calls: new Map([
            [
                "validateTarget",
                ([name, , target, formats]: readonly string[]) =>
                    `validate_ssr_composite_target(${name!}, ${target!}, ${formats!})`,
            ],
        ]),
        expression: (node) =>
            ts.isArrayLiteralExpression(node) &&
            node.elements.every(ts.isStringLiteral)
                ? `{${node.elements.map((element) => stringLiteral((element as ts.StringLiteral).text)).join(", ")}}`
                : undefined,
    });
    const input = lowerPinnedBody(
        file,
        [
            throwingGuard(
                context,
                declaration,
                '"${a0}": record the color, geometry and reflection producers first; all inputs must share one size.',
            ),
        ],
        {
            bindings: new Map([
                ["name", text("task.name")],
                ...extent("input", "input"),
                ["width", scalar("color.width")],
                ["height", scalar("color.height")],
            ]),
            calls: new Map(),
        },
        "        ",
    );
    const strength = lowerPinnedBody(
        file,
        [
            throwingGuard(
                context,
                declaration,
                '"${a0}": strength must be finite and nonnegative.',
            ),
        ],
        {
            bindings: new Map([
                ["name", text("task.name")],
                ["task.strength", scalar("task.strength")],
            ]),
            calls: new Map(),
        },
    );
    return `${target}

// ${context.provenance(compositeModule, compositeFactory)}
inline void validate_ssr_composite_descriptors(const SsrCompositeTaskOptions& task,
                                               const SsrInput& color, const SsrInput& specular) {
${creation}
}

/** Each input the composite binds, against its color's extent. */
// ${context.provenance(compositeModule, compositeFactory, "prepare")}
inline void validate_ssr_composite_inputs(const SsrCompositeTaskOptions& task, const SsrInput& color,
                                          std::initializer_list<SsrInput> inputs) {
    for (const SsrInput& input : inputs) {
${input}
    }
}

// ${context.provenance(compositeModule, compositeFactory, "execute")}
inline void validate_ssr_composite_strength(const SsrCompositeTaskOptions& task) {
${strength}
}`;
}

/** `ssr_validation.hpp`, for a scene that reaches the reflections. */
export function ssrValidationHeader(context: LoweringContext): string {
    return pinnedHeader(
        [
            "<bblite/runtime.hpp>",
            "",
            "<algorithm>",
            "<cmath>",
            "<initializer_list>",
            "<limits>",
            "<optional>",
            "<stdexcept>",
            "<string>",
            "<string_view>",
        ],
        `/** A task input's descriptor and current texture; the extent is zero until \`built\`. */
struct SsrInput {
    std::string_view format;
    double samples = 1, mips = 1;
    double width = 0, height = 0;
    bool built = false;
};

/** Everything an SSR task's checks read of its inputs. */
struct SsrInputs {
    SsrInput source, normal, reflectivity;
    std::string_view pyramid_format;
    double pyramid_width = 0, pyramid_height = 0;
    bool pyramid_built = false;
};

${controls(context)}

${inputs(context)}

${resolutionScale(context)}

${composite(context)}
`,
    );
}
