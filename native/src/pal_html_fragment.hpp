// HTML fragment parsing (https://html.spec.whatwg.org/#parsing-html-fragments) for the markup only
// run time knows: the tokenizer's rules, implied end tags, tables, active formatting elements and
// SVG content. What the tree construction here leaves out refuses by name.
#pragma once

#include "pal_html_entities.hpp"

#include <bblite/js_url.hpp>

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::pal {

/** A node of a parsed fragment: a text, whose tag is empty, or an element. */
struct HtmlNode {
    std::string tag;
    std::string text;
    std::vector<std::pair<std::string, std::string>> attributes;
    /** Positions in the fragment's nodes. */
    std::vector<std::size_t> children;
    bool svg = false;
    /** A comment stands among the children, which the tree leaves out. */
    bool comments = false;
};

inline bool html_space(char character) {
    return character == ' ' || character == '\t' || character == '\n' || character == '\f' ||
           character == '\r';
}

inline bool html_letter(char character) { return js::url_detail::ascii_alpha(character); }
inline bool html_digit(char character) { return js::url_detail::ascii_digit(character); }
inline std::string html_lower(std::string_view text) { return js::string_lower(std::string(text)); }

/** The character a numeric reference names: HTML maps the C1 controls as windows-1252. */
inline char32_t html_numeric_character(std::uint32_t code) {
    static constexpr char32_t controls[] = {
        0x20AC, 0x81,   0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160,
        0x2039, 0x0152, 0x8D,   0x017D, 0x8F,   0x90,   0x2018, 0x2019, 0x201C, 0x201D, 0x2022,
        0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D,   0x017E, 0x0178};
    if (code >= 0x80 && code < 0xA0)
        return controls[code - 0x80];
    if (code == 0 || code > 0x10FFFF || (code >= 0xD800 && code < 0xE000))
        return 0xFFFD;
    return static_cast<char32_t>(code);
}

/** Text with its character references decoded; an attribute's value reads bare names less. */
inline std::string decode_html_references(std::string_view input, bool attribute = false) {
    std::string out;
    out.reserve(input.size());
    for (std::size_t at = 0; at < input.size();) {
        if (input[at] != '&') {
            out.push_back(input[at++]);
            continue;
        }
        std::size_t end = at + 1;
        if (end < input.size() && input[end] == '#') {
            ++end;
            const bool hexadecimal = end < input.size() && (input[end] == 'x' || input[end] == 'X');
            end += hexadecimal;
            const std::size_t first = end;
            std::uint32_t code = 0;
            for (; end < input.size(); ++end) {
                const char character = html_lower(input.substr(end, 1)).front();
                std::uint32_t digit = 0;
                if (html_digit(character))
                    digit = static_cast<std::uint32_t>(character - '0');
                else if (hexadecimal && character >= 'a' && character <= 'f')
                    digit = static_cast<std::uint32_t>(10 + character - 'a');
                else
                    break;
                code = std::min(code * (hexadecimal ? 16u : 10u) + digit, 0x110000u);
            }
            if (end == first) {
                out.append(input.substr(at, end - at));
                at = end;
                continue;
            }
            js::unicode_case::append_utf8(out, html_numeric_character(code));
            at = end + (end < input.size() && input[end] == ';');
            continue;
        }
        while (end < input.size() && (html_letter(input[end]) || html_digit(input[end])))
            ++end;
        const std::string_view name = input.substr(at + 1, end - at - 1);
        HtmlNamedReference found;
        if (end < input.size() && input[end] == ';') {
            found = html_named_reference(name);
            if (found.length != 0)
                ++end;
        }
        // Without its semicolon, the longest name HTML reads bare; no name is longer than 32.
        for (std::size_t length = std::min<std::size_t>(name.size(), 32);
             found.length == 0 && length > 1; --length)
            if (const auto bare = html_named_reference(name.substr(0, length)); bare.bare) {
                end = at + 1 + length;
                if (!attribute || end == input.size() ||
                    (input[end] != '=' && !html_letter(input[end]) && !html_digit(input[end])))
                    found = bare;
                break;
            }
        if (found.length != 0)
            out.append(found.text);
        else
            out.append(input.substr(at, end - at));
        at = end;
    }
    return out;
}

class HtmlFragmentParser {
public:
    /** The nodes of `html` parsed as the content of a `context` element, which node 0 is. */
    static std::vector<HtmlNode> parse(std::string_view html, std::string_view context, bool svg) {
        HtmlFragmentParser parser(html);
        parser.append_node(svg ? std::string(context) : html_lower(context), svg);
        parser.open_.push_back(0);
        parser.run();
        return std::move(parser.nodes_);
    }

private:
    struct Tag {
        std::string name;
        std::vector<std::pair<std::string, std::string>> attributes;
        bool end = false;
        bool self_closing = false;
    };
    using Names = std::initializer_list<std::string_view>;

    explicit HtmlFragmentParser(std::string_view html) {
        // The input stream's newlines are normalized.
        source_.reserve(html.size());
        for (std::size_t at = 0; at < html.size(); ++at) {
            if (html[at] != '\r')
                source_.push_back(html[at]);
            else if (at + 1 == html.size() || html[at + 1] != '\n')
                source_.push_back('\n');
        }
    }

    [[noreturn]] static void refuse(const std::string& what) {
        throw std::runtime_error("innerHTML parsed at run time does not represent " + what + ".");
    }
    static bool one_of(std::string_view name, Names names) {
        return std::find(names.begin(), names.end(), name) != names.end();
    }

    HtmlNode& current() { return nodes_[open_.back()]; }
    /** Whether the open element at `depth` is an HTML one of `names`. */
    bool open_is(std::size_t depth, Names names) const {
        const HtmlNode& node = nodes_[open_[depth]];
        return !node.svg && one_of(node.tag, names);
    }
    bool current_is(Names names) const { return open_is(open_.size() - 1, names); }

    /**
     * The depth of the innermost open element of `names`, or 0 (the context, which no tag closes)
     * where none is in scope: a scope ends at a table's cell or table, and at `bounds`.
     */
    std::size_t in_scope(Names names, Names bounds = {}) const {
        for (std::size_t depth = open_.size(); --depth > 0;) {
            if (open_is(depth, names))
                return depth;
            if (open_is(depth, {"caption", "table", "td", "th"}) || open_is(depth, bounds))
                return 0;
        }
        return 0;
    }
    std::size_t in_button_scope(Names names) const { return in_scope(names, {"button"}); }

    /** Closes the open elements down to and with the one at `depth`. */
    void close(std::size_t depth) { open_.resize(depth); }

    static bool implied_end(std::string_view tag) {
        return one_of(tag, {"dd", "dt", "li", "optgroup", "option", "p", "rb", "rp", "rt", "rtc"});
    }
    void close_paragraph() {
        if (const auto depth = in_button_scope({"p"}))
            close(depth);
    }

    /** The elements an unrelated end tag, and a list item's search for its siblings, stop at. */
    bool special(std::size_t depth) const {
        return open_is(
            depth,
            {"address", "area",    "article", "aside",      "base",     "blockquote", "body",
             "br",      "button",  "caption", "center",     "col",      "colgroup",   "dd",
             "details", "dir",     "div",     "dl",         "dt",       "embed",      "fieldset",
             "figure",  "footer",  "form",    "figcaption", "h1",       "h2",         "h3",
             "h4",      "h5",      "h6",      "head",       "header",   "hgroup",     "hr",
             "html",    "iframe",  "img",     "input",      "li",       "link",       "listing",
             "main",    "menu",    "meta",    "nav",        "noscript", "ol",         "p",
             "param",   "pre",     "script",  "search",     "section",  "select",     "source",
             "style",   "summary", "table",   "tbody",      "td",       "textarea",   "tfoot",
             "th",      "thead",   "title",   "tr",         "track",    "ul",         "wbr"});
    }

    static bool formatting(std::string_view tag) {
        return one_of(tag, {"a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small",
                            "strike", "strong", "tt", "u"});
    }

    std::size_t insert(std::string tag,
                       std::vector<std::pair<std::string, std::string>> attributes = {},
                       bool svg = false) {
        const std::size_t node = nodes_.size();
        append_node(std::move(tag), svg).attributes = std::move(attributes);
        current().children.push_back(node);
        return node;
    }
    HtmlNode& append_node(std::string tag, bool svg) {
        HtmlNode& node = nodes_.emplace_back();
        node.tag = std::move(tag);
        node.svg = svg;
        return node;
    }
    void open(std::string tag, std::vector<std::pair<std::string, std::string>> attributes = {},
              bool svg = false) {
        open_.push_back(insert(std::move(tag), std::move(attributes), svg));
    }

    /** Opens again the formatting elements something else closed (their start tags still act). */
    void reconstruct_formatting() {
        const auto is_open = [this](std::size_t node) {
            return node == marker || std::find(open_.begin(), open_.end(), node) != open_.end();
        };
        auto first = formatting_.size();
        while (first > 0 && !is_open(formatting_[first - 1]))
            --first;
        for (; first < formatting_.size(); ++first) {
            const HtmlNode& closed = nodes_[formatting_[first]];
            open(std::string(closed.tag), std::vector(closed.attributes));
            formatting_[first] = open_.back();
        }
    }
    void open_formatting(Tag tag) {
        // Of equal elements, only the last three open again.
        std::size_t equal = 0, earliest = 0;
        for (auto at = formatting_.size(); at-- > 0 && formatting_[at] != marker;) {
            const HtmlNode& node = nodes_[formatting_[at]];
            if (node.tag == tag.name && node.attributes == tag.attributes) {
                ++equal;
                earliest = at;
            }
        }
        if (equal >= 3)
            formatting_.erase(formatting_.begin() + static_cast<std::ptrdiff_t>(earliest));
        open(std::move(tag.name), std::move(tag.attributes));
        formatting_.push_back(open_.back());
    }
    /** The end tag of a formatting element that holds no block (the adoption agency's first case). */
    void close_formatting(const std::string& name) {
        auto at = formatting_.size();
        while (at > 0 && formatting_[at - 1] != marker && nodes_[formatting_[at - 1]].tag != name)
            --at;
        if (at == 0 || formatting_[at - 1] == marker) {
            close_other(name);
            return;
        }
        const auto entry = formatting_.begin() + static_cast<std::ptrdiff_t>(at - 1);
        const auto opened = std::find(open_.begin(), open_.end(), *entry);
        const auto depth = static_cast<std::size_t>(opened - open_.begin());
        if (opened == open_.end()) {
            formatting_.erase(entry);
            return;
        }
        for (std::size_t inner = depth + 1; inner < open_.size(); ++inner) {
            if (open_is(inner, {"table", "td", "th", "caption"}))
                return;
            if (special(inner))
                refuse("<" + name + "> closed inside a <" + nodes_[open_[inner]].tag +
                       "> it holds");
        }
        formatting_.erase(entry);
        close(depth);
    }
    void close_other(const std::string& name) {
        for (std::size_t depth = open_.size(); --depth > 0;) {
            if (open_is(depth, {name})) {
                close(depth);
                return;
            }
            if (special(depth))
                return;
        }
    }

    /** What the content model of the innermost open table part, or the context, takes. */
    enum class Mode { Body, Table, Section, Row, Columns };
    Mode mode() const {
        for (std::size_t depth = open_.size(); depth-- > 0;) {
            if (open_is(depth, {"td", "th", "caption"}))
                return Mode::Body;
            if (open_is(depth, {"tr"}))
                return Mode::Row;
            if (open_is(depth, {"tbody", "thead", "tfoot"}))
                return Mode::Section;
            if (open_is(depth, {"table"}))
                return Mode::Table;
            if (open_is(depth, {"colgroup"}))
                return Mode::Columns;
        }
        return Mode::Body;
    }
    /** Closes what is open above the innermost table part of `names`, or the context. */
    void close_to(Names names) {
        while (open_.size() > 1 && !current_is(names))
            open_.pop_back();
    }
    void close_cell() {
        close_to({"td", "th", "caption"});
        if (open_.size() == 1)
            return;
        open_.pop_back();
        while (!formatting_.empty()) {
            const auto last = formatting_.back();
            formatting_.pop_back();
            if (last == marker)
                break;
        }
    }
    bool cell_open() const {
        for (std::size_t depth = open_.size(); --depth > 0;) {
            if (open_is(depth, {"td", "th", "caption"}))
                return true;
            if (open_is(depth, {"table"}))
                return false;
        }
        return false;
    }

    /** A table part's start tag; false where the content around it is no table's. */
    bool open_table_part(Tag& tag) {
        const bool cell = one_of(tag.name, {"td", "th"});
        const bool row = tag.name == "tr";
        if (!cell && !row &&
            !one_of(tag.name, {"tbody", "thead", "tfoot", "caption", "colgroup", "col"}))
            return false;
        if (mode() == Mode::Body) {
            if (!cell_open())
                return true; // Outside a table the tag is dropped.
            close_cell();
        }
        if (mode() == Mode::Columns) {
            if (tag.name == "col") {
                insert(std::move(tag.name), std::move(tag.attributes));
                return true;
            }
            if (open_.size() == 1)
                return true;
            open_.pop_back();
        }
        if (mode() == Mode::Row && !cell) {
            close_to({"tr"});
            if (open_.size() == 1)
                return true;
            open_.pop_back();
        }
        if (mode() == Mode::Section && !cell && !row) {
            close_to({"tbody", "thead", "tfoot"});
            if (open_.size() == 1)
                return true;
            open_.pop_back();
        }
        if (mode() == Mode::Table) {
            close_to({"table"});
            if (cell || row)
                open("tbody");
            else if (tag.name == "col")
                open("colgroup");
        }
        if (mode() == Mode::Section && cell) {
            close_to({"tbody", "thead", "tfoot"});
            open("tr");
        }
        if (cell)
            close_to({"tr"});
        if (tag.name == "col") {
            insert(std::move(tag.name), std::move(tag.attributes));
            return true;
        }
        const bool scoped = cell || tag.name == "caption";
        open(std::move(tag.name), std::move(tag.attributes));
        if (scoped)
            formatting_.push_back(marker);
        return true;
    }
    /** A table part's end tag; false for any other. */
    bool close_table_part(const std::string& name) {
        if (!one_of(name, {"table", "tbody", "thead", "tfoot", "tr", "td", "th", "caption",
                           "colgroup", "col"}))
            return false;
        for (std::size_t depth = open_.size(); --depth > 0;) {
            if (open_is(depth, {name})) {
                // A cell inside it closes first, its formatting elements with it.
                while (cell_depth() > depth)
                    close_cell();
                if (cell_depth() == depth)
                    close_cell();
                else
                    close(depth);
                return true;
            }
            if (open_is(depth, {"table"}))
                return true;
        }
        return true;
    }
    std::size_t cell_depth() const {
        for (std::size_t depth = open_.size(); --depth > 0;)
            if (open_is(depth, {"td", "th", "caption"}))
                return depth;
        return 0;
    }

    void require_table_content(std::string_view what) const {
        if (mode() != Mode::Body)
            refuse(std::string(what) + " directly inside a table, which HTML moves before it");
    }

    void text(std::string_view content) {
        if (content.empty())
            return;
        std::string value(content);
        if (current().svg) {
            replace_nulls(value);
        } else {
            std::erase(value, '\0');
            const bool blank = std::all_of(value.begin(), value.end(), html_space);
            // The spaces between the options of a select drop, as in static markup.
            if (value.empty() || (blank && current_is({"select", "optgroup"})))
                return;
            if (!blank) {
                require_table_content("text");
                if (current_is({"select", "optgroup"}))
                    refuse("text between the options of a <select>");
            }
            if (mode() == Mode::Body)
                reconstruct_formatting();
        }
        append_text(std::move(value));
    }
    void append_text(std::string value) {
        auto& siblings = current().children;
        if (!siblings.empty() && nodes_[siblings.back()].tag.empty()) {
            nodes_[siblings.back()].text += value;
            return;
        }
        const std::size_t node = nodes_.size();
        nodes_.emplace_back().text = std::move(value);
        current().children.push_back(node);
    }
    static void replace_nulls(std::string& value) {
        for (std::size_t at = 0; (at = value.find('\0', at)) != std::string::npos; at += 3)
            value.replace(at, 1, "\xEF\xBF\xBD");
    }

    /** The content of an element that holds text alone, to its end tag. */
    void raw_text(const std::string& name, bool references) {
        std::size_t end = at_;
        for (;; ++end) {
            end = source_.find("</", end);
            if (end == std::string::npos) {
                end = source_.size();
                break;
            }
            const std::size_t after = end + 2 + name.size();
            if (html_lower(std::string_view(source_).substr(end + 2, name.size())) == name &&
                after < source_.size() &&
                (html_space(source_[after]) || source_[after] == '/' || source_[after] == '>'))
                break;
        }
        std::string_view content = std::string_view(source_).substr(at_, end - at_);
        if (name == "textarea" && content.starts_with('\n'))
            content.remove_prefix(1);
        std::string value = references ? decode_html_references(content) : std::string(content);
        replace_nulls(value);
        if (!value.empty())
            append_text(std::move(value));
        at_ = end;
    }

    void start_tag(Tag tag) {
        const std::string& name = tag.name;
        if (current().svg || name == "svg") {
            if (!current().svg) {
                require_table_content("<svg>");
                reconstruct_formatting();
            } else if (breaks_out(tag)) {
                while (open_.size() > 1 && current().svg)
                    open_.pop_back();
                if (current().svg)
                    refuse("HTML inside SVG");
                start_tag(std::move(tag));
                return;
            }
            start_svg(std::move(tag));
            return;
        }
        if (one_of(name,
                   {"math", "template", "style", "object", "applet", "marquee", "ruby", "frameset",
                    "plaintext", "noscript", "noembed", "noframes", "iframe", "xmp"}))
            refuse("<" + name + ">");
        if (one_of(name, {"html", "head", "body", "frame"}) || open_table_part(tag))
            return;
        if (current_is({"select", "option", "optgroup"}) &&
            !one_of(name, {"option", "optgroup", "hr"}))
            refuse("<" + name + "> inside a <select>");
        // Form owners and scripts stand anywhere in a table; what else is not a cell's moves.
        if (name != "script")
            require_table_content("<" + name + ">");
        if (name == "option" || name == "optgroup") {
            if (current_is({"option"}))
                open_.pop_back();
            if (name == "optgroup" && current_is({"optgroup"}))
                open_.pop_back();
            reconstruct_formatting();
            open(std::move(tag.name), std::move(tag.attributes));
            return;
        }
        if (one_of(name, {"address",    "article", "aside",  "blockquote", "center",   "details",
                          "dialog",     "dir",     "div",    "dl",         "fieldset", "figure",
                          "figcaption", "footer",  "header", "hgroup",     "main",     "menu",
                          "nav",        "ol",      "p",      "search",     "section",  "summary",
                          "ul",         "form",    "table",  "h1",         "h2",       "h3",
                          "h4",         "h5",      "h6",     "pre",        "listing",  "hr"})) {
            if (name == "form" && open_form())
                return;
            close_paragraph();
            if (name == "hr") {
                insert(std::move(tag.name), std::move(tag.attributes));
                return;
            }
            if (heading(name) && open_.size() > 1 && heading(current().tag))
                open_.pop_back();
            const bool preformatted = name == "pre" || name == "listing";
            open(std::move(tag.name), std::move(tag.attributes));
            if (preformatted && at_ < source_.size() && source_[at_] == '\n')
                ++at_;
            return;
        }
        if (one_of(name, {"li", "dd", "dt"})) {
            const Names siblings = name == "li" ? Names{"li"} : Names{"dd", "dt"};
            for (std::size_t depth = open_.size(); --depth > 0;) {
                if (open_is(depth, siblings)) {
                    close(depth);
                    break;
                }
                if (special(depth) && !open_is(depth, {"address", "div", "p"}))
                    break;
            }
            close_paragraph();
            open(std::move(tag.name), std::move(tag.attributes));
            return;
        }
        if (name == "button") {
            if (const auto depth = in_scope({"button"}))
                close(depth);
            reconstruct_formatting();
            open(std::move(tag.name), std::move(tag.attributes));
            return;
        }
        if (formatting(name)) {
            if (name == "a" || name == "nobr") {
                for (auto at = formatting_.size(); at-- > 0 && formatting_[at] != marker;)
                    if (nodes_[formatting_[at]].tag == name) {
                        close_formatting(name);
                        break;
                    }
            }
            reconstruct_formatting();
            open_formatting(std::move(tag));
            return;
        }
        if (one_of(name, {"area", "br", "embed", "img", "image", "input", "wbr", "keygen"})) {
            reconstruct_formatting();
            insert(name == "image" ? "img" : name, std::move(tag.attributes));
            return;
        }
        if (one_of(name, {"base", "bgsound", "link", "meta", "param", "source", "track"})) {
            insert(std::move(tag.name), std::move(tag.attributes));
            return;
        }
        const bool references = name == "textarea" || name == "title";
        if (references || name == "script") {
            const std::string raw = name;
            open(std::move(tag.name), std::move(tag.attributes));
            raw_text(raw, references);
            return;
        }
        reconstruct_formatting();
        open(std::move(tag.name), std::move(tag.attributes));
    }
    static bool heading(std::string_view name) {
        return one_of(name, {"h1", "h2", "h3", "h4", "h5", "h6"});
    }
    bool open_form() const {
        for (std::size_t depth = open_.size(); --depth > 0;)
            if (open_is(depth, {"form"}))
                return true;
        return false;
    }

    void end_tag(const std::string& name) {
        if (current().svg) {
            if (name == "br" || name == "p") {
                while (open_.size() > 1 && current().svg)
                    open_.pop_back();
                if (current().svg)
                    refuse("HTML inside SVG");
            } else {
                for (std::size_t depth = open_.size(); --depth > 0 && nodes_[open_[depth]].svg;)
                    if (html_lower(nodes_[open_[depth]].tag) == name) {
                        close(depth);
                        return;
                    }
                // An HTML element around the SVG closes it.
                if (std::none_of(open_.begin() + 1, open_.end(),
                                 [&](std::size_t node) { return !nodes_[node].svg; }))
                    return;
            }
        }
        if (close_table_part(name))
            return;
        if (name == "br") {
            require_table_content("</br>");
            reconstruct_formatting();
            insert("br");
            return;
        }
        if (name == "p") {
            if (!in_button_scope({"p"})) {
                require_table_content("</p>");
                insert("p");
                return;
            }
            close_paragraph();
            return;
        }
        if (name == "li") {
            if (const auto depth = in_scope({"li"}, {"ol", "ul"}))
                close(depth);
            return;
        }
        if (heading(name)) {
            if (const auto depth = in_scope({"h1", "h2", "h3", "h4", "h5", "h6"}))
                close(depth);
            return;
        }
        if (one_of(name,
                   {"address", "article",    "aside",  "blockquote", "button", "center", "details",
                    "dialog",  "dir",        "div",    "dl",         "dd",     "dt",     "fieldset",
                    "figure",  "figcaption", "footer", "form",       "header", "hgroup", "listing",
                    "main",    "menu",       "nav",    "ol",         "pre",    "search", "section",
                    "select",  "summary",    "ul"})) {
            const auto depth = in_scope({name});
            if (depth == 0)
                return;
            // A form's end tag takes the form alone from the open elements.
            if (name == "form")
                for (std::size_t inner = depth + 1; inner < open_.size(); ++inner)
                    if (!implied_end(nodes_[open_[inner]].tag))
                        refuse("a <form> closed inside a <" + nodes_[open_[inner]].tag +
                               "> it holds");
            close(depth);
            return;
        }
        if (formatting(name))
            close_formatting(name);
        else
            close_other(name);
    }

    /** The HTML tags that end the SVG content they stand in. */
    static bool breaks_out(const Tag& tag) {
        if (tag.name == "font")
            return std::any_of(tag.attributes.begin(), tag.attributes.end(), [](const auto& entry) {
                return one_of(entry.first, {"color", "face", "size"});
            });
        return one_of(
            tag.name,
            {"b",      "big",  "blockquote", "body",  "br",   "center", "code",    "dd",   "div",
             "dl",     "dt",   "em",         "embed", "h1",   "h2",     "h3",      "h4",   "h5",
             "h6",     "head", "hr",         "i",     "img",  "li",     "listing", "menu", "meta",
             "nobr",   "ol",   "p",          "pre",   "ruby", "s",      "small",   "span", "strong",
             "strike", "sub",  "sup",        "table", "tt",   "u",      "ul",      "var"});
    }
    void start_svg(Tag tag) {
        if (one_of(tag.name, {"foreignobject", "script", "style"}))
            refuse("SVG <" + tag.name + ">");
        if (tag.name == "textpath")
            tag.name = "textPath";
        for (auto& [name, value] : tag.attributes)
            for (const std::string_view cased :
                 {"viewBox", "preserveAspectRatio", "startOffset", "textLength", "lengthAdjust",
                  "pathLength", "clipPathUnits", "gradientUnits", "gradientTransform",
                  "patternUnits", "spreadMethod", "stdDeviation"})
                if (name.size() == cased.size() && name == html_lower(cased))
                    name = cased;
        open(std::move(tag.name), std::move(tag.attributes), true);
        if (tag.self_closing)
            open_.pop_back();
    }

    /** The tag at `at_`, past its `<` or `</`, or false where the text ends inside it. */
    bool read_tag(Tag& tag) {
        const auto skip = [&] {
            while (at_ < source_.size() && html_space(source_[at_]))
                ++at_;
            return at_ < source_.size();
        };
        const auto until = [&](auto&& ends) {
            const std::size_t first = at_;
            while (at_ < source_.size() && !ends(source_[at_]))
                ++at_;
            std::string value = source_.substr(first, at_ - first);
            return value;
        };
        tag.name = html_lower(until([](char character) {
            return html_space(character) || character == '/' || character == '>';
        }));
        replace_nulls(tag.name);
        while (skip()) {
            if (source_[at_] == '>') {
                ++at_;
                return true;
            }
            if (source_[at_] == '/') {
                ++at_;
                tag.self_closing = at_ < source_.size() && source_[at_] == '>';
                continue;
            }
            // A name may start with the equals sign that would end it.
            const std::size_t first = at_++;
            until([](char character) {
                return html_space(character) || character == '/' || character == '>' ||
                       character == '=';
            });
            std::string name = html_lower(std::string_view(source_).substr(first, at_ - first));
            replace_nulls(name);
            std::string value;
            if (!skip())
                return false;
            if (source_[at_] == '=') {
                ++at_;
                if (!skip())
                    return false;
                const char quote = source_[at_];
                if (quote == '"' || quote == '\'') {
                    ++at_;
                    value = until([quote](char character) { return character == quote; });
                    if (at_ == source_.size())
                        return false;
                    ++at_;
                } else if (quote != '>')
                    value = until(
                        [](char character) { return html_space(character) || character == '>'; });
                replace_nulls(value);
                value = decode_html_references(value, true);
            }
            // The first of two attributes of one name stands.
            if (std::none_of(tag.attributes.begin(), tag.attributes.end(),
                             [&](const auto& entry) { return entry.first == name; }))
                tag.attributes.emplace_back(std::move(name), std::move(value));
        }
        return false;
    }

    void comment() {
        current().comments = true;
        // `<!-->` and `<!--->` are whole comments, and `--!>` ends one as well.
        const std::string_view rest = std::string_view(source_).substr(at_ + 4);
        if (rest.starts_with(">") || rest.starts_with("->")) {
            at_ += 4 + (rest.front() == '>' ? 1 : 2);
            return;
        }
        const auto plain = rest.find("-->"), marked = rest.find("--!>");
        const auto end = std::min(plain, marked);
        at_ =
            end == std::string_view::npos ? source_.size() : at_ + 4 + end + (end == plain ? 3 : 4);
    }

    void run() {
        const HtmlNode& context = nodes_.front();
        if (!context.svg &&
            one_of(context.tag, {"textarea", "title", "script", "style", "xmp", "iframe"})) {
            const bool references = context.tag == "textarea" || context.tag == "title";
            std::string value = references ? decode_html_references(source_) : source_;
            replace_nulls(value);
            if (!value.empty())
                append_text(std::move(value));
            return;
        }
        while (at_ < source_.size()) {
            const auto less = std::min(source_.find('<', at_), source_.size());
            const char next = less + 1 < source_.size() ? source_[less + 1] : '\0';
            const char after = less + 2 < source_.size() ? source_[less + 2] : '\0';
            // Only a letter, a slash, an exclamation or a question mark makes a `<` markup.
            const bool markup = html_letter(next) || next == '!' || next == '?' ||
                                (next == '/' && less + 2 < source_.size());
            const std::size_t end = markup ? less : std::min(less + 1, source_.size());
            text(decode_html_references(std::string_view(source_).substr(at_, end - at_)));
            at_ = end;
            if (!markup)
                continue;
            if (std::string_view(source_).substr(at_).starts_with("<!--")) {
                comment();
                continue;
            }
            if (current().svg && std::string_view(source_).substr(at_).starts_with("<![CDATA["))
                refuse("a CDATA section");
            const bool closing = next == '/';
            if (!html_letter(closing ? after : next)) {
                // `</>` is nothing; any other is a comment to the next `>`.
                if (!(closing && after == '>'))
                    current().comments = true;
                const auto greater = source_.find('>', at_);
                at_ = greater == std::string::npos ? source_.size() : greater + 1;
                continue;
            }
            at_ += closing ? 2 : 1;
            Tag tag;
            if (!read_tag(tag))
                return;
            if (closing)
                end_tag(tag.name);
            else
                start_tag(std::move(tag));
        }
    }

    /** Where an active formatting list restarts, inside a table's cell. */
    static constexpr std::size_t marker = static_cast<std::size_t>(-1);
    std::string source_;
    std::size_t at_ = 0;
    std::vector<HtmlNode> nodes_;
    std::vector<std::size_t> open_;
    std::vector<std::size_t> formatting_;
};

} // namespace bbl::pal
