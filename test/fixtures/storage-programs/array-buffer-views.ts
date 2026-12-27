const digest = (
    terms: readonly (number | string | ArrayBufferView)[],
): string => {
    const out: string[] = [];
    for (const term of terms) {
        let hash = 2166136261;
        if (ArrayBuffer.isView(term) && !(term instanceof DataView)) {
            const view = term as ArrayBufferView & { length: number };
            const whole = new Uint32Array(
                view.buffer,
                view.byteOffset,
                (view.byteLength / 4) | 0,
            );
            for (let i = 0; i < whole.length; i++)
                hash = Math.imul(hash ^ whole[i]!, 16777619);
            const tail = new Uint8Array(
                view.buffer,
                view.byteOffset + whole.length * 4,
                view.byteLength % 4,
            );
            for (let i = 0; i < tail.length; i++)
                hash = Math.imul(hash ^ tail[i]!, 16777619);
            out.push(`${view.length}#${(hash >>> 0).toString(36)}`);
        } else out.push(String(term));
    }
    return out.join("|");
};
console.log(
    digest([
        1,
        "a",
        new Float32Array([1, 2, 3]),
        new Uint8Array([1, 2, 3, 4, 5]),
        new Uint16Array(3),
    ]),
);
const floats = new Float32Array([1.5, 2.5, 3.5, 4.5]);
const bytes = new Uint8Array(floats.buffer, floats.byteOffset + 4, 8);
const again = new Float32Array(bytes.buffer, bytes.byteOffset, 2);
again[0] = 9;
console.log(floats.join(), bytes.length, again.length, bytes.byteOffset);
const tight = (bin: ArrayBuffer, from: number, to: number): Float32Array =>
    new Float32Array(bin.slice(from, to));
const copy = tight(floats.buffer, 4, 12);
copy[1] = 0;
console.log(copy.join(), floats.join());
const source = (from: ArrayBuffer | ArrayBufferView): Uint8Array =>
    from instanceof ArrayBuffer
        ? new Uint8Array(from)
        : new Uint8Array(from.buffer, from.byteOffset, from.byteLength);
console.log(
    source(floats).length,
    source(floats.buffer).length,
    source(again).join(),
);
const aligned = (section: Uint8Array): Float32Array =>
    section.byteOffset % 4 === 0
        ? new Float32Array(section.buffer, section.byteOffset, 1)
        : new Float32Array(Uint8Array.from(section).buffer, 0, 1);
console.log(
    aligned(new Uint8Array(floats.buffer, 4, 4))[0],
    aligned(new Uint8Array(new Uint8Array([0, 0, 0, 128, 63]).buffer, 1, 4))[0],
);

export {};
