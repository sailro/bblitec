#include "pal_ui_rml_internal.hpp"
#include <RmlUi/Core/StyleSheetTypes.h>
#include <numeric>

namespace bbl {

bool set_important_inline_property(Rml::Element& element, const std::string& name,
                                   const std::string& value) {
    Rml::PropertyDictionary parsed;
    if (!Rml::StyleSheetSpecification::ParsePropertyDeclaration(parsed, name, value))
        return false;
    const Rml::Property* transition = element.GetProperty(Rml::PropertyId::Transition);
    const Rml::TransitionList transitions =
        transition ? transition->Get<Rml::TransitionList>() : Rml::TransitionList{};
    for (const auto& [id, property] : parsed.GetProperties()) {
        if (!transitions.none &&
            (transitions.all ||
             std::ranges::any_of(transitions.transitions, [id](const Rml::Transition& covered) {
                 return covered.id == id;
             })))
            throw std::runtime_error(
                "An important inline declaration of a transitioned property is not represented: " +
                name);
        Rml::Property flagged = property;
        flagged.important = true;
        element.SetProperty(id, flagged);
    }
    return true;
}

// CSS Backgrounds 3 `box-shadow: none | <shadow>#`: each shadow is an optional `inset`, two to four
// contiguous lengths (the third nonnegative) and at most one color, in any order. A closing parenthesis
// ends a token, so `rgb(1,2,3)55` is a color then a unitless number. A value naming var() or a math
// function is left to the style engine, which still needs balanced parentheses.
bool css_box_shadow_valid(std::string_view value) {
    value = trim_css_token(value);
    if (ascii_iequals(value, "none"))
        return true;
    int lengths = 0, colors = 0, insets = 0;
    bool lengths_ended = false, deferred = false;
    const auto accept = [&](std::string_view token) {
        if (deferred)
            return true;
        const std::size_t open = token.find('(');
        if (open != std::string_view::npos) {
            const std::string_view function = token.substr(0, open);
            for (const std::string_view unread : {"var", "env", "calc", "min", "max", "clamp"})
                if (ascii_iequals(function, unread)) {
                    deferred = true;
                    return true;
                }
        }
        std::size_t offset = token.front() == '-' || token.front() == '+' ? 1 : 0;
        if (const auto number = pal::detail::css_decimal(token, offset)) {
            const std::string_view unit = token.substr(offset);
            const bool length =
                unit.empty() ? *number == 0
                             : std::all_of(unit.begin(), unit.end(), [](char character) {
                                   return std::isalpha(static_cast<unsigned char>(character));
                               });
            if (!length || lengths_ended || lengths == 4 || (lengths == 2 && token.front() == '-'))
                return false;
            ++lengths;
            return true;
        }
        lengths_ended = lengths > 0;
        if (ascii_iequals(token, "inset"))
            return insets++ == 0;
        if (colors++)
            return false;
        if (token.front() == '#') {
            const std::string_view digits = token.substr(1);
            return (digits.size() == 3 || digits.size() == 4 || digits.size() == 6 ||
                    digits.size() == 8) &&
                   std::all_of(digits.begin(), digits.end(), [](char character) {
                       return std::isxdigit(static_cast<unsigned char>(character));
                   });
        }
        return open != std::string_view::npos ||
               std::all_of(token.begin(), token.end(), [](char character) {
                   return std::isalpha(static_cast<unsigned char>(character)) || character == '-';
               });
    };
    std::size_t depth = 0, start = std::string_view::npos;
    for (std::size_t index = 0; index <= value.size(); ++index) {
        const char character = index < value.size() ? value[index] : ',';
        if (depth == 0 &&
            (character == ',' || std::isspace(static_cast<unsigned char>(character)))) {
            if (start != std::string_view::npos && !accept(value.substr(start, index - start)))
                return false;
            start = std::string_view::npos;
            if (character == ',') {
                if (!deferred && lengths < 2)
                    return false;
                lengths = colors = insets = 0;
                lengths_ended = false;
            }
            continue;
        }
        if (start == std::string_view::npos)
            start = index;
        if (character == '(')
            ++depth;
        else if (character == ')') {
            if (depth == 0)
                return false;
            if (--depth == 0) {
                if (!accept(value.substr(start, index + 1 - start)))
                    return false;
                start = std::string_view::npos;
            }
        }
    }
    return depth == 0;
}

std::string with_specified_custom_properties(std::string_view source) {
    std::string result;
    std::size_t copied = 0;
    for_each_css_declaration(
        source,
        [&](std::string_view declaration, std::size_t end) {
            const std::size_t colon = declaration.find(':');
            if (colon == std::string_view::npos)
                return;
            const auto name = trim_css_token(declaration.substr(0, colon));
            if (!is_authored_custom_property(name))
                return;
            result += source.substr(copied, end - copied);
            result += ';';
            result += specified_custom_property(name);
            result += ':';
            result += specified_custom_value(std::string(declaration.substr(colon + 1)));
            copied = end;
        },
        true);
    result += source.substr(copied);
    return result;
}

/** Each background position as the two offsets its longhands take (`ui_background_offsets`). */
std::string rml_css_background_positions(std::string value) {
    static constexpr std::string_view name = "bbl-background-position:";
    for (std::size_t at = value.find(name); at != std::string::npos; at = value.find(name, at)) {
        const std::size_t begin = at + name.size();
        const std::size_t end = std::min(value.find(';', begin), value.find('}', begin));
        const std::size_t length = (end == std::string::npos ? value.size() : end) - begin;
        const std::string offsets =
            pal::ui_background_offsets(std::string_view(value).substr(begin, length));
        value.replace(begin, length, offsets);
        at = begin + offsets.size();
    }
    return value;
}

namespace pal {

/**
 * CSS serializations of the computed values getComputedStyle reads, `transform` only once
 * read; an element an open select's top layer raised reads its authored z-index.
 */
UiComputedStyle ui_serialized_computed_style(Rml::Element& element,
                                             const UiSelectTopLayer& top_layer,
                                             const std::vector<std::string>& custom_properties,
                                             bool transform) {
    static constexpr std::array<std::string_view, 16> displays{"none",
                                                               "block",
                                                               "inline",
                                                               "inline-block",
                                                               "flow-root",
                                                               "flex",
                                                               "inline-flex",
                                                               "table",
                                                               "inline-table",
                                                               "table-row",
                                                               "table-row-group",
                                                               "table-column",
                                                               "table-column-group",
                                                               "table-cell",
                                                               "grid",
                                                               "inline-grid"};
    const auto& computed = element.GetComputedValues();
    UiComputedStyle style;
    style.visible_in_tree = element.IsVisible(true);
    style.display = displays.at(static_cast<std::size_t>(computed.display()));
    style.opacity = pal::detail::css_serialized_number(computed.group_opacity());
    if (transform)
        style.transform = pal::ui_serialized_transform(element);
    style.visibility =
        computed.visibility() == Rml::Style::Visibility::Hidden ? "hidden" : "visible";
    const auto z_index = top_layer.authored_z_index(element).value_or(computed.z_index());
    style.z_index = z_index.type == Rml::Style::NumberAuto::Auto
                        ? "auto"
                        : std::to_string(static_cast<int>(z_index.value));
    style.box_sizing =
        computed.box_sizing() == Rml::Style::BoxSizing::BorderBox ? "border-box" : "content-box";
    const Rml::Box& box = element.GetBox();
    for (std::size_t side = 0; side < 4; ++side) {
        const auto edge = static_cast<Rml::BoxEdge>(side);
        style.padding[side] = box.GetEdge(Rml::BoxArea::Padding, edge);
        style.border_width[side] = box.GetEdge(Rml::BoxArea::Border, edge);
    }
    // Requested custom properties and additional standard computed CSS properties.
    for (const std::string& name : custom_properties) {
        if (name.starts_with("--")) {
            const Rml::Property* value = element.GetProperty(specified_custom_property(name));
            style.custom_properties.emplace_back(
                name,
                value ? std::string(trim_css_token(value->Get<Rml::String>())) : std::string{});
        } else if (name == "font-family") {
            style.custom_properties.emplace_back(name, std::string(computed.font_family()));
        } else if (name == "font-size") {
            style.custom_properties.emplace_back(
                name, pal::detail::css_serialized_number(computed.font_size()) + "px");
        } else if (name == "font-weight") {
            style.custom_properties.emplace_back(
                name, std::to_string(static_cast<int>(computed.font_weight())));
        } else {
            const Rml::Property* value = element.GetProperty(name);
            style.custom_properties.emplace_back(name, value ? std::string(value->ToString())
                                                             : std::string{});
        }
    }
    return style;
}

std::string quote_css_font_family(std::string family) {
    if (family.find_first_of(" \t'\"\\") == std::string::npos)
        return family;
    std::string quoted = "\"";
    quoted.reserve(family.size() + 2);
    for (const char character : family) {
        if (character == '\\' || character == '\"')
            quoted += '\\';
        quoted += character;
    }
    return quoted + "\"";
}

std::string rml_css_font_families(std::string value, std::string_view property) {
    if (property == "font-family")
        return value.find(',') == std::string::npos ? value
                                                    : quote_css_font_family(std::move(value));
    char quote = 0;
    for (std::size_t index = 0; index < value.size(); ++index) {
        const char token = value[index];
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
        if (token == '/' && index + 1 < value.size() && value[index + 1] == '*') {
            const auto end = value.find("*/", index + 2);
            if (end == std::string::npos)
                break;
            index = end + 1;
            continue;
        }
        if (token != ':')
            continue;
        const auto boundary = value.find_last_of(";{}", index);
        const auto begin = boundary == std::string::npos ? 0 : boundary + 1;
        if (!css_property_name_equals(
                trim_css_token(std::string_view(value).substr(begin, index - begin)),
                "font-family"))
            continue;
        const auto start = index + 1;
        auto end = start;
        char family_quote = 0;
        for (; end < value.size(); ++end) {
            const auto character = value[end];
            if (character == '\\')
                ++end;
            else if (family_quote) {
                if (character == family_quote)
                    family_quote = 0;
            } else if (character == '\'' || character == '"')
                family_quote = character;
            else if (character == ';' || character == '}')
                break;
        }
        const auto [family, important] =
            split_css_important(std::string_view(value).substr(start, end - start));
        if (family.find(',') != std::string_view::npos) {
            // RmlUi parses a string property as one token; our font engine owns the CSS list.
            const auto quoted =
                quote_css_font_family(std::string(family)) + (important ? " !important" : "");
            value.replace(start, end - start, quoted);
            end = start + quoted.size();
        }
        index = end ? end - 1 : end;
    }
    return value;
}

namespace {
/** Where `identifier` next is a whole CSS identifier of `text` from `position`, else npos. */
std::size_t find_css_identifier(std::string_view text, std::string_view identifier,
                                std::size_t position = 0) {
    while ((position = text.find(identifier, position)) != std::string_view::npos) {
        const bool starts_identifier = position > 0 && css_identifier_character(text[position - 1]);
        const std::size_t end = position + identifier.size();
        const bool continues_identifier = end < text.size() && css_identifier_character(text[end]);
        if (!starts_identifier && !continues_identifier)
            return position;
        position = end;
    }
    return std::string_view::npos;
}
} // namespace

void replace_css_identifier(std::string& text, std::string_view identifier,
                            std::string_view replacement) {
    std::size_t position = 0;
    while ((position = find_css_identifier(text, identifier, position)) != std::string::npos) {
        text.replace(position, identifier.size(), replacement);
        position += replacement.size();
    }
}

/** The time longhands a transition or animation shorthand resets (RmlUi patches 0035, 0046). */
std::span<const std::string_view> ui_time_longhands(std::string_view shorthand) {
    static constexpr std::string_view transition[] = {"transition-delay", "transition-duration"};
    static constexpr std::string_view animation[] = {"animation-delay", "animation-duration"};
    if (ascii_iequals(shorthand, "transition"))
        return transition;
    if (ascii_iequals(shorthand, "animation"))
        return animation;
    return {};
}

/** A transition or animation shorthand, or a time longhand it resets. */
bool is_ui_motion_property(std::string_view name) {
    for (const std::string_view shorthand : {"transition", "animation"})
        if (ascii_iequals(name, shorthand) ||
            std::ranges::any_of(ui_time_longhands(shorthand), [&](std::string_view longhand) {
                return ascii_iequals(name, longhand);
            }))
            return true;
    return false;
}

/**
 * RmlUi's time longhands replace the times their shorthand lists, and a CSS
 * shorthand declaration resets its longhands: follows each transition or
 * animation declaration of a declaration list or sheet with its longhands'
 * 'auto', which keeps the shorthand's times.
 */
std::string rml_css_time_longhand_resets(std::string_view source) {
    std::string result;
    std::size_t copied = 0;
    for_each_css_declaration(
        source,
        [&](std::string_view declaration, std::size_t end) {
            const std::size_t colon = declaration.find(':');
            if (colon == std::string_view::npos)
                return;
            const auto name = trim_css_token(declaration.substr(0, colon));
            const auto resets = ui_time_longhands(name);
            if (resets.empty())
                return;
            result.append(source.substr(copied, end - copied));
            const bool important = split_css_important(declaration.substr(colon + 1)).second;
            for (const std::string_view reset : resets) {
                result += ';';
                result += reset;
                result += ":auto";
                if (important)
                    result += " !important";
            }
            copied = end;
        },
        true);
    result.append(source.substr(copied));
    return result;
}

/**
 * Drops CSS custom-property (`--*`) items from a `transition` shorthand value,
 * returning `"none"` if all items targeted custom properties. RmlUi's
 * transition parser only accepts built-in properties; custom properties snap.
 */
std::string rml_css_transition_value(std::string_view value) {
    if (value.find("--") == std::string_view::npos)
        return std::string(value);
    std::vector<std::string_view> kept;
    bool stripped = false;
    int depth = 0;
    std::size_t start = 0;
    auto push_item = [&](std::size_t end) {
        const std::string_view item = trim_css_token(value.substr(start, end - start));
        if (item.empty())
            return;
        const std::size_t sep = item.find_first_of(" \t\r\n");
        const std::string_view head = sep == std::string_view::npos ? item : item.substr(0, sep);
        if (head.starts_with("--")) {
            stripped = true;
            return;
        }
        kept.push_back(item);
    };
    for (std::size_t i = 0; i < value.size(); ++i) {
        if (value[i] == '(')
            ++depth;
        else if (value[i] == ')' && depth > 0)
            --depth;
        else if (value[i] == ',' && depth == 0) {
            push_item(i);
            start = i + 1;
        }
    }
    push_item(value.size());
    if (!stripped)
        return std::string(value);
    if (kept.empty())
        return "none";
    std::string out;
    for (std::size_t i = 0; i < kept.size(); ++i) {
        if (i > 0)
            out += ", ";
        out.append(kept[i]);
    }
    return out;
}

std::string rml_css_transitions(std::string_view source) {
    if (source.find("--") == std::string_view::npos)
        return std::string(source);
    std::string result;
    std::size_t copied = 0;
    for_each_css_declaration(
        source,
        [&](std::string_view declaration, std::size_t end) {
            const std::size_t colon = declaration.find(':');
            if (colon == std::string_view::npos)
                return;
            const auto name = trim_css_token(declaration.substr(0, colon));
            if (!ascii_iequals(name, "transition"))
                return;
            const auto [declared, important] = split_css_important(declaration.substr(colon + 1));
            const std::string rewritten = rml_css_transition_value(trim_css_token(declared));
            if (rewritten == trim_css_token(declared))
                return;
            const std::size_t start = static_cast<std::size_t>(declaration.data() - source.data());
            result.append(source.substr(copied, start - copied));
            result += "transition:";
            result += rewritten;
            if (important)
                result += " !important";
            copied = end;
        },
        true);
    result.append(source.substr(copied));
    return result;
}

std::string rml_css_filter_arguments(std::string value) {
    // RmlUi's drop-shadow shorthand is ordered: its color precedes lengths.
    // Browser CSS also permits a trailing color, including in live style writes.
    for (std::size_t cursor = 0; cursor < value.size();) {
        if (value[cursor] == '\'' || value[cursor] == '"') {
            const auto quote = value[cursor++];
            while (cursor < value.size() && value[cursor] != quote) {
                if (value[cursor] == '\\')
                    ++cursor;
                ++cursor;
            }
            if (cursor < value.size())
                ++cursor;
            continue;
        }
        if (value[cursor] != '(') {
            ++cursor;
            continue;
        }
        auto start = cursor;
        while (start > 0 && css_identifier_character(value[start - 1]))
            --start;
        const auto body = ++cursor;
        int depth = 1;
        while (cursor < value.size() && depth) {
            if (value[cursor] == '(')
                ++depth;
            if (value[cursor] == ')')
                --depth;
            ++cursor;
        }
        if (depth || value.substr(start, body - start - 1) != "drop-shadow")
            continue;
        Rml::StringList tokens;
        Rml::StringUtilities::ExpandString(tokens, value.substr(body, cursor - body - 1), ' ', '(',
                                           ')', true);
        if (tokens.size() < 3)
            continue;
        const auto is_length = [](const std::string& token) {
            return !token.empty() &&
                   (std::isdigit(static_cast<unsigned char>(token.front())) ||
                    token.front() == '+' || token.front() == '-' || token.front() == '.');
        };
        if (!is_length(tokens.front()) || is_length(tokens.back()))
            continue;
        std::string normalized = tokens.back();
        for (std::size_t i = 0; i + 1 < tokens.size(); ++i)
            normalized += " " + tokens[i];
        value.replace(body, cursor - body - 1, normalized);
        cursor = body + normalized.size() + 1;
    }
    return value;
}

namespace {
/**
 * One CSS rgb()/rgba() argument in RmlUi's 0..255 range: a channel (a number, or a percentage of
 * 255), or with `alpha` the opacity (a number, or a percentage of 1); empty when it is neither.
 */
std::optional<long> css_rgb_argument(std::string_view argument, bool alpha) {
    argument = trim_css_token(argument);
    const bool negative = !argument.empty() && argument.front() == '-';
    std::size_t offset = !argument.empty() && (negative || argument.front() == '+') ? 1 : 0;
    const auto number = pal::detail::css_decimal(argument, offset);
    const bool percent = offset + 1 == argument.size() && argument[offset] == '%';
    if (!number || (offset != argument.size() && !percent))
        return std::nullopt;
    const double signed_number = negative ? -*number : *number;
    return std::lround(
        alpha ? std::clamp(percent ? signed_number / 100 : signed_number, 0.0, 1.0) * 255
              : std::clamp(percent ? signed_number * 255 / 100 : signed_number, 0.0, 255.0));
}

/**
 * An rgb()/rgba() argument list (between its parentheses) as the comma form RmlUi parses,
 * `rgba(r,g,b,a)` in 0..255: three comma-separated channels and an optional alpha, or CSS Color
 * 4's space-separated channels and optional `/ alpha`; empty when it is neither.
 */
std::optional<std::string> rml_rgba(std::string_view body) {
    constexpr std::string_view space = " \t\n\r\f";
    std::vector<std::string_view> arguments;
    if (body.find(',') != std::string_view::npos) {
        for (std::size_t start = 0;;) {
            const std::size_t comma = body.find(',', start);
            arguments.push_back(body.substr(start, comma - start));
            if (comma == std::string_view::npos)
                break;
            start = comma + 1;
        }
    } else {
        const std::size_t slash = body.find('/');
        const std::string_view channels = body.substr(0, slash);
        for (std::size_t start = channels.find_first_not_of(space);
             start != std::string_view::npos;) {
            const std::size_t stop =
                std::min(channels.find_first_of(space, start), channels.size());
            arguments.push_back(channels.substr(start, stop - start));
            start = channels.find_first_not_of(space, stop);
        }
        if (slash != std::string_view::npos && arguments.size() == 3)
            arguments.push_back(body.substr(slash + 1));
    }
    if (arguments.size() != 3 && arguments.size() != 4)
        return std::nullopt;
    std::string resolved = "rgba(";
    for (std::size_t index = 0; index < 4; ++index) {
        const auto converted = index < arguments.size()
                                   ? css_rgb_argument(arguments[index], index == 3)
                                   : std::optional<long>{255};
        if (!converted)
            return std::nullopt;
        resolved += std::to_string(*converted);
        resolved += index == 3 ? ")" : ",";
    }
    return resolved;
}
} // namespace

/**
 * Each CSS rgb()/rgba() of `value` in the comma form RmlUi parses, channels and alpha in 0..255
 * and clamped as CSS clamps them (`rml_rgba`). One over var() keeps CSS ranges until the
 * substitution resolves it (`rml_css_resolve_variable_colors`); one it cannot read is left for
 * RmlUi to refuse.
 */
std::string rml_css_colors(std::string value) {
    constexpr std::string_view marker = "bbl-css-color";
    for (std::size_t position = 0; (position = value.find("rgb", position)) != std::string::npos;) {
        const bool alpha = value.compare(position, 5, "rgba(") == 0;
        const std::size_t open = position + (alpha ? 4 : 3);
        if ((!alpha && value.compare(position, 4, "rgb(") != 0) ||
            (position && css_identifier_character(value[position - 1]))) {
            position += 3;
            continue;
        }
        const std::size_t end = pal::detail::css_function_end(value, open);
        const std::string_view body = std::string_view(value).substr(open + 1, end - open - 1);
        if (body.find("var(") != std::string_view::npos) {
            value.replace(position, open - position, marker);
            position += marker.size();
            continue;
        }
        const auto resolved = end < value.size() ? rml_rgba(body) : std::nullopt;
        if (!resolved) {
            position = end;
            continue;
        }
        value.replace(position, end + 1 - position, *resolved);
        position += resolved->size();
    }
    return value;
}

/** Substituted rgb()/rgba() over var(): CSS channels and alpha to RmlUi's 0..255 channels. */
std::string rml_css_resolve_variable_colors(std::string value) {
    constexpr std::string_view marker = "bbl-css-color(";
    for (std::size_t position = 0;
         (position = value.find(marker, position)) != std::string::npos;) {
        const std::size_t open = position + marker.size();
        const std::size_t end = value.find(')', open);
        const auto refusal = [&] {
            return std::runtime_error(
                "Unsupported retained UI colour after variable substitution: " +
                value.substr(position));
        };
        if (end == std::string::npos)
            throw refusal();
        const auto resolved = rml_rgba(std::string_view(value).substr(open, end - open));
        if (!resolved)
            throw refusal();
        const std::string& colour = *resolved;
        value.replace(position, end + 1 - position, colour);
        position += colour.size();
    }
    return value;
}

std::string rml_css_density_units(std::string value) {
    // The Rml context and recorded vertices use drawable pixels. Browser CSS
    // px, however, are density-independent CSS pixels. Rml's dp unit is the
    // exact equivalent once the context is given SDL's display scale.
    value = pal::rml_css_matrix_translations(std::move(value));
    char quote = 0;
    bool url = false;
    for (std::size_t index = 0; index < value.size(); ++index) {
        const char character = value[index];
        if (quote) {
            if (character == '\\')
                ++index;
            else if (character == quote)
                quote = 0;
            continue;
        }
        if (character == '\"' || character == '\'') {
            quote = character;
            continue;
        }
        if (url) {
            if (character == ')')
                url = false;
            continue;
        }
        if (index + 4 <= value.size() &&
            ascii_iequals(std::string_view(value).substr(index, 4), "url(")) {
            url = true;
            index += 3;
            continue;
        }
        if (index > 0 && index + 1 < value.size() && value[index] == 'p' &&
            value[index + 1] == 'x' &&
            (std::isdigit(static_cast<unsigned char>(value[index - 1])) ||
             value[index - 1] == '.')) {
            value[index] = 'd';
            value[index + 1] = 'p';
        }
    }
    return value;
}

namespace {

/** Resolve filter arguments after RmlUi substitutes inherited custom properties. */
class UiResolvedFilter final : public Rml::Filter {
    Rml::FilterInstancer& original;
    std::string name, arguments;

public:
    Rml::PropertyDictionary resolve_properties(Rml::Element& element) const {
        // This bounded filter surface uses scalar arithmetic and CSS pixels.
        // Other units need their own typed admission rather than a zero viewport.
        std::string value = js::string_lower(arguments);
        for (std::size_t index = 0; index < value.size(); ++index) {
            if (!std::isdigit(static_cast<unsigned char>(value[index])) && value[index] != '.')
                continue;
            if (index && ((css_identifier_character(value[index - 1]) && value[index - 1] != '-') ||
                          value[index - 1] == '#' || value[index - 1] == '.'))
                continue;
            auto end = index;
            const auto number = detail::css_decimal(value, end);
            if (!number || !std::isfinite(static_cast<float>(*number)))
                throw std::runtime_error("Non-finite retained UI filter argument.");
            index = end - 1;
            if (end < value.size() && std::isalpha(static_cast<unsigned char>(value[end]))) {
                const auto begin = end;
                while (end < value.size() && std::isalpha(static_cast<unsigned char>(value[end])))
                    ++end;
                const auto unit = std::string_view(value).substr(begin, end - begin);
                if (unit != "px" && unit != "dp" && unit != "deg" && unit != "rad")
                    throw std::runtime_error("Unsupported retained UI filter unit.");
                // Custom-property pixels have already passed through the common
                // density projection; restore their CSS unit for typed math.
                if (unit == "dp")
                    value.replace(begin, 2, "px");
                index = end - 1;
            }
        }
        value = rml_css_length_math(std::move(value), 0, 0);
        value = rml_css_colors(std::move(value));
        if (name == "drop-shadow") {
            Rml::StringList tokens;
            Rml::StringUtilities::ExpandString(tokens, value, ' ', '(', ')', true);
            const auto length = [](const std::string& token) {
                return !token.empty() &&
                       (std::isdigit(static_cast<unsigned char>(token.front())) ||
                        token.front() == '+' || token.front() == '-' || token.front() == '.');
            };
            if (tokens.size() >= 2 && std::all_of(tokens.begin(), tokens.end(), length))
                value += " currentcolor";
            const auto color = element.GetComputedValues().color();
            const std::string rgba =
                "rgba(" + std::to_string(color.red) + "," + std::to_string(color.green) + "," +
                std::to_string(color.blue) + "," + std::to_string(color.alpha) + ")";
            replace_css_identifier(value, "currentcolor", rgba);
            value = rml_css_filter_arguments("drop-shadow(" + value + ")");
            value = value.substr(12, value.size() - 13);
        }
        value = rml_css_density_units(std::move(value));
        Rml::PropertyDictionary properties;
        const auto& specification = original.GetPropertySpecification();
        // Empty arguments are the pinned defaults, as RmlUi reads them: a transition interpolates
        // a function its other list lacks against them (UiFilterInstancer).
        if (!trim_css_token(value).empty() &&
            !specification.ParsePropertyDeclaration(properties, "filter", value))
            throw std::runtime_error("Unsupported retained UI filter arguments: " + name);
        specification.SetPropertyDefaults(properties);
        return properties;
    }

private:
    Rml::SharedPtr<Rml::Filter> resolve(Rml::Element& element) const {
        auto filter = original.InstanceFilter(name, resolve_properties(element));
        if (!filter)
            throw std::runtime_error("Unsupported retained UI filter arguments: " + name);
        return filter;
    }

public:
    UiResolvedFilter(Rml::FilterInstancer& source, std::string name, std::string arguments)
        : original(source), name(std::move(name)), arguments(std::move(arguments)) {}
    Rml::CompiledFilter CompileFilter(Rml::Element* element) const override {
        return resolve(*element)->CompileFilter(element);
    }
    void ExtendInkOverflow(Rml::Element* element, Rml::Rectanglef& overflow) const override {
        if (name != "blur" && name != "drop-shadow")
            return;
        resolve(*element)->ExtendInkOverflow(element, overflow);
    }
};
} // namespace

bool UiFilterAmountParser::ParseValue(Rml::Property& property, const Rml::String& value,
                                      const Rml::ParameterMap& parameters) const {
    const bool length = parameters.find("px") != parameters.end();
    const bool angle = parameters.find("rad") != parameters.end();
    const std::string text = js::string_lower(std::string(trim_css_token(value)));
    const bool negative = !text.empty() && text.front() == '-';
    std::size_t offset = negative || (!text.empty() && text.front() == '+') ? 1 : 0;
    const auto number = detail::css_decimal(text, offset);
    if (!number || (negative && !angle))
        return false;
    // The units UiResolvedFilter admits; a unitless zero is the zero of any dimension.
    const std::string_view unit = std::string_view(text).substr(offset);
    double scale = 0;
    if (unit.empty())
        scale = (length || angle) && *number != 0 ? 0 : 1;
    else if (unit == "%")
        scale = length || angle ? 0 : .01;
    else if (unit == "px" || unit == "dp")
        scale = length ? 1 : 0;
    else if (unit == "rad" || unit == "deg")
        scale = !angle ? 0 : unit == "rad" ? 1 : std::numbers::pi / 180;
    const auto amount = static_cast<float>((negative ? -*number : *number) * scale);
    if (scale == 0 || !std::isfinite(amount))
        return false;
    property.value = amount;
    property.unit = Rml::Unit::NUMBER;
    return true;
}

UiFilterInstancer::UiFilterInstancer(Rml::FilterInstancer& source) : original(source) {
    const auto& pinned = source.GetPropertySpecification();
    const auto& ids = pinned.GetRegisteredProperties();
    const auto* initial =
        ids.Size() == 1 ? pinned.GetProperty(*ids.begin())->GetDefaultValue() : nullptr;
    const bool amount =
        initial && (initial->unit == Rml::Unit::NUMBER || initial->unit == Rml::Unit::PX ||
                    initial->unit == Rml::Unit::RAD);
    auto& definition = RegisterProperty("filter", amount ? initial->ToString() : "");
    if (amount) {
        unit = initial->unit == Rml::Unit::PX ? "px" : initial->unit == Rml::Unit::RAD ? "rad" : "";
        definition.AddParser("bbl-filter-amount", unit);
    }
    arguments = definition.AddParser("string").GetId();
}

bool UiFilterInstancer::ResolveAnimationFilter(Rml::Element& element,
                                               const Rml::FilterDeclaration& source,
                                               Rml::FilterDeclaration& resolved) const {
    // The pinned shadow instancer exposes the color, offsets and blur separately. Interpolating
    // the deferred shorthand itself would swap the entire shadow at the halfway point.
    if (source.type != "drop-shadow")
        return false;
    const auto* value = source.properties.GetProperty(arguments);
    if (!value)
        throw std::runtime_error("Missing retained UI filter arguments.");
    const UiResolvedFilter filter(original, source.type, value->Get<Rml::String>());
    resolved = {source.type, &original, filter.resolve_properties(element)};
    return true;
}

// Retained SVG children have no Rml element of their own. Resolve the same
// pinned filter declarations, leaving lengths in SVG user units for rasterization.
UiSvgShadows resolve_svg_shadows(Rml::Element& element, const std::string& value) {
    Rml::PropertyDictionary properties;
    if (!Rml::StyleSheetSpecification::ParsePropertyDeclaration(properties, "filter", value))
        throw std::runtime_error("Invalid SVG filter declaration.");
    const auto* declaration = properties.GetProperty(Rml::PropertyId::Filter);
    const auto filters = declaration ? declaration->Get<Rml::FiltersPtr>() : nullptr;
    if (!filters || filters->list.empty())
        throw std::runtime_error("Expected a list of retained SVG drop shadows.");
    UiSvgShadows shadows;
    for (const auto& source : filters->list) {
        Rml::FilterDeclaration filter{};
        if (source.type != "drop-shadow" || !source.instancer ||
            !source.instancer->ResolveAnimationFilter(element, source, filter))
            throw std::runtime_error("Unsupported retained SVG filter: " + source.type);
        const auto property = [&](const char* key) -> const Rml::Property& {
            const auto* def = filter.instancer->GetPropertySpecification().GetProperty(key);
            const auto* prop = def ? filter.properties.GetProperty(def->GetId()) : nullptr;
            if (!prop)
                throw std::runtime_error("Incomplete SVG drop shadow.");
            return *prop;
        };
        const auto color = property("color").Get<Rml::Colourb>().ToPremultiplied();
        const auto sigma = property("sigma").Get<float>();
        if (sigma < 0.f)
            throw std::runtime_error("SVG drop-shadow blur cannot be negative.");
        shadows.push_back({property("offset-x").Get<float>(),
                           property("offset-y").Get<float>(),
                           sigma,
                           {color.blue, color.green, color.red, color.alpha}});
    }
    return shadows;
}

Rml::SharedPtr<Rml::Filter>
UiFilterInstancer::InstanceFilter(const Rml::String& name,
                                  const Rml::PropertyDictionary& properties) {
    const auto* value = properties.GetProperty(arguments);
    if (!value)
        throw std::runtime_error("Missing retained UI filter arguments.");
    if (value->unit != Rml::Unit::NUMBER)
        return Rml::MakeShared<UiResolvedFilter>(original, name, value->Get<Rml::String>());
    // Only an overshooting easing interpolates a negative amount, which browsers clamp to
    // the function's range; an authored one stays text and refuses.
    float amount = value->Get<float>();
    if (unit != "rad")
        amount = std::max(amount, 0.0f);
    return Rml::MakeShared<UiResolvedFilter>(original, name, js::number_to_string(amount) + unit);
}

std::string filter_private_ui_declarations(std::string_view style, bool retain_private) {
    std::string result;
    for_each_css_declaration(style, [&](std::string_view declaration) {
        if (!declaration.empty() && is_private_ui_declaration(declaration) == retain_private) {
            if (!result.empty())
                result += ';';
            result += declaration;
        }
    });
    return result;
}

std::string ui_style_rule_selector(const UiStyleRule& rule, bool origin_only) {
    std::string selector;
    switch (rule.selector) {
    case UiStyleSelectorKind::Sequence:
        selector = rule.primary;
        break;
    case UiStyleSelectorKind::Class:
        selector = "." + rule.primary;
        break;
    case UiStyleSelectorKind::Id:
        selector = "#" + rule.primary;
        break;
    case UiStyleSelectorKind::CompoundClass:
        selector = "." + rule.primary + "." + rule.secondary;
        break;
    case UiStyleSelectorKind::ClassDescendantTag:
        selector = "." + rule.primary + " " + rule.tag;
        break;
    case UiStyleSelectorKind::TagClass:
        selector = rule.tag + "." + rule.primary;
        break;
    case UiStyleSelectorKind::TagChildClass:
        selector =
            rule.tag + " > ." + rule.primary + (rule.secondary.empty() ? "" : "." + rule.secondary);
        break;
    case UiStyleSelectorKind::IdDescendantClass:
        selector = "#" + rule.primary + " ." + rule.secondary;
        break;
    }
    if (rule.container_max_width >= 0.0) {
        const bool part = rule.generated != UiGeneratedPart::None ||
                          rule.range != UiRangePart::None ||
                          rule.scrollbar != UiScrollbarPart::None;
        selector +=
            std::string(part ? ":bbl-container-self-max-width(" : ":bbl-container-max-width(") +
            std::to_string(rule.container_max_width) + ")";
    }
    const std::string states = std::string(rule.hover ? ":hover" : "") +
                               (rule.focus_visible ? ":focus-visible" : "") +
                               (rule.active ? ":active" : "");
    if (origin_only)
        return selector + states;
    if (rule.range != UiRangePart::None)
        return selector + ":where(input[type=range]) > " +
               (rule.range == UiRangePart::Thumb ? "sliderbar" : "slidertrack") + states;
    if (rule.generated != UiGeneratedPart::None)
        return selector + states +
               (rule.generated == UiGeneratedPart::Before  ? "::before"
                : rule.generated == UiGeneratedPart::After ? "::after"
                                                           : "::placeholder");
    if (rule.scrollbar == UiScrollbarPart::None)
        return selector + states;

    // Standard non-auto width/color overrides the vendor pseudo-elements.
    // The child combinator confines every part to the selected scroll owner.
    selector += ":not(:bbl-standard-scrollbar) > ";
    if (rule.scrollbar == UiScrollbarPart::Corner)
        return selector + "scrollbarcorner" + states;
    std::string result;
    for (const auto* axis : {"scrollbarvertical", "scrollbarhorizontal"}) {
        const auto append = [&](std::string_view part) {
            if (!result.empty())
                result += ',';
            result += selector + axis + std::string(part) + states;
        };
        switch (rule.scrollbar) {
        case UiScrollbarPart::Scrollbar:
            append("");
            break;
        case UiScrollbarPart::Thumb:
            append(" > sliderbar");
            break;
        case UiScrollbarPart::Track:
            append(" > slidertrack");
            break;
        case UiScrollbarPart::Button:
            append(" > sliderarrowdec");
            append(" > sliderarrowinc");
            break;
        case UiScrollbarPart::None:
        case UiScrollbarPart::Corner:
            break;
        }
    }
    return result;
}

std::uint32_t ui_style_rule_specificity(const UiStyleRule& rule) {
    std::uint32_t ids = 0;
    std::uint32_t classes =
        (rule.hover ? 1u : 0u) + (rule.focus_visible ? 1u : 0u) + (rule.active ? 1u : 0u);
    std::uint32_t tags = 0;
    switch (rule.selector) {
    case UiStyleSelectorKind::Sequence:
        return ui_selector_sequence_specificity(rule.sequence) + classes * 0x100u +
               (rule.generated != UiGeneratedPart::None ? 1u : 0u);
    case UiStyleSelectorKind::Class:
        ++classes;
        break;
    case UiStyleSelectorKind::Id:
        ++ids;
        break;
    case UiStyleSelectorKind::CompoundClass:
        classes += 2;
        break;
    case UiStyleSelectorKind::ClassDescendantTag:
    case UiStyleSelectorKind::TagClass:
        ++classes;
        ++tags;
        break;
    case UiStyleSelectorKind::TagChildClass:
        classes += rule.secondary.empty() ? 1u : 2u;
        ++tags;
        break;
    case UiStyleSelectorKind::IdDescendantClass:
        ++ids;
        ++classes;
        break;
    }
    return (ids << 16u) | (classes << 8u) | tags;
}

ProjectedUiStyleSource project_ui_style_source(std::string_view style) {
    ProjectedUiStyleSource result;
    for_each_css_declaration(style, [&](std::string_view declaration) {
        if (declaration.empty())
            return;
        if (is_private_ui_declaration(declaration)) {
            if (!result.private_declarations.empty())
                result.private_declarations += ';';
            result.private_declarations += declaration;
        } else {
            if (!result.public_declarations.empty())
                result.public_declarations += ';';
            result.public_declarations += declaration;
            if (!result.declares_pointer_events) {
                const std::size_t colon = declaration.find(':');
                if (colon != std::string_view::npos &&
                    css_property_name_equals(trim_css_token(declaration.substr(0, colon)),
                                             "pointer-events") &&
                    !trim_css_token(declaration.substr(colon + 1)).empty()) {
                    result.declares_pointer_events = true;
                }
            }
        }
    });
    return result;
}

std::vector<GradientTextColor> gradient_text_colors(std::string_view palette) {
    std::vector<GradientTextColor> result;
    for (const std::string& source : js::string_split(std::string(palette), "|")) {
        if (source.size() != 7 || source.front() != '#')
            continue;
        const Rml::ColourbPremultiplied color = canvas_color(source);
        if (color.alpha == 255) {
            result.push_back({static_cast<double>(color.red), static_cast<double>(color.green),
                              static_cast<double>(color.blue)});
        }
    }
    return result;
}

/** env() and CSS math of a projected value: the safe area and the viewport's lengths. */
std::string UiRmlRuntime::project_css_math(std::string value, std::string_view property) const {
    if (value.find("env(") != std::string::npos) {
        if (!safe_area_insets)
            safe_area_insets = read_safe_area();
        value = rml_css_environment(std::move(value), *safe_area_insets);
    }
    return rml_css_length_math(std::move(value), viewport_width / density_ratio,
                               viewport_height / density_ratio, root_font_size, property);
}

std::string UiRmlRuntime::project_css(std::string value, std::string_view property) const {
    if (property.empty()) {
        // resize and the SVG presentation properties but opacity, which serialize into the SVG
        // plugin's markup, are not RmlUi's.
        static_cast<void>(take_css_declarations(value, [](std::string_view name) {
            return css_property_name_equals(name, "resize") ||
                   std::any_of(ui_svg_presentation_properties.begin(),
                               ui_svg_presentation_properties.end(), [name](std::string_view svg) {
                                   return svg != "opacity" && css_property_name_equals(name, svg);
                               });
        }));
        return project_css_outside_filters(
            rml_css_time_longhand_resets(rml_css_transitions(
                with_specified_custom_properties(rml_css_background_positions(value)))),
            [this](std::string part) { return project_css_fragment(std::move(part), {}); });
    }
    if (property == "filter" || property.starts_with(specified_custom_prefix) ||
        (property == "bbl-background-image" && !pal::ui_background_gradient(value)))
        return value;
    if (property == "transition")
        value = rml_css_transition_value(value);
    if (property == "bbl-background-position")
        value = ui_background_offsets(value);
    return project_css_fragment(std::move(value), property);
}

/**
 * CSS Transforms Level 2 allows `<percentage>` arguments inside `scale*()`
 * functions and in the standalone `scale` property (e.g. `scaleX(70%)` ==
 * `scaleX(0.7)`). RmlUi's transform parser accepts unitless numbers only, so
 * normalize percentage scale factors to unitless numbers.
 */
std::string rml_css_scale_percentages(std::string value, std::string_view property) {
    if (value.find('%') == std::string::npos)
        return value;
    const auto convert_numbers = [](std::string_view segment) {
        std::string out;
        out.reserve(segment.size());
        std::size_t i = 0;
        while (i < segment.size()) {
            const char ch = segment[i];
            const bool starts_num =
                std::isdigit(static_cast<unsigned char>(ch)) ||
                ((ch == '+' || ch == '-' || ch == '.') && i + 1 < segment.size() &&
                 (std::isdigit(static_cast<unsigned char>(segment[i + 1])) ||
                  segment[i + 1] == '.'));
            if (starts_num &&
                (i == 0 || (!std::isalnum(static_cast<unsigned char>(segment[i - 1])) &&
                            segment[i - 1] != '_' && segment[i - 1] != '-'))) {
                char* end = nullptr;
                const std::string tail(segment.substr(i));
                const double parsed = std::strtod(tail.c_str(), &end);
                const std::size_t consumed = static_cast<std::size_t>(end - tail.c_str());
                if (consumed > 0 && i + consumed < segment.size() && segment[i + consumed] == '%') {
                    out += detail::css_serialized_number(parsed / 100.0);
                    i += consumed + 1;
                    continue;
                }
            }
            out.push_back(ch);
            ++i;
        }
        return out;
    };
    if (css_property_name_equals(property, "scale"))
        return convert_numbers(value);
    std::string out;
    out.reserve(value.size());
    std::size_t cursor = 0;
    while (cursor < value.size()) {
        std::size_t match_pos = std::string::npos;
        std::size_t open_paren = std::string::npos;
        for (std::size_t pos = cursor; pos < value.size(); ++pos) {
            if (value[pos] != '(')
                continue;
            std::size_t name_start = pos;
            while (name_start > cursor &&
                   (std::isalnum(static_cast<unsigned char>(value[name_start - 1])) ||
                    value[name_start - 1] == '-' || value[name_start - 1] == '_')) {
                --name_start;
            }
            const std::string_view fn(value.data() + name_start, pos - name_start);
            if (ascii_iequals(fn, "scale") || ascii_iequals(fn, "scalex") ||
                ascii_iequals(fn, "scaley") || ascii_iequals(fn, "scalez") ||
                ascii_iequals(fn, "scale3d")) {
                match_pos = name_start;
                open_paren = pos;
                break;
            }
        }
        if (match_pos == std::string::npos) {
            out.append(value, cursor, std::string::npos);
            break;
        }
        int depth = 1;
        std::size_t close_paren = open_paren + 1;
        while (close_paren < value.size() && depth > 0) {
            if (value[close_paren] == '(')
                ++depth;
            else if (value[close_paren] == ')')
                --depth;
            if (depth > 0)
                ++close_paren;
        }
        if (depth != 0) {
            out.append(value, cursor, std::string::npos);
            break;
        }
        out.append(value, cursor, open_paren + 1 - cursor);
        out += convert_numbers(
            std::string_view(value.data() + open_paren + 1, close_paren - (open_paren + 1)));
        out.push_back(')');
        cursor = close_paren + 1;
    }
    return out;
}

std::string UiRmlRuntime::project_css_fragment(std::string value, std::string_view property) const {
    replace_all(value, "--bbl-text-gradient", "bbl-text-gradient");
    replace_all(value, "system-ui", css_font_family);
    replace_all(value, "sans-serif", css_sans_family);
    replace_all(value, "ui-monospace", css_monospace_family);
    replace_all(value, "monospace", css_monospace_family);
    value = rml_css_font_families(std::move(value), property);
    value = rml_css_filter_arguments(std::move(value));
    value = project_css_math(std::move(value), property);
    value = rml_css_scale_percentages(std::move(value), property);
    value = rml_css_density_units(std::move(value));
    return rml_css_colors(std::move(value));
}

/** Completes the math, font lists, and colours the projection left over var() once substituted. */
std::string UiRmlRuntime::project_substituted_css(std::string value,
                                                  std::string_view property) const {
    // Filter arguments resolve their own arithmetic (UiResolvedFilter).
    if (property == "filter" || property == "backdrop-filter")
        return value;
    if (property == "font-family") {
        replace_all(value, "system-ui", css_font_family);
        replace_all(value, "sans-serif", css_sans_family);
        replace_all(value, "ui-monospace", css_monospace_family);
        replace_all(value, "monospace", css_monospace_family);
        return value;
    }
    value = project_css_math(std::move(value), property);
    value = rml_css_scale_percentages(std::move(value), property);
    return rml_css_resolve_variable_colors(rml_css_density_units(std::move(value)));
}

void UiRmlRuntime::require_parsed_motion(std::string_view style) const {
    for_each_css_declaration(style, [&](std::string_view declaration) {
        const std::size_t colon = declaration.find(':');
        if (colon == std::string_view::npos)
            return;
        const std::string name =
            js::string_lower(std::string(trim_css_token(declaration.substr(0, colon))));
        if (name != "transition" && name != "animation")
            return;
        const std::string value(
            trim_css_token(split_css_important(declaration.substr(colon + 1)).first));
        Rml::PropertyDictionary properties;
        if (!Rml::StyleSheetSpecification::ParsePropertyDeclaration(properties, name,
                                                                    project_css(value, name)))
            throw std::runtime_error("Unsupported retained UI " + name + " value: " + value);
    });
}

void UiRmlRuntime::set_projected_property(std::uint32_t element_index, Rml::Element& element,
                                          const std::string& name,
                                          const std::string& stored) const {
    // A declaration set with the important priority keeps its mark in the record.
    const auto [declared, important] = split_css_important(stored);
    const std::string value = important ? std::string(declared) : stored;
    // The shorthand resets its time longhands; 'auto' keeps the shorthand's own times.
    for (const std::string_view longhand : ui_time_longhands(name)) {
        if (value.empty())
            element.RemoveProperty(std::string(longhand));
        else
            element.SetProperty(std::string(longhand), "auto");
    }
    if (is_authored_custom_property(name))
        element.SetInlineProperty(specified_custom_property(name),
                                  value.empty() ? std::string{} : specified_custom_value(value));
    // Author writes: a property the element's transition list covers animates (RmlUi patch 0043).
    if (value.empty()) {
        element.SetInlineProperty(name, {});
        if (name == "display")
            element.RemoveProperty("--bbl-authored-display");
        if (name == "transform-origin")
            element.RemoveProperty("--bbl-transform-origin");
        return;
    }
    if (name == "bbl-text-gradient" || name == "--bbl-text-gradient")
        inline_has_text_gradient = true;
    if (name == "display")
        element.SetProperty("--bbl-authored-display", "1");
    if (name == "transform-origin") {
        const bool percentage_math =
            value.find('%') != std::string::npos &&
            (value.find("calc(") != std::string::npos || value.find("min(") != std::string::npos ||
             value.find("max(") != std::string::npos || value.find("clamp(") != std::string::npos);
        if (percentage_math) {
            const std::string projected_origin = project_css(value, "--bbl-transform-origin");
            track_indexed_flag(custom_transform_origin_indices, in_custom_transform_origin,
                               element_index);
            if (important)
                set_important_inline_property(element, "--bbl-transform-origin", projected_origin);
            else
                element.SetInlineProperty("--bbl-transform-origin", projected_origin);
            return;
        }
        element.RemoveProperty("--bbl-transform-origin");
    }
    const bool checked = name == "float" || name == "clear" || name == "object-fit" ||
                         name == "filter" || name == "mix-blend-mode" || name == "overflow-wrap" ||
                         name == "word-break" || name == "flex" || name.starts_with("flex-") ||
                         name == "align-self" || name == "align-content" || name == "row-gap" ||
                         name == "column-gap" || name == "columns" || name == "break-inside" ||
                         name == "column-rule" || name.starts_with("padding-") ||
                         name == "margin-left" || name == "margin-right" || name == "box-shadow" ||
                         name == "accent-color" || name == "color-scheme" ||
                         name == "text-decoration" || name == "order";
    // Motion values keep their case (keyframes names) and refuse rather than drop, as a
    // background colour (custom property names keep their case) does.
    const bool motion = is_ui_motion_property(name);
    const std::string projected = project_css(
        checked && name != "box-shadow" && name != "filter" ? js::string_lower(value) : value,
        name);
    const bool accepted = important ? set_important_inline_property(element, name, projected)
                                    : element.SetInlineProperty(name, projected);
    if ((checked || motion || name == "background-color") && !accepted)
        throw std::runtime_error("Unsupported retained UI " + name + " value: " + value);
}

bool UiRmlRuntime::sync_root_font_math() {
    bool changed = false;
    for (unsigned attempt = 0; attempt < 4; ++attempt) {
        // rem is the root's font size without its zoom.
        const double font_size = document->GetComputedValues().font_size() /
                                 Rml::ElementUtilities::GetDensityIndependentPixelRatio(document);
        if (font_size == root_font_size)
            return changed;
        if (!std::isfinite(font_size) || font_size <= 0)
            throw std::runtime_error("The UI root font size must be finite and positive.");
        root_font_size = font_size;
        if (render_interface.cpu.enabled)
            ++render_interface.cpu.phases.root_font_passes;
        sync_style_sheet(true);
        // The length math of the private styles reads the root's size as the sheet's does.
        private_style_rules_dirty = true;
        sync_tree();
        for (std::size_t index = 0; index < projected_elements.size(); ++index) {
            auto* element = projected_elements[index].element;
            if (!element)
                continue;
            const auto& record = engine.ui_elements[index];
            for (const auto& name : record.style_property_order)
                set_projected_property(static_cast<std::uint32_t>(index), *element, name,
                                       record.style_properties.at(name));
        }
        update_context(metric_target.value == invalid_handle);
        changed = true;
    }
    throw std::runtime_error("Root font size and CSS length math did not converge.");
}

bool UiRmlRuntime::style_media_matches(UiOrientation orientation, const UiViewportBounds& viewport,
                                       const UiMediaCondition& media) const {
    const double density = std::max(1.0f, density_ratio);
    const double width = static_cast<double>(viewport_width) / density;
    const double height = static_cast<double>(viewport_height) / density;
    return (orientation == UiOrientation::Any ||
            (viewport_width <= viewport_height) == (orientation == UiOrientation::Portrait)) &&
           viewport.matches(width, height) && media.matches(media_device);
}

bool UiRmlRuntime::style_rule_media_matches(const UiStyleRule& rule) const {
    return style_media_matches(rule.orientation, rule.viewport, rule.media);
}

/** Whether a media theme of the sheet names the reduced-motion preference. */
bool UiRmlRuntime::observes_motion_preference() const {
    return std::any_of(media_themes.begin(), media_themes.end(), [](const auto& theme) {
        return theme.condition.reduced_motion.has_value();
    });
}

/** Whether a media theme of the sheet names the hover or pointer feature. */
bool UiRmlRuntime::observes_input_capabilities() const {
    return std::any_of(media_themes.begin(), media_themes.end(),
                       [](const auto& theme) { return theme.condition.names_input(); });
}

/**
 * Reads the device state the sheet's media themes name (or takes the one
 * the host supplied) and activates the themes that hold; true when one may
 * have changed.
 */
bool UiRmlRuntime::sync_media_themes() {
    bool changed = std::exchange(media_themes_changed, false);
    UiMediaDevice next = media_device;
    if (observes_motion_preference())
        next.reduced_motion =
            supplied_reduced_motion ? *supplied_reduced_motion : system_reduced_motion();
    if (observes_input_capabilities())
        next.input = supplied_input ? *supplied_input : platform_input_capabilities();
    changed = changed || next != media_device;
    media_device = next;
    if (!changed)
        return false;
    for (const MediaTheme& theme : media_themes)
        context->ActivateTheme(theme.name, theme.condition.matches(media_device));
    return true;
}

namespace {
void read_keyframe_element_vars(const UiElementRecord& record, const std::vector<std::string>& vars,
                                std::unordered_map<std::string, std::string>& values) {
    values.clear();
    if (const auto it = record.attributes.find("style"); it != record.attributes.end()) {
        for_each_css_declaration(it->second, [&](std::string_view decl) {
            const std::size_t colon = decl.find(':');
            if (colon == std::string_view::npos)
                return;
            const std::string prop(trim_css_token(decl.substr(0, colon)));
            if (std::find(vars.begin(), vars.end(), prop) != vars.end())
                values[prop] = std::string(trim_css_token(decl.substr(colon + 1)));
        });
    }
    for (const std::string& var_name : vars) {
        if (const auto it = record.style_properties.find(var_name);
            it != record.style_properties.end()) {
            values[var_name] = std::string(trim_css_token(it->second));
        }
    }
}

std::string keyframe_variant_key(const std::vector<std::string>& vars,
                                 const std::unordered_map<std::string, std::string>& values) {
    std::string key;
    for (const std::string& var_name : vars) {
        key += var_name;
        key.push_back('=');
        if (const auto it = values.find(var_name); it != values.end())
            key += it->second;
        key.push_back(';');
    }
    return key;
}
} // namespace

// Record revisions cover the node and its ancestors. Sibling, structural and
// interaction selectors can change without a write to any of those records.
static bool svg_external_rule(const UiStyleRule& rule) {
    const auto external = [](const auto& self, const std::vector<UiSelectorStep>& steps) -> bool {
        for (const auto& step : steps) {
            if (step.relation == UiSelectorRelation::Next ||
                step.relation == UiSelectorRelation::Following)
                return true;
            for (const auto& test : step.tests) {
                using Kind = UiSelectorTestKind;
                switch (test.kind) {
                case Kind::Tag:
                case Kind::Id:
                case Kind::Class:
                case Kind::Attribute:
                case Kind::Equals:
                case Kind::Root:
                case Kind::Lang:
                    break;
                case Kind::Not:
                case Kind::Is:
                case Kind::Where:
                    for (const auto& alternative : test.alternatives)
                        if (self(self, alternative))
                            return true;
                    break;
                default:
                    return true;
                }
            }
        }
        return false;
    };
    return rule.hover || rule.active || rule.focus_visible || rule.container_max_width >= 0 ||
           external(external, rule.sequence);
}

void UiRmlRuntime::sync_style_sheet(bool viewport_changed) {
    const bool style_rev_matches = projected_style_revision == engine.ui_style_revision;
    if (!viewport_changed && !parameterized_keyframes_dirty && style_rev_matches &&
        document->GetStyleSheetContainer())
        return;
    // The sheet's own time is this call without the document's relink.
    auto& cpu = render_interface.cpu;
    const UiCpuProfile::Timer sheet_timer(cpu, cpu.phases.sheet);
    // `appends`: the container repeats the sheets of the document's and appends to them, which
    // RmlUi extends in place rather than compiling the whole sheet again.
    const auto relink = [&](Rml::SharedPtr<Rml::StyleSheetContainer> container, bool appends) {
        const double started = cpu.now();
        document->SetStyleSheetContainer(std::move(container));
        if (cpu.enabled) {
            const double elapsed = cpu.now() - started;
            cpu.phases.relink += elapsed;
            cpu.phases.sheet -= elapsed;
            ++cpu.phases.relinks;
            if (appends)
                ++cpu.phases.relink_appends;
        }
    };
    const auto project_sheet = [&](std::string raw) {
        const UiCpuProfile::Timer timer(cpu, cpu.phases.sheet_project);
        return project_css(std::move(raw));
    };
    // RmlUi's parse of a sheet's projected text.
    const auto instance_sheet = [&](const std::string& projected, bool keyframes) {
        const UiCpuProfile::Timer timer(cpu, cpu.phases.sheet_instance);
        auto sheet = Rml::Factory::InstanceStyleSheetString(projected);
        if (!sheet)
            throw std::runtime_error(
                keyframes ? "RmlUi could not create the retained UI keyframe stylesheet."
                          : "RmlUi could not create the retained UI stylesheet.");
        return sheet;
    };
    // A container of its own of `sheets`, in order. RmlUi compiles the container a document
    // holds, and extends only one the document alone holds. The document therefore takes a
    // container of its own of `cached_document_sheets` at each relink: a container it held
    // before would come back compiled, which RmlUi takes for an unchanged sheet, and the
    // elements would keep the definitions of the container held in between.
    using Sheets = std::vector<Rml::SharedPtr<Rml::StyleSheetContainer>>;
    const auto combine_sheets = [](const Sheets& sheets) {
        const Rml::StyleSheetContainer no_sheets;
        auto container = sheets.front()->CombineStyleSheetContainer(no_sheets);
        for (std::size_t index = 1; index < sheets.size(); ++index)
            container->MergeStyleSheetContainer(*sheets[index]);
        return container;
    };
    // Variants following the cached ones: a sheet of their own, for the tail of the document's.
    const auto add_kf_variants = [&](std::string raw) {
        cached_param_kf_raw += raw;
        const std::string projected = project_sheet(std::move(raw));
        cached_param_kf_css += projected;
        cached_param_kf_added.push_back(instance_sheet(projected, true));
        return cached_param_kf_added.back();
    };

    const auto substitute_kf_vars =
        [](const std::string& body, const std::unordered_map<std::string, std::string>& values) {
            std::string out;
            out.reserve(body.size());
            std::size_t pos = 0;
            while (pos < body.size()) {
                const std::size_t at = body.find("var(--", pos);
                if (at == std::string::npos) {
                    out.append(body, pos, std::string::npos);
                    break;
                }
                out.append(body, pos, at - pos);
                int depth = 1;
                std::size_t scan = at + 4;
                std::size_t comma = std::string::npos;
                while (scan < body.size() && depth > 0) {
                    if (body[scan] == '(')
                        ++depth;
                    else if (body[scan] == ')')
                        --depth;
                    else if (body[scan] == ',' && depth == 1 && comma == std::string::npos)
                        comma = scan;
                    if (depth > 0)
                        ++scan;
                }
                if (depth != 0) {
                    out.append(body, at, std::string::npos);
                    break;
                }
                const std::string var_name(trim_css_token(
                    std::string_view(body.data() + at + 4,
                                     (comma == std::string::npos ? scan : comma) - (at + 4))));
                const std::string fallback =
                    comma == std::string::npos
                        ? std::string{}
                        : std::string(trim_css_token(
                              std::string_view(body.data() + comma + 1, scan - (comma + 1))));
                if (const auto found = values.find(var_name);
                    found != values.end() && !found->second.empty()) {
                    out += found->second;
                } else if (!fallback.empty()) {
                    out += fallback;
                } else {
                    out += "0";
                }
                pos = scan + 1;
            }
            return out;
        };

    const auto append_kf_variant =
        [&](std::string& out_css, const ParameterizedKeyframeSpec& spec, std::size_t variant_id,
            const std::unordered_map<std::string, std::string>& elem_values) {
            const std::string specialized_name = spec.name + "__bbl_" + std::to_string(variant_id);
            const std::string substituted_body = substitute_kf_vars(spec.body, elem_values);
            out_css += "@keyframes " + specialized_name + "{" + substituted_body + "}\n";
            std::string rewritten_anim = spec.matching_anim;
            replace_all(rewritten_anim, spec.name, specialized_name);
            out_css += "[data-bbl-kf-" + spec.name + "=\"" + std::to_string(variant_id) +
                       "\"]{animation:" + rewritten_anim + ";}\n";
        };
    const auto sync_live_kf_attrs = [&](std::size_t elem_index, const std::string& attr_name,
                                        std::size_t variant_id) {
        if (elem_index < projected_elements.size() && projected_elements[elem_index].element) {
            auto& raw = *projected_elements[elem_index].element;
            const std::string val = std::to_string(variant_id);
            if (raw.GetAttribute<Rml::String>(attr_name, "") != val)
                raw.SetAttribute(attr_name, val);
        }
    };

    // Fast path: only a new parameterized @keyframes custom-property tuple appeared while the
    // author/UA sheets and viewport metrics are unchanged. Retain existing variants (capped at
    // 512) and append only the small @keyframes delta to the document's sheets. An animation
    // declared after the place of the variants would lose to a delta at the tail, where it wins
    // over the variants: the full path then replaces them in their place.
    std::size_t existing_kf_variants = 0;
    for (const auto& spec : parameterized_keyframes)
        existing_kf_variants += spec.variants.size();
    if (!viewport_changed && style_rev_matches && parameterized_keyframes_dirty &&
        param_kf_tail_plain && !cached_document_sheets.empty() &&
        document->GetStyleSheetContainer() && existing_kf_variants < 512) {
        parameterized_keyframes_dirty = false;
        std::string delta_css;
        std::unordered_map<std::string, std::string> elem_values;
        for (ParameterizedKeyframeSpec& spec : parameterized_keyframes) {
            const std::string attr_name = "data-bbl-kf-" + spec.name;
            for (std::size_t elem_index = 0; elem_index < engine.ui_elements.size(); ++elem_index) {
                const UiElementRecord& elem = engine.ui_elements[elem_index];
                if (elem.retired)
                    continue;
                read_keyframe_element_vars(elem, spec.vars, elem_values);
                if (elem_values.empty())
                    continue;
                std::string key = keyframe_variant_key(spec.vars, elem_values);
                std::size_t variant_id = 0;
                if (const auto found = spec.variants.find(key); found != spec.variants.end()) {
                    variant_id = found->second;
                } else {
                    variant_id = spec.variants.size();
                    spec.variants.emplace(std::move(key), variant_id);
                    append_kf_variant(delta_css, spec, variant_id, elem_values);
                }
                sync_live_kf_attrs(elem_index, attr_name, variant_id);
            }
        }
        if (delta_css.empty())
            return;
        // The document alone holds a container of the sheets before this one, and the new
        // container repeats them: RmlUi extends it in place.
        cached_document_sheets.push_back(add_kf_variants(std::move(delta_css)));
        relink(combine_sheets(cached_document_sheets), true);
        return;
    }

    // Viewport, density and root-font changes all project the sheet again; RmlUi parses
    // again only the projections they changed. Inline CSS length math must be evaluated
    // against the same metrics as that sheet.
    if (viewport_changed) {
        projected_style_attributes.clear();
        for (auto& chunk : cached_style_chunks)
            chunk.second.stale = true;
        cached_style_elements.clear();
        cached_ua_raw.clear();
        param_kf_stale = true;
    }
    parameterized_keyframes_dirty = false;
    // Browser user-agent defaults belong below author rules, in the
    // user-agent origin revert rolls back to. Keeping them in this cascade
    // rather than on each element also lets :hover and media rules
    // participate in the ordinary RmlUi cascade.
    std::string user_agent_raw(ui_user_agent_css);
    user_agent_raw +=
        "html{width:100%;height:100%;font-family:initial;font-size:initial;line-height:initial;}"
        "head{display:none;}body{display:block;height:100%;}\n";
    // Only the synthetic overlay passes through to a background scene. A Window
    // has real canvas elements, so ordinary boxes participate in CSS hit testing.
    const bool overlay = ui_scene_overlay(engine);
    if (overlay)
        user_agent_raw += ui_overlay_pointer_css;
    if (!cached_ua_sheet || cached_ua_raw != user_agent_raw) {
        std::string projected = project_sheet(user_agent_raw);
        if (!cached_ua_sheet || projected != cached_ua_projected) {
            cached_ua_projected = std::move(projected);
            cached_ua_sheet = instance_sheet(cached_ua_projected, false);
            cached_ua_sheet->SetUserAgentOrigin();
        }
        cached_ua_raw = user_agent_raw;
    }
    std::vector<std::string> style_raw_chunks;
    std::string keyframes_raw;
    std::string* current_chunk_source = nullptr;
    bool next_sheet_has_absolute_inline = false;
    bool next_sheet_has_scrollbar_style = false;
    std::vector<Rml::String> selectors;
    std::vector<MediaTheme> themes;
    std::vector<CachedPrivateStyleRule> private_rules_cache;
    std::vector<const UiStyleRule*> private_rule_sources;
    std::vector<CachedGeneratedRule> generated_rules_cache;
    std::vector<const UiStyleRule*> generated_rule_sources;
    std::vector<ActiveStyleRuleRef> element_rules_cache;
    std::vector<const UiStyleRule*> element_rule_sources;
    std::vector<std::pair<bool, bool>> element_rule_decoration_flags;
    bool any_private_state_rule = false;
    bool any_generated_state_rule = false;
    struct InteractionKinds {
        bool hover = false;
        bool focus = false;
        bool focus_within = false;
        bool nested_complex_hover = false;
        bool nested_complex_focus = false;
    };
    const auto scan_interaction_kinds = [](const auto& self,
                                           const std::vector<UiSelectorTest>& tests,
                                           InteractionKinds& out, bool descend_has,
                                           bool mark_complex_nested = false) -> void {
        for (const UiSelectorTest& t : tests) {
            switch (t.kind) {
            case UiSelectorTestKind::Hover:
            case UiSelectorTestKind::Active:
            case UiSelectorTestKind::Disabled:
            case UiSelectorTestKind::Checked:
                out.hover = true;
                break;
            case UiSelectorTestKind::Focus:
            case UiSelectorTestKind::FocusVisible:
                out.focus = true;
                break;
            case UiSelectorTestKind::FocusWithin:
                out.focus = true;
                out.focus_within = true;
                break;
            case UiSelectorTestKind::Has:
                if (!descend_has)
                    break;
                [[fallthrough]];
            case UiSelectorTestKind::Not:
            case UiSelectorTestKind::Is:
            case UiSelectorTestKind::Where:
                for (const auto& alt : t.alternatives) {
                    const bool complex_alt =
                        mark_complex_nested && t.kind != UiSelectorTestKind::Has && alt.size() > 1;
                    InteractionKinds nested{};
                    for (const UiSelectorStep& st : alt)
                        self(self, st.tests, complex_alt ? nested : out, descend_has,
                             mark_complex_nested);
                    if (complex_alt) {
                        out.hover = out.hover || nested.hover;
                        out.focus = out.focus || nested.focus;
                        out.focus_within = out.focus_within || nested.focus_within;
                        if (nested.hover)
                            out.nested_complex_hover = true;
                        if (nested.focus)
                            out.nested_complex_focus = true;
                    }
                }
                break;
            default:
                break;
            }
        }
    };
    const auto rule_uses_interaction_state = [&](const UiStyleRule& rule) {
        if (rule.hover || rule.active || rule.focus_visible)
            return true;
        InteractionKinds kinds{};
        for (const UiSelectorStep& step : rule.sequence)
            scan_interaction_kinds(scan_interaction_kinds, step.tests, kinds, true);
        return kinds.hover || kinds.focus;
    };
    std::unordered_set<std::string> selector_attrs;
    const auto collect_selector_attrs =
        [](const auto& self, const std::vector<UiSelectorStep>& steps,
           std::unordered_set<std::string>& out) -> void {
        for (const UiSelectorStep& step : steps) {
            for (const UiSelectorTest& test : step.tests) {
                if (test.kind == UiSelectorTestKind::Lang)
                    out.insert("lang");
                else if ((test.kind == UiSelectorTestKind::Attribute ||
                          test.kind == UiSelectorTestKind::Equals) &&
                         !test.name.empty()) {
                    out.insert(js::string_lower(test.name));
                }
                for (const auto& alt : test.alternatives)
                    self(self, alt, out);
            }
        }
    };
    const auto classify_rule_decorations = [](std::string_view style, bool& declares_decoration,
                                              bool& declares_inherited_or_clip) {
        declares_decoration = false;
        declares_inherited_or_clip = false;
        for_each_css_declaration(style, [&](std::string_view decl) {
            const std::size_t colon = decl.find(':');
            if (colon == std::string_view::npos)
                return;
            const std::string name =
                js::string_lower(std::string(trim_css_token(decl.substr(0, colon))));
            if (name.empty())
                return;
            if (is_inherited_decoration_property(name)) {
                declares_inherited_or_clip = true;
                declares_decoration = true;
                return;
            }
            if (name == "display" || name == "transform" || name == "scale" || name == "outline" ||
                name == "outline-offset" || name == "scrollbar-width" || name == "overflow" ||
                name == "overflow-x" || name == "overflow-y" || name == "will-change" ||
                name == "background" || name.starts_with("background-") ||
                name.starts_with("bbl-background") || name == "mask" ||
                name.starts_with("mask-") || name.starts_with("-webkit-mask") ||
                name.starts_with("bbl-mask") || name.starts_with("bbl-text-gradient")) {
                declares_decoration = true;
            }
        });
    };
    const auto append_rule_chunk = [](std::string& out, const UiStyleRule& rule,
                                      const CachedStyleRulePrep& rp,
                                      const std::string* theme_name) {
        if (rp.public_style.empty() && rule.container_max_width < 0.0)
            return;
        std::vector<std::string> conditions;
        for (const auto& [feature, bound] : ui_viewport_features)
            if (rule.viewport.*bound >= 0.0)
                conditions.push_back("(" + std::string(feature) + ":" +
                                     std::to_string(rule.viewport.*bound) + "px)");
        if (theme_name && !rule.media.empty())
            conditions.push_back("(theme:" + *theme_name + ")");
        if (rule.orientation != UiOrientation::Any)
            conditions.push_back(
                std::string("(orientation:") +
                (rule.orientation == UiOrientation::Portrait ? "portrait" : "landscape") + ")");
        const bool media = !conditions.empty();
        for (std::size_t index = 0; index < conditions.size(); ++index)
            out += (index ? " and " : "@media ") + conditions[index];
        if (media)
            out += "{";
        out += rp.full_selector;
        out += "{";
        out += rp.public_style;
        out += "}";
        if (media)
            out += "}";
        out += "\n";
    };
    const auto build_style_element_prep = [&](const UiElementRecord& record) {
        CachedStyleElementPrep prep;
        prep.generation = record.generation;
        prep.record_revision = record.record_revision;
        prep.rule_count = record.style_rules.size();
        prep.overlay = overlay;
        prep.rules.reserve(record.style_rules.size());
        std::unordered_set<std::string> elem_attrs;
        for (const UiStyleRule& rule : record.style_rules) {
            CachedStyleRulePrep rp;
            rp.origin_selector = ui_style_rule_selector(rule, true);
            rp.full_selector = ui_style_rule_selector(rule);
            rp.specificity = ui_style_rule_specificity(rule);
            rp.simple_match = SimpleSelectorMatch::from_rule(rule);
            rp.observes_focus_within =
                ui_selector_uses_test(rule.sequence, UiSelectorTestKind::FocusWithin);
            collect_selector_attrs(collect_selector_attrs, rule.sequence, elem_attrs);
            if (!rule.media.empty())
                prep.has_media_conditions = true;
            if (rule.generated == UiGeneratedPart::None && rule.range == UiRangePart::None &&
                rule.scrollbar == UiScrollbarPart::None) {
                rp.svg_external_inputs = svg_external_rule(rule);
                classify_rule_decorations(rule.style, rp.declares_decoration,
                                          rp.declares_inherited_or_clip);
                ProjectedUiStyleSource projected_source = project_ui_style_source(rule.style);
                rp.public_style = std::move(projected_source.public_declarations);
                rp.private_declarations = std::move(projected_source.private_declarations);
                rp.declares_pointer_events = projected_source.declares_pointer_events;
                if (!rp.private_declarations.empty() || (overlay && rp.declares_pointer_events))
                    rp.uses_interaction_state = rule_uses_interaction_state(rule);
            } else if (rule.generated != UiGeneratedPart::None) {
                rp.generated_abs_inline =
                    !last_css_declaration(rule.style, "--bbl-absolute-inline").empty();
                if (rule.content || rp.generated_abs_inline)
                    rp.uses_interaction_state = rule_uses_interaction_state(rule);
                rp.public_style = filter_private_ui_declarations(rule.style, false);
            } else {
                rp.public_style = filter_private_ui_declarations(rule.style, false);
            }
            rp.has_absolute_inline =
                rp.generated_abs_inline ||
                rp.public_style.find("--bbl-absolute-inline") != std::string::npos;
            rp.has_scrollbar_style = ascii_icontains(rp.public_style, "scrollbar-width") ||
                                     ascii_icontains(rp.public_style, "scrollbar-color");
            require_parsed_motion(rp.public_style);
            if (rp.public_style.find("animation:") != std::string::npos ||
                rp.public_style.find("animation :") != std::string::npos) {
                for_each_css_declaration(rp.public_style, [&](std::string_view decl) {
                    const std::size_t colon = decl.find(':');
                    if (colon == std::string_view::npos)
                        return;
                    const std::string_view prop = trim_css_token(decl.substr(0, colon));
                    if (ascii_iequals(prop, "animation")) {
                        rp.animation_declarations.emplace_back(
                            trim_css_token(decl.substr(colon + 1)));
                    }
                });
            }
            prep.rules.push_back(std::move(rp));
        }
        prep.selector_attrs.assign(elem_attrs.begin(), elem_attrs.end());
        if (!prep.has_media_conditions) {
            for (std::size_t rule_index = 0; rule_index < record.style_rules.size(); ++rule_index) {
                append_rule_chunk(prep.static_raw_chunk, record.style_rules[rule_index],
                                  prep.rules[rule_index], nullptr);
            }
        }
        return prep;
    };
    std::vector<std::string> animation_declarations;
    observes_focus_within = false;
    observes_generated_content = false;
    focus_within_revision = std::numeric_limits<std::uint64_t>::max();
    std::size_t rule_order = 0;
    std::unordered_map<std::uint32_t, CachedStyleElementPrep> next_cached_style_elements;
    for_each_active_style_element([&](std::uint32_t style_index, const UiElementRecord& record) {
        auto cached_it = cached_style_elements.find(style_index);
        CachedStyleElementPrep prep;
        if (cached_it != cached_style_elements.end() &&
            cached_it->second.generation == record.generation &&
            cached_it->second.record_revision == record.record_revision &&
            cached_it->second.rule_count == record.style_rules.size() &&
            cached_it->second.overlay == overlay) {
            prep = std::move(cached_it->second);
        } else {
            const UiCpuProfile::Timer prep_timer(cpu, cpu.phases.sheet_prep);
            prep = build_style_element_prep(record);
        }
        for (const std::string& attr : prep.selector_attrs)
            selector_attrs.insert(attr);
        if (!prep.has_media_conditions) {
            if (!prep.static_raw_chunk.empty())
                style_raw_chunks.push_back(prep.static_raw_chunk);
            current_chunk_source = nullptr;
        } else {
            style_raw_chunks.emplace_back();
            current_chunk_source = &style_raw_chunks.back();
        }
        for (std::size_t rule_index = 0; rule_index < record.style_rules.size(); ++rule_index) {
            const UiStyleRule& rule = record.style_rules[rule_index];
            const CachedStyleRulePrep& rp = prep.rules[rule_index];
            const std::size_t order = rule_order++;
            selectors.push_back(rp.origin_selector);
            if (rule.generated == UiGeneratedPart::None && rule.range == UiRangePart::None &&
                rule.scrollbar == UiScrollbarPart::None) {
                element_rules_cache.push_back(
                    {style_index, rule_index, order, rp.svg_external_inputs});
                element_rule_sources.push_back(&rule);
                element_rule_decoration_flags.emplace_back(rp.declares_decoration,
                                                           rp.declares_inherited_or_clip);
            }
            auto theme = std::find_if(themes.begin(), themes.end(), [&](const auto& candidate) {
                return candidate.condition == rule.media;
            });
            if (!rule.media.empty() && theme == themes.end())
                theme = themes.insert(themes.end(),
                                      {rule.media, "bbl-media-" + std::to_string(themes.size())});
            observes_focus_within = observes_focus_within || rp.observes_focus_within;
            observes_generated_content = observes_generated_content || rule.content.has_value();
            if (rp.has_absolute_inline)
                next_sheet_has_absolute_inline = true;
            if (rp.has_scrollbar_style)
                next_sheet_has_scrollbar_style = true;
            if (rule.generated != UiGeneratedPart::None) {
                if (rule.content || rp.generated_abs_inline) {
                    any_generated_state_rule = any_generated_state_rule || rp.uses_interaction_state;
                    generated_rules_cache.push_back(
                        {order, rp.specificity, rule.generated, rule.content,
                         rp.generated_abs_inline, rp.uses_interaction_state, rp.simple_match,
                         rule.orientation, rule.viewport, rule.media});
                    generated_rule_sources.push_back(&rule);
                }
            } else if (rule.range == UiRangePart::None && rule.scrollbar == UiScrollbarPart::None) {
                if (!rp.private_declarations.empty() || (overlay && rp.declares_pointer_events)) {
                    any_private_state_rule = any_private_state_rule || rp.uses_interaction_state;
                    private_rules_cache.push_back(
                        {order, rp.specificity, rp.private_declarations, rp.declares_pointer_events,
                         rp.uses_interaction_state, rp.simple_match, rule.orientation,
                         rule.viewport, rule.media});
                    private_rule_sources.push_back(&rule);
                }
            }
            if (!rp.animation_declarations.empty()) {
                animation_declarations.insert(animation_declarations.end(),
                                              rp.animation_declarations.begin(),
                                              rp.animation_declarations.end());
            }
            if (current_chunk_source) {
                const std::string* theme_name =
                    theme != themes.end() ? &theme->name : nullptr;
                append_rule_chunk(*current_chunk_source, rule, rp, theme_name);
            }
        }
        if (current_chunk_source && current_chunk_source->empty())
            style_raw_chunks.pop_back();
        // An element's keyframes follow its rules: a style element appended to the document
        // then appends its chunks to the sheet's, which RmlUi extends in place.
        if (!record.style_keyframes.empty()) {
            style_raw_chunks.push_back(record.style_keyframes);
            keyframes_raw += record.style_keyframes;
        }
        next_cached_style_elements.emplace(style_index, std::move(prep));
    });
    cached_style_elements = std::move(next_cached_style_elements);
    sheet_has_absolute_inline = next_sheet_has_absolute_inline;
    sheet_has_scrollbar_style = next_sheet_has_scrollbar_style;
    std::vector<std::size_t> private_order(private_rules_cache.size());
    std::iota(private_order.begin(), private_order.end(), std::size_t{0});
    std::stable_sort(private_order.begin(), private_order.end(), [&](std::size_t a, std::size_t b) {
        const auto& left = private_rules_cache[a];
        const auto& right = private_rules_cache[b];
        if (left.specificity != right.specificity)
            return left.specificity < right.specificity;
        return left.rule_order < right.rule_order;
    });
    std::vector<CachedPrivateStyleRule> next_private_rules;
    std::vector<std::string> next_private_selectors;
    std::vector<StyleRuleBucketIndex::Bucket> next_private_buckets;
    next_private_rules.reserve(private_order.size());
    next_private_selectors.reserve(private_order.size());
    next_private_buckets.reserve(private_order.size());
    private_rule_index.clear();
    bool any_private_has = false;
    bool any_private_sibling = false;
    for (std::size_t sorted_idx = 0; sorted_idx < private_order.size(); ++sorted_idx) {
        const std::size_t orig = private_order[sorted_idx];
        const std::size_t order_idx = private_rules_cache[orig].rule_order;
        const std::string_view sel = order_idx < selectors.size()
                                         ? std::string_view(selectors[order_idx])
                                         : std::string_view{};
        if (!any_private_has && sel.find(":has(") != std::string_view::npos)
            any_private_has = true;
        if (!any_private_sibling &&
            (sel.find('+') != std::string_view::npos || sel.find('~') != std::string_view::npos))
            any_private_sibling = true;
        next_private_rules.push_back(std::move(private_rules_cache[orig]));
        next_private_selectors.emplace_back(sel);
        next_private_buckets.push_back(
            StyleRuleBucketIndex::bucket_of(*private_rule_sources[orig]));
        private_rule_index.add(next_private_buckets.back(), sorted_idx);
    }
    // The private rules this sheet adds, removes or changes, against the last sheet's. Both
    // lists are in cascade order. A rule kept is one of each list, equal in all that resolves a
    // private style, and the kept rules are in the same order in both: an element that
    // collects kept rules only resolves the style it had. Every other rule is a change, and
    // only an element its bucket collects can match it.
    const std::size_t previous_private_count = cached_private_style_rules.size();
    const std::size_t next_private_count = next_private_rules.size();
    const auto kept_private_rule = [&](std::size_t previous, std::size_t next) {
        const auto& a = next_private_rules[next];
        const auto& b = cached_private_style_rules[previous];
        return next_private_selectors[next] == cached_private_rule_selectors[previous] &&
               next_private_buckets[next] == cached_private_rule_buckets[previous] &&
               a.specificity == b.specificity &&
               a.private_declarations == b.private_declarations &&
               a.declares_pointer_events == b.declares_pointer_events &&
               a.uses_interaction_state == b.uses_interaction_state &&
               a.orientation == b.orientation && a.viewport.max_width == b.viewport.max_width &&
               a.viewport.min_width == b.viewport.min_width &&
               a.viewport.max_height == b.viewport.max_height &&
               a.viewport.min_height == b.viewport.min_height && a.media == b.media;
    };
    bool private_rules_changed = next_private_count != previous_private_count;
    for (std::size_t idx = 0; !private_rules_changed && idx < next_private_count; ++idx)
        private_rules_changed = !kept_private_rule(idx, idx);
    if (private_rules_changed && !private_style_rules_dirty) {
        // Only the choice between "added" and "removed" for a rule out of step reads these
        // hashes; two rules pair as kept by the full comparison alone.
        const auto rule_hash = [](const std::string& selector, const CachedPrivateStyleRule& rule) {
            std::size_t hash = std::hash<std::string_view>{}(selector);
            hash ^= std::hash<std::string_view>{}(rule.private_declarations) +
                    0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
            return hash;
        };
        std::vector<std::size_t> next_hashes(next_private_count);
        std::unordered_map<std::size_t, std::size_t> next_remaining;
        for (std::size_t next = 0; next < next_private_count; ++next) {
            next_hashes[next] = rule_hash(next_private_selectors[next], next_private_rules[next]);
            ++next_remaining[next_hashes[next]];
        }
        std::size_t previous = 0;
        std::size_t next = 0;
        while (previous < previous_private_count && next < next_private_count) {
            if (kept_private_rule(previous, next)) {
                --next_remaining[next_hashes[next]];
                ++previous;
                ++next;
                continue;
            }
            // A previous rule the new list still holds further on stays for it: the new
            // rule here is an added one. Else the previous rule is a removed one.
            const auto later = next_remaining.find(rule_hash(
                cached_private_rule_selectors[previous], cached_private_style_rules[previous]));
            if (later != next_remaining.end() && later->second > 0) {
                private_rule_changes.add(next_private_buckets[next], 0);
                --next_remaining[next_hashes[next]];
                ++next;
            } else {
                private_rule_changes.add(cached_private_rule_buckets[previous], 0);
                ++previous;
            }
        }
        for (; previous < previous_private_count; ++previous)
            private_rule_changes.add(cached_private_rule_buckets[previous], 0);
        for (; next < next_private_count; ++next)
            private_rule_changes.add(next_private_buckets[next], 0);
    }
    cached_private_style_rules = std::move(next_private_rules);
    cached_private_rule_selectors = std::move(next_private_selectors);
    cached_private_rule_buckets = std::move(next_private_buckets);
    any_private_rule_uses_interaction_state = any_private_state_rule;
    any_private_rule_uses_has = any_private_has;
    any_private_rule_uses_sibling = any_private_sibling;
    any_rule_uses_sibling = any_private_sibling;
    for (const auto& sel : selectors) {
        if (sel.find('+') != std::string::npos || sel.find('~') != std::string::npos) {
            any_rule_uses_sibling = true;
            break;
        }
    }
    // A universal rule can match any element, and so can a rule under a recheck of them all.
    if (private_rules_changed &&
        (private_style_rules_dirty || !private_rule_changes.universal.empty())) {
        private_style_rules_dirty = true;
        private_rule_changes.clear();
    }
    cached_generated_rules = std::move(generated_rules_cache);
    generated_rule_index.clear();
    for (std::size_t idx = 0; idx < cached_generated_rules.size(); ++idx)
        generated_rule_index.add(*generated_rule_sources[idx], idx);
    any_generated_rule_uses_interaction_state = any_generated_state_rule;
    cached_element_rules = std::move(element_rules_cache);
    element_rule_index.clear();
    for (std::size_t idx = 0; idx < cached_element_rules.size(); ++idx)
        element_rule_index.add(*element_rule_sources[idx], idx);
    active_style_rule_count = rule_order;
    selector_attribute_names = std::move(selector_attrs);
    private_descendant_inv.clear();
    private_sibling_inv.clear();
    private_has_subject_inv.clear();
    decoration_descendant_inv.clear();
    decoration_sibling_inv.clear();
    interaction_descendant_inv.clear();
    hover_has_ancestor_inv.clear();
    hover_has_self_inv.clear();
    focus_has_ancestor_inv.clear();
    focus_has_self_inv.clear();
    tail_sibling_inv.clear();
    any_tail_sibling_needs_all_preceding = false;
    any_hover_has_non_ancestor = false;
    any_focus_has_non_ancestor = false;
    {
        struct HasInteractionInfo {
            bool hover = false;
            bool focus = false;
            bool hover_non_ancestor = false;
            bool focus_non_ancestor = false;
        };
        const auto scan_has_interactions = [&](const auto& self,
                                               const std::vector<UiSelectorTest>& tests,
                                               HasInteractionInfo& out,
                                               bool non_terminal_context) -> void {
            for (const UiSelectorTest& t : tests) {
                if (t.kind == UiSelectorTestKind::Has) {
                    for (const auto& alt : t.alternatives) {
                        bool sibling_rel = false;
                        InteractionKinds kinds{};
                        for (const UiSelectorStep& st : alt) {
                            if (st.relation == UiSelectorRelation::Next ||
                                st.relation == UiSelectorRelation::Following)
                                sibling_rel = true;
                            scan_interaction_kinds(scan_interaction_kinds, st.tests, kinds, true,
                                                   true);
                        }
                        if (kinds.hover) {
                            out.hover = true;
                            if (sibling_rel || non_terminal_context || kinds.nested_complex_hover)
                                out.hover_non_ancestor = true;
                        }
                        if (kinds.focus) {
                            out.focus = true;
                            if (sibling_rel || non_terminal_context || kinds.nested_complex_focus)
                                out.focus_non_ancestor = true;
                        }
                    }
                } else if (t.kind == UiSelectorTestKind::Not || t.kind == UiSelectorTestKind::Is ||
                           t.kind == UiSelectorTestKind::Where) {
                    for (const auto& alt : t.alternatives) {
                        for (std::size_t si = 0; si < alt.size(); ++si) {
                            self(self, alt[si].tests, out,
                                 non_terminal_context || (si + 1 < alt.size()));
                        }
                    }
                }
            }
        };
        const auto index_step_into = [](const std::vector<UiSelectorTest>& tests,
                                        UiSelectorInvalidationSet& target) {
            if (target.match_all)
                return;
            for (const UiSelectorTest& t : tests) {
                if (t.kind == UiSelectorTestKind::Id && !t.name.empty()) {
                    target.ids.insert(t.name);
                    return;
                }
            }
            for (const UiSelectorTest& t : tests) {
                if (t.kind == UiSelectorTestKind::Class && !t.name.empty()) {
                    target.classes.insert(t.name);
                    return;
                }
            }
            for (const UiSelectorTest& t : tests) {
                if (t.kind == UiSelectorTestKind::Tag && !t.name.empty()) {
                    target.tags.insert(js::string_lower(t.name));
                    return;
                }
            }
            for (const UiSelectorTest& t : tests) {
                if ((t.kind == UiSelectorTestKind::Attribute ||
                     t.kind == UiSelectorTestKind::Equals) &&
                    !t.name.empty()) {
                    target.attributes.insert(js::string_lower(t.name));
                    return;
                }
            }
            target.match_all = true;
        };
        const auto collect_interaction_invalidation = [&](const UiStyleRule& rule,
                                                        bool include_subject) {
            if (rule.selector != UiStyleSelectorKind::Sequence)
                return;
            const auto& steps = rule.sequence;
            for (std::size_t i = 0; i < steps.size(); ++i) {
                const bool is_subject = i + 1 == steps.size();
                InteractionKinds direct_kinds{};
                scan_interaction_kinds(scan_interaction_kinds, steps[i].tests, direct_kinds, false);
                HasInteractionInfo has_info{};
                scan_has_interactions(scan_has_interactions, steps[i].tests, has_info, false);
                if (has_info.hover_non_ancestor)
                    any_hover_has_non_ancestor = true;
                if (has_info.focus_non_ancestor)
                    any_focus_has_non_ancestor = true;
                const bool needs_descendant_inv =
                    !is_subject ? (steps[i + 1].relation != UiSelectorRelation::Next &&
                                   steps[i + 1].relation != UiSelectorRelation::Following)
                                : include_subject;
                if (has_info.hover) {
                    index_step_into(steps[i].tests, (!is_subject || include_subject)
                                                        ? hover_has_ancestor_inv
                                                        : hover_has_self_inv);
                }
                if (has_info.focus || direct_kinds.focus_within) {
                    index_step_into(steps[i].tests, (!is_subject || include_subject)
                                                        ? focus_has_ancestor_inv
                                                        : focus_has_self_inv);
                }
                if (needs_descendant_inv && (direct_kinds.hover || direct_kinds.focus))
                    index_step_into(steps[i].tests, interaction_descendant_inv);
            }
        };
        const auto collect_tail_sibling = [&](const UiStyleRule& rule) {
            if (rule.selector != UiStyleSelectorKind::Sequence)
                return;
            const auto tests_have_tail = [](const auto& self,
                                            const std::vector<UiSelectorTest>& tests,
                                            bool& non_terminal_hit,
                                            bool& all_preceding_hit) -> bool {
                bool found = false;
                for (const UiSelectorTest& t : tests) {
                    if (t.kind == UiSelectorTestKind::OnlyChild) {
                        found = true;
                    } else if (t.kind == UiSelectorTestKind::NthLastChild) {
                        found = true;
                        if (t.a != 0 || t.b != 1)
                            all_preceding_hit = true;
                    } else if (t.kind == UiSelectorTestKind::NthLastOfType ||
                               t.kind == UiSelectorTestKind::OnlyOfType) {
                        found = true;
                        all_preceding_hit = true;
                    } else if (t.kind == UiSelectorTestKind::Has) {
                        for (const auto& alt : t.alternatives)
                            for (const UiSelectorStep& st : alt)
                                if (self(self, st.tests, non_terminal_hit, all_preceding_hit)) {
                                    non_terminal_hit = true;
                                    found = true;
                                }
                    } else if (t.kind == UiSelectorTestKind::Not ||
                               t.kind == UiSelectorTestKind::Is ||
                               t.kind == UiSelectorTestKind::Where) {
                        for (const auto& alt : t.alternatives) {
                            for (std::size_t si = 0; si < alt.size(); ++si) {
                                if (self(self, alt[si].tests, non_terminal_hit,
                                         all_preceding_hit)) {
                                    if (si + 1 < alt.size())
                                        non_terminal_hit = true;
                                    found = true;
                                }
                            }
                        }
                    }
                }
                return found;
            };
            for (const UiSelectorStep& step : rule.sequence) {
                bool non_terminal_hit = false;
                bool all_preceding_hit = false;
                if (tests_have_tail(tests_have_tail, step.tests, non_terminal_hit,
                                    all_preceding_hit)) {
                    if (all_preceding_hit)
                        any_tail_sibling_needs_all_preceding = true;
                    if (non_terminal_hit) {
                        tail_sibling_inv.match_all = true;
                    } else {
                        index_step_into(step.tests, tail_sibling_inv);
                    }
                }
            }
        };
        const auto collect_sequence_invalidation =
            [](const auto& self, const std::vector<UiSelectorStep>& steps,
               UiSelectorInvalidationSet& desc_inv, UiSelectorInvalidationSet& sib_inv,
               UiSelectorInvalidationSet* subject_target) -> void {
            if (steps.empty())
                return;
            const auto collect_step = [&](const std::vector<UiSelectorTest>& tests,
                                          UiSelectorInvalidationSet& target) {
                for (const UiSelectorTest& test : tests) {
                    switch (test.kind) {
                    case UiSelectorTestKind::Class:
                        if (!test.name.empty())
                            target.classes.insert(test.name);
                        break;
                    case UiSelectorTestKind::Id:
                        if (!test.name.empty())
                            target.ids.insert(test.name);
                        break;
                    case UiSelectorTestKind::Attribute:
                    case UiSelectorTestKind::Equals:
                        if (!test.name.empty())
                            target.attributes.insert(js::string_lower(test.name));
                        break;
                    case UiSelectorTestKind::Checked:
                        target.match_checked = true;
                        break;
                    case UiSelectorTestKind::Disabled:
                        target.match_disabled = true;
                        target.attributes.insert("disabled");
                        break;
                    case UiSelectorTestKind::Lang:
                        desc_inv.match_lang = true;
                        desc_inv.attributes.insert("lang");
                        break;
                    case UiSelectorTestKind::Not:
                    case UiSelectorTestKind::Is:
                    case UiSelectorTestKind::Where:
                        for (const auto& alt : test.alternatives)
                            self(self, alt, desc_inv, sib_inv, &target);
                        break;
                    case UiSelectorTestKind::Has:
                        target.match_all = true;
                        break;
                    case UiSelectorTestKind::Tag:
                    case UiSelectorTestKind::Root:
                    case UiSelectorTestKind::Scope:
                    case UiSelectorTestKind::Empty:
                    case UiSelectorTestKind::NthChild:
                    case UiSelectorTestKind::NthLastChild:
                    case UiSelectorTestKind::NthOfType:
                    case UiSelectorTestKind::NthLastOfType:
                    case UiSelectorTestKind::OnlyChild:
                    case UiSelectorTestKind::OnlyOfType:
                    case UiSelectorTestKind::Hover:
                    case UiSelectorTestKind::Active:
                    case UiSelectorTestKind::Focus:
                    case UiSelectorTestKind::FocusVisible:
                    case UiSelectorTestKind::FocusWithin:
                        break;
                    default:
                        target.match_all = true;
                        break;
                    }
                }
            };
            for (std::size_t i = 0; i < steps.size(); ++i) {
                const bool is_subject = i + 1 == steps.size();
                if (!is_subject) {
                    const auto next_rel = steps[i + 1].relation;
                    const bool is_sib = next_rel == UiSelectorRelation::Next ||
                                        next_rel == UiSelectorRelation::Following;
                    collect_step(steps[i].tests, is_sib ? sib_inv : desc_inv);
                } else if (subject_target) {
                    collect_step(steps[i].tests, *subject_target);
                } else {
                    for (const UiSelectorTest& test : steps[i].tests) {
                        if (test.kind == UiSelectorTestKind::Lang) {
                            desc_inv.match_lang = true;
                            desc_inv.attributes.insert("lang");
                        } else if (test.kind == UiSelectorTestKind::Not ||
                                   test.kind == UiSelectorTestKind::Is ||
                                   test.kind == UiSelectorTestKind::Where) {
                            for (const auto& alt : test.alternatives)
                                self(self, alt, desc_inv, sib_inv, nullptr);
                        }
                    }
                }
            }
        };
        const auto collect_rule_invalidation = [&](const UiStyleRule& rule,
                                                   UiSelectorInvalidationSet& desc_inv,
                                                   UiSelectorInvalidationSet& sib_inv,
                                                   bool include_subject_in_desc) {
            switch (rule.selector) {
            case UiStyleSelectorKind::Id:
                if (include_subject_in_desc && !rule.primary.empty())
                    desc_inv.ids.insert(rule.primary);
                return;
            case UiStyleSelectorKind::Class:
            case UiStyleSelectorKind::TagClass:
                if (include_subject_in_desc && !rule.primary.empty())
                    desc_inv.classes.insert(rule.primary);
                return;
            case UiStyleSelectorKind::CompoundClass:
            case UiStyleSelectorKind::TagChildClass:
                if (include_subject_in_desc) {
                    if (!rule.primary.empty())
                        desc_inv.classes.insert(rule.primary);
                    if (!rule.secondary.empty())
                        desc_inv.classes.insert(rule.secondary);
                }
                return;
            case UiStyleSelectorKind::IdDescendantClass:
                if (!rule.primary.empty())
                    desc_inv.ids.insert(rule.primary);
                if (include_subject_in_desc && !rule.secondary.empty())
                    desc_inv.classes.insert(rule.secondary);
                return;
            case UiStyleSelectorKind::ClassDescendantTag:
                if (!rule.primary.empty())
                    desc_inv.classes.insert(rule.primary);
                return;
            case UiStyleSelectorKind::Sequence:
                collect_sequence_invalidation(collect_sequence_invalidation, rule.sequence,
                                              desc_inv, sib_inv,
                                              include_subject_in_desc ? &desc_inv : nullptr);
                return;
            }
        };
        const auto collect_private_has_subjects = [&](const UiStyleRule& rule) {
            if (rule.selector != UiStyleSelectorKind::Sequence)
                return;
            const auto tests_contain_has = [](const auto& self,
                                              const std::vector<UiSelectorTest>& tests) -> bool {
                for (const UiSelectorTest& t : tests) {
                    if (t.kind == UiSelectorTestKind::Has)
                        return true;
                    if (t.kind == UiSelectorTestKind::Not || t.kind == UiSelectorTestKind::Is ||
                        t.kind == UiSelectorTestKind::Where) {
                        for (const auto& alt : t.alternatives)
                            for (const UiSelectorStep& st : alt)
                                if (self(self, st.tests))
                                    return true;
                    }
                }
                return false;
            };
            const auto& steps = rule.sequence;
            for (std::size_t i = 0; i < steps.size(); ++i) {
                if (!tests_contain_has(tests_contain_has, steps[i].tests))
                    continue;
                if (i + 1 == steps.size())
                    index_step_into(steps[i].tests, private_has_subject_inv);
                else
                    private_has_subject_inv.match_all = true;
            }
        };
        for (std::size_t sorted_idx = 0; sorted_idx < private_order.size(); ++sorted_idx) {
            const UiStyleRule* rule = private_rule_sources[private_order[sorted_idx]];
            collect_rule_invalidation(*rule, private_descendant_inv, private_sibling_inv, false);
            collect_interaction_invalidation(*rule, false);
            collect_private_has_subjects(*rule);
            collect_tail_sibling(*rule);
        }
        for (std::size_t idx = 0; idx < generated_rule_sources.size(); ++idx) {
            const UiStyleRule* rule = generated_rule_sources[idx];
            collect_rule_invalidation(*rule, decoration_descendant_inv, decoration_sibling_inv,
                                      false);
            collect_interaction_invalidation(*rule, false);
            collect_tail_sibling(*rule);
        }
        for (std::size_t idx = 0; idx < element_rule_sources.size(); ++idx) {
            const UiStyleRule* rule = element_rule_sources[idx];
            const auto [declares_decoration, declares_inherited_or_clip] =
                element_rule_decoration_flags[idx];
            if (declares_decoration) {
                collect_rule_invalidation(*rule, decoration_descendant_inv, decoration_sibling_inv,
                                          declares_inherited_or_clip);
                collect_interaction_invalidation(*rule, declares_inherited_or_clip);
                collect_tail_sibling(*rule);
            } else if (cached_element_rules[idx].svg_external_inputs) {
                collect_interaction_invalidation(*rule, true);
                collect_tail_sibling(*rule);
            }
        }
    }
    // A rule keeps the selector its text already parsed; the pool drops the unnamed ones.
    std::unordered_map<Rml::String, UiStyleSelectors> next_selector_pool;
    next_selector_pool.reserve(selectors.size());
    style_rule_selectors.clear();
    style_rule_selectors.reserve(selectors.size());
    for (const Rml::String& selector : selectors) {
        auto pooled = next_selector_pool.find(selector);
        if (pooled == next_selector_pool.end()) {
            if (auto retained = style_selector_pool.extract(selector); !retained.empty()) {
                pooled = next_selector_pool.insert(std::move(retained)).position;
            } else {
                pooled = next_selector_pool.try_emplace(selector).first;
                pooled->second.set({selector});
            }
        }
        style_rule_selectors.push_back(&pooled->second);
    }
    style_selector_pool.swap(next_selector_pool);
    if (themes != media_themes) {
        media_themes = std::move(themes);
        media_themes_changed = true;
    }

    // RmlUi parses `@keyframes` at stylesheet load time and cannot resolve element-local
    // `var(--...)` inside keyframe rules. Specialize any `@keyframes` block referencing
    // custom properties per distinct custom-property tuple present on elements.
    std::vector<ParameterizedKeyframeSpec> next_param_kf;
    std::string param_kf_raw;
    if (keyframes_raw.find("var(--") != std::string::npos) {
        std::size_t cursor = 0;
        while (cursor < keyframes_raw.size()) {
            const std::size_t kf_pos = keyframes_raw.find("@keyframes", cursor);
            if (kf_pos == std::string::npos)
                break;
            std::size_t name_start = kf_pos + 10;
            while (name_start < keyframes_raw.size() &&
                   std::isspace(static_cast<unsigned char>(keyframes_raw[name_start]))) {
                ++name_start;
            }
            const std::size_t open_brace = keyframes_raw.find('{', name_start);
            if (open_brace == std::string::npos)
                break;
            const std::string kf_name(trim_css_token(
                std::string_view(keyframes_raw.data() + name_start, open_brace - name_start)));
            int depth = 1;
            std::size_t scan = open_brace + 1;
            while (scan < keyframes_raw.size() && depth > 0) {
                if (keyframes_raw[scan] == '{')
                    ++depth;
                else if (keyframes_raw[scan] == '}')
                    --depth;
                if (depth > 0)
                    ++scan;
            }
            if (depth != 0)
                break;
            const std::string body = keyframes_raw.substr(open_brace + 1, scan - (open_brace + 1));
            cursor = scan + 1;
            if (kf_name.empty() || body.find("var(--") == std::string::npos)
                continue;
            std::vector<std::string> vars;
            for (std::size_t vpos = body.find("var(--"); vpos != std::string::npos;
                 vpos = body.find("var(--", vpos + 6)) {
                std::size_t vend = vpos + 4;
                while (vend < body.size() && body[vend] != ',' && body[vend] != ')' &&
                       !std::isspace(static_cast<unsigned char>(body[vend]))) {
                    ++vend;
                }
                std::string vname = body.substr(vpos + 4, vend - (vpos + 4));
                if (vname.starts_with("--") &&
                    std::find(vars.begin(), vars.end(), vname) == vars.end()) {
                    vars.push_back(std::move(vname));
                }
            }
            if (vars.empty())
                continue;
            std::string matching_anim;
            for (const std::string& decl : animation_declarations) {
                if (decl.find(kf_name) != std::string::npos) {
                    matching_anim = decl;
                    break;
                }
            }
            if (matching_anim.empty())
                continue;
            ParameterizedKeyframeSpec spec;
            spec.name = kf_name;
            spec.body = body;
            spec.matching_anim = matching_anim;
            spec.vars = std::move(vars);
            const std::string attr_name = "data-bbl-kf-" + spec.name;
            std::unordered_map<std::string, std::string> elem_values;
            for (std::size_t elem_index = 0; elem_index < engine.ui_elements.size(); ++elem_index) {
                const UiElementRecord& elem = engine.ui_elements[elem_index];
                if (elem.retired)
                    continue;
                read_keyframe_element_vars(elem, spec.vars, elem_values);
                if (elem_values.empty())
                    continue;
                std::string key = keyframe_variant_key(spec.vars, elem_values);
                std::size_t variant_id = 0;
                if (const auto found = spec.variants.find(key); found != spec.variants.end()) {
                    variant_id = found->second;
                } else {
                    variant_id = spec.variants.size();
                    spec.variants.emplace(std::move(key), variant_id);
                    append_kf_variant(param_kf_raw, spec, variant_id, elem_values);
                }
                sync_live_kf_attrs(elem_index, attr_name, variant_id);
            }
            next_param_kf.push_back(std::move(spec));
        }
    }
    parameterized_keyframes = std::move(next_param_kf);
    // Whether a projected chunk declares gradient text, and under an interaction selector.
    const auto scan_text_gradient = [](CachedStyleChunk& chunk) {
        const std::string& source = chunk.projected;
        chunk.text_gradient = false;
        chunk.interaction_text_gradient = false;
        std::size_t pos = 0;
        while ((pos = source.find("bbl-text-gradient", pos)) != std::string::npos) {
            chunk.text_gradient = true;
            const std::size_t open = source.rfind('{', pos);
            if (open != std::string::npos) {
                const std::size_t prev = source.rfind('}', open);
                const std::size_t start = prev == std::string::npos ? 0 : prev + 1;
                const std::string_view selector(source.data() + start, open - start);
                if (selector.find(":hover") != std::string_view::npos ||
                    selector.find(":active") != std::string_view::npos ||
                    selector.find(":focus") != std::string_view::npos ||
                    selector.find(":checked") != std::string_view::npos) {
                    chunk.interaction_text_gradient = true;
                    break;
                }
            }
            pos += 17;
        }
    };
    // The chunk sheets in cascade order, after the user-agent sheet. A sheet is the parse of one
    // projected text, so equal lists are the same style sheet.
    Sheets chunk_sheets;
    chunk_sheets.reserve(style_raw_chunks.size() + 2);
    chunk_sheets.push_back(cached_ua_sheet);
    // The place of the keyframe variants: after the last chunk that defines a parameterized
    // keyframes or declares an animation naming one, the rules a variant specializes. A chunk
    // after it that declares an animation wins over the variants, so none may follow it.
    std::size_t kf_position = chunk_sheets.size();
    bool kf_tail_plain = true;
    bool next_has_text_gradient = false;
    bool next_has_interaction_text_gradient = false;
    std::unordered_map<std::string, CachedStyleChunk> next_cached_style_chunks;
    next_cached_style_chunks.reserve(style_raw_chunks.size());
    for (std::string& raw_chunk : style_raw_chunks) {
        const auto [next_it, inserted] = next_cached_style_chunks.try_emplace(std::move(raw_chunk));
        const std::string& raw = next_it->first;
        CachedStyleChunk& entry = next_it->second;
        if (inserted) {
            if (auto old_it = cached_style_chunks.find(raw); old_it != cached_style_chunks.end())
                entry = std::move(old_it->second);
            if (!entry.sheet || entry.stale) {
                std::string projected = project_sheet(raw);
                if (!entry.sheet || projected != entry.projected) {
                    entry.projected = std::move(projected);
                    entry.sheet = instance_sheet(entry.projected, false);
                    scan_text_gradient(entry);
                    entry.declares_animation = ascii_icontains(raw, "animation");
                }
                entry.stale = false;
            }
        }
        next_has_text_gradient = next_has_text_gradient || entry.text_gradient;
        next_has_interaction_text_gradient =
            next_has_interaction_text_gradient || entry.interaction_text_gradient;
        chunk_sheets.push_back(entry.sheet);
        const bool names_param_kf =
            !parameterized_keyframes.empty() &&
            (entry.declares_animation || raw.find("@keyframes") != std::string::npos) &&
            std::any_of(parameterized_keyframes.begin(), parameterized_keyframes.end(),
                        [&](const ParameterizedKeyframeSpec& spec) {
                            return find_css_identifier(raw, spec.name) != std::string::npos;
                        });
        if (names_param_kf) {
            kf_position = chunk_sheets.size();
            kf_tail_plain = true;
        } else if (entry.declares_animation) {
            kf_tail_plain = false;
        }
    }
    cached_style_chunks = std::move(next_cached_style_chunks);
    param_kf_tail_plain = kf_tail_plain;
    const auto with_variants = [&](const Rml::SharedPtr<Rml::StyleSheetContainer>& variants) {
        Sheets sheets = chunk_sheets;
        if (variants)
            sheets.insert(sheets.begin() + static_cast<std::ptrdiff_t>(kf_position), variants);
        return sheets;
    };
    // Unchanged variants keep their sheets without another projection or parse, and ones that
    // only follow the cached ones add a sheet at the tail where that cascades as in their
    // place; the others replace them all.
    bool retains = !param_kf_stale && param_kf_raw == cached_param_kf_raw;
    std::string added_raw;
    if (!retains && !param_kf_stale && kf_tail_plain && !cached_param_kf_raw.empty() &&
        param_kf_raw.starts_with(cached_param_kf_raw)) {
        added_raw = param_kf_raw.substr(cached_param_kf_raw.size());
        retains = true;
    }
    param_kf_stale = false;
    Sheets next_sheets;
    if (!retains) {
        std::string projected = project_sheet(param_kf_raw);
        // Changed metrics may leave the projection as it was.
        if (projected != cached_param_kf_css) {
            cached_param_kf_css = std::move(projected);
            cached_param_kf_sheet = cached_param_kf_css.empty()
                                        ? Rml::SharedPtr<Rml::StyleSheetContainer>{}
                                        : instance_sheet(cached_param_kf_css, true);
            cached_param_kf_added.clear();
        }
    }
    next_sheets = with_variants(cached_param_kf_sheet);
    if (!cached_param_kf_added.empty()) {
        // The sheets added since stay where the document's container holds them when the
        // sheets are otherwise the document's with chunks appended; else they join the
        // variants in their place. With no variants sheet the lists do not show that place:
        // one past the chunks the document holds, after a chunk appended since, joins them too.
        Sheets held = cached_document_sheets;
        std::erase_if(held, [&](const auto& sheet) {
            return std::find(cached_param_kf_added.begin(), cached_param_kf_added.end(), sheet) !=
                   cached_param_kf_added.end();
        });
        if ((cached_param_kf_sheet || kf_position <= held.size()) &&
            held.size() <= next_sheets.size() &&
            std::equal(held.begin(), held.end(), next_sheets.begin())) {
            Sheets extended = cached_document_sheets;
            extended.insert(extended.end(),
                            next_sheets.begin() + static_cast<std::ptrdiff_t>(held.size()),
                            next_sheets.end());
            next_sheets = std::move(extended);
        } else {
            Sheets variants = std::move(cached_param_kf_added);
            cached_param_kf_added.clear();
            if (cached_param_kf_sheet)
                variants.insert(variants.begin(), cached_param_kf_sheet);
            cached_param_kf_sheet = combine_sheets(variants);
            next_sheets = with_variants(cached_param_kf_sheet);
        }
    }
    if (!added_raw.empty())
        next_sheets.push_back(add_kf_variants(std::move(added_raw)));
    cached_param_kf_raw = std::move(param_kf_raw);
    if (next_sheets == cached_document_sheets && document->GetStyleSheetContainer()) {
        projected_style_revision = engine.ui_style_revision;
        return;
    }
    // The document alone holds a container of the last sheets. A container that repeats them,
    // the user-agent sheet and a chunk at least, and appends sheets to them is the one RmlUi
    // extends in place.
    const bool appends = document->GetStyleSheetContainer() &&
                         cached_document_sheets.size() >= 2 &&
                         cached_document_sheets.size() <= next_sheets.size() &&
                         std::equal(cached_document_sheets.begin(), cached_document_sheets.end(),
                                    next_sheets.begin());
    sheet_has_text_gradient = next_has_text_gradient;
    sheet_has_interaction_text_gradient = next_has_interaction_text_gradient;
    invalidate_gradient_text();
    cached_document_sheets = std::move(next_sheets);
    relink(combine_sheets(cached_document_sheets), appends);
    if (!svg_elements.empty())
        svg_style_sheet_dirty = true;
    projected_style_revision = engine.ui_style_revision;
}

void UiRmlRuntime::sync_parameterized_keyframe_attrs(Rml::Element& raw,
                                                     const UiElementRecord& record) {
    if (parameterized_keyframes.empty())
        return;
    std::unordered_map<std::string, std::string> elem_values;
    for (const ParameterizedKeyframeSpec& spec : parameterized_keyframes) {
        read_keyframe_element_vars(record, spec.vars, elem_values);
        const std::string attr_name = "data-bbl-kf-" + spec.name;
        if (elem_values.empty()) {
            if (raw.HasAttribute(attr_name))
                raw.RemoveAttribute(attr_name);
            continue;
        }
        const std::string key = keyframe_variant_key(spec.vars, elem_values);
        if (const auto found = spec.variants.find(key); found != spec.variants.end()) {
            const std::string val = std::to_string(found->second);
            if (raw.GetAttribute<Rml::String>(attr_name, "") != val)
                raw.SetAttribute(attr_name, val);
        } else {
            parameterized_keyframes_dirty = true;
        }
    }
}

UiRmlRuntime::StyleRuleBucketIndex::Bucket
UiRmlRuntime::StyleRuleBucketIndex::bucket_of(const UiStyleRule& rule) {
    switch (rule.selector) {
    case UiStyleSelectorKind::Id:
        return {BucketKind::Id, rule.primary};
    case UiStyleSelectorKind::Class:
    case UiStyleSelectorKind::CompoundClass:
    case UiStyleSelectorKind::TagClass:
    case UiStyleSelectorKind::TagChildClass:
        return {BucketKind::Class, rule.primary};
    case UiStyleSelectorKind::IdDescendantClass:
        return {BucketKind::Class, rule.secondary};
    case UiStyleSelectorKind::ClassDescendantTag:
        return {BucketKind::Tag, js::string_lower(rule.tag)};
    case UiStyleSelectorKind::Sequence:
        break;
    }
    if (!rule.sequence.empty()) {
        const auto& tests = rule.sequence.back().tests;
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Id && !test.name.empty())
                return {BucketKind::Id, test.name};
        }
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Class && !test.name.empty())
                return {BucketKind::Class, test.name};
        }
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Tag && !test.name.empty())
                return {BucketKind::Tag, js::string_lower(test.name)};
        }
    }
    return {};
}

