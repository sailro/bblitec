import { createEngine, startEngine } from "@babylonjs/lite";

const events: string[] = [];
const connected = (event: GamepadEvent): void => {
    const reported = navigator.getGamepads()[event.gamepad.index];
    if (!reported || reported.index !== event.gamepad.index)
        throw new Error("connected pad is not the reported pad");
    const { axes, buttons, mapping } = reported;
    if (
        !reported.connected ||
        mapping !== "standard" ||
        axes.join() !== "0.25,-1"
    )
        throw new Error("pad state");
    if (!buttons[0]!.pressed || buttons[0]!.value !== 0.5)
        throw new Error("button state");
    events.push("+" + String(event.gamepad.index));
};
const disconnected = (event: GamepadEvent): void => {
    events.push("-" + String(event.gamepad.index));
    if (event.gamepad.connected || events.join(",") !== "+0,-0")
        throw new Error(events.join(","));
    window.removeEventListener("gamepadconnected", connected);
    window.removeEventListener("gamepaddisconnected", disconnected);
};
async function main(): Promise<void> {
    const engine = await createEngine(
        document.getElementById("renderCanvas") as HTMLCanvasElement,
    );
    window.addEventListener("gamepadconnected", connected);
    window.addEventListener("gamepaddisconnected", disconnected);
    await startEngine(engine);
}
void main();
