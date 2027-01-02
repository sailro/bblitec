#pragma once

#include "pal_ui_style_properties.hpp"
#include <RmlUi/Core/Element.h>
#include <RmlUi/Core/PropertyDefinition.h>
#include <RmlUi/Core/PropertySpecification.h>
#include <RmlUi/Core/StyleSheetSpecification.h>
#include <RmlUi/Core/Transform.h>
#include <bblite/js_data.hpp>
#include <cctype>
#include <functional>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {

/**
 * `visit(element)` for each of `roots` and every element under it, then for each of
 * `self_elements` alone, or for all of `document` when neither list is given. Text is skipped;
 * `internal` includes the elements RmlUi adds to a control.
 */
template <typename Visit>
void visit_ui_elements(Rml::Element& document, const std::vector<Rml::Element*>* roots,
                       const std::vector<Rml::Element*>* self_elements, bool internal,
                       const Visit& visit) {
    const auto walk = [&](const auto& self, Rml::Element& element) -> void {
        visit(element);
        for (int index = 0; index < element.GetNumChildren(internal); ++index) {
            auto* child = element.GetChild(index);
            if (!rmlui_dynamic_cast<Rml::ElementText*>(child))
                self(self, *child);
        }
    };
    if (!roots && !self_elements)
        walk(walk, document);
    if (roots)
        for (Rml::Element* root : *roots)
            if (root)
                walk(walk, *root);
    if (self_elements)
        for (Rml::Element* element : *self_elements)
            if (element)
                visit(*element);
}

inline void register_ui_background_properties() {
    Rml::StyleSheetSpecification::RegisterProperty("bbl-zero-clip", "0", false).AddParser("number");
    // The image longhands the PAL paints as a decorator, at their CSS initial values; the cascade
    // resolves their CSS-wide keywords (RmlUi patch 0066).
    for (const auto& [name, initial] :
         {std::pair{"bbl-background-image", "none"}, std::pair{"bbl-background-size", "auto"},
          std::pair{"bbl-background-repeat", "repeat"},
          std::pair{"bbl-background-origin", "padding-box"},
          std::pair{"bbl-background-attachment", "scroll"}, std::pair{"mask", "none"},
          std::pair{"-webkit-mask", "none"}, std::pair{"bbl-mask-image", "none"},
          std::pair{"mask-size", "auto"}, std::pair{"-webkit-mask-size", "auto"},
          std::pair{"mask-position", "0% 0%"}, std::pair{"-webkit-mask-position", "0% 0%"},
          std::pair{"mask-repeat", "repeat"}, std::pair{"-webkit-mask-repeat", "repeat"}})
        Rml::StyleSheetSpecification::RegisterProperty(name, initial, false).AddParser("string");
    // The position's two offsets, which animations interpolate, set through the shorthand once
    // the projection gives it both (ui_background_offsets).
    for (const char* axis : {"bbl-background-position-x", "bbl-background-position-y"})
        Rml::StyleSheetSpecification::RegisterProperty(axis, "0%", false)
            .AddParser("length_percent");
    Rml::StyleSheetSpecification::RegisterShorthand(
        "bbl-background-position", "bbl-background-position-x, bbl-background-position-y",
        Rml::ShorthandType::FallThrough);
}

/** The element's background position as its two offsets. */
inline Rml::String ui_background_position(Rml::Element& element) {
    return element.GetProperty("bbl-background-position-x")->ToString() + " " +
           element.GetProperty("bbl-background-position-y")->ToString();
}

/**
 * A background position as the two offsets a sized decorator layer takes: keywords as
 * percentages, a single value centring the other axis (CSS Backgrounds 3 `<bg-position>`).
 */
inline Rml::String ui_background_offsets(std::string_view position) {
    std::vector<std::string> tokens;
    int depth = 0;
    for (const char character : position) {
        if (character == '(')
            ++depth;
        else if (character == ')')
            --depth;
        if (depth == 0 && std::isspace(static_cast<unsigned char>(character))) {
            if (!tokens.empty() && !tokens.back().empty())
                tokens.emplace_back();
            continue;
        }
        if (tokens.empty())
            tokens.emplace_back();
        tokens.back().push_back(js::ascii_lower(character));
    }
    if (!tokens.empty() && tokens.back().empty())
        tokens.pop_back();
    if (tokens.empty() || tokens.size() > 2)
        throw std::runtime_error("Unrepresented UI background position: " + std::string(position));
    if (tokens.size() == 1) {
        // A CSS-wide keyword applies to both axes through the shorthand parser.
        if (Rml::PropertySpecification::ParseCssWideKeyword(tokens.front()) !=
            Rml::PropertySpecification::CssWideKeyword::None)
            return tokens.front();
        tokens.emplace_back("center");
    }
    if (tokens[0] == "top" || tokens[0] == "bottom" || tokens[1] == "left" || tokens[1] == "right")
        std::swap(tokens[0], tokens[1]);
    const auto offset = [](const std::string& token, std::string_view start,
                           std::string_view end) -> std::string {
        return token == "center" ? "50%" : token == start ? "0%" : token == end ? "100%" : token;
    };
    return offset(tokens[0], "left", "right") + " " + offset(tokens[1], "top", "bottom");
}

