import { installAlertStyles, refreshAlertStyles } from "./ui-stylesheet-arguments/alert.js";
import { installCalmStyles } from "./ui-stylesheet-arguments/calm.js";
installAlertStyles();
installCalmStyles();
installAlertStyles();
const alert = document.createElement("div");
alert.id = "alert";
alert.className = "alert";
document.body.appendChild(alert);
const calm = document.createElement("div");
calm.id = "calm";
calm.className = "calm";
document.body.appendChild(calm);
const badge = document.createElement("div");
badge.id = "badge";
badge.style.cssText = [
    "position:absolute", "top:40px",
    "width:20px", "height:10px", "background-color:rgb(255, 255, 0)",
].join(";");
document.body.appendChild(badge);
const refresh = document.createElement("button");
refresh.id = "refresh";
refresh.addEventListener("click", () => { refreshAlertStyles(); });
document.body.appendChild(refresh);
globalThis.close();
