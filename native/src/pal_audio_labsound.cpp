/**
 * The Web Audio surface, over LabSound: context lifecycle, graph tracking,
 * core nodes, scheduling, parameter automation, and offline capture.
 *
 * LabSound is a BSD-licensed C++ engine forked from WebKit's own
 * WebAudio implementation, so the nodes, the parameter timeline and the
 * panner math this PAL exposes are the same algorithms the browser
 * reference runs -- the relationship navigation has with recastnavigation
 * rather than the one physics has with Bullet. The platform stream sits
 * behind LabSound's `lab::AudioDevice`, which is public, so SDL3 slots in
 * without a fork (`pal_audio_sdl_device.hpp`).
 *
 * Nothing here knows anything about Babylon: handles in, handles out.
 * Buses, the sound sub-graph, ramp shapes, the sound state machine and
 * spatial attachment are Babylon behaviour and belong in generated code
 * lowered from the pinned TypeScript modules under `src/audio/`.
 */

#include <bblite/features/has_audio_biquad_filter.hpp>
#include <bblite/features/has_audio_buffer_source.hpp>
#include <bblite/features/has_audio_oscillator.hpp>
#include <bblite/features/has_audio_panner.hpp>
#include <bblite/features/has_audio_stereo_panner.hpp>
#include <bblite/features/workers.hpp>
#include "pal_audio_labsound_internal.hpp"

#include <bblite/js_realm_state.hpp>
#include <bblite/teardown.hpp>

#include "pal_audio_sdl_device.hpp"
#include "pal_runtime_trace.hpp"

