/**
 * Adopt a supplied context. Otherwise the realm's own context opens
 * its device in a native job on the session, and the engine promise
 * settles after that device transition (the audio contract), the pin's
 * function building the engine on it with the options (`bbl::AudioEngineOptions`).
 */
export function realmAudioEngineCpp(session: string, options: string): string {
    return (
        `[&](bbl::AudioEngineOptions init) { if (init.audio_context) return bbl::create_audio_engine_async(std::move(init)); ` +
        `return bbl::pal::audio_create_context_async(${session}).then(bbl::js::make_closure(std::tuple{std::move(init)}, [](auto& captured, const bbl::pal::AudioContextHandle& context) { ` +
        `auto options = std::get<0>(captured); options.audio_context = context; ` +
        `return bbl::create_audio_engine_async(std::move(options)); })); }(${options})`
    );
}

/** `createSoundSourceAsync(engine, node, options)`: the pin's source over a node the program built. */
export function soundSourceCpp(
    engine: string,
    node: string,
    options: string,
): string {
    return `bbl::create_sound_source_async(${engine}, ${node}, ${options})`;
}

/**
 * `unlockAudioEngineAsync(engine)`: `ctx.resume()` behind the pin's own
 * `state !== "running"` guard, which the PAL's resume already carries.
 */
export function audioEngineUnlockCpp(engine: string): string {
    return `bbl::pal::audio_resume((${engine}).context)`;
}
