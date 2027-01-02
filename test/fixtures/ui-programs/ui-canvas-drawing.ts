// Each case draws on a canvas of its own, 60 x 60, whose pixels
// test/ui-canvas-drawing.test.ts compares with Chromium's.
const tau = Math.PI * 2;
let row = 0;

function surface(size = 60): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    return canvas;
}

function draw(
    name: string,
    paint: (ctx: CanvasRenderingContext2D) => string | void,
): void {
    const canvas = surface();
    canvas.id = name;
    canvas.style.cssText = `position:absolute;left:${(row % 10) * 60}px;top:${Math.floor(row / 10) * 60}px;width:60px;height:60px;`;
    row++;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#2060c0";
    ctx.strokeStyle = "#c04020";
    const log = paint(ctx);
    if (log) canvas.setAttribute("data-log", log);
}

function failure(action: () => void): string {
    try {
        action();
    } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
    }
    return "none";
}

function polyline(ctx: CanvasRenderingContext2D, points: number[]): void {
    ctx.moveTo(points[0]!, points[1]!);
    for (let at = 2; at < points.length; at += 2)
        ctx.lineTo(points[at]!, points[at + 1]!);
}

const notch = [5, 55, 5, 10, 30, 42, 55, 10, 55, 55];
draw("fill-concave", (ctx) => {
    ctx.beginPath();
    polyline(ctx, notch);
    ctx.fill();
});
draw("fill-concave-translucent", (ctx) => {
    ctx.fillStyle = "rgba(20,120,60,0.5)";
    ctx.beginPath();
    polyline(ctx, notch);
    ctx.closePath();
    ctx.fill();
});
draw("fill-star", (ctx) => {
    ctx.fillStyle = "rgba(200,40,60,0.5)";
    ctx.beginPath();
    for (let at = 0; at < 5; at++) {
        const angle = (at * 2 * tau) / 5 - tau / 4;
        ctx.lineTo(30 + Math.cos(angle) * 27, 30 + Math.sin(angle) * 27);
    }
    ctx.fill();
});
draw("fill-hole", (ctx) => {
    ctx.beginPath();
    polyline(ctx, [5, 5, 55, 5, 55, 55, 5, 55]);
    ctx.closePath();
    polyline(ctx, [15, 15, 15, 40, 40, 40, 40, 15]);
    ctx.fill();
});
draw("fill-overlapping-parts", (ctx) => {
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.beginPath();
    polyline(ctx, [5, 5, 40, 5, 40, 40, 5, 40]);
    polyline(ctx, [20, 20, 55, 20, 55, 55, 20, 55]);
    ctx.fill();
});
draw("fill-past-the-edges", (ctx) => {
    ctx.beginPath();
    polyline(ctx, [-30, 20, 90, -10, 80, 90, 20, 30]);
    ctx.fill();
});
draw("stroke-two-parts", (ctx) => {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(5, 10);
    ctx.lineTo(55, 10);
    ctx.moveTo(30, 5);
    ctx.lineTo(30, 55);
    ctx.stroke();
});
draw("stroke-translucent", (ctx) => {
    ctx.strokeStyle = "rgba(200,40,20,0.5)";
    ctx.lineWidth = 9;
    ctx.lineJoin = "round";
    ctx.beginPath();
    polyline(ctx, [8, 50, 20, 10, 32, 50, 50, 12, 10, 30]);
    ctx.stroke();
});
draw("close-then-line", (ctx) => {
    ctx.lineWidth = 3;
    ctx.beginPath();
    polyline(ctx, [10, 10, 40, 10, 40, 30]);
    ctx.closePath();
    ctx.lineTo(15, 50);
    ctx.stroke();
});
draw("line-without-start", (ctx) => {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.lineTo(10, 10);
    ctx.lineTo(NaN, 20);
    ctx.lineTo(50, 40);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(10, 50);
    ctx.lineTo(10, 50);
    ctx.lineCap = "round";
    ctx.lineWidth = 8;
    ctx.stroke();
});
draw("arc-full-anticlockwise", (ctx) => {
    ctx.beginPath();
    ctx.arc(30, 30, 22, 0, tau, true);
    ctx.fill();
});
draw("arc-full-backwards", (ctx) => {
    ctx.beginPath();
    ctx.arc(30, 30, 22, tau, 0);
    ctx.fill();
});
draw("arc-partial", (ctx) => {
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(30, 30, 20, 0.5, 7.5, true);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(30, 30);
    ctx.arc(30, 30, 10, -1, 1);
    ctx.fill();
});
draw("arc-over-a-turn", (ctx) => {
    ctx.beginPath();
    ctx.arc(20, 30, 14, 1, 9);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(44, 30, 10, 9, 1, true);
    ctx.fill();
});
draw("arc-invalid", (ctx) => {
    ctx.beginPath();
    ctx.moveTo(10, 10);
    ctx.arc(30, 30, 20, 0, Infinity);
    ctx.arc(30, 30, 20, NaN, 1);
    ctx.arc(30, 30, Infinity, 0, 1);
    ctx.arcTo(NaN, 1, 2, 3, 4);
    const errors = [
        failure(() => ctx.arc(30, 30, -5, 0, 1)),
        failure(() => ctx.arcTo(30, 30, 40, 40, -2.5)),
    ];
    ctx.lineTo(50, 40);
    ctx.lineTo(10, 40);
    ctx.fill();
    return errors.join("|");
});
draw("arc-to", (ctx) => {
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(16, 6);
    ctx.arcTo(54, 6, 54, 54, 14);
    ctx.arcTo(54, 54, 6, 54, 6);
    ctx.arcTo(6, 54, 6, 6, 0);
    ctx.arcTo(6, 6, 54, 6, 10);
    ctx.closePath();
    ctx.stroke();
});
draw("arc-to-stretched", (ctx) => {
    ctx.scale(2, 1);
    ctx.beginPath();
    ctx.moveTo(8, 6);
    ctx.arcTo(27, 6, 27, 54, 10);
    ctx.arcTo(27, 54, 3, 54, 10);
    ctx.lineTo(3, 54);
    ctx.fill();
});
draw("arc-large", (ctx) => {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(-240, 30, 280, -0.2, 0.2);
    ctx.stroke();
});
for (const join of ["miter", "round", "bevel"] as const) {
    draw(`join-rect-${join}`, (ctx) => {
        ctx.lineWidth = 10;
        ctx.lineJoin = join;
        ctx.strokeRect(12, 12, 36, 30);
    });
    draw(`join-open-${join}`, (ctx) => {
        ctx.lineWidth = 8;
        ctx.lineJoin = join;
        ctx.beginPath();
        polyline(ctx, [8, 50, 20, 14, 32, 50, 36, 10, 40, 50, 52, 50, 52, 30]);
        ctx.stroke();
    });
}
draw("miter-limit", (ctx) => {
    ctx.lineWidth = 4;
    ctx.beginPath();
    // On each side of the ratio 10.
    polyline(ctx, [10, 56, 14, 26, 18, 56]);
    polyline(ctx, [36, 56, 39, 26, 42, 56]);
    polyline(ctx, [48, 56, 50.6, 26, 53.2, 56]);
    ctx.stroke();
});
for (const cap of ["butt", "round", "square"] as const)
    draw(`cap-${cap}`, (ctx) => {
        ctx.strokeStyle = "rgba(20,20,20,0.5)";
        ctx.lineWidth = 12;
        ctx.lineCap = cap;
        ctx.beginPath();
        ctx.moveTo(12, 14);
        ctx.lineTo(48, 14);
        ctx.moveTo(16, 46);
        ctx.lineTo(44, 34);
        ctx.stroke();
    });
