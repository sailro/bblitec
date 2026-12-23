#include <bblite/features/has_dom_input.hpp>
#include <bblite/features/ui_inline_svg.hpp>
#include "pal_ui_rml_internal.hpp"
#include <numeric>

namespace bbl {
namespace pal {

void UiSystemInterface::ActivateKeyboard(Rml::Vector2f caret_position, float line_height) {
    const SDL_Rect area{static_cast<int>(caret_position.x), static_cast<int>(caret_position.y), 1,
                        static_cast<int>(line_height)};
    SDL_SetTextInputArea(window, &area, 0);
    const SDL_PropertiesID properties = SDL_CreateProperties();
    if (const auto* focus = context ? context->GetFocusElement() : nullptr) {
        const auto input = ui_text_input_properties(*focus);
        SDL_SetNumberProperty(properties, SDL_PROP_TEXTINPUT_TYPE_NUMBER, input.type);
        SDL_SetBooleanProperty(properties, SDL_PROP_TEXTINPUT_AUTOCORRECT_BOOLEAN,
                               input.autocorrect);
    }
    SDL_StartTextInputWithProperties(window, properties);
    SDL_DestroyProperties(properties);
}

double UiSystemInterface::GetElapsedTime() {
    return (time_ms ? *time_ms : ::bbl::pal::performance_milliseconds()) / 1000.0;
}

/** Unsupported combinations of computed layout properties refuse at run time. */
void UiSystemInterface::LayoutNotRepresented(Rml::Element*, const Rml::String& reason) {
    throw std::runtime_error(reason + " is not represented by the native UI layout.");
}

void UiSystemInterface::SetMouseCursor(const Rml::String& name) {
    if (SDL_GetWindowRelativeMouseMode(window)) {
        SDL_HideCursor();
        return;
    }
    // A scene canvas may have hidden the cursor before this UI took over.
    // SDL's RmlUi backend selects a shape but does not restore visibility.
    SDL_ShowCursor();
    SystemInterface_SDL::SetMouseCursor(name == "default" ? "arrow" : name);
    if (::bbl::pal::runtime_trace_enabled()) {
        std::cerr << "[bblite trace] ui-cursor name=" << name
                  << " default=" << (SDL_GetCursor() == SDL_GetDefaultCursor())
                  << " visible=" << SDL_CursorVisible() << '\n';
    }
}

void UiSystemInterface::JoinPath(Rml::String& translated_path, const Rml::String& document_path,
                                 const Rml::String& path) {
    if (ascii_istarts_with(path, "blob:") || ascii_istarts_with(path, "data:") ||
        ascii_istarts_with(path, "http://") || ascii_istarts_with(path, "https://") ||
        ascii_istarts_with(path, "bbl-mask://") || ascii_istarts_with(path, ui_nearest_prefix) ||
        ascii_istarts_with(path, ui_layer_prefix) || ascii_istarts_with(path, ui_canvas_prefix)) {
        translated_path = path;
        return;
    }
    SystemInterface_SDL::JoinPath(translated_path, document_path, path);
}

namespace {

[[maybe_unused]] std::optional<SystemFontFace>
first_system_font(std::initializer_list<std::string_view> families, int weight) {
    for (const std::string_view family : families) {
        if (auto face = find_system_font(family, weight))
            return face;
    }
    return std::nullopt;
}

std::optional<SystemFontFace> system_ui_font(int weight) {
#if defined(_WIN32)
    return first_system_font({"Segoe UI", "Arial"}, weight);
#elif defined(__APPLE__)
    return first_system_font({"SF Pro Text", "Helvetica Neue", "Arial"}, weight);
#else
    return find_system_font("sans-serif", weight);
#endif
}

std::optional<SystemFontFace> generic_sans_font(int weight) {
#if defined(_WIN32)
    return first_system_font({"Arial", "Segoe UI"}, weight);
#elif defined(__APPLE__)
    return first_system_font({"Arial", "Helvetica Neue"}, weight);
#else
    return find_system_font("sans-serif", weight);
#endif
}

std::optional<SystemFontFace> system_monospace_font(int weight) {
#if defined(_WIN32)
    return first_system_font({"Consolas", "Courier New"}, weight);
#elif defined(__APPLE__)
    return first_system_font({"Menlo", "Courier New"}, weight);
#else
    return find_system_font("monospace", weight);
#endif
}

std::optional<SystemFontFace> system_ui_fallback_font() {
#if defined(_WIN32)
    return find_system_font("Segoe UI Symbol", 400);
#elif defined(__APPLE__)
    return first_system_font({"Apple Symbols", "Arial Unicode MS"}, 400);
#elif defined(__ANDROID__)
    // Android's system Symbols fonts are subsetted and omit text media controls.
    return SystemFontFace{std::filesystem::path(executable_directory()) /
                              "fonts/NotoSansSymbols2-Regular.ttf",
                          "Noto Sans Symbols 2", 0};
#else
    return first_system_font({"Noto Sans Symbols 2", "Noto Sans Symbols", "sans-serif"}, 400);
#endif
}

std::optional<SystemFontFace> system_emoji_font() {
#if defined(_WIN32)
    return find_system_font("Segoe UI Emoji", 400);
#elif defined(__APPLE__)
    return find_system_font("Apple Color Emoji", 400);
#else
    return find_system_font("Noto Color Emoji", 400);
#endif
}

void load_rml_font(const SystemFontFace& face, std::string_view registered_family, int weight,
                   bool fallback = false) {
    if (!Rml::LoadFontFace(
            face.path.string(), std::string(registered_family), Rml::Style::FontStyle::Normal,
            static_cast<Rml::Style::FontWeight>(weight), fallback, face.face_index)) {
        throw std::runtime_error("RmlUi failed to load discovered font face: " +
                                 face.path.string());
    }
}

} // namespace

UiRmlRuntime* active_ui_runtime = nullptr;

static void shutdown_rml(UiRmlRuntime& runtime) {
    if (!runtime.initialized)
        return;
    Rml::StyleSheetSpecification::SetSubstitutionFilter(nullptr);
    active_ui_runtime = nullptr;
    // Projection can throw while detached elements still need RmlUi's instancers.
    runtime.pending_reparents.clear();
    runtime.style_rule_selectors.clear();
    runtime.style_selector_pool.clear();
    runtime.background_styles.clear();
    runtime.focus_within_chain.clear();
    // The variants' texts go with their sheets: kept texts would pass for sheets still held.
    runtime.cached_param_kf_raw.clear();
    runtime.cached_param_kf_css.clear();
    runtime.cached_param_kf_sheet.reset();
    runtime.cached_param_kf_added.clear();
    runtime.cached_document_sheets.clear();
    runtime.cached_ua_sheet.reset();
    runtime.cached_style_chunks.clear();
    runtime.cached_style_elements.clear();
    runtime.render_interface.clear_predecoded_textures();
    Rml::Shutdown();
    runtime.initialized = false;
}

UiRmlRuntime::UiRmlRuntime(Engine& engine, SDL_Window* window, std::uint32_t width,
                           std::uint32_t height)
    : engine(engine), window(window), system_interface(window), viewport_width(width),
      viewport_height(height) {
    engine.ui_lays_out_page = true;
    UiFlagScope projection_scope(projecting);
    try {
        Rml::SetSystemInterface(&system_interface);
        Rml::SetRenderInterface(&render_interface);
        if (!Rml::Initialise()) {
            throw std::runtime_error("RmlUi initialization failed.");
        }
        initialized = true;
        active_ui_runtime = this;
        Rml::StyleSheetSpecification::SetSubstitutionFilter(&substitute_css);
        register_ui_style_properties();
        if (!Rml::StyleSheetSpecification::RegisterParser("bbl-filter-amount",
                                                          &filter_amount_parser))
            throw std::runtime_error("Duplicate retained UI filter amount parser.");
        for (const auto* name : {"brightness", "contrast", "grayscale", "invert", "opacity",
                                 "saturate", "sepia", "hue-rotate", "blur", "drop-shadow"}) {
            auto* original = Rml::Factory::GetFilterInstancer(name);
            if (!original)
                throw std::runtime_error("Missing pinned RmlUi filter instancer.");
            auto adapter = std::make_unique<UiFilterInstancer>(*original);
            Rml::Factory::RegisterFilterInstancer(name, adapter.get());
            filter_instancers.push_back(std::move(adapter));
        }
        register_ui_background_properties();
        Rml::Factory::RegisterElementInstancer("bbl-emoji", &emoji_instancer);
        Rml::Factory::RegisterElementInstancer("button", &button_instancer);
        Rml::Factory::RegisterElementInstancer("*", &text_host_instancer);
        Rml::Factory::RegisterElementInstancer("summary", &summary_instancer);
        Rml::Factory::RegisterElementInstancer("canvas", &canvas_instancer);
        Rml::Factory::RegisterElementInstancer("select", &select_instancer);
#if BBLITE_UI_INLINE_SVG
        Rml::Factory::RegisterElementInstancer("svg", &svg_instancer);
#endif
        Rml::Factory::RegisterElementInstancer("input", &input_instancer);
        // A video without a decoder is a replaced element showing its poster, as an img
        // shows its src (`projected_attribute_name`).
        Rml::Factory::RegisterElementInstancer("video", Rml::Factory::GetElementInstancer("img"));
        scrollbar_properties = register_ui_scrollbar_properties();
        control_scheme_properties = register_ui_control_scheme_properties();
        Rml::Factory::RegisterDecoratorInstancer("bbl-native-range", &range_decorator);
        Rml::Factory::RegisterDecoratorInstancer("bbl-native-control-mark",
                                                 &control_mark_decorator);
        Rml::Factory::RegisterDecoratorInstancer("bbl-native-select-arrow",
                                                 &control_arrow_decorator);
        Rml::Factory::RegisterDecoratorInstancer("bbl-native-scroll-arrow",
                                                 &control_arrow_decorator);
        Rml::Factory::RegisterDecoratorInstancer("bbl-native-search-cancel",
                                                 &search_cancel_decorator);
#if defined(_WIN32)
        platform_fonts = std::make_unique<Win32UiFontEngine>(*Rml::GetFontEngineInterface());
#elif defined(__ANDROID__) || defined(SDL_PLATFORM_IOS)
        platform_fonts = std::make_unique<ColorUiFontEngine>(*Rml::GetFontEngineInterface());
#endif
#if defined(_WIN32) || defined(__ANDROID__) || defined(SDL_PLATFORM_IOS)
        Rml::SetFontEngineInterface(platform_fonts.get());
#endif
        // Let the retained stylesheet cascade these properties on all
        // markup, including innerHTML nodes with no JavaScript handle.
        for (const auto& [name, value] : std::array{std::pair{"bbl-text-gradient", ""},
                                                    std::pair{"bbl-text-gradient-scale", "100%"}}) {
            Rml::StyleSheetSpecification::RegisterProperty(name, value, false).AddParser("string");
        }
        gradient_property_id = Rml::StyleSheetSpecification::GetPropertyId("bbl-text-gradient");
        gradient_scale_property_id =
            Rml::StyleSheetSpecification::GetPropertyId("bbl-text-gradient-scale");
        if (gradient_property_id == Rml::PropertyId::Invalid ||
            gradient_scale_property_id == Rml::PropertyId::Invalid) {
            throw std::runtime_error("Failed to register retained gradient text properties.");
        }

        const std::optional<SystemFontFace> system_regular = system_ui_font(400);
        if (!system_regular) {
            throw std::runtime_error("The platform font service could not resolve system-ui.");
        }
        system_fonts = std::make_unique<SystemUiFontEngine>(*Rml::GetFontEngineInterface(),
                                                            system_regular->family);
        Rml::SetFontEngineInterface(system_fonts.get());
        const std::string system_family = system_regular->family;
        const auto load_system_weight = [&system_family](int resolved_weight,
                                                         int registered_weight) {
            const std::optional<SystemFontFace> face =
                find_system_font(system_family, resolved_weight);
            if (!face) {
                throw std::runtime_error("The platform font service could not resolve '" +
                                         system_family + "' at weight " +
                                         std::to_string(resolved_weight) + ".");
            }
            load_rml_font(*face, system_family, registered_weight);
        };
        load_rml_font(*system_regular, system_family, 400);
        load_system_weight(600, 600);
        load_system_weight(700, 700);
        // Defer symbol, CJK and emoji fallback faces until a glyph actually falls back or
        // CSS explicitly names one of those deferred fallback families, preserving the exact
        // fallback registration order.
        system_fonts->set_fallback_loader(
            [system_regular = *system_regular]() {
                const auto fallback = system_ui_fallback_font();
                if (fallback && (fallback->path != system_regular.path ||
                                 fallback->face_index != system_regular.face_index)) {
                    load_rml_font(*fallback, fallback->family, 400, true);
                }
#if defined(_WIN32)
                // Register optional Windows CJK fallback faces so multilingual UI text renders
                // cleanly, along with their bold faces so weight-matched fallback lookup renders
                // bold CJK/Hangul.
                for (const auto& candidates :
                     {std::initializer_list<std::string_view>{"Microsoft YaHei UI",
                                                              "Microsoft YaHei"},
                      std::initializer_list<std::string_view>{"Yu Gothic UI", "Meiryo",
                                                              "MS Gothic"},
                      std::initializer_list<std::string_view>{"Malgun Gothic"}}) {
                    if (const auto cjk = first_system_font(candidates, 400);
                        cjk && (cjk->path != system_regular.path ||
                                cjk->face_index != system_regular.face_index)) {
                        load_rml_font(*cjk, cjk->family, 400, true);
                        if (const auto cjk_bold = find_system_font(cjk->family, 700);
                            cjk_bold && (cjk_bold->path != cjk->path ||
                                         cjk_bold->face_index != cjk->face_index)) {
                            load_rml_font(*cjk_bold, cjk->family, 700, false);
                        }
                    }
                }
#endif
#if defined(__linux__)
                // Noto's two symbol faces cover complementary Unicode ranges:
                // Symbols 2 omits the ordinary directional arrows in Symbols.
                const auto text_symbols = find_system_font("Noto Sans Symbols", 400);
                if (text_symbols &&
                    (text_symbols->path != system_regular.path ||
                     text_symbols->face_index != system_regular.face_index) &&
                    (!fallback || text_symbols->path != fallback->path ||
                     text_symbols->face_index != fallback->face_index)) {
                    load_rml_font(*text_symbols, text_symbols->family, 400, true);
                }
#endif
                // Unicode/VS16-selected spans name the color face explicitly.
                // Text-presentation arrows and media symbols must first retain
                // the ordinary symbol face, even when the color font has glyphs.
                if (const auto emoji = system_emoji_font()) {
                    load_rml_font(*emoji, "bbl-emoji", 400, true);
                } else if (fallback) {
                    load_rml_font(*fallback, "bbl-emoji", 400);
                }
            },
            {"bbl-emoji", "segoe ui symbol", "microsoft yahei ui", "microsoft yahei",
             "yu gothic ui", "meiryo", "ms gothic", "malgun gothic", "apple symbols",
             "arial unicode ms", "noto sans symbols", "noto sans symbols 2"});
#if defined(_WIN32)
        platform_fonts->set_fallback_loader(
            [fonts = system_fonts.get()]() { fonts->ensure_fallbacks(); });
#endif
        css_font_family = quote_css_font_family(system_family);

        // Secondary families (sans-serif, monospace, Courier New, extra system-ui weights) are
        // loaded on demand by SystemUiFontEngine::ensure_face when CSS requests them.
        const std::optional<SystemFontFace> sans_regular = generic_sans_font(400);
        if (!sans_regular || sans_regular->family == system_family) {
            css_sans_family = css_font_family;
        } else {
            css_sans_family = quote_css_font_family(sans_regular->family);
        }

        const std::optional<SystemFontFace> monospace_regular = system_monospace_font(400);
        if (monospace_regular) {
            css_monospace_family = quote_css_font_family(monospace_regular->family);
        } else {
            css_monospace_family = css_font_family;
        }
        // The CSS initial values RmlUi's registration lacks, which the root takes: medium,
        // normal, the default family and CanvasText (the user-agent sheet's per scheme).
        for (const auto& [name, value] :
             {std::pair<const char*, std::string>{"font-size",
                                                  std::to_string(ui_initial_font_size) + "dp"},
              std::pair<const char*, std::string>{"line-height", "normal"},
              std::pair<const char*, std::string>{"font-family",
                                                  project_css(css_font_family, "font-family")},
              std::pair<const char*, std::string>{"color", "var(--bbl-canvastext)"}})
            if (!Rml::StyleSheetSpecification::SetInitialValue(name, value))
                throw std::runtime_error("RmlUi refused the CSS initial " + std::string(name) +
                                         ": " + value);
        context = Rml::CreateContext(
            "bblite-ui", Rml::Vector2i{static_cast<int>(width), static_cast<int>(height)});
        if (!context) {
            throw std::runtime_error("RmlUi context creation failed.");
        }
        system_interface.context = context;
        update_density_ratio();
        update_safe_area();
        context->SetDocumentsBaseTag("html");
        background_styles.set_predecode_hook([this](std::span<const Rml::String> sources) {
            render_interface.predecode_textures(sources, system_interface);
        });
        document = context->CreateDocument();
        if (!document) {
            throw std::runtime_error("RmlUi document creation failed.");
        }
        document->SetPseudoClass("root", true);
        document_head = document->AppendChild(
            Rml::Factory::InstanceElement(document, "*", "head", Rml::XMLAttributes{}));
        document_body = document->AppendChild(
            Rml::Factory::InstanceElement(document, "*", "body", Rml::XMLAttributes{}));
        context->UpdateStyles(false, false);
        // `root_font_size` already holds the size the user-agent sheet gives the root, which
        // the root does not compute before that sheet: the first sheet and tree project their
        // length math against it, and `sync_root_font_math` projects again only for a page
        // whose root resolves another size.
        sync_style_sheet();
        sync_media_themes();
        document->Show(Rml::ModalFlag::None, Rml::FocusFlag::None, Rml::ScrollFlag::None);
        // Any slot can carry measurements from a previous display. Let the first
        // tree sync clear those detached before this projection was created.
        connected_indices.resize(engine.ui_elements.size());
        std::iota(connected_indices.begin(), connected_indices.end(), std::uint32_t{0});
        in_connected_list.assign(engine.ui_elements.size(), 1);
        connected_indices_dirty = false;
        const auto settle_initial_decorations = [&](bool sync_hover) {
            context->UpdateStyles(false, false);
            sync_root_font_math();
            if (sync_generated_content()) {
                context->UpdateStyles(false, false);
                if (sync_generated_content())
                    context->UpdateStyles(false, false);
            }
            bool decorations_changed = false;
            if (sync_text_wrappers())
                decorations_changed = true;
            if (sync_control_states())
                decorations_changed = true;
            if (background_styles.sync(*document))
                decorations_changed = true;
            if (refresh_gradient_text())
                decorations_changed = true;
            if (sync_hover)
                static_cast<void>(sync_hover_states());
            if (sync_svg_computed_styles())
                decorations_changed = true;
            if (decorations_changed)
                context->Update();
            else
                context->UpdateLayoutOnly(true);
        };
        sync_tree();
        settle_initial_decorations(true);
        if (sync_container_queries()) {
            private_style_rules_dirty = true;
            sync_tree();
            settle_initial_decorations(false);
        }
        if ((sheet_has_scrollbar_style || inline_has_scrollbar_style || has_styled_scrollbars) &&
            sync_control_states(nullptr, nullptr, false))
            context->Update();
        if (update_gradient_text())
            context->Update();
        update_intrinsic_widths();
        const bool outlines_changed = sync_outlines(false);
        const bool origins_changed = sync_transform_origins();
        if (outlines_changed)
            context->Update();
        else if (origins_changed)
            context->UpdateStyles(false);
        // sync_tree already advanced projected_revision. Publish the initial boxes and
        // requested styles now, even when the first update has no layout changes.
        sync_client_rects(true);
#if BBLITE_HAS_DOM_INPUT
        auto& input = dom_input(engine);
        input.hit_test = [this](double x, double y) -> DomPointerHit {
            if (this->engine.pointer_locked && this->engine.pointer_lock_canvas) {
                auto* element =
                    handle_at(projected_elements, *this->engine.pointer_lock_canvas).element;
                if (!element)
                    throw std::logic_error("Pointer lock canvas has no retained element.");
                return {event_path(element)};
            }
            if (this->engine.pointer_locked)
                return {dom_canvas_path()};
            auto* hit = context->GetElementAtPoint(Rml::Vector2f{
                static_cast<float>(x) * density_ratio, static_cast<float>(y) * density_ratio});
            auto path = event_path(hit);
            if (ui_scene_overlay(this->engine) &&
                (!hit || hit == document || hit == document_body ||
                 hit == context->GetRootElement()))
                path.insert(path.begin(), DomEventTarget::canvas());
            return {std::move(path), ui_scrollbar_hit(hit)};
        };
        input.element_at = [this](double x, double y) -> std::optional<DomEventTarget> {
            const Rml::Vector2f point{static_cast<float>(x) * density_ratio,
                                      static_cast<float>(y) * density_ratio};
            const Rml::Vector2f size{context->GetDimensions()};
            if (x < 0 || y < 0 || point.x > size.x || point.y > size.y)
                return std::nullopt;
            // A Window page needs no synthetic override. Use the same stacking
            // order, transformed bounds and clipping as actual pointer input.
            if (!ui_scene_overlay(this->engine))
                return event_path(context->GetElementAtPoint(point)).front();
            // Pure-read CSS hit test lifting the root document's synthetic
            // `pointer-events:none` without mutating document style or running
            // `context->Update()`.
            struct HitCandidate {
                Rml::Element* element = nullptr;
                float z_index = 0.0f;
                std::size_t order = 0;
                bool effective_pe = true;
            };
            const auto walk = [&](const auto& self, Rml::Element* el, bool inherited_pe,
                                  bool is_root,
                                  std::vector<HitCandidate>& escaped_negative) -> Rml::Element* {
                const auto& style = el->GetComputedValues();
                if (style.display() == Rml::Style::Display::None)
                    return nullptr;
                bool effective_pe = inherited_pe;
                if (style.pointer_events() == Rml::Style::PointerEvents::Auto) {
                    effective_pe = true;
                } else if (!is_root &&
                           el->GetLocalProperty(Rml::PropertyId::PointerEvents) != nullptr) {
                    effective_pe = false;
                }
                const auto contain = style.contain();
                const bool paint_contained = contain == Rml::Style::Contain::Paint ||
                                             contain == Rml::Style::Contain::LayoutPaint;
                bool children_clipped = false;
                if (!is_root &&
                    (paint_contained || style.overflow_x() != Rml::Style::Overflow::Visible ||
                     style.overflow_y() != Rml::Style::Overflow::Visible)) {
                    Rml::Vector2f local = point;
                    if (el->Project(local)) {
                        const Rml::Vector2f pad_pos = el->GetAbsoluteOffset(Rml::BoxArea::Padding);
                        const Rml::Vector2f pad_size = el->GetBox().GetSize(Rml::BoxArea::Padding);
                        if (local.x < pad_pos.x || local.y < pad_pos.y ||
                            local.x > pad_pos.x + pad_size.x || local.y > pad_pos.y + pad_size.y)
                            children_clipped = true;
                    }
                }
                const bool creates_stacking_context =
                    is_root || ui_element_creates_stacking_context(*el);
                std::vector<HitCandidate> local_negative;
                auto& negative_sink = creates_stacking_context ? local_negative : escaped_negative;
                const int count = el->GetNumChildren(false);
                if (count > 0) {
                    std::vector<HitCandidate> children;
                    children.reserve(static_cast<std::size_t>(count));
                    for (int i = 0; i < count; ++i) {
                        Rml::Element* child = el->GetChild(i);
                        if (!child || rmlui_dynamic_cast<Rml::ElementText*>(child))
                            continue;
                        if (children_clipped &&
                            (paint_contained ||
                             child->GetComputedValues().position() != Rml::Style::Position::Fixed))
                            continue;
                        children.push_back(
                            {child, child->GetZIndex(), static_cast<std::size_t>(i), effective_pe});
                    }
                    std::stable_sort(children.begin(), children.end(),
                                     [](const HitCandidate& a, const HitCandidate& b) {
                                         if (a.z_index != b.z_index)
                                             return a.z_index > b.z_index;
                                         return a.order > b.order;
                                     });
                    for (const auto& candidate : children) {
                        if (candidate.z_index < 0.0f) {
                            negative_sink.push_back(candidate);
                            continue;
                        }
                        if (Rml::Element* hit =
                                self(self, candidate.element, effective_pe, false, negative_sink))
                            return hit;
                    }
                }
                if (creates_stacking_context && !local_negative.empty()) {
                    std::stable_sort(local_negative.begin(), local_negative.end(),
                                     [](const HitCandidate& a, const HitCandidate& b) {
                                         return a.z_index > b.z_index;
                                     });
                    for (const auto& candidate : local_negative) {
                        std::vector<HitCandidate> unused_negative;
                        if (Rml::Element* hit =
                                self(self, candidate.element, candidate.effective_pe, false,
                                     unused_negative))
                            return hit;
                    }
                }
                if (effective_pe && style.visibility() == Rml::Style::Visibility::Visible &&
                    el->IsPointWithinElement(point))
                    return el;
                return nullptr;
            };
            std::vector<HitCandidate> root_negative;
            Rml::Element* hit =
                document ? walk(walk, document, true, true, root_negative) : nullptr;
            std::optional<DomEventTarget> found = DomEventTarget::document();
            if (!hit || hit == document || hit == document_body || hit == context->GetRootElement())
                found = DomEventTarget::canvas();
            else
                for (const auto target : event_path(hit))
                    if (target.kind == DomEventTargetKind::Element) {
                        found = target;
                        break;
                    }
            return found;
        };
        input.focus_path = [this] {
            if (this->engine.canvas_focused)
                return dom_canvas_path();
            // A shape takes the keys its root's element holds focus for.
            if (const auto shape = delegated_focus())
                return dom_ui_path(this->engine, *shape);
            Rml::Element* focused = context->GetFocusElement();
            if (!focused || focused == document || focused == document_body ||
                focused == context->GetRootElement()) {
                Rml::Element* primary_canvas = nullptr;
                std::size_t canvas_count = 0;
                const std::size_t limit =
                    std::min(this->engine.ui_elements.size(), projected_elements.size());
                for (std::size_t i = 0; i < limit; ++i) {
                    const auto& rec = this->engine.ui_elements[i];
                    if (rec.external_gpu_canvas && projected_elements[i].element) {
                        primary_canvas = projected_elements[i].element;
                        ++canvas_count;
                    }
                }
                if (canvas_count == 1 && primary_canvas)
                    return event_path(primary_canvas);
            }
            return event_path(focused);
        };
        input.can_activate = [this](DomEventTarget target) {
            if (target.kind != DomEventTargetKind::Element)
                return true;
            const auto& record = this->engine.ui_elements.at(target.element);
            return !ui_activation_disabled(record);
        };
        // A canceled click still releases the press chain and ends a drag.
        // A textarea resize owns its press instead of handing it to RmlUi.
        input.end_withheld_press = [this] {
            if (resizing.value != invalid_handle) {
                resizing = {};
            } else {
                context->ProcessMouseButtonUp(0, RmlSDL::GetKeyModifierState(), false);
                input_pseudo_states_dirty = true;
            }
        };
#endif
    } catch (...) {
        shutdown_rml(*this);
        throw;
    }
}

UiRmlRuntime::~UiRmlRuntime() {
    for (std::size_t index = 0; index < projected_elements.size(); ++index)
        release_projected_canvas_cache(projected_elements[index]);
    engine.ui_lays_out_page = false;
    if (engine.dom_input) {
        engine.dom_input->hit_test = {};
        engine.dom_input->element_at = {};
        engine.dom_input->focus_path = {};
        engine.dom_input->can_activate = {};
        engine.dom_input->end_withheld_press = {};
    }
    shutdown_rml(*this);
}

void UiRmlRuntime::ensure_projection_size() {
    if (projected_elements.size() < engine.ui_elements.size())
        projected_elements.resize(engine.ui_elements.size());
}

bool UiRmlRuntime::update_density_ratio() {
    const float next_density_ratio = pal::window_render_density(window, engine.options);
    if (density_ratio == next_density_ratio)
        return false;
    density_ratio = next_density_ratio;
    context->SetDensityIndependentPixelRatio(density_ratio);
#if BBLITE_UI_INLINE_SVG
    render_interface.raster_density = density_ratio;
#endif
    return true;
}

/**
 * The insets env() reads: the page viewport's (`Engine::ui_page_viewport`) under
 * `viewport-fit=cover`, none otherwise (the page's viewport is then the safe rectangle).
 */
UiSafeAreaInsets UiRmlRuntime::read_safe_area() const {
    if (!engine.ui_viewport_fit_cover)
        return {};
    const PageViewport& page = engine.ui_page_viewport;
    return {page.inset_top, page.inset_right, page.inset_bottom, page.inset_left};
}

/**
 * What Chromium paints beyond the page's content, a letterbox included: the root's
 * background, else the body's, which propagates to the canvas, over the base background
 * (the Canvas system colour of the root's colour scheme).
 */
Rml::ColourbPremultiplied UiRmlRuntime::canvas_background() const {
    Rml::Colourb color = document->GetComputedValues().background_color();
    if (color.alpha == 0 && document_body)
        color = document_body->GetComputedValues().background_color();
    const int base = ui_dark_color_scheme(*document, control_scheme_properties) ? 18 : 255;
    const auto over = [&](int channel) {
        return static_cast<Rml::byte>(
            std::lround((channel * color.alpha + base * (255 - color.alpha)) / 255.0));
    };
    return {over(color.red), over(color.green), over(color.blue), 255};
}

/** Re-reads the safe area of a page that used env(); true when it changed. */
bool UiRmlRuntime::update_safe_area() {
    if (!safe_area_insets)
        return false;
    const UiSafeAreaInsets next = read_safe_area();
    if (next == *safe_area_insets)
        return false;
    safe_area_insets = next;
    return true;
}

bool UiRmlRuntime::sync_text_form_metrics() {
#if defined(_WIN32)
    return false;
#else
    bool changed = false;
    for (auto& projected : projected_elements) {
        auto* element = projected.element;
        if (!element || element->GetTagName() != "textarea")
            continue;
        const auto& style = element->GetComputedValues();
        // An authored nonzero tracking value takes precedence.
        if (std::abs(style.letter_spacing() - projected.form_spacing.value_or(0.f)) > 0.000001f)
            continue;
        if (!text_form_metrics)
            text_form_metrics.emplace();
        const auto spacing = text_form_metrics->spacing(
            style.font_family(), static_cast<int>(style.font_weight()), style.font_size());
        if (!spacing || spacing == projected.form_spacing)
            continue;
        element->SetProperty("letter-spacing", std::to_string(*spacing) + "px");
        projected.form_spacing = spacing;
        changed = true;
    }
    return changed;
#endif
}

void substitute_css(const Rml::String& property, Rml::String& value) {
    if (!active_ui_runtime)
        throw std::runtime_error("CSS variable substitution needs the retained UI runtime.");
    // Substituted values were projected when set: only math, colours, and
    // percentage scale factors over var() remain.
    constexpr std::string_view pending[] = {"calc(", "min(", "max(", "clamp(", "bbl-css-color("};
    const bool has_scale_percent =
        (property == "transform" || property == "scale") && value.find('%') != Rml::String::npos;
    const bool has_font_family =
        property == "font-family" &&
        (value.find(',') != Rml::String::npos || value.find("system-ui") != Rml::String::npos ||
         value.find("sans-serif") != Rml::String::npos ||
         value.find("monospace") != Rml::String::npos);
    if (!has_scale_percent && !has_font_family &&
        std::none_of(std::begin(pending), std::end(pending), [&](std::string_view token) {
            return value.find(token) != Rml::String::npos;
        }))
        return;
    value = active_ui_runtime->project_substituted_css(std::move(value), property);
}

UiRmlRuntime* create_ui_rml_runtime(Engine& engine, SDL_Window* window, std::uint32_t width,
                                    std::uint32_t height) {
    return new UiRmlRuntime(engine, window, width, height);
}

void destroy_ui_rml_runtime(UiRmlRuntime* runtime) noexcept { delete runtime; }

void set_ui_rml_time(UiRmlRuntime& runtime, std::optional<double> milliseconds) {
    runtime.system_interface.time_ms = milliseconds;
}

void supply_ui_rml_media_device(UiRmlRuntime& runtime, std::optional<bool> reduced_motion,
                                std::optional<InputCapabilities> input) {
    runtime.supplied_reduced_motion = reduced_motion;
    runtime.supplied_input = input;
}

std::optional<UiRmlNextUpdate> ui_rml_next_update(const UiRmlRuntime& runtime) {
    if (!runtime.system_interface.time_ms)
        return std::nullopt;
    return UiRmlNextUpdate{*runtime.system_interface.time_ms,
                           runtime.context->GetNextUpdateDelay()};
}

void update_ui_rml_runtime_deferred_paint(UiRmlRuntime& runtime, std::uint32_t width,
                                          std::uint32_t height, bool defer_scroll_dispatch,
                                          bool defer_paint_only) {
    auto& cpu = runtime.render_interface.cpu;
    double checkpoint = cpu.now();
    if (cpu.enabled)
        ++cpu.sample.updates;
#if BBLITE_HAS_DOM_INPUT
    // Include the last animation tick: the update can settle a moving hit target.
    const bool animated = !defer_scroll_dispatch && runtime.context->HasVisibleActiveAnimations();
#endif
    runtime.sync_native_focus();
    runtime.dispatch_ended_transitions();
    UiFlagScope projection_scope(runtime.projecting);
    const PixelViewport page = page_canvas(runtime.engine.ui_page_viewport, width, height).rect;
    const auto page_width = static_cast<std::uint32_t>(page.width);
    const auto page_height = static_cast<std::uint32_t>(page.height);
    const bool dimensions_changed =
        runtime.viewport_width != page_width || runtime.viewport_height != page_height;
    runtime.viewport_width = page_width;
    runtime.viewport_height = page_height;
    runtime.context->SetDimensions(Rml::Vector2i{page.width, page.height});
    const bool density_changed = runtime.update_density_ratio();
    const bool safe_area_changed = runtime.update_safe_area();
    const bool viewport_changed = dimensions_changed || density_changed || safe_area_changed;
    const bool tree_changed = runtime.projected_revision != runtime.engine.ui_revision;
    if (tree_changed || viewport_changed)
        runtime.style_trace_written = false;
    if (cpu.enabled && tree_changed)
        ++cpu.sample.changed;
    const bool style_sheet_changed =
        viewport_changed || runtime.parameterized_keyframes_dirty ||
        runtime.projected_style_revision != runtime.engine.ui_style_revision;
    if (tree_changed || viewport_changed || runtime.parameterized_keyframes_dirty)
        runtime.sync_style_sheet(viewport_changed);
    const bool media_changed = runtime.sync_media_themes();
    runtime.last_sync_had_form_state_dirty = false;
    const bool text_only =
        tree_changed && !media_changed && !viewport_changed && runtime.sync_text_updates();
    const bool inline_only = tree_changed && !text_only && !media_changed && !viewport_changed &&
                             !style_sheet_changed && runtime.sync_inline_updates();
    if (media_changed || viewport_changed)
        runtime.private_style_rules_dirty = true;
    const bool had_inline_size_containers =
        runtime.document && runtime.document->HasInlineSizeContainers();
    if ((tree_changed && !text_only && !inline_only) || media_changed || viewport_changed) {
        if (cpu.enabled)
            ++cpu.sample.full;
        runtime.sync_tree();
    }
    if (viewport_changed) {
        for (std::size_t index = 0; index < runtime.projected_elements.size(); ++index) {
            auto* element = runtime.projected_elements[index].element;
            if (!element)
                continue;
            const auto& record = runtime.engine.ui_elements[index];
            for (const auto& name : record.style_property_order)
                runtime.set_projected_property(static_cast<std::uint32_t>(index), *element, name,
                                               record.style_properties.at(name));
        }
    }
    cpu.split(cpu.sample.projection, checkpoint);
    runtime.listen_transitions();
    runtime.listen_scrolls();
    const bool targeted_metric = runtime.metric_target.value != invalid_handle;
    const bool defer_paint = targeted_metric || defer_paint_only;
    const bool text_selection_pending =
        runtime.projected_text_selection_revision != runtime.engine.ui_text_selection_revision;
    const auto active_focus = ui_active_element(runtime.engine);
    const bool suppressed_focus =
        active_focus.value != invalid_handle && active_focus == runtime.suppressed_hidden_focus &&
        runtime.engine.ui_focus_revision == runtime.suppressed_hidden_focus_revision &&
        runtime.projected_focused.value == invalid_handle;
    const bool focus_pending = !suppressed_focus && (runtime.projected_focus_revision !=
                                                         runtime.engine.ui_focus_revision ||
                                                     runtime.projected_focused != active_focus);
    const auto* active_sheet = runtime.document ? runtime.document->GetStyleSheet() : nullptr;
    const bool sheet_has_container_queries =
        active_sheet && !active_sheet->GetContainerQueryWidths().empty();
    const auto document_has_active_containers = [&]() {
        return sheet_has_container_queries && runtime.document &&
               runtime.document->HasInlineSizeContainers();
    };
    const bool allow_continuous = !targeted_metric;
    const bool defer_initial_layout = !text_selection_pending && !focus_pending;
    if (defer_initial_layout) {
        runtime.context->UpdateStyles(!defer_paint, allow_continuous);
        if (runtime.restore_stopped_animation_declarations())
            runtime.context->UpdateStyles(false, allow_continuous);
    } else {
        runtime.context->Update(!defer_paint, allow_continuous);
        if (runtime.restore_stopped_animation_declarations())
            runtime.context->Update(false, allow_continuous);
    }
    runtime.clear_morphed_transition_suppressions();
    bool root_font_changed = runtime.sync_root_font_math();
    cpu.split(cpu.sample.context, checkpoint);
    // Keep pre-layout style/focus/generated-content fixes on UpdateStyles and
    // settle layout once below (or before container-query checks on full passes).
    const bool single_pass_layout = defer_initial_layout;
    bool pre_layout_styles_dirty = false;
    const auto update_pre_layout = [&]() {
        runtime.context->UpdateStyles(false, false);
        pre_layout_styles_dirty = true;
    };
    if (runtime.sync_text_form_metrics())
        update_pre_layout();
    const UiElementHandle prev_focused = runtime.projected_focused;
    const bool focus_changed = runtime.sync_focus();
    const UiElementHandle next_focused = runtime.projected_focused;
    const bool selection_changed = runtime.sync_text_selection();
    const bool focus_within_changed = runtime.sync_focus_within();
    if (focus_changed || selection_changed || focus_within_changed)
        update_pre_layout();
    std::vector<std::uint32_t> hover_changed_indices;
    // Synchronous forced layout probes skip pointer hit-testing, so unchanged
    // elements outside the dirty set cannot change hover/active/disabled/checked
    // when focus and form controls are untouched.
    const bool hover_unchanged_probe = !tree_changed && !media_changed && !viewport_changed &&
                                       defer_paint && defer_initial_layout && !focus_changed &&
                                       !focus_within_changed && !runtime.input_pseudo_states_dirty;
    const bool localize_hover = defer_paint && !style_sheet_changed && !focus_changed &&
                                !focus_within_changed && !runtime.last_sync_was_full &&
                                !runtime.last_sync_had_form_state_dirty &&
                                !runtime.input_pseudo_states_dirty;
    // A targeted update hit-tests no pointer, so the states of its dirty elements change
    // only with an input of theirs: a text update and an inline update without one keep them.
    const bool dirty_states_unchanged =
        text_only || (inline_only && !runtime.inline_touched_interaction_state);
    bool hover_changed = false;
    if (hover_unchanged_probe) {
        hover_changed = false;
    } else if (localize_hover) {
        hover_changed =
            tree_changed && !dirty_states_unchanged
                ? runtime.sync_hover_states(&hover_changed_indices, &runtime.last_sync_dirty_roots,
                                            &runtime.last_sync_dirty_self)
                : false;
    } else {
        runtime.input_pseudo_states_dirty = false;
        hover_changed = runtime.sync_hover_states(&hover_changed_indices);
    }
    runtime.last_hover_changed = hover_changed;
    if (!single_pass_layout && pre_layout_styles_dirty && sheet_has_container_queries &&
        (had_inline_size_containers || document_has_active_containers())) {
        runtime.context->UpdateLayoutOnly(true);
        pre_layout_styles_dirty = false;
    }
    bool containers_changed = !single_pass_layout && runtime.sync_container_queries();
    bool hover_private_changed = false;
    if (containers_changed) {
        if (cpu.enabled)
            ++cpu.sample.reproject;
        // Public conditional declarations are handled by RmlUi itself. Re-run the
        // private projection so intrinsic widths and decorators observe the
        // same active selector set.
        runtime.private_style_rules_dirty = true;
        runtime.sync_tree();
        runtime.context->Update(false, allow_continuous);
        pre_layout_styles_dirty = false;
        root_font_changed = runtime.sync_root_font_math() || root_font_changed;
    } else if (hover_changed) {
        hover_private_changed = runtime.sync_hover_private_styles(hover_changed_indices);
        if (hover_private_changed) {
            if (cpu.enabled)
                ++cpu.sample.reproject;
            update_pre_layout();
            root_font_changed = runtime.sync_root_font_math() || root_font_changed;
        }
    }
    const bool localized_tree_sync = tree_changed && !media_changed && !viewport_changed &&
                                     !style_sheet_changed && !root_font_changed && !focus_changed &&
                                     !containers_changed && !hover_changed &&
                                     !runtime.last_sync_was_full;
    const bool localized_empty = localized_tree_sync && runtime.last_sync_dirty_roots.empty() &&
                                 runtime.last_sync_dirty_self.empty();
    const bool has_non_ancestor_interaction =
        (hover_changed && runtime.any_hover_has_non_ancestor) ||
        (focus_changed && runtime.any_focus_has_non_ancestor);
    const bool localized_interaction_sync =
        (hover_changed || focus_changed) && !media_changed && !viewport_changed &&
        !style_sheet_changed && !root_font_changed && !containers_changed &&
        !has_non_ancestor_interaction && (!tree_changed || !runtime.last_sync_was_full);
    std::vector<UiElementHandle> localized_roots;
    std::vector<UiElementHandle> localized_self;
    const std::vector<UiElementHandle>* dirty_handles = nullptr;
    const std::vector<UiElementHandle>* dirty_self_handles = nullptr;
    if (localized_tree_sync) {
        dirty_handles = &runtime.last_sync_dirty_roots;
        dirty_self_handles = &runtime.last_sync_dirty_self;
    } else if (localized_interaction_sync) {
        if (tree_changed) {
            localized_roots = runtime.last_sync_dirty_roots;
            localized_self = runtime.last_sync_dirty_self;
        }
        const auto add_following_siblings = [&](UiElementHandle handle) {
            if (!runtime.any_rule_uses_sibling)
                return;
            runtime.for_each_following_sibling(
                handle, [&](UiElementHandle sib) { localized_roots.push_back(sib); });
        };
        const auto add_interaction_handle = [&](UiElementHandle handle, bool include_hover,
                                                bool include_focus) {
            if (handle.value >= runtime.engine.ui_elements.size())
                return;
            const auto& rec = runtime.engine.ui_elements[handle.value];
            if (rec.retired)
                return;
            if (runtime.interaction_descendant_inv.matches_record(rec))
                localized_roots.push_back(handle);
            else
                localized_self.push_back(handle);
            // Include following siblings whenever any rule (private, generated, or decoration)
            // uses sibling combinators (+/~).
            add_following_siblings(handle);
            runtime.for_each_has_ancestor(
                handle, include_hover, include_focus,
                [&](UiElementHandle anc) {
                    localized_roots.push_back(anc);
                    add_following_siblings(anc);
                },
                [&](UiElementHandle anc) { localized_self.push_back(anc); });
        };
        for (const std::uint32_t idx : hover_changed_indices) {
            if (idx < runtime.engine.ui_elements.size()) {
                add_interaction_handle(
                    UiElementHandle{idx, runtime.engine.ui_elements[idx].generation}, true, false);
            }
        }
        if (focus_changed) {
            add_interaction_handle(prev_focused, false, true);
            if (next_focused != prev_focused)
                add_interaction_handle(next_focused, false, true);
        }
        dirty_handles = &localized_roots;
        if (!localized_self.empty())
            dirty_self_handles = &localized_self;
    }
    bool defer_svg = false;
    if (targeted_metric) {
        defer_svg = runtime.defer_non_target_svg();
    } else if (defer_paint) {
        // Keep inline SVG paint sync deferred across non-targeted synchronous layout/style
        // queries unless an SVG root or descendant has an active box/style subscription.
        if (runtime.svg_elements.empty() && !runtime.svg_elements_list_dirty) {
            defer_svg = true;
        } else {
            if (runtime.svg_elements_list_dirty)
                runtime.refresh_svg_elements();
            const auto svg_subtree_queried = [&](const auto& self, std::uint32_t index) -> bool {
                if (index >= runtime.engine.ui_elements.size())
                    return false;
                const auto& rec = runtime.engine.ui_elements[index];
                if (rec.retired)
                    return false;
                if (rec.client_rect_requested || rec.computed_style_requested)
                    return true;
                for (const UiElementHandle child : rec.children)
                    if (self(self, child.value))
                        return true;
                for (const UiElementHandle child : rec.markup_children)
                    if (self(self, child.value))
                        return true;
                return false;
            };
            defer_svg =
                std::none_of(runtime.svg_elements.begin(), runtime.svg_elements.end(),
                             [&](const UiRmlRuntime::ProjectedSvgEntry& entry) {
                                 return svg_subtree_queried(svg_subtree_queried, entry.index);
                             });
        }
    }
    const bool pure_text_localized = text_only && localized_tree_sync;
    const bool skip_subtree_decorations = pure_text_localized || localized_empty;
    // An inline update of style values that no selector, generated content, text wrapper or
    // shrink-to-fit display reads leaves those as the last update synced them.
    const bool plain_inline_styles = inline_only && !runtime.inline_touched_decoration_inputs &&
                                     !root_font_changed && !focus_changed &&
                                     !focus_within_changed && !containers_changed && !hover_changed;
    bool generated_changed = false;
    if (!skip_subtree_decorations && !plain_inline_styles &&
        (tree_changed || media_changed || viewport_changed || root_font_changed || focus_changed ||
         containers_changed ||
         (hover_changed && runtime.any_generated_rule_uses_interaction_state))) {
        generated_changed = runtime.sync_generated_content(dirty_handles, dirty_self_handles);
        if (generated_changed) {
            update_pre_layout();
            // New boxes receive their computed display in the first update.
            // A second pass creates anonymous flex text items when required.
            if (runtime.sync_generated_content(dirty_handles, dirty_self_handles))
                update_pre_layout();
        }
    }
    const bool ui_dirty = tree_changed || media_changed || viewport_changed || root_font_changed ||
                          focus_changed || hover_changed || containers_changed || generated_changed;
    std::vector<Rml::Element*> dirty_rml_roots;
    std::vector<Rml::Element*> dirty_rml_self;
    bool disjoint_rml_resolved = false;
    const auto ensure_disjoint_rml_targets = [&]() {
        if (disjoint_rml_resolved)
            return;
        disjoint_rml_resolved = true;
        runtime.resolve_disjoint_rml_targets(dirty_handles, dirty_self_handles, dirty_rml_roots,
                                             dirty_rml_self);
    };
    bool post_decorations_changed = false;
    if (ui_dirty && !skip_subtree_decorations) {
        const bool skip_text_wrappers =
            plain_inline_styles ||
            (inline_only && !runtime.inline_touched_layout && !generated_changed &&
             !media_changed && !viewport_changed && !root_font_changed && !focus_changed &&
             !hover_changed && !containers_changed);
        if (!skip_text_wrappers && runtime.sync_text_wrappers(dirty_handles, dirty_self_handles))
            post_decorations_changed = true;
        if (defer_paint) {
            runtime.deferred_paint_control_scheme.mark(dirty_handles, dirty_self_handles);
            if (!single_pass_layout) {
                ensure_disjoint_rml_targets();
                if (runtime.sync_control_states(dirty_handles ? &dirty_rml_roots : nullptr,
                                                dirty_self_handles ? &dirty_rml_self : nullptr,
                                                false))
                    post_decorations_changed = true;
            }
        } else if (runtime.deferred_paint_control_scheme.active) {
            runtime.deferred_paint_control_scheme.mark(dirty_handles, dirty_self_handles);
            if (runtime.flush_deferred_control_scheme())
                post_decorations_changed = true;
        } else {
            ensure_disjoint_rml_targets();
            if (runtime.sync_control_states(dirty_handles ? &dirty_rml_roots : nullptr,
                                            dirty_self_handles ? &dirty_rml_self : nullptr, true))
                post_decorations_changed = true;
        }
    } else if (!defer_paint && runtime.deferred_paint_control_scheme.active) {
        if (runtime.flush_deferred_control_scheme())
            post_decorations_changed = true;
    }
    if (runtime.select_top_layer.sync(*runtime.context))
        post_decorations_changed = true;
    if (media_changed || viewport_changed || generated_changed || containers_changed ||
        ((focus_changed || hover_changed) && runtime.sheet_has_interaction_text_gradient)) {
        runtime.invalidate_gradient_text();
    }
    // Sync the SVG computed styles and the gradient text, or leave them to the deferred paint.
    const auto sync_deferred_paint = [&](bool& changed) {
        if (defer_svg) {
            runtime.check_percentage_svg_viewports();
            runtime.deferred_paint_svg = true;
        } else {
            runtime.deferred_paint_svg = false;
            if (runtime.sync_svg_computed_styles())
                changed = true;
        }
        if (defer_paint) {
            if (runtime.sheet_has_text_gradient || runtime.inline_has_text_gradient ||
                !runtime.gradient_text.empty() || !runtime.gradient_text_hosts.empty())
                runtime.deferred_paint_gradient_refresh = true;
        } else {
            runtime.deferred_paint_gradient_refresh = false;
            if (runtime.refresh_gradient_text())
                changed = true;
        }
    };
    if (ui_dirty && !pure_text_localized) {
        sync_deferred_paint(post_decorations_changed);
    } else if (!defer_paint) {
        if (runtime.deferred_paint_svg) {
            runtime.deferred_paint_svg = false;
            if (runtime.sync_svg_computed_styles())
                post_decorations_changed = true;
        }
        if (runtime.deferred_paint_gradient_refresh) {
            runtime.deferred_paint_gradient_refresh = false;
            if (runtime.refresh_gradient_text())
                post_decorations_changed = true;
        }
    } else if (!defer_svg && runtime.deferred_paint_svg) {
        runtime.deferred_paint_svg = false;
        if (runtime.sync_svg_computed_styles())
            post_decorations_changed = true;
    }
    bool background_changed = false;
    if (defer_paint) {
        runtime.background_styles.clear_changed_transforms();
        if (ui_dirty && !skip_subtree_decorations) {
            runtime.deferred_paint_backgrounds.mark(dirty_handles, dirty_self_handles);
            if (!plain_inline_styles &&
                (runtime.sheet_has_absolute_inline || runtime.inline_has_absolute_inline ||
                 runtime.background_styles.has_applied_display())) {
                ensure_disjoint_rml_targets();
                background_changed = runtime.background_styles.sync_layout_only(
                    *runtime.document, dirty_handles ? &dirty_rml_roots : nullptr,
                    dirty_self_handles ? &dirty_rml_self : nullptr);
            }
        }
    } else if (runtime.deferred_paint_backgrounds.active) {
        if (ui_dirty && !skip_subtree_decorations)
            runtime.deferred_paint_backgrounds.mark(dirty_handles, dirty_self_handles);
        background_changed = runtime.flush_deferred_backgrounds();
    } else {
        if (dirty_handles && !skip_subtree_decorations) {
            ensure_disjoint_rml_targets();
            background_changed = runtime.background_styles.sync_subtrees(
                dirty_rml_roots, dirty_self_handles ? &dirty_rml_self : nullptr, false, true);
        } else {
            background_changed = runtime.background_styles.sync(
                *runtime.document, ui_dirty && !skip_subtree_decorations, false, true);
        }
    }
    const bool background_layout_changed =
        background_changed && runtime.background_styles.last_sync_changed_layout();
    const bool check_containers = sheet_has_container_queries &&
                                  (had_inline_size_containers || document_has_active_containers());
    const bool deferred_layout = single_pass_layout || pre_layout_styles_dirty;
    if (post_decorations_changed || background_layout_changed ||
        (background_changed && deferred_layout))
        runtime.context->Update(false, allow_continuous);
    else if (background_changed)
        runtime.context->UpdateStyles(false, false);
    else if (deferred_layout)
        runtime.context->UpdateLayoutOnly(check_containers);
    bool deferred_containers_changed = false;
    if ((deferred_layout || post_decorations_changed || background_layout_changed) &&
        check_containers && runtime.sync_container_queries()) {
        deferred_containers_changed = true;
        containers_changed = true;
        if (cpu.enabled)
            ++cpu.sample.reproject;
        runtime.private_style_rules_dirty = true;
        runtime.sync_tree();
        runtime.context->UpdateStyles(false, false);
        root_font_changed = runtime.sync_root_font_math() || root_font_changed;
        runtime.invalidate_gradient_text();
        if (runtime.sync_generated_content(nullptr, nullptr)) {
            runtime.context->UpdateStyles(false, false);
            if (runtime.sync_generated_content(nullptr, nullptr))
                runtime.context->UpdateStyles(false, false);
        }
        bool post_cq_changed = runtime.sync_text_wrappers(nullptr, nullptr);
        if (runtime.sync_control_states(nullptr, nullptr, !defer_paint))
            post_cq_changed = true;
        if (defer_paint) {
            runtime.deferred_paint_control_scheme.mark(nullptr, nullptr);
            runtime.deferred_paint_backgrounds.mark(nullptr, nullptr);
        } else {
            runtime.deferred_paint_control_scheme.clear();
            runtime.deferred_paint_backgrounds.clear();
        }
        sync_deferred_paint(post_cq_changed);
        if (defer_paint) {
            if (runtime.sheet_has_absolute_inline || runtime.inline_has_absolute_inline ||
                runtime.background_styles.has_applied_display()) {
                if (runtime.background_styles.sync_layout_only(*runtime.document, nullptr, nullptr))
                    post_cq_changed = true;
            }
        } else if (runtime.background_styles.sync(*runtime.document, true, false, true)) {
            post_cq_changed = true;
        }
        if (post_cq_changed)
            runtime.context->Update(false, allow_continuous);
        else
            runtime.context->UpdateLayoutOnly(true);
    }
    const bool need_post_layout_scrollbars = runtime.sheet_has_scrollbar_style ||
                                             runtime.inline_has_scrollbar_style ||
                                             runtime.has_styled_scrollbars;
    if ((deferred_layout || deferred_containers_changed) && need_post_layout_scrollbars &&
        (ui_dirty || pre_layout_styles_dirty || deferred_containers_changed) &&
        (!skip_subtree_decorations || deferred_containers_changed)) {
        const bool full_scrollbars = deferred_containers_changed;
        if (!full_scrollbars)
            ensure_disjoint_rml_targets();
        // Scrollbar pseudo-classes depend on layout-generated scrollbars.
        if (runtime.sync_control_states(
                !full_scrollbars && dirty_handles ? &dirty_rml_roots : nullptr,
                !full_scrollbars && dirty_self_handles ? &dirty_rml_self : nullptr, false)) {
            runtime.context->Update(false, allow_continuous);
        }
    }
    const bool canvas_layout_changed = std::exchange(runtime.canvas_layout_changed, false);
    const bool inline_non_layout = inline_only && !runtime.inline_touched_layout;
    const bool layout_changed = canvas_layout_changed || (tree_changed && !inline_non_layout) ||
                                viewport_changed || root_font_changed || media_changed ||
                                generated_changed || containers_changed || hover_private_changed;
    const bool intrinsic_changed =
        runtime.any_intrinsic_dirty || canvas_layout_changed || viewport_changed ||
        root_font_changed || media_changed || generated_changed || containers_changed ||
        (tree_changed && !text_only && (!inline_only || runtime.inline_touched_intrinsic));
    cpu.split(cpu.sample.decorations, checkpoint);
    if (intrinsic_changed)
        runtime.update_intrinsic_widths();
    cpu.split(cpu.sample.intrinsic, checkpoint);
    // Scrolling needs the settled layout; client rectangles then report the scrolled boxes.
    const bool scrolled = runtime.sync_scroll_requests();
    if (scrolled)
        runtime.context->Update(false);
    // For targeted metric queries, resolve custom transform-origin expressions on
    // transformed ancestors before capturing client rects (covering both layout changes and
    // follow-up probes under different ancestors while deferred origins remain pending).
    // For non-targeted deferred queries, resolve all custom transform-origins before rects/hit tests.
    // TransformOrigin only dirties transform state, never layout.
    if (targeted_metric && !runtime.custom_transform_origin_indices.empty() &&
        (layout_changed || (inline_only && runtime.inline_touched_transform) ||
         runtime.deferred_paint_transform_origins)) {
        runtime.deferred_paint_transform_origins = true;
        bool origins_resolved = runtime.sync_transform_origins_for_ancestors(runtime.metric_target);
        for (const UiElementHandle extra : runtime.metric_batch) {
            if (runtime.sync_transform_origins_for_ancestors(extra))
                origins_resolved = true;
        }
        if (origins_resolved)
            runtime.context->UpdateStyles(false);
    } else if (defer_paint && !targeted_metric &&
               !runtime.custom_transform_origin_indices.empty() &&
               (layout_changed || focus_changed ||
                (inline_only && runtime.inline_touched_transform) ||
                runtime.deferred_paint_transform_origins)) {
        runtime.deferred_paint_transform_origins = false;
        if (runtime.sync_transform_origins())
            runtime.context->UpdateStyles(false);
    }
    const bool has_scroll_events = !runtime.scrolled_elements.empty();
    if (!targeted_metric)
        runtime.ensure_connected_indices_clean();
    const bool localized_metric_only = !layout_changed && !scrolled && !has_scroll_events &&
                                       (hover_changed || focus_changed || inline_non_layout);
    std::vector<UiElementHandle> metric_roots_merged;
    const std::vector<UiElementHandle>* metric_dirty_roots = dirty_handles;
    if (localized_metric_only && inline_non_layout &&
        !runtime.last_sync_dirty_metric_roots.empty()) {
        if (dirty_handles && !dirty_handles->empty()) {
            metric_roots_merged = *dirty_handles;
            metric_roots_merged.insert(metric_roots_merged.end(),
                                       runtime.last_sync_dirty_metric_roots.begin(),
                                       runtime.last_sync_dirty_metric_roots.end());
            metric_dirty_roots = &metric_roots_merged;
        } else {
            metric_dirty_roots = &runtime.last_sync_dirty_metric_roots;
        }
    }
    runtime.sync_client_rects(layout_changed || scrolled || has_scroll_events ||
                                  ((hover_changed || focus_changed || inline_non_layout) &&
                                   !metric_dirty_roots && !dirty_self_handles),
                              localized_metric_only ? metric_dirty_roots : nullptr,
                              localized_metric_only ? dirty_self_handles : nullptr);
    if (has_scroll_events && !defer_scroll_dispatch)
        runtime.dispatch_scrolled_elements();
    cpu.split(cpu.sample.rectangles, checkpoint);
    bool outlines_changed = false;
    bool origins_changed = false;
    const bool inline_outline_or_origin =
        inline_only && (runtime.inline_touched_outline || runtime.inline_touched_transform);
    const bool need_outlines_or_origins =
        layout_changed || focus_changed || hover_private_changed || inline_outline_or_origin ||
        (!defer_paint &&
         (runtime.deferred_paint_outlines.active || runtime.deferred_paint_transform_origins));
    if (need_outlines_or_origins) {
        if (defer_paint) {
            runtime.deferred_paint_outlines.mark(dirty_handles, dirty_self_handles);
            runtime.deferred_paint_outlines_styles_changed =
                runtime.deferred_paint_outlines_styles_changed || focus_changed ||
                generated_changed;
            if (targeted_metric && !runtime.custom_transform_origin_indices.empty())
                runtime.deferred_paint_transform_origins = true;
        } else {
            const bool deferred_styles =
                std::exchange(runtime.deferred_paint_outlines_styles_changed, false);
            const bool styles_changed = focus_changed || generated_changed || deferred_styles;
            // Full sync_tree() already populates projected.outline / outline_offset;
            // only re-evaluate outline rules when post-tree focus/generated states changed.
            if (runtime.deferred_paint_outlines.active) {
                if (layout_changed || focus_changed || hover_private_changed ||
                    inline_outline_or_origin)
                    runtime.deferred_paint_outlines.mark(dirty_handles, dirty_self_handles);
                outlines_changed = runtime.flush_deferred_outlines(styles_changed);
            } else {
                outlines_changed =
                    runtime.sync_outlines(styles_changed, dirty_handles, dirty_self_handles);
            }
            const bool flush_origins =
                std::exchange(runtime.deferred_paint_transform_origins, false);
            if (layout_changed || focus_changed || hover_private_changed ||
                inline_outline_or_origin || flush_origins)
                origins_changed = runtime.sync_transform_origins();
        }
        if (outlines_changed)
            runtime.context->Update(false);
        else if (origins_changed)
            runtime.context->UpdateStyles(false);
    }
    bool gradient_changed = false;
    if (defer_paint) {
        if (!runtime.gradient_text.empty())
            runtime.deferred_paint_gradient_update = true;
    } else if (runtime.deferred_paint_gradient_update || !runtime.gradient_text.empty()) {
        runtime.deferred_paint_gradient_update = false;
        gradient_changed = runtime.update_gradient_text();
        if (gradient_changed)
            runtime.context->Update(false);
    }
    runtime.last_update_mutated = ui_dirty || background_changed || outlines_changed ||
                                  !runtime.background_styles.transform_changes().empty() ||
                                  scrolled || has_scroll_events || canvas_layout_changed ||
                                  gradient_changed || runtime.last_metrics_changed;
    cpu.split(cpu.sample.outlines, checkpoint);
#if BBLITE_HAS_DOM_INPUT
    if (!defer_scroll_dispatch && (runtime.last_update_mutated || layout_changed || animated ||
                                   runtime.context->HasVisibleActiveAnimations()))
        refresh_dom_mouse_hover(runtime.engine);
#endif
}

void update_ui_rml_runtime(UiRmlRuntime& runtime, std::uint32_t width, std::uint32_t height,
                           bool defer_scroll_dispatch) {
    update_ui_rml_runtime_deferred_paint(runtime, width, height, defer_scroll_dispatch, false);
}

bool UiRmlRuntime::flush_deferred_control_scheme() {
    bool changed = false;
    if (deferred_paint_control_scheme.full) {
        changed = sync_control_states(nullptr, nullptr, true);
    } else {
        std::vector<Rml::Element*> flush_roots;
        std::vector<Rml::Element*> flush_self;
        resolve_disjoint_rml_targets(&deferred_paint_control_scheme.roots,
                                     &deferred_paint_control_scheme.self, flush_roots, flush_self);
        changed = sync_control_states(&flush_roots, &flush_self, true);
    }
    deferred_paint_control_scheme.clear();
    return changed;
}

bool UiRmlRuntime::flush_deferred_backgrounds() {
    bool changed = false;
    if (deferred_paint_backgrounds.full) {
        changed = background_styles.sync(*document, true, false, true);
    } else {
        std::vector<Rml::Element*> flush_roots;
        std::vector<Rml::Element*> flush_self;
        resolve_disjoint_rml_targets(&deferred_paint_backgrounds.roots,
                                     &deferred_paint_backgrounds.self, flush_roots, flush_self);
        changed = background_styles.sync_subtrees(flush_roots, &flush_self, false, true);
    }
    deferred_paint_backgrounds.clear();
    return changed;
}

bool UiRmlRuntime::flush_deferred_outlines(bool styles_changed) {
    const auto* outline_dirty =
        deferred_paint_outlines.full ? nullptr : &deferred_paint_outlines.roots;
    const auto* outline_self = outline_dirty ? &deferred_paint_outlines.self : nullptr;
    const bool changed = sync_outlines(styles_changed, outline_dirty, outline_self);
    deferred_paint_outlines.clear();
    return changed;
}

bool UiRmlRuntime::flush_deferred_paint() {
    ensure_connected_indices_clean();
    bool layout_changed = false;
    bool style_changed = false;
    if (deferred_paint_control_scheme.active && flush_deferred_control_scheme())
        layout_changed = true;
    if (deferred_paint_svg) {
        deferred_paint_svg = false;
        if (sync_svg_computed_styles())
            layout_changed = true;
    }
    if (deferred_paint_gradient_refresh) {
        deferred_paint_gradient_refresh = false;
        if (refresh_gradient_text())
            layout_changed = true;
    }
    if (deferred_paint_backgrounds.active) {
        if (flush_deferred_backgrounds()) {
            if (background_styles.last_sync_changed_layout())
                layout_changed = true;
            else
                style_changed = true;
        }
    } else if (background_styles.has_deferred_decorators()) {
        if (background_styles.flush_deferred_decorators()) {
            if (background_styles.last_sync_changed_layout())
                layout_changed = true;
            else
                style_changed = true;
        }
    }
    if (deferred_paint_outlines.active) {
        const bool styles_changed = std::exchange(deferred_paint_outlines_styles_changed, false);
        if (flush_deferred_outlines(styles_changed))
            layout_changed = true;
    }
    if (deferred_paint_transform_origins) {
        deferred_paint_transform_origins = false;
        if (sync_transform_origins())
            style_changed = true;
    }
    if (layout_changed)
        context->Update(false);
    else if (style_changed)
        context->UpdateStyles(false, false);
    bool gradient_changed = false;
    if (deferred_paint_gradient_update) {
        deferred_paint_gradient_update = false;
        if (update_gradient_text()) {
            gradient_changed = true;
            context->Update(false);
        }
    }
    return layout_changed || style_changed || gradient_changed;
}

const std::vector<std::uint32_t>& ui_rml_connected_indices(UiRmlRuntime& runtime) {
    runtime.ensure_connected_indices_clean();
    return runtime.connected_indices;
}

void set_ui_rml_metric_target(UiRmlRuntime& runtime, UiElementHandle target, bool force_all,
                              std::span<const UiElementHandle> batch) {
    runtime.metric_target = target;
    runtime.metric_batch.assign(batch.begin(), batch.end());
    runtime.force_all_client_rects = force_all;
}

void set_ui_rml_lazy_client_rects(UiRmlRuntime& runtime, bool enabled) {
    runtime.lazy_client_rects = enabled;
}

void set_ui_rml_dirty_indices(UiRmlRuntime& runtime, const std::vector<std::uint32_t>* indices,
                              std::uint64_t previous_revision) {
    if (indices && runtime.projected_revision != ~std::uint64_t{0} &&
        runtime.projected_revision == previous_revision) {
        runtime.pending_dirty_indices = *indices;
        runtime.pending_dirty_revision = runtime.engine.ui_revision;
        runtime.pending_dirty_indices_valid = true;
    } else {
        runtime.pending_dirty_indices_valid = false;
    }
}

bool ui_rml_last_hover_changed(const UiRmlRuntime& runtime) { return runtime.last_hover_changed; }

bool ui_rml_last_sync_pruned(const UiRmlRuntime& runtime) { return runtime.last_sync_pruned; }

const std::vector<std::uint32_t>& ui_rml_metric_indices(const UiRmlRuntime& runtime) {
    return runtime.last_metrics_full ? runtime.connected_indices : runtime.tracked_metric_indices;
}

bool ui_rml_last_metrics_changed(const UiRmlRuntime& runtime) {
    return runtime.last_metrics_changed;
}

bool ui_rml_last_mutated(const UiRmlRuntime& runtime) { return runtime.last_update_mutated; }

double ui_rml_next_update_delay(const UiRmlRuntime& runtime) {
    return runtime.context ? runtime.context->GetNextUpdateDelay()
                           : std::numeric_limits<double>::infinity();
}

bool ui_rml_has_visible_animation(const UiRmlRuntime& runtime) {
    return runtime.context && runtime.context->HasVisibleActiveAnimations();
}

const UiRenderFrame& cached_ui_rml_frame(const UiRmlRuntime& runtime) {
    return runtime.render_interface.frame;
}

bool ui_rml_last_frame_unchanged(const UiRmlRuntime& runtime) {
    return runtime.render_interface.last_frame_unchanged;
}

void dispatch_ui_rml_scrolls(UiRmlRuntime& runtime) { runtime.dispatch_scrolled_elements(); }

} // namespace pal
} // namespace bbl
