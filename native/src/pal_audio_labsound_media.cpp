/**
 * HTMLAudioElement media playback over LabSound (`audio:media-element`).
 */

#include <bblite/features/has_audio_buffer_source.hpp>
#include <bblite/features/has_audio_decode_file.hpp>
#include <bblite/features/has_audio_media_element.hpp>
#include <bblite/features/workers.hpp>

#if BBLITE_HAS_AUDIO_MEDIA_ELEMENT

#include "pal_audio_labsound_internal.hpp"

#if !BBLITE_WORKERS || !BBLITE_HAS_AUDIO_BUFFER_SOURCE || !BBLITE_HAS_AUDIO_DECODE_FILE
#error "audio:media-element needs an application realm, buffer sources and decoding."
#endif

#include <bblite/pal_audio_element.hpp>
#include <bblite/pal_native_workers.hpp>
#include <bblite/pal_packaged_responses.hpp>
#include "pal_media_play.hpp"

#include "LabSound/core/SampledAudioNode.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {

/**
 * An `HTMLAudioElement`'s media state. The packaged source is decoded whole,
 * at its routing context's rate, by a native job, and plays through the
 * `MediaElementAudioSourceNode` (a sampled node with no scheduled-source
 * state) as one segment from `segment_offset` at context time
 * `segment_start`; the element's clock is that context's clock.
 */
struct AudioElementPlayback {
    /** The URL `new Audio(url)` set; absent after `removeAttribute("src")`. */
    std::optional<std::string> source;
    /** Source children, tried in order without a `source`; `candidate` is the one loading. */
    std::vector<AudioSourceElement> children;
    std::size_t candidate = 0;
    std::string preload = "auto";
    bool loop = false;
    bool paused = true;
    /** The source failed to load since the last `load()`. */
    bool failed = false;
    bool loading = false;
    /** A decode a later `load()` superseded is discarded. */
    std::uint64_t generation = 0;
    /** The official playback position while no segment plays. */
    double position = 0.0;
    double duration = std::numeric_limits<double>::quiet_NaN();
    std::shared_ptr<const DecodedAudio> decoded;
    /** The session whose default output an unrouted element plays to. */
    std::shared_ptr<AudioSession> session;
    AudioContextHandle context{};
    /** The session's default output this element keeps running while it plays there. */
    AudioContextHandle held_output{};
    std::optional<AudioNodeHandle> output;
    /** `createMediaElementSource` made `output`; otherwise it feeds the default output. */
    bool routed = false;
    bool playing = false;
    bool segment_loops = false;
    double segment_start = 0.0;
    double segment_offset = 0.0;
    EventLoop::TimerId timer = 0;
    std::vector<js::Promise<js::PromiseVoid>> pending_plays;
    /** Kept writes with no effect on playback. */
    js::Nullable<std::string> cross_origin;
    bool controls = false;
    /** Capture and non-capture listeners per `AudioElementEvent`. */
    std::array<std::array<PlatformEventListeners<void()>, 2>, 6> listeners;
};

AudioElementState::AudioElementState() : playback(std::make_unique<AudioElementPlayback>()) {}

/**
 * A session's media element state: the decodes its elements share
 * (`AudioSession::decoded_`), and the default output's device, which runs
 * only while an unrouted element plays (`AudioSession::media_playing_`).
 */
