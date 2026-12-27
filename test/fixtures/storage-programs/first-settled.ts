// The first promise of a list to settle gives what it settles to.
interface Row { x: number; tags: string[] }
const row: Row = { x: 1, tags: ["a"] };
const later = <T>(value: T, ms: number): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));
async function main(): Promise<void> {
    const won = await Promise.race([later(row, 1), later({ x: 9, tags: [] }, 30)]);
    won.x += 4;
    console.log(row.x, won === row, won.tags.join());
    const waits = [later<Row | null>(null, 30), later<Row | null>(row, 1)];
    console.log((await Promise.race(waits))?.x);
    const list = await Promise.all([later(row, 2), later(row, 1)]);
    console.log(list[0] === list[1], list.length);
}
void main();
export {};