/** Whether an image function at `offset` is a gradient, ending at the returned index. */
inline std::optional<std::size_t> ui_background_gradient_at(std::string_view value,
                                                            std::size_t offset) {
    std::string name;
    std::size_t open = offset;
    for (; open < value.size() && value[open] != '(' && value[open] != ' ' && value[open] != ',';
         ++open)
        name += static_cast<char>(std::tolower(static_cast<unsigned char>(value[open])));
    if (open == value.size() || value[open] != '(')
        return std::nullopt;
    if (name.starts_with("repeating-"))
        name.erase(0, 10);
    if (name != "linear-gradient" && name != "radial-gradient" && name != "conic-gradient")
        return std::nullopt;
    int depth = 0;
    for (std::size_t index = open; index < value.size(); ++index) {
        if (value[index] == '(')
            ++depth;
        else if (value[index] == ')' && --depth == 0)
            return index + 1;
    }
    return std::nullopt;
}

/** A cascaded image led by a gradient is RmlUi decorator text; a raster image is a path. */
inline bool ui_background_gradient(std::string_view image) {
    const auto start = image.find_first_not_of(" \t\r\n");
    return start != std::string_view::npos && ui_background_gradient_at(image, start).has_value();
}

/** Recognize plain gradient layers. For a border-box repeat, emit each tile in padding-box coordinates. */
inline bool ui_background_gradient_layers(std::string_view value, std::string* tiled = nullptr) {
    std::size_t index = 0;
    for (;;) {
        index = value.find_first_not_of(" \t\r\n", index);
        if (index == std::string_view::npos)
            return false;
        const auto end = ui_background_gradient_at(value, index);
        if (!end)
            return false;
        if (tiled) {
            if (!tiled->empty())
                *tiled += ',';
            *tiled += value.substr(index, *end - index);
            *tiled += " border-box repeat / 100% 100% / 0% 0% / padding-box";
        }
        index = value.find_first_not_of(" \t\r\n", *end);
        if (index == std::string_view::npos)
            return true;
        if (value[index] != ',')
            return false;
        ++index;
    }
}

struct UiBackgroundUrlLayer {
    std::string image;
    std::string position = "0% 0%";
    std::string size = "auto";
    std::string repeat = "repeat";
    std::string color = "transparent";
};

