/**
 * AudioBuffer allocation, container decoding, and AudioBufferSourceNode
 * properties for the LabSound audio PAL.
 */

#include <bblite/features/has_audio_buffer_source.hpp>
#include <bblite/features/has_audio_decode_file.hpp>
#include "pal_audio_labsound_internal.hpp"
#include "pal_runtime_trace.hpp"

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
#include "LabSound/core/SampledAudioNode.h"
#endif
#if BBLITE_HAS_AUDIO_DECODE_FILE
#include "pal_audio_decode.hpp"
#endif

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <limits>
#include <memory>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace bbl::pal {

namespace {

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
using audio_handles::context_of;
using audio_handles::pack;

AudioNodeRecord& require_buffer_source(AudioNodeHandle source) {
    ContextRecord& record = require_context(context_of(source.value));
    if (!std::dynamic_pointer_cast<lab::SampledAudioNode>(require_node(record, source)))
        throw std::runtime_error("Audio node is not a buffer source.");
    return *source.ownership;
}

/** A context's buffer whose channels are the `frames` samples `channel_samples(index)` makes. */
template <typename ChannelSamples>
AudioBufferHandle make_audio_buffer(AudioContextHandle context, std::uint32_t channels,
                                    std::uint32_t frames, double sample_rate,
                                    ChannelSamples channel_samples) {
    if (channels == 0 || frames == 0 || !(sample_rate > 0.0)) {
        throw std::runtime_error("Invalid AudioBuffer dimensions or sample rate.");
    }
    ContextRecord& context_record = require_context(context.value);
    auto buffer = std::make_shared<AudioBufferRecord>(channels, frames);
    buffer->channels.reserve(channels);
    for (std::uint32_t channel = 0; channel < channels; ++channel) {
        buffer->channels.push_back(channel_samples(channel));
    }
    buffer->bus.setSampleRate(static_cast<float>(sample_rate));
    for (std::uint32_t channel = 0; channel < channels; ++channel) {
        buffer->bus.setChannelMemory(static_cast<int>(channel), buffer->channels[channel].data(),
                                     static_cast<int>(frames));
    }
    auto entry = context_record.buffers.insert(std::move(buffer));
    entry.ownership->handle = pack(context.value, entry.index);
    return AudioBufferHandle{entry.ownership->handle, std::move(entry.ownership)};
}
#else
[[noreturn]] void buffer_sources_absent() {
    throw std::runtime_error("Audio buffer source support was not compiled.");
}
#endif

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
/**
 * Resample `source` to `target_rate` using 4-point Catmull-Rom cubic interpolation,
 * bypassing conversion when the rates already match. Targets the common 44.1 kHz -> 48 kHz
 * upsampling path (no anti-aliasing pre-filter for high-ratio downsampling) and avoids
 * libsamplerate's high-tap sinc converter (~85% of worker CPU during startup MP3 decoding).
 */
std::unique_ptr<lab::AudioBus> resample_audio_bus(std::unique_ptr<lab::AudioBus> source,
                                                  float target_rate) {
    if (!source || source->numberOfChannels() <= 0 || source->length() <= 0)
        return nullptr;
    const float source_rate = source->sampleRate();
    if (!(source_rate > 0.0f) || !(target_rate > 0.0f) ||
        std::abs(source_rate - target_rate) < 0.5f) {
        if (target_rate > 0.0f)
            source->setSampleRate(target_rate);
        return source;
    }
    const int channels = source->numberOfChannels();
    const int src_len = source->length();
    const double ratio = static_cast<double>(source_rate) / static_cast<double>(target_rate);
    const double scaled_len =
        std::ceil((static_cast<double>(src_len) * static_cast<double>(target_rate)) /
                  static_cast<double>(source_rate));
    if (!(scaled_len >= 1.0) ||
        scaled_len > static_cast<double>((std::numeric_limits<int>::max)()))
        return nullptr;
    const int dst_len = static_cast<int>(scaled_len);
    auto out = std::make_unique<lab::AudioBus>(channels, dst_len);
    out->setSampleRate(target_rate);
    for (int ch = 0; ch < channels; ++ch) {
        const float* src = source->channel(ch)->data();
        float* dst = out->channel(ch)->mutableData();
        const auto at = [src, src_len](int idx) noexcept -> float {
            if (idx <= 0)
                return src[0];
            if (idx >= src_len - 1)
                return src[src_len - 1];
            return src[idx];
        };
        for (int i = 0; i < dst_len; ++i) {
            const double pos = static_cast<double>(i) * ratio;
            const int idx = static_cast<int>(pos);
            const float t = static_cast<float>(pos - static_cast<double>(idx));
            const float y0 = at(idx - 1);
            const float y1 = at(idx);
            const float y2 = at(idx + 1);
            const float y3 = at(idx + 2);
            const float a0 = -0.5f * y0 + 1.5f * y1 - 1.5f * y2 + 0.5f * y3;
            const float a1 = y0 - 2.5f * y1 + 2.0f * y2 - 0.5f * y3;
            const float a2 = -0.5f * y0 + 0.5f * y2;
            const float a3 = y1;
            dst[i] = ((a0 * t + a1) * t + a2) * t + a3;
        }
    }
    return out;
}
#endif

} // namespace

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
std::shared_ptr<AudioBufferRecord> require_buffer(AudioBufferHandle buffer) {
    // Buffer data outlives its creating context. Validate its owned record,
    // which retains the packed identity even after the context registry dies.
    if (!buffer.value || !buffer.ownership || buffer.ownership->handle != buffer.value) {
        throw std::runtime_error("Invalid audio buffer handle.");
    }
    return buffer.ownership;
}

