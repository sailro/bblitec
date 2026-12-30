#include "pal_audio_labsound.cpp"

#include <cstdlib>
#include <iostream>
#include <string>

#define LABSOUND_FIXTURE_ENVIRONMENT
#include "labsound-fixture.hpp"

using namespace bbl::pal;
using namespace labsound_fixture;

/**
 * Each group of six arguments starts a source over a rising 960-frame
 * buffer: when, offset, duration ("-" absent), loop, playback rate, the
 * buffer's sample rate. Prints whether it ended, then the first 2304
 * rendered samples.
 */
int main(int argc, char** argv) {
    _putenv_s("BBLITE_AUDIO_CAPTURE", "fixture-unused.wav");
    for (int at = 1; at + 5 < argc; at += 6) {
        const auto context = audio_create_context();
        const auto source = audio_create_buffer_source(context);
        const auto buffer = audio_create_buffer(context, 1, 960, std::atof(argv[at + 5]));
        auto channel = audio_buffer_channel(buffer, 0);
        for (std::size_t index = 0; index < channel.size(); ++index)
            channel[index] = static_cast<float>(index + 1) / 1024.0f;
        audio_set_buffer(source, buffer);
        audio_set_loop(source, std::string(argv[at + 3]) == "1");
        audio_param_set_value(audio_node_param(source, AudioParamName::PlaybackRate),
                              std::atof(argv[at + 4]));
        audio_connect(source, audio_destination(context));
        bool ended = false;
        std::dynamic_pointer_cast<lab::AudioScheduledSourceNode>(require_node(source))
            ->setOnEnded([&] { ended = true; });
        const std::string duration = argv[at + 2];
        audio_node_start(source, std::atof(argv[at]), std::atof(argv[at + 1]),
                         duration == "-" ? bbl::js::Nullable<double>{}
                                         : bbl::js::Nullable<double>{std::atof(duration.c_str())});
        const auto pcm = render(context, 2304);
        require_context(context.value).context->dispatchEvents();
        std::cout << ended;
        for (const float sample : samples(*pcm).first(2304))
            std::cout << ' ' << sample;
        std::cout << '\n';
        audio_close_context(context);
    }
    return 0;
}