/** Parses a single URL layer with the caller's defaults for omitted values. */
inline std::optional<UiBackgroundUrlLayer>
ui_background_url_layer(std::string_view value, UiBackgroundUrlLayer layer = {}) {
    std::vector<std::string> tokens;
    std::string current;
    int depth = 0;
    char quote = 0;
    auto flush = [&] {
        if (!current.empty()) {
            tokens.push_back(std::move(current));
            current.clear();
        }
    };
    for (std::size_t i = 0; i < value.size(); ++i) {
        const char ch = value[i];
        if (quote != 0) {
            current.push_back(ch);
            if (ch == '\\' && i + 1 < value.size())
                current.push_back(value[++i]);
            else if (ch == quote)
                quote = 0;
            continue;
        }
        if (ch == '"' || ch == '\'') {
            quote = ch;
            current.push_back(ch);
            continue;
        }
        if (ch == '(') {
            ++depth;
            current.push_back(ch);
            continue;
        }
        if (ch == ')') {
            if (depth == 0)
                return std::nullopt;
            --depth;
            current.push_back(ch);
            continue;
        }
        if (depth == 0) {
            if (ch == ',')
                return std::nullopt;
            if (ch == '/') {
                flush();
                tokens.emplace_back("/");
                continue;
            }
            if (std::isspace(static_cast<unsigned char>(ch))) {
                flush();
                continue;
            }
        }
        current.push_back(ch);
    }
    if (quote != 0 || depth != 0)
        return std::nullopt;
    flush();

    bool found_url = false;
    bool after_slash = false;
    std::vector<std::string> pos_tokens;
    std::vector<std::string> size_tokens;
    const auto is_length_or_pct = [](std::string_view lower) {
        if (lower.empty())
            return false;
        const char c = lower.front();
        return (c >= '0' && c <= '9') || c == '.' || c == '+' || c == '-' ||
               lower.starts_with("calc(") || lower.starts_with("min(") ||
               lower.starts_with("max(") || lower.starts_with("clamp(");
    };
    const auto is_pos_keyword = [](std::string_view lower) {
        return lower == "left" || lower == "right" || lower == "top" || lower == "bottom" ||
               lower == "center";
    };
    for (const std::string& token : tokens) {
        const std::string lower = js::string_lower(token);
        if (lower.starts_with("url(") && token.back() == ')') {
            if (found_url)
                return std::nullopt;
            std::string_view inner(token.data() + 4, token.size() - 5);
            while (!inner.empty() && std::isspace(static_cast<unsigned char>(inner.front())))
                inner.remove_prefix(1);
            while (!inner.empty() && std::isspace(static_cast<unsigned char>(inner.back())))
                inner.remove_suffix(1);
            if (inner.size() >= 2 && ((inner.front() == '"' && inner.back() == '"') ||
                                      (inner.front() == '\'' && inner.back() == '\''))) {
                inner.remove_prefix(1);
                inner.remove_suffix(1);
            }
            if (inner.empty())
                return std::nullopt;
            layer.image = std::string(inner);
            found_url = true;
            after_slash = false;
            continue;
        }
        if (token == "/") {
            if (pos_tokens.empty() || after_slash)
                return std::nullopt;
            after_slash = true;
            continue;
        }
        if (lower == "no-repeat" || lower == "repeat" || lower == "repeat-x" ||
            lower == "repeat-y" || lower == "space" || lower == "round") {
            layer.repeat = (lower == "no-repeat") ? "no-repeat" : "repeat";
            after_slash = false;
            continue;
        }
        if (lower == "scroll" || lower == "fixed" || lower == "local" || lower == "border-box" ||
            lower == "padding-box" || lower == "content-box") {
            after_slash = false;
            continue;
        }
        if (after_slash) {
            if (lower == "cover" || lower == "contain" || lower == "auto" ||
                is_length_or_pct(lower)) {
                size_tokens.push_back(lower);
                if (lower == "cover" || lower == "contain" || size_tokens.size() == 2)
                    after_slash = false;
                continue;
            }
            after_slash = false;
        }
        if (pos_tokens.size() < 2 && (is_pos_keyword(lower) || is_length_or_pct(lower))) {
            pos_tokens.push_back(token);
            continue;
        }
        if (layer.color != "transparent")
            return std::nullopt;
        layer.color = token;
    }
    if (!found_url)
        return std::nullopt;
    if (!pos_tokens.empty()) {
        std::string pos = pos_tokens[0];
        if (pos_tokens.size() == 2)
            pos += " " + pos_tokens[1];
        layer.position = ui_background_offsets(pos);
    }
    if (!size_tokens.empty()) {
        layer.size = size_tokens[0];
        if (size_tokens.size() == 2)
            layer.size += " " + size_tokens[1];
    }
    return layer;
}

/** One PAL-owned override restores the live stylesheet and source inline value on removal. */
struct UiScopedStyleProperty {
    std::optional<Rml::Property> original, applied;
    Rml::String spelling;

    bool set(Rml::Element& element, Rml::PropertyId id, const std::optional<Rml::Property>& next) {
        const auto& properties = element.GetLocalStyleProperties();
        const auto found = properties.find(id);
        const std::optional<Rml::Property> current =
            found == properties.end() ? std::nullopt : std::optional<Rml::Property>{found->second};
        if (!applied || current != applied)
            original = current;
        if (!next) {
            if (!applied)
                return false;
            if (original)
                element.SetProperty(id, *original);
            else
                element.RemoveProperty(id);
            applied.reset();
            spelling.clear();
            return true;
        }
        if (current == next) {
            applied = next;
            return false;
        }
        element.SetProperty(id, *next);
        applied = next;
        return true;
    }

    bool set_string(Rml::Element& element, const char* name,
                    const std::optional<Rml::String>& next) {
        const auto* definition = Rml::StyleSheetSpecification::GetProperty(name);
        if (!next)
            return set(element, definition->GetId(), std::nullopt);
        if (applied && spelling == *next)
            return set(element, definition->GetId(), applied);
        Rml::Property property;
        if (!definition->ParseValue(property, *next))
            throw std::runtime_error("Invalid native UI projection for " + Rml::String{name} +
                                     ": " + *next);
        spelling = *next;
        return set(element, definition->GetId(), property);
    }
};

struct UiMaskDecoratorParts {
    Rml::String decorator;
    Rml::String source;
};

/** Paint the alpha of one image in the element's background colour. */
inline UiMaskDecoratorParts ui_mask_decorator_parts(std::string_view value, Rml::Colourb tint) {
    UiBackgroundUrlLayer defaults;
    defaults.position = "50% 50%";
    defaults.repeat = "no-repeat";
    const auto layer = ui_background_url_layer(value, std::move(defaults));
    if (!layer)
        throw std::runtime_error("A retained UI mask requires a single URL.");
    const auto mode = layer->size == "cover" || layer->size == "contain" ? layer->size
                      : layer->repeat == "repeat"                        ? "repeat"
                                                                         : "contain";
    Rml::String source = "bbl-mask://" + std::to_string(tint.red) + "," +
                         std::to_string(tint.green) + "," + std::to_string(tint.blue) + "," +
                         std::to_string(tint.alpha) + "/" + layer->image;
    Rml::String decorator =
        "image(\"" + source + "\" " + mode + " " + layer->position + ") padding-box";
    return {std::move(decorator), std::move(source)};
}

