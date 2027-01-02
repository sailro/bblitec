// `dataLayer.push(arguments)`: a function's arguments object kept in an array, then read back.
interface Layer {
    dataLayer?: unknown[];
}
const layer: Layer = {};
function gtag(..._args: unknown[]): void {
    layer.dataLayer ??= [];
    layer.dataLayer.push(arguments);
}
const parameters = { page: "/menu", nested: { depth: 2 }, missing: undefined };
gtag("js", 1700000000000);
gtag("config", "G-TEST", parameters);
gtag();
gtag("event", null, undefined, NaN, [1, undefined, 3], true);
parameters.page = "/game";

const commands = layer.dataLayer!;
console.log(commands.length, Array.isArray(commands[1]));
for (const kept of commands) {
    const entry = kept as IArguments;
    const seen: string[] = [];
    for (const each of entry) seen.push(typeof each + ":" + String(each));
    console.log(entry.length, typeof entry, Array.isArray(entry), seen.join("|"));
    console.log(JSON.stringify(entry), JSON.stringify([...entry]), [...entry].length);
    console.log(String(entry[0]), String(entry[1]), String(entry[9]), 0 in entry, 9 in entry);
    console.log(Object.keys(entry).join(), Object.prototype.toString.call(entry));
    console.log(Array.from(entry).length);
}
const config = commands[1] as IArguments;
console.log(config[2] === parameters, config[2].page, config[2].nested.depth);
config[1] = "G-OTHER";
console.log((commands[1] as IArguments)[1], config === commands[1]);
console.log(JSON.stringify(commands), JSON.stringify(layer));
const [command, ...rest] = config;
console.log(command, rest.length, commands.indexOf(config));
const popped = commands.pop() as IArguments;
console.log(popped.length, popped[0], commands.length);
