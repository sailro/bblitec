/**
 * Specialized LabSound audio nodes: MediaStreamAudioDestination/Source,
 * AnalyserNode, and PannerNode.
 */

#include <bblite/features/has_audio_analyser.hpp>
#include <bblite/features/has_audio_media_stream.hpp>
#include <bblite/features/has_audio_panner.hpp>
#include "pal_audio_labsound_internal.hpp"

#if BBLITE_HAS_AUDIO_ANALYSER
#include "LabSound/core/AnalyserNode.h"
#endif
#if BBLITE_HAS_AUDIO_PANNER
#include "LabSound/core/PannerNode.h"
#endif
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
#include "LabSound/core/AudioNodeInput.h"
#endif

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl::pal {

namespace {

using audio_handles::context_of;

#if BBLITE_HAS_AUDIO_MEDIA_STREAM
/** A stereo node descriptor with one output. */
const lab::AudioNodeDescriptor& stereo_node_descriptor() {
    static const lab::AudioNodeDescriptor descriptor{nullptr, nullptr, 2};
    return descriptor;
}

/**
 * MediaStreamAudioDestinationNode: a sink that renders its stereo input into
 * its stream's tap every quantum, connected or not, while the context pulls it.
 */
class StreamDestinationNode final : public lab::AudioNode {
public:
    StreamDestinationNode(lab::AudioContext& context, std::shared_ptr<MediaStreamAudioTap> tap)
        : lab::AudioNode(context, stereo_node_descriptor()), tap_(std::move(tap)) {
        _self->m_channelCount = 2;
        _self->m_channelCountMode = lab::ChannelCountMode::Explicit;
        _self->m_channelInterpretation = lab::ChannelInterpretation::Speakers;
        addInput(std::make_unique<lab::AudioNodeInput>(this));
        initialize();
    }
    ~StreamDestinationNode() override { uninitialize(); }
    const char* name() const override { return "MediaStreamAudioDestination"; }
    void process(lab::ContextRenderLock& render, int frames) override {
        auto* input = this->input(0)->bus(render);
        const int channels = input && this->input(0)->isConnected() ? input->numberOfChannels() : 0;
        // Speaker up-mix: mono feeds both channels.
        if (channels > 0)
            tap_->write(input->channel(0)->data(), input->channel(channels > 1 ? 1 : 0)->data(),
                        frames);
        else
            tap_->write(nullptr, nullptr, frames);
        output(0)->bus(render)->zero();
    }
    void reset(lab::ContextRenderLock&) override {}

private:
    double tailTime(lab::ContextRenderLock&) const override { return 0; }
    double latencyTime(lab::ContextRenderLock&) const override { return 0; }
    std::shared_ptr<MediaStreamAudioTap> tap_;
};

/**
 * MediaStreamAudioSourceNode: its track's destination audio from where the
 * track's tap stood when the node was created; silence while the track is
 * disabled or ended, or until audio arrives.
 */
class StreamSourceNode final : public lab::AudioNode {
public:
    StreamSourceNode(lab::AudioContext& context, MediaStreamTrackHandle track,
                     MediaStreamHandle stream)
        : lab::AudioNode(context, stereo_node_descriptor()), track_(std::move(track)),
          stream_(std::move(stream)), cursor_(track_->audio->position()) {
        _self->m_channelCountMode = lab::ChannelCountMode::Explicit;
        initialize();
    }
    ~StreamSourceNode() override { uninitialize(); }
    const char* name() const override { return "MediaStreamAudioSource"; }
    void process(lab::ContextRenderLock& render, int frames) override {
        auto* bus = output(0)->bus(render);
        float* left = bus->channel(0)->mutableData();
        float* right = bus->channel(1)->mutableData();
        int copied = track_->audio->read(cursor_, left, right, frames);
        if (!track_->state->live.load() || !track_->state->enabled.load())
            copied = 0;
        std::fill(left + copied, left + frames, 0.0f);
        std::fill(right + copied, right + frames, 0.0f);
    }
    void reset(lab::ContextRenderLock&) override {}
    /** The stream the node was created from (`mediaStream`). */
    [[nodiscard]] const MediaStreamHandle& stream() const { return stream_; }

private:
    double tailTime(lab::ContextRenderLock&) const override { return 0; }
    double latencyTime(lab::ContextRenderLock&) const override { return 0; }
    MediaStreamTrackHandle track_;
    MediaStreamHandle stream_;
    std::uint64_t cursor_;
};
#endif

#if BBLITE_HAS_AUDIO_MEDIA_STREAM || BBLITE_HAS_AUDIO_ANALYSER
/** Inserts a node the context pulls on every quantum, connected or not. */
AudioNodeHandle insert_pulled_node(AudioContextHandle context, ContextRecord& record,
                                   std::shared_ptr<AudioNodeRecord> value) {
    const auto node = value->node;
    auto handle = insert_node(context, record, std::move(value));
    record.context->addAutomaticPullNode(node);
    record.graph.at(node.get()).automatic_pull = true;
    return handle;
}
#endif

#if BBLITE_HAS_AUDIO_ANALYSER
std::shared_ptr<lab::AnalyserNode> require_analyser(AudioNodeHandle node) {
    auto analyser = std::dynamic_pointer_cast<lab::AnalyserNode>(require_node(node));
    if (!analyser)
        throw std::runtime_error("Audio node is not an analyser.");
    return analyser;
}

/** Fills `out` through `values` with the reader of `data`, as far as the node holds samples. */
template <typename Values, typename Out, typename Frequency, typename TimeDomain>
void read_analyser(AudioNodeHandle node, AnalyserData data, Values& values, Out& out,
                   const Frequency& frequency, const TimeDomain& time_domain) {
    const auto analyser = require_analyser(node);
    const bool bins = data == AnalyserData::Frequency;
    values.assign(std::min(out.size(), bins ? analyser->frequencyBinCount() : analyser->fftSize()),
                  0);
    if (bins)
        frequency(*analyser, values);
    else
        time_domain(*analyser, values);
    for (std::size_t index = 0; index < values.size(); ++index)
        out.store(index, values[index]);
}
#else
[[noreturn]] void analysers_absent() {
    throw std::runtime_error("Analyser support was not compiled.");
}
#endif

#if BBLITE_HAS_AUDIO_PANNER
std::shared_ptr<lab::PannerNode> require_panner(AudioNodeHandle node) {
    auto panner = std::dynamic_pointer_cast<lab::PannerNode>(require_node(node));
    if (!panner)
        throw std::runtime_error("Audio node is not a panner.");
    return panner;
}
#else
[[noreturn]] void panners_absent() { throw std::runtime_error("Panner support was not compiled."); }
#endif

} // namespace

AudioNodeHandle audio_create_media_stream_destination(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    ContextRecord& record = require_context(context.value);
    const auto tap = std::make_shared<MediaStreamAudioTap>(record.sample_rate);
    auto value = js::make_gc_shared<AudioNodeRecord>();
    value->node = std::make_shared<StreamDestinationNode>(*record.context, tap);
    js::Array<MediaStreamTrackHandle> tracks;
    tracks.push_back(create_media_stream_track("audio", tap));
    value->stream = create_media_stream(tracks);
    return insert_pulled_node(context, record, std::move(value));
#else
    (void)context;
    throw std::runtime_error("Media stream audio support was not compiled.");
#endif
}

std::shared_ptr<MediaStream> audio_destination_stream(AudioNodeHandle node) {
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    require_node(node);
    if (!node.ownership->stream)
        throw std::runtime_error("Audio node is not a MediaStreamAudioDestinationNode.");
    return node.ownership->stream;
#else
    (void)node;
    throw std::runtime_error("Media stream audio support was not compiled.");
#endif
}

AudioNodeHandle audio_create_media_stream_source(AudioContextHandle context,
                                                 const std::shared_ptr<MediaStream>& stream) {
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    ContextRecord& record = require_context(context.value);
    if (!stream)
        throw js::NamedError("TypeError", "createMediaStreamSource requires a MediaStream.");
    // The audio track whose id sorts first.
    MediaStreamTrackHandle selected;
    for (const auto& track : stream->tracks)
        if (track->kind == "audio" && (!selected || track->id < selected->id))
            selected = track;
    if (!selected)
        throw js::make_dom_exception("The MediaStream has no audio track.", "InvalidStateError");
    if (selected->audio->sample_rate() != record.sample_rate)
        throw js::make_dom_exception(
            "The MediaStream audio sample rate differs from the AudioContext sample rate.",
            "NotSupportedError");
    auto value = js::make_gc_shared<AudioNodeRecord>();
    value->node = std::make_shared<StreamSourceNode>(*record.context, selected, stream);
    // A stream source keeps producing while connected, like a started source.
    value->source = std::make_shared<AudioSourceState>();
    value->source->started = true;
    return insert_node(context, record, std::move(value));
#else
    (void)context;
    (void)stream;
    throw std::runtime_error("Media stream audio support was not compiled.");
#endif
}

bool audio_is_media_stream_source(AudioNodeHandle node) {
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    return std::dynamic_pointer_cast<StreamSourceNode>(require_node(node)) != nullptr;
#else
    static_cast<void>(require_node(node));
    return false;
#endif
}

std::shared_ptr<MediaStream> audio_source_stream(AudioNodeHandle node) {
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    const auto source = std::dynamic_pointer_cast<StreamSourceNode>(require_node(node));
    if (!source)
        throw std::runtime_error("Audio node is not a MediaStreamAudioSourceNode.");
    return source->stream();
#else
    (void)node;
    throw std::runtime_error("Media stream audio support was not compiled.");
#endif
}

AudioNodeHandle audio_create_analyser(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_ANALYSER
    ContextRecord& record = require_context(context.value);
    auto value = js::make_gc_shared<AudioNodeRecord>();
    // LabSound's own default size is 1024; its decibel range and smoothing
    // defaults are Web Audio's.
    value->node = std::make_shared<lab::AnalyserNode>(*record.context, 2048);
    value->analyser_scratch = std::make_unique<AudioAnalyserScratch>();
    return insert_pulled_node(context, record, std::move(value));
#else
    (void)context;
    analysers_absent();
#endif
}

double audio_analyser_property(AudioNodeHandle node, AnalyserProperty property) {
#if BBLITE_HAS_AUDIO_ANALYSER
    const auto analyser = require_analyser(node);
    switch (property) {
    case AnalyserProperty::FftSize:
        return static_cast<double>(analyser->fftSize());
    case AnalyserProperty::FrequencyBinCount:
        return static_cast<double>(analyser->frequencyBinCount());
    case AnalyserProperty::MinDecibels:
        return analyser->minDecibels();
    case AnalyserProperty::MaxDecibels:
        return analyser->maxDecibels();
    case AnalyserProperty::SmoothingTimeConstant:
        return analyser->smoothingTimeConstant();
    }
    throw std::logic_error("Unknown analyser property.");
#else
    (void)node;
    (void)property;
    analysers_absent();
#endif
}

void audio_set_analyser_property(AudioNodeHandle node, AnalyserProperty property, double value) {
#if BBLITE_HAS_AUDIO_ANALYSER
    const auto analyser = require_analyser(node);
    if (!std::isfinite(value))
        throw js::NamedError("TypeError", "An analyser attribute takes a finite number.");
    const auto out_of_range = [](const char* message) {
        return js::make_dom_exception(message, "IndexSizeError");
    };
    switch (property) {
    case AnalyserProperty::FftSize: {
        const double size = std::trunc(value);
        const auto whole = static_cast<std::uint32_t>(std::clamp(size, 0.0, 65536.0));
        if (size < 32.0 || size > 32768.0 || (whole & (whole - 1)) != 0)
            throw out_of_range("fftSize must be a power of two from 32 to 32768.");
        // A new size rebuilds LabSound's analyser under the render lock (the
        // audio thread writes into it); the rebuild keeps the decibel range
        // but not the smoothing.
        const double smoothing = analyser->smoothingTimeConstant();
        ContextRecord& record = require_context(context_of(node.value));
        lab::ContextRenderLock render(record.context.get(), "bblite analyser size");
        analyser->setFftSize(render, static_cast<int>(whole));
        analyser->setSmoothingTimeConstant(smoothing);
        return;
    }
    case AnalyserProperty::FrequencyBinCount:
        throw std::logic_error("frequencyBinCount is read-only.");
    case AnalyserProperty::MinDecibels:
        if (value >= analyser->maxDecibels())
            throw out_of_range("minDecibels must be less than maxDecibels.");
        analyser->setMinDecibels(value);
        return;
    case AnalyserProperty::MaxDecibels:
        if (value <= analyser->minDecibels())
            throw out_of_range("maxDecibels must be greater than minDecibels.");
        analyser->setMaxDecibels(value);
        return;
    case AnalyserProperty::SmoothingTimeConstant:
        if (value < 0.0 || value > 1.0)
            throw out_of_range("smoothingTimeConstant must lie in [0, 1].");
        analyser->setSmoothingTimeConstant(value);
        return;
    }
#else
    (void)node;
    (void)property;
    (void)value;
    analysers_absent();
#endif
}

void audio_analyser_byte_data(AudioNodeHandle node, AnalyserData data,
                              js::TypedArray<std::uint8_t> out) {
#if BBLITE_HAS_AUDIO_ANALYSER
    read_analyser(
        node, data, node.ownership->analyser_scratch->bytes, out,
        [](auto& analyser, auto& values) { analyser.getByteFrequencyData(values); },
        [](auto& analyser, auto& values) { analyser.getByteTimeDomainData(values); });
#else
    (void)node;
    (void)data;
    (void)out;
    analysers_absent();
#endif
}

void audio_analyser_float_data(AudioNodeHandle node, AnalyserData data, js::F32Array out) {
#if BBLITE_HAS_AUDIO_ANALYSER
    read_analyser(
        node, data, node.ownership->analyser_scratch->floats, out,
        [](auto& analyser, auto& values) { analyser.getFloatFrequencyData(values); },
        [](auto& analyser, auto& values) { analyser.getFloatTimeDomainData(values); });
#else
    (void)node;
    (void)data;
    (void)out;
    analysers_absent();
#endif
}

AudioNodeHandle audio_create_panner(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_PANNER
    const AudioNodeHandle node = create_node<lab::PannerNode>(context);
    const auto panner = require_panner(node);
    panner->setPanningModel(lab::PanningModel::EQUALPOWER);
    panner->setDistanceModel(lab::PannerNode::INVERSE_DISTANCE);
    panner->setRefDistance(1.0f);
    panner->setMaxDistance(10000.0f);
    panner->setRolloffFactor(1.0f);
    panner->setConeInnerAngle(360.0f);
    panner->setConeOuterAngle(360.0f);
    panner->setConeOuterGain(0.0f);
    return node;
#else
    (void)context;
    panners_absent();
#endif
}

double audio_panner_property(AudioNodeHandle node, PannerProperty property) {
#if BBLITE_HAS_AUDIO_PANNER
    const auto panner = require_panner(node);
    switch (property) {
    case PannerProperty::RefDistance:
        return panner->refDistance();
    case PannerProperty::MaxDistance:
        return panner->maxDistance();
    case PannerProperty::RolloffFactor:
        return panner->rolloffFactor();
    case PannerProperty::ConeInnerAngle:
        return panner->coneInnerAngle();
    case PannerProperty::ConeOuterAngle:
        return panner->coneOuterAngle();
    case PannerProperty::ConeOuterGain:
        return panner->coneOuterGain();
    }
    throw std::logic_error("Unknown panner property.");
#else
    (void)node;
    (void)property;
    panners_absent();
#endif
}

void audio_set_panner_property(AudioNodeHandle node, PannerProperty property, double value) {
#if BBLITE_HAS_AUDIO_PANNER
    const auto panner = require_panner(node);
    if (!std::isfinite(value))
        throw js::NamedError("TypeError", "A panner attribute takes a finite number.");
    const auto at_least = [&](double minimum, bool inclusive, const char* name) {
        if (inclusive ? value < minimum : value <= minimum)
            throw js::NamedError("RangeError", std::string(name) + " is out of range.");
    };
    const auto single = static_cast<float>(value);
    switch (property) {
    case PannerProperty::RefDistance:
        at_least(0.0, true, "refDistance");
        panner->setRefDistance(single);
        return;
    case PannerProperty::MaxDistance:
        at_least(0.0, false, "maxDistance");
        panner->setMaxDistance(single);
        return;
    case PannerProperty::RolloffFactor:
        at_least(0.0, true, "rolloffFactor");
        panner->setRolloffFactor(single);
        return;
    case PannerProperty::ConeInnerAngle:
        panner->setConeInnerAngle(single);
        return;
    case PannerProperty::ConeOuterAngle:
        panner->setConeOuterAngle(single);
        return;
    case PannerProperty::ConeOuterGain:
        if (value < 0.0 || value > 1.0)
            throw js::make_dom_exception("coneOuterGain must lie in [0, 1].", "InvalidStateError");
        panner->setConeOuterGain(single);
        return;
    }
#else
    (void)node;
    (void)property;
    (void)value;
    panners_absent();
#endif
}

std::string audio_panner_model(AudioNodeHandle node, PannerModel which) {
#if BBLITE_HAS_AUDIO_PANNER
    const auto panner = require_panner(node);
    if (which == PannerModel::Panning)
        return panner->panningModel() == lab::PanningModel::HRTF ? "HRTF" : "equalpower";
    switch (panner->distanceModel()) {
    case lab::PannerNode::LINEAR_DISTANCE:
        return "linear";
    case lab::PannerNode::EXPONENTIAL_DISTANCE:
        return "exponential";
    default:
        return "inverse";
    }
#else
    (void)node;
    (void)which;
    panners_absent();
#endif
}

void audio_set_panner_model(AudioNodeHandle node, PannerModel which, const std::string& value) {
#if BBLITE_HAS_AUDIO_PANNER
    const auto panner = require_panner(node);
    if (which == PannerModel::Panning) {
        if (value == "equalpower")
            panner->setPanningModel(lab::PanningModel::EQUALPOWER);
        else if (value == "HRTF")
            throw js::make_dom_exception(
                "HRTF panning needs an HRTF database, which this build does not package.",
                "NotSupportedError");
        return;
    }
    if (value == "linear")
        panner->setDistanceModel(lab::PannerNode::LINEAR_DISTANCE);
    else if (value == "inverse")
        panner->setDistanceModel(lab::PannerNode::INVERSE_DISTANCE);
    else if (value == "exponential")
        panner->setDistanceModel(lab::PannerNode::EXPONENTIAL_DISTANCE);
#else
    (void)node;
    (void)which;
    (void)value;
    panners_absent();
#endif
}

} // namespace bbl::pal
