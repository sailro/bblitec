/** The class of the error each built-in function throws. */
const attempt = (name: string, run: () => unknown): void => {
    try { run(); console.log(name, "none"); } catch (error) { console.log(name, error instanceof RangeError, error instanceof TypeError, (error as Error).name); }
};
const low = -Math.random() - 1;
const none = NaN * low;
attempt("toFixed", () => (1.5).toFixed(101 - low));
attempt("toExponential", () => (1.5).toExponential(101 - low));
attempt("toPrecision", () => (1.5).toPrecision(low));
attempt("toString", () => (1.5).toString(low));
attempt("repeat", () => "a".repeat(low));
attempt("repeat long", () => "a".repeat(-low * 2 ** 40));
attempt("Float32Array", () => new Float32Array(low));
attempt("Uint8Array", () => new Uint8Array(low));
attempt("ArrayBuffer", () => new ArrayBuffer(low));
attempt("view length", () => new Float32Array(new ArrayBuffer(5)));
attempt("view offset", () => new Float32Array(new ArrayBuffer(8), 1));
attempt("view range", () => new Uint8Array(new ArrayBuffer(8), 4, 9));
attempt("subclass length", () => new Float64Array(2 ** 60));
attempt("Array", () => new Array<number>(low));
attempt("Array NaN", () => new Array<number>(none));
attempt("Array fraction", () => new Array<string>(1.5 - none * 0 || 1.5));
attempt("Array filled", () => new Array<number>(low).fill(0));
attempt("toISOString", () => new Date(none).toISOString());
attempt("DataView offset", () => { new DataView(new ArrayBuffer(4), 9); });
attempt("DataView get", () => new DataView(new ArrayBuffer(4)).getFloat64(0));
attempt("DataView set", () => new DataView(new ArrayBuffer(4)).setUint32(2, 1));
attempt("replaceAll", () => "aa".replaceAll(/a/, "b"));
attempt("matchAll", () => [..."aa".matchAll(/a/)]);
attempt("codePoint", () => String.fromCodePoint(low));
console.log(Array.from({ length: low }).length, new Array<number>(3).length);
const itself: Promise<unknown> = Promise.resolve().then(() => itself);
itself.catch((error) => console.log("promise", error instanceof TypeError, error.name));
export {};
