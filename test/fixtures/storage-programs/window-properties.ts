// Properties of the window's own: a probe nothing installs, beside those the program does.
type Probes = { ccPerf?: { track?: <T>(label: string, work: () => T) => T }; ccState?: { tint: number[]; name: string }; ccTools?: { track(label: string): string } };
const probes = globalThis as unknown as Probes;
const track = probes.ccPerf?.track;
const run = track ? <T>(label: string, work: () => T): T => track(label, work) : <T>(_label: string, work: () => T): T => work();
const save = (): { tint: number[]; name: string } => ({ tint: [1, 2, 3], name: "glade" });
const taken = run("save", save);
taken.tint[0]! += 4;
probes.ccState = taken;
probes.ccTools = { track: (label) => `tool ${label}` };
console.log(taken.tint.join(), probes.ccState.name, probes.ccState === taken, probes.ccTools.track("x"), probes.ccPerf === undefined);
export {};
