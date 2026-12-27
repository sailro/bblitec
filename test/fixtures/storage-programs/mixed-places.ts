// A place that holds a text, an object or a function: told apart by typeof, narrowed to an object that may be null.
interface Bounds { minX: number; maxX: number }
const getWeight = (): string => "heavy";
let level = "low";
function row(name: string, current: string | (() => string), refresh?: (() => void)[]): string {
    const value = (): string => (typeof current === "function" ? current() : current);
    if (typeof current === "function" && refresh) refresh.push(() => console.log("again", value()));
    return `${name} ${value()}`;
}
const refreshers: (() => void)[] = [];
console.log(row("weight", getWeight, refreshers), row("quality", "high"), row("scale", () => level, refreshers));
level = "mid";
for (const each of refreshers) each();
function changes(kind: number): "full" | Bounds | null {
    return kind === 0 ? null : kind === 1 ? "full" : { minX: 1, maxX: kind };
}
function seed(kind: number): string {
    const changed = changes(kind);
    const result = changed !== "full"
        ? (() => {
              const dirty: Bounds[] = [];
              if (changed) dirty.push({ minX: changed.minX - 1, maxX: changed.maxX + 1 });
              return dirty.map((each) => `${each.minX}..${each.maxX}`).join(",");
          })()
        : "all";
    return `${kind}:${result}`;
}
console.log(seed(0), seed(1), seed(2));
export {};
