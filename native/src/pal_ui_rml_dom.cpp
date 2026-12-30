#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/ui_inline_svg.hpp>
#include <bblite/features/workers.hpp>
#include "pal_ui_rml_internal.hpp"
#include "pal_html_fragment.hpp"
#include "pal_input_focus.hpp"

namespace bbl {

namespace {

bool inner_rml_can_match(const std::string& markup,
                         const std::vector<std::vector<UiSelectorStep>>& selectors) {
    const std::string lower_markup = js::string_lower(markup);
    for (const auto& sequence : selectors) {
        if (sequence.empty())
            return true;
        bool sequence_possible = true;
        for (const auto& test : sequence.back().tests) {
            if (test.kind == UiSelectorTestKind::Tag) {
                if (lower_markup.find('<' + js::string_lower(test.name)) == std::string::npos) {
                    sequence_possible = false;
                    break;
                }
            } else if (test.kind == UiSelectorTestKind::Id ||
                       test.kind == UiSelectorTestKind::Class) {
                if (markup.find(test.name) == std::string::npos) {
                    sequence_possible = false;
                    break;
                }
            } else if (test.kind == UiSelectorTestKind::Attribute ||
                       test.kind == UiSelectorTestKind::Equals) {
                if (lower_markup.find(js::string_lower(test.name)) == std::string::npos) {
                    sequence_possible = false;
                    break;
                }
            }
        }
        if (sequence_possible)
            return true;
    }
    return false;
}

} // namespace

js::Array<UiElementRef> ui_query_elements(Engine& engine, UiElementHandle root,
                                          const std::vector<std::vector<UiSelectorStep>>& selectors,
                                          UiQueryMode mode) {
    if (selectors.empty())
        throw std::runtime_error("A DOM query needs a selector.");
    static_cast<void>(ui_document_root(engine, UiDocumentPart::Html));
    const auto reads = [&](UiSelectorTestKind kind) {
        return std::any_of(selectors.begin(), selectors.end(), [&](const auto& sequence) {
            return pal::ui_selector_uses_test(sequence, kind);
        });
    };
    if (engine.ui_adopt_pointer_states &&
        (reads(UiSelectorTestKind::Hover) || reads(UiSelectorTestKind::Active)))
        engine.ui_adopt_pointer_states(engine);
    // Only a focus state asks for the active element, which drops a focus
    // that is no longer focusable as `document.activeElement` does.
    const bool focus = reads(UiSelectorTestKind::Focus) ||
                       reads(UiSelectorTestKind::FocusVisible) ||
                       reads(UiSelectorTestKind::FocusWithin);
    const RetainedUiSelectorTree tree{engine, focus ? ui_active_element(engine)
                                                    : engine.ui_focused_element};
    // An element's query, matches() and closest() scope :scope to that element.
    const pal::UiSelectorMatcher matcher{
        tree, root.value == invalid_handle ? std::nullopt : std::optional<UiElementHandle>{root}};
    js::Array<UiElementRef> result;
    const auto accept = [&](UiElementHandle candidate) {
        if (!tree.element(candidate))
            return false;
        if (!std::any_of(selectors.begin(), selectors.end(), [&](const auto& sequence) {
                return matcher.sequence(candidate, sequence);
            }))
            return false;
        result.push_back(ui_element_ref(engine, candidate));
        return mode != UiQueryMode::All;
    };
    if (mode == UiQueryMode::Matches || mode == UiQueryMode::Closest) {
        for (auto candidate = root; tree.valid(candidate); candidate = tree.parent(candidate)) {
            if (accept(candidate) || mode == UiQueryMode::Matches)
                break;
        }
    } else {
        const auto visit = [&](const auto& self, UiElementHandle parent) -> bool {
            if (parent != RetainedUiSelectorTree::document) {
                const auto& record = ui_element(engine, parent);
                if (!record.inner_rml.empty() && !inner_rml_can_match(record.inner_rml, selectors))
                    return false;
            }
            for (std::size_t index = 0; index < tree.child_count(parent); ++index) {
                const auto candidate = tree.child(parent, index);
                if (accept(candidate) || self(self, candidate))
                    return true;
            }
            return false;
        };
        visit(visit, root.value == invalid_handle ? RetainedUiSelectorTree::document : root);
    }
    return result;
}

js::Nullable<UiElementRef>
ui_query_element(Engine& engine, UiElementHandle root,
                 const std::vector<std::vector<UiSelectorStep>>& selectors, UiQueryMode mode) {
    const auto result = ui_query_elements(engine, root, selectors, mode);
    return result.empty() ? std::nullopt : js::Nullable<UiElementRef>{result.front()};
}

bool ui_matches_element(Engine& engine, UiElementHandle element,
                        const std::vector<std::vector<UiSelectorStep>>& selectors) {
    return !ui_query_elements(engine, element, selectors, UiQueryMode::Matches).empty();
}

js::Nullable<UiElementRef> ui_form_named_item(Engine& engine, UiElementHandle form,
                                              const std::string& name) {
    if (name.empty())
        return std::nullopt;
    const RetainedUiSelectorTree tree{engine};
    // The listed elements a form's controls collection holds; an image
    // button is not one. Forms do not nest, so its descendants are its own.
    const auto listed = [&](UiElementHandle node) {
        if (!tree.element(node) || ui_element(engine, node).svg_namespace)
            return false;
        for (const char* tag :
             {"button", "fieldset", "input", "object", "output", "select", "textarea"})
            if (tree.matches_tag(node, tag))
                return !(std::string_view(tag) == "input" &&
                         ascii_iequals(tree.attribute(node, "type").value_or(""), "image"));
        return false;
    };
    js::Nullable<UiElementRef> found;
    const auto visit = [&](const auto& self, UiElementHandle parent) -> void {
        for (std::size_t index = 0; index < tree.child_count(parent); ++index) {
            const auto candidate = tree.child(parent, index);
            if (listed(candidate) && (tree.attribute(candidate, "id") == name ||
                                      tree.attribute(candidate, "name") == name)) {
                if (found)
                    throw js::make_dom_exception(
                        "form.elements.namedItem('" + name +
                            "') names several controls, a RadioNodeList, which is not "
                            "represented natively.",
                        "NotSupportedError");
                found = ui_element_ref(engine, candidate);
            }
            self(self, candidate);
        }
    };
    visit(visit, form);
    return found;
}

std::vector<std::array<std::string, 2>> ui_form_entries(Engine& engine, UiElementHandle form) {
    const RetainedUiSelectorTree tree{engine};
    std::vector<std::array<std::string, 2>> entries;
    // HTML's "constructing the entry list" for the controls retained
    // elements hold: an enabled control with a name, in tree order; a button
    // only as the submitter, which this list has none of.
    const auto visit = [&](const auto& self, UiElementHandle parent) -> void {
        for (std::size_t index = 0; index < tree.child_count(parent); ++index) {
            const auto node = tree.child(parent, index);
            if (!tree.element(node))
                continue;
            const auto& record = ui_element(engine, node);
            const std::string name{tree.attribute(node, "name").value_or("")};
            const std::string type =
                js::string_lower(std::string(tree.attribute(node, "type").value_or("")));
            if (tree.matches_tag(node, "input") && type == "file")
                throw js::make_dom_exception(
                    "FormData of a file input is not represented natively.", "NotSupportedError");
            const bool named =
                !record.svg_namespace && !name.empty() && !ui_activation_disabled(record);
            if (named && tree.matches_tag(node, "input")) {
                if (type == "checkbox" || type == "radio") {
                    if (ui_get_checked(engine, node))
                        entries.push_back(
                            {name, std::string(tree.attribute(node, "value").value_or("on"))});
                } else if (type != "submit" && type != "reset" && type != "button" &&
                           type != "image") {
                    entries.push_back({name, ui_get_form_value(engine, node)});
                }
            } else if (named && tree.matches_tag(node, "textarea")) {
                entries.push_back({name, ui_get_form_value(engine, node)});
            } else if (named && tree.matches_tag(node, "select")) {
                for (const auto& option : record.children)
                    if (tree.matches_tag(option, "option") &&
                        !ui_activation_disabled(ui_element(engine, option)) &&
                        ui_get_selected(engine, option))
                        entries.push_back({name, ui_get_form_value(engine, option)});
            }
            self(self, node);
        }
    };
    visit(visit, form);
    return entries;
}

UiElementRef ui_create_element(Engine& engine, std::string_view tag) {
    if (tag.empty()) {
        throw std::runtime_error("Native UI element tag cannot be empty.");
    }
    UiElementRecord element;
    element.tag = std::string(tag);
    if (tag == "canvas")
        element.canvas.emplace();
    if (tag == "script")
        engine.ui_has_scripts = true;
    const UiElementRef handle = store_ui_element_record(engine, std::move(element));
    mark_ui_records_changed(engine, {handle});
    return handle;
}

UiElementRef ui_create_compiled_script(Engine& engine) {
    const auto handle = ui_create_element(engine, "script");
    auto& record = ui_element(engine, handle);
    record.script_started = true;
    record.script_force_async = false;
    return handle;
}

namespace {
bool is_retained_svg_tag(std::string_view tag) {
    return tag == "svg" || tag == "path" || tag == "rect" || tag == "circle" || tag == "line" ||
           tag == "ellipse" || tag == "polyline" || tag == "polygon" || tag == "text" ||
           tag == "textPath" || tag == "image";
}
} // namespace

UiElementRef ui_create_svg_element(Engine& engine, std::string_view tag) {
    if (!is_retained_svg_tag(tag))
        throw std::runtime_error("Unsupported retained SVG tag.");
    const auto handle = ui_create_element(engine, tag);
    ui_element(engine, handle).svg_namespace = true;
    return handle;
}

UiElementRef ui_document_root(Engine& engine, UiDocumentPart part) {
    if (!engine.ui_document_roots.active()) {
        auto previous = std::move(engine.ui_root_children);
        const auto html = ui_create_element(engine, "html");
        const auto head = ui_create_element(engine, "head");
        const auto body = ui_create_element(engine, "body");
        engine.ui_document_roots = {html, head, body};
        ui_element(engine, html).children = {head, body};
        ui_element(engine, html).attached_to_root = true;
        ui_element(engine, head).parent = html;
        ui_element(engine, body).parent = html;
        ui_element(engine, body).children = std::move(previous);
        for (const auto& child : ui_element(engine, body).children) {
            ui_element(engine, child).parent = body;
            ui_element(engine, child).attached_to_root = false;
        }
        engine.ui_root_children = {html};
        // Every former root moved, not just the three newly created records.
        mark_ui_changed(engine);
        ++engine.ui_style_revision;
    }
    switch (part) {
    case UiDocumentPart::Html:
        return engine.ui_document_roots.html;
    case UiDocumentPart::Head:
        return engine.ui_document_roots.head;
    case UiDocumentPart::Body:
        return engine.ui_document_roots.body;
    }
    throw std::runtime_error("Unknown native document root.");
}

namespace {
/** A node whose children the retained records hold: innerHTML content has no records. */
const UiElementRecord& ui_traversable(Engine& engine, UiElementHandle node) {
    const UiElementRecord& record = ui_element(engine, node);
    if (record.markup_owner.value != invalid_handle || !record.inner_rml.empty())
        throw std::runtime_error("DOM tree reads inside innerHTML need an authored markup tree.");
    return record;
}

/** An element's child nodes, its leaf text among them; those of markup with comments refuse. */
const std::vector<UiElementRef>& ui_child_nodes(Engine& engine, UiElementHandle node) {
    if (ui_element(engine, node).omits_comments)
        throw std::runtime_error("Child nodes of innerHTML with comments are not represented.");
    static_cast<void>(ui_first_child_node(engine, node));
    return ui_traversable(engine, node).children;
}

} // namespace

std::optional<UiElementHandle> ui_svg_root(const Engine& engine, UiElementHandle element) {
    for (auto cursor = element; cursor.value < engine.ui_elements.size();) {
        const auto& record = handle_at(engine.ui_elements, cursor);
        if (!record.svg_namespace)
            return std::nullopt;
        if (record.tag == "svg")
            return cursor;
        cursor = record.parent;
    }
    return std::nullopt;
}

js::Nullable<UiElementRef> ui_tree_element(Engine& engine, UiElementHandle node, UiTreeRead read) {
    const bool nodes = read == UiTreeRead::FirstNode || read == UiTreeRead::LastNode ||
                       read == UiTreeRead::PreviousNode || read == UiTreeRead::NextNode;
    if ((read == UiTreeRead::FirstNode || read == UiTreeRead::LastNode) &&
        ui_element(engine, node).tag == "#text")
        return std::nullopt;
    const auto element = [&](UiElementHandle candidate) {
        return nodes || ui_element(engine, candidate).tag != "#text";
    };
    if (read == UiTreeRead::FirstChild || read == UiTreeRead::LastChild ||
        read == UiTreeRead::FirstNode || read == UiTreeRead::LastNode) {
        const auto& children =
            nodes ? ui_child_nodes(engine, node) : ui_traversable(engine, node).children;
        if (read == UiTreeRead::FirstChild || read == UiTreeRead::FirstNode) {
            const auto found = std::find_if(children.begin(), children.end(), element);
            return found == children.end() ? js::Nullable<UiElementRef>{} : *found;
        }
        const auto found = std::find_if(children.rbegin(), children.rend(), element);
        return found == children.rend() ? js::Nullable<UiElementRef>{} : *found;
    }
    // A node appended to the document before its roots existed belongs to the body; asking for it
    // creates the roots as document.body does.
    UiElementHandle parent = ui_traversable(engine, node).parent;
    if (ui_element(engine, node).attached_to_root)
        parent = engine.ui_document_roots.active() && node == engine.ui_document_roots.html
                     ? UiElementHandle{}
                     : ui_document_root(engine, UiDocumentPart::Body);
    if (parent.value == invalid_handle)
        return std::nullopt;
    if (read == UiTreeRead::Parent)
        return ui_element_ref(engine, parent);
    const auto& siblings =
        nodes ? ui_child_nodes(engine, parent) : ui_element(engine, parent).children;
    const auto at = std::find(siblings.begin(), siblings.end(), node);
    if (read == UiTreeRead::NextSibling || read == UiTreeRead::NextNode) {
        const auto found = std::find_if(std::next(at), siblings.end(), element);
        return found == siblings.end() ? js::Nullable<UiElementRef>{} : *found;
    }
    const auto found = std::find_if(std::make_reverse_iterator(at), siblings.rend(), element);
    return found == siblings.rend() ? js::Nullable<UiElementRef>{} : *found;
}

double ui_child_count(Engine& engine, UiElementHandle node, bool elements_only) {
    if (ui_element(engine, node).tag == "#text")
        return 0;
    if (!elements_only)
        return static_cast<double>(ui_child_nodes(engine, node).size());
    const auto& children = ui_traversable(engine, node).children;
    return static_cast<double>(std::count_if(children.begin(), children.end(), [&](auto child) {
        return ui_element(engine, child).tag != "#text";
    }));
}

js::Array<UiElementRef> ui_element_children(Engine& engine, UiElementHandle node,
                                            bool elements_only) {
    js::Array<UiElementRef> elements;
    if (ui_element(engine, node).tag == "#text")
        return elements;
    for (const auto& child :
         elements_only ? ui_traversable(engine, node).children : ui_child_nodes(engine, node))
        if (!elements_only || ui_element(engine, child).tag != "#text")
            elements.push_back(child);
    return elements;
}

bool ui_toggle_attribute(Engine& engine, UiElementHandle element, std::string name,
                         std::optional<bool> force) {
    if (name.empty())
        throw std::runtime_error("Native UI attribute name cannot be empty.");
    const bool existed = ui_has_attribute(engine, element, name);
    const bool present = force.value_or(!existed);
    if (present != existed)
        ui_set_boolean_attribute(engine, element, std::move(name), present);
    return present;
}

std::string ui_text_content(Engine& engine, UiElementHandle node) {
    const UiElementRecord& record = ui_traversable(engine, node);
    if (record.tag == "style")
        throw std::runtime_error("A retained <style> element's text is not represented.");
    std::string text = record.text;
    for (const auto& child : record.children)
        text += ui_text_content(engine, child);
    return text;
}

bool ui_markup_empty(Engine& engine, UiElementHandle node) {
    const UiElementRecord& record = ui_element(engine, node);
    if (record.tag == "style")
        throw std::runtime_error("A retained <style> element's text is not represented.");
    if (!record.inner_rml.empty() || record.omits_comments)
        return false;
    return ui_text_content(engine, node).empty() &&
           std::all_of(record.children.begin(), record.children.end(), [&](UiElementHandle child) {
               return ui_element(engine, child).tag == "#text";
           });
}

UiElementRef ui_create_text_node(Engine& engine, std::string text) {
    const auto handle = ui_create_element(engine, "#text");
    ui_set_text(engine, handle, std::move(text));
    return handle;
}

UiElementRef ui_clone_node(Engine& engine, UiElementHandle node, bool deep) {
    std::string tag;
    {
        const UiElementRecord& source = ui_element(engine, node);
        if (source.markup_owner.value != invalid_handle || !source.inner_rml.empty() ||
            !source.markup_children.empty())
            throw std::runtime_error("Cloning innerHTML content requires an authored markup tree.");
        if (source.canvas || source.external_gpu_canvas || source.tag == "script" ||
            source.file_input || source.download_url.slot != invalid_handle ||
            static_cast<bool>(source.selected_file))
            throw js::make_dom_exception("Cloning a canvas, script, file input or object-URL "
                                         "link is not supported natively.",
                                         "NotSupportedError");
        tag = source.tag;
    }
    // Create before copying fields so engine.ui_elements growth never invalidates references,
    // without copying the full UiElementRecord by value.
    const UiElementRef clone = ui_create_element(engine, tag);
    std::vector<UiElementRef> children;
#if BBLITE_WORKERS && BBLITE_HAS_BROWSER_FILE
    bool clone_object_url = false;
#endif
    {
        const UiElementRecord& source = ui_element(engine, node);
        UiElementRecord& record = ui_element(engine, clone);
        record.svg_namespace = source.svg_namespace;
        record.text = source.text;
        record.omits_comments = deep && source.omits_comments;
        record.attributes = source.attributes;
        record.attribute_order = source.attribute_order;
        record.checked = source.checked;
        record.selected = source.selected;
        record.style_properties = source.style_properties;
        record.style_property_order = source.style_property_order;
        record.style_rules = source.style_rules;
        record.style_keyframes = source.style_keyframes;
#if BBLITE_WORKERS && BBLITE_HAS_BROWSER_FILE
        if (const auto src = source.attributes.find("src");
            src != source.attributes.end() && ui_object_url_image(source, src->second))
            clone_object_url = true;
#endif
        if (deep && !source.children.empty())
            children = source.children;
    }
#if BBLITE_WORKERS && BBLITE_HAS_BROWSER_FILE
    if (clone_object_url)
        static_cast<void>(image_request(engine, clone, true));
#endif
    for (const auto& child : children)
        static_cast<void>(ui_append_child(engine, clone, ui_clone_node(engine, child, true)));
    return clone;
}

void ui_append_text(Engine& engine, UiElementHandle parent, std::string text) {
    if (parent.value == invalid_handle && engine.ui_document_roots.active())
        parent = engine.ui_document_roots.body;
    const bool root = parent.value == invalid_handle;
    if (!root) {
        const auto& record = ui_element(engine, parent);
        if (record.children.empty() && record.inner_rml.empty()) {
            ui_set_text(engine, parent, record.text + text);
            return;
        }
    }
    const auto& children = root ? engine.ui_root_children : ui_element(engine, parent).children;
    if (!children.empty() && ui_element(engine, children.back()).tag == "#text") {
        const auto last = children.back();
        ui_set_text(engine, last, ui_element(engine, last).text + text);
        return;
    }
    const auto child = ui_create_text_node(engine, std::move(text));
    if (root)
        ui_append_to_root(engine, child);
    else
        ui_append_child(engine, parent, child);
}

js::Nullable<UiElementRef> ui_find_element_by_id(Engine& engine, std::string_view id) {
    if (id.empty())
        return std::nullopt;
    const auto visit = [&](auto&& self, UiElementHandle handle) -> js::Nullable<UiElementRef> {
        const auto& record = ui_element(engine, handle);
        const auto attribute = record.attributes.find("id");
        if (attribute != record.attributes.end() && attribute->second == id)
            return ui_element_ref(engine, handle);
        for (const auto& child : record.children)
            if (const auto found = self(self, child))
                return found;
        return std::nullopt;
    };
    for (const auto& root : engine.ui_root_children)
        if (const auto found = visit(visit, root))
            return found;
    return std::nullopt;
}

UiElementRef ui_get_element_by_id(Engine& engine, std::string_view id) {
    if (const auto found = ui_find_element_by_id(engine, id))
        return *found;
    throw std::runtime_error("Host page element id was not materialized: " + std::string(id));
}

/** CSS pixels per layout pixel of the page this engine lays out. */
static double ui_layout_css_scale(const Engine& engine) {
    return engine.canvas_client_width /
           page_canvas(engine.ui_page_viewport, engine.options.width, engine.options.height)
               .width();
}

UiClientRect ui_get_client_rect(Engine& engine, UiElementHandle element) {
    UiElementRecord& record = ui_element(engine, element);
    // Window measurements include SVG children: their drawn bounds are resolved
    // on the display along with the other client rectangles.
    if (engine.ui_measure_element)
        return engine.ui_measure_element(engine, element);
    record.client_rect_requested = true;
    return record.client_rect.scaled(ui_layout_css_scale(engine));
}

UiContentBox ui_get_content_box(Engine& engine, UiElementHandle element) {
    if (engine.ui_measure_content_box)
        return engine.ui_measure_content_box(engine, element);
    UiElementRecord& record = ui_element(engine, element);
    record.client_rect_requested = true;
    return record.content_box.scaled(ui_layout_css_scale(engine));
}

js::Nullable<js::DomMatrixHandle> ui_svg_screen_ctm(Engine& engine, UiElementHandle element) {
    const auto root = ui_svg_root(engine, element);
    if (!root || !ui_is_connected(engine, *root))
        return std::nullopt;
    // A shape draws in its root's user space: SVG children carry no transform.
    const UiContentBox box = ui_get_content_box(engine, *root);
    const auto& record = ui_element(engine, *root);
    const auto viewport = pal::ui_svg_viewport(pal::ui_svg_view_box(record), box.width, box.height,
                                               1.0, pal::ui_svg_aspect_ratio(record));
    return js::make_ref<js::DomMatrix>(
        js::DomMatrix{box.a * viewport.scale_x, box.b * viewport.scale_x, box.c * viewport.scale_y,
                      box.d * viewport.scale_y, box.left + box.a * viewport.x + box.c * viewport.y,
                      box.top + box.b * viewport.x + box.d * viewport.y});
}

std::optional<DomEventTarget> ui_element_from_point(Engine& engine, double x, double y) {
    // WebIDL double: a non-finite coordinate is a TypeError.
    if (!std::isfinite(x) || !std::isfinite(y))
        throw js::NamedError("TypeError", "Failed to execute 'elementFromPoint' on 'Document': "
                                          "The provided double value is non-finite.");
    std::optional<DomEventTarget> target;
    if (engine.ui_element_at)
        target = engine.ui_element_at(engine, x, y);
    else if (engine.dom_input && engine.dom_input->element_at)
        target = engine.dom_input->element_at(x, y);
    else
        throw std::logic_error("document.elementFromPoint requires a laid-out document.");
    // The root element answers where the page lays nothing else at the point.
    if (target && target->kind == DomEventTargetKind::Document)
        return DomEventTarget::node(ui_document_root(engine, UiDocumentPart::Html));
    return target;
}

double ui_scroll_offset(Engine& engine, UiElementHandle element, bool left) {
    const auto rect = ui_get_client_rect(engine, element).unzoomed();
    return left ? rect.scroll_left : rect.scroll_top;
}

// Only the Window owns a synchronous display bridge. A page canvas
// adopts its layout on the next projection, independently of overlay mode.
static bool ui_resolves_layout_at_write(const Engine& engine) {
    return engine.ui_measure_element != nullptr;
}

static void request_ui_scroll(Engine& engine, UiElementHandle element, UiScrollRequest request) {
    if (!ui_is_connected(engine, element))
        return;
    mark_ui_records_changed(engine, {element});
    engine.ui_scroll_requests.emplace_back(element, request);
    // A Window resolves the scroll range against layout at the write, even for zero.
    // Later style changes must not affect its clamping or initial transition state.
    if (ui_resolves_layout_at_write(engine))
        static_cast<void>(engine.ui_measure_element(engine, element));
}

void ui_set_scroll_offset(Engine& engine, UiElementHandle element, bool left, double value) {
    // WebIDL unrestricted double: a non-finite offset scrolls to the start.
    request_ui_scroll(engine, element, UiScrollOffset{left, std::isfinite(value) ? value : 0.0});
}

static const UiComputedStyle& measure_ui_style(Engine& engine, UiElementHandle element,
                                               std::string_view property) {
    if (pal::ui_svg_shape(ui_element(engine, element)))
        throw std::runtime_error("SVG shape computed styles require SVG DOM layout.");
    UiElementRecord& record = ui_element(engine, element);
    const bool transform = property == "transform";
    const bool builtin =
        property == "display" || property == "opacity" || transform || property == "visibility" ||
        property == "z-index" || property == "box-sizing" || property == "padding-top" ||
        property == "padding-right" || property == "padding-bottom" || property == "padding-left" ||
        property == "border-top-width" || property == "border-right-width" ||
        property == "border-bottom-width" || property == "border-left-width";
    const bool dynamic_prop = !builtin;
    const bool named = dynamic_prop ? std::find(record.computed_custom_properties.begin(),
                                                record.computed_custom_properties.end(),
                                                property) != record.computed_custom_properties.end()
                                    : !transform || record.computed_transform_requested;
    if (!record.computed_style_requested || !named) {
        record.computed_style_requested = true;
        if (dynamic_prop && !named)
            record.computed_custom_properties.emplace_back(property);
        record.computed_transform_requested = record.computed_transform_requested || transform;
        // A new subscription needs a layout pass even when the tree is otherwise
        // unchanged, both locally and through the Window's next document snapshot.
        mark_ui_records_changed(engine, {element});
    }
    // Window reads flush layout, adopting the display's computed styles.
    if (engine.ui_measure_element)
        static_cast<void>(engine.ui_measure_element(engine, element));
    return ui_element(engine, element).computed_style_or_empty();
}

std::string ui_computed_style(Engine& engine, UiElementHandle element, std::string_view property) {
    const auto& style = measure_ui_style(engine, element, property);
    if (property == "display")
        return style.display;
    if (property == "opacity")
        return style.opacity;
    if (property == "transform")
        return style.transform;
    if (property == "visibility")
        return style.visibility;
    if (property == "z-index")
        return style.z_index;
    if (property == "box-sizing")
        return style.box_sizing;
    static constexpr std::array<std::string_view, 4> sides{"top", "right", "bottom", "left"};
    for (std::size_t side = 0; side < sides.size(); ++side) {
        const bool padding = property == "padding-" + std::string(sides[side]);
        if (!padding && property != "border-" + std::string(sides[side]) + "-width")
            continue;
        // A Window layout adopts its lengths in CSS pixels; the page canvas scales them here.
        const double length = padding ? style.padding[side] : style.border_width[side];
        return pal::detail::css_serialized_number(
                   engine.ui_measure_element ? length : length * ui_layout_css_scale(engine)) +
               "px";
    }
    for (const auto& [name, value] : style.custom_properties)
        if (name == property)
            return value;
    return {};
}

std::string ui_get_form_value(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (record.tag == "output")
        return record.text;
    if (record.tag == "select") {
        for (const auto& child : record.children)
            if (ui_element(engine, child).tag == "option" && ui_get_selected(engine, child))
                return ui_get_form_value(engine, child);
        return {};
    }
    const auto type = record.attributes.find("type");
    if ((record.tag != "input" && record.tag != "textarea" && record.tag != "option") ||
        (type != record.attributes.end() && type->second == "file"))
        throw std::runtime_error(
            "Form value requires an input, textarea, select, option or output.");
    const auto value = record.attributes.find("value");
    if (record.tag == "input" && type != record.attributes.end() && type->second == "color")
        return pal::ui_simple_color(value != record.attributes.end() ? value->second : "")
            .value_or("#000000");
    return value != record.attributes.end()                     ? value->second
           : record.tag == "textarea" || record.tag == "option" ? record.text
                                                                : std::string{};
}

double ui_get_selected_index(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (record.tag != "select")
        return -1.0;
    std::int32_t index = 0;
    for (const auto& child : record.children) {
        if (ui_element(engine, child).tag == "option") {
            if (ui_get_selected(engine, child))
                return static_cast<double>(index);
            ++index;
        }
    }
    return -1.0;
}

std::vector<UiElementRef> ui_select_options(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    std::vector<UiElementRef> out;
    if (record.tag != "select")
        return out;
    for (const auto& child : record.children) {
        if (ui_element(engine, child).tag == "option")
            out.push_back(child);
    }
    return out;
}

UiElementRef ui_create_option(Engine& engine, std::string text, std::optional<std::string> value,
                              bool default_selected, bool selected) {
    const UiElementRef option = ui_create_element(engine, "option");
    if (!text.empty())
        ui_set_text(engine, option, std::move(text));
    if (value)
        ui_set_attribute(engine, option, "value", std::move(*value));
    if (default_selected || selected)
        ui_set_selected(engine, option, true);
    return option;
}

bool ui_get_checked(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (record.tag != "input")
        throw std::runtime_error("checked requires an input element.");
    return record.checked.value_or(record.attributes.contains("checked"));
}

void ui_set_checked(Engine& engine, UiElementHandle element, bool checked) {
    auto& record = ui_element(engine, element);
    if (record.tag != "input")
        throw std::runtime_error("checked requires an input element.");
    if (record.checked == checked)
        return;
    record.checked = checked;
    mark_ui_records_changed(engine, {element});
    settle_radio(engine, element);
}

namespace {
/** What names a radio button group: a name, its form and its tree, the document's an invalid root. */
struct RadioGroup {
    std::string_view name;
    UiElementHandle form{}, root{};
    bool operator==(const RadioGroup&) const = default;
};

/** The group of a radio; none for another element and for a radio without a name, which is alone. */
std::optional<RadioGroup> radio_group(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    const auto type = record.attributes.find("type"), name = record.attributes.find("name");
    if (record.tag != "input" || type == record.attributes.end() ||
        !ascii_iequals(type->second, "radio") || name == record.attributes.end() ||
        name->second.empty())
        return std::nullopt;
    RadioGroup group{.name = name->second};
    for (auto node = element; node.value != invalid_handle;) {
        const auto& ancestor = ui_element(engine, node);
        if (group.form.value == invalid_handle && ancestor.tag == "form")
            group.form = node;
        group.root = ancestor.attached_to_root ? UiElementHandle{} : node;
        node = ui_tree_parent(ancestor);
    }
    return group;
}
} // namespace

std::vector<UiElementHandle> ui_radio_group(Engine& engine, UiElementHandle radio) {
    std::vector<UiElementHandle> members;
    const auto group = radio_group(engine, radio);
    if (!group)
        return members;
    for (const auto slot : engine.ui_form_elements)
        if (!engine.ui_elements[slot].retired)
            if (const auto member = ui_element_handle_at(engine, slot);
                radio_group(engine, member) == group)
                members.push_back(member);
    return members;
}

void settle_radio(Engine& engine, UiElementHandle element) {
    if (!engine.ui_has_radios || ui_element(engine, element).tag != "input" ||
        !ui_get_checked(engine, element))
        return;
    for (const auto other : ui_radio_group(engine, element))
        if (other != element && ui_get_checked(engine, other)) {
            ui_element(engine, other).checked = false;
            mark_ui_records_changed(engine, {other});
        }
}

namespace {
/** The checked radios of a subtree that joined a tree, in tree order, take the place of its own. */
void settle_inserted_radios(Engine& engine, UiElementHandle node) {
    if (!engine.ui_has_radios)
        return;
    settle_radio(engine, node);
    for (const auto& child : ui_element(engine, node).children)
        settle_inserted_radios(engine, child);
}
} // namespace

bool ui_get_selected(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (record.tag != "option")
        throw std::runtime_error("selected requires an option element.");
    return record.selected.value_or(record.attributes.contains("selected"));
}

void ui_set_selected(Engine& engine, UiElementHandle element, bool selected) {
    auto& record = ui_element(engine, element);
    if (record.tag != "option")
        throw std::runtime_error("selected requires an option element.");
    if (selected && record.parent.value != invalid_handle &&
        ui_element(engine, record.parent).tag == "select") {
        for (const auto& sibling : ui_element(engine, record.parent).children) {
            auto& option = ui_element(engine, sibling);
            if (sibling != element && option.tag == "option" && ui_get_selected(engine, sibling)) {
                option.selected = false;
                mark_ui_records_changed(engine, {sibling});
            }
        }
    }
    if (record.selected == selected)
        return;
    record.selected = selected;
    mark_ui_records_changed(engine, {element});
}

void normalize_select_selection(Engine& engine, UiElementHandle parent, UiElementHandle preferred) {
    if (parent.value == invalid_handle || ui_element(engine, parent).tag != "select")
        return;
    UiElementHandle first;
    for (const auto& child : ui_element(engine, parent).children) {
        const auto& option = ui_element(engine, child);
        if (first.value == invalid_handle && !option.attributes.contains("disabled"))
            first = child;
        if (ui_get_selected(engine, child) && preferred.value == invalid_handle)
            preferred = child;
    }
    if (preferred.value == invalid_handle)
        preferred = first;
    if (preferred.value != invalid_handle)
        ui_set_selected(engine, preferred, true);
}

void ui_set_selection(Engine& engine, UiElementHandle select, UiElementHandle option) {
    const auto& record = ui_element(engine, select);
    if (record.tag != "select" ||
        (option.value != invalid_handle && ui_element(engine, option).parent != select))
        throw std::runtime_error("Native select selection requires one of its option children.");
    for (const auto& child : record.children)
        if (ui_element(engine, child).tag == "option")
            ui_set_selected(engine, child, child == option);
}

void ui_set_form_value(Engine& engine, UiElementHandle element, std::string value) {
    static_cast<void>(ui_get_form_value(engine, element));
    if (ui_element(engine, element).tag == "output") {
        ui_set_text(engine, element, std::move(value));
        return;
    }
    if (ui_element(engine, element).tag == "select") {
        bool matched = false;
        for (const auto& child : ui_element(engine, element).children) {
            if (ui_element(engine, child).tag != "option")
                continue;
            const bool selected = !matched && ui_get_form_value(engine, child) == value;
            ui_set_selected(engine, child, selected);
            matched |= selected;
        }
        return;
    }
    if (ui_get_attribute(engine, element, "type") == "color")
        value = pal::ui_simple_color(std::move(value)).value_or("#000000");
    ui_set_attribute(engine, element, "value", std::move(value));
}

bool ui_prepare_content_replacement(Engine& engine, UiElementRecord& record) {
    bool queried_descendants = !record.markup_children.empty();
    if (record.markup_owner.value != invalid_handle) {
        for (const auto& child : ui_element(engine, record.markup_owner).markup_children) {
            const auto& candidate = ui_element(engine, child);
            queried_descendants |= candidate.markup_begin > record.markup_begin &&
                                   candidate.markup_begin < record.markup_end;
        }
    }
    if (queried_descendants)
        throw std::runtime_error(
            "Replacing queried innerHTML descendants requires an authored markup tree.");
    record.omits_comments = false;
    return record.markup_owner.value != invalid_handle &&
           !std::exchange(record.markup_content_overridden, true);
}

void ui_set_text(Engine& engine, UiElementHandle element, std::string text) {
    UiElementRecord& record = ui_element(engine, element);
    const bool replaces_markup = ui_prepare_content_replacement(engine, record);
    if (!replaces_markup && record.text == text && record.inner_rml.empty() &&
        record.children.empty())
        return;
    // Nonempty plain leaf text cannot change structural selectors or the
    // anonymous flex/grid wrapper. All other writes retain full projection.
    const auto plain_text = [](const std::string& value) {
        return value.find_first_not_of(" \t\r\n\f") != std::string::npos &&
               !pal::ui_text_needs_emoji_normalization(value);
    };
    const bool text_only =
        record.children.empty() && record.markup_children.empty() && record.inner_rml.empty() &&
        record.markup_owner.value == invalid_handle && record.tag != "style" &&
        record.tag != "input" && record.tag != "textarea" && record.tag != "select" &&
        record.tag != "option" && record.tag != "canvas" && record.tag != "#text" &&
        plain_text(record.text) && plain_text(text);
    if (!record.children.empty())
        ui_replace_children(engine, element);
    record.text = std::move(text);
    record.inner_rml.clear();
    mark_ui_record_changed(engine, element);
    if (text_only)
        record.text_revision = ++engine.ui_text_revision;
    // Replacing a connected script's children prepares it.
    prepare_script(engine, element);
}

void ui_set_inner_rml(Engine& engine, UiElementHandle element, std::string markup) {
    UiElementRecord& record = ui_element(engine, element);
    const bool replaces_markup = ui_prepare_content_replacement(engine, record);
    if (!replaces_markup && record.inner_rml == markup && record.text.empty() &&
        record.children.empty())
        return;
    if (!record.children.empty())
        ui_replace_children(engine, element);
    record.inner_rml = std::move(markup);
    record.text.clear();
    mark_ui_record_changed(engine, element);
}

void ui_set_inner_html(Engine& engine, UiElementHandle element, std::string_view html) {
    const auto& host = ui_element(engine, element);
    auto nodes =
        pal::HtmlFragmentParser::parse(html, host.tag, host.svg_namespace || host.tag == "svg");
    {
        UiElementRecord& record = ui_element(engine, element);
        (void)ui_prepare_content_replacement(engine, record);
        if (!record.children.empty())
            ui_replace_children(engine, element);
        record.inner_rml.clear();
        record.text.clear();
        mark_ui_record_changed(engine, element);
    }
    const auto fill = [&](const auto& self, UiElementHandle parent,
                          const pal::HtmlNode& node) -> void {
        if (node.comments)
            ui_element(engine, parent).omits_comments = true;
        for (const std::size_t index : node.children) {
            pal::HtmlNode& source = nodes[index];
            if (source.tag.empty()) {
                ui_append_text(engine, parent, std::move(source.text));
                continue;
            }
#if !BBLITE_UI_INLINE_SVG
            if (source.svg && is_retained_svg_tag(source.tag))
                throw std::runtime_error(
                    "innerHTML holds SVG no markup text of the program writes.");
#endif
            const UiElementRef child = ui_create_element(engine, source.tag);
            ui_element(engine, child).svg_namespace = source.svg;
            // The scripts of parsed markup never run.
            if (source.tag == "script")
                ui_element(engine, child).script_started = true;
            for (auto& [name, value] : source.attributes)
                ui_set_attribute(engine, child, std::move(name), std::move(value));
            static_cast<void>(ui_append_child(engine, parent, child));
            self(self, child, source);
        }
    };
    fill(fill, element, nodes.front());
}

namespace {
bool ui_markup_replaced(Engine& engine, UiElementHandle owner, std::size_t position) {
    for (const auto& child : ui_element(engine, owner).markup_children) {
        const auto& record = ui_element(engine, child);
        if (record.markup_content_overridden && position > record.markup_begin &&
            position < record.markup_end)
            return true;
    }
    return false;
}

std::size_t ui_markup_subtree_end(std::string_view source, std::size_t marker_at) {
    const auto closing = source.find('>', marker_at);
    // Compiler-authored tags are balanced, void tags self-close and text is
    // escaped. Only retained handles need the original subtree's bounds.
    std::size_t depth = source[closing - 1] == '/' ? 0 : 1;
    for (auto next = closing + 1; depth > 0;) {
        const auto begin = source.find('<', next);
        if (begin != std::string::npos && source.substr(begin).starts_with("<!--")) {
            const auto end = source.find("-->", begin + 4);
            if (end == std::string::npos)
                throw std::runtime_error("Static UI markup comment is not balanced.");
            next = end + 3;
            continue;
        }
        const auto end = source.find('>', begin);
        if (begin == std::string::npos || end == std::string::npos)
            throw std::runtime_error("Static UI markup subtree is not balanced.");
        if (source[begin + 1] == '/')
            --depth;
        else if (source[end - 1] != '/')
            ++depth;
        if (depth == 0)
            return begin;
        next = end + 1;
    }
    return closing;
}

UiElementRecord ui_markup_record(Engine& engine, UiElementHandle owner, std::uint32_t node_id,
                                 std::string_view expected_tag) {
    UiElementRecord& owner_record = ui_element(engine, owner);
    const std::string marker = "data-bbl-node=\"" + std::to_string(node_id) + "\"";
    const std::size_t marker_at = owner_record.inner_rml.find(marker);
    const std::size_t opening = marker_at == std::string::npos
                                    ? std::string::npos
                                    : owner_record.inner_rml.rfind('<', marker_at);
    const std::size_t closing = marker_at == std::string::npos
                                    ? std::string::npos
                                    : owner_record.inner_rml.find('>', marker_at);
    if (opening == std::string::npos || closing == std::string::npos ||
        ui_markup_replaced(engine, owner, marker_at)) {
        throw std::runtime_error("Static UI markup node was not materialized.");
    }
    std::size_t cursor = opening + 1;
    while (cursor < closing &&
           std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor]))) {
        ++cursor;
    }
    const std::size_t tag_begin = cursor;
    while (cursor < closing &&
           !std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor])) &&
           owner_record.inner_rml[cursor] != '/' && owner_record.inner_rml[cursor] != '>') {
        ++cursor;
    }
    if (owner_record.inner_rml.substr(tag_begin, cursor - tag_begin) != expected_tag) {
        throw std::runtime_error("Static UI markup node does not match its lowered tag.");
    }

    UiElementRecord record;
    record.tag = std::string(expected_tag);
    record.parent = record.markup_owner = ui_element_ref(engine, owner);
    record.markup_node_id = node_id;
    record.markup_begin = marker_at;
    while (cursor < closing) {
        while (cursor < closing &&
               std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor]))) {
            ++cursor;
        }
        if (cursor >= closing || owner_record.inner_rml[cursor] == '/')
            break;
        const std::size_t name_begin = cursor;
        while (cursor < closing &&
               !std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor])) &&
               owner_record.inner_rml[cursor] != '=' && owner_record.inner_rml[cursor] != '>') {
            ++cursor;
        }
        std::string name = owner_record.inner_rml.substr(name_begin, cursor - name_begin);
        while (cursor < closing &&
               std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor]))) {
            ++cursor;
        }
        std::string value;
        if (cursor < closing && owner_record.inner_rml[cursor] == '=') {
            ++cursor;
            while (cursor < closing &&
                   std::isspace(static_cast<unsigned char>(owner_record.inner_rml[cursor]))) {
                ++cursor;
            }
            if (cursor < closing && (owner_record.inner_rml[cursor] == '\"' ||
                                     owner_record.inner_rml[cursor] == '\'')) {
                const char quote = owner_record.inner_rml[cursor++];
                const std::size_t value_begin = cursor;
                while (cursor < closing && owner_record.inner_rml[cursor] != quote) {
                    ++cursor;
                }
                value = Rml::StringUtilities::DecodeRml(
                    owner_record.inner_rml.substr(value_begin, cursor - value_begin));
                if (cursor < closing)
                    ++cursor;
            }
        }
        if (!name.empty()) {
            // The node marker is the compiler's, not an attribute of the page's markup.
            if (name != "data-bbl-node")
                note_attribute_order(record, name);
            record.attributes.insert_or_assign(std::move(name), std::move(value));
        }
    }
    return record;
}

