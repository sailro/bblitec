/**
 * Canonical declarative property tables for dynamic engine and DOM handle
 * reads/writes/has/keys in the C++ IR runtime (`ir_engine_reads_impl.inl`).
 *
 * DOM reflected attribute mappings are derived directly from
 * `UI_REFLECTED_ATTRIBUTES` (`src/compiler/ui-operations.ts`), and every
 * handle kind's `get`, `has`, `set`, and `keys` dispatchers are generated from
 * a single property list so they cannot drift.
 */
import { stringLiteral } from "../cpp-literals.js";
import {
    CLUSTERED_CONTAINER_FIELDS,
    CLUSTERED_LIGHT_FIELDS,
    CLUSTERED_LIGHT_LISTS,
    lightProperties,
    lightSetter,
    materialRecordField,
    materialSourceStoreCpp,
    type MaterialRecordField,
} from "./assignments.js";
import { recordFieldRow } from "./properties.js";
import { lightKindFacts, lightKinds, type LightKind } from "./types.js";
import {
    UI_CHILD_COLLECTIONS,
    UI_LAYOUT_EXTENTS,
    UI_REFLECTED_ATTRIBUTES,
    UI_TREE_READS,
    uiInputModeCpp,
    uiLayoutExtentCpp,
    uiTreeReadCpp,
} from "./ui-operations.js";

/** The generated C++20 detail header carrying dynamic property dispatchers. */
export const ENGINE_PROPERTY_DISPATCH_PATH =
    "native/include/bblite/detail/ir_engine_property_dispatch.inl";

interface DynamicPropertyEntry {
    readonly keys: readonly string[];
    /** C++ expression returning `Value` (or `std::optional<Value>`) for reads. */
    readonly get?: string;
    /** C++ statement block for reads when multi-statement (must return). */
    readonly getBody?: readonly string[];
    /** C++ statements for writes (ending with `return true;`). */
    readonly set?: readonly string[];
    /** Whether `has` is true unconditionally, omitted, or gated by a C++ predicate. */
    readonly has?: "always" | "never" | { readonly when: string };
    /** Whether `keys` includes this property unconditionally or when a C++ predicate holds. */
    readonly inKeys?: "always" | { readonly when: string };
    /** Optional `#if ...` preprocessor guard around this property. */
    readonly guard?: string;
}

/** The body reading a method of an element, which keeps the element it was read from: `body` answers a call. */
function elementMethod(
    body: readonly string[],
    parameters = "Args args",
): readonly string[] {
    return [
        `return ui_element_method(ui_engine, ui, [](Engine& owner, const UiElementRef& self, ${parameters}) -> Value {`,
        ...body.map((line) => `    ${line}`),
        "});",
    ];
}

function reflectedAttr(property: string): string {
    return UI_REFLECTED_ATTRIBUTES.get(property)?.attribute ?? property;
}

/** DOM boolean content attributes reflected as boolean IDL properties. */
const UI_BOOLEAN_ATTRIBUTES: readonly (readonly [
    property: string,
    attribute: string,
])[] = [
    ["disabled", "disabled"],
    ["hidden", "hidden"],
    ["readOnly", "readonly"],
];

/** DOM string attributes reflected directly via `ui_get_attribute` / `ui_set_attribute`. */
const UI_STRING_REFLECTED_KEYS: readonly string[] = [
    "id",
    "className",
    "title",
    "placeholder",
    "src",
    "href",
    "alt",
    "name",
];

/** The C++ test of a record being of `family`, whose members alone it has. */
function materialFamilyCpp(family: MaterialRecordField["family"]): string {
    if (family === "any") return "true";
    return (family === "standard-or-pbr" ? ["standard", "pbr"] : [family])
        .map((name) => `material_family_name(rec) == ${stringLiteral(name)}`)
        .join(" || ");
}

/**
 * A family's member: another family's material has no such property, so it
 * reads `undefined` and its write refuses.
 */
function familyProperty(
    family: MaterialRecordField["family"],
    entry: DynamicPropertyEntry & { readonly get: string },
): DynamicPropertyEntry {
    return family === "any"
        ? entry
        : memberWhen(materialFamilyCpp(family), entry);
}

/**
 * A member only the records `held` (a C++ test) have: another reads
 * `undefined`. Its write refuses on the ones `stored` leaves out.
 */
function memberWhen(
    held: string,
    entry: DynamicPropertyEntry & { readonly get: string },
    stored = held,
): DynamicPropertyEntry {
    const gate = (
        when: DynamicPropertyEntry["has"] | DynamicPropertyEntry["inKeys"],
    ): { readonly when: string } => ({
        when: typeof when === "object" ? `(${held}) && ${when.when}` : held,
    });
    return {
        ...entry,
        get: `(${held}) ? ${entry.get} : Value()`,
        ...(entry.set
            ? { set: [`if (!(${stored}))`, "    return false;", ...entry.set] }
            : {}),
        has: gate(entry.has),
        inKeys: gate(entry.inKeys),
    };
}

/** The record fields a typed store writes (`materialRecordField`) that a value held dynamically reaches too. */
const MATERIAL_RECORD_PROPERTIES: readonly string[] = [
    "name",
    "alpha",
    "environmentIntensity",
];

/** Each of `MATERIAL_RECORD_PROPERTIES`, of the family and in the field its typed store writes. */
function materialRecordFieldProperties(): DynamicPropertyEntry[] {
    return MATERIAL_RECORD_PROPERTIES.map((name) => {
        const found = materialRecordField(name);
        if (
            !found ||
            typeof found.field !== "string" ||
            (found.value !== "number" && found.value !== "string")
        )
            throw new Error(
                `The material property ${name} has no number or string record field.`,
            );
        const field = `rec.${found.field}`;
        if (found.value === "string")
            return familyProperty(found.family, {
                keys: [name],
                get: `Value(${field})`,
                set: [`${field} = to_string(value);`],
                has: "always",
                inKeys: "always",
            });
        if (found.source) {
            const source = `rec.${found.source}`;
            const present = { when: `${source}.has_value()` };
            return familyProperty(found.family, {
                keys: [name],
                get: `${source} ? Value(*${source}) : Value()`,
                set: [
                    materialSourceStoreCpp(
                        "rec",
                        found.field,
                        found.source,
                        "unbox<double>(value)",
                    ),
                    "++rec.ubo_version;",
                ],
                has: present,
                inKeys: present,
            });
        }
        return familyProperty(found.family, {
            keys: [name],
            get: `Value(${field})`,
            set: [
                `${field} = static_cast<float>(to_number(value));`,
                "++rec.ubo_version;",
            ],
            has: "always",
            inKeys: "always",
        });
    });
}

