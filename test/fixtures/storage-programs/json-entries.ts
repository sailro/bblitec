const doc = JSON.parse('{"a":[1,2],"b":3,"c":{"d":4}}');
const p: string[] = [];
for (const [k, v] of Object.entries(doc))
    p.push(k + "=" + (typeof v === "object" ? JSON.stringify(v) : v));
for (const v of Object.values(doc)) p.push(typeof v);
const typed = JSON.parse('{"x":{"n":1},"y":{"n":2}}') as Record<
    string,
    { n: number }
>;
let sum = 0;
for (const [k, v] of Object.entries(typed)) {
    v.n += k.length;
    sum += v.n;
}
for (const v of Object.values(typed)) sum += v.n * 10;
console.log(p.join(), sum, JSON.stringify(typed), Object.entries(doc).length);
export {};

export {};
