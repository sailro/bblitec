class Frame {
    n = 0;
    bind(
        at: number,
        spec: { first: number; count: number; flush(a: number): void },
    ): Binding {
        this.n++;
        return {
            first: at + spec.first,
            setLocalY(y) {
                spec.flush(y);
            },
            dispose() {},
        };
    }
}
interface Binding {
    first: number;
    setLocalY(y: number): void;
    dispose(): void;
}
interface Solid {
    name: string;
    bindHostRange(
        frame: Frame,
        localY: number,
        from: number,
        count: number,
        skirt?: () => number,
    ): Binding;
}
interface Brick {
    name: string;
    bindHostRange(
        frame: Frame,
        localY: number,
        variant: number,
        from: number,
        count: number,
        datum?: string,
    ): Binding;
}
const solid = (name: string): Solid => ({
    name,
    bindHostRange(frame, localY, from, count, skirt) {
        return frame.bind(localY, {
            first: from,
            count,
            flush(a) {
                console.log(name, a, skirt?.() ?? "none");
            },
        });
    },
});
const brick = (name: string): Brick => ({
    name,
    bindHostRange(frame, localY, variant, from, count, datum) {
        const made = frame.bind(localY, {
            first: from + variant,
            count,
            flush(a) {
                console.log(name, a, datum ?? "none");
            },
        });
        return {
            first: made.first,
            setLocalY(y) {
                made.setLocalY(y + 1);
            },
            dispose() {
                made.dispose();
            },
        };
    },
});
const opts: { frame?: Frame } = { frame: new Frame() };
const all: { name: string }[] = [solid("s"), brick("b"), brick("c")];
type Op =
    | { solid: Solid; from: number; native?: Binding }
    | { brick: Brick; from: number; variant: number; native?: Binding };
const ops: Op[] = [
    { solid: solid("body"), from: 1 },
    { brick: brick("crown"), from: 2, variant: 3 },
];
for (const op of ops) {
    if ("solid" in op)
        op.native = op.solid.bindHostRange(
            opts.frame!,
            0,
            op.from,
            4,
            op.from > 0 ? () => 9 : undefined,
        );
    else
        op.native = op.brick.bindHostRange(
            opts.frame!,
            1,
            op.variant,
            op.from,
            4,
            op.from > 5 ? undefined : "foot",
        );
}
for (const op of ops) {
    op.native?.setLocalY(5);
    console.log(op.native?.first);
}
console.log(all.map((each) => each.name).join(), opts.frame!.n);
export {};
