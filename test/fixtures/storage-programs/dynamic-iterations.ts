/** What a loop or a callback sees of a native container it changes, held dynamically. */
function dynamic(value: unknown): Iterable<unknown> {
    const held: unknown[] = [value];
    return held[0] as Iterable<unknown>;
}

const names = new Map([["a", 1]]);
const seen: string[] = [];
for (const entry of dynamic(names)) {
    seen.push(JSON.stringify(entry));
    if (names.size < 3) names.set(`n${names.size}`, names.size);
}
console.log(seen.join(" "));

const members = new Set([1, 2, 3]);
const visited: unknown[] = [];
for (const member of dynamic(members)) {
    visited.push(member);
    members.delete(2);
}
console.log(visited.join(","));

const list = [1, 2, 3];
const steps: unknown[] = [];
for (const each of dynamic(list)) {
    steps.push(each);
    if (list.length < 5) list.push(list.length * 10);
    list[1] = 9;
}
console.log(steps.join(","), [...dynamic(list)].length);

const boxed: unknown[] = [list];
const copied = (boxed[0] as number[]).map((value, index) => {
    if (index === 0) list[1] = 100;
    return value;
});
console.log(copied.join(","));
(boxed[0] as number[]).push(7, 8);
console.log((boxed[0] as number[]).pop(), list.join(","));

const flags: boolean[] = [];
const source: unknown = JSON.parse("[true,false]");
flags.push(...(source as boolean[]));
console.log(flags.join(","));
