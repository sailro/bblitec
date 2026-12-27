import "./dependency.js";

if (document.body.dataset.order !== "SMEND") throw new Error("entry order");
globalThis.close();