bool ui_markup_test(const UiElementRecord& record, const UiSelectorTest& test) {
    if (test.kind == UiSelectorTestKind::Tag)
        return record.tag == test.name;
    if (test.kind == UiSelectorTestKind::Class)
        return ui_record_has_class(record, test.name);
    if (test.kind == UiSelectorTestKind::Equals) {
        const auto found = record.attributes.find(test.name);
        return found != record.attributes.end() && found->second == test.value;
    }
    throw std::runtime_error("Unsupported closed markup query predicate.");
}

bool ui_markup_matches(Engine& engine, UiElementHandle owner, const UiMarkupNode& node,
                       const UiSelectorTest& test) {
    for (const auto& child : ui_element(engine, owner).markup_children) {
        const auto& record = ui_element(engine, child);
        if (record.markup_node_id == node.id)
            return ui_markup_test(record, test);
    }
    return ui_markup_test(ui_markup_record(engine, owner, node.id, node.tag), test);
}
} // namespace

UiElementRef ui_query_markup(Engine& engine, UiElementHandle owner, std::uint32_t node_id,
                             std::string_view expected_tag) {
    for (const auto& child : ui_element(engine, owner).markup_children) {
        const auto& record = ui_element(engine, child);
        if (record.markup_node_id == node_id) {
            if (record.tag != expected_tag)
                throw std::runtime_error("Static UI markup node tag changed after lowering.");
            return child;
        }
    }
    auto record = ui_markup_record(engine, owner, node_id, expected_tag);
    record.markup_end =
        ui_markup_subtree_end(ui_element(engine, owner).inner_rml, record.markup_begin);
    const UiElementRef handle = store_ui_element_record(engine, std::move(record));
    handle_at(engine.ui_elements, owner).markup_children.push_back(handle);
    mark_ui_records_changed(engine, {handle, owner});
    return handle;
}

