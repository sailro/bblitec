interface Spot { x: number; z: number }
interface Tower extends Spot { kind: "tower"; r: number }
interface House extends Spot { kind: "house"; w: number; seq?: Map<string, number> }
const tower: Tower = { kind: "tower", x: 1, z: 2, r: 3 };
const house: House = { kind: "house", x: 5, z: 6, w: 7, seq: new Map([["a", 1]]) };
const any: unknown[] = [tower, house];
const out: Spot = { x: 0, z: 0 };
function take(from: Spot): void { out.x = from.x; out.z = from.z; }
for (const each of any) take(each as Spot);
take(tower); console.log(out.x, out.z); take(house); console.log(out.x + 1, out.z);
console.log(any.length, house.seq?.get("a"), tower.r + house.w);