draw("stroke-stretched", (ctx) => {
    ctx.scale(3, 1);
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 10, 12, 38);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(8, 20);
    ctx.lineTo(12, 40);
    ctx.stroke();
});
draw("stroke-rotated", (ctx) => {
    ctx.translate(30, 30);
    ctx.rotate(0.4);
    ctx.scale(-1, 1);
    ctx.lineWidth = 5;
    ctx.strokeRect(-18, -12, 30, 24);
});
draw("stroke-rect-flat", (ctx) => {
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 15, 40, 0);
    ctx.strokeRect(20, 30, 0, 20);
    ctx.strokeRect(45, 45, 0, 0);
});
draw("invalid-line-width", (ctx) => {
    ctx.lineWidth = 7;
    let y = 8;
    for (const width of [0, -3, NaN, Infinity]) {
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(5, y);
        ctx.lineTo(55, y);
        ctx.stroke();
        y += 14;
    }
});
draw("invalid-keywords", (ctx) => {
    const keyword: string = JSON.parse('"flat"');
    ctx.lineWidth = 10;
    ctx.lineJoin = "round";
    ctx.lineJoin = keyword as CanvasLineJoin;
    ctx.lineCap = "square";
    ctx.lineCap = keyword as CanvasLineCap;
    ctx.beginPath();
    polyline(ctx, [12, 45, 30, 12, 48, 45]);
    ctx.stroke();
});
draw("shadow-rect", (ctx) => {
    ctx.shadowColor = "#102030";
    ctx.shadowBlur = 8;
    ctx.shadowBlur = -1;
    ctx.shadowBlur = NaN;
    ctx.fillRect(18, 18, 24, 24);
});
draw("shadow-scaled", (ctx) => {
    ctx.scale(2, 2);
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 8;
    ctx.fillRect(9, 9, 12, 12);
});
draw("shadow-edge", (ctx) => {
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = 12;
    ctx.fillRect(-20, -20, 45, 100);
});
draw("shadow-path", (ctx) => {
    ctx.fillStyle = "rgba(200,40,60,0.5)";
    ctx.shadowColor = "#0000ff";
    ctx.shadowBlur = 5;
    ctx.beginPath();
    polyline(ctx, [15, 45, 15, 15, 30, 34, 45, 15, 45, 45]);
    ctx.fill();
});
draw("shadow-stroke", (ctx) => {
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 6;
    ctx.lineWidth = 6;
    ctx.strokeRect(16, 16, 28, 28);
});

