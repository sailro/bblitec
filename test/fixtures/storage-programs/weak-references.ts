/** A weak reference: its target, and no property of its own. */
const target = { a: 1 };
const ref = new WeakRef(target);
console.log(ref.deref()?.a, ref.deref() === target, Object.keys(ref).length, JSON.stringify(ref), "deref" in ref, String(ref));
const list = [1, 2];
const held = new WeakRef(list);
console.log(held.deref()?.length, held.deref() === list);
const run = (): number => 3;
const called = new WeakRef(run);
console.log(called.deref()?.());
const refs = new Map<string, WeakRef<{ a: number }>>([["t", ref]]);
const { deref } = refs.get("t")!;
console.log(deref.call(ref)?.a);
export {};
