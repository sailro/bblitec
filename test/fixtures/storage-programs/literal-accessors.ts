interface Batch {
    readonly mesh: { id: number };
    readonly count: number;
    add(n: number): void;
}
const lazy = (): Batch => {
    const model = { meshes: [{ id: 1 }], count: 0 };
    return {
        get mesh() {
            return model.meshes[0]!;
        },
        get count() {
            return model.count;
        },
        add(n) {
            model.count += n;
            model.meshes = [{ id: n }];
        },
    };
};
class Fixed implements Batch {
    mesh = { id: 7 };
    count = 0;
    add(n: number): void {
        this.count += n * 10;
    }
}
const plain = (): Batch => {
    const self = {
        mesh: { id: 5 },
        count: 0,
        add(n: number) {
            self.count -= n;
        },
    };
    return self;
};
const all: Batch[] = [lazy(), new Fixed(), plain()];
for (const b of all) {
    b.add(2);
    console.log(b.mesh.id, b.count);
}
const pick = (i: number): Batch => all[i]!;
console.log(pick(0).mesh.id + pick(1).mesh.id + pick(2).mesh.id, pick(0).count);
const two: Batch[] = [lazy(), plain()];
two[0]!.add(4);
console.log(
    two.map((b) => b.count + b.mesh.id).join(),
    two[0]!.mesh === two[0]!.mesh,
);
const maybe = (i: number): Batch | undefined => all[i];
console.log(maybe(0)?.count, maybe(9)?.count, maybe(2)?.mesh.id);
const { count, mesh } = pick(0);
console.log(
    count,
    mesh.id,
    JSON.stringify({ ...lazy(), add: 1 }),
    JSON.stringify(two[1]),
);
const key: keyof Batch = all.length > 2 ? "count" : "mesh";
console.log(String(pick(0)[key]));

export {};
