import { installUiStyle } from "./registry.js";
const CSS = ".calm { position: absolute; top: 20px; width: 30px; height: 10px; background-color: rgb(0, 0, 255); }";
function ensure(css: string): void { installUiStyle("calm-sheet", css); }
export function installCalmStyles(): void { ensure(CSS); }
