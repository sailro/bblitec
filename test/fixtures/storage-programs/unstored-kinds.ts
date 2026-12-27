// A place declared a number or a list of numbers, where the program stores lists alone.
interface Uniform {
    name: string;
    value: number | readonly number[];
    initial?: number | readonly number[];
}
const uniforms: Uniform[] = [
    { name: "tint", value: [1, 2, 3], initial: [4] },
    { name: "scale", value: [5] },
];
const lanes = (value: number | readonly number[] | undefined): number =>
    value === undefined ? 0 : typeof value === "number" ? 1 : value.length;
for (const uniform of uniforms) {
    console.log(
        typeof uniform.value === "number"
            ? uniform.value + 1
            : uniform.value.length,
    );
    console.log(
        typeof uniform.initial === "object"
            ? uniform.initial[0]
            : uniform.initial,
    );
    console.log(lanes(uniform.value), lanes(uniform.initial));
    const { value } = uniform;
    console.log(Array.isArray(value) ? value.join() : value);
}