js::Array<UiElementRef> ui_query_markup_all(Engine& engine, UiElementHandle owner,
                                            std::initializer_list<UiMarkupNode> candidates,
                                            const UiSelectorTest& test) {
    std::vector<std::pair<std::size_t, UiMarkupNode>> present;
    const auto& source = ui_element(engine, owner).inner_rml;
    for (const auto candidate : candidates) {
        const auto position = source.find("data-bbl-node=\"" + std::to_string(candidate.id) + "\"");
        if (position != std::string::npos && !ui_markup_replaced(engine, owner, position) &&
            ui_markup_matches(engine, owner, candidate, test))
            present.emplace_back(position, candidate);
    }
    std::sort(present.begin(), present.end(),
              [](const auto& a, const auto& b) { return a.first < b.first; });
    js::Array<UiElementRef> result;
    for (const auto& [position, node] : present) {
        static_cast<void>(position);
        result.push_back(ui_query_markup(engine, owner, node.id, node.tag));
    }
    return result;
}

js::Nullable<UiElementRef> ui_query_markup_first(Engine& engine, UiElementHandle owner,
                                                 std::initializer_list<UiMarkupNode> candidates,
                                                 const UiSelectorTest& test) {
    const auto& source = ui_element(engine, owner).inner_rml;
    auto first = std::string::npos;
    const UiMarkupNode* selected = nullptr;
    for (const auto& candidate : candidates) {
        const auto position = source.find("data-bbl-node=\"" + std::to_string(candidate.id) + "\"");
        if (position < first && !ui_markup_replaced(engine, owner, position) &&
            ui_markup_matches(engine, owner, candidate, test)) {
            first = position;
            selected = &candidate;
        }
    }
    return selected ? js::Nullable<UiElementRef>{ui_query_markup(engine, owner, selected->id,
                                                                 selected->tag)}
                    : js::Nullable<UiElementRef>{};
}

