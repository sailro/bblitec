const art = document.getElementById("art") as HTMLImageElement;
const other = document.getElementById("other") as HTMLImageElement;
const portrait = window.innerWidth < window.innerHeight;
art.src = portrait ? art.dataset.portraitSrc! : art.dataset.landscapeSrc!;
other.src = portrait ? other.dataset.landscapeSrc! : other.dataset.portraitSrc!;
globalThis.close();
export {};
