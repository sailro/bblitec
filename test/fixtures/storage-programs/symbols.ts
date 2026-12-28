/** Symbols: values of their own, equal to themselves alone, keying properties no string names. */
const tag = Symbol("tag");
const other = Symbol("tag");
const bare = Symbol();
console.log(typeof tag, (tag as symbol) === other, tag === tag, tag ? "truthy" : "falsy");
console.log(tag.toString(), String(other), bare.description, tag.description, `${String(bare)}`);
const holder: Untyped = { plain: 1, [tag]: 2 };
console.log(holder[tag], holder[other], holder.tag, tag in holder, other in holder);
console.log(Object.keys(holder).join(","), JSON.stringify(holder), JSON.stringify({ a: tag, b: [tag] }));
for (const key in holder) console.log(key);
const copied = { ...holder, more: 3 };
copied[tag] = 4;
console.log(copied[tag], holder[tag], Object.entries(copied).length);
console.log(Object.assign({}, holder)[tag]);
delete holder[tag];
console.log(holder[tag], tag in holder);
const seen = new Map<unknown, number>([[tag, 1], ["tag", 2]]);
const set = new Set<symbol>([tag, other, tag]);
console.log(seen.get(tag), seen.get("tag"), seen.get(other), seen.get(tag.toString()), set.size, set.has(other));
const list: symbol[] = [tag, other];
console.log(list.indexOf(other), list.includes(bare));
console.log(Symbol.for("shared") === Symbol.for("shared"), Symbol.keyFor(Symbol.for("shared")), Symbol.keyFor(tag));
console.log(typeof Symbol.iterator, Symbol.iterator in (list as Untyped), Symbol.iterator in (holder as Untyped), Symbol.iterator in set);
const loose: Untyped = tag;
for (const convert of [() => "" + loose, () => +loose, () => `${loose}`])
    try { console.log(convert()); } catch (error) { console.log(error instanceof TypeError); }
const brand: unique symbol = Symbol("brand");
interface Branded { readonly [brand]: true; readonly clips: readonly number[]; }
function make(clips: readonly number[]): Branded {
    return Object.freeze({ [brand]: true as const, clips: Object.freeze(clips.map((clip) => clip * 2)) });
}
const made = make([1, 2]);
console.log(made[brand], made.clips.join(","), Object.keys(made).join(","));
type Outcome = { kind: "hit"; token: symbol } | { kind: "miss" };
const outcome = (hit: boolean): Outcome => (hit ? { kind: "hit", token: tag } : { kind: "miss" });
const first = outcome(list.length > 0);
console.log(first.kind === "hit" && first.token === tag && first.token.description);
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