std::string ui_get_attribute(Engine& engine, UiElementHandle element, std::string_view name) {
    const UiElementRecord& record = ui_element(engine, element);
    const auto found = record.attributes.find(
        record.svg_namespace ? std::string(name) : js::string_lower(std::string(name)));
    return found == record.attributes.end() ? std::string{} : found->second;
}
js::Nullable<std::string> ui_dataset_value(Engine& engine, UiElementHandle element,
                                           std::string_view name) {
    const auto& record = ui_element(engine, element);
    const auto& attributes = record.attributes;
    const auto found = attributes.find(record.svg_namespace ? std::string(name)
                                                            : js::string_lower(std::string(name)));
    return found == attributes.end() ? js::Nullable<std::string>{}
                                     : js::Nullable<std::string>{found->second};
}

std::string ui_document_url(std::string url, std::string_view deployment) {
    // A relative, data: or blob: URL is already the document's own. A URL's leading spaces and
    // the case of its scheme say nothing.
    const auto start = std::find_if(url.begin(), url.end(), [](char character) {
        return static_cast<unsigned char>(character) > ' ';
    });
    const std::string scheme = js::string_lower(
        std::string(start, start + std::min<std::ptrdiff_t>(6, url.end() - start)));
    if (!scheme.starts_with("http:") && scheme != "https:")
        return url;
    try {
        const js::Url absolute(url);
        if (absolute.origin() == js::Url(deployment).origin() && absolute.username().empty() &&
            absolute.password().empty())
            return absolute.pathname() + absolute.search() + absolute.hash();
    } catch (const js::NamedError&) {
        // An invalid URL fails where it loads.
        return url;
    }
    return url;
}

bool ui_holds_markup(std::string_view text) {
    return text.find_first_of("<&") != std::string_view::npos;
}

std::string ui_escape_rml(std::string_view text) {
    std::string escaped;
    escaped.reserve(text.size());
    for (const char character : text) {
        switch (character) {
        case '&':
            escaped += "&amp;";
            break;
        case '<':
            escaped += "&lt;";
            break;
        case '>':
            escaped += "&gt;";
            break;
        case '"':
            escaped += "&quot;";
            break;
        case '\'':
            escaped += "&#39;";
            break;
        default:
            escaped += character;
            break;
        }
    }
    return escaped;
}

/** Fires a trusted, non-bubbling, non-cancelable `type` Event at an element that still exists. */
void fire_element_event(Engine& engine, UiElementHandle element, const char* type) {
    if (!engine.dom_input || element.value >= engine.ui_elements.size())
        return;
    PlatformMouseEvent payload;
    payload.payload_kind = DomInputEventKind::Event;
    const auto event = dom_event(payload, type, dom_ui_path(engine, element), false, false);
    event.dom->trusted = true;
    dispatch_dom_pointer(engine, event);
}

/**
 * HTML's details notification steps: a change of a details element's `open` attribute queues a
 * task firing a non-bubbling, non-cancelable `toggle` at it (each change its own task; a
 * synchronous program dispatches at once).
 */
void queue_details_toggle(Engine& engine, UiElementHandle element) {
    const auto fire = [&engine, element = ui_element_ref(engine, element)] {
        fire_element_event(engine, element, "toggle");
    };
#if BBLITE_WORKERS
    pal::EventLoop::current().post(fire);
#else
    fire();
#endif
}

namespace {
/** A script block's type string matches a JavaScript MIME type essence (HTML). */
bool javascript_mime_type(std::string_view type) {
    static constexpr std::string_view essences[] = {"application/ecmascript",
                                                    "application/javascript",
                                                    "application/x-ecmascript",
                                                    "application/x-javascript",
                                                    "text/ecmascript",
                                                    "text/javascript",
                                                    "text/javascript1.0",
                                                    "text/javascript1.1",
                                                    "text/javascript1.2",
                                                    "text/javascript1.3",
                                                    "text/javascript1.4",
                                                    "text/javascript1.5",
                                                    "text/jscript",
                                                    "text/livescript",
                                                    "text/x-ecmascript",
                                                    "text/x-javascript"};
    return std::any_of(std::begin(essences), std::end(essences),
                       [type](std::string_view essence) { return ascii_iequals(type, essence); });
}

} // namespace

/**
 * HTML's "prepare the script element" once a script is connected. No JavaScript engine runs
 * script text, so an external script of any script type fails to load as in a browser that
 * blocks it: a task fires a non-bubbling `error` at it, never `load`. Inline script text throws.
 */
void prepare_script(Engine& engine, UiElementHandle element) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "script" || record.svg_namespace || record.script_started)
        return;
    const bool external = record.attributes.contains("src");
    if ((!external && ui_text_content(engine, element).empty()) ||
        !ui_is_connected(engine, element))
        return;
    const auto type = record.attributes.find("type");
    const auto language = record.attributes.find("language");
    // An empty type, an empty language or neither names JavaScript.
    std::string block = "text/javascript";
    if (type != record.attributes.end() && !type->second.empty())
        block = std::string(trim_css_token(type->second));
    else if (type == record.attributes.end() && language != record.attributes.end() &&
             !language->second.empty())
        block = "text/" + language->second;
    const bool classic = javascript_mime_type(block);
    if (!classic && !ascii_iequals(block, "module") && !ascii_iequals(block, "importmap"))
        return; // A data block.
    record.script_started = true;
    if (!external)
        throw js::make_dom_exception(
            "Inline script text does not run natively: there is no JavaScript engine.",
            "NotSupportedError");
#if BBLITE_WORKERS
    pal::EventLoop::current().post([&engine, element = ui_element_ref(engine, element)] {
        fire_element_event(engine, element, "error");
    });
#else
    throw std::logic_error("External scripts load in an application realm.");
#endif
}

void prepare_subtree_scripts(Engine& engine, UiElementHandle node) {
    prepare_script(engine, node);
    // Preparing a script runs no code, so the children cannot change underneath.
    for (const auto& child : ui_element(engine, node).children)
        prepare_subtree_scripts(engine, child);
}

/** Prepares the scripts of a subtree that just became connected, in tree order. */
void prepare_connected_scripts(Engine& engine, UiElementHandle node) {
    if (engine.ui_has_scripts && ui_is_connected(engine, node))
        prepare_subtree_scripts(engine, node);
}

namespace {
UiElementRecord& script_record(Engine& engine, UiElementHandle element) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "script" || record.svg_namespace)
        throw std::runtime_error("Script state requires a script element.");
    return record;
}
} // namespace

bool ui_script_async(Engine& engine, UiElementHandle element) {
    const UiElementRecord& record = script_record(engine, element);
    return record.script_force_async || record.attributes.contains("async");
}

void ui_set_script_async(Engine& engine, UiElementHandle element, bool async) {
    script_record(engine, element).script_force_async = false;
    ui_set_boolean_attribute(engine, element, "async", async);
}

std::string ui_get_url_attribute(Engine& engine, UiElementHandle element, std::string_view name,
                                 std::string_view base) {
    const UiElementRecord& record = ui_element(engine, element);
    const auto found = record.attributes.find(std::string(name));
    if (found == record.attributes.end())
        return {};
    try {
        return js::Url(found->second, base).href();
    } catch (const js::NamedError&) {
        return found->second;
    }
}

std::string ui_element_type(Engine& engine, UiElementHandle element) {
    const auto& tag = ui_element(engine, element).tag;
    if (tag == "button")
        return ui_get_enumerated_attribute(engine, element, "type", {"submit", "reset", "button"},
                                           "submit");
    if (tag == "input")
        return ui_get_enumerated_attribute(
            engine, element, "type",
            {"text",     "hidden", "search", "tel",      "url",   "email",
             "password", "date",   "month",  "week",     "time",  "datetime-local",
             "number",   "range",  "color",  "checkbox", "radio", "file",
             "submit",   "image",  "reset",  "button"},
            "text");
    return ui_get_attribute(engine, element, "type");
}

std::string ui_get_enumerated_attribute(Engine& engine, UiElementHandle element,
                                        std::string_view name,
                                        std::initializer_list<std::string_view> keywords,
                                        std::string_view missing,
                                        std::optional<std::string_view> empty) {
    const UiElementRecord& record = ui_element(engine, element);
    const auto found = record.attributes.find(std::string(name));
    if (found != record.attributes.end() && empty && found->second.empty())
        return std::string(*empty);
    if (found != record.attributes.end())
        for (const std::string_view keyword : keywords)
            if (ascii_iequals(found->second, keyword))
                return std::string(keyword);
    return std::string(missing);
}

