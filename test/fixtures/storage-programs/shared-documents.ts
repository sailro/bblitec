// Rows of a document copied into lists the program adds rows to: one object in all of them.
interface Tower { tower: number; a: number; s?: number }
interface Save { t: Tower; list: Tower[] }
const d = JSON.parse('{"t":{"tower":1,"a":2},"list":[{"tower":3,"a":4}]}') as Save;
const t: Tower = d.t;
let cur: Tower = { tower: 9, a: 9 };
console.log(cur.a);
cur = t;
cur.a = 5;
console.log(t.a, d.t.a, cur === t);
const copy = [...d.list];
copy.push({ tower: 7, a: 7 });
copy[0]!.a = 40;
console.log(d.list[0]!.a, copy[0] === d.list[0], JSON.stringify(copy), JSON.stringify(d));
const more = d.list.filter((each) => each.a > 1).concat([{ tower: 1, a: 1 }]);
more[0]!.a++;
console.log(d.list[0]!.a, more.length);
const pushed: Tower[] = [{ tower: 5, a: 5 }];
pushed.push(...d.list);
pushed[1]!.a++;
console.log(d.list[0]!.a, JSON.stringify(pushed));
export {};
