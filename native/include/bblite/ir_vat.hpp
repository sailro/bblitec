#pragma once

// A prepared VAT payload as the IR program holds it: a record of the pin's
// `PreparedVatBakeResult` shape, copied into the native payload field by
// field. An absent
// record or clip leaves NaN counts, which the pin's own checks refuse as
// they refuse `undefined`. The engine reach proves no record carries bone
// captures.

#include <bblite/ir_runtime.hpp>

#include <limits>
#include <string>
#include <utility>
#include <vector>

namespace bbl::ir {

/** One program record of the pin's `PreparedVatBakeResult` shape, as the native payload. */
[[nodiscard]] inline PreparedVatPayload prepared_vat_payload(const Value& record) {
    PreparedVatPayload payload;
    if (!truthy(record))
        return payload;
    PropertyCache bones, frames, data, clips_cache;
    payload.bone_count = to_number(get(record, "boneCount", bones));
    payload.frame_count = to_number(get(record, "frameCount", frames));
    payload.data = typed_array<float>(get(record, "data", data), "A prepared VAT record's data");
    const Value clips = get(record, "clips", clips_cache);
    for (const Value& key : array_of(object_keys(clips))) {
        const std::string name = to_string(key);
        PropertyCache clip_cache;
        const Value clip = get(clips, name, clip_cache);
        if (!truthy(clip)) {
            payload.clips.push_back(VatClipRow{name, std::numeric_limits<double>::quiet_NaN()});
            continue;
        }
        PropertyCache from_row, frame_count, fps;
        payload.clips.push_back(VatClipRow{name, to_number(get(clip, "fromRow", from_row)),
                                           to_number(get(clip, "frameCount", frame_count)),
                                           to_number(get(clip, "fps", fps))});
    }
    const auto read_bone_capture =
        [&](const char* field_name) -> js::Nullable<js::Dictionary<double, js::F32Array>> {
        PropertyCache cap_cache;
        const Value capture = get(record, field_name, cap_cache);
        if (is_nullish(capture))
            return {};
        js::Dictionary<double, js::F32Array> dict;
        for (const Value& key : array_of(object_keys(capture))) {
            const std::string key_str = to_string(key);
            PropertyCache entry_cache;
            const Value entry = get(capture, key_str, entry_cache);
            if (!is_nullish(entry)) {
                dict.set(to_number(key), typed_array<float>(entry, "A prepared VAT bone capture"));
            }
        }
        return js::Nullable<js::Dictionary<double, js::F32Array>>{std::move(dict)};
    };
    payload.bone_origins = read_bone_capture("boneOrigins");
    payload.bone_matrices = read_bone_capture("boneMatrices");
    return payload;
}

/** `createVatBakeResults(engine, prepared)`: the bakes of the program's records, as their handles. */
[[nodiscard]] inline Value vat_bakes(Engine& engine, const Value& prepared) {
    std::vector<PreparedVatPayload> payloads;
    for (const Value& record : array_of(prepared))
        payloads.push_back(prepared_vat_payload(record));
    return engine_array(create_vat_bakes(engine, payloads));
}

} // namespace bbl::ir