const ALPHA_CUTOFF_HELD = `${materialFamilyCpp("standard")} || rec.undrawn_alpha_cutoff.has_value()`;

const MATERIAL_PROPERTIES: readonly DynamicPropertyEntry[] = [
    ...materialRecordFieldProperties(),
    familyProperty("pbr", {
        keys: ["baseColorFactor"],
        get: "material_base_color_factor_value(rec)",
        set: [
            "if (is_nullish(value))",
            "    return false;",
            "const auto lanes = tuple_numbers(value, 4);",
            "rec.base_color_factor =",
            "    Color4{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "           static_cast<float>(lanes[2]), static_cast<float>(lanes[3])};",
            "rec.source_base_color_factor = std::make_shared<bbl::js::NumberStorage>(",
            "    std::initializer_list<double>{lanes[0], lanes[1], lanes[2], lanes[3]});",
            "rec.base_color_factor_written = true;",
            "++rec.ubo_version;",
        ],
        has: "always",
        inKeys: "always",
    }),
    familyProperty("pbr", {
        keys: ["alphaBlend"],
        get: "Value(rec.alpha_mode == MaterialAlphaMode::blend)",
        set: ["set_pbr_alpha_blend(engine, handle, truthy(value));"],
        has: "always",
        inKeys: "always",
    }),
    familyProperty("pbr", {
        keys: ["doubleSided"],
        get: "rec.source_double_sided ? Value(*rec.source_double_sided) : Value()",
        set: [
            "rec.double_sided = truthy(value);",
            "rec.source_double_sided = rec.double_sided;",
        ],
        has: { when: "rec.source_double_sided.has_value()" },
        inKeys: { when: "rec.source_double_sided.has_value()" },
    }),
    // Standard's own field. No other family's shader reads an
    // `alphaCutOff`, a property of the object alone there.
    {
        keys: ["alphaCutOff"],
        get:
            `${materialFamilyCpp("standard")} ? Value(static_cast<double>(rec.alpha_cutoff)) : ` +
            "rec.undrawn_alpha_cutoff ? Value(*rec.undrawn_alpha_cutoff) : Value()",
        set: [
            'if (type_of(value) != "number")',
            "    return false;",
            `if (${materialFamilyCpp("standard")}) {`,
            "    rec.alpha_cutoff = static_cast<float>(to_number(value));",
            "    ++rec.ubo_version;",
            "} else {",
            "    rec.undrawn_alpha_cutoff = to_number(value);",
            "}",
        ],
        has: { when: ALPHA_CUTOFF_HELD },
        inKeys: { when: ALPHA_CUTOFF_HELD },
    },
    // The slot the typed store fills. Clearing one a material draws has no
    // typed form.
    familyProperty("pbr", {
        keys: ["baseColorTexture"],
        get: "rec.has_public_base_color_texture ? box_engine(material_source_texture(engine, handle, MaterialTextureSlot::base_color)) : Value()",
        set: [
            "if (is_nullish(value))",
            "    return !rec.has_public_base_color_texture;",
            "const auto texture = engine_handle_if<StoredTexture>(value);",
            "if (!texture)",
            "    return false;",
            "set_pbr_texture(engine, handle, MaterialTextureSlot::base_color, *texture);",
        ],
        has: { when: "rec.has_public_base_color_texture" },
        inKeys: { when: "rec.has_public_base_color_texture" },
    }),
    // Its presence composes the variant generation built: only the texture
    // it already holds is stored.
    familyProperty("pbr", {
        keys: ["emissiveTexture"],
        get: "rec.source_emissive_texture ? box_engine(*rec.source_emissive_texture) : Value()",
        set: [
            "if (is_nullish(value))",
            "    return !rec.source_emissive_texture.has_value();",
            "const auto texture = engine_handle_if<StoredTexture>(value);",
            "if (!texture || rec.source_emissive_texture != *texture)",
            "    return false;",
        ],
        has: { when: "rec.source_emissive_texture.has_value()" },
        inKeys: { when: "rec.source_emissive_texture.has_value()" },
    }),
    // A plugin's WGSL is composed at generation: a list stored here is the
    // material's to read, and its draw refuses (`require_composed_plugins`).
    {
        keys: ["plugins"],
        get: "material_plugins_value(engine, handle)",
        set: [
            "if (rec.plugin_signature_index != 0)",
            "    return false;",
            "rec.uncomposed_plugins = is_nullish(value) ? nullptr : std::make_shared<const Value>(value);",
        ],
        has: {
            when: "rec.plugin_signature_index != 0 || rec.uncomposed_plugins != nullptr",
        },
        // A copy of the material (`{ ...material }`) keeps its composed list.
        inKeys: { when: "rec.uncomposed_plugins != nullptr" },
    },
];

const THIN_INSTANCE_POOL_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["matrices"],
        getBody: [
            "if (const auto* matrices = std::get_if<js::F32Array>(&pool.matrices))",
            "    return typed_value(*matrices);",
            "return typed_value(std::get<js::F64Array>(pool.matrices));",
        ],
        has: "always",
    },
    {
        keys: ["colors"],
        get: "pool.colors ? typed_value(*pool.colors) : Value(Null{})",
        has: "always",
    },
    { keys: ["count"], get: "Value(pool.count)", has: "always" },
    { keys: ["_capacity"], get: "Value(pool.capacity)", has: "always" },
    ...(
        [
            ["_version", "version"],
            ["_dirtyMin", "dirty_min"],
            ["_dirtyMax", "dirty_max"],
        ] as const
    ).map(([key, field]): DynamicPropertyEntry => ({
        keys: [key],
        get: `Value(pool.${field})`,
        set: [`pool.${field} = to_number(value);`],
        has: "always",
    })),
    // Null until the renderer makes the buffer; `GPUQueue.writeBuffer` takes it.
    ...(
        [
            ["_gpuBuffer", "gpu_buffer"],
            ["_colorGpuBuffer", "color_gpu_buffer"],
        ] as const
    ).map(([key, field]): DynamicPropertyEntry => ({
        keys: [key],
        get: `pool.${field} ? box_engine(pool.${field}) : Value(Null{})`,
        has: "always",
    })),
];

