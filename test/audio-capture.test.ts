import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { withBrowserPage } from "../src/browser-harness.js";
import { compileIrSource } from "../src/ir/compile.js";
import { sharedPinnedContext } from "../src/lowering/context.js";
import {
    AUDIO_LIBRARY_ROOTS,
    staticSoundLibraryHeader,
} from "../src/lowering/static-sound-library.js";
import { htmlPageServer } from "./html-page-server.js";
import {
    nativeFixtureLibrary,
    optionalNativeFixtureTools,
    runLabSoundFixture,
} from "./native-fixture.js";

const skip = !optionalNativeFixtureTools() || !nativeFixtureLibrary("labsound");

/** A mono 16-bit WAVE file, of one level or a function of time. */
function wave(
    seconds: number,
    level: number | ((time: number) => number),
    rate = 48000,
): Buffer {
    const frames = Math.round(seconds * rate);
    const data = Buffer.alloc(frames * 2);
    for (let index = 0; index < frames; index++) {
        const value = typeof level === "number" ? level : level(index / rate);
        data.writeInt16LE(Math.round(value * 32767), index * 2);
    }
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + data.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(data.length, 40);
    return Buffer.concat([header, data]);
}

let library: string | undefined;

/**
 * Runs `test/fixtures/<name>-check.cpp` over the captured LabSound context
 * and the pin's audio library, with `inputs` as files its arguments name.
 * Returns the lines it prints.
 */
function capture(
    name: string,
    inputs: Readonly<Record<string, Buffer | string>>,
): string[] {
    const output = resolve("artifacts", `${name}-check`);
    mkdirSync(output, { recursive: true });
    library ??= staticSoundLibraryHeader(
        sharedPinnedContext(),
        AUDIO_LIBRARY_ROOTS,
    );
    writeFileSync(join(output, "library.hpp"), library);
    const args = Object.entries(inputs).map(([file, bytes]) => {
        const path = join(output, file);
        writeFileSync(path, bytes);
        return path;
    });
    return runLabSoundFixture({
        output,
        source: `test/fixtures/${name}-check.cpp`,
        webPlatform: true,
        args,
        flags: [
            "/DBBLITE_WORKERS=1",
            "/DBBLITE_AUDIO_CAPTURE=1",
            "/DBBLITE_AUDIO_DECODE_WAV=1",
            // A sound decodes no image through the seam.
            "/DBBLITE_HAS_IMAGE_DECODER=0",
            "/DBBLITE_HAS_WEBP_DECODER=0",
            // The whole library, so the fixtures share the units they link.
            ...[
                "BUFFER_SOURCE",
                "DECODE_FILE",
                "MEDIA_ELEMENT",
                "PANNER",
                "STEREO_PANNER",
                "ANALYSER",
                "MEDIA_STREAM",
            ].map((feature) => `/DBBLITE_HAS_AUDIO_${feature}=1`),
        ],
    })
        .replaceAll("\r\n", "\n")
        .trimEnd()
        .split("\n");
}

/** The numbers after the label of a printed line. */
function printed(line: string | undefined, label: string): number[] {
    assert.ok(line?.startsWith(`${label} `), line);
    return line!.split(" ").slice(1).map(Number);
}

test(
    "targeted disconnects, value curves, loop points and optional durations reach LabSound",
    { skip },
    () => {
        assert.match(
            graphFixture("audio-graph-edits-check", []),
            /audio-graph-edits-check: ok/,
        );
    },
);

test(
    "decoding a source above the context rate keeps only what that rate can hold",
    { skip },
    () => {
        const tone = (frequency: number) => (time: number) =>
            0.5 * Math.sin(2 * Math.PI * frequency * time);
        const lines = capture("audio-decode-rate", {
            // 30 kHz would fold to 18 kHz; 1 kHz passes whole.
            "tone-30k.wav": wave(0.5, tone(30000), 96000),
            "tone-1k.wav": wave(0.5, tone(1000), 96000),
            "tone-1k-low.wav": wave(0.5, tone(1000), 44100),
        });
        const [folded, passed, raised] = lines.map((line) =>
            printed(line, "decoded"),
        );
        assert.equal(folded![0], 24000);
        assert.ok(folded![1]! < 0.001, `a 30 kHz tone left ${folded![1]}`);
        assert.equal(passed![0], 24000);
        assert.ok(Math.abs(passed![1]! - 0.5) < 0.002, `${passed![1]}`);
        assert.equal(raised![0], 24000);
        assert.ok(Math.abs(raised![1]! - 0.5) < 0.002, `${raised![1]}`);
    },
);

