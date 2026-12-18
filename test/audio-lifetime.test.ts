import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    headlessRealmHost,
    OBSERVE_CONSOLE_FLAGS,
    nativeFixtureLibrary,
    optionalNativeFixtureTools,
    runLabSoundFixture,
} from "./native-fixture.js";

test(
    "audio playback preserves loops, rates and graph ownership",
    {
        skip:
            !optionalNativeFixtureTools() || !nativeFixtureLibrary("labsound"),
    },
    () => {
        const output = resolve("artifacts/audio-lifetime-check");
        mkdirSync(output, { recursive: true });
        for (const realtime of [false, true]) {
            assert.match(
                runLabSoundFixture({
                    output,
                    source: "test/fixtures/audio-lifetime-check.cpp",
                    flags: [
                        "/DBBLITE_HAS_AUDIO_BUFFER_SOURCE=1",
                        "/DBBLITE_HAS_AUDIO_OSCILLATOR=1",
                        "/DBBLITE_HAS_AUDIO_BIQUAD_FILTER=1",
                        "/DBBLITE_HAS_AUDIO_STEREO_PANNER=1",
                        "/DBBLITE_AUDIO_CAPTURE=1",
                    ],
                    env: { BBLITE_TEST_REALTIME: realtime ? "1" : "" },
                }),
                /audio-lifetime-check: ok/,
            );
        }
    },
);

test("audio startup reports device failures across threads and releases ended callbacks", (t) => {
    if (!optionalNativeFixtureTools() || !nativeFixtureLibrary("labsound"))
        return t.skip("LabSound fixture tools unavailable.");
    const { cpp } = compileIrSource(
        `const context = new AudioContext();
const voice = context.createOscillator();
voice.connect(context.destination);
voice.onended = () => {
    voice.disconnect();
    console.log("ended");
    globalThis.close();
};
voice.start();
voice.stop(context.currentTime + 0.04);`,
        { fileName: "audio.ts" },
    );
    const output = resolve("artifacts/audio-events-check");
    mkdirSync(output, { recursive: true });
    writeFileSync(
        resolve(output, "program.hpp"),
        cpp + headlessRealmHost({ timeoutMs: 3000 }),
    );
    assert.match(
        runLabSoundFixture({
            output,
            source: "test/fixtures/audio-events-check.cpp",
            flags: [
                "/DBBLITE_HAS_AUDIO_OSCILLATOR=1",
                "/DBBLITE_WORKERS=1",
                ...OBSERVE_CONSOLE_FLAGS,
            ],
        }),
        /^ended$/m,
    );
});

test("media stream sources retain their input and route live tracks across audio contexts", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const context = new AudioContext();
const destination = context.createMediaStreamDestination();
const stream = destination.stream;
const source = context.createMediaStreamSource(stream);
console.log(stream === source.mediaStream, stream.getAudioTracks()[0]!.kind);
globalThis.close();`,
        { fileName: "stream.ts" },
    );
    assert.ok(manifest.features.includes("audio:media-stream"));
    assert.ok(manifest.features.includes("platform:media-stream"));
    if (!optionalNativeFixtureTools() || !nativeFixtureLibrary("labsound"))
        return t.skip("LabSound fixture tools unavailable.");
    const output = resolve("artifacts/audio-stream");
    mkdirSync(output, { recursive: true });
    const flags = [
        "/DBBLITE_HAS_AUDIO_MEDIA_STREAM=1",
        "/DBBLITE_HAS_AUDIO_BUFFER_SOURCE=1",
        "/DBBLITE_AUDIO_CAPTURE=1",
    ];
    assert.match(
        runLabSoundFixture({
            output,
            source: "test/fixtures/media-stream-audio-check.cpp",
            flags,
        }),
        /media-stream-audio-check: ok/,
    );
    const source = resolve(output, "stream.cpp");
    writeFileSync(
        source,
        `#include "pal_audio_labsound.cpp"
#define LABSOUND_FIXTURE_ENVIRONMENT
#include "labsound-fixture.hpp"
` +
            cpp +
            headlessRealmHost({ timeoutMs: 2000 }),
    );
    assert.match(
        runLabSoundFixture({
            output,
            source,
            flags: [
                ...flags,
                "/DBBLITE_WORKERS=1",
                ...OBSERVE_CONSOLE_FLAGS,
                "/I",
                resolve("test/fixtures"),
            ],
            env: { BBLITE_AUDIO_CAPTURE: "offline.wav" },
        }),
        /true audio/,
    );
});
