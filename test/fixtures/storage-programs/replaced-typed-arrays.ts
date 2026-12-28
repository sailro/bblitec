// A typed array its own callback replaces: the call goes on over the one it was made on.
const kept: Float32Array[] = [];
const replaced = (): Float32Array => {
    for (let i = 0; i < 20; i++) {
        const other = new Float32Array([7, 7, 7]);
        // A key only the run time names keeps it a dynamic value.
        if (Math.random() > 2) Object.defineProperty(other, String(other), { value: 1 });
        kept.push(other);
    }
    return new Float32Array(1);
};

let dynamic: Float32Array = new Float32Array([3, 1, 2]);
if (Math.random() > 2) Object.defineProperty(dynamic, String(dynamic), { value: 1 });
console.log(dynamic.map((x) => { dynamic = replaced(); return x * 2; }).join());
dynamic = new Float32Array([3, 1, 2]);
dynamic.forEach((x, i) => { dynamic = replaced(); console.log(x, i); });
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.reduce((sum, x) => { dynamic = replaced(); return sum + x; }, 0));
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.filter((x) => { dynamic = replaced(); return x > 1; }).join());
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.find((x) => { dynamic = replaced(); return x === 2; }));
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.findIndex((x) => { dynamic = replaced(); return x === 2; }));
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.some((x) => { dynamic = replaced(); return x === 2; }));
dynamic = new Float32Array([3, 1, 2]);
console.log(dynamic.sort((a, b) => { dynamic = replaced(); return a - b; }).join());

let native: Float32Array = new Float32Array([3, 1, 2]);
console.log(native.map((x) => { native = new Float32Array(1); return x * 2; }).join(), native.length);
native = new Float32Array([3, 1, 2]);
native.forEach((x, i) => { native = new Float32Array(1); console.log(x, i); });
native = new Float32Array([3, 1, 2]);
console.log(native.sort((a, b) => { native = new Float32Array(1); return a - b; }).join());
