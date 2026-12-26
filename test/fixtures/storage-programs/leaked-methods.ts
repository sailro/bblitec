interface Runner {
    run(): number;
}
function runViaAssign(sink: Record<string, unknown>, flag: boolean): number {
    const obj: Runner = {
        run() {
            return 1;
        },
    };
    if (flag) sink.item = obj;
    return obj.run();
}
function runViaPush(sink: unknown[], flag: boolean): number {
    const obj: Runner = {
        run() {
            return 2;
        },
    };
    if (flag) sink.push(obj);
    return obj.run();
}
function runViaCallback(register: (cb: () => unknown) => void): number {
    let direct: Runner | undefined;
    register(() => {
        const obj: Runner = {
            run() {
                return 3;
            },
        };
        direct = obj;
        return obj;
    });
    return direct ? direct.run() : 0;
}
const box: Record<string, unknown> = JSON.parse("{}");
const list: unknown[] = JSON.parse("[]");
console.log(runViaAssign(box, true), runViaPush(list, true));
console.log((box.item as Runner).run(), (list[0] as Runner).run());
console.log(
    runViaCallback((cb) => {
        console.log((cb() as Runner).run());
    }),
);
export {};

export {};