/** The body reading a method of a GPU buffer, which keeps the buffer it was read from: `body` answers a call. */
function bufferMethod(
    body: readonly string[],
    parameters = "Args args",
): readonly string[] {
    return [
        `return native_function(std::tuple{gpu}, [](auto& held, ${parameters}) -> Value {`,
        "    const GpuHandle& self = std::get<0>(held);",
        ...body.map((line) => `    ${line}`),
        "});",
    ];
}

/** `GPUBuffer`'s members. */
const GPU_BUFFER_PROPERTIES: readonly DynamicPropertyEntry[] = [
    { keys: ["size"], get: "Value(gpu->size)", has: "always" },
    {
        keys: ["usage"],
        get: "Value(static_cast<double>(gpu->usage))",
        has: "always",
    },
    // A buffer without mapping members is never mapped.
    {
        keys: ["mapState"],
        getBody: [
            "const auto* mapping = dynamic_cast<const GpuBufferMapping*>(gpu.get());",
            'return Value(mapping ? mapping->map_state() : std::string("unmapped"));',
        ],
        has: "always",
    },
    {
        keys: ["destroy"],
        getBody: bufferMethod(["self->destroy();", "return Value();"], "Args"),
        has: "always",
    },
    {
        keys: ["unmap"],
        getBody: bufferMethod(
            [
                "if (auto* mapping = dynamic_cast<GpuBufferMapping*>(self.get()))",
                "    mapping->unmap();",
                "return Value();",
            ],
            "Args",
        ),
        has: "always",
    },
    {
        keys: ["getMappedRange"],
        getBody: bufferMethod([
            "return array_buffer_value(gpu_buffer_mapping(self).get_mapped_range(",
            "    present_number(args, 0), present_number(args, 1)));",
        ]),
        has: "always",
    },
    {
        keys: ["mapAsync"],
        getBody: bufferMethod([
            "try {",
            "    return promise_void(gpu_buffer_mapping(self).map_async(",
            "        to_number(argument(args, 0)), present_number(args, 1), present_number(args, 2)));",
            "} catch (...) {",
            "    return promise_reject(caught(std::current_exception()));",
            "}",
        ]),
        has: "always",
    },
];

const PICKING_INFO_PROPERTIES: readonly DynamicPropertyEntry[] = [
    { keys: ["hit"], get: "Value(picking.hit)", has: "always" },
    { keys: ["pickedMesh"], get: "picked_node(picking)", has: "always" },
    {
        keys: ["pickedPoint"],
        get: "vec3_opt(picking.picked_point)",
        has: "always",
    },
    {
        keys: ["thinInstanceIndex"],
        get: "Value(picking.thin_instance_index)",
        has: "always",
    },
    { keys: ["distance"], get: "Value(picking.distance)", has: "always" },
    { keys: ["faceId"], get: "Value(picking.face_id)", has: "always" },
    { keys: ["bu"], get: "Value(picking.bu)", has: "always" },
    { keys: ["bv"], get: "Value(picking.bv)", has: "always" },
    {
        keys: ["pickedNormal"],
        get: "vec3_opt(picking.picked_normal)",
        has: "always",
    },
    {
        keys: ["pickedNormalWorld"],
        get: "vec3_opt(picking.picked_normal_world)",
        has: "always",
    },
    {
        keys: ["pickedFaceNormal"],
        get: "vec3_opt(picking.picked_face_normal)",
        has: "always",
    },
    {
        keys: ["pickedFaceNormalWorld"],
        get: "vec3_opt(picking.picked_face_normal_world)",
        has: "always",
    },
    {
        keys: ["_normalsInvalid"],
        get: "Value(picking.normals_invalid)",
        has: "always",
    },
    {
        keys: ["ray"],
        getBody: [
            "if (!picking.ray)",
            "    return Value(Null{});",
            'static const Shape& ray_shape = Shape::literal({"origin", "direction", "length"});',
            "return make_object(",
            "    ray_shape,",
            "    {make_array({Value(picking.ray->origin[0]), Value(picking.ray->origin[1]),",
            "                 Value(picking.ray->origin[2])}),",
            "     make_array({Value(picking.ray->direction[0]), Value(picking.ray->direction[1]),",
            "                 Value(picking.ray->direction[2])}),",
            "     Value(picking.ray->length)});",
        ],
        has: "always",
    },
];

/** The C++ test of the record `rec` being of one of `kinds` (enumerators of `type`). */
function recordKindCpp(type: string, kinds: readonly string[]): string {
    return kinds.map((kind) => `rec.kind == ${type}::${kind}`).join(" || ");
}

/** A primitive property's record field (`recordFieldRow`), stored too when `stored`. */
function recordFieldProperty(
    owner: "camera" | "task",
    name: string,
    stored = false,
): DynamicPropertyEntry & { readonly get: string } {
    const row = recordFieldRow(owner, name);
    if (!row)
        throw new Error(
            `The ${owner} property ${name} has no primitive record field.`,
        );
    const field = `rec.${row.field}`;
    const taken = {
        number: "to_number(value)",
        boolean: "truthy(value)",
        string: "to_string(value)",
    }[row.value];
    return {
        keys: [name],
        get: row.optional
            ? `${field} ? Value(*${field}) : Value()`
            : `Value(${field})`,
        ...(stored
            ? {
                  set: row.optional
                      ? [
                            "if (is_nullish(value))",
                            `    ${field}.reset();`,
                            "else",
                            `    ${field} = ${taken};`,
                        ]
                      : [`${field} = ${taken};`],
              }
            : {}),
        has: "always",
    };
}

const CAMERA_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["target", "position"],
        getBody: [
            "LiveVec3 live{WeakEngine{engine}, {}, LiveVec3::Kind::camera_position, handle};",
            'if (key == "target") {',
            "    if (rec.target_object)",
            "        return stored_camera_target(rec);",
            "    live.kind = LiveVec3::Kind::camera_target;",
            "}",
            "return box_engine(live);",
        ],
        has: "always",
    },
    ...(
        [
            ["alpha", "arc_rotate"],
            ["beta", "arc_rotate"],
            ["radius", "arc_rotate", "geospatial"],
            ["fov"],
            ["nearPlane"],
            ["farPlane"],
            ["inertia", "arc_rotate", "free"],
        ] as const
    ).map(([name, ...kinds]): DynamicPropertyEntry => {
        const entry = recordFieldProperty("camera", name);
        return kinds.length === 0
            ? entry
            : memberWhen(recordKindCpp("CameraKind", kinds), entry);
    }),
];

