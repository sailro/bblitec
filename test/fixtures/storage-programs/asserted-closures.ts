// An object standing in for a type it does not meet: its functions are called through that type.
interface Flies {
    list: { slot: number; phase: number }[];
    groups: number[];
    poseAt(index: number): readonly [number, number, number] | null;
}

interface Batch {
    meshes: number[];
    poseAt(slot: number): readonly [number, number, number] | null;
}

function heights(deps: {
    flies: Flies;
    batches: { slot: number; phase: number; batch: Batch }[];
}): (number | null)[] {
    return [
        ...deps.flies.list.map(
            (_each, index) => deps.flies.poseAt(index)?.[1] ?? null,
        ),
        ...deps.batches.flatMap((each) => {
            const pose = each.batch.poseAt(each.slot);
            return pose ? [pose[1]] : [];
        }),
    ];
}

console.log(
    heights({
        flies: {
            list: [{ slot: 1 }, { slot: 2 }],
            poseAt: (index: number) => (index === 1 ? [33, 34, 35] : null),
        } as never,
        batches: [
            { slot: 3, batch: { poseAt: () => null } },
            { slot: 2, batch: { poseAt: () => [30, 31, 32] } },
        ] as never,
    }),
);