struct UiBackgroundElementState {
    Rml::ObserverPtr<Rml::Element> element;
    UiScopedStyleProperty image, opacity, pointer_events, display;
    Rml::TransformPtr transform;
    float scale = 1;
    bool decorator_deferred = false;
    bool was_zero_clipped = false;
    bool was_display_none = false;
    bool was_visibility_hidden = false;
    bool mask_cache_valid = false;
    Rml::String last_mask;
    Rml::Colourb last_mask_tint{};
};

/** Bound image backgrounds and zero-area clipping retain CSS layout. */
class UiBackgroundStyles {
public:
    void set_predecode_hook(std::function<void(std::span<const Rml::String>)> predecode) {
        predecode_images = std::move(predecode);
    }

    void clear() {
        changed_transforms.clear();
        states.clear();
        dynamic_elements.clear();
        dynamic_element_index.clear();
        deferred_decorator_elements.clear();
        pending_image_decorators.clear();
        predecode_images = {};
        ids_ready = false;
        any_display_applied = false;
        last_layout_changed = false;
    }
    const auto& transform_changes() const { return changed_transforms; }
    bool has_deferred_decorators() const { return !deferred_decorator_elements.empty(); }
    bool last_sync_changed_layout() const noexcept { return last_layout_changed; }

    bool flush_deferred_decorators() {
        last_layout_changed = false;
        if (deferred_decorator_elements.empty())
            return false;
        ensure_ids();
        bool changed = flush_deferred_decorators_inner(false);
        commit_pending_image_decorators(changed);
        return changed;
    }

    bool sync(Rml::Element& document, bool full_walk = true, bool defer_decorators = false,
              bool should_prune = true) {
        changed_transforms.clear();
        last_layout_changed = false;
        if (!full_walk && dynamic_elements.empty() &&
            (defer_decorators || deferred_decorator_elements.empty()))
            return false;
        ensure_ids();
        bool changed = false;
        if (full_walk) {
            dynamic_elements.clear();
            dynamic_element_index.clear();
            visit_subtree(document, false, false, changed, defer_decorators);
            if (!defer_decorators)
                changed = flush_deferred_decorators_inner(changed);
            commit_pending_image_decorators(changed);
            if (should_prune)
                prune();
        } else {
            sync_dynamic(changed, defer_decorators);
            if (!defer_decorators)
                changed = flush_deferred_decorators_inner(changed);
            commit_pending_image_decorators(changed);
        }
        return changed;
    }

    bool sync_subtrees(const std::vector<Rml::Element*>& roots,
                       const std::vector<Rml::Element*>* self_elements = nullptr,
                       bool defer_decorators = false, bool should_prune = true) {
        changed_transforms.clear();
        last_layout_changed = false;
        const bool has_self = self_elements && !self_elements->empty();
        if (roots.empty() && !has_self && dynamic_elements.empty() &&
            (defer_decorators || deferred_decorator_elements.empty()))
            return false;
        ensure_ids();
        bool changed = false;
        for (Rml::Element* root : roots) {
            if (!root || ancestor_display_none(root->GetParentNode()))
                continue;
            const bool parent_hidden =
                root->GetParentNode() && root->GetParentNode()->GetComputedValues().visibility() ==
                                             Rml::Style::Visibility::Hidden;
            visit_subtree(*root, ancestor_clipped(root->GetParentNode()), parent_hidden, changed,
                          defer_decorators);
        }
        if (has_self) {
            for (Rml::Element* element : *self_elements) {
                if (element)
                    sync_self_or_subtree(*element, changed, defer_decorators);
            }
        }
        sync_dynamic(changed, defer_decorators);
        if (!defer_decorators)
            changed = flush_deferred_decorators_inner(changed);
        commit_pending_image_decorators(changed);
        if (should_prune)
            prune();
        return changed;
    }

    bool has_applied_display() const noexcept { return any_display_applied; }

    void clear_changed_transforms() noexcept { changed_transforms.clear(); }

