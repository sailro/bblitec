// A logical assignment asks whether an element past an array's end is absent; arrays behind absences of their own are the same where their elements are.
const a: number[] = [1];
a[0] &&= 5;
a[3] &&= 9;
console.log(a.join(), a.length);
const t = new Float32Array(2);
t[0] ||= 3; t[1] ??= 4; t[5] ??= 7; t[6] ||= 8; t[7] &&= 9;
console.log(Array.from(t).join());
const either: Float32Array | number[] = Math.random() > 2 ? [1] : new Float32Array([2]);
const some = [either, [4]] as (Float32Array | number[])[];
for (const s of some) { s[0] &&= s[0]! + 1; s[1] ||= 6; s[4] &&= 1; console.log(Array.from(s).join()); }
const words: string[] = ["a"];
words[1] ??= "b"; words[2] &&= "c"; console.log(words.join());
const objects: { n: number }[] = []; objects[0] ??= { n: 1 }; objects[0].n &&= 2; objects[3] &&= { n: 3 }; console.log(JSON.stringify(objects));
const xs: (number[] | undefined)[] = [undefined, a], n: number[] | null = Math.random() > 2 ? null : a;
console.log(xs[0] === n, xs[1] === n, xs[0] === xs[1], xs[1] === a, n === a);
const holes: (number | null)[] = [null, 2];
holes[0] ??= 5; holes[1] ??= 7; holes[2] ??= 9; holes[3] ||= 4; holes[6] &&= 1; console.log(holes.join(), holes.length);
const mixed: (number | string)[] = [0, "", "a"];
mixed[0] ||= 1; mixed[1] ||= "b"; mixed[2] &&= "c"; mixed[3] ??= "d"; mixed[9] &&= 1; console.log(mixed.join());
const lists: (number[] | null)[] = [null, [1]];
lists[0] ??= [2]; lists[1] ??= [3]; lists[2] ||= [4]; lists[5] &&= null; console.log(JSON.stringify(lists));
const read = JSON.parse('[null,0,"",3]') as (number | string | null)[];
read[0] ??= 1; read[1] ||= 2; read[2] ||= "x"; read[3] &&= 4; read[4] ??= 5; console.log(JSON.stringify(read));
const anything: unknown[] = [null, 0, "a"];
anything[0] ??= 1; anything[1] ||= 2; anything[2] &&= "b"; anything[3] ??= 3; anything[8] &&= 1; console.log(JSON.stringify(anything));
