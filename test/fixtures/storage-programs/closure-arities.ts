// Closures of one place that take different numbers of arguments.
interface Host { place(index: number, x: number, z: number, y?: number, yaw?: number): void; print(model?: string, isle?: boolean): number }
const made = (scale: number): Host => ({
  place(index, x, z, y, yaw) { console.log(scale, index, x, z, y ?? "none", yaw ?? "none"); },
  print(model, isle = false) { return (model?.length ?? 0) * scale + (isle ? 1 : 0); },
});
const host = made(2);
const project = (each: { x: number; yaw: number }[], place: (index: number, x: number, z: number, y: number, yaw: number) => void): void => {
  each.forEach((pose, index) => place(index, pose.x, 1, 2, pose.yaw));
};
project([{ x: 1, yaw: 3 }, { x: 5, yaw: 4 }], (index, x, z, y, yaw) => host.place(index, x, z, y, yaw));
project([{ x: 6, yaw: 3 }], host.place);
const prints: { print: (model?: string, isle?: boolean) => number }[] = [host, { print: (model, isle) => host.print(model, isle) }, { print: (model) => model ? 9 : 8 }];
for (const { print } of prints) console.log(print(), print("abc"), print("abc", true), print(undefined, false));
type Test = (x: number, z: number, owner?: string) => boolean;
const tests: Test[] = [(x, z) => x > z, (x, z, owner) => x > z || owner === "me"];
for (const test of tests) console.log(test(1, 2), test(1, 2, "me"));
interface Remover { removeAt(index: number, options?: { hard: boolean }): void }
const removers: Remover[] = [{ removeAt(id) { console.log("a", id); } }, { removeAt(index, options) { console.log("b", index, options?.hard); } }];
for (const each of removers) { each.removeAt(1); each.removeAt(2, { hard: true }); }
export {};
