/**
 * The pure-2D node-particle registrars, lowered whole from the pin:
 * `registerNodeParticleSet2D` with the bridge it builds per system, and
 * `registerNodeParticleSet2DWithBlendModes` with its second render pass.
 * Baked, continued and live systems are one view, whose simulation is
 * optional: a system without one has nothing to start or animate.
 */
import { recordAt } from "../compiler/record-access.js";
import { doubleLiteral } from "../cpp-literals.js";
import type { LoweringContext } from "./context.js";
import { sprite2DLayerDefaults } from "./pinned-factory-defaults.js";
import {
    type CallAdapter,
    type MemberSpec,
    PinnedRecordModel,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    arrayOf,
    descriptor,
    field,
    optionalOf,
    reads,
    recordOf,
    recordScalars,
    type RecordShape,
} from "./record-shapes.js";

const BRIDGE_MODULE = "src/particle/particle-sprite-2d.ts";
const BLEND_MODULE = "src/particle/particle-sprite-2d-blend-modes.ts";
const SYSTEM_MODULE = "src/particle/particle-system.ts";
const LAYER_MODULE = "src/sprite/sprite-2d.ts";
const RENDERER_MODULE = "src/sprite/sprite-renderer.ts";

const { boolean, number } = recordScalars;
const native = (cpp: string): RecordShape => ({ kind: "native", cpp });

/** A number the native record keeps as a float. */
const single = (path: string): MemberSpec => ({
    shape: number,
    access: (owner) => `static_cast<double>(${owner}.${path})`,
    assign: (owner, value) => `${owner}.${path} = static_cast<float>(${value})`,
});
/** Two adjacent lanes of a native vector, indexed as the pin's pair. */
const lanes = (path: string, element: "f32array" | "f64array"): MemberSpec =>
    reads(
        { kind: "typed", element },
        (owner) => `std::span(&${owner}.${path}.x, 2u)`,
    );

const VIEWS: readonly RecordSpec[] = [
    descriptor("ParticleSystem", "ParticleSystemView", [
        [
            "texture",
            reads(
                optionalOf(recordOf("Texture2D")),
                (owner) => `${owner}.texture()`,
            ),
        ],
        [
            "_spriteSheet",
            reads(
                optionalOf(recordOf("ParticleSpriteHandle")),
                (owner) => `${owner}.sheet()`,
            ),
        ],
        [
            "blendMode",
            reads(
                number,
                (owner) => `static_cast<double>(${owner}.baked->blend_mode)`,
            ),
        ],
        ["buffer", reads(recordOf("ParticleBuffer"), (owner) => owner)],
    ]),
    descriptor("ParticleBuffer", "ParticleSystemView", [
        ["capacity", reads(number, (owner) => `${owner}.baked->capacity`)],
    ]),
    descriptor("Texture2D", "ParticleTextureView", [
        ["width", field(number)],
        ["height", field(number)],
    ]),
    descriptor("ParticleSpriteHandle", "ParticleSheetView", [
        ["cellWidth", field(number)],
        ["cellHeight", field(number)],
    ]),
    descriptor("NodeParticleSet", "NodeParticleSetView", [
        ["systems", field(arrayOf(recordOf("ParticleSystem")))],
    ]),
    descriptor("SpriteRenderer", "SpriteRendererView", []),
    {
        ...descriptor("SpriteBlendDescriptor", "SpriteBlendDescriptor", [
            [
                "_particlePasses",
                reads(
                    number,
                    (owner) => `static_cast<double>(${owner}.particle_passes)`,
                ),
            ],
        ]),
        pinned: ["SpriteBlendDescriptor", "BillboardBlendDescriptor"],
    },
    descriptor("Sprite2DLayer", "BridgeLayerView", [
        [
            "atlas",
            reads(native("BridgeAtlasView"), (owner) => `${owner}.atlas()`),
        ],
        ["opacity", single("record().opacity")],
        [
            "visible",
            {
                shape: boolean,
                access: (owner) => `${owner}.record().visible`,
                assign: (owner, value) =>
                    `${owner}.record().visible = ${value}`,
            },
        ],
        ["order", single("record().order")],
        [
            "view",
            reads(
                recordOf("Sprite2DView"),
                (owner) => `BridgeLayerViewport{${owner}}`,
            ),
        ],
        ["pivot", lanes("record().pivot", "f64array")],
        [
            "_handleHooks",
            reads(
                boolean,
                (owner) => `(${owner}.record().handle_hooks != nullptr)`,
            ),
        ],
    ]),
    descriptor("Sprite2DView", "BridgeLayerViewport", [
        ["positionPx", lanes("layer.record().view.position_px", "f32array")],
        ["zoom", single("layer.record().view.zoom")],
        ["rotation", single("layer.record().view.rotation")],
    ]),
];