    // Layout-only pass for targeted metric flushes: only `--bbl-absolute-inline`
    // (`display: inline-block` shrink-to-fit) affects element geometry; paint-only
    // decorators, masks, opacity, and transform tracking wait for the next paint pass.
    bool sync_layout_only(Rml::Element& document, const std::vector<Rml::Element*>* roots = nullptr,
                          const std::vector<Rml::Element*>* self_elements = nullptr) {
        changed_transforms.clear();
        last_layout_changed = false;
        bool changed = false;
        const auto check_one = [&](Rml::Element& element) {
            const bool shrink_to_fit = is_shrink_to_fit(element);
            if (!shrink_to_fit) {
                if (const auto it = states.find(&element);
                    it != states.end() && it->second.display.applied) {
                    changed = apply_shrink_to_fit_display(element, it->second, false) || changed;
                }
                return;
            }
            auto& state = states[&element];
            if (state.element != &element) {
                state = {};
                state.element = element.GetObserverPtr();
            }
            changed = apply_shrink_to_fit_display(element, state, true) || changed;
        };
        visit_ui_elements(document, roots, self_elements, true, check_one);
        return changed;
    }

private:
    struct PendingImageDecorator {
        Rml::ObserverPtr<Rml::Element> element;
        Rml::String decorator;
        Rml::String source;
    };

    static bool is_shrink_to_fit(Rml::Element& element) {
        const auto pos = element.GetComputedValues().position();
        if (pos != Rml::Style::Position::Absolute && pos != Rml::Style::Position::Fixed)
            return false;
        static const Rml::String abs_inline_name = "--bbl-absolute-inline";
        static const Rml::String authored_display_name = "--bbl-authored-display";
        return element.GetLocalProperty(abs_inline_name) != nullptr &&
               element.GetLocalProperty(authored_display_name) == nullptr;
    }

    static bool ancestor_display_none(Rml::Element* start) {
        for (Rml::Element* cur = start; cur; cur = cur->GetParentNode()) {
            if (cur->GetComputedValues().display() == Rml::Style::Display::None)
                return true;
        }
        return false;
    }

    bool apply_shrink_to_fit_display(Rml::Element& element, UiBackgroundElementState& state,
                                     bool shrink_to_fit) {
        const bool changed = state.display.set_string(
            element, "display",
            shrink_to_fit
                ? std::optional<Rml::String>{element.HasAttribute("hidden") ? "none"
                                                                            : "inline-block"}
                : std::nullopt);
        if (state.display.applied)
            any_display_applied = true;
        if (changed)
            last_layout_changed = true;
        return changed;
    }

    bool ancestor_clipped(Rml::Element* start) const {
        if (id_zero_clip == Rml::PropertyId::Invalid)
            return false;
        for (Rml::Element* cur = start; cur; cur = cur->GetParentNode()) {
            if (const Rml::Property* zc = cur->GetLocalProperty(id_zero_clip);
                zc && zc->Get<float>() != 0)
                return true;
        }
        return false;
    }

    bool flush_deferred_decorators_inner(bool changed) {
        if (deferred_decorator_elements.empty())
            return changed;
        auto pending = std::exchange(deferred_decorator_elements, {});
        for (const auto& obs : pending) {
            Rml::Element* element = obs.get();
            if (!element)
                continue;
            const auto found = states.find(element);
            if (found == states.end() || !found->second.decorator_deferred)
                continue;
            if (ancestor_display_none(element)) {
                found->second.decorator_deferred = false;
                found->second.was_display_none = true;
                continue;
            }
            sync_one(*element, ancestor_clipped(element), changed, false);
        }
        return changed;
    }

    void commit_pending_image_decorators(bool& changed) {
        if (pending_image_decorators.empty())
            return;
        auto pending = std::exchange(pending_image_decorators, {});
        if (pending.size() >= 2 && predecode_images) {
            std::vector<Rml::String> sources;
            sources.reserve(pending.size());
            for (const PendingImageDecorator& entry : pending) {
                if (entry.element && !entry.source.empty())
                    sources.push_back(entry.source);
            }
            if (sources.size() >= 2)
                predecode_images(sources);
        }
        for (const PendingImageDecorator& entry : pending) {
            Rml::Element* element = entry.element.get();
            if (!element)
                continue;
            const auto it = states.find(element);
            if (it == states.end())
                continue;
            changed =
                it->second.image.set_string(*element, "decorator", entry.decorator) || changed;
        }
    }

