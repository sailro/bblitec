// A mock asserted to be the module it stands for: what it lacks is undefined wherever it goes.
interface Sfx { hover(): void; tick(step: number): void; select: () => void; volume: number }
let count = 0;
const mock = { getSfx: () => ({ hover: () => { count++; }, select: () => { count += 10; } }) };
const realGet = (): Sfx => ({ hover: () => { count += 100; }, tick: (step) => { count += step; }, select: () => { count += 1000; }, volume: 0.5 });
const getSfx = mock.getSfx as unknown as typeof realGet;
const scrub = (start: () => void, tick: (step: number) => void, use: boolean): (() => void) => () => { start(); if (use) tick(3); };
for (const [make, use] of [[getSfx, false], [realGet, true]] as const) {
    const sfx = make();
    scrub(sfx.hover, sfx.tick, use)();
    sfx.select();
    console.log(count, typeof sfx.tick, sfx.volume === undefined);
}
const player = ({ create: () => ({ arm: () => { count = 0; }, playing: () => false }) }).create as unknown as () => { arm(): void; playing(): boolean; stop(): void };
const options: { music?: { arm(): void; playing(): boolean; stop(): void } } = {};
const music = options.music ?? player();
music.arm(); console.log(count, music.playing());