test(
    "a capture recorder survives an idle context and inputs that all disconnect",
    { skip },
    () => {
        // The stale-bus write is intermittent: repeated runs catch it.
        for (let run = 0; run < 3; run++)
            assert.match(
                graphFixture("audio-capture-idle-check", [
                    "/DBBLITE_HAS_AUDIO_STEREO_PANNER=1",
                ]),
                /audio-capture-idle-check: ok/,
            );
    },
);

/** Runs a fixture over the captured LabSound graph alone. */
function graphFixture(
    name: string,
    flags: readonly string[],
    args: readonly string[] = [],
): string {
    const output = resolve("artifacts", name);
    mkdirSync(output, { recursive: true });
    return runLabSoundFixture({
        output,
        source: `test/fixtures/${name}.cpp`,
        args,
        flags: [
            "/DBBLITE_HAS_AUDIO_BUFFER_SOURCE=1",
            "/DBBLITE_HAS_AUDIO_OSCILLATOR=1",
            "/DBBLITE_AUDIO_CAPTURE=1",
            ...flags,
        ],
    });
}

/** A buffer source's start: seconds, `duration` null when absent. */
interface SourceStart {
    readonly when: number;
    readonly offset: number;
    readonly duration: number | null;
    readonly loop: boolean;
    readonly rate: number;
    /** The buffer's sample rate. */
    readonly sampleRate: number;
}

/** What Chrome's offline render plays of each start, and whether it ended. */
async function browserSourceStarts(
    starts: readonly SourceStart[],
): Promise<readonly { ended: boolean; samples: readonly number[] }[]> {
    return withBrowserPage(
        htmlPageServer("<!doctype html>"),
        { serverName: "audio source starts", headless: true },
        async (page, origin) => {
            await page.goto(origin);
            return page.evaluate(
                (rows) =>
                    Promise.all(
                        rows.map(async (row) => {
                            const context = new OfflineAudioContext(
                                1,
                                2304,
                                48000,
                            );
                            const buffer = context.createBuffer(
                                1,
                                960,
                                row.sampleRate,
                            );
                            const channel = buffer.getChannelData(0);
                            for (let i = 0; i < channel.length; i++)
                                channel[i] = (i + 1) / 1024;
                            const source = context.createBufferSource();
                            source.buffer = buffer;
                            source.loop = row.loop;
                            source.playbackRate.value = row.rate;
                            source.connect(context.destination);
                            let ended = false;
                            source.onended = () => (ended = true);
                            source.start(
                                row.when,
                                row.offset,
                                row.duration ?? undefined,
                            );
                            const pcm = await context.startRendering();
                            await new Promise((done) => setTimeout(done, 50));
                            return {
                                ended,
                                samples: [...pcm.getChannelData(0)],
                            };
                        }),
                    ),
                starts,
            );
        },
    );
}

