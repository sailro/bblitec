#pragma once

#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/ui_inline_svg.hpp>
#include <bblite/features/ui_svg_images.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/pal_ui.hpp>
#include <bblite/pal_canvas_pixels.hpp>
#include <bblite/ui_selector.hpp>
#include <bblite/pal_dom_events.hpp>
#if BBLITE_HAS_BROWSER_FILE
#include <bblite/js_file.hpp>
#endif
#include <bblite/js_data.hpp>
#include <bblite/js_url.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_image.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_native_workers.hpp>
#endif
#include <bblite/pal_system_fonts.hpp>

#include <bit>
#include <cstring>
#include <deque>
#include <list>
#include <RmlUi/Core.h>
#include <RmlUi/Core/Event.h>
#include <RmlUi/Core/EventListener.h>
#include <RmlUi/Core/ElementText.h>
#include <RmlUi/Core/ElementInstancer.h>
#include <RmlUi/Core/Elements/ElementFormControl.h>
#include <RmlUi/Core/Elements/ElementFormControlInput.h>
#include <RmlUi/Core/Elements/ElementFormControlSelect.h>
#include <RmlUi/Core/Elements/ElementFormControlTextArea.h>
#include <RmlUi/Core/Factory.h>
#include <RmlUi/Core/Filter.h>
#include <RmlUi/Core/CompiledFilterShader.h>
#include <RmlUi/Core/FileInterface.h>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi/Core/Geometry.h>
#include <RmlUi/Core/RenderInterface.h>
#include <RmlUi/Core/TextShapingContext.h>
#include <SDL3/SDL.h>
#if BBLITE_HAS_IMAGE_DECODER
#include <SDL3_image/SDL_image.h>
#if BBLITE_WORKERS
#include <charconv>
#endif
#endif

#include "RmlUi_Platform_SDL.h"
#include "pal_runtime_trace.hpp"
#include "pal_window.hpp"
#include "pal_ui_backdrop.hpp"
#include "pal_ui_filter.hpp"
#include "pal_ui_snapshot.hpp"
#include "pal_ui_opacity.hpp"
#include "pal_ui_defaults.hpp"
#include "pal_ui_length_math.hpp"
#include "pal_ui_form.hpp"
#include "pal_ui_image_request.hpp"
#include "pal_ui_font_win32.hpp"
#include "pal_ui_font_color.hpp"
#include "pal_ui_font_system.hpp"
#include "pal_ui_range.hpp"
#include "pal_ui_control_marks.hpp"
#include "pal_ui_radio.hpp"
#include "pal_ui_color.hpp"
#include "pal_ui_control_scheme.hpp"
#include "pal_ui_scrollbars.hpp"
#include "pal_ui_style_properties.hpp"
#include "pal_ui_background.hpp"
#include "pal_ui_transform.hpp"
#include "pal_ui_text.hpp"
#include "pal_ui_svg.hpp"
#if BBLITE_UI_INLINE_SVG
#include "pal_freetype.hpp"
#include FT_ADVANCES_H
#include <RmlUi/SVG/ElementSVG.h>
#endif
#include "pal_system_preferences.hpp"
#include "pal_input_capabilities.hpp"
#if BBLITE_WORKERS
#include "pal_media_play.hpp"
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <iterator>
#include <limits>
#include <memory>
#include <numbers>
#include <optional>
#include <span>
#include <sstream>
#include <stdexcept>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl {

/**
 * A video element's media state. No platform layer decodes video, so the element shows its
 * poster and every source its resource selection algorithm selects fails as one no decoder
 * supports, as a browser without the source's codec fails it (docs/fidelity.md).
 */
struct UiMediaState {
    bool muted = false;
    bool paused = true;
    /** The selected source failed: `error` is MEDIA_ERR_SRC_NOT_SUPPORTED. */
    bool failed = false;
    /** A resource selection waits for its task; a new load algorithm run cancels it. */
    bool selecting = false;
    /** Each run of the media element load algorithm. */
    std::uint64_t load = 0;
#if BBLITE_WORKERS
    std::vector<js::Promise<js::PromiseVoid>> pending_plays;
#endif
};

inline char ascii_lower(char value) {
    return value >= 'A' && value <= 'Z' ? static_cast<char>(value + ('a' - 'A')) : value;
}

#if BBLITE_HAS_IMAGE_DECODER || BBLITE_UI_SVG_IMAGES || BBLITE_UI_INLINE_SVG
/** A packaged URL's file: a static host serves its path whatever its query or fragment. */
inline std::string packaged_url_path(std::string url) {
    if (const auto end = url.find_first_of("?#"); end != std::string::npos)
        url.erase(end);
    return url;
}
#endif

inline bool ascii_iequals(std::string_view left, std::string_view right) {
    return left.size() == right.size() &&
           std::equal(left.begin(), left.end(), right.begin(),
                      [](char lhs, char rhs) { return ascii_lower(lhs) == ascii_lower(rhs); });
}

inline bool ascii_icontains(std::string_view haystack, std::string_view lower_needle) {
    return std::search(haystack.begin(), haystack.end(), lower_needle.begin(), lower_needle.end(),
                       [](char a, char b) { return ascii_lower(a) == b; }) != haystack.end();
}

inline std::optional<std::int32_t> html_integer(std::string_view text) {
    std::size_t cursor = text.find_first_not_of(" \t\n\f\r");
    if (cursor == std::string_view::npos)
        return std::nullopt;
    const bool negative = text[cursor] == '-';
    if (negative || text[cursor] == '+')
        ++cursor;
    const std::size_t digits = cursor;
    std::int64_t value = 0;
    for (; cursor < text.size() && text[cursor] >= '0' && text[cursor] <= '9'; ++cursor) {
        value = value * 10 + (text[cursor] - '0');
        if (value > (std::int64_t{1} << 31))
            return std::nullopt;
    }
    if (cursor == digits)
        return std::nullopt;
    value = negative ? -value : value;
    if (value > std::numeric_limits<std::int32_t>::max())
        return std::nullopt;
    return static_cast<std::int32_t>(value);
}

inline std::optional<std::int32_t> ui_tab_order(const UiElementRecord& record) {
    const auto found = record.attributes.find("tabindex");
    return found == record.attributes.end() ? std::nullopt : html_integer(found->second);
}

inline std::optional<std::int32_t> html_non_negative_attribute(const UiElementRecord& record,
                                                               std::string_view name) {
    const auto found = record.attributes.find(std::string(name));
    if (found == record.attributes.end())
        return std::nullopt;
    const auto value = html_integer(found->second);
    return value && *value >= 0 ? value : std::nullopt;
}

inline void require_tree_tab_order(std::optional<std::int32_t> order) {
    if (order && *order > 0)
        throw js::make_dom_exception("Positive tabIndex values are not supported: native "
                                     "sequential focus navigation follows tree order.",
                                     "NotSupportedError");
}

using pal::detail::trim_css_token;

inline std::pair<std::string_view, bool> split_css_important(std::string_view value) {
    value = trim_css_token(value);
    constexpr std::string_view keyword = "important";
    if (value.size() <= keyword.size() ||
        !ascii_iequals(value.substr(value.size() - keyword.size()), keyword))
        return {value, false};
    auto mark = value.size() - keyword.size();
    while (mark > 0 && std::isspace(static_cast<unsigned char>(value[mark - 1])))
        --mark;
    if (mark == 0 || value[mark - 1] != '!')
        return {value, false};
    return {trim_css_token(value.substr(0, mark - 1)), true};
}

inline std::string css_declared_value(std::string_view value) {
    const auto [declared, important] = split_css_important(value);
    return std::string(important ? declared : value);
}

/**
 * An inline declaration set with CSSOM's important priority: each property it declares, flagged
 * important (RmlUi patch 0037). SetInlineProperty starts transitions but restores an unflagged
 * declaration when they end, so a property the element's transitions cover throws.
 */
bool set_important_inline_property(Rml::Element& element, const std::string& name,
                                   const std::string& value);
bool css_box_shadow_valid(std::string_view value);

inline bool css_property_name_equals(std::string_view left, std::string_view right) {
    return right.starts_with("--") ? left == right : ascii_iequals(left, right);
}

/**
 * Each declaration of a declaration list as `callback(declaration)`, or `callback(declaration,
 * end)` with the offset of its terminator in `source`. Quotes, escapes, comments and nested
 * brackets do not end a declaration. With `rule_blocks`, `source` is a sheet: a rule block's `}`
 * also ends one, and the selectors and at-rule preludes before a `{` are not declarations.
 */
template <typename Callback>
void for_each_css_declaration(std::string_view source, Callback&& callback,
                              bool rule_blocks = false) {
    std::size_t start = 0;
    std::string closing_brackets;
    char quote = 0;
    for (std::size_t index = 0; index <= source.size(); ++index) {
        const char token = index < source.size() ? source[index] : ';';
        const bool top = !quote && closing_brackets.empty();
        if (index == source.size() || (top && (token == ';' || (rule_blocks && token == '}')))) {
            const auto declaration = source.substr(start, index - start);
            if constexpr (std::is_invocable_v<Callback&, std::string_view, std::size_t>)
                callback(declaration, index);
            else
                callback(declaration);
            start = index + 1;
        } else if (top && rule_blocks && token == '{') {
            start = index + 1;
        } else if (token == '\\') {
            if (index + 1 < source.size())
                ++index;
        } else if (quote) {
            if (token == quote)
                quote = 0;
        } else if (token == '/' && index + 1 < source.size() && source[index + 1] == '*') {
            const auto end = source.find("*/", index + 2);
            index = end == std::string_view::npos ? source.size() - 1 : end + 1;
        } else if (token == '\'' || token == '"')
            quote = token;
        else if (token == '(' || token == '[' || token == '{')
            closing_brackets += token == '(' ? ')' : token == '[' ? ']' : '}';
        else if (!closing_brackets.empty() && token == closing_brackets.back())
            closing_brackets.pop_back();
    }
}

inline bool is_inherited_decoration_property(std::string_view name) {
    return name.starts_with("--") || name == "color" || name == "color-scheme" ||
           name == "accent-color" || name == "scrollbar-color" || name == "image-rendering" ||
           name == "bbl-zero-clip" || name == "clip-path" || name == "visibility";
}

inline bool is_inline_transform_property(std::string_view name) {
    return name == "transform" || name == "transform-origin" || name == "scale" ||
           name == "translate" || name == "rotate";
}

inline bool is_inherited_paint_only_property(std::string_view name) {
    return name == "color" || name == "cursor" || name == "text-shadow" || name == "fill" ||
           name == "stroke" || name == "fill-opacity" || name == "stroke-opacity" ||
           name == "caret-color" || name == "accent-color";
}

inline bool is_inline_paint_only_property(std::string_view name) {
    return is_inherited_paint_only_property(name) || name == "opacity" ||
           name == "background-color" || name == "background-clip" || name == "background-origin" ||
           name == "border-color" || name == "border-top-color" || name == "border-right-color" ||
           name == "border-bottom-color" || name == "border-left-color" || name == "box-shadow" ||
           name == "filter" || name == "backdrop-filter" || name == "mix-blend-mode" ||
           name == "clip-path" || name == "z-index" || name == "bbl-background-color" ||
           name == "bbl-background-image" || name == "bbl-background-position" ||
           name == "bbl-background-size" || name == "bbl-background-repeat" ||
           name == "bbl-mask-image" || name == "bbl-mask-position" || name == "bbl-mask-size" ||
           name == "bbl-mask-repeat";
}

template <typename Map, typename Pred>
inline bool any_changed_style_property(const Map& old_props, const Map& new_props, Pred&& pred) {
    for (const auto& [name, old_val] : old_props) {
        const auto it = new_props.find(name);
        if ((it == new_props.end() || it->second != old_val) && pred(std::string_view{name}))
            return true;
    }
    for (const auto& [name, new_val] : new_props) {
        static_cast<void>(new_val);
        if (!old_props.contains(name) && pred(std::string_view{name}))
            return true;
    }
    return false;
}

struct InlineStyleChangeFlags {
    bool inherited_decoration = false;
    bool inherited_paint = false;
    bool layout = false;
    bool transform = false;
    bool outline = false;
};

template <typename Map>
inline InlineStyleChangeFlags classify_inline_style_changes(const Map& old_props,
                                                            const Map& new_props) {
    InlineStyleChangeFlags flags{};
    any_changed_style_property(old_props, new_props, [&](std::string_view name) {
        if (is_inherited_decoration_property(name))
            flags.inherited_decoration = true;
        if (is_inherited_paint_only_property(name))
            flags.inherited_paint = true;
        if (name == "color")
            flags.outline = true;
        if (is_inline_transform_property(name))
            flags.transform = true;
        else if (!is_inline_paint_only_property(name))
            flags.layout = true;
        return false;
    });
    return flags;
}

template <typename Map>
inline bool style_properties_touch_inherited_decoration(const Map& old_props,
                                                        const Map& new_props) {
    return any_changed_style_property(old_props, new_props, [](std::string_view name) {
        return is_inherited_decoration_property(name);
    });
}

/**
 * The projection rewrites custom property values for RmlUi (units, math, fonts, colours). A
 * CSSOM read wants the specified text, so each authored custom property also declares this
 * private twin holding it verbatim, its var() references naming the other twins.
 */
inline constexpr std::string_view specified_custom_prefix = "--bbl-specified";

inline bool is_authored_custom_property(std::string_view name) {
    return name.starts_with("--") && !name.starts_with("--bbl-");
}

inline std::string specified_custom_property(std::string_view name) {
    return std::string(specified_custom_prefix) + std::string(name);
}

inline std::string specified_custom_value(std::string value) {
    for (std::size_t at = value.find("var(--"); at != std::string::npos;
         at = value.find("var(--", at + 4)) {
        if (std::string_view(value).substr(at + 4).starts_with("--bbl-"))
            continue;
        value.insert(at + 4, specified_custom_prefix);
    }
    return value;
}

std::string with_specified_custom_properties(std::string_view source);
std::string rml_css_background_positions(std::string value);

inline void replace_all(std::string& text, std::string_view needle, std::string_view replacement) {
    std::size_t position = 0;
    while ((position = text.find(needle, position)) != std::string::npos) {
        text.replace(position, needle.size(), replacement);
        position += replacement.size();
    }
}

/**
 * An inline SVG's packaged <image> rasters as base64 data URLs. The compiler
 * marks each packaged href `data-bbl-href`; RmlUi's SVG plugin hands LunaSVG
 * nothing but the markup, so the bytes travel inside it.
 */
std::string inline_svg_images(std::string markup);

#if BBLITE_HAS_IMAGE_DECODER
constexpr std::size_t ui_image_dimension_max_entries = 2048;
constexpr std::size_t ui_image_dimension_max_key_bytes = 4096;

inline void retire_expired_image_entries(Engine& engine) {
    std::erase_if(engine.ui_image_cache, [](const auto& entry) {
        return entry.second.bitmap.expired() && !entry.second.has_dimensions;
    });
}

inline bool can_cache_image_dimensions(const Engine& engine, const std::string& source) noexcept {
    return source.size() <= ui_image_dimension_max_key_bytes &&
           engine.ui_image_dimension_entries < ui_image_dimension_max_entries;
}

inline void cache_image_dimensions(Engine& engine, const std::string& source,
                                   Engine::UiImageCacheEntry& entry, int width, int height) {
    if (entry.has_dimensions || !can_cache_image_dimensions(engine, source))
        return;
    entry.width = width;
    entry.height = height;
    entry.has_dimensions = true;
    ++engine.ui_image_dimension_entries;
}

/** Packaged images share premultiplied pixels only while a draw retains them. */
template <class Read>
std::shared_ptr<const UiElementRecord::CanvasBitmap>
ui_image_bitmap(Engine& engine, const std::string& source, Read read) {
    auto& images = engine.ui_image_cache;
    if (const auto found = images.find(source); found != images.end())
        if (auto bitmap = found->second.bitmap.lock())
            return bitmap;
    auto bitmap = pal::canvas_bitmap(pal::decode_image(read()));
    // A data URL can carry an entire image in its key. Retire expired keys on a miss.
    retire_expired_image_entries(engine);
    auto& entry = images[source];
    entry.bitmap = bitmap;
    cache_image_dimensions(engine, source, entry, bitmap->width, bitmap->height);
    return bitmap;
}

