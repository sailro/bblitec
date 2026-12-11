#pragma once

#include <bblite/features/has_frame_graph_renderer.hpp>
#include <bblite/ir_engine.hpp>

namespace bbl::ir::detail {

/** The scene node an engine object is, where it is one. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<SceneNodeHandle>
scene_node_of(const EngineObject& object) {
    if (const auto* scene_node = object.get_if<SceneNodeHandle>())
        return *scene_node;
    if (const auto* mesh = object.get_if<MeshHandle>())
        return SceneNodeHandle(*mesh);
    if (const auto* node = object.get_if<TransformNodeHandle>())
        return SceneNodeHandle(*node);
    if (const auto* asset = object.get_if<AssetHandle>())
        return SceneNodeHandle(*asset);
    if (const auto* light = object.get_if<LightHandle>())
        return SceneNodeHandle(*light);
    return std::nullopt;
}

/** A scene node's name: a mesh's, a transform node's, an imported root's own node's, or a light's. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_name(Engine& engine, const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return Value(handle_at(engine.meshes, *mesh).name);
    if (const auto* transform = std::get_if<TransformNodeHandle>(&node))
        return Value(handle_at(engine.transform_nodes, *transform).name);
    if (std::holds_alternative<LightHandle>(node))
        return Value(std::string());
    const AssetRecord& asset = engine.assets.at(std::get<AssetHandle>(node).value);
    if (asset.root_node.value == invalid_handle)
        return std::nullopt;
    return Value(handle_at(engine.transform_nodes, asset.root_node).name);
}

/**
 * A glTF punctual light or scene light handle's dynamic reads: scene-node keys
 * plus live light parameters (`range`, `intensity`, `position`, `diffuse`).
 */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
loaded_light_get(Engine& engine, LightHandle handle, std::string_view key) {
    const auto& rec = handle_at(engine.lights, handle);
    if (key == "range")
        return Value(static_cast<double>(rec.range));
    if (key == "intensity")
        return Value(rec.intensity);
    if (key == "position") {
        Value out = make_literal();
        const WeakEngine owner{engine};
        constexpr std::array<const char*, 3> idx_keys{"0", "1", "2"};
        constexpr std::array<const char*, 3> xyz_keys{"x", "y", "z"};
        for (std::size_t axis = 0; axis < 3; ++axis) {
            auto getter = Value(Function(js::make_closure(
                std::tuple<WeakEngine, LightHandle, std::size_t>{owner, handle, axis},
                [](auto& env, Value, js::Array<Value>) -> Value {
                    const auto& [w, h, ax] = env;
                    const auto& p = handle_at(w->lights, h).position;
                    return Value(static_cast<double>(ax == 0 ? p.x : ax == 1 ? p.y : p.z));
                })));
            auto setter = Value(Function(js::make_closure(
                std::tuple<WeakEngine, LightHandle, std::size_t>{owner, handle, axis},
                [](auto& env, Value, js::Array<Value> args) -> Value {
                    const auto& [w, h, ax] = env;
                    auto& lr = handle_at(w->lights, h);
                    const float v = static_cast<float>(to_number(argument(args, 0)));
                    if (ax == 0)
                        lr.position.x = v;
                    else if (ax == 1)
                        lr.position.y = v;
                    else
                        lr.position.z = v;
                    lr.parameter_version += 1.0;
                    return Value();
                })));
            define_accessor(out, idx_keys[axis], getter, setter);
            define_accessor(out, xyz_keys[axis], getter, setter);
        }
        return out;
    }
    if (key == "diffuse")
        return make_array(
            {Value(rec.diffuse_color.r), Value(rec.diffuse_color.g), Value(rec.diffuse_color.b)});
    if (key == "children")
        return Value(Array<Value>{});
    if (key == "_gpu" || key == "material" || key == "skeleton" || key == "thinInstances" ||
        key == "metadata")
        return Value();
    if (key == "name")
        return Value(std::string());
    return std::nullopt;
}

/**
 * A thin-instance pool's members (thin-instance.ts): its `matrices`, `colors`,
 * `_capacity`, `_gpuBuffer`, `_colorGpuBuffer`, and active `count`.
 */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
thin_instance_pool_get(const ThinInstancePoolData& pool, std::string_view key) {
    if (key == "matrices") {
        if (const auto* matrices = std::get_if<js::F32Array>(&pool.matrices))
            return typed_value(*matrices);
        return typed_value(std::get<js::F64Array>(pool.matrices));
    }
    if (key == "colors")
        return pool.colors ? typed_value(*pool.colors) : Value(Null{});
    if (key == "count")
        return Value(pool.count);
    if (key == "_capacity")
        return Value(pool.capacity);
    if (key == "_gpuBuffer" || key == "_colorGpuBuffer")
        return Value();
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::vector<std::string>
material_keys(const Engine& engine, MaterialHandle handle) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    std::vector<std::string> out{"name", "baseColorFactor", "alphaBlend", "alpha", "doubleSided"};
    if (rec.source_albedo_texture.has_value())
        out.emplace_back("baseColorTexture");
    if (rec.source_emissive_texture.has_value())
        out.emplace_back("emissiveTexture");
    if (rec.has_alpha_cutoff)
        out.emplace_back("alphaCutOff");
    return out;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
material_get(const Engine& engine, MaterialHandle handle, std::string_view key) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name")
        return Value(rec.name);
    if (key == "baseColorTexture")
        return rec.source_albedo_texture ? box_engine(*rec.source_albedo_texture) : Value();
    if (key == "emissiveTexture")
        return rec.source_emissive_texture ? box_engine(*rec.source_emissive_texture) : Value();
    if (key == "baseColorFactor") {
        if (rec.source_base_color_factor && rec.source_base_color_factor->size() >= 4) {
            const auto& f = *rec.source_base_color_factor;
            return make_array({Value(f[0]), Value(f[1]), Value(f[2]), Value(f[3])});
        }
        return make_array({Value(static_cast<double>(rec.base_color_factor.r)),
                           Value(static_cast<double>(rec.base_color_factor.g)),
                           Value(static_cast<double>(rec.base_color_factor.b)),
                           Value(static_cast<double>(rec.base_color_factor.a))});
    }
    if (key == "alphaBlend")
        return Value(rec.alpha_mode == MaterialAlphaMode::blend);
    if (key == "alphaCutOff")
        return rec.has_alpha_cutoff ? Value(static_cast<double>(rec.alpha_cutoff)) : Value();
    if (key == "alpha")
        return Value(static_cast<double>(rec.alpha));
    if (key == "doubleSided")
        return Value(rec.double_sided);
    if (key == "type")
        return Value(std::string(rec.shader_material     ? "shader"
                                 : rec.standard_material ? "standard"
                                                         : "pbr"));
    if (key == "plugins")
        return Value();
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool material_has(const Engine& engine, MaterialHandle handle,
                                                        std::string_view key) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name" || key == "baseColorFactor" || key == "alphaBlend" || key == "alpha" ||
        key == "doubleSided" || key == "type")
        return true;
    if (key == "baseColorTexture")
        return rec.source_albedo_texture.has_value();
    if (key == "emissiveTexture")
        return rec.source_emissive_texture.has_value();
    if (key == "alphaCutOff")
        return rec.has_alpha_cutoff;
    return false;
}

