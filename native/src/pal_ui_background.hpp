#pragma once

#include "pal_ui_style_properties.hpp"
#include <RmlUi/Core/Element.h>
#include <RmlUi/Core/PropertyDefinition.h>
#include <RmlUi/Core/StyleSheetSpecification.h>
#include <RmlUi/Core/Transform.h>
#include <bblite/js_data.hpp>
#include <cctype>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {

inline void register_ui_background_properties() {
    Rml::StyleSheetSpecification::RegisterProperty("bbl-transform", "none", false)
        .AddParser("transform");
    Rml::StyleSheetSpecification::RegisterProperty("scale", "1", false).AddParser("number");
    Rml::StyleSheetSpecification::RegisterProperty("bbl-zero-clip", "0", false).AddParser("number");
    // The image longhands the PAL paints as a decorator, at their CSS initial values; the cascade
    // resolves their CSS-wide keywords (RmlUi patch 0066).
    for (const auto& [name, initial] :
         {std::pair{"bbl-background-image", "none"}, std::pair{"bbl-background-size", "auto"},
          std::pair{"bbl-background-repeat", "repeat"},
          std::pair{"bbl-background-origin", "padding-box"},
          std::pair{"bbl-background-attachment", "scroll"}, std::pair{"mask", "none"},
          std::pair{"-webkit-mask", "none"}, std::pair{"mask-image", "none"},
          std::pair{"-webkit-mask-image", "none"}, std::pair{"mask-size", "auto"},
          std::pair{"-webkit-mask-size", "auto"}, std::pair{"mask-position", "0% 0%"},
          std::pair{"-webkit-mask-position", "0% 0%"}, std::pair{"mask-repeat", "repeat"},
          std::pair{"-webkit-mask-repeat", "repeat"}})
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
    if (tokens.size() == 1)
        tokens.emplace_back("center");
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

/** Parses a single-layer CSS `background` shorthand carrying a `url(...)` image. */
inline std::optional<UiBackgroundUrlLayer> ui_background_url_layer(std::string_view value) {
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

    UiBackgroundUrlLayer layer;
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

/**
 * Extracts a `url(...)` alpha-mask decorator string (`bbl-mask://<r>,<g>,<b>,<a>/<url>`) from a
 * CSS `mask` / `-webkit-mask` / `mask-image` value, tinted by `tint`. Returns nullopt if no URL
 * is present.
 */
inline std::optional<Rml::String> ui_mask_decorator(std::string_view mask_value,
                                                    Rml::Colourb tint) {
    const auto lower = js::string_lower(std::string(mask_value));
    const std::size_t url_pos = lower.find("url(");
    if (url_pos == std::string::npos)
        return std::nullopt;
    const std::size_t close_pos = mask_value.find(')', url_pos + 4);
    if (close_pos == std::string::npos)
        return std::nullopt;
    std::string_view url = mask_value.substr(url_pos + 4, close_pos - (url_pos + 4));
    while (!url.empty() && std::isspace(static_cast<unsigned char>(url.front())))
        url.remove_prefix(1);
    while (!url.empty() && std::isspace(static_cast<unsigned char>(url.back())))
        url.remove_suffix(1);
    if (url.size() >= 2 && ((url.front() == '"' && url.back() == '"') ||
                            (url.front() == '\'' && url.back() == '\''))) {
        url.remove_prefix(1);
        url.remove_suffix(1);
    }
    if (url.empty())
        return std::nullopt;
    std::string mode = "contain";
    if (lower.find("cover") != std::string::npos)
        mode = "cover";
    else if (lower.find("contain") != std::string::npos)
        mode = "contain";
    else if (lower.find("no-repeat") == std::string::npos &&
             lower.find("repeat") != std::string::npos)
        mode = "repeat";
    std::string position = "50% 50%";
    if (lower.find("left") != std::string::npos || lower.find("right") != std::string::npos ||
        lower.find("top") != std::string::npos || lower.find("bottom") != std::string::npos) {
        const std::string x = lower.find("left") != std::string::npos    ? "0%"
                              : lower.find("right") != std::string::npos ? "100%"
                                                                         : "50%";
        const std::string y = lower.find("top") != std::string::npos      ? "0%"
                              : lower.find("bottom") != std::string::npos ? "100%"
                                                                          : "50%";
        position = x + " " + y;
    }
    const std::string source = "bbl-mask://" + std::to_string(tint.red) + "," +
                               std::to_string(tint.green) + "," + std::to_string(tint.blue) + "," +
                               std::to_string(tint.alpha) + "/" + std::string(url);
    return "image(\"" + source + "\" " + mode + " " + position + ") padding-box";
}

struct UiBackgroundElementState {
    Rml::ObserverPtr<Rml::Element> element;
    UiScopedStyleProperty image, background_color, transform, opacity, pointer_events, display;
    Rml::TransformPtr base_transform, source_transform;
    float source_scale = 1;
};

/** Bound image backgrounds, individual scale, and zero-area clipping retain CSS layout. */
class UiBackgroundStyles {
public:
    void clear() {
        changed_transforms.clear();
        states.clear();
        dynamic_elements.clear();
        ids_ready = false;
    }
    const auto& transform_changes() const { return changed_transforms; }

    bool sync(Rml::Element& document, bool full_walk = true) {
        changed_transforms.clear();
        if (!full_walk && dynamic_elements.empty())
            return false;
        ensure_ids();
        bool changed = false;
        if (full_walk) {
            dynamic_elements.clear();
            visit_subtree(document, false, true, changed);
            prune();
        } else
            sync_dynamic(changed);
        return changed;
    }

    bool sync_subtrees(const std::vector<Rml::Element*>& roots) {
        changed_transforms.clear();
        if (roots.empty() && dynamic_elements.empty())
            return false;
        ensure_ids();
        bool changed = false;
        for (Rml::Element* root : roots) {
            if (!root)
                continue;
            visit_subtree(*root, ancestor_clipped(root->GetParentNode()), false, changed);
        }
        sync_dynamic(changed);
        prune();
        return changed;
    }

private:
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

    void visit_subtree(Rml::Element& element, bool clipped, bool rebuild_dynamic, bool& changed) {
        if (!clipped && id_zero_clip != Rml::PropertyId::Invalid) {
            if (const Rml::Property* zc = element.GetLocalProperty(id_zero_clip);
                zc && zc->Get<float>() != 0)
                clipped = true;
        }
        const bool dynamic = sync_one(element, clipped, changed);
        // A delayed keyframe can introduce a transform without a base declaration.
        if (dynamic || element.HasActiveAnimations()) {
            if (rebuild_dynamic ||
                std::none_of(dynamic_elements.begin(), dynamic_elements.end(),
                             [&](const auto& entry) { return entry.element.get() == &element; }))
                dynamic_elements.push_back(
                    {element.GetObserverPtr(), element.HasActiveAnimations()});
        }
        for (int index = 0; index < element.GetNumChildren(true); ++index)
            visit_subtree(*element.GetChild(index), clipped, rebuild_dynamic, changed);
    }

    void sync_dynamic(bool& changed) {
        for (auto& entry : dynamic_elements) {
            if (!entry.element)
                continue;
            auto& element = *entry.element.get();
            // RmlUi releases the last animated property before our projection pass.
            // Sample once after completion to restore the underlying declaration.
            const bool was_animating =
                std::exchange(entry.animating, element.HasActiveAnimations());
            if (was_animating || entry.animating)
                sync_one(element, ancestor_clipped(&element), changed);
        }
    }

    void prune() {
        std::erase_if(states, [](const auto& entry) { return !entry.second.element; });
        std::erase_if(dynamic_elements, [](const auto& entry) { return !entry.element; });
    }

    bool sync_one(Rml::Element& element, bool clipped, bool& changed) {
        const Rml::Property* bg_image_prop =
            id_bg_image != Rml::PropertyId::Invalid ? element.GetProperty(id_bg_image) : nullptr;
        const bool has_bg_image = bg_image_prop && bg_image_prop->Get<Rml::String>() != "none";
        const Rml::Property* mask_prop = nullptr;
        if (id_mask != Rml::PropertyId::Invalid)
            mask_prop = element.GetProperty(id_mask);
        if ((!mask_prop || mask_prop->Get<Rml::String>().empty() ||
             mask_prop->Get<Rml::String>() == "none") &&
            id_webkit_mask != Rml::PropertyId::Invalid)
            mask_prop = element.GetProperty(id_webkit_mask);
        if ((!mask_prop || mask_prop->Get<Rml::String>().empty() ||
             mask_prop->Get<Rml::String>() == "none") &&
            id_mask_image != Rml::PropertyId::Invalid)
            mask_prop = element.GetProperty(id_mask_image);
        if ((!mask_prop || mask_prop->Get<Rml::String>().empty() ||
             mask_prop->Get<Rml::String>() == "none") &&
            id_webkit_mask_image != Rml::PropertyId::Invalid)
            mask_prop = element.GetProperty(id_webkit_mask_image);
        const Rml::String mask = mask_prop ? mask_prop->Get<Rml::String>() : Rml::String{};
        const bool has_mask = !mask.empty() && mask != "none";
        const bool has_bbl_transform = id_bbl_transform != Rml::PropertyId::Invalid &&
                                       element.GetLocalProperty(id_bbl_transform) != nullptr;
        const bool has_scale_prop =
            id_scale != Rml::PropertyId::Invalid && element.GetLocalProperty(id_scale) != nullptr;
        const bool transformed = has_bbl_transform || has_scale_prop;
        static const Rml::String abs_inline_name = "--bbl-absolute-inline";
        static const Rml::String authored_display_name = "--bbl-authored-display";
        const bool shrink_to_fit = element.GetLocalProperty(abs_inline_name) != nullptr &&
                                   element.GetLocalProperty(authored_display_name) == nullptr;
        if (!(clipped || has_bg_image || has_mask || transformed || shrink_to_fit ||
              states.contains(&element)))
            return false;
        const Rml::String image =
            has_bg_image ? bg_image_prop->Get<Rml::String>() : Rml::String{"none"};
        const float scale = has_scale_prop ? element.GetProperty(id_scale)->Get<float>() : 1.0f;
        auto& state = states[&element];
        if (state.element != &element) {
            state = {};
            state.element = element.GetObserverPtr();
        }
        std::optional<Rml::String> decorator;
        std::optional<Rml::String> masked_background_override;
        if (has_mask) {
            // Read the authored background-color before our transparent override.
            Rml::Colourb tint{255, 255, 255, 255};
            if (state.background_color.applied) {
                if (state.background_color.original &&
                    state.background_color.original->unit == Rml::Unit::COLOUR)
                    tint = state.background_color.original->Get<Rml::Colourb>();
            } else {
                const auto bg = element.GetComputedValues().background_color();
                if (bg.alpha > 0)
                    tint = bg;
            }
            if (auto masked = ui_mask_decorator(mask, tint)) {
                decorator = std::move(*masked);
                masked_background_override = "transparent";
            }
        }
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
                // the border as well; explicitly sized layers already carry their own boxes.
                const int clip = element.GetProperty(Rml::PropertyId::BackgroundClip)->Get<int>();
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
                decorator = plain && under_border ? std::move(tiled) : image;
            } else {
                if (repeat == "repeat" && size != "auto")
                    throw std::runtime_error("Repeating sized UI backgrounds are not represented.");
                const auto position = ui_background_position(element);
                // The style engine keeps the image path unquoted.
                Rml::String source = "\"";
                if (ui_transform_layer(element))
                    source += ui_layer_prefix;
                if (ui_nearest_image_sampling(element))
                    source += ui_nearest_prefix;
                source += image + '"';
                // An explicit size is a layer with its own box the image fills,
                // placed at the position's offsets (RmlUi patch 0025).
                if (size != "auto" && size != "contain" && size != "cover")
                    decorator =
                        "image(" + source + " fill) padding-box / " + size + " / " + position;
                else
                    decorator = "image(" + source + " " +
                                (repeat == "repeat" ? "repeat"
                                 : size == "auto"   ? "scale-none"
                                                    : size) +
                                " " + position + ") padding-box";
            }
        }
        changed = state.image.set_string(element, "decorator", decorator) || changed;
        changed = state.background_color.set_string(element, "background-color",
                                                    masked_background_override) ||
                  changed;
        changed =
            state.opacity.set_string(element, "opacity",
                                     clipped ? std::optional<Rml::String>{"0"} : std::nullopt) ||
            changed;
        changed = state.pointer_events.set_string(element, "pointer-events",
                                                  clipped ? std::optional<Rml::String>{"none"}
                                                          : std::nullopt) ||
                  changed;
        changed = state.display.set_string(
                      element, "display",
                      shrink_to_fit ? std::optional<Rml::String>{element.HasAttribute("hidden")
                                                                     ? "none"
                                                                     : "inline-block"}
                                    : std::nullopt) ||
                  changed;
        bool transform_changed;
        if (transformed) {
            // An independent scale may outlive the animated transform. Keep the
            // original transform separate from the last projected keyframe.
            if (!state.transform.applied)
                state.base_transform =
                    element.GetProperty(Rml::PropertyId::Transform)->Get<Rml::TransformPtr>();
            const auto source =
                has_bbl_transform ? element.GetProperty(id_bbl_transform)->Get<Rml::TransformPtr>()
                                  : state.base_transform;
            if (!state.transform.applied || state.source_transform != source ||
                state.source_scale != scale) {
                Rml::Transform::PrimitiveList primitives;
                if (scale != 1)
                    primitives.emplace_back(Rml::Transforms::Scale2D{scale});
                if (source)
                    primitives.insert(primitives.end(), source->GetPrimitives().begin(),
                                      source->GetPrimitives().end());
                const auto property =
                    primitives.empty()
                        ? *Rml::StyleSheetSpecification::GetProperty(Rml::PropertyId::Transform)
                               ->GetDefaultValue()
                        : Rml::Transform::MakeProperty(std::move(primitives));
                transform_changed =
                    state.transform.set(element, Rml::PropertyId::Transform, property);
                state.source_transform = source;
                state.source_scale = scale;
            } else
                transform_changed = state.transform.set(element, Rml::PropertyId::Transform,
                                                        state.transform.applied);
        } else
            transform_changed =
                state.transform.set(element, Rml::PropertyId::Transform, std::nullopt);
        if (transform_changed) {
            changed_transforms.push_back(state.element);
            changed = true;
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
        id_mask_image = Rml::StyleSheetSpecification::GetPropertyId("mask-image");
        id_webkit_mask_image = Rml::StyleSheetSpecification::GetPropertyId("-webkit-mask-image");
        id_scale = Rml::StyleSheetSpecification::GetPropertyId("scale");
        id_bbl_transform = Rml::StyleSheetSpecification::GetPropertyId("bbl-transform");
        id_zero_clip = Rml::StyleSheetSpecification::GetPropertyId("bbl-zero-clip");
        ids_ready = true;
    }
    bool ids_ready = false;
    Rml::PropertyId id_bg_image = Rml::PropertyId::Invalid;
    Rml::PropertyId id_bg_size = Rml::PropertyId::Invalid;
    Rml::PropertyId id_bg_repeat = Rml::PropertyId::Invalid;
    Rml::PropertyId id_mask = Rml::PropertyId::Invalid;
    Rml::PropertyId id_webkit_mask = Rml::PropertyId::Invalid;
    Rml::PropertyId id_mask_image = Rml::PropertyId::Invalid;
    Rml::PropertyId id_webkit_mask_image = Rml::PropertyId::Invalid;
    Rml::PropertyId id_scale = Rml::PropertyId::Invalid;
    Rml::PropertyId id_bbl_transform = Rml::PropertyId::Invalid;
    Rml::PropertyId id_zero_clip = Rml::PropertyId::Invalid;
    std::unordered_map<Rml::Element*, UiBackgroundElementState> states;
    struct DynamicElement {
        Rml::ObserverPtr<Rml::Element> element;
        bool animating;
    };
    std::vector<DynamicElement> dynamic_elements;
    std::vector<Rml::ObserverPtr<Rml::Element>> changed_transforms;
};

} // namespace bbl::pal
