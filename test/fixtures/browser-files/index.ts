// A picked folder's handles, in Chromium (over its origin private file system) and in the native
// Window (over the fixture's folder): the listing, reads, writes, removals and refusals agree.
type Permission = { mode?: "read" | "readwrite" };
interface Handle {
    name: string;
    isSameEntry: (other: Handle) => Promise<boolean>;
    queryPermission?: (descriptor?: Permission) => Promise<string>;
    requestPermission?: (descriptor?: Permission) => Promise<string>;
}
interface FileData {
    name: string;
    size: number;
    lastModified: number;
    text: () => Promise<string>;
    arrayBuffer: () => Promise<ArrayBuffer>;
}
interface Writable {
    write: (
        data:
            | Blob
            | Uint8Array
            | string
            | {
                  type: string;
                  position?: number;
                  size?: number;
                  data?: string;
              },
    ) => Promise<void>;
    seek: (position: number) => Promise<void>;
    truncate: (size: number) => Promise<void>;
    close: () => Promise<void>;
    abort: () => Promise<void>;
}
interface FileHandle extends Handle {
    kind: "file";
    getFile: () => Promise<FileData>;
    createWritable: (options?: {
        keepExistingData?: boolean;
    }) => Promise<Writable>;
}
interface DirectoryHandle extends Handle {
    kind: "directory";
    values: () => AsyncIterableIterator<FileHandle | DirectoryHandle>;
    keys: () => AsyncIterableIterator<string>;
    entries: () => AsyncIterableIterator<
        [string, FileHandle | DirectoryHandle]
    >;
    getFileHandle: (
        name: string,
        options?: { create?: boolean },
    ) => Promise<FileHandle>;
    getDirectoryHandle: (
        name: string,
        options?: { create?: boolean },
    ) => Promise<DirectoryHandle>;
    removeEntry: (
        name: string,
        options?: { recursive?: boolean },
    ) => Promise<void>;
    resolve: (handle: Handle) => Promise<string[] | null>;
}
type PickerHost = {
    showDirectoryPicker?: (options?: unknown) => Promise<DirectoryHandle>;
};

const lines: string[] = [];
const log = (name: string, ...values: unknown[]): void => {
    lines.push(`${name}: ${values.map(String).join(" ")}`);
};
async function refusal(name: string, run: () => Promise<unknown>) {
    try {
        await run();
        log(name, "done");
    } catch (error) {
        log(
            name,
            error instanceof Error ? error.name : "none",
            error instanceof DOMException,
        );
    }
}

/** Every file and folder under `directory`, with what each file holds. */
async function listing(
    directory: DirectoryHandle,
    prefix = "",
): Promise<string[]> {
    const found: string[] = [];
    for await (const handle of directory.values()) {
        if (handle.kind === "directory") {
            found.push(`${prefix}${handle.name}/`);
            found.push(...(await listing(handle, `${prefix}${handle.name}/`)));
        } else {
            const file = await handle.getFile();
            found.push(
                `${prefix}${file.name}(${file.size})=${await file.text()}`,
            );
        }
    }
    return found.sort();
}

async function handles(): Promise<void> {
    const picker = (window as unknown as PickerHost).showDirectoryPicker;
    log("picker", typeof picker);
    if (!picker) return;
    const saves = await picker({
        id: "saves",
        mode: "read",
        startIn: "documents",
    });
    log("folder", saves.kind, saves.name);
    log("listing", (await listing(saves)).join(" | "));

    const first = await saves.getFileHandle("first.txt");
    const file = await first.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    log("file", first.kind, file.name, file.size, bytes.join());
    log(
        "modified",
        Number.isInteger(file.lastModified),
        file.lastModified > 1.6e12,
    );
    if (first.queryPermission && first.requestPermission)
        log(
            "permission",
            await first.queryPermission({ mode: "read" }),
            await first.requestPermission({ mode: "readwrite" }),
        );

    const made = await saves.getFileHandle("made.txt", { create: true });
    log("made", (await made.getFile()).size);
    const stream = await made.createWritable();
    await stream.write("hello ");
    await stream.write(new Uint8Array([119, 111, 114]));
    await stream.write(new Blob(["ld", "!"]));
    log("before close", (await made.getFile()).size);
    await stream.close();
    log("after close", await (await made.getFile()).text());
    await refusal("write after close", () => stream.write("late"));

    const edit = await made.createWritable({ keepExistingData: true });
    await edit.seek(6);
    await edit.write("W");
    await edit.write({ type: "write", position: 11, data: "?!" });
    await edit.write({ type: "seek", position: 0 });
    await edit.write("H");
    await edit.truncate(12);
    await edit.close();
    log("edited", await (await made.getFile()).text());
    const dropped = await made.createWritable();
    await dropped.write("never");
    await dropped.abort();
    log("aborted", await (await made.getFile()).text());

    const nested = await saves.getDirectoryHandle("nested");
    const deep = await nested.getFileHandle("deep.txt");
    log("resolve", (await saves.resolve(deep))?.join("/"));
    log("resolve outside", await nested.resolve(first));
    log("resolve itself", (await saves.resolve(saves))?.length);
    log(
        "same",
        await first.isSameEntry(await saves.getFileHandle("first.txt")),
        await first.isSameEntry(made),
    );
    const cloned = structuredClone(first);
    log(
        "clone",
        cloned === first,
        await cloned.isSameEntry(first),
        await (await cloned.getFile()).text(),
    );

    await refusal("missing", () => saves.getFileHandle("missing.txt"));
    await refusal("missing folder", () => saves.getDirectoryHandle("missing"));
    await refusal("a folder's file", () => saves.getFileHandle("nested"));
    await refusal("a file's folder", () =>
        saves.getDirectoryHandle("first.txt"),
    );
    await refusal("escape", () => saves.getFileHandle("../first.txt"));
    await refusal("parent", () => saves.getDirectoryHandle(".."));
    await refusal("empty name", () => saves.getFileHandle(""));
    await refusal("remove missing", () => saves.removeEntry("missing.txt"));
    await refusal("remove full folder", () => saves.removeEntry("nested"));
    await refusal("remove file", () => saves.removeEntry("made.txt"));
    await refusal("read removed", () => made.getFile());
    const again = await made.createWritable();
    await again.write("again");
    await again.close();
    log("write removed", await (await made.getFile()).text());
    await refusal("keep removed", async () => {
        await saves.removeEntry("made.txt");
        await (await made.createWritable({ keepExistingData: true })).abort();
    });
    await refusal("remove tree", () =>
        saves.removeEntry("nested", { recursive: true }),
    );
    await refusal("write in a removed folder", async () => {
        await (await deep.createWritable()).abort();
    });
    await saves.getDirectoryHandle("empty", { create: true });
    const names: string[] = [];
    for await (const name of saves.keys()) names.push(name);
    log("keys", names.sort().join());
    const kinds: string[] = [];
    for await (const [name, handle] of saves.entries())
        kinds.push(`${name}=${handle.kind}`);
    log("entries", kinds.sort().join());
}

document.addEventListener("click", () => {
    void handles()
        .catch((error: unknown) => log("failed", error))
        .then(() => {
            const element = document.createElement("div");
            element.id = "log";
            element.textContent = lines.join("\n");
            document.body.append(element);
            globalThis.close();
        });
});
