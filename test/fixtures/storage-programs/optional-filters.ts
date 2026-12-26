/** `list?.map(…).filter(…)` stored where the program also keeps lists of other kinds of elements. */
interface Control { id: number; u: number; lat?: number; y?: number }
interface Span { a: number; controls?: Control[] | undefined }
function plan(span: Span): number { let sum = span.a; for (const c of span.controls ?? []) sum += c.u; return sum; }
function bindings(save: Span): Map<number, number> {
    const found = new Map<number, number>();
    for (const control of save.controls ?? []) {
        const prior = save.controls?.map((candidate): Control => {
            if (candidate.id < control.id || candidate.lat === undefined) return { ...candidate };
            const { lat: _lat, ...without } = candidate;
            return without;
        }).filter((candidate) => candidate.y !== undefined || candidate.lat !== undefined);
        found.set(control.id, plan({ ...save, controls: prior }));
    }
    return found;
}
console.log([...bindings({ a: 1, controls: [{ id: 1, u: 2, lat: 3 }, { id: 2, u: 3, y: 1 }] })].join(";"));
const mixed: Span = { a: 1, controls: [null, 4, "x", { id: 1, u: 5 }] as unknown as Control[] };
console.log(mixed.controls!.length, JSON.stringify(mixed));