/** A source's decoded size the engine holds: a live bitmap's, else a bounded cached one. */
inline std::optional<std::pair<int, int>> cached_image_dimensions(const Engine& engine,
                                                                  const std::string& source) {
    const auto& images = engine.ui_image_cache;
    if (const auto found = images.find(source); found != images.end()) {
        if (const auto bitmap = found->second.bitmap.lock())
            return std::pair<int, int>{bitmap->width, bitmap->height};
        if (found->second.has_dimensions)
            return std::pair<int, int>{found->second.width, found->second.height};
    }
    return std::nullopt;
}

/** Keeps a source's decoded size, within the cache's bounds. */
inline void remember_image_dimensions(Engine& engine, const std::string& source, int width,
                                      int height) {
    if (can_cache_image_dimensions(engine, source))
        cache_image_dimensions(engine, source, engine.ui_image_cache[source], width, height);
}
#endif
std::string normalize_html_entities_for_rml(std::string_view markup);

inline UiElementRecord& ui_element(Engine& engine, UiElementHandle handle) {
    return handle_at(engine.ui_elements, handle);
}

inline void note_attribute_order(UiElementRecord& record, const std::string& name) {
    if (std::find(record.attribute_order.begin(), record.attribute_order.end(), name) ==
        record.attribute_order.end())
        record.attribute_order.push_back(name);
}

inline void mark_ui_record_changed(Engine& engine, UiElementHandle handle,
                                   bool style_changed = false) {
    mark_ui_records_changed(engine, {handle},
                            style_changed || ui_element(engine, handle).tag == "style");
}

inline bool ui_scene_overlay(const Engine& engine) {
    return !engine.dom_input || engine.dom_input->canvas_background;
}

#if BBLITE_HAS_BROWSER_FILE
inline bool ui_object_url_image(const UiElementRecord& record, std::string_view source) {
    return record.tag == "img" && js::is_object_url(source);
}
#endif

inline void mark_ui_changed(Engine& engine, const UiElementRecord& record) {
    mark_ui_changed(engine, record.tag == "style");
}

/** Invoke `callback(token)` for each ASCII whitespace-delimited token in `text`. */
template <typename Callback>
inline void for_each_whitespace_token(std::string_view text, Callback&& callback) {
    std::size_t pos = 0;
    while (pos < text.size()) {
        while (pos < text.size() && std::isspace(static_cast<unsigned char>(text[pos])))
            ++pos;
        const std::size_t begin = pos;
        while (pos < text.size() && !std::isspace(static_cast<unsigned char>(text[pos])))
            ++pos;
        if (begin < pos)
            callback(text.substr(begin, pos - begin));
    }
}

inline bool ui_record_has_class(const UiElementRecord& record, std::string_view class_name) {
    const auto attribute = record.attributes.find("class");
    if (attribute == record.attributes.end())
        return false;
    bool matched = false;
    for_each_whitespace_token(attribute->second, [&](std::string_view token) {
        if (!matched && token == class_name)
            matched = true;
    });
    return matched;
}

inline bool ui_activation_disabled(const UiElementRecord& record) {
    return (record.tag == "button" || record.tag == "input" || record.tag == "textarea" ||
            record.tag == "select" || record.tag == "option") &&
           record.attributes.contains("disabled");
}

// Cross-TU retained DOM / media / script helpers (defined in pal_ui_rml_dom.cpp and pal_ui_rml_media.cpp)
std::optional<UiElementHandle> ui_svg_root(const Engine& engine, UiElementHandle element);
void normalize_select_selection(Engine& engine, UiElementHandle parent,
                                UiElementHandle preferred = {});
bool ui_prepare_content_replacement(Engine& engine, UiElementRecord& record);
void fire_element_event(Engine& engine, UiElementHandle element, const char* type);
#if BBLITE_WORKERS
std::shared_ptr<UiImageRequest> image_request(Engine& engine, UiElementHandle element,
                                              bool notifies = false);
void select_media_resource(Engine& engine, UiElementHandle element, bool playing);
#endif
void queue_details_toggle(Engine& engine, UiElementHandle element);
void prepare_script(Engine& engine, UiElementHandle element);
void prepare_subtree_scripts(Engine& engine, UiElementHandle node);
void prepare_connected_scripts(Engine& engine, UiElementHandle node);
bool ui_is_link(const UiElementRecord& record);
bool ui_activates_link(const UiElementRecord& record);
bool ui_activates_label(const Engine& engine, const UiElementRecord& record);
/** A pointer's click that no device pressed: a script's, a label's or a key's. */
PlatformMouseEvent ui_click_event(std::vector<DomEventTarget> path, bool trusted);
/** The radios of a radio button group, the given one included; none for a radio alone. */
std::vector<UiElementHandle> ui_radio_group(Engine& engine, UiElementHandle radio);
/** A checked radio unchecks the others of its group. */
void settle_radio(Engine& engine, UiElementHandle element);
bool ui_focusable(Engine& engine, UiElementHandle element);
bool ui_is_focus_target(Engine& engine, UiElementHandle element);
std::vector<UiElementHandle> ui_svg_tree(const Engine& engine, UiElementHandle root);
std::optional<UiElementHandle> ui_svg_next_tab_stop(Engine& engine, UiElementHandle root,
                                                    std::optional<UiElementHandle> from,
                                                    int direction);

struct RetainedUiSelectorTree {
    using Node = UiElementHandle;
    Engine& engine;
    /** The focused element, for a tree that reads interaction states. */
    std::optional<Node> focused{};
    /** Hover and active are the projection's: an SVG shape, drawn in its root's markup, has none. */
    bool pointer_states = true;
    static constexpr Node document{invalid_handle - 1, 0};
    bool root(Node node) const { return node == engine.ui_document_roots.html; }
    bool valid(Node node) const {
        return node == document || node.value < engine.ui_elements.size();
    }
    bool element(Node node) const {
        return valid(node) && node != document && ui_element(engine, node).tag != "#text";
    }
    static bool matches_language(std::string_view language, const std::string& range) {
        return Rml::ElementUtilities::MatchesLanguage(
            Rml::StringView(language.data(), language.data() + language.size()), range);
    }
    bool matches_tag(Node node, const std::string& name) const {
        const auto& record = ui_element(engine, node);
        return record.svg_namespace ? record.tag == name : ascii_iequals(record.tag, name);
    }
    bool same_type(Node a, Node b) const {
        const auto& first = ui_element(engine, a);
        const auto& second = ui_element(engine, b);
        return first.svg_namespace == second.svg_namespace && first.tag == second.tag;
    }
    Node parent(Node node) const {
        if (node == document)
            return {};
        const auto& record = ui_element(engine, node);
        return record.attached_to_root ? document : Node{record.parent};
    }
    std::size_t child_count(Node node) const {
        if (node == document)
            return engine.ui_root_children.size();
        const auto& record = ui_element(engine, node);
        if (!record.inner_rml.empty())
            throw std::runtime_error(
                "Dynamic UI queries into innerHTML need an authored markup tree.");
        return record.children.size();
    }
    Node child(Node node, std::size_t index) const {
        return node == document ? engine.ui_root_children.at(index)
                                : ui_element(engine, node).children.at(index);
    }
    std::optional<std::string_view> attribute(Node node, const std::string& name) const {
        const auto& record = ui_element(engine, node);
        const auto& attributes = record.attributes;
        const auto found = attributes.find(record.svg_namespace ? name : js::string_lower(name));
        return found == attributes.end() ? std::nullopt
                                         : std::optional<std::string_view>{found->second};
    }
    bool has_class(Node node, const std::string& name) const {
        return ui_record_has_class(ui_element(engine, node), name);
    }
    bool empty(Node node) const {
        if (!ui_element(engine, node).text.empty())
            return false;
        for (std::size_t index = 0; index < child_count(node); ++index) {
            const auto candidate = child(node, index);
            if (element(candidate) || !ui_element(engine, candidate).text.empty())
                return false;
        }
        return true;
    }
    /** Focus, `:checked` and `:disabled` are the document's own state; hover and active
     * the UI projection's, as its last update applied them to the styles. */
    bool state(Node node, UiSelectorTestKind kind) const {
        if (!focused)
            throw std::logic_error("A selector tree without a focus reads no interaction state.");
        if (!pointer_states &&
            (kind == UiSelectorTestKind::Hover || kind == UiSelectorTestKind::Active))
            throw std::runtime_error("Pointer state selectors on SVG shapes require SVG DOM "
                                     "projection.");
        const auto& record = ui_element(engine, node);
        switch (kind) {
        case UiSelectorTestKind::Hover:
            return (record.pointer_states & ui_pointer_hover) != 0;
        case UiSelectorTestKind::Active:
            return (record.pointer_states & ui_pointer_active) != 0;
        case UiSelectorTestKind::Focus:
            return node == *focused;
        case UiSelectorTestKind::FocusVisible:
            return node == *focused && engine.ui_focus_visible;
        case UiSelectorTestKind::FocusWithin:
            for (auto cursor = *focused; valid(cursor) && cursor != document;
                 cursor = parent(cursor))
                if (cursor == node)
                    return true;
            return false;
        case UiSelectorTestKind::Disabled:
            return ui_activation_disabled(record);
        case UiSelectorTestKind::Checked: {
            if (record.tag == "option")
                return ui_get_selected(engine, node);
            const auto type = record.attributes.find("type");
            return record.tag == "input" && type != record.attributes.end() &&
                   (ascii_iequals(type->second, "checkbox") ||
                    ascii_iequals(type->second, "radio")) &&
                   ui_get_checked(engine, node);
        }
        default:
            throw std::logic_error("A selector test is not an interaction state.");
        }
    }
};

namespace pal {

using pal::detail::css_identifier_character;

Rml::ColourbPremultiplied canvas_color(std::string_view source);

class UiEventListener final : public Rml::EventListener {
public:
    UiEventListener(Engine& engine, UiElementHandle element, std::string event,
                    bool& default_prevented, bool& projecting, bool& native_focus_pending,
                    const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets)
        : engine(engine), element(element), event_type(std::move(event)),
          default_prevented(default_prevented), projecting(projecting),
          native_focus_pending(native_focus_pending), event_targets(event_targets) {}

    void ProcessEvent(Rml::Event& event) override;
    void OnDetach(Rml::Element*) override { detached = true; }
    bool unused() const { return detached && !dispatching; }

    /** A bubbling, non-cancelable event an edit fires at the control. */
    static void dispatch_form_event(Engine& engine, UiElementHandle element, const char* name);

private:
    bool detached = false;
    bool dispatching = false;

    Engine& engine;
    UiElementHandle element;
    std::string event_type;
    bool& default_prevented;
    bool& projecting;
    bool& native_focus_pending;
    const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets;
};

UiComputedStyle ui_serialized_computed_style(Rml::Element& element,
                                             const UiSelectTopLayer& top_layer,
                                             const std::vector<std::string>& custom_properties,
                                             bool transform);

struct UiRmlRuntime;

/**
 * Every click RmlUi makes, before any of its elements: the program's document owns what a click
 * activates (`UiActivation`), so RmlUi's own default never runs there. A key's click is dispatched
 * from here; a pointer's was, with its release.
 */
class UiClickListener final : public Rml::EventListener {
public:
    explicit UiClickListener(UiRmlRuntime& runtime) : runtime(runtime) {}
    void ProcessEvent(Rml::Event& event) override;

private:
    UiRmlRuntime& runtime;
};

class UiTransitionListener final : public Rml::EventListener {
public:
    UiTransitionListener(std::vector<std::pair<DomEventTarget, std::string>>& ended,
                         const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets)
        : ended(ended), event_targets(event_targets) {}

    void ProcessEvent(Rml::Event& event) override {
        const auto target = event_targets.find(event.GetTargetElement());
        if (target != event_targets.end())
            ended.emplace_back(target->second, event.GetParameter<Rml::String>("property", ""));
    }

private:
    std::vector<std::pair<DomEventTarget, std::string>>& ended;
    const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets;
};

class UiScrollListener final : public Rml::EventListener {
public:
    UiScrollListener(std::vector<DomEventTarget>& scrolled,
                     const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets)
        : scrolled(scrolled), event_targets(event_targets) {}

    void ProcessEvent(Rml::Event& event) override {
        const auto target = event_targets.find(event.GetTargetElement());
        if (target == event_targets.end())
            return;
        if (std::find(scrolled.begin(), scrolled.end(), target->second) == scrolled.end())
            scrolled.push_back(target->second);
    }

private:
    std::vector<DomEventTarget>& scrolled;
    const std::unordered_map<Rml::Element*, DomEventTarget>& event_targets;
};

template <typename T> class UiValueScope {
public:
    UiValueScope(const UiValueScope&) = delete;
    UiValueScope& operator=(const UiValueScope&) = delete;
    explicit UiValueScope(T& value, T next) : value(value), previous(std::exchange(value, next)) {}
    ~UiValueScope() { value = previous; }

private:
    T& value;
    T previous;
};

class UiFlagScope : public UiValueScope<bool> {
public:
    explicit UiFlagScope(bool& flag) : UiValueScope(flag, true) {}
};

/** The platform text input a focused control opens: its keyboard and autocorrection. */
struct UiTextInputProperties {
    SDL_TextInputType type = SDL_TEXTINPUT_TYPE_TEXT;
    bool autocorrect = true;
};

/**
 * `inputmode` (a known keyword) selects the keyboard, else the input `type`; a password stays
 * hidden. Autocorrection follows the inherited `spellcheck` state, as on mobile browsers.
 */
UiTextInputProperties ui_text_input_properties(const Rml::Element& control);

/** Keep RmlUi animations on the same clock as browser-facing scene time. */
class UiSystemInterface final : public SystemInterface_SDL {
public:
    explicit UiSystemInterface(SDL_Window* window) : SystemInterface_SDL(window), window(window) {}

    /** The projection's context, whose focused control opens the platform text input. */
    Rml::Context* context = nullptr;

    void ActivateKeyboard(Rml::Vector2f caret_position, float line_height) override;

    /** A Window display's published capture time (`set_ui_rml_time`). */
    std::optional<double> time_ms;

    double GetElapsedTime() override;

    /** A layout RmlUi does not represent (a table's collapsed borders) refuses at run time. */
    void LayoutNotRepresented(Rml::Element*, const Rml::String& reason) override;

    void SetMouseCursor(const Rml::String& name) override;

