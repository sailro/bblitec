#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/ui_inline_svg.hpp>
#include <bblite/features/ui_svg_images.hpp>
#include "pal_ui_packaged_mirror.hpp"
#include "pal_ui_rml_internal.hpp"
#if BBLITE_UI_INLINE_SVG
#include <lunasvg/lunasvg.h>
#endif

namespace bbl {

#if BBLITE_UI_SVG_IMAGES
static std::vector<std::uint8_t> svg_image_bytes(const std::string& href,
                                                 const pal::UiSvgImageHref& parsed) {
    const auto resolved = pal::resolve_ui_packaged_path(href, parsed.path);
    return pal::read_binary_file(resolved ? *resolved : asset_path(parsed.path));
}
#endif

std::string inline_svg_images(std::string markup) {
#if BBLITE_UI_SVG_IMAGES
    constexpr std::string_view marker = " data-bbl-href=\"";
    for (auto at = markup.find(marker); at != std::string::npos; at = markup.find(marker, at)) {
        const auto begin = at + marker.size();
        const auto end = markup.find('"', begin);
        if (end == std::string::npos)
            throw std::runtime_error("Unterminated packaged SVG image reference.");
        const std::string raw_href = markup.substr(begin, end - begin);
        const auto parsed = pal::ui_parse_svg_image_href(raw_href);
        if (!parsed)
            throw std::runtime_error("A packaged SVG image is a PNG or JPEG: " + raw_href);
        std::string replacement;
        if (parsed->is_data_url) {
            replacement = " href=\"" + raw_href + "\"";
        } else {
            const auto bytes = svg_image_bytes(raw_href, *parsed);
            replacement = std::string(" href=\"data:") + parsed->mime + ";base64," +
                          js::bytes_to_base64(bytes) + "\"";
        }
        markup.replace(at, end + 1 - at, replacement);
        at += replacement.size();
    }
#endif
    return markup;
}

/** Expand HTML named entities that RmlUi's XML-oriented RML parser lacks. */
std::string normalize_html_entities_for_rml(std::string_view markup) {
    std::string normalized(markup);
    for (const auto& [name, utf8] : pal::ui_html_named_entities) {
        std::string entity;
        entity.reserve(name.size() + 2);
        entity.push_back('&');
        entity.append(name);
        entity.push_back(';');
        replace_all(normalized, entity, utf8);
    }
    return pal::ui_normalize_emoji_presentation(std::move(normalized));
}

namespace pal {

std::optional<std::string> UiRmlRuntime::projected_attribute_name(const UiElementRecord& record,
                                                                  const std::string& name) {
    if (record.tag != "video" || record.svg_namespace)
        return name;
    if (name == "src")
        return std::nullopt;
    if (name == "poster")
        return "src";
    return name;
}

std::string UiRmlRuntime::projected_element_attribute(const UiElementRecord& record,
                                                      const std::string& name,
                                                      const std::string& value) {
    if (record.svg_namespace && (name == "fill" || name == "stroke"))
        return ui_svg_paint(value);
#if BBLITE_HAS_BROWSER_FILE && BBLITE_HAS_IMAGE_DECODER
    if (name == "src" && ui_object_url_image(record, value)) {
        if (!record.image_request || !record.image_request->bitmap)
            return {};
        auto& images = render_interface.blob_images;
        std::erase_if(images, [](const auto& entry) { return entry.second.expired(); });
        images[value] = record.image_request->bitmap;
    }
#endif
    return projected_attribute_value(name, value);
}

std::string UiRmlRuntime::projected_attribute_value(std::string_view name,
                                                    const std::string& source_value) const {
    std::string value = source_value;
    if (name == "style") {
        value = project_css(std::move(value));
    }
    return value;
}

void UiRmlRuntime::sync_host_text(Rml::Element& parent) {
    const auto found = event_targets.find(&parent);
    if (found == event_targets.end())
        return;
    const auto handle = ui_element_handle_at(engine, found->second.element);
    if (handle.value == invalid_handle)
        return;
    auto& projected = projected_elements.at(handle.value);
    const auto& record = ui_element(engine, handle);
    if (projected.element != &parent || !record.inner_rml.empty() || record.svg_namespace ||
        record.markup_owner.value != invalid_handle)
        return;
    const bool wrapped = text_needs_flex_wrapper(parent);
    if (!record.text.empty() && record.children.empty() && wrapped != projected.text_wrapped &&
        parent.GetNumChildren() == 1) {
        rewrap_projected_content(handle, projected, record, parent, wrapped);
    }
    for (const auto& child : record.children) {
        const auto& node = ui_element(engine, child);
        if (node.tag != "#text")
            continue;
        auto& text = projected_elements.at(child.value);
        if (text.element && text.element->GetParentNode() == &parent)
            replace_projected_text_node(text, node, *text.element);
    }
}

bool UiRmlRuntime::sync_text_wrappers(const std::vector<UiElementHandle>* dirty_roots,
                                      const std::vector<UiElementHandle>* dirty_self) {
    bool changed = false;
    const auto check_one = [&](std::uint32_t index) {
        if (index >= projected_elements.size() || index >= engine.ui_elements.size())
            return;
        const ProjectedUiElement& projected = projected_elements[index];
        const UiElementRecord& record = engine.ui_elements[index];
        if (record.retired || !projected.element ||
            (record.tag != "#text" && (record.text.empty() || !record.inner_rml.empty())))
            return;
        const bool wrapped = record.tag == "#text" ? text_node_wrapped(record)
                                                   : text_needs_flex_wrapper(*projected.element);
        if (wrapped == projected.text_wrapped)
            return;
        update_element(UiElementHandle{index, record.generation});
        changed = true;
    };
    if (dirty_roots || dirty_self) {
        const auto visit = [&](const auto& self, std::uint32_t index) -> void {
            if (index >= engine.ui_elements.size())
                return;
            check_one(index);
            for (const UiElementHandle child : engine.ui_elements[index].children)
                self(self, child.value);
            for (const UiElementHandle child : engine.ui_elements[index].markup_children)
                self(self, child.value);
        };
        if (dirty_roots) {
            for (const UiElementHandle root : *dirty_roots)
                visit(visit, root.value);
        }
        if (dirty_self) {
            for (const UiElementHandle handle : *dirty_self) {
                if (handle.value >= engine.ui_elements.size())
                    continue;
                check_one(handle.value);
                // If an element's own display changed, direct #text children may need rewrapping.
                for (const UiElementHandle child : engine.ui_elements[handle.value].children) {
                    if (child.value < engine.ui_elements.size() &&
                        engine.ui_elements[child.value].tag == "#text")
                        check_one(child.value);
                }
            }
        }
    } else {
        for (const std::uint32_t index : connected_indices) {
            if (connected_indices_dirty &&
                (index >= reachable_scratch.size() || !reachable_scratch[index]))
                continue;
            check_one(index);
        }
    }
    return changed;
}

static bool is_rml_whitespace_only(std::string_view text) {
    return text.find_first_not_of(" \t\r\n\f") == std::string_view::npos;
}

Rml::ElementPtr UiRmlRuntime::create_text_content(const std::string& text, bool wrapped) {
    const bool normalize = ui_text_needs_emoji_normalization(text);
    if (!wrapped && !normalize) {
        return document->CreateTextNode(text);
    }

    Rml::ElementPtr wrapper = document->CreateElement("span");
    wrapper->SetPseudoElement(Rml::Element::PseudoElement::Internal);
    if (wrapped && is_rml_whitespace_only(text)) {
        wrapper->SetProperty("display", "none");
    }
    if (!normalize) {
        wrapper->AppendChild(document->CreateTextNode(text));
    } else {
        wrapper->SetInnerRML(ui_normalize_emoji_presentation(ui_escape_rml(text)));
    }
    return wrapper;
}

void UiRmlRuntime::append_text_content(Rml::Element& parent, const std::string& text,
                                       bool wrapped) {
    parent.AppendChild(create_text_content(text, wrapped));
}

bool UiRmlRuntime::sync_generated_content(const std::vector<UiElementHandle>* dirty_roots,
                                          const std::vector<UiElementHandle>* dirty_self) {
    if (!observes_generated_content && !has_generated_content)
        return false;
    bool changed = false;
    if (!dirty_roots && !dirty_self)
        has_generated_content = false;
    std::vector<std::size_t> candidates;
    const auto process_origin = [&](std::uint32_t index) {
        if (index >= projected_elements.size() || index >= engine.ui_elements.size())
            return;
        Rml::Element* origin = projected_elements[index].element;
        if (!origin || origin->GetTagName() == "#text")
            return;
        const auto& tag = origin->GetTagName();
        // Replaced content does not expose an authored child formatting context.
        const bool replaced = tag == "img" || tag == "input" || tag == "textarea" ||
                              tag == "canvas" || tag == "video" || tag == "iframe" ||
                              tag == "embed" || tag == "object";
        if (!replaced && !cached_generated_rules.empty()) {
            const UiElementRecord& record = engine.ui_elements[index];
            if (record.markup_owner.value == invalid_handle &&
                record.markup_node_id == invalid_handle)
                generated_rule_index.collect(record, candidates);
            else
                generated_rule_index.collect(*origin, candidates);
        } else {
            candidates.clear();
        }
        for (const auto part : {UiGeneratedPart::Before, UiGeneratedPart::After}) {
            const auto pseudo = part == UiGeneratedPart::Before
                                    ? Rml::Element::PseudoElement::Before
                                    : Rml::Element::PseudoElement::After;
            const CachedGeneratedRule* selected = nullptr;
            std::uint32_t specificity = 0;
            bool absolute_inline = false;
            for (const std::size_t idx : candidates) {
                const CachedGeneratedRule& rule = cached_generated_rules[idx];
                if (rule.generated != part ||
                    !style_media_matches(rule.orientation, rule.viewport, rule.media))
                    continue;
                const bool matched = rule.simple_match.active
                                         ? rule.simple_match.matches(*origin)
                                         : style_rule_matches(origin, rule.rule_order);
                if (!matched)
                    continue;
                if (rule.content && (!selected || rule.specificity >= specificity)) {
                    selected = &rule;
                    specificity = rule.specificity;
                }
                if (rule.absolute_inline)
                    absolute_inline = true;
            }
            Rml::Element* box = nullptr;
            for (int child_index = 0; child_index < origin->GetNumChildren(); ++child_index) {
                auto* child = origin->GetChild(child_index);
                if (child->GetPseudoElement() == pseudo) {
                    box = child;
                    break;
                }
            }
            if (!selected || !selected->content->enabled) {
                if (box) {
                    origin->RemoveChild(box);
                    changed = true;
                }
                continue;
            }
            has_generated_content = true;
            std::string text;
            for (const auto& item : selected->content->parts) {
                if (item.kind == UiContentPartKind::Text)
                    text += item.value;
                else if (const auto* value = origin->GetAttribute(item.value))
                    text += value->Get<Rml::String>();
            }
            bool created = false;
            if (!box) {
                auto element = document->CreateElement("bbl-generated-content");
                element->SetPseudoElement(pseudo);
                box = origin->AppendChild(std::move(element));
                created = changed = true;
            }
            const auto display = box->GetComputedValues().display();
            const bool wrapped = !text.empty() && (display == Rml::Style::Display::Flex ||
                                                   display == Rml::Style::Display::InlineFlex ||
                                                   display == Rml::Style::Display::Grid ||
                                                   display == Rml::Style::Display::InlineGrid);
            if (created || box->GetAttribute<Rml::String>("bbl-text", "") != text ||
                box->GetAttribute<bool>("bbl-wrapped", false) != wrapped) {
                while (box->GetNumChildren())
                    box->RemoveChild(box->GetChild(0));
                if (!text.empty())
                    box->AppendChild(create_text_content(text, wrapped));
                box->SetAttribute("bbl-text", text);
                box->SetAttribute("bbl-wrapped", wrapped);
                changed = true;
            }
            if (absolute_inline != (box->GetLocalProperty("--bbl-absolute-inline") != nullptr)) {
                if (absolute_inline)
                    box->SetProperty("--bbl-absolute-inline", "1");
                else
                    box->RemoveProperty("--bbl-absolute-inline");
                changed = true;
            }
            const int expected = part == UiGeneratedPart::Before ? 0 : origin->GetNumChildren() - 1;
            if (origin->GetChild(expected) != box) {
                auto owned = origin->RemoveChild(box);
                if (part == UiGeneratedPart::Before)
                    origin->InsertBefore(std::move(owned), origin->GetChild(0));
                else
                    origin->AppendChild(std::move(owned));
                changed = true;
            }
        }
    };
    if (dirty_roots || dirty_self) {
        const auto visit = [&](const auto& self, std::uint32_t index) -> void {
            if (index >= projected_elements.size() || index >= engine.ui_elements.size())
                return;
            process_origin(index);
            for (const UiElementHandle child : engine.ui_elements[index].children)
                self(self, child.value);
            for (const UiElementHandle child : engine.ui_elements[index].markup_children)
                self(self, child.value);
        };
        if (dirty_roots) {
            for (const UiElementHandle root : *dirty_roots)
                visit(visit, root.value);
        }
        if (dirty_self) {
            for (const UiElementHandle handle : *dirty_self)
                process_origin(handle.value);
        }
    } else {
        for (const std::uint32_t index : connected_indices) {
            if (connected_indices_dirty &&
                (index >= reachable_scratch.size() || !reachable_scratch[index]))
                continue;
            process_origin(index);
        }
    }
    return changed;
}

bool UiRmlRuntime::text_node_wrapped(const UiElementRecord& record) const {
    if (record.parent.value == invalid_handle || record.parent.value >= projected_elements.size())
        return false;
    const Rml::Element* parent = handle_at(projected_elements, record.parent).element;
    return parent && text_needs_flex_wrapper(*parent);
}

std::vector<Rml::ElementPtr> UiRmlRuntime::detach_authored_children(Rml::Element& parent,
                                                                    const UiElementRecord& record) {
    std::vector<Rml::ElementPtr> children;
    children.reserve(record.children.size());
    for (const UiElementHandle child : record.children) {
        if (child.value >= projected_elements.size() || ui_element(engine, child).tag == "style") {
            continue;
        }
        Rml::Element* element = handle_at(projected_elements, child).element;
        if (element && element->GetParentNode() == &parent) {
            children.push_back(parent.RemoveChild(element));
        }
    }
    return children;
}

void UiRmlRuntime::clear_markup_descendants(UiElementHandle owner) {
    for (const UiElementHandle child : ui_element(engine, owner).markup_children) {
        clear_markup_descendants(child);
        if (child.value < projected_elements.size()) {
            reset_projected_slot(child.value);
        }
    }
}

void UiRmlRuntime::bind_markup_descendant(UiElementHandle owner, Rml::Element& owner_raw,
                                          UiElementHandle child) {
    const auto& record = ui_element(engine, child);
    Rml::ElementList matches;
    owner_raw.QuerySelectorAll(matches,
                               "[data-bbl-node=\"" + std::to_string(record.markup_node_id) + "\"]");
    for (auto* raw : matches) {
        bool replaced = false;
        for (auto* parent = raw->GetParentNode(); parent && parent != &owner_raw;
             parent = parent->GetParentNode()) {
            for (const auto& sibling : ui_element(engine, owner).markup_children) {
                if (ui_element(engine, sibling).markup_content_overridden &&
                    handle_at(projected_elements, sibling).element == parent)
                    replaced = true;
            }
        }
        if (replaced)
            continue;
        if (raw->GetTagName() != record.tag)
            break;
        reset_projected_slot(child.value);
        set_projected_element(child, raw, record.tag);
        raise_branch_changed(child.value);
        return;
    }
    throw std::runtime_error("RmlUi could not bind lowered static markup node " +
                             std::to_string(record.markup_node_id) + ".");
}

void UiRmlRuntime::bind_markup_descendants(UiElementHandle owner, Rml::Element& owner_raw) {
    ensure_projection_size();
    for (const UiElementHandle child : ui_element(engine, owner).markup_children)
        bind_markup_descendant(owner, owner_raw, child);
    // Replacements have their own marker IDs. Bind the original siblings
    // before applying any replacement that could reuse those IDs.
    for (const UiElementHandle child : ui_element(engine, owner).markup_children) {
        update_element(child);
    }
}

void UiRmlRuntime::project_markup_styles(Rml::Element& parent) {
    for (int index = 0; index < parent.GetNumChildren(); ++index) {
        auto& child = *parent.GetChild(index);
        if (const auto* style = child.GetAttribute("style")) {
            child.SetAttribute("style", project_css(style->Get<Rml::String>()));
        }
        project_markup_styles(child);
    }
}

bool UiRmlRuntime::has_pointer_listeners(UiElementHandle handle,
                                         const UiElementRecord& record) const {
    return !record.click_callbacks.empty() || !record.event_callbacks.empty() ||
           (engine.dom_input && engine.dom_input->pointer_elements.contains(handle.value));
}

void UiRmlRuntime::append_element(Rml::Element& parent, UiElementHandle handle) {
    UiFlagScope projection_scope(projecting);
    invalidate_gradient_text_subtree(handle);
    ensure_projection_size();
    const UiElementRecord& record = ui_element(engine, handle);
    if (ui_svg_shape(record))
        throw std::runtime_error("An SVG shape can render only inside a retained SVG root.");
    if (record.tag == "#text") {
        reset_projected_slot(handle.value);
        ProjectedUiElement& projected = handle_at(projected_elements, handle);
        projected.text_wrapped = text_node_wrapped(record);
        set_projected_element(
            handle, parent.AppendChild(create_text_content(record.text, projected.text_wrapped)),
            record.tag);
        projected.text = record.text;
        projected.parent = record.parent;
        return;
    }
    Rml::ElementPtr element;
    if (record.tag == "input") {
        Rml::XMLAttributes attributes;
        if (const auto type = record.attributes.find("type"); type != record.attributes.end())
            attributes["type"] = type->second;
        element = Rml::Factory::InstanceElement(nullptr, record.tag, record.tag, attributes);
    } else {
        element = document->CreateElement(record.tag);
    }
    if (!element) {
        throw std::runtime_error("RmlUi could not create element tag '" + record.tag + "'.");
    }
    Rml::Element* raw = element.get();
    if (record.tag == "canvas") {
        auto* canvas = dynamic_cast<UiCanvasElement*>(raw);
        if (!canvas)
            throw std::logic_error("The canvas instancer returned an incompatible element.");
        canvas->bind(*this, handle);
    }
    reset_projected_slot(handle.value);
    ProjectedUiElement& projected = handle_at(projected_elements, handle);
    set_projected_element(handle, raw, record.tag);
    for (const auto& [name, source_value] : record.attributes) {
        const auto projected_name = projected_attribute_name(record, name);
        if (name == "style" || !projected_name)
            continue;
        if (*projected_name == "data-bbl-viewport-width" ||
            *projected_name == "data-bbl-viewport-height")
            percentage_viewport_svg_dirty = true;
        raw->SetAttribute(*projected_name, projected_element_attribute(record, name, source_value));
    }
    if (record.tag == "input" && record.checked) {
        if (*record.checked)
            raw->SetAttribute("checked", "");
        else
            raw->RemoveAttribute("checked");
    }
    if (record.tag == "option" && record.selected) {
        if (*record.selected)
            raw->SetAttribute("selected", "");
        else
            raw->RemoveAttribute("selected");
    }
    note_inner_rml_markers(record.inner_rml);
    note_style_property_markers(record);
    // Defer private-style matching and inline-style replay until run_pass2_private_style_recheck()
    // runs on the attached tree, avoiding duplicate selector matching and style application.
    projected.needs_initial_style_replay = true;
    if (!record.inner_rml.empty()) {
        raw->SetInnerRML(inline_svg_images(normalize_html_entities_for_rml(record.inner_rml)));
        project_markup_styles(*raw);
        bind_markup_descendants(handle, *raw);
    } else if (record.tag == "textarea") {
        auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(raw);
        if (!control)
            throw std::runtime_error("RmlUi textarea lacks form control support.");
        control->SetValue(ui_get_form_value(engine, handle));
    } else if (!record.text.empty()) {
        projected.text_wrapped = text_needs_flex_wrapper(*raw);
        append_text_content(*raw, record.text, projected.text_wrapped);
    }
    projected.text = record.text;
    projected.inner_rml = record.inner_rml;
    projected.attributes = record.attributes;
    projected.style_properties = record.style_properties;
    projected.style_property_order = record.style_property_order;
    projected.parent = record.parent;
    projected.child_order = record.children;
    projected.had_pointer_listeners = has_pointer_listeners(handle, record);
    attach_listeners(projected, handle);
    if (record.svg_namespace) {
        svg_structure_changed = true;
        // Defer SVG markup synthesis to run_pass2_private_style_recheck() (and to the
        // next paint pass when this is a non-SVG targeted metric flush with known sizing).
        projected.svg_markup_deferred = true;
        parent.AppendChild(std::move(element));
        return;
    }
    for (const UiElementHandle child : record.children) {
        if (ui_element(engine, child).tag == "style") {
            projected_elements[child.value].parent = handle;
            projected_elements[child.value].child_order = ui_element(engine, child).children;
            continue;
        }
        // A newly attached subtree may contain nodes moved out of the old tree.
        // Reuse their elements and listeners rather than materializing a second copy.
        if (pending_reparents.contains(child.value))
            sync_element(*raw, child);
        else
            append_element(*raw, child);
    }
    project_select_selection(*raw, handle);
    parent.AppendChild(std::move(element));
}

void UiRmlRuntime::project_select_selection(Rml::Element& raw, UiElementHandle handle) {
    const auto& record = ui_element(engine, handle);
    if (record.tag != "select")
        return;
    auto* select = rmlui_dynamic_cast<Rml::ElementFormControlSelect*>(&raw);
    if (!select)
        throw std::runtime_error("RmlUi select lacks its form control implementation.");
    static_cast<void>(select->GetNumOptions());
    int selected = -1;
    for (std::size_t index = 0; index < record.children.size(); ++index)
        if (ui_get_selected(engine, record.children[index])) {
            selected = static_cast<int>(index);
            break;
        }
    // Option attribute projection can already change GetSelection() while
    // the widget still holds its previous value and checked pseudo-class.
    select->SetSelection(selected);
}

bool UiRmlRuntime::mark_reachable(UiElementHandle handle, std::vector<std::uint8_t>& reachable,
                                  bool sparse, bool ancestor_changed, bool dom_input_unchanged) {
    if (handle.value >= reachable.size() || handle_at(reachable, handle))
        return true;
    handle_at(reachable, handle) = 1;
    auto& projected = handle_at(projected_elements, handle);
    const auto& record = ui_element(engine, handle);
    // SVG shapes are drawn by their root and have no Rml element of their own.
    // Pointer listeners can change independently of the records in a Window snapshot.
    const bool changed = !sparse || record.record_revision > projected_record_revision ||
                         projected.parent != record.parent;
    const bool pointer_changed =
        (changed || !dom_input_unchanged) &&
        projected.had_pointer_listeners != has_pointer_listeners(handle, record);
    bool dirty =
        changed || (!projected.element && !ui_svg_shape(record)) ||
        (projected.svg_drawing && (ancestor_changed || projected.svg_drawing->external_inputs)) ||
        pointer_changed;
    for (const UiElementHandle child : record.markup_children)
        dirty |= mark_reachable(child, reachable, sparse, ancestor_changed || changed,
                                dom_input_unchanged);
    for (const UiElementHandle child : record.children)
        dirty |= mark_reachable(child, reachable, sparse, ancestor_changed || changed,
                                dom_input_unchanged);
    if (dirty)
        raise_branch_changed(handle.value);
    else
        projected.branch_changed = false;
    return dirty;
}

void UiRmlRuntime::mark_branch_changed_with_ancestors(std::uint32_t index) {
    const std::size_t count = std::min(projected_elements.size(), engine.ui_elements.size());
    if (index >= count)
        return;
    raise_branch_changed(index);
    for (UiElementHandle node = ui_tree_parent(engine.ui_elements[index]);
         node.value < count && !projected_elements[node.value].branch_changed;
         node = ui_tree_parent(engine.ui_elements[node.value]))
        raise_branch_changed(node.value);
}

void UiRmlRuntime::mark_sparse_branch_changes() {
    clear_changed_branches();
    const std::size_t count = std::min(projected_elements.size(), engine.ui_elements.size());
    const auto mark_changed_record = [&](std::uint32_t index) {
        if (index < count && engine.ui_elements[index].record_revision > projected_record_revision)
            mark_branch_changed_with_ancestors(index);
        return true;
    };
    if (pending_dirty_indices_valid && pending_dirty_revision == engine.ui_revision) {
        static_cast<void>(for_each_pending_dirty_index(mark_changed_record));
    } else {
        for (std::uint32_t index = 0; index < count; ++index)
            mark_changed_record(index);
    }
    if (dom_input_revision() != projected_dom_input_revision) {
        static_cast<void>(for_each_changed_pointer_listener([&](std::uint32_t index) {
            mark_branch_changed_with_ancestors(index);
            return true;
        }));
    }
}

bool UiRmlRuntime::sync_element(Rml::Element& parent, UiElementHandle handle,
                                bool force_style_recheck) {
    if (!handle_at(projected_elements, handle).element) {
        tree_structure_or_selector_changed = true;
        if (ui_element(engine, handle).svg_namespace)
            svg_structure_changed = true;
        mark_structural_dirty(handle);
        if (sheet_has_text_gradient)
            invalidate_gradient_text();
        append_element(parent, handle);
        return true;
    }
    bool reparented = false;
    if (const auto moved = pending_reparents.find(handle.value); moved != pending_reparents.end()) {
        tree_structure_or_selector_changed = true;
        if (ui_element(engine, handle).svg_namespace)
            svg_structure_changed = true;
        mark_structural_dirty(handle);
        if (sheet_has_text_gradient)
            invalidate_gradient_text();
        else
            invalidate_gradient_text_subtree(handle);
        parent.AppendChild(std::move(moved->second));
        pending_reparents.erase(moved);
        force_style_recheck = true;
        reparented = true;
    }
    return update_element(handle, force_style_recheck) || reparented;
}

void UiRmlRuntime::clear_projected_subtree(UiElementHandle handle) {
    if (handle.value >= projected_elements.size())
        return;
    if (handle_at(projected_elements, handle).element) {
        invalidate_gradient_text();
    }
    clear_markup_descendants(handle);
    for (const UiElementHandle child : handle_at(engine.ui_elements, handle).children) {
        clear_projected_subtree(child);
    }
    reset_projected_slot(handle.value);
}

void UiRmlRuntime::sync_child_order(Rml::Element& parent,
                                    const std::vector<UiElementHandle>& children) {
    std::vector<Rml::Element*> desired;
    std::unordered_set<Rml::Element*> authored;
    for (const auto child : children) {
        auto* raw = projected_elements.at(child.value).element;
        if (raw && raw->GetParentNode() == &parent) {
            desired.push_back(raw);
            authored.insert(raw);
        }
    }
    std::vector<Rml::Element*> current;
    for (int index = 0; index < parent.GetNumChildren(); ++index)
        if (auto* raw = parent.GetChild(index); authored.contains(raw))
            current.push_back(raw);
    if (current == desired)
        return;
    for (auto* raw : desired)
        parent.AppendChild(parent.RemoveChild(raw));
}

void UiRmlRuntime::sync_projected_root_order() {
    if (engine.ui_document_roots.active())
        return;
    std::vector<std::uint32_t> desired;
    for (const UiElementHandle handle : engine.ui_root_children) {
        if (handle.value < engine.ui_elements.size() &&
            handle_at(engine.ui_elements, handle).attached_to_root &&
            handle_at(engine.ui_elements, handle).tag != "style") {
            desired.push_back(handle.value);
        }
    }
    if (desired == projected_root_order)
        return;

    sync_child_order(*document_body, ProjectedChildren(engine.ui_root_children));
    projected_root_order = std::move(desired);
}

bool UiRmlRuntime::is_selector_attribute(const std::string& name, bool include_style) const {
    if (name == "class" || name == "id" || (include_style && name == "style") || name == "type" ||
        name == "value" || name == "checked" || name == "selected" || name == "disabled" ||
        name == "hidden" || name == "tabindex" || name == "href" || name == "for" ||
        name == "src" || name == "poster" || name == "open") {
        return true;
    }
    return selector_attribute_names.contains(js::string_lower(name));
}

static bool try_set_text_in_place(Rml::Element* target, const std::string& text) {
    if (auto* text_el = rmlui_dynamic_cast<Rml::ElementText*>(target)) {
        text_el->SetText(text);
        return true;
    }
    return false;
}

static void clear_detached_measurements(UiElementRecord& rec, ProjectedUiElement& proj) {
    rec.client_rect = {};
    rec.content_box = {};
    rec.computed_style.reset();
    rec.pointer_states = 0;
    proj.svg_shapes_rects_valid = false;
}

static bool record_declares_inline_animation(const UiElementRecord& record) {
    for (const auto& [name, val] : record.style_properties) {
        static_cast<void>(val);
        if (ascii_istarts_with(name, "animation"))
            return true;
    }
    if (const auto it = record.attributes.find("style"); it != record.attributes.end()) {
        bool has_animation = false;
        for_each_css_declaration(it->second, [&](std::string_view decl) {
            if (has_animation)
                return;
            const std::size_t colon = decl.find(':');
            if (colon == std::string_view::npos)
                return;
            if (ascii_istarts_with(trim_css_token(decl.substr(0, colon)), "animation"))
                has_animation = true;
        });
        if (has_animation)
            return true;
    }
    return false;
}

void UiRmlRuntime::replace_projected_text_node(ProjectedUiElement& projected,
                                               const UiElementRecord& record, Rml::Element& raw) {
    const bool wrapped = text_node_wrapped(record);
    if (projected.text != record.text || projected.text_wrapped != wrapped) {
        if (!ui_text_needs_emoji_normalization(record.text)) {
            if (!wrapped && !projected.text_wrapped && try_set_text_in_place(&raw, record.text)) {
                projected.text = record.text;
                return;
            }
            if (wrapped && projected.text_wrapped &&
                raw.GetPseudoElement() == Rml::Element::PseudoElement::Internal &&
                raw.GetNumChildren(true) == 1 &&
                try_set_text_in_place(raw.GetChild(0), record.text)) {
                const bool was_ws = is_rml_whitespace_only(projected.text);
                const bool is_ws = is_rml_whitespace_only(record.text);
                if (was_ws != is_ws) {
                    if (is_ws)
                        raw.SetProperty("display", "none");
                    else
                        raw.RemoveProperty("display");
                }
                projected.text = record.text;
                return;
            }
        }
        auto* parent = raw.GetParentNode();
        if (!parent)
            throw std::runtime_error("Native UI text node lost its parent.");
        projected.element = parent->InsertBefore(create_text_content(record.text, wrapped), &raw);
        parent->RemoveChild(&raw);
        projected.text = record.text;
        projected.text_wrapped = wrapped;
    }
}

void UiRmlRuntime::apply_attribute_diff(const ProjectedUiElement& projected,
                                        const UiElementRecord& record, Rml::Element& raw) {
    for (const auto& [name, old_value] : projected.attributes) {
        static_cast<void>(old_value);
        const auto projected_name = projected_attribute_name(record, name);
        if (name != "style" && projected_name && !record.attributes.contains(name))
            raw.RemoveAttribute(*projected_name);
    }
    for (const auto& [name, value] : record.attributes) {
        const auto projected_name = projected_attribute_name(record, name);
        if (name == "style" || !projected_name)
            continue;
        const auto existing = projected.attributes.find(name);
        if (existing == projected.attributes.end() || existing->second != value) {
            if (*projected_name == "data-bbl-viewport-width" ||
                *projected_name == "data-bbl-viewport-height")
                percentage_viewport_svg_dirty = true;
            raw.SetAttribute(*projected_name, projected_element_attribute(record, name, value));
        }
    }
}

void UiRmlRuntime::apply_checked_selected(UiElementHandle handle, Rml::Element& raw,
                                          bool checked_changed, bool selected_changed) const {
    if (checked_changed) {
        if (ui_get_checked(engine, handle))
            raw.SetAttribute("checked", "");
        else
            raw.RemoveAttribute("checked");
    }
    if (selected_changed) {
        if (ui_get_selected(engine, handle))
            raw.SetAttribute("selected", "");
        else
            raw.RemoveAttribute("selected");
    }
}

bool UiRmlRuntime::gradient_style_property_changed(const ProjectedUiElement& projected,
                                                   const UiElementRecord& record) {
    const auto changed = [&](const char* name) {
        const auto old_value = projected.style_properties.find(name);
        const auto new_value = record.style_properties.find(name);
        return old_value == projected.style_properties.end()
                   ? new_value != record.style_properties.end()
                   : new_value == record.style_properties.end() ||
                         old_value->second != new_value->second;
    };
    return changed("bbl-text-gradient") || changed("bbl-text-gradient-scale");
}

void UiRmlRuntime::replay_style_properties(std::uint32_t element_index,
                                           const ProjectedUiElement& projected,
                                           const UiElementRecord& record, Rml::Element& raw,
                                           bool resolved_style_changed) const {
    auto first = record.style_property_order.begin();
    const auto last = record.style_property_order.end();
    // A final longhand can change without replaying earlier layout declarations.
    // Shorthand writes and reordering retain the complete ordered replay.
    if (!resolved_style_changed && first != last &&
        projected.style_property_order == record.style_property_order &&
        Rml::StyleSheetSpecification::GetPropertyId(record.style_property_order.back()) !=
            Rml::PropertyId::Invalid &&
        std::all_of(first, std::prev(last), [&](const std::string& name) {
            return projected.style_properties.at(name) == record.style_properties.at(name);
        })) {
        first = std::prev(last);
    }
    for (; first != last; ++first) {
        const auto& name = *first;
        set_projected_property(element_index, raw, name, record.style_properties.at(name));
    }
}

void UiRmlRuntime::record_animation_property_change(UiElementHandle handle,
                                                    const ProjectedUiElement& projected,
                                                    const UiElementRecord& record) {
    const auto animation_written = [](const auto& from, const auto& to) {
        return std::any_of(from.begin(), from.end(), [&to](const auto& declaration) {
            const auto other = to.find(declaration.first);
            return declaration.first.starts_with("animation") &&
                   (other == to.end() || other->second != declaration.second);
        });
    };
    if (animation_written(projected.style_properties, record.style_properties) ||
        animation_written(record.style_properties, projected.style_properties)) {
        animation_changed_elements.push_back(handle);
    }
}

void UiRmlRuntime::rewrap_projected_content(UiElementHandle handle, ProjectedUiElement& projected,
                                            const UiElementRecord& record, Rml::Element& raw,
                                            bool text_wrapped) {
    if (record.markup_children.empty() && !record.markup_content_overridden &&
        !projected.markup_content_overridden && record.inner_rml.empty() &&
        projected.inner_rml.empty() && !record.text.empty() && !projected.text.empty() &&
        text_wrapped == projected.text_wrapped && !ui_text_needs_emoji_normalization(record.text) &&
        record.children.empty() && raw.GetNumChildren() == 1) {
        if (!text_wrapped && try_set_text_in_place(raw.GetChild(0), record.text)) {
            projected.text = record.text;
            return;
        }
        if (text_wrapped) {
            Rml::Element* wrapper = raw.GetChild(0);
            if (wrapper && wrapper->GetTagName() == "span" &&
                wrapper->GetPseudoElement() == Rml::Element::PseudoElement::Internal &&
                wrapper->GetNumChildren(true) == 1 &&
                try_set_text_in_place(wrapper->GetChild(0), record.text)) {
                const bool was_ws = is_rml_whitespace_only(projected.text);
                const bool is_ws = is_rml_whitespace_only(record.text);
                if (was_ws != is_ws) {
                    if (is_ws)
                        wrapper->SetProperty("display", "none");
                    else
                        wrapper->RemoveProperty("display");
                }
                projected.text = record.text;
                return;
            }
        }
    }
    // Updating the text prefix or its anonymous flex wrapper must not
    // recreate retained controls appended after it.
    auto children = detach_authored_children(raw, record);
    clear_markup_descendants(handle);
    while (raw.GetNumChildren() > 0) {
        Rml::ElementPtr removed = raw.RemoveChild(raw.GetChild(0));
    }
    if (!record.inner_rml.empty()) {
        raw.SetInnerRML(inline_svg_images(normalize_html_entities_for_rml(record.inner_rml)));
        project_markup_styles(raw);
        bind_markup_descendants(handle, raw);
    } else if (!record.text.empty()) {
        append_text_content(raw, record.text, text_wrapped);
    }
    projected.text = record.text;
    projected.inner_rml = record.inner_rml;
    projected.text_wrapped = text_wrapped;
    projected.markup_content_overridden = record.markup_content_overridden;
    for (auto& child : children)
        raw.AppendChild(std::move(child));
}

void UiRmlRuntime::note_inner_rml_markers(std::string_view inner_rml) {
    if (inner_rml.find("bbl-text-gradient") != std::string_view::npos)
        inline_has_text_gradient = true;
    if (inner_rml.find("data-bbl-viewport-") != std::string_view::npos)
        percentage_viewport_svg_dirty = true;
    if (inner_rml.find("--bbl-absolute-inline") != std::string_view::npos)
        inline_has_absolute_inline = true;
    if (ascii_icontains(inner_rml, "scrollbar-"))
        inline_has_scrollbar_style = true;
}

void UiRmlRuntime::note_style_property_markers(const UiElementRecord& record) {
    if (record.style_properties.contains("--bbl-absolute-inline"))
        inline_has_absolute_inline = true;
    if (record.style_properties.contains("scrollbar-width") ||
        record.style_properties.contains("scrollbar-color"))
        inline_has_scrollbar_style = true;
}

void UiRmlRuntime::prune_projected_subtree(std::uint32_t index, bool structural) {
    if (index >= projected_elements.size() || index >= engine.ui_elements.size())
        return;
    auto& rec = engine.ui_elements[index];
    auto& proj = projected_elements[index];
    clear_detached_measurements(rec, proj);
    reachable_scratch[index] = 0;
    if (structural && rec.svg_namespace)
        svg_structure_changed = true;
    if (proj.element && (structural || sheet_has_text_gradient || inline_has_text_gradient ||
                         !gradient_text.empty() || !gradient_text_hosts.empty()))
        invalidate_gradient_text();
    const auto old_children = proj.child_order;
    if (structural) {
        const auto old_markup = rec.markup_children;
        for (const UiElementHandle child : old_markup)
            prune_projected_subtree(child.value, structural);
    }
    for (const UiElementHandle child : old_children)
        prune_projected_subtree(child.value, structural);
    reset_projected_slot(index);
}

namespace {

bool style_text_touches_inherited_decoration(std::string_view text) {
    bool hit = false;
    for_each_css_declaration(text, [&](std::string_view decl) {
        if (hit)
            return;
        const std::size_t colon = decl.find(':');
        if (colon == std::string_view::npos)
            return;
        const std::string prop =
            js::string_lower(std::string(trim_css_token(decl.substr(0, colon))));
        if (is_inherited_decoration_property(prop))
            hit = true;
    });
    return hit;
}

} // namespace

bool UiRmlRuntime::sync_private_style(UiElementHandle handle, bool properties_changed,
                                      bool* inherited_decoration_changed) {
    auto& projected = handle_at(projected_elements, handle);
    const auto& record = ui_element(engine, handle);
    auto& raw = *projected.element;
    const bool initial_replay = std::exchange(projected.needs_initial_style_replay, false);
    ++sync_resolved_count;
    const auto& [style, minimum, outline, offset] = resolved_style_attribute(handle, record);
    const bool resolved_changed =
        projected.resolved_style != style ||
        (!projected.style_properties.empty() && record.style_properties.empty());
    const bool minimum_changed = projected.intrinsic_min_width != minimum;
    const bool need_replay_props = resolved_changed || properties_changed ||
                                   (initial_replay && !record.style_property_order.empty());
    if (!need_replay_props && !minimum_changed && projected.outline == outline &&
        projected.outline_offset == offset)
        return false;

    projected.outline = outline;
    projected.outline_offset = offset;
    if (minimum_changed) {
        if (minimum.empty())
            projected.intrinsic_width.set(raw, Rml::PropertyId::Width, std::nullopt);
        else {
            has_intrinsic_min_width = true;
            track_indexed_flag(intrinsic_min_width_indices, in_intrinsic_min_width, handle.value);
        }
        projected.intrinsic_min_width = minimum;
        any_intrinsic_dirty = true;
    }
    if (properties_changed) {
        for (const auto& [name, old_value] : projected.style_properties) {
            static_cast<void>(old_value);
            if (!record.style_properties.contains(name))
                raw.SetInlineProperty(name, {});
        }
    }
    if (resolved_changed) {
        if (style.find("bbl-text-gradient:") != std::string::npos)
            inline_has_text_gradient = true;
        if (style.find("--bbl-absolute-inline") != std::string::npos)
            inline_has_absolute_inline = true;
        if (ascii_icontains(style, "scrollbar-"))
            inline_has_scrollbar_style = true;
        if (!initial_replay)
            invalidate_gradient_text_self(handle);
        if (style.empty())
            raw.RemoveAttribute("style");
        else
            raw.SetAttribute("style", style);
        if (inherited_decoration_changed && projected.resolved_style != style &&
            (style_text_touches_inherited_decoration(projected.resolved_style) ||
             style_text_touches_inherited_decoration(style)))
            *inherited_decoration_changed = true;
        projected.resolved_style = style;
        if (!initial_replay)
            mark_intrinsic_ancestors_dirty(handle);
    }
    if (need_replay_props) {
        note_style_property_markers(record);
        replay_style_properties(handle.value, projected, record, raw,
                                resolved_changed || initial_replay);
    }
    return true;
}

namespace {

bool attribute_value_changed(const FlatStringMap<std::string>& old_attrs,
                             const FlatStringMap<std::string>& new_attrs, std::string_view name) {
    const auto old_value = old_attrs.find(std::string(name));
    const auto new_value = new_attrs.find(std::string(name));
    return old_value == old_attrs.end()
               ? new_value != new_attrs.end()
               : new_value == new_attrs.end() || old_value->second != new_value->second;
}

struct SelectorAttrImpact {
    bool selector_changed = false;
    bool priv_desc_hit = false;
    bool priv_sib_hit = false;
    bool dec_desc_hit = false;
    bool dec_sib_hit = false;
};

template <typename IsSelectorAttr, typename InvSet>
SelectorAttrImpact classify_selector_attr_impact(
    const FlatStringMap<std::string>& old_attrs, const FlatStringMap<std::string>& new_attrs,
    bool attrs_changed, bool checked_changed, bool selected_changed,
    IsSelectorAttr&& is_selector_attr, const InvSet& private_descendant_inv,
    const InvSet& private_sibling_inv, const InvSet& decoration_descendant_inv,
    const InvSet& decoration_sibling_inv) {
    SelectorAttrImpact out;
    out.selector_changed = checked_changed || selected_changed;
    out.priv_desc_hit = out.selector_changed &&
                        (private_descendant_inv.match_all || private_descendant_inv.match_checked);
    out.priv_sib_hit = out.selector_changed &&
                       (private_sibling_inv.match_all || private_sibling_inv.match_checked);
    out.dec_desc_hit = out.selector_changed && (decoration_descendant_inv.match_all ||
                                                decoration_descendant_inv.match_checked);
    out.dec_sib_hit = out.selector_changed &&
                      (decoration_sibling_inv.match_all || decoration_sibling_inv.match_checked);
    if (!attrs_changed)
        return out;
    const auto check_class_diff = [&](std::string_view old_cls, std::string_view new_cls) {
        std::vector<std::string_view> old_tokens;
        std::vector<std::string_view> new_tokens;
        for_each_whitespace_token(old_cls,
                                  [&](std::string_view tok) { old_tokens.push_back(tok); });
        for_each_whitespace_token(new_cls,
                                  [&](std::string_view tok) { new_tokens.push_back(tok); });
        const auto check_token = [&](std::string_view tok) {
            if (!out.priv_desc_hit && private_descendant_inv.matches_class(tok))
                out.priv_desc_hit = true;
            if (!out.priv_sib_hit && private_sibling_inv.matches_class(tok))
                out.priv_sib_hit = true;
            if (!out.dec_desc_hit && decoration_descendant_inv.matches_class(tok))
                out.dec_desc_hit = true;
            if (!out.dec_sib_hit && decoration_sibling_inv.matches_class(tok))
                out.dec_sib_hit = true;
        };
        for (const std::string_view tok : old_tokens) {
            if (std::find(new_tokens.begin(), new_tokens.end(), tok) == new_tokens.end())
                check_token(tok);
        }
        for (const std::string_view tok : new_tokens) {
            if (std::find(old_tokens.begin(), old_tokens.end(), tok) == old_tokens.end())
                check_token(tok);
        }
    };
    const auto note_changed_attr = [&](const std::string& name, std::string_view old_val,
                                       bool has_old, std::string_view new_val, bool has_new) {
        if (!is_selector_attr(name))
            return;
        out.selector_changed = true;
        if (name == "class") {
            check_class_diff(has_old ? old_val : std::string_view{},
                             has_new ? new_val : std::string_view{});
            return;
        }
        if (name == "id") {
            if (has_old && !old_val.empty()) {
                out.priv_desc_hit = out.priv_desc_hit || private_descendant_inv.matches_id(old_val);
                out.priv_sib_hit = out.priv_sib_hit || private_sibling_inv.matches_id(old_val);
                out.dec_desc_hit =
                    out.dec_desc_hit || decoration_descendant_inv.matches_id(old_val);
                out.dec_sib_hit = out.dec_sib_hit || decoration_sibling_inv.matches_id(old_val);
            }
            if (has_new && !new_val.empty()) {
                out.priv_desc_hit = out.priv_desc_hit || private_descendant_inv.matches_id(new_val);
                out.priv_sib_hit = out.priv_sib_hit || private_sibling_inv.matches_id(new_val);
                out.dec_desc_hit =
                    out.dec_desc_hit || decoration_descendant_inv.matches_id(new_val);
                out.dec_sib_hit = out.dec_sib_hit || decoration_sibling_inv.matches_id(new_val);
            }
            return;
        }
        const std::string lower = js::string_lower(name);
        out.priv_desc_hit = out.priv_desc_hit || private_descendant_inv.matches_attribute(lower);
        out.priv_sib_hit = out.priv_sib_hit || private_sibling_inv.matches_attribute(lower);
        out.dec_desc_hit = out.dec_desc_hit || decoration_descendant_inv.matches_attribute(lower);
        out.dec_sib_hit = out.dec_sib_hit || decoration_sibling_inv.matches_attribute(lower);
    };
    for (const auto& [name, old_val] : old_attrs) {
        const auto it = new_attrs.find(name);
        if (it == new_attrs.end())
            note_changed_attr(name, old_val, true, {}, false);
        else if (it->second != old_val)
            note_changed_attr(name, old_val, true, it->second, true);
    }
    for (const auto& [name, new_val] : new_attrs) {
        if (!old_attrs.contains(name))
            note_changed_attr(name, {}, false, new_val, true);
    }
    return out;
}

// Defer SVG markup synthesis during non-SVG targeted metric flushes when intrinsic
// dimensions are known from explicit width+height attributes or a valid viewBox,
// supplying viewBox dimensions directly to ElementSVG to bypass SVGCache.
bool try_defer_svg_element(const UiElementRecord& rec, Rml::Element& raw) {
#if BBLITE_UI_INLINE_SVG
    if (rec.attributes.contains("crop-to-content"))
        return false;
    auto* svg_element = dynamic_cast<Rml::ElementSVG*>(&raw);
    if (!svg_element)
        return false;
    const bool has_w = raw.HasAttribute("width");
    const bool has_h = raw.HasAttribute("height");
    if (has_w && has_h) {
        svg_element->SetDeferredIntrinsicSize(Rml::Vector2f(0.f, 0.f));
        return true;
    }
    if (!has_w && !has_h) {
        if (const auto vb = pal::ui_svg_view_box(rec)) {
            svg_element->SetDeferredIntrinsicSize(
                Rml::Vector2f(static_cast<float>((*vb)[2]), static_cast<float>((*vb)[3])));
            return true;
        }
    }
    return false;
#else
    static_cast<void>(rec);
    static_cast<void>(raw);
    return false;
#endif
}

bool content_emptiness_changed(const ProjectedUiElement& projected,
                               const UiElementRecord& record) noexcept {
    return record.children.empty() && (projected.text.empty() && projected.inner_rml.empty()) !=
                                          (record.text.empty() && record.inner_rml.empty());
}

template <typename InvSet, typename Siblings, typename MarkFn>
void mark_preceding_has_siblings(const Engine& engine, const InvSet& has_subject_inv,
                                 const Siblings& siblings, std::size_t limit, MarkFn&& mark) {
    if (has_subject_inv.empty())
        return;
    const std::size_t count = std::min(limit, siblings.size());
    for (std::size_t i = 0; i < count; ++i) {
        const UiElementHandle candidate = siblings[i];
        if (candidate.value >= engine.ui_elements.size())
            continue;
        const auto& candidate_rec = engine.ui_elements[candidate.value];
        if (candidate_rec.tag != "#text" && candidate_rec.tag != "style" &&
            has_subject_inv.matches_record(candidate_rec)) {
            mark(candidate);
        }
    }
}

template <typename InvSet, typename MarkFn>
void mark_preceding_has_siblings_of(const Engine& engine, const InvSet& has_subject_inv,
                                    UiElementHandle handle, MarkFn&& mark) {
    if (has_subject_inv.empty() || handle.value >= engine.ui_elements.size())
        return;
    const UiElementHandle parent = engine.ui_elements[handle.value].parent;
    if (parent.value == invalid_handle || parent.value >= engine.ui_elements.size())
        return;
    const auto& siblings = engine.ui_elements[parent.value].children;
    for (std::size_t i = 0; i < siblings.size(); ++i) {
        if (siblings[i].value == handle.value) {
            mark_preceding_has_siblings(engine, has_subject_inv, siblings, i, mark);
            return;
        }
    }
}

template <typename Handle> struct ChildHandleLookup {
    const std::vector<Handle>& list;
    std::unordered_set<std::uint64_t> set;

    ChildHandleLookup(const std::vector<Handle>& items, std::size_t queries) : list(items) {
        if (items.size() * queries > 64) {
            set.reserve(items.size());
            for (const UiElementHandle h : items)
                set.insert(pack(h));
        }
    }

    static std::uint64_t pack(UiElementHandle h) noexcept {
        return (static_cast<std::uint64_t>(h.generation) << 32u) | h.value;
    }

    bool contains(UiElementHandle h) const {
        if (!set.empty())
            return set.contains(pack(h));
        return std::find(list.begin(), list.end(), h) != list.end();
    }
};

} // namespace

bool UiRmlRuntime::update_element(UiElementHandle handle, bool force_style_recheck,
                                  bool sync_children) {
    UiFlagScope projection_scope(projecting);
    ProjectedUiElement& projected = handle_at(projected_elements, handle);
    UiElementRecord& record = ui_element(engine, handle);
    if (!projected.element || (!force_style_recheck && sync_children && !projected.branch_changed))
        return false;
    Rml::Element& raw = *projected.element;
    if (record.tag == "input" && (dynamic_cast<UiColorInput*>(&raw) != nullptr) !=
                                     (ui_get_attribute(engine, handle, "type") == "color"))
        throw std::runtime_error(
            "Changing a projected input between color and another type is not represented.");
    if (record.tag == "#text") {
        projected.parent = record.parent;
        replace_projected_text_node(projected, record, raw);
        return false;
    }
    const bool attrs_changed = projected.attributes != record.attributes;
    const bool style_props_changed = projected.style_properties != record.style_properties ||
                                     projected.style_property_order != record.style_property_order;
    const bool text_changed = projected.text != record.text;
    const bool inner_rml_changed = projected.inner_rml != record.inner_rml;
    const bool markup_content_changed =
        projected.markup_content_overridden != record.markup_content_overridden;
    const bool pointer_listeners = has_pointer_listeners(handle, record);
    bool listeners_changed =
        projected.had_pointer_listeners != pointer_listeners ||
        (!record.click_callbacks.empty() && !projected.click_listener_attached);
    if (!listeners_changed) {
        for (const auto& [event_type, listeners] : record.event_callbacks) {
            static_cast<void>(listeners);
            if (!projected.event_listeners_attached.contains(event_type)) {
                listeners_changed = true;
                break;
            }
        }
    }
    const bool checked_changed =
        record.tag == "input" && raw.HasAttribute("checked") != ui_get_checked(engine, handle);
    const bool selected_changed =
        record.tag == "option" && raw.HasAttribute("selected") != ui_get_selected(engine, handle);
    const bool parent_changed = projected.parent != record.parent;

    // Fast path: when neither this element nor its stylesheet/ancestors changed, skip private
    // selector matching, map copies, and SVG re-sync and only walk children.
    if (!force_style_recheck && !attrs_changed && !style_props_changed && !text_changed &&
        !inner_rml_changed && !markup_content_changed && !listeners_changed && !checked_changed &&
        !selected_changed && !parent_changed) {
        if (record.svg_namespace) {
            sync_svg_element(handle, raw, false, true);
            return false;
        }
        if (!sync_children)
            return false;
        Rml::Element& children_parent = raw;
        const bool order_changed = projected.child_order != record.children;
        // Selector and order changes are rechecked on the completed tree in sync_tree.
        // Forcing subsequent siblings here would project their entire subtrees twice.
        bool children_changed = order_changed;
        for (const UiElementHandle child : record.children) {
            const auto& child_record = ui_element(engine, child);
            if (child_record.tag == "style") {
                if (child.value < projected_elements.size()) {
                    projected_elements[child.value].parent = handle;
                    projected_elements[child.value].child_order = child_record.children;
                }
                continue;
            }
            if (sync_element(children_parent, child, false))
                children_changed = true;
        }
        for (const UiElementHandle child : record.markup_children) {
            if (!handle_at(projected_elements, child).element)
                bind_markup_descendant(handle, raw, child);
            if (update_element(child, false))
                children_changed = true;
        }
        if (order_changed) {
            tree_structure_or_selector_changed = true;
            const auto previous = std::exchange(projected.child_order, record.children);
            mark_child_order_dirty(handle, previous, projected.child_order);
            mark_intrinsic_ancestors_dirty(handle);
            if (record.tag == "select") {
                auto* select = rmlui_dynamic_cast<Rml::ElementFormControlSelect*>(&raw);
                if (select && select->GetNumOptions() > 0)
                    sync_child_order(*select->GetOption(0)->GetParentNode(), projected.child_order);
            } else
                sync_child_order(children_parent, projected.child_order);
        }
        if (children_changed && record.tag == "select")
            project_select_selection(raw, handle);
        return false;
    }

    const auto attribute_changed = [&](std::string_view name) {
        return attrs_changed &&
               attribute_value_changed(projected.attributes, record.attributes, name);
    };
    const SelectorAttrImpact attr_impact = classify_selector_attr_impact(
        projected.attributes, record.attributes, attrs_changed, checked_changed, selected_changed,
        [&](const std::string& name) { return is_selector_attribute(name, false); },
        private_descendant_inv, private_sibling_inv, decoration_descendant_inv,
        decoration_sibling_inv);
    const bool selector_changed = attr_impact.selector_changed;
    const bool priv_desc_hit = attr_impact.priv_desc_hit;
    const bool priv_sib_hit = attr_impact.priv_sib_hit;
    const bool dec_desc_hit = attr_impact.dec_desc_hit;
    const bool dec_sib_hit = attr_impact.dec_sib_hit;
    if (selector_changed) {
        tree_structure_or_selector_changed = true;
        dirty_has_trigger_handles.push_back(handle);
        if (priv_desc_hit)
            dirty_selector_handles.push_back(handle);
        if (priv_sib_hit)
            dirty_pass2_sibling_handles.push_back(handle);
        if (dec_desc_hit)
            dirty_decoration_subtree_handles.push_back(handle);
        if (dec_sib_hit)
            dirty_decoration_sibling_handles.push_back(handle);
        if (!dec_desc_hit)
            dirty_decoration_self_handles.push_back(handle);
    }
    if ((record.tag == "textarea" || record.tag == "input") &&
        ui_get_attribute(engine, handle, "type") != "file" && attribute_changed("value")) {
        auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(&raw);
        if (!control)
            throw std::runtime_error("RmlUi editable element lacks form control support.");
        const auto value = ui_get_form_value(engine, handle);
        if (control->GetValue() != value)
            control->SetValue(value);
    }
    const bool svg_attributes_changed = record.svg_namespace && attrs_changed;
    const Rml::Property* grad_prop = text_changed ? raw.GetProperty(gradient_property_id) : nullptr;
    const bool had_gradient =
        grad_prop && grad_prop->Get<Rml::String>().find('|') != Rml::String::npos;

    const bool inline_style_attr_changed = attribute_changed("style");
    bool inline_style_inherited_decoration =
        style_props_changed && style_properties_touch_inherited_decoration(
                                   projected.style_properties, record.style_properties);
    if (!inline_style_inherited_decoration && inline_style_attr_changed) {
        if (const auto it = projected.attributes.find("style"); it != projected.attributes.end())
            inline_style_inherited_decoration = style_text_touches_inherited_decoration(it->second);
        if (!inline_style_inherited_decoration) {
            if (const auto it = record.attributes.find("style"); it != record.attributes.end())
                inline_style_inherited_decoration =
                    style_text_touches_inherited_decoration(it->second);
        }
    }

    if (attrs_changed)
        apply_attribute_diff(projected, record, raw);
    apply_checked_selected(handle, raw, checked_changed, selected_changed);
    ++sync_updated_count;
    projected.parent = record.parent;
    if (dec_sib_hit && sheet_has_text_gradient) {
        invalidate_gradient_text();
    } else if (dec_desc_hit || inline_style_inherited_decoration || inner_rml_changed ||
               markup_content_changed) {
        invalidate_gradient_text_subtree(handle);
    } else if (selector_changed || gradient_style_property_changed(projected, record) ||
               had_gradient ||
               (text_changed &&
                projected.resolved_style.find("bbl-text-gradient:") != std::string::npos)) {
        invalidate_gradient_text_self(handle);
    }
    if (inner_rml_changed) {
        tree_structure_or_selector_changed = true;
        dirty_has_self_handles.push_back(handle);
        dirty_has_trigger_handles.push_back(handle);
        note_inner_rml_markers(record.inner_rml);
        const auto touches_form_control = [](std::string_view markup) {
            return (ascii_icontains(markup, "<input") && ascii_icontains(markup, "radio")) ||
                   ascii_icontains(markup, "<select") || ascii_icontains(markup, "<option") ||
                   ascii_icontains(markup, "<fieldset");
        };
        if (touches_form_control(record.inner_rml) || touches_form_control(projected.inner_rml))
            last_sync_had_form_state_dirty = true;
    }
    bool needs_subtree_dec = inline_style_inherited_decoration;
    const bool style_changed = sync_private_style(
        handle, style_props_changed,
        !needs_subtree_dec && !dec_desc_hit && !force_style_recheck ? &needs_subtree_dec : nullptr);
    mark_intrinsic_ancestors_dirty(handle);
    projected.attributes = record.attributes;

    // A concurrent tree edit can localize the post-layout passes to other roots.
    if (style_changed && !force_style_recheck) {
        if (needs_subtree_dec)
            dirty_decoration_subtree_handles.push_back(handle);
        else if (!selector_changed)
            dirty_decoration_self_handles.push_back(handle);
    }
    record_animation_property_change(handle, projected, record);
    projected.style_properties = record.style_properties;
    projected.style_property_order = record.style_property_order;
    projected.had_pointer_listeners = has_pointer_listeners(handle, record);

    if (record.svg_namespace) {
        sync_svg_element(handle, raw, svg_attributes_changed);
        attach_listeners(projected, handle);
        return selector_changed;
    }

    const bool text_wrapped = !record.text.empty() && text_needs_flex_wrapper(raw);
    if (projected.text != record.text || projected.inner_rml != record.inner_rml ||
        markup_content_changed || projected.text_wrapped != text_wrapped) {
        rewrap_projected_content(handle, projected, record, raw, text_wrapped);
    }

    attach_listeners(projected, handle);
    if (sync_children) {
        Rml::Element& children_parent = raw;
        const bool order_changed = projected.child_order != record.children;
        for (const UiElementHandle child : record.children) {
            const auto& child_record = ui_element(engine, child);
            if (child_record.tag == "style") {
                if (child.value < projected_elements.size()) {
                    projected_elements[child.value].parent = handle;
                    projected_elements[child.value].child_order = child_record.children;
                }
                continue;
            }
            sync_element(children_parent, child, force_style_recheck);
        }
        for (const UiElementHandle child : record.markup_children) {
            if (!handle_at(projected_elements, child).element)
                bind_markup_descendant(handle, raw, child);
            update_element(child, force_style_recheck);
        }
        if (order_changed) {
            tree_structure_or_selector_changed = true;
            const auto previous = std::exchange(projected.child_order, record.children);
            mark_child_order_dirty(handle, previous, projected.child_order);
            if (record.tag == "select") {
                auto* select = rmlui_dynamic_cast<Rml::ElementFormControlSelect*>(&raw);
                if (select && select->GetNumOptions() > 0)
                    sync_child_order(*select->GetOption(0)->GetParentNode(), projected.child_order);
            } else
                sync_child_order(children_parent, projected.child_order);
        }
    }
    project_select_selection(raw, handle);
    if (inner_rml_changed || markup_content_changed)
        dirty_decoration_subtree_handles.push_back(handle);
    else if (text_changed)
        dirty_decoration_self_handles.push_back(handle);
    return selector_changed;
}

std::optional<UiSvgFont> UiRmlRuntime::svg_font(const std::string& family, int weight,
                                                bool italic) const {
#if BBLITE_UI_INLINE_SVG
    if (!system_fonts)
        return std::nullopt;
    const auto source = system_fonts->face_source(
        family, italic ? Rml::Style::FontStyle::Italic : Rml::Style::FontStyle::Normal,
        static_cast<Rml::Style::FontWeight>(weight));
    if (!source)
        return std::nullopt;
    // The plugin loads a file's first face only.
    if (source->index != 0)
        throw std::runtime_error("Retained SVG text cannot draw face " +
                                 std::to_string(source->index) + " of " + source->path + ".");
    // The library outlives the faces it opened.
    FT_Library library = platform_font_library();
    struct Face {
        std::string family;
        FontOwner<FT_Face, &FT_Done_Face> face{nullptr, FT_Done_Face};
    };
    static thread_local std::map<std::string, Face> faces;
    auto found = faces.find(source->path);
    if (found == faces.end()) {
        // The plugin's font cache is process-wide: one name per file, registered again harmlessly.
        const std::string alias =
            "bbl-svg-face-" + std::to_string(std::hash<std::string>{}(source->path));
        FT_Face face = nullptr;
        if (!library || FT_New_Face(library, source->path.c_str(), 0, &face) ||
            !lunasvg_add_font_face_from_file(alias.c_str(), false, false, source->path.c_str())) {
            if (face)
                FT_Done_Face(face);
            throw std::runtime_error("Retained SVG text could not load " + source->path + ".");
        }
        found = faces.emplace(source->path, Face{alias, {face, FT_Done_Face}}).first;
    }
    FT_Face face = found->second.face.get();
    return UiSvgFont{found->second.family,
                     [face](char32_t codepoint, double size) {
                         FT_Fixed advance = 0;
                         if (FT_Get_Advance(face, FT_Get_Char_Index(face, codepoint),
                                            FT_LOAD_NO_SCALE, &advance))
                             return 0.0;
                         return static_cast<double>(advance) * size / face->units_per_EM;
                     },
                     static_cast<double>(face->ascender) / face->units_per_EM,
                     -static_cast<double>(face->descender) / face->units_per_EM};
#else
    static_cast<void>(family);
    static_cast<void>(weight);
    static_cast<void>(italic);
    return std::nullopt;
#endif
}

static bool svg_parent_ignores_pointer(Rml::Element& raw) {
    const auto* parent = raw.GetParentNode();
    return parent &&
           parent->GetComputedValues().pointer_events() == Rml::Style::PointerEvents::None;
}

static bool svg_shape_changed(const ProjectedUiElement& projected, const UiElementRecord& record) {
    return projected.attributes != record.attributes ||
           projected.style_properties != record.style_properties || projected.text != record.text ||
           projected.child_order != record.children;
}

static UiSvgTextStyle svg_text_style(Rml::Element& raw) {
    const auto& computed = raw.GetComputedValues();
    UiSvgTextStyle style;
    // The SVG's user units are CSS pixels: the computed size carries the density ratio.
    style.font_family = computed.font_family();
    style.font_size =
        computed.font_size() / Rml::ElementUtilities::GetDensityIndependentPixelRatio(&raw);
    style.font_weight = static_cast<int>(computed.font_weight());
    style.italic = computed.font_style() == Rml::Style::FontStyle::Italic;
    style.text_transform =
        computed.text_transform() == Rml::Style::TextTransform::Uppercase    ? "uppercase"
        : computed.text_transform() == Rml::Style::TextTransform::Lowercase  ? "lowercase"
        : computed.text_transform() == Rml::Style::TextTransform::Capitalize ? "capitalize"
                                                                             : "none";
    return style;
}

void UiRmlRuntime::sync_svg_element(UiElementHandle handle, Rml::Element& raw,
                                    bool attributes_changed, bool unchanged_root) {
    const auto& root = ui_element(engine, handle);
    const RetainedUiSelectorTree tree{engine, ui_active_element(engine), false};
    const UiSelectorMatcher matcher{tree};
    std::unordered_map<std::uint32_t, std::vector<std::pair<const UiStyleRule*, std::size_t>>>
        matched_rules_cache;
    auto& drawing = handle_at(projected_elements, handle);
    if (std::exchange(drawing.svg_markup_deferred, false)) {
        attributes_changed = true;
        unchanged_root = false;
#if BBLITE_UI_INLINE_SVG
        if (auto* svg_element = dynamic_cast<Rml::ElementSVG*>(&raw))
            svg_element->ClearDeferredIntrinsicSize();
#endif
    }
    auto previous = std::move(drawing.svg_drawing);
    drawing.svg_shapes_rects_valid = false;
    const auto& computed = raw.GetComputedValues();
    const auto color = computed.color();
    UiSvgDrawing next;
    auto& inputs = next.inputs;
    inputs.color = color;
    inputs.parent_ignores_pointer = svg_parent_ignores_pointer(raw);
    bool reusable = unchanged_root && previous && drawing.child_order == root.children;
    bool has_image = false;
    // Keep references only for this pass. Copy the matched declarations into
    // owned strings when replacing the drawing, not when reusing it.
    std::vector<std::tuple<UiElementHandle, std::size_t, std::uint32_t, std::string_view>>
        matched_inputs;
    const auto collect = [&](UiElementHandle node) -> const auto& {
        if (engine.dom_input && engine.dom_input->pointer_elements.contains(node.value))
            inputs.pointer_targets.push_back(node);
        const auto& record = ui_element(engine, node);
        next.external_inputs |= !record.click_callbacks.empty() || !record.event_callbacks.empty();
        auto& rules = matched_rules_cache[node.value];
        const auto match = [&](const UiStyleRule& rule, std::size_t order) {
            rules.emplace_back(&rule, order);
            matched_inputs.emplace_back(node, order, ui_style_rule_specificity(rule), rule.style);
        };
        if (node == handle)
            for_each_matching_style_rule(node, match, &next.external_inputs);
        else
            for_each_matching_svg_rule(node, matcher, match, next.external_inputs);
        return rules;
    };
    collect(handle);
    // Rules on shapes and texts may set presentation and text properties, which the markup
    // resolves, and authored variables; a private declaration carries another feature.
    const auto sync_shape = [&](const auto& self, UiElementHandle node) -> void {
        // Shapes have no separate RmlUi element. Keep their inputs so the inline update
        // path can tell when it must rebuild this root's markup and hit regions.
        const auto& record = ui_element(engine, node);
        auto& projected = handle_at(projected_elements, node);
        projected.parent = record.parent;
        projected.had_pointer_listeners = has_pointer_listeners(node, record);
        has_image = has_image || record.tag == "image";
        if (!inputs.text && (record.tag == "text" || record.tag == "textPath"))
            inputs.text = svg_text_style(raw);
        if (!ui_svg_shape(record) || !record.inner_rml.empty() || !record.event_callbacks.empty() ||
            !record.click_callbacks.empty() || svg_shape_changed(projected, record)) {
            reusable = false;
            projected.attributes = record.attributes;
            projected.style_properties = record.style_properties;
            projected.text = record.text;
            projected.child_order = record.children;
        }
        for (const auto& match : collect(node)) {
            for_each_css_declaration(match.first->style, [](std::string_view declaration) {
                const auto colon = declaration.find(':');
                const auto name = js::string_lower(std::string(trim_css_token(declaration.substr(
                    0, colon == std::string_view::npos ? declaration.size() : colon))));
                // text-shadow:none lowers to an empty RmlUi effect list. The SVG plugin
                // paints its own glyphs without inheriting the surrounding font effects.
                if (name == "font-effect" && colon != std::string_view::npos &&
                    ascii_iequals(split_css_important(declaration.substr(colon + 1)).first, "none"))
                    return;
                if (!name.empty() && !ui_svg_text_style_property(name) &&
                    !(name.starts_with("--") && !name.starts_with("--bbl-")))
                    throw std::runtime_error("Stylesheet property '" + name +
                                             "' on an SVG shape requires SVG DOM projection.");
            });
        }
        for (const auto& child : record.children)
            self(self, child);
    };
    for (const auto& child : root.children)
        sync_shape(sync_shape, child);
    // The filter resolver accepts absolute lengths and currentColor, already
    // tracked by the matched declarations, shape records and root color.
    const auto same_face = [&](const UiSvgDrawing::Face& face) {
        const auto font = svg_font(face.family, face.weight, inputs.text->italic);
        return font && font->family == face.resolved;
    };
    next.external_inputs |= has_image || inputs.text.has_value();
    if (next.external_inputs)
        track_indexed_flag(svg_external_input_indices, in_svg_external_inputs, handle.value);
    if (reusable && !has_image && previous->inputs == inputs &&
        std::equal(matched_inputs.begin(), matched_inputs.end(), previous->rules.begin(),
                   previous->rules.end()) &&
        std::ranges::all_of(previous->faces, same_face)) {
        previous->external_inputs = next.external_inputs;
        drawing.svg_drawing = std::move(previous);
        return;
    }
    UiSvgContext context;
#if BBLITE_UI_SVG_IMAGES && BBLITE_HAS_IMAGE_DECODER
    context.image = [this](const std::string& href) {
        return ui_image_bitmap(engine, href, [&] {
            const auto parsed = ui_parse_svg_image_href(href);
            if (!parsed)
                throw std::runtime_error("Invalid retained SVG image URL.");
            return parsed->is_data_url
                       ? js::base64_to_bytes(std::string_view(href).substr(href.find(',') + 1))
                       : svg_image_bytes(href, *parsed);
        });
    };
#endif
    context.shadows = [&raw](const std::string& filters) {
        return resolve_svg_shadows(raw, filters);
    };
    context.color = "rgba(" + std::to_string(color.red) + "," + std::to_string(color.green) + "," +
                    std::to_string(color.blue) + "," + std::to_string(color.alpha / 255.0) + ")";
    if (inputs.text)
        context.text = *inputs.text;
    context.fonts = [&](const std::string& family, int weight, bool italic) {
        auto font = svg_font(family, weight, italic);
        if (font && !has_image)
            next.faces.push_back({family, weight, font->family});
        return font;
    };
    // pointer-events inherits: the root's parent gives the value the root does not declare.
    if (inputs.parent_ignores_pointer)
        context.pointer_events = "none";
    auto markup = ui_svg_markup(
        engine, handle,
        [&](UiElementHandle node, std::string_view property) {
            const auto& record = ui_element(engine, node);
            const auto& matched = matched_rules_cache.at(node.value);
            return cascade_declaration(record, property, [&](auto&& callback) {
                for (const auto& [rule, order] : matched)
                    callback(*rule, order);
                return active_style_rule_count;
            });
        },
        context);
    next.current_color = markup.current_color;
    if (markup.current_color) {
        if (raw.GetAttribute<Rml::String>("data-bbl-current-color", "") != "true")
            raw.SetAttribute("data-bbl-current-color", "true");
    } else {
        raw.RemoveAttribute("data-bbl-current-color");
        raw.RemoveProperty("image-color");
    }
#if BBLITE_UI_INLINE_SVG
    auto* svg = dynamic_cast<UiSvgRootElement*>(&raw);
    if (svg && (svg->filters ? *svg->filters != markup.filters : !markup.filters.empty())) {
        svg->filters = markup.filters.empty()
                           ? nullptr
                           : std::make_shared<const UiSvgFilters>(std::move(markup.filters));
        attributes_changed = true;
    }
#endif
    if (attributes_changed || drawing.svg_markup != markup.source) {
        raw.SetInnerRML(inline_svg_images(markup.source));
        drawing.svg_markup = std::move(markup.source);
    }
    drawing.child_order = root.children;
    // Children taking the pointer make RmlUi's hit test reach the root, which answers for
    // them; its own box then takes the pointer only as its own pointer-events say.
    const bool children_take_pointer =
        std::any_of(markup.hits.begin(), markup.hits.end(),
                    [](const pal::UiSvgHitShape& hit) { return hit.pointer; });
    drawing.svg_hits = std::move(markup.hits);
    drawing.svg_view_box = markup.view_box;
    // Index the same geometry used for hit testing once per drawing, not once per
    // shape per layout. A textPath contributes to the box of its text parent.
    next.bounds.reserve(drawing.svg_hits.size());
    for (const auto& hit : drawing.svg_hits) {
        if (!hit.bounds)
            continue;
        for (const UiElementHandle target :
             {hit.target, UiElementHandle{ui_element(engine, hit.target).parent}}) {
            if (target != handle)
                next.bounds[target.value].include(*hit.bounds);
        }
    }
#if BBLITE_UI_INLINE_SVG
    if (svg) {
        svg->own_events = markup.takes_pointer;
        svg->hit = children_take_pointer
                       ? std::function<std::optional<UiElementHandle>(Rml::Vector2f)>(
                             [this, handle](Rml::Vector2f point) { return svg_hit(handle, point); })
                       : nullptr;
    }
#endif
    drawing.svg_pointer_events.set_string(raw, "pointer-events",
                                          children_take_pointer && !markup.takes_pointer
                                              ? std::optional<Rml::String>{"auto"}
                                              : std::nullopt);
    // Image roots also need post-layout style reconciliation, but never
    // reuse their markup: the resource can change independently of the DOM.
    if (!has_image)
        next.rules.assign(matched_inputs.begin(), matched_inputs.end());
    drawing.svg_drawing = std::make_unique<UiSvgDrawing>(std::move(next));
    ++drawing.svg_drawing_revision;
    drawing.svg_shapes_rects_valid = false;
}

void UiRmlRuntime::record_projected_revisions() {
    projected_revision = engine.ui_revision;
    projected_text_revision = engine.ui_text_revision;
    projected_record_revision = engine.ui_record_revision;
    const std::uint64_t next_dom_input = dom_input_revision();
    if (projected_dom_input_revision != next_dom_input) {
        projected_dom_input_revision = next_dom_input;
        projected_pointer_elements.clear();
        if (engine.dom_input) {
            projected_pointer_elements.assign(engine.dom_input->pointer_elements.begin(),
                                              engine.dom_input->pointer_elements.end());
        }
    }
    pending_dirty_indices_valid = false;
}

bool UiRmlRuntime::sync_text_updates() {
    auto& cpu = render_interface.cpu;
    const auto fallback = [&](const char* reason, std::uint32_t node = invalid_handle) {
        if (cpu.enabled) {
            cpu.sample.text_path = reason;
            cpu.sample.fallback_node = node;
        }
        return false;
    };
    if (!engine.ui_only_text_changed_since(projected_revision, projected_text_revision))
        return fallback("mixed");
    struct Update {
        std::uint32_t index;
        std::uint32_t generation;
        ProjectedUiElement* projected;
        Rml::ElementText* text;
        const std::string* value;
    };
    std::vector<Update> updates;
    const auto inspect_index = [&](std::uint32_t index) -> bool {
        if (index >= engine.ui_elements.size() || index >= projected_elements.size())
            return true;
        const auto& record = engine.ui_elements[index];
        if (record.text_revision <= projected_text_revision)
            return true;
        if (ui_svg_shape(record))
            return fallback("svg-text", index);
        auto& projected = projected_elements[index];
        auto* element = projected.element;
        if (!element)
            return true;
        // Generated content, gradients and control internals may own text
        // children. Only an unchanged, single authored text child is safe.
        if (element->GetNumChildren() != 1)
            return fallback("children", index);
        if (const Rml::Property* prop = element->GetProperty(gradient_property_id);
            prop && prop->Get<Rml::String>().find('|') != Rml::String::npos)
            return fallback("gradient", index);
        auto* child = element->GetChild(0);
        if (projected.text_wrapped) {
            if (child->GetTagName() != "span" || child->GetNumChildren() != 1)
                return fallback("wrapper", index);
            child = child->GetChild(0);
        }
        auto* text = dynamic_cast<Rml::ElementText*>(child);
        if (!text || text->GetText() != projected.text)
            return fallback("text", index);
        updates.push_back({index, record.generation, &projected, text, &record.text});
        return true;
    };
    if (pending_dirty_indices_valid && pending_dirty_revision == engine.ui_revision) {
        if (!for_each_pending_dirty_index(inspect_index))
            return false;
    } else {
        for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index) {
            if (!inspect_index(index))
                return false;
        }
    }
    clear_changed_branches();
    last_sync_dirty_roots.clear();
    last_sync_dirty_self.clear();
    last_sync_dirty_self.reserve(updates.size());
    for (const auto& update : updates) {
        mark_branch_changed_with_ancestors(update.index);
        update.text->SetText(*update.value);
        update.projected->text = *update.value;
        const UiElementHandle updated_handle{update.index, update.generation};
        last_sync_dirty_self.push_back(updated_handle);
        mark_intrinsic_ancestors_dirty(updated_handle);
    }
    last_sync_was_full = false;
    last_sync_pruned = false;
    record_projected_revisions();
    if (cpu.enabled) {
        ++cpu.sample.text_batches;
        cpu.sample.text_nodes += static_cast<std::uint32_t>(updates.size());
        cpu.sample.text_path = "retained";
    }
    return true;
}

bool UiRmlRuntime::sync_inline_updates() {
    inline_touched_intrinsic = false;
    auto& cpu = render_interface.cpu;
    const auto fail = [&](const char* reason, const UiElementRecord* rec = nullptr,
                          std::uint32_t node = invalid_handle) {
        if (cpu.enabled) {
            cpu.sample.text_path = reason;
            cpu.sample.fallback_node = node;
        }
        if (::bbl::pal::runtime_trace_enabled() && cpu.frame > 1000) {
            std::cerr << "[inline-fallback] reason=" << reason;
            if (rec) {
                std::cerr << " tag=" << rec->tag;
                if (const auto it = rec->attributes.find("class"); it != rec->attributes.end())
                    std::cerr << " class=" << it->second;
            }
            std::cerr << "\n";
        }
        return false;
    };
    if (projected_elements.size() > engine.ui_elements.size() ||
        projected_root_children != engine.ui_root_children) {
        return fail("size-or-roots");
    }
    if (private_styles_pending())
        return fail("style-rules-dirty");
    // A sheet swap restyles every inline SVG. A metric flush leaves that to the paint, as
    // `sync_tree` does for it: the restyle stays pending, and this update needs no tree walk.
    if (svg_style_sheet_dirty) {
        if (!defer_non_target_svg())
            return fail("style-rules-dirty");
        deferred_paint_svg = true;
    }
    const std::size_t old_projected_size = projected_elements.size();
    std::vector<std::uint32_t> struct_parents;
    std::vector<std::uint32_t> detached_candidates;
    const auto add_struct_parent = [&](std::uint32_t p_idx) {
        if (std::find(struct_parents.begin(), struct_parents.end(), p_idx) == struct_parents.end())
            struct_parents.push_back(p_idx);
    };
    const bool can_do_structural =
        projected_revision != ~std::uint64_t{0} && !reachable_scratch.empty();
    bool has_structural = false;
    bool has_new_attached = false;
    for (std::size_t idx = old_projected_size; idx < engine.ui_elements.size(); ++idx) {
        const auto& record = engine.ui_elements[idx];
        if (record.attached_to_root || record.markup_owner.value != invalid_handle ||
            record.markup_node_id != invalid_handle || record.tag == "style" ||
            ui_svg_shape(record))
            return fail("new-attached-or-special", &record, static_cast<std::uint32_t>(idx));
        if (record.retired)
            continue;
        if (record.parent.value != invalid_handle && record.parent.value < old_projected_size) {
            const std::uint32_t p_idx = record.parent.value;
            if (!can_do_structural || p_idx >= reachable_scratch.size() ||
                !reachable_scratch[p_idx] || !projected_elements[p_idx].element)
                return fail("new-attached-or-special", &record, static_cast<std::uint32_t>(idx));
            has_new_attached = true;
            has_structural = true;
            add_struct_parent(p_idx);
        }
    }
    const bool sparse =
        engine.ui_only_records_changed_since(projected_revision, projected_record_revision);
    const bool dom_input_unchanged = dom_input_revision() == projected_dom_input_revision;
    struct DirtySvgRoot {
        std::uint32_t index = 0;
        bool attrs_changed = false;
        bool unchanged_root = true;
    };
    std::vector<std::uint32_t> dirty_indices;
    // Clears the marks of `dirty_indices` on every way out.
    const struct DirtyIndexMarks {
        const std::vector<std::uint32_t>& indices;
        std::vector<std::uint8_t>& marks;
        ~DirtyIndexMarks() {
            for (const std::uint32_t index : indices)
                marks[index] = 0;
        }
    } dirty_index_marks{dirty_indices, inline_dirty_marks_scratch};
    std::vector<DirtySvgRoot> dirty_svg_roots;
    std::vector<std::uint32_t> metric_request_indices;
    const auto add_dirty_svg_root = [&](std::uint32_t root_index, bool root_attrs_changed,
                                        bool root_unchanged) {
        for (DirtySvgRoot& entry : dirty_svg_roots) {
            if (entry.index == root_index) {
                entry.attrs_changed = entry.attrs_changed || root_attrs_changed;
                entry.unchanged_root = entry.unchanged_root && root_unchanged;
                return;
            }
        }
        dirty_svg_roots.push_back({root_index, root_attrs_changed, root_unchanged});
    };
    const auto add_dirty_index = [&](std::uint32_t index) {
        track_indexed_flag(dirty_indices, inline_dirty_marks_scratch, index);
    };
    const auto is_eligible_struct_parent = [](const UiElementRecord& rec,
                                              const ProjectedUiElement& proj) -> bool {
        return !rec.retired && proj.element != nullptr && proj.parent == rec.parent &&
               rec.tag != "style" && rec.tag != "select" && rec.tag != "option" &&
               rec.tag != "textarea" && rec.tag != "input" && rec.tag != "fieldset" &&
               rec.tag != "canvas" && rec.tag != "svg" && !rec.svg_namespace &&
               rec.markup_children.empty() && rec.inner_rml.empty() && proj.inner_rml.empty();
    };
    const auto check_index = [&](std::uint32_t index) -> bool {
        if (index >= old_projected_size)
            return true;
        const auto& record = engine.ui_elements[index];
        const auto& projected = projected_elements[index];
        const UiElementHandle handle{index, record.generation};
        if (sparse && record.record_revision <= projected_record_revision) {
            if (!dom_input_unchanged && (projected.element || ui_svg_shape(record)) &&
                projected.had_pointer_listeners != has_pointer_listeners(handle, record)) {
                if (ui_svg_shape(record)) {
                    if (const auto root = svg_root_of(handle);
                        root && projected_elements[root->value].element)
                        add_dirty_svg_root(root->value, false, true);
                } else {
                    add_dirty_index(index);
                }
            }
            return true;
        }
        if (record.retired) {
            if (projected.element != nullptr) {
                if (!can_do_structural)
                    return fail("retired-element", &record, index);
                has_structural = true;
                detached_candidates.push_back(index);
                return true;
            }
            if (ui_svg_shape(record) &&
                (svg_root_of(handle) || projected.parent.value != invalid_handle))
                return fail("retired-svg-shape", &record, index);
            return true;
        }
        if (!projected.element) {
            if (record.attached_to_root && record.tag != "style")
                return fail("unprojected-root", &record, index);
            if (record.markup_owner.value != invalid_handle ||
                record.markup_node_id != invalid_handle)
                return fail("unprojected-markup", &record, index);
            if (ui_svg_shape(record)) {
                const bool shape_mutated =
                    svg_shape_changed(projected, record) || projected.parent != record.parent ||
                    projected.had_pointer_listeners != has_pointer_listeners(handle, record);
                if (!shape_mutated)
                    return true;
                const auto root = svg_root_of(handle);
                if (projected.parent != record.parent || projected.child_order != record.children) {
                    if (root || projected.parent.value != invalid_handle)
                        return fail("svg-shape-structure", &record, index);
                    return true;
                }
                if (root && projected_elements[root->value].element) {
                    add_dirty_svg_root(root->value, false, true);
                }
            }
            return true;
        }
        if (record.tag == "style" ||
            projected.markup_content_overridden != record.markup_content_overridden) {
            return fail("structure", &record, index);
        }
        if (projected.parent != record.parent) {
            if (!can_do_structural || record.parent.value != invalid_handle)
                return fail("structure", &record, index);
            has_structural = true;
            detached_candidates.push_back(index);
            return true;
        }
        if (projected.child_order != record.children) {
            if (!can_do_structural || !is_eligible_struct_parent(record, projected))
                return fail("structure", &record, index);
            has_structural = true;
            add_struct_parent(index);
        }
        const bool inner_rml_changed = projected.inner_rml != record.inner_rml;
        if (inner_rml_changed) {
            const bool simple_inner_rml =
                !any_private_rule_uses_has && !record.svg_namespace && record.tag != "select" &&
                record.tag != "textarea" && record.markup_children.empty() &&
                record.children.empty() && !ascii_icontains(record.inner_rml, "<svg") &&
                !ascii_icontains(projected.inner_rml, "<svg") &&
                !ascii_icontains(record.inner_rml, "<style") &&
                !ascii_icontains(projected.inner_rml, "<style") &&
                !ascii_icontains(record.inner_rml, "<canvas") &&
                !ascii_icontains(projected.inner_rml, "<canvas") &&
                !ascii_icontains(record.inner_rml, "<input") &&
                !ascii_icontains(projected.inner_rml, "<input") &&
                !ascii_icontains(record.inner_rml, "<select") &&
                !ascii_icontains(projected.inner_rml, "<select") &&
                !ascii_icontains(record.inner_rml, "<option") &&
                !ascii_icontains(projected.inner_rml, "<option") &&
                !ascii_icontains(record.inner_rml, "<fieldset") &&
                !ascii_icontains(projected.inner_rml, "<fieldset");
            if (!simple_inner_rml)
                return fail("structure", &record, index);
        }
        const bool attr_changed = projected.attributes != record.attributes;
        if (attr_changed) {
            if (record.tag == "input" &&
                attribute_value_changed(projected.attributes, record.attributes, "type"))
                return fail("input-type", &record, index);
            if (record.tag == "select" || record.tag == "option" || record.tag == "fieldset")
                return fail("form-control-attr", &record, index);
        }
        const bool style_changed = projected.style_properties != record.style_properties ||
                                   projected.style_property_order != record.style_property_order;
        const bool pointer_listeners_changed =
            projected.had_pointer_listeners != has_pointer_listeners(handle, record);
        bool listeners_changed = pointer_listeners_changed || (!record.click_callbacks.empty() &&
                                                               !projected.click_listener_attached);
        if (!listeners_changed) {
            for (const auto& [event_type, event_cbs] : record.event_callbacks) {
                static_cast<void>(event_cbs);
                if (!projected.event_listeners_attached.contains(event_type)) {
                    listeners_changed = true;
                    break;
                }
            }
        }
        const bool text_changed = projected.text != record.text;
        const bool checked_changed =
            record.tag == "input" &&
            projected.element->HasAttribute("checked") != ui_get_checked(engine, handle);
        const bool selected_changed =
            record.tag == "option" &&
            projected.element->HasAttribute("selected") != ui_get_selected(engine, handle);
        if (selected_changed ||
            (checked_changed && ascii_iequals(ui_get_attribute(engine, handle, "type"), "radio")))
            return fail("checked-or-selected", &record, index);
        if (attr_changed || style_changed || text_changed || inner_rml_changed || checked_changed ||
            listeners_changed)
            add_dirty_index(index);
        else if (record.computed_style_requested || record.client_rect_requested) {
            if (std::find(metric_request_indices.begin(), metric_request_indices.end(), index) ==
                metric_request_indices.end())
                metric_request_indices.push_back(index);
        }
        return true;
    };
    const bool use_dirty_list =
        sparse && pending_dirty_indices_valid && pending_dirty_revision == engine.ui_revision;
    if (use_dirty_list) {
        if (!for_each_pending_dirty_index(check_index))
            return false;
        if (has_new_attached) {
            const std::size_t initial_struct_count = struct_parents.size();
            for (std::size_t si = 0; si < initial_struct_count; ++si) {
                if (!check_index(struct_parents[si]))
                    return false;
            }
        }
        if (!dom_input_unchanged) {
            static_cast<void>(for_each_changed_pointer_listener([&](std::uint32_t index) {
                if (index >= old_projected_size)
                    return true;
                const auto& record = engine.ui_elements[index];
                const UiElementHandle handle{index, record.generation};
                if (ui_svg_shape(record)) {
                    if (const auto root = svg_root_of(handle);
                        root && projected_elements[root->value].element)
                        add_dirty_svg_root(root->value, false, true);
                } else if (projected_elements[index].element) {
                    add_dirty_index(index);
                }
                return true;
            }));
        }
    } else {
        for (std::uint32_t index = 0; index < old_projected_size; ++index) {
            if (!check_index(index))
                return false;
        }
    }

    struct InlineParentDiff {
        std::uint32_t parent_index = 0;
        std::vector<UiElementHandle> removed;
        std::vector<UiElementHandle> added;
    };
    std::vector<InlineParentDiff> parent_diffs;
    if (has_structural) {
        if (!can_do_structural || struct_parents.empty() || (color_popup && !color_popup->closed()))
            return fail("structure");
        const auto is_disallowed_structural_node = [](const UiElementRecord& rec) -> bool {
            if (rec.tag == "style" || rec.tag == "canvas" || rec.tag == "svg" ||
                rec.svg_namespace || ui_svg_shape(rec) || rec.tag == "select" ||
                rec.tag == "option" || rec.tag == "fieldset")
                return true;
            if (rec.tag == "input") {
                if (const auto type_it = rec.attributes.find("type");
                    type_it != rec.attributes.end() && (ascii_iequals(type_it->second, "radio") ||
                                                        ascii_iequals(type_it->second, "color")))
                    return true;
            }
            return false;
        };
        std::unordered_set<std::uint32_t> removed_roots;
        std::unordered_set<std::uint32_t> added_nodes;
        const auto validate_removed_subtree = [&](const auto& self, std::uint32_t idx) -> bool {
            if (idx >= old_projected_size || idx >= engine.ui_elements.size())
                return false;
            const auto& rec = engine.ui_elements[idx];
            const auto& proj = projected_elements[idx];
            const UiElementHandle h{idx, rec.generation};
            if (is_disallowed_structural_node(rec) || !rec.markup_children.empty() ||
                !rec.inner_rml.empty() || !proj.inner_rml.empty())
                return false;
            if (h == projected_focused || h == engine.ui_focused_element ||
                h == suppressed_hidden_focus ||
                (proj.element && (proj.element == context->GetFocusElement() ||
                                  proj.element == focus_within_target)))
                return false;
            for (const UiElementHandle c : proj.child_order) {
                if (c.value >= old_projected_size || c.value >= engine.ui_elements.size())
                    return false;
                const auto& crec = engine.ui_elements[c.value];
                if (crec.parent.value != invalid_handle && crec.parent.value != idx)
                    return false;
                if (!self(self, c.value))
                    return false;
            }
            return true;
        };
        const auto validate_added_subtree = [&](const auto& self, UiElementHandle h,
                                                UiElementHandle expected_parent) -> bool {
            if (h.value >= engine.ui_elements.size())
                return false;
            if (!added_nodes.insert(h.value).second)
                return false;
            const auto& rec = engine.ui_elements[h.value];
            if (rec.retired || rec.parent != expected_parent || rec.attached_to_root ||
                rec.markup_owner.value != invalid_handle || rec.markup_node_id != invalid_handle ||
                !rec.markup_children.empty() || !rec.inner_rml.empty() ||
                is_disallowed_structural_node(rec))
                return false;
            if (h.value < reachable_scratch.size() && reachable_scratch[h.value])
                return false;
            if (h.value < old_projected_size && projected_elements[h.value].element != nullptr)
                return false;
            if (h == engine.ui_focused_element)
                return false;
            for (const UiElementHandle c : rec.children) {
                if (!self(self, c, h))
                    return false;
            }
            return true;
        };
        parent_diffs.reserve(struct_parents.size());
        for (const std::uint32_t p_idx : struct_parents) {
            if (p_idx >= old_projected_size || p_idx >= reachable_scratch.size() ||
                !reachable_scratch[p_idx])
                return fail("structure");
            const auto& rec = engine.ui_elements[p_idx];
            const auto& proj = projected_elements[p_idx];
            if (!is_eligible_struct_parent(rec, proj))
                return fail("structure", &rec, p_idx);
            const UiElementHandle p_handle{p_idx, rec.generation};
            InlineParentDiff diff;
            diff.parent_index = p_idx;
            const ChildHandleLookup new_lookup(rec.children, proj.child_order.size());
            for (const UiElementHandle old_c : proj.child_order) {
                if (!new_lookup.contains(old_c)) {
                    if (old_c.value >= old_projected_size ||
                        old_c.value >= engine.ui_elements.size() ||
                        engine.ui_elements[old_c.value].parent.value != invalid_handle ||
                        !validate_removed_subtree(validate_removed_subtree, old_c.value))
                        return fail("structure", &rec, p_idx);
                    diff.removed.push_back(old_c);
                    removed_roots.insert(old_c.value);
                }
            }
            const ChildHandleLookup old_lookup(proj.child_order, rec.children.size());
            for (const UiElementHandle new_c : rec.children) {
                if (!old_lookup.contains(new_c)) {
                    if (!validate_added_subtree(validate_added_subtree, new_c, p_handle))
                        return fail("new-attached-or-special",
                                    new_c.value < engine.ui_elements.size()
                                        ? &engine.ui_elements[new_c.value]
                                        : &rec,
                                    new_c.value);
                    diff.added.push_back(new_c);
                }
            }
            parent_diffs.push_back(std::move(diff));
        }
        // Reject if any structural parent itself lies inside a removed subtree.
        for (const std::uint32_t p_idx : struct_parents) {
            std::uint32_t cur = p_idx;
            for (std::size_t depth = 0; depth < old_projected_size && cur != invalid_handle;
                 ++depth) {
                if (removed_roots.contains(cur))
                    return fail("structure", &engine.ui_elements[p_idx], p_idx);
                cur = cur < old_projected_size ? projected_elements[cur].parent.value
                                               : invalid_handle;
            }
        }
        // Verify every detached or retired projected element is covered by a validated removal.
        for (const std::uint32_t det : detached_candidates) {
            bool covered = false;
            std::uint32_t cur = det;
            for (std::size_t depth = 0; depth < old_projected_size && cur != invalid_handle;
                 ++depth) {
                if (removed_roots.contains(cur)) {
                    covered = true;
                    break;
                }
                cur = cur < old_projected_size ? projected_elements[cur].parent.value
                                               : invalid_handle;
            }
            if (!covered)
                return fail("structure", &engine.ui_elements[det], det);
        }
    }

    if (old_projected_size < engine.ui_elements.size())
        ensure_projection_size();
    clear_changed_branches();
    for (const std::uint32_t index : dirty_indices)
        mark_branch_changed_with_ancestors(index);
    for (const InlineParentDiff& diff : parent_diffs) {
        mark_branch_changed_with_ancestors(diff.parent_index);
        const auto raise_added_subtree = [&](const auto& self, UiElementHandle h) -> void {
            if (h.value >= projected_elements.size() || h.value >= engine.ui_elements.size())
                return;
            raise_branch_changed(h.value);
            for (const UiElementHandle c : engine.ui_elements[h.value].children)
                self(self, c);
        };
        for (const UiElementHandle added : diff.added)
            raise_added_subtree(raise_added_subtree, added);
    }
    for (const DirtySvgRoot& svg_root : dirty_svg_roots)
        mark_branch_changed_with_ancestors(svg_root.index);
    if (dom_input_revision() != projected_dom_input_revision) {
        static_cast<void>(for_each_changed_pointer_listener([&](std::uint32_t index) {
            mark_branch_changed_with_ancestors(index);
            return true;
        }));
    }
    inline_touched_layout = false;
    inline_touched_transform = false;
    inline_touched_outline = false;
    inline_touched_interaction_state = !parent_diffs.empty();
    inline_touched_decoration_inputs = inline_touched_interaction_state;
    bool any_pass2_needed = false;
    bool any_selector_attr_changed = false;
    bool any_svg_ancestor_dirty = false;
    bool pruned_any = false;
    sync_updated_count = 0;
    sync_resolved_count = 0;
    clear_dirty_handles();
    tree_structure_or_selector_changed = false;
    last_sync_dirty_roots.clear();
    last_sync_dirty_self.clear();
    last_sync_dirty_metric_roots.clear();

    if (!parent_diffs.empty()) {
        grow_geometric(reachable_scratch, engine.ui_elements.size(), std::uint8_t{0});
        grow_geometric(in_connected_list, engine.ui_elements.size(), std::uint8_t{0});
        for (const InlineParentDiff& diff : parent_diffs) {
            for (const UiElementHandle old_c : diff.removed) {
                if (Rml::Element* old_raw = projected_elements[old_c.value].element) {
                    if (Rml::Element* old_parent = old_raw->GetParentNode()) {
                        Rml::ElementPtr removed = old_parent->RemoveChild(old_raw);
                    }
                    pruned_any = true;
                }
                prune_projected_subtree(old_c.value, false);
                connected_indices_dirty = true;
            }
        }
    }

    last_sync_dirty_self.reserve(dirty_indices.size() + dirty_svg_roots.size() +
                                 metric_request_indices.size());
    for (const std::uint32_t index : metric_request_indices) {
        if (index < projected_elements.size() && projected_elements[index].element) {
            last_sync_dirty_self.push_back(
                UiElementHandle{index, engine.ui_elements[index].generation});
        }
    }
    for (const std::uint32_t index : dirty_indices) {
        if (index >= projected_elements.size() || !projected_elements[index].element)
            continue;
        const auto& record = engine.ui_elements[index];
        auto& projected = projected_elements[index];
        const UiElementHandle handle{index, record.generation};
        Rml::Element& raw = *projected.element;
        bool subtree_dec = false;
        bool subtree_metric = false;
        bool elem_layout = false;

        if (record.tag == "#text") {
            elem_layout = true;
            inline_touched_interaction_state = true;
            inline_touched_decoration_inputs = true;
            replace_projected_text_node(projected, record, raw);
        } else {
            const bool attrs_changed = projected.attributes != record.attributes;
            const bool order_changed =
                projected.style_property_order != record.style_property_order;
            const bool style_changed =
                order_changed || projected.style_properties != record.style_properties;
            const bool style_reset =
                !projected.style_properties.empty() && record.style_properties.empty();
            const bool pointer_events_toggled =
                style_changed && (projected.style_properties.contains("pointer-events") !=
                                  record.style_properties.contains("pointer-events"));
            const bool text_changed = projected.text != record.text;
            const bool inner_rml_changed = projected.inner_rml != record.inner_rml;
            const bool empty_changed =
                (text_changed || inner_rml_changed) && content_emptiness_changed(projected, record);
            const bool checked_changed =
                record.tag == "input" &&
                raw.HasAttribute("checked") != ui_get_checked(engine, handle);
            if (empty_changed)
                any_selector_attr_changed = true;
            if (!record.svg_namespace &&
                (attrs_changed || style_changed || checked_changed || empty_changed))
                any_svg_ancestor_dirty = true;
            const bool pointer_listeners = has_pointer_listeners(handle, record);
            const bool pointer_listeners_changed =
                projected.had_pointer_listeners != pointer_listeners;
            const SelectorAttrImpact attr_impact = classify_selector_attr_impact(
                projected.attributes, record.attributes, attrs_changed, checked_changed, false,
                [&](const std::string& name) { return is_selector_attribute(name, false); },
                private_descendant_inv, private_sibling_inv, decoration_descendant_inv,
                decoration_sibling_inv);
            const bool inline_style_attr_changed =
                attrs_changed &&
                attribute_value_changed(projected.attributes, record.attributes, "style");
            const bool value_attr_changed =
                attrs_changed &&
                attribute_value_changed(projected.attributes, record.attributes, "value");
            const bool needs_private_style = attr_impact.selector_changed ||
                                             inline_style_attr_changed || style_reset ||
                                             pointer_events_toggled || pointer_listeners_changed;
            const bool content_changed =
                text_changed || inner_rml_changed || checked_changed || record.svg_namespace;
            if (content_changed || (attrs_changed && any_changed_style_property(
                                                         projected.attributes, record.attributes,
                                                         [](std::string_view name) {
                                                             return name != "class" &&
                                                                    name != "id" && name != "style";
                                                         })))
                inline_touched_interaction_state = true;
            if (content_changed || attrs_changed || needs_private_style ||
                (style_changed &&
                 (order_changed ||
                  any_changed_style_property(projected.style_properties, record.style_properties,
                                             [](std::string_view name) {
                                                 return name.starts_with("--") ||
                                                        name == "display" || name == "position" ||
                                                        name == "all" || name == "content";
                                             }))))
                inline_touched_decoration_inputs = true;
            const Rml::Property* grad_prop =
                text_changed ? raw.GetProperty(gradient_property_id) : nullptr;
            const bool had_gradient =
                grad_prop && grad_prop->Get<Rml::String>().find('|') != Rml::String::npos;

            if (style_changed) {
                const InlineStyleChangeFlags style_flags = classify_inline_style_changes(
                    projected.style_properties, record.style_properties);
                subtree_dec = style_flags.inherited_decoration;
                subtree_metric = style_flags.transform || style_flags.inherited_paint;
                if (style_flags.layout || order_changed)
                    elem_layout = true;
                inline_touched_transform = inline_touched_transform || style_flags.transform;
                inline_touched_outline = inline_touched_outline || style_flags.outline;
            }
            if (inline_style_attr_changed) {
                elem_layout = true;
                inline_touched_transform = true;
                inline_touched_outline = true;
                if (!subtree_dec) {
                    if (const auto it = projected.attributes.find("style");
                        it != projected.attributes.end())
                        subtree_dec = style_text_touches_inherited_decoration(it->second);
                    if (!subtree_dec) {
                        if (const auto it = record.attributes.find("style");
                            it != record.attributes.end())
                            subtree_dec = style_text_touches_inherited_decoration(it->second);
                    }
                }
            }
            if (attr_impact.selector_changed) {
                any_selector_attr_changed = true;
                elem_layout = true;
                inline_touched_transform = true;
                inline_touched_outline = true;
                if (attr_impact.dec_desc_hit)
                    subtree_dec = true;
                if (attr_impact.dec_sib_hit)
                    dirty_decoration_sibling_handles.push_back(handle);
                if (attr_impact.priv_desc_hit) {
                    dirty_selector_handles.push_back(handle);
                    any_pass2_needed = true;
                }
                if (attr_impact.priv_sib_hit) {
                    dirty_pass2_sibling_handles.push_back(handle);
                    any_pass2_needed = true;
                }
                if (any_private_rule_uses_has) {
                    dirty_has_trigger_handles.push_back(handle);
                    any_pass2_needed = true;
                }
            }
            if (style_reset || pointer_events_toggled) {
                elem_layout = true;
                inline_touched_transform = true;
                inline_touched_outline = true;
            }
            if (attrs_changed) {
                elem_layout = true;
                if ((record.tag == "textarea" || record.tag == "input") &&
                    ui_get_attribute(engine, handle, "type") != "file" && value_attr_changed) {
                    auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(&raw);
                    if (!control)
                        throw std::runtime_error(
                            "RmlUi editable element lacks form control support.");
                    const auto value = ui_get_form_value(engine, handle);
                    if (control->GetValue() != value)
                        control->SetValue(value);
                }
                apply_attribute_diff(projected, record, raw);
            }
            if (checked_changed) {
                elem_layout = true;
                apply_checked_selected(handle, raw, true, false);
            }
            ++sync_updated_count;
            if (attr_impact.dec_sib_hit && sheet_has_text_gradient) {
                invalidate_gradient_text();
            } else if (subtree_dec || inner_rml_changed) {
                invalidate_gradient_text_subtree(handle);
            } else if (attr_impact.selector_changed ||
                       (style_changed && gradient_style_property_changed(projected, record)) ||
                       had_gradient ||
                       (text_changed &&
                        projected.resolved_style.find("bbl-text-gradient:") != std::string::npos)) {
                invalidate_gradient_text_self(handle);
            }
            if (inner_rml_changed) {
                elem_layout = true;
                subtree_dec = true;
                note_inner_rml_markers(record.inner_rml);
            }
            if (needs_private_style) {
                sync_private_style(handle, style_changed, subtree_dec ? nullptr : &subtree_dec);
                if (style_changed)
                    record_animation_property_change(handle, projected, record);
            } else if (style_changed) {
                for (const auto& [name, old_value] : projected.style_properties) {
                    static_cast<void>(old_value);
                    if (!record.style_properties.contains(name))
                        raw.SetInlineProperty(name, {});
                }
                note_style_property_markers(record);
                replay_style_properties(handle.value, projected, record, raw, false);
                record_animation_property_change(handle, projected, record);
            }
            if (attrs_changed)
                projected.attributes = record.attributes;
            if (style_changed) {
                projected.style_properties = record.style_properties;
                projected.style_property_order = record.style_property_order;
            }
            if (pointer_listeners_changed)
                projected.had_pointer_listeners = pointer_listeners;
            if (attrs_changed || pointer_listeners_changed ||
                (!record.click_callbacks.empty() && !projected.click_listener_attached) ||
                !record.event_callbacks.empty()) {
                attach_listeners(projected, handle);
            }
            if (record.svg_namespace) {
                elem_layout = true;
                add_dirty_svg_root(index, attrs_changed, false);
            } else if (text_changed || inner_rml_changed) {
                elem_layout = true;
                const bool text_wrapped = !record.text.empty() && text_needs_flex_wrapper(raw);
                rewrap_projected_content(handle, projected, record, raw, text_wrapped);
                if (empty_changed) {
                    if (sync_private_style(handle, false, subtree_dec ? nullptr : &subtree_dec))
                        inline_touched_outline = true;
                    if (any_private_rule_uses_sibling) {
                        dirty_pass2_sibling_handles.push_back(handle);
                        dirty_decoration_sibling_handles.push_back(handle);
                        if (sheet_has_text_gradient)
                            invalidate_gradient_text();
                        inline_touched_transform = true;
                        inline_touched_outline = true;
                        any_pass2_needed = true;
                    } else if (any_rule_uses_sibling) {
                        dirty_decoration_sibling_handles.push_back(handle);
                        if (sheet_has_text_gradient)
                            invalidate_gradient_text();
                    }
                    if (any_rule_uses_sibling && has_intrinsic_min_width)
                        inline_touched_intrinsic = true;
                    if (any_private_rule_uses_has) {
                        dirty_has_trigger_handles.push_back(handle);
                        inline_touched_transform = true;
                        inline_touched_outline = true;
                        any_pass2_needed = true;
                    }
                }
            }
        }
        if (elem_layout)
            inline_touched_layout = true;
        if (subtree_dec) {
            last_sync_dirty_roots.push_back(handle);
        } else {
            last_sync_dirty_self.push_back(handle);
            if (subtree_metric)
                last_sync_dirty_metric_roots.push_back(handle);
        }

        // Only dirty intrinsic-width measurement when a changed element belongs
        // to an element that actually uses intrinsic width sizing.
        if (elem_layout) {
            mark_intrinsic_ancestors_dirty(handle);
            if (any_intrinsic_dirty)
                inline_touched_intrinsic = true;
        }
    }

    if (!parent_diffs.empty()) {
        const auto mark_added_subtree = [&](const auto& self, UiElementHandle h) -> void {
            if (h.value >= engine.ui_elements.size())
                return;
            reachable_scratch[h.value] = 1;
            if (!in_connected_list[h.value]) {
                in_connected_list[h.value] = 1;
                connected_indices.push_back(h.value);
            }
            for (const UiElementHandle child : engine.ui_elements[h.value].children)
                self(self, child);
        };
        for (const InlineParentDiff& diff : parent_diffs) {
            const std::uint32_t p_idx = diff.parent_index;
            auto& p_proj = projected_elements[p_idx];
            const auto& p_rec = engine.ui_elements[p_idx];
            const UiElementHandle p_handle{p_idx, p_rec.generation};
            if (sheet_has_text_gradient)
                invalidate_gradient_text();
            for (const UiElementHandle new_c : diff.added) {
                mark_added_subtree(mark_added_subtree, new_c);
                append_element(*p_proj.element, new_c);
            }
            const auto previous = std::exchange(p_proj.child_order, p_rec.children);
            sync_child_order(*p_proj.element, p_proj.child_order);
            mark_child_order_dirty(p_handle, previous, p_proj.child_order);
            mark_intrinsic_ancestors_dirty(p_handle);
            any_pass2_needed = true;
            any_selector_attr_changed = true;
            any_svg_ancestor_dirty = true;
            inline_touched_layout = true;
            inline_touched_transform = true;
            inline_touched_outline = true;
            if (any_intrinsic_dirty || has_intrinsic_min_width || !diff.added.empty())
                inline_touched_intrinsic = true;
        }
    }

    if (any_selector_attr_changed || any_svg_ancestor_dirty) {
        if (svg_elements_list_dirty)
            refresh_svg_elements();
        if (!svg_elements.empty()) {
            // The roots to sync are the ones below a dirty element and, after a selector
            // change, the ones with external inputs; a dirty root is synced as itself.
            if (!parent_diffs.empty())
                svg_ancestor_index.valid = false;
            if (!svg_ancestor_index.valid)
                build_svg_ancestor_index();
            const SvgAncestorIndex& roots = svg_ancestor_index;
            grow_geometric(dirty_mark_scratch, engine.ui_elements.size(), std::uint8_t{0});
            for (const std::uint32_t idx : dirty_indices)
                dirty_mark_scratch[idx] = 1;
            for (const std::uint32_t idx : struct_parents)
                dirty_mark_scratch[idx] = 1;
            const auto drawing_of = [&](std::uint32_t index) -> const UiSvgDrawing* {
                return index < projected_elements.size() && projected_elements[index].element
                           ? projected_elements[index].svg_drawing.get()
                           : nullptr;
            };
            std::vector<std::uint32_t> positions;
            std::vector<std::uint32_t> pending;
            const auto visit_below = [&](std::uint32_t dirty_index) {
                if (dirty_index >= roots.first_child.size())
                    return;
                for (std::uint32_t child = roots.first_child[dirty_index]; child != invalid_handle;
                     child = roots.next_sibling[child])
                    pending.push_back(child);
                while (!pending.empty()) {
                    const std::uint32_t index = pending.back();
                    pending.pop_back();
                    // A dirty element is visited from the dirty lists.
                    if (dirty_mark_scratch[index])
                        continue;
                    if (roots.position[index] != invalid_handle && drawing_of(index))
                        positions.push_back(roots.position[index]);
                    for (std::uint32_t child = roots.first_child[index]; child != invalid_handle;
                         child = roots.next_sibling[child])
                        pending.push_back(child);
                }
            };
            for (const std::uint32_t idx : dirty_indices)
                visit_below(idx);
            for (const std::uint32_t idx : struct_parents)
                visit_below(idx);
            if (any_selector_attr_changed) {
                std::size_t kept = 0;
                for (const std::uint32_t index : svg_external_input_indices) {
                    const UiSvgDrawing* drawing = drawing_of(index);
                    if (!drawing || !drawing->external_inputs) {
                        in_svg_external_inputs[index] = 0;
                        continue;
                    }
                    svg_external_input_indices[kept++] = index;
                    if (index < roots.position.size() && roots.position[index] != invalid_handle &&
                        !dirty_mark_scratch[index])
                        positions.push_back(roots.position[index]);
                }
                svg_external_input_indices.resize(kept);
            }
            // Sync in the order of the root list, each root once.
            std::sort(positions.begin(), positions.end());
            positions.erase(std::unique(positions.begin(), positions.end()), positions.end());
            for (const std::uint32_t position : positions)
                add_dirty_svg_root(svg_elements[position].index, false, true);
            for (const std::uint32_t idx : dirty_indices)
                dirty_mark_scratch[idx] = 0;
            for (const std::uint32_t idx : struct_parents)
                dirty_mark_scratch[idx] = 0;
        }
    }

    if (!dirty_svg_roots.empty()) {
        inline_touched_interaction_state = true;
        inline_touched_decoration_inputs = true;
        const bool defer_svg_sync = defer_non_target_svg();
        for (const DirtySvgRoot& svg_root : dirty_svg_roots) {
            if (svg_root.index >= projected_elements.size() ||
                !projected_elements[svg_root.index].element)
                continue;
            const auto& root_record = engine.ui_elements[svg_root.index];
            Rml::Element& root_raw = *projected_elements[svg_root.index].element;
            const UiElementHandle root_handle{svg_root.index, root_record.generation};
            if (defer_svg_sync && !svg_root.attrs_changed &&
                try_defer_svg_element(root_record, root_raw)) {
                projected_elements[svg_root.index].svg_markup_deferred = true;
                deferred_paint_svg = true;
            } else {
                sync_svg_element(root_handle, root_raw, svg_root.attrs_changed,
                                 svg_root.unchanged_root);
            }
            inline_touched_layout = true;
            last_sync_dirty_self.push_back(root_handle);
            mark_intrinsic_ancestors_dirty(root_handle);
            if (any_intrinsic_dirty)
                inline_touched_intrinsic = true;
        }
    }

    if (any_pass2_needed || !dirty_decoration_sibling_handles.empty())
        inline_touched_decoration_inputs = true;
    if (any_pass2_needed) {
        tree_structure_or_selector_changed = true;
        dirty_decoration_subtree_handles.insert(dirty_decoration_subtree_handles.end(),
                                                last_sync_dirty_roots.begin(),
                                                last_sync_dirty_roots.end());
        dirty_decoration_self_handles.insert(dirty_decoration_self_handles.end(),
                                             last_sync_dirty_self.begin(),
                                             last_sync_dirty_self.end());
        run_pass2_private_style_recheck();
        if (any_intrinsic_dirty)
            inline_touched_intrinsic = true;
    } else if (!dirty_decoration_sibling_handles.empty()) {
        for (const UiElementHandle dirty_sib : dirty_decoration_sibling_handles) {
            for_each_following_sibling(
                dirty_sib, [&](UiElementHandle sib) { last_sync_dirty_roots.push_back(sib); });
        }
        clear_dirty_handles();
    }

    last_sync_was_full = false;
    last_sync_pruned = pruned_any;
    record_projected_revisions();
    if (cpu.enabled) {
        cpu.sample.text_path = "inline";
        cpu.sample.fallback_node = invalid_handle;
    }
    return true;
}

void UiRmlRuntime::mark_child_order_dirty_from(UiElementHandle parent, std::size_t common_prefix,
                                               bool old_empty,
                                               const std::vector<UiElementHandle>& new_order) {
    if (old_empty != new_order.empty()) {
        mark_structural_dirty(parent);
        return;
    }
    if (any_private_rule_uses_has) {
        dirty_has_self_handles.push_back(parent);
        dirty_has_trigger_handles.push_back(parent);
        if (any_private_rule_uses_sibling) {
            mark_preceding_has_siblings(engine, private_has_subject_inv, new_order, common_prefix,
                                        [this](UiElementHandle h) { mark_structural_dirty(h); });
        }
    }
    dirty_decoration_self_handles.push_back(parent);
    // CSS tail-positional pseudo-classes (:last-child, :only-child, :nth-last-*, :last-of-type,
    // :only-of-type) ignore #text and <style> children; mark affected preceding element children
    // only when a tracked rule matches them.
    if (!tail_sibling_inv.empty()) {
        for (std::size_t i = common_prefix; i > 0; --i) {
            const UiElementHandle candidate = new_order[i - 1];
            if (candidate.value >= engine.ui_elements.size())
                continue;
            const auto& candidate_rec = engine.ui_elements[candidate.value];
            if (candidate_rec.tag != "#text" && candidate_rec.tag != "style") {
                if (tail_sibling_inv.matches_record(candidate_rec))
                    mark_structural_dirty(candidate);
                if (!any_tail_sibling_needs_all_preceding)
                    break;
            }
        }
    }
    for (std::size_t i = common_prefix; i < new_order.size(); ++i)
        mark_structural_dirty(new_order[i]);
}

void UiRmlRuntime::mark_child_order_dirty(UiElementHandle parent,
                                          const std::vector<UiElementHandle>& old_order,
                                          const std::vector<UiElementHandle>& new_order) {
    const std::size_t shared_limit = std::min(old_order.size(), new_order.size());
    std::size_t common_prefix = 0;
    while (common_prefix < shared_limit && old_order[common_prefix] == new_order[common_prefix])
        ++common_prefix;
    mark_child_order_dirty_from(parent, common_prefix, old_order.empty(), new_order);
}

void UiRmlRuntime::run_pass2_private_style_recheck() {
    grow_geometric(pass2_recheck_marks, projected_elements.size(), std::uint8_t{0});
    grow_geometric(pass2_has_marks, projected_elements.size(), std::uint8_t{0});
    pass2_roots_scratch.clear();
    pass2_has_ancestors_scratch.clear();

    const auto add_marked_root = [&](UiElementHandle h) {
        if (h.value < projected_elements.size() && projected_elements[h.value].element &&
            !pass2_recheck_marks[h.value]) {
            pass2_recheck_marks[h.value] = 1;
            pass2_roots_scratch.push_back(h);
        }
    };
    const auto add_following_siblings = [&](const std::vector<UiElementHandle>& sources) {
        for (const UiElementHandle dirty : sources)
            for_each_following_sibling(dirty, add_marked_root);
    };
    const auto has_marked_ancestor = [&](UiElementHandle h) {
        for (UiElementHandle cur = engine.ui_elements[h.value].parent;
             cur.value != invalid_handle && cur.value < pass2_recheck_marks.size();
             cur = engine.ui_elements[cur.value].parent) {
            if (pass2_recheck_marks[cur.value])
                return true;
        }
        return false;
    };

    if (tree_structure_or_selector_changed &&
        (!dirty_selector_handles.empty() || !dirty_pass2_sibling_handles.empty() ||
         !dirty_has_trigger_handles.empty() || !dirty_has_self_handles.empty())) {
        for (const UiElementHandle dirty : dirty_selector_handles)
            add_marked_root(dirty);
        if (any_private_rule_uses_sibling)
            add_following_siblings(dirty_pass2_sibling_handles);
        std::vector<std::uint32_t> walked_has_nodes;
        if (any_private_rule_uses_has) {
            constexpr std::uint8_t has_candidate_bit = 1;
            constexpr std::uint8_t has_ancestor_walked_bit = 2;
            constexpr std::uint8_t has_preceding_checked_bit = 4;
            const auto mark_has_candidate = [&](UiElementHandle cur) {
                if (cur.value < pass2_has_marks.size() &&
                    !(pass2_has_marks[cur.value] & has_candidate_bit) &&
                    projected_elements[cur.value].element &&
                    private_has_subject_inv.matches_record(engine.ui_elements[cur.value])) {
                    pass2_has_marks[cur.value] |= has_candidate_bit;
                    pass2_has_ancestors_scratch.push_back(cur);
                }
            };
            const auto check_preceding_has_siblings = [&](UiElementHandle node) {
                if (!any_private_rule_uses_sibling || node.value >= pass2_has_marks.size())
                    return;
                if (pass2_has_marks[node.value] & has_preceding_checked_bit)
                    return;
                if (!(pass2_has_marks[node.value] & has_ancestor_walked_bit))
                    walked_has_nodes.push_back(node.value);
                pass2_has_marks[node.value] |= has_preceding_checked_bit;
                mark_preceding_has_siblings_of(engine, private_has_subject_inv, node,
                                               add_marked_root);
            };
            for (const UiElementHandle self_h : dirty_has_self_handles)
                mark_has_candidate(self_h);
            for (const UiElementHandle dirty : dirty_has_trigger_handles) {
                if (dirty.value >= engine.ui_elements.size())
                    continue;
                check_preceding_has_siblings(dirty);
                for (UiElementHandle cur = engine.ui_elements[dirty.value].parent;
                     cur.value != invalid_handle && cur.value < engine.ui_elements.size();
                     cur = engine.ui_elements[cur.value].parent) {
                    if (cur.value < pass2_has_marks.size()) {
                        if (pass2_has_marks[cur.value] & has_ancestor_walked_bit)
                            break;
                        if (!(pass2_has_marks[cur.value] & has_preceding_checked_bit))
                            walked_has_nodes.push_back(cur.value);
                        pass2_has_marks[cur.value] |= has_ancestor_walked_bit;
                    }
                    mark_has_candidate(cur);
                    check_preceding_has_siblings(cur);
                }
            }
        }
        const bool defer_svg_markup = defer_non_target_svg();
        // The first pass already synchronized attributes, listeners and child order.
        // Match private declarations on the completed tree without projecting the DOM again.
        UiFlagScope projection_scope(projecting);
        const auto recheck = [&](const auto& self, UiElementHandle handle) -> void {
            auto& projected = handle_at(projected_elements, handle);
            const auto& record = ui_element(engine, handle);
            if (!projected.element || record.tag == "#text")
                return;
            sync_private_style(handle);
            if (record.svg_namespace) {
                if (projected.svg_markup_deferred && defer_svg_markup &&
                    try_defer_svg_element(record, *projected.element)) {
                    deferred_paint_svg = true;
                    return;
                }
                sync_svg_element(handle, *projected.element, false, true);
                return;
            }
            for (const auto& child : record.children)
                self(self, child);
            for (const auto& child : record.markup_children)
                self(self, child);
        };
        // Only recheck top-most marked roots (an ancestor already walks its descendants).
        for (const UiElementHandle h : pass2_roots_scratch) {
            if (!has_marked_ancestor(h) && projected_elements[h.value].element) {
                recheck(recheck, h);
                dirty_decoration_subtree_handles.push_back(h);
            }
        }
        // For :has(...) ancestors, re-evaluate only the ancestor's own private style
        // without forcing a full-document walk over unrelated sibling subtrees.
        for (const UiElementHandle anc : pass2_has_ancestors_scratch) {
            if (pass2_recheck_marks[anc.value] || !projected_elements[anc.value].element)
                continue;
            if (sync_private_style(anc))
                dirty_decoration_subtree_handles.push_back(anc);
        }
        for (const UiElementHandle h : pass2_roots_scratch)
            pass2_recheck_marks[h.value] = 0;
        for (const UiElementHandle anc : pass2_has_ancestors_scratch)
            pass2_has_marks[anc.value] = 0;
        for (const std::uint32_t idx : walked_has_nodes)
            pass2_has_marks[idx] = 0;
    }

    // Build deduplicated top-most decoration subtree roots and non-overlapping self handles.
    last_sync_dirty_roots.clear();
    last_sync_dirty_self.clear();
    pass2_roots_scratch.clear();
    for (const UiElementHandle h : dirty_decoration_subtree_handles)
        add_marked_root(h);
    add_following_siblings(dirty_decoration_sibling_handles);
    for (const UiElementHandle h : pass2_roots_scratch) {
        if (!has_marked_ancestor(h))
            last_sync_dirty_roots.push_back(h);
    }
    pass2_has_ancestors_scratch.clear();
    for (const UiElementHandle h : dirty_decoration_self_handles) {
        if (h.value >= projected_elements.size() || !projected_elements[h.value].element ||
            pass2_recheck_marks[h.value] || pass2_has_marks[h.value] || has_marked_ancestor(h))
            continue;
        pass2_has_marks[h.value] = 1;
        pass2_has_ancestors_scratch.push_back(h);
        last_sync_dirty_self.push_back(h);
    }
    for (const UiElementHandle h : pass2_roots_scratch)
        pass2_recheck_marks[h.value] = 0;
    for (const UiElementHandle h : pass2_has_ancestors_scratch)
        pass2_has_marks[h.value] = 0;

    clear_dirty_handles();
}

void UiRmlRuntime::ensure_connected_indices_clean() {
    if (!connected_indices_dirty)
        return;
    connected_indices_dirty = false;
    std::erase_if(listeners, [](const auto& listener) { return listener->unused(); });
    std::size_t write = 0;
    for (const std::uint32_t idx : connected_indices) {
        if (idx < reachable_scratch.size() && reachable_scratch[idx]) {
            connected_indices[write++] = idx;
        } else if (idx < in_connected_list.size()) {
            in_connected_list[idx] = 0;
        }
    }
    connected_indices.resize(write);
    std::erase_if(connected_canvas_indices, [&](std::uint32_t idx) {
        return idx >= reachable_scratch.size() || !reachable_scratch[idx];
    });
}

void UiRmlRuntime::sync_tree() {
    interaction_states_pending = true;
    svg_ancestor_index.valid = false;
    ensure_projection_size();
    if (engine.ui_document_roots.active()) {
        const auto& roots = engine.ui_document_roots;
        set_projected_element(roots.html, document, "html");
        set_projected_element(roots.head, document_head, "head");
        set_projected_element(roots.body, document_body, "body");
    }
    // Compute branch dirtiness in the reach walk. A stylesheet pass, initial projection,
    // or untracked mutation still visits every node.
    const bool records_only_changed =
        engine.ui_revision != projected_revision &&
        engine.ui_only_records_changed_since(projected_revision, projected_record_revision);
    const bool sparse = !private_styles_pending() && records_only_changed;
    const bool dom_input_unchanged = dom_input_revision() == projected_dom_input_revision;

    // Sparse fast path: handles both non-structural updates (attributes, classes, styles,
    // SVG shapes, listeners), incremental <style> appends/updates, AND localized structural
    // append/remove edits on existing reachable containers in O(dirty + added/removed subtrees).
    if (records_only_changed && projected_revision != ~std::uint64_t{0} &&
        !reachable_scratch.empty() && projected_root_children == engine.ui_root_children) {
        grow_geometric(reachable_scratch, engine.ui_elements.size(), std::uint8_t{0});
        grow_geometric(in_connected_list, engine.ui_elements.size(), std::uint8_t{0});
        std::vector<std::uint32_t> dirty_indices;
        std::vector<std::uint32_t> struct_parents;
        std::vector<std::uint32_t> detached_candidates;
        bool can_incremental = true;
        bool has_structural = false;
        const bool use_dirty_list =
            pending_dirty_indices_valid && pending_dirty_revision == engine.ui_revision;
        const auto inspect_sparse = [&](std::uint32_t index) -> bool {
            const auto& record = engine.ui_elements[index];
            const auto& projected = projected_elements[index];
            const bool rev_dirty = record.record_revision > projected_record_revision;
            if (!rev_dirty) {
                if (!dom_input_unchanged && (projected.element || ui_svg_shape(record)) &&
                    projected.had_pointer_listeners !=
                        has_pointer_listeners(UiElementHandle{index, record.generation}, record)) {
                    dirty_indices.push_back(index);
                }
                return true;
            }
            if (!reachable_scratch[index]) {
                if (record.attached_to_root || record.markup_owner.value != invalid_handle ||
                    record.markup_node_id != invalid_handle) {
                    can_incremental = false;
                    return false;
                }
                return true;
            }
            if (projected.markup_content_overridden != record.markup_content_overridden) {
                can_incremental = false;
                return false;
            }
            if (record.tag == "style") {
                if (record.retired) {
                    has_structural = true;
                    if (!use_dirty_list) {
                        can_incremental = false;
                        return false;
                    }
                    detached_candidates.push_back(index);
                    return true;
                }
                if (projected.parent != record.parent) {
                    has_structural = true;
                    if (!use_dirty_list || record.parent.value != invalid_handle) {
                        can_incremental = false;
                        return false;
                    }
                    detached_candidates.push_back(index);
                    return true;
                }
                if (projected.child_order != record.children) {
                    can_incremental = false;
                    return false;
                }
                return true;
            }
            if (projected.inner_rml != record.inner_rml) {
                const bool simple_inner_rml = projected.element != nullptr && !record.retired &&
                                              !record.svg_namespace && record.tag != "select" &&
                                              record.markup_children.empty() &&
                                              projected.child_order == record.children &&
                                              !ascii_icontains(record.inner_rml, "<svg") &&
                                              !ascii_icontains(projected.inner_rml, "<svg") &&
                                              !ascii_icontains(record.inner_rml, "<style") &&
                                              !ascii_icontains(projected.inner_rml, "<style") &&
                                              !ascii_icontains(record.inner_rml, "<canvas") &&
                                              !ascii_icontains(projected.inner_rml, "<canvas");
                if (!simple_inner_rml) {
                    can_incremental = false;
                    return false;
                }
            }
            if (record.retired) {
                has_structural = true;
                if (!use_dirty_list) {
                    can_incremental = false;
                    return false;
                }
                detached_candidates.push_back(index);
                return true;
            }
            if (!projected.element) {
                if (ui_svg_shape(record)) {
                    if (projected.parent != record.parent ||
                        projected.child_order != record.children) {
                        can_incremental = false;
                        return false;
                    }
                    dirty_indices.push_back(index);
                    return true;
                }
                can_incremental = false;
                return false;
            }
            if (projected.parent != record.parent) {
                has_structural = true;
                if (!use_dirty_list || record.parent.value != invalid_handle) {
                    can_incremental = false;
                    return false;
                }
                detached_candidates.push_back(index);
                return true;
            }
            if (projected.child_order != record.children) {
                has_structural = true;
                if (!use_dirty_list || record.tag == "select" || record.svg_namespace) {
                    can_incremental = false;
                    return false;
                }
                struct_parents.push_back(index);
            }
            dirty_indices.push_back(index);
            return true;
        };
        if (use_dirty_list) {
            for_each_pending_dirty_index(inspect_sparse);
            if (can_incremental && !dom_input_unchanged) {
                for_each_changed_pointer_listener([&](std::uint32_t index) {
                    if (std::find(dirty_indices.begin(), dirty_indices.end(), index) ==
                        dirty_indices.end()) {
                        dirty_indices.push_back(index);
                    }
                    return true;
                });
            }
        } else {
            for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index) {
                if (!inspect_sparse(index))
                    break;
            }
        }
        if (can_incremental && has_structural) {
            if ((color_popup && !color_popup->closed()) || struct_parents.empty())
                can_incremental = false;
        }
        struct IncrementalParentDiff {
            std::uint32_t parent_index = 0;
            std::vector<UiElementHandle> removed;
            std::vector<UiElementHandle> added;
        };
        std::vector<IncrementalParentDiff> parent_diffs;
        if (can_incremental && has_structural) {
            parent_diffs.reserve(struct_parents.size());
            std::unordered_set<std::uint32_t> removed_roots;
            const auto subtree_is_fresh_detached = [&](const auto& self,
                                                       UiElementHandle h) -> bool {
                if (h.value >= engine.ui_elements.size())
                    return false;
                const auto& rec = engine.ui_elements[h.value];
                if (rec.retired || reachable_scratch[h.value] ||
                    projected_elements[h.value].element != nullptr)
                    return false;
                if (rec.tag == "style")
                    return rec.children.empty() && rec.markup_children.empty();
                for (const UiElementHandle c : rec.children)
                    if (!self(self, c))
                        return false;
                for (const UiElementHandle c : rec.markup_children)
                    if (!self(self, c))
                        return false;
                return true;
            };
            const auto subtree_has_no_reparents = [&](const auto& self, std::uint32_t idx) -> bool {
                if (idx >= engine.ui_elements.size())
                    return false;
                for (const UiElementHandle c : projected_elements[idx].child_order) {
                    if (c.value >= engine.ui_elements.size())
                        return false;
                    const auto& crecord = engine.ui_elements[c.value];
                    if (crecord.parent.value != invalid_handle && crecord.parent.value != idx)
                        return false;
                    if (!self(self, c.value))
                        return false;
                }
                return true;
            };
            for (const std::uint32_t p_idx : struct_parents) {
                const auto& rec = engine.ui_elements[p_idx];
                const auto& proj = projected_elements[p_idx];
                IncrementalParentDiff diff;
                diff.parent_index = p_idx;
                const ChildHandleLookup new_lookup(rec.children, proj.child_order.size());
                for (const UiElementHandle old_c : proj.child_order) {
                    if (!new_lookup.contains(old_c)) {
                        if (old_c.value >= engine.ui_elements.size() ||
                            engine.ui_elements[old_c.value].parent.value != invalid_handle ||
                            !subtree_has_no_reparents(subtree_has_no_reparents, old_c.value)) {
                            can_incremental = false;
                            break;
                        }
                        diff.removed.push_back(old_c);
                        removed_roots.insert(old_c.value);
                    }
                }
                if (!can_incremental)
                    break;
                const ChildHandleLookup old_lookup(proj.child_order, rec.children.size());
                for (const UiElementHandle new_c : rec.children) {
                    if (!old_lookup.contains(new_c)) {
                        if (!subtree_is_fresh_detached(subtree_is_fresh_detached, new_c)) {
                            can_incremental = false;
                            break;
                        }
                        diff.added.push_back(new_c);
                    }
                }
                if (!can_incremental)
                    break;
                parent_diffs.push_back(std::move(diff));
            }
            if (can_incremental) {
                for (const std::uint32_t det : detached_candidates) {
                    bool covered = false;
                    std::uint32_t cur = det;
                    for (std::size_t depth = 0;
                         depth < projected_elements.size() && cur != invalid_handle; ++depth) {
                        if (removed_roots.contains(cur)) {
                            covered = true;
                            break;
                        }
                        cur = projected_elements[cur].parent.value;
                    }
                    if (!covered) {
                        can_incremental = false;
                        break;
                    }
                }
            }
        }
        if (can_incremental) {
            mark_sparse_branch_changes();
            sync_updated_count = 0;
            sync_resolved_count = 0;
            tree_structure_or_selector_changed = false;
            svg_structure_changed = false;
            bool pruned_any = false;
            clear_dirty_handles();
            std::vector<std::uint32_t> newly_added_list;
            const auto is_nonlocal_form_control = [](const UiElementRecord& rec,
                                                     bool newly_added) -> bool {
                if (rec.tag == "input") {
                    const auto type_it = rec.attributes.find("type");
                    return type_it != rec.attributes.end() &&
                           ascii_iequals(type_it->second, "radio");
                }
                if (newly_added)
                    return rec.tag == "option";
                return rec.tag == "fieldset" || rec.tag == "select" || rec.tag == "option";
            };
            if (has_structural) {
                const auto connect_projected_node = [&](std::uint32_t idx) {
                    reachable_scratch[idx] = 1;
                    grow_geometric(newly_added_scratch, engine.ui_elements.size(), std::uint8_t{0});
                    if (!newly_added_scratch[idx]) {
                        newly_added_scratch[idx] = 1;
                        newly_added_list.push_back(idx);
                    }
                    if (!in_connected_list[idx]) {
                        in_connected_list[idx] = 1;
                        connected_indices.push_back(idx);
                        if (engine.ui_elements[idx].tag == "canvas")
                            connected_canvas_indices.push_back(idx);
                    }
                };
                const auto mark_added_subtree = [&](const auto& self, UiElementHandle h) -> void {
                    if (h.value >= engine.ui_elements.size())
                        return;
                    connect_projected_node(h.value);
                    const auto& rec = engine.ui_elements[h.value];
                    if (is_nonlocal_form_control(rec, true))
                        last_sync_had_form_state_dirty = true;
                    for (const UiElementHandle c : rec.children)
                        self(self, c);
                    for (const UiElementHandle c : rec.markup_children)
                        self(self, c);
                };
                const auto remove_and_prune = [&](UiElementHandle old_c) {
                    if (Rml::Element* old_raw = projected_elements[old_c.value].element) {
                        if (Rml::Element* old_parent = old_raw->GetParentNode()) {
                            Rml::ElementPtr removed = old_parent->RemoveChild(old_raw);
                        }
                        pruned_any = true;
                    }
                    prune_projected_subtree(old_c.value, true);
                };
                const auto is_morphable_tag = [](std::string_view tag) -> bool {
                    return tag != "input" && tag != "textarea" && tag != "select" &&
                           tag != "option" && tag != "optgroup" && tag != "canvas" &&
                           tag != "video" && tag != "audio" && tag != "iframe" && tag != "embed" &&
                           tag != "object" && tag != "summary" && tag != "details" &&
                           tag != "style" && tag != "script" && tag != "link" && tag != "head" &&
                           tag != "body" && tag != "html" && tag != "fieldset" &&
                           tag != "progress" && tag != "meter";
                };
                const auto svg_subtrees_equal = [&](const auto& self, UiElementHandle a_h,
                                                    UiElementHandle b_h, bool is_root) -> bool {
                    if (a_h.value >= engine.ui_elements.size() ||
                        b_h.value >= engine.ui_elements.size())
                        return false;
                    const auto& a = engine.ui_elements[a_h.value];
                    const auto& b = engine.ui_elements[b_h.value];
                    if (a.tag != b.tag || a.svg_namespace != b.svg_namespace || a.text != b.text)
                        return false;
                    if (!a.markup_children.empty() || !b.markup_children.empty() ||
                        !a.inner_rml.empty() || !b.inner_rml.empty() ||
                        a.markup_content_overridden || b.markup_content_overridden ||
                        a.external_gpu_canvas || b.external_gpu_canvas)
                        return false;
                    if (is_root) {
                        const auto& a_proj = projected_elements[a_h.value];
                        if (a_proj.attributes != b.attributes ||
                            a_proj.style_properties != b.style_properties ||
                            a_proj.style_property_order != b.style_property_order ||
                            a_proj.child_order.size() != b.children.size())
                            return false;
                        for (std::size_t i = 0; i < a_proj.child_order.size(); ++i) {
                            if (!self(self, a_proj.child_order[i], b.children[i], false))
                                return false;
                        }
                        return true;
                    }
                    // Shapes hold no projected copy; require that the old shape was not
                    // mutated since the retained SVG drawing was synthesized.
                    if (a.record_revision > projected_record_revision ||
                        a.attributes != b.attributes || a.style_properties != b.style_properties ||
                        a.style_property_order != b.style_property_order ||
                        a.children.size() != b.children.size())
                        return false;
                    if (a.pointer_states != 0 || b.pointer_states != 0 ||
                        !a.event_callbacks.empty() || !b.event_callbacks.empty() ||
                        a_h == projected_focused || a_h == engine.ui_focused_element ||
                        a_h == suppressed_hidden_focus || b_h == engine.ui_focused_element)
                        return false;
                    for (std::size_t i = 0; i < a.children.size(); ++i) {
                        if (!self(self, a.children[i], b.children[i], false))
                            return false;
                    }
                    return true;
                };
                const bool any_deferred_paint =
                    deferred_paint_backgrounds.active || deferred_paint_control_scheme.active ||
                    deferred_paint_outlines.active || !gradient_text_dirty_subtrees.empty() ||
                    !gradient_text_dirty_self.empty();
                const auto remap_deferred_handle = [&](UiElementHandle old_h,
                                                       UiElementHandle new_h) {
                    if (!any_deferred_paint)
                        return;
                    deferred_paint_backgrounds.replace_handle(old_h, new_h);
                    deferred_paint_control_scheme.replace_handle(old_h, new_h);
                    deferred_paint_outlines.replace_handle(old_h, new_h);
                    for (UiElementHandle& h : gradient_text_dirty_subtrees)
                        if (h == old_h)
                            h = new_h;
                    for (UiElementHandle& h : gradient_text_dirty_self)
                        if (h == old_h)
                            h = new_h;
                };
                const auto can_morph_node = [&](UiElementHandle old_h, UiElementHandle new_h,
                                                const Rml::Element& expected_parent,
                                                bool ancestor_or_sibling_changed = false) -> bool {
                    if (old_h.value >= projected_elements.size() ||
                        old_h.value >= engine.ui_elements.size() ||
                        new_h.value >= engine.ui_elements.size())
                        return false;
                    const auto& old_proj = projected_elements[old_h.value];
                    const auto& old_rec = engine.ui_elements[old_h.value];
                    const auto& new_rec = engine.ui_elements[new_h.value];
                    Rml::Element* raw = old_proj.element;
                    if (!raw || raw->GetParentNode() != &expected_parent)
                        return false;
                    if (old_rec.tag != new_rec.tag || !is_morphable_tag(old_rec.tag))
                        return false;
                    if (old_rec.tag == "#text") {
                        if (ui_text_needs_emoji_normalization(old_rec.text) ||
                            ui_text_needs_emoji_normalization(new_rec.text))
                            return false;
                        if (!old_proj.text_wrapped)
                            return rmlui_dynamic_cast<Rml::ElementText*>(raw) != nullptr;
                        return raw->GetPseudoElement() == Rml::Element::PseudoElement::Internal &&
                               raw->GetNumChildren(true) == 1 &&
                               rmlui_dynamic_cast<Rml::ElementText*>(raw->GetChild(0)) != nullptr;
                    }
                    const bool is_svg_root =
                        old_rec.tag == "svg" && old_rec.svg_namespace && new_rec.svg_namespace;
                    if (!is_svg_root && (old_rec.svg_namespace || new_rec.svg_namespace))
                        return false;
                    if (old_rec.external_gpu_canvas || new_rec.external_gpu_canvas)
                        return false;
                    if (!old_rec.inner_rml.empty() || !new_rec.inner_rml.empty() ||
                        !old_rec.markup_children.empty() || !new_rec.markup_children.empty() ||
                        old_rec.markup_content_overridden || new_rec.markup_content_overridden)
                        return false;
                    if (old_proj.outline_ring || !old_proj.resolved_transform_origin.empty() ||
                        (old_h.value < in_custom_transform_origin.size() &&
                         in_custom_transform_origin[old_h.value]) ||
                        !old_proj.intrinsic_min_width.empty() ||
                        old_proj.form_spacing.has_value() || old_proj.needs_initial_style_replay)
                        return false;
                    static const Rml::String pc_hover("hover");
                    static const Rml::String pc_active("active");
                    static const Rml::String pc_focus("focus");
                    static const Rml::String pc_focus_visible("focus-visible");
                    if (old_proj.interaction_states != 0 || old_rec.pointer_states != 0 ||
                        (raw->HasAnyPseudoClass() &&
                         (raw->IsPseudoClassSet(pc_hover) || raw->IsPseudoClassSet(pc_active) ||
                          raw->IsPseudoClassSet(pc_focus) ||
                          raw->IsPseudoClassSet(pc_focus_visible))))
                        return false;
                    if (old_h == projected_focused || old_h == engine.ui_focused_element ||
                        old_h == suppressed_hidden_focus || raw == context->GetFocusElement() ||
                        raw == focus_within_target)
                        return false;
                    if (raw->GetScrollLeft() != 0.0f || raw->GetScrollTop() != 0.0f ||
                        raw->HasActiveAnimations())
                        return false;
                    // Entry animations must replay on a fresh element; CSS transitions are
                    // suppressed for this update via SetSuppressTransitions(true).
                    const auto& computed = raw->GetComputedValues();
                    if ((computed.animation() && !computed.animation()->empty()) ||
                        record_declares_inline_animation(old_rec) ||
                        record_declares_inline_animation(new_rec))
                        return false;
                    // Shared per-event listeners resolve their target dynamically via
                    // event_targets and no-op when the morphed record omits that event type;
                    // form controls with handle-bound listeners are already excluded by
                    // is_morphable_tag.
                    if (gradient_text_hosts.contains(raw))
                        return false;
                    if (is_svg_root) {
                        if (ancestor_or_sibling_changed && !old_proj.svg_markup_deferred)
                            return false;
                        if (!old_proj.svg_markup_deferred && !old_proj.svg_drawing)
                            return false;
                        if (old_proj.svg_drawing && old_proj.svg_drawing->external_inputs)
                            return false;
                        return svg_subtrees_equal(svg_subtrees_equal, old_h, new_h, true);
                    }
                    // Keep text-leaf and element-container roles disjoint.
                    if ((!old_proj.text.empty() && !old_proj.child_order.empty()) ||
                        (!new_rec.text.empty() && !new_rec.children.empty()) ||
                        (!old_proj.text.empty() && !new_rec.children.empty()) ||
                        (!old_proj.child_order.empty() && !new_rec.text.empty()))
                        return false;
                    for (const UiElementHandle c : old_proj.child_order) {
                        if (c.value >= engine.ui_elements.size() ||
                            engine.ui_elements[c.value].tag == "style" ||
                            c.value >= projected_elements.size() ||
                            projected_elements[c.value].element == nullptr ||
                            projected_elements[c.value].element->GetParentNode() != raw)
                            return false;
                    }
                    for (const UiElementHandle c : new_rec.children) {
                        if (c.value >= engine.ui_elements.size() ||
                            engine.ui_elements[c.value].tag == "style")
                            return false;
                    }
                    const int expected_children =
                        static_cast<int>(old_proj.child_order.size()) +
                        (old_proj.child_order.empty() && !old_proj.text.empty() ? 1 : 0);
                    return raw->GetNumChildren(true) == expected_children;
                };
                const auto morph_subtree = [&](const auto& self, UiElementHandle old_h,
                                               UiElementHandle new_h,
                                               bool ancestor_or_sibling_changed) -> void {
                    ProjectedUiElement transferred = std::move(projected_elements[old_h.value]);
                    Rml::Element* raw = transferred.element;
                    auto old_children = std::move(transferred.child_order);
                    auto& old_rec = engine.ui_elements[old_h.value];
                    clear_detached_measurements(old_rec, projected_elements[old_h.value]);
                    reachable_scratch[old_h.value] = 0;
                    projected_elements[old_h.value] = {};
                    remap_deferred_handle(old_h, new_h);

                    const auto& new_rec = engine.ui_elements[new_h.value];
                    connect_projected_node(new_h.value);
                    connected_indices_dirty = true;

                    transferred.parent = new_rec.parent;
                    transferred.branch_changed = false;
                    projected_elements[new_h.value] = std::move(transferred);
                    mark_branch_changed_with_ancestors(new_h.value);
                    auto& new_proj = projected_elements[new_h.value];
                    set_projected_element(new_h, raw, new_rec.tag);

                    if (new_rec.tag == "#text") {
                        if (new_proj.text != new_rec.text) {
                            Rml::Element* text_target =
                                new_proj.text_wrapped ? raw->GetChild(0) : raw;
                            if (try_set_text_in_place(text_target, new_rec.text)) {
                                if (new_proj.text_wrapped) {
                                    const bool was_ws = is_rml_whitespace_only(new_proj.text);
                                    const bool is_ws = is_rml_whitespace_only(new_rec.text);
                                    if (was_ws != is_ws) {
                                        if (is_ws)
                                            raw->SetProperty("display", "none");
                                        else
                                            raw->RemoveProperty("display");
                                    }
                                }
                                new_proj.text = new_rec.text;
                                mark_intrinsic_ancestors_dirty(new_h);
                            }
                        }
                        return;
                    }

                    if (new_rec.tag == "svg" && new_rec.svg_namespace) {
                        const bool need_remap =
                            !new_proj.svg_hits.empty() ||
                            (new_proj.svg_drawing && !new_proj.svg_drawing->bounds.empty());
                        std::unordered_map<std::uint32_t, UiElementHandle> shape_remap;
                        const auto remap_svg_shapes =
                            [&](const auto& rself, const ProjectedChildren& oc,
                                const std::vector<UiElementRef>& nc) -> void {
                            for (std::size_t i = 0; i < oc.size() && i < nc.size(); ++i) {
                                const UiElementHandle oh = oc[i];
                                const UiElementHandle nh = nc[i];
                                if (need_remap)
                                    shape_remap.emplace(oh.value, nh);
                                clear_detached_measurements(engine.ui_elements[oh.value],
                                                            projected_elements[oh.value]);
                                reachable_scratch[oh.value] = 0;
                                // A removed shape's own record may be gone already.
                                const auto old_shapes =
                                    std::move(projected_elements[oh.value].child_order);
                                reset_projected_slot(oh.value);
                                connect_projected_node(nh.value);
                                projected_elements[nh.value].parent =
                                    engine.ui_elements[nh.value].parent;
                                rself(rself, old_shapes, engine.ui_elements[nh.value].children);
                            }
                        };
                        remap_svg_shapes(remap_svg_shapes, old_children, new_rec.children);
                        if (need_remap) {
                            for (auto& hit : new_proj.svg_hits) {
                                if (hit.target == old_h)
                                    hit.target = new_h;
                                else if (const auto it = shape_remap.find(hit.target.value);
                                         it != shape_remap.end())
                                    hit.target = it->second;
                            }
                            if (new_proj.svg_drawing && !new_proj.svg_drawing->bounds.empty()) {
                                std::unordered_map<std::uint32_t, UiSvgBounds> remapped_bounds;
                                remapped_bounds.reserve(new_proj.svg_drawing->bounds.size());
                                for (const auto& [k, b] : new_proj.svg_drawing->bounds) {
                                    if (const auto it = shape_remap.find(k);
                                        it != shape_remap.end())
                                        remapped_bounds.emplace(it->second.value, b);
                                    else if (k == old_h.value)
                                        remapped_bounds.emplace(new_h.value, b);
                                }
                                new_proj.svg_drawing->bounds = std::move(remapped_bounds);
                            }
                        }
#if BBLITE_UI_INLINE_SVG
                        if (auto* svg = dynamic_cast<UiSvgRootElement*>(raw); svg && svg->hit) {
                            svg->hit = [this, new_h](Rml::Vector2f point) {
                                return svg_hit(new_h, point);
                            };
                        }
#endif
                        for (auto& entry : svg_elements) {
                            if (entry.element == raw) {
                                entry.index = new_h.value;
                                break;
                            }
                        }
                        if (new_proj.svg_markup_deferred)
                            deferred_paint_svg = true;
                        // New shape records start with empty rects; invalidate the cached
                        // full-pass skip so the next full sync_client_rects populates them.
                        new_proj.svg_shapes_rects_valid = false;
                        new_proj.child_order = new_rec.children;
                        const bool pointer_listeners = has_pointer_listeners(new_h, new_rec);
                        const bool need_click = !new_proj.click_listener_attached &&
                                                ui_needs_click_listener(engine, new_rec);
                        if (new_proj.had_pointer_listeners != pointer_listeners) {
                            new_proj.had_pointer_listeners = pointer_listeners;
                            update_element(new_h, false, false);
                        }
                        if (need_click || !new_rec.event_callbacks.empty())
                            attach_listeners(new_proj, new_h);
                        return;
                    }

                    const bool pointer_listeners = has_pointer_listeners(new_h, new_rec);
                    const bool need_click = !new_proj.click_listener_attached &&
                                            ui_needs_click_listener(engine, new_rec);
                    const bool style_or_attr_changed =
                        new_proj.attributes != new_rec.attributes ||
                        new_proj.style_properties != new_rec.style_properties ||
                        new_proj.style_property_order != new_rec.style_property_order;
                    if (style_or_attr_changed || ancestor_or_sibling_changed) {
                        raw->SetSuppressTransitions(true);
                        transition_suppressed_elements.push_back(raw->GetObserverPtr());
                    }
                    const bool need_update = style_or_attr_changed ||
                                             new_proj.text != new_rec.text ||
                                             new_proj.had_pointer_listeners != pointer_listeners;
                    if (need_update)
                        update_element(new_h, false, false);
                    if (need_click || !new_rec.event_callbacks.empty())
                        attach_listeners(new_proj, new_h);

                    const ProjectedChildren new_children(new_rec.children);
                    const std::size_t shared = std::min(old_children.size(), new_children.size());
                    std::size_t first_non_morphed = shared;
                    bool children_mutated = old_children.size() != new_children.size();
                    const bool base_child_changed =
                        ancestor_or_sibling_changed || style_or_attr_changed || children_mutated;
                    for (std::size_t i = 0; i < shared; ++i) {
                        const bool child_ctx_changed = base_child_changed || children_mutated;
                        if (can_morph_node(old_children[i], new_children[i], *raw,
                                           child_ctx_changed)) {
                            self(self, old_children[i], new_children[i], child_ctx_changed);
                        } else {
                            if (first_non_morphed == shared)
                                first_non_morphed = i;
                            children_mutated = true;
                            Rml::Element* anchor =
                                projected_elements[old_children[i].value].element;
                            mark_added_subtree(mark_added_subtree, new_children[i]);
                            sync_element(*raw, new_children[i], false);
                            if (anchor && anchor->GetParentNode() == raw) {
                                if (Rml::Element* added_raw =
                                        projected_elements[new_children[i].value].element;
                                    added_raw && added_raw->GetParentNode() == raw &&
                                    added_raw != anchor) {
                                    raw->InsertBefore(raw->RemoveChild(added_raw), anchor);
                                }
                            }
                            remove_and_prune(old_children[i]);
                        }
                    }
                    for (std::size_t i = shared; i < old_children.size(); ++i)
                        remove_and_prune(old_children[i]);
                    for (std::size_t i = shared; i < new_children.size(); ++i) {
                        mark_added_subtree(mark_added_subtree, new_children[i]);
                        sync_element(*raw, new_children[i], false);
                    }
                    if (children_mutated) {
                        tree_structure_or_selector_changed = true;
                        mark_child_order_dirty_from(new_h, first_non_morphed, old_children.empty(),
                                                    new_children);
                        mark_intrinsic_ancestors_dirty(new_h);
                        sync_child_order(*raw, new_children);
                    }
                    projected_elements[new_h.value].child_order = new_children;
                };
                std::vector<std::uint8_t> diff_morphed(parent_diffs.size(), 0);
                std::vector<std::pair<UiElementHandle, UiElementHandle>> morph_pairs;
                for (std::size_t di = 0; di < parent_diffs.size(); ++di) {
                    const IncrementalParentDiff& diff = parent_diffs[di];
                    if (diff.removed.empty() || diff.removed.size() != diff.added.size())
                        continue;
                    const std::uint32_t p_idx = diff.parent_index;
                    if (!reachable_scratch[p_idx] || !projected_elements[p_idx].element)
                        continue;
                    auto& p_proj = projected_elements[p_idx];
                    const auto& p_rec = engine.ui_elements[p_idx];
                    if (p_proj.child_order.size() != p_rec.children.size())
                        continue;
                    morph_pairs.clear();
                    morph_pairs.reserve(diff.removed.size());
                    for (std::size_t k = 0; k < p_rec.children.size(); ++k) {
                        if (p_proj.child_order[k] == p_rec.children[k])
                            continue;
                        morph_pairs.emplace_back(p_proj.child_order[k], p_rec.children[k]);
                        if (morph_pairs.size() > diff.removed.size())
                            break;
                    }
                    // Handles are unique within child_order and children, and every removed
                    // child sits at a differing slot, so equal counts guarantee a positional
                    // bijection between removed and added children.
                    if (morph_pairs.size() != diff.removed.size())
                        continue;
                    const bool sibling_changed = morph_pairs.size() > 1;
                    bool all_morphable = true;
                    for (const auto& [old_c, new_c] : morph_pairs) {
                        if (!can_morph_node(old_c, new_c, *p_proj.element, sibling_changed)) {
                            all_morphable = false;
                            break;
                        }
                    }
                    if (!all_morphable)
                        continue;
                    for (const auto& [old_c, new_c] : morph_pairs)
                        morph_subtree(morph_subtree, old_c, new_c, sibling_changed);
                    p_proj.child_order = p_rec.children;
                    diff_morphed[di] = 1;
                }
                for (std::size_t di = 0; di < parent_diffs.size(); ++di) {
                    if (diff_morphed[di])
                        continue;
                    const IncrementalParentDiff& diff = parent_diffs[di];
                    for (const UiElementHandle old_c : diff.removed) {
                        remove_and_prune(old_c);
                        connected_indices_dirty = true;
                        tree_structure_or_selector_changed = true;
                    }
                }
                for (std::size_t di = 0; di < parent_diffs.size(); ++di) {
                    if (diff_morphed[di])
                        continue;
                    const IncrementalParentDiff& diff = parent_diffs[di];
                    const std::uint32_t p_idx = diff.parent_index;
                    if (!reachable_scratch[p_idx] || !projected_elements[p_idx].element)
                        continue;
                    auto& p_proj = projected_elements[p_idx];
                    const auto& p_rec = engine.ui_elements[p_idx];
                    const UiElementHandle p_handle{p_idx, p_rec.generation};
                    bool added_non_style = false;
                    for (const UiElementHandle new_c : diff.added) {
                        mark_added_subtree(mark_added_subtree, new_c);
                        if (engine.ui_elements[new_c.value].tag == "style") {
                            projected_elements[new_c.value].parent = p_handle;
                            projected_elements[new_c.value].child_order =
                                engine.ui_elements[new_c.value].children;
                        } else {
                            added_non_style = true;
                            sync_element(*p_proj.element, new_c, false);
                        }
                    }
                    const auto previous = std::exchange(p_proj.child_order, p_rec.children);
                    if (added_non_style || !diff.removed.empty()) {
                        tree_structure_or_selector_changed = true;
                        mark_child_order_dirty(p_handle, previous, p_proj.child_order);
                        mark_intrinsic_ancestors_dirty(p_handle);
                        sync_child_order(*p_proj.element, p_proj.child_order);
                    }
                }
            }
            std::vector<std::uint32_t> dirty_svg_roots;
            std::vector<UiElementHandle> dirty_selects;
            // An option that changed makes its projected select reproject its selection.
            const auto mark_option_select_dirty = [&](const UiElementRecord& record) {
                if (record.tag == "option" && record.parent.value < engine.ui_elements.size() &&
                    engine.ui_elements[record.parent.value].tag == "select" &&
                    projected_elements[record.parent.value].element &&
                    std::find(dirty_selects.begin(), dirty_selects.end(), record.parent) ==
                        dirty_selects.end()) {
                    dirty_selects.push_back(record.parent);
                }
            };
            for (const std::uint32_t index : dirty_indices) {
                if (!reachable_scratch[index])
                    continue;
                const auto& record = engine.ui_elements[index];
                if (record.tag == "style")
                    continue;
                const bool was_newly_added =
                    index < newly_added_scratch.size() && newly_added_scratch[index] != 0;
                if (is_nonlocal_form_control(record, was_newly_added))
                    last_sync_had_form_state_dirty = true;
                if (was_newly_added) {
                    mark_option_select_dirty(record);
                    continue;
                }
                const UiElementHandle handle{index, record.generation};
                if (ui_svg_shape(record)) {
                    if (const auto root = svg_root_of(handle);
                        root && projected_elements[root->value].element) {
                        if (std::find(dirty_svg_roots.begin(), dirty_svg_roots.end(),
                                      root->value) == dirty_svg_roots.end()) {
                            dirty_svg_roots.push_back(root->value);
                        }
                    }
                    continue;
                }
                update_element(handle, false, false);
                mark_option_select_dirty(record);
            }
            for (const std::uint32_t added_idx : newly_added_list)
                newly_added_scratch[added_idx] = 0;
            for (const UiElementHandle select : dirty_selects) {
                project_select_selection(*projected_elements[select.value].element, select);
            }
            const bool defer_svg_sync = defer_non_target_svg();
            if (!svg_elements.empty() && !defer_svg_sync) {
                grow_geometric(dirty_mark_scratch, engine.ui_elements.size(), std::uint8_t{0});
                for (const std::uint32_t idx : dirty_indices)
                    dirty_mark_scratch[idx] = 1;
                for (const ProjectedSvgEntry& entry : svg_elements) {
                    if (entry.index == invalid_handle || entry.index >= projected_elements.size() ||
                        !projected_elements[entry.index].element || dirty_mark_scratch[entry.index])
                        continue;
                    const auto* drawing = projected_elements[entry.index].svg_drawing.get();
                    bool needs_svg_sync = drawing && drawing->external_inputs;
                    if (!needs_svg_sync && drawing) {
                        for (UiElementHandle cur = engine.ui_elements[entry.index].parent;
                             cur.value != invalid_handle && cur.value < dirty_mark_scratch.size();
                             cur = engine.ui_elements[cur.value].parent) {
                            if (dirty_mark_scratch[cur.value]) {
                                needs_svg_sync = true;
                                break;
                            }
                        }
                    }
                    if (needs_svg_sync && std::find(dirty_svg_roots.begin(), dirty_svg_roots.end(),
                                                    entry.index) == dirty_svg_roots.end()) {
                        dirty_svg_roots.push_back(entry.index);
                    }
                }
                for (const std::uint32_t idx : dirty_indices)
                    dirty_mark_scratch[idx] = 0;
            }
            if (defer_svg_sync) {
                if (!dirty_svg_roots.empty() || !svg_elements.empty())
                    deferred_paint_svg = true;
            } else {
                for (const std::uint32_t root_index : dirty_svg_roots) {
                    if (std::find(dirty_indices.begin(), dirty_indices.end(), root_index) !=
                        dirty_indices.end())
                        continue;
                    const auto& root_rec = engine.ui_elements[root_index];
                    sync_svg_element(UiElementHandle{root_index, root_rec.generation},
                                     *projected_elements[root_index].element, false, true);
                }
            }
            if (private_styles_pending()) {
                // Without a recheck of every element, the changed private rules reach only the
                // elements their buckets collect; an element not styled yet takes its first.
                const bool every_element = private_style_rules_dirty;
                ensure_connected_indices_clean();
                for (const std::uint32_t idx : connected_indices) {
                    if (idx >= projected_elements.size() || idx >= engine.ui_elements.size())
                        continue;
                    const auto& rec = engine.ui_elements[idx];
                    const auto& slot = projected_elements[idx];
                    if (rec.retired || rec.tag == "#text" || rec.tag == "style" || !slot.element)
                        continue;
                    if (!every_element && !slot.needs_initial_style_replay) {
                        collect_rule_candidates(private_rule_changes, rec, *slot.element,
                                                rule_candidates_scratch);
                        if (rule_candidates_scratch.empty())
                            continue;
                    }
                    sync_private_style(UiElementHandle{idx, rec.generation});
                }
                private_style_rules_dirty = false;
                private_rule_changes.clear();
            }
            if (svg_style_sheet_dirty) {
                if (svg_elements_list_dirty)
                    refresh_svg_elements();
                if (!svg_elements.empty()) {
                    if (defer_svg_sync) {
                        deferred_paint_svg = true;
                    } else {
                        svg_style_sheet_dirty = false;
                        for (const ProjectedSvgEntry& entry : svg_elements) {
                            if (entry.index != invalid_handle &&
                                entry.index < projected_elements.size() &&
                                projected_elements[entry.index].element) {
                                const auto& root_rec = engine.ui_elements[entry.index];
                                sync_svg_element(UiElementHandle{entry.index, root_rec.generation},
                                                 *projected_elements[entry.index].element, false,
                                                 true);
                            }
                        }
                    }
                }
            }
            run_pass2_private_style_recheck();
            last_sync_was_full = false;
            last_sync_pruned = pruned_any;
            if (svg_structure_changed) {
                if (defer_svg_sync)
                    svg_elements_list_dirty = true;
                else
                    refresh_svg_elements();
            }
            record_projected_revisions();
            return;
        }
    }

