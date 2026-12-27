// An element asserted present is read as itself, whatever its use then does to the array.
interface Cell {
    name: string;
    next: Cell | null;
    drop(): string;
}
const cells: Cell[] = [];
function cell(name: string): Cell {
    return {
        name,
        next: null,
        drop() {
            cells.length = 0;
            return this.name + cells.length;
        },
    };
}
cells.push(cell("a"), cell("b"));
cells[0]!.next = cells[1]!;
console.log(cells[0]!.name, cells[0]!.next!.name, cells[1]!.drop());

const heights = new Float32Array([0.5, 1.5, 2.5]);
const weights = [1, 2, 3];
let sum = 0;
for (let i = 0; i < heights.length; i++) sum += heights[i]! * weights[i]!;
console.log(sum, heights[2]!, weights[0]!);

const names: (string | null)[] = ["x", null];
console.log(names[0]!, names[1] === null);

function swap(list: Cell[], index: number): string {
    const old = list[index]!;
    list[index] = cell("new");
    return old.name + list[index]!.name;
}
console.log(swap([cell("old")], 0));

function missing(list: Cell[], index: number): string {
    try {
        return list[index]!.name;
    } catch (error) {
        return error instanceof TypeError ? "TypeError" : "other";
    }
}
console.log(missing([], 0), missing([cell("c")], 1), missing([cell("d")], 0));
