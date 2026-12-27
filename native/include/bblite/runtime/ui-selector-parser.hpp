// Included by <bblite/runtime.hpp> in namespace bbl, after the selector records.

namespace detail {
/**
 * CSS selector text read at run time, over the grammar the generation-time parser admits
 * (`parseUiSelectorSequence`): invalid text throws the SyntaxError a browser does, and valid text
 * native queries do not represent a NotSupportedError.
 */
class UiSelectorParser {
public:
    using Sequence = std::vector<UiSelectorStep>;

    explicit UiSelectorParser(std::string_view source) : source_(source) {
        // CSS input preprocessing: every line break is a line feed, NUL is U+FFFD.
        for (std::size_t index = 0; index < source.size(); ++index) {
            const char c = source[index];
            if (c == '\r' && index + 1 < source.size() && source[index + 1] == '\n')
                continue;
            if (c == '\0')
                text_ += "\xEF\xBF\xBD";
            else
                text_ += c == '\r' || c == '\f' ? '\n' : c;
        }
    }

    std::vector<Sequence> parse() {
        auto result = list();
        if (!at_end())
            invalid();
        return result;
    }

private:
    std::string_view source_;
    std::string text_;
    std::size_t position_ = 0;
    std::size_t depth_ = 0;
    /** In `:is` and `:where`, whose list drops what is invalid instead of throwing. */
    std::size_t forgiving_ = 0;
    bool relative_ = false;

    [[noreturn]] void unsupported(std::string_view what) const {
        throw js::make_dom_exception("The selector '" + std::string(source_) + "' holds " +
                                         std::string(what) +
                                         ", which native queries do not represent.",
                                     "NotSupportedError");
    }
    [[noreturn]] void invalid() const {
        if (forgiving_ > 0)
            unsupported("an invalid entry of a forgiving list");
        throw js::make_dom_exception("'" + std::string(source_) + "' is not a valid selector.",
                                     "SyntaxError");
    }

    [[nodiscard]] bool at_end() const { return position_ >= text_.size(); }
    [[nodiscard]] char peek(std::size_t ahead = 0) const {
        return position_ + ahead < text_.size() ? text_[position_ + ahead] : '\0';
    }
    bool take(char expected) {
        if (at_end() || peek() != expected)
            return false;
        ++position_;
        return true;
    }
    /** The end of the text closes every open block. */
    void close(char bracket) {
        if (!at_end() && !take(bracket))
            invalid();
    }
    static bool is_space(char c) { return c == ' ' || c == '\t' || c == '\n'; }
    static bool is_digit(char c) { return c >= '0' && c <= '9'; }
    static bool is_hex(char c) {
        return is_digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    }
    static bool is_name_start(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' ||
               static_cast<unsigned char>(c) >= 0x80;
    }
    static std::string lowercase(std::string value) {
        for (char& c : value)
            if (c >= 'A' && c <= 'Z')
                c = static_cast<char>(c - 'A' + 'a');
        return value;
    }
    bool skip_space() {
        const auto start = position_;
        while (!at_end() && is_space(peek()))
            ++position_;
        if (peek() == '/' && peek(1) == '*')
            unsupported("a comment");
        return position_ != start;
    }

    [[nodiscard]] bool at_escape(std::size_t ahead = 0) const {
        return peek(ahead) == '\\' && position_ + ahead + 1 < text_.size() &&
               peek(ahead + 1) != '\n';
    }
    [[nodiscard]] bool at_identifier() const {
        if (peek() == '-')
            return is_name_start(peek(1)) || peek(1) == '-' || at_escape(1);
        return is_name_start(peek()) || at_escape();
    }
    void escape(std::string& out) {
        ++position_;
        if (!is_hex(peek())) {
            out += text_[position_++];
            return;
        }
        std::uint32_t code = 0;
        for (int digits = 0; digits < 6 && is_hex(peek()); ++digits) {
            const char c = text_[position_++];
            code =
                code * 16 + static_cast<std::uint32_t>(is_digit(c) ? c - '0' : (c | 32) - 'a' + 10);
        }
        if (is_space(peek()))
            ++position_;
        if (code == 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF))
            code = 0xFFFD;
        const auto byte = [&](std::uint32_t value) { out += static_cast<char>(value); };
        if (code < 0x80) {
            byte(code);
        } else if (code < 0x800) {
            byte(0xC0 | code >> 6);
            byte(0x80 | (code & 0x3F));
        } else {
            if (code < 0x10000) {
                byte(0xE0 | code >> 12);
            } else {
                byte(0xF0 | code >> 18);
                byte(0x80 | (code >> 12 & 0x3F));
            }
            byte(0x80 | (code >> 6 & 0x3F));
            byte(0x80 | (code & 0x3F));
        }
    }
    std::string identifier() {
        if (!at_identifier())
            invalid();
        std::string name;
        while (!at_end()) {
            if (is_name_start(peek()) || is_digit(peek()) || peek() == '-')
                name += text_[position_++];
            else if (at_escape())
                escape(name);
            else
                break;
        }
        return name;
    }
    std::string quoted() {
        const char quote = text_[position_++];
        std::string value;
        while (!at_end() && !take(quote)) {
            if (peek() == '\n')
                invalid();
            if (at_escape()) {
                escape(value);
            } else if (take('\\')) {
                // An escaped line break continues the string.
                if (!at_end())
                    ++position_;
            } else {
                value += text_[position_++];
            }
        }
        return value;
    }
    std::string text_or_identifier() {
        return peek() == '"' || peek() == '\'' ? quoted() : identifier();
    }

