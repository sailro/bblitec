interface Animal {
    id: number;
    name: string;
}
function stamped<T extends { id: number }>(row: T): T {
    return { ...row, id: row.id * 2 };
}
const pets: Animal[] = [{ id: 5, name: "Tom" }];
const one = pets.map(stamped);
const two = one.map(stamped);
console.log(two[0]!.id);

export {};
