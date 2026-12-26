#include "pal_ui_rml.cpp"
#include <algorithm>
#include <new>

namespace {
/** Keeps a deleted element's memory zeroed, so a later write to it shows. */
class RemovedProbe final : public Rml::Element {
public:
    explicit RemovedProbe(const Rml::String& tag) : Element(tag) {}
    static void operator delete(void* memory) {
        std::memset(memory, 0, sizeof(RemovedProbe));
        released.push_back(static_cast<unsigned char*>(memory));
    }
    static bool untouched() {
        return std::all_of(released.begin(), released.end(), [](const unsigned char* memory) {
            return std::all_of(memory, memory + sizeof(RemovedProbe),
                               [](unsigned char byte) { return byte == 0; });
        });
    }
    static inline std::vector<unsigned char*> released;
};
} // namespace
namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window = SDL_CreateWindow("UI stacking removal", 320, 240, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        Rml::ElementInstancerGeneric<RemovedProbe> probe;
        pal::UiRmlRuntime runtime(engine, window, 320, 240);
        Rml::Factory::RegisterElementInstancer("probe", &probe);
        auto* document = runtime.context->CreateDocument();
        document->SetInnerRML("<div id='layer'><probe id='removed'/><div id='kept'/></div>");
        document->Show();
        auto* layer = document->GetElementById("layer");
        auto* kept = document->GetElementById("kept");
        layer->SetProperty("transform", "translateX(10px)");
        kept->SetProperty("transform", "translateY(5px)");
        runtime.context->Update();
        // A render lists the layer's children in paint order.
        static_cast<void>(pal::record_ui_rml_frame(runtime, 320, 240));

        layer->RemoveChild(document->GetElementById("removed"));
        check(RemovedProbe::released.size() == 1, "the removed element is deleted");
        layer->SetProperty("transform", "translateX(40px)");
        runtime.context->Update();
        // A layout query between renders resolves the layer's new transform.
        const auto* moved = layer->EnsureTransformMatrix();
        check(moved && (*moved * Rml::Vector4f(0, 0, 0, 1)).x == 40, "the layer's new transform");
        check(RemovedProbe::untouched(), "the layer's update leaves a deleted child alone");
        const auto* follows = kept->EnsureTransformMatrix();
        check(follows && (*follows * Rml::Vector4f(0, 0, 0, 1)).x == 40,
              "a remaining child follows the layer");
        document->Close();
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI stacking removal failure: %s\n", error.what());
    return 1;
}