    void JoinPath(Rml::String& translated_path, const Rml::String& document_path,
                  const Rml::String& path) override;

private:
    SDL_Window* window;
};

std::string quote_css_font_family(std::string family);
void replace_css_identifier(std::string& text, std::string_view identifier,
                            std::string_view replacement);
std::span<const std::string_view> ui_time_longhands(std::string_view shorthand);
bool is_ui_motion_property(std::string_view name);
std::string rml_css_time_longhand_resets(std::string_view source);
std::string rml_css_filter_arguments(std::string value);
UiSvgShadows resolve_svg_shadows(Rml::Element& element, const std::string& value);
std::string rml_css_colors(std::string value);
std::string rml_css_resolve_variable_colors(std::string value);
std::string rml_css_density_units(std::string value);

/**
 * A single-value filter function's plain argument as the number its pinned instancer reads: a
 * fraction, radians (`rad`) or CSS pixels (`px`), since RmlUi's transitions interpolate numbers,
 * not text (Filter Effects 1 §11.1). Math, negative amounts and other units stay text.
 */
class UiFilterAmountParser final : public Rml::PropertyParser {
public:
    bool ParseValue(Rml::Property& property, const Rml::String& value,
                    const Rml::ParameterMap& parameters) const override;
};

/**
 * A pinned filter function whose arguments resolve per element (UiResolvedFilter). Its default is
 * the pinned one, the function's initial value for interpolation, which RmlUi interpolates it
 * from or to when the other filter list lacks it.
 */
class UiFilterInstancer final : public Rml::FilterInstancer {
    Rml::FilterInstancer& original;
    Rml::PropertyId arguments;
    // A typed amount's unit (UiFilterAmountParser); empty for a fraction.
    std::string unit;

public:
    explicit UiFilterInstancer(Rml::FilterInstancer& source);
    bool ResolveAnimationFilter(Rml::Element& element, const Rml::FilterDeclaration& source,
                                Rml::FilterDeclaration& resolved) const override;
    Rml::SharedPtr<Rml::Filter> InstanceFilter(const Rml::String& name,
                                               const Rml::PropertyDictionary& properties) override;
};

/** Filter values stay in browser units until their inherited variables resolve. */
template <typename Project>
std::string project_css_outside_filters(const std::string& source, Project&& project) {
    std::string result;
    std::size_t segment = 0, boundary = 0;
    char quote = 0;
    int parentheses = 0;
    for (std::size_t index = 0; index < source.size(); ++index) {
        const char token = source[index];
        if (token == '\\') {
            ++index;
            continue;
        }
        if (quote) {
            if (token == quote)
                quote = 0;
            continue;
        }
        if (token == '\'' || token == '"') {
            quote = token;
            continue;
        }
        if (token == '/' && index + 1 < source.size() && source[index + 1] == '*') {
            const auto end = source.find("*/", index + 2);
            if (end == std::string::npos)
                break;
            if (trim_css_token(std::string_view(source).substr(boundary, index - boundary)).empty())
                boundary = end + 2;
            index = end + 1;
            continue;
        }
        if (token == '(' || token == '[')
            ++parentheses;
        if (token == ')' || token == ']')
            --parentheses;
        if (parentheses)
            continue;
        if (token == ';' || token == '{' || token == '}')
            boundary = index + 1;
        const auto name =
            trim_css_token(std::string_view(source).substr(boundary, index - boundary));
        if (token != ':' || !(css_property_name_equals(name, "filter") ||
                              name.starts_with(specified_custom_prefix)))
            continue;
        auto end = index + 1;
        int depth = 0;
        char value_quote = 0;
        for (; end < source.size(); ++end) {
            const char current = source[end];
            if (current == '\\') {
                ++end;
                continue;
            }
            if (value_quote) {
                if (current == value_quote)
                    value_quote = 0;
                continue;
            }
            if (current == '\'' || current == '"') {
                value_quote = current;
                continue;
            }
            if (current == '/' && end + 1 < source.size() && source[end + 1] == '*') {
                const auto close = source.find("*/", end + 2);
                if (close == std::string::npos) {
                    end = source.size();
                    break;
                }
                end = close + 1;
                continue;
            }
            if (current == '(')
                ++depth;
            else if (current == ')')
                --depth;
            else if (depth == 0 && (current == ';' || current == '}'))
                break;
        }
        result += project(source.substr(segment, boundary - segment));
        result += source.substr(boundary, end - boundary);
        segment = end;
        index = end ? end - 1 : end;
    }
    result += project(source.substr(segment));
    return result;
}

/** Removes, in one pass, each declaration whose property name `taken` accepts; the last's value. */
template <typename Taken> std::string take_css_declarations(std::string& style, Taken&& taken) {
    std::string retained;
    std::string result;
    const std::string_view source = style;
    for_each_css_declaration(source, [&](std::string_view declaration) {
        const std::size_t colon = declaration.find(':');
        if (colon != std::string_view::npos &&
            taken(trim_css_token(declaration.substr(0, colon)))) {
            result = std::string(trim_css_token(declaration.substr(colon + 1)));
        } else if (!trim_css_token(declaration).empty()) {
            if (!retained.empty())
                retained += ';';
            retained += declaration;
        }
    });
    style = std::move(retained);
    return result;
}

inline std::string take_css_declaration(std::string& style, std::string_view requested_name) {
    return take_css_declarations(style, [requested_name](std::string_view name) {
        return css_property_name_equals(name, requested_name);
    });
}

inline bool is_private_ui_declaration(std::string_view declaration) {
    const std::size_t first = declaration.find_first_not_of(" \t\r\n");
    return first != std::string_view::npos && declaration.substr(first).starts_with("--bbl-") &&
           !declaration.substr(first).starts_with("--bbl-text-gradient");
}

/** Read the last matching declaration without copying or rewriting the rest of the list. */
inline std::string_view last_css_declaration(std::string_view style, std::string_view name,
                                             bool public_only = false) {
    std::string_view value;
    for_each_css_declaration(style, [&](std::string_view declaration) {
        const auto colon = declaration.find(':');
        if (colon != std::string_view::npos &&
            css_property_name_equals(trim_css_token(declaration.substr(0, colon)), name) &&
            !(public_only && is_private_ui_declaration(declaration)))
            value = trim_css_token(declaration.substr(colon + 1));
    });
    return value;
}

std::string filter_private_ui_declarations(std::string_view style, bool retain_private);
std::string ui_style_rule_selector(const UiStyleRule& rule, bool origin_only = false);
std::uint32_t ui_style_rule_specificity(const UiStyleRule& rule);

struct CascadedUiDeclaration {
    std::uint32_t specificity = 0;
    std::size_t source_order = 0;
    std::string value;
    bool important = false;
};

inline void consider_cascaded_declaration(CascadedUiDeclaration& current, std::string_view value,
                                          std::uint32_t specificity, std::size_t source_order) {
    const auto [declared, important] = split_css_important(value);
    if (declared.empty() ||
        (!current.value.empty() &&
         std::tuple(important, specificity, source_order) <
             std::tuple(current.important, current.specificity, current.source_order)))
        return;
    current = {specificity, source_order, std::string(declared), important};
}

/** Case-insensitive ASCII prefix test without allocating a lowered copy. */
inline bool ascii_istarts_with(std::string_view text, std::string_view prefix) {
    if (text.size() < prefix.size())
        return false;
    for (std::size_t i = 0; i < prefix.size(); ++i) {
        const unsigned char a = static_cast<unsigned char>(text[i]);
        const unsigned char b = static_cast<unsigned char>(prefix[i]);
        const char la =
            (a >= 'A' && a <= 'Z') ? static_cast<char>(a - 'A' + 'a') : static_cast<char>(a);
        const char lb =
            (b >= 'A' && b <= 'Z') ? static_cast<char>(b - 'A' + 'a') : static_cast<char>(b);
        if (la != lb)
            return false;
    }
    return true;
}

struct ProjectedUiStyleSource {
    std::string private_declarations;
    std::string public_declarations;
    bool declares_pointer_events = false;
};

ProjectedUiStyleSource project_ui_style_source(std::string_view style);

struct ResolvedUiStyle {
    std::string declarations, intrinsic_min_width, outline, outline_offset;
};

inline bool is_inline_level(Rml::Style::Display display) {
    return display == Rml::Style::Display::Inline || display == Rml::Style::Display::InlineBlock ||
           display == Rml::Style::Display::InlineFlex ||
           display == Rml::Style::Display::InlineTable;
}

struct GradientTextColor {
    double red = 0.0;
    double green = 0.0;
    double blue = 0.0;
};

std::vector<GradientTextColor> gradient_text_colors(std::string_view palette);

struct UiOutlineRing {
    Rml::ObserverPtr<Rml::Element> element;
    UiScopedStyleProperty position;
    std::string style;
    std::array<Rml::Vector2f, 4> radii{};
};

/** Inputs outside the projected shape records that determine a drawing. */
struct UiSvgDrawingInputs {
    Rml::Colourb color;
    bool parent_ignores_pointer = false;
    std::vector<UiElementHandle> pointer_targets;
    std::optional<UiSvgTextStyle> text;
    bool operator==(const UiSvgDrawingInputs&) const = default;
};

/** Retain resolved values, never font callbacks or pointers into the cascade. */
struct UiSvgDrawing {
    UiSvgDrawingInputs inputs;
    bool external_inputs = false;
    // The local extent of each shape and its immediate group, before viewport mapping.
    std::unordered_map<std::uint32_t, pal::UiSvgBounds> bounds;
    bool current_color = false;
    std::vector<std::tuple<UiElementHandle, std::size_t, std::uint32_t, std::string>> rules;
    struct Face {
        std::string family;
        int weight;
        std::string resolved;
    };
    std::vector<Face> faces;
};

/** Where a canvas's text paints: within its surface, outside what clears erased. */
struct UiCanvasTextClip {
    Rml::Geometry cleared, surface;
};

struct UiCachedCanvasDraw {
    Rml::CompiledGeometryHandle geometry{};
    Rml::Geometry text_geometry;
    Rml::Texture text_texture;
    /** A text's face, which owns its texture, and the face's version that made it. */
    Rml::FontFaceHandle text_face;
    int text_face_version = 0;
    /** The texture of a text's shadow, which its geometry reads. */
    Rml::CallbackTexture shadow;
    /** Null for a text that paints whole. */
    std::shared_ptr<UiCanvasTextClip> clip;
    void render_text(Rml::RenderManager& manager, Rml::Vector2f offset) const;
    /** The pixels a blit draws. */
    std::shared_ptr<const UiElementRecord::CanvasBitmap> bitmap;
    bool nearest_sampling = false;
};

struct UiCachedCanvasState {
    bool valid = false;
    std::uint64_t draw_revision = 0;
    double canvas_width = 0.0;
    double canvas_height = 0.0;
    double scale_x = 0.0;
    double scale_y = 0.0;
    std::vector<UiCachedCanvasDraw> draws;

    /** Whether each text's face still has the texture its geometry reads. */
    [[nodiscard]] bool texts_current() const {
        return std::all_of(draws.begin(), draws.end(), [](const UiCachedCanvasDraw& draw) {
            return !draw.text_face || Rml::GetFontEngineInterface()->GetVersion(draw.text_face) ==
                                          draw.text_face_version;
        });
    }
};

/** The children a projection last saw: names, which keep none of the elements. */
struct ProjectedChildren : std::vector<UiElementHandle> {
    ProjectedChildren() = default;
    ProjectedChildren(const std::vector<UiElementRef>& children)
        : std::vector<UiElementHandle>(children.begin(), children.end()) {}
    ProjectedChildren& operator=(const std::vector<UiElementRef>& children) {
        assign(children.begin(), children.end());
        return *this;
    }
    [[nodiscard]] bool operator==(const std::vector<UiElementRef>& children) const {
        return std::equal(begin(), end(), children.begin(), children.end());
    }
};

struct ProjectedUiElement {
    Rml::Element* element = nullptr;
    std::string text;
    std::string inner_rml;
    std::string svg_markup;
    std::unique_ptr<UiSvgDrawing> svg_drawing;
    std::uint64_t svg_drawing_revision = 0;
    std::uint64_t svg_rect_drawing_revision = 0;
    Rml::Vector2f svg_rect_origin{};
    Rml::Vector2f svg_rect_size{};
    float svg_rect_dpi = 0.0f;
    bool svg_shapes_rects_valid = false;
    bool svg_markup_deferred = false;
    bool needs_initial_style_replay = false;
    // A created SVG root's drawn geometry and viewBox, and its pointer-events while only children
    // take it.
    std::vector<UiSvgHitShape> svg_hits;
    std::optional<std::array<double, 4>> svg_view_box;
    UiScopedStyleProperty svg_pointer_events;
    FlatStringMap<std::string> attributes;
    FlatStringMap<std::string> style_properties;
    std::vector<std::string> style_property_order;
    std::string resolved_style;
    std::string outline;
    std::string outline_offset;
    std::unique_ptr<UiOutlineRing> outline_ring;
    std::string resolved_transform_origin;
    std::string cached_transform_origin_raw;
    double cached_transform_origin_w = -1.0;
    double cached_transform_origin_h = -1.0;
    double cached_transform_origin_vp_w = -1.0;
    double cached_transform_origin_vp_h = -1.0;
    double cached_transform_origin_font = -1.0;
    UiElementHandle parent{};
    ProjectedChildren child_order;
    std::string intrinsic_min_width;
    std::optional<float> form_spacing;
    bool text_wrapped = false;
    bool markup_content_overridden = false;
    /** The shrink-to-fit width the intrinsic pass sets, over the element's own inline width. */
    UiScopedStyleProperty intrinsic_width;
    std::uint8_t interaction_states = 0;
    bool had_pointer_listeners = false;
    bool branch_changed = false;
    /** Its last metrics were read mid-animation: the update that ends it reads the final ones. */
    bool metrics_animating = false;
    FlatStringMap<bool> event_listeners_attached;
    UiCachedCanvasState canvas_cache;
};

struct ProjectedGradientText {
    Rml::ObserverPtr<Rml::Element> element;
    std::vector<Rml::Element*> gradient_text_elements;
    std::vector<GradientTextColor> gradient_text_colors;
    std::vector<std::uint32_t> rendered_colors;
    std::vector<double> rendered_positions;
    std::vector<double> rendered_half_extents;
    double rendered_phase = 0.0;
    double scale = 1.0;
};

/** The CSS initial font size (medium), in CSS pixels, which the user-agent sheet gives the root. */
inline constexpr int ui_initial_font_size = 16;

struct UiCpuProfile {
    const bool enabled = cpu_profile_enabled();
    std::uint64_t frame = 0;
    struct Sample {
        std::uint32_t updates = 0, changed = 0, text_batches = 0, text_nodes = 0;
        std::uint32_t full = 0, reproject = 0, compiled = 0, draws = 0, clips = 0;
        std::uint32_t released_geometry = 0, textures = 0, released_textures = 0;
        std::uint32_t masks = 0, snapshots = 0, gradients = 0;
        std::uint64_t triangles = 0, clip_pairs = 0;
        std::uint64_t texture_bytes = 0, compiled_bytes = 0;
        const char* text_path = "none";
        std::uint32_t fallback_node = invalid_handle;
        double projection = 0, context = 0, decorations = 0, intrinsic = 0;
        double rectangles = 0, outlines = 0, clipping = 0;
        std::uint32_t svg_hits = 0, svg_misses = 0;
        double svg_raster_ms = 0;
        double compile_ms = 0, release_geometry_ms = 0, texture_ms = 0, release_texture_ms = 0;
        double mask_ms = 0, snapshot_ms = 0, gradient_ms = 0, draw_ms = 0;
    } sample;
    double now() const {
        if (!enabled)
            return 0;
        static const double milliseconds_per_tick =
            1000.0 / static_cast<double>(SDL_GetPerformanceFrequency());
        return static_cast<double>(SDL_GetPerformanceCounter()) * milliseconds_per_tick;
    }
    void split(double& elapsed, double& previous) const {
        if (!enabled)
            return;
        const double current = now();
        elapsed += current - previous;
        previous = current;
    }
    struct Timer {
        const UiCpuProfile& cpu;
        double& elapsed;
        const double started;
        Timer(const UiCpuProfile& cpu, double& elapsed)
            : cpu(cpu), elapsed(elapsed), started(cpu.now()) {}
        ~Timer() {
            if (cpu.enabled)
                elapsed += cpu.now() - started;
        }
    };
};

#if BBLITE_UI_INLINE_SVG
/** A layer enlargement depends on scale and fractional device origin, not whole-pixel translation. */
struct UiSvgRasterPhase {
    float scale = 1;
    Rml::Vector2f offset{0, 0};
    bool operator==(const UiSvgRasterPhase&) const = default;
};

struct UiSvgRasterCacheKey {
    std::string source;
    int width = 0;
    int height = 0;
    std::uint32_t density_bits = 0;
    std::uint32_t viewport_x_bits = 0;
    std::uint32_t viewport_y_bits = 0;
    std::uint32_t phase_scale_bits = 0;
    std::uint32_t phase_ox_bits = 0;
    std::uint32_t phase_oy_bits = 0;
    bool operator==(const UiSvgRasterCacheKey&) const = default;
};

struct UiSvgRasterCacheKeyHash {
    std::size_t operator()(const UiSvgRasterCacheKey& k) const noexcept {
        std::size_t h = std::hash<std::string>{}(k.source);
        const auto mix = [&](std::uint64_t v) noexcept {
            hash_combine(h, std::hash<std::uint64_t>{}(v));
        };
        mix((static_cast<std::uint64_t>(static_cast<std::uint32_t>(k.width)) << 32) |
            static_cast<std::uint32_t>(k.height));
        mix((static_cast<std::uint64_t>(k.density_bits) << 32) | k.viewport_x_bits);
        mix((static_cast<std::uint64_t>(k.viewport_y_bits) << 32) | k.phase_scale_bits);
        mix((static_cast<std::uint64_t>(k.phase_ox_bits) << 32) | k.phase_oy_bits);
        return h;
    }
};

struct UiCachedSvgBitmap {
    int width = 0;
    int height = 0;
    std::vector<std::uint8_t> bgra;
};
#endif

/** Byte-bounded O(1) LRU cache shared by retained UI raster caches. */
template <typename Key, typename Value, typename Hash = std::hash<Key>> class ByteLruCache {
    struct Entry {
        Value value;
        std::size_t bytes = 0;
        typename std::list<const Key*>::iterator lru;
    };

    std::size_t max_bytes_ = 0;
    std::size_t total_bytes_ = 0;
    std::unordered_map<Key, Entry, Hash> entries_;
    std::list<const Key*> order_;

public:
    explicit ByteLruCache(std::size_t max_bytes) : max_bytes_(max_bytes) {}

    const Value* find(const Key& key) {
        const auto found = entries_.find(key);
        if (found == entries_.end())
            return nullptr;
        order_.splice(order_.end(), order_, found->second.lru);
        return &found->second.value;
    }

    void put(Key key, Value value, std::size_t entry_bytes) {
        if (entry_bytes > max_bytes_)
            return;
        if (const auto existing = entries_.find(key); existing != entries_.end()) {
            total_bytes_ -= existing->second.bytes;
            order_.erase(existing->second.lru);
            entries_.erase(existing);
        }
        while (total_bytes_ + entry_bytes > max_bytes_ && !order_.empty()) {
            const auto victim = entries_.find(*order_.front());
            order_.pop_front();
            if (victim != entries_.end()) {
                total_bytes_ -= victim->second.bytes;
                entries_.erase(victim);
            }
        }
        const auto [inserted, added] =
            entries_.emplace(std::move(key), Entry{std::move(value), entry_bytes, {}});
        if (added) {
            inserted->second.lru = order_.insert(order_.end(), &inserted->first);
            total_bytes_ += entry_bytes;
        }
    }

    void clear() {
        order_.clear();
        entries_.clear();
        total_bytes_ = 0;
    }
};

#if BBLITE_UI_INLINE_SVG
using UiSvgRasterCache =
    ByteLruCache<UiSvgRasterCacheKey, UiCachedSvgBitmap, UiSvgRasterCacheKeyHash>;
#endif

#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
class UiTextureDecode;
#endif

/**
 * RmlUi compiles retained geometry here and each PAL renderer consumes the
 * resulting self-contained frame using its own targets, sample count, and
 * compositing rules.
 */
class UiRenderRecorder final : public Rml::RenderInterface {
public:
    UiCpuProfile cpu;
    ~UiRenderRecorder() override;
#if BBLITE_HAS_BROWSER_FILE && BBLITE_HAS_IMAGE_DECODER
    // RmlUi can ask for a texture after the element was projected.
    std::unordered_map<std::string, std::weak_ptr<const UiElementRecord::CanvasBitmap>> blob_images;
#endif