test(
    "a buffer source plays the bounds, loop and start frame Chrome plays, and ends when it does",
    { skip },
    async () => {
        const start = (row: Partial<SourceStart>): SourceStart => ({
            when: 0,
            offset: 0,
            duration: null,
            loop: false,
            rate: 1,
            sampleRate: 48000,
            ...row,
        });
        const frames = (count: number) => count / 48000;
        const starts = {
            "a duration inside the buffer": start({
                offset: frames(240),
                duration: frames(240),
            }),
            "a duration past the end": start({
                offset: frames(240),
                duration: 1,
            }),
            "a duration past the end from the second half": start({
                offset: frames(720),
                duration: 1,
            }),
            "an endless duration": start({
                offset: frames(240),
                duration: 1e30,
            }),
            "an offset past the end": start({ offset: 1 }),
            "no duration at all": start({ duration: 0 }),
            "a loop from an offset": start({ offset: frames(480), loop: true }),
            "a loop from past the end": start({ offset: 1, loop: true }),
            "a start inside a quantum": start({ when: frames(200) }),
            "a slowed start inside a quantum": start({
                when: frames(200),
                rate: 0.5,
            }),
            "a slowed duration": start({ duration: frames(500), rate: 0.75 }),
            "a hurried loop": start({ loop: true, rate: 1.5 }),
            "a loop held on its first frame": start({ loop: true, rate: 0 }),
            "a rate past the highest": start({ loop: true, rate: 2000 }),
            "a duration between two frames": start({
                offset: frames(100.5),
                duration: frames(300.3),
            }),
            "a slowed duration between two frames": start({
                offset: frames(100.5),
                duration: frames(300.3),
                rate: 0.75,
            }),
            "a looped start between two frames": start({
                when: frames(200.25),
                loop: true,
                rate: 1.5,
            }),
            "a start between two frames": start({ when: frames(200.25) }),
            "a slowed start between two frames": start({
                when: frames(200.25),
                rate: 0.5,
            }),
            "a start between two frames, backwards": start({
                when: frames(200.25),
                offset: frames(240),
                rate: -1,
            }),
            "a duration started between two frames": start({
                when: frames(200.25),
                duration: frames(10.6),
                rate: 0.5,
            }),
            "a duration, backwards": start({
                offset: frames(240),
                duration: frames(100),
                rate: -1,
            }),
            // At, below and above the source's own rate, backwards too.
            ...Object.fromEntries(
                [
                    1, 0.005, 0.5, 0.75, 1.0005, 1.5, 2, 3.7, 900, -0.5, -1,
                    -1.5,
                ].flatMap((rate) =>
                    [0, 240, 100.5, 959.7, 960].flatMap((offset) =>
                        [false, true].map((loop) => [
                            `rate ${rate} from frame ${offset}${loop ? ", looped" : ""}`,
                            start({ offset: frames(offset), loop, rate }),
                        ]),
                    ),
                ),
            ),
            ...Object.fromEntries(
                [
                    [44100, 1],
                    [44100, 0.5],
                    [24000, 2],
                    [96000, 1],
                ].map(([sampleRate, rate]) => [
                    `rate ${rate} of a ${sampleRate} Hz buffer`,
                    start({
                        offset: 100.5 / sampleRate!,
                        rate: rate!,
                        sampleRate: sampleRate!,
                    }),
                ]),
            ),
        };
        const expected = await browserSourceStarts(Object.values(starts));
        const actual = graphFixture(
            "audio-source-bounds-check",
            [],
            Object.values(starts).flatMap((row) => [
                String(row.when),
                String(row.offset),
                row.duration === null ? "-" : String(row.duration),
                row.loop ? "1" : "0",
                String(row.rate),
                String(row.sampleRate),
            ]),
        )
            .trimEnd()
            .split(/\r?\n/)
            .map((line) => line.split(" ").map(Number));
        const differences = Object.keys(starts).flatMap((name, index) => {
            const [ended, ...samples] = actual[index]!;
            const reference = expected[index]!;
            const at = samples.findIndex(
                (value, frame) =>
                    Math.abs(value - reference.samples[frame]!) > 1e-5,
            );
            return [
                ...(at < 0
                    ? []
                    : [
                          `${name}: frame ${at} is ${samples[at]}, Chrome's ${reference.samples[at]}`,
                      ]),
                ...(Boolean(ended) === reference.ended
                    ? []
                    : [`${name}: ended ${ended}, Chrome's ${reference.ended}`]),
            ];
        });
        assert.deepEqual(differences, []);
    },
);

