// The text of each RangeError a number, a string, an array or a view throws.
const says = (name: string, run: () => unknown): void => {
    try {
        console.log(name, "ran", String(run()).slice(0, 40));
    } catch (error) {
        console.log(
            name,
            error instanceof RangeError,
            error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error),
        );
    }
};
const n = (value: number): number => value;
const buffer = new ArrayBuffer(9);
says("toFixed", () => (1.5).toFixed(n(101)));
says("toFixed-", () => (1.5).toFixed(n(-1)));
says("toFixed nan", () => n(NaN).toFixed(n(101)));
says("toExponential", () => (1.5).toExponential(n(101)));
says("toExponential-", () => (1.5).toExponential(n(-1)));
says("toExponential inf", () => n(Infinity).toExponential(n(101)));
says("toPrecision", () => (1.5).toPrecision(n(0)));
says("toPrecision+", () => (1.5).toPrecision(n(101)));
says("toPrecision inf", () => n(Infinity).toPrecision(n(101)));
says("radix", () => (15).toString(n(1)));
says("radix+", () => (15).toString(n(37)));
says("repeat", () => "a".repeat(n(-1)));
says("repeat inf", () => "a".repeat(n(Infinity)));
says("repeat -inf", () => "a".repeat(n(-Infinity)));
says("repeat -1.5", () => "a".repeat(n(-1.5)));
says("repeat long", () => "abc".repeat(n(2 ** 30)));
says("repeat empty", () => "".repeat(n(2 ** 30)).length);
says("repeat -0.5", () => "a".repeat(n(-0.5)).length);
says("array", () => new Array<number>(n(-1)).length);
says("array 1.5", () => new Array<number>(n(1.5)).length);
says("array big", () => new Array<number>(n(2 ** 32)).length);
says("length", () => {
    const list = [1, 2];
    list.length = n(-1);
    return list.length;
});
says("length 1.5", () => {
    const list = ["a"];
    list.length = n(1.5);
    return list.length;
});
says("code point", () => String.fromCodePoint(n(-1)));
says("code point+", () => String.fromCodePoint(65, n(0x110000)));
says("code point 1.5", () => String.fromCodePoint(n(1.5)));
says("normalize", () => "a".normalize(["NFX"][n(0)]!));
says("u8", () => new Uint8Array(n(-1)).length);
says("f32", () => new Float32Array(n(-2)).length);
says("buffer", () => new ArrayBuffer(n(-1)).byteLength);
says("u16 offset", () => new Uint16Array(buffer, n(1)).length);
says("u16 whole", () => new Uint16Array(buffer).length);
says("f32 offset", () => new Float32Array(buffer, n(2), 1).length);
says("i32 rest", () => new Int32Array(buffer, n(4)).length);
says("f64 rest", () => new Float64Array(buffer).length);
says("u8 past", () => new Uint8Array(buffer, n(10)).length);
says("u8 long", () => new Uint8Array(buffer, n(2), n(8)).length);
says("u8 -", () => new Uint8Array(buffer, n(-1)).length);
says("u8 len -", () => new Uint8Array(buffer, 0, n(-3)).length);
says("f32 long", () => new Float32Array(buffer, n(4), n(5)).length);
says("f32 past", () => new Float32Array(buffer, n(12)).length);
says("view", () => new DataView(buffer, n(10)).byteLength);
says("view -", () => new DataView(buffer, n(-1)).byteLength);
says("view long", () => new DataView(buffer, 1, n(9)).byteLength);
says("view len -", () => new DataView(buffer, 0, n(-9)).byteLength);
says("get", () => new DataView(buffer).getUint32(n(6)));
says("get -", () => new DataView(buffer).getUint8(n(-1)));
says("set", () => {
    new DataView(buffer).setFloat64(n(2), 1);
});
says("typed set", () => {
    new Uint8Array(2).set([1, 2, 3], n(0));
});
says("typed set+", () => {
    new Uint8Array(4).set(new Uint8Array(2), n(3));
});
says("typed set-", () => {
    new Float32Array(4).set([1], n(-1));
});
says("date", () => new Date(n(NaN)).toISOString());
says(
    "ok",
    () =>
        (1.25).toFixed(n(1)) +
        (12345).toPrecision(n(2)) +
        (0).toExponential(n(2)) +
        "ab".repeat(n(2)),
);
const zero = [0n][n(0)]!,
    minus = [-1n][n(0)]!;
says("bigint div", () => 1n / zero);
says("bigint mod", () => 1n % zero);
says("bigint exp", () => 2n ** minus);
