// `===` between a remembered value and one that may be absent another way: the same one, not only the same absence.
let rebuilt = 0;
let packed: Float32Array | null | undefined = null;

/** Rebuilds only for another array, as a memo of one generation does. */
function reach(next: Float32Array | undefined): number {
    if (packed !== next) {
        packed = next;
        rebuilt++;
    }
    return rebuilt;
}

const first = new Float32Array([1, 2]);
const second = new Float32Array([1, 2]);
console.log(
    [first, first, second, second, undefined, undefined, first].map(reach),
);

interface Body {
    carrier?: ((step: number) => number) | null;
}

function seat(offset: number): { carrier: (step: number) => number } {
    let steps = offset;
    return { carrier: (step) => (steps += step) };
}

/** Takes a body off its own seat only. */
function leave(body: Body, from: { carrier: (step: number) => number }): boolean {
    if (body.carrier !== from.carrier) return false;
    body.carrier = null;
    return true;
}

const boat = seat(1);
const cart = seat(1);
const rider: Body = {};
const answers = [leave(rider, boat)];
rider.carrier = boat.carrier;
answers.push(leave(rider, cart), leave(rider, boat), leave(rider, boat));
console.log(answers, rider.carrier === null);

const names: (string | null | undefined)[] = ["a", null, undefined];
function named(name: string | undefined): string {
    return names.map((each) => each === name).join();
}
console.log(named("a"), named("b"), named(undefined));
