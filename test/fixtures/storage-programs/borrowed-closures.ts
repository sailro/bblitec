// Functions made for one call that only calls them, and those a callee keeps, hands on or makes others from.
interface Grid {
    readonly query: (x: number, visit: (index: number) => boolean) => boolean;
    readonly each: (visit: (index: number) => boolean) => number;
}

const kept: ((index: number) => boolean)[] = [];
function makeGrid(cells: number[]): Grid {
    const query = (
        x: number,
        visit: (index: number) => boolean,
    ): boolean => {
        for (let index = 0; index < cells.length; index++)
            if (cells[index] === x && visit(index)) return true;
        return false;
    };
    return {
        query,
        each: (visit) => {
            kept.push(visit);
            return cells.filter((_, index) => visit(index)).length;
        },
    };
}

function twice(
    grid: Grid,
    x: number,
    visit: (index: number) => boolean,
): boolean {
    return grid.query(x, visit) || grid.query(x + 1, visit);
}

function walk(depth: number, visit: (depth: number) => boolean): number {
    if (depth === 0 || !visit(depth)) return depth;
    return walk(depth - 1, visit);
}

const grid = makeGrid([1, 2, 1, 3]);
const other = makeGrid([1]);
const seen: string[] = [];
let total = 0;
for (const x of [1, 2, 4]) {
    const label = `x${x}`;
    let hits = 0;
    const found = grid.query(x, (index) => {
        hits += 1;
        total += index;
        seen.push(label + index);
        return index > 1;
    });
    // A call within the one it is made for.
    const inner = other.query(1, () =>
        grid.query(x, (index) => index + hits > 2),
    );
    console.log(label, found, inner, hits, total);
}
console.log(seen.join(), twice(grid, 2, (index) => index === 3));
const step = (by: number): number => {
    total += by;
    return total;
};
// The arguments run in order, the function made before the last of them.
const order = (visit: (at: number) => boolean, last: number): string =>
    `${visit(last)}/${last}`;
console.log(order((at) => at === total, step(3)));
console.log(walk(5, (depth) => depth > 2 && total > 0));
console.log(grid.each((index) => index < total % 3));
total += 1;
console.log(kept.map((visit) => visit(1)).join());