struct AudioSessionMedia {
    using Key = std::pair<std::string, double>;
    static std::shared_ptr<const DecodedAudio> find(AudioSession& session, const Key& key) {
        const auto found = session.decoded_.find(key);
        return found == session.decoded_.end() ? nullptr : found->second.lock();
    }
    /** Record `decoded`, dropping the entries no element holds any more. */
    static void keep(AudioSession& session, Key key,
                     const std::shared_ptr<const DecodedAudio>& decoded) {
        std::erase_if(session.decoded_, [](const auto& entry) { return entry.second.expired(); });
        session.decoded_.insert_or_assign(std::move(key), decoded);
    }
    /** An element starts playing: on the default output, it keeps that output's device running. */
    static void hold_output(AudioElementPlayback& playback) {
        if (playback.held_output.value || !playback.session)
            return;
        auto& session = *playback.session;
        if (playback.context.value != session.media_output_.value)
            return;
        playback.held_output = session.media_output_;
        if (session.media_playing_++ == 0 && audio_state(session.media_output_) != "closed")
            audio_resume(session.media_output_);
    }
    /** The element stops playing there; the last one to stop suspends the output's device. */
    static void release_output(AudioElementPlayback& playback) {
        const auto held = std::exchange(playback.held_output, AudioContextHandle{});
        if (!held.value || !playback.session)
            return;
        auto& session = *playback.session;
        // A hold on an output since closed and replaced counts for nothing.
        if (held.value != session.media_output_.value || session.media_playing_ == 0)
            return;
        if (--session.media_playing_ == 0 && audio_state(held) != "closed")
            audio_suspend(held);
    }
    /** A new default output starts suspended, with nothing playing to it. */
    static void reset_output(AudioSession& session, AudioContextHandle output) {
        session.media_output_ = output;
        session.media_playing_ = 0;
        audio_suspend(output);
    }
};