    ensure_connected_indices_clean();
    auto& reachable = reachable_scratch;
    reachable.assign(engine.ui_elements.size(), 0);
    clear_changed_branches();
    for (const UiElementHandle handle : engine.ui_root_children) {
        if (handle.value < engine.ui_elements.size() &&
            handle_at(engine.ui_elements, handle).attached_to_root) {
            mark_reachable(handle, reachable, sparse, false, dom_input_unchanged);
        }
    }
    // The picker never outlives the projected control which owns its value.
    if (color_popup && !color_popup->closed()) {
        const auto owner = std::find_if(
            projected_elements.begin(), projected_elements.end(),
            [&](const auto& projected) { return projected.element == color_popup->input(); });
        if (owner == projected_elements.end() ||
            !reachable[static_cast<std::size_t>(owner - projected_elements.begin())])
            color_popup->close();
    }

    // Detach moved nodes before pruning their former ancestors. The
    // retained handles keep the same Rml elements, listeners and state.
    for (const auto index : connected_indices) {
        const auto& projected = projected_elements[index];
        const auto& record = engine.ui_elements[index];
        if (!projected.element || !reachable[index] || projected.parent == record.parent ||
            record.markup_owner.value != invalid_handle)
            continue;
        auto* parent = projected.element->GetParentNode();
        // Materializing document roots gives previously top-level children a
        // retained parent without moving them in the Rml tree.
        if (parent && record.parent.value != invalid_handle &&
            parent == handle_at(projected_elements, record.parent).element)
            continue;
        if (parent)
            pending_reparents.emplace(index, parent->RemoveChild(projected.element));
    }

