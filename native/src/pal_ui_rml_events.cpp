#include <bblite/features/ui_inline_svg.hpp>
#include "pal_ui_rml_internal.hpp"

namespace bbl {
namespace pal {

static void trace_ui_event(Engine& engine, std::string_view type, UiElementHandle target) {
    std::cerr << "[bblite trace] ui-event type=" << type << " element=" << target.value
              << " tag=" << ui_element(engine, target).tag << '\n';
}

void UiEventListener::ProcessEvent(Rml::Event& event) {
    if (event_type == "focus" || event_type == "blur") {
        // RmlUi notifies every ancestor entering or leaving the focus chain.
        // Dispatch DOM focus and blur once, after the default action settles.
        if (!projecting)
            native_focus_pending = true;
        return;
    }
    // A handler can trigger a nested projection that detaches this very listener.
    UiFlagScope dispatch_scope(dispatching);
    UiElementHandle target = element;
    if (target.value == invalid_handle) {
        const auto found = event_targets.find(event.GetCurrentElement());
        if (found == event_targets.end() || found->second.element >= engine.ui_elements.size() ||
            engine.ui_elements[found->second.element].retired)
            return;
        target = ui_element_handle_at(engine, found->second.element);
    }
    if (event_type == "form-change" || event_type == "color-input" ||
        event_type == "color-change") {
        if (projecting)
            return;
        auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(event.GetCurrentElement());
        if (!control)
            throw std::runtime_error("Native input event requires a form control.");
        if (const auto* select = rmlui_dynamic_cast<Rml::ElementFormControlSelect*>(control)) {
            const int index = select->GetSelection();
            const auto& children = ui_element(engine, target).children;
            ui_set_selection(engine, target,
                             index >= 0 ? children.at(static_cast<std::size_t>(index))
                                        : UiElementRef{});
        } else
            ui_set_form_value(engine, target, control->GetValue());
        // RmlUi's form change notification represents the native edit. The
        // current state is visible before either browser-facing callback.
        for (const char* name : {"input", "change"}) {
            if ((event_type == "color-input" && std::string_view(name) != "input") ||
                (event_type == "color-change" && std::string_view(name) != "change"))
                continue;
            dispatch_form_event(engine, target, name);
        }
        event.StopPropagation();
        return;
    }
    if (event_type == "form-search") {
        if (projecting)
            return;
        auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(event.GetCurrentElement());
        if (!control)
            throw std::runtime_error("Native search event requires a form control.");
        event.StopPropagation();
        if (!event.GetParameter("cleared", false)) {
            // Enter: Chromium's implicit submission posts a task firing search. A program
            // without a realm loop fires it at once; a Window display posts its events to
            // the realm.
            const auto fire = [&engine = engine, target] {
                if (target.value < engine.ui_elements.size())
                    dispatch_form_event(engine, target, "search");
            };
            if (auto* loop = pal::EventLoop::current_if_any())
                loop->post(fire);
            else
                fire();
            return;
        }
        // The cancel action emptied the field (Chromium's SetValueForUser, then OnSearch):
        // an input event while the field is focused, else a change event, then search.
        ui_set_form_value(engine, target, control->GetValue());
        dispatch_form_event(engine, target,
                            control->IsPseudoClassSet("focus") ? "input" : "change");
        dispatch_form_event(engine, target, "search");
        return;
    }
    // A click is traced once, where the document takes it (`UiClickListener`).
    if (runtime_trace_enabled() && event_type != "click")
        trace_ui_event(engine, event_type, target);
    const auto& record = ui_element(engine, target);
    if (!record.event_callbacks.contains(event_type))
        return;
    float fallback_x = 0.0f;
    float fallback_y = 0.0f;
    const SDL_MouseButtonFlags pressed = SDL_GetMouseState(&fallback_x, &fallback_y);
    const int source_button = event.GetParameter<int>("button", -1);
    // RmlUi's coordinates are the context's pixels, SDL's the window's.
    const auto client = [&](const char* name, float window) {
        const int position = event.GetParameter<int>(name, std::numeric_limits<int>::min());
        return position == std::numeric_limits<int>::min()
                   ? window * engine.canvas_window_to_client_scale
                   : position / static_cast<double>(event.GetCurrentElement()
                                                        ->GetContext()
                                                        ->GetDensityIndependentPixelRatio());
    };
    const PlatformMouseEvent pointer{
        .button = source_button == 1   ? 2.0
                  : source_button == 2 ? 1.0
                                       : static_cast<double>(source_button),
        .buttons = dom_mouse_buttons(pressed),
        .client_x = client("mouse_x", fallback_x),
        .client_y = client("mouse_y", fallback_y),
    };
    dispatch_ui_listeners(record, event_type, pointer);
    if (pointer.default_prevented) {
        default_prevented = true;
    }
    event.StopPropagation();
}

void UiClickListener::ProcessEvent(Rml::Event& event) {
    if (ui_scrollbar_hit(event.GetTargetElement()))
        return;
    auto& engine = runtime.engine;
    const auto path = runtime.event_path(event.GetTargetElement());
    if (runtime_trace_enabled() && path.front().element < engine.ui_elements.size())
        trace_ui_event(engine, "click", ui_element_handle_at(engine, path.front().element));
    const auto click = ui_click_event(path, true);
    if (!engine.dom_input || !engine.dom_input->native_pointer_default) {
        const auto batch = std::make_shared<DomEventBatch>();
        batch->events.push_back(
            {.payload = click, .controls_default = true, .key = runtime.activation_key});
        dispatch_dom_batch(engine, batch);
        if (batch->ready() && batch->default_prevented) {
            runtime.default_prevented = true;
            event.StopPropagation();
        }
    }
    if (ui_activation_target(engine, click).kind != UiActivationKind::Inert)
        event.StopPropagation();
}

/** A bubbling, non-cancelable event a native edit fires at the control. */
void UiEventListener::dispatch_form_event(Engine& engine, UiElementHandle element,
                                          const char* name) {
    if (engine.dom_input) {
        PlatformMouseEvent payload;
        payload.payload_kind = DomInputEventKind::Event;
        const auto input = dom_event(payload, name, dom_ui_path(engine, element), true, false);
        input.dom->composed = std::string_view(name) == "input";
        dispatch_dom_pointer(engine, input);
    }
    dispatch_ui_listeners(ui_element(engine, element), name, PlatformMouseEvent{});
}

static UiFontCascade* input_fonts() {
    return active_ui_runtime && active_ui_runtime->system_fonts
               ? active_ui_runtime->system_fonts->cascade()
               : nullptr;
}

void UiInputElement::OnAttributeChange(const Rml::ElementAttributes& changed) {
    const auto type = changed.find("type");
    if (type == changed.end() || !ascii_iequals(type->second.Get<Rml::String>(), "radio"))
        return Rml::ElementFormControlInput::OnAttributeChange(changed);
    auto checkbox = changed;
    checkbox["type"] = "checkbox";
    Rml::ElementFormControlInput::OnAttributeChange(checkbox);
}

bool UiInputElement::GetIntrinsicDimensions(Rml::Vector2f& dimensions, float& ratio) {
    const auto type = GetAttribute<Rml::String>("type", "text");
    const auto* context = GetContext();
    const float density = context ? context->GetDensityIndependentPixelRatio() : 1.f;
    if (type == "range") {
        dimensions = Rml::Vector2f(129.f, 16.f) * density;
        ratio = -1.f;
        return true;
    }
    if (!Rml::ElementFormControlInput::GetIntrinsicDimensions(dimensions, ratio))
        return false;
    if (const auto* fonts = input_fonts(); fonts && ascii_iequals(type, "text")) {
        const int size = GetAttribute<int>("size", 20);
        if (const auto width =
                fonts->text_input_width(GetFontFaceHandle(), size > 0 ? size : 20, density))
            dimensions.x = *width;
    }
    return true;
}

float UiInputElement::GetTextBaselineAdjustment(Rml::StringView text) const {
    if (auto* fonts = input_fonts())
        return fonts->text_baseline_adjustment(GetFontFaceHandle(), text);
    return 0.f;
}

UiTextInputProperties ui_text_input_properties(const Rml::Element& control) {
    const auto lower = [](Rml::String value) {
        std::transform(value.begin(), value.end(), value.begin(), ascii_lower);
        return value;
    };
    const auto mode = lower(control.GetAttribute<Rml::String>("inputmode", ""));
    const auto type = lower(control.GetAttribute<Rml::String>("type", ""));
    const bool password = control.GetTagName() == "input" && type == "password";
    UiTextInputProperties result;
    if (mode == "numeric")
        result.type =
            password ? SDL_TEXTINPUT_TYPE_NUMBER_PASSWORD_HIDDEN : SDL_TEXTINPUT_TYPE_NUMBER;
    else if (password)
        result.type = SDL_TEXTINPUT_TYPE_TEXT_PASSWORD_HIDDEN;
    else if (mode == "email" ||
             (type == "email" && mode != "none" && mode != "text" && mode != "tel" &&
              mode != "url" && mode != "decimal" && mode != "search"))
        result.type = SDL_TEXTINPUT_TYPE_TEXT_EMAIL;
    for (const Rml::Element* node = &control; node; node = node->GetParentNode()) {
        if (!node->HasAttribute("spellcheck"))
            continue;
        const auto state = lower(node->GetAttribute<Rml::String>("spellcheck", ""));
        if (state == "false") {
            result.autocorrect = false;
            break;
        }
        if (state.empty() || state == "true")
            break;
    }
    return result;
}

std::vector<DomEventTarget> UiRmlRuntime::event_path(Rml::Element* element) const {
    std::vector<DomEventTarget> path;
    for (auto* cursor = element; cursor; cursor = cursor->GetParentNode()) {
        if (const auto found = event_targets.find(cursor); found != event_targets.end())
            path.push_back(found->second);
    }
    path.push_back(DomEventTarget::document());
    path.push_back(DomEventTarget::window());
    return path;
}

std::vector<DomEventTarget> UiRmlRuntime::pointer_path(Rml::Element* hit) const {
    auto path = event_path(hit);
#if BBLITE_UI_INLINE_SVG
    if (auto* svg = dynamic_cast<UiSvgRootElement*>(hit); svg && svg->hit_child)
        if (const auto root = event_targets.find(hit); root != event_targets.end()) {
            std::vector<DomEventTarget> shapes;
            for (auto node = *svg->hit_child; node.value != root->second.element;
                 node = ui_element(engine, node).parent)
                shapes.push_back(DomEventTarget::node(node));
            path.insert(path.begin(), shapes.begin(), shapes.end());
        }
#endif
    return path;
}

bool UiRmlRuntime::sync_control_states(const std::vector<Rml::Element*>* roots,
                                       const std::vector<Rml::Element*>* self_elements,
                                       bool include_scheme) {
    bool changed = false;
    // Internal controls inherit the variables but are not scroll owners.
    visit_ui_elements(*document, roots, self_elements, false, [&](Rml::Element& element) {
        if (sync_ui_scrollbar_element(element, scrollbar_properties)) {
            has_styled_scrollbars = true;
            changed = true;
        }
        if (include_scheme)
            changed = sync_ui_control_scheme_element(element, control_scheme_properties) || changed;
    });
    return changed;
}

void UiRmlRuntime::attach_listeners(ProjectedUiElement& projected, UiElementHandle handle) {
    const auto add_listener = [&](const std::string& type, const std::string& event) {
        auto listener =
            std::make_unique<UiEventListener>(engine, handle, type, default_prevented, projecting,
                                              native_focus_pending, event_targets);
        projected.element->AddEventListener(event, listener.get());
        listeners.push_back(std::move(listener));
    };
    const UiElementRecord& record = ui_element(engine, handle);
    const auto input_type = record.attributes.find("type");
    const bool editable =
        (record.tag == "input" || record.tag == "textarea" || record.tag == "select") &&
        (input_type == record.attributes.end() || input_type->second != "file");
    // The program's document activates a label: RmlUi's shares its hover and press alone.
    if (record.tag == "label")
        if (auto* label = dynamic_cast<Rml::EventListener*>(projected.element))
            projected.element->RemoveEventListener(Rml::EventId::Click, label, true);
    const bool checkable = input_type != record.attributes.end() && record.tag == "input" &&
                           (ascii_iequals(input_type->second, "checkbox") ||
                            ascii_iequals(input_type->second, "radio"));
    auto* color = dynamic_cast<UiColorInput*>(projected.element);
    if (color) {
        for (const char* name : {"input", "change"}) {
            const std::string key = std::string("color-") + name;
            if (projected.event_listeners_attached[key])
                continue;
            add_listener(key, name);
            projected.event_listeners_attached[key] = true;
        }
    }
    if (editable && !color && !checkable && !projected.event_listeners_attached["form-change"]) {
        add_listener("form-change", "change");
        projected.event_listeners_attached["form-change"] = true;
    }
    const bool search = record.tag == "input" && input_type != record.attributes.end() &&
                        input_type->second == "search";
    if (search && !projected.event_listeners_attached["form-search"]) {
        add_listener("form-search", "search");
        projected.event_listeners_attached["form-search"] = true;
    }
    if (!projected.event_listeners_attached["focus"]) {
        projected.element->AddEventListener(Rml::EventId::Focus, &focus_listener);
        projected.event_listeners_attached["focus"] = true;
    }
    const auto add_shared_listener = [&](const std::string& type, const std::string& event) {
        auto& slot = shared_event_listeners[type];
        if (!slot) {
            slot = std::make_unique<UiEventListener>(engine, UiElementHandle{}, type,
                                                     default_prevented, projecting,
                                                     native_focus_pending, event_targets);
        }
        projected.element->AddEventListener(event, slot.get());
    };
    for (const auto& [event, callbacks] : record.event_callbacks) {
        if (event == "toggle" || event == "scroll" || projected.event_listeners_attached[event] ||
            (editable && (event == "input" || event == "change")) ||
            (search && event == "search")) {
            continue;
        }
        add_shared_listener(event, event == "input" ? "change" : event);
        projected.event_listeners_attached[event] = true;
    }
}

bool UiRmlRuntime::sync_color_picker() {
    const auto& request = engine.ui_control_requests.color_picker;
    if (projected_control_requests.color_picker.revision == request.revision)
        return false;
    projected_control_requests.color_picker = request;
    auto* color =
        request.element.value < projected_elements.size()
            ? dynamic_cast<UiColorInput*>(handle_at(projected_elements, request.element).element)
            : nullptr;
    if (!color || color->IsDisabled() || (color_popup && !color_popup->closed()))
        return false;
    color_popup = std::make_unique<UiColorPopup>(
        *context, *color, css_font_family,
        [this](std::string source) { return project_css(std::move(source)); });
    return true;
}

bool UiRmlRuntime::sync_hover_state_element(std::uint32_t index,
                                            std::vector<std::uint32_t>* changed_indices) {
    static_assert(ui_pointer_hover == 1 && ui_pointer_active == 2);
    static const std::array<Rml::String, 7> pseudo_names = {
        "hover", "active", "focus", "focus-visible", "disabled", "checked", "focus-within"};
    if (index >= projected_elements.size() || index >= engine.ui_elements.size())
        return false;
    auto* element = projected_elements[index].element;
    std::uint8_t states = 0;
    if (element && element->HasAnyPseudoClass()) {
        std::uint8_t bit = 1;
        for (const auto& state : pseudo_names) {
            if (element->IsPseudoClassSet(state))
                states |= bit;
            bit <<= 1;
        }
    }
    // Selectors read the pointer states, the first two bits, this update styles with.
    engine.ui_elements[index].pointer_states =
        static_cast<std::uint8_t>(states & (ui_pointer_hover | ui_pointer_active));
    if (!element || projected_elements[index].interaction_states == states)
        return false;
    projected_elements[index].interaction_states = states;
    if (changed_indices)
        changed_indices->push_back(index);
    return true;
}

bool UiRmlRuntime::sync_hover_states(std::vector<std::uint32_t>* changed_indices,
                                     const std::vector<UiElementHandle>* dirty_roots,
                                     const std::vector<UiElementHandle>* dirty_self) {
    if (changed_indices)
        changed_indices->clear();
    bool changed = false;
    if (dirty_roots || dirty_self) {
        const auto visit_subtree = [&](const auto& self, std::uint32_t index) -> void {
            if (index >= engine.ui_elements.size())
                return;
            changed = sync_hover_state_element(index, changed_indices) || changed;
            const auto& record = engine.ui_elements[index];
            for (const UiElementHandle child : record.markup_children)
                self(self, child.value);
            for (const UiElementHandle child : record.children)
                self(self, child.value);
        };
        if (dirty_roots) {
            for (const UiElementHandle handle : *dirty_roots)
                visit_subtree(visit_subtree, handle.value);
        }
        if (dirty_self) {
            for (const UiElementHandle handle : *dirty_self)
                changed = sync_hover_state_element(handle.value, changed_indices) || changed;
        }
        return changed;
    }
    const std::uint64_t revision = Rml::Element::GetPseudoClassRevision();
    if (!interaction_states_pending && interaction_states_revision == revision)
        return false;
    interaction_states_pending = false;
    interaction_states_revision = revision;
    for (const auto index : connected_indices) {
        if (connected_indices_dirty &&
            (index >= reachable_scratch.size() || !reachable_scratch[index]))
            continue;
        changed = sync_hover_state_element(index, changed_indices) || changed;
    }
    return changed;
}

void UiRmlRuntime::sync_native_focus() {
    if (!native_focus_pending)
        return;
    native_focus_pending = false;
    for (auto* cursor = context->GetFocusElement(); cursor; cursor = cursor->GetParentNode()) {
        if (const auto found = event_targets.find(cursor); found != event_targets.end()) {
            const auto element = ui_element_handle_at(engine, found->second.element);
            if (element.value == invalid_handle)
                continue;
            const auto target = svg_focus_target(*cursor, element);
            if (pressing) {
                // A plain container can hold RmlUi focus, but a press on it
                // only focuses a focusable ancestor, or blurs the old field.
                if (!ui_is_focus_target(engine, target))
                    continue;
                // Pressing the already focused element preserves its indication.
                if (target == ui_active_element(engine))
                    return;
                engine.ui_focus_modality_keyboard = false;
            }
            ui_focus(engine, target);
            return;
        }
    }
    if (pressing) {
        engine.ui_focus_modality_keyboard = false;
        if (ui_active_element(engine).value != invalid_handle)
            ui_clear_focus(engine);
    }
}

std::optional<UiElementHandle> UiRmlRuntime::delegated_focus() {
    const auto focused = ui_active_element(engine);
    if (focused.value == invalid_handle || !context)
        return std::nullopt;
    const auto root = ui_svg_root(engine, focused);
    if (!root || *root == focused || root->value >= projected_elements.size() ||
        handle_at(projected_elements, *root).element != context->GetFocusElement())
        return std::nullopt;
    return focused;
}

UiElementHandle UiRmlRuntime::svg_focus_target([[maybe_unused]] Rml::Element& element,
                                               UiElementHandle root) {
#if BBLITE_UI_INLINE_SVG
    auto* svg = dynamic_cast<UiSvgRootElement*>(&element);
    if (!svg || !ui_svg_root(engine, root))
        return root;
    if (tab_direction != 0)
        return ui_svg_next_tab_stop(engine, root, std::nullopt, tab_direction).value_or(root);
    if (pressing) {
        for (auto node = svg->hit_child.value_or(root); node.value != invalid_handle;
             node = ui_element(engine, node).parent) {
            if (ui_tab_order(ui_element(engine, node)))
                return node;
            if (node == root)
                break;
        }
        return root;
    }
    const UiElementHandle focused = ui_active_element(engine);
    return focused.value != invalid_handle && ui_svg_root(engine, focused) == root ? focused : root;
#else
    return root;
#endif
}

/**
 * Tab from a focused SVG root or shape to the root's next (`direction` 1) or previous
 * (-1) stop; false where none is left, so RmlUi leaves the root.
 */
bool UiRmlRuntime::svg_tab(int direction) {
    const auto focused = ui_active_element(engine);
    const auto root = focused.value == invalid_handle ? std::nullopt : ui_svg_root(engine, focused);
    if (!root)
        return false;
    const auto next = ui_svg_next_tab_stop(engine, *root, focused, direction);
    if (!next)
        return false;
    ui_focus(engine, *next, true);
    return true;
}

void UiRmlRuntime::listen_transitions() {
    if (transition_listener || !document || !engine.dom_input ||
        !engine.dom_input->event_types.contains("transitionend"))
        return;
    transition_listener = std::make_unique<UiTransitionListener>(ended_transitions, event_targets);
    document->AddEventListener(Rml::EventId::Transitionend, transition_listener.get());
}

void UiRmlRuntime::dispatch_ended_transitions() {
    for (auto& [target, property] : std::exchange(ended_transitions, {})) {
        const UiElementHandle handle = ui_element_handle_at(engine, target.element);
        if (handle.value == invalid_handle)
            continue;
        PlatformTransitionEvent payload;
        payload.property_name = std::move(property);
        auto batch = std::make_shared<DomEventBatch>();
        batch->add(dom_event(std::move(payload), "transitionend", dom_ui_path(engine, handle), true,
                             false));
        dispatch_dom_batch(engine, batch);
    }
}

void UiRmlRuntime::listen_scrolls() {
    if (scroll_listener || !context)
        return;
    if (Rml::Element* root = context->GetRootElement()) {
        scroll_listener = std::make_unique<UiScrollListener>(scrolled_elements, event_targets);
        root->AddEventListener(Rml::EventId::Scroll, scroll_listener.get(), true);
    }
}

void UiRmlRuntime::dispatch_scrolled_elements() {
    for (const DomEventTarget& target : std::exchange(scrolled_elements, {})) {
        const UiElementHandle handle = ui_element_handle_at(engine, target.element);
        if (handle.value == invalid_handle)
            continue;
        if (engine.dom_input) {
            PlatformMouseEvent payload;
            payload.payload_kind = DomInputEventKind::Event;
            auto batch = std::make_shared<DomEventBatch>();
            batch->add(dom_event(payload, "scroll", dom_ui_path(engine, handle), false, false));
            dispatch_dom_batch(engine, batch);
        }
        dispatch_ui_listeners(ui_element(engine, handle), "scroll", PlatformMouseEvent{});
    }
}

bool UiRmlRuntime::sync_focus() {
    auto focused = ui_active_element(engine);
    const std::uint64_t incoming_focus_revision = engine.ui_focus_revision;
    if (focused.value != invalid_handle && focused == suppressed_hidden_focus &&
        incoming_focus_revision == suppressed_hidden_focus_revision) {
        engine.ui_focused_element = {};
        if (projected_focused.value == invalid_handle)
            return false;
        focused = {};
    }
    // HTML focus fixup rule: a focused element whose computed visibility becomes hidden or
    // whose subtree becomes display:none stops holding focus without firing blur/focusout.
    if (focused.value < projected_elements.size()) {
        const auto svg_root = ui_svg_root(engine, focused);
        const auto holder = svg_root.value_or(focused);
        auto* element = handle_at(projected_elements, holder).element;
        if (!element || !element->IsVisible(true)) {
            suppressed_hidden_focus = focused;
            suppressed_hidden_focus_revision = incoming_focus_revision;
            engine.ui_focused_element = {};
            ++engine.ui_focus_revision;
            focused = {};
        }
    }
    if (projected_focus_revision == engine.ui_focus_revision && projected_focused == focused)
        return false;
    // A shape has no RmlUi element: its SVG root's holds focus for it, matching neither
    // focus state itself.
    const auto svg_root =
        focused.value < projected_elements.size() ? ui_svg_root(engine, focused) : std::nullopt;
    const auto holder = svg_root.value_or(focused);
    if (focused.value < projected_elements.size()) {
        if (auto* element = handle_at(projected_elements, holder).element;
            element && element->Focus(engine.ui_focus_visible)) {
            const bool own = holder == focused;
            if (svg_root)
                element->SetPseudoClass("focus", own);
            // RmlUi emits no new focus event when only the input modality changes.
            element->SetPseudoClass("focus-visible", own && engine.ui_focus_visible);
        }
    } else if (auto* element = context->GetFocusElement();
               element && element->GetOwnerDocument() == document) {
        // The focus of a native popup, a document of its own, is not the program's to take.
        element->Blur();
        // RmlUi's Element::Blur() delegates to parent->Focus(), which fails when an ancestor
        // is also visibility:hidden / display:none; fall back to the visible document root.
        if (context->GetFocusElement() == element)
            document->Focus(false);
    }
    // A shape's focus states select its SVG rules: both roots redraw.
    for (const UiElementHandle shape : {projected_focused, UiElementHandle{focused}})
        if (const auto root =
                shape.value < projected_elements.size() ? ui_svg_root(engine, shape) : std::nullopt)
            if (auto* raw = handle_at(projected_elements, *root).element)
                sync_svg_element(*root, *raw, false);
    projected_focus_revision = engine.ui_focus_revision;
    projected_focused = focused;
    return true;
}

/** Applies the latest select() to its projected text control. */
bool UiRmlRuntime::sync_text_selection() {
    const auto& request = engine.ui_control_requests.text_selection;
    if (projected_control_requests.text_selection.revision == request.revision)
        return false;
    projected_control_requests.text_selection = request;
    const auto selected = request.element;
    if (selected.value >= projected_elements.size())
        return false;
    auto* element = handle_at(projected_elements, selected).element;
    if (auto* input = dynamic_cast<Rml::ElementFormControlInput*>(element))
        input->Select();
    else if (auto* area = dynamic_cast<Rml::ElementFormControlTextArea*>(element))
        area->Select();
    else
        return false;
    return true;
}

bool UiRmlRuntime::sync_scroll_requests() {
    if (engine.ui_scroll_requests.empty())
        return false;
    const auto pending = std::exchange(engine.ui_scroll_requests, {});
    const auto alignment = [](UiScrollIntoView::Alignment value) {
        switch (value) {
        case UiScrollIntoView::Alignment::Start:
            return Rml::ScrollAlignment::Start;
        case UiScrollIntoView::Alignment::Center:
            return Rml::ScrollAlignment::Center;
        case UiScrollIntoView::Alignment::End:
            return Rml::ScrollAlignment::End;
        case UiScrollIntoView::Alignment::Nearest:
            return Rml::ScrollAlignment::Nearest;
        }
        throw std::logic_error("Unknown scrollIntoView alignment.");
    };
    bool scrolled = false;
    for (const auto& [target, request] : pending) {
        auto* element = target.value < projected_elements.size()
                            ? projected_elements[target.value].element
                            : nullptr;
        if (!element || !element->IsDisplayed())
            continue;
        if (const auto* offset = std::get_if<UiScrollOffset>(&request)) {
            // RmlUi clamps to the scroll range in its own pixels, which carry the zoom.
            const auto value = static_cast<float>(offset->value) *
                               Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
            if (offset->left)
                element->SetScrollLeft(value);
            else
                element->SetScrollTop(value);
        } else {
            const auto& into_view = std::get<UiScrollIntoView>(request);
            element->ScrollIntoView(Rml::ScrollIntoViewOptions(
                alignment(into_view.block), alignment(into_view.inline_axis),
                into_view.smooth ? Rml::ScrollBehavior::Smooth : Rml::ScrollBehavior::Instant,
                into_view.nearest_container ? Rml::ScrollParentage::Closest
                                            : Rml::ScrollParentage::All));
        }
        scrolled = true;
    }
    return scrolled;
}

bool UiRmlRuntime::sync_focus_within() {
    if (!observes_focus_within)
        return false;
    auto* focused_element = context->GetFocusElement();
    if (focus_within_revision == engine.ui_revision && focus_within_target == focused_element)
        return false;
    focus_within_revision = engine.ui_revision;
    focus_within_target = focused_element;
    std::vector<Rml::Element*> next_chain;
    bool reached_document = false;
    for (auto* node = focused_element; node; node = node->GetParentNode()) {
        next_chain.push_back(node);
        if (node == document) {
            reached_document = true;
            break;
        }
    }
    if (!reached_document)
        next_chain.clear();
    bool changed = false;
    for (const auto& prev_obs : focus_within_chain) {
        Rml::Element* prev = prev_obs.get();
        if (!prev)
            continue;
        if (std::find(next_chain.begin(), next_chain.end(), prev) == next_chain.end()) {
            if (prev->IsPseudoClassSet("focus-within")) {
                prev->SetPseudoClass("focus-within", false);
                changed = true;
            }
        }
    }
    focus_within_chain.clear();
    focus_within_chain.reserve(next_chain.size());
    for (Rml::Element* node : next_chain) {
        focus_within_chain.push_back(node->GetObserverPtr());
        if (!node->IsPseudoClassSet("focus-within")) {
            node->SetPseudoClass("focus-within", true);
            changed = true;
        }
    }
    return changed;
}

/** Snap a wheel destination to a nearby aligned descendant of this scrollport. */
static float wheel_snap_distance(Rml::Element& port, int axis, float distance) {
    if (distance == 0)
        return distance;
    const auto type = port.GetProperty("scroll-snap-type")->ToString();
    if (type != "both proximity" && type != (axis ? "y proximity" : "x proximity") &&
        type != (axis ? "block proximity" : "inline proximity"))
        return distance;
    const float extent = axis ? port.GetClientHeight() : port.GetClientWidth();
    const auto padding = [&](const char* name) {
        return port.ResolveNumericValue(port.GetProperty(name)->GetNumericValue(), extent);
    };
    const float start = padding(axis ? "scroll-padding-top" : "scroll-padding-left");
    const float end = extent - padding(axis ? "scroll-padding-bottom" : "scroll-padding-right");
    const float origin = port.GetAbsoluteOffset(Rml::BoxArea::Padding)[axis];
    float best = distance, tolerance = (end - start) / 3.f;
    const auto visit = [&](const auto& self, Rml::Element& parent) -> void {
        for (int i = 0; i < parent.GetNumChildren(); ++i) {
            auto& box = *parent.GetChild(i);
            const auto& style = box.GetComputedValues();
            if (style.display() == Rml::Style::Display::None ||
                style.position() == Rml::Style::Position::Fixed)
                continue;
            const int align = box.GetProperty("scroll-snap-align")->Get<int>();
            if (align) {
                // start, center and end align the same fraction of both boxes.
                const float fraction = (align - 1) * .5f;
                const float point = box.GetAbsoluteOffset(Rml::BoxArea::Border)[axis] - origin +
                                    fraction * box.GetBox().GetSize(Rml::BoxArea::Border)[axis];
                const float candidate = point - start - fraction * (end - start);
                const float gap = std::abs(candidate - distance);
                if (candidate * distance > 0 && gap < tolerance) {
                    best = candidate;
                    tolerance = gap;
                }
            }
            // Descendants of a nested scroller belong to its own snap selection.
            if ((axis ? style.overflow_y() : style.overflow_x()) == Rml::Style::Overflow::Visible)
                self(self, box);
        }
    };
    visit(visit, port);
    return best;
}

static bool process_ui_wheel(UiRmlRuntime& runtime, Rml::Element* hover,
                             const SDL_MouseWheelEvent& event) {
    Rml::Vector2f pixels{static_cast<float>(dom_wheel_delta(event, DomWheelAxis::x)),
                         static_cast<float>(dom_wheel_delta(event, DomWheelAxis::y))};
    const float density = runtime.density_ratio;
    pixels *= density;
    if (auto* port = hover ? hover->GetClosestScrollableContainer(pixels) : nullptr)
        for (int axis = 0; axis < 2; ++axis)
            pixels[axis] = wheel_snap_distance(*port, axis, pixels[axis]);
    // The pinned RmlUi Context::ProcessMouseWheel takes units of 80 dp, not CSS pixels.
    return runtime.context->ProcessMouseWheel(pixels / (80.f * density),
                                              RmlSDL::GetKeyModifierState());
}

UiElementHandle ui_rml_hit_canvas(const UiRmlRuntime& runtime) { return runtime.hit_canvas; }

/** The side of the corner that drags a textarea, and the least one a drag leaves, in CSS pixels. */
static constexpr float ui_minimum_resized_side = 15.f;

/** `RmlSDL::InputEventHandler` for a key of the tape, whose modifiers no device holds. */
static bool process_replayed_key(Rml::Context& context, const SDL_KeyboardEvent& key,
                                 int modifiers) {
    const auto identifier = RmlSDL::ConvertKey(key.key);
    if (key.type == SDL_EVENT_KEY_UP)
        return context.ProcessKeyUp(identifier, modifiers);
    const bool unhandled = context.ProcessKeyDown(identifier, modifiers);
    if (key.key != SDLK_RETURN && key.key != SDLK_KP_ENTER)
        return unhandled;
    return context.ProcessTextInput('\n') && unhandled;
}

bool handle_ui_rml_event(UiRmlRuntime& runtime, SDL_Event& event) {
    runtime.hit_canvas = {};
    if (event.type == SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED) {
        runtime.update_density_ratio();
        return true;
    }
    const auto input = runtime.engine.dom_input;
    const bool previous_pointer_default = input && input->native_pointer_default;
    if (input)
        input->native_pointer_default = event.type == SDL_EVENT_MOUSE_BUTTON_UP ||
                                        event.type == SDL_EVENT_FINGER_UP ||
                                        event.type == SDL_EVENT_FINGER_CANCELED;
    struct RestorePointerDefault {
        std::shared_ptr<DomInput> input;
        bool previous;
        ~RestorePointerDefault() {
            if (input)
                input->native_pointer_default = previous;
        }
    } restore_pointer_default{input, previous_pointer_default};
    if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
        Rml::TouchList cancelled;
        for (const auto& [id, touch] : runtime.native_touches) {
            (void)id;
            cancelled.push_back(touch);
        }
        runtime.context->ProcessTouchCancel(cancelled);
        runtime.input_pseudo_states_dirty = true;
        runtime.native_touches.clear();
    }
    if (event.type == SDL_EVENT_FINGER_DOWN || event.type == SDL_EVENT_FINGER_MOTION ||
        event.type == SDL_EVENT_FINGER_UP || event.type == SDL_EVENT_FINGER_CANCELED) {
        const auto id = static_cast<Rml::TouchId>(event.tfinger.fingerID);
        const Rml::Touch touch{id, Rml::Vector2f{event.tfinger.x, event.tfinger.y} *
                                       Rml::Vector2f{runtime.context->GetDimensions()}};
        if (event.type == SDL_EVENT_FINGER_CANCELED) {
            runtime.native_touches.erase(id);
            runtime.input_pseudo_states_dirty = true;
            return runtime.context->ProcessTouchCancel(Rml::TouchList{touch});
        }
        if (event.type == SDL_EVENT_FINGER_UP)
            runtime.native_touches.erase(id);
        else
            runtime.native_touches.insert_or_assign(id, touch);
    }
    if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN && event.button.button == SDL_BUTTON_LEFT) {
        const auto pointer = runtime.context_point(event.button.x, event.button.y);
        auto* element = runtime.context->GetElementAtPoint(pointer);
        while (element && !rmlui_dynamic_cast<Rml::ElementFormControlTextArea*>(element))
            element = element->GetParentNode();
        const auto target = runtime.event_targets.find(element);
        if (element && target != runtime.event_targets.end()) {
            const auto axes = ui_resize_axes(*element, runtime.control_scheme_properties);
            const auto corner = element->GetAbsoluteOffset(Rml::BoxArea::Padding) +
                                element->GetBox().GetSize(Rml::BoxArea::Padding) - pointer;
            const auto side = ui_minimum_resized_side * runtime.density_ratio;
            if (axes && corner.x > 0 && corner.y > 0 && corner.x <= side && corner.y <= side) {
                runtime.grip_drag = {ui_element_handle_at(runtime.engine, target->second.element),
                                     axes, pointer,
                                     element->GetBox().GetSize(Rml::BoxArea::Border)};
                SDL_CaptureMouse(true);
                return false;
            }
        }
    }
    if (runtime.grip_drag) {
        if (event.type == SDL_EVENT_MOUSE_MOTION) {
            const auto& drag = *runtime.grip_drag;
            auto* element = runtime.projected_elements.at(drag.element.value).element;
            if (!element)
                return false;
            const auto& box = element->GetBox();
            const auto edges =
                element->GetComputedValues().box_sizing() == Rml::Style::BoxSizing::BorderBox
                    ? Rml::Vector2f{}
                    : box.GetSize(Rml::BoxArea::Border) - box.GetSize(Rml::BoxArea::Content);
            const auto size =
                drag.size + runtime.context_point(event.motion.x, event.motion.y) - drag.pointer;
            const auto resize = [&](const char* property, float side, float edge) {
                const float pixels =
                    std::max(ui_minimum_resized_side, side / runtime.density_ratio) -
                    edge / runtime.density_ratio;
                const auto value = js::number_to_string(std::round(pixels)) + "px";
                ui_set_style_property(runtime.engine, drag.element, property, value);
                if (input && input->style_sink)
                    input->style_sink(drag.element, property, value);
            };
            if (drag.axes.horizontal)
                resize("width", size.x, edges.x);
            if (drag.axes.vertical)
                resize("height", size.y, edges.y);
            return false;
        }
        if (event.type == SDL_EVENT_MOUSE_BUTTON_UP) {
            runtime.grip_drag.reset();
            return false;
        }
    }
    // Pointer lock belongs exclusively to the scene canvas. Letting RmlUi
    // inspect relative-mode packets can both consume the application's look
    // events and ask SDL to show a UI cursor while the browser contract says
    // it must remain hidden.
    if (runtime.engine.pointer_locked &&
        (event.type == SDL_EVENT_MOUSE_MOTION || event.type == SDL_EVENT_MOUSE_BUTTON_DOWN ||
         event.type == SDL_EVENT_MOUSE_BUTTON_UP || event.type == SDL_EVENT_MOUSE_WHEEL)) {
        return true;
    }
    const auto pointer_position = [&]() -> std::optional<Rml::Vector2f> {
        if (event.type == SDL_EVENT_MOUSE_MOTION)
            return runtime.context_point(event.motion.x, event.motion.y);
        if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN || event.type == SDL_EVENT_MOUSE_BUTTON_UP)
            return runtime.context_point(event.button.x, event.button.y);
        if (event.type == SDL_EVENT_MOUSE_WHEEL)
            return runtime.context_point(event.wheel.mouse_x, event.wheel.mouse_y);
        if (event.type == SDL_EVENT_FINGER_DOWN || event.type == SDL_EVENT_FINGER_MOTION ||
            event.type == SDL_EVENT_FINGER_UP || event.type == SDL_EVENT_FINGER_CANCELED)
            return Rml::Vector2f{event.tfinger.x * static_cast<float>(runtime.viewport_width),
                                 event.tfinger.y * static_cast<float>(runtime.viewport_height)};
        return std::nullopt;
    }();
    auto* pointer_target =
        pointer_position ? runtime.context->GetElementAtPoint(*pointer_position) : nullptr;
    const auto find_hit_canvas = [&]() -> UiElementHandle {
        const auto target = runtime.event_targets.find(pointer_target);
        if (target == runtime.event_targets.end() ||
            target->second.kind != DomEventTargetKind::Element ||
            target->second.element >= runtime.engine.ui_elements.size() ||
            !runtime.engine.ui_elements[target->second.element].external_gpu_canvas)
            return {};
        return ui_element_handle_at(runtime.engine, target->second.element);
    };
    runtime.hit_canvas = find_hit_canvas();
    runtime.default_prevented = false;
    Rml::Element* previous_focus = runtime.context->GetFocusElement();
    const bool replay_key = (event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP) &&
                            is_replayed_key(event.key);
    const int replay_modifiers =
        replay_key ? ((event.key.mod & SDL_KMOD_CTRL) ? Rml::Input::KM_CTRL : 0) |
                         ((event.key.mod & SDL_KMOD_SHIFT) ? Rml::Input::KM_SHIFT : 0)
                   : 0;
    // Tab walks an SVG root's stops before RmlUi moves focus past the root's element, which
    // a Tab or press focusing it resolves to one of its stops (`svg_focus_target`).
    const int tab_direction = event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_TAB
                                  ? ((event.key.mod & SDL_KMOD_SHIFT) ? -1 : 1)
                                  : 0;
    if (tab_direction != 0 && runtime.svg_tab(tab_direction))
        return false;
    struct FocusCause {
        UiRmlRuntime& runtime;
        ~FocusCause() {
            runtime.tab_direction = 0;
            runtime.pressing = false;
            runtime.activation_key = UiActivationKey::None;
        }
    } cause{runtime};
    runtime.tab_direction = tab_direction;
    runtime.pressing = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN;
    if (event.type == SDL_EVENT_KEY_DOWN)
        // The keys RmlUi clicks the focused element for.
        runtime.activation_key =
            event.key.key == SDLK_SPACE ? UiActivationKey::Space : UiActivationKey::Enter;
    // RmlSDL's button/wheel handlers rely on the context's last ProcessMouseMove position.
    // Sync the exact event coordinates first so rapid jump+click or same-frame move+down+up
    // sequences always hit-test the element under the pointer.
    if (pointer_position &&
        (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN || event.type == SDL_EVENT_MOUSE_BUTTON_UP ||
         event.type == SDL_EVENT_MOUSE_WHEEL)) {
        runtime.context->ProcessMouseMove(static_cast<int>(std::lround(pointer_position->x)),
                                          static_cast<int>(std::lround(pointer_position->y)),
                                          RmlSDL::GetKeyModifierState());
        pointer_target = runtime.context->GetElementAtPoint(*pointer_position);
        runtime.hit_canvas = find_hit_canvas();
    }
    // A press of any button moves focus. RmlUi moves it for the primary one alone.
    if (runtime.pressing && event.button.button != SDL_BUTTON_LEFT) {
        auto* focus = pointer_target;
        while (focus && focus->GetComputedValues().focus() == Rml::Style::Focus::None)
            focus = focus->GetParentNode();
        if (focus && focus != previous_focus)
            focus->Focus();
    }
    const bool result =
        event.type == SDL_EVENT_MOUSE_WHEEL ? process_ui_wheel(runtime, pointer_target, event.wheel)
        : replay_key ? process_replayed_key(*runtime.context, event.key, replay_modifiers)
                     : RmlSDL::InputEventHandler(runtime.context, runtime.window, event);
    runtime.input_pseudo_states_dirty = true;
    if (runtime.default_prevented && event.type == SDL_EVENT_MOUSE_BUTTON_DOWN) {
        // The restored focus is no press's.
        runtime.pressing = false;
        Rml::Element* current_focus = runtime.context->GetFocusElement();
        if (previous_focus) {
            previous_focus->Focus();
        } else if (current_focus) {
            current_focus->Blur();
        }
    } else if (runtime.pressing && pointer_target) {
        // Moving focus to an ancestor already in the chain sends no new
        // focus event. Resolve the final leaf even without a listener signal.
        runtime.native_focus_pending = true;
    }
    runtime.sync_native_focus();
    // Canvas DOM listeners make it a RmlUi hit target, not an overlay that owns
    // the scene's camera input. Its canceled defaults still remain canceled.
    // Conversely, a non-canvas UI overlay element (excluding root html/body) occludes
    // the canvas behind it even when RmlUi itself did not stop propagation (e.g. a <div>).
    const bool canvas_target = runtime.hit_canvas.value != invalid_handle;
    if (pointer_position && pointer_target && !canvas_target) {
        const auto& tag = pointer_target->GetTagName();
        if (tag != "html" && tag != "body" && tag != "#root")
            return false;
    }
    return result || (canvas_target && !runtime.default_prevented);
}

} // namespace pal
} // namespace bbl