void UiRmlRuntime::StyleRuleBucketIndex::add(const Bucket& bucket, std::size_t index) {
    switch (bucket.kind) {
    case BucketKind::Id:
        by_id[bucket.name].push_back(index);
        return;
    case BucketKind::Class:
        by_class[bucket.name].push_back(index);
        return;
    case BucketKind::Tag:
        by_tag[bucket.name].push_back(index);
        return;
    case BucketKind::Universal:
        universal.push_back(index);
        return;
    }
}

void UiRmlRuntime::StyleRuleBucketIndex::collect_fields(std::string_view id, std::string_view tag,
                                                        std::string_view classes,
                                                        std::vector<std::size_t>& out) const {
    out.clear();
    if (!universal.empty())
        out.insert(out.end(), universal.begin(), universal.end());
    if (!by_id.empty() && !id.empty()) {
        if (const auto it = by_id.find(id); it != by_id.end())
            out.insert(out.end(), it->second.begin(), it->second.end());
    }
    if (!by_tag.empty() && !tag.empty()) {
        char stack_tag[32];
        std::string heap_tag;
        std::string_view lower_view;
        if (tag.size() <= sizeof(stack_tag)) {
            for (std::size_t i = 0; i < tag.size(); ++i) {
                const char c = tag[i];
                stack_tag[i] = (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : c;
            }
            lower_view = std::string_view(stack_tag, tag.size());
        } else {
            heap_tag = js::string_lower(std::string(tag));
            lower_view = heap_tag;
        }
        if (const auto it = by_tag.find(lower_view); it != by_tag.end())
            out.insert(out.end(), it->second.begin(), it->second.end());
    }
    if (!by_class.empty() && !classes.empty()) {
        std::size_t pos = 0;
        while (pos < classes.size()) {
            while (pos < classes.size() && std::isspace(static_cast<unsigned char>(classes[pos]))) {
                ++pos;
            }
            const std::size_t begin = pos;
            while (pos < classes.size() &&
                   !std::isspace(static_cast<unsigned char>(classes[pos]))) {
                ++pos;
            }
            if (begin < pos) {
                const std::string_view cls(classes.data() + begin, pos - begin);
                if (const auto it = by_class.find(cls); it != by_class.end())
                    out.insert(out.end(), it->second.begin(), it->second.end());
            }
        }
    }
    if (out.size() > 1) {
        std::sort(out.begin(), out.end());
        out.erase(std::unique(out.begin(), out.end()), out.end());
    }
}

void UiRmlRuntime::StyleRuleBucketIndex::collect(const Rml::Element& element,
                                                 std::vector<std::size_t>& out) const {
    const Rml::String& id = element.GetId();
    const Rml::String& tag = element.GetTagName();
    const Rml::String classes = by_class.empty() ? Rml::String{} : element.GetClassNames();
    collect_fields(id, tag, classes, out);
}

void UiRmlRuntime::StyleRuleBucketIndex::collect(const UiElementRecord& record,
                                                 std::vector<std::size_t>& out) const {
    std::string_view id;
    if (!by_id.empty()) {
        if (const auto it = record.attributes.find("id"); it != record.attributes.end())
            id = it->second;
    }
    std::string_view classes;
    if (!by_class.empty()) {
        if (const auto it = record.attributes.find("class"); it != record.attributes.end())
            classes = it->second;
    }
    collect_fields(id, record.tag, classes, out);
}

const ResolvedUiStyle& UiRmlRuntime::resolved_style_attribute(UiElementHandle handle,
                                                              const UiElementRecord& record) {
    std::string style;
    const auto append = [&style](std::string_view declaration) {
        if (declaration.empty())
            return;
        if (!style.empty() && style.back() != ';')
            style += ';';
        style += declaration;
    };

    bool source_declares_pointer_events = false;
    Rml::Element* origin = handle.value < projected_elements.size()
                               ? projected_elements[handle.value].element
                               : nullptr;
    if (origin && !cached_private_style_rules.empty()) {
        collect_rule_candidates(private_rule_index, record, *origin, rule_candidates_scratch);
        for (const std::size_t idx : rule_candidates_scratch) {
            const CachedPrivateStyleRule& rule = cached_private_style_rules[idx];
            if (!style_media_matches(rule.orientation, rule.viewport, rule.media))
                continue;
            const bool matched = rule.simple_match.active
                                     ? rule.simple_match.matches(*origin)
                                     : style_rule_matches(origin, rule.rule_order);
            if (!matched)
                continue;
            if (!rule.private_declarations.empty())
                append(rule.private_declarations);
            source_declares_pointer_events =
                source_declares_pointer_events || rule.declares_pointer_events;
        }
    }
    if (const auto inline_style = record.attributes.find("style");
        inline_style != record.attributes.end())
        append(inline_style->second);

    // Only the pass-through overlay needs to opt listeners back in. In a page a
    // listener must not override pointer-events inherited from an ancestor.
    if (ui_scene_overlay(engine) && !source_declares_pointer_events &&
        !record.style_properties.contains("pointer-events") &&
        (has_pointer_listeners(handle, record) || ui_activates_link(record) ||
         ui_activates_label(engine, record))) {
        if (last_css_declaration(style, "pointer-events").empty())
            append("pointer-events:auto;");
    }
    // A negative tabindex keeps an element focusable but out of Tab navigation. An SVG
    // root is one RmlUi stop for itself and its shapes (`ui_svg_next_tab_stop`).
    if (record.svg_namespace && record.tag == "svg") {
        if (ui_svg_next_tab_stop(engine, handle, std::nullopt, 1))
            append("tab-index:auto;");
        else if (ui_tab_order(record))
            append("tab-index:none;");
    } else if (const auto order = ui_tab_order(record); order && record.tag != "canvas")
        append(*order < 0 ? "tab-index:none;" : "tab-index:auto;");
    // Match selectors and synthesize input behavior on every read. Only the
    // conversion of the resulting declaration text is shared between elements.
    static const ResolvedUiStyle empty;
    if (style.empty())
        return empty;
    if (const auto it = projected_style_attributes.find(style);
        it != projected_style_attributes.end())
        return it->second;
    ResolvedUiStyle projected;
    auto& declarations = projected.declarations;
    declarations = project_css(style);
    const bool cacheable = style.size() <= 1024 && declarations.size() <= 4096;
    // Keep layout hints and outside outlines separate from RmlUi's style attribute.
    projected.intrinsic_min_width = take_css_declaration(declarations, "--bbl-intrinsic-min-width");
    if (!projected.intrinsic_min_width.empty())
        has_intrinsic_min_width = true;
    projected.outline = take_css_declaration(declarations, "--bbl-outline");
    projected.outline_offset = take_css_declaration(declarations, "--bbl-outline-offset");
    // Keep changing user-authored CSS from accumulating for the page lifetime.
    if (!cacheable) {
        uncached_style_attribute = std::move(projected);
        return uncached_style_attribute;
    }
    if (projected_style_attributes.size() >= 2048)
        projected_style_attributes.clear();
    return projected_style_attributes.emplace(std::move(style), std::move(projected)).first->second;
}

/**
 * Restores the inline declarations of elements whose inline animations changed: the update
 * that stops an animation removes the inline value of each property it animated, so a
 * declaration written with the change (a transform frozen from the animation) holds again.
 */
bool UiRmlRuntime::restore_stopped_animation_declarations() {
    bool restored = false;
    for (const UiElementHandle handle : std::exchange(animation_changed_elements, {})) {
        Rml::Element* raw =
            handle.value < projected_elements.size() && handle.value < engine.ui_elements.size()
                ? projected_elements[handle.value].element
                : nullptr;
        if (!raw)
            continue;
        const auto& record = engine.ui_elements[handle.value];
        const auto& local = raw->GetLocalStyleProperties();
        for (const auto& name : record.style_property_order) {
            const Rml::PropertyId id = Rml::StyleSheetSpecification::GetPropertyId(name);
            if (id == Rml::PropertyId::Invalid || local.find(id) != local.end())
                continue;
            set_projected_property(handle.value, *raw, name, record.style_properties.at(name));
            restored = true;
        }
    }
    return restored;
}

bool UiRmlRuntime::sync_outlines(bool styles_changed,
                                 const std::vector<UiElementHandle>* dirty_roots,
                                 const std::vector<UiElementHandle>* dirty_self) {
    bool changed = false;
    const auto sync_index = [&](std::uint32_t index) {
        if (index >= projected_elements.size() || index >= engine.ui_elements.size())
            return;
        auto& projected = projected_elements[index];
        auto* parent = projected.element;
        if (!parent)
            return;
        const auto& record = engine.ui_elements[index];
        if (styles_changed) {
            const auto& style =
                resolved_style_attribute(UiElementHandle{index, record.generation}, record);
            projected.outline = style.outline;
            projected.outline_offset = style.outline_offset;
        }
        const auto declaration = [&](const char* name,
                                     const std::string& fallback) -> std::string_view {
            if (!record.style_properties.empty()) {
                const auto it = record.style_properties.find(name);
                if (it != record.style_properties.end() && !it->second.empty())
                    return split_css_important(it->second).first;
            }
            return fallback;
        };
        const auto outline = declaration("--bbl-outline", projected.outline);
        // The surface canvas has host chrome; inline SVG shapes share a focus holder.
        const bool automatic = outline.empty() && engine.ui_focus_visible &&
                               engine.ui_focused_element.value == index && record.tag != "canvas" &&
                               !record.svg_namespace &&
                               ui_is_focus_target(engine, engine.ui_focused_element);
        if (!automatic && outline.empty() && !projected.outline_ring)
            return;
        const float ring_ratio = Rml::ElementUtilities::GetDensityIndependentPixelRatio(parent);
        double width = 0;
        double extent = 0;
        std::string stroke;
        if (automatic) {
            // The light outer band contrasts with dark surfaces. The dark stroke
            // straddles the border edge. The combined width is at least three device pixels.
            const double unit = std::max(3., std::floor(3. * ring_ratio)) / 3.;
            width = std::round(2 * unit) / ring_ratio;
            extent = unit / ring_ratio;
            stroke =
                "solid #101010;box-shadow:0 0 0 " + std::to_string(std::ceil(unit)) + "px #fff";
        } else {
            auto styled = outline.find(" solid ");
            if (styled == std::string_view::npos)
                styled = outline.find(" dashed ");
            if (styled != std::string_view::npos) {
                width = std::strtod(std::string(outline).c_str(), nullptr);
                extent = width;
                stroke = outline.substr(styled + 1);
            }
        }
        // Only the generated ring belongs to this origin. Nested elements
        // retain their own outlines when the ancestor's selector changes.
        if (width <= 0.0) {
            if (auto state = std::move(projected.outline_ring)) {
                if (auto* ring = state->element.get())
                    parent->RemoveChild(ring);
                state->position.set(*parent, Rml::PropertyId::Position, std::nullopt);
                changed = true;
            }
            return;
        }
        if (!projected.outline_ring) {
            projected.outline_ring = std::make_unique<UiOutlineRing>();
            if (std::find(outline_ring_indices.begin(), outline_ring_indices.end(), index) ==
                outline_ring_indices.end())
                outline_ring_indices.push_back(index);
        }
        auto& state = *projected.outline_ring;
        auto* ring = state.element.get();
        const bool ring_created = !ring;
        if (ring_created) {
            auto outline_element = document->CreateElement("bbl-outline");
            outline_element->SetPseudoElement(Rml::Element::PseudoElement::Outline);
            ring = parent->AppendChild(std::move(outline_element));
            state.element = ring->GetObserverPtr();
            changed = true;
        }
        const auto& computed = parent->GetComputedValues();
        if (computed.position() == Rml::Style::Position::Static)
            changed |= state.position.set_string(*parent, "position", "relative");
        const auto offset = declaration("--bbl-outline-offset", projected.outline_offset);
        if (!offset.empty())
            extent += std::strtod(std::string(offset).c_str(), nullptr);
        else if (automatic && ui_is_link(record))
            extent += std::max(1.f, std::floor(ring_ratio)) / ring_ratio;
        const auto inset = [&](const char* side, double border) {
            return std::string(side) + ":" + std::to_string(-extent - border / ring_ratio) + "dp;";
        };
        const std::string ring_style =
            "position:absolute;pointer-events:none;box-sizing:border-box;" +
            inset("top", computed.border_top_width()) +
            inset("right", computed.border_right_width()) +
            inset("bottom", computed.border_bottom_width()) +
            inset("left", computed.border_left_width()) + "border:" + std::to_string(width) +
            "dp " + stroke + ";";
        if (ring_created || state.style != ring_style) {
            ring->SetAttribute("style", ring_style);
            state.style = ring_style;
            changed = true;
        }
        const auto radii = parent->GetRenderBox(Rml::BoxArea::Border).GetBorderRadius();
        constexpr std::array corner_properties{
            Rml::PropertyId::BorderTopLeftRadius, Rml::PropertyId::BorderTopRightRadius,
            Rml::PropertyId::BorderBottomRightRadius, Rml::PropertyId::BorderBottomLeftRadius};
        std::array<Rml::Vector2f, 4> next_radii{};
        for (std::size_t corner = 0; corner < radii.size(); ++corner) {
            next_radii[corner] = Rml::Math::Max(
                radii[corner] + Rml::Vector2f(static_cast<float>(extent) * ring_ratio),
                Rml::Vector2f(0));
        }
        if (ring_created || state.radii != next_radii) {
            // The outline's outer edge follows the border radius by its extent; an inset one
            // (negative offset) cannot round below square.
            for (std::size_t corner = 0; corner < radii.size(); ++corner)
                ring->SetProperty(corner_properties[corner],
                                  Rml::Property(next_radii[corner], Rml::Unit::PX));
            state.radii = next_radii;
            changed = true;
        }
    };
    if (dirty_roots || dirty_self) {
        grow_geometric(outline_visit_scratch, projected_elements.size(), std::uint8_t{0});
        outline_visited_indices.clear();
        const auto visit_one = [&](std::uint32_t idx) {
            if (idx < outline_visit_scratch.size() && !outline_visit_scratch[idx]) {
                outline_visit_scratch[idx] = 1;
                outline_visited_indices.push_back(idx);
                sync_index(idx);
            }
        };
        const auto visit_subtree = [&](const auto& self, std::uint32_t idx) -> void {
            if (idx >= outline_visit_scratch.size() || outline_visit_scratch[idx])
                return;
            outline_visit_scratch[idx] = 1;
            outline_visited_indices.push_back(idx);
            sync_index(idx);
            if (idx >= engine.ui_elements.size())
                return;
            const auto& rec = engine.ui_elements[idx];
            for (const UiElementHandle child : rec.children)
                self(self, child.value);
            for (const UiElementHandle child : rec.markup_children)
                self(self, child.value);
        };
        if (dirty_roots) {
            for (const UiElementHandle root : *dirty_roots) {
                if (is_live(root))
                    visit_subtree(visit_subtree, root.value);
            }
        }
        if (dirty_self) {
            for (const UiElementHandle handle : *dirty_self) {
                if (is_live(handle))
                    visit_one(handle.value);
            }
        }
        if (engine.ui_focused_element.value != invalid_handle)
            visit_one(engine.ui_focused_element.value);
        const std::size_t existing_count = outline_ring_indices.size();
        for (std::size_t i = 0; i < existing_count; ++i)
            visit_one(outline_ring_indices[i]);
        for (const std::uint32_t idx : outline_visited_indices)
            outline_visit_scratch[idx] = 0;
    } else {
        for (const auto index : connected_indices)
            sync_index(index);
    }
    std::erase_if(outline_ring_indices, [&](std::uint32_t idx) {
        return idx >= projected_elements.size() || !projected_elements[idx].outline_ring;
    });
    return changed;
}

bool UiRmlRuntime::sync_transform_origin_element(std::uint32_t index, bool& any_remaining) {
    if (index >= projected_elements.size())
        return false;
    auto& projected = projected_elements[index];
    auto* element = projected.element;
    if (!element)
        return false;
    const Rml::Property* prop = element->GetLocalProperty("--bbl-transform-origin");
    if (!prop) {
        // set_projected_property already clears or overwrites the transform-origin
        // shorthand whenever --bbl-transform-origin is removed.
        projected.resolved_transform_origin.clear();
        projected.cached_transform_origin_raw.clear();
        projected.cached_transform_origin_w = -1.0;
        projected.cached_transform_origin_h = -1.0;
        return false;
    }
    any_remaining = true;
    const std::string raw = prop->ToString();
    if (raw.empty())
        return false;
    const Rml::Vector2f border = element->GetBox().GetSize(Rml::BoxArea::Border);
    const float ratio = Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
    const double box_w = ratio > 0.0f ? static_cast<double>(border.x / ratio) : 0.0;
    const double box_h = ratio > 0.0f ? static_cast<double>(border.y / ratio) : 0.0;
    const double vp_w = viewport_width / density_ratio;
    const double vp_h = viewport_height / density_ratio;
    if (projected.cached_transform_origin_raw == raw &&
        projected.cached_transform_origin_w == box_w &&
        projected.cached_transform_origin_h == box_h &&
        projected.cached_transform_origin_vp_w == vp_w &&
        projected.cached_transform_origin_vp_h == vp_h &&
        projected.cached_transform_origin_font == root_font_size) {
        return false;
    }
    projected.cached_transform_origin_raw = raw;
    projected.cached_transform_origin_w = box_w;
    projected.cached_transform_origin_h = box_h;
    projected.cached_transform_origin_vp_w = vp_w;
    projected.cached_transform_origin_vp_h = vp_h;
    projected.cached_transform_origin_font = root_font_size;
    Rml::StringList tokens;
    Rml::StringUtilities::ExpandString(tokens, raw, ' ', '(', ')', true);
    std::string resolved;
    for (std::size_t i = 0; i < tokens.size(); ++i) {
        if (i > 0)
            resolved += ' ';
        const std::string& token = tokens[i];
        const std::string lower = js::string_lower(token);
        if (lower.starts_with("calc(") || lower.starts_with("min(") ||
            lower.starts_with("max(") || lower.starts_with("clamp(")) {
            const double ref = i == 0 ? box_w : i == 1 ? box_h : 0.0;
            UiLengthMath math(lower, vp_w, vp_h, root_font_size, true);
            resolved += detail::css_serialized_number(math.resolve_against(ref)) + "dp";
        } else {
            resolved += rml_css_density_units(token);
        }
    }
    if (resolved != projected.resolved_transform_origin) {
        projected.resolved_transform_origin = resolved;
        element->SetProperty("transform-origin", resolved);
        return true;
    }
    return false;
}

bool UiRmlRuntime::sync_transform_origins() {
    if (custom_transform_origin_indices.empty())
        return false;
    bool changed = false;
    std::size_t write = 0;
    for (std::size_t read = 0; read < custom_transform_origin_indices.size(); ++read) {
        const std::uint32_t index = custom_transform_origin_indices[read];
        bool keep = false;
        if (index < engine.ui_elements.size() &&
            is_live(UiElementHandle{index, engine.ui_elements[index].generation}) &&
            index < projected_elements.size()) {
            auto& projected = projected_elements[index];
            if (auto* element = projected.element) {
                if (!element->GetOwnerDocument()) {
                    keep = element->GetLocalProperty("--bbl-transform-origin") != nullptr ||
                           !projected.resolved_transform_origin.empty();
                } else {
                    changed = sync_transform_origin_element(index, keep) || changed;
                }
            }
        }
        if (keep) {
            custom_transform_origin_indices[write++] = index;
        } else if (index < in_custom_transform_origin.size()) {
            in_custom_transform_origin[index] = 0;
        }
    }
    custom_transform_origin_indices.resize(write);
    return changed;
}

bool UiRmlRuntime::sync_transform_origins_for_ancestors(UiElementHandle target) {
    if (custom_transform_origin_indices.empty() || target.value >= engine.ui_elements.size())
        return false;
    bool changed = false;
    bool unused_remaining = false;
    UiElementHandle cur = target;
    for (std::size_t depth = 0;
         depth < engine.ui_elements.size() && cur.value != invalid_handle &&
         cur.value < engine.ui_elements.size();
         ++depth) {
        if (cur.value < in_custom_transform_origin.size() &&
            in_custom_transform_origin[cur.value] && cur.value < projected_elements.size()) {
            // `transform-origin` only affects layout metrics when the ancestor declares a local
            // transform; non-targeted updates still sync all custom origins before paint.
            if (auto* el = projected_elements[cur.value].element;
                el && el->GetComputedValues().has_local_transform()) {
                changed = sync_transform_origin_element(cur.value, unused_remaining) || changed;
            }
        }
        cur = engine.ui_elements[cur.value].parent;
    }
    return changed;
}

void UiRmlRuntime::update_intrinsic_widths() {
    if (!has_intrinsic_min_width || intrinsic_min_width_indices.empty()) {
        has_intrinsic_min_width = false;
        any_intrinsic_dirty = false;
        return;
    }
    struct IntrinsicChild {
        Rml::Element* element = nullptr;
        std::string width;
    };
    struct IntrinsicParent {
        Rml::Element* element = nullptr;
        UiElementHandle handle{};
        std::string minimum;
        std::vector<IntrinsicChild> children;
    };

    bool cleared_width = false;
    std::size_t write = 0;
    for (std::size_t read = 0; read < intrinsic_min_width_indices.size(); ++read) {
        const std::uint32_t index = intrinsic_min_width_indices[read];
        bool keep = false;
        if (index < engine.ui_elements.size() && index < projected_elements.size() &&
            is_live(UiElementHandle{index, engine.ui_elements[index].generation})) {
            ProjectedUiElement& projected = projected_elements[index];
            if (projected.element) {
                if (projected.intrinsic_width.applied && projected.element->IsDisplayed()) {
                    projected.intrinsic_width.set(*projected.element, Rml::PropertyId::Width,
                                                  std::nullopt);
                    cleared_width = true;
                }
                keep = !projected.intrinsic_min_width.empty() || projected.intrinsic_width.applied;
            }
        }
        if (keep) {
            intrinsic_min_width_indices[write++] = index;
        } else if (index < in_intrinsic_min_width.size()) {
            in_intrinsic_min_width[index] = 0;
        }
    }
    intrinsic_min_width_indices.resize(write);
    any_intrinsic_dirty = false;
    if (cleared_width)
        context->Update(false);

    bool any_intrinsic_present = false;
    std::vector<IntrinsicParent> parents;
    for (const std::uint32_t index : intrinsic_min_width_indices) {
        if (index >= reachable_scratch.size() || !reachable_scratch[index])
            continue;
        ProjectedUiElement& projected = projected_elements[index];
        if (!projected.element || projected.intrinsic_min_width.empty()) {
            continue;
        }
        any_intrinsic_present = true;
        if (!projected.element->IsDisplayed()) {
            continue;
        }
        if (!projected.element->GetComputedValues().width_auto()) {
            continue;
        }
        IntrinsicParent parent{projected.element,
                               UiElementHandle{index, engine.ui_elements[index].generation},
                               projected.intrinsic_min_width,
                               {}};
        for (const UiElementHandle child_handle : engine.ui_elements[index].children) {
            if (child_handle.value >= projected_elements.size() ||
                !handle_at(projected_elements, child_handle).element) {
                continue;
            }
            Rml::Element* child = handle_at(projected_elements, child_handle).element;
            const Rml::Style::ComputedValues& computed = child->GetComputedValues();
            if (is_inline_level(computed.display()) &&
                computed.width().type == Rml::Style::Width::Percentage &&
                computed.position() != Rml::Style::Position::Absolute &&
                computed.position() != Rml::Style::Position::Fixed) {
                const auto& child_style =
                    handle_at(projected_elements, child_handle).resolved_style;
                std::string width(last_css_declaration(child_style, "width"));
                const UiElementRecord& child_record = handle_at(engine.ui_elements, child_handle);
                if (const auto dynamic_width = child_record.style_properties.find("width");
                    dynamic_width != child_record.style_properties.end()) {
                    width = project_css(css_declared_value(dynamic_width->second));
                }
                parent.children.push_back({child, std::move(width)});
            }
        }
        if (!parent.children.empty()) {
            parents.push_back(std::move(parent));
        }
    }
    if (!any_intrinsic_present && !cleared_width)
        has_intrinsic_min_width = false;
    if (parents.empty())
        return;

    // CSS max-content sizing treats percentage widths as auto when the
    // containing block is itself shrink-to-fit. RmlUi exposes no intrinsic
    // measurement API, so perform the equivalent bounded layout pass.
    for (IntrinsicParent& parent : parents) {
        handle_at(projected_elements, parent.handle)
            .intrinsic_width.set_string(*parent.element, "width", parent.minimum);
        for (const IntrinsicChild& child : parent.children) {
            child.element->SetProperty("width", "auto");
        }
    }
    context->Update();

    for (IntrinsicParent& parent : parents) {
        float max_content_width = parent.element->GetBox().GetSize(Rml::BoxArea::Content).x;
        float inline_run_width = 0.0f;

        for (const UiElementHandle child_handle :
             handle_at(engine.ui_elements, parent.handle).children) {
            if (child_handle.value >= projected_elements.size() ||
                !handle_at(projected_elements, child_handle).element) {
                continue;
            }
            Rml::Element* child = handle_at(projected_elements, child_handle).element;
            const Rml::Style::ComputedValues& computed = child->GetComputedValues();
            if (computed.display() == Rml::Style::Display::None ||
                computed.position() == Rml::Style::Position::Absolute ||
                computed.position() == Rml::Style::Position::Fixed) {
                continue;
            }
            const Rml::Box& box = child->GetBox();
            const float outer_width = box.GetSize(Rml::BoxArea::Border).x +
                                      box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Left) +
                                      box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Right);
            if (is_inline_level(computed.display())) {
                inline_run_width += outer_width;
            } else {
                max_content_width =
                    std::max(max_content_width, std::max(inline_run_width, outer_width));
                inline_run_width = 0.0f;
            }
        }
        max_content_width = std::max(max_content_width, inline_run_width);
        handle_at(projected_elements, parent.handle)
            .intrinsic_width.set_string(*parent.element, "width",
                                        std::to_string(max_content_width) + "px");

        for (const IntrinsicChild& child : parent.children) {
            if (child.width.empty()) {
                child.element->RemoveProperty("width");
            } else {
                child.element->SetProperty("width", child.width);
            }
        }
    }
    context->Update();
}