    /**
     * Starts a `width` x `height` frame whose page lays out in `page` (`page_canvas`): every
     * position the page records moves by its origin, and the page paints nothing outside it.
     */
    void begin_frame(std::uint32_t width, std::uint32_t height, const PixelViewport& page);

    /** Whether the page viewport leaves part of the frame, a browser's letterbox, unpainted. */
    [[nodiscard]] bool letterboxed() const;

    /** Paints what the window shows outside the page viewport, the letterbox, in `color`. */
    void paint_letterbox(Rml::ColourbPremultiplied color);

    /**
     * An engine canvas's presented rectangle (`presented_canvas_rect`). Its
     * GPU content is opaque (the pin configures surfaces `alphaMode:
     * "opaque"`) and the renderer presents it beneath this frame, so what
     * the frame paints before the canvas, in paint order, is clipped out of
     * the rectangle.
     */
    struct CanvasOccluder {
        std::uint32_t canvas = invalid_handle;
        UiClipRect rect;
    };

    /** The engine canvases this frame paints, each occluding until it paints. */
    void occlude_until_painted(std::vector<CanvasOccluder> occluders);

    void canvas_painted(UiElementHandle canvas);

    /**
     * Appends the full-frame composite quad both scene renderers draw to
     * blend their resolved transparent UI layer over the frame. Recorded
     * here, once, so both GPU backends upload the frame's aggregate geometry
     * verbatim instead of copying it to append the quad themselves. No
     * `UiRenderDraw` references these vertices, so consumers that blend the
     * draws straight into their target carry them inert.
     */
    void append_composite_quad();

    Rml::CompiledGeometryHandle CompileGeometry(Rml::Span<const Rml::Vertex> vertices,
                                                Rml::Span<const int> indices) override;

    void EnableClipMask(bool enable) override { clip_mask_enabled = enable; }

    void RenderToClipMask(Rml::ClipMaskOperation operation, Rml::CompiledGeometryHandle handle,
                          Rml::Vector2f translation) override;

    Rml::CompiledFilterHandle CompileFilter(const Rml::String& name,
                                            const Rml::Dictionary& parameters) override;

    void ReleaseFilter(Rml::CompiledFilterHandle handle) override;

    Rml::LayerHandle PushLayer() override;

    void PopLayer() override;

    void CompositeLayers(Rml::LayerHandle source, Rml::LayerHandle destination,
                         Rml::BlendMode blend,
                         Rml::Span<const Rml::CompiledFilterHandle> handles) override;

    void RenderGeometry(Rml::CompiledGeometryHandle handle, Rml::Vector2f translation,
                        Rml::TextureHandle texture_handle) override;

    void RenderGeometryWithSampling(Rml::CompiledGeometryHandle handle, Rml::Vector2f translation,
                                    Rml::TextureHandle texture_handle, bool nearest);

    Rml::TextureHandle
    canvas_bitmap_texture(const std::shared_ptr<const UiElementRecord::CanvasBitmap>& bitmap);

    void ReleaseGeometry(Rml::CompiledGeometryHandle handle) override;

    Rml::TextureHandle LoadTexture(Rml::Vector2i& texture_dimensions,
                                   const Rml::String& source) override;

    void predecode_textures(std::span<const Rml::String> sources,
                            UiSystemInterface& system_interface);
    void clear_predecoded_textures() noexcept { predecoded_textures.clear(); }
    bool has_live_texture(const std::string& source) const noexcept {
        return live_texture_sources.contains(source);
    }

#if BBLITE_UI_INLINE_SVG
    /** The density SVG images rasterize at: the UI context's density-independent pixel ratio. */
    float raster_density = 1.0f;
    enum class SvgLayer { None, Sampled, Enlarged };
    SvgLayer svg_layer = SvgLayer::None;
    UiSvgRasterPhase svg_raster_phase(Rml::Element& element) const;
    /** Realm-scoped byte-bounded LRU cache of inline SVG rasters (shared by weak_ptr). */
    std::shared_ptr<UiSvgRasterCache> svg_raster_cache =
        std::make_shared<UiSvgRasterCache>(32u * 1024u * 1024u);

    /**
     * An SVG image LunaSVG rasterizes at `raster_density`. RmlUi scales a texture's dimensions
     * by that ratio, so they stay the image's intrinsic size while its pixels are the device's.
     */
    Rml::TextureHandle svg_texture(Rml::Vector2i& texture_dimensions,
                                   const std::vector<Rml::byte>& encoded,
                                   const std::optional<std::array<int, 4>>& mask_tint);
#endif

    Rml::TextureHandle GenerateTexture(Rml::Span<const Rml::byte> source,
                                       Rml::Vector2i source_dimensions) override;

    Rml::TextureHandle make_texture_handle(std::shared_ptr<const std::vector<std::uint8_t>> rgba,
                                           Rml::Vector2i dimensions);

    Rml::TextureHandle SaveLayerAsTexture() override;

    /** Before the pixels of the saved layers are read: the snapshots still deferred end. */
    void finish_snapshots();

    void ReleaseTexture(Rml::TextureHandle handle) override;

    Rml::CompiledShaderHandle CompileShader(const Rml::String& name,
                                            const Rml::Dictionary& parameters) override;

    void RenderShader(Rml::CompiledShaderHandle shader_handle,
                      Rml::CompiledGeometryHandle geometry_handle, Rml::Vector2f translation,
                      Rml::TextureHandle) override;

    void ReleaseShader(Rml::CompiledShaderHandle shader_handle) override;

    void EnableScissorRegion(bool enable) override { scissor_enabled = enable; }

    /** The page viewport in the frame: all the page paints. */
    Rml::Rectanglei frame_bounds() const { return page_bounds; }

    // The region draws and composites are limited to: the scissor while RmlUi
    // enables one, the whole page otherwise.
    Rml::Rectanglei active_scissor() const { return scissor_enabled ? scissor : frame_bounds(); }

    void SetScissorRegion(Rml::Rectanglei region) override;

    void SetTransform(const Rml::Matrix4f* new_transform) override;

    UiRenderFrame frame;
    UiRenderFrame previous_frame;
    struct TextureKey {
        std::uint64_t id = 0;
        std::uint32_t width = 0;
        std::uint32_t height = 0;
        std::uint32_t external_canvas = invalid_handle;
        bool operator==(const TextureKey&) const = default;
    };
    std::vector<TextureKey> previous_texture_keys;
    std::vector<TextureKey> current_texture_keys;
    bool has_recorded_frame = false;
    bool last_frame_unchanged = false;
    void finish_frame();

private:
    struct Geometry {
        std::uint64_t serial = 0;
        std::vector<Rml::Vertex> vertices;
        std::vector<int> indices;
    };

    struct Texture : UiRenderTexture {
        bool nearest = false;
        bool raster_image = false;
        bool transform_layer = false;
        std::string source_key;
        std::vector<UiRenderTexture> filtered_sizes;
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
        /** The decode of an image loaded at its header's size, until `realize` takes its pixels. */
        std::shared_ptr<UiTextureDecode> decode;
        /** The image's header declared a size, and its file did not decode: it paints nothing. */
        bool undecodable = false;
        /** No decode outlives its texture: an unstarted one is withdrawn, a started one awaited. */
        ~Texture();
        /** Before a draw: takes the pixels of `decode`. */
        void realize();
#endif
#if BBLITE_UI_INLINE_SVG
        const UiRenderTexture& svg_layer(std::uint64_t& next_id);
#endif

        const UiRenderTexture& for_quad(const Geometry& geometry, Rml::Vector2f painted_size,
                                        std::uint64_t& next_id);
    };

    struct PredecodedTexture {
        Rml::Vector2i dimensions{};
        std::shared_ptr<const std::vector<std::uint8_t>> rgba;
        bool nearest = false;
        bool raster_image = false;
        bool transform_layer = false;
    };
    std::unordered_map<std::string, PredecodedTexture> predecoded_textures;
    std::unordered_map<std::string, std::size_t> live_texture_sources;

    struct CanvasBitmapTexture {
        std::weak_ptr<const UiElementRecord::CanvasBitmap> bitmap;
        Rml::TextureHandle handle{};
    };

    enum class GradientFunction {
        linear,
        radial,
        conic,
    };

    struct GradientStop {
        float position = 0.0f;
        Rml::ColourbPremultiplied color{};
    };

    struct GradientShader {
        GradientFunction function = GradientFunction::linear;
        bool repeating = false;
        Rml::Vector2f p{};
        Rml::Vector2f v{};
        std::vector<GradientStop> stops;
        Rml::TextureHandle texture{};
        std::string cache_key;
        Rml::Vector2f minimum{};
        Rml::Vector2f extent{};
        Rml::Vector2i dimensions{};
    };
    struct CachedGradientTexture {
        Rml::TextureHandle texture{};
        std::size_t ref_count = 0;
        std::size_t bytes = 0;
        std::list<std::string>::iterator lru_it{};
    };
    static constexpr std::size_t max_cached_gradient_entries = 32;
    static constexpr std::size_t max_cached_gradient_bytes = 32u * 1024u * 1024u;
    std::unordered_map<std::string, CachedGradientTexture> cached_gradient_textures;
    std::list<std::string> gradient_texture_lru;
    std::size_t cached_gradient_lru_bytes = 0;
    void release_gradient_texture(GradientShader& shader);

    static Rml::ColourbPremultiplied sample_gradient(const GradientShader& shader,
                                                     Rml::Vector2f coordinate);

    Rml::Rectanglei scissor{};
    Rml::Matrix4f transform = Rml::Matrix4f::Identity();
    /** The page viewport in the frame, and the translation to its origin when it has one. */
    Rml::Rectanglei page_bounds{};
    std::optional<Rml::Matrix4f> page_origin;
    std::uint64_t next_texture_id = 1;
    bool scissor_enabled = false;
    bool nearest_sampling = false;
    struct BackdropLayer {
        Rml::Rectanglei region{};
        float sigma = 0;
    };
    struct Layer {
        std::uint32_t id = 0;
        std::optional<BackdropLayer> backdrop;
        UiFrameCheckpoint checkpoint{};
    };
    struct ClipMaskCacheKey {
        Rml::ClipMaskOperation operation = Rml::ClipMaskOperation::Set;
        std::uint64_t geometry_serial = 0;
        std::uint64_t input_mask_id = 0;
        std::uint32_t tx_bits = 0, ty_bits = 0;
        std::array<std::uint32_t, 16> transform_bits{};
        bool operator==(const ClipMaskCacheKey&) const = default;
    };
    struct ClipMaskCacheKeyHash {
        std::size_t operator()(const ClipMaskCacheKey& k) const noexcept {
            std::size_t h = static_cast<std::size_t>(k.operation) * 0x9e3779b97f4a7c15ULL;
            const auto mix = [&h](std::uint64_t v) {
                hash_combine(h, static_cast<std::size_t>(v));
            };
            mix(k.geometry_serial);
            mix(k.input_mask_id);
            mix(k.tx_bits);
            mix(k.ty_bits);
            for (const std::uint32_t bits : k.transform_bits)
                mix(bits);
            return h;
        }
    };
    struct ClipMaskData {
        std::uint64_t mask_id = 0;
        std::vector<UiClipTriangle> triangles;
        std::vector<UiClipBox> boxes;
        UiClipBox bounds;
        UiClipMaskInfo info;
        // When SetInverse subtracted a convex fan from page_bounds, store that hull so
        // CompositeLayers can subtract it directly from the composite rect without re-clipping.
        std::vector<UiClipPoint> inverted_hull;
        UiClipBox inverted_hull_bounds;
    };
    std::vector<Layer> layers;
    std::shared_ptr<const ClipMaskData> clip_mask_state;
    std::uint64_t next_geometry_serial = 0;
    std::uint64_t next_mask_id = 0;
    std::unordered_map<ClipMaskCacheKey, std::shared_ptr<const ClipMaskData>, ClipMaskCacheKeyHash>
        clip_mask_cache;
    // Bit-exact LRU cache for untextured SaveLayerAsTexture snapshots (primarily RmlUi box shadows).
    ByteLruCache<std::string, std::shared_ptr<const std::vector<std::uint8_t>>> saved_layer_cache{
        16u * 1024u * 1024u};
#if BBLITE_WORKERS
    /** The saved layers the native workers render while the frame is recorded. */
    std::vector<NativeBatchWork<std::function<void(std::size_t)>>> pending_snapshots;
    std::size_t pending_snapshot_pixels = 0;
#endif
    /** The pixels of a slice of the frame (`UiLayerSlice`), which `finish_snapshots` awaits. */
    std::shared_ptr<const std::vector<std::uint8_t>> defer_snapshot(UiRenderFrame slice, int left,
                                                                    int top, std::uint32_t width,
                                                                    std::uint32_t height);
    std::vector<UiRenderVertex> clip_vertices_scratch;
    std::vector<UiClipTriangle> clip_pieces_scratch;
    std::vector<std::size_t> clip_candidates_scratch;
    UiClipScratch clip_scratch;
    std::vector<UiBlurKernel> blur_kernels;
    bool clip_mask_enabled = false;
    std::unordered_map<const UiElementRecord::CanvasBitmap*, CanvasBitmapTexture>
        canvas_bitmap_textures;
    /** The engine canvases that have not painted yet. */
    std::vector<CanvasOccluder> canvas_occluders;
    /** Their rectangles, and the frame minus them, rebuilt when one paints. */
    std::vector<UiClipRect> occluder_rects;
    std::vector<UiClipTriangle> occlusion_outside;

    void refresh_occlusion();

    /** The page viewport as a clip mask. */
    std::vector<UiClipTriangle> ui_frame_mask() const;

