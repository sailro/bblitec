// A function called with spread arguments answers what its call reads, whatever
// the others held in its place give: one only throws, one gives null.
interface Host {
    x: number;
    name: string;
}
type Untyped = ReturnType<typeof JSON.parse>;
type Run = (...args: Untyped[]) => Untyped;
interface Counted<T extends Run> {
    (...args: Parameters<T>): ReturnType<T>;
    next(run: Run): Counted<T>;
}
const counted = <T extends Run>(run?: T): Counted<T> => {
    const once: Run[] = [];
    const made: Untyped = (...args: Untyped[]) => {
        const answer = once.length > 0 ? once.shift() : run;
        return answer ? answer(...args) : undefined;
    };
    made.next = (next: Run) => {
        once.push(next);
        return made;
    };
    return made;
};
type Source = Host | (() => Host | null);
const ask = (source: Source): string => {
    const got = typeof source === "function" ? source() : source;
    return got ? `${got.name} ${got.x}` : "none";
};
const display: Host = { x: 3, name: "bar" };
const host = counted((): Host | null => display);
console.log(ask(host), ask(display));
host.next(() => {
    throw new Error("late");
}).next(() => null);
try {
    ask(host);
} catch (error) {
    console.log((error as Error).message);
}
console.log(ask(host), ask(host));