AudioBufferHandle allocate_audio_buffer(AudioContextHandle context, std::uint32_t channels,
                                        std::uint32_t frames, double sample_rate) {
    return make_audio_buffer(context, channels, frames, sample_rate,
                             [frames](std::uint32_t) { return bbl::js::F32Array(frames, 0.0f); });
}
#endif

AudioBufferHandle audio_create_buffer(AudioContextHandle context, std::uint32_t channels,
                                      std::uint32_t frames, double sample_rate) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    const AudioBufferHandle handle = allocate_audio_buffer(context, channels, frames, sample_rate);
    if (runtime_trace_enabled()) {
        std::fprintf(stderr, "[bblite trace] audio buffer=%u channels=%u frames=%u rate=%.0f\n",
                     handle.value, channels, frames, sample_rate);
    }
    return handle;
#else
    (void)context;
    (void)channels;
    (void)frames;
    (void)sample_rate;
    buffer_sources_absent();
#endif
}

std::shared_ptr<const DecodedAudio>
audio_decode_samples([[maybe_unused]] const std::vector<std::uint8_t>& bytes,
                     [[maybe_unused]] double sample_rate) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    try {
        const auto extension = audio_container_extension(bytes);
        if (extension.empty())
            return nullptr;
        auto source = decode_audio_bus(bytes, extension);
        auto decoded = std::make_shared<DecodedAudio>();
        if (source)
            decoded->bus = resample_audio_bus(std::move(source), static_cast<float>(sample_rate));
        if (!decoded->bus || decoded->bus->numberOfChannels() <= 0 || decoded->bus->length() <= 0)
            return nullptr;
        return decoded;
    } catch (...) {
        return nullptr;
    }
#else
    return nullptr;
#endif
}

AudioBufferHandle
audio_buffer_from_decoded([[maybe_unused]] AudioContextHandle context,
                          [[maybe_unused]] const std::shared_ptr<const DecodedAudio>& decoded) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    if (!decoded)
        return {};
    try {
        const lab::AudioBus& bus = *decoded->bus;
        const auto frame_count = static_cast<std::uint32_t>(bus.length());
        // The decode is shared and const, and a page writes the buffer's channels: each is its
        // own storage, made from the decoded samples in one pass rather than zeroed first.
        return make_audio_buffer(
            context, static_cast<std::uint32_t>(bus.numberOfChannels()), frame_count,
            require_context(context.value).sample_rate, [&bus, frame_count](std::uint32_t channel) {
                const float* samples = bus.channel(static_cast<int>(channel))->data();
                return bbl::js::F32Array(samples, samples + frame_count);
            });
    } catch (...) {
        // Decode failure uses the optional-buffer sentinel.
        return {};
    }
#else
    return {};
#endif
}

AudioBufferHandle audio_decode_buffer(AudioContextHandle context,
                                      const bbl::js::ArrayBuffer& encoded) {
    try {
        const std::vector<std::uint8_t> bytes(encoded.data(),
                                              encoded.data() + encoded.byte_length());
        return audio_buffer_from_decoded(
            context, audio_decode_samples(bytes, require_context(context.value).sample_rate));
    } catch (...) {
        // Decode failure uses the optional-buffer sentinel.
        return {};
    }
}

bbl::js::F32Array audio_buffer_channel(AudioBufferHandle buffer, std::uint32_t channel) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    auto record = require_buffer(buffer);
    if (channel >= record->channels.size()) {
        throw std::runtime_error("AudioBuffer channel index is out of range.");
    }
    return record->channels[channel];
#else
    (void)buffer;
    (void)channel;
    buffer_sources_absent();
#endif
}

AudioNodeHandle audio_create_buffer_source(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    return create_node<lab::SampledAudioNode>(context);
#else
    (void)context;
    buffer_sources_absent();
#endif
}

AudioNodeHandle audio_create_buffer_source(AudioContextHandle context,
                                           const AudioBufferSourceInit& options) {
    auto source = audio_create_buffer_source(context);
    if (options.buffer)
        audio_set_buffer(source, *options.buffer);
    return source;
}

