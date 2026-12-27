#include "pal_audio_labsound.cpp"
#define main generated_main
#include "../../artifacts/audio-context-check/program.hpp"
#undef main
#include <cassert>

#define LABSOUND_FIXTURE_ENVIRONMENT
#include "labsound-fixture.hpp"
namespace bbl::pal {
Engine& window_document_engine() {
    static Engine document;
    return document;
}
} // namespace bbl::pal
#include "realm-application-fixture.hpp"

int main() try {
    assert(generated_main() == 0);
    assert(bbl::pal::contexts().empty());
    // Its closed devices leave SDL's audio up for the run.
    assert(SDL_WasInit(SDL_INIT_AUDIO));
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
