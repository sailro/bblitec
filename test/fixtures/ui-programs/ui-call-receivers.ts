let made = 0;
let order = "";
const make = (id: string): HTMLDivElement => {
    made++;
    order += id;
    const element = document.createElement("div");
    element.id = id;
    document.body.appendChild(element);
    return element;
};
let flag = Number("1") > 0;
make("a").style.setProperty("--n", "3");
make("b");
make("c").classList.add("x");
make("d").classList.toggle("y", flag);
make("e").style.color = "red";
make("f").textContent = "text";
make("g").dataset.state = "on";
(flag ? make("h") : make("unused")).classList.add("z");
document.body.appendChild(document.createElement("span")).classList.add("w");
const removed = make("i").style.removeProperty("color");
if (removed !== "" || make("j").style.getPropertyValue("--n") !== "")
    throw new Error("style reads");
if (made !== 10 || order !== "abcdefghij") throw new Error("calls " + made + " " + order);
globalThis.close();
export {};