    /** Whether a rectangle overlaps an engine canvas that has not painted yet. */
    bool occluded(float min_x, float min_y, float max_x, float max_y) const;
};

#if BBLITE_UI_INLINE_SVG
/**
 * A created SVG root answers RmlUi's hit test for its children (SVG 1.1 §16.6): the topmost drawn
 * child whose pointer-events take the pointer, else its own box when its own do.
 */
class UiSvgRootElement final : public Rml::ElementSVG {
public:
    explicit UiSvgRootElement(const Rml::String& tag) : Rml::ElementSVG(tag) { UseDemandUpdates(); }
    void SetInnerRML(const Rml::String& rml) override {
        raster_source = rml.empty() ? nullptr : std::make_shared<const std::string>(rml);
        Rml::ElementSVG::SetInnerRML(rml);
    }
    Rasterizer GetRasterizer(Rml::Vector2f viewport) const override;
    void OnRender() override;
    UiSvgRasterPhase raster_phase;
    std::shared_ptr<const std::string> raster_source;
    std::shared_ptr<const UiSvgFilters> filters;
    std::function<std::optional<UiElementHandle>(Rml::Vector2f)> hit;
    bool own_events = true;
    // The child the last hit test found, which an event at that point targets.
    std::optional<UiElementHandle> hit_child;

    bool IsPointWithinElement(Rml::Vector2f point) override {
        hit_child.reset();
        if (!Rml::ElementSVG::IsPointWithinElement(point))
            return false;
        if (hit)
            hit_child = hit(point);
        return hit_child.has_value() || own_events;
    }
};
#endif

class UiCanvasElement final : public Rml::Element {
    UiRmlRuntime* runtime_ = nullptr;
    UiElementHandle handle_{};
    Rml::Vector2f intrinsic_dimensions_{-1.f, -1.f};
    void OnUpdate() override;
    void OnRender() override;
    bool GetIntrinsicDimensions(Rml::Vector2f& dimensions, float& ratio) override;

public:
    explicit UiCanvasElement(const Rml::String& tag) : Element(tag) {}
    void bind(UiRmlRuntime& runtime, UiElementHandle handle) {
        runtime_ = &runtime;
        handle_ = handle;
    }
};

template <typename Base> class UiTextHost final : public Base {
public:
    explicit UiTextHost(const Rml::String& tag) : Base(tag) { this->UseDemandUpdates(); }

private:
    void OnPropertyChange(const Rml::PropertyIdSet& changed) override;
};

struct UiRmlRuntime;
/** The runtime owning the active RmlUi instancers and CSS substitution filter. */
extern UiRmlRuntime* active_ui_runtime;
void substitute_css(const Rml::String& property, Rml::String& value);

struct UiRmlRuntime {
    UiRmlRuntime(Engine& engine, SDL_Window* window, std::uint32_t width, std::uint32_t height);

    ~UiRmlRuntime();

    void ensure_projection_size();

    /** An event's path from `element` up. */
    std::vector<DomEventTarget> event_path(Rml::Element* element) const;
    /**
     * The path of a pointer event over `hit`, the element a hit test just found: the SVG shape
     * that test found in a root and its ancestors below the root come first.
     */
    std::vector<DomEventTarget> pointer_path(Rml::Element* hit) const;

    /**
     * One walk per update syncs the cascaded state the user-agent sheet reads:
     * scrollbar styles on scroll owners, scheme and accent on every element.
     */
    bool sync_control_states(const std::vector<Rml::Element*>* roots = nullptr,
                             const std::vector<Rml::Element*>* self_elements = nullptr,
                             bool include_scheme = true);

    bool update_density_ratio();

    /** A window point in the context's pixels, the drawable's; a CSS pixel has `density_ratio`. */
    Rml::Vector2f context_point(float x, float y) const {
        return Rml::Vector2f{x, y} * SDL_GetWindowPixelDensity(window);
    }

    /**
     * The insets env() reads: the page viewport's (`Engine::ui_page_viewport`) under
     * `viewport-fit=cover`, none otherwise (the page's viewport is then the safe rectangle).
     */
    UiSafeAreaInsets read_safe_area() const;

    /**
     * What Chromium paints beyond the page's content, a letterbox included: the root's
     * background, else the body's, which propagates to the canvas, over the base background
     * (the Canvas system colour of the root's colour scheme).
     */
    Rml::ColourbPremultiplied canvas_background() const;

    /** Re-reads the safe area of a page that used env(); true when it changed. */
    bool update_safe_area();

    /** env() and CSS math of a projected value: the safe area and the viewport's lengths. */
    std::string project_css_math(std::string value, std::string_view property) const;

    std::string project_css(std::string value, std::string_view property = {}) const;

    std::string project_css_fragment(std::string value, std::string_view property) const;

    /** A font list or `font` value with the installed family of each generic keyword it names. */
    std::string project_generic_families(std::string_view value, std::string_view property) const;

    /** The font lists of a sheet, of a style's declarations or of one property, as RmlUi's. */
    std::string project_font_families(std::string value, std::string_view property) const;

    /** Completes the math and colours the projection left over var() once it is substituted. */
    std::string project_substituted_css(std::string value, std::string_view property) const;

    /**
     * RmlUi's parser is the motion grammar: a sheet's transition or animation it rejects refuses
     * here, as a retained style write does, rather than leaving the sheet.
     */
    void require_parsed_motion(std::string_view style) const;

    void set_projected_property(std::uint32_t element_index, Rml::Element& element,
                                const std::string& name, const std::string& stored) const;

    bool sync_root_font_math();
    /**
     * The RmlUi attribute a retained attribute projects to; none for one RmlUi does not see. A
     * video renders its poster as an img renders its src; its media source is not rendered.
     */
    static std::optional<std::string> projected_attribute_name(const UiElementRecord& record,
                                                               const std::string& name);

    std::string projected_element_attribute(const UiElementRecord& record, const std::string& name,
                                            const std::string& value);
    std::string projected_attribute_value(std::string_view name,
                                          const std::string& source_value) const;

    /** `visit(index)` for the element record at `index` and every one under it, in tree order. */
    template <typename Visit>
    void visit_element_records(std::uint32_t index, const Visit& visit) const {
        if (index >= engine.ui_elements.size())
            return;
        visit(index);
        for (const UiElementHandle child : engine.ui_elements[index].children)
            visit_element_records(child.value, visit);
        for (const UiElementHandle child : engine.ui_elements[index].markup_children)
            visit_element_records(child.value, visit);
    }

    template <typename Callback> void for_each_active_style_element(Callback&& callback) const {
        const auto visit = [&](auto&& self, UiElementHandle handle) -> void {
            const auto& record = handle_at(engine.ui_elements, handle);
            if (record.tag == "style")
                callback(handle.value, record);
            for (const auto& child : record.children)
                self(self, child);
        };
        for (const UiElementHandle handle : engine.ui_root_children) {
            if (handle.value >= engine.ui_elements.size())
                continue;
            const UiElementRecord& record = handle_at(engine.ui_elements, handle);
            if (record.attached_to_root)
                visit(visit, handle);
        }
    }

    bool style_media_matches(UiOrientation orientation, const UiViewportBounds& viewport,
                             const UiMediaCondition& media) const;
    bool style_rule_media_matches(const UiStyleRule& rule) const;

    struct SimpleSelectorMatch {
        bool active = false;
        std::string tag;
        std::string id;
        std::vector<std::string> classes;

        bool matches(const Rml::Element& element) const {
            if (!element.GetContext() || element.GetTagName() == "#text" ||
                element.GetPseudoElement() != Rml::Element::PseudoElement::None)
                return false;
            if (!id.empty() && element.GetId() != id)
                return false;
            if (!tag.empty() && !ascii_iequals(element.GetTagName(), tag))
                return false;
            for (const std::string& cls : classes) {
                if (!element.IsClassSet(cls))
                    return false;
            }
            return true;
        }

        static SimpleSelectorMatch from_rule(const UiStyleRule& rule) {
            SimpleSelectorMatch out;
            if (rule.container_max_width >= 0.0 || rule.hover || rule.active || rule.focus_visible)
                return out;
            switch (rule.selector) {
            case UiStyleSelectorKind::Id:
                if (!rule.primary.empty()) {
                    out.active = true;
                    out.id = rule.primary;
                }
                return out;
            case UiStyleSelectorKind::Class:
                if (!rule.primary.empty()) {
                    out.active = true;
                    out.classes.push_back(rule.primary);
                }
                return out;
            case UiStyleSelectorKind::TagClass:
                if (!rule.tag.empty() && !rule.primary.empty()) {
                    out.active = true;
                    out.tag = rule.tag;
                    out.classes.push_back(rule.primary);
                }
                return out;
            case UiStyleSelectorKind::CompoundClass:
                if (!rule.primary.empty() && !rule.secondary.empty()) {
                    out.active = true;
                    out.classes.push_back(rule.primary);
                    out.classes.push_back(rule.secondary);
                }
                return out;
            case UiStyleSelectorKind::Sequence: {
                if (rule.sequence.size() != 1 || rule.sequence[0].tests.empty())
                    return out;
                for (const UiSelectorTest& test : rule.sequence[0].tests) {
                    if (test.kind == UiSelectorTestKind::Tag && !test.name.empty()) {
                        if (!out.tag.empty() && !ascii_iequals(out.tag, test.name))
                            return {};
                        out.tag = test.name;
                    } else if (test.kind == UiSelectorTestKind::Id && !test.name.empty()) {
                        if (!out.id.empty() && out.id != test.name)
                            return {};
                        out.id = test.name;
                    } else if (test.kind == UiSelectorTestKind::Class && !test.name.empty()) {
                        out.classes.push_back(test.name);
                    } else {
                        return {};
                    }
                }
                out.active = true;
                return out;
            }
            case UiStyleSelectorKind::ClassDescendantTag:
            case UiStyleSelectorKind::TagChildClass:
            case UiStyleSelectorKind::IdDescendantClass:
                return out;
            }
            return out;
        }
    };

    struct CachedPrivateStyleRule {
        std::size_t rule_order = 0;
        std::uint32_t specificity = 0;
        std::string private_declarations;
        bool declares_pointer_events = false;
        bool uses_interaction_state = false;
        SimpleSelectorMatch simple_match{};
        UiOrientation orientation = UiOrientation::Any;
        UiViewportBounds viewport{};
        UiMediaCondition media{};
    };

    struct CachedGeneratedRule {
        std::size_t rule_order = 0;
        std::uint32_t specificity = 0;
        UiGeneratedPart generated = UiGeneratedPart::None;
        std::optional<UiGeneratedContent> content{};
        bool absolute_inline = false;
        bool uses_interaction_state = false;
        SimpleSelectorMatch simple_match{};
        UiOrientation orientation = UiOrientation::Any;
        UiViewportBounds viewport{};
        UiMediaCondition media{};
    };

    struct TransparentStringHash {
        using is_transparent = void;
        std::size_t operator()(std::string_view sv) const noexcept {
            return std::hash<std::string_view>{}(sv);
        }
        std::size_t operator()(const std::string& s) const noexcept {
            return std::hash<std::string_view>{}(s);
        }
    };

    struct StyleRuleBucketIndex {
        using BucketMap = std::unordered_map<std::string, std::vector<std::size_t>,
                                             TransparentStringHash, std::equal_to<>>;
        BucketMap by_id;
        BucketMap by_class;
        BucketMap by_tag;
        std::vector<std::size_t> universal;

        void clear() {
            by_id.clear();
            by_class.clear();
            by_tag.clear();
            universal.clear();
        }
        bool empty() const {
            return by_id.empty() && by_class.empty() && by_tag.empty() && universal.empty();
        }
        /**
         * Where a rule is filed: under the id, else the class, else the tag its subject
         * compound names, which an element the rule matches has itself; else with the
         * universal rules, which every element collects.
         */
        enum class BucketKind : std::uint8_t { Universal, Id, Class, Tag };
        struct Bucket {
            BucketKind kind = BucketKind::Universal;
            std::string name;
            bool operator==(const Bucket&) const = default;
        };
        static Bucket bucket_of(const UiStyleRule& rule);
        void add(const Bucket& bucket, std::size_t index);
        void add(const UiStyleRule& rule, std::size_t index) { add(bucket_of(rule), index); }
        void collect_fields(std::string_view id, std::string_view tag, std::string_view classes,
                            std::vector<std::size_t>& out) const;
        void collect(const Rml::Element& element, std::vector<std::size_t>& out) const;
        void collect(const UiElementRecord& record, std::vector<std::size_t>& out) const;
    };

    struct ActiveStyleRuleRef {
        std::uint32_t style_element_index = 0;
        std::size_t rule_index = 0;
        std::size_t rule_order = 0;
        bool svg_external_inputs = false;
    };

    /**
     * The media features RmlUi cannot read from the device: reduced motion,
     * hover and pointer. RmlUi takes one theme per query, so each distinct
     * condition of the sheet names one theme, active while it holds.
     */
    struct MediaTheme {
        UiMediaCondition condition;
        std::string name;
        bool operator==(const MediaTheme&) const = default;
    };

    /** Whether a media theme of the sheet names the reduced-motion preference. */
    bool observes_motion_preference() const;
    /** Whether a media theme of the sheet names the hover or pointer feature. */
    bool observes_input_capabilities() const;

    /**
     * Reads the device state the sheet's media themes name (or takes the one
     * the host supplied) and activates the themes that hold; true when one may
     * have changed.
     */
    bool sync_media_themes();

    template <typename Visitor>
    void for_each_candidate_rule(const std::vector<std::size_t>& candidates, bool* external_inputs,
                                 Visitor&& visitor) const {
        for (const std::size_t idx : candidates) {
            const ActiveStyleRuleRef& ref = cached_element_rules[idx];
            if (ref.style_element_index >= engine.ui_elements.size())
                continue;
            const auto& rules = engine.ui_elements[ref.style_element_index].style_rules;
            if (ref.rule_index >= rules.size())
                continue;
            const auto& rule = rules[ref.rule_index];
            // Even a currently unmatched selector may become applicable elsewhere in the tree.
            if (external_inputs)
                *external_inputs |= ref.svg_external_inputs;
            visitor(rule, ref.rule_order);
        }
    }

    /** RmlUi's live match of the active rule at `rule_order`. */
    bool style_rule_matches(Rml::Element* element, std::size_t rule_order) const {
        return style_rule_selectors.at(rule_order)->matches(element, 0);
    }

    /** Whether a cached rule's media holds and its selector matches `origin`. */
    template <typename Rule>
    bool cached_rule_matches(const Rule& rule, Rml::Element& origin) const {
        return style_media_matches(rule.orientation, rule.viewport, rule.media) &&
               (rule.simple_match.active ? rule.simple_match.matches(origin)
                                         : style_rule_matches(&origin, rule.rule_order));
    }

    template <typename Callback>
    std::size_t for_each_matching_style_rule(UiElementHandle handle, Callback&& callback,
                                             bool* external_inputs = nullptr) const {
        auto* origin = handle.value < projected_elements.size()
                           ? projected_elements[handle.value].element
                           : nullptr;
        if (!origin || cached_element_rules.empty())
            return active_style_rule_count;
        element_rule_index.collect(*origin, element_candidates_scratch);
        for_each_candidate_rule(element_candidates_scratch, external_inputs,
                                [&](const UiStyleRule& rule, std::size_t rule_order) {
                                    if (!style_rule_media_matches(rule) ||
                                        !style_rule_matches(origin, rule_order))
                                        return;
                                    callback(rule, rule_order);
                                });
        return active_style_rule_count;
    }

    void sync_style_sheet(bool viewport_changed = false);

    /**
     * The rules the retained matcher selects an SVG descendant with, which has no RmlUi element:
     * no pointer, scrollbar or generated part reaches one; focus is the document's.
     */
    template <typename Matcher, typename Callback>
    std::size_t for_each_matching_svg_rule(UiElementHandle handle, const Matcher& matcher,
                                           Callback&& callback, bool& external_inputs) const {
        if (cached_element_rules.empty() || handle.value >= engine.ui_elements.size())
            return active_style_rule_count;
        element_rule_index.collect(engine.ui_elements[handle.value], element_candidates_scratch);
        for_each_candidate_rule(
            element_candidates_scratch, &external_inputs,
            [&](const UiStyleRule& rule, std::size_t rule_order) {
                if (rule.hover || rule.active ||
                    (rule.focus_visible &&
                     !(handle == engine.ui_focused_element && engine.ui_focus_visible)) ||
                    !style_rule_media_matches(rule))
                    return;
                if (rule.selector == UiStyleSelectorKind::Sequence
                        ? matcher.sequence(handle, rule.sequence)
                        : matcher.sequence(handle, ui_svg_style_sequence(rule)))
                    callback(rule, rule_order);
            });
        return active_style_rule_count;
    }