bool UiRmlRuntime::refresh_gradient_text() {
    const bool full = gradient_text_full_dirty;
    if (!full && gradient_text_dirty_subtrees.empty() && gradient_text_dirty_self.empty())
        return false;
    gradient_text_full_dirty = false;
    auto dirty_subtrees = std::exchange(gradient_text_dirty_subtrees, {});
    auto dirty_self = std::exchange(gradient_text_dirty_self, {});
    if (!sheet_has_text_gradient && !inline_has_text_gradient && gradient_text.empty() &&
        gradient_text_hosts.empty())
        return false;
    bool mutated = false;
    const auto process_one = [&](Rml::Element* element,
                                 std::unordered_map<Rml::Element*, Rml::ObserverPtr<Rml::Element>>&
                                     hosts_out,
                                 std::vector<ProjectedGradientText>& out) {
        const Rml::Property* prop = element->GetLocalProperty(gradient_property_id)
                                        ? element->GetProperty(gradient_property_id)
                                        : nullptr;
        const bool had_host = gradient_text_hosts.contains(element);
        if (!prop && !had_host)
            return;
        const Rml::String palette = prop ? prop->Get<Rml::String>() : Rml::String{};
        ProjectedGradientText projected;
        projected.element = element->GetObserverPtr();
        projected.gradient_text_colors = gradient_text_colors(palette);
        const bool enabled = projected.gradient_text_colors.size() > 1;
        bool has_run = false;
        for (int index = 0; index < element->GetNumChildren(); ++index) {
            Rml::Element* child = element->GetChild(index);
            if (enabled) {
                if (const auto* text = rmlui_dynamic_cast<Rml::ElementText*>(child)) {
                    const std::string value = text->GetText();
                    auto run = document->CreateElement("bbl-gradient-run");
                    for (const std::string& character : js::string_characters(value)) {
                        auto glyph = document->CreateElement("bbl-gradient-glyph");
                        // An isolated whitespace-only inline box otherwise
                        // collapses to nothing between adjacent glyph boxes.
                        glyph->AppendChild(
                            document->CreateTextNode(character == " " ? "\xC2\xA0" : character));
                        run->AppendChild(std::move(glyph));
                    }
                    child = run.get();
                    element->ReplaceChild(std::move(run), element->GetChild(index));
                    mutated = true;
                }
            }
            if (child->GetTagName() != "bbl-gradient-run")
                continue;
            has_run = true;
            for (int glyph_index = 0; glyph_index < child->GetNumChildren(); ++glyph_index) {
                Rml::Element* glyph = child->GetChild(glyph_index);
                if (enabled)
                    projected.gradient_text_elements.push_back(glyph);
                else {
                    glyph->RemoveProperty("color");
                    mutated = true;
                }
            }
        }
        if (has_run)
            hosts_out.emplace(element, element->GetObserverPtr());
        if (!projected.gradient_text_elements.empty()) {
            const Rml::Property* scale_prop = element->GetProperty(gradient_scale_property_id);
            const Rml::String scale_value =
                scale_prop ? scale_prop->Get<Rml::String>() : Rml::String{};
            char* end = nullptr;
            const double scale = std::strtod(scale_value.c_str(), &end);
            projected.scale = end != scale_value.c_str() && scale > 0.0 ? scale / 100.0 : 1.0;
            projected.rendered_colors.resize(projected.gradient_text_elements.size(),
                                             invalid_handle);
            projected.rendered_positions.resize(projected.gradient_text_elements.size());
            projected.rendered_half_extents.resize(projected.gradient_text_elements.size());
            out.push_back(std::move(projected));
        }
    };

    if (full) {
        gradient_text.clear();
        std::unordered_map<Rml::Element*, Rml::ObserverPtr<Rml::Element>> next_hosts;
        const auto visit = [&](const auto& self, Rml::Element* element) -> void {
            if (!element || element->GetTagName().starts_with("bbl-gradient-"))
                return;
            process_one(element, next_hosts, gradient_text);
            for (int index = 0; index < element->GetNumChildren(); ++index)
                self(self, element->GetChild(index));
        };
        visit(visit, document);
        gradient_text_hosts = std::move(next_hosts);
        return mutated;
    }

    std::unordered_set<Rml::Element*> visited;
    std::vector<ProjectedGradientText> updated_entries;
    std::unordered_map<Rml::Element*, Rml::ObserverPtr<Rml::Element>> updated_hosts;
    const auto visit_one = [&](Rml::Element* element) {
        if (!element || element->GetTagName().starts_with("bbl-gradient-") ||
            !visited.insert(element).second)
            return;
        process_one(element, updated_hosts, updated_entries);
    };
    const auto visit_subtree = [&](const auto& self, Rml::Element* element) -> void {
        if (!element || element->GetTagName().starts_with("bbl-gradient-") ||
            !visited.insert(element).second)
            return;
        process_one(element, updated_hosts, updated_entries);
        for (int index = 0; index < element->GetNumChildren(); ++index)
            self(self, element->GetChild(index));
    };
    for (const UiElementHandle root : dirty_subtrees) {
        if (root.value < projected_elements.size() && projected_elements[root.value].element)
            visit_subtree(visit_subtree, projected_elements[root.value].element);
    }
    for (const UiElementHandle handle : dirty_self) {
        if (handle.value < projected_elements.size() && projected_elements[handle.value].element)
            visit_one(projected_elements[handle.value].element);
    }
    std::vector<Rml::Element*> live_hosts;
    live_hosts.reserve(gradient_text_hosts.size());
    for (const auto& [ptr, obs] : gradient_text_hosts) {
        if (Rml::Element* el = obs.get())
            live_hosts.push_back(el);
    }
    for (Rml::Element* host : live_hosts)
        visit_one(host);
    std::erase_if(gradient_text, [&](const ProjectedGradientText& entry) {
        Rml::Element* el = entry.element.get();
        return !el || visited.contains(el);
    });
    for (auto& entry : updated_entries)
        gradient_text.push_back(std::move(entry));
    std::erase_if(gradient_text_hosts, [&](const auto& kv) {
        return !kv.second || visited.contains(kv.first);
    });
    for (auto& [ptr, obs] : updated_hosts)
        gradient_text_hosts.emplace(ptr, obs);
    return mutated;
}