namespace {
/** A true/false enumerated attribute's state: nothing for the missing or invalid default. */
std::optional<bool> true_false_state(const UiElementRecord& record, const std::string& name,
                                     bool empty_is_true) {
    const auto found = record.attributes.find(name);
    if (found == record.attributes.end())
        return std::nullopt;
    if (ascii_iequals(found->second, "true") || (empty_is_true && found->second.empty()))
        return true;
    if (ascii_iequals(found->second, "false"))
        return false;
    return std::nullopt;
}
} // namespace

bool ui_get_draggable(Engine& engine, UiElementHandle element) {
    const UiElementRecord& record = ui_element(engine, element);
    if (const auto state = true_false_state(record, "draggable", false))
        return *state;
    // The auto state: images and links with an href drag by default.
    return !record.svg_namespace &&
           (record.tag == "img" || (record.tag == "a" && record.attributes.contains("href")));
}

bool ui_get_spellcheck(Engine& engine, UiElementHandle element) {
    // Every element inherits by default; the document default is to check (as Chromium).
    for (UiElementHandle node = element; node.value != invalid_handle;
         node = ui_tree_parent(ui_element(engine, node)))
        if (const auto state = true_false_state(ui_element(engine, node), "spellcheck", true))
            return *state;
    return true;
}

double ui_get_max_length(Engine& engine, UiElementHandle element) {
    return html_non_negative_attribute(ui_element(engine, element), "maxlength").value_or(-1);
}

void ui_set_max_length(Engine& engine, UiElementHandle element, double value) {
    const std::int32_t length = js::to_int32(value);
    if (length < 0)
        throw js::make_dom_exception(
            "The value provided (" + std::to_string(length) + ") is negative.", "IndexSizeError");
    ui_set_attribute(engine, element, "maxlength", std::to_string(length));
}

std::string ui_tag_name(Engine& engine, UiElementHandle element) {
    return ui_element(engine, element).tag;
}

std::string ui_upper_tag_name(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    std::string name = record.tag;
    if (!record.svg_namespace && name != "#text")
        for (char& character : name)
            if (character >= 'a' && character <= 'z')
                character = static_cast<char>(character - 'a' + 'A');
    return name;
}

void ui_set_declared_attribute(Engine& engine, UiElementHandle element,
                               std::initializer_list<std::string_view> tags,
                               std::string_view property, std::string name, std::string value) {
    const std::string& tag = ui_element(engine, element).tag;
    if (std::find(tags.begin(), tags.end(), tag) == tags.end())
        throw js::make_dom_exception("'" + std::string(property) + "' on a <" + tag +
                                         "> element is an expando property, which is not "
                                         "represented natively.",
                                     "NotSupportedError");
    ui_set_attribute(engine, element, std::move(name), std::move(value));
}

namespace {
#if BBLITE_WORKERS
void drop_image_request(UiElementRecord& record) {
    if (record.image_request)
        record.image_request->invalidated = true;
    record.image_request.reset();
}
#endif

/** Writing `src` on an image or a video loads it, the value it already had included. */
void load_written_source(Engine& engine, UiElementHandle element, std::string_view attribute) {
#if BBLITE_WORKERS
    UiElementRecord& record = ui_element(engine, element);
    if (attribute != "src" || record.svg_namespace)
        return;
    if (record.tag == "img") {
        drop_image_request(record);
        static_cast<void>(image_request(engine, element, true));
    } else if (record.tag == "video")
        ui_video_load(engine, element);
#else
    static_cast<void>(engine);
    static_cast<void>(element);
    static_cast<void>(attribute);
#endif
}
} // namespace

void ui_set_attribute(Engine& engine, UiElementHandle element, std::string name,
                      std::string value) {
    if (name.empty()) {
        throw std::runtime_error("Native UI attribute name cannot be empty.");
    }
    UiElementRecord& record = ui_element(engine, element);
    if (!record.svg_namespace)
        name = js::string_lower(std::move(name));
    else
        pal::ui_validate_svg_attribute(record, name, value);
    if (name == "hidden" && ascii_iequals(value, "until-found")) {
        throw std::runtime_error("Native UI hidden='until-found' requires find-in-page support.");
    }
    if (name == "tabindex")
        require_tree_tab_order(html_integer(value));
    const auto existing = record.attributes.find(name);
#if BBLITE_HAS_BROWSER_FILE
    if (name == "type" && record.file_input && !ascii_iequals(value, "file"))
        throw std::runtime_error("Changing the type of a native file input is not represented.");
#endif
    const bool replaces_style = name == "style" && !record.style_properties.empty();
    if (existing != record.attributes.end() && existing->second == value && !replaces_style) {
        if (engine.ui_attribute_changed)
            engine.ui_attribute_changed(element, name);
        load_written_source(engine, element, name);
        return;
    }
    if (record.tag == "canvas" && name.starts_with("data-") && pal::runtime_trace_enabled()) {
        std::string key;
        for (std::size_t index = 5; index < name.size(); ++index) {
            if (name[index] == '-' && index + 1 < name.size() && name[index + 1] >= 'a' &&
                name[index + 1] <= 'z') {
                key += static_cast<char>(name[++index] - 'a' + 'A');
            } else
                key += name[index];
        }
        std::fprintf(stderr, "[bblite trace] dataset %s=%s\n", key.c_str(), value.c_str());
    }
    if (name == "style") {
        record.style_properties.clear();
        record.style_property_order.clear();
    }
    const bool opens_details =
        record.tag == "details" && name == "open" && existing == record.attributes.end();
    const bool script = record.tag == "script" && !record.svg_namespace;
    // Adding async ends a script's force async; adding src to a connected one prepares it.
    if (script && name == "async")
        record.script_force_async = false;
    const bool prepares_script = script && name == "src" && existing == record.attributes.end();
    const auto updated = record.attributes.insert_or_assign(std::move(name), std::move(value));
    const std::string attr_name = updated.first->first;
    note_attribute_order(record, attr_name);
    if (engine.ui_attribute_changed)
        engine.ui_attribute_changed(element, attr_name);
    if (opens_details)
        queue_details_toggle(engine, element);
    load_written_source(engine, element, attr_name);
    mark_ui_records_changed(engine, {element});
    if (record.tag == "input" &&
        (attr_name == "type" || attr_name == "name" || attr_name == "checked")) {
        engine.ui_has_radios =
            engine.ui_has_radios ||
            (attr_name == "type" && ascii_iequals(updated.first->second, "radio"));
        settle_radio(engine, element);
    }
    if (prepares_script)
        prepare_script(engine, element);
}

js::Array<std::string> ui_attribute_names(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    js::Array<std::string> names;
    for (const std::string& name : record.attribute_order)
        names.push_back(name);
    return names;
}

bool ui_has_attribute(Engine& engine, UiElementHandle element, std::string_view name) {
    const auto& record = ui_element(engine, element);
    return record.attributes.contains(record.svg_namespace ? std::string(name)
                                                           : js::string_lower(std::string(name)));
}

void ui_remove_attribute(Engine& engine, UiElementHandle element, std::string_view name) {
    auto& record = ui_element(engine, element);
    const std::string normalized =
        record.svg_namespace ? std::string(name) : js::string_lower(std::string(name));
#if BBLITE_HAS_BROWSER_FILE
    if (normalized == "type" && record.file_input)
        throw std::runtime_error("Removing the type of a native file input is not represented.");
#endif
    bool changed = record.attributes.erase(normalized) != 0;
    // A CSSOM-only `style` attribute leaves the list with the others.
    std::erase(record.attribute_order, normalized);
    if (changed && engine.ui_attribute_changed)
        engine.ui_attribute_changed(element, normalized);
    if (changed && normalized == "open" && record.tag == "details")
        queue_details_toggle(engine, element);
#if BBLITE_WORKERS
    if (changed && normalized == "src")
        drop_image_request(record);
#endif
    if (normalized == "style") {
        changed = changed || !record.style_properties.empty();
        record.style_properties.clear();
        record.style_property_order.clear();
    }
#if BBLITE_HAS_BROWSER_FILE
    if (normalized == "href" && record.download_url.slot != invalid_handle) {
        record.download_url = {};
        changed = true;
    }
    if (normalized == "download" && !record.download_name.empty()) {
        record.download_name.clear();
        changed = true;
    }
    if (normalized == "accept" && !record.file_accept.empty()) {
        record.file_accept.clear();
        changed = true;
    }
#endif
    if (changed)
        mark_ui_record_changed(engine, element);
}

void ui_set_boolean_attribute(Engine& engine, UiElementHandle element, std::string name,
                              bool present) {
    if (present) {
        ui_set_attribute(engine, element, std::move(name), "");
    } else
        ui_remove_attribute(engine, element, name);
}

namespace {
/** Stores a CSSOM declaration, its priority mark included. */
void store_style_property(Engine& engine, UiElementHandle element, std::string name,
                          std::string value) {
    if (name.empty()) {
        throw std::runtime_error("Native UI style property name cannot be empty.");
    }
    UiElementRecord& record = ui_element(engine, element);
    const auto existing = record.style_properties.find(name);
    const bool unchanged = existing != record.style_properties.end() && existing->second == value;
    if (unchanged && !record.style_property_order.empty() &&
        record.style_property_order.back() == name) {
        return;
    }
    // CSSOM ignores an assignment the property's grammar rejects; a stored
    // value already passed.
    if (!unchanged && name == "box-shadow" && !value.empty() &&
        !css_box_shadow_valid(css_declared_value(value)))
        return;
    std::erase(record.style_property_order, name);
    record.style_property_order.push_back(name);
    record.style_properties.insert_or_assign(std::move(name), std::move(value));
    // A CSSOM write creates the element's `style` attribute.
    note_attribute_order(record, "style");
    mark_ui_records_changed(engine, {element});
}
} // namespace

void ui_set_style_property(Engine& engine, UiElementHandle element, std::string name,
                           std::string value) {
    // A priority is not part of a value: CSSOM ignores a value that carries one.
    if (split_css_important(value).second)
        return;
    store_style_property(engine, element, std::move(name), std::move(value));
}

void ui_set_important_style_property(Engine& engine, UiElementHandle element, std::string name,
                                     std::string value) {
    if (!value.empty())
        value += " !important";
    store_style_property(engine, element, std::move(name), std::move(value));
}

std::string ui_background_longhand(std::string_view shorthand, std::string_view initial) {
    std::string value(shorthand);
    using Keyword = Rml::PropertySpecification::CssWideKeyword;
    if (Rml::PropertySpecification::ParseCssWideKeyword(value) == Keyword::None)
        value = initial;
    return value;
}

void ui_set_background(Engine& engine, UiElementHandle element, std::string value) {
    // `none` is the image layer alone, which the shorthand's reset already wrote: the colour
    // takes its initial value.
    if (js::string_lower(std::string(trim_css_token(value))) == "none") {
        ui_set_style_property(engine, element, "background-color", "transparent");
        return;
    }
    // Gradient layers are the image the background cascade paints (pal_ui_background.hpp).
    if (pal::ui_background_gradient_layers(value)) {
        ui_set_style_property(engine, element, "background-color", "transparent");
        ui_set_style_property(engine, element, "bbl-background-image", std::move(value));
        return;
    }
    // Single-layer `url(...)` background shorthand (with optional position/size/repeat/color).
    if (auto layer = pal::ui_background_url_layer(value)) {
        ui_set_style_property(engine, element, "background-color", std::move(layer->color));
        ui_set_style_property(engine, element, "bbl-background-image", "\"" + layer->image + "\"");
        ui_set_style_property(engine, element, "bbl-background-position",
                              std::move(layer->position));
        ui_set_style_property(engine, element, "bbl-background-size", std::move(layer->size));
        ui_set_style_property(engine, element, "bbl-background-repeat", std::move(layer->repeat));
        return;
    }
    if (js::string_lower(value).find("gradient(") != std::string::npos)
        throw std::runtime_error("Native UI background writes represent a colour or plain "
                                 "gradient layers, not: " +
                                 value);
    ui_set_style_property(engine, element, "background-color", std::move(value));
}

std::string ui_get_style_property(Engine& engine, UiElementHandle element, std::string_view name) {
    const UiElementRecord& record = ui_element(engine, element);
    const auto dynamic = record.style_properties.find(std::string(name));
    if (dynamic != record.style_properties.end())
        return css_declared_value(dynamic->second);
    const auto attribute = record.attributes.find("style");
    if (attribute == record.attributes.end())
        return {};
    return css_declared_value(pal::last_css_declaration(attribute->second, name));
}

std::string ui_remove_style_property(Engine& engine, UiElementHandle element,
                                     std::string_view name) {
    std::string previous = ui_get_style_property(engine, element, name);
    ui_set_style_property(engine, element, std::string(name), "");
    return previous;
}

namespace {
/**
 * DOMTokenList on the class attribute: `force` selects presence, else the class flips; returns
 * presence. `always` runs its update steps even when the token set
 * keeps its tokens (add and remove do, toggle does not), which set the attribute to the set's
 * serialization, a class attribute mutation, unless there is neither an attribute nor a token.
 */
bool toggle_ui_class(Engine& engine, UiElementHandle element, std::string name,
                     std::optional<bool> force, bool always = false) {
    // DOMTokenList: an empty token is a SyntaxError, one holding ASCII whitespace an
    // InvalidCharacterError.
    if (name.empty())
        throw js::make_dom_exception("The token provided must not be empty.", "SyntaxError");
    if (name.find_first_of(" \t\n\f\r") != std::string::npos)
        throw js::make_dom_exception("The token provided ('" + name +
                                         "') contains HTML space characters, which are not valid "
                                         "in tokens.",
                                     "InvalidCharacterError");
    UiElementRecord& record = ui_element(engine, element);
    const auto attribute = record.attributes.find("class");
    const std::string current =
        attribute == record.attributes.end() ? std::string{} : attribute->second;
    std::vector<std::string> classes;
    std::istringstream input(current);
    bool present = false;
    for (std::string token; input >> token;) {
        present = present || token == name;
        // The token set is an ordered set.
        if (std::find(classes.begin(), classes.end(), token) == classes.end())
            classes.push_back(std::move(token));
    }
    const bool enabled = force.value_or(!present);
    if (present == enabled &&
        (!always || (attribute == record.attributes.end() && classes.empty())))
        return enabled;
    if (enabled) {
        if (!present)
            classes.push_back(std::move(name));
    } else {
        classes.erase(std::remove(classes.begin(), classes.end(), name), classes.end());
    }
    std::string joined;
    for (const std::string& token : classes) {
        if (!joined.empty())
            joined += ' ';
        joined += token;
    }
    if (joined != current) {
        record.attributes.insert_or_assign("class", std::move(joined));
        note_attribute_order(record, "class");
        mark_ui_records_changed(engine, {element});
    }
    if (engine.ui_attribute_changed)
        engine.ui_attribute_changed(element, "class");
    return enabled;
}
} // namespace