    const bool full_style_recheck = private_styles_pending();
    sync_updated_count = 0;
    sync_resolved_count = 0;
    tree_structure_or_selector_changed = false;
    svg_structure_changed = false;
    bool pruned_any = false;
    clear_dirty_handles();
    for (const auto index : connected_indices) {
        if (reachable[index])
            continue;
        // A detached node can remain script-visible. Clear its last measurements
        // once, including SVG children that have no Rml element of their own.
        auto& record = engine.ui_elements[index];
        clear_detached_measurements(record, projected_elements[index]);
        if (!projected_elements[index].element)
            continue;
        pruned_any = true;
        if (record.svg_namespace)
            svg_structure_changed = true;
        const UiElementHandle parent = record.parent;
        if (parent.value != invalid_handle && parent.value < reachable.size() &&
            !handle_at(reachable, parent)) {
            continue;
        }
        Rml::Element* raw = projected_elements[index].element;
        Rml::Element* raw_parent = raw->GetParentNode();
        if (raw_parent) {
            Rml::ElementPtr removed = raw_parent->RemoveChild(raw);
        }
        tree_structure_or_selector_changed = true;
        if (parent.value != invalid_handle && parent.value < engine.ui_elements.size() &&
            projected_elements[parent.value].child_order ==
                engine.ui_elements[parent.value].children)
            mark_structural_dirty(parent);
        clear_projected_subtree(UiElementHandle{index, record.generation});
    }
    if (pruned_any) {
        for (const auto index : connected_indices) {
            if (!reachable[index] && projected_elements[index].element)
                reset_projected_slot(index);
        }
    }