BBLITE_IR_ENGINE_INLINE bool material_set(Engine& engine, MaterialHandle handle,
                                          std::string_view key, const Value& value) {
    MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name") {
        rec.name = to_string(value);
        return true;
    }
    if (key == "alpha") {
        rec.alpha = static_cast<float>(to_number(value));
        ++rec.ubo_version;
        return true;
    }
    if (key == "doubleSided") {
        rec.double_sided = truthy(value);
        rec.source_double_sided = rec.double_sided;
        return true;
    }
    if (key == "alphaBlend") {
        rec.alpha_mode = truthy(value)          ? MaterialAlphaMode::blend
                         : rec.has_alpha_cutoff ? MaterialAlphaMode::mask
                                                : MaterialAlphaMode::opaque;
        return true;
    }
    if (key == "alphaCutOff") {
        if (is_nullish(value)) {
            rec.has_alpha_cutoff = false;
            if (rec.alpha_mode == MaterialAlphaMode::mask)
                rec.alpha_mode = MaterialAlphaMode::opaque;
        } else {
            rec.has_alpha_cutoff = true;
            rec.alpha_cutoff = static_cast<float>(to_number(value));
            if (rec.alpha_mode == MaterialAlphaMode::opaque)
                rec.alpha_mode = MaterialAlphaMode::mask;
        }
        ++rec.ubo_version;
        return true;
    }
    if (key == "baseColorFactor") {
        if (!is_nullish(value)) {
            const auto lanes = tuple_numbers(value, 4);
            rec.base_color_factor =
                Color4{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                       static_cast<float>(lanes[2]), static_cast<float>(lanes[3])};
            rec.source_base_color_factor = std::make_shared<std::vector<double>>(
                std::initializer_list<double>{lanes[0], lanes[1], lanes[2], lanes[3]});
            rec.base_color_factor_written = true;
            ++rec.ubo_version;
        }
        return true;
    }
    if (key == "baseColorTexture") {
        if (is_nullish(value)) {
            rec.source_albedo_texture.reset();
            rec.has_public_base_color_texture = false;
        } else if (const auto tex = engine_handle_if<StoredTexture>(value)) {
            rec.source_albedo_texture = *tex;
            rec.has_public_base_color_texture = true;
        }
        return true;
    }
    if (key == "emissiveTexture") {
        if (is_nullish(value)) {
            rec.source_emissive_texture.reset();
        } else if (const auto tex = engine_handle_if<StoredTexture>(value)) {
            rec.source_emissive_texture = *tex;
        }
        return true;
    }
    if (key == "plugins")
        return true;
    return false;
}

