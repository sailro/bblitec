// Selector text read at run time: the steps it parses to and the DOMException it throws.
#include <bblite/runtime.hpp>
#include <cassert>
#include <cstdio>
#include <string>
#include <string_view>

namespace {
using Kind = bbl::UiSelectorTestKind;
using Relation = bbl::UiSelectorRelation;

std::string failure(std::string_view text) {
    try {
        static_cast<void>(bbl::parse_ui_selector_list(text));
    } catch (const bbl::js::NamedError& error) {
        return error.name;
    }
    return "";
}
void expect(std::string_view text, std::string_view name) {
    const std::string thrown = failure(text);
    if (thrown != name)
        std::fprintf(stderr, "'%s' threw '%s'\n", std::string(text).c_str(), thrown.c_str());
    assert(thrown == name);
}
bbl::UiSelectorTest only(std::string_view text) {
    const auto list = bbl::parse_ui_selector_list(text);
    assert(list.size() == 1 && list[0].size() == 1 && list[0][0].tests.size() == 1);
    return list[0][0].tests[0];
}
} // namespace

int main() {
    const auto list = bbl::parse_ui_selector_list(" div.a#b > * + i ~ u  b , .c\r\n.d ");
    assert(list.size() == 2 && list[0].size() == 5 && list[1].size() == 2);
    assert(list[0][0].tests.size() == 3 && list[0][0].tests[0].kind == Kind::Tag);
    assert(list[0][0].tests[1].name == "a" && list[0][0].tests[2].kind == Kind::Id);
    assert(list[0][0].relation == Relation::Self && list[0][1].relation == Relation::Child);
    assert(list[0][1].tests.empty() && list[0][2].relation == Relation::Next);
    assert(list[0][3].relation == Relation::Following);
    assert(list[0][4].relation == Relation::Descendant);

    assert(only("[data-x]").kind == Kind::Attribute && only("[data-x").name == "data-x");
    assert(only("[ data-x = 'a]\"b' ]").value == "a]\"b");
    assert(only("[x=\"a\\62 c\\\"\"]").value == "abc\"");
    assert(only("[x=\"open").value == "open");
    assert(only(".\\31 a").name == "1a" && only("#\\e9").name == "\xC3\xA9");
    assert(only(":lang('en-US')").value == "en-us");

    const auto nth = [](std::string_view text, int a, int b) {
        const auto test = only(text);
        return test.a == a && test.b == b;
    };
    assert(nth(":nth-child(odd)", 2, 1) && nth(":nth-of-type( EVEN )", 2, 0));
    assert(nth(":nth-child(-n+3)", -1, 3) && nth(":nth-last-child(2n - 1)", 2, -1));
    assert(nth(":nth-child(+4)", 0, 4) && nth(":last-of-type", 0, 1));

    const auto negated = only(":not(.a, b > i)");
    assert(negated.kind == Kind::Not && negated.alternatives.size() == 2);
    const auto has = only(":has(> .a, .b)");
    assert(has.alternatives[0][0].relation == Relation::Child);
    assert(has.alternatives[1][0].relation == Relation::Descendant);

    for (const std::string_view text : {"",
                                        " ",
                                        "a,",
                                        ",a",
                                        "a >",
                                        "> a",
                                        ".",
                                        ".1a",
                                        "#",
                                        "a b)",
                                        "[]",
                                        "[x=]",
                                        "[x=a b]",
                                        "[x!=a]",
                                        "[x=\"a\nb\"]",
                                        ":nth-child()",
                                        ":nth-child(3x)",
                                        ":nth-child(2n+)",
                                        ":hover()",
                                        ":not",
                                        ":not()",
                                        ":has(:has(a))",
                                        ":",
                                        "a$b"})
        expect(text, "SyntaxError");
    for (const std::string_view text :
         {"a::before", ":target", "[x~=a]", "[x=a i]", "svg|a", "[*|x]", "a/**/b", ":is(..)",
          ":nth-child(2 of .a)", ":lang(en, fr)", ":nth-child(99999999999)"})
        expect(text, "NotSupportedError");
    assert(failure(std::string("[x=\"a\0b\"]", 9)).empty());
}
