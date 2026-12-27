// A typed array written by element through a parameter, whoever holds it.
class Palette {
    host: Float32Array = new Float32Array(8);
    swap(next: Float32Array): void {
        fill(this.host, 1, this);
        this.host = next;
    }
}
function fill(out: Float32Array, at: number, owner: Palette | null): void {
    for (let i = at; i < out.length; i++) {
        out[i] = i * 2;
        if (owner && i === 3) owner.host = new Float32Array(2);
        out[i]! += 0.5;
        out[i]!++;
    }
}
function reassigned(out: Float32Array): number {
    out[0] = 9;
    out = new Float32Array(3);
    out[1] = 4;
    return out[1]! + out.length;
}
function escapes(out: Uint8Array): Uint8Array {
    out[0] = 300;
    return out;
}
const p = new Palette();
const first = p.host;
p.swap(new Float32Array([7, 7]));
console.log([...first].join(","), [...p.host].join(","));
console.log(reassigned(first), first[0]);
const bytes = new Uint8Array(4);
const same = escapes(bytes);
same[1] = 5;
console.log([...bytes].join(","), same === bytes);
const big = new Float32Array(12);
const view = big.subarray(4, 10);
fill(view, 0, null);
console.log([...big].join(","));
const list: Float32Array[] = [new Float32Array(4), new Float32Array(4)];
function clearing(out: Float32Array): void {
    out[0] = 1;
    list.length = 0;
    out[1] = 2;
    console.log(out.length, out[0], out[1]);
}
clearing(list[0]!);
let shared = new Float32Array(3);
function rebinding(out: Float32Array): void {
    out[0] = 3;
    shared = new Float32Array(1);
    out[2] = 6;
    console.log([...out].join(","), shared.length);
}
rebinding(shared);