const TASK_PROPERTIES: readonly DynamicPropertyEntry[] = [
    recordFieldProperty("task", "executionEnabled", true),
    recordFieldProperty("task", "enabled", true),
];

/** A clustered light's fields (`CLUSTERED_LIGHT_FIELDS`); only a spot has a cone. */
const CLUSTERED_LIGHT_PROPERTIES: readonly DynamicPropertyEntry[] =
    Object.entries(CLUSTERED_LIGHT_FIELDS).map(
        ([name, { kind, spot }]): DynamicPropertyEntry => {
            const field = `rec.${name}`;
            const entry =
                kind === "number"
                    ? {
                          get: `Value(${field})`,
                          set: [`${field} = to_number(value);`],
                      }
                    : {
                          get: `clustered_vector_value(${field})`,
                          set: [`${field} = clustered_vector(value);`],
                      };
            return spot
                ? memberWhen("handle.spot", { keys: [name], ...entry })
                : { keys: [name], ...entry, has: "always" };
        },
    );

/** A clustered container's tiling and its light lists. */
const CLUSTERED_CONTAINER_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["kind"],
        get: 'Value(std::string("clusteredLightContainer"))',
        has: "always",
    },
    ...Object.entries(CLUSTERED_CONTAINER_FIELDS).map(
        ([name, field]): DynamicPropertyEntry => ({
            keys: [name],
            get: `Value(rec.${field})`,
            set: [`rec.${field} = to_number(value);`],
            has: "always",
        }),
    ),
    ...Object.entries(CLUSTERED_LIGHT_LISTS).map(
        ([name, spot]): DynamicPropertyEntry => ({
            keys: [name],
            get: `clustered_lights_value(engine, handle, ${spot})`,
            has: "always",
        }),
    ),
];

const RENDER_TARGET_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["_colorTexture"],
        getBody: [
            "if (!rec.has_color || rec.retired)",
            "    return Value(Null{});",
            "if (rec.allocation == TargetAllocation::record)",
            "    return nullable_engine(render_target_color_texture(engine, handle));",
            "return box_engine(published_attachment(",
            "    engine, rec.eager_color,",
            "    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));",
        ],
        has: "always",
    },
    {
        keys: ["_depthTexture"],
        getBody: [
            "if (!rec.has_depth || rec.retired)",
            "    return Value(Null{});",
            "return box_engine(published_attachment(",
            "    engine, rec.eager_depth,",
            "    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));",
        ],
        has: "always",
    },
    {
        keys: ["_colorView"],
        getBody: [
            "if (!rec.has_color || rec.retired)",
            "    return Value(Null{});",
            "if (rec.allocation == TargetAllocation::record)",
            "    return nullable_engine(render_target_color_view_object(engine, handle));",
            "const auto tex = published_attachment(",
            "    engine, rec.eager_color,",
            "    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);",
            "return box_engine(GpuTextureView{tex, tex.object});",
        ],
        has: "always",
    },
    {
        keys: ["_depthView"],
        getBody: [
            "if (!rec.has_depth || rec.retired)",
            "    return Value(Null{});",
            "const auto tex = published_attachment(",
            "    engine, rec.eager_depth,",
            "    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);",
            "return box_engine(GpuTextureView{tex, tex.object});",
        ],
        has: "always",
    },
    {
        keys: ["_width"],
        get: "Value(rec.swapchain || !rec.width ? canvas_backing_width(engine) : static_cast<double>(rec.width))",
        has: "always",
    },
    {
        keys: ["_height"],
        get: "Value(rec.swapchain || !rec.height ? canvas_backing_height(engine) : static_cast<double>(rec.height))",
        has: "always",
    },
];

const STORED_ENGINE_PROPERTIES: readonly DynamicPropertyEntry[] = [
    { keys: ["surface"], get: "Value(true)", has: "always" },
    {
        keys: ["scRT"],
        getBody: [
            "#if BBLITE_HAS_FRAME_GRAPH_RENDERER",
            "return box_engine(swapchain_render_target(e));",
            "#else",
            "return e.swapchain_target.value != invalid_handle ? box_engine(e.swapchain_target)",
            "                                                  : Value();",
            "#endif",
        ],
        has: "always",
    },
    { keys: ["canvas"], get: "box_engine(engine_canvas(e))", has: "always" },
    {
        keys: ["width"],
        get: "Value(canvas_backing_width(e))",
        has: "always",
    },
    {
        keys: ["height"],
        get: "Value(canvas_backing_height(e))",
        has: "always",
    },
    {
        keys: ["_renderFn"],
        getBody: [
            "auto fn = engine_render_function(e);",
            "if (!fn)",
            "    return Value(Null{});",
            "return Value(Function(js::make_closure(",
            "    std::tuple<js::Callback<void(double)>>{std::move(fn)},",
            "    [](auto& env, Value, Args args) -> Value {",
            "        std::get<0>(env)(to_number(argument(args, 0)));",
            "        return Value();",
            "    })));",
        ],
        set: [
            "if (is_nullish(value)) {",
            "    set_engine_render_function(e, {});",
            "} else {",
            "    set_engine_render_function(",
            "        e, js::Callback<void(double)>(",
            "               [cb = ProgramCallback<double>{value}](double now) { cb(now); }));",
            "}",
        ],
        has: "always",
    },
];

/** The C++ test of the light `rec` being of one of `kinds`. */
function lightKindCpp(kinds: readonly LightKind[]): string {
    return recordKindCpp(
        "LightKind",
        kinds.map((kind) => lightKindFacts[kind].native),
    );
}

/**
 * Each scalar and colour of a light, of the kinds that have it, stored as
 * the typed stores do (`lightProperties`). An accessor's store goes through
 * the setter the light's factory installed (`LightRecord::accessors`), which
 * checks or derives from the value.
 */
