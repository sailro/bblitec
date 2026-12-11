#include "pal_ui_rml_internal.hpp"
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

void replace_css_identifier(std::string& text, std::string_view identifier,
                            std::string_view replacement) {
    std::size_t position = 0;
    while ((position = text.find(identifier, position)) != std::string::npos) {
        const bool starts_identifier = position > 0 && css_identifier_character(text[position - 1]);
        const std::size_t end = position + identifier.size();
        const bool continues_identifier = end < text.size() && css_identifier_character(text[end]);
        if (starts_identifier || continues_identifier) {
            position = end;
            continue;
        }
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

std::string rml_css_grid_baseline_fallback(std::string_view declarations) {
    // RmlUi's grid formatter refuses `baseline` alignment on grid containers;
    // degrade only grid rules' `baseline` alignment to `flex-start` while
    // leaving flex `align-items: baseline` intact.
    bool is_grid = false;
    bool has_baseline = false;
    for_each_css_declaration(
        declarations,
        [&](std::string_view declaration, std::size_t) {
            const auto colon = declaration.find(':');
            if (colon == std::string_view::npos)
                return;
            const auto name = trim_css_token(declaration.substr(0, colon));
            const auto [declared, _] = split_css_important(declaration.substr(colon + 1));
            const auto value = trim_css_token(declared);
            if (ascii_iequals(name, "display") &&
                (ascii_iequals(value, "grid") || ascii_iequals(value, "inline-grid"))) {
                is_grid = true;
            } else if ((ascii_iequals(name, "align-items") ||
                        ascii_iequals(name, "justify-items") || ascii_iequals(name, "align-self") ||
                        ascii_iequals(name, "justify-self")) &&
                       ascii_iequals(value, "baseline")) {
                has_baseline = true;
            }
        },
        false);
    if (!is_grid || !has_baseline)
        return std::string(declarations);
    std::string result;
    result.reserve(declarations.size());
    std::size_t copied = 0;
    for_each_css_declaration(
        declarations,
        [&](std::string_view declaration, std::size_t end) {
            const auto colon = declaration.find(':');
            if (colon == std::string_view::npos)
                return;
            const auto name = trim_css_token(declaration.substr(0, colon));
            if (!ascii_iequals(name, "align-items") && !ascii_iequals(name, "justify-items") &&
                !ascii_iequals(name, "align-self") && !ascii_iequals(name, "justify-self"))
                return;
            const auto [declared, important] = split_css_important(declaration.substr(colon + 1));
            if (!ascii_iequals(trim_css_token(declared), "baseline"))
                return;
            const std::size_t start =
                static_cast<std::size_t>(declaration.data() - declarations.data());
            result.append(declarations.substr(copied, start - copied));
            result += name;
            result += ":flex-start";
            if (important)
                result += " !important";
            copied = end;
        },
        false);
    result.append(declarations.substr(copied));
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

    Rml::SharedPtr<Rml::Filter> resolve(Rml::Element& element) const {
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
        auto filter = original.InstanceFilter(name, properties);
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
    result.private_declarations = filter_private_ui_declarations(style, true);
    result.public_declarations = filter_private_ui_declarations(style, false);
    std::string public_probe = result.public_declarations;
    result.declares_pointer_events = !take_css_declaration(public_probe, "pointer-events").empty();
    const std::string declared_width =
        js::string_lower(take_css_declaration(public_probe, "width"));
    if ((declared_width == "max-content" || declared_width == "fit-content") &&
        result.private_declarations.find("--bbl-intrinsic-min-width") == std::string::npos) {
        if (!result.private_declarations.empty() && result.private_declarations.back() != ';')
            result.private_declarations += ';';
        result.private_declarations += "--bbl-intrinsic-min-width:max-content;";
    }
    return result;
}

std::string take_intrinsic_min_width(std::string& style) {
    return take_css_declaration(style, "--bbl-intrinsic-min-width");
}

void take_projected_outlines(std::string& style) {
    // Outside outlines are projected after layout, without altering the box.
    take_css_declaration(style, "--bbl-outline");
    take_css_declaration(style, "--bbl-outline-offset");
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

void UiRmlRuntime::set_projected_property(Rml::Element& element, const std::string& name,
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
            has_custom_transform_origin = true;
            if (important)
                set_important_inline_property(element, "--bbl-transform-origin", projected_origin);
            else
                element.SetInlineProperty("--bbl-transform-origin", projected_origin);
            return;
        }
        element.RemoveProperty("--bbl-transform-origin");
    }
    const bool checked = name == "float" || name == "clear" || name == "object-fit" ||
                         name == "filter" || name == "overflow-wrap" || name == "word-break" ||
                         name == "flex" || name.starts_with("flex-") || name == "align-self" ||
                         name == "align-content" || name == "row-gap" || name == "column-gap" ||
                         name.starts_with("padding-") || name == "margin-left" ||
                         name == "margin-right" || name == "box-shadow" || name == "accent-color" ||
                         name == "color-scheme" || name == "text-decoration" || name == "order";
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
        sync_style_sheet(true);
        sync_tree();
        for (std::size_t index = 0; index < projected_elements.size(); ++index) {
            auto* element = projected_elements[index].element;
            if (!element)
                continue;
            const auto& record = engine.ui_elements[index];
            for (const auto& name : record.style_property_order)
                set_projected_property(*element, name, record.style_properties.at(name));
        }
        context->Update();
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

void UiRmlRuntime::sync_style_sheet(bool viewport_changed) {
    if (!viewport_changed && projected_style_revision == engine.ui_style_revision &&
        document->GetStyleSheetContainer())
        return;
    parameterized_keyframes_dirty = false;
    // Browser user-agent defaults belong below author rules, in the
    // user-agent origin revert rolls back to. Keeping them in this cascade
    // rather than on each element also lets :hover and media rules
    // participate in the ordinary RmlUi cascade.
    std::string user_agent(ui_user_agent_css);
    user_agent +=
        "html{width:100%;height:100%;font-family:initial;font-size:initial;line-height:initial;"
        "pointer-events:none;}head{display:none;}body{display:block;height:100%;}\n";
    user_agent = project_css(std::move(user_agent));
    std::string source;
    std::vector<Rml::String> selectors;
    std::vector<MediaTheme> themes;
    std::vector<CachedPrivateStyleRule> private_rules_cache;
    std::vector<const UiStyleRule*> private_rule_sources;
    std::vector<CachedGeneratedRule> generated_rules_cache;
    std::vector<const UiStyleRule*> generated_rule_sources;
    std::vector<ActiveStyleRuleRef> element_rules_cache;
    std::vector<const UiStyleRule*> element_rule_sources;
    bool any_private_state_rule = false;
    bool any_generated_state_rule = false;
    const auto rule_uses_interaction_state = [](const UiStyleRule& rule) {
        if (rule.hover || rule.active || rule.focus_visible)
            return true;
        for (const auto kind :
             {UiSelectorTestKind::Hover, UiSelectorTestKind::Active, UiSelectorTestKind::Focus,
              UiSelectorTestKind::FocusVisible, UiSelectorTestKind::FocusWithin,
              UiSelectorTestKind::Disabled, UiSelectorTestKind::Checked}) {
            if (ui_selector_uses_test(rule.sequence, kind))
                return true;
        }
        return false;
    };
    std::unordered_set<std::string> selector_attrs;
    const auto collect_selector_attrs =
        [&selector_attrs](const auto& self, const std::vector<UiSelectorStep>& steps) -> void {
        for (const UiSelectorStep& step : steps) {
            for (const UiSelectorTest& test : step.tests) {
                if ((test.kind == UiSelectorTestKind::Attribute ||
                     test.kind == UiSelectorTestKind::Equals) &&
                    !test.name.empty()) {
                    selector_attrs.insert(js::string_lower(test.name));
                }
                for (const auto& alt : test.alternatives)
                    self(self, alt);
            }
        }
    };
    std::vector<std::string> animation_declarations;
    observes_focus_within = false;
    observes_generated_content = false;
    focus_within_revision = std::numeric_limits<std::uint64_t>::max();
    std::size_t rule_order = 0;
    const auto append_rule = [&source, &selectors, &themes, &private_rules_cache,
                              &private_rule_sources, &generated_rules_cache,
                              &generated_rule_sources, &element_rules_cache, &element_rule_sources,
                              &any_private_state_rule, &any_generated_state_rule,
                              &rule_uses_interaction_state, &animation_declarations,
                              &collect_selector_attrs, &rule_order,
                              this](std::uint32_t style_elem_index, std::size_t rule_index,
                                    const UiStyleRule& rule) {
        const std::size_t order = rule_order++;
        selectors.push_back(ui_style_rule_selector(rule, true));
        collect_selector_attrs(collect_selector_attrs, rule.sequence);
        if (rule.generated == UiGeneratedPart::None && rule.range == UiRangePart::None &&
            rule.scrollbar == UiScrollbarPart::None) {
            element_rules_cache.push_back({style_elem_index, rule_index, order});
            element_rule_sources.push_back(&rule);
        }
        auto theme = std::find_if(themes.begin(), themes.end(), [&](const auto& candidate) {
            return candidate.condition == rule.media;
        });
        if (!rule.media.empty() && theme == themes.end())
            theme = themes.insert(themes.end(),
                                  {rule.media, "bbl-media-" + std::to_string(themes.size())});
        observes_focus_within =
            observes_focus_within ||
            ui_selector_uses_test(rule.sequence, UiSelectorTestKind::FocusWithin);
        observes_generated_content = observes_generated_content || rule.content.has_value();
        std::string public_declarations;
        if (rule.generated != UiGeneratedPart::None) {
            std::string declarations = filter_private_ui_declarations(rule.style, true);
            const bool abs_inline =
                !take_css_declaration(declarations, "--bbl-absolute-inline").empty();
            if (rule.content || abs_inline) {
                const bool uses_state = rule_uses_interaction_state(rule);
                any_generated_state_rule = any_generated_state_rule || uses_state;
                generated_rules_cache.push_back(
                    {order, ui_style_rule_specificity(rule), rule.generated, rule.content,
                     abs_inline, uses_state, rule.orientation, rule.viewport, rule.media});
                generated_rule_sources.push_back(&rule);
            }
            public_declarations = filter_private_ui_declarations(rule.style, false);
        } else if (rule.range == UiRangePart::None && rule.scrollbar == UiScrollbarPart::None) {
            ProjectedUiStyleSource projected_source = project_ui_style_source(rule.style);
            public_declarations = std::move(projected_source.public_declarations);
            if (!projected_source.private_declarations.empty() ||
                projected_source.declares_pointer_events) {
                const bool uses_state = rule_uses_interaction_state(rule);
                any_private_state_rule = any_private_state_rule || uses_state;
                private_rules_cache.push_back({order, ui_style_rule_specificity(rule),
                                               std::move(projected_source.private_declarations),
                                               projected_source.declares_pointer_events, uses_state,
                                               rule.orientation, rule.viewport, rule.media});
                private_rule_sources.push_back(&rule);
            }
        } else {
            public_declarations = filter_private_ui_declarations(rule.style, false);
        }
        const std::string public_style =
            rml_css_grid_baseline_fallback(std::move(public_declarations));
        require_parsed_motion(public_style);
        if (public_style.find("animation:") != std::string::npos ||
            public_style.find("animation :") != std::string::npos) {
            for_each_css_declaration(public_style, [&](std::string_view decl) {
                const std::size_t colon = decl.find(':');
                if (colon == std::string_view::npos)
                    return;
                const std::string_view prop = trim_css_token(decl.substr(0, colon));
                if (ascii_iequals(prop, "animation")) {
                    animation_declarations.emplace_back(trim_css_token(decl.substr(colon + 1)));
                }
            });
        }
        // Empty conditional nodes still register thresholds used by native
        // presentation adaptations and content-only generated parts.
        if (public_style.empty() && rule.container_max_width < 0.0)
            return;
        std::vector<std::string> conditions;
        for (const auto& [feature, bound] : ui_viewport_features)
            if (rule.viewport.*bound >= 0.0)
                conditions.push_back("(" + std::string(feature) + ":" +
                                     std::to_string(rule.viewport.*bound) + "px)");
        if (!rule.media.empty())
            conditions.push_back("(theme:" + theme->name + ")");
        if (rule.orientation != UiOrientation::Any)
            conditions.push_back(
                std::string("(orientation:") +
                (rule.orientation == UiOrientation::Portrait ? "portrait" : "landscape") + ")");
        const bool media = !conditions.empty();
        for (std::size_t index = 0; index < conditions.size(); ++index)
            source += (index ? " and " : "@media ") + conditions[index];
        if (media)
            source += "{";
        source += ui_style_rule_selector(rule);
        source += "{";
        source += public_style;
        source += "}";
        if (media)
            source += "}";
        source += "\n";
    };
    for_each_active_style_rule(append_rule);
    std::vector<std::size_t> private_order(private_rules_cache.size());
    std::iota(private_order.begin(), private_order.end(), std::size_t{0});
    std::stable_sort(private_order.begin(), private_order.end(), [&](std::size_t a, std::size_t b) {
        const auto& left = private_rules_cache[a];
        const auto& right = private_rules_cache[b];
        if (left.specificity != right.specificity)
            return left.specificity < right.specificity;
        return left.rule_order < right.rule_order;
    });
    cached_private_style_rules.clear();
    cached_private_style_rules.reserve(private_order.size());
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
        cached_private_style_rules.push_back(std::move(private_rules_cache[orig]));
        private_rule_index.add(*private_rule_sources[orig], sorted_idx);
    }
    any_private_rule_uses_interaction_state = any_private_state_rule;
    any_private_rule_uses_has = any_private_has;
    any_private_rule_uses_sibling = any_private_sibling;
    private_style_rules_dirty = true;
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
    style_selectors.set(selectors);
    if (themes != media_themes) {
        media_themes = std::move(themes);
        media_themes_changed = true;
    }
    std::string keyframes_raw;
    for_each_active_style_element([&keyframes_raw](std::uint32_t, const UiElementRecord& record) {
        keyframes_raw += record.style_keyframes;
    });
    source += keyframes_raw;

    // RmlUi parses `@keyframes` at stylesheet load time and cannot resolve element-local
    // `var(--...)` inside keyframe rules. Specialize any `@keyframes` block referencing
    // custom properties per distinct custom-property tuple present on elements.
    std::vector<ParameterizedKeyframeSpec> next_param_kf;
    if (keyframes_raw.find("var(--") != std::string::npos) {
        const auto substitute_vars =
            [](const std::string& body,
               const std::unordered_map<std::string, std::string>& values) {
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
            spec.vars = std::move(vars);
            std::unordered_map<std::string, std::string> elem_values;
            for (const UiElementRecord& elem : engine.ui_elements) {
                if (elem.retired)
                    continue;
                read_keyframe_element_vars(elem, spec.vars, elem_values);
                if (elem_values.empty())
                    continue;
                std::string key = keyframe_variant_key(spec.vars, elem_values);
                if (spec.variants.contains(key))
                    continue;
                const std::size_t variant_id = spec.variants.size();
                spec.variants.emplace(std::move(key), variant_id);
                const std::string specialized_name =
                    kf_name + "__bbl_" + std::to_string(variant_id);
                const std::string substituted_body = substitute_vars(body, elem_values);
                source += "@keyframes " + specialized_name + "{" + substituted_body + "}\n";
                std::string rewritten_anim = matching_anim;
                replace_all(rewritten_anim, kf_name, specialized_name);
                source += "[data-bbl-kf-" + kf_name + "=\"" + std::to_string(variant_id) +
                          "\"]{animation:" + rewritten_anim + ";}\n";
            }
            if (!spec.variants.empty())
                next_param_kf.push_back(std::move(spec));
        }
    }
    parameterized_keyframes = std::move(next_param_kf);
    source = project_css(std::move(source));
    if (user_agent + source == projected_style_sheet_source && document->GetStyleSheetContainer()) {
        projected_style_revision = engine.ui_style_revision;
        return;
    }
    projected_style_sheet_source = user_agent + source;
    sheet_has_text_gradient = source.find("bbl-text-gradient") != std::string::npos;
    sheet_has_interaction_text_gradient = false;
    if (sheet_has_text_gradient) {
        std::size_t pos = 0;
        while ((pos = source.find("bbl-text-gradient", pos)) != std::string::npos) {
            const std::size_t open = source.rfind('{', pos);
            if (open != std::string::npos) {
                const std::size_t prev = source.rfind('}', open);
                const std::size_t start = prev == std::string::npos ? 0 : prev + 1;
                const std::string_view selector(source.data() + start, open - start);
                if (selector.find(":hover") != std::string_view::npos ||
                    selector.find(":active") != std::string_view::npos ||
                    selector.find(":focus") != std::string_view::npos ||
                    selector.find(":checked") != std::string_view::npos) {
                    sheet_has_interaction_text_gradient = true;
                    break;
                }
            }
            pos += 17;
        }
    }
    invalidate_gradient_text();
    auto style_sheet = Rml::Factory::InstanceStyleSheetString(user_agent);
    auto author = source.empty() ? nullptr : Rml::Factory::InstanceStyleSheetString(source);
    if (!style_sheet || (!source.empty() && !author)) {
        throw std::runtime_error("RmlUi could not create the retained UI stylesheet.");
    }
    style_sheet->SetUserAgentOrigin();
    if (author)
        style_sheet = style_sheet->CombineStyleSheetContainer(*author);
    document->SetStyleSheetContainer(std::move(style_sheet));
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

void UiRmlRuntime::StyleRuleBucketIndex::add(const UiStyleRule& rule, std::size_t index) {
    switch (rule.selector) {
    case UiStyleSelectorKind::Id:
        by_id[rule.primary].push_back(index);
        return;
    case UiStyleSelectorKind::Class:
    case UiStyleSelectorKind::CompoundClass:
    case UiStyleSelectorKind::TagClass:
    case UiStyleSelectorKind::TagChildClass:
        by_class[rule.primary].push_back(index);
        return;
    case UiStyleSelectorKind::IdDescendantClass:
        by_class[rule.secondary].push_back(index);
        return;
    case UiStyleSelectorKind::ClassDescendantTag:
        by_tag[js::string_lower(rule.tag)].push_back(index);
        return;
    case UiStyleSelectorKind::Sequence:
        break;
    }
    if (!rule.sequence.empty()) {
        const auto& tests = rule.sequence.back().tests;
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Id && !test.name.empty()) {
                by_id[test.name].push_back(index);
                return;
            }
        }
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Class && !test.name.empty()) {
                by_class[test.name].push_back(index);
                return;
            }
        }
        for (const auto& test : tests) {
            if (test.kind == UiSelectorTestKind::Tag && !test.name.empty()) {
                by_tag[js::string_lower(test.name)].push_back(index);
                return;
            }
        }
    }
    universal.push_back(index);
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

