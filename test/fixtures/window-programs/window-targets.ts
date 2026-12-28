const panel = document.createElement("div");
panel.id = "target";
document.body.appendChild(panel);
const owners: Window[] = [panel.ownerDocument.defaultView ?? window];
const documents: Document[] = [panel.ownerDocument, window.document];
if (
    owners[0] !== window ||
    documents[0] !== document ||
    documents[1] !== document
)
    throw new Error("document and Window identity");
if (documents[0]!.ownerDocument !== null)
    throw new Error("document owner is null");
if (documents[0]!.body !== document.body) throw new Error("document body");
if (documents[0]!.head !== document.head) throw new Error("document head");
if (documents[0]!.documentElement !== document.documentElement)
    throw new Error("document root");
if (documents[0]!.activeElement !== document.activeElement)
    throw new Error("document focus identity");
type ResizeTarget = Pick<Window, "addEventListener" | "removeEventListener">;
let resizes = 0;
function listen(target: ResizeTarget): () => void {
    const changed = () => {
        resizes++;
        panel.setAttribute("data-resizes", String(resizes));
    };
    target.addEventListener("resize", changed);
    return () => target.removeEventListener("resize", changed);
}
const removeResize = listen(owners[0]!);
const option: { target?: EventTarget | null } = { target: window };
let selected = 0;
let argumentsRead = 0;
let optionalCount = 0;
const changed = () => {
    optionalCount++;
    panel.setAttribute("data-optional", String(optionalCount));
};
function select(): EventTarget | null | undefined {
    selected++;
    return option.target;
}
function argument(): () => void {
    argumentsRead++;
    option.target = null;
    return changed;
}
select()?.addEventListener("resize", argument());
option.target?.addEventListener("resize", argument());
if (selected !== 1 || argumentsRead !== 1)
    throw new Error("optional receiver evaluation");
type Host = Window & { state?: { value: number }; snapshot?: () => number };
function write(host: Host, value: number): void {
    host.state = { value };
}
function read(host: Host): number {
    return host.state?.value ?? 0;
}
const hosts: Host[] = [window];
if (read(hosts[0]!) !== 0) throw new Error("initial optional host field");
write(hosts[0]!, 4);
const old = (window as Host).state;
write(hosts[0]!, 5);
if (read(hosts[0]!) !== 5 || old?.value !== 4)
    throw new Error("host field snapshot");
const snapshot = () => read(hosts[0]!);
hosts[0]!.snapshot = snapshot;
if (hosts[0]!.snapshot !== snapshot || hosts[0]!.snapshot!() !== 5)
    throw new Error("host callback identity");
let hostReads = 0;
function selectHost(): Host {
    hostReads++;
    return hosts[0]!;
}
if (selectHost().snapshot!() !== 5 || hostReads !== 1)
    throw new Error("host receiver evaluated once");
type ReportingHost = Window & { report?: (...values: unknown[]) => void };
const reporting = { host: window as ReportingHost };
let reports = 0,
    reportArguments = 0;
function reportArgument(): number {
    reportArguments++;
    return 3;
}
reporting.host.report?.(reportArgument());
if (reportArguments !== 0) throw new Error("absent host rest callback");
reporting.host.report = (...values: unknown[]) => {
    reports += values.length;
};
const report = reporting.host.report;
reporting.host.report?.(reportArgument(), "value");
if (
    reports !== 2 ||
    (reportArguments as number) !== 1 ||
    report !== reporting.host.report
)
    throw new Error("host rest callback and identity");
delete reporting.host.report;
const cleared: ReportingHost = reporting.host;
cleared.report?.(reportArgument());
if ((reportArguments as number) !== 1)
    throw new Error("deleted host rest callback");
type QueueHost = Window & { queue?: number[]; enabled?: boolean };
let queueOwners = 0,
    queueInitializers = 0;
function queueHost(): QueueHost {
    queueOwners++;
    return window as QueueHost;
}
function queueValues(): number[] {
    queueInitializers++;
    return [3];
}
queueHost().queue ??= queueValues();
queueHost().queue ??= queueValues();
if (
    queueOwners !== 2 ||
    queueInitializers !== 1 ||
    (window as QueueHost).queue?.[0] !== 3
)
    throw new Error("host logical assignment evaluation");
(window as QueueHost).enabled = false;
queueHost().enabled ||= true;
queueHost().enabled &&= false;
if ((queueOwners as number) !== 4 || (window as QueueHost).enabled !== false)
    throw new Error("host logical truthiness");
function appendWindow(options: { host: QueueHost }): void {
    options.host.queue ??= [];
    options.host.queue.push(7);
}
appendWindow({ host: window as QueueHost });
if ((window as QueueHost).queue?.[1] !== 7)
    throw new Error("host slot assignment preserves containing record");