    UiSelectorTest attribute() {
        ++position_;
        skip_space();
        if (peek() == '|' || (peek() == '*' && peek(1) == '|'))
            unsupported("a namespace");
        UiSelectorTest test{UiSelectorTestKind::Attribute, identifier(), {}};
        if (peek() == '|' && peek(1) != '=')
            unsupported("a namespace");
        skip_space();
        if (at_end() || take(']'))
            return test;
        const bool equals = peek() == '=';
        if (!equals) {
            if (std::string_view("~|^$*").find(peek()) == std::string_view::npos || peek(1) != '=')
                invalid();
            ++position_;
        }
        ++position_;
        skip_space();
        test.kind = UiSelectorTestKind::Equals;
        test.value = text_or_identifier();
        skip_space();
        const std::string flag = at_identifier() ? lowercase(identifier()) : std::string{};
        if (!flag.empty() && flag != "i" && flag != "s")
            invalid();
        skip_space();
        close(']');
        if (!equals)
            unsupported("an attribute operator other than '='");
        if (!flag.empty())
            unsupported("an attribute case flag");
        return test;
    }

    std::int32_t integer(std::string_view digits, bool negative) {
        std::int64_t value = 0;
        for (const char digit : digits) {
            value = value * 10 + (digit - '0');
            if (value > std::numeric_limits<std::int32_t>::max())
                unsupported("an index out of range");
        }
        return static_cast<std::int32_t>(negative ? -value : value);
    }
    std::string_view digits() {
        const auto start = position_;
        while (is_digit(peek()))
            ++position_;
        return std::string_view(text_).substr(start, position_ - start);
    }
    /** The An+B of an `:nth-*()`. */
    void formula(UiSelectorTest& test) {
        skip_space();
        for (const auto& [name, b] : {std::pair{std::string_view("even"), 0}, {"odd", 1}})
            if (lowercase(text_.substr(position_, name.size())) == name) {
                position_ += name.size();
                test.a = 2;
                test.b = b;
                return;
            }
        const bool negative = peek() == '-';
        if (negative || peek() == '+')
            ++position_;
        const auto first = digits();
        if (peek() != 'n' && peek() != 'N') {
            if (first.empty())
                invalid();
            test.b = integer(first, negative);
            return;
        }
        ++position_;
        test.a = first.empty() ? (negative ? -1 : 1) : integer(first, negative);
        skip_space();
        if (peek() != '+' && peek() != '-')
            return;
        const bool subtracted = text_[position_++] == '-';
        skip_space();
        const auto second = digits();
        if (second.empty())
            invalid();
        test.b = integer(second, subtracted);
    }