std::string UiRmlRuntime::resolved_style_attribute(UiElementHandle handle,
                                                   const UiElementRecord& record) const {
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
        private_rule_index.collect(*origin, rule_candidates_scratch);
        for (const std::size_t idx : rule_candidates_scratch) {
            const CachedPrivateStyleRule& rule = cached_private_style_rules[idx];
            if (!style_media_matches(rule.orientation, rule.viewport, rule.media) ||
                !style_selectors.matches(origin, rule.rule_order))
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

    // The retained document covers the viewport, but browser overlays do
    // not replace the scene canvas as an input target. Keep ordinary UI
    // transparent to hit-testing and opt reached listeners back in. An
    // explicit source pointer-events declaration still wins.
    std::string pointer_events_probe = style;
    const bool has_pointer_events =
        record.style_properties.contains("pointer-events") ||
        !take_css_declaration(pointer_events_probe, "pointer-events").empty() ||
        source_declares_pointer_events;
    if (!has_pointer_events &&
        (!record.click_callbacks.empty() || !record.event_callbacks.empty() ||
         ui_activates_link(record) || ui_activates_label(engine, record) ||
         (engine.dom_input && engine.dom_input->pointer_elements.contains(handle.value)))) {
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
    return projected_attribute_value("style", style);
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
            set_projected_property(*raw, name, record.style_properties.at(name));
            restored = true;
        }
    }
    return restored;
}

