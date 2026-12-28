// Decodes each WAVE file it is given to 48 kHz, printing the frames, and the peak away from the
// ends, of the channel that results.
#include "pal_audio_labsound.cpp"

#include <fstream>
#include <iostream>
#include <iterator>

#include "labsound-fixture.hpp"

const char* bbl::pal::bblite_build_stamp() { return "audio-decode-rate"; }

int main(int argc, char** argv) {
    for (int index = 1; index < argc; ++index) {
        std::ifstream file(argv[index], std::ios::binary);
        const std::vector<std::uint8_t> bytes{std::istreambuf_iterator<char>(file), {}};
        const auto decoded = bbl::pal::audio_decode_channels(bytes, 48000.0);
        if (!decoded || decoded->channels.size() != 1 || decoded->sample_rate != 48000.0f)
            return 1;
        const auto& channel = decoded->channels[0];
        std::cout << "decoded " << channel.size() << ' '
                  << labsound_fixture::fixed(
                         labsound_fixture::peak(channel, 480, channel.size() - 480))
                  << '\n';
    }
    return 0;
}
