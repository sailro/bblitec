



/**
 * The head of a run of statements the engine runs after its first frame
 * (`bbl::defer_start_continuation`), or once `until` holds
 * (`bbl::defer_start_continuation_until`): `startEngine` runs the frame
 * loop, so what follows it in the source registers before it. The run and
 * `});` follow the head.
 */
export function startContinuationHead(
    engine: string,
    captures: string,
    until?: string,
): string {
    return until === undefined
        ? `bbl::defer_start_continuation(${engine}, ${captures}() {`
        : `bbl::defer_start_continuation_until(${engine}, ${until}, ${captures}() {`;
}
