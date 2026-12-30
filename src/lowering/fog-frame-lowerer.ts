/**
 * What the volumetric fog checks and packs each frame, translated from the
 * pinned bodies: the state its frame refuses, its lights, its parameters, its
 * medium terms, its self-shadow space and its temporal history. The pin keeps
 * these in closures over one fog; here each is a function of `FogFrame`, what
 * one frame reads, and of `FogFrameState`, what the closures hold between
 * frames. The PAL (`pal_gpu_volumetric_fog.hpp`) plans and encodes the passes.
 */
import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import type { LoweringContext } from "./context.js";
import {
    bool,
    call,
    gridMembers,
    lanes,
    matrix,
    scalar,
    text,
} from "./fog-volume-lowerer.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { pinnedMaxLights } from "./pinned-max-lights.js";
import { vec3MemberBindings } from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import {
    collectionBinding,
    memberElement,
    type PinnedBinding,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";

const fogModule = "src/volumetric-fog/volumetric-fog.ts";
const lightsModule = "src/volumetric-fog/volumetric-fog-lights.ts";
const lightsFactory = "_enableVolumetricFogLightSet";
const clusteredModule = "src/volumetric-fog/volumetric-fog-clustered.ts";
const clusteredFactory = "enableVolumetricFogClusteredLights";
const shadowModule = "src/volumetric-fog/volumetric-fog-shadow-controls.ts";
const shadowFactory = "enableVolumetricFogShadowControls";
const farFieldModule = "src/volumetric-fog/volumetric-fog-far-field.ts";
const farFieldFactory = "enableVolumetricFogFarField";
const environmentModule = "src/volumetric-fog/volumetric-fog-environment.ts";
const environmentFactory = "enableVolumetricFogEnvironmentAmbient";
const mediumModule = "src/volumetric-fog/volumetric-fog-medium.ts";
const mediumFactory = "_addVolumetricFogMediumTerm";
const selfShadowModule = "src/volumetric-fog/volumetric-fog-self-shadow.ts";
const selfShadowFactory = "enableVolumetricFogSelfShadowing";
const temporalModule = "src/volumetric-fog/volumetric-fog-temporal.ts";
const rayDistanceModule = "src/volumetric-fog/volumetric-fog-ray-distance.ts";
const rayDistanceFactory = "createRayDistanceSamplingProfile";
const gridModule = "src/render/volume/view-volume-grid.ts";

type Bindings = readonly (readonly [string, PinnedBinding])[];

const known = (value: boolean): PinnedBinding => ({
    cpp: String(value),
    type: "bool",
    staticBoolean: value,
});
const members = (
    owner: string,
    cpp: string,
    bind: (cpp: string) => PinnedBinding,
    names: Readonly<Record<string, string>>,
): Bindings =>
    Object.entries(names).map(([pinned, member]) => [
        `${owner}.${pinned}`,
        bind(`${cpp}.${member}`),
    ]);

/** The pinned `fog` over one frame. */
const FOG: Bindings = [
    ...members("fog", "frame.fog", scalar, {
        density: "density",
        height: "height",
        heightFalloff: "height_falloff",
        maxDensity: "max_density",
        maxDistance: "max_distance",
        sunRadianceScale: "sun_radiance_scale",
        temporalHistoryWeight: "temporal_history_weight",
        anisotropy: "anisotropy",
        tileSize: "tile_size",
        depthSlices: "depth_slices",
    }),
    ...members("fog", "frame.fog", bool, {
        shadowsEnabled: "shadows_enabled",
        temporalReprojection: "temporal_reprojection",
        _temporalReprojection: "installed_temporal_reprojection",
        rayDistanceSampling: "ray_distance_sampling",
        _rayDistanceSampling: "installed_ray_distance_sampling",
        _lighting: "lighting_installed",
        _farField: "far_field_enabled",
    }),
    ["fog.albedo", lanes("frame.albedo")],
    ["fog.ambientRadiance", lanes("frame.ambient_radiance")],
    ["fog._gpu", bool("frame.sized")],
    ["fog._radianceScale", scalar("state.radiance_scale")],
    ["fog._temporalReset", bool("state.temporal_reset")],
    ["fog.sun", bool("(frame.sun != nullptr)")],
    ["fog.sun.intensity", scalar("frame.sun->intensity")],
    ["fog.sun.diffuse", lanes("frame.sun_diffuse")],
    ["fog.sun.lightType", text("fog_light_type(frame.sun->kind)")],
];

const camera: Bindings = [
    ["camera.nearPlane", scalar("frame.camera.near_plane")],
    ["camera.farPlane", scalar("frame.camera.far_plane")],
    ["camera.fov", scalar("frame.camera.fov")],
    ["camera.ortho", bool("frame.camera.orthographic")],
    ["camera.worldMatrix", matrix("frame.camera_world")],
];

/** What an absent sun yields under the pin's optional chains: black lanes, no intensity. */
const SUN_CHAINS = {
    "fog.sun?.diffuse ?? null": "frame.sun_diffuse",
    "fog.sun?.intensity ?? 0": "(frame.sun ? frame.sun->intensity : 0.0)",
};

interface PinnedClosure {
    readonly module: string;
    readonly owner: string;
    /** The nested function, `const` arrow or object member of `owner` lowered instead of its body. */
    readonly member?: string;
    /** The C++ declaration the body gets. */
    readonly signature: string;
    readonly template?: string;
    readonly bindings: Bindings;
    readonly calls?: Readonly<
        Record<string, (args: readonly string[]) => string>
    >;
    readonly matrixCalls?: readonly string[];
    /** Locals whose members the bindings spell whole: name, then initializer. */
    readonly aliases?: Readonly<Record<string, string>>;
    /**
     * The statements a native boundary answers: an expression statement by its
     * expression, an `if` by its condition, a `for…of` by what it walks, a
     * declaration by `const <name>`, a `return` by `return <expression>`.
     */
    readonly statements?: Readonly<Record<string, readonly string[]>>;
    readonly expressions?: Readonly<Record<string, string>>;
    readonly returns?: (
        lowerer: PinnedNumericLowerer,
        expression: ts.Expression,
    ) => string;
    /** Lowers only these of the body's statements. */
    readonly select?: (
        statements: readonly ts.Statement[],
    ) => readonly ts.Statement[];
    readonly before?: readonly string[];
    readonly after?: readonly string[];
}

/** The nested function, `const` arrow or object member `name` of `owner`. */
function closureBody(
    context: LoweringContext,
    module: string,
    owner: string,
    name: string | undefined,
): { file: ts.SourceFile; body: readonly ts.Statement[] } {
    const { file, declaration } = context.functionDeclaration(module, owner);
    if (!name) return { file, body: declaration.body!.statements };
    const locals = context.findNodes(
        declaration,
        (node): node is ts.VariableDeclaration | ts.FunctionDeclaration =>
            (ts.isVariableDeclaration(node) ||
                ts.isFunctionDeclaration(node)) &&
            node.name !== undefined &&
            ts.isIdentifier(node.name) &&
            node.name.text === name,
    );
    const functions = locals.flatMap(
        (local): (ts.FunctionDeclaration | ts.ArrowFunction)[] =>
            ts.isFunctionDeclaration(local)
                ? [local]
                : local.initializer && ts.isArrowFunction(local.initializer)
                  ? [local.initializer]
                  : [],
    );
    const body = functions[0]?.body;
    if (functions.length === 1 && body && ts.isBlock(body))
        return { file, body: body.statements };
    const member = context.propertyFunction(module, owner, name, {
        unique: true,
    });
    return { file, body: member.declaration.body.statements };
}

/** The text a `statements` entry names `node` by. */
function statementMatches(node: ts.Statement, key: string): boolean {
    if (ts.isVariableStatement(node)) {
        const [declaration] = node.declarationList.declarations;
        return (
            node.declarationList.declarations.length === 1 &&
            key === `const ${declaration!.name.getText()}`
        );
    }
    if (ts.isReturnStatement(node))
        return (
            node.expression !== undefined &&
            key.startsWith("return ") &&
            sameSource(node.expression, key.slice("return ".length))
        );
    if (ts.isIfStatement(node) || ts.isExpressionStatement(node))
        return sameSource(node.expression, key);
    return ts.isForOfStatement(node) && sameSource(node.expression, key);
}

/** One pinned body as an inline function; a boundary it no longer spells refuses. */
function lowerClosure(
    context: LoweringContext,
    closure: PinnedClosure,
): string {
    const { file, body } = closureBody(
        context,
        closure.module,
        closure.owner,
        closure.member,
    );
    const pending = new Set([
        ...Object.keys(closure.statements ?? {}),
        ...Object.keys(closure.expressions ?? {}),
        ...Object.keys(closure.aliases ?? {}),
    ]);
    const statements = closure.select?.(body) ?? body;
    const bounded = (node: ts.Expression): string | undefined => {
        for (const [key, cpp] of Object.entries(closure.expressions ?? {}))
            if (sameSource(node, key)) {
                pending.delete(key);
                return cpp;
            }
        return undefined;
    };
    const { returns } = closure;
    const lowered = lowerPinnedBody(file, statements, {
        bindings: new Map([
            ["NaN", scalar("fog_nan")],
            ["Math.PI", scalar("std::numbers::pi")],
            ...closure.bindings,
        ]),
        calls: new Map(Object.entries(closure.calls ?? {})),
        matrixCalls: new Set(closure.matrixCalls),
        methods: new Map([
            [
                "fill",
                (receiver, [value, from, to]) =>
                    from === undefined || to === undefined
                        ? `fog_fill(${receiver}, ${value!})`
                        : `fog_fill(std::span{${receiver}}.subspan(static_cast<std::size_t>(${from}), static_cast<std::size_t>((${to}) - (${from}))), ${value!})`,
            ],
        ]),
        arrayCopy: (receiver, source) =>
            `static_cast<void>(${receiver} = ${source})`,
        statement: (node, lowerer, indent) => {
            for (const [key, cpp] of Object.entries(closure.statements ?? {}))
                if (statementMatches(node, key)) {
                    pending.delete(key);
                    return cpp.map((line) => indent + line);
                }
            // A whole condition the native side answers, before its operands split.
            if (ts.isIfStatement(node) && !node.elseStatement) {
                const cpp = bounded(node.expression);
                return cpp === undefined
                    ? undefined
                    : [
                          `${indent}if (${cpp}) {`,
                          ...lowerer.statements(
                              ts.isBlock(node.thenStatement)
                                  ? node.thenStatement.statements
                                  : [node.thenStatement],
                              `${indent}    `,
                          ),
                          `${indent}}`,
                      ];
            }
            if (!ts.isVariableStatement(node)) return undefined;
            const aliased = node.declarationList.declarations.map(
                ({ name, initializer }) => {
                    const alias = closure.aliases?.[name.getText()];
                    return alias !== undefined && sameSource(initializer, alias)
                        ? name.getText()
                        : undefined;
                },
            );
            if (aliased.some((name) => name === undefined)) return undefined;
            for (const name of aliased) pending.delete(name!);
            return [];
        },
        expression: (node, lowerer) =>
            bounded(node) ??
            (ts.isTemplateExpression(node)
                ? lowerer.stringExpression(node)
                : undefined),
        ...(returns
            ? {
                  returnValue: (expression, lowerer) =>
                      expression ? returns(lowerer, expression) : "",
              }
            : {}),
    });
    if (pending.size > 0)
        context.contractError(
            statements[0] ?? file,
            `The pinned ${closure.owner}${closure.member ? `.${closure.member}` : ""} no longer spells ${[...pending].map((key) => `'${key}'`).join(", ")}.`,
        );
    const line = (cpp: string): string => `    ${cpp}\n`;
    return (
        `// ${context.provenance(closure.module, closure.owner, ...(closure.member ? [closure.member] : []))}\n` +
        (closure.template ? `template <${closure.template}>\n` : "") +
        `inline ${closure.signature} {\n${(closure.before ?? []).map(line).join("")}${lowered}\n${(closure.after ?? []).map(line).join("")}}`
    );
}

const value = (lowerer: PinnedNumericLowerer, node: ts.Expression): string =>
    lowerer.expression(node);

/** A checked number's name is composed only where the check refuses it. */
const named =
    (cppName: string) =>
    ([number, name, ...rest]: readonly string[]): string =>
        `${cppName}(${[number!, `[&] { return ${name!}; }`, ...rest].join(", ")})`;
const numberChecks = {
    finiteNonnegative: named("finite_fog_nonnegative"),
    finitePositive: named("finite_fog_positive"),
    validateRgb: named("validate_fog_rgb"),
};

/** `validateFogState` and what `assertFogReady` checks around it. */
function stateChecks(context: LoweringContext): string {
    const name: Bindings = [["name", text("std::string(name())")]];
    const checked = (pinned: string, cppName: string): string =>
        lowerClosure(context, {
            module: fogModule,
            owner: pinned,
            template: "class Name",
            signature: `double ${cppName}(double value, Name&& name)`,
            bindings: [["value", scalar("value")], ...name],
            returns: value,
        });
    return [
        checked("finiteNonnegative", "finite_fog_nonnegative"),
        checked("finitePositive", "finite_fog_positive"),
        lowerClosure(context, {
            module: fogModule,
            owner: "validateRgb",
            template: "class Name",
            signature:
                "void validate_fog_rgb(const std::array<double, 3>& value, Name&& name, bool unitRange = false)",
            bindings: [
                ["value", lanes("value")],
                ["unitRange", bool("unitRange")],
                ...name,
            ],
            calls: numberChecks,
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "fogCamera",
            signature: "void validate_fog_camera(const FogFrame& frame)",
            bindings: [
                ...camera,
                ["camera", known(true)],
                ["camera.viewport", bool("frame.camera.viewport.has_value()")],
                ...members(
                    "camera.viewport",
                    "(*frame.camera.viewport)",
                    scalar,
                    { x: "x", y: "y", width: "width", height: "height" },
                ),
                ["bounds.halfHeight", scalar("frame.camera.ortho_half_height")],
                ...(["left", "right", "bottom", "top"] as const).map(
                    (edge): [string, PinnedBinding] => [
                        `bounds.${edge}`,
                        {
                            ...scalar(`(*frame.camera.ortho_${edge})`),
                            nullish: `!frame.camera.ortho_${edge}`,
                        },
                    ],
                ),
            ],
            aliases: {
                camera: "fog._task._config.cam ?? fog._task.scene.camera",
                bounds: "camera.ortho",
                rt: "fog._task._config.rt",
                canvas: "fog._task.scene.surface.canvas",
            },
            expressions: {
                "getEffectiveAspectRatio(camera, rt._width || canvas.width, rt._height || canvas.height)":
                    "frame.aspect()",
            },
            statements: { "return camera": [] },
            calls: numberChecks,
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "validateFogGrid",
            signature:
                "void validate_fog_grid(double tileSize, double depthSlices)",
            bindings: [
                ["tileSize", scalar("tileSize")],
                ["depthSlices", scalar("depthSlices")],
            ],
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "validateFogState",
            signature:
                "void validate_fog_state(const FogFrame& frame, FogFrameState& state)",
            bindings: [
                ...FOG,
                ["source", bool("frame.fog.density_callbacks.validate")],
                ...vec3MemberBindings("direction", "frame.sun->direction"),
            ],
            aliases: {
                source: "fog._densitySource",
                direction: "fog.sun.direction",
            },
            calls: {
                ...numberChecks,
                validateFogGrid: call("validate_fog_grid"),
            },
            // `shader` and `uniformFloatCount` are read-only: the program holds what they were.
            expressions: {
                "source.shader !== fog._densityShader || (source.uniformFloatCount ?? 0) !== fog._densityUniformFloatCount":
                    "false",
            },
            statements: {
                "fog._lightTransport?.validate()": [
                    "if (frame.fog.self_shadow_enabled) validate_fog_self_shadow(frame);",
                ],
                "fog._lighting?.validate()": [
                    "if (frame.fog.lighting_installed) validate_fog_lighting(frame, state);",
                ],
                "source.validate?.()": [
                    "frame.fog.density_callbacks.validate();",
                ],
            },
        }),
        lowerClosure(context, {
            module: rayDistanceModule,
            owner: rayDistanceFactory,
            member: "farDepth",
            signature: "double fog_ray_far_depth(const FogFrame& frame)",
            bindings: [
                ...camera,
                ["maxDistance", scalar("frame.fog.max_distance")],
                ["projection", matrix("projection")],
            ],
            before: [
                "const std::array<float, 16> projection = build_scene_projection(frame.camera, frame.aspect());",
            ],
            aliases: {
                projection:
                    "getProjectionMatrix(camera, getEffectiveAspectRatio(camera, targetWidth, targetHeight))",
            },
            returns: value,
        }),
        lowerClosure(context, {
            module: rayDistanceModule,
            owner: "validateRange",
            signature:
                "void validate_fog_ray_range(double maxDensity, double range, const std::array<double, 3>& albedo, const std::array<double, 3>& ambient, const std::array<double, 3>& sunColor, double sunIntensity, double anisotropy, double radianceScale)",
            bindings: [
                ...[
                    "maxDensity",
                    "range",
                    "sunIntensity",
                    "anisotropy",
                    "radianceScale",
                ].map((pinned): [string, PinnedBinding] => [
                    pinned,
                    scalar(pinned),
                ]),
                ...["albedo", "ambient"].map(
                    (pinned): [string, PinnedBinding] => [
                        pinned,
                        lanes(pinned),
                    ],
                ),
            ],
            expressions: {
                "sunColor?.[channel] ?? 0":
                    "sunColor[static_cast<std::size_t>(channel)]",
            },
            calls: {
                volumetricFogPhaseMaximum: call("volumetric_fog_phase_maximum"),
            },
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "fogFarDepth",
            signature: "double fog_far_depth(const FogFrame& frame)",
            bindings: [...FOG, ...camera],
            aliases: {
                task: "fog._task",
                target: "task._config.rt",
                canvas: "task.scene.surface.canvas",
            },
            expressions: {
                "!profile?.farDepth": "!frame.radial()",
                "profile.farDepth(camera, target._width || canvas.width, target._height || canvas.height, fog.maxDistance)":
                    "fog_ray_far_depth(frame)",
            },
            returns: value,
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "validateSamplingProfile",
            signature:
                "void validate_fog_sampling(const FogFrame& frame, const FogFrameState& state)",
            bindings: [...FOG, ...camera, ["profile", bool("frame.radial()")]],
            aliases: { camera: "fogCamera(fog)" },
            expressions: {
                ...SUN_CHAINS,
                "fogFarDepth(fog, camera, profile)": "fog_far_depth(frame)",
            },
            calls: { "profile.validate": call("validate_fog_ray_range") },
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "assertSoleSurfaceScene",
            signature: "void assert_sole_fog_scene(const FogFrame& frame)",
            bindings: [],
            statements: {
                "scene.surface._renderingContexts": [
                    "for (const std::shared_ptr<Scene>& context : frame.engine.scenes())",
                    "    if (context && context->state.get() != &frame.scene && scene_on_surface(*context, frame.scene.surface_canvas))",
                    `        ${thrown(context, "assertSoleSurfaceScene")}`,
                ],
            },
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "assertFogReady",
            signature:
                "void assert_fog_ready(const FogFrame& frame, FogFrameState& state)",
            bindings: [
                ...FOG,
                ...camera,
                ["task.scene.fog", bool("(frame.scene.fog_mode != 0.0f)")],
                ["fog._preparedInjection", bool("frame.prepared")],
                ["shadowGenerator", bool("(shadow.value != invalid_handle)")],
            ],
            aliases: {
                task: "fog._task",
                preparedShadowGenerator:
                    "fog._preparedInjection?.shadow?.generator ?? null",
            },
            statements: {
                "const camera": ["validate_fog_camera(frame);"],
                "validateFogState(fog)": ["validate_fog_state(frame, state);"],
                "assertSoleSurfaceScene(task.scene)": [
                    "assert_sole_fog_scene(frame);",
                ],
                "fog._lighting.validateRange(farDepth - camera.nearPlane, fog._preparedInjection?.sampling ?? null)":
                    [
                        "validate_fog_light_range(frame, state, farDepth - frame.camera.near_plane);",
                    ],
                "validateSamplingProfile(fog, fog._preparedInjection?.sampling ?? null)":
                    ["validate_fog_sampling(frame, state);"],
                "const shadowGenerator": [
                    "const ShadowGeneratorHandle shadow = frame.sun ? frame.sun->shadow_generator : ShadowGeneratorHandle{};",
                ],
            },
            expressions: {
                ...SUN_CHAINS,
                "fogFarDepth(fog, camera)": "fog_far_depth(frame)",
                "shadowGenerator !== preparedShadowGenerator":
                    "(shadow.value != frame.prepared_shadow.value)",
            },
            calls: {
                volumetricFogRadianceScale: (args) =>
                    `volumetric_fog_radiance_scale(${[...args, "frame.ambient_radiance"].join(", ")})`,
            },
        }),
    ].join("\n\n");
}

/** What the pin refuses of a grid before its volumes are made. */
function gridChecks(context: LoweringContext): string {
    const declares = (statement: ts.Statement, name: string): boolean =>
        statementMatches(statement, `const ${name}`);
    return [
        lowerClosure(context, {
            module: gridModule,
            owner: "positiveFinite",
            template: "class Name",
            signature:
                "double finite_fog_grid_positive(double value, Name&& name)",
            bindings: [
                ["value", scalar("value")],
                ["name", text("std::string(name())")],
            ],
            returns: value,
        }),
        lowerClosure(context, {
            module: gridModule,
            owner: "createViewVolumeGrid",
            signature:
                "void validate_fog_grid_depths(double near_depth, double far_depth)",
            // `validateFogGrid` checked the tile and the slices, and a target has pixels.
            select: (statements) =>
                statements.filter(
                    (statement) =>
                        ts.isIfStatement(statement) ||
                        declares(statement, "nearDepth") ||
                        declares(statement, "farDepth"),
                ),
            bindings: [
                ["options.nearDepth", scalar("near_depth")],
                ["options.farDepth", scalar("far_depth")],
            ],
            calls: { positiveFinite: named("finite_fog_grid_positive") },
        }),
        lowerClosure(context, {
            module: gridModule,
            owner: "viewVolumeTextureBytes",
            template: "class Grid",
            signature:
                "double fog_volume_bytes(const Grid& grid, double bytes)",
            bindings: [...gridMembers, ["bytes", scalar("bytes")]],
            aliases: {
                bytes: 'positiveInteger(bytesPerTexel, "bytesPerTexel")',
            },
            returns: value,
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "createFogGpuState",
            template: "class Grid",
            signature:
                "void validate_fog_grid_size(const VolumetricFogRecord& fog, const Grid& grid, double max_buffer_size, double max_workgroups)",
            select: (statements) => {
                const from = statements.findIndex((each) =>
                    declares(each, "bytes"),
                );
                const limit = statements.findIndex((each) =>
                    declares(each, "maxWorkgroups"),
                );
                return statements.slice(from, limit + 2);
            },
            bindings: [
                ...gridMembers,
                ["device.limits.maxBufferSize", scalar("max_buffer_size")],
                [
                    "device.limits.maxComputeWorkgroupsPerDimension",
                    scalar("max_workgroups"),
                ],
            ],
            expressions: {
                "viewVolumeTextureBytes(grid, fog.temporalReprojection ? 32 : 16)":
                    "fog_volume_bytes(grid, fog.temporal_reprojection ? 32.0 : 16.0)",
            },
        }),
    ].join("\n\n");
}

/** The one `ThrowLiteError` under `owner`, as its C++ statement. */
function thrown(context: LoweringContext, owner: string): string {
    const { file, declaration } = context.functionDeclaration(fogModule, owner);
    const throws = context.findNodes(
        declaration,
        (node): node is ts.ExpressionStatement =>
            ts.isExpressionStatement(node) &&
            ts.isCallExpression(node.expression) &&
            sameSource(node.expression.expression, "ThrowLiteError"),
    );
    if (throws.length !== 1)
        return context.contractError(declaration, "Expected one pinned error.");
    return lowerPinnedBody(
        file,
        throws,
        { bindings: new Map(), calls: new Map() },
        "",
    );
}

/** The locals the light set's closures share, over `set`. */
const LIGHT_SET: Bindings = [
    ["raw", lanes("set.raw")],
    ["previousRaw", lanes("set.previous_raw")],
    ["data", matrix("set.data")],
    ["uploaded", matrix("set.uploaded")],
    ["medium", lanes("set.medium")],
    ["previousMedium", lanes("set.previous_medium")],
    ["shadowVersions", lanes("set.shadow_versions")],
    ["directBound", lanes("set.direct_bound")],
    ["ambientBound", lanes("set.ambient_bound")],
    ["integratedAmbient", lanes("set.integrated_ambient")],
    ["cookieGain", lanes("set.cookie_gain")],
    ["sources.length", scalar("static_cast<double>(sources.size())")],
    ["cookies", bool("frame.scene.light_cookies_enabled")],
    ["cookies._data", scalar("frame.cookie_data")],
    ["cookies._structure", scalar("frame.cookie_structure")],
    ["cookieBoundData", scalar("set.cookie_bound_data")],
    ["cookieBoundStructure", scalar("set.cookie_bound_structure")],
    ["cookieData", scalar("set.cookie_data")],
    ["cookieStructure", scalar("set.cookie_structure")],
    ...["camera", "forward"].flatMap((vector) =>
        ["X", "Y", "Z"].map((axis): [string, PinnedBinding] => [
            `${vector}${axis}`,
            scalar(`set.${vector}_${axis.toLowerCase()}`),
        ]),
    ),
    ["extension.phaseFree", bool("frame.fog.phase_free()")],
];
const SET = "FogLightSet& set = state.lights;";
const SOURCES =
    "const std::vector<VolumetricFogLightEntry>& sources = frame.fog.selected_lights;";

function lightSet(context: LoweringContext): string {
    const closure = (
        member: string | undefined,
        rest: Omit<PinnedClosure, "module" | "owner">,
    ): string =>
        lowerClosure(context, {
            module: lightsModule,
            owner: member === undefined ? "finite" : lightsFactory,
            ...(member === undefined ? {} : { member }),
            ...rest,
        });
    return [
        lowerClosure(context, {
            module: lightsModule,
            owner: "enableVolumetricFogLights",
            signature:
                "void validate_fog_selection(const VolumetricFogRecord& fog)",
            bindings: [
                ["MAX_LIGHTS", scalar(String(pinnedMaxLights(context)))],
            ],
            expressions: {
                "!Array.isArray(lights) || !lights.length":
                    "fog.selected_lights.empty()",
            },
            statements: { "_enableVolumetricFogLightSet(fog, lights)": [] },
        }),
        closure(undefined, {
            template: "class Name",
            signature:
                "double finite_fog_light(double value, Name&& name, bool positive = false)",
            bindings: [
                ["value", scalar("value")],
                ["name", text("std::string(name())")],
                ["positive", bool("positive")],
            ],
            returns: value,
        }),
        closure("validate", {
            signature:
                "void validate_fog_lights(const FogFrame& frame, FogFrameState& state)",
            before: [SET, SOURCES],
            bindings: [
                ...FOG,
                ...LIGHT_SET,
                // A disposed fog is dropped before its frame.
                ["disposed", known(false)],
                ["offset", { cpp: "offset", type: "index" }],
                [
                    "cookies.cookies",
                    collectionBinding(
                        "frame.scene.light_cookies",
                        memberElement(
                            new Map([["cookie.color", lanes("color")]]),
                        ),
                    ),
                ],
                ["world", matrix("world")],
                ["colour", lanes("colour")],
                [
                    "source.falloff",
                    text("fog_falloff(source.falloff_physical)"),
                ],
                ["source.kind", text("fog_light_type(source.kind)")],
                ["light.lightType", text("fog_light_type(light.kind)")],
                ["light.groundColor", lanes("ground")],
                ...vec3MemberBindings("light.direction", "light.direction"),
                ...vec3MemberBindings("direction", "light.direction"),
                ...members("light", "light", scalar, {
                    intensity: "intensity",
                    range: "range",
                    angle: "angle",
                    exponent: "exponent",
                }),
            ],
            aliases: {
                direction: "light.direction",
            },
            calls: { finite: named("finite_fog_light") },
            expressions: {
                'sole?.lightType === "directional" && fog._lighting && fog.sun !== sole':
                    "(frame.fog.sole_sun() && frame.fog.sun != sources.front().light)",
                "fog._lightTransport?._analytic && (sources.length !== 1 || sources[0]!.light !== fog.sun)":
                    "false",
                "cookieGain?.[index * 3 + channel] ?? 1":
                    "(set.cookie_gain.empty() ? 1.0 : set.cookie_gain[static_cast<std::size_t>(index * 3 + channel)])",
                'source.entry.light !== light || light.lightType !== source.kind || (source.entry.falloff ?? "standard") !== source.falloff || (source.entry.shadows ?? light.shadowGenerator !== undefined) !== source.shadows':
                    "(light.kind != source.kind || (!source.has_explicit_shadows && (light.shadow_generator.value != invalid_handle) != source.shadows))",
                "!scene.lights.includes(light) || (source.shadow && light.shadowGenerator !== source.shadow)":
                    "(std::ranges::find(frame.scene.lights, source.light) == frame.scene.lights.end() || (source.shadows && light.shadow_generator.value != source.shadow.value))",
                "source.entry.radianceScale ?? 1":
                    "fog_light_scale(frame.fog, source)",
                "cookies?._lightIndex(light) ?? 0":
                    "(set.cookie_indices.empty() ? 0.0 : set.cookie_indices[static_cast<std::size_t>(index)])",
                "cookies && cookieGain && (cookies._data !== cookieBoundData || cookies._structure !== cookieBoundStructure)":
                    "(!set.cookie_gain.empty() && (frame.cookie_data != set.cookie_bound_data || frame.cookie_structure != set.cookie_bound_structure))",
            },
            statements: {
                "const index": [
                    "const LightCookieRecord& record = handle_at(frame.engine.light_cookies, cookie);",
                    "const std::array<double, 3> color{record.color.x, record.color.y, record.color.z};",
                    "const auto lit = std::ranges::find(sources, record.light, &VolumetricFogLightEntry::light);",
                    "const std::ptrdiff_t cookie_source = lit - sources.begin();",
                ],
                "index === undefined": ["if (lit == sources.end()) continue;"],
                "const offset": [
                    "const auto offset = static_cast<std::size_t>(cookie_source * 3 + static_cast<std::ptrdiff_t>(channel));",
                ],
                "const source": [
                    "const VolumetricFogLightEntry& source = sources[static_cast<std::size_t>(index)];",
                ],
                "const light": [
                    "const LightRecord& light = handle_at(frame.engine.lights, source.light);",
                ],
                "const world": [
                    "const std::array<float, 16> world = light_world_matrix(light);",
                ],
                "const colour": [
                    "const std::array<double, 3> colour = fog_lanes(light.diffuse_color);",
                    "const std::array<double, 3> ground = fog_lanes(light.ground_color);",
                ],
                "addition?.validate(ambientBound, directBound)": [
                    "if (frame.fog.clustered_lights_enabled) validate_fog_clusters(frame, state, set.direct_bound);",
                ],
            },
        }),
        closure("validateRange", {
            signature:
                "void validate_fog_light_range(const FogFrame& frame, FogFrameState& state, double range)",
            before: [SET],
            bindings: [
                ...FOG,
                ...LIGHT_SET,
                ["range", scalar("range")],
                ["integrationAmbientBound", lanes("integrated")],
            ],
            statements: {
                // The environment is the one term with an ambient bound.
                "fog._mediumTerms": [
                    "if (frame.fog.has_medium_terms()) {",
                    "    set.integrated_ambient = set.ambient_bound;",
                    "    if (frame.fog.environment_ambient_enabled) add_fog_environment_bound(frame, set.integrated_ambient);",
                    "}",
                ],
                "const integrationAmbientBound": [
                    "const std::array<double, 3>& integrated = frame.fog.has_medium_terms() ? set.integrated_ambient : set.ambient_bound;",
                ],
                "profile?.validate(fog.maxDensity, range, fog.albedo, integrationAmbientBound, directBound, 1, fog.anisotropy, fog._radianceScale)":
                    [
                        "if (frame.radial()) validate_fog_ray_range(frame.fog.max_density, range, frame.albedo, integrated, set.direct_bound, 1.0, frame.fog.anisotropy, state.radiance_scale);",
                    ],
            },
            calls: {
                volumetricFogRadianceScale: call(
                    "volumetric_fog_radiance_scale",
                ),
            },
        }),
        closure("beginFrame", {
            signature:
                "bool begin_fog_lights(const FogFrame& frame, FogFrameState& state)",
            before: [SET, SOURCES],
            bindings: [
                ...FOG,
                ...LIGHT_SET,
                ...camera,
                ["camera?.ortho", bool("frame.camera.orthographic")],
                ["world", matrix("frame.camera_world")],
                ...["x", "y", "z"].map(
                    (axis, lane): [string, PinnedBinding] => [
                        axis,
                        scalar(
                            `static_cast<double>(frame.camera_world[${12 + lane}])`,
                        ),
                    ],
                ),
            ],
            aliases: {
                camera: "fog._task._config.cam ?? scene.camera",
                world: "camera.worldMatrix",
            },
            expressions: {
                "addition?.beginFrame() ?? false":
                    "(frame.fog.clustered_lights_enabled && begin_fog_clusters(frame, state))",
                "shadowObservers[i]?.revision ?? 0":
                    "frame.shadow_revision(sources[static_cast<std::size_t>(i)])",
            },
            statements: { dirty: ["set.dirty = dirty;"] },
            returns: value,
        }),
    ].join("\n\n");
}

/** The locals the clustered addition's closures share, over `set`. */
const CLUSTER_SET: Bindings = [
    ["snapshot", lanes("set.snapshot")],
    ["bound", lanes("set.bound")],
    ["data", matrix("set.data")],
    ["uploaded", matrix("set.uploaded")],
    ["version", scalar("set.version")],
    ["multiplier", scalar("set.multiplier")],
    ["pendingChange", bool("set.pending_change")],
];
const CLUSTERS = "FogClusterSet& set = state.clusters;";

function clusteredLights(context: LoweringContext): string {
    const closure = (rest: Omit<PinnedClosure, "module" | "owner">): string =>
        lowerClosure(context, {
            module: clusteredModule,
            owner: clusteredFactory,
            ...rest,
        });
    return [
        closure({
            member: "validate",
            signature:
                "void validate_fog_clusters(const FogFrame& frame, FogFrameState& state, std::array<double, 3>& direct)",
            before: [
                CLUSTERS,
                "const ClusteredLightContainer& container = handle_at(frame.engine.clustered_light_containers, frame.scene.clustered_lights);",
                "set.snapshot.resize((container.point_lights.size() + container.spot_lights.size()) * 12u, std::numeric_limits<double>::quiet_NaN());",
            ],
            bindings: [
                ...CLUSTER_SET,
                ["direct", lanes("direct")],
                ["container._version", scalar("container.version")],
                [
                    "pointCount",
                    scalar(
                        "static_cast<double>(container.point_lights.size())",
                    ),
                ],
                [
                    "spotCount",
                    scalar("static_cast<double>(container.spot_lights.size())"),
                ],
                ["falloff", text("fog_cluster_falloff(frame.fog)")],
                ["spot", bool("is_spot")],
                ["spot.direction", lanes("light.direction")],
                ["light.position", lanes("light.position")],
                ["light.diffuse", lanes("light.diffuse")],
                ["light.range", scalar("light.range")],
                ["light.intensity", scalar("light.intensity")],
            ],
            expressions: {
                // The tiles, the falloff and the container are read-only.
                [`disposed || fog._lightTransport || scene._clusteredLightContainer !== container || scene._clusteredLightGpuState !== shared || container.pointLights.length !== pointCount || container.spotLights.length !== spotCount || container.horizontalTiles !== tilesX || container.verticalTiles !== tilesY || container.zSlices !== slices || (options.falloff ?? "gltf") !== falloff`]:
                    "(frame.fog.self_shadow_enabled || frame.fog.clustered_point_count != container.point_lights.size() || frame.fog.clustered_spot_count != container.spot_lights.size())",
                "options.radianceScale ?? 1": "frame.fog.cluster_scale()",
                "spot?.direction[field - 8] ?? 0":
                    "(is_spot ? light.direction[static_cast<std::size_t>(field - 8)] : 0.0)",
                "spot?.angle ?? 0": "(is_spot ? light.angle : 0.0)",
            },
            statements: {
                "const spot": [
                    "const std::size_t place = static_cast<std::size_t>(index);",
                    "const bool is_spot = place >= container.point_lights.size();",
                ],
                "const light": [
                    "const ClusteredLight& light = is_spot ? container.spot_lights[place - container.point_lights.size()] : container.point_lights[place];",
                ],
            },
        }),
        closure({
            member: "beginFrame",
            signature:
                "bool begin_fog_clusters(const FogFrame& frame, FogFrameState& state)",
            before: [CLUSTERS],
            bindings: [...FOG, ...CLUSTER_SET],
            aliases: {
                task: "fog._task",
                camera: "task._config.cam ?? scene.camera",
            },
            expressions: {
                "options.radianceScale ?? 1": "frame.fog.cluster_scale()",
            },
            statements: {
                "!device || !buffer": [],
                "!camera": [],
                // The backend refreshes the clusters with the scene's.
                "shared.refresh(camera, task._config.rt._width, task._config.rt._height)":
                    [],
                "packMat4IntoF32(data, getViewMatrix(camera))": [
                    "pack_fog_mat4(set.data, build_camera_view_matrix(frame.camera));",
                ],
                dirty: ["set.dirty = dirty;"],
            },
            returns: value,
        }),
    ].join("\n\n");
}

function shadowControls(context: LoweringContext): string {
    const controls = members("controls", "frame.fog", scalar, {
        shadowDarkening: "shadow_darkening",
        shadowHardness: "shadow_hardness",
        shadowedRayIntensity: "shadowed_ray_intensity",
    });
    return [
        lowerClosure(context, {
            module: shadowModule,
            owner: "validateUnit",
            template: "class Name",
            signature: "void validate_fog_unit(double value, Name&& name)",
            bindings: [
                ["value", scalar("value")],
                ["name", text("std::string(name())")],
            ],
        }),
        lowerClosure(context, {
            module: shadowModule,
            owner: "validateControls",
            signature:
                "void validate_fog_shadow_controls(const FogFrame& frame)",
            bindings: controls,
            calls: { validateUnit: named("validate_fog_unit") },
        }),
        lowerClosure(context, {
            module: shadowModule,
            owner: shadowFactory,
            member: "validate",
            signature:
                "void validate_fog_shadow_lights(const FogFrame& frame, FogFrameState& state)",
            bindings: FOG,
            expressions: {
                "sun.shadowGenerator !== shadow || fog.sun !== sun":
                    "(!frame.sun || frame.sun->shadow_generator.value != frame.fog.shadow_controls_generator.value)",
            },
            statements: {
                "validateControls(controls)": [
                    "validate_fog_shadow_controls(frame);",
                ],
                // `fog_light_scale` reads the fog's own.
                "source.radianceScale = fog.sunRadianceScale": [],
                "base.validate()": ["validate_fog_lights(frame, state);"],
            },
        }),
        lowerClosure(context, {
            module: shadowModule,
            owner: shadowFactory,
            member: "beginFrame",
            signature:
                "bool begin_fog_shadow_controls(const FogFrame& frame, FogFrameState& state)",
            before: ["FogShadowControls& set = state.shadow_controls;"],
            bindings: [
                ...FOG,
                ...controls,
                ["data", matrix("set.data")],
                ["uploaded", matrix("set.uploaded")],
                ["shadowVersion", scalar("set.shadow_version")],
                ["phaseFree", bool("frame.fog.phase_free()")],
                ["sun.intensity", scalar("frame.sun->intensity")],
                ["sun.diffuse", lanes("frame.sun_diffuse")],
            ],
            expressions: {
                "base.beginFrame(x, y, z)": "begin_fog_lights(frame, state)",
                "scene._lightCookies?._lightIndex(sun) ?? 0":
                    "(state.lights.cookie_indices.empty() ? 0.0 : state.lights.cookie_indices.front())",
                "shadowObservation?.revision ?? 0":
                    "frame.shadow_revision(frame.sun->shadow_generator)",
            },
            statements: {
                "!device || !buffer": [],
                "device.queue.writeBuffer(buffer, 0, data)": [],
                "return baseChanged || dirty || shadowChanged": [
                    "set.dirty = dirty;",
                    "return baseChanged || dirty || shadowChanged;",
                ],
            },
            returns: value,
        }),
    ].join("\n\n");
}

const HARMONICS: PinnedBinding = {
    cpp: "frame.scene.environment.spherical_harmonics",
    type: "f64-buffer",
    absentCpp: "!frame.scene.environment.has_irradiance",
    indexedRead: (owner, index) => `fog_harmonic(${owner}, ${index})`,
};

/** The terms integrated over the medium, and the analytic far field that reads their mean. */
function mediumTerms(context: LoweringContext): string {
    const environment = (
        rest: Omit<PinnedClosure, "module" | "owner">,
    ): string =>
        lowerClosure(context, {
            module: environmentModule,
            owner: environmentFactory,
            aliases: {
                harmonics: "scene._envTextures?.sphericalHarmonics",
            },
            ...rest,
            bindings: [
                ...FOG,
                [
                    "handle.intensity",
                    scalar("frame.fog.environment_ambient_intensity"),
                ],
                ["harmonics", HARMONICS],
                ...rest.bindings,
            ],
            calls: {
                phaseBand1: call("fog_env_phase_band1"),
                phaseBand2: call("fog_env_phase_band2"),
            },
        });
    return [
        environment({
            member: "validate",
            signature: "void validate_fog_environment(const FogFrame& frame)",
            aliases: {},
            bindings: [],
        }),
        environment({
            member: "writeUniforms",
            template: "class Data",
            signature:
                "void write_fog_environment(const FogFrame& frame, Data& data)",
            bindings: [["data", matrix("data")]],
            expressions: {
                "scene._environmentRotation ?? 0":
                    "static_cast<double>(frame.scene.environment.rotation_y)",
            },
        }),
        environment({
            member: "addAmbientBound",
            signature:
                "void add_fog_environment_bound(const FogFrame& frame, std::array<double, 3>& bound)",
            bindings: [["bound", lanes("bound")]],
        }),
        environment({
            member: "ambientMean",
            signature:
                "std::array<double, 3> fog_environment_mean(const FogFrame& frame)",
            bindings: [],
            returns: (lowerer, node) => {
                const lane = (array: ts.Expression): string =>
                    ts.isArrayLiteralExpression(array)
                        ? `std::array<double, 3>{${array.elements.map((each) => lowerer.expression(each)).join(", ")}}`
                        : context.contractError(array, "Expected three lanes.");
                return ts.isConditionalExpression(node) &&
                    sameSource(node.condition, "harmonics")
                    ? `(frame.scene.environment.has_irradiance ? ${lane(node.whenTrue)} : ${lane(node.whenFalse)})`
                    : context.contractError(
                          node,
                          "Expected the mean radiance.",
                      );
            },
        }),
        lowerClosure(context, {
            module: mediumModule,
            owner: mediumFactory,
            member: "uploadUniforms",
            template: "class Label, class Write",
            signature:
                "bool write_fog_medium(FogUniforms& block, Label&& label, Write&& write)",
            // One term's: the statements of the loop over them, past its guard.
            select: (statements) => {
                const loop = statements.find(ts.isForOfStatement);
                return loop && ts.isBlock(loop.statement)
                    ? loop.statement.statements
                    : statements;
            },
            bindings: [
                ["data", matrix("block.data")],
                ["state.uploaded", matrix("block.uploaded")],
                ["state.term.label", text("std::string(label)")],
            ],
            aliases: { data: "state.data" },
            statements: {
                "!data.length || (emissionOnly && !state.term.emission)": [
                    "if (block.data.empty()) return false;",
                ],
                "state.term.writeUniforms!(data)": ["write(block.data);"],
                dirty: ["if (dirty) block.uploaded = block.data;"],
            },
            after: ["block.dirty = dirty;", "return dirty;"],
        }),
        lowerClosure(context, {
            module: farFieldModule,
            owner: farFieldFactory,
            member: "validate",
            signature:
                "void validate_fog_far_field(const VolumetricFogRecord& fog)",
            bindings: [
                ["handle.maxOpacity", scalar("fog.far_field_max_opacity")],
                ["handle.skyDistance", scalar("fog.far_field_sky_distance")],
            ],
        }),
        lowerClosure(context, {
            module: farFieldModule,
            owner: farFieldFactory,
            member: "write",
            signature:
                "void write_fog_far_field(const FogFrame& frame, std::array<float, 68>& data)",
            bindings: [
                ...FOG,
                ["data", matrix("data")],
                [
                    "handle.maxOpacity",
                    scalar("frame.fog.far_field_max_opacity"),
                ],
                [
                    "handle.skyDistance",
                    scalar("frame.fog.far_field_sky_distance"),
                ],
                ["sun", bool("(frame.sun != nullptr)")],
                ["sun.intensity", scalar("frame.sun->intensity")],
                ["sun.diffuse", lanes("frame.sun_diffuse")],
            ],
            aliases: { sun: "fog.sun" },
            statements: {
                "validate()": ["validate_fog_far_field(frame.fog);"],
                // The environment is the one term with a mean.
                "fog._mediumTerms ?? []": [
                    "if (frame.fog.environment_ambient_enabled) ambient += fog_environment_mean(frame)[static_cast<std::size_t>(channel)];",
                ],
                "writeWorldLightDirection(data, 64, sun.worldMatrix, sun.direction)":
                    ["pack_fog_sun_direction(data, 64, *frame.sun);"],
            },
        }),
    ].join("\n\n");
}

function selfShadow(context: LoweringContext): string {
    const closure = (rest: Omit<PinnedClosure, "module" | "owner">): string =>
        lowerClosure(context, {
            module: selfShadowModule,
            owner: selfShadowFactory,
            ...rest,
            bindings: [
                ...FOG,
                ["handle.strength", scalar("frame.fog.self_shadow_strength")],
                ...rest.bindings,
            ],
        });
    return [
        closure({
            signature:
                "void validate_fog_self_shadow_size(const VolumetricFogRecord& fog)",
            select: (statements) =>
                statements.filter(
                    (statement) =>
                        ts.isIfStatement(statement) &&
                        statement.expression.getText().includes("resolution"),
                ),
            bindings: [
                ["resolution", scalar("fog.self_shadow_resolution")],
                ["extent", scalar("fog.self_shadow_extent")],
            ],
        }),
        closure({
            member: "validate",
            signature: "void validate_fog_self_shadow(const FogFrame& frame)",
            bindings: [
                ["surfaces", bool("frame.fog.self_shadow_surfaces")],
                [
                    "scene.lights",
                    collectionBinding(
                        "frame.scene.lights",
                        memberElement(
                            new Map([
                                [
                                    "light.lightType",
                                    text(
                                        "fog_light_type(handle_at(frame.engine.lights, light).kind)",
                                    ),
                                ],
                            ]),
                        ),
                    ),
                ],
            ],
            expressions: { "light !== fog.sun": "(frame.fog.sun != light)" },
        }),
        closure({
            member: "_beginFrame",
            signature:
                "bool begin_fog_self_shadow(const FogFrame& frame, FogFrameState& state)",
            bindings: [["strength", scalar("state.self_shadow.strength")]],
            statements: { "validate()": ["validate_fog_self_shadow(frame);"] },
            returns: value,
        }),
        closure({
            member: "_beforeInjection",
            signature:
                "void pack_fog_self_shadow(const FogFrame& frame, FogSelfShadow& set)",
            before: ["set.marched = false;"],
            bindings: [
                ...camera,
                ["space", matrix("set.space")],
                ["uploaded", matrix("set.uploaded")],
                ["extent", scalar("frame.fog.self_shadow_extent")],
                [
                    "resolution",
                    scalar(
                        "static_cast<double>(frame.fog.self_shadow_resolution)",
                    ),
                ],
            ],
            aliases: { gpu: "task.engine._device", sun: "fog.sun!" },
            // Past the packed space the pin encodes its march, which the PAL plans.
            select: (statements) =>
                statements.slice(
                    0,
                    statements.findIndex((each) =>
                        statementMatches(each, "!pipeline"),
                    ),
                ),
            statements: {
                "ensure(gpu)": [],
                "gpu.queue.writeBuffer(spaceBuffer!, STRENGTH_OFFSET, space, 15, 1)":
                    ["set.dirty = true;"],
                "gpu.queue.writeBuffer(spaceBuffer!, 0, space)": [
                    "set.dirty = true;",
                ],
                "writeWorldLightDirection(space, 8, sun.worldMatrix, sun.direction)":
                    ["pack_fog_sun_direction(set.space, 8, *frame.sun);"],
            },
            after: [
                "set.mapping_changed = mappingChanged;",
                "set.marched = true;",
            ],
        }),
    ].join("\n\n");
}

const TEMPORAL_FIELDS = [
    "Near",
    "Far",
    "CameraFar",
    "Orthographic",
    "Width",
    "Height",
    "CameraX",
    "CameraY",
    "CameraZ",
] as const;
const snake = (name: string): string =>
    name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

function temporalHistory(context: LoweringContext): string {
    const bindings: Bindings = [
        ...["previous", "next"].flatMap((side): [string, PinnedBinding][] => [
            [
                `state.${side}ViewProjection`,
                matrix(`history.${side}_view_projection`),
            ],
            ...TEMPORAL_FIELDS.map((field): [string, PinnedBinding] => [
                `state.${side}${field}`,
                scalar(`history.${side}${snake(field)}`),
            ]),
        ]),
        ["state.historyValid", bool("history.history_valid")],
        ["state.frameIndex", scalar("history.frame_index")],
        ["state.readIndex", scalar("history.read_index")],
        [
            "state.previousShadowsEnabled",
            bool("history.previous_shadows_enabled"),
        ],
    ];
    return [
        lowerClosure(context, {
            module: rayDistanceModule,
            owner: rayDistanceFactory,
            member: "writeTemporalParams",
            signature:
                "void write_fog_ray_temporal(std::array<float, 32>& data, double cameraX, double cameraY, double cameraZ)",
            bindings: [
                ["data", matrix("data")],
                ...["cameraX", "cameraY", "cameraZ"].map(
                    (axis): [string, PinnedBinding] => [axis, scalar(axis)],
                ),
            ],
        }),
        lowerClosure(context, {
            module: temporalModule,
            owner: "beginFrame",
            template: "class Grid",
            signature:
                "double begin_fog_temporal(const FogFrame& frame, const Grid& grid, bool reset_requested, FogTemporal& history)",
            bindings: [
                ...camera,
                ...gridMembers,
                ...bindings,
                ["cameraWorld", matrix("frame.camera_world")],
                ["data", matrix("history.data")],
                ["frame.reset", bool("reset_requested")],
                [
                    "frame.historyWeight",
                    scalar("frame.fog.temporal_history_weight"),
                ],
                [
                    "state.phaseCount",
                    scalar("(frame.fog.ray_distance_sampling ? 7.0 : 8.0)"),
                ],
            ],
            aliases: {
                cameraWorld: "camera.worldMatrix",
                data: "state.paramsData",
                aspect: "getEffectiveAspectRatio(camera, grid.targetWidth, grid.targetHeight)",
            },
            expressions: {
                "frame.shadowsEnabled ?? true": "frame.fog.shadows_enabled",
                "state.previousCamera !== camera":
                    "(history.previous_camera != &frame.camera)",
            },
            statements: {
                "const { camera, grid }": [],
                "state.previousCamera = camera": [
                    "history.previous_camera = &frame.camera;",
                ],
                "packMat4IntoF32(data, state.previousViewProjection)": [
                    "pack_fog_mat4(history.data, history.previous_view_projection);",
                ],
                "state.samplingProfile?.writeTemporalParams(data, state.previousCameraX, state.previousCameraY, state.previousCameraZ)":
                    [
                        "if (frame.radial()) write_fog_ray_temporal(history.data, history.previous_camera_x, history.previous_camera_y, history.previous_camera_z);",
                    ],
                "packMat4IntoF32(state.nextViewProjection, getViewProjectionMatrix(camera, aspect))":
                    [
                        "history.next_view_projection = matrix_product(build_scene_projection(frame.camera, effective_aspect_ratio(frame.camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height))), build_camera_view_matrix(frame.camera));",
                    ],
                "state.device.queue.writeBuffer(state.paramsBuffer, 0, data)":
                    [],
            },
            returns: value,
        }),
        lowerClosure(context, {
            module: temporalModule,
            owner: "execute",
            signature: "void advance_fog_temporal(FogTemporal& history)",
            bindings,
            // The PAL encodes the pass itself.
            select: (statements) =>
                statements.filter(
                    (node) =>
                        !(
                            ts.isExpressionStatement(node) &&
                            ts.isCallExpression(node.expression) &&
                            ts.isPropertyAccessExpression(
                                node.expression.expression,
                            ) &&
                            sameSource(
                                node.expression.expression.expression,
                                "pass",
                            )
                        ),
                ),
            statements: {
                "const pass": [],
                "state.previousViewProjection.set(state.nextViewProjection)": [
                    "history.previous_view_projection = history.next_view_projection;",
                ],
                "return state.integrateBindings[outputIndex]": [],
            },
        }),
    ].join("\n\n");
}

function parameters(context: LoweringContext): string {
    return [
        lowerClosure(context, {
            module: fogModule,
            owner: "packFogCameraWorld",
            signature:
                "void pack_fog_camera_world(const FogFrame& frame, std::array<float, 68>& data)",
            bindings: [["data", matrix("data")]],
            statements: {
                "packMat4IntoF32(data, camera.worldMatrix)": [
                    "pack_fog_mat4(data, frame.camera_world);",
                ],
            },
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "writeFogParams",
            template: "class Grid",
            signature:
                "bool write_fog_params(const FogFrame& frame, FogFrameState& state, FogParams& params, const Grid& grid, double transferMode)",
            before: [
                "const std::array<float, 16> projection = build_scene_projection(frame.camera, effective_aspect_ratio(frame.camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height)));",
                "const LightRecord* const sun = frame.fog.lighting_installed && !frame.fog.phase_free() ? nullptr : frame.sun;",
                "FogUniforms& density = state.density;",
            ],
            bindings: [
                ...FOG,
                ...camera,
                ...gridMembers,
                ["data", matrix("params.data")],
                ["state.uploadedParams", matrix("params.uploaded")],
                ["state.radianceScale", scalar("params.radiance_scale")],
                ["projection", matrix("projection")],
                ["transferMode", scalar("transferMode")],
                [
                    "shadow",
                    bool("(frame.prepared_shadow.value != invalid_handle)"),
                ],
                ["sun", bool("(sun != nullptr)")],
                ["sun.intensity", scalar("sun->intensity")],
                ["sun.diffuse", lanes("frame.sun_diffuse")],
                [
                    "state.densityParamsData",
                    {
                        ...matrix("density.data"),
                        absentCpp: "density.data.empty()",
                    },
                ],
                ["state.densityParamsBuffer", known(true)],
                ["densityData", matrix("density.data")],
                ["state.uploadedDensityParams", matrix("density.uploaded")],
            ],
            aliases: {
                data: "state.paramsData",
                grid: "state.grid",
                aspect: "getEffectiveAspectRatio(camera, grid.targetWidth, grid.targetHeight)",
                projection: "getProjectionMatrix(camera, aspect)",
                sun: "fog._lighting?.phaseFree === false ? null : fog.sun",
                shadow: "fog._preparedInjection?.shadow",
                densityData: "state.densityParamsData",
            },
            expressions: {
                "sun?.shadowGenerator === shadow.generator":
                    "(sun != nullptr && sun->shadow_generator.value == frame.prepared_shadow.value)",
            },
            statements: {
                "packFogCameraWorld(data, camera)": [
                    "pack_fog_camera_world(frame, params.data);",
                ],
                "writeWorldLightDirection(data, 36, sun.worldMatrix, sun.direction)":
                    ["pack_fog_sun_direction(params.data, 36, *sun);"],
                "fog._farField?.write(data)": [
                    "if (frame.fog.far_field_enabled) write_fog_far_field(frame, params.data);",
                ],
                "fog._densitySource!.writeUniforms!(densityData)": [
                    "frame.write_density(density.data);",
                ],
                "fog._task.engine._device.queue.writeBuffer(state.densityParamsBuffer, 0, densityData)":
                    ["density.dirty = true;"],
                "state.uploadedDensityParams!.set(densityData)": [
                    "density.uploaded = density.data;",
                ],
            },
            returns: value,
        }),
        lowerClosure(context, {
            module: fogModule,
            owner: "fogReuseFrames",
            signature: "double fog_reuse_frames(const FogFrame& frame)",
            bindings: [
                ...FOG,
                ["state.temporal", bool("frame.fog.temporal_reprojection")],
                [
                    "state.temporal.state.phaseCount",
                    scalar("(frame.fog.ray_distance_sampling ? 7.0 : 8.0)"),
                ],
            ],
            returns: value,
        }),
    ].join("\n\n");
}

/** `fog_frame.hpp`, for a scene that reaches volumetric fog. */
export function fogFrameHeader(context: LoweringContext): string {
    return pinnedHeader(
        [
            "<bblite/js_data.hpp>",
            "<bblite/js_error.hpp>",
            "<bblite/runtime.hpp>",
            "<bblite/upstream/camera_math.hpp>",
            "<bblite/upstream/fog_volume.hpp>",
            "<bblite/upstream/light_matrix.hpp>",
            "<bblite/upstream/pinned_matrix.hpp>",
            "<bblite/upstream/pinned_world_transform.hpp>",
            "<bblite/upstream/renderer_plan.hpp>",
            "",
            "<algorithm>",
            "<array>",
            "<cmath>",
            "<cstdint>",
            "<limits>",
            "<memory>",
            "<numbers>",
            "<ranges>",
            "<span>",
            "<stdexcept>",
            "<string>",
            "<string_view>",
            "<vector>",
        ],
        `inline constexpr double fog_nan = std::numeric_limits<double>::quiet_NaN();

/** Floats no value compares equal to: nothing was uploaded. */
template <std::size_t Size> constexpr std::array<float, Size> fog_unset() {
    std::array<float, Size> lanes{};
    lanes.fill(std::numeric_limits<float>::quiet_NaN());
    return lanes;
}

template <class Lanes> void fog_fill(Lanes&& lanes, double value) {
    std::ranges::fill(lanes, static_cast<std::ranges::range_value_t<Lanes>>(value));
}

inline std::string_view fog_light_type(LightKind kind) {
    switch (kind) {
    case LightKind::directional: return "directional";
    case LightKind::hemispheric: return "hemispheric";
    case LightKind::point: return "point";
    case LightKind::spot: return "spot";
    case LightKind::rect_area: break;
    }
    return "rectArea";
}

inline std::string_view fog_falloff(bool physical) { return physical ? "physical" : "standard"; }
inline std::string_view fog_cluster_falloff(const VolumetricFogRecord& fog) {
    return fog.clustered_falloff_standard ? "standard" : "gltf";
}
inline std::array<double, 3> fog_lanes(const Color3d& color) { return {color.r, color.g, color.b}; }

/** An entry's \`radianceScale\` as it is this frame; the fog's own sun reads \`sunRadianceScale\`. */
inline double fog_light_scale(const VolumetricFogRecord& fog, const VolumetricFogLightEntry& entry) {
    if (entry.follows_sun) return fog.sun_radiance_scale;
    return entry.radiance_scale ? entry.radiance_scale() : 1.0;
}

/** One lane of the harmonics as the pin stores them: nine colours of four lanes. */
inline double fog_harmonic(const std::array<Color3, 9>& harmonics, double index) {
    const auto lane = static_cast<std::size_t>(index);
    const Color3& color = harmonics[lane / 4u];
    const std::array<float, 4> lanes{color.r, color.g, color.b, 0.0f};
    return lanes[lane % 4u];
}

/** A light's world direction, normalized, at \`offset\`. */
template <class Data> void pack_fog_sun_direction(Data& data, std::size_t offset, const LightRecord& light) {
    std::array<float, 3> direction{};
    write_world_light_direction(direction, 0u, light_world_matrix(light), light.direction);
    std::ranges::copy(direction, data.begin() + static_cast<std::ptrdiff_t>(offset));
}

/** What one frame's checks and blocks read. */
struct FogFrame {
    FogFrame(const Engine& frame_engine, const SceneState& frame_scene, const VolumetricFogRecord& frame_fog,
             const CameraRecord& frame_camera, double width, double height)
        : engine(frame_engine), scene(frame_scene), fog(frame_fog), camera(frame_camera), target_width(width),
          target_height(height), sun(frame_fog.sun ? handle_find(frame_engine.lights, *frame_fog.sun) : nullptr),
          albedo(fog_lanes(frame_fog.albedo)), ambient_radiance(fog_lanes(frame_fog.ambient_radiance)),
          sun_diffuse(sun ? fog_lanes(sun->diffuse_color) : std::array<double, 3>{}) {
        std::ranges::transform(camera_world_matrix(frame_camera), camera_world.begin(),
                               [](auto lane) { return static_cast<float>(lane); });
    }
    const Engine& engine;
    const SceneState& scene;
    const VolumetricFogRecord& fog;
    const CameraRecord& camera;
    double target_width, target_height;
    const LightRecord* sun;
    std::array<double, 3> albedo, ambient_radiance, sun_diffuse;
    std::array<float, 16> camera_world{};
    /** The volumes of the fog exist: \`tileSize\` and \`depthSlices\` then resize them. */
    bool sized = false;
    /** The injection is prepared, over the map \`prepared_shadow\`. */
    bool prepared = false;
    ShadowGeneratorHandle prepared_shadow{};
    /** The redraws of each shadow map, by generator, and the versions of the cookies. */
    std::span<const std::uint64_t> shadow_revisions{};
    double cookie_data = 0, cookie_structure = 0;
    /** This frame's volumes, packed: the density source of a fog that has some. */
    const std::vector<float>* volumes = nullptr;

    void write_density(std::vector<float>& data) const {
        if (volumes) data = *volumes;
        else if (fog.density_callbacks.write_uniforms)
            fog.density_callbacks.write_uniforms(data.data(), data.size());
    }
    [[nodiscard]] double aspect() const { return effective_aspect_ratio(camera, target_width, target_height); }
    /** The slices follow the distance along the ray. */
    [[nodiscard]] bool radial() const { return prepared && fog.ray_distance_sampling; }
    [[nodiscard]] double shadow_revision(ShadowGeneratorHandle generator) const {
        return generator.value < shadow_revisions.size() ? static_cast<double>(shadow_revisions[generator.value]) : 0.0;
    }
    [[nodiscard]] double shadow_revision(const VolumetricFogLightEntry& entry) const {
        return entry.shadows ? shadow_revision(entry.shadow) : 0.0;
    }
};

// ${context.provenance(lightsModule, lightsFactory)}
struct FogLightSet {
    std::vector<double> raw, previous_raw, shadow_versions, cookie_gain;
    /** The light's place in the scene's light block, which keys its cookies; none without cookies. */
    std::vector<double> cookie_indices;
    std::vector<float> data, uploaded;
    std::array<double, 10> medium{}, previous_medium{fog_nan, fog_nan, fog_nan, fog_nan, fog_nan,
                                                     fog_nan, fog_nan, fog_nan, fog_nan, fog_nan};
    std::array<double, 3> direct_bound{}, ambient_bound{}, integrated_ambient{};
    double cookie_bound_data = fog_nan, cookie_bound_structure = fog_nan;
    double cookie_data = fog_nan, cookie_structure = fog_nan;
    double camera_x = fog_nan, camera_y = fog_nan, camera_z = fog_nan;
    double forward_x = fog_nan, forward_y = fog_nan, forward_z = fog_nan;
    bool dirty = false;

    /** Sizes the lanes to the lights the fog was installed with. */
    void prepare(const VolumetricFogRecord& fog, bool cookies) {
        const std::size_t sources = fog.selected_lights.size();
        if (data.empty()) {
            raw.assign(sources * 16u, 0.0);
            previous_raw.assign(raw.size(), fog_nan);
            shadow_versions.assign(sources, fog_nan);
            data.assign(4u + (std::max)(std::size_t{16}, raw.size()), 0.0f);
            uploaded.assign(data.size(), std::numeric_limits<float>::quiet_NaN());
        }
        if (cookies != !cookie_gain.empty()) {
            cookie_gain.assign(cookies ? sources * 3u : 0u, 1.0);
            cookie_bound_data = cookie_bound_structure = fog_nan;
        }
    }
};

// ${context.provenance(clusteredModule, clusteredFactory)}
struct FogClusterSet {
    std::vector<double> snapshot;
    std::array<double, 3> bound{};
    std::array<float, 20> data{}, uploaded = fog_unset<20>();
    double version = fog_nan, multiplier = fog_nan;
    bool pending_change = true;
    bool dirty = false;
};

// ${context.provenance(shadowModule, shadowFactory)}
struct FogShadowControls {
    std::array<float, 8> data{}, uploaded = fog_unset<8>();
    double shadow_version = fog_nan;
    bool dirty = false;
};

/** A block of floats a callback writes, as it is and as it was last uploaded. */
struct FogUniforms {
    std::vector<float> data, uploaded;
    bool dirty = false;

    void resize(std::size_t count) {
        if (data.size() == count) return;
        data.assign(count, 0.0f);
        uploaded.assign(count, std::numeric_limits<float>::quiet_NaN());
    }
};

// ${context.provenance(selfShadowModule, selfShadowFactory)}
struct FogSelfShadow {
    std::array<float, 16> space{}, uploaded = fog_unset<16>();
    double strength = fog_nan;
    /** The space differs from the one uploaded; its mapping does; the map is marched again. */
    bool dirty = false, mapping_changed = false, marched = false;
};

// ${context.provenance(temporalModule, "createTemporalState")}
struct FogTemporal {
    std::array<float, 32> data{};
    std::array<float, 16> previous_view_projection{}, next_view_projection{};
    double read_index = 0, frame_index = 0;
    bool history_valid = false, previous_shadows_enabled = true;
    const CameraRecord* previous_camera = nullptr;
    ${TEMPORAL_FIELDS.map((field) => `double previous${snake(field)} = 0, next${snake(field)} = 0;`).join("\n    ")}
};

// ${context.provenance(fogModule, "createFogGpuState")}
struct FogParams {
    std::array<float, 68> data{}, uploaded = fog_unset<68>();
    double radiance_scale = 1;
};

/** What a fog holds between frames, beside its volumes. */
struct FogFrameState {
    /** Sizes the blocks to what the fog has installed. */
    void prepare(const VolumetricFogRecord& fog, bool cookies) {
        density.resize(fog.volumes_enabled ? std::size_t{fog.volume_uniform_vectors} * 4u : fog.density_uniform_float_count);
        color_field.resize(fog.color_field_uniform_float_count);
        emission_field.resize(fog.emission_field_uniform_float_count);
        environment.resize(fog.environment_ambient_enabled ? 36u : 0u);
        if (fog.lighting_installed) lights.prepare(fog, cookies);
        for (bool* const dirty : {&lights.dirty, &clusters.dirty, &shadow_controls.dirty, &density.dirty, &color_field.dirty,
                                  &emission_field.dirty, &environment.dirty, &self_shadow.dirty, &self_shadow.mapping_changed,
                                  &self_shadow.marched})
            *dirty = false;
    }

    double radiance_scale = 1;
    bool temporal_reset = true;
    FogLightSet lights;
    FogClusterSet clusters;
    FogShadowControls shadow_controls;
    FogUniforms density, color_field, emission_field, environment;
    FogSelfShadow self_shadow;
};

/** \`packMat4IntoF32\` of a whole matrix: its set, which rounds to f32. */
template <class Data, class Matrix> void pack_fog_mat4(Data& data, const Matrix& matrix) {
    std::ranges::transform(matrix, data.begin(), [](auto lane) { return static_cast<float>(lane); });
}

/** The checks of the installed lighting, its lights then its medium terms. */
inline void validate_fog_lighting(const FogFrame& frame, FogFrameState& state);
inline void validate_fog_light_range(const FogFrame& frame, FogFrameState& state, double range);
inline void validate_fog_self_shadow(const FogFrame& frame);

${stateChecks(context)}

${gridChecks(context)}

${mediumTerms(context)}

${clusteredLights(context)}

${lightSet(context)}

${shadowControls(context)}

// ${context.provenance(mediumModule, mediumFactory, "validate")}
inline void validate_fog_lighting(const FogFrame& frame, FogFrameState& state) {
    if (frame.fog.shadow_controls_enabled) validate_fog_shadow_lights(frame, state);
    else validate_fog_lights(frame, state);
    for (const VolumetricFogMediumTermKind term : frame.fog.medium_term_order) {
        if (term == VolumetricFogMediumTermKind::environment_ambient) validate_fog_environment(frame);
        else if (const FogSourceCallbacks& field = term == VolumetricFogMediumTermKind::color_field
                                                       ? frame.fog.color_field_callbacks
                                                       : frame.fog.emission_field_callbacks;
                 field.validate)
            field.validate();
    }
}

/** Writes the blocks of the medium terms, or of the emission alone, and answers whether one changed. */
inline bool write_fog_medium_terms(const FogFrame& frame, FogFrameState& state, bool emission_only) {
    const auto field = [](FogUniforms& block, const char* label, const FogSourceCallbacks& source) {
        return write_fog_medium(block, label, [&](std::vector<float>& data) {
            if (source.write_uniforms) source.write_uniforms(data.data(), data.size());
        });
    };
    bool changed = false;
    for (const VolumetricFogMediumTermKind term : frame.fog.medium_term_order) {
        bool written = false;
        if (term == VolumetricFogMediumTermKind::emission_field)
            written = field(state.emission_field, "emission field", frame.fog.emission_field_callbacks);
        else if (emission_only) continue;
        else if (term == VolumetricFogMediumTermKind::color_field)
            written = field(state.color_field, "colour field", frame.fog.color_field_callbacks);
        else
            written = write_fog_medium(state.environment, "environment ambient",
                                       [&](std::vector<float>& data) { write_fog_environment(frame, data); });
        changed = written || changed;
    }
    return changed;
}

// ${context.provenance(mediumModule, mediumFactory, "beginFrame")}
inline bool begin_fog_lighting(const FogFrame& frame, FogFrameState& state) {
    const bool changed = frame.fog.shadow_controls_enabled ? begin_fog_shadow_controls(frame, state)
                                                           : begin_fog_lights(frame, state);
    return write_fog_medium_terms(frame, state, false) || changed;
}

${selfShadow(context)}

${parameters(context)}

${temporalHistory(context)}
`,
    );
}