#if BBLITE_HAS_UI
[[nodiscard]] BBLITE_IR_ENGINE_INLINE Engine& ui_document_engine(Engine& fallback) {
#if BBLITE_WORKERS
    static_cast<void>(fallback);
    return pal::window_document_engine();
#else
    return fallback;
#endif
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<UiElementHandle>
ui_handle_of(const EngineObject& object) {
    if (const auto* ui = object.get_if<UiElementHandle>())
        return *ui;
    return HandleUnion<UiElementHandle>::widen(object);
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
ui_element_get(Engine& engine, UiElementHandle ui, std::string_view key) {
    Engine& ui_engine = ui_document_engine(engine);
    if (key == "id")
        return Value(ui_get_attribute(ui_engine, ui, "id"));
    if (key == "className")
        return Value(ui_get_attribute(ui_engine, ui, "class"));
    if (key == "tagName" || key == "nodeName") {
        std::string tag = ui_tag_name(ui_engine, ui);
        if (!tag.empty() && tag.front() != '#') {
            for (char& ch : tag) {
                if (ch >= 'a' && ch <= 'z')
                    ch = static_cast<char>(ch - 'a' + 'A');
            }
        }
        return Value(std::move(tag));
    }
    if (key == "textContent" || key == "innerText")
        return Value(ui_text_content(ui_engine, ui));
    if (key == "value")
        return Value(ui_get_form_value(ui_engine, ui));
    if (key == "checked")
        return Value(ui_get_checked(ui_engine, ui));
    if (key == "disabled")
        return Value(ui_has_attribute(ui_engine, ui, "disabled"));
    if (key == "hidden")
        return Value(ui_has_attribute(ui_engine, ui, "hidden"));
    if (key == "readOnly")
        return Value(ui_has_attribute(ui_engine, ui, "readonly"));
    if (key == "title" || key == "placeholder" || key == "src" || key == "href" || key == "alt" ||
        key == "type" || key == "name")
        return Value(ui_get_attribute(ui_engine, ui, key));
    if (key == "ariaLabel")
        return Value(ui_get_attribute(ui_engine, ui, "aria-label"));
    if (key == "isConnected")
        return Value(ui_is_connected(ui_engine, ui));
    if (key == "isContentEditable")
        return Value(ui_is_content_editable(ui_engine, ui));
    if (key == "scrollLeft")
        return Value(ui_scroll_offset(ui_engine, ui, true));
    if (key == "scrollTop")
        return Value(ui_scroll_offset(ui_engine, ui, false));
    if (key == "style")
        return box_engine(ui);
    if (key == "parentElement" || key == "parentNode") {
        const auto* rec = handle_find(ui_engine.ui_elements, ui);
        if (!rec)
            return Value(Null{});
        const UiElementHandle parent = ui_tree_parent(*rec);
        return parent.value != invalid_handle ? box_engine(parent) : Value(Null{});
    }
    if (key == "children" || key == "childNodes") {
        const bool elements_only = (key == "children");
        Array<Value> out;
        if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {
            for (const UiElementHandle child : rec->children) {
                if (const auto* child_rec = handle_find(ui_engine.ui_elements, child);
                    child_rec && (!elements_only || child_rec->tag != "#text"))
                    out.push_back(box_engine(child));
            }
        }
        return Value(std::move(out));
    }
    if (key == "firstChild" || key == "lastChild" || key == "firstElementChild" ||
        key == "lastElementChild") {
        const bool elements_only = (key == "firstElementChild" || key == "lastElementChild");
        const bool from_end = (key == "lastChild" || key == "lastElementChild");
        if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {
            const auto& kids = rec->children;
            for (std::size_t step = 0; step < kids.size(); ++step) {
                const UiElementHandle child = kids[from_end ? (kids.size() - 1 - step) : step];
                if (const auto* child_rec = handle_find(ui_engine.ui_elements, child);
                    child_rec && (!elements_only || child_rec->tag != "#text"))
                    return box_engine(child);
            }
        }
        return Value(Null{});
    }
    if (key == "nextSibling" || key == "previousSibling" || key == "nextElementSibling" ||
        key == "previousElementSibling") {
        const bool elements_only = (key == "nextElementSibling" || key == "previousElementSibling");
        const bool forward = (key == "nextSibling" || key == "nextElementSibling");
        if (const auto* rec = handle_find(ui_engine.ui_elements, ui)) {
            const UiElementHandle parent = ui_tree_parent(*rec);
            if (const auto* parent_rec = handle_find(ui_engine.ui_elements, parent)) {
                const auto& kids = parent_rec->children;
                for (std::size_t i = 0; i < kids.size(); ++i) {
                    if (kids[i] != ui)
                        continue;
                    if (forward) {
                        for (std::size_t j = i + 1; j < kids.size(); ++j) {
                            if (const auto* sib = handle_find(ui_engine.ui_elements, kids[j]);
                                sib && (!elements_only || sib->tag != "#text"))
                                return box_engine(kids[j]);
                        }
                    } else {
                        for (std::size_t j = i; j > 0; --j) {
                            if (const auto* sib = handle_find(ui_engine.ui_elements, kids[j - 1]);
                                sib && (!elements_only || sib->tag != "#text"))
                                return box_engine(kids[j - 1]);
                        }
                    }
                    break;
                }
            }
        }
        return Value(Null{});
    }
    if (key == "nodeType") {
        const auto* rec = handle_find(ui_engine.ui_elements, ui);
        return Value(rec && rec->tag == "#text" ? 3.0 : 1.0);
    }
    if (key == "isConnected")
        return Value(ui_is_connected(ui_engine, ui));
#if BBLITE_HAS_DOM_INPUT
    if (key == "setPointerCapture") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            dom_set_pointer_capture(dom_target_value(*target_engine, DomEventTarget::node(ui.value)),
                                    to_number(argument(args, 0)));
            return Value();
        });
    }
    if (key == "releasePointerCapture") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            dom_release_pointer_capture(
                dom_target_value(*target_engine, DomEventTarget::node(ui.value)),
                to_number(argument(args, 0)));
            return Value();
        });
    }
    if (key == "hasPointerCapture") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            return Value(dom_has_pointer_capture(
                dom_target_value(*target_engine, DomEventTarget::node(ui.value)),
                to_number(argument(args, 0))));
        });
    }
#endif
    if (key == "focus") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value>) -> Value {
            ui_focus(*target_engine, ui);
            return Value();
        });
    }
    if (key == "blur") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value>) -> Value {
            ui_blur(*target_engine, ui);
            return Value();
        });
    }
    if (key == "getAttribute") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            const std::string name = to_string(argument(args, 0));
            return ui_has_attribute(*target_engine, ui, name)
                       ? Value(ui_get_attribute(*target_engine, ui, name))
                       : Value(Null{});
        });
    }
    if (key == "setAttribute") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            ui_set_attribute(*target_engine, ui, to_string(argument(args, 0)),
                             to_string(argument(args, 1)));
            return Value();
        });
    }
    if (key == "removeAttribute") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            ui_remove_attribute(*target_engine, ui, to_string(argument(args, 0)));
            return Value();
        });
    }
    if (key == "hasAttribute") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            return Value(ui_has_attribute(*target_engine, ui, to_string(argument(args, 0))));
        });
    }
    if (key == "contains") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value> args) -> Value {
            const Value other = argument(args, 0);
            const auto* obj = other.get_if<EngineObject>();
            const auto child = obj ? ui_handle_of(*obj) : std::nullopt;
            return Value(child.has_value() && ui_contains(*target_engine, ui, *child));
        });
    }
    if (key == "width" || key == "height") {
        if (engine.ir_realm_canvas && engine.ir_realm_canvas->value == ui.value)
            return Value(static_cast<double>(key == "width" ? engine.options.width
                                                            : engine.options.height));
        const auto* rec = handle_find(ui_engine.ui_elements, ui);
        if (!rec)
            return std::nullopt;
        if (ui_engine.ui_gpu_canvas_size && rec->external_gpu_canvas) {
            const auto [w, h] = ui_engine.ui_gpu_canvas_size(ui_engine, ui);
            return Value(key == "width" ? w : h);
        }
        if (rec->tag == "canvas") {
            const double value =
                rec->canvas ? (key == "width" ? rec->canvas->width : rec->canvas->height)
                            : (key == "width" ? 300.0 : 150.0);
            return Value(value);
        }
        return std::nullopt;
    }
    if (key == "clientWidth" || key == "clientHeight") {
        const auto r = ui_get_client_rect(ui_engine, ui);
        return Value(key == "clientWidth" ? r.width : r.height);
    }
    if (key == "getBoundingClientRect") {
        Engine* target_engine = &ui_engine;
        return ir::native_function([target_engine, ui](Array<Value>) -> Value {
            const auto r = ui_get_client_rect(*target_engine, ui);
            static const Shape& rect_shape =
                Shape::literal({"left", "top", "right", "bottom", "width", "height", "x", "y"});
            return make_object(rect_shape,
                               {Value(r.left), Value(r.top), Value(r.left + r.width),
                                Value(r.top + r.height), Value(r.width), Value(r.height),
                                Value(r.left), Value(r.top)});
        });
    }
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool ui_element_has(std::string_view key) {
    return key == "id" || key == "className" || key == "tagName" || key == "nodeName" ||
           key == "textContent" || key == "innerText" || key == "innerHTML" || key == "value" ||
           key == "checked" || key == "disabled" || key == "hidden" || key == "readOnly" ||
           key == "title" || key == "placeholder" || key == "src" || key == "href" ||
           key == "alt" || key == "type" || key == "name" || key == "ariaLabel" ||
           key == "tabIndex" || key == "isConnected" || key == "isContentEditable" ||
           key == "scrollLeft" || key == "scrollTop" || key == "style" ||
           key == "parentElement" || key == "parentNode" || key == "children" ||
           key == "childNodes" || key == "firstChild" || key == "lastChild" ||
           key == "firstElementChild" || key == "lastElementChild" || key == "nextSibling" ||
           key == "previousSibling" || key == "nextElementSibling" ||
           key == "previousElementSibling" || key == "nodeType" ||
           key == "setPointerCapture" || key == "releasePointerCapture" ||
           key == "hasPointerCapture" || key == "focus" || key == "blur" ||
           key == "getAttribute" || key == "setAttribute" || key == "removeAttribute" ||
           key == "hasAttribute" || key == "contains" || key == "getBoundingClientRect" ||
           key == "width" || key == "height" || key == "clientWidth" || key == "clientHeight";
}

