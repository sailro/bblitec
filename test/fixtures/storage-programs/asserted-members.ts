// A stand-in whose members are asserted `never`, read where the program's own objects are.
interface Ground {
    height(x: number): number;
    field: { at(x: number): number };
    shore: number;
    band?: (x: number) => boolean;
}

function surface(ground: Ground): { steep(x: number): boolean } {
    const { height, field, shore, band } = ground;
    return { steep: (x) => height(x) + field.at(x) > shore || !!band?.(x) };
}

const own = surface({
    height: (x) => x,
    field: { at: (x) => x * 2 },
    shore: 5,
    band: (x) => x > 100,
});
const standIn = surface({
    height: () => 0,
    field: { at: () => 9 } as never,
    shore: 5,
} as never);
console.log(own.steep(1), own.steep(101), standIn.steep(1));
