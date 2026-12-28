#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI child selector fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        const auto rule = [&](const char* tag, const char* style) {
            ui_add_style_rule(engine, sheet,
                              {.selector = UiStyleSelectorKind::TagChildClass,
                               .primary = "entry",
                               .tag = tag,
                               .style = style});
        };
        rule("div", "background-color:#ff0000;");
        rule("span", "background-color:#00ff00;");
        rule("body", "background-color:#0000ff;");
        rule("html", "background-color:#ffff00;");
        ui_add_style_rule(engine, sheet,
                          {.selector = UiStyleSelectorKind::TagChildClass,
                           .primary = "entry",
                           .secondary = "active",
                           .tag = "span",
                           .style = "background-color:#00ffff;"});
        // Later source order cannot overcome a parent tag's specificity.
        ui_add_class_style(engine, sheet, "entry", "background-color:#111111;");
        ui_add_class_style(engine, sheet, "other", "background-color:#222222;");
        ui_append_to_root(engine, sheet);
        const auto parent = ui_create_element(engine, "div");
        const auto middle = ui_create_element(engine, "p");
        const auto alternate = ui_create_element(engine, "span");
        const auto create = [&] {
            const auto element = ui_create_element(engine, "button");
            ui_set_attribute(engine, element, "class", "entry");
            ui_set_attribute(engine, element, "style", "width:40px;height:30px;");
            return element;
        };
        const auto direct = create(), nested = create(), root = create();
        ui_append_child(engine, parent, direct);
        ui_append_child(engine, parent, middle);
        ui_append_child(engine, middle, nested);
        ui_append_to_root(engine, parent);
        ui_append_to_root(engine, alternate);
        ui_append_to_root(engine, root);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* original = runtime.projected_elements.at(direct.value).element;
        const auto color = [&](UiElementHandle handle, std::uint8_t red, std::uint8_t green,
                               std::uint8_t blue) {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* element = runtime.projected_elements.at(handle.value).element;
            const auto actual =
                element->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>();
            if (actual.red != red || actual.green != green || actual.blue != blue ||
                actual.alpha != 255)
                std::fprintf(stderr,
                             "Element %u expected %u,%u,%u; actual %u,%u,%u,%u; parent %s\n",
                             handle.value, red, green, blue, actual.red, actual.green, actual.blue,
                             actual.alpha, element->GetParentNode()->GetTagName().c_str());
            assert(actual.red == red && actual.green == green && actual.blue == blue &&
                   actual.alpha == 255);
        };
        color(direct, 255, 0, 0);
        color(nested, 17, 17, 17);
        color(root, 0, 0, 255);
        assert(runtime.style_rule_selectors.at(0)->matches(
            runtime.projected_elements.at(direct.value).element, 0));
        assert(!runtime.style_rule_selectors.at(0)->matches(
            runtime.projected_elements.at(nested.value).element, 0));
        ui_remove(engine, direct);
        ui_append_to_root(engine, direct);
        color(direct, 0, 0, 255);
        assert(!runtime.style_rule_selectors.at(0)->matches(
            runtime.projected_elements.at(direct.value).element, 0));
        ui_remove(engine, direct);
        ui_append_child(engine, alternate, direct);
        color(direct, 0, 255, 0);
        ui_set_attribute(engine, direct, "class", "other");
        color(direct, 34, 34, 34);
        ui_set_attribute(engine, direct, "class", "entry");
        color(direct, 0, 255, 0);
        ui_set_attribute(engine, direct, "class", "entry active");
        color(direct, 0, 255, 255);
        ui_remove(engine, direct);
        ui_remove(engine, alternate);
        ui_append_to_root(engine, direct);
        color(direct, 0, 0, 255);
        assert(runtime.projected_elements.at(direct.value).element == original);
        // The script keeps a detached button alive, not its old native listeners.
        const auto button = ui_create_element(engine, "button");
        int calls = 0;
        on_dom_pointer(engine, DomEventTarget::node(button), "click", 1,
                       [&](const PlatformMouseEvent&) {
                           if (++calls == 1) {
                               ui_remove(engine, button);
                               pal::update_ui_rml_runtime(runtime, 640, 480);
                               ui_append_child(engine, parent, button);
                               pal::update_ui_rml_runtime(runtime, 640, 480);
                           }
                       });
        const auto retained = runtime.listeners.size();
        for (int i = 0; i < 4; ++i) {
            ui_append_child(engine, parent, button);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* control = runtime.projected_elements.at(button.value).element;
            control->DispatchEvent("click", {});
            assert(calls == i + 1);
            ui_remove(engine, button);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            assert(!runtime.projected_elements.at(button.value).element);
            assert(runtime.listeners.size() == retained);
        }
    }
    {
        Engine engine;
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* document = runtime.context->CreateDocument();
        const auto sheet = [&](const std::string& selector) {
            document->SetStyleSheetContainer(Rml::Factory::InstanceStyleSheetString(
                "div { background-color: #000000; }" + selector +
                " { background-color: #aa0000; }"));
        };
        document->SetInnerRML(
            "<div id='row' class='group'><div id='box'><div id='leaf'/></div></div>"
            "<div id='next'><div id='other'/></div><div id='last'/>");
        document->Show();
        auto* box = document->GetElementById("box");
        auto* leaf = document->GetElementById("leaf");
        auto* row = document->GetElementById("row");
        assert(row && box && leaf);
        const auto check = [&](const char* id, bool active) {
            runtime.context->Update();
            auto* target = document->GetElementById(id);
            const auto color =
                target->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>();
            assert(color.red == (active ? 0xaa : 0));
        };
        // Index only a required attribute. The rest of the compound and the
        // originating element of a pseudo-element still participate in matching.
        sheet("[data-flag][data-level=high], [data-flag]::before");
        auto* before = box->AppendChild(document->CreateElement("span"));
        before->SetPseudoElement(Rml::Element::PseudoElement::Before);
        const auto check_flag = [&](bool active, bool high) {
            check("box", high);
            const auto color =
                before->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>();
            assert(color.red == (active ? 0xaa : 0));
        };
        check_flag(false, false);
        box->SetAttribute("data-flag", "");
        check_flag(true, false);
        box->SetAttribute("data-level", "high");
        check_flag(true, true);
        box->SetAttribute("data-level", "low");
        check_flag(true, false);
        box->RemoveAttribute("data-flag");
        check_flag(false, false);
        box->RemoveChild(before);
        // Child-list changes can affect a nested positional predicate, a following
        // sibling's descendants, or the parent's own :empty match and its siblings.
        sheet("#box:not(:first-child) #leaf");
        check("leaf", false);
        auto* first = row->InsertBefore(document->CreateElement("div"), box);
        check("leaf", true);
        sheet(".marker + #box #leaf, #box:nth-last-child(2)");
        check("leaf", false);
        first->SetClass("marker", true);
        check("leaf", true);
        auto* tail = row->AppendChild(document->CreateElement("div"));
        check("box", true);
        row->RemoveChild(tail);
        check("box", false);
        row->RemoveChild(first);
        check("leaf", false);
        sheet("#row:empty + #next #other");
        check("other", false);
        auto content = row->RemoveChild(box);
        check("other", true);
        row->AppendChild(std::move(content));
        check("other", false);
        // A changed leaf can affect the subject, its descendants and its following siblings.
        sheet("div.group#row:has(> #box > .chosen), .group:has(.chosen) #box, "
              ".group:has(> #box > .chosen) + #next #other, .group:has(.chosen) ~ #last");
        check("row", false);
        leaf->SetClass("chosen", true);
        for (auto id : {"row", "box", "other", "last"})
            check(id, true);
        auto removed = box->RemoveChild(leaf);
        for (auto id : {"row", "box", "other", "last"})
            check(id, false);
        box->AppendChild(std::move(removed));
        check("other", true);
        row->SetClass("group", false);
        check("other", false);
        row->SetClass("group", true);
        check("row", true);
        leaf->SetClass("chosen", false);
        check("last", false);
        sheet(".group:has(> #box:hover) #leaf");
        check("leaf", false);
        box->SetPseudoClass("hover", true);
        check("leaf", true);
        box->SetPseudoClass("hover", false);
        check("leaf", false);
        // Relative siblings and nested predicates can reach beyond the ancestor chain.
        sheet(".group:not(:has(.chosen)), #next:has(+ .chosen)");
        check("row", true);
        leaf->SetClass("chosen", true);
        check("row", false);
        check("next", false);
        document->GetElementById("last")->SetClass("chosen", true);
        check("next", true);
        document->GetElementById("last")->SetClass("chosen", false);
        check("next", false);
        document->Close();
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
