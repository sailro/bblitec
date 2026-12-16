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
    materialRecordField,
    materialRecordProperties,
    materialSourceStoreCpp,
} from "./assignments.js";
import { UI_REFLECTED_ATTRIBUTES, uiInputModeCpp } from "./ui-operations.js";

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

/** Dynamic views share the material writer's source double and render lane. */
function materialSourceProperties(): DynamicPropertyEntry[] {
    const properties: DynamicPropertyEntry[] = [];
    for (const name of materialRecordProperties()) {
        const field = materialRecordField(name);
        if (
            !field?.source ||
            field.value !== "number" ||
            typeof field.field !== "string"
        )
            continue;
        const source = `rec.${field.source}`;
        const present = { when: `${source}.has_value()` };
        properties.push({
            keys: [name],
            get: `${source} ? Value(*${source}) : Value()`,
            set: [
                materialSourceStoreCpp(
                    "rec",
                    field.field,
                    field.source,
                    "unbox<double>(value)",
                ),
                "++rec.ubo_version;",
            ],
            has: present,
            inKeys: present,
        });
    }
    return properties;
}

const MATERIAL_PROPERTIES: readonly DynamicPropertyEntry[] = [
    ...materialSourceProperties(),
    {
        keys: ["name"],
        get: "Value(rec.name)",
        set: ["rec.name = to_string(value);"],
        has: "always",
        inKeys: "always",
    },
    {
        keys: ["baseColorFactor"],
        getBody: [
            "if (rec.source_base_color_factor && rec.source_base_color_factor->size() >= 4) {",
            "    const auto& f = *rec.source_base_color_factor;",
            "    return make_array({Value(f[0]), Value(f[1]), Value(f[2]), Value(f[3])});",
            "}",
            "return make_array({Value(static_cast<double>(rec.base_color_factor.r)),",
            "                   Value(static_cast<double>(rec.base_color_factor.g)),",
            "                   Value(static_cast<double>(rec.base_color_factor.b)),",
            "                   Value(static_cast<double>(rec.base_color_factor.a))});",
        ],
        set: [
            "if (!is_nullish(value)) {",
            "    const auto lanes = tuple_numbers(value, 4);",
            "    rec.base_color_factor =",
            "        Color4{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "               static_cast<float>(lanes[2]), static_cast<float>(lanes[3])};",
            "    rec.source_base_color_factor = std::make_shared<std::vector<double>>(",
            "        std::initializer_list<double>{lanes[0], lanes[1], lanes[2], lanes[3]});",
            "    rec.base_color_factor_written = true;",
            "    ++rec.ubo_version;",
            "}",
        ],
        has: "always",
        inKeys: "always",
    },
    {
        keys: ["alphaBlend"],
        get: "Value(rec.alpha_mode == MaterialAlphaMode::blend)",
        set: [
            "rec.alpha_mode = truthy(value)          ? MaterialAlphaMode::blend",
            "                 : rec.has_alpha_cutoff ? MaterialAlphaMode::mask",
            "                                        : MaterialAlphaMode::opaque;",
        ],
        has: "always",
        inKeys: "always",
    },
    {
        keys: ["alpha"],
        get: "Value(static_cast<double>(rec.alpha))",
        set: [
            "rec.alpha = static_cast<float>(to_number(value));",
            "++rec.ubo_version;",
        ],
        has: "always",
        inKeys: "always",
    },
    {
        keys: ["doubleSided"],
        get: "Value(rec.double_sided)",
        set: [
            "rec.double_sided = truthy(value);",
            "rec.source_double_sided = rec.double_sided;",
        ],
        has: "always",
        inKeys: "always",
    },
    {
        keys: ["type"],
        get: 'Value(std::string(rec.shader_material ? "shader" : rec.standard_material ? "standard" : "pbr"))',
        has: "always",
    },
    {
        keys: ["baseColorTexture"],
        get: "rec.source_albedo_texture ? box_engine(*rec.source_albedo_texture) : Value()",
        set: [
            "if (is_nullish(value)) {",
            "    rec.source_albedo_texture.reset();",
            "    rec.has_public_base_color_texture = false;",
            "} else if (const auto tex = engine_handle_if<StoredTexture>(value)) {",
            "    rec.source_albedo_texture = *tex;",
            "    rec.has_public_base_color_texture = true;",
            "}",
        ],
        has: { when: "rec.source_albedo_texture.has_value()" },
        inKeys: { when: "rec.source_albedo_texture.has_value()" },
    },
    {
        keys: ["emissiveTexture"],
        get: "rec.source_emissive_texture ? box_engine(*rec.source_emissive_texture) : Value()",
        set: [
            "if (is_nullish(value)) {",
            "    rec.source_emissive_texture.reset();",
            "} else if (const auto tex = engine_handle_if<StoredTexture>(value)) {",
            "    rec.source_emissive_texture = *tex;",
            "}",
        ],
        has: { when: "rec.source_emissive_texture.has_value()" },
        inKeys: { when: "rec.source_emissive_texture.has_value()" },
    },
    {
        keys: ["alphaCutOff"],
        get: "rec.has_alpha_cutoff ? Value(static_cast<double>(rec.alpha_cutoff)) : Value()",
        set: [
            "if (is_nullish(value)) {",
            "    rec.has_alpha_cutoff = false;",
            "    if (rec.alpha_mode == MaterialAlphaMode::mask)",
            "        rec.alpha_mode = MaterialAlphaMode::opaque;",
            "} else {",
            "    rec.has_alpha_cutoff = true;",
            "    rec.alpha_cutoff = static_cast<float>(to_number(value));",
            "    if (rec.alpha_mode == MaterialAlphaMode::opaque)",
            "        rec.alpha_mode = MaterialAlphaMode::mask;",
            "}",
            "++rec.ubo_version;",
        ],
        has: { when: "rec.has_alpha_cutoff" },
        inKeys: { when: "rec.has_alpha_cutoff" },
    },
    {
        keys: ["plugins"],
        get: "Value()",
        set: [],
        has: "never",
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
    {
        keys: ["_gpuBuffer", "_colorGpuBuffer"],
        get: "Value()",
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

const CAMERA_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["target", "position"],
        getBody: [
            'const auto& v = key == "target" ? rec.target : rec.position;',
            'static const Shape& v3_shape = Shape::literal({"x", "y", "z", "0", "1", "2"});',
            "return make_object(v3_shape, {Value(v.x), Value(v.y), Value(v.z), Value(v.x),",
            "                              Value(v.y), Value(v.z)});",
        ],
        has: "always",
    },
    { keys: ["alpha"], get: "Value(rec.alpha)", has: "always" },
    { keys: ["beta"], get: "Value(rec.beta)", has: "always" },
    { keys: ["radius"], get: "Value(rec.radius)", has: "always" },
    { keys: ["fov"], get: "Value(rec.fov)", has: "always" },
    { keys: ["minZ", "near"], get: "Value(rec.near_plane)", has: "always" },
    { keys: ["maxZ", "far"], get: "Value(rec.far_plane)", has: "always" },
    { keys: ["inertia"], get: "Value(rec.inertia)", has: "always" },
];