    /** One property's cascade over the rules `for_each_rule` matches, then the element's own styles. */
    template <typename ForEachRule>
    std::string cascade_declaration(const UiElementRecord& record, std::string_view property,
                                    ForEachRule&& for_each_rule) const {
        CascadedUiDeclaration cascaded;
        const std::size_t source_order =
            for_each_rule([&](const UiStyleRule& rule, std::size_t rule_order) {
                const auto value = last_css_declaration(rule.style, property, true);
                if (!value.empty())
                    consider_cascaded_declaration(cascaded, value, ui_style_rule_specificity(rule),
                                                  rule_order);
            });
        constexpr std::uint32_t inline_specificity = 0xffffffffu;
        if (const auto inline_style = record.attributes.find("style");
            inline_style != record.attributes.end()) {
            consider_cascaded_declaration(
                cascaded, last_css_declaration(inline_style->second, property, true),
                inline_specificity, source_order);
        }
        if (const auto written = record.style_properties.find(std::string(property));
            written != record.style_properties.end())
            consider_cascaded_declaration(cascaded, written->second, inline_specificity,
                                          source_order + 1);
        return cascaded.value;
    }

    // Borrowed until the next resolution. Only the projected fields outlive the lookup.
    const ResolvedUiStyle& resolved_style_attribute(UiElementHandle handle,
                                                    const UiElementRecord& record);

    /** Text in a box RmlUi computes as flex or grid is an anonymous wrapper item. */
    static bool text_needs_flex_wrapper(const Rml::Element& element) {
        const auto display = element.GetComputedValues().display();
        return display == Rml::Style::Display::Flex || display == Rml::Style::Display::InlineFlex ||
               display == Rml::Style::Display::Grid || display == Rml::Style::Display::InlineGrid;
    }

    void sync_host_text(Rml::Element& parent);

    /** Also check specialized elements and content added without a display change. */
    bool sync_text_wrappers(const std::vector<UiElementHandle>* dirty_roots = nullptr,
                            const std::vector<UiElementHandle>* dirty_self = nullptr);

    Rml::ElementPtr create_text_content(const std::string& text, bool wrapped);

    void append_text_content(Rml::Element& parent, const std::string& text, bool wrapped);

    bool sync_generated_content(const std::vector<UiElementHandle>* dirty_roots = nullptr,
                                const std::vector<UiElementHandle>* dirty_self = nullptr);

    bool text_node_wrapped(const UiElementRecord& record) const;

    void attach_listeners(ProjectedUiElement& projected, UiElementHandle handle);

    std::vector<Rml::ElementPtr> detach_authored_children(Rml::Element& parent,
                                                          const UiElementRecord& record);

    void clear_markup_descendants(UiElementHandle owner);

    void bind_markup_descendant(UiElementHandle owner, Rml::Element& owner_raw,
                                UiElementHandle child);

    void bind_markup_descendants(UiElementHandle owner, Rml::Element& owner_raw);

    void project_markup_styles(Rml::Element& parent);

    void append_element(Rml::Element& parent, UiElementHandle handle);

    void project_select_selection(Rml::Element& raw, UiElementHandle handle);

    bool mark_reachable(UiElementHandle handle, std::vector<std::uint8_t>& reachable, bool sparse,
                        bool ancestor_changed = false, bool dom_input_unchanged = false);

    bool sync_element(Rml::Element& parent, UiElementHandle handle,
                      bool force_style_recheck = true);

    void clear_projected_subtree(UiElementHandle handle);

    void sync_child_order(Rml::Element& parent, const std::vector<UiElementHandle>& children);

    void sync_projected_root_order();

    bool has_pointer_listeners(UiElementHandle handle, const UiElementRecord& record) const;
    /** Whether the record listens to an event its projected element does not report. */
    bool needs_listeners(UiElementHandle handle, const UiElementRecord& record,
                         const ProjectedUiElement& projected) const;

    void set_projected_element(UiElementHandle handle, Rml::Element* raw, std::string_view tag) {
        auto& projected = projected_elements[handle.value];
        if (projected.element && projected.element != raw)
            event_targets.erase(projected.element);
        projected.element = raw;
        if (raw && tag != "#text")
            event_targets[raw] = DomEventTarget::node(handle);
    }

    void release_projected_canvas_cache(ProjectedUiElement& projected) {
        for (auto& entry : projected.canvas_cache.draws) {
            if (entry.geometry)
                render_interface.ReleaseGeometry(entry.geometry);
        }
        projected.canvas_cache = {};
    }

    void raise_branch_changed(std::uint32_t index) {
        if (index < projected_elements.size() && !projected_elements[index].branch_changed) {
            projected_elements[index].branch_changed = true;
            changed_branches.push_back(index);
        }
    }

    void clear_changed_branches() {
        for (const std::uint32_t index : changed_branches) {
            if (index < projected_elements.size())
                projected_elements[index].branch_changed = false;
        }
        changed_branches.clear();
    }

    void mark_branch_changed_with_ancestors(std::uint32_t index);
    void mark_sparse_branch_changes();

    void reset_projected_slot(std::uint32_t index) {
        auto& projected = projected_elements[index];
        release_projected_canvas_cache(projected);
        if (projected.element)
            event_targets.erase(projected.element);
        projected = {};
    }

    /** Raise the inline-content flags for the markers `inner_rml` carries. */
    void note_inner_rml_markers(std::string_view inner_rml);
    /** Raise the inline-content flags for the style properties `record` sets. */
    void note_style_property_markers(const UiElementRecord& record);
    /**
     * Forget the projection of a detached element and of its projected children. A structural
     * update also prunes the markup children, records a change of SVG structure and invalidates
     * gradient text whether or not the document has any.
     */
    void prune_projected_subtree(std::uint32_t index, bool structural);

    void run_pass2_private_style_recheck();
    /**
     * Returns whether anything was applied. `inherited_decoration_changed`, when given, is set
     * if the resolved style text changed and its old or new text declares an inherited
     * decoration property; it is left as it is otherwise.
     */
    bool sync_private_style(UiElementHandle handle, bool properties_changed = false,
                            bool* inherited_decoration_changed = nullptr);
    bool update_element(UiElementHandle handle, bool force_style_recheck = true,
                        bool sync_children = true);
    /** Projects the children of `handle` in order; whether one of them or their order changed. */
    bool sync_projected_children(UiElementHandle handle, Rml::Element& raw,
                                 bool force_style_recheck);

    /**
     * A face for SVG text: the file of the face the UI font engine resolves the family list to,
     * registered with the SVG plugin under a family name of its own, and its unhinted advances,
     * read from the font as the plugin's rasterizer reads them.
     */
    std::optional<UiSvgFont> svg_font(const std::string& family, int weight, bool italic) const;

    void sync_svg_element(UiElementHandle handle, Rml::Element& raw, bool attributes_changed,
                          bool unchanged_root = false);

    void record_projected_revisions();

    bool sync_text_updates();

    bool sync_inline_updates();

    void sync_tree();

    bool sync_container_queries();

    bool sync_hover_state_element(std::uint32_t index, std::vector<std::uint32_t>* changed_indices);
    bool sync_hover_states(std::vector<std::uint32_t>* changed_indices = nullptr,
                           const std::vector<UiElementHandle>* dirty_roots = nullptr,
                           const std::vector<UiElementHandle>* dirty_self = nullptr);
    bool sync_hover_private_styles(const std::vector<std::uint32_t>& changed_indices);

    bool sync_text_form_metrics();

    void sync_native_focus();

    /**
     * The focused shape the context's focus element, its SVG root's, stands for; none where
     * the focus is the element's own.
     */
    std::optional<UiElementHandle> delegated_focus();

    /**
     * What RmlUi focusing an SVG root's element focuses: on a Tab, the root's first or last
     * stop; on a press, the focusable shape or root under it; otherwise the root, or the shape
     * it already holds focus for.
     */
    UiElementHandle svg_focus_target([[maybe_unused]] Rml::Element& element, UiElementHandle root);

    /**
     * Tab from a focused SVG root or shape to the root's next (`direction` 1) or previous
     * (-1) stop; false where none is left, so RmlUi leaves the root.
     */
    bool svg_tab(int direction);

    /** Sources transitionend once a listener names it. */
    void listen_transitions();

    /** Transitions the previous update ended, each bubbling from its element. */
    void dispatch_ended_transitions();

    /** Sources native RmlUi scroll events on the context root in capture phase. */
    void listen_scrolls();

    /** Dispatches DOM `scroll` events for elements whose scroll offset changed. */
    void dispatch_scrolled_elements();

    /**
     * Restores the inline declarations of elements whose inline animations changed: the update
     * that stops an animation removes the inline value of each property it animated, so a
     * declaration written with the change (a transform frozen from the animation) holds again.
     */
    bool restore_stopped_animation_declarations();

    bool sync_focus();

    /** Applies the latest select() to its projected text control. */
    bool sync_text_selection();
    /** Opens the picker the latest click on a color input asked for. */
    bool sync_color_picker();

    /** Applies the pending scroll requests in call order. */
    bool sync_scroll_requests();

    bool sync_focus_within();

    bool sync_outlines(bool styles_changed = true,
                       const std::vector<UiElementHandle>* dirty_roots = nullptr,
                       const std::vector<UiElementHandle>* dirty_self = nullptr);
    bool sync_transform_origin_element(std::uint32_t index, bool& any_remaining);
    bool sync_transform_origins();
    bool sync_transform_origins_for_ancestors(UiElementHandle target);
    bool flush_deferred_paint();

    void update_intrinsic_widths();

    /**
     * The visible engine canvases a GPU renderer presents beneath this frame:
     * the engine's own surface and its scenes' surfaces. A Worker host draws
     * canvas frames as textures in paint order instead.
     */
    std::vector<UiRenderRecorder::CanvasOccluder> engine_canvas_occluders(std::uint32_t width,
                                                                          std::uint32_t height);

    /**
     * Refuses an engine canvas the opaque presented rectangle beneath the
     * page does not represent: rounded, or under a transform, opacity, a
     * filter, a mask, a clip-path or an ancestor's overflow clip. (Painting the canvas
     * in paint order would represent them.)
     */
    static void refuse_unpresented_canvas(Rml::Element& canvas, const UiContentBox& box);

    void render_canvas(UiElementHandle handle, Rml::Element& element);

    /** Adds a text's geometry to the canvas's cached draws, in its faces' textures. */
    void cache_canvas_text(const UiElementRecord::CanvasDrawCommand& draw,
                           const UiElementRecord::CanvasState& canvas, double scale_x,
                           double scale_y, std::vector<UiCachedCanvasDraw>& cache);

    void invalidate_gradient_text() {
        gradient_text_full_dirty = true;
        gradient_text_dirty_subtrees.clear();
        gradient_text_dirty_self.clear();
    }

    void invalidate_gradient_text_subtree(UiElementHandle handle) {
        if (!gradient_text_full_dirty)
            gradient_text_dirty_subtrees.push_back(handle);
    }

    void invalidate_gradient_text_self(UiElementHandle handle) {
        if (!gradient_text_full_dirty)
            gradient_text_dirty_self.push_back(handle);
    }

    bool refresh_gradient_text();

    /** Whether this update changed a glyph color. */
    bool update_gradient_text();

    void sync_client_rects(bool all_elements,
                           const std::vector<UiElementHandle>* dirty_roots = nullptr,
                           const std::vector<UiElementHandle>* dirty_self = nullptr);

    /** The root a created SVG child draws in, when it is projected. */
    std::optional<UiElementHandle> svg_root_of(UiElementHandle handle) const;

    /** A root's user space in its content box, in RmlUi pixels. */
    pal::UiSvgViewport svg_viewport(UiElementHandle root, Rml::Vector2f& origin) const;

    /** The topmost drawn child of an SVG root under a window point that takes the pointer. */
    std::optional<UiElementHandle> svg_hit(UiElementHandle root, Rml::Vector2f point) const;

    void refresh_svg_elements();

    /**
     * A percentage viewport is the root's size only where no author style sets one, which
     * RmlUi has no presentation-hint level for: an author size is required.
     */
    void check_percentage_svg_viewports();

    bool sync_svg_computed_styles();

