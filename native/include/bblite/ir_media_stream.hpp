#pragma once

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_media_stream.hpp>

namespace bbl::ir {

/** The stream overload copies track references; the sequence overload consumes its iterable. */
inline pal::MediaStreamHandle construct_media_stream(const Value& source) {
    if (const auto stream = engine_handle_if<pal::MediaStreamHandle>(source))
        return pal::create_media_stream(*stream);
    if (type_of(source) != "object" || is_nullish(source))
        throw js::NamedError("TypeError", "Expected a MediaStream or a sequence of tracks.");
    js::Array<pal::MediaStreamTrackHandle> tracks;
    Iteration values(source);
    while (auto track = values.next())
        tracks.push_back(unbox_engine<pal::MediaStreamTrackHandle>(*track, "a MediaStreamTrack"));
    return pal::create_media_stream(tracks);
}

inline pal::MediaStreamHandle capture_stream(const Value& rate) {
    js::Nullable<double> fps;
    if (!rate.is<Undefined>())
        fps = to_number(rate);
    return pal::canvas_capture_stream(fps);
}

/** Convert dictionary members in Web IDL order before the platform rejects recording. */
inline Value construct_media_recorder(const pal::MediaStreamHandle&, const Value& options) {
    std::string type;
    if (!is_nullish(options)) {
        if (type_of(options) != "object" && !options.is<Function>())
            throw js::NamedError("TypeError", "Expected MediaRecorderOptions.");
        const auto mode = get(options, "audioBitrateMode");
        if (!mode.is<Undefined>()) {
            const auto name = to_string(mode);
            if (name != "constant" && name != "variable")
                throw js::NamedError("TypeError", "Invalid audioBitrateMode.");
        }
        const auto numeric = [&](const char* key) {
            const auto member = get(options, key);
            return member.is<Undefined>() ? 0.0 : to_number(member);
        };
        numeric("audioBitsPerSecond");
        numeric("bitsPerSecond");
        const auto mime = get(options, "mimeType");
        if (!mime.is<Undefined>())
            type = to_string(mime);
        numeric("videoBitsPerSecond");
        numeric("videoKeyFrameIntervalCount");
        if (!std::isfinite(numeric("videoKeyFrameIntervalDuration")))
            throw js::NamedError("TypeError", "Expected a finite key frame interval.");
    }
    return pal::media_recorder_unsupported<Value>(type);
}

} // namespace bbl::ir