BBLITE_IR_ENGINE_INLINE bool ui_element_set(Engine& engine, UiElementHandle ui,
                                            std::string_view key, const Value& value) {
    Engine& ui_engine = ui_document_engine(engine);
    if (key == "textContent" || key == "innerText") {
        ui_set_text(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));
        return true;
    }
    if (key == "innerHTML") {
        ui_set_inner_html(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));
        return true;
    }
    if (key == "value") {
        ui_set_form_value(ui_engine, ui, is_nullish(value) ? std::string{} : to_string(value));
        return true;
    }
    if (key == "checked") {
        ui_set_checked(ui_engine, ui, truthy(value));
        return true;
    }
    if (key == "disabled") {
        ui_set_boolean_attribute(ui_engine, ui, "disabled", truthy(value));
        return true;
    }
    if (key == "hidden") {
        ui_set_boolean_attribute(ui_engine, ui, "hidden", truthy(value));
        return true;
    }
    if (key == "readOnly") {
        ui_set_boolean_attribute(ui_engine, ui, "readonly", truthy(value));
        return true;
    }
    if (key == "className") {
        ui_set_attribute(ui_engine, ui, "class",
                         is_nullish(value) ? std::string{} : to_string(value));
        return true;
    }
    if (key == "ariaLabel") {
        if (is_nullish(value))
            ui_remove_attribute(ui_engine, ui, "aria-label");
        else
            ui_set_attribute(ui_engine, ui, "aria-label", to_string(value));
        return true;
    }
    if (key == "id" || key == "title" || key == "placeholder" || key == "src" || key == "href" ||
        key == "alt" || key == "type" || key == "name") {
        ui_set_attribute(ui_engine, ui, std::string(key),
                         is_nullish(value) ? std::string{} : to_string(value));
        return true;
    }
    if (key == "tabIndex") {
        ui_set_tab_index(ui_engine, ui, to_number(value));
        return true;
    }
    if (key == "scrollLeft") {
        ui_set_scroll_offset(ui_engine, ui, true, to_number(value));
        return true;
    }
    if (key == "scrollTop") {
        ui_set_scroll_offset(ui_engine, ui, false, to_number(value));
        return true;
    }
    // `element.style` aliases the element handle in retained UI; convert camelCase CSS keys.
    std::string css;
    css.reserve(key.size() + 4);
    for (const char ch : key) {
        if (ch >= 'A' && ch <= 'Z') {
            css.push_back('-');
            css.push_back(static_cast<char>(ch - 'A' + 'a'));
        } else {
            css.push_back(ch);
        }
    }
    ui_set_style_property(ui_engine, ui, std::move(css), to_string(value));
    return true;
}
#endif