function lightRecordFieldProperties(): DynamicPropertyEntry[] {
    const accessor = (kind: LightKind, name: string): boolean =>
        lightSetter({ lightKind: kind }, name, "scalar") !== undefined;
    const names = new Set(
        lightKinds.flatMap((kind) => [
            ...Object.keys(lightProperties[kind]),
            ...lightKindFacts[kind].accessors,
        ]),
    );
    return [...names].map((name): DynamicPropertyEntry => {
        const plain = lightKinds.filter(
            (kind) => name in lightProperties[kind] && !accessor(kind, name),
        );
        const derived = lightKinds.filter((kind) => accessor(kind, name));
        const store = plain[0] && lightProperties[plain[0]][name];
        const field = `rec.${store?.nativeProperty ?? name}`;
        const setter = `rec.accessors->${name}`;
        const entry =
            store?.valueKind === "color3"
                ? {
                      get: `make_array({Value(${field}.r), Value(${field}.g), Value(${field}.b)})`,
                      set: [
                          "const auto lanes = tuple_numbers(value, 3);",
                          `${field} = {lanes[0], lanes[1], lanes[2]};`,
                      ],
                  }
                : {
                      get: `Value(${field})`,
                      set: [
                          ...(derived.length === 0
                              ? []
                              : store
                                ? [
                                      `if (rec.accessors && ${setter}) {`,
                                      `    ${setter}(rec, to_number(value));`,
                                      "    return true;",
                                      "}",
                                  ]
                                : [
                                      `if (!rec.accessors || !${setter})`,
                                      "    return false;",
                                      `${setter}(rec, to_number(value));`,
                                  ]),
                          ...(store ? [`${field} = to_number(value);`] : []),
                      ],
                  };
        return memberWhen(lightKindCpp([...plain, ...derived]), {
            keys: [name],
            ...entry,
        });
    });
}

/** A light vector replaced whole, which moves the light's version as a lane's store does. */
function lightVectorSet(field: "position" | "direction"): string[] {
    return [
        "const auto lanes = tuple_numbers(value, 3);",
        `rec.${field} = Vec3d{lanes[0], lanes[1], lanes[2]};`,
        field === "position"
            ? "light_moved(engine, rec);"
            : "rec.parameter_version += 1.0;",
    ];
}

const LIGHT_PROPERTIES: readonly DynamicPropertyEntry[] = [
    ...lightRecordFieldProperties(),
    {
        keys: ["position"],
        getBody: [
            "return box_engine(LiveVec3{WeakEngine{engine}, handle,",
            "                           LiveVec3::Kind::light_position});",
        ],
        set: lightVectorSet("position"),
        has: "always",
    },
    {
        ...memberWhen(
            lightKindCpp(
                lightKinds.filter((kind) => lightKindFacts[kind].direction),
            ),
            {
                keys: ["direction"],
                get: "box_engine(LiveVec3{WeakEngine{engine}, handle, LiveVec3::Kind::light_direction})",
                set: lightVectorSet("direction"),
            },
        ),
    },
    {
        keys: ["children"],
        getBody: [
            "#if BBLITE_SCENE_NODE_TRANSFORMS",
            "return scene_node_children_value(engine, SceneNodeHandle(handle));",
            "#else",
            "if (rec.parented_meshes.empty())",
            "    return Value(Array<Value>{});",
            "#endif",
        ],
    },
    {
        keys: ["_gpu", "material", "skeleton", "thinInstances", "metadata"],
        get: "Value()",
    },
    {
        keys: ["name"],
        get: "Value(rec.name)",
        set: ["rec.name = to_string(value);"],
        has: "always",
    },
];

