import { installUiStyle } from "./registry.js";
import { FILL } from "./palette.js";
const CSS = `.alert { position: absolute; top: 0; width: 40px; height: 10px; background-color: ${FILL.alert}; }`;
export function installAlertStyles(): void { installUiStyle("alert-sheet", CSS); }
export function refreshAlertStyles(): void {
    installUiStyle("alert-sheet", `.alert { position: absolute; top: 0; width: 60px; height: 10px; background-color: ${FILL["calm"]}; }`, true);
}
