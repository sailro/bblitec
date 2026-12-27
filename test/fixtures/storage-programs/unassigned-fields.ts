// Fields read, or left, before they are assigned.
interface Clip { a: number }
const seen: string[] = [];
const watch = (it: { describe(): string }): void => { seen.push(it.describe()); };
class Late {
    readonly list: Clip[];
    readonly one: Clip;
    readonly count: number;
    readonly name: string;
    readonly run: () => number;
    readonly by: Map<string, Clip>;
    constructor(all: Clip[], stop: boolean) {
        watch(this);
        this.list = [];
        this.one = { a: 0 };
        this.count = 0;
        this.name = "";
        this.run = () => 0;
        this.by = new Map();
        if (stop) return;
        this.list = all; this.one = all[0]!; this.count = all.length; this.name = "n"; this.run = () => this.count; this.by.set("k", all[0]!);
    }
    describe(): string { return `${this.one === undefined} ${this.count === undefined} ${this.name === undefined}`; }
}
const late = new Late([{ a: 3 }], false);
console.log(seen.join("|"), late.list[0]!.a, late.one.a, late.count, late.name, late.run(), late.by.size, late.describe());
export {};
class Left { readonly list!: Clip[]; readonly more?: Clip; other = 1; constructor(given: Clip[] | null) { watch({ describe: () => "left" }); if (given === null) { this.other = 2; return; } this.list = given; } }
const left = new Left(null), right = new Left([{ a: 5 }]);
console.log(right.list.length, Object.keys(left).join(), JSON.stringify(left), JSON.stringify(right));
console.log(right);
