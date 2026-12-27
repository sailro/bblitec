// Data read as a tuple keeps every element it has: those the tuple's type
// names, read one after the other, and those after them.
type Vec3 = [number, number, number];
const weigh = (v: Vec3): number => v[0] * 100 + v[1] * 10 + v[2];
function read(given: Vec3 | null): void {
    const vector = given ? given : ([0, 0, -1] as Vec3);
    console.log(vector[0], vector[1], vector[2], weigh(vector));
}
const exact = structuredClone(JSON.parse("[4,5,6]") as unknown);
const longer = structuredClone(JSON.parse("[4,5,6,7,8]") as unknown);
read(exact as Vec3 | null);
read(longer as Vec3 | null);
read(null);
console.log(JSON.stringify(exact), JSON.stringify(longer));