    for (const UiElementHandle handle : engine.ui_root_children) {
        if (handle.value >= engine.ui_elements.size())
            continue;
        const std::uint32_t index = handle.value;
        if (!engine.ui_elements[index].attached_to_root)
            continue;
        if (engine.ui_elements[index].tag == "style")
            continue;
        if (handle == engine.ui_document_roots.html)
            update_element(handle, full_style_recheck);
        else
            sync_element(*document_body, handle, full_style_recheck);
    }
    if (!pending_reparents.empty())
        throw std::runtime_error("A moved UI element has no projected parent.");
    sync_projected_root_order();
    // Materialization, source attributes and reparenting finish before compound
    // private declarations inspect the same completed tree as RmlUi.
    run_pass2_private_style_recheck();
    last_sync_was_full = full_style_recheck;
    last_sync_pruned = pruned_any;
    private_style_rules_dirty = false;
    private_rule_changes.clear();
    svg_style_sheet_dirty = false;
    if (full_style_recheck || svg_structure_changed)
        refresh_svg_elements();
    // Detaching a subtree from the DOM need not destroy its RmlUi elements.
    // Reclaim listeners only after the dispatcher has released them.
    std::erase_if(listeners, [](const auto& listener) { return listener->unused(); });
    connected_indices.clear();
    connected_canvas_indices.clear();
    in_connected_list.assign(reachable.size(), 0);
    connected_indices_dirty = false;
    for (std::uint32_t index = 0; index < reachable.size(); ++index) {
        if (!reachable[index])
            continue;
        in_connected_list[index] = 1;
        connected_indices.push_back(index);
        if (engine.ui_elements[index].tag == "canvas")
            connected_canvas_indices.push_back(index);
    }
    projected_root_children = engine.ui_root_children;
    record_projected_revisions();
}

