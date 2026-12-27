/** null, undefined and a missing field stay apart in one field. */
export function mixedAbsence(): void {
    interface Match {
        key?: string | null | undefined;
        weight?: number | null;
        enabled?: boolean | null | undefined;
    }
    const matches: Match[] = [{}, {}];
    if (matches[0]!.key !== undefined || matches[0]!.key === null)
        throw new Error("missing tag");
    const prepare: (index: number) => string | null = (index) =>
        index === 0 ? "ready" : null;
    let index = 0;
    for (const match of matches) {
        match.key = prepare(index++);
    }
    function consume(value: string): number {
        return value.length;
    }
    let length = 0;
    for (const match of matches) {
        if (match.key !== null) length += consume(match.key!);
    }
    if (
        length !== 5 ||
        matches[1]!.key !== null ||
        matches[1]!.key === undefined
    )
        throw new Error("prepared tag");
    matches[0]!.key = undefined;
    if (matches[0]!.key === null || matches[0]!.key !== undefined)
        throw new Error("explicit undefined");
    if (
        String(matches[0]!.key) !== "undefined" ||
        String(matches[1]!.key) !== "null"
    )
        throw new Error("absence text");
    matches[0]!.weight = 3;
    matches[0]!.enabled = false;
    function numberSink(value: number): number {
        return value * 2;
    }
    function booleanSink(value: boolean): boolean {
        return !value;
    }
    if (
        numberSink(matches[0]!.weight!) !== 6 ||
        !booleanSink(matches[0]!.enabled!)
    )
        throw new Error("scalar sinks");
    matches[0]!.weight = null;
    matches[0]!.enabled = undefined;
    if (matches[0]!.weight !== null || matches[0]!.enabled !== undefined)
        throw new Error("primitive tags");
}

const ORDER: readonly ("left" | "up" | "right")[] = ["left", "up", "right"];
const LABELS: { action: string; label: string }[] = [
    { action: "up", label: "Up arrow" },
    { action: "left", label: "Left arrow" },
    { action: "right", label: "Right arrow" },
];
const KEYS: readonly { action: string; label: string }[] = ORDER.map(
    (action) => ({
        action,
        label: LABELS.find((entry) => entry.action === action)!.label,
    }),
);

/** A module constant a callback computes keeps its order in the elements built from it. */
export function moduleConstants(): void {
    const row = document.createElement("div");
    for (const key of KEYS) {
        const cell = document.createElement("span");
        cell.dataset.action = key.action;
        cell.textContent = key.label;
        row.appendChild(cell);
    }
    const cells = Array.from(row.children) as HTMLElement[];
    if (
        cells
            .map((cell) => cell.dataset.action + ":" + cell.textContent)
            .join() !== "left:Left arrow,up:Up arrow,right:Right arrow"
    )
        throw new Error("computed module constant");
}

/** An array a helper built keeps the arguments of its declaration, rebound afterwards. */
export function executedArguments(): void {
    function plan(prefix: string): string[] {
        const out: string[] = [];
        for (let i = 0; i < 2; i++) out.push(prefix + "-" + i);
        return out;
    }
    let prefix = "first";
    const labels = plan(prefix);
    prefix = "second";
    labels.map((label) => {
        const cell = document.createElement("span");
        cell.textContent = label;
        document.body.appendChild(cell);
        return cell;
    });
    if (document.body.textContent !== "first-0first-1" || prefix !== "second")
        throw new Error("executed initializer");
}
