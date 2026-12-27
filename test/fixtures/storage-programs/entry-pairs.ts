interface Hit {
    host: string;
    index: number;
}
const bySelection = new Map<number, Hit>();
bySelection.set(4, { host: "a", index: 1 });
bySelection.set(7, { host: "b", index: 2 });
const find = (hit: Hit): number | undefined =>
    [...bySelection].find(
        ([, owner]) => owner.host === hit.host && owner.index === hit.index,
    )?.[0];
console.log(find({ host: "b", index: 2 }), find({ host: "c", index: 2 }));
console.log([...bySelection].find((each) => each[0] === 4)?.[1].host);

export {};