void ui_set_class(Engine& engine, UiElementHandle element, std::string name, bool present) {
    static_cast<void>(toggle_ui_class(engine, element, std::move(name), present, true));
}

void ui_toggle_class(Engine& engine, UiElementHandle element, std::string name, bool enabled) {
    static_cast<void>(toggle_ui_class(engine, element, std::move(name), enabled));
}

bool ui_toggle_class(Engine& engine, UiElementHandle element, std::string name) {
    return toggle_ui_class(engine, element, std::move(name), std::nullopt);
}

bool ui_has_class(Engine& engine, UiElementHandle element, std::string_view name) {
    return ui_record_has_class(ui_element(engine, element), name);
}

void ui_add_class_style(Engine& engine, UiElementHandle stylesheet, std::string class_name,
                        std::string style) {
    if (class_name.empty()) {
        throw std::runtime_error("Native UI class style name cannot be empty.");
    }
    ui_add_style_rule(engine, stylesheet,
                      {.selector = UiStyleSelectorKind::Class,
                       .primary = std::move(class_name),
                       .style = std::move(style)});
}

void ui_clear_style_rules(Engine& engine, UiElementHandle stylesheet) {
    UiElementRecord& owner = ui_element(engine, stylesheet);
    if (owner.tag != "style") {
        throw std::runtime_error("Native UI stylesheet rules require a <style> element.");
    }
    if (owner.style_rules.empty() && owner.style_keyframes.empty())
        return;
    owner.style_rules.clear();
    owner.style_keyframes.clear();
    mark_ui_records_changed(engine, {stylesheet}, true);
}

void ui_set_style_keyframes(Engine& engine, UiElementHandle stylesheet, std::string keyframes) {
    UiElementRecord& owner = ui_element(engine, stylesheet);
    if (owner.tag != "style") {
        throw std::runtime_error("Native UI keyframes require a <style> element.");
    }
    if (owner.style_keyframes == keyframes)
        return;
    owner.style_keyframes = std::move(keyframes);
    mark_ui_records_changed(engine, {stylesheet}, true);
}

void ui_add_id_style(Engine& engine, UiElementHandle stylesheet, std::string id,
                     std::string style) {
    if (id.empty()) {
        throw std::runtime_error("Native UI id style name cannot be empty.");
    }
    ui_add_style_rule(
        engine, stylesheet,
        {.selector = UiStyleSelectorKind::Id, .primary = std::move(id), .style = std::move(style)});
}

void ui_add_style_rule(Engine& engine, UiElementHandle stylesheet, UiStyleRule rule) {
    UiElementRecord& owner = ui_element(engine, stylesheet);
    if (owner.tag != "style") {
        throw std::runtime_error("A native UI stylesheet rule must belong to a <style> element.");
    }
    if (rule.primary.empty() || (rule.style.empty() && !rule.content)) {
        throw std::runtime_error(
            "A native UI stylesheet rule must have a target and declarations.");
    }
    owner.style_rules.push_back(std::move(rule));
    mark_ui_records_changed(engine, {stylesheet}, true);
}

js::Array<UiElementRef> ui_query_class(Engine& engine, UiElementHandle root,
                                       std::string_view class_name) {
    if (class_name.empty()) {
        throw std::runtime_error("Native UI class query cannot be empty.");
    }
    static_cast<void>(ui_element(engine, root));
    js::Array<UiElementRef> result;
    const auto visit = [&](const auto& self, UiElementHandle parent) -> void {
        for (const auto& child : ui_element(engine, parent).children) {
            if (ui_record_has_class(ui_element(engine, child), class_name)) {
                result.push_back(child);
            }
            self(self, child);
        }
    };
    visit(visit, root);
    return result;
}

namespace {
/** Pre-insertion validity, checked before any node moves. */
void require_insertable(Engine& engine, UiElementHandle parent, UiElementHandle node) {
    const UiElementRecord& record = ui_element(engine, node);
    if (record.markup_owner.value != invalid_handle)
        throw std::runtime_error(
            "Reparenting queried innerHTML nodes requires an authored markup tree.");
    if (ui_contains(engine, node, parent))
        throw js::make_dom_exception("The new child element contains the parent.",
                                     "HierarchyRequestError");
    if (engine.ui_document_roots.active() &&
        (node == engine.ui_document_roots.html || node == engine.ui_document_roots.head ||
         node == engine.ui_document_roots.body))
        throw std::runtime_error("Reparenting document roots is not supported.");
    if (record.tag != "option" && ui_element(engine, parent).tag == "select")
        throw std::runtime_error("Native select supports direct option children.");
}
bool ui_subtree_has_style(const Engine& engine, UiElementHandle handle) {
    if (handle.value >= engine.ui_elements.size())
        return false;
    const UiElementRecord& record = handle_at(engine.ui_elements, handle);
    if (record.tag == "style")
        return true;
    for (const UiElementHandle child : record.children) {
        if (ui_subtree_has_style(engine, child))
            return true;
    }
    return false;
}
} // namespace

UiElementRef ui_append_child(Engine& engine, UiElementHandle parent, UiElementHandle child) {
    if (ui_element(engine, parent).markup_owner.value != invalid_handle)
        throw std::runtime_error(
            "Reparenting queried innerHTML nodes requires an authored markup tree.");
    require_insertable(engine, parent, child);
    // Its place in the tree may be the only one to keep it.
    UiElementRef kept = ui_element_ref(engine, child);
    UiElementRecord& parent_record = ui_element(engine, parent);
    UiElementRecord& child_record = ui_element(engine, child);
    bool style_changed = parent_record.tag == "style" || ui_subtree_has_style(engine, child);
    const UiElementRef previous_parent = child_record.parent;
    if (previous_parent.value != invalid_handle) {
        if (ui_element(engine, previous_parent).tag == "style")
            style_changed = true;
        std::erase(ui_element(engine, previous_parent).children, child);
        normalize_select_selection(engine, previous_parent);
    }
    if (child_record.attached_to_root)
        std::erase(engine.ui_root_children, child);
    child_record.attached_to_root = false;
    child_record.parent = ui_element_ref(engine, parent);
    parent_record.children.push_back(kept);
    normalize_select_selection(
        engine, parent,
        child_record.tag == "option" && ui_get_selected(engine, child) ? child : UiElementHandle{});
    mark_ui_records_changed(engine, {parent, child, previous_parent}, style_changed);
    settle_inserted_radios(engine, child);
    prepare_connected_scripts(engine, child);
    // A node inserted into a connected script is its children changing.
    prepare_script(engine, parent);
    return kept;
}

UiElementRef ui_insert_child(Engine& engine, UiElementHandle parent, UiElementHandle child,
                             UiElementHandle reference) {
    if (reference.value != invalid_handle && ui_element(engine, reference).parent != parent)
        throw std::runtime_error("The node before which to insert is not a child of this node.");
    if (reference == child)
        return ui_element_ref(engine, child);
    auto kept = ui_append_child(engine, parent, child);
    if (reference.value == invalid_handle)
        return kept;
    auto& children = ui_element(engine, parent).children;
    const auto at = std::find(children.begin(), children.end(), reference);
    std::rotate(at, std::prev(children.end()), children.end());
    return kept;
}

void ui_insert_text(Engine& engine, UiElementHandle parent, std::string text,
                    UiElementHandle reference) {
    static_cast<void>(
        ui_insert_child(engine, parent, ui_create_text_node(engine, std::move(text)), reference));
}

UiElementRef ui_first_child_node(Engine& engine, UiElementHandle parent,
                                 std::initializer_list<UiElementHandle> inserted) {
    {
        const UiElementRecord& record = ui_element(engine, parent);
        if (!record.inner_rml.empty() || record.markup_owner.value != invalid_handle)
            throw std::runtime_error(
                "Inserting into innerHTML content needs an authored markup tree.");
        if (record.text.empty()) {
            // The nodes being inserted leave their places first.
            const auto found = std::find_if(
                record.children.begin(), record.children.end(), [&](UiElementHandle child) {
                    return std::find(inserted.begin(), inserted.end(), child) == inserted.end();
                });
            return found == record.children.end() ? UiElementRef{} : *found;
        }
    }
    // Leaf text renders before any children: it becomes the first text node.
    auto text = std::exchange(ui_element(engine, parent).text, {});
    mark_ui_record_changed(engine, parent);
    const auto first = ui_element(engine, parent).children.empty()
                           ? UiElementHandle{}
                           : ui_element(engine, parent).children.front();
    const auto node = ui_create_text_node(engine, std::move(text));
    return ui_insert_child(engine, parent, node, first);
}

UiElementRef ui_append_to_root(Engine& engine, UiElementHandle child) {
    if (engine.ui_document_roots.active())
        return ui_append_child(engine, engine.ui_document_roots.body, child);
    UiElementRef kept = ui_element_ref(engine, child);
    UiElementRecord& record = ui_element(engine, child);
    const bool subtree_has_style = ui_subtree_has_style(engine, child);
    if (record.parent.value != invalid_handle) {
        const auto previous_parent = record.parent;
        const bool prev_is_style = ui_element(engine, previous_parent).tag == "style";
        std::erase(ui_element(engine, previous_parent).children, child);
        normalize_select_selection(engine, previous_parent);
        record.parent = {};
        if (prev_is_style || subtree_has_style)
            ++engine.ui_style_revision;
    }
    if (record.attached_to_root) {
        const auto existing = std::find_if(
            engine.ui_root_children.begin(), engine.ui_root_children.end(),
            [child](UiElementHandle candidate) { return candidate.value == child.value; });
        if (existing != engine.ui_root_children.end() &&
            std::next(existing) == engine.ui_root_children.end()) {
            return kept;
        }
        if (existing != engine.ui_root_children.end()) {
            engine.ui_root_children.erase(existing);
        }
        engine.ui_root_children.push_back(kept);
        if (subtree_has_style && record.tag != "style")
            ++engine.ui_style_revision;
        mark_ui_changed(engine, record);
        return kept;
    }
    record.attached_to_root = true;
    engine.ui_root_children.push_back(kept);
    if (subtree_has_style && record.tag != "style")
        ++engine.ui_style_revision;
    mark_ui_changed(engine, record);
    settle_inserted_radios(engine, child);
    prepare_connected_scripts(engine, child);
    return kept;
}

void ui_replace_children(Engine& engine, UiElementHandle parent) {
    if (parent == engine.ui_document_roots.html)
        throw std::runtime_error("Replacing the document root children is not supported.");
    UiElementRecord& record = ui_element(engine, parent);
    const bool replaces_markup = ui_prepare_content_replacement(engine, record);
    bool style_changed = false;
    for (const UiElementHandle child : record.children) {
        if (!style_changed && ui_subtree_has_style(engine, child))
            style_changed = true;
        ui_element(engine, child).parent = {};
        mark_ui_records_changed(engine, {child});
    }
    if (!replaces_markup && record.children.empty() && record.text.empty() &&
        record.inner_rml.empty()) {
        return;
    }
    record.children.clear();
    record.text.clear();
    record.inner_rml.clear();
    mark_ui_record_changed(engine, parent, style_changed);
}

UiElementRef ui_remove_child(Engine& engine, UiElementHandle parent, UiElementHandle child) {
    const auto current = ui_tree_element(engine, child, UiTreeRead::Parent);
    if (!current || *current != parent)
        std::rethrow_exception(js::dom_exception_error(
            "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of "
            "this node.",
            "NotFoundError"));
    auto kept = ui_element_ref(engine, child);
    ui_remove(engine, child);
    return kept;
}

void ui_remove(Engine& engine, UiElementHandle element) {
    if (engine.ui_document_roots.active() &&
        (element == engine.ui_document_roots.html || element == engine.ui_document_roots.head ||
         element == engine.ui_document_roots.body))
        throw std::runtime_error("Removing document roots is not supported.");
    UiElementRecord& record = ui_element(engine, element);
    if (record.markup_owner.value != invalid_handle)
        throw std::runtime_error(
            "Removing queried innerHTML nodes requires an authored markup tree.");
    const bool changed = record.parent.value != invalid_handle || record.attached_to_root;
    if (!changed)
        return;
    bool style_changed = ui_subtree_has_style(engine, element);
    const auto previous_parent = record.parent;
    if (previous_parent.value != invalid_handle) {
        UiElementRecord& parent = ui_element(engine, record.parent);
        if (parent.tag == "style")
            style_changed = true;
        parent.children.erase(std::remove_if(parent.children.begin(), parent.children.end(),
                                             [element](UiElementHandle child) {
                                                 return child.value == element.value;
                                             }),
                              parent.children.end());
        record.parent = {};
        normalize_select_selection(engine, previous_parent);
    }
    if (record.attached_to_root) {
        engine.ui_root_children.erase(std::remove_if(engine.ui_root_children.begin(),
                                                     engine.ui_root_children.end(),
                                                     [element](UiElementHandle child) {
                                                         return child.value == element.value;
                                                     }),
                                      engine.ui_root_children.end());
        record.attached_to_root = false;
    }
    mark_ui_records_changed(engine, {element, previous_parent}, style_changed);
}

