function output(id: string): HTMLOutputElement {
    const element = document.createElement("output");
    element.id = id;
    document.body.append(element);
    return element;
}
function input(id: string): HTMLInputElement {
    const element = document.createElement("input");
    element.id = id;
    document.body.append(element);
    return element;
}
const pose = [output("x"), output("y")];
const fail = (): void => {
    for (const field of pose) {
        field.value = "Unavailable";
        field.title = "pose";
    }
};
fail();
const counters = [output("a"), output("b")];
counters.forEach((field, index) => {
    field.value = String(index);
});
const indexed = [output("i0"), output("i1")];
for (let index = 0; index < indexed.length; index++)
    indexed[index]!.value = "slot " + index;
const fill = (field: HTMLOutputElement | HTMLInputElement): void => {
    field.value = "mixed";
};
fill(output("m0"));
fill(input("m1"));
const left = output("c0");
const right = output("c1");
let picks = 0;
(++picks > 1 ? left : right).value = "chosen";
output("picks").value = String(picks);
globalThis.close();
export {};