const UI_ELEMENT_PROPERTIES: readonly DynamicPropertyEntry[] = [
    ...UI_STRING_REFLECTED_KEYS.map((prop): DynamicPropertyEntry => {
        const attr = reflectedAttr(prop);
        return {
            keys: [prop],
            get: `Value(ui_get_attribute(ui_engine, ui, ${stringLiteral(attr)}))`,
            set: [
                `ui_set_attribute(ui_engine, ui, ${stringLiteral(attr)},`,
                "                 is_nullish(value) ? std::string{} : to_string(value));",
            ],
            has: "always",
        };
    }),
    {
        keys: ["ariaLabel"],
        get: 'Value(ui_get_attribute(ui_engine, ui, "aria-label"))',
        set: [
            "if (is_nullish(value))",
            '    ui_remove_attribute(ui_engine, ui, "aria-label");',
            "else",
            '    ui_set_attribute(ui_engine, ui, "aria-label", to_string(value));',
        ],
        has: "always",
    },
    {
        keys: ["inputMode"],
        get: `Value(${uiInputModeCpp("ui_engine", "ui")})`,
        set: [
            'ui_set_attribute(ui_engine, ui, "inputmode", to_string(value));',
        ],
        has: "always",
    },
    {
        keys: ["type"],
        get: "Value(ui_element_type(ui_engine, ui))",
        set: [
            'ui_set_attribute(ui_engine, ui, "type",',
            "                 is_nullish(value) ? std::string{} : to_string(value));",
        ],
        has: "always",
    },
    ...UI_BOOLEAN_ATTRIBUTES.map(([prop, attr]): DynamicPropertyEntry => ({
        keys: [prop],
        get: `Value(ui_has_attribute(ui_engine, ui, ${stringLiteral(attr)}))`,
        set: [
            `ui_set_boolean_attribute(ui_engine, ui, ${stringLiteral(attr)}, truthy(value));`,
        ],
        has: "always",
    })),
    {
        keys: ["tagName", "nodeName"],
        get: "Value(ui_upper_tag_name(ui_engine, ui))",
        has: "always",
    },
    {
        keys: ["textContent", "innerText"],
        get: "Value(ui_text_content(ui_engine, ui))",
        set: [
            "ui_set_text(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));",
        ],
        has: "always",
    },
    {
        keys: ["innerHTML"],
        set: [
            "ui_set_inner_html(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));",
        ],
        has: "always",
    },
    {
        keys: ["value"],
        get: "Value(ui_get_form_value(ui_engine, ui))",
        set: [
            "ui_set_form_value(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));",
        ],
        has: "always",
    },
    {
        keys: ["checked"],
        get: "Value(ui_get_checked(ui_engine, ui))",
        set: ["ui_set_checked(ui_engine, ui, truthy(value));"],
        has: "always",
    },
    {
        keys: ["tabIndex"],
        set: ["ui_set_tab_index(ui_engine, ui, to_number(value));"],
        has: "always",
    },
    {
        keys: ["isConnected"],
        get: "Value(ui_is_connected(ui_engine, ui))",
        has: "always",
    },
    {
        keys: ["isContentEditable"],
        get: "Value(ui_is_content_editable(ui_engine, ui))",
        has: "always",
    },
    {
        keys: ["scrollLeft"],
        get: "Value(ui_scroll_offset(ui_engine, ui, true))",
        set: ["ui_set_scroll_offset(ui_engine, ui, true, to_number(value));"],
        has: "always",
    },
    {
        keys: ["scrollTop"],
        get: "Value(ui_scroll_offset(ui_engine, ui, false))",
        set: ["ui_set_scroll_offset(ui_engine, ui, false, to_number(value));"],
        has: "always",
    },
    {
        keys: ["style"],
        get: "box_engine(ui_element_ref(ui_engine, ui))",
        has: "always",
    },
    {
        keys: UI_CHILD_COLLECTIONS,
        getBody: [
            "if (!handle_find(ui_engine.ui_elements, ui))",
            "    return Value(Array<Value>{});",
            'return engine_array(ui_element_children(ui_engine, ui, key == "children"));',
        ],
        has: "always",
    },
    ...[...UI_TREE_READS.keys()].map((name): DynamicPropertyEntry => ({
        keys: [name],
        getBody: [
            "if (!handle_find(ui_engine.ui_elements, ui))",
            "    return Value(Null{});",
            `const auto found = ${uiTreeReadCpp("ui_engine", "ui", name)};`,
            "return found ? box_engine(*found) : Value(Null{});",
        ],
        has: "always",
    })),
    {
        keys: ["nodeType"],
        getBody: [
            "const auto* rec = handle_find(ui_engine.ui_elements, ui);",
            'return Value(rec && rec->tag == "#text" ? 3.0 : 1.0);',
        ],
        has: "always",
    },
    {
        keys: ["dispatchEvent"],
        guard: "BBLITE_HAS_DOM_INPUT && BBLITE_WEB_OBJECTS",
        getBody: elementMethod([
            "return Value(dispatch_event(owner, DomEventTarget::node(self),",
            "                            argument(args, 0)));",
        ]),
        has: "always",
    },
    {
        keys: ["setPointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: elementMethod([
            "dom_set_pointer_capture(dom_target_value(owner, DomEventTarget::node(self)),",
            "                        to_number(argument(args, 0)));",
            "return Value();",
        ]),
        has: "always",
    },
    {
        keys: ["releasePointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: elementMethod([
            "dom_release_pointer_capture(",
            "    dom_target_value(owner, DomEventTarget::node(self)),",
            "    to_number(argument(args, 0)));",
            "return Value();",
        ]),
        has: "always",
    },
    {
        keys: ["hasPointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: elementMethod([
            "return Value(dom_has_pointer_capture(",
            "    dom_target_value(owner, DomEventTarget::node(self)),",
            "    to_number(argument(args, 0))));",
        ]),
        has: "always",
    },
    {
        keys: ["focus"],
        getBody: elementMethod([
            "focus_element(owner, self, argument(args, 0));",
            "return Value();",
        ]),
        has: "always",
    },
    {
        keys: ["blur"],
        getBody: elementMethod(
            ["ui_blur(owner, self);", "return Value();"],
            "Args",
        ),
        has: "always",
    },
    {
        keys: ["getAttribute"],
        getBody: elementMethod([
            "const std::string name = to_string(argument(args, 0));",
            "return ui_has_attribute(owner, self, name)",
            "           ? Value(ui_get_attribute(owner, self, name))",
            "           : Value(Null{});",
        ]),
        has: "always",
    },
    {
        keys: ["setAttribute"],
        getBody: elementMethod([
            "ui_set_attribute(owner, self, to_string(argument(args, 0)),",
            "                 to_string(argument(args, 1)));",
            "return Value();",
        ]),
        has: "always",
    },
    {
        keys: ["removeAttribute"],
        getBody: elementMethod([
            "ui_remove_attribute(owner, self, to_string(argument(args, 0)));",
            "return Value();",
        ]),
        has: "always",
    },
    {
        keys: ["hasAttribute"],
        getBody: elementMethod([
            "return Value(ui_has_attribute(owner, self, to_string(argument(args, 0))));",
        ]),
        has: "always",
    },
    {
        keys: ["contains"],
        getBody: elementMethod([
            "const Value other = argument(args, 0);",
            "const auto* obj = other.get_if<EngineObject>();",
            "const auto child = obj ? ui_handle_of(*obj) : std::nullopt;",
            "return Value(child.has_value() && ui_contains(owner, self, *child));",
        ]),
        has: "always",
    },
    {
        keys: ["width", "height"],
        getBody: [
            "if (engine.ir_realm_canvas && engine.ir_realm_canvas->value == ui.value)",
            '    return Value(key == "width" ? canvas_backing_width(engine)',
            "                                : canvas_backing_height(engine));",
            "const auto* rec = handle_find(ui_engine.ui_elements, ui);",
            "if (!rec)",
            "    return std::nullopt;",
            "if (ui_engine.ui_gpu_canvas_size && rec->external_gpu_canvas) {",
            "    const auto [w, h] = ui_engine.ui_gpu_canvas_size(ui_engine, ui);",
            '    return Value(key == "width" ? w : h);',
            "}",
            'if (rec->tag == "canvas") {',
            "    const double value =",
            '        rec->canvas ? (key == "width" ? rec->canvas->width : rec->canvas->height)',
            '                    : (key == "width" ? 300.0 : 150.0);',
            "    return Value(value);",
            "}",
            "return std::nullopt;",
        ],
        has: "always",
    },
    ...[...UI_LAYOUT_EXTENTS].map(([name, field]): DynamicPropertyEntry => ({
        keys: [name],
        get: `Value(${uiLayoutExtentCpp("ui_engine", "ui", field)})`,
        has: "always",
    })),
    {
        keys: ["getBoundingClientRect"],
        getBody: elementMethod(
            [
                "const auto r = ui_get_client_rect(owner, self);",
                "static const Shape& rect_shape =",
                '    Shape::literal({"left", "top", "right", "bottom", "width", "height", "x", "y"});',
                "return make_object(rect_shape,",
                "                   {Value(r.left), Value(r.top), Value(r.left + r.bounding_width),",
                "                    Value(r.top + r.bounding_height), Value(r.bounding_width),",
                "                    Value(r.bounding_height), Value(r.left), Value(r.top)});",
            ],
            "Args",
        ),
        has: "always",
    },
];

function keyCondition(keys: readonly string[]): string {
    return keys.map((k) => `key == ${stringLiteral(k)}`).join(" || ");
}