namespace {
/** The parent a sibling insertion uses: a document child belongs to the body, html to none. */
UiElementRef ui_sibling_parent(Engine& engine, UiElementHandle node) {
    const UiElementRecord& record = ui_element(engine, node);
    if (record.markup_owner.value != invalid_handle)
        throw std::runtime_error(
            "Inserting beside queried innerHTML nodes requires an authored markup tree.");
    if (engine.ui_document_roots.active() && node == engine.ui_document_roots.html)
        throw js::make_dom_exception("The document element cannot have siblings.",
                                     "HierarchyRequestError");
    if (record.attached_to_root)
        return ui_document_root(engine, UiDocumentPart::Body);
    return record.parent;
}

/** Which `ChildNode` insertion beside a node: `before()`, `after()` or `replaceWith()`. */
enum class UiSiblingInsertion { before, after, replace };

/**
 * `before`, `after` and `replaceWith` over `node`'s parent: each of `nodes` must be insertable,
 * and they go before the DOM's viable sibling, the first sibling none of them is that follows
 * `node` (after, replaceWith) or that follows the last such sibling preceding it (before), the
 * parent's first such child where none precedes. `replaceWith` removes `node` unless it is one
 * of them.
 */
void ui_insert_beside(Engine& engine, UiElementHandle node,
                      std::initializer_list<UiElementHandle> nodes, UiSiblingInsertion insertion) {
    const auto parent = ui_sibling_parent(engine, node);
    if (parent.value == invalid_handle)
        return;
    for (const auto inserted : nodes)
        require_insertable(engine, parent, inserted);
    const auto listed = [&](UiElementHandle candidate) {
        return std::find(nodes.begin(), nodes.end(), candidate) != nodes.end();
    };
    const auto& siblings = ui_element(engine, parent).children;
    const auto at = std::find(siblings.begin(), siblings.end(), node);
    auto from = siblings.begin();
    if (insertion != UiSiblingInsertion::before) {
        from = std::next(at);
    } else {
        for (auto cursor = siblings.begin(); cursor != at; ++cursor)
            if (!listed(*cursor))
                from = std::next(cursor);
    }
    const auto viable = std::find_if_not(from, siblings.end(), listed);
    const UiElementHandle reference = viable == siblings.end() ? UiElementRef{} : *viable;
    if (insertion == UiSiblingInsertion::replace && !listed(node))
        ui_remove(engine, node);
    for (const auto inserted : nodes)
        static_cast<void>(ui_insert_child(engine, parent, inserted, reference));
}

} // namespace

void ui_replace_with(Engine& engine, UiElementHandle node,
                     std::initializer_list<UiElementHandle> nodes) {
    ui_insert_beside(engine, node, nodes, UiSiblingInsertion::replace);
}

void ui_insert_siblings(Engine& engine, UiElementHandle node,
                        std::initializer_list<UiElementHandle> nodes, bool after) {
    ui_insert_beside(engine, node, nodes,
                     after ? UiSiblingInsertion::after : UiSiblingInsertion::before);
}

js::Nullable<UiElementRef> ui_insert_adjacent_element(Engine& engine, UiElementHandle target,
                                                      std::string_view where,
                                                      UiElementHandle element) {
    if (ascii_iequals(where, "beforebegin") || ascii_iequals(where, "afterend")) {
        const auto parent = ui_sibling_parent(engine, target);
        if (parent.value == invalid_handle)
            return std::nullopt;
        require_insertable(engine, parent, element);
        UiElementHandle reference = target;
        if (ascii_iequals(where, "afterend")) {
            const auto& siblings = ui_element(engine, parent).children;
            const auto after = std::next(std::find(siblings.begin(), siblings.end(), target));
            reference = after == siblings.end() ? UiElementHandle{} : UiElementHandle{*after};
        }
        return ui_insert_child(engine, parent, element, reference);
    }
    if (ascii_iequals(where, "afterbegin")) {
        require_insertable(engine, target, element);
        return ui_insert_child(engine, target, element,
                               ui_first_child_node(engine, target, {element}));
    }
    if (ascii_iequals(where, "beforeend")) {
        require_insertable(engine, target, element);
        return ui_append_child(engine, target, element);
    }
    throw js::make_dom_exception("The value provided ('" + std::string(where) +
                                     "') is not one of 'beforeBegin', 'afterBegin', "
                                     "'beforeEnd', or 'afterEnd'.",
                                 "SyntaxError");
}

UiScrollIntoView::Alignment UiScrollIntoView::alignment(std::string_view value) {
    if (value == "start")
        return Alignment::Start;
    if (value == "center")
        return Alignment::Center;
    if (value == "end")
        return Alignment::End;
    if (value == "nearest")
        return Alignment::Nearest;
    throw js::NamedError("TypeError", "The provided value '" + std::string(value) +
                                          "' is not a valid enum value of type "
                                          "ScrollLogicalPosition.");
}

void UiScrollIntoView::set_behavior(std::string_view behavior) {
    if (behavior != "auto" && behavior != "instant" && behavior != "smooth")
        throw js::NamedError("TypeError", "The provided value '" + std::string(behavior) +
                                              "' is not a valid enum value of type "
                                              "ScrollBehavior.");
    smooth = behavior == "smooth";
}

void UiScrollIntoView::set_container(std::string_view value) {
    if (value != "all" && value != "nearest")
        throw js::NamedError("TypeError", "Invalid scrollIntoView container.");
    nearest_container = value == "nearest";
}

void ui_scroll_into_view(Engine& engine, UiElementHandle element, UiScrollIntoView request) {
    request_ui_scroll(engine, element, request);
}

void ui_scroll_into_view(Engine& engine, UiElementHandle element, std::string_view block,
                         std::string_view inline_axis, std::string_view behavior) {
    UiScrollIntoView request;
    request.set_behavior(behavior);
    request.block = UiScrollIntoView::alignment(block);
    request.inline_axis = UiScrollIntoView::alignment(inline_axis);
    ui_scroll_into_view(engine, element, request);
}

void ui_scroll_into_view(Engine& engine, UiElementHandle element, bool align_to_top) {
    UiScrollIntoView request;
    request.block =
        align_to_top ? UiScrollIntoView::Alignment::Start : UiScrollIntoView::Alignment::End;
    ui_scroll_into_view(engine, element, request);
}

/** A details' first summary, which takes focus and opens it. */
static bool ui_opens_details(Engine& engine, UiElementHandle element) {
    const UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "summary" || record.parent.value == invalid_handle ||
        ui_element(engine, record.parent).tag != "details")
        return false;
    const auto& siblings = ui_element(engine, record.parent).children;
    return *std::find_if(siblings.begin(), siblings.end(), [&](UiElementHandle child) {
        return ui_element(engine, child).tag == "summary";
    }) == element;
}

double ui_tab_index(Engine& engine, UiElementHandle element) {
    const UiElementRecord& record = ui_element(engine, element);
    // The canvas keeps the SDL surface's focus order.
    if (record.tag == "canvas")
        return 0;
    if (const auto order = ui_tab_order(record))
        return *order;
    static constexpr std::string_view controls[] = {
        "a", "area", "button", "frame", "iframe", "input", "object", "select", "textarea"};
    if (!record.svg_namespace &&
        std::find(std::begin(controls), std::end(controls), record.tag) != std::end(controls))
        return 0;
    return ui_opens_details(engine, element) ? 0 : -1;
}

void ui_set_tab_index(Engine& engine, UiElementHandle element, double value) {
    const std::int32_t order = js::to_int32(value);
    const UiElementRecord& record = ui_element(engine, element);
    if (record.tag == "canvas") {
        if (order != 0)
            throw std::runtime_error(
                "A native canvas keeps tabIndex 0: keyboard focus targets the SDL surface.");
        return;
    }
    require_tree_tab_order(order);
    ui_set_attribute(engine, element, "tabindex", std::to_string(order));
}

/** A link: an anchor with a string href (a download anchor's object URL is no attribute). */
bool ui_is_link(const UiElementRecord& record) {
    return record.tag == "a" && record.attributes.contains("href");
}

/** The link's `target` names this browsing context, the native host's only one. */
bool ui_link_targets_this_context(const UiElementRecord& record) {
    const auto target = record.attributes.find("target");
    if (target == record.attributes.end())
        return true;
    const std::string name = js::string_lower(target->second);
    return name.empty() || name == "_self" || name == "_parent" || name == "_top";
}

/**
 * A link's default action: `location.assign(href)` through the program's link navigation. A link
 * opening another browsing context is inert: the native host has one.
 */
void activate_ui_link(const UiElementRecord& record, void (*navigate)(const std::string& url)) {
    if (!ui_link_targets_this_context(record))
        return;
    if (!navigate)
        throw std::logic_error(
            "A link was activated in a program compiled without link navigation.");
    // Navigation runs application code that may grow the element arena: pass a copy.
    const std::string href = record.attributes.at("href");
    navigate(href);
}

/** A link this browsing context activates: clicks reach it as they reach a listener. */
bool ui_activates_link(const UiElementRecord& record) {
    return ui_is_link(record) && ui_link_targets_this_context(record);
}

static bool ui_is_hidden_input(const UiElementRecord& record) {
    const auto type = record.attributes.find("type");
    return record.tag == "input" && type != record.attributes.end() &&
           ascii_iequals(type->second, "hidden");
}

static bool ui_is_labelable(const UiElementRecord& record) {
    return !record.svg_namespace && !ui_is_hidden_input(record) &&
           (record.tag == "input" || record.tag == "button" || record.tag == "select" ||
            record.tag == "textarea" || record.tag == "output" || record.tag == "progress" ||
            record.tag == "meter");
}

/** The first of HTML's labelable elements among `node`'s descendants, in tree order. */
static UiElementHandle ui_first_labelable(const Engine& engine, const UiElementRecord& node) {
    for (const UiElementHandle child : node.children) {
        const auto& record = handle_at(engine.ui_elements, child);
        if (ui_is_labelable(record))
            return child;
        if (const auto found = ui_first_labelable(engine, record); found.value != invalid_handle)
            return found;
    }
    return {};
}

/** A label naming a control (`for`) or holding one activates it: clicks reach it as they reach a listener. */
bool ui_activates_label(const Engine& engine, const UiElementRecord& record) {
    if (record.tag != "label" || record.svg_namespace)
        return false;
    if (record.attributes.contains("for"))
        return true;
    return ui_first_labelable(engine, record).value != invalid_handle;
}

namespace {
/** The element a label activates: the one it names (`for`), else its first labelable descendant. */
UiElementRef ui_labeled_control(Engine& engine, UiElementHandle label) {
    const auto& record = ui_element(engine, label);
    const auto name = record.attributes.find("for");
    if (name == record.attributes.end())
        return ui_element_ref(engine, ui_first_labelable(engine, record));
    const auto named = ui_find_element_by_id(engine, name->second);
    return named && ui_is_labelable(ui_element(engine, *named)) ? UiElementRef{*named}
                                                                : UiElementRef{};
}

/** What a click on an input does. No press clicks a disabled one; a click the program constructs
 * does, and Chromium then still checks a box but opens no picker. */
UiActivationKind ui_input_activation(Engine& engine, UiElementHandle element, bool left_button) {
    const std::string type = ui_element_type(engine, element);
    if (type == "checkbox" || type == "radio")
        return !left_button         ? UiActivationKind::Inert
               : type == "checkbox" ? UiActivationKind::Checkbox
                                    : UiActivationKind::Radio;
    return ui_activation_disabled(ui_element(engine, element)) ? UiActivationKind::Inert
           : type == "color"                                   ? UiActivationKind::Color
           : type == "file"                                    ? UiActivationKind::File
                                                               : UiActivationKind::Inert;
}
} // namespace

UiActivationTarget ui_activation_target(Engine& engine, const PlatformMouseEvent& click) {
    const auto& state = dom_event_state(click);
    const bool left_button = click.button == 0;
    // Interactive content that has no activation of its own: a label around it leaves it alone.
    bool interactive = false;
    const std::span path(state.path);
    for (const auto& target : state.bubbles ? path : path.first(1)) {
        if (target.kind != DomEventTargetKind::Element || !dom_target_current(engine, target))
            continue;
        const UiElementHandle element{target.element, target.generation};
        const auto& record = ui_element(engine, element);
        if (ui_is_link(record))
            return {left_button ? UiActivationKind::Link : UiActivationKind::Inert, element};
#if BBLITE_HAS_BROWSER_FILE
        if (!record.download_name.empty())
            return {left_button ? UiActivationKind::File : UiActivationKind::Inert, element};
#endif
        if (record.svg_namespace)
            continue;
        if (record.tag == "input")
            return {ui_input_activation(engine, element, left_button), element};
        if (record.tag == "button" || record.tag == "select" || record.tag == "textarea")
            return {UiActivationKind::Inert, element};
        if (record.tag == "label")
            return {interactive ? UiActivationKind::Inert : UiActivationKind::Label, element};
        if (ui_opens_details(engine, element))
            return {UiActivationKind::Summary, element};
        interactive = interactive || record.tag == "details" || record.tag == "iframe" ||
                      (record.tag == "video" && record.attributes.contains("controls"));
    }
    return {};
}

bool ui_ignores_activation_key(Engine& engine, const PlatformMouseEvent& click,
                               UiActivationKey key) {
    const auto [kind, element] = ui_activation_target(engine, click);
    if (key == UiActivationKey::Space)
        return kind == UiActivationKind::Link ||
               (kind == UiActivationKind::Radio && ui_get_checked(engine, element));
    return kind == UiActivationKind::Checkbox || kind == UiActivationKind::Radio;
}

