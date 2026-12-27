// Functions held in one place give a number, or none, natively, whatever each reads it from.
interface Ground {
    heightAt: (x: number, z: number) => number;
    waterAt: (x: number, z: number) => number | null;
}
interface Patch {
    base: number;
    lift?: number;
}
const table = new Float32Array([0.5, 1.5, 2.5, 3.5]);
const patches: Patch[] = [{ base: 4 }, { base: 5, lift: 0.25 }];
function flat(level: number): Ground {
    return { heightAt: () => level, waterAt: () => null };
}
function sampled(): Ground {
    return {
        heightAt: (x, z) => table[(x + z) % 4]!,
        waterAt: (x) => (x > 1 ? table[x]! : null),
    };
}
function patched(under: Ground): Ground {
    return {
        heightAt: (x, z) => under.heightAt(x, z) + patches[x % 2]!.base + (patches[x % 2]!.lift ?? 0),
        waterAt: (x, z) => under.waterAt(x, z) ?? patches[z % 2]!.lift ?? null,
    };
}
const grounds = [flat(1), sampled(), patched(sampled()), patched(flat(2))];
for (const ground of grounds) {
    const heights: number[] = [];
    const waters: (number | null)[] = [];
    for (let i = 0; i < 4; i++) {
        heights.push(ground.heightAt(i, 1));
        waters.push(ground.waterAt(i, i + 1));
    }
    console.log(heights.join(), waters.map(String).join());
}
let total = 0;
for (let i = 0; i < 40; i++) total += grounds[i % 4]!.heightAt(i, i * 2);
console.log(total);

// One that gives nothing, one that gives undefined, one that gives a text.
const labels: ((key: number) => string | undefined)[] = [
    () => undefined,
    (key) => (key > 1 ? `k${key}` : undefined),
    (key) => ["zero", "one"][key],
];
console.log(labels.map((label) => [label(0), label(1), label(2)].map(String).join("/")).join(" "));
const nothing: (() => null)[] = [() => null, () => null];
console.log(nothing.map((give) => give()).join("|"), nothing[1]!() === null);