    void visit_subtree(Rml::Element& element, bool clipped, bool parent_vis_hidden, bool& changed,
                       bool defer_decorators) {
        const auto& computed = element.GetComputedValues();
        const bool own_display_none = computed.display() == Rml::Style::Display::None;
        if (own_display_none) {
            const bool shrink_to_fit = is_shrink_to_fit(element);
            const auto existing = states.find(&element);
            const bool had_applied_display =
                existing != states.end() && existing->second.display.applied;
            bool became_displayed = false;
            if (shrink_to_fit || had_applied_display) {
                auto& state = states[&element];
                if (state.element != &element) {
                    state = {};
                    state.element = element.GetObserverPtr();
                }
                changed = apply_shrink_to_fit_display(element, state, shrink_to_fit) || changed;
                became_displayed = shrink_to_fit && !element.HasAttribute("hidden");
            }
            if (!became_displayed) {
                auto& state = states[&element];
                if (state.element != &element) {
                    state = {};
                    state.element = element.GetObserverPtr();
                }
                state.was_display_none = true;
                return;
            }
        }
        bool own_clipped = false;
        if (id_zero_clip != Rml::PropertyId::Invalid) {
            if (const Rml::Property* zc = element.GetLocalProperty(id_zero_clip);
                zc && zc->Get<float>() != 0)
                own_clipped = true;
        }
        if (own_clipped)
            clipped = true;
        const bool own_vis_hidden = computed.visibility() == Rml::Style::Visibility::Hidden;
        const bool dynamic =
            sync_one(element, clipped, changed, defer_decorators, own_clipped, parent_vis_hidden);
        // A delayed keyframe can introduce a transform without a base declaration.
        if (dynamic || element.HasActiveAnimations())
            track_dynamic_element(element);
        for (int index = 0; index < element.GetNumChildren(true); ++index) {
            auto* child = element.GetChild(index);
            if (!rmlui_dynamic_cast<Rml::ElementText*>(child))
                visit_subtree(*child, clipped, own_vis_hidden, changed, defer_decorators);
        }
    }

    void sync_self_or_subtree(Rml::Element& element, bool& changed, bool defer_decorators) {
        Rml::Element* const parent = element.GetParentNode();
        if (ancestor_display_none(parent))
            return;
        const bool parent_clipped = ancestor_clipped(parent);
        const bool parent_vis_hidden =
            parent && parent->GetComputedValues().visibility() == Rml::Style::Visibility::Hidden;
        bool own_clipped = false;
        if (id_zero_clip != Rml::PropertyId::Invalid) {
            if (const Rml::Property* zc = element.GetLocalProperty(id_zero_clip);
                zc && zc->Get<float>() != 0)
                own_clipped = true;
        }
        const auto& computed = element.GetComputedValues();
        const bool own_display_none = computed.display() == Rml::Style::Display::None;
        const bool own_vis_hidden = computed.visibility() == Rml::Style::Visibility::Hidden;
        const auto existing = states.find(&element);
        const bool prev_own_clipped = existing != states.end() && existing->second.was_zero_clipped;
        const bool prev_display_none =
            existing != states.end() && existing->second.was_display_none;
        const bool prev_vis_hidden =
            existing != states.end() ? existing->second.was_visibility_hidden : parent_vis_hidden;
        if (own_clipped != prev_own_clipped || own_display_none != prev_display_none ||
            own_vis_hidden != prev_vis_hidden || own_display_none) {
            visit_subtree(element, parent_clipped, parent_vis_hidden, changed, defer_decorators);
            return;
        }
        const bool dynamic = sync_one(element, parent_clipped || own_clipped, changed,
                                      defer_decorators, own_clipped, parent_vis_hidden);
        if (dynamic || element.HasActiveAnimations())
            track_dynamic_element(element);
    }

    void sync_dynamic(bool& changed, bool defer_decorators) {
        for (std::size_t i = 0, count = dynamic_elements.size(); i < count; ++i) {
            Rml::Element* element = dynamic_elements[i].element.get();
            if (!element)
                continue;
            // RmlUi releases the last animated property before our projection pass.
            // Sample once after completion to restore the underlying declaration.
            const bool animating = element->HasActiveAnimations();
            const bool was_animating = std::exchange(dynamic_elements[i].animating, animating);
            if (was_animating || animating)
                sync_self_or_subtree(*element, changed, defer_decorators);
        }
    }

    void track_dynamic_element(Rml::Element& element) {
        const auto [it, inserted] =
            dynamic_element_index.emplace(&element, dynamic_elements.size());
        if (inserted) {
            dynamic_elements.push_back(
                {element.GetObserverPtr(), &element, element.HasActiveAnimations()});
        } else {
            auto& entry = dynamic_elements[it->second];
            if (!entry.element) {
                entry.element = element.GetObserverPtr();
                entry.animating = element.HasActiveAnimations();
            }
        }
    }

    void prune() {
        std::erase_if(states, [](const auto& entry) { return !entry.second.element; });
        const auto removed =
            std::erase_if(dynamic_elements, [](const auto& entry) { return !entry.element; });
        if (removed > 0) {
            dynamic_element_index.clear();
            dynamic_element_index.reserve(dynamic_elements.size());
            for (std::size_t i = 0; i < dynamic_elements.size(); ++i)
                dynamic_element_index.emplace(dynamic_elements[i].key, i);
        }
        std::erase_if(deferred_decorator_elements, [](const auto& entry) { return !entry; });
    }

