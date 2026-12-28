// JSON.stringify of a value whose toJSON gives undefined answers undefined, whatever its declared result.
const maybe = { n: 1, toJSON(): string | undefined { return this.n > 1 ? "x" : undefined; } };
console.log(JSON.stringify(maybe) === undefined, String(JSON.stringify(maybe)));
maybe.n = 2;
console.log(JSON.stringify(maybe) === undefined, JSON.stringify(maybe));