/** `Partial<Sprite2DView>`: the view of the layer it is read from. */
const VIEW: readonly [string, MemberSpec] = [
    "view",
    field(optionalOf(recordOf("Sprite2DView"))),
];

const OPTIONS: readonly RecordSpec[] = [
    {
        pinned: ["GridAtlasOptions"],
        cpp: "BridgeAtlasOptions",
        reference: false,
    },
    {
        pinned: ["Sprite2DLayerOptions"],
        cpp: "BridgeLayerOptions",
        reference: false,
        members: new Map([
            ["blendMode", field(recordOf("SpriteBlendDescriptor"))],
            VIEW,
        ]),
        omit: new Map([
            ["customShader", "attachMultiplyShader sets it on the layer."],
            ["layerZ", "No bridge names it."],
        ]),
    },
    {
        pinned: ["BridgeLayerPresentation"],
        typeOf: `${BRIDGE_MODULE}#ParticleSprite2DBridgeOptions.layer`,
        cpp: "BridgeLayerPresentation",
        reference: false,
        members: new Map([VIEW]),
    },
    {
        pinned: [
            "RegisterNodeParticleSet2DOptions",
            "ParticleSprite2DBridgeOptions",
        ],
        cpp: "BridgeRegistrationOptions",
        reference: false,
    },
];

const UNDISPOSED = new Map([
    [
        "_dispose",
        "The renderer ends its hooks with itself, and no scene disposes a binding.",
    ],
]);

const BRIDGE: RecordSpec = {
    pinned: ["ParticleSprite2DBridge"],
    cpp: "ParticleSprite2DBridge",
    reference: true,
};
const PLAIN_RECORDS: readonly RecordSpec[] = [
    {
        pinned: ["NodeParticleSet2DBinding"],
        cpp: "NodeParticleSet2DBinding",
        reference: true,
        omit: UNDISPOSED,
    },
];
const EXACT_RECORDS: readonly RecordSpec[] = [
    {
        pinned: ["ParticleSprite2DBlendModesBridge"],
        cpp: "ParticleSprite2DBlendModesBridge",
        reference: true,
    },
    {
        pinned: ["NodeParticleSet2DBlendModesBinding"],
        cpp: "NodeParticleSet2DBlendModesBinding",
        reference: true,
        omit: UNDISPOSED,
    },
];

const call = (
    key: string,
    name: string,
    arity: number,
): readonly [string, CallAdapter] => [
    key,
    {
        cpp: (argument) =>
            `${name}(${Array.from({ length: arity }, (_, index) => argument(index)).join(", ")})`,
    },
];

/** A blend table of the caller's, by the pin's mode number. */
const blend = (key: string, name: string): readonly [string, CallAdapter] => [
    key,
    {
        cpp: (argument) =>
            `upstream::${name}(static_cast<int>(${argument(0)}))`,
    },
];

