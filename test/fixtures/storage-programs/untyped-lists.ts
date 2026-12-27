/** Lists a program reads through values of no type, whose methods the run time finds. */
const SAVE = { houses: [{ id: 1, cx: 2 }], towers: [{ id: 1, x: 3, crown: "a" }], numbers: [3, 1, 2] };
function created() {
    const raw = JSON.parse(JSON.stringify(SAVE));
    raw.houses.push({ id: 2, cx: 6, crown: "railing" });
    raw.houseDoors = [{ house: 1, side: 3 }];
    raw.towers.push({ id: 3, x: 14, crownRailing: true }, null);
    raw.numbers.unshift(9, 8);
    return raw;
}
const raw = created();
console.log(raw.houses.length, JSON.stringify(raw));
console.log(raw.houses.map((house: { id: number }) => house.id).join("-"), raw.numbers.join());
console.log(raw.houseDoors.filter((door: { side: number }) => door.side > 1).length, raw.houseDoors.find((door: { house: number }) => door.house === 1).side);
console.log(raw.numbers.slice().sort().join(), raw.numbers.slice(1, 3).join(), raw.numbers.slice(-2).join(), raw.numbers.at(-1), raw.numbers.indexOf(1), raw.numbers.includes(7), raw.numbers.lastIndexOf(9));
console.log(raw.numbers.splice(1, 2, "a", "b", "c").join(), raw.numbers.join(), raw.numbers.pop(), raw.numbers.shift(), raw.numbers.length);
console.log(raw.numbers.reduce((text: string, each: unknown) => text + String(each), ">"), raw.numbers.some((each: unknown) => each === "b"), raw.numbers.every((each: unknown) => each === "b"), raw.numbers.concat([1], 2).reverse().join());
raw.towers.forEach((tower: { id: number } | null, index: number) => console.log(index, tower?.id));
console.log([...raw.numbers.entries()].length, raw.numbers.push === raw.houses.push, typeof raw.houses.map, raw.houses.missing);
console.log(raw.numbers.splice(1).length, raw.numbers.splice().length, raw.numbers.fill(0).join(), [[1, [2]]].flat().length);