    bool sync_one(Rml::Element& element, bool clipped, bool& changed, bool defer_decorators,
                  std::optional<bool> own_clipped_hint = std::nullopt,
                  bool parent_vis_hidden = false) {
        const auto resolve_non_inherited = [&](Rml::PropertyId id) -> const Rml::Property* {
            if (id == Rml::PropertyId::Invalid)
                return nullptr;
            const Rml::Property* local = element.GetLocalProperty(id);
            if (!local)
                return nullptr;
            if (local->unit == Rml::Unit::VAR_EXPRESSION ||
                local->unit == Rml::Unit::SHORTHAND_PLACEHOLDER)
                return element.GetProperty(id);
            return local;
        };
        const Rml::Property* bg_image_prop = resolve_non_inherited(id_bg_image);
        Rml::String image = bg_image_prop ? bg_image_prop->Get<Rml::String>() : Rml::String{};
        const bool has_bg_image = bg_image_prop && image != "none";
        Rml::String mask;
        for (const auto id : {id_mask, id_webkit_mask, id_mask_image}) {
            const auto* property = resolve_non_inherited(id);
            if (!property)
                continue;
            mask = property->Get<Rml::String>();
            if (!mask.empty() && mask != "none")
                break;
        }
        const bool has_mask = !mask.empty() && mask != "none";
        const auto& computed = element.GetComputedValues();
        const bool own_vis_hidden = computed.visibility() == Rml::Style::Visibility::Hidden;
        const bool vis_boundary = own_vis_hidden != parent_vis_hidden;
        const bool transformed = computed.has_local_transform();
        const bool shrink_to_fit = is_shrink_to_fit(element);
        if (!(clipped || has_bg_image || has_mask || transformed || shrink_to_fit || vis_boundary ||
              states.contains(&element)))
            return false;
        auto& state = states[&element];
        if (state.element != &element) {
            state = {};
            state.element = element.GetObserverPtr();
        }
        state.was_display_none = false;
        state.was_visibility_hidden = own_vis_hidden;
        if (own_clipped_hint) {
            state.was_zero_clipped = *own_clipped_hint;
        } else if (id_zero_clip != Rml::PropertyId::Invalid) {
            const Rml::Property* zc = element.GetLocalProperty(id_zero_clip);
            state.was_zero_clipped = zc && zc->Get<float>() != 0;
        }
        if (defer_decorators) {
            if (has_mask || has_bg_image || state.image.applied) {
                if (!state.decorator_deferred) {
                    state.decorator_deferred = true;
                    deferred_decorator_elements.push_back(state.element);
                }
            }
        } else {
            state.decorator_deferred = false;
            const bool skip_image_decode =
                clipped || (own_vis_hidden && !element.HasActiveAnimations());
            bool skip_decorator_update = false;
            std::optional<Rml::String> decorator;
            std::optional<Rml::String> pending_image_source;
            if (has_mask) {
                if (skip_image_decode) {
                    skip_decorator_update = true;
                    state.mask_cache_valid = false;
                } else {
                    const auto tint = element.GetProperty<Rml::Colourb>("background-color");
                    if (state.mask_cache_valid && state.last_mask == mask &&
                        state.last_mask_tint == tint) {
                        skip_decorator_update = true;
                    } else {
                        auto parts = ui_mask_decorator_parts(mask, tint);
                        decorator = std::move(parts.decorator);
                        pending_image_source = std::move(parts.source);
                        state.mask_cache_valid = true;
                        state.last_mask = mask;
                        state.last_mask_tint = tint;
                    }
                }
            } else {
                state.mask_cache_valid = false;
            }
            if (!skip_decorator_update) {
                if (!decorator && has_bg_image) {
                    const auto size = id_bg_size != Rml::PropertyId::Invalid
                                          ? element.GetProperty(id_bg_size)->Get<Rml::String>()
                                          : Rml::String{"auto"};
                    const auto repeat = id_bg_repeat != Rml::PropertyId::Invalid
                                            ? element.GetProperty(id_bg_repeat)->Get<Rml::String>()
                                            : Rml::String{"repeat"};
                    if (size == "0px 0px" || size == "0dp 0dp" || size == "0 0")
                        decorator = "none";
                    else if (ui_background_gradient(image)) {
                        // A plain gradient is sized to the padding box. Its default repeat covers
                        // the border as well; explicitly sized layers already carry their own
                        // boxes.
                        const int clip =
                            element.GetProperty(Rml::PropertyId::BackgroundClip)->Get<int>();
                        const auto& style = element.GetComputedValues();
                        const bool under_border =
                            clip == 0 && repeat == "repeat" &&
                            (style.border_top_width() > 0 || style.border_right_width() > 0 ||
                             style.border_bottom_width() > 0 || style.border_left_width() > 0);
                        Rml::String tiled;
                        const bool plain =
                            ui_background_gradient_layers(image, under_border ? &tiled : nullptr);
                        if (plain && clip == 2)
                            throw std::runtime_error("A content-box clip of padding-box gradient "
                                                     "layers is not represented.");
                        decorator = plain && under_border ? std::move(tiled) : std::move(image);
                    } else if (skip_image_decode) {
                        skip_decorator_update = true;
                    } else {
                        if (repeat == "repeat" && size != "auto")
                            throw std::runtime_error(
                                "Repeating sized UI backgrounds are not represented.");
                        const auto position = ui_background_position(element);
                        // The style engine keeps the image path unquoted.
                        Rml::String raw_source;
                        if (ui_transform_layer(element))
                            raw_source += ui_layer_prefix;
                        if (ui_nearest_image_sampling(element))
                            raw_source += ui_nearest_prefix;
                        raw_source += image;
                        const Rml::String quoted_source = "\"" + raw_source + '"';
                        pending_image_source = std::move(raw_source);
                        // An explicit size is a layer with its own box the image fills,
                        // placed at the position's offsets (RmlUi patch 0025).
                        if (size != "auto" && size != "contain" && size != "cover")
                            decorator = "image(" + quoted_source + " fill) padding-box / " + size +
                                        " / " + position;
                        else
                            decorator = "image(" + quoted_source + " " +
                                        (repeat == "repeat" ? "repeat"
                                         : size == "auto"   ? "scale-none"
                                                            : size) +
                                        " " + position + ") padding-box";
                    }
                }
                if (!skip_decorator_update) {
                    if (pending_image_source && decorator &&
                        (!state.image.applied || state.image.spelling != *decorator)) {
                        pending_image_decorators.push_back({state.element, std::move(*decorator),
                                                            std::move(*pending_image_source)});
                    } else {
                        changed =
                            state.image.set_string(element, "decorator", decorator) || changed;
                    }
                }
            }
            element.SetDecoratorReplacesBackgroundColor(has_mask && !skip_image_decode);
        }
        changed =
            state.opacity.set_string(element, "opacity",
                                     clipped ? std::optional<Rml::String>{"0"} : std::nullopt) ||
            changed;
        changed = state.pointer_events.set_string(element, "pointer-events",
                                                  clipped ? std::optional<Rml::String>{"none"}
                                                          : std::nullopt) ||
                  changed;
        changed = apply_shrink_to_fit_display(element, state, shrink_to_fit) || changed;
        // A running or just-finished transform moves descendant client boxes even
        // without a DOM edit. Observe its computed value; never write it back.
        const auto transform = transformed ? computed.transform() : nullptr;
        if (state.transform != transform || state.scale != computed.scale()) {
            state.transform = transform;
            state.scale = computed.scale();
            changed_transforms.push_back(state.element);
        }
        return clipped || transformed;
    }