/** Whether `key` is one of `keys`, or of a `guarded` property the build has. */
function renderKeyLookupFn(
    name: string,
    keys: readonly string[],
    guarded: readonly DynamicPropertyEntry[] = [],
): string {
    const entries = keys.map((k) => stringLiteral(k)).join(", ");
    return [
        `[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool ${name}(std::string_view key) {`,
        `    static constexpr std::array<std::string_view, ${keys.length}> kKeys{{${entries}}};`,
        "    for (const std::string_view candidate : kKeys)",
        "        if (key == candidate)",
        "            return true;",
        ...guarded.flatMap((entry) => [
            `#if ${entry.guard}`,
            `    if (${keyCondition(entry.keys)})`,
            "        return true;",
            "#endif",
        ]),
        "    return false;",
        "}",
    ].join("\n");
}

function renderGetBranches(entries: readonly DynamicPropertyEntry[]): string[] {
    const out: string[] = [];
    for (const entry of entries) {
        if (!entry.get && !entry.getBody) continue;
        if (entry.guard) out.push(`#if ${entry.guard}`);
        if (entry.get) {
            out.push(`    if (${keyCondition(entry.keys)})`);
            out.push(`        return ${entry.get};`);
        } else if (entry.getBody) {
            out.push(`    if (${keyCondition(entry.keys)}) {`);
            for (const line of entry.getBody) {
                out.push(line.startsWith("#") ? line : `        ${line}`);
            }
            out.push("    }");
        }
        if (entry.guard) out.push("#endif");
    }
    return out;
}

function renderSetBranches(entries: readonly DynamicPropertyEntry[]): string[] {
    const out: string[] = [];
    for (const entry of entries) {
        if (!entry.set) continue;
        if (entry.guard) out.push(`#if ${entry.guard}`);
        if (entry.set.length === 0) {
            out.push(`    if (${keyCondition(entry.keys)})`);
            out.push("        return true;");
        } else {
            out.push(`    if (${keyCondition(entry.keys)}) {`);
            for (const line of entry.set) {
                out.push(line.startsWith("#") ? line : `        ${line}`);
            }
            out.push("        return true;");
            out.push("    }");
        }
        if (entry.guard) out.push("#endif");
    }
    return out;
}

function alwaysHasKeys(entries: readonly DynamicPropertyEntry[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of entries) {
        if (entry.has !== "always") continue;
        for (const k of entry.keys) {
            if (!seen.has(k)) {
                seen.add(k);
                out.push(k);
            }
        }
    }
    return out;
}

/** Whether the record `record` of `handle` has `key`: a table's names, and those a predicate gates, of the record or, with none, of the handle. */
function renderRecordHasFn(
    name: string,
    handle: string,
    record: string | undefined,
    entries: readonly DynamicPropertyEntry[],
    names: readonly string[] = [],
): string {
    return [
        renderKeyLookupFn(`${name}_always`, [
            ...names,
            ...alwaysHasKeys(entries),
        ]),
        "",
        `[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool ${name}(${record === undefined ? "" : "const Engine& engine, "}${handle} handle,`,
        "    std::string_view key) {",
        `    if (${name}_always(key))`,
        "        return true;",
        ...(record === undefined
            ? []
            : [`    const auto& rec = handle_at(engine.${record}, handle);`]),
        ...entries.flatMap((entry) =>
            typeof entry.has === "object"
                ? [
                      `    if (${keyCondition(entry.keys)})`,
                      `        return ${entry.has.when};`,
                  ]
                : [],
        ),
        "    return false;",
        "}",
    ].join("\n");
}

/**
 * Deterministically renders `native/include/bblite/detail/ir_engine_property_dispatch.inl`
 * from the canonical dynamic property tables above.
 */