    Engine& engine;
    SDL_Window* window = nullptr;
    UiSystemInterface system_interface;
    UiRenderRecorder render_interface;
    UiFilterAmountParser filter_amount_parser;
    std::vector<std::unique_ptr<UiFilterInstancer>> filter_instancers;
    UiControlSchemeProperties control_scheme_properties{};
    UiSchemeDecoratorInstancer<UiRangeDecorator> range_decorator{control_scheme_properties};
    UiSchemeDecoratorInstancer<UiRadioDecorator> radio_decorator{control_scheme_properties};
    UiSchemeDecoratorInstancer<UiControlMarkDecorator> control_mark_decorator{
        control_scheme_properties};
    UiControlArrowDecoratorInstancer control_arrow_decorator;
    UiSchemeDecoratorInstancer<UiSearchCancelDecorator> search_cancel_decorator{
        control_scheme_properties};
    UiSchemeDecoratorInstancer<UiResizeGripDecorator> resize_grip_decorator{
        control_scheme_properties};
    Rml::ElementInstancerGeneric<UiEmojiRun> emoji_instancer;
    Rml::ElementInstancerGeneric<UiTextHost<UiButtonElement>> button_instancer;
    Rml::ElementInstancerGeneric<UiTextHost<Rml::Element>> text_host_instancer;
    Rml::ElementInstancerGeneric<UiSummaryElement> summary_instancer;
    Rml::ElementInstancerGeneric<UiCanvasElement> canvas_instancer;
    Rml::ElementInstancerGeneric<UiSelectElement> select_instancer;
    Rml::ElementInstancerGeneric<UiTextAreaElement> textarea_instancer;
#if BBLITE_UI_INLINE_SVG
    Rml::ElementInstancerGeneric<UiSvgRootElement> svg_instancer;
#endif
    UiInputInstancer input_instancer;
    Rml::Context* context = nullptr;
    Rml::ElementDocument* document = nullptr;
    Rml::Element* document_head = nullptr;
    Rml::Element* document_body = nullptr;
    std::unordered_map<std::uint32_t, Rml::ElementPtr> pending_reparents;
    std::vector<std::unique_ptr<UiEventListener>> listeners;
    std::unordered_map<std::string, std::unique_ptr<UiEventListener>> shared_event_listeners;
    std::unique_ptr<UiColorPopup> color_popup;
    // Fixed-chunk stable array for projected UI elements: avoids vector reallocations as
    // detached probe handles grow while keeping 256 contiguous slots per allocation
    // (avoiding MSVC std::deque's 1-element-per-block overhead for large types).
    template <typename T, std::size_t ChunkSize = 256> class ChunkedArray {
        static_assert((ChunkSize & (ChunkSize - 1)) == 0);

    public:
        [[nodiscard]] std::size_t size() const noexcept { return count_; }
        [[nodiscard]] bool empty() const noexcept { return count_ == 0; }
        void resize(std::size_t next) {
            const std::size_t needed = (next + ChunkSize - 1) / ChunkSize;
            while (chunks_.size() < needed)
                chunks_.push_back(std::make_unique<std::array<T, ChunkSize>>());
            count_ = next;
        }
        T& operator[](std::size_t index) noexcept {
            return (*chunks_[index / ChunkSize])[index % ChunkSize];
        }
        const T& operator[](std::size_t index) const noexcept {
            return (*chunks_[index / ChunkSize])[index % ChunkSize];
        }
        T& at(std::size_t index) {
            if (index >= count_)
                throw std::out_of_range("Projected UI element index out of range.");
            return (*this)[index];
        }
        const T& at(std::size_t index) const {
            if (index >= count_)
                throw std::out_of_range("Projected UI element index out of range.");
            return (*this)[index];
        }
        template <typename Owner, typename Value> struct Iter {
            using iterator_category = std::forward_iterator_tag;
            using value_type = T;
            using difference_type = std::ptrdiff_t;
            using pointer = Value*;
            using reference = Value&;
            Owner* owner = nullptr;
            std::size_t index = 0;
            reference operator*() const noexcept { return (*owner)[index]; }
            Iter& operator++() noexcept {
                ++index;
                return *this;
            }
            bool operator==(const Iter& other) const noexcept { return index == other.index; }
            difference_type operator-(const Iter& other) const noexcept {
                return static_cast<difference_type>(index) -
                       static_cast<difference_type>(other.index);
            }
        };
        auto begin() noexcept { return Iter<ChunkedArray, T>{this, 0}; }
        auto end() noexcept { return Iter<ChunkedArray, T>{this, count_}; }
        auto begin() const noexcept { return Iter<const ChunkedArray, const T>{this, 0}; }
        auto end() const noexcept { return Iter<const ChunkedArray, const T>{this, count_}; }

    private:
        std::vector<std::unique_ptr<std::array<T, ChunkSize>>> chunks_;
        std::size_t count_ = 0;
    };
    ChunkedArray<ProjectedUiElement> projected_elements;
    // Document reach in slot order, including markup and SVG children without their own Rml box.
    std::vector<std::uint32_t> connected_indices;
    std::unordered_map<Rml::Element*, DomEventTarget> event_targets;
    std::vector<ProjectedGradientText> gradient_text;
    std::unordered_map<Rml::Element*, Rml::ObserverPtr<Rml::Element>> gradient_text_hosts;
    bool gradient_text_full_dirty = true;
    std::vector<UiElementHandle> gradient_text_dirty_subtrees;
    std::vector<UiElementHandle> gradient_text_dirty_self;
    bool sheet_has_text_gradient = false;
    bool sheet_has_interaction_text_gradient = false;
    mutable bool inline_has_text_gradient = false;
    bool style_trace_written = false;
    struct ProjectedSvgEntry {
        Rml::Element* element = nullptr;
        std::uint32_t index = invalid_handle;
    };
    std::vector<ProjectedSvgEntry> svg_elements;
    /**
     * `svg_elements` and their ancestors as a tree of element indices, so an inline update
     * reaches the roots below its dirty elements without walking the ancestors of every root.
     * Built on demand from the records' parents; a new root list and every sync that changes
     * the structure invalidate it.
     */
    struct SvgAncestorIndex {
        bool valid = false;
        /** By element index: the first linked child and the next linked sibling. */
        std::vector<std::uint32_t> first_child;
        std::vector<std::uint32_t> next_sibling;
        /** By element index: the root's first position in `svg_elements`. */
        std::vector<std::uint32_t> position;
        std::vector<std::uint8_t> linked;
        std::vector<std::uint32_t> linked_indices;
    } svg_ancestor_index;
    void build_svg_ancestor_index();
    /** The roots whose drawing has external inputs; `sync_svg_element` adds, the reader drops. */
    std::vector<std::uint32_t> svg_external_input_indices;
    std::vector<std::uint8_t> in_svg_external_inputs;
    /** An inline SVG root and which of its axes the markup gave a percentage viewport. */
    struct PercentageSvgViewport {
        Rml::ObserverPtr<Rml::Element> element;
        bool width = false;
        bool height = false;
    };
    std::vector<PercentageSvgViewport> percentage_viewport_svg_elements;
    std::vector<std::uint32_t> projected_root_order;
    ProjectedChildren projected_root_children;
    bool inline_touched_intrinsic = false;
    bool inline_touched_layout = false;
    bool inline_touched_transform = false;
    bool inline_touched_outline = false;
    /**
     * Whether the last inline update touched an input of a pseudo-class state: an attribute
     * other than class, id and style, a checked state, replaced content, an SVG root or the
     * structure.
     */
    bool inline_touched_interaction_state = false;
    /**
     * Whether the last inline update touched what generated content, text wrappers or the
     * shrink-to-fit display read: anything but style values that are neither a custom
     * property nor `display`, `position`, `all` or `content`.
     */
    bool inline_touched_decoration_inputs = false;
    std::uint64_t dom_input_revision() const {
        return engine.dom_input ? engine.dom_input->revision : 0u;
    }
    std::uint64_t projected_revision = ~std::uint64_t{0};
    std::uint64_t projected_text_revision = 0;
    std::uint64_t projected_record_revision = 0;
    std::uint64_t projected_dom_input_revision = ~std::uint64_t{0};
    std::vector<std::uint32_t> projected_pointer_elements;
    template <class Fn> bool for_each_changed_pointer_listener(Fn&& fn) const {
        const auto visit = [&](std::uint32_t index) -> bool {
            if (index >= projected_elements.size() || index >= engine.ui_elements.size() ||
                index >= reachable_scratch.size() || !reachable_scratch[index])
                return true;
            const auto& record = engine.ui_elements[index];
            if (record.record_revision > projected_record_revision)
                return true;
            const auto& projected = projected_elements[index];
            if ((projected.element || ui_svg_shape(record)) &&
                projected.had_pointer_listeners !=
                    has_pointer_listeners(UiElementHandle{index, record.generation}, record)) {
                return fn(index);
            }
            return true;
        };
        for (const std::uint32_t idx : projected_pointer_elements) {
            if (!visit(idx))
                return false;
        }
        if (engine.dom_input) {
            for (const std::uint32_t idx : engine.dom_input->pointer_elements) {
                if (!visit(idx))
                    return false;
            }
        }
        return true;
    }
    Rml::PropertyId gradient_property_id = Rml::PropertyId::Invalid;
    Rml::PropertyId gradient_scale_property_id = Rml::PropertyId::Invalid;
    std::uint64_t projected_focus_revision = ~std::uint64_t{0};
    UiElementHandle projected_focused{};
    UiElementHandle suppressed_hidden_focus{};
    std::uint64_t suppressed_hidden_focus_revision = ~std::uint64_t{0};
    /** The control requests answered so far. */
    UiControlRequests projected_control_requests;
    std::vector<std::pair<DomEventTarget, std::string>> ended_transitions;
    std::unique_ptr<UiTransitionListener> transition_listener;
    std::vector<DomEventTarget> scrolled_elements;
    std::unique_ptr<UiScrollListener> scroll_listener;
    /** Elements whose inline animation declarations the last projection changed. */
    std::vector<UiElementHandle> animation_changed_elements;
    /** Morphed elements whose CSS transitions are suppressed for the current style update. */
    std::vector<Rml::ObserverPtr<Rml::Element>> transition_suppressed_elements;
    void clear_morphed_transition_suppressions() {
        for (const auto& obs : transition_suppressed_elements) {
            if (Rml::Element* el = obs.get())
                el->SetSuppressTransitions(false);
        }
        transition_suppressed_elements.clear();
    }
    std::string css_font_family;
    std::unique_ptr<SystemUiFontEngine> system_fonts;
    std::string css_sans_family;
    std::string css_monospace_family;
    std::optional<TextFormMetrics> text_form_metrics;
#if defined(_WIN32)
    std::unique_ptr<Win32UiFontEngine> platform_fonts;
#elif defined(__ANDROID__) || defined(SDL_PLATFORM_IOS)
    std::unique_ptr<ColorUiFontEngine> platform_fonts;
#endif
    /**
     * The sheets the document's container combines, in cascade order: the user-agent sheet and
     * the chunks. The document takes a container of its own of them at each relink, so none of
     * these is ever compiled.
     */
    std::vector<Rml::SharedPtr<Rml::StyleSheetContainer>> cached_document_sheets;
    struct CachedStyleChunk {
        std::string projected;
        /** RmlUi's parse of `projected`. */
        Rml::SharedPtr<Rml::StyleSheetContainer> sheet;
        /** The metrics `projected` was computed with changed. */
        bool stale = false;
        /** `projected` declares gradient text, and under an interaction selector. */
        bool text_gradient = false;
        bool interaction_text_gradient = false;
    };
    std::unordered_map<std::string, CachedStyleChunk> cached_style_chunks;
    struct CachedStyleRulePrep {
        std::string origin_selector;
        std::string full_selector;
        std::string public_style;
        std::string private_declarations;
        std::uint32_t specificity = 0;
        bool declares_pointer_events = false;
        bool uses_interaction_state = false;
        bool generated_abs_inline = false;
        bool has_absolute_inline = false;
        bool has_scrollbar_style = false;
        bool svg_external_inputs = false;
        bool observes_focus_within = false;
        bool declares_decoration = false;
        bool declares_inherited_or_clip = false;
        SimpleSelectorMatch simple_match{};
    };
    struct CachedStyleElementPrep {
        std::uint32_t generation = 0;
        std::uint64_t record_revision = 0;
        std::size_t rule_count = 0;
        bool overlay = false;
        bool has_media_conditions = false;
        std::vector<CachedStyleRulePrep> rules;
        std::string static_raw_chunk;
        std::vector<std::string> selector_attrs;
    };
    std::unordered_map<std::uint32_t, CachedStyleElementPrep> cached_style_elements;
    std::string cached_ua_raw;
    std::string cached_ua_projected;
    Rml::SharedPtr<Rml::StyleSheetContainer> cached_ua_sheet;
    bool sheet_has_absolute_inline = false;
    bool inline_has_absolute_inline = false;
    std::uint64_t projected_style_revision = 0;
    std::unordered_map<std::string, ResolvedUiStyle> projected_style_attributes;
    ResolvedUiStyle uncached_style_attribute;
    std::vector<CachedPrivateStyleRule> cached_private_style_rules;
    std::vector<std::string> cached_private_rule_selectors;
    std::vector<StyleRuleBucketIndex::Bucket> cached_private_rule_buckets;
    StyleRuleBucketIndex private_rule_index;
    /**
     * The buckets of the private rules a sheet change added, removed or changed, while none
     * of them is universal: only the elements these buckets collect can resolve another
     * private style. `private_style_rules_dirty` asks for every element instead.
     */
    StyleRuleBucketIndex private_rule_changes;
    bool private_styles_pending() const {
        return private_style_rules_dirty || !private_rule_changes.empty();
    }
    /** The rules of `index` an element collects, by its record or, for markup, its element. */
    void collect_rule_candidates(const StyleRuleBucketIndex& index, const UiElementRecord& record,
                                 const Rml::Element& origin, std::vector<std::size_t>& out) const {
        if (record.markup_owner.value == invalid_handle && record.markup_node_id == invalid_handle)
            index.collect(record, out);
        else
            index.collect(origin, out);
    }
    bool any_private_rule_uses_interaction_state = false;
    std::vector<CachedGeneratedRule> cached_generated_rules;
    StyleRuleBucketIndex generated_rule_index;
    bool any_generated_rule_uses_interaction_state = false;
    std::vector<ActiveStyleRuleRef> cached_element_rules;
    StyleRuleBucketIndex element_rule_index;
    std::size_t active_style_rule_count = 0;
    bool is_selector_attribute(const std::string& name, bool include_style) const;
    void replace_projected_text_node(ProjectedUiElement& projected, const UiElementRecord& record,
                                     Rml::Element& raw);
    void apply_attribute_diff(const ProjectedUiElement& projected, const UiElementRecord& record,
                              Rml::Element& raw);
    void apply_checked_selected(UiElementHandle handle, Rml::Element& raw, bool checked_changed,
                                bool selected_changed) const;
    static bool gradient_style_property_changed(const ProjectedUiElement& projected,
                                                const UiElementRecord& record);
    void replay_style_properties(std::uint32_t element_index, const ProjectedUiElement& projected,
                                 const UiElementRecord& record, Rml::Element& raw,
                                 bool resolved_style_changed) const;
    void record_animation_property_change(UiElementHandle handle,
                                          const ProjectedUiElement& projected,
                                          const UiElementRecord& record);
    void rewrap_projected_content(UiElementHandle handle, ProjectedUiElement& projected,
                                  const UiElementRecord& record, Rml::Element& raw,
                                  bool text_wrapped);

    mutable std::vector<std::size_t> rule_candidates_scratch;
    mutable std::vector<std::size_t> element_candidates_scratch;
    mutable std::vector<std::uint32_t> custom_transform_origin_indices;
    mutable std::vector<std::uint8_t> in_custom_transform_origin;
    std::vector<std::uint32_t> intrinsic_min_width_indices;
    std::vector<std::uint8_t> in_intrinsic_min_width;

    static void track_indexed_flag(std::vector<std::uint32_t>& indices,
                                   std::vector<std::uint8_t>& present, std::uint32_t index) {
        if (index == invalid_handle)
            return;
        if (index >= present.size())
            present.resize(index + 1, 0);
        if (!present[index]) {
            present[index] = 1;
            indices.push_back(index);
        }
    }
    std::unordered_set<std::string> selector_attribute_names;
    void mark_intrinsic_ancestors_dirty(UiElementHandle handle) {
        UiElementHandle cursor = handle;
        for (std::size_t depth = 0;
             depth < engine.ui_elements.size() && cursor.value < projected_elements.size();
             ++depth) {
            if (!projected_elements[cursor.value].intrinsic_min_width.empty()) {
                any_intrinsic_dirty = true;
                return;
            }
            cursor = engine.ui_elements[cursor.value].parent;
            if (cursor.value == invalid_handle)
                break;
        }
    }

    struct UiSelectorInvalidationSet {
        std::unordered_set<std::string, TransparentStringHash, std::equal_to<>> classes;
        std::unordered_set<std::string, TransparentStringHash, std::equal_to<>> ids;
        std::unordered_set<std::string, TransparentStringHash, std::equal_to<>> tags;
        std::unordered_set<std::string, TransparentStringHash, std::equal_to<>> attributes;
        bool match_all = false;
        bool match_checked = false;
        bool match_disabled = false;
        bool match_lang = false;

        void clear() {
            classes.clear();
            ids.clear();
            tags.clear();
            attributes.clear();
            match_all = false;
            match_checked = false;
            match_disabled = false;
            match_lang = false;
        }
        bool empty() const {
            return !match_all && !match_checked && !match_disabled && !match_lang &&
                   classes.empty() && ids.empty() && tags.empty() && attributes.empty();
        }
        bool matches_class(std::string_view name) const {
            return match_all || (!classes.empty() && classes.contains(name));
        }
        bool matches_id(std::string_view name) const {
            return match_all || (!ids.empty() && ids.contains(name));
        }
        bool matches_attribute(std::string_view lower_name) const {
            if (match_all)
                return true;
            if (lower_name == "disabled" && match_disabled)
                return true;
            if (lower_name == "lang" && match_lang)
                return true;
            return !attributes.empty() && attributes.contains(lower_name);
        }
        bool matches_record(const UiElementRecord& record) const {
            if (match_all)
                return true;
            if (!tags.empty() && tags.contains(js::string_lower(record.tag)))
                return true;
            if (!ids.empty()) {
                if (const auto it = record.attributes.find("id");
                    it != record.attributes.end() && ids.contains(it->second))
                    return true;
            }
            if (!classes.empty()) {
                if (const auto it = record.attributes.find("class");
                    it != record.attributes.end()) {
                    bool matched = false;
                    for_each_whitespace_token(it->second, [&](std::string_view token) {
                        if (!matched && classes.contains(token))
                            matched = true;
                    });
                    if (matched)
                        return true;
                }
            }
            if (!attributes.empty()) {
                for (const auto& [name, val] : record.attributes) {
                    static_cast<void>(val);
                    if (attributes.contains(js::string_lower(name)))
                        return true;
                }
            }
            return false;
        }
    };

    void mark_structural_dirty(UiElementHandle handle) {
        dirty_selector_handles.push_back(handle);
        dirty_pass2_sibling_handles.push_back(handle);
        dirty_has_trigger_handles.push_back(handle);
        dirty_decoration_subtree_handles.push_back(handle);
        dirty_decoration_sibling_handles.push_back(handle);
    }

    void mark_child_order_dirty_from(UiElementHandle parent, std::size_t common_prefix,
                                     bool old_empty, const std::vector<UiElementHandle>& new_order);

    void mark_child_order_dirty(UiElementHandle parent,
                                const std::vector<UiElementHandle>& old_order,
                                const std::vector<UiElementHandle>& new_order);

    void clear_dirty_handles() {
        dirty_selector_handles.clear();
        dirty_pass2_sibling_handles.clear();
        dirty_has_trigger_handles.clear();
        dirty_has_self_handles.clear();
        dirty_decoration_subtree_handles.clear();
        dirty_decoration_sibling_handles.clear();
        dirty_decoration_self_handles.clear();
    }

    bool defer_non_target_svg() const noexcept {
        return metric_target.value != invalid_handle &&
               (metric_target.value >= engine.ui_elements.size() ||
                !engine.ui_elements[metric_target.value].svg_namespace);
    }

