// Values a loop reads again after its body removes or replaces the member that held them.
const words = (tag: string): unknown => ({ text: tag + "-a-string-too-long-for-the-small-buffer" });
const churn = (): number => {
    let sum = 0;
    for (let i = 0; i < 64; i++) sum += JSON.stringify(words("churn" + i)).length;
    return sum;
};
const show = (value: unknown): string => typeof value === "string" ? value : JSON.stringify(value);
const long = (tag: string): string => tag + "-another-string-too-long-for-the-small-buffer";
const log: string[] = [];

const set = new Set<unknown>([words("set0"), long("set1"), 2, long("set3")]);
for (const value of set) {
    set.delete(value);
    churn();
    log.push(show(value));
}
const map = new Map<string, unknown>([["a", words("map0")], [long("key"), long("map1")], ["c", null]]);
for (const [key, value] of map) {
    map.delete(key);
    churn();
    log.push(key + show(value));
}
map.set(long("keys"), long("only"));
for (const key of map.keys()) { map.clear(); churn(); log.push(key); }
map.set("v", long("values"));
for (const value of map.values()) { map.clear(); churn(); log.push(show(value)); }
map.set("e", long("entries"));
for (const entry of map.entries()) { map.clear(); churn(); log.push(entry[0] + show(entry[1])); }
map.set("f", long("foreach"));
map.forEach((value, key) => { map.clear(); churn(); log.push(key + show(value)); });
const texts = new Set<string>([long("text0"), long("text1")]);
for (const text of texts) { texts.delete(text); churn(); log.push(text); }
const list: unknown[] = [long("list0"), words("list1"), long("list2")];
for (const value of list) { list.shift(); churn(); log.push(show(value)); }
const strings: string[] = [long("strings0"), long("strings1"), long("strings2")];
for (const text of strings) { strings.length = 0; churn(); log.push(text); }
const grown: unknown[] = [long("grown")];
for (const value of grown) { if (grown.length < 200) for (let i = 0; i < 199; i++) grown.push(i); churn(); if (typeof value === "string") log.push(value); }
list.push(long("each"));
list.forEach((value) => { list.length = 0; churn(); log.push(show(value)); });
const rows: { value: unknown }[] = [{ value: long("row0") }, { value: long("row1") }];
for (const { value } of rows) { rows.length = 0; churn(); log.push(show(value)); }
const pairs: [string, unknown][] = [[long("pair"), long("second")]];
for (const [name, value] of pairs) { pairs.length = 0; churn(); log.push(name + show(value)); }
const names = new Map<string, string>([[long("nameKey0"), long("name0")], [long("nameKey1"), long("name1")]]);
for (const [key, name] of names) { names.delete(key); churn(); log.push(key + name); }
names.set(long("nameKey2"), long("name2"));
for (const key of names.keys()) { names.clear(); churn(); log.push(key); }
names.set(long("nameKey3"), long("name3"));
for (const name of names.values()) { names.clear(); churn(); log.push(name); }
names.set(long("nameKey4"), long("name4"));
names.forEach((name, key) => { names.clear(); churn(); log.push(key + name); });
names.set(long("nameKey5"), long("name5"));
for (const [key, name] of names) {
    names.set(key, long("replaced"));
    churn();
    log.push(key + name);
}
for (const name of names.values()) {
    for (const key of names.keys()) names.set(key, long("again"));
    churn();
    log.push(name);
}
texts.add(long("text2"));
texts.forEach((text) => { texts.clear(); churn(); log.push(text); });
const record: Record<string, unknown> = { [long("field0")]: long("record0"), [long("field1")]: words("record1") };
for (const key in record) { delete record[key]; churn(); log.push(key); }
record[long("field2")] = long("record2");
for (const [key, value] of Object.entries(record)) { delete record[key]; churn(); log.push(key + show(value)); }
console.log(log.join("\n"));
