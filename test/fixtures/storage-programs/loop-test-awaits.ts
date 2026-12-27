let served = 0;
const log: string[] = [];
const next = async (): Promise<number> => ++served;
const twice = (x: number): number => x * 2;
const run = async (): Promise<string> => {
    let count = 0;
    let by: (x: number) => number = twice;
    while (by(await next()) < 8) {
        count++;
        if (count === 2) {
            by = (x) => x + 1;
            continue;
        }
    }
    for (let i = 0; i < 3 && by(await next()) < 40; i++) {
        if (i === 1) continue;
        log.push(`${i}:${served}`);
    }
    const fs: (() => number)[] = [];
    for (let i = 0; by(await next()) < 18; i++) fs.push(() => i);
    let n = 0;
    do {
        n++;
        if (n > 9) break;
    } while (by(await next()) < 22);
    outer: while ((await next()) < 100) {
        for (;;) {
            if (served > 26) break outer;
            continue outer;
        }
    }
    return [count, fs.map((f) => f()).join(""), n, served, log.join()].join(
        "|",
    );
};
void run().then((s) => console.log(s));
export {};

export {};
