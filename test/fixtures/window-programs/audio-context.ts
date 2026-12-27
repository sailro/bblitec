function create(): { context: AudioContext } {
    return { context: new AudioContext() };
}
async function exercise(): Promise<void> {
    const owner = create();
    const context = owner.context;
    const aliases: AudioContext[] = [context];
    if (aliases[0] !== context) throw new Error("context identity");
    const rate = context.sampleRate;
    if (rate <= 0) throw new Error("sample rate");
    const pcm = context.createBuffer(2, 8, 16000);
    if (
        pcm.length !== 8 ||
        pcm.numberOfChannels !== 2 ||
        pcm.sampleRate !== 16000 ||
        pcm.duration !== 0.0005
    )
        throw new Error("buffer metadata");
    const source = context.createBufferSource();
    if (source.buffer !== null) throw new Error("initial source buffer");
    source.buffer = pcm;
    const sourceAlias = source;
    if (sourceAlias.buffer !== pcm) throw new Error("source buffer identity");
    let sourceReads = 0;
    function receiver(): AudioBufferSourceNode {
        sourceReads++;
        return source;
    }
    receiver().buffer = pcm;
    if (sourceReads !== 1) throw new Error("buffer setter receiver evaluation");
    const channel = pcm.getChannelData(0);
    channel.set([0, 1, 2, 3, 4, 5, 6, 7]);
    const gain = context.createGain();
    gain.connect(context.destination);
    if (typeof context.createGain !== "function")
        throw new Error("factory capability");

    let inspected = 0;
    function inspect(): AudioContext {
        inspected++;
        return context;
    }
    if (typeof inspect().createMediaStreamDestination !== "function")
        throw new Error("recording capability");
    if (inspected !== 1) throw new Error("capability receiver evaluation");
    async function load(frames: number): Promise<AudioBuffer> {
        await Promise.resolve();
        return context.createBuffer(1, frames, rate);
    }
    let first: AudioBuffer | null = null;
    const destination: { buffer: AudioBuffer | null } = { buffer: null };
    [first, destination.buffer] = await Promise.all([load(4), load(8)]);
    if (
        !first ||
        !destination.buffer ||
        first.getChannelData(0).length !== 4 ||
        destination.buffer.getChannelData(0).length !== 8
    )
        throw new Error("owned buffer aggregation");
    async function decode(): Promise<AudioBuffer | null> {
        const encoded = await fetch("tone.wav").then((response) =>
            response.arrayBuffer(),
        );
        return context.decodeAudioData(encoded);
    }
    [first, destination.buffer] = await Promise.all([decode(), decode()]);
    if (!first || !destination.buffer) throw new Error("fetched audio decode");
    const samples = first.getChannelData(0);
    if (
        first.sampleRate !== rate ||
        first.numberOfChannels !== 1 ||
        first.length !== samples.length ||
        first.duration !== first.length / rate
    )
        throw new Error("decoded buffer metadata");
    if (
        samples.length < 900 ||
        samples.length > 1100 ||
        Math.abs(samples[100]! - 0.25) > 0.001
    )
        throw new Error("fetched audio PCM");
    const decoded = new Map<string, AudioBuffer>();
    let requests = 0;
    async function cachedBuffer(): Promise<AudioBuffer> {
        let buffer = decoded.get("tone");
        if (!buffer) {
            requests++;
            buffer = await context.decodeAudioData(
                await fetch("tone.wav").then((response) =>
                    response.arrayBuffer(),
                ),
            );
            decoded.set("tone", buffer);
        }
        return buffer;
    }
    first = await cachedBuffer();
    // A maybe-absent buffer handed through a cue to a shared player:
    // the player reads it only where present.
    let cueBuffer: AudioBuffer | null = null;
    let played = 0;
    const play = (buffer: AudioBuffer | null, gain: number): void => {
        if (gain <= 0 || !buffer) return;
        played += buffer.length > 0 ? gain : 0;
    };
    const cue = (buffer: AudioBuffer | null, gain = 1): void =>
        play(buffer, gain);
    const cues = { tone: () => cue(cueBuffer), loud: () => cue(cueBuffer, 2) };
    cues.tone();
    cueBuffer = first;
    cues.tone();
    cues.loud();
    if (played !== 3) throw new Error("nullable buffer cue " + played);
    const cached = await cachedBuffer();
    if (
        requests !== 1 ||
        first !== cached ||
        decoded.get("tone") !== cached ||
        Math.abs(first.getChannelData(0)[100]! - 0.25) > 0.001
    )
        throw new Error("awaited nullable buffer cache");
    async function maybeCached(key: string): Promise<AudioBuffer | undefined> {
        await Promise.resolve();
        return decoded.get(key);
    }
    if (
        (await maybeCached("missing")) !== undefined ||
        (await maybeCached("tone")) !== cached
    )
        throw new Error("optional buffer promise result");
    const missingReaction = await Promise.resolve().then(() =>
        decoded.get("missing"),
    );
    const presentReaction = await Promise.resolve().then(() =>
        decoded.get("tone"),
    );
    const adopted = await Promise.resolve(decoded.get("tone"));
    if (
        missingReaction !== undefined ||
        presentReaction !== cached ||
        adopted !== cached
    )
        throw new Error("optional buffer adoption and reaction");
    const mapSnapshot = Promise.resolve(decoded.get("tone"));
    decoded.clear();
    if ((await mapSnapshot) !== cached)
        throw new Error("borrowed map result snapshot");
    decoded.set("tone", cached);
    async function delayed(
        buffer: AudioBuffer | null,
    ): Promise<AudioBuffer | null> {
        await Promise.resolve();
        return buffer;
    }
    const heldArgument = delayed(first);
    first = null;
    const emptyArgument = delayed(first);
    first = cached;
    if ((await heldArgument) !== cached || (await emptyArgument) !== null)
        throw new Error("nullable argument snapshots");
    async function localBuffer(present: boolean): Promise<AudioBuffer | null> {
        let buffer: AudioBuffer | null = null;
        if (present) buffer = cached;
        await Promise.resolve();
        return buffer;
    }
    if (
        (await localBuffer(true)) !== cached ||
        (await localBuffer(false)) !== null
    )
        throw new Error("nullable local result");
    async function pair(
        present: boolean,
    ): Promise<readonly [AudioBuffer | null, number]> {
        let buffer: AudioBuffer | null = null;
        if (present) buffer = cached;
        await Promise.resolve();
        return [buffer, 7] as const;
    }
    const [presentPair, presentTag] = await pair(true);
    const [emptyPair, emptyTag] = await pair(false);
    if (
        presentPair !== cached ||
        emptyPair !== null ||
        presentTag !== 7 ||
        emptyTag !== 7
    )
        throw new Error("nullable tuple payloads");
    async function aggregate(
        present: boolean,
    ): Promise<[AudioBuffer | null, number]> {
        let buffer: AudioBuffer | null = null;
        if (present) buffer = cached;
        const pending = Promise.all([buffer, 11]);
        buffer = null;
        return pending;
    }
    const [presentAggregate, presentNumber] = await aggregate(true);
    const [emptyAggregate, emptyNumber] = await aggregate(false);
    if (
        presentAggregate !== cached ||
        emptyAggregate !== null ||
        presentNumber !== 11 ||
        emptyNumber !== 11
    )
        throw new Error("nullable aggregate snapshots");
    async function projected(present: boolean): Promise<AudioBuffer | null> {
        return Promise.resolve().then(() => {
            let buffer: AudioBuffer | null = null;
            if (present) buffer = cached;
            return buffer;
        });
    }
    if ((await projected(true)) !== cached || (await projected(false)) !== null)
        throw new Error("nullable reaction payloads");
    let invalid = false;
    try {
        first = await context.decodeAudioData(new ArrayBuffer(0));
    } catch {
        invalid = true;
    }
    if (!invalid || first !== cached)
        throw new Error("rejected assignment must retain its previous buffer");
    first = null;
    if (first !== null) throw new Error("nullable buffer reset");
    let order = "";
    const resumed = context.resume().then(() => {
        order += "r";
    });
    order += "s";
    if (order !== "s") throw new Error("synchronous promise reaction");
    await resumed;
    if ((order as string) !== "sr") throw new Error("resume reaction");
    await context.suspend();
    if (context.state !== "suspended") throw new Error("suspend state");
    const stopped = context.currentTime;
    await Promise.resolve();
    if (context.currentTime !== stopped) throw new Error("suspended clock");
    await context.resume();
    if ((context.state as string) !== "running")
        throw new Error("resume state");
    await context.close();
    if (aliases[0]!.state !== "closed") throw new Error("closed alias");
    if (context.sampleRate !== rate) throw new Error("closed sample rate");
    if (pcm.duration !== 0.0005)
        throw new Error("closed context buffer metadata");
    if (pcm.getChannelData(0)[7] !== 7)
        throw new Error("closed context buffer data");
    const closedTime = context.currentTime;
    let rejected = 0;
    await context.close().catch(() => {
        rejected++;
    });
    await context.resume().catch(() => {
        rejected++;
    });
    await context.suspend().catch(() => {
        rejected++;
    });
    if (rejected !== 3 || context.currentTime !== closedTime)
        throw new Error("closed transitions");
    globalThis.close();
}
void exercise();

export {};