namespace {

using audio_handles::context_of;

/** Browsers fire `timeupdate` every 15 to 250 ms while playing; Chromium every 250 ms. */
constexpr double media_time_update_ms = 250.0;

AudioElementPlayback& playback_of(const AudioElement& element) {
    if (!element || !element->playback)
        throw std::runtime_error("Invalid HTMLAudioElement handle.");
    return *element->playback;
}

std::shared_ptr<lab::SampledAudioNode> element_node(const AudioElementPlayback& playback) {
    if (!playback.output || !playback.output->ownership)
        return nullptr;
    return std::static_pointer_cast<lab::SampledAudioNode>(playback.output->ownership->node);
}

/** The position the scheduled segment has reached, before looping or clamping. */
double raw_position(const AudioElementPlayback& playback) {
    if (!playback.playing)
        return playback.position;
    return playback.segment_offset +
           (audio_current_time(playback.context) - playback.segment_start);
}

double current_position(const AudioElementPlayback& playback) {
    const double raw = raw_position(playback);
    if (!playback.playing)
        return raw;
    return playback.segment_loops ? std::fmod(raw, playback.duration)
                                  : std::min(raw, playback.duration);
}

void dispatch_element_event(AudioElementPlayback& playback, AudioElementEvent type) {
    auto& owner = EventLoop::current();
    for (auto& listeners : playback.listeners[static_cast<std::size_t>(type)])
        dispatch_platform_event(owner, listeners);
}

/** One media element task firing `types` in order. */
void queue_element_events(const AudioElement& element, std::vector<AudioElementEvent> types) {
    EventLoop::current().post([element, types = std::move(types)] {
        for (const auto type : types)
            dispatch_element_event(*element->playback, type);
    });
}

std::shared_ptr<lab::AudioBus> decoded_bus(const AudioElementPlayback& playback) {
    return {playback.decoded, playback.decoded->bus.get()};
}

/** Drop the node's segments. Clearing also drops a source bus the node has not
 * taken yet, so the decoded source is queued again behind it. */
void clear_segments(const AudioElementPlayback& playback) {
    const auto node = element_node(playback);
    if (!node)
        return;
    node->clearSchedules();
    if (playback.decoded)
        node->setBus(decoded_bus(playback));
}

void stop_segment(AudioElementPlayback& playback) {
    if (!playback.playing)
        return;
    playback.position = current_position(playback);
    playback.playing = false;
    AudioSessionMedia::release_output(playback);
    if (playback.timer)
        EventLoop::current().clear_timer(std::exchange(playback.timer, 0));
    clear_segments(playback);
}

void tick_element(const AudioElement& element);

/** The next tick: the `timeupdate` cadence, or the end of a segment that does not loop. */
void arm_element_timer(const AudioElement& element) {
    auto& playback = *element->playback;
    double delay = media_time_update_ms;
    if (!playback.segment_loops)
        delay = std::clamp(std::ceil((playback.duration - raw_position(playback)) * 1000.0), 1.0,
                           media_time_update_ms);
    playback.timer = EventLoop::current().set_timeout([element] { tick_element(element); }, delay);
}

/** Schedule the decoded source from the official position; a loop restarts at zero. */
void start_segment(const AudioElement& element) {
    auto& playback = *element->playback;
    const auto node = element_node(playback);
    if (!node || audio_state(playback.context) == "closed")
        return;
    const double offset = std::clamp(playback.position, 0.0, playback.duration);
    if (offset < playback.duration)
        node->schedule(0.0f, static_cast<float>(offset), 0);
    if (playback.loop)
        node->schedule(static_cast<float>(playback.duration - offset), 0.0f, -1);
    AudioSessionMedia::hold_output(playback);
    playback.playing = true;
    playback.segment_loops = playback.loop;
    playback.segment_start = audio_current_time(playback.context);
    playback.segment_offset = offset;
    arm_element_timer(element);
}

/** `timeupdate` while playing; at the end of a segment that does not loop, the ended steps. */
void tick_element(const AudioElement& element) {
    auto& playback = *element->playback;
    playback.timer = 0;
    if (!playback.playing)
        return;
    if (playback.segment_loops || raw_position(playback) < playback.duration) {
        arm_element_timer(element);
        dispatch_element_event(playback, AudioElementEvent::TimeUpdate);
        return;
    }
    stop_segment(playback);
    dispatch_element_event(playback, AudioElementEvent::TimeUpdate);
    if (!playback.paused) {
        playback.paused = true;
        auto plays = std::exchange(playback.pending_plays, {});
        dispatch_element_event(playback, AudioElementEvent::Pause);
        reject_media_plays(
            std::move(plays),
            {"The play() request was interrupted by the end of playback.", "AbortError"});
    }
    dispatch_element_event(playback, AudioElementEvent::Ended);
}

void resolve_plays(AudioElementPlayback& playback) {
    for (const auto& play : std::exchange(playback.pending_plays, {}))
        play.resolve(js::PromiseVoid{});
}

/** The URL the element loads: its `src`, or else the source child it has reached. */
const std::string* element_resource(const AudioElementPlayback& playback) {
    if (playback.source)
        return &*playback.source;
    return playback.candidate < playback.children.size()
               ? &playback.children[playback.candidate]->src
               : nullptr;
}

void fail_element_source(AudioElementPlayback& playback) {
    playback.loading = false;
    playback.failed = true;
    reject_media_plays(
        std::exchange(playback.pending_plays, {}),
        {"Failed to load because no supported source was found.", "NotSupportedError"});
    // Source children that all failed leave the element waiting, without an error of its own.
    if (playback.source)
        dispatch_element_event(playback, AudioElementEvent::Error);
}

/** The output node plays the decoded source, its channels configured before a pull. */
void bind_decoded_source(const AudioElementPlayback& playback) {
    const auto node = element_node(playback);
    auto& context = require_context(context_of(playback.output->value));
    lab::ContextRenderLock render(context.context.get(), "bblite media element source");
    node->setBus(decoded_bus(playback));
    node->output(0)->setNumberOfChannels(render, playback.decoded->bus->numberOfChannels());
    node->output(0)->updateRenderingState(render);
}

/** A sampled node in `context` for the element's output, held by the element. */
AudioNodeHandle create_element_output(AudioContextHandle context) {
    ContextRecord& record = require_context(context.value);
    auto value = js::make_gc_shared<AudioNodeRecord>();
    value->node = std::make_shared<lab::SampledAudioNode>(*record.context);
    return insert_node(context, record, std::move(value));
}

void begin_element_load(const AudioElement& element);

/** A source that failed: the next source child, or the element fails. */
void next_element_resource(const AudioElement& element) {
    auto& playback = *element->playback;
    if (!playback.source && ++playback.candidate < playback.children.size() &&
        element_node(playback) && audio_state(playback.context) != "closed") {
        begin_element_load(element);
        return;
    }
    fail_element_source(playback);
}

void finish_element_load(const AudioElement& element, std::uint64_t generation,
                         std::shared_ptr<const DecodedAudio> decoded) {
    auto& playback = *element->playback;
    if (generation != playback.generation)
        return;
    const auto node = element_node(playback);
    if (!decoded || !node || audio_state(playback.context) == "closed") {
        next_element_resource(element);
        return;
    }
    playback.loading = false;
    playback.decoded = std::move(decoded);
    playback.duration =
        static_cast<double>(playback.decoded->bus->length()) / audio_sample_rate(playback.context);
    bind_decoded_source(playback);
    // A position set before the source loaded is its default start position.
    playback.position = std::clamp(playback.position, 0.0, playback.duration);
    // The whole source is decoded: it can play through.
    dispatch_element_event(playback, AudioElementEvent::CanPlayThrough);
    if (!playback.paused) {
        start_segment(element);
        resolve_plays(playback);
    }
}

/**
 * Read and decode the packaged source on a native job, settling on the realm;
 * a source another element of the session holds decoded settles with that.
 */
void begin_element_load(const AudioElement& element) {
    auto& playback = *element->playback;
    playback.loading = true;
    const auto generation = playback.generation;
    auto packaged = packaged_response(*element_resource(playback));
    if (!packaged || packaged->path.empty()) {
        EventLoop::current().post([element, generation] {
            if (generation == element->playback->generation)
                next_element_resource(element);
        });
        return;
    }
    using Decoded = std::shared_ptr<const DecodedAudio>;
    // A bare `new Audio()` loads in an audio session of its own.
    if (!playback.session)
        playback.session = std::make_shared<AudioSession>();
    AudioSessionMedia::Key key{std::move(packaged->path), audio_sample_rate(playback.context)};
    if (auto shared = AudioSessionMedia::find(*playback.session, key)) {
        EventLoop::current().post([element, generation, shared = std::move(shared)] {
            finish_element_load(element, generation, shared);
        });
        return;
    }
    std::weak_ptr<AudioElementState> target = element;
    std::weak_ptr<AudioSession> session = playback.session;
    // The work's own copy, taken before the call moves `key` into the completion.
    auto work = [path = key.first, rate = key.second] {
        return audio_decode_samples(read_binary_file(path), rate);
    };
    start_native_job_unordered(std::move(work), [target, session, generation, key = std::move(key)](
                                                    NativeWork<Decoded>& job) mutable {
        Decoded decoded;
        try {
            decoded = job.get();
        } catch (const WorkerTerminated&) {
            throw;
        } catch (...) {
            // An unreadable file fails the source like an undecodable one.
        }
        if (const auto owner = session.lock(); owner && decoded)
            AudioSessionMedia::keep(*owner, std::move(key), decoded);
        if (const auto owner = target.lock())
            finish_element_load(owner, generation, std::move(decoded));
    });
}

/** The resource selection an element with a source and an output runs when it may load. */
void select_element_resource(const AudioElement& element, bool playing) {
    auto& playback = *element->playback;
    if (element_resource(playback) && playback.output && !playback.decoded && !playback.loading &&
        !playback.failed && (playing || audio_element_detail::lowered(playback.preload) != "none"))
        begin_element_load(element);
}

} // namespace