bool UiRmlRuntime::sync_hover_private_styles(const std::vector<std::uint32_t>& changed_indices) {
    if (!any_private_rule_uses_interaction_state || changed_indices.empty())
        return false;
    std::vector<std::uint8_t> visited(projected_elements.size(), 0);
    std::vector<std::uint32_t> visited_list;
    std::vector<std::uint32_t> stack;
    visited_list.reserve(changed_indices.size() * 4);
    stack.reserve(changed_indices.size() * 4);
    const auto mark_one = [&](std::uint32_t idx) {
        if (idx < visited.size() && !visited[idx]) {
            visited[idx] = 1;
            visited_list.push_back(idx);
        }
    };
    const auto enqueue_subtree = [&](std::uint32_t root_idx) {
        if (root_idx >= visited.size() || visited[root_idx])
            return;
        visited[root_idx] = 1;
        visited_list.push_back(root_idx);
        stack.push_back(root_idx);
        while (!stack.empty()) {
            const std::uint32_t cur = stack.back();
            stack.pop_back();
            if (cur >= engine.ui_elements.size())
                continue;
            const auto& rec = engine.ui_elements[cur];
            for (const UiElementHandle child : rec.children) {
                if (child.value < visited.size() && !visited[child.value]) {
                    visited[child.value] = 1;
                    visited_list.push_back(child.value);
                    stack.push_back(child.value);
                }
            }
            for (const UiElementHandle child : rec.markup_children) {
                if (child.value < visited.size() && !visited[child.value]) {
                    visited[child.value] = 1;
                    visited_list.push_back(child.value);
                    stack.push_back(child.value);
                }
            }
        }
    };
    const auto enqueue_following_siblings = [&](UiElementHandle handle) {
        if (!any_private_rule_uses_sibling)
            return;
        for_each_following_sibling(handle,
                                   [&](UiElementHandle sib) { enqueue_subtree(sib.value); });
    };
    for (const std::uint32_t idx : changed_indices) {
        if (idx >= engine.ui_elements.size())
            continue;
        const auto& rec = engine.ui_elements[idx];
        const UiElementHandle handle{idx, rec.generation};
        if (interaction_descendant_inv.matches_record(rec))
            enqueue_subtree(idx);
        else
            mark_one(idx);
        enqueue_following_siblings(handle);
        for_each_has_ancestor(
            handle, true, true,
            [&](UiElementHandle anc) {
                enqueue_subtree(anc.value);
                enqueue_following_siblings(anc);
            },
            [&](UiElementHandle anc) { mark_one(anc.value); });
    }
    bool any_changed = false;
    for (const std::uint32_t index : visited_list) {
        if (index >= engine.ui_elements.size() || !projected_elements[index].element)
            continue;
        const auto& record = engine.ui_elements[index];
        if (record.retired || record.tag == "#text" || record.tag == "style")
            continue;
        const UiElementHandle handle{index, record.generation};
        if (sync_private_style(handle))
            any_changed = true;
    }
    return any_changed;
}