const stamp = surface(20);
const inked = stamp.getContext("2d")!;
draw("stamp-twice", (ctx) => {
    inked.fillStyle = "#ff0000";
    inked.fillRect(0, 0, 20, 20);
    inked.fillStyle = "rgba(0,0,255,0.5)";
    inked.fillRect(5, 5, 10, 10);
    ctx.drawImage(stamp, 4, 4);
    inked.fillStyle = "#00ff00";
    inked.fillRect(0, 0, 10, 20);
    ctx.drawImage(stamp, 34, 34);
});
draw("stamp-path", (ctx) => {
    inked.clearRect(0, 0, 20, 20);
    inked.beginPath();
    polyline(inked, [10, 2, 18, 10, 10, 18, 2, 10]);
    inked.closePath();
    inked.fill();
    inked.strokeStyle = "#ffffff";
    inked.lineWidth = 3;
    inked.stroke();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(stamp, 0, 0, 40, 40);
    ctx.drawImage(stamp, 5, 5, 10, 10, 45, 45, 10, 10);
});
draw("stamp-pixels-and-draws", (ctx) => {
    const pixels = new Uint8ClampedArray(20 * 20 * 4);
    for (let at = 0; at < pixels.length; at += 4) {
        pixels[at] = 240;
        pixels[at + 1] = 180;
        pixels[at + 3] = 255;
    }
    inked.clearRect(0, 0, 20, 20);
    inked.putImageData(new ImageData(pixels, 20, 20), 0, 0);
    inked.fillStyle = "#303030";
    inked.fillRect(8, 0, 4, 20);
    ctx.drawImage(stamp, 20, 20);
});
draw("stamp-itself", (ctx) => {
    ctx.fillRect(0, 0, 20, 20);
    ctx.drawImage(ctx.canvas, 20, 20);
    ctx.drawImage(ctx.canvas, 0, 0, 40, 40, 40, 0, 20, 20);
});
draw("stamp-shadow", (ctx) => {
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 6;
    ctx.drawImage(stamp, 20, 20);
});
draw("pixels-over-draws", (ctx) => {
    ctx.fillRect(0, 0, 60, 60);
    ctx.scale(2, 2);
    ctx.putImageData(inked.getImageData(0, 0, 20, 20), 10, 10);
});
draw("pixels-only", (ctx) => {
    ctx.putImageData(inked.getImageData(0, 0, 20, 20), 30, 5);
});
draw("stamp-nothing", (ctx) => {
    ctx.fillRect(20, 20, 10, 10);
    ctx.drawImage(surface(), 0, 0);
    ctx.drawImage(stamp, 55, -8);
    return failure(() => ctx.drawImage(surface(0), 0, 0));
});
draw("colours", (ctx) => {
    const colours = [
        "Tomato",
        "rebeccapurple",
        "#48c8",
        "#4080C0a0",
        "rgb(20, 120, 240)",
        "rgb(20 120 240 / 40%)",
        "rgba(10%, 50%, 90%, 0.5)",
        "hsl(200,80%,65%)",
        "hsla(-30deg 60% 30% / 0.7)",
    ];
    colours.forEach((colour, index) => {
        ctx.fillStyle = colour;
        ctx.fillRect((index % 3) * 20, Math.floor(index / 3) * 20, 20, 20);
    });
});
draw("invalid-colours", (ctx) => {
    const written: string[] = JSON.parse(
        '["bluish","#12","rgb(1,2)","rgb(1,2,3","","12","hsl(1,2,3)"]',
    );
    written.forEach((colour, at) => {
        ctx.fillStyle = "#208040";
        ctx.strokeStyle = "#802040";
        ctx.fillStyle = colour;
        ctx.strokeStyle = colour;
        ctx.fillRect(4, 4 + at * 8, 20, 5);
        ctx.strokeRect(30.5, 4.5 + at * 8, 20, 4);
    });
});
draw("clear-path", (ctx) => {
    ctx.beginPath();
    polyline(ctx, notch);
    ctx.fill();
    ctx.clearRect(8, 20, 14, 20);
    ctx.lineWidth = 6;
    ctx.beginPath();
    polyline(ctx, [5, 5, 55, 30]);
    ctx.stroke();
    ctx.clearRect(25, 0, 12, 60);
});
draw("clear-image", (ctx) => {
    ctx.fillRect(0, 0, 30, 60);
    ctx.drawImage(stamp, 5, 5, 50, 50);
    ctx.clearRect(20, 15, 25, 25);
    ctx.drawImage(stamp, 22, 17);
});
draw("clear-fraction", (ctx) => {
    ctx.fillRect(5, 5, 50, 50);
    ctx.fillStyle = "rgb(240 200 40)";
    ctx.fillRect(10, 10, 40, 40);
    ctx.clearRect(15.3, 14.6, 25.5, 20.2);
    ctx.clearRect(2.5, 45.5, 30, 30);
});
draw("clear-rotated", (ctx) => {
    ctx.fillRect(5, 5, 50, 50);
    ctx.fillStyle = "#f0c828";
    ctx.beginPath();
    ctx.arc(30, 30, 18, 0, tau);
    ctx.fill();
    ctx.translate(30, 30);
    ctx.rotate(0.5);
    ctx.clearRect(-10, -14, 20, 40);
});
draw("clear-pixels", (ctx) => {
    ctx.putImageData(inked.getImageData(0, 0, 20, 20), 10, 10);
    ctx.clearRect(14.5, 12.25, 8.5, 9);
    ctx.fillRect(40, 10, 10, 40);
    ctx.rotate(0.3);
    ctx.clearRect(20, 5, 8, 60);
});
draw("text-cleared", (ctx) => {
    ctx.font = "bold 40px Arial";
    ctx.fillText("HM", -4, 45);
    ctx.clearRect(10, 20, 14, 14);
    ctx.clearRect(35, 0, 6, 60);
    ctx.fillRect(12, 22, 6, 6);
});
draw("text-shadow", (ctx) => {
    ctx.font = "bold 30px Arial";
    ctx.shadowColor = "#c02020";
    ctx.shadowBlur = 8;
    ctx.fillText("HI", 12, 42);
});
draw("text-shadow-scaled", (ctx) => {
    ctx.scale(2, 2);
    ctx.font = "bold 18px Arial";
    ctx.fillStyle = "rgba(20,60,120,0.6)";
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = 14;
    ctx.fillText("E", 9, 22);
    ctx.clearRect(5, 5, 10, 5);
});
draw("stamp-turned", (ctx) => {
    ctx.translate(48, 30);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(stamp, -10, -8, 20, 20);
});
globalThis.close();