AudioElementState::~AudioElementState() {
    if (!playback)
        return;
    if (playback->playing)
        if (const auto node = element_node(*playback))
            node->clearSchedules();
    try {
        AudioSessionMedia::release_output(*playback);
    } catch (...) {
        // A device that cannot stop while the session tears down stops with it.
    }
}

void AudioElementState::gc_trace(const js::TraceVisitor& visitor) const {
    if (!playback)
        return;
    visitor(playback->pending_plays);
    visitor(playback->children);
    visitor(playback->listeners);
    visitor(playback->output);
}

AudioElement audio_create_element(std::shared_ptr<AudioSession>& session) {
    if (!session)
        session = std::make_shared<AudioSession>();
    auto element = audio_create_element();
    element->playback->session = session;
    return element;
}

AudioElement audio_create_element(std::shared_ptr<AudioSession>& session, std::string url) {
    auto element = audio_create_element(session);
    element->playback->source = std::move(url);
    return element;
}

AudioContextHandle audio_media_output(std::shared_ptr<AudioSession>& session) {
    if (!session)
        session = std::make_shared<AudioSession>();
    if (session->media_output_.value && audio_state(session->media_output_) != "closed")
        return session->media_output_;
    const auto output = audio_create_context(session);
    AudioSessionMedia::reset_output(*session, output);
#if BBLITE_AUDIO_CAPTURE
    // A capture recorder renders only while something feeds it, and routed
    // elements leave this output.
    if (require_context(output.value).recorder) {
        session->media_output_feed_ = audio_create_gain(output);
        audio_connect(session->media_output_feed_, audio_destination(output));
    }
#endif
    return output;
}