    void ensure_ids() {
        if (ids_ready)
            return;
        id_bg_image = Rml::StyleSheetSpecification::GetPropertyId("bbl-background-image");
        id_bg_size = Rml::StyleSheetSpecification::GetPropertyId("bbl-background-size");
        id_bg_repeat = Rml::StyleSheetSpecification::GetPropertyId("bbl-background-repeat");
        id_mask = Rml::StyleSheetSpecification::GetPropertyId("mask");
        id_webkit_mask = Rml::StyleSheetSpecification::GetPropertyId("-webkit-mask");
        id_mask_image = Rml::StyleSheetSpecification::GetPropertyId("bbl-mask-image");
        id_zero_clip = Rml::StyleSheetSpecification::GetPropertyId("bbl-zero-clip");
        ids_ready = true;
    }
    bool ids_ready = false;
    bool any_display_applied = false;
    bool last_layout_changed = false;
    Rml::PropertyId id_bg_image = Rml::PropertyId::Invalid;
    Rml::PropertyId id_bg_size = Rml::PropertyId::Invalid;
    Rml::PropertyId id_bg_repeat = Rml::PropertyId::Invalid;
    Rml::PropertyId id_mask = Rml::PropertyId::Invalid;
    Rml::PropertyId id_webkit_mask = Rml::PropertyId::Invalid;
    Rml::PropertyId id_mask_image = Rml::PropertyId::Invalid;
    Rml::PropertyId id_zero_clip = Rml::PropertyId::Invalid;
    std::unordered_map<Rml::Element*, UiBackgroundElementState> states;
    struct DynamicElement {
        Rml::ObserverPtr<Rml::Element> element;
        const Rml::Element* key;
        bool animating;
    };
    std::vector<DynamicElement> dynamic_elements;
    std::unordered_map<const Rml::Element*, std::size_t> dynamic_element_index;
    std::vector<Rml::ObserverPtr<Rml::Element>> deferred_decorator_elements;
    std::vector<PendingImageDecorator> pending_image_decorators;
    std::function<void(std::span<const Rml::String>)> predecode_images;
    std::vector<Rml::ObserverPtr<Rml::Element>> changed_transforms;
};

} // namespace bbl::pal