bool UiRmlRuntime::sync_container_queries() {
    const auto revision = context->GetContainerQueryRevision();
    if (projected_container_query_revision == revision)
        return false;
    projected_container_query_revision = revision;
    return true;
}

/** `display: none` leaves the element and all it holds without a box. */
static bool generates_box(Rml::Element& element) {
    for (Rml::Element* current = &element; current; current = current->GetParentNode())
        if (current->GetComputedValues().display() == Rml::Style::Display::None)
            return false;
    return true;
}

// Project the four corners, keeping offset, client and scroll dimensions in layout space.
static UiClientRect project_client_rect(UiClientRect rect, Rml::Element& element,
                                        Rml::UnorderedSet<Rml::Element*>& resolved) {
    const auto* transform = element.EnsureTransformMatrix(&resolved);
    if (!transform)
        return rect;
    Rml::Vector2f start{float(rect.left), float(rect.top)};
    Rml::Vector2f end{float(rect.left + rect.offset_width), float(rect.top + rect.offset_height)};
    if (element.ProjectLayoutBounds(start, end) && std::isfinite(start.x) &&
        std::isfinite(start.y) && std::isfinite(end.x) && std::isfinite(end.y)) {
        rect.left = start.x;
        rect.top = start.y;
        rect.bounding_width = end.x - start.x;
        rect.bounding_height = end.y - start.y;
        return rect;
    }
    double left = INFINITY, top = INFINITY, right = -INFINITY, bottom = -INFINITY;
    for (double x : {rect.left, rect.left + rect.offset_width})
        for (double y : {rect.top, rect.top + rect.offset_height}) {
            const auto corner =
                *transform * Rml::Vector4f(static_cast<float>(x), static_cast<float>(y), 0, 1);
            if (corner.w == 0)
                return rect;
            const auto projected = corner.PerspectiveDivide();
            if (!std::isfinite(projected.x) || !std::isfinite(projected.y))
                return rect;
            left = std::min<double>(left, projected.x);
            top = std::min<double>(top, projected.y);
            right = std::max<double>(right, projected.x);
            bottom = std::max<double>(bottom, projected.y);
        }
    rect.left = left;
    rect.top = top;
    rect.bounding_width = right - left;
    rect.bounding_height = bottom - top;
    return rect;
}

