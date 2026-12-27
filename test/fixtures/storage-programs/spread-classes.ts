// A setting read from a file, spread beside objects the file cannot name.
interface Vat {
    bones: number;
    run: () => number;
}
interface Look {
    rough?: number;
    sway?: { amp: number };
}
interface Options extends Look {
    name: string;
    vat?: Vat;
    tint?: number[];
}
const looks = JSON.parse(
    '{"a":{"rough":0.5,"sway":{"amp":2}},"b":{"rough":1}}',
) as Record<string, Look>;
const make = (options: Options): string =>
    [
        options.name,
        options.rough ?? -1,
        options.sway?.amp ?? -1,
        options.vat ? options.vat.run() : "still",
        options.vat?.bones ?? 0,
        options.tint?.length ?? 0,
        Object.keys(options).join(),
    ].join(" ");
console.log(make({ name: "a", ...looks.a }));
console.log(make({ name: "b", ...looks.b, vat: { bones: 4, run: () => 7 } }));
console.log(make({ name: "c", vat: { bones: 8, run: () => 9 }, tint: [1, 2] }));
console.log(make({ name: "d", ...(looks.zz ?? {}) }));

export {};