[[nodiscard]] inline std::unordered_map<const void*, std::weak_ptr<Object>>&
mesh_parent_providers() {
    return js::realm_scratch<std::unordered_map<const void*, std::weak_ptr<Object>>>();
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE const void*
remember_mesh_parent_provider(const Value& parent) {
    if (const auto* obj = parent.get_if<ObjectRef>()) {
        const void* identity = obj->get();
        mesh_parent_providers()[identity] = *obj;
        return identity;
    }
    return nullptr;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_get(const EngineObject& object, std::string_view key) {
    if (const auto* pool = object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_get(**pool, key);
    if (const auto* tex = object.get_if<StoredTexture>()) {
        if (key == "width")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.width)); },
                              *tex);
        if (key == "height")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.height)); },
                              *tex);
        return std::nullopt;
    }
    if (const auto* picking = object.get_if<PickingInfo>()) {
        const auto vec3_opt = [](const std::optional<std::array<double, 3>>& v) -> Value {
            if (!v)
                return Value(Null{});
            return make_array({Value((*v)[0]), Value((*v)[1]), Value((*v)[2])});
        };
        if (key == "hit")
            return Value(picking->hit);
        if (key == "pickedMesh")
            return picked_node(*picking);
        if (key == "pickedPoint")
            return vec3_opt(picking->picked_point);
        if (key == "thinInstanceIndex")
            return Value(picking->thin_instance_index);
        if (key == "distance")
            return Value(picking->distance);
        if (key == "faceId")
            return Value(picking->face_id);
        if (key == "bu")
            return Value(picking->bu);
        if (key == "bv")
            return Value(picking->bv);
        if (key == "pickedNormal")
            return vec3_opt(picking->picked_normal);
        if (key == "pickedNormalWorld")
            return vec3_opt(picking->picked_normal_world);
        if (key == "pickedFaceNormal")
            return vec3_opt(picking->picked_face_normal);
        if (key == "pickedFaceNormalWorld")
            return vec3_opt(picking->picked_face_normal_world);
        if (key == "_normalsInvalid")
            return Value(picking->normals_invalid);
        if (key == "ray") {
            if (!picking->ray)
                return Value(Null{});
            static const Shape& ray_shape = Shape::literal({"origin", "direction", "length"});
            return make_object(
                ray_shape,
                {make_array({Value(picking->ray->origin[0]), Value(picking->ray->origin[1]),
                             Value(picking->ray->origin[2])}),
                 make_array({Value(picking->ray->direction[0]), Value(picking->ray->direction[1]),
                             Value(picking->ray->direction[2])}),
                 Value(picking->ray->length)});
        }
        return std::nullopt;
    }
    if (object.get_if<MeshGpu>()) {
        if (key == "positionBuffer" || key == "normalBuffer" || key == "uvBuffer" ||
            key == "uv2Buffer" || key == "tangentBuffer" || key == "colorBuffer" ||
            key == "indexBuffer") {
            return Value();
        }
        return std::nullopt;
    }
    if (const auto* gti = object.get_if<GpuTextureIdentity>()) {
        if (key == "format")
            return Value(std::string(gti->texels ? "rgba32float" : "rgba8unorm"));
        if (key == "width")
            return Value(gti->texels ? static_cast<double>(gti->texels->width) : 0.0);
        if (key == "height")
            return Value(gti->texels ? static_cast<double>(gti->texels->height) : 0.0);
        if (key == "mipLevelCount" || key == "depthOrArrayLayers" || key == "sampleCount")
            return Value(1.0);
        return std::nullopt;
    }
    if (const auto* sc = object.get_if<Scene>()) {
        if (key == "surface" && sc->engine)
            return box_engine(StoredEngine(*sc->engine));
        return std::nullopt;
    }
    if (const auto* se = object.get_if<StoredEngine>()) {
        auto& e = **se;
        if (key == "surface")
            return Value(true);
        if (key == "scRT") {
#if BBLITE_HAS_FRAME_GRAPH_RENDERER
            return box_engine(swapchain_render_target(e));
#else
            return e.swapchain_target.value != invalid_handle ? box_engine(e.swapchain_target)
                                                              : Value();
#endif
        }
        if (key == "canvas")
            return box_engine(engine_canvas(e));
        if (key == "width")
            return Value(static_cast<double>(e.options.width));
        if (key == "height")
            return Value(static_cast<double>(e.options.height));
        if (key == "format")
            return Value(std::string("bgra8unorm"));
        if (key == "_renderFn") {
            auto fn = engine_render_function(e);
            if (!fn)
                return Value(Null{});
            return Value(
                Function(js::make_closure(std::tuple<js::Callback<void(double)>>{std::move(fn)},
                                          [](auto& env, Value, js::Array<Value> args) -> Value {
                                              std::get<0>(env)(to_number(argument(args, 0)));
                                              return Value();
                                          })));
        }
        return std::nullopt;
    }
#if BBLITE_HAS_AUDIO
    if (const auto* ctx = object.get_if<pal::AudioContextHandle>()) {
        if (key == "setSinkId") {
            const pal::AudioContextHandle handle = *ctx;
            return ir::native_function([handle](Array<Value> args) -> Value {
                try {
                    pal::audio_set_sink_id(handle, to_string(argument(args, 0)));
                    return promise_resolve(Value());
                } catch (...) {
                    return promise_reject(caught(std::current_exception()));
                }
            });
        }
        return Value();
    }