test(
    "a packaged static sound plays, ramps, stops and disposes in a LabSound capture",
    { skip },
    () => {
        const lines = capture("static-sound-capture", {
            "tone.wav": wave(1, 0.5),
        });
        const [
            engine,
            created,
            playing,
            ramp,
            restored,
            master,
            unmuted,
            stopped,
            disposed,
        ] = lines;
        // The pin's engine: full master volume, its default 0.01 s ramp.
        assert.equal(engine, "engine 1.000 0.010");
        assert.equal(created, "created 1");
        assert.equal(playing, "playing 0.500");
        // Across the 0.1 s linear ramp to silence: full at its start, half at
        // its middle, under the last window's share at its end.
        const [start, middle, end] = ramp!.split(" ").slice(1).map(Number);
        assert.ok(Math.abs(start! - 0.5) < 0.01, ramp);
        assert.ok(Math.abs(middle! - 0.25 - 0.0125) < 0.015, ramp);
        assert.ok(end! < 0.02, ramp);
        assert.equal(restored, "restored 0.500");
        // The master volume's 0.1 s linear ramp to silence on the main output,
        // measured like the sound's, then restored at once.
        const [masterStart, masterMiddle, masterEnd, masterVolume] = master!
            .split(" ")
            .slice(1)
            .map(Number);
        assert.ok(Math.abs(masterStart! - 0.5) < 0.01, master);
        assert.ok(Math.abs(masterMiddle! - 0.25 - 0.0125) < 0.015, master);
        assert.ok(masterEnd! < 0.02, master);
        assert.equal(masterVolume, 0);
        assert.equal(unmuted, "unmuted 0.500");
        assert.equal(stopped, "stopped 0.000");
        assert.equal(disposed, "disposed 0");
    },
);

test(
    "a spatial sound pans and attenuates with its place around the listener in a LabSound capture",
    { skip },
    () => {
        const lines = capture("spatial-sound-capture", {
            "tone.wav": wave(1, 0.5),
        });
        const levels = new Map(
            lines.map((line) => {
                const [name, left, right] = line.split(" ");
                return [name!, [Number(left), Number(right)] as const];
            }),
        );
        const near = (actual: number, expected: number): boolean =>
            Math.abs(actual - expected) < 0.01;
        const at = (name: string): readonly [number, number] => {
            const level = levels.get(name);
            assert.ok(level, `${name} missing from ${lines.join(" | ")}`);
            return level;
        };
        // Equal-power panning of a 0.5 source inside the reference distance:
        // all right, all left, then centred (cos 45 degrees each).
        const [rightL, rightR] = at("right");
        assert.ok(near(rightL, 0) && near(rightR, 0.5), lines.join(" | "));
        const [leftL, leftR] = at("left");
        assert.ok(near(leftL, 0.5) && near(leftR, 0), lines.join(" | "));
        const centred = 0.5 * Math.SQRT1_2;
        const [frontL, frontR] = at("front");
        assert.ok(
            near(frontL, centred) && near(frontR, centred),
            lines.join(" | "),
        );
        // Linear roll-off from 6 to 42: half the gain at 24, none from 42.
        const [halfL, halfR] = at("half");
        assert.ok(
            near(halfL, centred / 2) && near(halfR, centred / 2),
            lines.join(" | "),
        );
        const [beyondL, beyondR] = at("beyond");
        assert.ok(near(beyondL, 0) && near(beyondR, 0), lines.join(" | "));
        // The balance follows the source relative to the listener.
        const [movedL, movedR] = at("moved");
        assert.ok(near(movedL, 0) && near(movedR, 0.5), lines.join(" | "));
    },
);

test(
    "the engine media-stream tap carries the master mix to another context",
    { skip },
    () => {
        const lines = capture("engine-media-stream", {
            "tone.wav": wave(1, 0.5),
        });
        // One audio track, its release registered with the engine; the tap is
        // post-master (0.5 at half volume) and the stream carries the same mix.
        assert.deepEqual(lines, [
            "tracks 1 disposers 1",
            "engine 0.250",
            "stream 0.250",
            "disposed 0 ended",
        ]);
    },
);

test(
    "a streaming sound preloads, plays, pauses, resumes and fails in a LabSound capture",
    { skip },
    () => {
        const lines = capture("streaming-sound-capture", {
            "theme.wav": wave(1, 0.5),
            "broken.wav": "not audio",
        });
        // SoundState: Stopped 1, Started 3, Paused 5. A 0.5 mono source, up-mixed.
        assert.deepEqual(lines, [
            "preloaded 1 1",
            "playing 3 0.500 0.500",
            "volume 0.250 0.250",
            "paused 5 0.000 0.000",
            "resumed 3 0.250 0.250",
            "stopped 1 0.000 0.000",
            "disposed 0",
            "listed 0.500 0.500",
            "broken Failed to load streaming sound.",
            "left 0",
        ]);
    },
);

