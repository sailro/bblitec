/** Sorts whose comparator contradicts itself: some order of the same elements. */
{
let calls = 0;
const held: unknown[] = [new Float32Array(64)];
const values = held[0] as Float32Array;
for (let i = 0; i < values.length; i++) values[i] = i;
values.sort(() => (calls++ % 60 === 0 ? 1 : -1));
let sum = 0;
for (const value of values) sum += value;
console.log(values.length, sum);
values.sort((a, b) => a - b);
console.log(values[0], values[63]);
values.sort(() => NaN);
console.log(values[0], values[63]);
}
{
let calls = 0;
const values = Array.from({ length: 64 }, (_, i) => i);
values.sort(() => (calls++ % 60 === 0 ? 1 : -1));
console.log(values.length, values.reduce((sum, value) => sum + value, 0));
}