void UiRmlRuntime::sync_client_rects(bool all_elements,
                                     const std::vector<UiElementHandle>* dirty_roots,
                                     const std::vector<UiElementHandle>* dirty_self) {
    const std::size_t limit = std::min(projected_elements.size(), engine.ui_elements.size());
    auto& resolved = resolved_transform_scratch;
    resolved.clear();
    struct SvgRootRectCache {
        UiElementHandle root{};
        const ProjectedUiElement* projected = nullptr;
        pal::UiSvgViewport viewport{};
        Rml::Vector2f origin{};
        Rml::Vector2f size{};
        float dpi = 0.0f;
        bool has_transform = false;
        bool skip_unchanged = false;
    };
    Rml::SmallUnorderedMap<std::uint32_t, SvgRootRectCache> svg_root_cache;
    const bool force_full = std::exchange(force_all_client_rects, false);
    const bool full_pass = (all_elements || metrics_partial || force_full) &&
                           metric_target.value == invalid_handle &&
                           (!lazy_client_rects || force_full);
    const auto resolve_svg_root = [&](UiElementHandle handle) -> const SvgRootRectCache* {
        const auto root = svg_root_of(handle);
        if (!root)
            return nullptr;
        if (const auto it = svg_root_cache.find(root->value); it != svg_root_cache.end())
            return &it->second;
        auto& projected = handle_at(projected_elements, *root);
        if (!projected.svg_drawing || !projected.element || !generates_box(*projected.element))
            return nullptr;
        if (!full_pass)
            projected.svg_shapes_rects_valid = false;
        SvgRootRectCache entry;
        entry.root = *root;
        entry.projected = &projected;
        entry.origin = projected.element->GetAbsoluteOffset(Rml::BoxArea::Content);
        entry.size = projected.element->GetBox().GetSize(Rml::BoxArea::Content);
        entry.dpi = Rml::ElementUtilities::GetDensityIndependentPixelRatio(projected.element);
        entry.has_transform = projected.element->EnsureTransformMatrix(&resolved) != nullptr;
        entry.skip_unchanged =
            full_pass && projected.svg_shapes_rects_valid &&
            projected.svg_rect_drawing_revision == projected.svg_drawing_revision &&
            projected.svg_rect_origin == entry.origin && projected.svg_rect_size == entry.size &&
            projected.svg_rect_dpi == entry.dpi && !entry.has_transform;
        if (!entry.skip_unchanged) {
            entry.viewport =
                pal::ui_svg_viewport(projected.svg_view_box, entry.size.x, entry.size.y, entry.dpi,
                                     pal::ui_svg_aspect_ratio(ui_element(engine, *root)));
        }
        auto [inserted, _] = svg_root_cache.emplace(root->value, entry);
        return &inserted->second;
    };
    const auto update_one = [&](std::uint32_t index, bool force_rect) -> bool {
        UiElementRecord& record = engine.ui_elements[index];
        if (record.retired)
            return false;
        Rml::Element* element = projected_elements[index].element;
        const bool active = element && element->HasActiveAnimations();
        const bool animating =
            std::exchange(projected_elements[index].metrics_animating, active) || active;
        bool updated = false;
        // Computed values change with layout, dirty interaction state, or active animations on
        // this element; avoid re-serializing static computed styles on idle frames.
        if (record.computed_style_requested &&
            (all_elements || force_rect || animating || !record.computed_style ||
             record.computed_style->display.empty())) {
            UiComputedStyle next_style =
                element ? ui_serialized_computed_style(*element, select_top_layer,
                                                       record.computed_custom_properties,
                                                       record.computed_transform_requested)
                        : UiComputedStyle{};
            static const UiComputedStyle empty_style{};
            if (next_style != record.computed_style_or_empty()) {
                if (next_style == empty_style)
                    record.computed_style.reset();
                else
                    record.computed_style.ensure() = std::move(next_style);
                updated = true;
            }
        }
        if (!all_elements && !force_rect && !(record.client_rect_requested && animating))
            return updated;
        if (!element) {
            if (pal::ui_svg_shape(record)) {
                if (const SvgRootRectCache* cached =
                        resolve_svg_root(UiElementHandle{index, record.generation})) {
                    if (cached->skip_unchanged)
                        return updated;
                    const UiClientRect prev_rect = record.client_rect;
                    const UiContentBox prev_box = record.content_box;
                    record.client_rect = {};
                    record.content_box = {};
                    const auto& bounds = cached->projected->svg_drawing->bounds;
                    if (const auto found = bounds.find(index); found != bounds.end()) {
                        const auto& box = found->second;
                        const auto start = cached->viewport.to_box({box.left, box.top});
                        const auto end = cached->viewport.to_box({box.right, box.bottom});
                        const double left = start.x + cached->origin.x;
                        const double top = start.y + cached->origin.y;
                        const UiClientRect base_rect{left,
                                                     top,
                                                     0,
                                                     0,
                                                     end.x + cached->origin.x - left,
                                                     end.y + cached->origin.y - top,
                                                     0,
                                                     0,
                                                     1};
                        record.client_rect =
                            cached->has_transform
                                ? project_client_rect(base_rect, *cached->projected->element,
                                                      resolved)
                                : base_rect;
                    }
                    return updated || record.client_rect != prev_rect ||
                           record.content_box != prev_box;
                }
            }
            const UiClientRect prev_rect = record.client_rect;
            const UiContentBox prev_box = record.content_box;
            record.client_rect = {};
            record.content_box = {};
            return updated || record.client_rect != prev_rect || record.content_box != prev_box;
        }
        if (!generates_box(*element)) {
            if (record.client_rect.offset_width != 0 || record.client_rect.offset_height != 0 ||
                record.content_box.width != 0 || record.content_box.height != 0)
                updated = true;
            record.client_rect = {};
            record.content_box = {};
            return updated;
        }
        const Rml::Vector2f offset = element->GetAbsoluteOffset(Rml::BoxArea::Border);
        const float offset_width = element->GetOffsetWidth();
        const float offset_height = element->GetOffsetHeight();
        const UiClientRect next_rect = project_client_rect(
            {offset.x, offset.y, element->GetClientWidth(), element->GetClientHeight(),
             offset_width, offset_height, element->GetScrollLeft(), element->GetScrollTop(),
             element->GetComputedValues().zoom(), element->GetScrollWidth(),
             element->GetScrollHeight()},
            *element, resolved);
        const auto* transform = element->GetTransformMatrix();
        const Rml::Vector2f content = element->GetAbsoluteOffset(Rml::BoxArea::Content);
        const Rml::Vector2f content_size = element->GetBox().GetSize(Rml::BoxArea::Content);
        UiContentBox next_box{content.x, content.y, content_size.x, content_size.y};
        if (record.svg_namespace && transform) {
            const auto origin = *transform * Rml::Vector4f(content.x, content.y, 0, 1);
            const auto x = *transform * Rml::Vector4f(1, 0, 0, 0);
            const auto y = *transform * Rml::Vector4f(0, 1, 0, 0);
            if (origin.w == 0 || x.w != 0 || y.w != 0)
                throw std::runtime_error("An SVG screen matrix requires an affine CSS transform.");
            next_box = {origin.x / origin.w, origin.y / origin.w, content_size.x, content_size.y,
                        x.x / origin.w,      x.y / origin.w,      y.x / origin.w, y.y / origin.w};
        }
        // A viewBox already scales to the zoomed content size. Without one,
        // one SVG user unit is a CSS pixel at the element's effective zoom.
        if (record.svg_namespace && !projected_elements[index].svg_view_box) {
            const float zoom = element->GetComputedValues().zoom();
            next_box.a *= zoom;
            next_box.b *= zoom;
            next_box.c *= zoom;
            next_box.d *= zoom;
        }
        if (next_rect != record.client_rect || next_box != record.content_box) {
            record.client_rect = next_rect;
            record.content_box = next_box;
            updated = true;
        }
        return updated;
    };
    // Flush a pending measurement before the next ordinary update even if no
    // more edits arrive. Canvas presentation always needs current content boxes.
    if (all_elements || metrics_partial || metric_target.value != invalid_handle || force_full) {
        metrics_partial = metric_target.value != invalid_handle;
        for (const std::uint32_t index : tracked_metric_indices)
            in_tracked_metric[index] = 0;
        tracked_metric_indices.clear();
        if (metrics_partial) {
            last_metrics_full = false;
            if (metric_target.value < engine.ui_elements.size())
                engine.ui_elements[metric_target.value].client_rect_requested = true;
            const auto add_target = [&](std::uint32_t index) {
                if (index >= limit || engine.ui_elements[index].retired ||
                    index >= reachable_scratch.size() || !reachable_scratch[index])
                    return;
                if (index < in_tracked_metric.size() && in_tracked_metric[index])
                    return;
                track_indexed_flag(tracked_metric_indices, in_tracked_metric, index);
                update_one(index, true);
            };
            add_target(metric_target.value);
            for (const UiElementHandle extra : metric_batch) {
                if (extra.value < engine.ui_elements.size())
                    engine.ui_elements[extra.value].client_rect_requested = true;
                add_target(extra.value);
            }
            for (const std::uint32_t index : connected_canvas_indices)
                add_target(index);
        } else if (lazy_client_rects && !force_full) {
            last_metrics_full = false;
            ensure_connected_indices_clean();
            for (const auto index : connected_indices) {
                const UiElementRecord& record = engine.ui_elements[index];
                if (record.retired)
                    continue;
                if (record.client_rect_requested || record.computed_style_requested ||
                    record.tag == "canvas") {
                    track_indexed_flag(tracked_metric_indices, in_tracked_metric, index);
                    update_one(index, true);
                }
            }
        } else {
            last_metrics_full = true;
            ensure_connected_indices_clean();
            for (const auto index : connected_indices) {
                const UiElementRecord& record = engine.ui_elements[index];
                if (record.retired)
                    continue;
                if (record.client_rect_requested || record.computed_style_requested)
                    track_indexed_flag(tracked_metric_indices, in_tracked_metric, index);
                update_one(index, true);
            }
            for (const auto& [root_idx, entry] : svg_root_cache) {
                if (root_idx < projected_elements.size()) {
                    auto& proj = projected_elements[root_idx];
                    proj.svg_rect_drawing_revision = proj.svg_drawing_revision;
                    proj.svg_rect_origin = entry.origin;
                    proj.svg_rect_size = entry.size;
                    proj.svg_rect_dpi = entry.dpi;
                    proj.svg_shapes_rects_valid = !entry.has_transform;
                }
            }
        }
        last_metrics_changed = true;
        return;
    }
    bool any_updated = false;
    const auto& transforms = background_styles.transform_changes();
    if ((dirty_roots && !dirty_roots->empty()) || (dirty_self && !dirty_self->empty()) ||
        !transforms.empty()) {
        auto& visited = metric_visit_scratch;
        visited.assign(limit, 0);
        const auto track_if_subscribed = [&](std::uint32_t index) {
            const auto& rec = engine.ui_elements[index];
            if (!rec.retired && (rec.client_rect_requested || rec.computed_style_requested))
                track_indexed_flag(tracked_metric_indices, in_tracked_metric, index);
        };
        const auto visit_one = [&](std::uint32_t index) {
            if (index >= limit || visited[index])
                return;
            visited[index] = 1;
            track_if_subscribed(index);
            if (update_one(index, true))
                any_updated = true;
        };
        const auto visit = [&](const auto& self, std::uint32_t index) -> void {
            if (index >= limit || visited[index])
                return;
            visited[index] = 1;
            track_if_subscribed(index);
            if (update_one(index, true))
                any_updated = true;
            const auto& rec = engine.ui_elements[index];
            for (const UiElementHandle child : rec.children)
                self(self, child.value);
            for (const UiElementHandle child : rec.markup_children)
                self(self, child.value);
        };
        if (dirty_roots)
            for (const UiElementHandle root : *dirty_roots)
                visit(visit, root.value);
        if (dirty_self)
            for (const UiElementHandle handle : *dirty_self)
                visit_one(handle.value);
        // A transformed ancestor moves the whole subtree, including on the final frame.
        for (const auto& element : transforms)
            if (const auto it = event_targets.find(element.get()); it != event_targets.end())
                visit(visit, it->second.element);
        for (const std::uint32_t index : tracked_metric_indices) {
            if (index < limit && !visited[index] && update_one(index, false))
                any_updated = true;
        }
    } else {
        for (const std::uint32_t index : tracked_metric_indices) {
            if (index < limit && update_one(index, false))
                any_updated = true;
        }
    }
    last_metrics_changed = any_updated;
}

