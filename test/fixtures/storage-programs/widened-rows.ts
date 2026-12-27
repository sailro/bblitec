/** A value that is one of two rows of different fields, read by the fields both have. */
interface City {
    x: number;
    y: number;
    size: number;
    name: string;
}

function place(count: number): City[] {
    const cities: City[] = [];
    for (let at = 0; at < count; at++)
        cities.push({ x: at, y: at * 2, size: 3, name: `city ${at}` });
    return cities;
}

function start(cities: City[], width: number): string {
    const land: { x: number; y: number }[] = [];
    for (let x = 0; x < width; x++) land.push({ x, y: x + 1 });
    const first = cities[0]! ?? land[Math.floor(width / 2)]!;
    return `${first.x} ${first.y} ${land.length}`;
}

console.log(start(place(2), 6), start(place(0), 6));
console.log(place(1).map((each) => `${each.name} ${each.size}`).join());
