interface Seat { x: number; z: number; y?: number }
interface SurfacePoint { x: number; y: number; z: number; onTop?: boolean; onDeck?: boolean; yaw?: number }
type DropSeat = SurfacePoint | { x: number; z: number; key: string } | { x: number; y: number; z: number; host: number };
interface Boundary { project(x: number, z: number, clearance: number): readonly [number, number] | null; contains(x: number, z: number, clearance?: number): boolean }
function constrain<T extends Seat>(boundary: Boundary, point: T, clearance: number, elevated: boolean, groundYAt?: (x: number, z: number) => number): T | null {
    if (elevated) return boundary.contains(point.x, point.z, clearance) ? point : null;
    const projected = boundary.project(point.x, point.z, clearance);
    if (!projected) return null;
    return { ...point, x: projected[0], z: projected[1], ...(groundYAt ? { y: groundYAt(projected[0], projected[1]) } : {}) };
}
interface SeatBoundary { constrainFlag<T extends DropSeat>(point: T, footprint: number): T | null; constrainRock<T extends SurfacePoint>(point: T, footprint: number): T | null }
interface Deps { ground: Boundary; structure: Boundary; surfaceYAt(x: number, z: number): number }
const elevatedOf = (point: DropSeat): boolean => "key" in point || "host" in point || ("onTop" in point && !!(point.onTop || point.onDeck));
function createSeats(deps: Deps): SeatBoundary {
    const bound = <T extends DropSeat>(point: T, footprint: number, elevated: boolean): T | null => constrain(elevated ? deps.structure : deps.ground, point, footprint, elevated, deps.surfaceYAt);
    return { constrainFlag: (point, footprint) => bound(point, footprint, elevatedOf(point)), constrainRock: (point, footprint) => bound(point, footprint, !!(point.onDeck || point.onTop)) };
}
const circle = (radius: number): Boundary => ({
    project(x, z, clearance) { const d = Math.hypot(x, z); const max = radius - clearance; if (max < 0) return null; return d <= max ? [x, z] : [(x / d) * max, (z / d) * max]; },
    contains: (x, z, clearance = 0) => Math.hypot(x, z) <= radius - clearance,
});
const seats = createSeats({ ground: circle(5), structure: circle(10), surfaceYAt: (x, z) => x + z });
const pick = (n: number): SurfacePoint | null => (n === 0 ? null : n === 1 ? { x: 30, y: 1, z: 40 } : { x: 3, y: 2, z: 4, onTop: true, yaw: 0.5 });
for (let n = 0; n < 3; n++) {
    const point = pick(n); if (!point) continue;
    const seat = seats.constrainRock(point, 1); const flag = seats.constrainFlag(point, 2);
    console.log(seat ? `${seat.x.toFixed(2)},${seat.y.toFixed(2)},${seat.z.toFixed(2)},${seat.onTop ?? "-"},${seat.yaw ?? "-"}` : "none", flag?.x.toFixed(2), seat === point);
}
console.log(seats.constrainFlag({ x: 1, z: 2, key: "k" }, 1)?.key, seats.constrainFlag({ x: 1, y: 0, z: 200, host: 4 }, 1));
const plain = constrain(circle(3), { x: 9, z: 0 }, 1, false);
console.log(plain?.x, plain?.z, JSON.stringify(plain));