bool UiRmlRuntime::sync_outlines(bool styles_changed) {
    bool changed = false;
    for (std::uint32_t index = 0; index < projected_elements.size(); ++index) {
        auto& projected = projected_elements[index];
        auto* parent = projected.element;
        if (!parent)
            continue;
        if (styles_changed) {
            std::string style = resolved_style_attribute(
                UiElementHandle{index, engine.ui_elements[index].generation},
                engine.ui_elements[index]);
            projected.outline = take_css_declaration(style, "--bbl-outline");
            projected.outline_offset = take_css_declaration(style, "--bbl-outline-offset");
        } else if (projected.outline.empty() || projected.outline == "none") {
            continue;
        }
        const auto& outline = projected.outline;
        const auto& offset_text = projected.outline_offset;
        auto* ring = parent->QuerySelector("bbl-outline");
        if (outline.empty() || outline == "none") {
            if (ring) {
                parent->RemoveChild(ring);
                projected.last_outline_style.clear();
                projected.has_last_outline_radii = false;
                changed = true;
            }
            if (projected.outline_positioned_parent) {
                parent->RemoveProperty("position");
                projected.outline_positioned_parent = false;
                changed = true;
            }
            continue;
        }
        const double width = std::strtod(outline.c_str(), nullptr);
        const double offset = std::strtod(offset_text.c_str(), nullptr);
        // The ring's border draws the outline's line style: solid or dashed.
        std::string_view line_style = "solid";
        auto styled = outline.find(" solid ");
        if (styled == std::string::npos) {
            line_style = "dashed";
            styled = outline.find(" dashed ");
        }
        if (width <= 0.0 || styled == std::string::npos)
            continue;
        bool ring_created = false;
        if (!ring) {
            auto node = document->CreateElement("bbl-outline");
            ring = node.get();
            parent->AppendChild(std::move(node));
            ring_created = true;
            changed = true;
        }
        const auto& computed = parent->GetComputedValues();
        if (computed.position() == Rml::Style::Position::Static) {
            parent->SetProperty("position", "relative");
            projected.outline_positioned_parent = true;
            changed = true;
        }
        const double extent = width + offset;
        // The ring's CSS pixels carry its parent's zoom.
        const float ring_ratio = Rml::ElementUtilities::GetDensityIndependentPixelRatio(parent);
        const auto inset = [&](const char* side, double border) {
            return std::string(side) + ":" + std::to_string(-extent - border / ring_ratio) + "dp;";
        };
        const std::string ring_style =
            "position:absolute;pointer-events:none;box-sizing:border-box;" +
            inset("top", computed.border_top_width()) +
            inset("right", computed.border_right_width()) +
            inset("bottom", computed.border_bottom_width()) +
            inset("left", computed.border_left_width()) + "border:" + std::to_string(width) +
            "dp " + std::string(line_style) + " " + outline.substr(styled + line_style.size() + 2) +
            ";";
        if (ring_created || projected.last_outline_style != ring_style) {
            ring->SetAttribute("style", ring_style);
            projected.last_outline_style = ring_style;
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
        if (ring_created || !projected.has_last_outline_radii ||
            projected.last_outline_radii != next_radii) {
            // The outline's outer edge follows the border radius by its extent; an inset one
            // (negative offset) cannot round below square.
            for (std::size_t corner = 0; corner < radii.size(); ++corner)
                ring->SetProperty(corner_properties[corner],
                                  Rml::Property(next_radii[corner], Rml::Unit::PX));
            projected.last_outline_radii = next_radii;
            projected.has_last_outline_radii = true;
            changed = true;
        }
    }
    return changed;
}

bool UiRmlRuntime::sync_transform_origins() {
    if (!has_custom_transform_origin)
        return false;
    bool changed = false;
    bool any_remaining = false;
    for (std::uint32_t index = 0; index < projected_elements.size(); ++index) {
        auto& projected = projected_elements[index];
        auto* element = projected.element;
        if (!element)
            continue;
        const Rml::Property* prop = element->GetLocalProperty("--bbl-transform-origin");
        if (!prop) {
            if (!projected.resolved_transform_origin.empty()) {
                projected.resolved_transform_origin.clear();
                element->RemoveProperty("transform-origin");
                changed = true;
            }
            continue;
        }
        any_remaining = true;
        const std::string raw = prop->ToString();
        if (raw.empty())
            continue;
        const Rml::Vector2f border = element->GetBox().GetSize(Rml::BoxArea::Border);
        const float ratio = Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
        const double box_w = ratio > 0.0f ? static_cast<double>(border.x / ratio) : 0.0;
        const double box_h = ratio > 0.0f ? static_cast<double>(border.y / ratio) : 0.0;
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
                UiLengthMath math(lower, viewport_width / density_ratio,
                                  viewport_height / density_ratio, root_font_size, true);
                resolved += detail::css_serialized_number(math.resolve_against(ref)) + "dp";
            } else {
                resolved += rml_css_density_units(token);
            }
        }
        if (resolved != projected.resolved_transform_origin) {
            projected.resolved_transform_origin = resolved;
            element->SetProperty("transform-origin", resolved);
            changed = true;
        }
    }
    has_custom_transform_origin = any_remaining;
    return changed;
}