#endif
    Engine* engine = reads_engine().try_get();
    if (engine) {
#if BBLITE_HAS_UI
        if (const auto ui = ui_handle_of(object)) {
            if (auto answered = ui_element_get(*engine, *ui, key))
                return answered;
        }
#if BBLITE_HAS_DOM_INPUT
        if (const auto* target = object.get_if<DomEventTargetValue>()) {
            if (key == "isContentEditable")
                return Value(target->target.kind == DomEventTargetKind::Window ||
                                     target->target.kind == DomEventTargetKind::Document
                                 ? false
                                 : dom_target_is_content_editable(*target));
        }
#endif
#endif
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_get(*engine, *mat, key);
        if (const auto* lh = object.get_if<LightHandle>())
            return loaded_light_get(*engine, *lh, key);
        if (const auto* clh = object.get_if<ClusteredLightHandle>()) {
            const auto& rec = clustered_light_at(*engine, *clh);
            if (key == "range")
                return Value(rec.range);
            if (key == "intensity")
                return Value(rec.intensity);
            if (key == "angle")
                return Value(rec.angle);
            if (key == "position" || key == "diffuse" || key == "direction") {
                const int field = key == "position" ? 0 : (key == "diffuse" ? 1 : 2);
                Value out = make_literal();
                const WeakEngine owner{*engine};
                const ClusteredLightHandle light = *clh;
                constexpr std::array<const char*, 3> idx_keys{"0", "1", "2"};
                constexpr std::array<const char*, 3> xyz_keys{"x", "y", "z"};
                for (std::size_t axis = 0; axis < 3; ++axis) {
                    auto getter = Value(Function(js::make_closure(
                        std::tuple<WeakEngine, ClusteredLightHandle, int, std::size_t>{owner, light,
                                                                                       field, axis},
                        [](auto& env, Value, js::Array<Value>) -> Value {
                            const auto& [w, h, fld, ax] = env;
                            const auto& cl = clustered_light_at(*w, h);
                            const auto& v =
                                fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);
                            return Value(v[ax]);
                        })));
                    auto setter = Value(Function(js::make_closure(
                        std::tuple<WeakEngine, ClusteredLightHandle, int, std::size_t>{owner, light,
                                                                                       field, axis},
                        [](auto& env, Value, js::Array<Value> args) -> Value {
                            const auto& [w, h, fld, ax] = env;
                            auto& cl = clustered_light_at(*w, h);
                            auto& v =
                                fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);
                            v[ax] = to_number(argument(args, 0));
                            return Value();
                        })));
                    define_accessor(out, idx_keys[axis], getter, setter);
                    define_accessor(out, xyz_keys[axis], getter, setter);
                }
                return out;
            }
            return std::nullopt;
        }
        if (const auto* ch = object.get_if<CameraHandle>()) {
            const auto& rec = handle_at(engine->cameras, *ch);
            if (key == "target" || key == "position") {
                const auto& v = key == "target" ? rec.target : rec.position;
                static const Shape& v3_shape = Shape::literal({"x", "y", "z", "0", "1", "2"});
                return make_object(v3_shape, {Value(v.x), Value(v.y), Value(v.z), Value(v.x),
                                              Value(v.y), Value(v.z)});
            }
            if (key == "alpha")
                return Value(rec.alpha);
            if (key == "beta")
                return Value(rec.beta);
            if (key == "radius")
                return Value(rec.radius);
            if (key == "fov")
                return Value(rec.fov);
            if (key == "minZ" || key == "near")
                return Value(rec.near_plane);
            if (key == "maxZ" || key == "far")
                return Value(rec.far_plane);
            if (key == "inertia")
                return Value(rec.inertia);
            return std::nullopt;
        }
        if (const auto* rth = object.get_if<RenderTargetHandle>()) {
            auto& rec = handle_at(engine->render_targets, *rth);
            if (key == "_colorTexture") {
                if (!rec.has_color || rec.retired)
                    return Value(Null{});
                if (rec.allocation == TargetAllocation::record)
                    return nullable_engine(render_target_color_texture(*engine, *rth));
                return box_engine(published_attachment(
                    *engine, rec.eager_color,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));
            }
            if (key == "_depthTexture") {
                if (!rec.has_depth || rec.retired)
                    return Value(Null{});
                return box_engine(published_attachment(
                    *engine, rec.eager_depth,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));
            }
            if (key == "_colorView") {
                if (!rec.has_color || rec.retired)
                    return Value(Null{});
                if (rec.allocation == TargetAllocation::record)
                    return nullable_engine(render_target_color_view_object(*engine, *rth));
                const auto tex = published_attachment(
                    *engine, rec.eager_color,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);
                return box_engine(GpuTextureView{tex, tex.object});
            }
            if (key == "_depthView") {
                if (!rec.has_depth || rec.retired)
                    return Value(Null{});
                const auto tex = published_attachment(
                    *engine, rec.eager_depth,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);
                return box_engine(GpuTextureView{tex, tex.object});
            }
            if (key == "_width")
                return Value(static_cast<double>(rec.swapchain || !rec.width ? engine->options.width
                                                                             : rec.width));
            if (key == "_height")
                return Value(static_cast<double>(
                    rec.swapchain || !rec.height ? engine->options.height : rec.height));
            return std::nullopt;
        }
        if (const auto* th = object.get_if<TaskHandle>()) {
            const auto& rec = handle_at(engine->frame_tasks, *th);
            if (key == "executionEnabled")
                return rec.execution_enabled.has_value() ? Value(*rec.execution_enabled) : Value();
            if (key == "enabled")
                return Value(rec.render_enabled);
            return std::nullopt;
        }
    }
    const auto node = scene_node_of(object);
    if (!engine || !node)
        return std::nullopt;
    if (const auto* lh = std::get_if<LightHandle>(&*node))
        return loaded_light_get(*engine, *lh, key);
    const auto* mesh = std::get_if<MeshHandle>(&*node);
#if BBLITE_SCENE_NODE_TRANSFORMS
    // The traversal the node helpers generate (`scene:node-hierarchy`).
    if (key == "children")
        return scene_node_children_value(*engine, *node);
    if (auto lane = scene_node_lane(*engine, *node, key))
        return lane;