#include "LabSound/core/GainNode.h"
#include "LabSound/extended/Logging.h"
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
#include "LabSound/core/SampledAudioNode.h"
#endif
#if BBLITE_HAS_AUDIO_BIQUAD_FILTER
#include "LabSound/core/BiquadFilterNode.h"
#endif
#if BBLITE_HAS_AUDIO_OSCILLATOR
#include "LabSound/core/OscillatorNode.h"
#endif
#if BBLITE_HAS_AUDIO_PANNER
#include "LabSound/core/AudioListener.h"
#endif
#if BBLITE_HAS_AUDIO_STEREO_PANNER
#include "LabSound/core/StereoPannerNode.h"
#endif

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace bbl::pal {

/**
 * Pause the device before the graph it pulls dies. A returned pause is
 * a join -- SDL takes the device lock the audio thread holds while it
 * runs the stream callback -- so no callback is rendering when the
 * members free the nodes and buffers. Member order alone would
 * free them first and pause last (`context`, whose own uninitialize
 * pauses, is destroyed last): a use-after-free on the audio thread,
 * seen as the application gates' intermittent teardown crash.
 */
ContextRecord::~ContextRecord() {
    if (device) {
        device->stop();
        // The stopped callback no longer needs its destination. LabSound's
        // destination also owns the device, so release this reverse edge
        // while the record and context still retain the destination.
        device->setDestinationNode({});
    }
    for (const auto& [identity, entry] : graph) {
        (void)identity;
        if (entry.automatic_pull)
            context->removeAutomaticPullNode(entry.node);
    }
#if BBLITE_WORKERS
    for (const auto& [identity, entry] : graph) {
        (void)identity;
        if (entry.source && entry.source->event_pull)
            context->removeAutomaticPullNode(entry.node);
    }
    if (context) {
        lab::ContextRenderLock render(context.get(), "bblite audio event teardown");
        context->handlePreRenderTasks(render);
    }
#endif
    nodes.for_each_live([](AudioNodeRecord& record) { record.node.reset(); });
}

namespace {

using audio_handles::context_of;
using audio_handles::index_of;
using audio_handles::pack;

/**
 * Drop `node`'s rendered edges. A disconnect does so for JavaScript too; the
 * collector's retirement of a finished source or an unreachable node does
 * not: the edges stay connected as JavaScript sees them, so a later
 * `disconnect(destination)` still finds its edge.
 */
void detach_outputs(AudioGraphNode& node, lab::ContextGraphLock& lock, bool disconnect = true) {
    for (int index = 0; index < node.node->numberOfOutputs(); ++index) {
        lab::AudioNodeOutput::disconnectAll(lock, node.node->output(index));
    }
    node.outputs.clear();
    if (disconnect) {
        node.node_edges.clear();
        node.param_edges.clear();
    }
}

void invalidate_source_tails(ContextRecord& context, lab::AudioNode* changed) {
    if (!context.has_draining_tails)
        return;
    std::unordered_multimap<lab::AudioNode*, lab::AudioNode*> inputs;
    for (const auto& [identity, entry] : context.graph) {
        for (auto* output : entry.outputs)
            inputs.emplace(output, identity);
    }
    std::unordered_set<lab::AudioNode*> reached{changed};
    std::vector<lab::AudioNode*> pending{changed};
    for (std::size_t index = 0; index < pending.size(); ++index) {
        auto* identity = pending[index];
        auto& entry = context.graph.at(identity);
        if (entry.source && entry.source->completed)
            entry.retire_after = -1.0;
        const auto [first, last] = inputs.equal_range(identity);
        for (auto input = first; input != last; ++input) {
            if (reached.insert(input->second).second)
                pending.push_back(input->second);
        }
    }
}

/** Add `target` to `edges` once; whether it was added. */
bool add_edge(std::vector<lab::AudioNode*>& edges, lab::AudioNode* target) {
    if (std::find(edges.begin(), edges.end(), target) != edges.end())
        return false;
    edges.push_back(target);
    return true;
}

template <typename Connect>
void connect_audio_graph(ContextRecord& context, const AudioNodeHandle& source,
                         const AudioNodeHandle& destination, bool to_parameter, Connect connect) {
    auto& entry = context.graph.at(source.ownership->node.get());
    auto* target = destination.ownership->node.get();
    auto& kind = to_parameter ? entry.param_edges : entry.node_edges;
    const bool inserted = add_edge(entry.outputs, target);
    const bool kind_inserted = add_edge(kind, target);
    try {
        connect();
    } catch (...) {
        if (inserted)
            entry.outputs.pop_back();
        if (kind_inserted)
            kind.pop_back();
        throw;
    }
    if (inserted)
        invalidate_source_tails(context, source.ownership->node.get());
}

/**
 * `BBLITE_AUDIO_CAPTURE`. Audio produces no pixels, so the parity
 * harness has nothing to screenshot -- but an offline render is a byte
 * string. With the variable set, every context the scene creates renders
 * offline, so the graph is identical and nothing runs in real time.
 */
#if BBLITE_AUDIO_CAPTURE
struct CaptureRequest {
    std::string path;
    double seconds = 1.0;
    bool wanted() const { return !path.empty(); }
};

const CaptureRequest& capture_request() {
    static const CaptureRequest request = [] {
        CaptureRequest value;
        value.path = environment_variable("BBLITE_AUDIO_CAPTURE");
        const std::string seconds = environment_variable("BBLITE_AUDIO_CAPTURE_SECONDS");
        if (!seconds.empty()) {
            value.seconds = std::strtod(seconds.c_str(), nullptr);
            if (!(value.seconds > 0.0))
                value.seconds = 1.0;
        }
        return value;
    }();
    return request;
}
#endif

std::uint32_t next_context_id() {
    static std::uint32_t next = 1;
    audio_handles::require_context_id(next);
    return next++;
}

/**
 * LabSound registers every parameter under the Web Audio spelling
 * (`GainNode.cpp`'s `"gain"`, `BiquadFilterNode.cpp`'s
 * `"frequency"`/`"Q"`/`"gain"`/`"detune"`, and so on), and
 * `AudioNode::param(const char*)` is the generic lookup over that
 * registration -- so the name IS the lookup. A per-node cast ladder
 * would be a hand-maintained copy of a table the library already owns,
 * and would go stale against it: written that way, this file had already
 * lost `BiquadFilterNode`'s own `gain`.
 */
constexpr const char* spelling(AudioParamName name) {
    switch (name) {
    case AudioParamName::Gain:
        return "gain";
    case AudioParamName::Frequency:
        return "frequency";
    case AudioParamName::Detune:
        return "detune";
    case AudioParamName::Q:
        return "Q";
    case AudioParamName::Pan:
        return "pan";
    case AudioParamName::PlaybackRate:
        return "playbackRate";
    case AudioParamName::PositionX:
        return "positionX";
    case AudioParamName::PositionY:
        return "positionY";
    case AudioParamName::PositionZ:
        return "positionZ";
    case AudioParamName::OrientationX:
        return "orientationX";
    case AudioParamName::OrientationY:
        return "orientationY";
    case AudioParamName::OrientationZ:
        return "orientationZ";
    default:
        return nullptr;
    }
}

#if BBLITE_HAS_AUDIO_PANNER
/** The context listener's parameter a `Listener*` name selects, or none. */
std::shared_ptr<lab::AudioParam> listener_param(lab::AudioListener& listener, AudioParamName name) {
    switch (name) {
    case AudioParamName::ListenerPositionX:
        return listener.positionX();
    case AudioParamName::ListenerPositionY:
        return listener.positionY();
    case AudioParamName::ListenerPositionZ:
        return listener.positionZ();
    case AudioParamName::ListenerForwardX:
        return listener.forwardX();
    case AudioParamName::ListenerForwardY:
        return listener.forwardY();
    case AudioParamName::ListenerForwardZ:
        return listener.forwardZ();
    case AudioParamName::ListenerUpX:
        return listener.upX();
    case AudioParamName::ListenerUpY:
        return listener.upY();
    case AudioParamName::ListenerUpZ:
        return listener.upZ();
    default:
        return nullptr;
    }
}
#endif

#if BBLITE_HAS_AUDIO_OSCILLATOR
lab::OscillatorType to_lab(OscillatorWave wave) {
    switch (wave) {
    case OscillatorWave::Sine:
        return lab::OscillatorType::SINE;
    case OscillatorWave::Square:
        return lab::OscillatorType::SQUARE;
    case OscillatorWave::Sawtooth:
        return lab::OscillatorType::SAWTOOTH;
    case OscillatorWave::Triangle:
        return lab::OscillatorType::TRIANGLE;
    }
    throw std::runtime_error("Unhandled oscillator wave.");
}
#endif

#if BBLITE_HAS_AUDIO_BIQUAD_FILTER
lab::FilterType to_lab(BiquadFilterKind kind) {
    switch (kind) {
    case BiquadFilterKind::Lowpass:
        return lab::FilterType::LOWPASS;
    case BiquadFilterKind::Highpass:
        return lab::FilterType::HIGHPASS;
    case BiquadFilterKind::Bandpass:
        return lab::FilterType::BANDPASS;
    case BiquadFilterKind::Lowshelf:
        return lab::FilterType::LOWSHELF;
    case BiquadFilterKind::Highshelf:
        return lab::FilterType::HIGHSHELF;
    case BiquadFilterKind::Peaking:
        return lab::FilterType::PEAKING;
    case BiquadFilterKind::Notch:
        return lab::FilterType::NOTCH;
    case BiquadFilterKind::Allpass:
        return lab::FilterType::ALLPASS;
    }
    throw std::runtime_error("Unhandled biquad filter kind.");
}
#endif

/** Peak and RMS in one walk over the captured bus. */
#if BBLITE_AUDIO_CAPTURE
struct CaptureStats {
    int frames = 0;
    float peak = 0.0f;
    double rms = 0.0;
};

/**
 * 32-bit float WAV. Forty-four bytes of header and an interleave; the
 * project writes its own because the captured bus is the authority on
 * the samples and nothing else here can write one from a bus.
 */
bool write_float_wav(const std::string& path, const lab::AudioBus& bus, double sample_rate) {
    const int channels = bus.numberOfChannels();
    const int frames = bus.length();
    if (channels <= 0 || frames <= 0)
        return false;

    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    if (!file)
        return false;

    const std::uint32_t data_bytes =
        static_cast<std::uint32_t>(frames) * static_cast<std::uint32_t>(channels) * 4u;
    const std::uint32_t rate = static_cast<std::uint32_t>(sample_rate);
    const auto u32 = [&file](std::uint32_t v) { file.write(reinterpret_cast<const char*>(&v), 4); };
    const auto u16 = [&file](std::uint16_t v) { file.write(reinterpret_cast<const char*>(&v), 2); };

    file.write("RIFF", 4);
    u32(36u + data_bytes);
    file.write("WAVE", 4);
    file.write("fmt ", 4);
    u32(16u);
    u16(3); // IEEE float
    u16(static_cast<std::uint16_t>(channels));
    u32(rate);
    u32(rate * static_cast<std::uint32_t>(channels) * 4u); // byte rate
    u16(static_cast<std::uint16_t>(channels * 4));         // block align
    u16(32);                                               // bits per sample
    file.write("data", 4);
    u32(data_bytes);

    // The bus is de-interleaved; a WAV frame is interleaved.
    for (int frame = 0; frame < frames; ++frame) {
        for (int channel = 0; channel < channels; ++channel) {
            const float sample = bus.channel(channel)->data()[frame];
            file.write(reinterpret_cast<const char*>(&sample), 4);
        }
    }
    return static_cast<bool>(file);
}

CaptureStats measure(const lab::AudioBus& bus) {
    CaptureStats stats;
    stats.frames = bus.length();
    const int channels = bus.numberOfChannels();
    double sum = 0.0;
    for (int channel = 0; channel < channels; ++channel) {
        const float* data = bus.channel(channel)->data();
        for (int i = 0; i < stats.frames; ++i) {
            const float sample = data[i];
            stats.peak = std::max(stats.peak, std::fabs(sample));
            sum += static_cast<double>(sample) * sample;
        }
    }
    const double count = static_cast<double>(stats.frames) * channels;
    if (count > 0.0)
        stats.rms = std::sqrt(sum / count);
    return stats;
}
#endif

/** The stream a new context asks for: the record's own rate and width. */
lab::AudioStreamConfig requested_output() {
    lab::AudioStreamConfig out_config;
    out_config.device_index = 0;
    out_config.desired_channels = static_cast<std::uint32_t>(ContextRecord::requested_channels);
    out_config.desired_samplerate = static_cast<float>(ContextRecord::requested_sample_rate);
    return out_config;
}

/** Whether `BBLITE_AUDIO_CAPTURE` asks for offline rendering, which opens no device. */
bool audio_capture_requested() {
#if BBLITE_AUDIO_CAPTURE
    return capture_request().wanted();
#else
    return !environment_variable("BBLITE_AUDIO_CAPTURE").empty();
#endif
}

/** A null `device` is a capture context, which renders offline; a device is always open. */
AudioContextHandle create_context(const std::shared_ptr<AudioPlaybackDevice>& device) {
    [[maybe_unused]] const bool capture = !device;
    const std::uint32_t id = next_context_id();
    ContextRecord record;
    record.context = std::make_shared<lab::AudioContext>(capture, false);

#if BBLITE_AUDIO_CAPTURE
    if (capture) {
        const lab::AudioStreamConfig in_config{};
        const lab::AudioStreamConfig out_config = requested_output();
        record.destination = std::make_shared<lab::AudioDestinationNode>(
            *record.context, std::make_shared<lab::AudioDevice_Null>(in_config, out_config));
        record.context->setDestinationNode(record.destination);
        record.recorder = std::make_shared<lab::RecorderNode>(*record.context, out_config);
        // It stands in for the destination, which up-mixes as speakers do.
        record.recorder->setChannelInterpretation(lab::ChannelInterpretation::Speakers);
        record.context->connect(record.destination, record.recorder, 0, 0);
        record.recorder->startRecording();
    } else
#endif
    {
        // The device may have opened at a different rate or width than
        // asked for; the graph runs at what it got.
        record.sample_rate = device->getOutputConfig().desired_samplerate;
        record.channels = static_cast<int>(device->getOutputConfig().desired_channels);
        record.destination = std::make_shared<lab::AudioDestinationNode>(*record.context, device);
        device->setDestinationNode(record.destination);
        record.context->setDestinationNode(record.destination);
        record.device = device;
        device->start();
    }

    // Index 0 is the node a scene's `ctx.destination` names. Real-time,
    // that is the destination itself. Under capture it is the recorder
    // that feeds it -- `offlineRender` reuses one quantum-sized bus
    // rather than accumulating, so the capture has to sit in the graph,
    // and a recorder with nothing connected is pulled with a null input
    // bus.
#if BBLITE_AUDIO_CAPTURE
    auto destination_node = capture ? std::static_pointer_cast<lab::AudioNode>(record.recorder)
                                    : std::static_pointer_cast<lab::AudioNode>(record.destination);
#else
    auto destination_node = std::static_pointer_cast<lab::AudioNode>(record.destination);
#endif
    auto destination_record = std::make_shared<AudioNodeRecord>();
    destination_record->node = std::move(destination_node);
    auto destination_entry = record.nodes.insert(std::move(destination_record));
    record.destination_handle = {pack(id, destination_entry.index),
                                 std::move(destination_entry.ownership)};
    register_graph_node(record, record.destination_handle);
    record.state->sample_rate = record.sample_rate;
    AudioContextHandle handle{id, record.state};
    contexts().emplace(id, std::move(record));
    return handle;
}

void render_audio_capture([[maybe_unused]] std::uint32_t id) noexcept {
#if BBLITE_AUDIO_CAPTURE
    try {
        const CaptureRequest& request = capture_request();
        if (!request.wanted())
            return;
        auto found = contexts().find(id);
        if (found == contexts().end() || !found->second.recorder)
            return;
        ContextRecord& record = found->second;
        const int frames = static_cast<int>(record.sample_rate * request.seconds);
        record.context->synchronizeConnections();
        auto scratch = std::make_shared<lab::AudioBus>(record.channels,
                                                       lab::AudioNode::ProcessingSizeInFrames);
        record.destination->offlineRender(scratch.get(), frames);
        record.recorder->stopRecording();

        // One source of truth for the file and the numbers: the
        // captured bus. LabSound's own `writeRecordingToWav` cannot
        // serve both -- it swaps `m_data` out as it encodes, so a
        // measurement after it reads nothing, and it writes the
        // channel count the recorder OBSERVED (one, for a mono graph)
        // where `createBusFromRecording` returns the count the
        // recorder was configured with. Writing the bus keeps the
        // WAV and the reported peak/RMS the same bytes by
        // construction, which is the only reason the numbers mean
        // anything.
        const std::unique_ptr<lab::AudioBus> captured =
            record.recorder->createBusFromRecording(false);
        const CaptureStats stats = captured ? measure(*captured) : CaptureStats{};
        const bool written =
            captured && write_float_wav(request.path, *captured, record.sample_rate);

        std::fprintf(stderr,
                     "[bblite audio] captured %d frames at %.0f Hz, peak %.6f, "
                     "rms %.6f -> %s%s\n",
                     stats.frames, record.sample_rate, static_cast<double>(stats.peak), stats.rms,
                     request.path.c_str(), written ? "" : " (WRITE FAILED)");
    } catch (const std::exception& error) {
        std::fprintf(stderr, "[bblite audio] capture failed: %s\n", error.what());
    }
#endif
}

} // namespace

std::unordered_map<std::uint32_t, ContextRecord>& contexts() {
    static std::unordered_map<std::uint32_t, ContextRecord> map;
    return map;
}

ContextRecord& require_context(std::uint32_t id) {
    auto found = contexts().find(id);
    if (found == contexts().end()) {
        throw std::runtime_error("Invalid audio context handle " + std::to_string(id) + ".");
    }
    return found->second;
}

/** The node an already-resolved context holds at a handle's index. */
std::shared_ptr<lab::AudioNode> require_node(ContextRecord& record, AudioNodeHandle node) {
    const std::uint32_t index = index_of(node.value);
    if (!record.nodes.contains(index, node.ownership) || !node.ownership->node) {
        throw std::runtime_error("Invalid audio node handle.");
    }
    return node.ownership->node;
}

std::shared_ptr<lab::AudioNode> require_node(AudioNodeHandle node) {
    return require_node(require_context(context_of(node.value)), node);
}

void register_graph_node(ContextRecord& context, const AudioNodeHandle& handle) {
    const auto& value = handle.ownership;
    context.graph.emplace(value->node.get(),
                          AudioGraphNode{value->node, value, value->source, {}, {}, {}, -1.0});
}

/** Registers a constructed node in its context's handles and graph. */
AudioNodeHandle insert_node(AudioContextHandle context, ContextRecord& record,
                            std::shared_ptr<AudioNodeRecord> value) {
    auto entry = record.nodes.insert(std::move(value));
    AudioNodeHandle handle{pack(context.value, entry.index), std::move(entry.ownership)};
    register_graph_node(record, handle);
    return handle;
}

/** Longest declared tail on the reachable graph. Feedback and unbounded
 * tails stay alive until disconnect/close. Kahn's walk avoids recursive
 * traversal of user-created chains. */
double graph_tail(ContextRecord& context, lab::AudioNode* source, lab::ContextRenderLock& lock) {
    struct Path {
        std::size_t inputs = 0;
        double elapsed = 0.0;
    };
    std::unordered_map<lab::AudioNode*, Path> paths;
    std::vector<lab::AudioNode*> pending{source};
    paths.emplace(source, Path{});
    for (std::size_t index = 0; index < pending.size(); ++index) {
        for (auto* output : context.graph.at(pending[index]).outputs) {
            auto [found, inserted] = paths.try_emplace(output);
            ++found->second.inputs;
            if (inserted)
                pending.push_back(output);
        }
    }
    pending.clear();
    for (const auto& [node, path] : paths)
        if (!path.inputs)
            pending.push_back(node);
    double maximum = 0.0;
    for (std::size_t index = 0; index < pending.size(); ++index) {
        auto* node = pending[index];
        const double tail = node->tailTime(lock) + node->latencyTime(lock);
        if (!std::isfinite(tail) || tail < 0.0)
            return std::numeric_limits<double>::infinity();
        const double elapsed = paths.at(node).elapsed + tail;
        maximum = std::max(maximum, elapsed);
        for (auto* output : context.graph.at(node).outputs) {
            auto& path = paths.at(output);
            path.elapsed = std::max(path.elapsed, elapsed);
            if (--path.inputs == 0)
                pending.push_back(output);
        }
    }
    return pending.size() == paths.size() ? maximum : std::numeric_limits<double>::infinity();
}

void collect_audio_graph(ContextRecord& context) {
    // Web Audio completion belongs to the control thread. LabSound's update
    // worker can stop between graph changes, so it is not the event pump.
    context.context->dispatchEvents();
    lab::ContextRenderLock render(context.context.get(), "bblite audio collection");
    context.context->handlePreRenderTasks(render);
    const double now = context.context->currentTime();
    auto& pending = context.collection_work;
    pending.clear();
    pending.reserve(context.graph.size());
    context.has_draining_tails = false;
    for (auto& [identity, entry] : context.graph) {
        entry.reached = false;
#if BBLITE_WORKERS
        if (entry.source && entry.source->completed && entry.source->event_pull) {
            context.context->removeAutomaticPullNode(entry.node);
            entry.source->event_pull = false;
        }
#endif
        if (entry.source && entry.source->completed && !entry.outputs.empty()) {
            if (entry.retire_after < 0.0)
                entry.retire_after = now + graph_tail(context, identity, render);
            if (now >= entry.retire_after)
                pending.push_back(identity);
            else
                context.has_draining_tails = true;
        }
    }
    {
        lab::ContextGraphLock graph(context.context.get(), "bblite completed audio sources");
        for (auto* identity : pending)
            detach_outputs(context.graph.at(identity), graph, false);
    }
    pending.clear();
    for (auto& [identity, entry] : context.graph) {
        const bool active = entry.source && entry.source->started && !entry.outputs.empty() &&
                            (entry.retire_after < 0.0 || now < entry.retire_after);
        if (!entry.javascript.expired() || active) {
            entry.reached = true;
            pending.push_back(identity);
        }
    }
    for (std::size_t index = 0; index < pending.size(); ++index) {
        for (auto* output : context.graph.at(pending[index]).outputs) {
            auto& entry = context.graph.at(output);
            if (!entry.reached) {
                entry.reached = true;
                pending.push_back(output);
            }
        }
    }
    {
        lab::ContextGraphLock graph(context.context.get(), "bblite discarded audio graph");
        for (auto& [identity, entry] : context.graph) {
            if (!entry.reached)
                detach_outputs(entry, graph, false);
        }
    }
    for (auto& [identity, entry] : context.graph)
        if (!entry.reached && entry.automatic_pull)
            context.context->removeAutomaticPullNode(entry.node);
    context.context->handlePostRenderTasks(render);
    std::erase_if(context.graph, [](const auto& item) { return !item.second.reached; });
    pending.clear();
}

#if BBLITE_WORKERS
/** LabSound's automatic event dispatch is disabled. A bounded realm timer
 * also pumps completion for applications with no rendering frame. */
void poll_audio_events(std::uint32_t id) {
    const auto found = contexts().find(id);
    if (found == contexts().end())
        return;
    auto& context = found->second;
    if (context.state->polling_events)
        return;
    const bool pending =
        std::any_of(context.graph.begin(), context.graph.end(), [](const auto& entry) {
            return entry.second.source && entry.second.source->completion != 0;
        });
    if (!pending)
        return;
    context.state->polling_events = true;
    EventLoop::current().set_timeout(
        [id] {
            const auto active = contexts().find(id);
            if (active == contexts().end())
                return;
            active->second.state->polling_events = false;
            collect_audio_graph(active->second);
            poll_audio_events(id);
        },
        8.0);
}

void retain_audio_completion(const AudioNodeHandle& node) {
    const auto& record = node.ownership;
    const auto& state = record->source;
    if (!state || !state->started || state->completed || state->completion ||
        (record->ended[0].empty() && record->ended[1].empty()))
        return;
    auto& loop = EventLoop::current();
    if (const auto previous = state->inbox.lock(); previous && previous != loop.inbox())
        throw std::logic_error("An audio listener belongs to another realm.");
    auto& audio = contexts().at(context_of(node.value));
    const auto context = audio.state;
    auto handler = js::make_closure(
        std::tuple{node, context}, [](auto& captures, std::unique_ptr<ExternalEvent>) {
            const auto& source = std::get<0>(captures);
            if (std::get<1>(captures)->status == AudioContextState::Status::Closed)
                return;
            auto& owner = EventLoop::current();
            // Listener snapshots and removals use the shared DOM registry rules.
            // Delivery is a queued task, outside all audio graph locks/iteration.
            for (auto& listeners : source.ownership->ended)
                dispatch_platform_event(owner, listeners);
        });
    state->inbox = loop.inbox();
    state->completion =
        loop.register_completion(std::move(handler), [state] { state->completion = 0; });
    // Scheduled sources must advance even without an output connection.
    // LabSound's render quantum already avoids processing a node twice.
    audio.context->addAutomaticPullNode(record->node);
    state->event_pull = true;
    poll_audio_events(context_of(node.value));
}

bool release_unobserved_audio_completion(const AudioNodeHandle& node) {
    auto& record = *node.ownership;
    if (!record.ended[0].empty() || !record.ended[1].empty() || !record.source->completion)
        return false;
    EventLoop::current().cancel_completion(record.source->completion);
    require_context(context_of(node.value)).context->removeAutomaticPullNode(record.node);
    record.source->event_pull = false;
    return true;
}
#endif

std::shared_ptr<lab::AudioParam> require_param(AudioParamHandle handle) {
#if BBLITE_HAS_AUDIO_PANNER
    if (handle.name >= AudioParamName::ListenerPositionX) {
        require_node(handle.node);
        auto param = listener_param(
            *require_context(context_of(handle.node.value)).context->listener(), handle.name);
        if (!param)
            throw std::runtime_error("The audio listener has no such parameter.");
        return param;
    }
#endif
    if (!spelling(handle.name))
        throw std::runtime_error("Audio node has no such parameter.");
    auto param = require_node(handle.node)->param(spelling(handle.name));
    if (!param) {
        throw std::runtime_error("Audio node has no such parameter.");
    }
    return param;
}

void audio_announce_subsystem(std::function<void()> on_request) {
    if (!audio_capture_requested())
        detail::SdlAudioSubsystem::instance().announce(std::move(on_request));
}

void audio_initialize_subsystem() {
    if (!audio_capture_requested())
        detail::SdlAudioSubsystem::instance().initialize();
}

bool audio_subsystem_requested() {
    return !audio_capture_requested() && detail::SdlAudioSubsystem::instance().requested();
}

void audio_cancel_subsystem() {
    if (!audio_capture_requested())
        detail::SdlAudioSubsystem::instance().cancel();
}

bool audio_begin_context() {
    require_runtime_execution("audio device creation");
    // LabSound ships rxi's logger at TRACE, which floods stderr from the
    // graph-update thread and the device it opens. Warnings and errors still
    // surface; the lower levels are opt-in diagnostics.
    const std::string log_level = environment_variable("BBLITE_AUDIO_LOG");
    log_set_level(log_level == "trace"   ? LOGLEVEL_TRACE
                  : log_level == "debug" ? LOGLEVEL_DEBUG
                  : log_level == "info"  ? LOGLEVEL_INFO
                  : log_level == "error" ? LOGLEVEL_ERROR
                                         : LOGLEVEL_WARN);
    if (audio_capture_requested()) {
#if BBLITE_AUDIO_CAPTURE
        return true;
#else
        throw std::runtime_error("Audio capture was not compiled. Configure with "
                                 "BBLITE_AUDIO_CAPTURE=ON.");
#endif
    }
    detail::SdlAudioSubsystem::instance().prepare();
    return false;
}

std::shared_ptr<AudioPlaybackDevice> audio_open_device(bool capture) {
    if (capture)
        return nullptr;
    std::string error;
    if (!detail::SdlAudioSubsystem::instance().available(&error))
        throw detail::playback_device_error("SDL_InitSubSystem", error);
    return std::make_shared<AudioPlaybackDevice>(lab::AudioStreamConfig{}, requested_output());
}

AudioContextHandle audio_create_context() {
    // A page can construct Web Audio contexts independently of any engine.
    // Close them with their realm, before the Window host calls SDL_Quit.
    if (js::realm_state.active)
        return audio_create_context(js::realm_scratch<std::shared_ptr<AudioSession>>());
    return create_context(audio_open_device(audio_begin_context()));
}

void audio_close_context(AudioContextHandle context) {
    const auto found = contexts().find(context.value);
    if (found == contexts().end())
        return;
    auto& record = found->second;
    if (record.device)
        record.device->stop();
    record.state->closed_time = record.context->currentTime();
    record.state->status = AudioContextState::Status::Closed;
#if BBLITE_WORKERS
    for (auto& [identity, entry] : record.graph) {
        (void)identity;
        if (entry.source)
            entry.source->post_completion();
    }
#endif
    contexts().erase(found);
}

AudioContextHandle audio_create_context(std::shared_ptr<AudioSession>& session) {
    return audio_create_context(session, audio_open_device(audio_begin_context()));
}

AudioContextHandle audio_create_context(std::shared_ptr<AudioSession>& session,
                                        std::shared_ptr<AudioPlaybackDevice> device) {
    if (!session)
        session = std::make_shared<AudioSession>();
    const auto context = create_context(device);
    try {
        session->contexts_.push_back(context);
    } catch (...) {
        audio_close_context(context);
        throw;
    }
    return context;
}

AudioSession::~AudioSession() {
    run_teardown("AudioSession teardown", [this] {
        for (const auto& context : contexts_)
            audio_close_context(context);
    });
}

void audio_collect_finished() {
    for (auto& [id, context] : contexts()) {
        (void)id;
        collect_audio_graph(context);
    }
}

std::vector<AudioOutputDeviceInfo> audio_enumerate_output_devices() {
    std::vector<AudioOutputDeviceInfo> out;
    if (audio_capture_requested() || !detail::SdlAudioSubsystem::instance().available())
        return out;
    int count = 0;
    SDL_AudioDeviceID* ids = SDL_GetAudioPlaybackDevices(&count);
    if (!ids || count <= 0) {
        if (ids)
            SDL_free(ids);
        return out;
    }
    out.reserve(static_cast<std::size_t>(count));
    for (int i = 0; i < count; ++i) {
        const char* name = SDL_GetAudioDeviceName(ids[i]);
        out.push_back(AudioOutputDeviceInfo{std::to_string(static_cast<std::uint64_t>(ids[i])),
                                            name ? std::string(name) : std::string{}});
    }
    SDL_free(ids);
    return out;
}

void audio_set_sink_id(AudioContextHandle context, std::string_view sink_id) {
    if (audio_capture_requested())
        return;
    const auto found = contexts().find(context.value);
    if (found == contexts().end())
        return;
    auto& record = found->second;
    if (!record.device)
        return;
    if (!record.device->set_sink_id(sink_id)) {
        throw std::runtime_error("Audio output device is unavailable.");
    }
}

#if BBLITE_WORKERS
bool audio_add_ended_listener(AudioNodeHandle node, std::size_t identity,
                              js::Callback<void()> callback, bool capture, bool once,
                              ListenerLeasePtr lease) {
    require_node(node);
    if (!node.ownership->source)
        throw std::runtime_error("Audio node is not a scheduled source.");
    const bool added = node.ownership->ended[capture ? 0 : 1].add(identity, std::move(callback),
                                                                  once, std::move(lease));
    retain_audio_completion(node);
    return added;
}

void audio_remove_ended_listener(AudioNodeHandle node, std::size_t identity, bool capture) {
    require_node(node);
    if (!node.ownership->source)
        throw std::runtime_error("Audio node is not a scheduled source.");
    node.ownership->ended[capture ? 0 : 1].remove(identity);
    release_unobserved_audio_completion(node);
}

void audio_set_ended_handler(AudioNodeHandle node, js::Callback<void()> callback) {
    require_node(node);
    if (!node.ownership->source)
        throw std::runtime_error("Audio node is not a scheduled source.");
    node.ownership->ended[1].set_handler(std::move(callback));
    if (!release_unobserved_audio_completion(node)) {
        retain_audio_completion(node);
    }
}
#endif

double audio_current_time(AudioContextHandle context) {
    require_runtime_execution("an audio clock read");
    if (context.state && context.state->status == AudioContextState::Status::Closed)
        return context.state->closed_time;
    return require_context(context.value).context->currentTime();
}

double audio_sample_rate(AudioContextHandle context) {
    if (context.state)
        return context.state->sample_rate;
    return require_context(context.value).sample_rate;
}

std::string audio_state(AudioContextHandle context) {
    const auto& state = context.state ? *context.state : *require_context(context.value).state;
    switch (state.status) {
    case AudioContextState::Status::Running:
        return "running";
    case AudioContextState::Status::Suspended:
        return "suspended";
    case AudioContextState::Status::Closed:
        return "closed";
    }
    throw std::logic_error("Invalid audio context state.");
}

void audio_resume(AudioContextHandle context) {
    ContextRecord& record = require_context(context.value);
    if (record.device)
        record.device->start();
    record.state->status = AudioContextState::Status::Running;
}

void audio_suspend(AudioContextHandle context) {
    ContextRecord& record = require_context(context.value);
    if (record.device)
        record.device->stop();
    record.state->status = AudioContextState::Status::Suspended;
}

AudioNodeHandle audio_destination(AudioContextHandle context) {
    return require_context(context.value).destination_handle;
}

AudioNodeHandle audio_create_gain(AudioContextHandle context) {
    return create_node<lab::GainNode>(context);
}

AudioNodeHandle audio_create_oscillator(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_OSCILLATOR
    return create_node<lab::OscillatorNode>(context);
#else
    (void)context;
    throw std::runtime_error("Oscillator support was not compiled.");
#endif
}

AudioNodeHandle audio_create_biquad_filter(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_BIQUAD_FILTER
    return create_node<lab::BiquadFilterNode>(context);
#else
    (void)context;
    throw std::runtime_error("Biquad filter support was not compiled.");
#endif
}

AudioNodeHandle audio_create_stereo_panner(AudioContextHandle context) {
#if BBLITE_HAS_AUDIO_STEREO_PANNER
    const AudioNodeHandle node = create_node<lab::StereoPannerNode>(context);
    // LabSound declares `pan` with default 0.5 over 0..1 while Web Audio
    // specifies 0.0 over -1..1; only the DESCRIPTOR differs -- the DSP
    // clamps to [-1, 1] and treats 0 as centre, and `AudioParam::setValue`
    // does not enforce the range. So an unset panner would sit right of
    // centre where the browser puts it in the middle. Translating that is
    // this layer's job, exactly as the enum mappings above are.
    require_param(AudioParamHandle{node, AudioParamName::Pan})->setValue(0.0f);
    return node;
#else
    (void)context;
    throw std::runtime_error("Stereo panner support was not compiled.");
#endif
}

AudioParamHandle audio_listener_param(AudioContextHandle context, AudioParamName name) {
    // Pure, like `audio_node_param`: one listener, one object per name.
    return AudioParamHandle{audio_destination(context), name};
}

void audio_connect(AudioNodeHandle source, AudioNodeHandle destination) {
    if (context_of(source.value) != context_of(destination.value)) {
        throw js::make_dom_exception("Audio nodes from different contexts cannot be connected.",
                                     "InvalidAccessError");
    }
    // One context lookup, two indexes: the single-argument `require_node`
    // would resolve the context twice for one edge.
    ContextRecord& record = require_context(context_of(source.value));
    const auto source_node = require_node(record, source);
    const auto destination_node = require_node(record, destination);
    connect_audio_graph(record, source, destination, false,
                        [&] { record.context->connect(destination_node, source_node, 0, 0); });
}

void audio_connect_param(AudioNodeHandle source, AudioParamHandle destination) {
    if (context_of(source.value) != context_of(destination.node.value)) {
        throw js::make_dom_exception(
            "Audio nodes and parameters from different contexts cannot be connected.",
            "InvalidAccessError");
    }
    ContextRecord& record = require_context(context_of(source.value));
    const auto source_node = require_node(record, source);
    const auto param = require_param(destination);
    connect_audio_graph(record, source, destination.node, true,
                        [&] { record.context->connectParam(param, source_node, 0); });
}

void audio_disconnect(AudioNodeHandle node) {
    ContextRecord& record = require_context(context_of(node.value));
    const auto source = require_node(record, node);
    {
        lab::ContextRenderLock render(record.context.get(), "bblite audio disconnect");
        record.context->handlePreRenderTasks(render);
        {
            lab::ContextGraphLock graph(record.context.get(), "bblite audio disconnect");
            detach_outputs(record.graph.at(source.get()), graph);
        }
        record.context->handlePostRenderTasks(render);
    }
    invalidate_source_tails(record, source.get());
    collect_audio_graph(record);
}

void audio_disconnect(AudioNodeHandle node, AudioNodeHandle destination,
                      bbl::js::Nullable<double> output, bbl::js::Nullable<double> input) {
    if (context_of(node.value) != context_of(destination.value))
        throw js::make_dom_exception("The destination belongs to another AudioContext.",
                                     "InvalidAccessError");
    ContextRecord& record = require_context(context_of(node.value));
    const auto source = require_node(record, node);
    const auto target = require_node(record, destination);
    // WebIDL `unsigned long`, then the node's own output and input counts.
    const auto index = [](const bbl::js::Nullable<double>& value) {
        return value ? static_cast<double>(js::to_uint32(*value)) : 0.0;
    };
    if (output && index(output) >= static_cast<double>(source->numberOfOutputs()))
        throw js::make_dom_exception("The output index is out of range.", "IndexSizeError");
    if (input && index(input) >= static_cast<double>(target->numberOfInputs()))
        throw js::make_dom_exception("The input index is out of range.", "IndexSizeError");
    auto& entry = record.graph.at(source.get());
    const auto edge = std::find(entry.node_edges.begin(), entry.node_edges.end(), target.get());
    if (edge == entry.node_edges.end())
        throw js::make_dom_exception("The node is not connected to that destination.",
                                     "InvalidAccessError");
    // Every reached node has one output and one input, so the edge is the indexed one.
    record.context->disconnect(target, source, static_cast<int>(index(input)),
                               static_cast<int>(index(output)));
    entry.node_edges.erase(edge);
    if (std::find(entry.param_edges.begin(), entry.param_edges.end(), target.get()) ==
        entry.param_edges.end())
        std::erase(entry.outputs, target.get());
    invalidate_source_tails(record, source.get());
    collect_audio_graph(record);
}

static void audio_node_start_impl(AudioNodeHandle node, double when, double offset, double duration,
                                  int argument_count) {
#if BBLITE_HAS_AUDIO_OSCILLATOR || BBLITE_HAS_AUDIO_BUFFER_SOURCE
    auto& context = require_context(context_of(node.value));
    lab::ContextRenderLock render(context.context.get(), "bblite audio start");
    const auto source = require_node(context, node);
    if (!node.ownership->source)
        throw std::runtime_error("Audio node is not a scheduled source.");
    if (node.ownership->source->started)
        throw js::make_dom_exception("An AudioScheduledSourceNode can only be started once.",
                                     "InvalidStateError");
#if !BBLITE_HAS_AUDIO_BUFFER_SOURCE
    (void)offset;
    (void)duration;
#endif
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    // LabSound deliberately gives SampledAudioNode an absolute-time start
    // overload which is not virtual. Calling through AudioScheduledSourceNode
    // starts only the base scheduler and never enqueues the sample, producing
    // a perfectly connected but silent buffer source. Preserve Web Audio's
    // common `start(when)` surface by dispatching this concrete node first.
    if (auto sampled = std::dynamic_pointer_cast<lab::SampledAudioNode>(source)) {
        const bool loop = node.ownership->source_loop;
        if (loop) {
            // Web Audio's actual loop is the whole buffer unless the points
            // select a region inside it; LabSound loops whole grains only.
            const double start = node.ownership->source_loop_start;
            const double end = node.ownership->source_loop_end;
            const double length =
                node.ownership->buffer.value
                    ? audio_buffer_property(node.ownership->buffer, AudioBufferProperty::Duration)
                    : 0.0;
            if (start >= 0.0 && end > 0.0 && start < end && (start > 0.0 || end < length))
                throw std::runtime_error(
                    "A looping AudioBufferSourceNode with a loopStart/loopEnd region inside its "
                    "buffer is not supported natively.");
            if (argument_count > 2)
                throw std::runtime_error(
                    "A looping AudioBufferSourceNode started with a duration is not supported "
                    "natively.");
        }
        if (argument_count == 1) {
            sampled->start(static_cast<float>(when), loop ? -1 : 0);
        } else if (argument_count == 2) {
            sampled->start(static_cast<float>(when), static_cast<float>(offset), loop ? -1 : 0);
        } else {
            sampled->start(static_cast<float>(when), static_cast<float>(offset),
                           static_cast<float>(duration), 0);
        }
        node.ownership->source->started = true;
#if BBLITE_WORKERS
        retain_audio_completion(node);
#endif
        if (runtime_trace_enabled()) {
            std::fprintf(stderr,
                         "[bblite trace] audio source=%u start=%.6f offset=%.6f duration=%.6f\n",
                         node.value, when, offset, duration);
        }
        return;
    }
#endif
    if (argument_count > 1) {
        throw std::runtime_error("Audio source offset and duration require a sampled source.");
    }
    auto scheduled = std::dynamic_pointer_cast<lab::AudioScheduledSourceNode>(source);
    if (!scheduled) {
        throw std::runtime_error("Audio node is not a scheduled source.");
    }
    scheduled->start(static_cast<float>(when));
    node.ownership->source->started = true;
#if BBLITE_WORKERS
    retain_audio_completion(node);
#endif
    if (runtime_trace_enabled()) {
        std::fprintf(stderr, "[bblite trace] audio source=%u start=%.6f\n", node.value, when);
    }
#else
    (void)node;
    (void)when;
    (void)offset;
    (void)duration;
    (void)argument_count;
    throw std::runtime_error("Scheduled audio sources were not compiled.");
#endif
}

void audio_node_start(AudioNodeHandle node, double when) {
    audio_node_start_impl(node, when, 0.0, 0.0, 1);
}

void audio_node_start(AudioNodeHandle node, double when, double offset) {
    audio_node_start_impl(node, when, offset, 0.0, 2);
}

void audio_node_start(AudioNodeHandle node, double when, double offset, double duration) {
    audio_node_start_impl(node, when, offset, duration, 3);
}

void audio_node_start(AudioNodeHandle node, double when, double offset,
                      bbl::js::Nullable<double> duration) {
    if (duration)
        audio_node_start_impl(node, when, offset, *duration, 3);
    else
        audio_node_start_impl(node, when, offset, 0.0, 2);
}

void audio_node_stop(AudioNodeHandle node, double when) {
#if BBLITE_HAS_AUDIO_OSCILLATOR || BBLITE_HAS_AUDIO_BUFFER_SOURCE
    auto& context = require_context(context_of(node.value));
    lab::ContextRenderLock render(context.context.get(), "bblite audio stop");
    auto scheduled = std::dynamic_pointer_cast<lab::AudioScheduledSourceNode>(require_node(node));
    if (!scheduled) {
        throw std::runtime_error("Audio node is not a scheduled source.");
    }
    scheduled->stop(static_cast<float>(when));
#else
    (void)node;
    (void)when;
    throw std::runtime_error("Scheduled audio sources were not compiled.");
#endif
}

AudioParamHandle audio_node_param(AudioNodeHandle node, AudioParamName name) {
    // Pure by contract: `osc.frequency` is one object in Web Audio, so two
    // reads must produce one handle. Validity is checked where the
    // parameter is used.
    return AudioParamHandle{node, name};
}

void audio_set_oscillator_wave(AudioNodeHandle node, OscillatorWave wave) {
#if BBLITE_HAS_AUDIO_OSCILLATOR
    auto osc = std::dynamic_pointer_cast<lab::OscillatorNode>(require_node(node));
    if (!osc)
        throw std::runtime_error("Audio node is not an oscillator.");
    osc->setType(to_lab(wave));
#else
    (void)node;
    (void)wave;
    throw std::runtime_error("Oscillator support was not compiled.");
#endif
}

void audio_set_filter_kind(AudioNodeHandle node, BiquadFilterKind kind) {
#if BBLITE_HAS_AUDIO_BIQUAD_FILTER
    auto filter = std::dynamic_pointer_cast<lab::BiquadFilterNode>(require_node(node));
    if (!filter)
        throw std::runtime_error("Audio node is not a biquad filter.");
    filter->setType(to_lab(kind));
#else
    (void)node;
    (void)kind;
    throw std::runtime_error("Biquad filter support was not compiled.");
#endif
}

float audio_param_value(AudioParamHandle param) { return require_param(param)->value(); }

void audio_param_set_value(AudioParamHandle param, float value) {
    require_param(param)->setValue(value);
}

void audio_param_set_value_at_time(AudioParamHandle param, float value, double time) {
    require_param(param)->setValueAtTime(value, static_cast<float>(time));
}

void audio_param_linear_ramp(AudioParamHandle param, float value, double time) {
    require_param(param)->linearRampToValueAtTime(value, static_cast<float>(time));
}

void audio_param_exponential_ramp(AudioParamHandle param, float value, double time) {
    require_param(param)->exponentialRampToValueAtTime(value, static_cast<float>(time));
}

void audio_param_cancel_scheduled_values(AudioParamHandle param, double time) {
    require_param(param)->cancelScheduledValues(static_cast<float>(time));
}

void audio_param_set_value_curve(AudioParamHandle param, const bbl::js::F32Array& values,
                                 double start, double duration) {
    if (!std::isfinite(start) || !std::isfinite(duration))
        throw js::NamedError("TypeError", "setValueCurveAtTime takes finite times.");
    if (start < 0.0)
        throw js::NamedError("RangeError", "setValueCurveAtTime's startTime is negative.");
    if (duration <= 0.0)
        throw js::NamedError("RangeError", "setValueCurveAtTime's duration is not positive.");
    if (values.size() < 2)
        throw js::make_dom_exception("setValueCurveAtTime needs at least two values.",
                                     "InvalidStateError");
    // Web Audio interpolates linearly between the curve's values, which
    // LabSound's own curve event does not (it holds each value for its
    // share of the duration): the same timeline as linear ramps between
    // consecutive values, from the first value at `start`.
    const auto target = require_param(param);
    const std::size_t count = values.size();
    target->setValueAtTime(values.load(0), static_cast<float>(start));
    for (std::size_t index = 1; index < count; ++index)
        target->linearRampToValueAtTime(
            values.load(index), static_cast<float>(start + duration * static_cast<double>(index) /
                                                               static_cast<double>(count - 1)));
}

void AudioSession::finish() noexcept {
    run_teardown("AudioSession finish", [this] {
        for (const auto& context : contexts_) {
            render_audio_capture(context.value);
            audio_close_context(context);
        }
        contexts_.clear();
    });
}

} // namespace bbl::pal
