// A tuple's element and a choice between one and a number are read without a value between.
type Point = [number, number, number];
interface Writer {
    points: number[][];
    local: Point;
    native: boolean;
}
function grow(count: number): Point {
    const made: number[] = [];
    for (let i = 0; i < count; i++) made.push(i + 0.5);
    return made as Point;
}
function write(writer: Writer, at: Point, x: number): number {
    const chosen = writer.native ? writer.local[1] : at[0];
    const y = writer.native ? writer.local[2] : x;
    writer.points.push([y, chosen, Math.fround(writer.native ? at[2] : x)]);
    return y + chosen;
}
const writer: Writer = { points: [], local: grow(3), native: false };
console.log(write(writer, [1, 2, 3], 9), write(writer, grow(3), 0.1));
writer.native = true;
console.log(write(writer, [1, 2, 3], 9), write(writer, grow(3), 0.1));
console.log(JSON.stringify(writer.points));

// Past the end of what it is, an element is undefined.
const short = grow(2);
const last = short[2];
console.log(last, last + 1, `${short[2]}`, short[2] === undefined, String(short[1]));
console.log(Math.max(short[0], short[2]), typeof short[2], short[2] ?? "none");
const names = ["a", "b"] as [string, string];
names.pop();
console.log(names[1], names[1] + "!", (names.length > 1 ? names[0] : names[1]) === undefined);