#endif
    if (key == "parent") {
        if (mesh)
            return mesh_parent_value(*engine, *mesh);
        if (const auto* tn = std::get_if<TransformNodeHandle>(&*node)) {
            const auto& rec = handle_at(engine->transform_nodes, *tn);
            return rec.parent.value != invalid_handle ? box_engine(rec.parent) : Value(Null{});
        }
        return Value(Null{});
    }
    if (key == "_gpu")
        return mesh ? box_engine(MeshGpu{*mesh}) : Value();
    if (key == "material")
        return mesh ? box_engine(handle_at(engine->meshes, *mesh).material) : Value();
    // The pin's loader sets it on a skinned node's mesh; attachVat drops it.
    if (key == "skeleton")
        return mesh && handle_at(engine->meshes, *mesh).skeleton_attached
                   ? box_engine(MeshSkeleton{*mesh})
                   : Value();
    if (key == "name")
        return scene_node_name(*engine, *node);
    if (key == "metadata")
        return scene_node_metadata_value(*engine, *node);
    // A mesh's thin-instance pool, undefined until `setThinInstances` sets one.
    if (key == "thinInstances") {
        if (!mesh || !handle_at(engine->meshes, *mesh).thin_instances)
            return Value();
        return box_engine(handle_at(engine->meshes, *mesh).thin_instances);
    }
    if (mesh) {
        const auto& cs = handle_at(engine->meshes, *mesh).cpu_streams;
        if (key == "_cpuPositions")
            return cs && cs->positions ? typed_value(*cs->positions) : Value();
        if (key == "_cpuNormals")
            return cs && cs->normals ? typed_value(*cs->normals) : Value();
        if (key == "_cpuUvs")
            return cs && cs->uvs ? typed_value(*cs->uvs) : Value();
        if (key == "_cpuIndices")
            return cs && cs->indices ? typed_value(*cs->indices) : Value();
        if (key == "_cpuUv2s" || key == "_cpuTangents" || key == "_cpuColors" ||
            key == "_cpuGpuIndices")
            return Value();
    }
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool>
scene_node_has_key(bool mesh, std::string_view key) {
    if (key == "children" || key == "name" || key == "rotationQuaternion" || key == "parent")
        return true;
    if (key == "_gpu" || key == "material")
        return mesh;
    if (key == "lightType")
        return false;
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool>
scene_node_has(const EngineObject& object, std::string_view key) {
    if (object.get_if<StoredTexture>() || object.get_if<FileTexture>() ||
        object.get_if<PixelsTexture>() || object.get_if<SolidTexture>() ||
        object.get_if<RenderTexture>() || object.get_if<SpriteRenderTexture>() ||
        object.get_if<CsmReceiverTexture>())
        return key == "texture" || key == "view" || key == "sampler" || key == "width" ||
               key == "height";
    if (object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return key == "matrices" || key == "colors" || key == "count" || key == "_capacity" ||
               key == "_gpuBuffer" || key == "_colorGpuBuffer";
    if (object.get_if<PickingInfo>())
        return key == "hit" || key == "pickedMesh" || key == "pickedPoint" ||
               key == "thinInstanceIndex" || key == "distance" || key == "faceId" || key == "bu" ||
               key == "bv" || key == "pickedNormal" || key == "pickedNormalWorld" ||
               key == "pickedFaceNormal" || key == "pickedFaceNormalWorld" ||
               key == "_normalsInvalid" || key == "ray";
    if (object.get_if<Scene>())
        return key == "surface";
    if (object.get_if<StoredEngine>())
        return key == "surface" || key == "scRT" || key == "canvas" || key == "width" ||
               key == "height" || key == "format" || key == "_renderFn";
    if (object.get_if<CameraHandle>())
        return key == "target" || key == "position" || key == "alpha" || key == "beta" ||
               key == "radius" || key == "fov" || key == "minZ" || key == "near" ||
               key == "maxZ" || key == "far" || key == "inertia";
    if (object.get_if<RenderTargetHandle>())
        return key == "_colorTexture" || key == "_depthTexture" || key == "_colorView" ||
               key == "_depthView" || key == "_width" || key == "_height";
    if (object.get_if<TaskHandle>())
        return key == "executionEnabled" || key == "enabled";
    if (object.get_if<ClusteredLightHandle>())
        return key == "range" || key == "intensity" || key == "angle" || key == "position" ||
               key == "diffuse" || key == "direction";
#if BBLITE_HAS_AUDIO
    if (object.get_if<pal::AudioContextHandle>())
        return key == "setSinkId";
#endif
#if BBLITE_HAS_UI
    if (ui_handle_of(object))
        return ui_element_has(key);
#endif
    Engine* engine = reads_engine().try_get();
    if (engine) {
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_has(*engine, *mat, key);
        if (object.get_if<LightHandle>()) {
            if (key == "lightType" || key == "range" || key == "intensity" || key == "position" ||
                key == "diffuse")
                return true;
            if (key == "thinInstances" || key == "metadata")
                return false;
            return scene_node_has_key(false, key).value_or(false);
        }
    }
    const auto node = scene_node_of(object);
    if (!engine || !node) {
        if (const auto wh = engine_object_reads().worker_has)
            if (const auto answered = wh(object, key))
                return answered;
        return false;
    }
    if (key == "metadata")
        return scene_node_has_metadata(*engine, *node);
    if (key == "thinInstances") {
        const auto* mesh = std::get_if<MeshHandle>(&*node);
        return mesh && handle_at(engine->meshes, *mesh).thin_instances != nullptr;
    }
    return scene_node_has_key(std::holds_alternative<MeshHandle>(*node), key).value_or(false);
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<std::vector<std::string>>
scene_node_keys(const EngineObject& object) {
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return std::nullopt;
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_keys(*engine, *mat);
    return std::nullopt;
}

BBLITE_IR_ENGINE_INLINE bool scene_node_set(const EngineObject& object, std::string_view key,
                                            const Value& value) {
    if (const auto* se = object.get_if<StoredEngine>()) {
        if (key == "_renderFn") {
            auto& e = **se;
            if (is_nullish(value)) {
                set_engine_render_function(e, {});
            } else {
                set_engine_render_function(
                    e, js::Callback<void(double)>(
                           [cb = ProgramCallback<double>{value}](double now) { cb(now); }));
            }
            return true;
        }
        return false;
    }
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return false;
    if (const auto* th = object.get_if<TaskHandle>()) {
        auto& rec = handle_at(engine->frame_tasks, *th);
        if (key == "executionEnabled") {
            rec.execution_enabled =
                is_nullish(value) ? std::nullopt : std::optional<bool>(truthy(value));
            return true;
        }
        if (key == "enabled") {
            rec.render_enabled = truthy(value);
            return true;
        }
        return false;
    }
    if (const auto* clh = object.get_if<ClusteredLightHandle>()) {
        auto& rec = clustered_light_at(*engine, *clh);
        if (key == "position") {
            const auto lanes = tuple_numbers(value, 3);
            rec.position = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "diffuse") {
            const auto lanes = tuple_numbers(value, 3);
            rec.diffuse = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "direction") {
            const auto lanes = tuple_numbers(value, 3);
            rec.direction = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "range") {
            rec.range = to_number(value);
            return true;
        }
        if (key == "intensity") {
            rec.intensity = to_number(value);
            return true;
        }
        if (key == "angle") {
            rec.angle = to_number(value);
            return true;
        }
        return false;
    }
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_set(*engine, *mat, key, value);
#if BBLITE_HAS_UI
    if (const auto ui = ui_handle_of(object))
        return ui_element_set(*engine, *ui, key, value);
#endif
    const auto node = scene_node_of(object);
    if (!node)
        return false;
    if (const auto* lh = std::get_if<LightHandle>(&*node)) {
        auto& rec = handle_at(engine->lights, *lh);
        if (key == "position") {
            const auto lanes = tuple_numbers(value, 3);
            rec.position = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "direction") {
            const auto lanes = tuple_numbers(value, 3);
            rec.direction = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                 static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "diffuse") {
            const auto lanes = tuple_numbers(value, 3);
            rec.diffuse_color = Color3d{lanes[0], lanes[1], lanes[2]};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "specular") {
            const auto lanes = tuple_numbers(value, 3);
            rec.specular_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                        static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "groundColor") {
            const auto lanes = tuple_numbers(value, 3);
            rec.ground_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                      static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "range") {
            rec.range = static_cast<float>(to_number(value));
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "intensity") {
            rec.intensity = to_number(value);
            rec.parameter_version += 1.0;
            return true;
        }
        return false;
    }
#if BBLITE_SCENE_NODE_TRANSFORMS
    if (key == "position" || key == "rotation" || key == "scaling") {
        const auto lanes = tuple_numbers(value, 3);
        const Vec3d v3{lanes[0], lanes[1], lanes[2]};
        if (key == "position") {
            set_scene_node_position_component(*engine, *node, 0, v3.x);
            set_scene_node_position_component(*engine, *node, 1, v3.y);
            set_scene_node_position_component(*engine, *node, 2, v3.z);
        } else if (key == "rotation") {
            set_scene_node_rotation_component(*engine, *node, 0, static_cast<float>(v3.x));
            set_scene_node_rotation_component(*engine, *node, 1, static_cast<float>(v3.y));
            set_scene_node_rotation_component(*engine, *node, 2, static_cast<float>(v3.z));
        } else {
            set_scene_node_scaling_component(*engine, *node, 0, static_cast<float>(v3.x));
            set_scene_node_scaling_component(*engine, *node, 1, static_cast<float>(v3.y));
            set_scene_node_scaling_component(*engine, *node, 2, static_cast<float>(v3.z));
        }
        return true;
    }
#endif
    if (const auto* mesh = std::get_if<MeshHandle>(&*node)) {
        if (key == "material") {
            if (const auto mat = engine_handle_if<MaterialHandle>(value)) {
                handle_at(engine->meshes, *mesh).material = *mat;
                return true;
            }
            if (value.is<ObjectRef>()) {
                const MaterialHandle existing = handle_at(engine->meshes, *mesh).material;
                MaterialRecord cloned =
                    (existing.value != invalid_handle && existing.value < engine->materials.size())
                        ? engine->materials[existing.value]
                        : MaterialRecord{};
                ++cloned.ubo_version;
                engine->materials.push_back(std::move(cloned));
                const MaterialHandle next{static_cast<std::uint32_t>(engine->materials.size() - 1)};
                each_own_property(value, {}, [&](const std::string& prop, const Value& prop_val) {
                    static_cast<void>(material_set(*engine, next, prop, prop_val));
                });
                handle_at(engine->meshes, *mesh).material = next;
                return true;
            }
        }
        if (key == "name") {
            handle_at(engine->meshes, *mesh).name = to_string(value);
            return true;
        }
        if (key == "parent") {
            MeshRecord& rec = handle_at(engine->meshes, *mesh);
            const auto unlink = [&]() {
                if (MeshRecord* old_m = handle_find(engine->meshes, rec.parent)) {
                    std::erase(old_m->parented_meshes, *mesh);
                    std::erase(old_m->children, *mesh);
                }
                if (TransformNodeRecord* old_tn =
                        handle_find(engine->transform_nodes, rec.transform_parent)) {
                    std::erase(old_tn->parented_meshes, *mesh);
                }
                if (LightRecord* old_l = handle_find(engine->lights, rec.light_parent)) {
                    std::erase(old_l->parented_meshes, *mesh);
                }
                clear_mesh_world_matrix_provider(rec);
                rec.parent = MeshHandle{};
                rec.transform_parent = TransformNodeHandle{};
                rec.light_parent = LightHandle{};
                rec.parent_world.reset();
            };
            if (is_nullish(value)) {
                unlink();
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            if (const auto m = engine_handle_if<MeshHandle>(value)) {
                if (rec.parent == *m && !rec.provider_world &&
                    rec.transform_parent.value == invalid_handle &&
                    rec.light_parent.value == invalid_handle)
                    return true;
                unlink();
                rec.parent = *m;
                if (MeshRecord* p = handle_find(engine->meshes, *m))
                    p->parented_meshes.push_back(*mesh);
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            if (const auto tn = engine_handle_if<TransformNodeHandle>(value)) {
                if (rec.transform_parent == *tn && !rec.provider_world &&
                    rec.parent.value == invalid_handle && rec.light_parent.value == invalid_handle)
                    return true;
                unlink();
                rec.transform_parent = *tn;
                if (TransformNodeRecord* p = handle_find(engine->transform_nodes, *tn))
                    p->parented_meshes.push_back(*mesh);
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            const void* identity = remember_mesh_parent_provider(value);
            if (rec.provider_world && rec.provider_identity == identity)
                return true;
            unlink();
            rec.provider_world = [provider = value]() -> std::array<float, 16> {
                PropertyCache wm_cache;
                const Value wm = get(provider, "worldMatrix", wm_cache);
                if (const auto* wm_obj = wm.get_if<ObjectRef>()) {
                    if (const auto* typed = detail::typed_numbers_of((*wm_obj)->internal)) {
                        std::array<float, 16> matrix{};
                        for (std::size_t i = 0; i < 16; ++i)
                            matrix[i] = static_cast<float>(
                                to_number(detail::typed_element(*typed, static_cast<double>(i))));
                        return matrix;
                    }
                }
                std::array<float, 16> matrix{};
                for (std::size_t i = 0; i < 16; ++i)
                    matrix[i] =
                        static_cast<float>(to_number(element(wm, Value(static_cast<double>(i)))));
                return matrix;
            };
            rec.provider_version = [provider = value]() -> double {
                PropertyCache ver_cache;
                return to_number(get(provider, "worldMatrixVersion", ver_cache));
            };
            rec.provider_identity = identity;
            rec.provider_seen_version.reset();
            rec.provider_world_snapshot.reset();
            if (std::find(engine->provider_meshes.begin(), engine->provider_meshes.end(), *mesh) ==
                engine->provider_meshes.end()) {
                engine->provider_meshes.push_back(*mesh);
            }
            mark_provider_child_dirty(*engine, *mesh);
            return true;
        }
    }
    return false;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool scene_node_equal(const EngineObject& left,
                                                            const EngineObject& right) {
#if BBLITE_HAS_UI
    if (const auto a = ui_handle_of(left)) {
        if (const auto b = ui_handle_of(right))
            return *a == *b;
    }
#else
    static_cast<void>(left);
    static_cast<void>(right);
#endif
    return false;
}

} // namespace bbl::ir::detail

namespace bbl::ir {

[[nodiscard]] BBLITE_IR_ENGINE_INLINE Value mesh_parent_value(const Engine& engine,
                                                              MeshHandle mesh) {
    const MeshRecord& rec = handle_at(engine.meshes, mesh);
    if (rec.parent.value != invalid_handle)
        return box_engine(rec.parent);
    if (rec.transform_parent.value != invalid_handle)
        return box_engine(rec.transform_parent);
    if (rec.light_parent.value != invalid_handle)
        return box_engine(rec.light_parent);
    if (rec.provider_identity != nullptr) {
        const auto& providers = detail::mesh_parent_providers();
        if (const auto it = providers.find(rec.provider_identity); it != providers.end()) {
            if (auto locked = it->second.lock())
                return Value(std::move(locked));
        }
    }
    return Value(Null{});
}

} // namespace bbl::ir