bool UiRmlRuntime::update_gradient_text() {
    bool changed = false;
    for (ProjectedGradientText& projected : gradient_text) {
        Rml::Element* host = projected.element.get();
        const std::size_t glyph_count = projected.gradient_text_elements.size();
        const std::size_t color_count = projected.gradient_text_colors.size();
        if (!host || glyph_count == 0 || color_count < 2)
            continue;
        const auto origin = host->GetAbsoluteOffset(Rml::BoxArea::Border);
        const double width =
            std::max(1.0f, host->GetBox().GetSize(Rml::BoxArea::Border).x);
        // The image spans `scale` box widths; its horizontal position, animated as authored,
        // places its left edge at a percentage of the box width less its own (CSS Backgrounds 3).
        const Rml::Property* offset = host->GetProperty("bbl-background-position-x");
        if (!Rml::Any(offset->unit & Rml::Unit::NUMBER_LENGTH_PERCENT))
            throw std::runtime_error("Gradient text represents a length or percentage "
                                     "background position, not: " +
                                     offset->ToString());
        const double image_left = host->ResolveNumericValue(
            offset->GetNumericValue(), static_cast<float>(width * (1.0 - projected.scale)));
        const double phase = -image_left / (width * projected.scale);
        const bool shifted = phase != 0.0;
        const auto sample_palette = [color_count, &projected](double position) {
            position = std::clamp(position, 0.0, 1.0);
            const double palette_position = position * static_cast<double>(color_count - 1);
            const std::size_t left =
                std::min(static_cast<std::size_t>(palette_position), color_count - 2);
            const double amount = palette_position - left;
            const GradientTextColor& a = projected.gradient_text_colors[left];
            const GradientTextColor& b = projected.gradient_text_colors[left + 1];
            return GradientTextColor{a.red + (b.red - a.red) * amount,
                                     a.green + (b.green - a.green) * amount,
                                     a.blue + (b.blue - a.blue) * amount};
        };
        for (std::size_t index = 0; index < glyph_count; ++index) {
            Rml::Element& glyph = *projected.gradient_text_elements[index];
            const double glyph_width = glyph.GetBox().GetSize(Rml::BoxArea::Border).x;
            const double glyph_position =
                (glyph.GetAbsoluteOffset(Rml::BoxArea::Border).x - origin.x + glyph_width * 0.5) /
                width / projected.scale;
            // One Rml glyph cannot carry a clipped gradient. Average a
            // few samples across its visual interval rather than taking
            // a single high-saturation point from the palette.
            GradientTextColor average{};
            constexpr int sample_count = 5;
            const double half_extent = glyph_width * 0.5 / width / projected.scale;
            if (projected.rendered_phase == phase &&
                projected.rendered_colors[index] != invalid_handle &&
                projected.rendered_positions[index] == glyph_position &&
                projected.rendered_half_extents[index] == half_extent) {
                continue;
            }
            projected.rendered_positions[index] = glyph_position;
            projected.rendered_half_extents[index] = half_extent;
            for (int sample = 0; sample < sample_count; ++sample) {
                const double across =
                    static_cast<double>(sample) / static_cast<double>(sample_count - 1) * 2.0 - 1.0;
                double position = glyph_position + phase + across * half_extent;
                // A shifted image repeats.
                if (shifted)
                    position -= std::floor(position);
                const GradientTextColor color = sample_palette(position);
                average.red += color.red / sample_count;
                average.green += color.green / sample_count;
                average.blue += color.blue / sample_count;
            }
            const auto channel = [](double value) {
                return static_cast<unsigned>(std::clamp(std::lround(value), 0l, 255l));
            };
            const std::uint32_t red = channel(average.red);
            const std::uint32_t green = channel(average.green);
            const std::uint32_t blue = channel(average.blue);
            const std::uint32_t packed = (red << 16) | (green << 8) | blue;
            if (projected.rendered_colors[index] == packed)
                continue;
            projected.rendered_colors[index] = packed;
            char color[8]{};
            std::snprintf(color, sizeof(color), "#%02x%02x%02x", red, green, blue);
            projected.gradient_text_elements[index]->SetProperty("color", color);
            changed = true;
        }
        projected.rendered_phase = phase;
    }
    return changed;
}

} // namespace pal
} // namespace bbl