const TASK_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["executionEnabled"],
        get: "rec.execution_enabled.has_value() ? Value(*rec.execution_enabled) : Value()",
        set: [
            "rec.execution_enabled =",
            "    is_nullish(value) ? std::nullopt : std::optional<bool>(truthy(value));",
        ],
        has: "always",
    },
    {
        keys: ["enabled"],
        get: "Value(rec.render_enabled)",
        set: ["rec.render_enabled = truthy(value);"],
        has: "always",
    },
];

const CLUSTERED_LIGHT_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["range"],
        get: "Value(rec.range)",
        set: ["rec.range = to_number(value);"],
        has: "always",
    },
    {
        keys: ["intensity"],
        get: "Value(rec.intensity)",
        set: ["rec.intensity = to_number(value);"],
        has: "always",
    },
    {
        keys: ["angle"],
        get: "Value(rec.angle)",
        set: ["rec.angle = to_number(value);"],
        has: "always",
    },
    {
        keys: ["position", "diffuse", "direction"],
        getBody: [
            'const int field = key == "position" ? 0 : (key == "diffuse" ? 1 : 2);',
            "return live_vec3_value(",
            "    std::tuple<WeakEngine, ClusteredLightHandle, int>{WeakEngine{engine}, handle, field},",
            "    [](const auto& env, std::size_t ax) -> double {",
            "        const auto& [w, h, fld] = env;",
            "        const auto& cl = clustered_light_at(*w, h);",
            "        const auto& v =",
            "            fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);",
            "        return v[ax];",
            "    },",
            "    [](const auto& env, std::size_t ax, double value) {",
            "        const auto& [w, h, fld] = env;",
            "        auto& cl = clustered_light_at(*w, h);",
            "        auto& v = fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);",
            "        v[ax] = value;",
            "    });",
        ],
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "const js::Tuple<3> v3{lanes[0], lanes[1], lanes[2]};",
            'if (key == "position")',
            "    rec.position = v3;",
            'else if (key == "diffuse")',
            "    rec.diffuse = v3;",
            "else",
            "    rec.direction = v3;",
        ],
        has: "always",
    },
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
        get: "Value(static_cast<double>(rec.swapchain || !rec.width ? engine.options.width : rec.width))",
        has: "always",
    },
    {
        keys: ["_height"],
        get: "Value(static_cast<double>(rec.swapchain || !rec.height ? engine.options.height : rec.height))",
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
        get: "Value(static_cast<double>(e.options.width))",
        has: "always",
    },
    {
        keys: ["height"],
        get: "Value(static_cast<double>(e.options.height))",
        has: "always",
    },
    {
        keys: ["format"],
        get: 'Value(std::string("bgra8unorm"))',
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
            "    [](auto& env, Value, js::Array<Value> args) -> Value {",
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

const LIGHT_PROPERTIES: readonly DynamicPropertyEntry[] = [
    {
        keys: ["range"],
        get: "Value(static_cast<double>(rec.range))",
        set: [
            "rec.range = static_cast<float>(to_number(value));",
            "rec.parameter_version += 1.0;",
        ],
        has: "always",
    },
    {
        keys: ["intensity"],
        get: "Value(rec.intensity)",
        set: [
            "rec.intensity = to_number(value);",
            "rec.parameter_version += 1.0;",
        ],
        has: "always",
    },
    {
        keys: ["position"],
        getBody: [
            "return live_vec3_value(",
            "    std::pair<WeakEngine, LightHandle>{WeakEngine{engine}, handle},",
            "    [](const auto& env, std::size_t ax) -> double {",
            "        const auto& p = handle_at(env.first->lights, env.second).position;",
            "        return static_cast<double>(ax == 0 ? p.x : ax == 1 ? p.y : p.z);",
            "    },",
            "    [](const auto& env, std::size_t ax, double value) {",
            "        auto& lr = handle_at(env.first->lights, env.second);",
            "        const float v = static_cast<float>(value);",
            "        if (ax == 0)",
            "            lr.position.x = v;",
            "        else if (ax == 1)",
            "            lr.position.y = v;",
            "        else",
            "            lr.position.z = v;",
            "        lr.parameter_version += 1.0;",
            "    });",
        ],
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "rec.position = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "                    static_cast<float>(lanes[2])};",
            "rec.parameter_version += 1.0;",
        ],
        has: "always",
    },
    {
        keys: ["direction"],
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "rec.direction = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "                     static_cast<float>(lanes[2])};",
            "rec.parameter_version += 1.0;",
        ],
    },
    {
        keys: ["diffuse"],
        get: "make_array({Value(rec.diffuse_color.r), Value(rec.diffuse_color.g), Value(rec.diffuse_color.b)})",
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "rec.diffuse_color = Color3d{lanes[0], lanes[1], lanes[2]};",
            "rec.parameter_version += 1.0;",
        ],
        has: "always",
    },
    {
        keys: ["specular"],
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "rec.specular_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "                            static_cast<float>(lanes[2])};",
            "rec.parameter_version += 1.0;",
        ],
    },
    {
        keys: ["groundColor"],
        set: [
            "const auto lanes = tuple_numbers(value, 3);",
            "rec.ground_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),",
            "                          static_cast<float>(lanes[2])};",
            "rec.parameter_version += 1.0;",
        ],
    },
    { keys: ["children"], get: "Value(Array<Value>{})" },
    {
        keys: ["_gpu", "material", "skeleton", "thinInstances", "metadata"],
        get: "Value()",
    },
    { keys: ["name"], get: "Value(std::string())" },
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
    { keys: ["style"], get: "box_engine(ui)", has: "always" },
    {
        keys: ["parentElement", "parentNode"],
        getBody: [
            "const auto* rec = handle_find(ui_engine.ui_elements, ui);",
            "if (!rec)",
            "    return Value(Null{});",
            "const UiElementHandle parent = ui_tree_parent(*rec);",
            "return parent.value != invalid_handle ? box_engine(parent) : Value(Null{});",
        ],
        has: "always",
    },
    {
        keys: ["children", "childNodes"],
        getBody: [
            'const bool elements_only = (key == "children");',
            "Array<Value> out;",
            "if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {",
            "    for (const UiElementHandle child : rec->children) {",
            "        if (const auto* child_rec = handle_find(ui_engine.ui_elements, child);",
            '            child_rec && (!elements_only || child_rec->tag != "#text"))',
            "            out.push_back(box_engine(child));",
            "    }",
            "}",
            "return Value(std::move(out));",
        ],
        has: "always",
    },
    {
        keys: [
            "firstChild",
            "lastChild",
            "firstElementChild",
            "lastElementChild",
        ],
        getBody: [
            'const bool elements_only = (key == "firstElementChild" || key == "lastElementChild");',
            'const bool from_end = (key == "lastChild" || key == "lastElementChild");',
            "if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {",
            "    const auto& kids = rec->children;",
            "    for (std::size_t step = 0; step < kids.size(); ++step) {",
            "        const UiElementHandle child = kids[from_end ? (kids.size() - 1 - step) : step];",
            "        if (const auto* child_rec = handle_find(ui_engine.ui_elements, child);",
            '            child_rec && (!elements_only || child_rec->tag != "#text"))',
            "            return box_engine(child);",
            "    }",
            "}",
            "return Value(Null{});",
        ],
        has: "always",
    },
    {
        keys: [
            "nextSibling",
            "previousSibling",
            "nextElementSibling",
            "previousElementSibling",
        ],
        getBody: [
            'const bool elements_only = (key == "nextElementSibling" || key == "previousElementSibling");',
            'const bool forward = (key == "nextSibling" || key == "nextElementSibling");',
            "if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {",
            "    const UiElementHandle parent = ui_tree_parent(*rec);",
            "    if (const auto* parent_rec = handle_find(ui_engine.ui_elements, parent)) {",
            "        const auto& kids = parent_rec->children;",
            "        for (std::size_t i = 0; i < kids.size(); ++i) {",
            "            if (kids[i] != ui)",
            "                continue;",
            "            if (forward) {",
            "                for (std::size_t j = i + 1; j < kids.size(); ++j) {",
            "                    if (const auto* sib = handle_find(ui_engine.ui_elements, kids[j]);",
            '                        sib && (!elements_only || sib->tag != "#text"))',
            "                        return box_engine(kids[j]);",
            "                }",
            "            } else {",
            "                for (std::size_t j = i; j > 0; --j) {",
            "                    if (const auto* sib = handle_find(ui_engine.ui_elements, kids[j - 1]);",
            '                        sib && (!elements_only || sib->tag != "#text"))',
            "                        return box_engine(kids[j - 1]);",
            "                }",
            "            }",
            "            break;",
            "        }",
            "    }",
            "}",
            "return Value(Null{});",
        ],
        has: "always",
    },
    {
        keys: ["nodeType"],
        getBody: [
            "const auto* rec = handle_find(ui_engine.ui_elements, ui);",
            'return Value(rec && rec->tag == "#text" ? 3.0 : 1.0);',
        ],
        has: "always",
    },
    {
        keys: ["setPointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    dom_set_pointer_capture(dom_target_value(*target_engine, DomEventTarget::node(ui.value)),",
            "                            to_number(argument(args, 0)));",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["releasePointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    dom_release_pointer_capture(",
            "        dom_target_value(*target_engine, DomEventTarget::node(ui.value)),",
            "        to_number(argument(args, 0)));",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["hasPointerCapture"],
        guard: "BBLITE_HAS_DOM_INPUT",
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    return Value(dom_has_pointer_capture(",
            "        dom_target_value(*target_engine, DomEventTarget::node(ui.value)),",
            "        to_number(argument(args, 0))));",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["focus"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value>) -> Value {",
            "    ui_focus(*target_engine, ui);",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["blur"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value>) -> Value {",
            "    ui_blur(*target_engine, ui);",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["getAttribute"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    const std::string name = to_string(argument(args, 0));",
            "    return ui_has_attribute(*target_engine, ui, name)",
            "               ? Value(ui_get_attribute(*target_engine, ui, name))",
            "               : Value(Null{});",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["setAttribute"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    ui_set_attribute(*target_engine, ui, to_string(argument(args, 0)),",
            "                     to_string(argument(args, 1)));",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["removeAttribute"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    ui_remove_attribute(*target_engine, ui, to_string(argument(args, 0)));",
            "    return Value();",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["hasAttribute"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    return Value(ui_has_attribute(*target_engine, ui, to_string(argument(args, 0))));",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["contains"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value> args) -> Value {",
            "    const Value other = argument(args, 0);",
            "    const auto* obj = other.get_if<EngineObject>();",
            "    const auto child = obj ? ui_handle_of(*obj) : std::nullopt;",
            "    return Value(child.has_value() && ui_contains(*target_engine, ui, *child));",
            "});",
        ],
        has: "always",
    },
    {
        keys: ["width", "height"],
        getBody: [
            "if (engine.ir_realm_canvas && engine.ir_realm_canvas->value == ui.value)",
            '    return Value(static_cast<double>(key == "width" ? engine.options.width',
            "                                                    : engine.options.height));",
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
    {
        keys: ["clientWidth", "clientHeight"],
        getBody: [
            "const auto r = ui_get_client_rect(ui_engine, ui);",
            'return Value(key == "clientWidth" ? r.width : r.height);',
        ],
        has: "always",
    },
    {
        keys: ["getBoundingClientRect"],
        getBody: [
            "Engine* target_engine = &ui_engine;",
            "return ir::native_function([target_engine, ui](Array<Value>) -> Value {",
            "    const auto r = ui_get_client_rect(*target_engine, ui);",
            "    static const Shape& rect_shape =",
            '        Shape::literal({"left", "top", "right", "bottom", "width", "height", "x", "y"});',
            "    return make_object(rect_shape,",
            "                       {Value(r.left), Value(r.top), Value(r.left + r.bounding_width),",
            "                        Value(r.top + r.bounding_height), Value(r.bounding_width),",
            "                        Value(r.bounding_height), Value(r.left), Value(r.top)});",
            "});",
        ],
        has: "always",
    },
];

function keyCondition(keys: readonly string[]): string {
    return keys.map((k) => `key == ${stringLiteral(k)}`).join(" || ");
}

function renderKeyLookupFn(name: string, keys: readonly string[]): string {
    const entries = keys.map((k) => stringLiteral(k)).join(", ");
    return [
        `[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool ${name}(std::string_view key) {`,
        `    static constexpr std::array<std::string_view, ${keys.length}> kKeys{{${entries}}};`,
        "    for (const std::string_view candidate : kKeys)",
        "        if (key == candidate)",
        "            return true;",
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
    const materialAlwaysHas = alwaysHasKeys(MATERIAL_PROPERTIES);
    const materialCondHas = MATERIAL_PROPERTIES.filter(
        (
            p,
        ): p is DynamicPropertyEntry & {
            readonly has: { readonly when: string };
        } => typeof p.has === "object",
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
        renderKeyLookupFn("loaded_light_has_own", [
            "lightType",
            ...alwaysHasKeys(LIGHT_PROPERTIES),
        ]),
        "",
        // ThinInstancePoolData
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>",
        "thin_instance_pool_get(const ThinInstancePoolData& pool, std::string_view key) {",
        ...renderGetBranches(THIN_INSTANCE_POOL_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "thin_instance_pool_has",
            alwaysHasKeys(THIN_INSTANCE_POOL_PROPERTIES),
        ),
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
        "camera_get(const Engine& engine, CameraHandle handle, std::string_view key) {",
        "    const auto& rec = handle_at(engine.cameras, handle);",
        ...renderGetBranches(CAMERA_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn("camera_has", alwaysHasKeys(CAMERA_PROPERTIES)),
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
        "    const auto& rec = clustered_light_at(engine, handle);",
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
        renderKeyLookupFn(
            "clustered_light_has",
            alwaysHasKeys(CLUSTERED_LIGHT_PROPERTIES),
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
        renderKeyLookupFn("material_has_always", materialAlwaysHas),
        "",
        "[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool material_has(const Engine& engine, MaterialHandle handle,",
        "                                                        std::string_view key) {",
        "    if (material_has_always(key))",
        "        return true;",
        "    const MaterialRecord& rec = handle_at(engine.materials, handle);",
        ...materialCondHas.flatMap((entry) => [
            `    if (${keyCondition(entry.keys)})`,
            `        return ${entry.has.when};`,
        ]),
        "    return false;",
        "}",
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
        "ui_element_get(Engine& engine, UiElementHandle ui, std::string_view key) {",
        "    Engine& ui_engine = ui_document_engine(engine);",
        ...renderGetBranches(UI_ELEMENT_PROPERTIES),
        "    return std::nullopt;",
        "}",
        "",
        renderKeyLookupFn(
            "ui_element_has",
            alwaysHasKeys(UI_ELEMENT_PROPERTIES),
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
