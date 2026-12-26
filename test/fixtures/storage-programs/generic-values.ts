interface House {
    id: number;
    rooms: number;
}
interface Animal {
    id: number;
    name: string;
}
function renumbered<T extends { id: number }>(row: T | undefined): T[] {
    return row ? [{ ...row, id: row.id + 1 }] : [];
}
function opened<T extends { id: number }>(box: { readonly held: T }): T {
    return { ...box.held, id: box.held.id * 2 };
}
const houses: (House | undefined)[] = [{ id: 1, rooms: 3 }, undefined];
const animals: (Animal | undefined)[] = [undefined, { id: 5, name: "Tom" }];
for (const [house] of houses.map(renumbered))
    console.log(house?.id, house?.rooms);
for (const [animal] of animals.map(renumbered))
    console.log(animal?.id, animal?.name);
const boxedHouses: { readonly held: House }[] = [{ held: { id: 7, rooms: 2 } }];
const boxedAnimals: { readonly held: Animal }[] = [
    { held: { id: 8, name: "Rex" } },
];
console.log(boxedHouses.map(opened)[0]!.rooms, boxedAnimals.map(opened)[0]!.name);

export {};