    UiSelectorTest pseudo() {
        ++position_;
        if (peek() == ':')
            unsupported("a pseudo-element");
        const std::string name = lowercase(identifier());
        using Kind = UiSelectorTestKind;
        static constexpr std::pair<std::string_view, Kind> plain[] = {
            {"hover", Kind::Hover},
            {"active", Kind::Active},
            {"focus", Kind::Focus},
            {"focus-visible", Kind::FocusVisible},
            {"focus-within", Kind::FocusWithin},
            {"disabled", Kind::Disabled},
            {"checked", Kind::Checked},
            {"only-child", Kind::OnlyChild},
            {"only-of-type", Kind::OnlyOfType},
            {"root", Kind::Root},
            {"empty", Kind::Empty},
            {"scope", Kind::Scope},
        };
        static constexpr std::pair<std::string_view, Kind> ends[] = {
            {"first-child", Kind::NthChild},
            {"last-child", Kind::NthLastChild},
            {"first-of-type", Kind::NthOfType},
            {"last-of-type", Kind::NthLastOfType},
        };
        static constexpr std::pair<std::string_view, Kind> indexed[] = {
            {"nth-child", Kind::NthChild},
            {"nth-last-child", Kind::NthLastChild},
            {"nth-of-type", Kind::NthOfType},
            {"nth-last-of-type", Kind::NthLastOfType},
        };
        static constexpr std::pair<std::string_view, Kind> lists[] = {
            {"not", Kind::Not},
            {"is", Kind::Is},
            {"where", Kind::Where},
            {"has", Kind::Has},
        };
        const auto named = [&](const auto& kinds) -> std::optional<Kind> {
            for (const auto& [candidate, kind] : kinds)
                if (candidate == name)
                    return kind;
            return std::nullopt;
        };
        const bool function = take('(');
        const auto simple = named(plain);
        const auto end = named(ends);
        if (simple || end) {
            if (function)
                invalid();
            UiSelectorTest test{simple ? *simple : *end, {}, {}};
            if (end)
                test.b = 1;
            return test;
        }
        const auto index = named(indexed);
        const auto nested = named(lists);
        const bool language = name == "lang";
        if (!index && !nested && !language)
            unsupported("':" + name + "'");
        if (!function)
            invalid();
        UiSelectorTest test{index ? *index : nested ? *nested : Kind::Lang, {}, {}};
        if (index) {
            formula(test);
            skip_space();
            if (at_identifier()) {
                if (lowercase(identifier()) == "of")
                    unsupported("an ':nth-*()' of a selector");
                invalid();
            }
        } else if (nested) {
            test.alternatives = nested_list(*nested);
        } else {
            skip_space();
            test.value = lowercase(text_or_identifier());
            skip_space();
            if (peek() == ',')
                unsupported("several languages");
        }
        close(')');
        return test;
    }

    std::vector<Sequence> nested_list(UiSelectorTestKind kind) {
        if (++depth_ > 64)
            unsupported("too many nested lists");
        const bool relative = kind == UiSelectorTestKind::Has;
        const bool forgiving = kind == UiSelectorTestKind::Is || kind == UiSelectorTestKind::Where;
        if (relative && relative_)
            invalid();
        relative_ = relative_ || relative;
        forgiving_ += forgiving ? 1 : 0;
        auto result = list(relative);
        forgiving_ -= forgiving ? 1 : 0;
        if (relative)
            relative_ = false;
        --depth_;
        return result;
    }

    std::optional<UiSelectorRelation> combinator() {
        if (take('>'))
            return UiSelectorRelation::Child;
        if (take('+'))
            return UiSelectorRelation::Next;
        if (take('~'))
            return UiSelectorRelation::Following;
        return std::nullopt;
    }

    std::vector<UiSelectorTest> compound() {
        std::vector<UiSelectorTest> tests;
        const auto start = position_;
        if (peek() != '*' && at_identifier())
            tests.push_back({UiSelectorTestKind::Tag, identifier(), {}});
        else
            take('*');
        if (peek() == '|')
            unsupported("a namespace");
        for (;;) {
            if (take('#'))
                tests.push_back({UiSelectorTestKind::Id, identifier(), {}});
            else if (take('.'))
                tests.push_back({UiSelectorTestKind::Class, identifier(), {}});
            else if (peek() == '[')
                tests.push_back(attribute());
            else if (peek() == ':')
                tests.push_back(pseudo());
            else
                break;
        }
        if (position_ == start)
            invalid();
        return tests;
    }

    /** One complex selector; `relative` is an entry of `:has`, led by its combinator or none. */
    Sequence sequence(bool relative) {
        Sequence steps;
        auto relation = relative ? combinator().value_or(UiSelectorRelation::Descendant)
                                 : UiSelectorRelation::Self;
        for (;;) {
            skip_space();
            steps.push_back({relation, compound()});
            const bool spaced = skip_space();
            if (at_end() || peek() == ',' || (depth_ > 0 && peek() == ')'))
                return steps;
            const auto named = combinator();
            if (!named && !spaced)
                invalid();
            relation = named.value_or(UiSelectorRelation::Descendant);
        }
    }

    std::vector<Sequence> list(bool relative = false) {
        std::vector<Sequence> result;
        do {
            skip_space();
            result.push_back(sequence(relative));
        } while (take(','));
        return result;
    }
};
} // namespace detail

/** The selector list a query's run-time text names (`detail::UiSelectorParser`). */
inline std::vector<std::vector<UiSelectorStep>> parse_ui_selector_list(std::string_view source) {
    return detail::UiSelectorParser(source).parse();
}
