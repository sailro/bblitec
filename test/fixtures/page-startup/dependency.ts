if (document.body.dataset.order !== "SMEN") throw new Error("dependency order");
document.body.dataset.order = "SMEND";

export {};
