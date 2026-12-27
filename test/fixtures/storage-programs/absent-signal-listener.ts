// A signal only a caller may give: its listener is spelled though the program makes none.
function session(signal?: AbortSignal): () => number {
    let runs = 0;
    const stop = () => {
        runs = -1;
    };
    signal?.addEventListener("abort", stop, { once: true });
    return () => {
        runs++;
        if (runs > 1) signal?.removeEventListener("abort", stop);
        return runs;
    };
}
const next = session();
console.log(next(), next(), next());