delete hosts[0]!.state;
if (read(hosts[0]!) !== 0) throw new Error("host field deletion");
const optionalHosts: Array<Host | null> = [null, hosts[0]!];
for (const host of optionalHosts) {
    if ((host?.state?.value ?? 0) !== 0)
        throw new Error("optional Window field");
}
type PickerHost = Window & {
    showOpenFilePicker?: () => Promise<unknown>;
    showSaveFilePicker?: () => Promise<unknown>;
};
function hasPicker(host: PickerHost): boolean {
    return (
        typeof host.showOpenFilePicker === "function" ||
        !!host.showSaveFilePicker
    );
}
const pickerHosts: PickerHost[] = [window];
if (hasPicker(pickerHosts[0]!)) throw new Error("native picker capability");
if (typeof pickerHosts[0]!.showOpenFilePicker === "function") {
    await pickerHosts[0]!.showOpenFilePicker!();
    throw new Error("unavailable picker branch");
}
const local = { showOpenFilePicker: () => 3 };
if (local.showOpenFilePicker() !== 3)
    throw new Error("ordinary object picker name");
interface StorageNotice {
    key: string | null;
    newValue: string | null;
    storageArea?: Storage | null;
}
interface StorageTarget {
    addEventListener(
        type: "storage",
        callback: (event: StorageNotice) => void,
    ): void;
    removeEventListener(
        type: "storage",
        callback: (event: StorageNotice) => void,
    ): void;
}
let storageCount = 0;
const onStorage = (event: StorageNotice) => {
    if (event.storageArea && event.storageArea !== localStorage)
        throw new Error("storage identity");
    if (event.key !== "setting" || event.newValue !== "next")
        throw new Error("storage payload");
    storageCount++;
    panel.setAttribute("data-storage", String(storageCount));
};
function listenStorage(storageOptions: {
    events?: StorageTarget | null;
}): () => void {
    storageOptions.events?.addEventListener("storage", onStorage);
    return () =>
        storageOptions.events?.removeEventListener("storage", onStorage);
}
const removeStorage = listenStorage({ events: window });
const removeAbsentStorage = listenStorage({});
removeAbsentStorage();
localStorage.setItem("setting", "local");
if (storageCount !== 0) throw new Error("own storage changes are silent");
owners[0]!.addEventListener(
    "storage",
    (event: StorageEvent) => {
        if (
            event.oldValue !== "before" ||
            event.url !== "native://example/" ||
            event.target !== window ||
            event.currentTarget !== window
        )
            throw new Error("typed storage payload");
        event.preventDefault();
        if (event.defaultPrevented || event.bubbles || event.cancelable)
            throw new Error("storage event flags");
        panel.setAttribute("data-storage-typed", "yes");
    },
    { once: true },
);
// An area held as a value reads and clears its own entries.
const size = (area: Storage): number => area.length;
const areas: Storage[] = [localStorage, sessionStorage];
for (const area of areas) {
    area.clear();
    area.setItem("b", "2");
    area.setItem("a", "1");
    if (size(area) !== 2 || area.getItem("a") !== "1")
        throw new Error("stored area entries");
    const keys = [area.key(0), area.key(1), area.key(2)];
    if (keys.sort().join() !== "a,b," || keys[2] !== null)
        throw new Error("stored area keys " + keys.join());
    area.removeItem("a");
    if (size(area) !== 1) throw new Error("stored area removal");
    area.clear();
    if (size(area) !== 0 || area.getItem("b") !== null)
        throw new Error("stored area clear");
}
if (areas[0] !== localStorage || areas[0] === areas[1])
    throw new Error("stored area identity");
// An element and the event target naming it are one key.
const keyed = document.createElement("button");
panel.appendChild(keyed);
const counts = new Map<unknown, number>([[keyed, 0]]);
const marks = new WeakMap<object, string>();
marks.set(keyed, "marked");
const onKeyed = (event: Event) => {
    const target: unknown = event.target;
    if (target !== keyed) throw new Error("event target identity");
    counts.set(target, (counts.get(target) ?? 10) + 1);
    if (new Set<unknown>([keyed, target]).size !== 1)
        throw new Error("event target set key");
    if (marks.get(event.target as object) !== "marked")
        throw new Error("event target weak key");
};
panel.addEventListener("click", onKeyed);
keyed.click();
panel.removeEventListener("click", onKeyed);
if (counts.size !== 1 || counts.get(keyed) !== 1)
    throw new Error("event target map key");
keyed.remove();
owners[0]!.addEventListener(
    "pagehide",
    () => panel.setAttribute("data-pagehide", "yes"),
    { once: true },
);
panel.addEventListener("click", () => {
    removeResize();
    option.target = window;
    select()?.removeEventListener("resize", argument());
    removeStorage();
});

export {};
