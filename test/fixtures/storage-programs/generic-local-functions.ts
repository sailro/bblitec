interface House {
    id: number;
    bs?: number;
    rooms: { w: number }[];
}
interface Animal {
    id: number;
    bs?: number;
    name: string;
}
function run(v: number): void {
    const houses: House[] = [
        { id: 4, bs: 3, rooms: [{ w: 2 }, { w: 3 }] },
        { id: 7, rooms: [] },
    ];
    const animals: Animal[] = [
        { id: 4, name: "Miu" },
        { id: 9, bs: 5, name: "Rex" },
    ];
    const drop = <T extends { bs?: number }>(record: T): T => {
        if (v > 5 || record.bs === undefined) return record;
        const { bs: _dead, ...rest } = record;
        return rest as T;
    };
    const h = houses.map(drop),
        a = animals.map(drop);
    const deep = (): House[] => houses.map(drop);
    console.log(
        h[0]!.bs,
        h[0]!.rooms.length,
        a[1]!.bs,
        a[1]!.name,
        deep()[0]!.rooms[1]!.w,
        Object.keys(a[1]!).join(),
        JSON.stringify(h),
    );
}
function stamped<T extends { id: number }>(row: T): T {
    return { ...row, id: row.id * 2 };
}
run(1);
run(9);
const rows: House[] = [{ id: 4, rooms: [{ w: 2 }] }];
const pets: Animal[] = [{ id: 5, name: "Tom" }];
console.log(
    rows.map(stamped)[0]!.rooms[0]!.w,
    pets.map(stamped).map(stamped)[0]!.id,
    pets.map(stamped)[0]!.name,
);

export {};