void UiRmlRuntime::update_intrinsic_widths(bool force_remeasure) {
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

    const auto is_display_none_in_tree = [](Rml::Element* element) {
        for (Rml::Element* cursor = element; cursor; cursor = cursor->GetParentNode()) {
            if (cursor->GetComputedValues().display() == Rml::Style::Display::None)
                return true;
        }
        return false;
    };

    bool cleared_width = false;
    for (std::uint32_t index = 0;
         index < projected_elements.size() && index < engine.ui_elements.size(); ++index) {
        ProjectedUiElement& projected = projected_elements[index];
        if (!projected.element || !projected.intrinsic_width.applied) {
            continue;
        }
        if (is_display_none_in_tree(projected.element)) {
            continue;
        }
        // Row-flex `max-content` containers keep their children's measured sizes
        // across unrelated DOM updates; clearing and re-applying the same width
        // would trigger two full-document RmlUi layout passes unnecessarily.
        if (projected.intrinsic_min_width == "max-content" && !force_remeasure &&
            !projected.intrinsic_dirty) {
            continue;
        }
        projected.intrinsic_dirty = false;
        projected.intrinsic_width.set(*projected.element, Rml::PropertyId::Width, std::nullopt);
        projected.intrinsic_width_value.clear();
        cleared_width = true;
    }
    any_intrinsic_dirty = false;
    if (cleared_width)
        context->Update();

    bool max_content_applied = false;
    std::vector<IntrinsicParent> parents;
    for (std::uint32_t index = 0; index < projected_elements.size(); ++index) {
        ProjectedUiElement& projected = projected_elements[index];
        if (!projected.element || projected.intrinsic_min_width.empty()) {
            continue;
        }
        if (is_display_none_in_tree(projected.element)) {
            continue;
        }
        if (has_active_authored_width(*projected.element)) {
            continue;
        }
        if (projected.intrinsic_min_width == "max-content") {
            const Rml::Style::ComputedValues& parent_computed =
                projected.element->GetComputedValues();
            const Rml::Style::Display display = parent_computed.display();
            const Rml::Style::FlexDirection direction = parent_computed.flex_direction();
            if ((display == Rml::Style::Display::Flex ||
                 display == Rml::Style::Display::InlineFlex) &&
                (direction == Rml::Style::FlexDirection::Row ||
                 direction == Rml::Style::FlexDirection::RowReverse)) {
                float children_width = 0.0f;
                std::size_t in_flow_count = 0;
                for (const UiElementHandle child_handle : engine.ui_elements[index].children) {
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
                    const Rml::Box& child_box = child->GetBox();
                    children_width += child_box.GetSize(Rml::BoxArea::Border).x +
                                      child_box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Left) +
                                      child_box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Right);
                    ++in_flow_count;
                }
                if (in_flow_count > 0) {
                    const auto col_gap = parent_computed.column_gap();
                    const float gap_px =
                        col_gap.type == Rml::Style::LengthPercentage::Length ? col_gap.value : 0.0f;
                    float total =
                        children_width +
                        static_cast<float>(in_flow_count > 1 ? in_flow_count - 1 : 0) * gap_px;
                    if (parent_computed.box_sizing() == Rml::Style::BoxSizing::BorderBox) {
                        const Rml::Box& parent_box = projected.element->GetBox();
                        total += parent_box.GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Left) +
                                 parent_box.GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Right) +
                                 parent_box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Left) +
                                 parent_box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Right);
                    }
                    const float ratio =
                        Rml::ElementUtilities::GetDensityIndependentPixelRatio(projected.element);
                    const double dp_width =
                        std::ceil(static_cast<double>(ratio > 0.0f ? total / ratio : total));
                    if (dp_width > 0.0) {
                        const std::string width_text =
                            detail::css_serialized_number(dp_width) + "dp";
                        if (projected.intrinsic_width_value != width_text ||
                            !projected.intrinsic_width.applied) {
                            projected.intrinsic_width.set_string(*projected.element, "width",
                                                                 width_text);
                            projected.intrinsic_width_value = width_text;
                            max_content_applied = true;
                        }
                    }
                }
            }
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
                std::string child_style =
                    handle_at(projected_elements, child_handle).resolved_style;
                std::string width = take_css_declaration(child_style, "width");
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
    if (parents.empty()) {
        if (max_content_applied)
            context->Update();
        return;
    }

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
    if (!gradient_text_dirty)
        return false;
    gradient_text_dirty = false;
    if (!sheet_has_text_gradient && !inline_has_text_gradient && gradient_text.empty())
        return false;
    bool mutated = false;
    gradient_text.clear();
    Rml::ElementList elements;
    document->QuerySelectorAll(elements, "*");
    for (Rml::Element* element : elements) {
        if (element->GetTagName().starts_with("bbl-gradient-"))
            continue;
        const Rml::String palette = element->GetProperty<Rml::String>("bbl-text-gradient");
        ProjectedGradientText projected;
        projected.element = element;
        projected.gradient_text_colors = gradient_text_colors(palette);
        const bool enabled = projected.gradient_text_colors.size() > 1;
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
        if (!projected.gradient_text_elements.empty()) {
            const Rml::String scale_value =
                element->GetProperty<Rml::String>("bbl-text-gradient-scale");
            char* end = nullptr;
            const double scale = std::strtod(scale_value.c_str(), &end);
            projected.scale = end != scale_value.c_str() && scale > 0.0 ? scale / 100.0 : 1.0;
            projected.rendered_colors.resize(projected.gradient_text_elements.size(),
                                             invalid_handle);
            projected.rendered_positions.resize(projected.gradient_text_elements.size());
            projected.rendered_half_extents.resize(projected.gradient_text_elements.size());
            gradient_text.push_back(std::move(projected));
        }
    }
    return mutated;
}

bool UiRmlRuntime::update_gradient_text() {
    bool changed = false;
    for (ProjectedGradientText& projected : gradient_text) {
        const std::size_t glyph_count = projected.gradient_text_elements.size();
        const std::size_t color_count = projected.gradient_text_colors.size();
        if (glyph_count == 0 || color_count < 2)
            continue;
        const auto origin = projected.element->GetAbsoluteOffset(Rml::BoxArea::Border);
        const double width =
            std::max(1.0f, projected.element->GetBox().GetSize(Rml::BoxArea::Border).x);
        // The image spans `scale` box widths; its horizontal position, animated as authored,
        // places its left edge at a percentage of the box width less its own (CSS Backgrounds 3).
        const Rml::Property* offset = projected.element->GetProperty("bbl-background-position-x");
        if (!Rml::Any(offset->unit & Rml::Unit::NUMBER_LENGTH_PERCENT))
            throw std::runtime_error("Gradient text represents a length or percentage "
                                     "background position, not: " +
                                     offset->ToString());
        const double image_left = projected.element->ResolveNumericValue(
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
