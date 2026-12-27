class Frame {
    n = 1;
}
interface Pose {
    x: number;
}
interface Item {
    name: string;
    take(frame: Frame, pose: Pose, at: number): string;
}
const plain = (name: string): Item => ({
    name,
    take(frame, pose, at) {
        return `${name} ${frame ? frame.n : "no frame"} ${pose === undefined ? "no pose" : pose.x} ${at}`;
    },
});
const late = (name: string): Item => ({
    name,
    take(frame, pose, at) {
        return `${name} ${frame?.n} ${typeof frame} ${pose?.x} ${typeof pose} ${at + 1}`;
    },
});
const items = [plain("a"), late("b"), plain("c")];
const holds: { frame?: Frame; pose?: Pose }[] = [
    { frame: new Frame(), pose: { x: 7 } },
    { pose: { x: 8 } },
    { frame: new Frame() },
    {},
];
for (const [i, hold] of holds.entries())
    for (const item of items)
        console.log(item.take(hold.frame!, hold.pose!, i));
const failing = (name: string): Item => ({
    name,
    take(frame, pose) {
        return name + frame.n + pose.x;
    },
});
for (const item of [failing("f"), late("g")]) {
    try {
        console.log(item.take(holds[3]!.frame!, holds[0]!.pose!, 0));
    } catch (error) {
        console.log(error instanceof TypeError);
    }
}

export {};
