// Objects held together share one native form: one of them read by dynamic
// code makes the functions of the others part of that form.
interface Tool {
    name: string;
    yaw?: (by: number) => number;
    label?: () => string;
}
const plain: Tool = { name: "plain" };
const turned: Tool = { name: "turned", yaw: (by) => by * 2 };
const shown: Tool = { name: "shown", label: () => "label" };
const tools: Tool[] = [plain, turned, shown];
for (const tool of tools)
    console.log(tool.name, tool.yaw?.(3) ?? "no yaw", tool.label?.() ?? "none");
const bag: Untyped = { held: plain };
const key = Math.random() > 2 ? "other" : "held";
const found: Untyped = Reflect.get(bag, key);
console.log(found.name, found.yaw === undefined, "yaw" in found);
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
