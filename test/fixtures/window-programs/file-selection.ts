const lists: FileList[] = [];
let keptFiles = false;
function choose(accept: string): Promise<File | null> {
    return new Promise((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = accept;
        document.body.appendChild(input);
        let settled = false;
        function finish(file: File | null): void {
            if (settled) return;
            settled = true;
            input.removeEventListener("change", changed);
            input.removeEventListener("cancel", cancelled);
            input.remove();
            resolve(file);
        }
        function changed(): void {
            lists.push(input.files!);
            const file = input.files?.[0] ?? null;
            finish(file);
            // An input the document no longer holds keeps its selection.
            keptFiles = input.files?.length === 1 && input.files[0] === file;
        }
        function cancelled(): void {
            finish(null);
        }
        input.addEventListener("change", changed, { once: true });
        input.addEventListener("cancel", cancelled, { once: true });
        try {
            input.click();
        } catch (error) {
            reject(error);
        }
    });
}
async function main(): Promise<void> {
    const selected = await choose(".json");
    if (!selected || selected.name !== "selected.json" || selected.size !== 5)
        throw new Error("owned selection result");
    if (!keptFiles) throw new Error("removed input's files");
    const files: File[] = [selected];
    const table = new Map<string, File>();
    table.set("selected", selected);
    const first = lists[0]!;
    if (
        first !== lists[0] ||
        first.length !== 1 ||
        first[0] !== selected ||
        files[0] !== selected ||
        table.get("selected") !== selected
    )
        throw new Error("stored file identity");
    const read = () => files[0]!.name;
    if (
        (await choose(".json")) !== null ||
        read() !== "selected.json" ||
        (await selected.text()) !== "owned"
    )
        throw new Error("cancel and retained file bytes");
    globalThis.close();
}
void main();
export {};