test(
    "buses, stereo, sound buffers, analysers and sound sources in a LabSound capture",
    { skip },
    () => {
        const lines = capture("audio-mixer-capture", {
            "tone.wav": wave(1, 0.5),
            "broken.wav": "not audio",
            "sine.wav": wave(
                1,
                (time) => 0.5 * Math.sin(2 * Math.PI * 1500 * time),
            ),
        });
        const levels = new Map(
            lines.map((line) => {
                const [name, ...values] = line.split(" ");
                return [name!, values] as const;
            }),
        );
        const at = (name: string): readonly string[] => {
            const level = levels.get(name);
            assert.ok(level, `${name} missing from ${lines.join(" | ")}`);
            return level;
        };
        const near = (name: string, left: number, right: number): void => {
            const [l, r] = at(name).slice(-2).map(Number);
            assert.ok(
                Math.abs(l! - left) < 0.005 && Math.abs(r! - right) < 0.005,
                lines.join(" | "),
            );
        };
        assert.deepEqual(at("buses"), ["2", "music", "effects"]);
        // A 0.5 mono sound, up-mixed to both channels, through two half-volume
        // buses; the outer bus restored; the inner one faded out and back.
        near("nested", 0.125, 0.125);
        near("music", 0.25, 0.25);
        near("faded", 0, 0);
        near("restored", 0.5, 0.5);
        // A disposed bus carries nothing.
        assert.deepEqual(at("remaining"), ["1"]);
        near("disposed", 0, 0);
        // Equal-power panning: all right, all left, cos 45 degrees each.
        near("pan-right", 0, 0.5);
        near("pan-left", 0.5, 0);
        near("pan-centre", 0.5 * Math.SQRT1_2, 0.5 * Math.SQRT1_2);
        // One second of mono at the context's rate, from the list's WAVE file;
        // the unchecked list records the undecodable format and recovers.
        assert.deepEqual(at("buffer"), ["1.000", "48000", "1", "48000"]);
        assert.deepEqual(at("recovered"), ["1.000", "1"]);
        near("buffered", 0.5, 0.5);
        assert.deepEqual(at("shared"), ["1"]);
        // The pin's analyser defaults, read back from the node.
        assert.deepEqual(at("analyser"), [
            "-100.000",
            "-30.000",
            "0.800",
            "2048.000",
            "1024.000",
        ]);
        // The sine's bin leads both spectra; its waveform peaks at 0.5, 64 to
        // 192 as bytes.
        assert.deepEqual(at("spectrum"), ["64", "64"]);
        const [top, lowest, highest] = at("waveform").map(Number);
        assert.ok(
            Math.abs(top! - 0.5) < 0.005 &&
                Math.abs(lowest! - 64) <= 1 &&
                Math.abs(highest! - 192) <= 1,
            lines.join(" | "),
        );
        assert.deepEqual(at("reconfigured"), [
            "-90.000",
            "-10.000",
            "0.500",
            "1024.000",
            "512.000",
        ]);
        assert.deepEqual(at("refused"), ["IndexSizeError"]);
        // A 0.5 node at its options' half volume, then full; disposal leaves
        // the engine and the output.
        assert.deepEqual(at("source").slice(0, 2), ["input", "1"]);
        near("source", 0.25, 0.25);
        near("source-volume", 0.5, 0.5);
        assert.equal(at("source-disposed")[0], "0");
        assert.deepEqual(at("source-disposed").slice(1).map(Number), [0, 0]);
        near("unrouted", 0, 0);
        assert.deepEqual(at("stream"), ["live"]);
        assert.deepEqual(at("stream-disposed"), ["ended"]);
    },
);

