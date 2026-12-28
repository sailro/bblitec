import assert from "node:assert/strict";
import { doubleLiteral } from "../src/cpp-literals.js";

/**
 * A gesture's step: the pointer's button (SDL's, plus ten for a second
 * click), wheel detents, key or finger, and its point. A `frame` step's `x`
 * is the frame's delta.
 */
export type GestureStep = readonly [
    kind: string,
    id?: number,
    x?: number,
    y?: number,
];

/** The size of the canvas the steps' points are on: a finger SDL reports as a float fraction of it keeps its exact point. */
export const GESTURE_CANVAS = { width: 1024, height: 512 } as const;

type Handler = (event: object) => void;

/** A target recording the listeners the pinned controls add. */
export class ListenerTable {
    private readonly handlers = new Map<string, Handler[]>();
    public addEventListener(type: string, handler: Handler): void {
        this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    }
    public removeEventListener(type: string, handler: Handler): void {
        this.handlers.set(
            type,
            (this.handlers.get(type) ?? []).filter((held) => held !== handler),
        );
    }
    public dispatch(type: string, event: object): void {
        for (const handler of this.handlers.get(type) ?? [])
            handler({ preventDefault: () => undefined, ...event });
    }
    public get size(): number {
        return [...this.handlers.values()].flat().length;
    }
}

/** The canvas element the pinned controls listen on. */
export function gestureCanvas(): ListenerTable & typeof GESTURE_CANVAS {
    return Object.assign(new ListenerTable(), GESTURE_CANVAS, {
        getBoundingClientRect: () => ({ left: 0, top: 0, ...GESTURE_CANVAS }),
        setPointerCapture: () => undefined,
        releasePointerCapture: () => undefined,
        hasAttribute: () => true,
    });
}

/** SDL scancodes of the keys the steps press. */
const KEYS = new Map([
    [26, "KeyW"],
    [46, "Equal"],
    [79, "ArrowRight"],
    [80, "ArrowLeft"],
    [82, "ArrowUp"],
    [224, "ControlLeft"],
]);

/** Sends one step to the pinned listeners as the events a browser fires for it. */
export function dispatchGesture(
    canvas: ListenerTable,
    page: ListenerTable,
    [kind, id = 0, clientX = 0, clientY = 0]: GestureStep,
): void {
    const point = { clientX, clientY };
    const button = (id % 10) - 1;
    const mouse = { pointerId: 1, pointerType: "mouse", ...point };
    const pressed = { button, buttons: button === 0 ? 1 : 2, ...mouse };
    const touch = { changedTouches: [{ identifier: id, ...point }] };
    const finger = {
        pointerId: id + 1,
        pointerType: "touch",
        buttons: 1,
        ...point,
    };
    switch (kind) {
        case "down":
            canvas.dispatch("pointerdown", pressed);
            break;
        case "move":
            // `id` is the held button's.
            canvas.dispatch("pointermove", {
                ...pressed,
                button: -1,
                ...(id === 0 ? { buttons: 0 } : {}),
            });
            break;
        case "up":
            canvas.dispatch("pointerup", { ...pressed, buttons: 0 });
            if (id > 10)
                canvas.dispatch("dblclick", { ...pressed, buttons: 0 });
            break;
        case "wheel":
            canvas.dispatch("wheel", { deltaY: id * -100, ...point });
            break;
        case "keydown":
        case "keyup":
            for (const target of [canvas, page])
                target.dispatch(kind, { code: KEYS.get(id) });
            break;
        case "touchstart":
            canvas.dispatch("pointerdown", { button: 0, ...finger });
            canvas.dispatch("touchstart", touch);
            break;
        case "touchmove":
            canvas.dispatch("pointermove", { button: -1, ...finger });
            canvas.dispatch("touchmove", touch);
            break;
        case "touchend":
            canvas.dispatch("pointerup", { button: 0, ...finger, buttons: 0 });
            canvas.dispatch("touchend", touch);
            break;
        case "touchcancel":
            canvas.dispatch("pointercancel", {
                button: 0,
                ...finger,
                buttons: 0,
            });
            canvas.dispatch("touchcancel", touch);
            break;
        default:
            assert.fail(kind);
    }
}

/** The steps and the pinned pose of each frame, as the `steps` and `poses` a native fixture replays. */
export function gestureTables(
    steps: readonly GestureStep[],
    poses: readonly (readonly number[])[],
): string {
    const rows = steps.map(
        ([kind, id = 0, x = 0, y = 0]) =>
            `    {"${kind}", ${[id, x, y].map(doubleLiteral).join(", ")}},`,
    );
    const expected = poses.map(
        (pose) => `    {${pose.map(doubleLiteral).join(", ")}},`,
    );
    return `const std::vector<GestureStep> steps{\n${rows.join("\n")}\n};\nconst std::vector<std::array<double, ${poses[0]?.length ?? 0}>> poses{\n${expected.join("\n")}\n};\n`;
}
