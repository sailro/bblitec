// A field no initializer fills, assigned after code that may throw.
interface Clip { a: number }
class Union {
    private readonly fixed: Clip[];
    private readonly pose: Clip;
    private readonly names: string[];
    private cached: readonly Clip[] | null = null;
    constructor(all: readonly Clip[], groups: readonly { clips: readonly Clip[] }[]) {
        const available = new Set(all), owned = new Set<Clip>();
        for (const group of groups) for (const clip of group.clips) {
            if (owned.has(clip) || !available.has(clip)) throw new Error("Invalid membership");
            owned.add(clip);
        }
        this.fixed = all.filter((clip) => !owned.has(clip));
        this.pose = all[0]!;
        this.names = all.map((clip) => `c${clip.a}`);
    }
    get clips(): readonly Clip[] { return this.cached ??= [...this.fixed, this.pose]; }
    get text(): string { return this.names.join(); }
}
const a: Clip = { a: 1 }, b: Clip = { a: 2 };
const union = new Union([a, b], [{ clips: [a] }]);
console.log(union.clips.map((clip) => clip.a).join(), union.text, union.clips[0] === b);
try { new Union([a], [{ clips: [b] }]); } catch (error) { console.log((error as Error).message); }
export {};
