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

/**
 * LabSound takes a source's loop when it starts. An edit that would change what a source plays
 * from then on is refused.
 */
void require_loop_edit_before_start(const AudioNodeRecord& source, const char* attribute) {
    if (source.source->started && !source.source->completed)
        throw std::runtime_error(std::string("Changing ") + attribute +
                                 " of a started AudioBufferSourceNode is not supported natively.");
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
/** A bus over `decoded`'s channels, which must outlive it. */
std::unique_ptr<lab::AudioBus> channel_bus(DecodedAudioChannels& decoded) {
    const auto channel_count = static_cast<int>(decoded.channels.size());
    const auto frame_count = static_cast<int>(decoded.channels[0].size());
    auto bus = std::make_unique<lab::AudioBus>(channel_count, frame_count, false);
    bus->setSampleRate(decoded.sample_rate);
    for (int ch = 0; ch < channel_count; ++ch)
        bus->setChannelMemory(ch, decoded.channels[static_cast<std::size_t>(ch)].data(),
                              frame_count);
    return bus;
}

/**
 * `source` (`decode_audio_pcm`) at `target_rate`. A lower rate needs the low-pass filter of
 * libsamplerate's sinc converter, which LabSound applies. A higher one interpolates by 4-point
 * Catmull-Rom instead: the sinc converter takes ~85% of the worker CPU when a 44.1 kHz MP3 decodes
 * at startup.
 */
std::unique_ptr<DecodedAudioChannels>
resample_audio_channels(std::unique_ptr<DecodedAudioChannels> source, float target_rate) {
    const std::size_t channel_count = source->channels.size();
    const std::size_t src_len = source->channels[0].size();
    const float source_rate = source->sample_rate;
    if (!(source_rate > 0.0f) || !(target_rate > 0.0f) ||
        std::abs(source_rate - target_rate) < 0.5f) {
        if (target_rate > 0.0f)
            source->sample_rate = target_rate;
        return source;
    }
    if (source_rate > target_rate) {
        const auto converted = lab::AudioBus::createBySampleRateConverting(
            channel_bus(*source).get(), false, target_rate);
        if (!converted || converted->length() <= 0)
            return nullptr;
        auto out = std::make_unique<DecodedAudioChannels>();
        out->sample_rate = target_rate;
        for (std::size_t ch = 0; ch < channel_count; ++ch) {
            const float* samples = converted->channel(static_cast<int>(ch))->data();
            out->channels.emplace_back(samples, samples + converted->length());
        }
        return out;
    }
    const double ratio = static_cast<double>(source_rate) / static_cast<double>(target_rate);
    const double scaled_len =
        std::ceil((static_cast<double>(src_len) * static_cast<double>(target_rate)) /
                  static_cast<double>(source_rate));
    if (!(scaled_len >= 1.0) || scaled_len > static_cast<double>((std::numeric_limits<int>::max)()))
        return nullptr;
    const int src_len_i = static_cast<int>(src_len);
    const int dst_len = static_cast<int>(scaled_len);
    auto out = std::make_unique<DecodedAudioChannels>();
    out->sample_rate = target_rate;
    out->channels.resize(channel_count);
    for (std::size_t ch = 0; ch < channel_count; ++ch) {
        const float* src = source->channels[ch].data();
        auto& dst_vec = out->channels[ch];
        dst_vec.resize(static_cast<std::size_t>(dst_len));
        float* dst = dst_vec.data();
        const auto at = [src, src_len_i](int idx) noexcept -> float {
            if (idx <= 0)
                return src[0];
            if (idx >= src_len_i - 1)
                return src[src_len_i - 1];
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

std::unique_ptr<DecodedAudioChannels>
audio_decode_channels([[maybe_unused]] const std::vector<std::uint8_t>& bytes,
                      [[maybe_unused]] double sample_rate) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    try {
        const auto extension = audio_container_extension(bytes);
        if (extension.empty())
            return nullptr;
        auto source = decode_audio_pcm(bytes, extension);
        if (!source)
            return nullptr;
        return resample_audio_channels(std::move(source), static_cast<float>(sample_rate));
    } catch (...) {
        return nullptr;
    }
#else
    return nullptr;
#endif
}

std::shared_ptr<const DecodedAudio>
audio_decode_samples([[maybe_unused]] const std::vector<std::uint8_t>& bytes,
                     [[maybe_unused]] double sample_rate) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    try {
        auto pcm = audio_decode_channels(bytes, sample_rate);
        if (!pcm || pcm->channels.empty() || pcm->channels[0].empty())
            return nullptr;
        auto decoded = std::make_shared<DecodedAudio>();
        decoded->bus = channel_bus(*pcm);
        // The bus keeps the channels' addresses, which moving the vectors preserves.
        decoded->channels = std::move(pcm->channels);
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
                          [[maybe_unused]] std::unique_ptr<DecodedAudioChannels> decoded) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    if (!decoded || decoded->channels.empty() || decoded->channels[0].empty())
        return {};
    try {
        const auto channel_count = static_cast<std::uint32_t>(decoded->channels.size());
        const auto frame_count = static_cast<std::uint32_t>(decoded->channels[0].size());
        for (const auto& channel : decoded->channels) {
            if (channel.size() != frame_count)
                return {};
        }
        // Move each exclusively owned channel vector into its F32Array without copying.
        return make_audio_buffer(context, channel_count, frame_count,
                                 require_context(context.value).sample_rate,
                                 [&channels = decoded->channels](std::uint32_t channel) {
                                     return bbl::js::F32Array(std::move(channels[channel]));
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
            context, audio_decode_channels(bytes, require_context(context.value).sample_rate));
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
    auto& record = require_buffer_source(source);
    if (record.source_loop && record.source_loop_start != seconds)
        require_loop_edit_before_start(record, "loopStart");
    record.source_loop_start = seconds;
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
    auto& record = require_buffer_source(source);
    if (record.source_loop && record.source_loop_end != seconds)
        require_loop_edit_before_start(record, "loopEnd");
    record.source_loop_end = seconds;
#else
    (void)source;
    (void)seconds;
    buffer_sources_absent();
#endif
}

void audio_set_loop(AudioNodeHandle source, bool enabled) {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    auto& record = require_buffer_source(source);
    if (record.source_loop != enabled)
        require_loop_edit_before_start(record, "loop");
    record.source_loop = enabled;
#else
    (void)source;
    (void)enabled;
    buffer_sources_absent();
#endif
}

} // namespace bbl::pal