const ADAPTERS: ReadonlyMap<string, CallAdapter> = new Map([
    call(
        "src/sprite/shared/sprite-atlas.ts#createGridSpriteAtlas",
        "bridge_atlas",
        2,
    ),
    call(`${LAYER_MODULE}#createSprite2DLayer`, "bridge_layer", 2),
    blend(`${BRIDGE_MODULE}#blendForMode`, "sprite_2d_blend_for_mode"),
    call(`${BRIDGE_MODULE}#syncParticleSprite2DBridge`, "sync_bridge", 1),
    blend(
        "src/particle/particle-blend.ts#createParticleBlend",
        "create_particle_blend",
    ),
    call(`${BLEND_MODULE}#setLayerBlendMode`, "set_bridge_layer_blend", 2),
    call(`${BLEND_MODULE}#attachMultiplyShader`, "attach_multiply_shader", 1),
    call(`${SYSTEM_MODULE}#startParticleSystem`, "start_bridge_system", 1),
    call(`${SYSTEM_MODULE}#animateParticleSystem`, "animate_bridge_system", 2),
    call(`${RENDERER_MODULE}#addSpriteRendererLayer`, "attach_bridge_layer", 2),
    call(
        `${RENDERER_MODULE}#removeSpriteRendererLayer`,
        "detach_bridge_layer",
        2,
    ),
    [
        "renderer._beforeUpdate.push",
        {
            cpp: (argument, _, local) =>
                `push_bridge_hook(${local("renderer")}, ${local("bridges")}, ${argument(0)})`,
        },
    ],
    // The renderer drops its hooks when it is disposed.
    ["renderer._disposeCallbacks.push", { cpp: () => null }],
    [`${BRIDGE_MODULE}#disposeNodeParticleSet2DBinding`, { cpp: () => null }],
    [
        `${BLEND_MODULE}#disposeNodeParticleSet2DBlendModesBinding`,
        { cpp: () => null },
    ],
]);

/** The registrars the scene's bindings reach, over the native views. */
function lowerRegistrars(
    context: LoweringContext,
    options: { readonly plain: boolean; readonly exact: boolean },
): { includes: readonly string[]; structs: string; functions: string } {
    const records = [
        BRIDGE,
        ...(options.plain ? PLAIN_RECORDS : []),
        ...(options.exact ? EXACT_RECORDS : []),
    ];
    const model = new PinnedRecordModel(
        context,
        context.store.program.modules([BRIDGE_MODULE, BLEND_MODULE]),
        {
            records: [...VIEWS, ...OPTIONS, ...records],
            values: new Map([["SpriteAtlas", native("BridgeAtlasView")]]),
            adapters: ADAPTERS,
        },
    );
    const { declarations, definitions } = model.lower([
        ...(options.plain
            ? [
                  model.functionDeclaration(
                      BRIDGE_MODULE,
                      "registerNodeParticleSet2D",
                  ),
              ]
            : []),
        ...(options.exact
            ? [
                  model.functionDeclaration(
                      BLEND_MODULE,
                      "registerNodeParticleSet2DWithBlendModes",
                  ),
              ]
            : []),
    ]);
    const structs = model.structs([
        ...[...OPTIONS, ...records].map((spec) => spec.pinned[0]!),
        ...model.literalRecords(),
    ]);
    return {
        includes: ["bblite/pinned_records.hpp", ...model.includes],
        structs,
        functions: `${declarations}\n${definitions}`,
    };
}

/** One pure-2D registration of the scene, with the systems it walks. */
export interface ParticleSprite2DBinding {
    readonly systems: ReadonlyArray<{
        readonly set: number;
        readonly system: number;
        /** The `ParticleOps` of a live system. */
        readonly simulation?: string;
    }>;
    readonly exact: boolean;
    /** Reads the frozen system's retained sheet and continuation. */
    readonly retained: boolean;
    readonly autoStart: boolean;
    readonly pixelsPerUnit: number;
    readonly originPx: readonly [number, number];
    readonly invertY: boolean;
    readonly opacity?: number;
    readonly visible?: boolean;
    readonly order?: number;
}

/**
 * What a simulated system runs, over the state its own namespace holds:
 * its operations, and the columns the sync reads.
 */
export const particleOpsDeclaration = `struct ParticleOps {
    double (*alive)();
    void (*animate)(double ratio);
    void (*start)();
    ParticleRenderColumns (*render_columns)();
};`;

const optionalCpp = (value: number | boolean | undefined): string =>
    value === undefined
        ? "std::nullopt"
        : typeof value === "boolean"
          ? String(value)
          : doubleLiteral(value);

/**
 * `register_node_particle_set_2d` and the accessors of the bridges it
 * keeps, as the end of the generated particle source: the caller's
 * `bbl::upstream` holds `baked`, `particle_atlas`, the blend tables and
 * the column sync this reads.
 */