    template <typename Fn> bool for_each_pending_dirty_index(Fn&& fn) {
        grow_geometric(dirty_mark_scratch, engine.ui_elements.size(), std::uint8_t{0});
        bool ok = true;
        for (const std::uint32_t index : pending_dirty_indices) {
            if (index >= dirty_mark_scratch.size() || dirty_mark_scratch[index])
                continue;
            dirty_mark_scratch[index] = 1;
            if (!fn(index)) {
                ok = false;
                break;
            }
        }
        for (const std::uint32_t index : pending_dirty_indices) {
            if (index < dirty_mark_scratch.size())
                dirty_mark_scratch[index] = 0;
        }
        return ok;
    }

    template <typename Fn> void for_each_following_sibling(UiElementHandle handle, Fn&& fn) const {
        if (handle.value >= engine.ui_elements.size())
            return;
        const UiElementHandle parent = engine.ui_elements[handle.value].parent;
        if (parent.value == invalid_handle || parent.value >= engine.ui_elements.size())
            return;
        const auto& siblings = engine.ui_elements[parent.value].children;
        bool seen = false;
        for (const UiElementHandle sib : siblings) {
            if (seen)
                fn(sib);
            else if (sib.value == handle.value)
                seen = true;
        }
    }

    template <typename SubtreeFn, typename SelfFn>
    void for_each_has_ancestor(UiElementHandle handle, bool include_hover, bool include_focus,
                               SubtreeFn&& on_subtree, SelfFn&& on_self) const {
        const bool check_hover =
            include_hover && (any_hover_has_non_ancestor || !hover_has_ancestor_inv.empty() ||
                              !hover_has_self_inv.empty());
        const bool check_focus =
            include_focus && (any_focus_has_non_ancestor || !focus_has_ancestor_inv.empty() ||
                              !focus_has_self_inv.empty());
        if (!check_hover && !check_focus)
            return;
        if (handle.value >= engine.ui_elements.size())
            return;
        for (UiElementHandle cur = engine.ui_elements[handle.value].parent;
             cur.value != invalid_handle && cur.value < engine.ui_elements.size();
             cur = engine.ui_elements[cur.value].parent) {
            const auto& anc = engine.ui_elements[cur.value];
            const bool subtree_hit =
                (check_hover &&
                 (any_hover_has_non_ancestor || hover_has_ancestor_inv.matches_record(anc))) ||
                (check_focus &&
                 (any_focus_has_non_ancestor || focus_has_ancestor_inv.matches_record(anc)));
            if (subtree_hit) {
                on_subtree(cur);
            } else if ((check_hover && hover_has_self_inv.matches_record(anc)) ||
                       (check_focus && focus_has_self_inv.matches_record(anc))) {
                on_self(cur);
            }
        }
    }

    UiSelectorInvalidationSet private_descendant_inv;
    UiSelectorInvalidationSet private_sibling_inv;
    UiSelectorInvalidationSet private_has_subject_inv;
    UiSelectorInvalidationSet decoration_descendant_inv;
    UiSelectorInvalidationSet decoration_sibling_inv;
    UiSelectorInvalidationSet interaction_descendant_inv;
    UiSelectorInvalidationSet hover_has_ancestor_inv;
    UiSelectorInvalidationSet hover_has_self_inv;
    UiSelectorInvalidationSet focus_has_ancestor_inv;
    UiSelectorInvalidationSet focus_has_self_inv;
    UiSelectorInvalidationSet tail_sibling_inv;

    bool any_intrinsic_dirty = false;
    bool has_intrinsic_min_width = false;
    bool tree_structure_or_selector_changed = false;
    bool svg_structure_changed = false;
    bool svg_elements_list_dirty = false;
    bool svg_style_sheet_dirty = false;
    bool percentage_viewport_svg_dirty = false;
    bool sheet_has_scrollbar_style = false;
    bool inline_has_scrollbar_style = false;
    bool has_styled_scrollbars = false;
    bool last_sync_had_form_state_dirty = false;
    bool input_pseudo_states_dirty = false;
    /** Whether the projection may have changed the elements `sync_hover_states` last visited. */
    bool interaction_states_pending = true;
    /** The pseudo-classes it last read (`Rml::Element::GetPseudoClassRevision`). */
    std::uint64_t interaction_states_revision = 0;
    bool private_style_rules_dirty = true;
    bool any_private_rule_uses_has = false;
    bool any_hover_has_non_ancestor = false;
    bool any_focus_has_non_ancestor = false;
    bool any_private_rule_uses_sibling = false;
    bool any_rule_uses_sibling = false;
    bool any_tail_sibling_needs_all_preceding = false;
    bool last_sync_was_full = true;
    bool last_sync_pruned = false;
    bool last_hover_changed = false;
    struct DeferredPaintDirtySet {
        bool active = false;
        bool full = false;
        std::vector<UiElementHandle> roots;
        std::vector<UiElementHandle> self;
        std::unordered_set<std::uint64_t> seen_roots;
        std::unordered_set<std::uint64_t> seen_self;

        static std::uint64_t handle_key(UiElementHandle h) noexcept {
            return (static_cast<std::uint64_t>(h.generation) << 32) | h.value;
        }

        void promote_full() noexcept {
            full = true;
            roots.clear();
            self.clear();
            seen_roots.clear();
            seen_self.clear();
        }

        static void append_unique(std::vector<UiElementHandle>& dst,
                                  std::unordered_set<std::uint64_t>& seen,
                                  const std::vector<UiElementHandle>& src) {
            for (const UiElementHandle h : src) {
                if (seen.insert(handle_key(h)).second)
                    dst.push_back(h);
            }
        }

        void mark(const std::vector<UiElementHandle>* dirty_roots,
                  const std::vector<UiElementHandle>* dirty_self) {
            active = true;
            if (full)
                return;
            if (!dirty_roots && !dirty_self) {
                promote_full();
                return;
            }
            if (dirty_roots)
                append_unique(roots, seen_roots, *dirty_roots);
            if (dirty_self)
                append_unique(self, seen_self, *dirty_self);
            if (roots.size() + self.size() > 2048)
                promote_full();
        }

        void replace_handle(UiElementHandle old_h, UiElementHandle new_h) {
            if (!active || full || old_h == new_h)
                return;
            const std::uint64_t old_k = handle_key(old_h);
            const std::uint64_t new_k = handle_key(new_h);
            const auto remap = [&](std::vector<UiElementHandle>& list,
                                   std::unordered_set<std::uint64_t>& seen) {
                if (seen.erase(old_k) == 0)
                    return;
                if (seen.insert(new_k).second) {
                    for (UiElementHandle& h : list) {
                        if (h == old_h) {
                            h = new_h;
                            break;
                        }
                    }
                } else {
                    std::erase(list, old_h);
                }
            };
            remap(roots, seen_roots);
            remap(self, seen_self);
        }

        void clear() noexcept {
            active = false;
            full = false;
            roots.clear();
            self.clear();
            seen_roots.clear();
            seen_self.clear();
        }
    };

    bool is_live(UiElementHandle h) const noexcept {
        return h.value < engine.ui_elements.size() && !engine.ui_elements[h.value].retired &&
               engine.ui_elements[h.value].generation == h.generation;
    }

    void resolve_rml_elements(const std::vector<UiElementHandle>* handles,
                              std::vector<Rml::Element*>& out) const {
        out.clear();
        if (!handles)
            return;
        out.reserve(handles->size());
        for (const UiElementHandle h : *handles) {
            if (is_live(h) && h.value < projected_elements.size()) {
                if (Rml::Element* el = projected_elements[h.value].element)
                    out.push_back(el);
            }
        }
    }

    /** Resolves roots and self handles while dropping roots/self already covered by a marked ancestor. */
    void resolve_disjoint_rml_targets(const std::vector<UiElementHandle>* root_handles,
                                      const std::vector<UiElementHandle>* self_handles,
                                      std::vector<Rml::Element*>& out_roots,
                                      std::vector<Rml::Element*>& out_self) const {
        resolve_rml_elements(root_handles, out_roots);
        resolve_rml_elements(self_handles, out_self);
        if (out_roots.empty() || (out_roots.size() == 1 && out_self.empty()))
            return;
        if (out_roots.size() <= 8) {
            std::array<Rml::Element*, 8> snapshot{};
            const std::size_t count = out_roots.size();
            for (std::size_t i = 0; i < count; ++i)
                snapshot[i] = out_roots[i];
            const auto contains_root = [&](Rml::Element* candidate) noexcept {
                for (std::size_t i = 0; i < count; ++i) {
                    if (snapshot[i] == candidate)
                        return true;
                }
                return false;
            };
            const auto has_marked_ancestor = [&](Rml::Element* el) noexcept {
                for (Rml::Element* p = el->GetParentNode(); p; p = p->GetParentNode()) {
                    if (contains_root(p))
                        return true;
                }
                return false;
            };
            if (count > 1) {
                std::size_t write = 0;
                for (std::size_t i = 0; i < count; ++i) {
                    Rml::Element* el = snapshot[i];
                    bool duplicate = false;
                    for (std::size_t j = 0; j < write; ++j) {
                        if (out_roots[j] == el) {
                            duplicate = true;
                            break;
                        }
                    }
                    if (!duplicate && !has_marked_ancestor(el))
                        out_roots[write++] = el;
                }
                out_roots.resize(write);
            }
            if (!out_self.empty()) {
                std::erase_if(out_self, [&](Rml::Element* el) {
                    return contains_root(el) || has_marked_ancestor(el);
                });
            }
            return;
        }
        std::unordered_set<Rml::Element*> root_set(out_roots.begin(), out_roots.end());
        const auto has_marked_ancestor = [&](Rml::Element* el) noexcept {
            for (Rml::Element* p = el->GetParentNode(); p; p = p->GetParentNode()) {
                if (root_set.contains(p))
                    return true;
            }
            return false;
        };
        if (out_roots.size() > 1) {
            std::unordered_set<Rml::Element*> seen_kept;
            seen_kept.reserve(out_roots.size());
            std::erase_if(out_roots, [&](Rml::Element* el) {
                return has_marked_ancestor(el) || !seen_kept.insert(el).second;
            });
        }
        if (!out_self.empty()) {
            std::erase_if(out_self, [&](Rml::Element* el) {
                return root_set.contains(el) || has_marked_ancestor(el);
            });
        }
    }

    bool flush_deferred_control_scheme();
    bool flush_deferred_backgrounds();
    bool flush_deferred_outlines(bool styles_changed);

    bool deferred_paint_svg = false;
    bool deferred_paint_gradient_refresh = false;
    bool deferred_paint_gradient_update = false;
    DeferredPaintDirtySet deferred_paint_backgrounds;
    DeferredPaintDirtySet deferred_paint_control_scheme;
    DeferredPaintDirtySet deferred_paint_outlines;
    bool deferred_paint_outlines_styles_changed = false;
    bool deferred_paint_transform_origins = false;
    bool connected_indices_dirty = false;
    std::vector<std::uint8_t> newly_added_scratch;
    void ensure_connected_indices_clean();
    std::vector<std::uint8_t> in_connected_list;
    std::uint32_t sync_updated_count = 0;
    std::uint32_t sync_resolved_count = 0;
    std::vector<std::uint8_t> reachable_scratch;
    /** Every element whose `branch_changed` is raised; lowered before the next projection. */
    std::vector<std::uint32_t> changed_branches;
    std::vector<std::uint32_t> pending_dirty_indices;
    std::uint64_t pending_dirty_revision = ~std::uint64_t{0};
    bool pending_dirty_indices_valid = false;
    std::vector<std::uint8_t> dirty_mark_scratch;
    /** Marks of the elements an inline update collected as dirty; all zero between updates. */
    std::vector<std::uint8_t> inline_dirty_marks_scratch;
    std::vector<std::uint8_t> pass2_recheck_marks;
    std::vector<std::uint8_t> pass2_has_marks;
    std::vector<UiElementHandle> pass2_roots_scratch;
    std::vector<UiElementHandle> pass2_has_ancestors_scratch;
    std::vector<std::uint32_t> connected_canvas_indices;
    std::vector<std::uint32_t> outline_ring_indices;
    std::vector<std::uint8_t> outline_visit_scratch;
    std::vector<std::uint32_t> outline_visited_indices;
    std::vector<UiElementHandle> dirty_selector_handles;
    std::vector<UiElementHandle> dirty_pass2_sibling_handles;
    std::vector<UiElementHandle> dirty_has_trigger_handles;
    std::vector<UiElementHandle> dirty_has_self_handles;
    std::vector<UiElementHandle> dirty_decoration_subtree_handles;
    std::vector<UiElementHandle> dirty_decoration_sibling_handles;
    std::vector<UiElementHandle> dirty_decoration_self_handles;
    std::vector<UiElementHandle> last_sync_dirty_roots;
    std::vector<UiElementHandle> last_sync_dirty_self;
    std::vector<UiElementHandle> last_sync_dirty_metric_roots;
    std::size_t projected_container_query_revision = 0;
    float density_ratio = 0.0f;
    /** The safe area env() read, absent until a value of the page uses env(). */
    mutable std::optional<UiSafeAreaInsets> safe_area_insets;
    std::uint32_t viewport_width = 0;
    /** rem, in CSS pixels: the root's font size, the CSS initial one until a page sets its own. */
    double root_font_size = ui_initial_font_size;
    std::uint32_t viewport_height = 0;
    /** The device state a host read for this frame (`supply_ui_rml_media_device`). */
    std::optional<bool> supplied_reduced_motion;
    std::optional<InputCapabilities> supplied_input;
    bool observes_focus_within = false;
    bool observes_generated_content = false;
    bool has_generated_content = false;
    std::uint64_t focus_within_revision = std::numeric_limits<std::uint64_t>::max();
    Rml::Element* focus_within_target = nullptr;
    std::vector<Rml::ObserverPtr<Rml::Element>> focus_within_chain;
    std::vector<MediaTheme> media_themes;
    bool media_themes_changed = false;
    UiMediaDevice media_device{};
    bool default_prevented = false;
    /** The GPU canvas under the pointer of the event last handled. */
    UiElementHandle hit_canvas;
    bool projecting = false;
    bool native_focus_pending = false;
    // Focus only signals a pending chain change.
    UiEventListener focus_listener{
        engine, {}, "focus", default_prevented, projecting, native_focus_pending, event_targets};
    UiClickListener click_listener{*this};
    /** The key RmlUi handles now, which may click the focused element. */
    UiActivationKey activation_key = UiActivationKey::None;
    /** The Tab direction (1, -1) or press RmlUi handles now, which focuses an SVG root's stop. */
    int tab_direction = 0;
    bool pressing = false;
    /** A textarea's grip held down: where it was pressed, and the field's size then. */
    struct GripDrag {
        UiElementHandle element;
        UiResizeAxes axes;
        Rml::Vector2f pointer, size;
    };
    std::optional<GripDrag> grip_drag;
    std::map<Rml::TouchId, Rml::Touch> native_touches;
    bool initialized = false;
    UiScrollbarProperties scrollbar_properties{};
    /**
     * The parsed selector of each distinct origin selector text an active style rule
     * names: a stylesheet change parses only the selectors it adds.
     */
    std::unordered_map<Rml::String, UiStyleSelectors> style_selector_pool;
    /** The pooled selector of each active rule, by rule order. */
    std::vector<const UiStyleSelectors*> style_rule_selectors;
    UiBackgroundStyles background_styles;
    UiSelectTopLayer select_top_layer;
    double canvas_render_ms = 0;
    bool canvas_layout_changed = false;
    UiElementHandle metric_target{};
    /** The elements a targeted update measures with its target (`set_ui_rml_metric_target`). */
    std::vector<UiElementHandle> metric_batch;
    bool metrics_partial = false;
    bool lazy_client_rects = false;
    bool force_all_client_rects = false;
    bool last_metrics_full = false;
    std::vector<std::uint32_t> tracked_metric_indices;
    std::vector<std::uint8_t> in_tracked_metric;
    std::vector<std::uint8_t> metric_visit_scratch;
    Rml::UnorderedSet<Rml::Element*> resolved_transform_scratch;
    bool last_metrics_changed = true;
    bool last_update_mutated = true;
};

// RmlUi computes display before visiting children. Materialize anonymous items
// before layout, without retaining a pointer or a handle on detached elements.
template <typename Base>
void UiTextHost<Base>::OnPropertyChange(const Rml::PropertyIdSet& changed) {
    Base::OnPropertyChange(changed);
    if (changed.Contains(Rml::PropertyId::Display) && active_ui_runtime &&
        this->GetNumChildren() > 0)
        active_ui_runtime->sync_host_text(*this);
}

} // namespace pal
} // namespace bbl