double audio_buffer_property(AudioBufferHandle buffer, AudioBufferProperty property) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    const auto record = require_buffer(buffer);
    switch (property) {
    case AudioBufferProperty::Duration:
        return static_cast<double>(record->bus.length()) / record->bus.sampleRate();
    case AudioBufferProperty::Length:
        return static_cast<double>(record->bus.length());
    case AudioBufferProperty::SampleRate:
        return record->bus.sampleRate();
    case AudioBufferProperty::NumberOfChannels:
        return static_cast<double>(record->channels.size());
    }
    throw std::logic_error("Unknown AudioBuffer property.");
#else
    (void)buffer;
    (void)property;
    buffer_sources_absent();
#endif
}

void audio_buffer_copy(AudioBufferHandle buffer, bbl::js::F32Array samples, std::uint32_t channel,
                       std::uint32_t offset, AudioBufferCopy direction) {
    auto channel_data = audio_buffer_channel(buffer, channel);
    if (offset >= channel_data.size())
        return;
    const auto count = std::min(samples.size(), channel_data.size() - offset);
    // A source view can overlap its destination. Snapshot only the copied
    // samples and use typed-array loads/stores for ArrayBuffer-backed views.
    auto source = direction == AudioBufferCopy::ToChannel
                      ? samples.copy_range(0, count)
                      : channel_data.copy_range(offset, offset + count);
    auto destination = direction == AudioBufferCopy::ToChannel ? channel_data : samples;
    const auto start = direction == AudioBufferCopy::ToChannel ? offset : 0u;
    for (std::size_t index = 0; index < count; ++index)
        destination.store(start + index, source.load(index));
}

bbl::js::Nullable<AudioBufferHandle> audio_source_buffer(AudioNodeHandle source) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    const auto& buffer = require_buffer_source(source).buffer;
    if (!buffer.value)
        return std::nullopt;
    return buffer;
#else
    (void)source;
    buffer_sources_absent();
#endif
}

void audio_set_buffer(AudioNodeHandle source, AudioBufferHandle buffer) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    auto& context = require_context(context_of(source.value));
    lab::ContextRenderLock render(context.context.get(), "bblite audio buffer assignment");
    const auto sampled =
        std::static_pointer_cast<lab::SampledAudioNode>(require_buffer_source(source).node);
    const auto& buffer_record = require_buffer(buffer);
    // Alias the bus to the buffer owner: LabSound can keep playing after JS
    // releases its AudioBuffer handle, without dangling channel memory.
    sampled->setBus(std::shared_ptr<lab::AudioBus>(buffer_record, &buffer_record->bus));
    // Configure channels before the first pull can select an in-place bus.
    // LabSound applies its queued buffer inside process(), after that selection.
    sampled->output(0)->setNumberOfChannels(render, buffer_record->bus.numberOfChannels());
    sampled->output(0)->updateRenderingState(render);
    source.ownership->buffer = buffer;
    if (runtime_trace_enabled()) {
        float peak = 0.0f;
        for (const auto& channel : buffer_record->channels) {
            for (const float sample : channel) {
                peak = std::max(peak, std::fabs(sample));
            }
        }
        std::fprintf(stderr, "[bblite trace] audio source=%u set-buffer=%u peak=%.6f\n",
                     source.value, buffer.value, peak);
    }
#else
    (void)source;
    (void)buffer;
    buffer_sources_absent();
#endif
}

bool audio_loop(AudioNodeHandle source) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    return require_buffer_source(source).source_loop;
#else
    (void)source;
    buffer_sources_absent();
#endif
}

double audio_loop_start(AudioNodeHandle source) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    return require_buffer_source(source).source_loop_start;
#else
    (void)source;
    buffer_sources_absent();
#endif
}

double audio_loop_end(AudioNodeHandle source) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    return require_buffer_source(source).source_loop_end;
#else
    (void)source;
    buffer_sources_absent();
#endif
}

void audio_set_loop_start(AudioNodeHandle source, double seconds) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    if (!std::isfinite(seconds))
        throw js::NamedError("TypeError", "loopStart must be a finite number.");
    require_buffer_source(source).source_loop_start = seconds;
#else
    (void)source;
    (void)seconds;
    buffer_sources_absent();
#endif
}

void audio_set_loop_end(AudioNodeHandle source, double seconds) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    if (!std::isfinite(seconds))
        throw js::NamedError("TypeError", "loopEnd must be a finite number.");
    require_buffer_source(source).source_loop_end = seconds;
#else
    (void)source;
    (void)seconds;
    buffer_sources_absent();
#endif
}

void audio_set_loop(AudioNodeHandle source, bool enabled) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    require_buffer_source(source).source_loop = enabled;
#else
    (void)source;
    (void)enabled;
    buffer_sources_absent();
#endif
}

} // namespace bbl::pal