test(
    "a media element plays, moves, pauses, seeks, ends, loops and crossfades in a LabSound capture",
    { skip },
    () => {
        const lines = capture("media-element-capture", {
            "ramp.wav": wave(1, (time) => time),
            "high.wav": wave(1, 0.5),
            "low.wav": wave(1, 0.25),
        });
        const near = (actual: number, expected: number, tolerance: number) =>
            assert.ok(
                Math.abs(actual - expected) <= tolerance,
                `${actual} is not ${expected}`,
            );
        const [
            direct,
            before,
            played,
            playing,
            paused,
            resumed,
            seeked,
            ended,
            looped,
            crossfade,
            outputStates,
            shared,
            released,
            events,
        ] = lines;
        // The default output, then nothing there and the same source routed.
        const [heard, left, moved, movedTime] = printed(direct, "direct");
        near(heard!, 0.5, 0.002);
        assert.equal(left, 0);
        near(moved!, 0.5, 0.002);
        // Two renders of whole 128-frame quanta: 0.1013 s each.
        near(movedTime!, 0.2027, 0.001);
        assert.equal(before, "before nan");
        assert.equal(played, "played 1.000");
        // The ramp's sample is its position: a quarter second in.
        const [level, time] = printed(playing, "playing");
        near(level!, 0.25, 0.003);
        near(time!, 0.25, 0.003);
        const [pausedPeak, pausedTime] = printed(paused, "paused");
        assert.equal(pausedPeak, 0);
        near(pausedTime!, 0.25, 0.003);
        near(printed(resumed, "resumed")[0]!, 0.25, 0.003);
        const [seekLevel, seekTime] = printed(seeked, "seeked");
        near(seekLevel!, 0.75, 0.003);
        near(seekTime!, 0.8, 0.003);
        // Silent after the end; paused, ended, at the duration.
        assert.equal(ended, "ended 0.000 11 1.000");
        // Looping wraps: 1.2 s of playback is 0.2 s into the ramp, never ended.
        const [loopLevel, loopTime, loopEnded] = printed(looped, "looped");
        near(loopLevel!, 0.2, 0.003);
        near(loopTime!, 0.2, 0.003);
        assert.equal(loopEnded, 0);
        // High alone, then a linear 0.2 s crossfade to low through the gains.
        const [alone, start, middle, end] = printed(crossfade, "crossfade");
        near(alone!, 0.5, 0.002);
        near(start!, 0.5, 0.01);
        near(middle!, 0.375, 0.01);
        near(end!, 0.25, 0.002);
        // The default output's device runs only while an unrouted element plays.
        assert.equal(outputStates, "output running suspended");
        // Two elements of one source share the session's one decode.
        assert.equal(shared, "shared 1");
        assert.equal(released, "released 0.250 nan 1");
        const counts = Object.fromEntries(
            events!
                .split(" ")
                .slice(1)
                .map((entry) => entry.split("=") as [string, string]),
        );
        assert.equal(counts["ramp.ended"], "1");
        assert.equal(counts["ramp.play"], "3");
        assert.equal(counts["ramp.pause"], "3");
        assert.ok(Number(counts["ramp.timeupdate"]) >= 3, events);
    },
);

test(
    "a page's audio contexts keep owned aliases, fetched buffers and lifecycle promises",
    { skip },
    () => {
        const output = resolve("artifacts/audio-context-check");
        mkdirSync(output, { recursive: true });
        // The page fetches its tone beside itself.
        const page = join(output, "entry.ts");
        writeFileSync(join(output, "tone.wav"), wave(1024 / 48000, 0.25));
        const { cpp, manifest } = compileIrSource(
            readFileSync(
                "test/fixtures/window-programs/audio-context.ts",
                "utf8",
            ),
            { fileName: page },
        );
        writeFileSync(join(output, "program.hpp"), cpp);
        for (const asset of manifest.assets) {
            const packaged = join(output, asset.output);
            mkdirSync(dirname(packaged), { recursive: true });
            copyFileSync(resolve(output, asset.source), packaged);
        }
        assert.equal(
            runLabSoundFixture({
                output,
                source: "test/fixtures/audio-context-check.cpp",
                sources: ["test/fixtures/packaged-fetch-check.cpp"],
                flags: [
                    "/DBBLITE_WORKERS=1",
                    "/DBBLITE_OFFSCREEN_SURFACES=1",
                    "/DBBLITE_WEB_OBJECTS=1",
                    "/DBBLITE_HAS_AUDIO_BUFFER_SOURCE=1",
                    "/DBBLITE_HAS_AUDIO_DECODE_FILE=1",
                    "/DBBLITE_AUDIO_DECODE_WAV=1",
                ],
            }),
            "",
        );
    },
);