UiActivation::UiActivation(Engine& engine, const PlatformMouseEvent& click) : engine_(engine) {
    const auto found = ui_activation_target(engine, click);
    kind_ = found.kind;
    if (kind_ == UiActivationKind::Inert)
        return;
    // A listener may take the element out of its last place.
    target_ = ui_element_ref(engine, found.element);
    const auto& state = dom_event_state(click);
    trusted_ = state.trusted;
    if (const auto& clicked = state.path.front(); clicked.kind == DomEventTargetKind::Element)
        origin_ = {clicked.element, clicked.generation};
    if (kind_ != UiActivationKind::Checkbox && kind_ != UiActivationKind::Radio)
        return;
    was_checked_ = ui_get_checked(engine, target_);
    if (kind_ == UiActivationKind::Radio)
        for (const auto& radio : ui_radio_group(engine, target_))
            if (ui_get_checked(engine, radio))
                previous_ = ui_element_ref(engine, radio);
    ui_set_checked(engine, target_, kind_ == UiActivationKind::Radio || !was_checked_);
}

void UiActivation::finish(bool canceled) {
    switch (kind_) {
    case UiActivationKind::Inert:
        return;
    case UiActivationKind::Checkbox:
    case UiActivationKind::Radio:
        if (canceled) {
            ui_set_checked(engine_, target_, was_checked_);
            if (previous_.value != invalid_handle)
                ui_set_checked(engine_, previous_, true);
        } else if ((kind_ == UiActivationKind::Checkbox || !was_checked_) &&
                   ui_is_connected(engine_, target_)) {
            for (const char* name : {"input", "change"})
                pal::UiEventListener::dispatch_form_event(engine_, target_, name);
        }
        return;
    default:
        break;
    }
    if (canceled)
        return;
    switch (kind_) {
    case UiActivationKind::Link:
        if (ui_is_link(ui_element(engine_, target_)))
            activate_ui_link(ui_element(engine_, target_), engine_.ui_link_navigation);
        return;
    case UiActivationKind::File:
#if BBLITE_HAS_BROWSER_FILE
        js::activate_file_element(engine_, target_);
#endif
        return;
    case UiActivationKind::Color:
        // Chromium shows a picker for the user alone: a script's click needs a recent gesture.
        if (engine_.dom_input && engine_.dom_input->user_active()) {
            engine_.ui_control_requests.color_picker.ask(target_);
        }
        return;
    case UiActivationKind::Summary: {
        const auto details = ui_element(engine_, target_).parent;
        if (ui_opens_details(engine_, target_))
            ui_set_boolean_attribute(engine_, details, "open",
                                     !ui_has_attribute(engine_, details, "open"));
        return;
    }
    case UiActivationKind::Label: {
        const auto control = ui_labeled_control(engine_, target_);
        // A click the control itself had is not the label's.
        if (control.value == invalid_handle ||
            ui_activation_disabled(ui_element(engine_, control)) ||
            ui_contains(engine_, control, origin_))
            return;
        ui_focus(engine_, control);
        ui_click(engine_, control, trusted_);
        return;
    }
    default:
        return;
    }
}

PlatformMouseEvent ui_click_event(std::vector<DomEventTarget> path, bool trusted) {
    PlatformMouseEvent pointer;
    pointer.pointer_id = -1;
    pointer.pointer_type.clear();
    auto event = dom_event(std::move(pointer), "click", std::move(path));
    event.dom->trusted = trusted;
    return event;
}

void ui_click(Engine& engine, UiElementHandle element, bool trusted) {
    if (!ui_activation_disabled(ui_element(engine, element)))
        dispatch_dom_click(engine, ui_click_event(dom_ui_path(engine, element), trusted));
}

void ui_set_link_navigation(Engine& engine, void (*navigate)(const std::string& url)) {
    engine.ui_link_navigation = navigate;
}

bool ui_is_focus_target(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (ui_tab_order(record) || ui_is_content_editable(engine, element))
        return true;
    if (record.tag == "a")
        return ui_is_link(record);
    // A video's controls take focus, though its tabIndex reads -1.
    return (record.tag == "video" && record.attributes.contains("controls")) ||
           ui_tab_index(engine, element) >= 0;
}

bool ui_focusable(Engine& engine, UiElementHandle element) {
    if (element.value >= engine.ui_elements.size())
        return false;
    const auto& target = handle_at(engine.ui_elements, element);
    if (target.attributes.contains("disabled"))
        return false;
    for (auto cursor = element; cursor.value < engine.ui_elements.size();) {
        const auto& record = handle_at(engine.ui_elements, cursor);
        if (record.attributes.contains("hidden") || record.attributes.contains("inert") ||
            ui_get_style_property(engine, cursor, "display") == "none")
            return false;
        if (record.attached_to_root)
            return true;
        cursor = record.markup_owner.value != invalid_handle ? record.markup_owner : record.parent;
    }
    return false;
}

/** An SVG root and its descendants, in tree order. */
std::vector<UiElementHandle> ui_svg_tree(const Engine& engine, UiElementHandle root) {
    std::vector<UiElementHandle> order;
    const auto visit = [&](const auto& self, UiElementHandle node) -> void {
        order.push_back(node);
        for (const auto& child : handle_at(engine.ui_elements, node).children)
            self(self, child);
    };
    visit(visit, root);
    return order;
}

/**
 * The sequential focus stops that a root's one RmlUi element stands for: the root and its
 * shapes whose tabindex is 0, focusable, in tree order. A shape has no RmlUi element.
 */
bool ui_svg_tab_stop(Engine& engine, UiElementHandle node) {
    const auto order = ui_tab_order(handle_at(engine.ui_elements, node));
    return order && *order >= 0 && ui_focusable(engine, node);
}

/** The root's stop after (`direction` 1) or before (-1) `from` in tree order, or none. */
std::optional<UiElementHandle> ui_svg_next_tab_stop(Engine& engine, UiElementHandle root,
                                                    std::optional<UiElementHandle> from,
                                                    int direction) {
    const auto tree = ui_svg_tree(engine, root);
    const auto count = static_cast<std::ptrdiff_t>(tree.size());
    // Without `from` the walk enters the root from the side it moves away from.
    auto index = from ? std::find(tree.begin(), tree.end(), *from) - tree.begin()
                      : (direction > 0 ? -1 : count);
    if (from && index == count)
        return std::nullopt;
    for (index += direction; index >= 0 && index < count; index += direction)
        if (ui_svg_tab_stop(engine, tree[static_cast<std::size_t>(index)]))
            return tree[static_cast<std::size_t>(index)];
    return std::nullopt;
}

UiElementRef ui_active_element(Engine& engine) {
    if (!ui_focusable(engine, engine.ui_focused_element)) {
        if (engine.ui_focused_element.value != invalid_handle)
            ++engine.ui_focus_revision;
        engine.ui_focused_element = {};
    }
    return ui_element_ref(engine, engine.ui_focused_element);
}

namespace {
void dispatch_ui_focus(Engine& engine, UiElementHandle element, std::string type,
                       UiElementHandle related, bool bubbles = false) {
    auto event =
        dom_event(PlatformMouseEvent{}, type, dom_ui_path(engine, element), bubbles, false,
                  related.value == invalid_handle ? std::nullopt
                                                  : std::optional{DomEventTarget::node(related)});
    event.dom->trusted = true;
    dispatch_dom_pointer(engine, event);
    dispatch_ui_listeners(ui_element(engine, element), type, event);
}
} // namespace

namespace {
void set_ui_focused_element(Engine& engine, UiElementHandle element) {
    engine.ui_focused_element = element;
    if (element.value != invalid_handle)
        engine.canvas_focused = false;
    ++engine.ui_focus_revision;
}
} // namespace

void ui_record_focus(Engine& engine, UiElementHandle element, bool visible) {
    set_ui_focus_visible(engine, visible);
    if (engine.ui_focused_element != element)
        set_ui_focused_element(engine, element);
}

bool ui_clear_focus(Engine& engine, UiElementHandle next) {
    const auto previous = ui_active_element(engine);
    set_ui_focused_element(engine, {});
    const auto revision = engine.ui_focus_revision;
    // Chromium: blur, then the bubbling focusout, on the element losing focus.
    if (previous.value != invalid_handle) {
        dispatch_ui_focus(engine, previous, "blur", next);
        if (revision == engine.ui_focus_revision)
            dispatch_ui_focus(engine, previous, "focusout", next, true);
    }
    return revision == engine.ui_focus_revision;
}

void ui_blur(Engine& engine, UiElementHandle element) {
    static_cast<void>(ui_element(engine, element));
    if (ui_active_element(engine) == element)
        static_cast<void>(ui_clear_focus(engine));
}

namespace {
bool ui_element_prefers_visible_focus(Engine& engine, UiElementHandle element) {
    const auto* record = handle_find(engine.ui_elements, element);
    if (!record)
        return false;
    if (record->tag == "textarea")
        return true;
    if (ui_is_content_editable(engine, element))
        return true;
    if (record->tag != "input")
        return false;
    const std::string type = ui_element_type(engine, element);
    return type != "button" && type != "checkbox" && type != "color" && type != "file" &&
           type != "hidden" && type != "image" && type != "radio" && type != "range" &&
           type != "reset" && type != "submit";
}
} // namespace

void ui_focus(Engine& engine, UiElementHandle element, std::optional<bool> visible) {
    if (!ui_focusable(engine, element) || !ui_is_focus_target(engine, element))
        return;
    // A Window must reject a hidden target before changing focus or dispatching events.
    // The next display update can be too late: the caller may already have revealed it.
    if (ui_resolves_layout_at_write(engine)) {
        const auto holder = ui_svg_root(engine, element).value_or(element);
        if (!measure_ui_style(engine, holder, "visibility").visible_in_tree)
            return;
    }
    const bool focus_visible = visible.has_value()
                                   ? *visible
                                   : (engine.ui_focus_modality_keyboard ||
                                      ui_element_prefers_visible_focus(engine, element));
    set_ui_focus_visible(engine, focus_visible);
    const auto previous = ui_active_element(engine);
    if (previous == element)
        return;
    if (!ui_clear_focus(engine, element))
        return;
    set_ui_focused_element(engine, element);
    const auto revision = engine.ui_focus_revision;
    dispatch_ui_focus(engine, element, "focus", previous);
    if (revision == engine.ui_focus_revision)
        dispatch_ui_focus(engine, element, "focusin", previous, true);
}

void ui_select_text(Engine& engine, UiElementHandle element) {
    const auto& record = ui_element(engine, element);
    if (record.tag != "textarea" && record.tag != "input")
        throw std::runtime_error("select() requires an input or textarea element.");
    // Input types without selectable text ignore it; RmlUi's do as well.
    if (record.file_input)
        return;
    engine.ui_control_requests.text_selection.ask(element);
}

#if BBLITE_HAS_BROWSER_FILE
void ui_set_download_url(Engine& engine, UiElementHandle element, ObjectUrlHandle url) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "a") {
        throw std::runtime_error("A native download URL may be assigned only to an <a> element.");
    }
    // Validate at assignment and again at click, where revocation is observable.
    static_cast<void>(js::object_url_record(engine, url));
    record.download_url = url;
    mark_ui_record_changed(engine, element);
}

void ui_set_download_name(Engine& engine, UiElementHandle element, std::string name) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "a") {
        throw std::runtime_error("A native download name may be assigned only to an <a> element.");
    }
    record.download_name = std::move(name);
    mark_ui_record_changed(engine, element);
}

void ui_set_file_input(Engine& engine, UiElementHandle element) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "input") {
        throw std::runtime_error("Native file input type may be assigned only to an <input>.");
    }
    record.file_input = true;
    record.attributes.insert_or_assign("type", "file");
    note_attribute_order(record, "type");
    // Listeners stay on the element: its change listeners become the picker's.
    if (const auto change = record.event_callbacks.find("change");
        change != record.event_callbacks.end()) {
        record.file_change_callbacks = std::move(change->second);
        record.event_callbacks.erase(change);
    }
    mark_ui_record_changed(engine, element);
}

void ui_set_file_accept(Engine& engine, UiElementHandle element, std::string accept) {
    UiElementRecord& record = ui_element(engine, element);
    if (record.tag != "input" || !record.file_input) {
        throw std::runtime_error("Native file accept requires an <input type=\"file\">.");
    }
    record.file_accept = std::move(accept);
    record.attributes.insert_or_assign("accept", record.file_accept);
    note_attribute_order(record, "accept");
    mark_ui_record_changed(engine, element);
}

#endif

namespace {
/** The list `event` listeners join; a file input's change belongs to its picker. */
std::shared_ptr<UiEventListeners>* ui_listener_slot(UiElementRecord& record,
                                                    const std::string& event, bool create) {
    if (event.empty())
        throw std::runtime_error("Native UI event listeners require an event name.");
    if (record.file_input) {
        if (event != "change")
            throw std::runtime_error("A native file input dispatches only change.");
        return &record.file_change_callbacks;
    }
    if (create)
        return &record.event_callbacks[event];
    const auto found = record.event_callbacks.find(event);
    return found == record.event_callbacks.end() ? nullptr : &found->second;
}

} // namespace

void ui_on_event(Engine& engine, UiElementHandle element, const std::string& event,
                 UiEventListeners::Callback callback) {
    if (!callback)
        throw std::runtime_error("Native UI event registration requires a callback.");
    auto& listeners = *ui_listener_slot(ui_element(engine, element), event, true);
    const bool listening = static_cast<bool>(listeners);
    if (!listening)
        listeners = js::make_gc_shared<UiEventListeners>();
    listeners->add(std::move(callback));
    if (!listening)
        mark_ui_records_changed(engine, {element});
}

void ui_set_event_handler(Engine& engine, UiElementHandle element, const std::string& event,
                          UiEventListeners::Callback callback) {
    UiElementRecord& record = ui_element(engine, element);
    auto* listeners = ui_listener_slot(record, event, static_cast<bool>(callback));
    if (!listeners || (!*listeners && !callback))
        return;
    const bool listening = static_cast<bool>(*listeners);
    if (!listening)
        *listeners = js::make_gc_shared<UiEventListeners>();
    (*listeners)->set_handler(std::move(callback));
    // An emptied list stops listening; a list a dispatch still walks empties once it returns.
    const bool emptied = (*listeners)->empty();
    if (emptied && record.file_input)
        listeners->reset();
    else if (emptied)
        record.event_callbacks.erase(event);
    // Only a first handler or the last removal changes the listened events.
    if (listening == emptied)
        mark_ui_records_changed(engine, {element});
}

} // namespace bbl