js::Promise<js::PromiseVoid> audio_element_play(const AudioElement& element) {
    auto& playback = playback_of(element);
    if (!element_resource(playback) || playback.failed)
        return js::Promise<js::PromiseVoid>::rejected(media_no_supported_sources.error());
    if (!playback.output) {
        try {
            const auto context = audio_media_output(playback.session);
            const auto output = create_element_output(context);
            audio_connect(output, audio_destination(context));
            playback.context = context;
            playback.output = output;
        } catch (const WorkerTerminated&) {
            throw;
        } catch (...) {
            return js::Promise<js::PromiseVoid>::rejected(std::current_exception());
        }
    }
    js::Promise<js::PromiseVoid> promise;
    playback.pending_plays.push_back(promise);
    select_element_resource(element, true);
    // Playback that ended restarts from the beginning.
    if (playback.decoded && !playback.playing && !playback.loop &&
        playback.position >= playback.duration)
        playback.position = 0.0;
    if (playback.paused) {
        playback.paused = false;
        queue_element_events(element, {AudioElementEvent::Play});
        if (playback.decoded)
            start_segment(element);
    }
    if (playback.decoded)
        EventLoop::current().post([plays = std::exchange(playback.pending_plays, {})] {
            for (const auto& play : plays)
                play.resolve(js::PromiseVoid{});
        });
    return promise;
}

void audio_element_pause(const AudioElement& element) {
    auto& playback = playback_of(element);
    select_element_resource(element, false);
    if (playback.paused)
        return;
    playback.paused = true;
    stop_segment(playback);
    auto plays = std::exchange(playback.pending_plays, {});
    EventLoop::current().post([element, plays = std::move(plays)]() mutable {
        dispatch_element_event(*element->playback, AudioElementEvent::TimeUpdate);
        dispatch_element_event(*element->playback, AudioElementEvent::Pause);
        reject_media_plays(std::move(plays), media_play_paused);
    });
}

void audio_element_load(const AudioElement& element) {
    auto& playback = playback_of(element);
    ++playback.generation;
    playback.loading = false;
    stop_segment(playback);
    const bool moved = playback.position != 0.0;
    playback.decoded.reset();
    // The node releases the decoded source once it takes a silent frame in
    // its place (LabSound cannot render a source-less node it once fed).
    if (const auto node = element_node(playback))
        node->setBus(std::make_shared<lab::AudioBus>(1, 1));
    playback.duration = std::numeric_limits<double>::quiet_NaN();
    playback.failed = false;
    playback.candidate = 0;
    playback.paused = true;
    playback.position = 0.0;
    if (moved)
        queue_element_events(element, {AudioElementEvent::TimeUpdate});
    reject_media_plays(std::exchange(playback.pending_plays, {}), media_play_reloaded);
    select_element_resource(element, false);
}

void audio_element_remove_source(const AudioElement& element) {
    playback_of(element).source.reset();
}

void audio_element_append_source(const AudioElement& element, const AudioSourceElement& source) {
    auto& playback = playback_of(element);
    playback.children.push_back(source);
    // A source child arriving while the element has none starts its selection.
    if (!playback.source && playback.failed && playback.candidate >= playback.children.size() - 1) {
        playback.failed = false;
        playback.candidate = playback.children.size() - 1;
    }
    select_element_resource(element, !playback.paused);
}