export function renderEnginePropertyDispatch(): string {
    const materialAlwaysKeys = MATERIAL_PROPERTIES.filter(
        (p) => p.inKeys === "always",
    ).flatMap((p) => p.keys);
    const materialCondKeys = MATERIAL_PROPERTIES.filter(
        (
            p,
        ): p is DynamicPropertyEntry & {
            readonly inKeys: { readonly when: string };
        } => typeof p.inKeys === "object",
    );

    const sections: string[] = [
        "// Generated by tools/generate-engine-property-dispatch.mjs from src/compiler/engine-property-dispatch.ts.",
        "// Do not edit directly; run `node tools/generate-engine-property-dispatch.mjs` to update.",
        "// clang-format off",
        "#pragma once",
        "",
        "namespace bbl::ir::detail {",
        "",
        // Light
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "loaded_light_get(Engine& engine, LightHandle handle, std::string_view key) {",
        "    const auto& rec = handle_at(engine.lights, handle);",
        ...renderGetBranches(LIGHT_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool loaded_light_set(Engine& engine, LightHandle handle,",
        "                                              std::string_view key, const Value& value) {",
        "    auto& rec = handle_at(engine.lights, handle);",
        ...renderSetBranches(LIGHT_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderRecordHasFn(
            "loaded_light_has_own",
            "LightHandle",
            "lights",
            LIGHT_PROPERTIES,
            ["lightType"],
        ),
        "",
        // ThinInstancePoolData
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "thin_instance_pool_get(const ThinInstancePoolData& pool, std::string_view key) {",
        ...renderGetBranches(THIN_INSTANCE_POOL_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool thin_instance_pool_set(ThinInstancePoolData& pool,",
        "                                                    std::string_view key, const Value& value) {",
        ...renderSetBranches(THIN_INSTANCE_POOL_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderKeyLookupFn(
            "thin_instance_pool_has",
            alwaysHasKeys(THIN_INSTANCE_POOL_PROPERTIES),
        ),
        "",
        // A GPU object: its label, and a buffer's members.
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "gpu_object_get(const GpuHandle& gpu, std::string_view key) {",
        '    if (key == "label")',
        "        return Value(gpu->label);",
        "    if (!gpu->buffer_capacity())",
        "        return std::nullopt;",
        ...renderGetBranches(GPU_BUFFER_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "gpu_buffer_has",
            alwaysHasKeys(GPU_BUFFER_PROPERTIES),
        ),
        "",
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool gpu_object_has(const GpuHandle& gpu,",
        "                                                          std::string_view key) {",
        '    return key == "label" || (gpu->buffer_capacity() && gpu_buffer_has(key));',
        "}",
        "",
        // PickingInfo
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "picking_info_get(const PickingInfo& picking, std::string_view key) {",
        "    const auto vec3_opt = [](const std::optional<std::array<double, 3>>& v) -> Value {",
        "        if (!v)",
        "            return Value(Null{});",
        "        return make_array({Value((*v)[0]), Value((*v)[1]), Value((*v)[2])});",
        "    };",
        ...renderGetBranches(PICKING_INFO_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "picking_info_has",
            alwaysHasKeys(PICKING_INFO_PROPERTIES),
        ),
        "",
        // Camera
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "camera_get(Engine& engine, CameraHandle handle, std::string_view key) {",
        "    const auto& rec = handle_at(engine.cameras, handle);",
        ...renderGetBranches(CAMERA_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderRecordHasFn(
            "camera_has",
            "CameraHandle",
            "cameras",
            CAMERA_PROPERTIES,
        ),
        "",
        // Task
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "task_get(const Engine& engine, TaskHandle handle, std::string_view key) {",
        "    const auto& rec = handle_at(engine.frame_tasks, handle);",
        ...renderGetBranches(TASK_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool task_set(Engine& engine, TaskHandle handle,",
        "                                      std::string_view key, const Value& value) {",
        "    auto& rec = handle_at(engine.frame_tasks, handle);",
        ...renderSetBranches(TASK_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderKeyLookupFn("task_has", alwaysHasKeys(TASK_PROPERTIES)),
        "",
        // ClusteredLight
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "clustered_light_get(Engine& engine, ClusteredLightHandle handle, std::string_view key) {",
        "    auto& rec = clustered_light_at(engine, handle);",
        ...renderGetBranches(CLUSTERED_LIGHT_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool clustered_light_set(Engine& engine, ClusteredLightHandle handle,",
        "                                                 std::string_view key, const Value& value) {",
        "    auto& rec = clustered_light_at(engine, handle);",
        ...renderSetBranches(CLUSTERED_LIGHT_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderRecordHasFn(
            "clustered_light_has",
            "ClusteredLightHandle",
            undefined,
            CLUSTERED_LIGHT_PROPERTIES,
        ),
        "",
        // ClusteredLightContainer
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "clustered_container_get(Engine& engine, ClusteredLightContainerHandle handle, std::string_view key) {",
        "    const auto& rec = handle_at(engine.clustered_light_containers, handle);",
        ...renderGetBranches(CLUSTERED_CONTAINER_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool clustered_container_set(Engine& engine, ClusteredLightContainerHandle handle,",
        "                                                     std::string_view key, const Value& value) {",
        "    auto& rec = handle_at(engine.clustered_light_containers, handle);",
        ...renderSetBranches(CLUSTERED_CONTAINER_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderKeyLookupFn(
            "clustered_container_has",
            alwaysHasKeys(CLUSTERED_CONTAINER_PROPERTIES),
        ),
        "",
        // RenderTarget
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "render_target_get(Engine& engine, RenderTargetHandle handle, std::string_view key) {",
        "    auto& rec = handle_at(engine.render_targets, handle);",
        ...renderGetBranches(RENDER_TARGET_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "render_target_has",
            alwaysHasKeys(RENDER_TARGET_PROPERTIES),
        ),
        "",
        // StoredEngine
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "stored_engine_get(const StoredEngine& se, std::string_view key) {",
        "    auto& e = *se;",
        ...renderGetBranches(STORED_ENGINE_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        "BBLITE_IR_ENGINE_INLINE bool stored_engine_set(const StoredEngine& se,",
        "                                               std::string_view key, const Value& value) {",
        "    auto& e = *se;",
        ...renderSetBranches(STORED_ENGINE_PROPERTIES),
        "    return false;",
        "}",
        "",
        renderKeyLookupFn(
            "stored_engine_has",
            alwaysHasKeys(STORED_ENGINE_PROPERTIES),
        ),
        "",
        // Material
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::vector<std::string>",
        "material_keys(const Engine& engine, MaterialHandle handle) {",
        "    const MaterialRecord& rec = handle_at(engine.materials, handle);",
        `    std::vector<std::string> out{${materialAlwaysKeys.map(stringLiteral).join(", ")}};`,
        ...materialCondKeys.flatMap((entry) => [
            `    if (${entry.inKeys.when})`,
            ...entry.keys.map(
                (k) => `        out.emplace_back(${stringLiteral(k)});`,
            ),
        ]),
        "    return out;",
        "}",
        "",
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "material_get(const Engine& engine, MaterialHandle handle, std::string_view key) {",
        "    const MaterialRecord& rec = handle_at(engine.materials, handle);",
        ...renderGetBranches(MATERIAL_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderRecordHasFn(
            "material_has",
            "MaterialHandle",
            "materials",
            MATERIAL_PROPERTIES,
        ),
        "",
        "BBLITE_IR_ENGINE_INLINE bool material_set(Engine& engine, MaterialHandle handle,",
        "                                          std::string_view key, const Value& value) {",
        "    MaterialRecord& rec = handle_at(engine.materials, handle);",
        ...renderSetBranches(MATERIAL_PROPERTIES),
        "    return false;",
        "}",
        "",
        // UI Element
        "#if BBLITE_HAS_UI",
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "ui_element_get(Engine& engine, const UiElementRef& ui, std::string_view key) {",
        "    Engine& ui_engine = ui_document_engine(engine);",
        ...renderGetBranches(UI_ELEMENT_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "ui_element_has",
            alwaysHasKeys(UI_ELEMENT_PROPERTIES.filter(({ guard }) => !guard)),
            UI_ELEMENT_PROPERTIES.filter(
                ({ guard, has }) => guard && has === "always",
            ),
        ),
        "",
        "BBLITE_IR_ENGINE_INLINE bool ui_element_set(Engine& engine, UiElementHandle ui,",
        "                                            std::string_view key, const Value& value) {",
        "    Engine& ui_engine = ui_document_engine(engine);",
        ...renderSetBranches(UI_ELEMENT_PROPERTIES),
        "    // `element.style` aliases the element handle in retained UI; convert camelCase CSS keys.",
        "    std::string css;",
        "    css.reserve(key.size() + 4);",
        "    for (const char ch : key) {",
        "        if (ch >= 'A' && ch <= 'Z') {",
        "            css.push_back('-');",
        "            css.push_back(static_cast<char>(ch - 'A' + 'a'));",
        "        } else {",
        "            css.push_back(ch);",
        "        }",
        "    }",
        "    ui_set_style_property(ui_engine, ui, std::move(css), to_string(value));",
        "    return true;",
        "}",
        "#endif",
        "",
        "} // namespace bbl::ir::detail",
        "// clang-format on",
        "",
    ];

    return sections.join("\n");
}
