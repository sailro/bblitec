// Places whose type says nothing take whatever they are given: objects, primitives and absence.
class Holder {
    constructor(private readonly actual: unknown, private readonly negated: boolean) {}
    get not(): Holder { return new Holder(this.actual, !this.negated); }
    show(): string { return Array.isArray(this.actual) ? `list ${this.actual.length}` : String(this.actual); }
}
const hold = (actual: unknown): Holder => new Holder(actual, false);
console.log(hold([1, 2]).show(), hold(3).show(), hold(true).show(), hold(null).show(), hold("s").show());
class Pair {
    held: unknown;
    constructor(value: unknown) { this.held = value; }
}
console.log(typeof new Pair({ a: 1 }).held, typeof new Pair(false).held, new Pair(false).held === false, new Pair(undefined).held === undefined);
const box: { value: unknown } = { value: new Map([["k", 1]]) };
const show = () => (box.value instanceof Map ? box.value.size : box.value);
console.log(show());
box.value = 5;
console.log(show());
interface View { target?: { x: number } }
interface Deps { find(slot: number, target?: { x: number }): string | null }
const plain: Deps = { find: (slot) => (slot > 1 ? "far" : null) };
const seeing: Deps = { find: (_slot, target) => (target ? `at ${target.x}` : "none") };
const views: View[] = [{}, { target: { x: 4 } }];
for (const deps of [plain, seeing]) for (const view of views) console.log(deps.find(2, view.target), deps.find(1));
// The absent value an object's reference keeps is the one its other places
// use: a parameter that may be undefined beside a property that may be null.
interface Spot { x: number }
interface Seat { spot: Spot | null; next?: Spot }
interface Finder { find(slot: number, target?: Spot): string }
const seats: Seat[] = [{ spot: null }, { spot: { x: 1 }, next: { x: 2 } }];
const seen: (Spot | undefined)[] = [];
const finders: Finder[] = [
    { find: (slot) => `slot ${slot}` },
    { find: (_slot, target) => { seen.push(target); return target ? `x ${target.x}` : "nowhere"; } },
];
for (const finder of finders) for (const seat of seats) console.log(seat.spot === null, finder.find(3, seat.next));
console.log(seen.length, seen[0] === undefined);