export function particleSprite2DRegistration(
    context: LoweringContext,
    bindings: readonly ParticleSprite2DBinding[],
): { includes: readonly string[]; header: string; source: string } {
    const exact = bindings.some((binding) => binding.exact);
    const plain = bindings.some((binding) => !binding.exact);
    const retained = bindings.some((binding) => binding.retained);
    const live = bindings.some((binding) =>
        binding.systems.some((entry) => entry.simulation !== undefined),
    );
    const { includes, structs, functions } = lowerRegistrars(context, {
        plain,
        exact,
    });
    const defaults = sprite2DLayerDefaults();
    const register = (name: string): string =>
        live
            ? `keep_live_bridges(request, bbl::${name}(target, set, options)->bridges)`
            : `static_cast<void>(bbl::${name}(target, set, options))`;
    const [plainCall, exactCall] = [
        "register_node_particle_set2_d",
        "register_node_particle_set2_d_with_blend_modes",
    ].map(register);
    return {
        includes,
        header: `
/**
 * registerNodeParticleSet2D, or its exact-blend form, over the systems
 * binding \`request\` walks.
 */
void register_node_particle_set_2d(
    Engine& engine,
    SpriteRendererHandle renderer,
    int request, std::optional<std::array<double, 2>> origin = {});
${
    live
        ? `
/**
 * \`bridge.originPx[axis] = value\` on a live pure-2D binding's bridge: the
 * mapping the per-frame sync reads, moved by scene code.
 */
void set_node_particle_2d_origin(int request, int bridge, int axis, double value);

/** \`bridge.system.buffer.alive\` on a live pure-2D binding's bridge. */
double node_particle_2d_alive(int request, int bridge);
`
        : ""
}`,
        source: `
namespace bbl {
namespace {

/** The graph's texture, which its packaged asset or its pixels stand for. */
struct ParticleTextureView {
    Engine* engine = nullptr;
    const upstream::BakedSystem* baked = nullptr;
    double width = 0;
    double height = 0;
};

struct ParticleSheetView {
    double cell_width = 0;
    double cell_height = 0;
};

/** The pin's particle system: its baked facts, and what simulates it, if anything does. */
struct ParticleSystemView {
    Engine* engine = nullptr;
    const upstream::BakedSystem* baked = nullptr;
    const upstream::ParticleOps* simulation = nullptr;
${retained ? "    const upstream::FrozenSystem* retained = nullptr;\n" : ""}\
    [[nodiscard]] js::Nullable<ParticleTextureView> texture() const {
        return ParticleTextureView{engine, baked, baked->texture_width, baked->texture_height};
    }
    [[nodiscard]] js::Nullable<ParticleSheetView> sheet() const {
${
    retained
        ? `        if (retained && retained->has_sheet)
            return ParticleSheetView{retained->cell_width, retained->cell_height};
`
        : ""
}\
        return ParticleSheetView{baked->cell_width_px, baked->cell_height_px};
    }
};

struct NodeParticleSetView {
    js::Array<ParticleSystemView> systems;
};

struct SpriteRendererView {
    Engine* engine = nullptr;
    SpriteRendererHandle renderer{};
};

struct BridgeAtlasView {
    Engine* engine = nullptr;
    SpriteAtlasHandle atlas{};
};

/** The pin's \`Sprite2DLayer\`, over its native record. */
struct BridgeLayerView {
    Engine* engine = nullptr;
    Sprite2DLayerHandle layer{};
    [[nodiscard]] Sprite2DLayerRecord& record() const { return ${recordAt("engine->sprite_layers", "layer")}; }
    [[nodiscard]] BridgeAtlasView atlas() const { return {engine, record().atlas}; }
};

/** A layer's \`view\`. */
struct BridgeLayerViewport {
    BridgeLayerView layer;
};

${structs}

BridgeAtlasView bridge_atlas(const ParticleTextureView& texture, const BridgeAtlasOptions& options) {
    return {texture.engine, upstream::particle_atlas(*texture.engine, *texture.baked, options.cell_width_px, options.cell_height_px)};
}

BridgeLayerView bridge_layer(const BridgeAtlasView& atlas, const BridgeLayerOptions& options) {
    if (js::present(options.depth) != "none")
        throw std::runtime_error("A particle bridge layer hosts no depth.");
    const js::Tuple<2> pivot = js::present(options.pivot);
    const BridgeLayerView layer{atlas.engine, create_sprite_2d_layer(*atlas.engine, atlas.atlas, Sprite2DLayerOptions{
        .capacity = js::present(options.capacity),
        .blend_mode = options.blend_mode,
        .opacity = static_cast<float>(options.opacity.value_or(${doubleLiteral(defaults.opacity)})),
        .visible = options.visible.value_or(${String(defaults.visible)}),
        .order = static_cast<float>(options.order.value_or(${doubleLiteral(defaults.order)})),
        .depth_mode = Sprite2DDepthMode::none,
        .layer_z = ${doubleLiteral(defaults.layerZ)},
        .pivot = Vec2d{pivot[0], pivot[1]},
        .custom_shader = 0u,
        .custom_textures = {},
        .custom_texture_names = {},
    })};
    if (options.view) layer.record().view = js::present(options.view).layer.record().view;
    return layer;
}
${
    exact
        ? `
void set_bridge_layer_blend(const BridgeLayerView& layer, const SpriteBlendDescriptor& blend) {
    layer.record().blend = blend;
}

/** The generated Multiply fragment is the layer's only custom program. */
void attach_multiply_shader(const BridgeLayerView& layer) { layer.record().custom_shader = 1u; }
`
        : ""
}
void start_bridge_system(const ParticleSystemView& system) {
    if (system.simulation) system.simulation->start();
}

void animate_bridge_system(const ParticleSystemView& system, double ratio) {
    if (system.simulation) system.simulation->animate(ratio);
}

/** syncParticleSprite2DBridge over the simulated columns, or the baked ones. */
void sync_bridge(const std::shared_ptr<ParticleSprite2DBridge>& bridge) {
    const ParticleSystemView& system = bridge->system;
    const upstream::BakedSystem& baked = *system.baked;
    Sprite2DLayerRecord& layer = bridge->layer.record();
    const SpriteAtlasRecord& atlas = ${recordAt("bridge->layer.engine->sprite_atlases", "layer.atlas")};
    const auto sync = [&](const auto& cells, bool has_cells) {
        upstream::sync_particle_sprite_2d_bridge(layer, atlas, bridge->pixels_per_unit,
            {bridge->origin_px[0], bridge->origin_px[1]}, bridge->invert_y,
            system.simulation ? system.simulation->alive() : static_cast<double>(baked.particle_count),
            system.simulation ? system.simulation->render_columns() : baked.render_columns,
            cells, has_cells);
    };
${
    retained
        ? `    if (system.retained && system.retained->has_sheet) {
        sync(system.retained->cells, true);
        return;
    }
`
        : ""
}\
    sync(baked.cells, !system.simulation && baked.has_cells);
}

void attach_bridge_layer(const SpriteRendererView& target, const BridgeLayerView& layer) {
    add_sprite_renderer_layer(*target.engine, target.renderer, layer.layer);
}

void detach_bridge_layer(const SpriteRendererView& target, const BridgeLayerView& layer) {
    static_cast<void>(remove_sprite_renderer_layer(*target.engine, target.renderer, layer.layer));
}

/** The renderer's hook, which has no work over systems nothing can move. */
template <class Bridges>
void push_bridge_hook(const SpriteRendererView& target, const Bridges& bridges, const js::Callback<void(double)>& hook) {
    for (const auto& bridge : bridges) {
        if (!bridge->system.simulation${retained ? " && !bridge->system.retained" : ""}) continue;
        sprite_renderer_before_update(*target.engine, target.renderer, hook);
        return;
    }
}

${functions}
} // namespace
} // namespace bbl

namespace bbl::upstream {
namespace {

struct Sprite2DSystem {
    int set_index;
    int system_index;
    const ParticleOps* simulation;
};

/** One pure-2D registration's options, and the systems it walks. */
struct Sprite2DBinding {
    std::span<const Sprite2DSystem> systems;
    bool exact;
    bool retained;
    bool auto_start;
    double pixels_per_unit;
    std::array<double, 2> origin;
    bool invert_y;
    js::Nullable<double> opacity;
    js::Nullable<bool> visible;
    js::Nullable<double> order;
};

${bindings
    .map((binding, request) =>
        cppArray(
            `sprite_2d_systems_${request}`,
            binding.systems.map(
                (entry) =>
                    `    {${entry.set}, ${entry.system}, ${entry.simulation ? `&${entry.simulation}` : "nullptr"}},`,
            ),
        ),
    )
    .join("\n")}

const Sprite2DBinding sprite_2d_bindings[] = {
${bindings
    .map(
        (binding, request) =>
            `    {${binding.systems.length > 0 ? `sprite_2d_systems_${request}` : "{}"}, ${binding.exact}, ${binding.retained}, ${binding.autoStart}, ` +
            `${doubleLiteral(binding.pixelsPerUnit)}, {${binding.originPx.map(doubleLiteral).join(", ")}}, ${binding.invertY}, ` +
            `${[binding.opacity, binding.visible, binding.order].map(optionalCpp).join(", ")}},`,
    )
    .join("\n")}
};
${
    live
        ? `
/** What scene code reaches on a live binding's bridges: their shared origin pair and their system. */
struct LiveBridge {
    js::Tuple<2> origin;
    ParticleSystemView system;
};

std::vector<LiveBridge>& live_bridges(int request) {
    static std::array<std::vector<LiveBridge>, ${bindings.length}> bridges;
    return bridges[static_cast<std::size_t>(request)];
}

template <class Bridges>
void keep_live_bridges(int request, const Bridges& bridges) {
    std::vector<LiveBridge>& kept = live_bridges(request);
    kept.clear();
    for (const auto& bridge : bridges) kept.push_back({bridge->origin_px, bridge->system});
}

LiveBridge& live_bridge(int request, int bridge) {
    std::vector<LiveBridge>& kept = live_bridges(request);
    if (static_cast<std::size_t>(bridge) >= kept.size())
        throw std::runtime_error("No live pure-2D bridge for this binding.");
    return kept[static_cast<std::size_t>(bridge)];
}
`
        : ""
}
} // namespace

void register_node_particle_set_2d(
    Engine& engine,
    SpriteRendererHandle renderer,
    int request, std::optional<std::array<double, 2>> origin) {
    const Sprite2DBinding& binding = sprite_2d_bindings[request];
    NodeParticleSetView set;
    for (const Sprite2DSystem& entry : binding.systems) {
        ParticleSystemView system{.engine = &engine, .baked = &baked(entry.set_index, entry.system_index), .simulation = entry.simulation};
${
    retained
        ? `        if (binding.retained) {
            system.retained = frozen_system(entry.set_index, entry.system_index);
            if (system.retained->runtime) system.simulation = &system.retained->runtime->simulation;
        }
`
        : ""
}\
        set.systems.push_back(system);
    }
    const std::array<double, 2>& mapped = origin ? *origin : binding.origin;
    BridgeRegistrationOptions options;
    options.auto_start = binding.auto_start;
    options.pixels_per_unit = binding.pixels_per_unit;
    options.origin_px = js::Tuple<2>{mapped[0], mapped[1]};
    options.invert_y = binding.invert_y;
    BridgeLayerPresentation presentation;
    presentation.opacity = binding.opacity;
    presentation.visible = binding.visible;
    presentation.order = binding.order;
    options.layer = presentation;
    const SpriteRendererView target{&engine, renderer};
${
    plain && exact
        ? `    if (binding.exact) ${exactCall};
    else ${plainCall};`
        : `    ${exact ? exactCall : plainCall};`
}
}
${
    live
        ? `
void set_node_particle_2d_origin(int request, int bridge, int axis, double value) {
    live_bridge(request, bridge).origin[static_cast<std::size_t>(axis)] = value;
}

double node_particle_2d_alive(int request, int bridge) {
    return live_bridge(request, bridge).system.simulation->alive();
}
`
        : ""
}} // namespace bbl::upstream
`,
    };
}

const cppArray = (symbol: string, rows: readonly string[]): string =>
    rows.length === 0
        ? ""
        : `const Sprite2DSystem ${symbol}[] = {\n${rows.join("\n")}\n};`;
