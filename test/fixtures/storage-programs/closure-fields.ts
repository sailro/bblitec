// Functions kept in the fields of an object: called where they are, or read as they were before a write.
interface Grid {
    readonly query: (x: number, visit: (index: number) => boolean) => boolean;
    readonly blocked?: (x: number) => boolean;
}
function makeGrid(cells: number[], blockedAt: number | undefined): Grid {
    const seen: number[] = [];
    return {
        query: (x, visit) => {
            seen.push(x);
            for (let index = 0; index < cells.length; index++)
                if (cells[index] === x && visit(index)) return true;
            return seen.length > 100;
        },
        ...(blockedAt === undefined
            ? {}
            : { blocked: (x: number) => x === blockedAt }),
    };
}
const grids = [makeGrid([1, 2, 3, 2], 5), makeGrid([4, 4], undefined)];
for (const grid of grids) {
    const hits: number[] = [];
    for (let x = 0; x < 6; x++)
        if (
            grid.query(x, (index) => {
                hits.push(index);
                return index > 1;
            })
        )
            hits.push(-x);
    console.log(hits.join(","), grid.blocked?.(5) ?? "open");
    const { blocked } = grid;
    if (blocked) console.log([4, 5].map((x) => blocked(x)).join(","));
}

// A field its own function replaces while it runs: the call goes on with what it read.
interface Machine {
    step: (by: number) => string;
    total: number;
}
function makeMachine(label: string): Machine {
    const machine: Machine = {
        total: 0,
        step: (by) => {
            machine.step = (again) => {
                machine.total += again * 10;
                return `${label} later ${machine.total}`;
            };
            machine.total += by;
            return `${label} first ${machine.total}`;
        },
    };
    return machine;
}
const machine = makeMachine("m");
console.log(machine.step(1), machine.step(2), machine.step(3));

// The last holder of the object lets it go inside the call.
let held: Grid | undefined = makeGrid([7], 7);
console.log(
    held.query(7, (index) => {
        held = undefined;
        return index === 0;
    }),
    held === undefined,
);
