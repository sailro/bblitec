#include "pal_ui_rml.cpp"

namespace {
double fixture_time = 1000;

class UpdateProbe final : public Rml::Element {
public:
    explicit UpdateProbe(const Rml::String& tag) : Element(tag) {
        if (tag == "passive")
            UseDemandUpdates();
    }
    void OnUpdate() override { ++updates; }
    int updates = 0;
};
} // namespace
namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return fixture_time; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window = SDL_CreateWindow("UI visibility fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "fade-open",
                           "visibility:visible;opacity:1;transition:opacity 0.2s linear;");
        ui_add_class_style(
            engine, sheet, "fade-closed",
            "visibility:hidden;opacity:0;transition:opacity 0.2s linear,visibility 0s linear 0.2s;");
        ui_append_to_root(engine, sheet);
        const auto parent = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, parent, "style",
            "position:absolute;left:20px;top:20px;width:120px;height:50px;background-color:#ff0000;visibility:hidden;z-index:2;");
        ui_append_to_root(engine, parent);
        const auto inherited = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, inherited, "style",
            "position:absolute;left:10px;top:10px;width:20px;height:20px;background-color:#0000ff;pointer-events:auto;");
        ui_append_child(engine, parent, inherited);
        const auto shown = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, shown, "style",
            "position:absolute;left:50px;top:10px;width:20px;height:20px;background-color:#00ff00;visibility:visible;pointer-events:auto;");
        ui_append_child(engine, parent, shown);
        const auto delayed = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, delayed, "style",
            "position:absolute;left:200px;top:20px;width:60px;height:30px;background-color:#123456;");
        ui_set_attribute(engine, delayed, "class", "fade-open");
        ui_append_to_root(engine, delayed);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        update();
        auto* p = runtime.projected_elements.at(parent.value).element;
        auto* hidden = runtime.projected_elements.at(inherited.value).element;
        auto* visible = runtime.projected_elements.at(shown.value).element;
        auto* fade = runtime.projected_elements.at(delayed.value).element;
        check(!p->IsVisible() && !hidden->IsVisible(), "visibility inheritance");
        check(visible->IsVisible(true), "visible child beneath hidden ancestor");
        check(p->GetBox().GetSize().x == 120.f && p->GetBox().GetSize().y == 50.f,
              "hidden layout retained");
        const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
        const auto painted = [&](uint8_t red, uint8_t green, uint8_t blue) {
            return std::any_of(frame.vertices.begin(), frame.vertices.end(), [&](const auto& v) {
                return v.red == red && v.green == green && v.blue == blue && v.alpha == 255;
            });
        };
        check(!painted(255, 0, 0) && !painted(0, 0, 255) && painted(0, 255, 0),
              "visibility paint and stacking context");
        check(runtime.context->GetElementAtPoint({75, 35}) == visible,
              "visible descendant hit testing");
        check(runtime.context->GetElementAtPoint({35, 35}) != hidden,
              "hidden descendant hit testing");
        check(!hidden->Focus() && visible->Focus(), "visibility focus eligibility");
        ui_set_style_property(engine, parent, "display", "none");
        update();
        check(!visible->IsVisible(true), "display none still hides the entire subtree");
        ui_set_style_property(engine, parent, "display", "");
        ui_set_style_property(engine, parent, "visibility", "visible");
        update();
        check(hidden->IsVisible(true), "visibility inheritance updates");
        ui_set_attribute(engine, delayed, "class", "fade-closed");
        update();
        fixture_time += 100;
        update();
        check(fade->IsVisible() && fade->GetComputedValues().group_opacity() > 0.1f &&
                  fade->GetComputedValues().group_opacity() < 0.9f,
              "delayed hiding preserves the fade");
        fixture_time += 100;
        update();
        fixture_time += 10;
        update();
        check(!fade->IsVisible(), "zero-duration transition completes after its delay");
        ui_set_attribute(engine, delayed, "class", "fade-open");
        update();
        fixture_time += 1;
        update();
        check(fade->IsVisible(), "zero-duration visibility restoration");

        // HTML focus fixup rule: a focused descendant inside a container that transitions to
        // visibility:hidden loses focus once the delayed visibility transition completes.
        const auto modal_btn = ui_create_element(engine, "button");
        ui_set_text(engine, modal_btn, "Close");
        ui_append_child(engine, delayed, modal_btn);
        update();
        ui_focus(engine, modal_btn, false);
        update();
        check(ui_active_element(engine) == modal_btn, "visible button holds focus");
        ui_set_attribute(engine, delayed, "class", "fade-closed");
        update();
        fixture_time += 100;
        update();
        check(ui_active_element(engine) == modal_btn,
              "button keeps focus while visibility transition is still delayed");
        fixture_time += 110;
        update();
        check(!fade->IsVisible(), "container transitions to hidden after delay");
        check(ui_active_element(engine).value == invalid_handle,
              "focused descendant clears focus when ancestor transitions to visibility:hidden");
        check(runtime.context->GetFocusElement() !=
                  runtime.projected_elements.at(modal_btn.value).element,
              "RmlUi focus also clears when element becomes hidden");

        // Regression: revealing a display:none descendant inside a position:absolute container
        // whose layout was already cached must dirty ancestor layout and produce a non-zero box.
        const auto abs_host = ui_create_element(engine, "div");
        ui_set_style_property(engine, abs_host, "position", "absolute");
        ui_set_style_property(engine, abs_host, "left", "0px");
        ui_set_style_property(engine, abs_host, "top", "0px");
        ui_set_style_property(engine, abs_host, "width", "300px");
        ui_set_style_property(engine, abs_host, "height", "200px");
        const auto hidden_btn = ui_create_element(engine, "button");
        ui_set_style_property(engine, hidden_btn, "position", "absolute");
        ui_set_style_property(engine, hidden_btn, "right", "10px");
        ui_set_style_property(engine, hidden_btn, "bottom", "10px");
        ui_set_style_property(engine, hidden_btn, "width", "96px");
        ui_set_style_property(engine, hidden_btn, "height", "96px");
        ui_set_style_property(engine, hidden_btn, "display", "none");
        ui_set_text(engine, hidden_btn, "Kick");
        ui_append_child(engine, abs_host, hidden_btn);
        ui_append_to_root(engine, abs_host);
        update();
        auto* raw_btn = runtime.projected_elements.at(hidden_btn.value).element;
        check(raw_btn->GetBox().GetSize(Rml::BoxArea::Border).x == 0.0f,
              "initially display:none button has zero box");
        ui_set_style_property(engine, hidden_btn, "display", "flex");
        update();
        const auto revealed = raw_btn->GetBox().GetSize(Rml::BoxArea::Border);
        check(revealed.x >= 90.0f && revealed.y >= 90.0f,
              "revealed display:none button inside absolute container gets laid out");
    }
    {
        Engine engine;
        Rml::ElementInstancerGeneric<UpdateProbe> probe;
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        Rml::Factory::RegisterElementInstancer("passive", &probe);
        Rml::Factory::RegisterElementInstancer("polling", &probe);
        auto* document = runtime.context->CreateDocument();
        document->SetInnerRML("<div id='outer'><div id='branch'><passive id='leaf'/></div>"
                              "<div><polling id='control'/></div></div><div id='other'/>");
        document->Show();
        auto* outer = document->GetElementById("outer");
        auto* branch = document->GetElementById("branch");
        auto* other = document->GetElementById("other");
        auto* leaf = static_cast<UpdateProbe*>(document->GetElementById("leaf"));
        auto* control = static_cast<UpdateProbe*>(document->GetElementById("control"));
        const auto update = [&] { runtime.context->Update(); };
        check(leaf && control && branch && outer && other, "update probe tree");
        leaf->SetProperty("display", "block");
        leaf->SetProperty("width", "var(--size, 10px)");
        update();
        update();
        const int quiet = leaf->updates, polls = control->updates;
        update();
        check(quiet > 0 && leaf->updates == quiet, "skip a clean passive branch");
        check(control->updates == polls + 1, "custom controls still poll under a clean parent");
        outer->SetProperty("display", "none");
        update();
        check(!leaf->IsDisplayed(), "ancestor hides a clean branch");
        outer->SetProperty("display", "block");
        outer->SetProperty("--size", "24px");
        update();
        check(leaf->IsDisplayed() && leaf->GetClientWidth() == 24,
              "ancestor display and custom properties reach the leaf");
        outer->RemoveProperty("--size");
        update();
        check(leaf->GetClientWidth() == 10, "variable removal restores the fallback");
        document->SetStyleSheetContainer(Rml::Factory::InstanceStyleSheetString(
            "details > summary:not(:first-of-type), .row:nth-child(2), .marker + .item,"
            ".warn:empty, .list:has(> .chosen) { background-color:red; }"));
        update();
        update();
        const int before_insert = leaf->updates;
        auto* sibling = outer->InsertBefore(document->CreateElement("div"), branch);
        update();
        check(leaf->updates == before_insert,
              "inserting an unrelated sibling leaves the branch clean");
        sibling->SetClass("marker", true);
        update();
        check(leaf->updates == before_insert, "a sibling selector cannot target this branch");
        outer->RemoveChild(sibling);
        update();
        check(leaf->updates == before_insert,
              "removing an unrelated sibling leaves the branch clean");
        auto detached = outer->RemoveChild(branch);
        update();
        leaf->SetProperty("width", "37px");
        other->AppendChild(std::move(detached));
        update();
        check(leaf->GetClientWidth() == 37, "a pending branch wakes its new ancestors");
        document->Close();
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI visibility failure: %s\n", error.what());
    return 1;
}
