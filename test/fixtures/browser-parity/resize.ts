import { log } from "./log.js";

const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 3; turn++) {
        await new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
        });
        await new Promise<void>((resolve) => setTimeout(resolve, 40));
    }
};

/** A ResizeObserver watches the content box. */
export async function resizes(): Promise<void> {
    for (const sizing of ["border-box", "content-box"]) {
        const box = document.createElement("div");
        box.style.cssText = `box-sizing:${sizing};width:100px;height:60px;padding:4px;border:1px solid black`;
        document.body.append(box);
        const counts: number[] = [];
        let calls = 0;
        const observer = new ResizeObserver(() => {
            calls++;
        });
        observer.observe(box);
        const step = async (): Promise<void> => {
            await settle();
            counts.push(calls);
            calls = 0;
        };
        await step();
        box.style.padding = "10px";
        await step();
        box.style.borderWidth = "3px";
        await step();
        box.style.width = "140px";
        await step();
        box.style.color = "red";
        await step();
        observer.disconnect();
        box.remove();
        log(`resize ${sizing}`, counts.join());
    }
    const hidden = document.createElement("div");
    hidden.style.display = "none";
    document.body.append(hidden);
    let calls = 0;
    const observer = new ResizeObserver(() => {
        calls++;
    });
    observer.observe(hidden);
    await settle();
    log("resize hidden", String(calls));
    hidden.style.cssText = "width:10px;height:10px";
    await settle();
    log("resize shown", String(calls));
    observer.disconnect();
    hidden.remove();
}