double audio_element_duration(const AudioElement& element) { return playback_of(element).duration; }

double audio_element_current_time(const AudioElement& element) {
    return current_position(playback_of(element));
}

void audio_element_set_current_time(const AudioElement& element, double seconds) {
    if (!std::isfinite(seconds))
        throw js::NamedError("TypeError", "The provided double value is non-finite.");
    auto& playback = playback_of(element);
    const bool playing = playback.playing;
    stop_segment(playback);
    playback.position =
        playback.decoded ? std::clamp(seconds, 0.0, playback.duration) : std::max(seconds, 0.0);
    if (!playback.decoded)
        return;
    if (playing)
        start_segment(element);
    queue_element_events(element, {AudioElementEvent::TimeUpdate});
}

bool audio_element_loop(const AudioElement& element) { return playback_of(element).loop; }

void audio_element_set_loop(const AudioElement& element, bool loop) {
    auto& playback = playback_of(element);
    if (playback.loop == loop)
        return;
    playback.loop = loop;
    if (playback.playing) {
        stop_segment(playback);
        start_segment(element);
    }
}

std::string audio_element_preload(const AudioElement& element) {
    // The enumerated attribute as Chromium reflects it: "" is Automatic, an
    // invalid value Metadata.
    std::string value = audio_element_detail::lowered(playback_of(element).preload);
    if (value == "none" || value == "metadata")
        return value;
    return value.empty() || value == "auto" ? "auto" : "metadata";
}

void audio_element_set_preload(const AudioElement& element, std::string preload) {
    playback_of(element).preload = std::move(preload);
    select_element_resource(element, false);
}

bool audio_element_paused(const AudioElement& element) { return playback_of(element).paused; }

void audio_element_set_cross_origin(const AudioElement& element, js::Nullable<std::string> value) {
    playback_of(element).cross_origin = std::move(value);
}

void audio_element_set_controls(const AudioElement& element, bool value) {
    playback_of(element).controls = value;
}

bool audio_element_ended(const AudioElement& element) {
    const auto& playback = playback_of(element);
    return playback.decoded && !playback.loop && current_position(playback) >= playback.duration;
}

bool audio_element_add_listener(const AudioElement& element, AudioElementEvent type,
                                std::size_t identity, js::Callback<void()> callback, bool capture,
                                bool once, ListenerLeasePtr lease) {
    return playback_of(element).listeners[static_cast<std::size_t>(type)][capture ? 0 : 1].add(
        identity, std::move(callback), once, std::move(lease));
}

void audio_element_remove_listener(const AudioElement& element, AudioElementEvent type,
                                   std::size_t identity, bool capture) {
    playback_of(element).listeners[static_cast<std::size_t>(type)][capture ? 0 : 1].remove(
        identity);
}

AudioNodeHandle audio_create_media_element_source(AudioContextHandle context,
                                                  const AudioElement& element) {
    auto& playback = playback_of(element);
    if (playback.routed)
        throw js::make_dom_exception("HTMLMediaElement already connected previously to a different "
                                     "MediaElementSourceNode.",
                                     "InvalidStateError");
    const auto handle = create_element_output(context);
    const bool playing = playback.playing;
    bool rebind = false;
    if (playback.output) {
        // Leave the default output, keeping the position.
        stop_segment(playback);
        audio_disconnect(*playback.output);
        // A source decoded (or decoding) at another rate decodes again.
        rebind =
            playback.decoded && audio_sample_rate(playback.context) == audio_sample_rate(context);
        if (!rebind) {
            ++playback.generation;
            playback.loading = false;
            playback.decoded.reset();
        }
    }
    playback.output = handle;
    playback.context = context;
    playback.routed = true;
    if (rebind) {
        bind_decoded_source(playback);
        if (playing)
            start_segment(element);
    }
    select_element_resource(element, !playback.paused);
    return handle;
}

} // namespace bbl::pal

#endif
