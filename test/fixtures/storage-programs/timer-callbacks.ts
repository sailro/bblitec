// A timer's callback held with closures that take more arguments.
interface Interval {
    set(callback: () => void, delayMs: number): number;
    clear(id: number): void;
}
const log: string[] = [];
const handlers: ((open: boolean) => void)[] = [];
handlers.push((open) => log.push(`handler ${String(open)}`));
function schedule(name: string, options: { interval?: Interval } = {}): () => void {
    const interval = options.interval ?? {
        set: (callback, delayMs) => setTimeout(callback, delayMs) as unknown as number,
        clear: (id) => clearTimeout(id),
    };
    let runs = 0;
    const render = (): void => {
        runs += 1;
        log.push(`${name} ${String(runs)}`);
    };
    handlers.push(render);
    render();
    interval.set(render, 1);
    return render;
}
schedule("firefly");
schedule("warning");
for (const handler of handlers) handler(true);
setTimeout(() => console.log(log.join("|")), 30);
export {};