std::optional<UiElementHandle> UiRmlRuntime::svg_root_of(UiElementHandle handle) const {
    for (auto node = ui_element(engine, handle).parent; node.value != invalid_handle;
         node = ui_element(engine, node).parent)
        if (ui_element(engine, node).tag == "svg")
            return handle_at(projected_elements, node).element ? std::optional{node} : std::nullopt;
    return std::nullopt;
}

pal::UiSvgViewport UiRmlRuntime::svg_viewport(UiElementHandle root, Rml::Vector2f& origin) const {
    const auto& projected = handle_at(projected_elements, root);
    auto* element = projected.element;
    origin = element->GetAbsoluteOffset(Rml::BoxArea::Content);
    const auto size = element->GetBox().GetSize(Rml::BoxArea::Content);
    return pal::ui_svg_viewport(projected.svg_view_box, size.x, size.y,
                                Rml::ElementUtilities::GetDensityIndependentPixelRatio(element),
                                pal::ui_svg_aspect_ratio(ui_element(engine, root)));
}

std::optional<UiElementHandle> UiRmlRuntime::svg_hit(UiElementHandle root,
                                                     Rml::Vector2f point) const {
    Rml::Vector2f origin;
    const auto viewport = svg_viewport(root, origin);
    const auto user = viewport.to_user({point.x - origin.x, point.y - origin.y});
    const auto& hits = handle_at(projected_elements, root).svg_hits;
    for (auto hit = hits.rbegin(); hit != hits.rend(); ++hit)
        if (pal::ui_svg_hits(*hit, user))
            return hit->target;
    return std::nullopt;
}

void UiRmlRuntime::build_svg_ancestor_index() {
    SvgAncestorIndex& index = svg_ancestor_index;
    for (const std::uint32_t linked : index.linked_indices) {
        index.first_child[linked] = invalid_handle;
        index.next_sibling[linked] = invalid_handle;
        index.position[linked] = invalid_handle;
        index.linked[linked] = 0;
    }
    index.linked_indices.clear();
    const std::size_t count = engine.ui_elements.size();
    grow_geometric(index.first_child, count, invalid_handle);
    grow_geometric(index.next_sibling, count, invalid_handle);
    grow_geometric(index.position, count, invalid_handle);
    grow_geometric(index.linked, count, std::uint8_t{0});
    for (std::size_t position = 0; position < svg_elements.size(); ++position) {
        std::uint32_t child = svg_elements[position].index;
        if (child == invalid_handle || child >= count)
            continue;
        if (index.position[child] == invalid_handle)
            index.position[child] = static_cast<std::uint32_t>(position);
        // Link the root's chain up to the first element another root already linked.
        while (!index.linked[child]) {
            index.linked[child] = 1;
            index.linked_indices.push_back(child);
            const std::uint32_t parent = engine.ui_elements[child].parent.value;
            if (parent == invalid_handle || parent >= count)
                break;
            index.next_sibling[child] = index.first_child[parent];
            index.first_child[parent] = child;
            child = parent;
        }
    }
    index.valid = true;
}

void UiRmlRuntime::refresh_svg_elements() {
    svg_elements_list_dirty = false;
    svg_ancestor_index.valid = false;
    percentage_viewport_svg_dirty = false;
    Rml::ElementList raw_svgs;
    document->GetElementsByTagName(raw_svgs, "svg");
    svg_elements.clear();
    svg_elements.reserve(raw_svgs.size());
    percentage_viewport_svg_elements.clear();
    for (Rml::Element* element : raw_svgs) {
        const auto found = event_targets.find(element);
        const std::uint32_t index =
            found == event_targets.end() ? invalid_handle : found->second.element;
        svg_elements.push_back({element, index});
        const bool width = element->HasAttribute("data-bbl-viewport-width");
        const bool height = element->HasAttribute("data-bbl-viewport-height");
        if (width || height)
            percentage_viewport_svg_elements.push_back({element->GetObserverPtr(), width, height});
    }
}

void UiRmlRuntime::check_percentage_svg_viewports() {
    if (!percentage_viewport_svg_dirty && percentage_viewport_svg_elements.empty())
        return;
    if (percentage_viewport_svg_dirty)
        refresh_svg_elements();
    for (const PercentageSvgViewport& viewport : percentage_viewport_svg_elements) {
        Rml::Element* element = viewport.element.get();
        if (!element || element->GetOwnerDocument() != document)
            continue;
        const bool width = viewport.width && element->HasAttribute("data-bbl-viewport-width");
        const bool height = viewport.height && element->HasAttribute("data-bbl-viewport-height");
        if (!width && !height)
            continue;
        const auto& computed = element->GetComputedValues();
        if ((width && computed.width().type == Rml::Style::Width::Auto) ||
            (height && computed.height().type == Rml::Style::Height::Auto))
            throw std::runtime_error("An inline SVG's percentage width or height needs an "
                                     "author CSS size: it has no presentation-hint level.");
    }
}

bool UiRmlRuntime::sync_svg_computed_styles() {
    if (svg_elements_list_dirty)
        refresh_svg_elements();
    const bool sheet_dirty = std::exchange(svg_style_sheet_dirty, false);
    check_percentage_svg_viewports();
    bool changed = false;
    // A shape edit or focus rule can change the paint without changing the root list.
    for (const ProjectedSvgEntry& entry : svg_elements) {
        Rml::Element* element = entry.element;
        const bool hidden = !element || !generates_box(*element);
        auto* projected =
            entry.index < projected_elements.size() ? &projected_elements[entry.index] : nullptr;
        if (hidden) {
            if (sheet_dirty && projected)
                projected->svg_markup_deferred = true;
            continue;
        }
        // Initial projection precedes attachment. After layout, inherited
        // typography can change glyph cells, and color can change mixed paints
        // and drop shadows even when the plugin's XML stays the same.
        if (projected && (projected->svg_markup_deferred || sheet_dirty)) {
            sync_svg_element(ui_element_handle_at(engine, entry.index), *element,
                             projected->svg_markup_deferred, false);
            changed = true;
        }
        const auto* drawing = projected ? projected->svg_drawing.get() : nullptr;
        if (drawing &&
            (drawing->inputs.color != element->GetComputedValues().color() ||
             drawing->inputs.parent_ignores_pointer != svg_parent_ignores_pointer(*element) ||
             (drawing->inputs.text && *drawing->inputs.text != svg_text_style(*element)))) {
            sync_svg_element(ui_element_handle_at(engine, entry.index), *element, false);
            drawing = projected->svg_drawing.get();
            changed = true;
        }
        if (!(drawing ? drawing->current_color : element->HasAttribute("data-bbl-current-color")))
            continue;
        const Rml::Style::ComputedValues& computed = element->GetComputedValues();
        const Rml::Colourb color = computed.color();
        const Rml::Colourb image_color = computed.image_color();
        if (color == image_color)
            continue;
        const std::string value = "rgba(" + std::to_string(color.red) + "," +
                                  std::to_string(color.green) + "," + std::to_string(color.blue) +
                                  "," + std::to_string(color.alpha) + ")";
        if (!element->SetProperty("image-color", value)) {
            throw std::runtime_error("RmlUi could not apply inherited currentColor to inline SVG.");
        }
        changed = true;
    }
    return changed;
}

} // namespace pal
} // namespace bbl
